"""Tests for manually retrying a PatchGuard repair pipeline."""

from datetime import datetime, timezone
from unittest.mock import patch

from app.models.models import AuditLog, ExecutionHistory, JobStatus, Repository, WorkflowFailure


def _create_failure(db_session, status: JobStatus) -> WorkflowFailure:
    repository = Repository(
        full_name="acme/retry-demo",
        owner="acme",
        name="retry-demo",
        default_branch="main",
        language="Python",
        is_allowed=True,
        is_active=True,
    )
    db_session.add(repository)
    db_session.flush()

    failure = WorkflowFailure(
        repository_id=repository.id,
        github_run_id="retry-run-123",
        workflow_name="CI",
        branch="main",
        commit_sha="abc123",
        status=status,
        is_demo=False,
        error_message="Previous attempt failed.",
        redacted_logs="previous logs",
        secrets_redacted_count=2,
        diagnosis_json={"root_cause": "previous diagnosis"},
        doc_references_json=[{"title": "old reference"}],
        patch_diff="old patch",
        before_after_json=[{"file": "app.py"}],
        patch_validation_json={"valid": True},
        sandbox_result_json={"passed": False},
        security_scan_json={"passed": False},
        approval_status="APPROVED",
        approved_by="previous-reviewer",
        approval_comment="Previous approval comment",
        approved_at=datetime.now(timezone.utc),
    )
    db_session.add(failure)
    db_session.commit()
    db_session.refresh(failure)
    return failure


def test_retry_failed_failure_resets_state_and_dispatches_pipeline(client, db_session):
    failure = _create_failure(db_session, JobStatus.FAILED)

    with patch("app.api.routes.run_repair_pipeline") as run_pipeline:
        response = client.post(f"/api/failures/{failure.id}/retry")

    assert response.status_code == 200
    result = response.json()
    assert result["status"] == JobStatus.RECEIVED.value
    assert result["error_message"] is None
    assert result["approval_status"] == "PENDING"
    assert result["approved_by"] is None
    assert result["approval_comment"] is None
    assert result["approved_at"] is None
    assert result["redacted_logs"] is None
    assert result["patch_diff"] is None
    assert result["sandbox_result_json"] is None
    assert result["security_scan_json"] is None
    run_pipeline.assert_called_once_with(failure.id)

    history = (
        db_session.query(ExecutionHistory)
        .filter(ExecutionHistory.failure_id == failure.id)
        .one()
    )
    assert history.stage == "MANUAL_RETRY"
    assert history.from_status == JobStatus.FAILED.value
    assert history.to_status == JobStatus.RECEIVED.value

    audit = db_session.query(AuditLog).filter(AuditLog.failure_id == failure.id).one()
    assert audit.event_type == "PIPELINE_RETRIED"
    assert audit.details_json["previous_status"] == JobStatus.FAILED.value


def test_retry_rejects_pull_request_created_failure(client, db_session):
    failure = _create_failure(db_session, JobStatus.PR_CREATED)

    with patch("app.api.routes.run_repair_pipeline") as run_pipeline:
        response = client.post(f"/api/failures/{failure.id}/retry")

    assert response.status_code == 400
    assert "cannot be retried" in response.json()["detail"]
    run_pipeline.assert_not_called()

    db_session.refresh(failure)
    assert failure.status == JobStatus.PR_CREATED
    assert db_session.query(ExecutionHistory).filter_by(failure_id=failure.id).count() == 0
    assert db_session.query(AuditLog).filter_by(failure_id=failure.id).count() == 0
