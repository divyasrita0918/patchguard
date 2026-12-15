"""Background pipeline orchestrator for PatchGuard repair jobs."""

import logging
import shutil
import tempfile
from pathlib import Path
from typing import Optional

from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import SessionLocal
from app.models.models import ExecutionHistory, JobStatus, WorkflowFailure
from app.services.claude_patcher import generate_patch_with_claude
from app.services.docker_validator import validate_patch_in_sandbox
from app.services.documentation_search import search_documentation
from app.services.gemini_analyzer import analyze_failure_with_gemini
from app.services.github_client import GitHubClient
from app.services.log_retriever import retrieve_workflow_logs
from app.services.patch_validator import validate_patch
from app.services.security_scanner import run_security_scan

logger = logging.getLogger(__name__)


def _transition(
    db: Session,
    failure: WorkflowFailure,
    to_status: JobStatus,
    stage: str,
    message: str,
    details: Optional[dict] = None,
) -> None:
    from_status = failure.status.value
    failure.status = to_status
    db.add(
        ExecutionHistory(
            failure_id=failure.id,
            from_status=from_status,
            to_status=to_status.value,
            stage=stage,
            message=message,
            details_json=details,
        )
    )
    db.commit()
    db.refresh(failure)


def run_repair_pipeline(failure_id: int, db_session: Optional[Session] = None) -> None:
    """Execute the full automated analysis, patching, and sandbox validation pipeline."""
    owns_session = db_session is None
    db = db_session if db_session is not None else SessionLocal()
    temp_workspace: Optional[Path] = None
    try:
        failure = db.query(WorkflowFailure).filter(WorkflowFailure.id == failure_id).first()
        if failure is None:
            logger.error("WorkflowFailure #%s not found.", failure_id)
            return

        settings = get_settings()
        repo = failure.repository

        # 1. ANALYZING: Logs + Gemini + Documentation Search
        _transition(
            db,
            failure,
            JobStatus.ANALYZING,
            "LOG_RETRIEVAL_AND_AI_ANALYSIS",
            "Retrieving CI workflow logs, redacting secrets, and running Gemini analysis.",
        )

        logs, redacted_count, log_source = retrieve_workflow_logs(
            repo_full_name=repo.full_name,
            run_id=failure.github_run_id,
            local_repo_path=repo.local_path,
            is_demo=failure.is_demo,
        )
        failure.redacted_logs = logs
        failure.secrets_redacted_count = redacted_count

        diagnosis = analyze_failure_with_gemini(
            logs=logs,
            repo_full_name=repo.full_name,
            workflow_name=failure.workflow_name,
            branch=failure.branch,
            is_demo=failure.is_demo,
        )
        failure.diagnosis_json = diagnosis

        docs = search_documentation(
            error_classification=diagnosis.get("error_classification", "TEST_FAILURE"),
            keywords=diagnosis.get("search_keywords", []),
        )
        failure.doc_references_json = docs
        db.commit()

        # 2. PATCHING: Prepare repo directory & generate patch via Claude Code
        _transition(
            db,
            failure,
            JobStatus.PATCHING,
            "CLAUDE_PATCH_GENERATION",
            f"Generating minimal unified diff patch (diagnosis mode: {diagnosis.get('mode')}).",
        )

        repo_dir, temp_workspace = _resolve_repo_workspace(
            repo_full_name=repo.full_name,
            branch=failure.branch,
            local_path=repo.local_path or settings.SAMPLE_REPO_PATH,
            affected_files=diagnosis.get("affected_files", []),
            is_demo=failure.is_demo,
        )

        patch_result = generate_patch_with_claude(
            repo_dir=repo_dir,
            diagnosis=diagnosis,
            doc_references=docs,
            logs=logs,
            is_demo=failure.is_demo,
        )
        failure.patch_diff = patch_result.get("patch_diff", "")
        db.commit()

        # 3. VALIDATING: Patch security validation + Docker Sandbox + pip-audit
        _transition(
            db,
            failure,
            JobStatus.VALIDATING,
            "PATCH_AND_SANDBOX_VALIDATION",
            "Validating unified diff security rules and running isolated sandbox tests.",
        )

        patch_val = validate_patch(failure.patch_diff or "", repo_dir=repo_dir)
        failure.patch_validation_json = patch_val
        failure.before_after_json = patch_val.get("before_after", [])

        if not patch_val.get("valid"):
            failure.error_message = "; ".join(patch_val.get("errors", ["Patch validation failed."]))
            _transition(
                db,
                failure,
                JobStatus.FAILED,
                "PATCH_VALIDATION_FAILED",
                f"Patch rejected by security validator: {failure.error_message}",
            )
            return

        sandbox_res = validate_patch_in_sandbox(repo_dir, failure.patch_diff or "")
        failure.sandbox_result_json = sandbox_res

        sec_scan = run_security_scan(
            repo_dir=repo_dir,
            patch_diff=failure.patch_diff or "",
            secrets_redacted_count=redacted_count,
            sandbox_pip_audit=sandbox_res.get("pip_audit"),
        )
        failure.security_scan_json = sec_scan
        db.commit()

        # 4. AWAITING_APPROVAL: Always require explicit human approval
        _transition(
            db,
            failure,
            JobStatus.AWAITING_APPROVAL,
            "AWAITING_HUMAN_APPROVAL",
            (
                f"Validation finished (sandbox passed={sandbox_res.get('passed')}, "
                f"security passed={sec_scan.get('passed')}). Awaiting human review."
            ),
        )
    except Exception as exc:
        logger.exception("Pipeline failed for WorkflowFailure #%s", failure_id)
        failure = db.query(WorkflowFailure).filter(WorkflowFailure.id == failure_id).first()
        if failure is not None:
            failure.error_message = str(exc)
            _transition(
                db,
                failure,
                JobStatus.FAILED,
                "PIPELINE_ERROR",
                f"Pipeline encountered an error: {exc}",
            )
    finally:
        if temp_workspace and temp_workspace.exists():
            shutil.rmtree(temp_workspace, ignore_errors=True)
        if owns_session:
            db.close()


def _resolve_repo_workspace(
    repo_full_name: str,
    branch: str,
    local_path: Optional[str],
    affected_files: list,
    is_demo: bool,
) -> tuple[Path, Optional[Path]]:
    """Resolve local workspace directory or hydrate affected files from GitHub into a temp dir."""
    if local_path and Path(local_path).exists():
        return Path(local_path), None

    client = GitHubClient()
    if not is_demo and client.is_configured and affected_files:
        tmp = Path(tempfile.mkdtemp(prefix="pg_repo_"))
        for rel_path in affected_files[:10]:
            try:
                info = client.get_file_content(repo_full_name, rel_path, ref=branch)
                target = (tmp / rel_path).resolve()
                target.relative_to(tmp.resolve())
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(info["content"], encoding="utf-8")
            except Exception as exc:
                logger.warning("Could not fetch %s from GitHub: %s", rel_path, exc)
        return tmp, tmp

    settings = get_settings()
    return Path(settings.SAMPLE_REPO_PATH), None
