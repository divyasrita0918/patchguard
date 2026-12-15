"""SQLAlchemy ORM models for PatchGuard."""

import enum
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Enum as SAEnum,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class JobStatus(str, enum.Enum):
    """Lifecycle states of a CI/CD failure repair job."""

    RECEIVED = "RECEIVED"
    ANALYZING = "ANALYZING"
    PATCHING = "PATCHING"
    VALIDATING = "VALIDATING"
    AWAITING_APPROVAL = "AWAITING_APPROVAL"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"
    PR_CREATED = "PR_CREATED"
    FAILED = "FAILED"


class Repository(Base):
    """Connected GitHub repository."""

    __tablename__ = "repositories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    full_name: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    owner: Mapped[str] = mapped_column(String(120), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    default_branch: Mapped[str] = mapped_column(String(120), default="main", nullable=False)
    language: Mapped[str] = mapped_column(String(64), default="Python", nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    html_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    is_allowed: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    local_path: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    failures: Mapped[List["WorkflowFailure"]] = relationship(
        "WorkflowFailure",
        back_populates="repository",
        cascade="all, delete-orphan",
    )


class WorkflowFailure(Base):
    """Tracked CI/CD workflow failure and its repair lifecycle."""

    __tablename__ = "workflow_failures"
    __table_args__ = (
        UniqueConstraint("repository_id", "github_run_id", name="uq_repo_run"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    repository_id: Mapped[int] = mapped_column(
        ForeignKey("repositories.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    github_run_id: Mapped[str] = mapped_column(String(100), index=True, nullable=False)
    workflow_name: Mapped[str] = mapped_column(String(255), nullable=False)
    branch: Mapped[str] = mapped_column(String(255), default="main", nullable=False)
    commit_sha: Mapped[str] = mapped_column(String(64), nullable=False)
    commit_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    actor: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    html_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)

    status: Mapped[JobStatus] = mapped_column(
        SAEnum(JobStatus),
        default=JobStatus.RECEIVED,
        index=True,
        nullable=False,
    )
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Logs (redacted before storage/display)
    redacted_logs: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    secrets_redacted_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    # AI Diagnosis & Documentation
    diagnosis_json: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSON, nullable=True)
    doc_references_json: Mapped[Optional[List[Dict[str, Any]]]] = mapped_column(JSON, nullable=True)

    # Patch & Validation
    patch_diff: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    before_after_json: Mapped[Optional[List[Dict[str, Any]]]] = mapped_column(JSON, nullable=True)
    patch_validation_json: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSON, nullable=True)

    # Docker Sandbox & Security Scan
    sandbox_result_json: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSON, nullable=True)
    security_scan_json: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSON, nullable=True)

    # Human Approval
    approval_status: Mapped[str] = mapped_column(String(32), default="PENDING", nullable=False)
    approved_by: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    approval_comment: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    # Pull Request
    pr_number: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    pr_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    pr_branch: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    pr_body: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    repository: Mapped["Repository"] = relationship("Repository", back_populates="failures")
    history: Mapped[List["ExecutionHistory"]] = relationship(
        "ExecutionHistory",
        back_populates="failure",
        cascade="all, delete-orphan",
        order_by="ExecutionHistory.created_at",
    )


class ExecutionHistory(Base):
    """Step-by-step execution timeline for a workflow failure."""

    __tablename__ = "execution_history"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    failure_id: Mapped[int] = mapped_column(
        ForeignKey("workflow_failures.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    from_status: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    to_status: Mapped[str] = mapped_column(String(64), nullable=False)
    stage: Mapped[str] = mapped_column(String(100), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    details_json: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    failure: Mapped["WorkflowFailure"] = relationship("WorkflowFailure", back_populates="history")


class AuditLog(Base):
    """Security and governance audit log."""

    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    event_type: Mapped[str] = mapped_column(String(100), index=True, nullable=False)
    actor: Mapped[str] = mapped_column(String(120), default="system", nullable=False)
    repository: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    failure_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    details_json: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
