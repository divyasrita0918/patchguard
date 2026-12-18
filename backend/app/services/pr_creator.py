"""GitHub Pull Request creation service for approved patches."""

import logging
import tempfile
import uuid
from pathlib import Path
from typing import Any, Dict, Optional

from sqlalchemy.orm import Session
from unidiff import PatchSet

from app.config import get_settings
from app.database import SessionLocal
from app.models.models import AuditLog, ExecutionHistory, JobStatus, WorkflowFailure
from app.services.docker_validator import apply_unified_diff_to_dir, validate_patch_in_sandbox
from app.services.github_client import GitHubAPIError, GitHubClient
from app.services.patch_preparation import prepare_patch
from app.services.security_scanner import run_security_scan

logger = logging.getLogger(__name__)


class PRCreationError(Exception):
    """Raised when PR creation cannot proceed."""


def build_pr_body(
    failure: WorkflowFailure,
    rebased_from_sha: Optional[str] = None,
    rebased_to_sha: Optional[str] = None,
) -> str:
    """Build a structured pull request description with diagnosis, patch summary, and test results."""
    diagnosis = failure.diagnosis_json or {}
    sandbox = failure.sandbox_result_json or {}
    security = failure.security_scan_json or {}

    baseline_exit = (sandbox.get("baseline") or {}).get("exit_code", "N/A")
    patched_exit = (sandbox.get("patched") or {}).get("exit_code", "N/A")
    health = sandbox.get("health_comparison") or {}
    sec_passed = security.get("passed", False)
    health_line = ""
    if health:
        health_line = (
            f"- **Test Health (Before → After):** `{health.get('before_pct')}%` "
            f"({health.get('before_passed')}/{health.get('before_total')}) → "
            f"`{health.get('after_pct')}%` ({health.get('after_passed')}/{health.get('after_total')})\n"
        )
    rebase_line = ""
    if rebased_from_sha and rebased_to_sha and rebased_from_sha != rebased_to_sha:
        rebase_line = (
            f"- **Rebased & Re-validated:** Base branch advanced from "
            f"`{rebased_from_sha[:7]}` to `{rebased_to_sha[:7]}`; patch realigned and re-verified.\n"
        )

    return (
        f"## PatchGuard Automated Repair\n\n"
        f"**Workflow:** `{failure.workflow_name}` (Run `{failure.github_run_id}`)\n"
        f"**Branch:** `{failure.branch}` | **Commit:** `{failure.commit_sha[:10]}`\n"
        f"**Approved By:** `{failure.approved_by}`\n\n"
        f"### Root Cause\n"
        f"- **Classification:** `{diagnosis.get('error_classification', 'UNKNOWN')}`\n"
        f"- **Diagnosis:** {diagnosis.get('root_cause', 'N/A')}\n"
        f"- **Explanation:** {diagnosis.get('explanation', 'N/A')}\n\n"
        f"### Proposed Solution\n"
        f"{diagnosis.get('repair_approach', 'Minimal targeted code fix.')}\n\n"
        f"### Sandbox & Security Validation\n"
        f"- **Baseline pytest exit code:** `{baseline_exit}`\n"
        f"- **Patched pytest exit code:** `{patched_exit}`\n"
        f"{health_line}"
        f"{rebase_line}"
        f"- **Security Scan (`pip-audit` + static checks):** `{'PASSED' if sec_passed else 'FAILED'}`\n"
        f"- **Auto-Merge:** Disabled (human review required before merging)\n"
    )


def create_pull_request_for_failure(db: Session, failure: WorkflowFailure) -> WorkflowFailure:
    """
    Create a repair branch, commit the validated patch, and open a GitHub PR.
    Never auto-merges the PR.
    """
    if failure.status != JobStatus.APPROVED:
        raise PRCreationError(
            f"Failure #{failure.id} must be APPROVED before creating a PR (current: {failure.status.value})."
        )
    if not failure.patch_diff:
        raise PRCreationError("No patch diff available to commit.")

    settings = get_settings()
    repo_name = failure.repository.full_name
    base_branch = failure.branch or failure.repository.default_branch
    repair_branch = f"patchguard/fix-{failure.id}-{failure.commit_sha[:7]}"
    pr_title = f"[PatchGuard] Fix {failure.workflow_name} failure ({failure.commit_sha[:7]})"
    pr_body = build_pr_body(failure)

    client = GitHubClient()
    if not failure.is_demo and client.is_configured:
        pr_data, pr_body, repair_branch = _create_real_github_pr(
            client=client,
            failure=failure,
            repo_name=repo_name,
            base_branch=base_branch,
            repair_branch=repair_branch,
            patch_diff=failure.patch_diff,
            pr_title=pr_title,
            pr_body=pr_body,
            failure_id=failure.id,
        )
        failure.pr_number = pr_data.get("number")
        failure.pr_url = pr_data.get("html_url")
        pr_mode = "github_api"
    else:
        if not settings.ALLOW_DEMO_MODE and not failure.is_demo:
            raise PRCreationError("GITHUB_TOKEN is not configured and demo mode is disabled.")
        failure.pr_number = 1000 + failure.id
        failure.pr_url = f"https://github.com/{repo_name}/pull/{failure.pr_number}"
        pr_mode = "demo_adapter"

    previous_status = failure.status.value
    failure.pr_branch = repair_branch
    failure.pr_body = pr_body
    failure.status = JobStatus.PR_CREATED

    db.add(
        ExecutionHistory(
            failure_id=failure.id,
            from_status=previous_status,
            to_status=JobStatus.PR_CREATED.value,
            stage="PR_CREATED",
            message=f"Created PR #{failure.pr_number} on branch {repair_branch} ({pr_mode}).",
            details_json={"pr_url": failure.pr_url, "mode": pr_mode},
        )
    )
    db.add(
        AuditLog(
            event_type="PR_CREATED",
            actor=failure.approved_by or "system",
            repository=repo_name,
            failure_id=failure.id,
            details_json={"pr_url": failure.pr_url, "branch": repair_branch, "mode": pr_mode},
        )
    )
    db.commit()
    db.refresh(failure)
    return failure


def run_pr_creation_background(failure_id: int) -> None:
    """Create a GitHub Pull Request in a dedicated DB session for background tasks."""
    db = SessionLocal()
    try:
        failure = db.query(WorkflowFailure).filter(WorkflowFailure.id == failure_id).first()
        if failure is None or failure.status != JobStatus.APPROVED:
            return
        create_pull_request_for_failure(db=db, failure=failure)
    except Exception as exc:
        logger.exception("Background PR creation failed for WorkflowFailure #%s", failure_id)
        failure = db.query(WorkflowFailure).filter(WorkflowFailure.id == failure_id).first()
        if failure is not None and failure.status == JobStatus.APPROVED:
            previous_status = failure.status.value
            failure.status = JobStatus.FAILED
            failure.error_message = str(exc)
            db.add(
                ExecutionHistory(
                    failure_id=failure.id,
                    from_status=previous_status,
                    to_status=JobStatus.FAILED.value,
                    stage="PR_CREATION_FAILED",
                    message=f"PR creation failed: {exc}",
                )
            )
            db.add(
                AuditLog(
                    event_type="PR_CREATION_FAILED",
                    actor=failure.approved_by or "system",
                    repository=failure.repository.full_name if failure.repository else None,
                    failure_id=failure.id,
                    details_json={"error": str(exc)},
                )
            )
            db.commit()
    finally:
        db.close()


def _create_unique_branch(
    client: GitHubClient,
    repo_name: str,
    preferred_branch: str,
    base_sha: str,
) -> str:
    """Create preferred_branch, appending a short suffix if GitHub reports 422 Reference already exists."""
    candidate = preferred_branch
    for attempt in range(4):
        try:
            client.create_branch(repo_name, candidate, base_sha)
            return candidate
        except GitHubAPIError as exc:
            already_exists = exc.status_code == 422 or "reference already exists" in str(exc).lower()
            if not already_exists or attempt == 3:
                raise
            candidate = f"{preferred_branch}-{uuid.uuid4().hex[:6]}"
    return candidate


def _create_real_github_pr(
    client: GitHubClient,
    failure: WorkflowFailure,
    repo_name: str,
    base_branch: str,
    repair_branch: str,
    patch_diff: str,
    pr_title: str,
    pr_body: str,
    failure_id: int,
) -> tuple[Dict[str, Any], str, str]:
    """
    Rebase patch onto latest base_branch HEAD with strict source verification and
    sandbox re-validation when base_branch has moved, then commit and open PR.
    """
    try:
        base_sha = client.get_branch_sha(repo_name, base_branch)
        head_drifted = bool(
            failure.commit_sha and failure.commit_sha.strip("0") and base_sha != failure.commit_sha
        )
        effective_diff = patch_diff
        effective_body = pr_body

        # Strategy 2: when base_branch advanced, re-verify & re-validate against full latest HEAD archive if available.
        if head_drifted:
            with tempfile.TemporaryDirectory(prefix="pg_rebase_") as reval_tmp:
                reval_dir = Path(reval_tmp)
                if client.download_repo_archive(repo_name, base_sha, reval_dir) is True:
                    rebased_diff, reval_report = prepare_patch(effective_diff, reval_dir)
                    if not reval_report.get("valid"):
                        errors = "; ".join(reval_report.get("errors", ["Patch conflicts with latest commit."]))
                        raise PRCreationError(
                            f"Base branch '{base_branch}' advanced to {base_sha[:7]} and patch conflicts: {errors}"
                        )
                    reval_sandbox = validate_patch_in_sandbox(reval_dir, rebased_diff)
                    reval_sec = run_security_scan(
                        repo_dir=reval_dir,
                        patch_diff=rebased_diff,
                        secrets_redacted_count=failure.secrets_redacted_count or 0,
                        sandbox_pip_audit=reval_sandbox.get("pip_audit"),
                    )
                    failure.patch_diff = rebased_diff
                    failure.patch_validation_json = reval_report
                    failure.before_after_json = reval_report.get("before_after", [])
                    failure.sandbox_result_json = reval_sandbox
                    failure.security_scan_json = reval_sec

                    if not reval_sandbox.get("passed") or not reval_sec.get("passed"):
                        raise PRCreationError(
                            f"Base branch '{base_branch}' advanced to {base_sha[:7]} and re-validation "
                            f"failed (sandbox_passed={reval_sandbox.get('passed')}, "
                            f"security_passed={reval_sec.get('passed')})."
                        )
                    effective_diff = rebased_diff
                    effective_body = build_pr_body(
                        failure,
                        rebased_from_sha=failure.commit_sha,
                        rebased_to_sha=base_sha,
                    )

        patch_set = PatchSet(effective_diff)
        with tempfile.TemporaryDirectory(prefix="pg_pr_") as tmp:
            tmp_dir = Path(tmp)
            file_shas: Dict[str, str] = {}
            removed_paths = {pf.path for pf in patch_set if pf.is_removed_file}
            for pf in patch_set:
                if pf.is_added_file:
                    continue
                file_info = client.get_file_content(repo_name, pf.path, ref=base_sha)
                file_shas[pf.path] = file_info["sha"]
                target = tmp_dir / pf.path
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(file_info["content"], encoding="utf-8")

            # Strict source-verified rebase against latest fetched base files before creating a remote branch.
            rebased_diff, val_report = prepare_patch(effective_diff, tmp_dir)
            if not val_report.get("valid"):
                errors = "; ".join(val_report.get("errors", ["Patch conflicts with latest commit."]))
                raise PRCreationError(
                    f"Base branch '{base_branch}' advanced to {base_sha[:7]} and patch conflicts: {errors}"
                )
            effective_diff = rebased_diff
            failure.patch_diff = rebased_diff

            modified_files = apply_unified_diff_to_dir(tmp_dir, effective_diff)

            actual_branch = _create_unique_branch(client, repo_name, repair_branch, base_sha)
            commit_msg = f"PatchGuard: automated fix for failure #{failure_id}"
            for rel_path in modified_files:
                target_file = tmp_dir / rel_path
                if rel_path in removed_paths or not target_file.exists():
                    sha = file_shas.get(rel_path)
                    if not sha:
                        raise PRCreationError(f"Missing GitHub file SHA to delete '{rel_path}'.")
                    client.delete_file(
                        full_name=repo_name,
                        file_path=rel_path,
                        message=commit_msg,
                        branch=actual_branch,
                        sha=sha,
                    )
                else:
                    updated_content = target_file.read_text(encoding="utf-8")
                    client.update_file(
                        full_name=repo_name,
                        file_path=rel_path,
                        content=updated_content,
                        message=commit_msg,
                        branch=actual_branch,
                        sha=file_shas.get(rel_path),
                    )

        pr_data = client.create_pull_request(
            full_name=repo_name,
            title=pr_title,
            body=effective_body,
            head=actual_branch,
            base=base_branch,
        )
        return pr_data, effective_body, actual_branch
    except (GitHubAPIError, ValueError) as exc:
        raise PRCreationError(f"GitHub PR creation failed: {exc}") from exc
