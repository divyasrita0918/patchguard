"""GitHub webhook signature verification, allowlist validation, and event processing."""

import hashlib
import hmac
import logging
from typing import Any, Dict, Optional, Tuple

from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.models import AuditLog, ExecutionHistory, JobStatus, Repository, WorkflowFailure

logger = logging.getLogger(__name__)


def verify_github_signature(payload_body: bytes, signature_header: Optional[str], secret: Optional[str] = None) -> bool:
    """
    Verify GitHub X-Hub-Signature-256 header against payload_body.
    Uses constant-time comparison to prevent timing attacks.
    """
    settings = get_settings()
    effective_secret = (secret if secret is not None else settings.GITHUB_WEBHOOK_SECRET).strip()
    if not effective_secret:
        return False
    if not signature_header or not signature_header.startswith("sha256="):
        return False

    expected_mac = hmac.new(
        effective_secret.encode("utf-8"),
        msg=payload_body,
        digestmod=hashlib.sha256,
    ).hexdigest()
    expected_sig = f"sha256={expected_mac}"
    return hmac.compare_digest(expected_sig, signature_header.strip())


def is_repository_allowed(full_name: str, db: Session) -> Tuple[bool, Optional[Repository]]:
    """
    Check repository allowlist from config and database.
    Returns (allowed, repository_record).
    """
    settings = get_settings()
    normalized = full_name.strip().lower()
    allowed_env = settings.allowed_repo_list
    if allowed_env and normalized not in allowed_env:
        return False, None

    repo = db.query(Repository).filter(Repository.full_name.ilike(full_name.strip())).first()
    if repo is not None:
        return bool(repo.is_allowed and repo.is_active), repo

    # If no env allowlist is set and repo isn't registered yet, auto-register only if allowed
    return len(allowed_env) == 0, None


def process_workflow_run_webhook(
    payload: Dict[str, Any],
    db: Session,
    actor: str = "github-webhook",
) -> Tuple[str, Optional[WorkflowFailure]]:
    """
    Parse a GitHub `workflow_run` webhook payload and create a WorkflowFailure job
    if it represents a failed run and hasn't been processed yet.

    Returns (status_reason, failure_or_none)
    """
    action = payload.get("action")
    workflow_run = payload.get("workflow_run") or {}
    conclusion = workflow_run.get("conclusion")
    repo_data = payload.get("repository") or {}
    full_name = repo_data.get("full_name")

    if not full_name or not workflow_run:
        return "ignored_invalid_payload", None

    # Only process completed failed workflow runs
    if action != "completed" or conclusion != "failure":
        return f"ignored_action_{action}_conclusion_{conclusion}", None

    allowed, repo = is_repository_allowed(full_name, db)
    if not allowed:
        db.add(
            AuditLog(
                event_type="WEBHOOK_REJECTED_ALLOWLIST",
                actor=actor,
                repository=full_name,
                details_json={"run_id": str(workflow_run.get("id", ""))},
            )
        )
        db.commit()
        return "rejected_not_allowlisted", None

    if repo is None:
        owner, name = full_name.split("/", 1)
        repo = Repository(
            full_name=full_name,
            owner=owner,
            name=name,
            default_branch=repo_data.get("default_branch", "main"),
            language=repo_data.get("language") or "Python",
            description=repo_data.get("description"),
            html_url=repo_data.get("html_url"),
            is_allowed=True,
            is_active=True,
        )
        db.add(repo)
        db.flush()

    run_id = str(workflow_run.get("id"))
    existing = (
        db.query(WorkflowFailure)
        .filter(
            WorkflowFailure.repository_id == repo.id,
            WorkflowFailure.github_run_id == run_id,
        )
        .first()
    )
    if existing is not None:
        return "duplicate_ignored", existing

    head_commit = workflow_run.get("head_commit") or {}
    failure = WorkflowFailure(
        repository_id=repo.id,
        github_run_id=run_id,
        workflow_name=workflow_run.get("name") or "CI",
        branch=workflow_run.get("head_branch") or repo.default_branch,
        commit_sha=workflow_run.get("head_sha") or "0000000",
        commit_message=head_commit.get("message"),
        actor=(workflow_run.get("triggering_actor") or {}).get("login") or payload.get("sender", {}).get("login"),
        html_url=workflow_run.get("html_url"),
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
            stage="WEBHOOK",
            message=f"Received failed workflow_run #{run_id} for {full_name}.",
        )
    )
    db.add(
        AuditLog(
            event_type="WEBHOOK_FAILURE_RECEIVED",
            actor=actor,
            repository=full_name,
            failure_id=failure.id,
            details_json={"run_id": run_id, "branch": failure.branch},
        )
    )
    db.commit()
    db.refresh(failure)
    return "created", failure
