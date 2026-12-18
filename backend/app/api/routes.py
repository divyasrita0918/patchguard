"""FastAPI REST API routes for PatchGuard."""

import hmac
import uuid
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query, Request, status
from sqlalchemy import desc
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models.models import AuditLog, ExecutionHistory, JobStatus, Repository, WorkflowFailure
from app.schemas.schemas import (
    ApprovalRequest,
    AuditLogResponse,
    DashboardStatsResponse,
    DemoTriggerRequest,
    FailureDetailResponse,
    FailureSummaryResponse,
    RepositoryCreate,
    RepositoryResponse,
    RepositoryUpdate,
    SystemStatusResponse,
)
from app.services.approval_service import ApprovalError, process_human_decision
from app.services.docker_validator import is_docker_available
from app.services.github_client import GitHubAPIError, GitHubClient
from app.services.pr_creator import (
    PRCreationError,
    create_pull_request_for_failure,
    run_pr_creation_background,
)
from app.services.webhook_service import process_workflow_run_webhook, verify_github_signature
from app.workers.pipeline_worker import run_repair_pipeline

router = APIRouter(prefix="/api", tags=["PatchGuard API"])


def require_control_plane_auth(
    authorization: Optional[str] = Header(default=None),
    x_api_key: Optional[str] = Header(default=None),
) -> None:
    """Enforce bearer/API token auth on mutating control-plane endpoints when configured."""
    settings = get_settings()
    expected = settings.DASHBOARD_API_TOKEN.strip()
    if not expected:
        return

    provided = ""
    if authorization and authorization.lower().startswith("bearer "):
        provided = authorization[7:].strip()
    elif x_api_key:
        provided = x_api_key.strip()

    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid API token. Provide Authorization: Bearer <token> or X-API-Key.",
            headers={"WWW-Authenticate": "Bearer"},
        )


def _to_failure_summary(failure: WorkflowFailure) -> FailureSummaryResponse:
    diag = failure.diagnosis_json or {}
    sandbox = failure.sandbox_result_json or {}
    sec = failure.security_scan_json or {}
    health = sandbox.get("health_comparison") or {}
    return FailureSummaryResponse(
        id=failure.id,
        repository_id=failure.repository_id,
        repository_name=failure.repository.full_name if failure.repository else "",
        github_run_id=failure.github_run_id,
        workflow_name=failure.workflow_name,
        branch=failure.branch,
        commit_sha=failure.commit_sha,
        commit_message=failure.commit_message,
        actor=failure.actor,
        html_url=failure.html_url,
        status=failure.status,
        is_demo=failure.is_demo,
        error_message=failure.error_message,
        approval_status=failure.approval_status,
        pr_url=failure.pr_url,
        pr_number=failure.pr_number,
        diagnosis_category=diag.get("error_classification"),
        diagnosis_confidence=diag.get("confidence"),
        sandbox_passed=sandbox.get("passed") if sandbox else None,
        security_passed=sec.get("passed") if sec else None,
        health_before_pct=health.get("before_pct") if health else None,
        health_after_pct=health.get("after_pct") if health else None,
        created_at=failure.created_at,
        updated_at=failure.updated_at,
    )


def _to_failure_detail(failure: WorkflowFailure) -> FailureDetailResponse:
    summary = _to_failure_summary(failure)
    return FailureDetailResponse(
        **summary.model_dump(),
        redacted_logs=failure.redacted_logs,
        secrets_redacted_count=failure.secrets_redacted_count,
        diagnosis_json=failure.diagnosis_json,
        doc_references_json=failure.doc_references_json,
        patch_diff=failure.patch_diff,
        before_after_json=failure.before_after_json,
        patch_validation_json=failure.patch_validation_json,
        sandbox_result_json=failure.sandbox_result_json,
        security_scan_json=failure.security_scan_json,
        approved_by=failure.approved_by,
        approval_comment=failure.approval_comment,
        approved_at=failure.approved_at,
        pr_branch=failure.pr_branch,
        pr_body=failure.pr_body,
        history=failure.history,
    )


@router.get("/health")
def health_check():
    """Lightweight health check endpoint."""
    return {"status": "healthy", "service": "PatchGuard"}


@router.get("/status", response_model=SystemStatusResponse)
def system_status():
    """Return integration readiness and whether demo mode is active."""
    settings = get_settings()
    ai_ready = (
        settings.deepseek_configured
        or settings.darkbloom_configured
        or settings.gemini_configured
        or settings.claude_configured
    )
    demo_active = not (ai_ready and settings.github_configured)
    return SystemStatusResponse(
        app_name=settings.APP_NAME,
        version=settings.APP_VERSION,
        environment=settings.ENVIRONMENT,
        deepseek_configured=settings.deepseek_configured,
        darkbloom_configured=settings.darkbloom_configured,
        gemini_configured=settings.gemini_configured,
        claude_configured=settings.claude_configured,
        github_configured=settings.github_configured,
        webhook_secret_configured=settings.webhook_secret_configured,
        docker_available=is_docker_available(),
        require_docker_sandbox=settings.REQUIRE_DOCKER_SANDBOX,
        api_auth_enabled=settings.dashboard_auth_enabled,
        demo_mode_active=demo_active,
    )


@router.get("/stats", response_model=DashboardStatsResponse)
def get_dashboard_stats(db: Session = Depends(get_db)):
    """Aggregate statistics for the Overview Dashboard."""
    total_repos = db.query(Repository).count()
    failures = db.query(WorkflowFailure).all()
    breakdown: dict[str, int] = {s.value: 0 for s in JobStatus}
    validated_passed = 0

    for f in failures:
        breakdown[f.status.value] = breakdown.get(f.status.value, 0) + 1
        if f.sandbox_result_json and f.sandbox_result_json.get("passed"):
            validated_passed += 1

    total_failures = len(failures)
    prs_created = breakdown.get(JobStatus.PR_CREATED.value, 0)
    awaiting = breakdown.get(JobStatus.AWAITING_APPROVAL.value, 0)
    failed_jobs = breakdown.get(JobStatus.FAILED.value, 0)
    rejected_jobs = breakdown.get(JobStatus.REJECTED.value, 0)
    success_rate = round((validated_passed / total_failures) * 100, 1) if total_failures else 0.0

    return DashboardStatsResponse(
        total_repositories=total_repos,
        total_failures=total_failures,
        awaiting_approval=awaiting,
        prs_created=prs_created,
        validated_passed=validated_passed,
        failed_jobs=failed_jobs,
        rejected_jobs=rejected_jobs,
        success_rate=success_rate,
        status_breakdown=breakdown,
    )


@router.get("/repositories", response_model=List[RepositoryResponse])
def list_repositories(db: Session = Depends(get_db)):
    """List all connected repositories."""
    repos = db.query(Repository).order_by(desc(Repository.created_at)).all()
    results: List[RepositoryResponse] = []
    for repo in repos:
        data = RepositoryResponse.model_validate(repo)
        data.failure_count = len(repo.failures)
        results.append(data)
    return results


@router.post(
    "/repositories",
    response_model=RepositoryResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_control_plane_auth)],
)
def connect_repository(payload: RepositoryCreate, db: Session = Depends(get_db)):
    """Connect a new GitHub repository to PatchGuard."""
    existing = db.query(Repository).filter(Repository.full_name.ilike(payload.full_name)).first()
    if existing:
        raise HTTPException(status_code=409, detail=f"Repository '{payload.full_name}' is already connected.")

    owner, name = payload.full_name.split("/", 1)
    repo = Repository(
        full_name=payload.full_name,
        owner=owner,
        name=name,
        default_branch=payload.default_branch,
        language=payload.language,
        description=payload.description,
        html_url=f"https://github.com/{payload.full_name}",
        is_allowed=payload.is_allowed,
        is_active=True,
        local_path=payload.local_path,
    )
    db.add(repo)
    db.add(
        AuditLog(
            event_type="REPOSITORY_CONNECTED",
            actor="user",
            repository=payload.full_name,
            details_json={"default_branch": payload.default_branch},
        )
    )
    db.commit()
    db.refresh(repo)
    resp = RepositoryResponse.model_validate(repo)
    resp.failure_count = 0
    return resp


@router.patch(
    "/repositories/{repo_id}",
    response_model=RepositoryResponse,
    dependencies=[Depends(require_control_plane_auth)],
)
def update_repository(repo_id: int, payload: RepositoryUpdate, db: Session = Depends(get_db)):
    """Update repository allowlist or active status."""
    repo = db.query(Repository).filter(Repository.id == repo_id).first()
    if not repo:
        raise HTTPException(status_code=404, detail="Repository not found.")

    if payload.is_allowed is not None:
        repo.is_allowed = payload.is_allowed
    if payload.is_active is not None:
        repo.is_active = payload.is_active
    if payload.default_branch is not None:
        repo.default_branch = payload.default_branch
    if payload.description is not None:
        repo.description = payload.description

    db.commit()
    db.refresh(repo)
    resp = RepositoryResponse.model_validate(repo)
    resp.failure_count = len(repo.failures)
    return resp


@router.delete(
    "/repositories/{repo_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_control_plane_auth)],
)
def delete_repository(repo_id: int, db: Session = Depends(get_db)):
    """Disconnect a repository."""
    repo = db.query(Repository).filter(Repository.id == repo_id).first()
    if not repo:
        raise HTTPException(status_code=404, detail="Repository not found.")
    db.delete(repo)
    db.commit()


@router.post(
    "/repositories/{repo_id}/scan",
    response_model=FailureDetailResponse,
    dependencies=[Depends(require_control_plane_auth)],
)
def scan_repository_latest_failure(
    repo_id: int,
    background_tasks: BackgroundTasks,
    run_sync: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    """Fetch the latest failed GitHub Actions run for a connected repository and start repair."""
    repo = db.query(Repository).filter(Repository.id == repo_id).first()
    if not repo:
        raise HTTPException(status_code=404, detail="Repository not found.")
    if not (repo.is_allowed and repo.is_active):
        raise HTTPException(status_code=403, detail="Repository is not allowlisted or active.")

    client = GitHubClient()
    if not client.is_configured:
        raise HTTPException(
            status_code=400,
            detail="GITHUB_TOKEN is not configured. Add it to .env to scan live GitHub repositories.",
        )

    try:
        failed_runs = client.list_workflow_runs(repo.full_name, status="failure", per_page=5)
    except GitHubAPIError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    if not failed_runs:
        raise HTTPException(
            status_code=404,
            detail=f"No failed GitHub Actions workflow runs found for '{repo.full_name}'.",
        )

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
        return _to_failure_detail(existing)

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
            stage="MANUAL_SCAN",
            message=f"Fetched latest failed workflow_run #{run_id} for {repo.full_name}.",
        )
    )
    db.add(
        AuditLog(
            event_type="MANUAL_REPO_SCAN",
            actor="user",
            repository=repo.full_name,
            failure_id=failure.id,
            details_json={"run_id": run_id, "branch": failure.branch},
        )
    )
    db.commit()
    db.refresh(failure)

    if run_sync:
        run_repair_pipeline(failure.id, db_session=db)
        db.refresh(failure)
    else:
        background_tasks.add_task(run_repair_pipeline, failure.id)

    return _to_failure_detail(failure)


@router.post("/webhooks/github")
async def github_webhook(
    request: Request,
    background_tasks: BackgroundTasks,
    x_github_event: Optional[str] = Header(default=None),
    x_hub_signature_256: Optional[str] = Header(default=None),
    db: Session = Depends(get_db),
):
    """Receive and verify GitHub Actions webhook events."""
    raw_body = await request.body()
    settings = get_settings()

    if not settings.webhook_secret_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="GITHUB_WEBHOOK_SECRET is not configured on the server.",
        )

    if not verify_github_signature(raw_body, x_hub_signature_256):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid GitHub webhook signature.",
        )

    if x_github_event == "ping":
        return {"status": "pong"}

    if x_github_event != "workflow_run":
        return {"status": "ignored", "event": x_github_event}

    payload = await request.json()
    outcome, failure = process_workflow_run_webhook(payload, db)

    if outcome == "rejected_not_allowlisted":
        raise HTTPException(status_code=403, detail="Repository is not allowlisted.")

    if outcome == "created" and failure is not None:
        background_tasks.add_task(run_repair_pipeline, failure.id)
        return {"status": "accepted", "failure_id": failure.id, "job_status": failure.status.value}

    return {"status": outcome, "failure_id": failure.id if failure else None}


@router.get("/failures", response_model=List[FailureSummaryResponse])
def list_failures(
    q: Optional[str] = Query(default=None),
    status_filter: Optional[JobStatus] = Query(default=None, alias="status"),
    repository_id: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
):
    """List CI/CD workflow failures with optional search and filters."""
    query = db.query(WorkflowFailure).join(Repository)
    if status_filter is not None:
        query = query.filter(WorkflowFailure.status == status_filter)
    if repository_id is not None:
        query = query.filter(WorkflowFailure.repository_id == repository_id)
    if q and q.strip():
        term = f"%{q.strip()}%"
        query = query.filter(
            (Repository.full_name.ilike(term))
            | (WorkflowFailure.workflow_name.ilike(term))
            | (WorkflowFailure.branch.ilike(term))
            | (WorkflowFailure.commit_sha.ilike(term))
        )

    failures = query.order_by(desc(WorkflowFailure.created_at)).all()
    return [_to_failure_summary(f) for f in failures]


@router.get("/failures/{failure_id}", response_model=FailureDetailResponse)
def get_failure_detail(failure_id: int, db: Session = Depends(get_db)):
    """Get complete details for a single CI/CD failure."""
    failure = db.query(WorkflowFailure).filter(WorkflowFailure.id == failure_id).first()
    if not failure:
        raise HTTPException(status_code=404, detail="Workflow failure not found.")
    return _to_failure_detail(failure)


@router.post(
    "/failures/{failure_id}/retry",
    response_model=FailureDetailResponse,
    dependencies=[Depends(require_control_plane_auth)],
)
def retry_failure_pipeline(
    failure_id: int,
    background_tasks: BackgroundTasks,
    run_sync: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    """Reset a failed, rejected, or awaiting-approval job and rerun its repair pipeline."""
    failure = db.query(WorkflowFailure).filter(WorkflowFailure.id == failure_id).first()
    if not failure:
        raise HTTPException(status_code=404, detail="Workflow failure not found.")

    retryable_statuses = {
        JobStatus.FAILED,
        JobStatus.REJECTED,
        JobStatus.AWAITING_APPROVAL,
    }
    if failure.status not in retryable_statuses:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Failure #{failure.id} cannot be retried while in state "
                f"{failure.status.value}. Retry is allowed only for FAILED, REJECTED, "
                "or AWAITING_APPROVAL jobs."
            ),
        )

    previous_status = failure.status.value
    failure.status = JobStatus.RECEIVED
    failure.error_message = None
    failure.approval_status = "PENDING"
    failure.approved_by = None
    failure.approval_comment = None
    failure.approved_at = None

    # Clear prior run artifacts so a retry cannot display stale validation results.
    failure.redacted_logs = None
    failure.secrets_redacted_count = 0
    failure.diagnosis_json = None
    failure.doc_references_json = None
    failure.patch_diff = None
    failure.before_after_json = None
    failure.patch_validation_json = None
    failure.sandbox_result_json = None
    failure.security_scan_json = None

    db.add(
        ExecutionHistory(
            failure_id=failure.id,
            from_status=previous_status,
            to_status=JobStatus.RECEIVED.value,
            stage="MANUAL_RETRY",
            message=f"Manually restarted the repair pipeline from {previous_status}.",
            details_json={"run_sync": run_sync},
        )
    )
    db.add(
        AuditLog(
            event_type="PIPELINE_RETRIED",
            actor="user",
            repository=failure.repository.full_name if failure.repository else None,
            failure_id=failure.id,
            details_json={"previous_status": previous_status, "run_sync": run_sync},
        )
    )
    db.commit()
    db.refresh(failure)

    if run_sync:
        run_repair_pipeline(failure.id, db_session=db)
        db.refresh(failure)
    else:
        background_tasks.add_task(run_repair_pipeline, failure.id)

    return _to_failure_detail(failure)


@router.post(
    "/failures/{failure_id}/approval",
    response_model=FailureDetailResponse,
    dependencies=[Depends(require_control_plane_auth)],
)
def submit_approval(
    failure_id: int,
    payload: ApprovalRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """Submit explicit human approval or rejection for a validated patch."""
    failure = db.query(WorkflowFailure).filter(WorkflowFailure.id == failure_id).first()
    if not failure:
        raise HTTPException(status_code=404, detail="Workflow failure not found.")

    try:
        updated = process_human_decision(
            db=db,
            failure=failure,
            decision=payload.decision,
            reviewer=payload.reviewer,
            comment=payload.comment,
            confirmed=payload.confirmed,
            override_failed_checks=payload.override_failed_checks,
        )
        if payload.auto_create_pr and updated.status == JobStatus.APPROVED:
            background_tasks.add_task(run_pr_creation_background, updated.id)
        return _to_failure_detail(updated)
    except ApprovalError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post(
    "/failures/{failure_id}/pr",
    response_model=FailureDetailResponse,
    dependencies=[Depends(require_control_plane_auth)],
)
def create_pr(
    failure_id: int,
    background_tasks: BackgroundTasks,
    run_sync: bool = Query(default=True),
    db: Session = Depends(get_db),
):
    """Create a GitHub Pull Request for an explicitly approved patch."""
    failure = db.query(WorkflowFailure).filter(WorkflowFailure.id == failure_id).first()
    if not failure:
        raise HTTPException(status_code=404, detail="Workflow failure not found.")

    if not run_sync:
        if failure.status != JobStatus.APPROVED:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Failure #{failure.id} must be APPROVED before creating a PR "
                    f"(current: {failure.status.value})."
                ),
            )
        if not failure.patch_diff:
            raise HTTPException(status_code=400, detail="No patch diff available to commit.")
        background_tasks.add_task(run_pr_creation_background, failure.id)
        return _to_failure_detail(failure)

    try:
        updated = create_pull_request_for_failure(db=db, failure=failure)
        return _to_failure_detail(updated)
    except PRCreationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/prs", response_model=List[FailureSummaryResponse])
def list_pull_requests(db: Session = Depends(get_db)):
    """List all failures that have resulted in a generated Pull Request."""
    failures = (
        db.query(WorkflowFailure)
        .filter(WorkflowFailure.status == JobStatus.PR_CREATED)
        .order_by(desc(WorkflowFailure.updated_at))
        .all()
    )
    return [_to_failure_summary(f) for f in failures]


@router.get(
    "/audit-logs",
    response_model=List[AuditLogResponse],
    dependencies=[Depends(require_control_plane_auth)],
)
def list_audit_logs(limit: int = Query(default=50, le=200), db: Session = Depends(get_db)):
    """Return recent security and governance audit logs."""
    return db.query(AuditLog).order_by(desc(AuditLog.created_at)).limit(limit).all()


@router.post(
    "/demo/trigger",
    response_model=FailureDetailResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_control_plane_auth)],
)
def trigger_demo_pipeline(
    payload: DemoTriggerRequest,
    background_tasks: BackgroundTasks,
    run_sync: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    """
    Trigger a demonstration CI/CD failure repair pipeline against the included sample-repo.
    Explicitly marked as `is_demo=True`.
    """
    settings = get_settings()
    repo = db.query(Repository).filter(Repository.full_name == payload.repository_full_name).first()
    if repo is None:
        owner, name = payload.repository_full_name.split("/", 1)
        repo = Repository(
            full_name=payload.repository_full_name,
            owner=owner,
            name=name,
            default_branch=payload.branch,
            language="Python",
            description="Sample Python repository with intentional pytest failure for PatchGuard demo.",
            html_url=f"https://github.com/{payload.repository_full_name}",
            is_allowed=True,
            is_active=True,
            local_path=settings.SAMPLE_REPO_PATH,
        )
        db.add(repo)
        db.flush()

    run_id = f"demo-{uuid.uuid4().hex[:10]}"
    failure = WorkflowFailure(
        repository_id=repo.id,
        github_run_id=run_id,
        workflow_name=payload.workflow_name,
        branch=payload.branch,
        commit_sha=uuid.uuid4().hex[:40],
        commit_message="feat: update discount calculation logic",
        actor="demo-developer",
        html_url=f"https://github.com/{repo.full_name}/actions/runs/{run_id}",
        status=JobStatus.RECEIVED,
        is_demo=True,
    )
    db.add(failure)
    db.flush()

    db.add(
        ExecutionHistory(
            failure_id=failure.id,
            from_status=None,
            to_status=JobStatus.RECEIVED.value,
            stage="DEMO_TRIGGER",
            message="Triggered PatchGuard demo failure against sample-repo.",
        )
    )
    db.add(
        AuditLog(
            event_type="DEMO_FAILURE_TRIGGERED",
            actor="demo-user",
            repository=repo.full_name,
            failure_id=failure.id,
            details_json={"run_id": run_id},
        )
    )
    db.commit()
    db.refresh(failure)

    if run_sync:
        run_repair_pipeline(failure.id, db_session=db)
        db.refresh(failure)
    else:
        background_tasks.add_task(run_repair_pipeline, failure.id)

    return _to_failure_detail(failure)
