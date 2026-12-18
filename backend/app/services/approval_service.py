"""Human-in-the-loop approval and rejection workflow service."""

from datetime import datetime, timezone
from typing import Optional

from sqlalchemy.orm import Session

from app.models.models import AuditLog, ExecutionHistory, JobStatus, WorkflowFailure


class ApprovalError(Exception):
    """Raised when an approval transition is invalid."""


def process_human_decision(
    db: Session,
    failure: WorkflowFailure,
    decision: str,
    reviewer: str,
    comment: Optional[str],
    confirmed: bool,
    override_failed_checks: bool = False,
) -> WorkflowFailure:
    """
    Record an explicit human approval or rejection decision.
    Never auto-approves or auto-merges.
    """
    if not confirmed:
        raise ApprovalError("Explicit confirmation (confirmed=true) is required.")

    if failure.status != JobStatus.AWAITING_APPROVAL:
        raise ApprovalError(
            f"Failure #{failure.id} is in state {failure.status.value}, not AWAITING_APPROVAL."
        )

    decision_lower = decision.lower().strip()
    if decision_lower not in ("approve", "reject"):
        raise ApprovalError("Decision must be 'approve' or 'reject'.")

    failed_gates = []
    if decision_lower == "approve":
        if (failure.sandbox_result_json or {}).get("passed") is False:
            failed_gates.append("sandbox tests")
        if (failure.security_scan_json or {}).get("passed") is False:
            failed_gates.append("security scan")
        if failed_gates and not override_failed_checks:
            raise ApprovalError(
                f"Cannot approve failure #{failure.id} while {' and '.join(failed_gates)} failed. "
                "Set override_failed_checks=true to explicitly override."
            )

    now = datetime.now(timezone.utc)
    previous_status = failure.status.value
    override_used = bool(failed_gates and override_failed_checks)

    if decision_lower == "approve":
        failure.status = JobStatus.APPROVED
        failure.approval_status = "APPROVED"
        event_type = "PATCH_APPROVED_OVERRIDE" if override_used else "PATCH_APPROVED"
        msg = (
            f"Patch approved by {reviewer} (explicit override of failed {' and '.join(failed_gates)})."
            if override_used
            else f"Patch explicitly approved by {reviewer}."
        )
    else:
        failure.status = JobStatus.REJECTED
        failure.approval_status = "REJECTED"
        event_type = "PATCH_REJECTED"
        msg = f"Patch rejected by {reviewer}."

    failure.approved_by = reviewer
    failure.approval_comment = comment
    failure.approved_at = now

    db.add(
        ExecutionHistory(
            failure_id=failure.id,
            from_status=previous_status,
            to_status=failure.status.value,
            stage="HUMAN_APPROVAL",
            message=msg,
            details_json={
                "reviewer": reviewer,
                "comment": comment,
                "override_failed_checks": override_used,
            },
        )
    )
    db.add(
        AuditLog(
            event_type=event_type,
            actor=reviewer,
            repository=failure.repository.full_name if failure.repository else None,
            failure_id=failure.id,
            details_json={
                "comment": comment,
                "override_failed_checks": override_used,
                "failed_gates": failed_gates,
            },
        )
    )
    db.commit()
    db.refresh(failure)
    return failure
