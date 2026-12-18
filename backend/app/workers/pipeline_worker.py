"""Background pipeline orchestrator for PatchGuard repair jobs."""

import asyncio
import difflib
import logging
import os
import shutil
import tempfile
from pathlib import Path
from typing import Any, List, Optional

from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import SessionLocal
from app.models.models import AuditLog, ExecutionHistory, JobStatus, Repository, WorkflowFailure
from app.services.claude_patcher import generate_patch_with_claude
from app.services.docker_validator import apply_unified_diff_to_dir, validate_patch_in_sandbox
from app.services.documentation_search import search_documentation
from app.services.gemini_analyzer import analyze_failure_with_gemini
from app.services.github_client import GitHubAPIError, GitHubClient
from app.services.log_retriever import extract_error_focused_logs, retrieve_workflow_logs
from app.services.patch_preparation import prepare_patch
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
            branch=failure.commit_sha if failure.commit_sha and failure.commit_sha.strip("0") else failure.branch,
            local_path=repo.local_path,
            affected_files=diagnosis.get("affected_files", []),
            is_demo=failure.is_demo,
        )

        patch_result = generate_patch_with_claude(
            repo_dir=repo_dir,
            diagnosis=diagnosis,
            doc_references=docs,
            logs=extract_error_focused_logs(logs, max_chars=12000),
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

        def prepare_with_retry(raw):
            candidate, report = prepare_patch(raw, repo_dir)
            errors = report["errors"]
            if errors and all(
                e.startswith(("Invalid unified diff format", "Source mismatch", "Patch diff is empty", "Repeated patch target"))
                for e in errors
            ):
                feedback = "; ".join(errors)[:600]
                _transition(db, failure, JobStatus.VALIDATING, "PATCH_FORMAT_RETRY",
                            f"Regenerating patch once after validation failed. {feedback}")
                regenerated = generate_patch_with_claude(
                    repo_dir=repo_dir, diagnosis=diagnosis, doc_references=docs,
                    logs=f"Previous patch rejected. {feedback}\nUse each file once. Match the supplied source exactly.\n{logs[-3000:]}",
                    is_demo=failure.is_demo,
                )
                return prepare_patch(regenerated.get("patch_diff", ""), repo_dir)
            return candidate, report

        failure.patch_diff, patch_val = prepare_with_retry(failure.patch_diff or "")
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

        # Self-healing retry loop (up to MAX_SANDBOX_RETRIES attempts) if sandbox pytest fails
        max_sandbox_retries = max(0, settings.MAX_SANDBOX_RETRIES)
        for retry_attempt in range(1, max_sandbox_retries + 1):
            if sandbox_res.get("passed"):
                break

            sandbox_err = (sandbox_res.get("patched") or {}).get("output", "")
            focused_err = extract_error_focused_logs(sandbox_err, max_chars=9000)
            retry_logs = (
                f"=== PREVIOUS PATCH FAILED SANDBOX PYTEST (RETRY {retry_attempt}/{max_sandbox_retries}) ===\n"
                f"The repository files shown below ALREADY include the previous patch.\n"
                f"Emit ONLY a minimal unified diff fixing the remaining failing tests (match exact exception messages/assertions in tests).\n"
                f"Sandbox Output:\n{focused_err}\n"
                f"Previous Patch:\n{(failure.patch_diff or '')[:3000]}"
            )
            db.add(
                ExecutionHistory(
                    failure_id=failure.id,
                    from_status=JobStatus.VALIDATING.value,
                    to_status=JobStatus.VALIDATING.value,
                    stage="SANDBOX_RETRY",
                    message=(
                        f"Patch failed sandbox tests; running self-healing retry "
                        f"{retry_attempt}/{max_sandbox_retries}."
                    ),
                )
            )
            db.commit()

            retry_dir: Optional[Path] = None
            try:
                retry_dir = Path(tempfile.mkdtemp(prefix="pg_retry_"))
                patched_workspace = retry_dir / "patched"
                shutil.copytree(
                    repo_dir,
                    patched_workspace,
                    ignore=shutil.ignore_patterns(".git", "__pycache__", ".pytest_cache", ".venv", "venv"),
                )
                try:
                    initial_files = apply_unified_diff_to_dir(patched_workspace, failure.patch_diff or "")
                    can_incremental = True
                except Exception:
                    initial_files = []
                    can_incremental = False

                retry_patch = generate_patch_with_claude(
                    repo_dir=patched_workspace if can_incremental else repo_dir,
                    diagnosis=diagnosis,
                    doc_references=docs,
                    logs=retry_logs,
                    is_demo=failure.is_demo,
                )
                retry_raw = retry_patch.get("patch_diff", "")

                # Prefer incremental diff on top of patched_workspace; fall back to full diff on repo_dir.
                inc_diff, inc_val = (
                    prepare_patch(retry_raw, patched_workspace)
                    if can_incremental
                    else (retry_raw, {"valid": False, "errors": []})
                )
                if inc_val.get("valid"):
                    inc_files = apply_unified_diff_to_dir(patched_workspace, inc_diff)
                    merged_diff = _build_combined_diff(
                        repo_dir,
                        patched_workspace,
                        list(dict.fromkeys(initial_files + inc_files)),
                    )
                    retry_diff, retry_val = prepare_patch(merged_diff, repo_dir)
                else:
                    retry_diff, retry_val = prepare_with_retry(retry_raw)
            finally:
                if retry_dir and retry_dir.exists():
                    shutil.rmtree(retry_dir, ignore_errors=True)

            if retry_val.get("valid") and retry_diff != (failure.patch_diff or ""):
                retry_sandbox = validate_patch_in_sandbox(repo_dir, retry_diff)
                initial_passed_count = ((sandbox_res.get("health_comparison") or {}).get("after_passed") or 0)
                retry_passed_count = ((retry_sandbox.get("health_comparison") or {}).get("after_passed") or 0)
                if retry_sandbox.get("passed") or retry_passed_count >= initial_passed_count:
                    failure.patch_diff = retry_diff
                    failure.patch_validation_json = retry_val
                    failure.before_after_json = retry_val.get("before_after", [])
                    failure.sandbox_result_json = retry_sandbox
                    sandbox_res = retry_sandbox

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


def _build_combined_diff(orig_dir: Path, patched_dir: Path, rel_paths: List[str]) -> str:
    """Compute a unified diff from orig_dir to patched_dir across all touched files."""
    sections: List[str] = []
    orig_root = orig_dir.resolve()
    patched_root = patched_dir.resolve()
    for rel_path in rel_paths:
        orig_file = (orig_dir / rel_path).resolve()
        patched_file = (patched_dir / rel_path).resolve()
        if not orig_file.is_relative_to(orig_root) or not patched_file.is_relative_to(patched_root):
            continue
        orig_lines = (
            orig_file.read_text(encoding="utf-8").splitlines(keepends=True)
            if orig_file.is_file()
            else []
        )
        patched_lines = (
            patched_file.read_text(encoding="utf-8").splitlines(keepends=True)
            if patched_file.is_file()
            else []
        )
        if orig_lines == patched_lines:
            continue
        fromfile = f"a/{rel_path}" if orig_file.is_file() else "/dev/null"
        tofile = f"b/{rel_path}" if patched_file.is_file() else "/dev/null"
        sections.extend(
            difflib.unified_diff(
                orig_lines,
                patched_lines,
                fromfile=fromfile,
                tofile=tofile,
                n=3,
            )
        )
    return "".join(sections)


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

    if is_demo:
        return Path(get_settings().SAMPLE_REPO_PATH), None
    client = GitHubClient()
    if not client.is_configured or not affected_files:
        raise ValueError("Cannot load repository source. Check GitHub access and diagnosed files.")
    tmp = Path(tempfile.mkdtemp(prefix="pg_repo_"))
    if client.download_repo_archive(repo_full_name, branch, tmp) is True:
        if any(path.is_file() for path in tmp.rglob("*")):
            return tmp, tmp

    fetch_paths: list[str] = list(dict.fromkeys(affected_files[:10]))
    for rel_path in list(fetch_paths):
        parent = Path(rel_path.replace("\\", "/")).parent
        while str(parent) not in ("", "."):
            init_path = (parent / "__init__.py").as_posix()
            if init_path not in fetch_paths:
                fetch_paths.append(init_path)
            parent = parent.parent

    for rel_path in fetch_paths:
        try:
            info = client.get_file_content(repo_full_name, rel_path, ref=branch)
            target = (tmp / rel_path).resolve()
            target.relative_to(tmp.resolve())
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(info["content"], encoding="utf-8")
        except Exception as exc:
            logger.warning("Could not fetch %s from GitHub: %s", rel_path, exc)
    if not any(path.is_file() for path in tmp.rglob("*")):
        shutil.rmtree(tmp)
        raise ValueError("No source files could be loaded from GitHub for the failed run.")
    return tmp, tmp


def poll_repositories_for_failures(
    db_session: Optional[Session] = None,
    run_pipeline: bool = True,
) -> List[int]:
    """
    Poll all active, allowlisted GitHub repositories for new failed workflow runs
    and automatically trigger the repair pipeline for any unseen failures.
    """
    client = GitHubClient()
    if not client.is_configured:
        return []

    owns_session = db_session is None
    db = db_session if db_session is not None else SessionLocal()
    created_ids: List[int] = []

    try:
        settings = get_settings()
        allowed_env = settings.allowed_repo_list
        repos = (
            db.query(Repository)
            .filter(Repository.is_allowed.is_(True), Repository.is_active.is_(True))
            .all()
        )

        for repo in repos:
            if repo.full_name.startswith("patchguard-demo/"):
                continue
            if allowed_env and repo.full_name.lower() not in allowed_env:
                continue

            try:
                failed_runs = client.list_workflow_runs(repo.full_name, status="failure", per_page=3)
            except GitHubAPIError as exc:
                logger.debug("Auto-poll skipped %s: %s", repo.full_name, exc)
                continue

            if not failed_runs:
                continue

            latest = failed_runs[0]
            run_id = str(latest.get("id"))
            existing = (
                db.query(WorkflowFailure)
                .filter(
                    WorkflowFailure.repository_id == repo.id,
                    WorkflowFailure.github_run_id == run_id,
                )
                .first()
            )
            if existing is not None:
                continue

            head_commit = latest.get("head_commit") or {}
            failure = WorkflowFailure(
                repository_id=repo.id,
                github_run_id=run_id,
                workflow_name=latest.get("name") or "CI",
                branch=latest.get("head_branch") or repo.default_branch,
                commit_sha=latest.get("head_sha") or "0000000",
                commit_message=head_commit.get("message"),
                actor=(latest.get("triggering_actor") or {}).get("login"),
                html_url=latest.get("html_url"),
                status=JobStatus.RECEIVED,
                is_demo=False,
            )
            db.add(failure)
            db.flush()

            db.add(
                ExecutionHistory(
                    failure_id=failure.id,
                    from_status=None,
                    to_status=JobStatus.RECEIVED.value,
                    stage="AUTO_POLL",
                    message=f"Automatically detected failed workflow_run #{run_id} for {repo.full_name}.",
                )
            )
            db.add(
                AuditLog(
                    event_type="AUTO_POLL_FAILURE_DETECTED",
                    actor="auto-poller",
                    repository=repo.full_name,
                    failure_id=failure.id,
                    details_json={"run_id": run_id, "branch": failure.branch},
                )
            )
            db.commit()
            db.refresh(failure)
            created_ids.append(failure.id)

            if run_pipeline:
                logger.info("Auto-poller triggering repair pipeline for failure #%s (%s#%s)", failure.id, repo.full_name, run_id)
                run_repair_pipeline(failure.id)
    finally:
        if owns_session:
            db.close()

    return created_ids


def recover_interrupted_jobs(db_session: Optional[Session] = None) -> int:
    """Mark in-flight jobs left behind by a server crash/restart as FAILED so they can be retried."""
    owns_session = db_session is None
    db = db_session if db_session is not None else SessionLocal()
    recovered = 0
    try:
        in_flight = (
            db.query(WorkflowFailure)
            .filter(
                WorkflowFailure.status.in_(
                    [
                        JobStatus.ANALYZING,
                        JobStatus.PATCHING,
                        JobStatus.VALIDATING,
                    ]
                )
            )
            .all()
        )
        for failure in in_flight:
            prev = failure.status.value
            failure.status = JobStatus.FAILED
            failure.error_message = "Pipeline interrupted by server restart; click Retry to rerun."
            db.add(
                ExecutionHistory(
                    failure_id=failure.id,
                    from_status=prev,
                    to_status=JobStatus.FAILED.value,
                    stage="PIPELINE_INTERRUPTED",
                    message=failure.error_message,
                )
            )
            db.add(
                AuditLog(
                    event_type="PIPELINE_INTERRUPTED",
                    actor="system",
                    repository=failure.repository.full_name if failure.repository else None,
                    failure_id=failure.id,
                    details_json={"previous_status": prev},
                )
            )
            recovered += 1

        stuck_approved = (
            db.query(WorkflowFailure)
            .filter(
                WorkflowFailure.status == JobStatus.APPROVED,
                WorkflowFailure.pr_url.is_(None),
            )
            .all()
        )
        for failure in stuck_approved:
            prev = failure.status.value
            failure.status = JobStatus.FAILED
            failure.error_message = "PR creation interrupted by server restart; click Retry to rerun."
            db.add(
                ExecutionHistory(
                    failure_id=failure.id,
                    from_status=prev,
                    to_status=JobStatus.FAILED.value,
                    stage="PR_CREATION_INTERRUPTED",
                    message=failure.error_message,
                )
            )
            recovered += 1

        if recovered:
            db.commit()
            logger.warning("Recovered %d interrupted job(s) on startup.", recovered)
        return recovered
    finally:
        if owns_session:
            db.close()


def _acquire_poller_lock(lock_path: Optional[Path] = None) -> Optional[Any]:
    """Acquire a non-blocking cross-process file lock for the GitHub background poller."""
    target = lock_path or (Path(tempfile.gettempdir()) / "patchguard_github_poller.lock")
    fh = open(target, "a+b")
    try:
        if os.name == "nt":
            import msvcrt

            fh.seek(0)
            msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        return fh
    except OSError:
        fh.close()
        return None


async def start_github_poller() -> None:
    """Background asyncio loop that periodically polls connected repositories for CI failures."""
    lock_handle = _acquire_poller_lock()
    if lock_handle is None:
        logger.info("GitHub auto-poller lock held by another worker; skipping duplicate poller.")
        return

    settings = get_settings()
    interval = max(10, settings.GITHUB_POLL_INTERVAL_SECONDS)
    logger.info("GitHub auto-poller started (interval=%ss)", interval)
    try:
        while True:
            try:
                await asyncio.to_thread(poll_repositories_for_failures)
            except asyncio.CancelledError:
                logger.info("GitHub auto-poller stopped.")
                raise
            except Exception as exc:
                logger.error("GitHub auto-poller error: %s", exc)
            await asyncio.sleep(interval)
    finally:
        try:
            if os.name == "nt":
                import msvcrt

                lock_handle.seek(0)
                msvcrt.locking(lock_handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl

                fcntl.flock(lock_handle.fileno(), fcntl.LOCK_UN)
        except OSError:
            pass
        lock_handle.close()
