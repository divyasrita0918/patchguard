"""Pydantic request and response schemas."""

from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.models.models import JobStatus


class RepositoryCreate(BaseModel):
    full_name: str = Field(..., pattern=r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
    default_branch: str = Field(default="main", min_length=1, max_length=120)
    language: str = Field(default="Python", min_length=1, max_length=64)
    description: Optional[str] = None
    is_allowed: bool = True
    local_path: Optional[str] = None


class RepositoryUpdate(BaseModel):
    is_allowed: Optional[bool] = None
    is_active: Optional[bool] = None
    default_branch: Optional[str] = None
    description: Optional[str] = None


class RepositoryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    full_name: str
    owner: str
    name: str
    default_branch: str
    language: str
    description: Optional[str] = None
    html_url: Optional[str] = None
    is_allowed: bool
    is_active: bool
    local_path: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    failure_count: int = 0


class ExecutionHistoryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    failure_id: int
    from_status: Optional[str] = None
    to_status: str
    stage: str
    message: str
    details_json: Optional[Dict[str, Any]] = None
    created_at: datetime


class FailureSummaryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    repository_id: int
    repository_name: str = ""
    github_run_id: str
    workflow_name: str
    branch: str
    commit_sha: str
    commit_message: Optional[str] = None
    actor: Optional[str] = None
    html_url: Optional[str] = None
    status: JobStatus
    is_demo: bool
    error_message: Optional[str] = None
    approval_status: str
    pr_url: Optional[str] = None
    pr_number: Optional[int] = None
    diagnosis_category: Optional[str] = None
    diagnosis_confidence: Optional[float] = None
    sandbox_passed: Optional[bool] = None
    security_passed: Optional[bool] = None
    health_before_pct: Optional[float] = None
    health_after_pct: Optional[float] = None
    created_at: datetime
    updated_at: datetime


class FailureDetailResponse(FailureSummaryResponse):
    redacted_logs: Optional[str] = None
    secrets_redacted_count: int = 0
    diagnosis_json: Optional[Dict[str, Any]] = None
    doc_references_json: Optional[List[Dict[str, Any]]] = None
    patch_diff: Optional[str] = None
    before_after_json: Optional[List[Dict[str, Any]]] = None
    patch_validation_json: Optional[Dict[str, Any]] = None
    sandbox_result_json: Optional[Dict[str, Any]] = None
    security_scan_json: Optional[Dict[str, Any]] = None
    approved_by: Optional[str] = None
    approval_comment: Optional[str] = None
    approved_at: Optional[datetime] = None
    pr_branch: Optional[str] = None
    pr_body: Optional[str] = None
    history: List[ExecutionHistoryResponse] = []


class ApprovalRequest(BaseModel):
    decision: str = Field(..., pattern=r"^(approve|reject)$")
    reviewer: str = Field(..., min_length=2, max_length=120)
    comment: Optional[str] = Field(default=None, max_length=1000)
    confirmed: bool = Field(
        ...,
        description="Must be explicitly true to record a human approval/rejection decision.",
    )
    auto_create_pr: bool = Field(
        default=False,
        description="When true on approval, queue PR creation as a background task.",
    )
    override_failed_checks: bool = Field(
        default=False,
        description="Must be explicitly true to approve a patch whose sandbox or security checks failed.",
    )


class DemoTriggerRequest(BaseModel):
    repository_full_name: str = "patchguard-demo/sample-python-app"
    branch: str = "main"
    workflow_name: str = "CI Pipeline"


class AuditLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    event_type: str
    actor: str
    repository: Optional[str] = None
    failure_id: Optional[int] = None
    details_json: Optional[Dict[str, Any]] = None
    created_at: datetime


class DashboardStatsResponse(BaseModel):
    total_repositories: int
    total_failures: int
    awaiting_approval: int
    prs_created: int
    validated_passed: int
    failed_jobs: int
    rejected_jobs: int
    success_rate: float
    status_breakdown: Dict[str, int]


class SystemStatusResponse(BaseModel):
    app_name: str
    version: str
    environment: str
    deepseek_configured: bool
    darkbloom_configured: bool
    gemini_configured: bool
    claude_configured: bool
    github_configured: bool
    webhook_secret_configured: bool
    docker_available: bool
    require_docker_sandbox: bool = False
    api_auth_enabled: bool = False
    demo_mode_active: bool
