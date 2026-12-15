"""Failed workflow log retrieval and secret redaction."""

import logging
import os
import subprocess
import sys
from pathlib import Path
from typing import Optional, Tuple

from app.config import get_settings
from app.services.github_client import GitHubAPIError, GitHubClient
from app.services.security_scanner import redact_secrets

logger = logging.getLogger(__name__)


def retrieve_workflow_logs(
    repo_full_name: str,
    run_id: str,
    local_repo_path: Optional[str] = None,
    is_demo: bool = False,
) -> Tuple[str, int, str]:
    """
    Retrieve workflow logs from GitHub API or local sample repo (in demo mode).

    Returns:
        (redacted_logs, secrets_redacted_count, source_mode)
    """
    settings = get_settings()
    client = GitHubClient()

    if not is_demo and client.is_configured:
        try:
            raw_logs = client.download_workflow_logs(repo_full_name, run_id)
            redacted, count = redact_secrets(raw_logs)
            return _trim_logs(redacted), count, "github_api"
        except GitHubAPIError as exc:
            logger.warning("Failed to download GitHub logs for %s#%s: %s", repo_full_name, run_id, exc)
            if not settings.ALLOW_DEMO_MODE:
                raise

    # Demo / local fallback: run pytest on local_repo_path or sample-repo to capture real failure logs
    target_path = Path(local_repo_path or settings.SAMPLE_REPO_PATH)
    if target_path.exists():
        raw_logs = _capture_local_pytest_failure(target_path)
        redacted, count = redact_secrets(raw_logs)
        return _trim_logs(redacted), count, "local_sample_repo"

    fallback = (
        "=== CI Pipeline / pytest ===\n"
        "FAILED tests/test_calculator.py::test_calculate_discount - AssertionError: assert 120.0 == 80.0\n"
        "E   AssertionError: Expected 20% discount on 100.0 to equal 80.0, got 120.0\n"
    )
    redacted, count = redact_secrets(fallback)
    return redacted, count, "demo_fallback"


def _capture_local_pytest_failure(repo_dir: Path) -> str:
    """Run pytest in repo_dir to capture genuine failure output for demonstration."""
    try:
        env = os.environ.copy()
        env["PYTHONPATH"] = str(repo_dir)
        proc = subprocess.run(
            [sys.executable, "-m", "pytest", "-v", "--tb=short"],
            cwd=str(repo_dir),
            env=env,
            capture_output=True,
            text=True,
            timeout=30,
        )
        return (
            f"=== Local CI Run: python -m pytest -v --tb=short ===\n"
            f"Exit code: {proc.returncode}\n\n"
            f"{proc.stdout}\n{proc.stderr}"
        )
    except Exception as exc:
        return f"Failed to execute local pytest: {exc}"


def _trim_logs(logs: str, max_chars: int = 24000) -> str:
    """Keep the tail of logs (where failures appear) within max_chars."""
    if len(logs) <= max_chars:
        return logs
    return "... [earlier logs truncated] ...\n\n" + logs[-max_chars:]
