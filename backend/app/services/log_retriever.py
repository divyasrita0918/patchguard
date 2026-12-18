"""Failed workflow log retrieval and secret redaction."""

import logging
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import List, Optional, Tuple

from app.config import get_settings
from app.services.github_client import GitHubAPIError, GitHubClient
from app.services.security_scanner import redact_secrets

logger = logging.getLogger(__name__)

ERROR_ANCHOR_PATTERNS: Tuple[re.Pattern[str], ...] = (
    re.compile(r"Traceback \(most recent call last\):"),
    re.compile(r"^(?:FAILED|ERROR)\s+"),
    re.compile(r"^=+\s*(?:FAILURES|ERRORS|short test summary info)\s*=+"),
    re.compile(r"^=+\s*\d+\s+(?:failed|errors?).*=+"),
    re.compile(r"^E\s{2,}"),
    re.compile(
        r"\b(?:AssertionError|ImportError|ModuleNotFoundError|SyntaxError|IndentationError|"
        r"NameError|TypeError|ValueError|KeyError|AttributeError|RuntimeError|"
        r"FileNotFoundError|ZeroDivisionError|OSError)\b"
    ),
    re.compile(r"^##\[error\]|^::error"),
    re.compile(r"Process completed with exit code [1-9]\d*"),
)
STEP_HEADER_PATTERN = re.compile(r"^===\s+.+\s+===$")
GHA_TIMESTAMP_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\s+")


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


def extract_error_focused_logs(
    logs: str,
    max_chars: int = 16000,
    context_before: int = 15,
    context_after: int = 25,
    tail_chars: int = 2000,
) -> str:
    """
    Extract high-signal error windows (stack traces, pytest failures, and summary tail)
    from large CI logs so earlier failures are preserved without overflowing LLM context.
    """
    if not logs or max_chars <= 0:
        return ""
    if len(logs) <= max_chars:
        return logs

    raw_lines = logs.splitlines()
    lines = [GHA_TIMESTAMP_PATTERN.sub("", line) for line in raw_lines]
    anchor_indices = [
        idx
        for idx, line in enumerate(lines)
        if any(pat.search(line) for pat in ERROR_ANCHOR_PATTERNS)
    ]

    if not anchor_indices:
        return _tail_truncate(logs, max_chars)

    # Track the latest step header (`=== ... ===`) preceding each line
    nearest_header: List[Optional[int]] = [None] * len(lines)
    current_header: Optional[int] = None
    for idx, line in enumerate(lines):
        if STEP_HEADER_PATTERN.match(line.strip()):
            current_header = idx
        nearest_header[idx] = current_header

    # Exclude non-informative GitHub Actions runner bootstrap noise at the end when choosing tail
    sys_header_idx = next(
        (idx for idx, line in enumerate(lines) if "=== " in line and "system.txt ===" in line),
        None,
    )
    tail_source_lines = lines[:sys_header_idx] if sys_header_idx is not None and sys_header_idx > 0 else lines
    tail_source = "\n".join(tail_source_lines)

    # Build and merge overlapping or nearly-adjacent context windows (stopping before system.txt bootstrap noise)
    max_window_end = (sys_header_idx - 1) if sys_header_idx is not None and sys_header_idx > 0 else len(lines) - 1
    raw_windows = [
        (max(0, idx - context_before), min(max_window_end if idx < sys_header_idx else len(lines) - 1, idx + context_after))
        if sys_header_idx is not None
        else (max(0, idx - context_before), min(len(lines) - 1, idx + context_after))
        for idx in anchor_indices
    ]
    merged: List[Tuple[int, int]] = []
    for start, end in raw_windows:
        if not merged or start > merged[-1][1] + 4:
            merged.append((start, end))
        else:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))

    tail_budget = min(tail_chars, max_chars // 4) if max_chars >= 800 else 0
    window_budget = max_chars - tail_budget
    sep = "\n... [skipped non-error log lines] ...\n"

    chunks: List[str] = []
    used_chars = 0
    last_covered_line = -1

    for start, end in merged:
        block_lines: List[str] = []
        header_idx = nearest_header[start]
        if header_idx is not None and header_idx < start and header_idx > last_covered_line:
            block_lines.append(lines[header_idx])
        block_lines.extend(lines[start : end + 1])
        block_text = "\n".join(block_lines)

        prefix = sep if chunks else ""
        if used_chars + len(prefix) + len(block_text) <= window_budget:
            chunks.append(prefix + block_text)
            used_chars += len(prefix) + len(block_text)
            last_covered_line = end
        else:
            remaining = window_budget - used_chars - len(prefix)
            if remaining > 200:
                chunks.append(prefix + block_text[:remaining])
                used_chars += len(prefix) + remaining
            break

    if not chunks:
        return _tail_truncate(logs, max_chars)

    extracted = "".join(chunks)

    # Append tail summary if the final lines were not already captured in the last window
    if last_covered_line < len(tail_source_lines) - 1 and tail_budget > 100:
        tail_sep = "\n... [log tail] ...\n"
        avail_tail = min(tail_budget, max_chars - len(extracted)) - len(tail_sep)
        if avail_tail > 80:
            tail_slice = tail_source[-avail_tail:]
            nl = tail_slice.find("\n")
            if nl != -1 and nl < len(tail_slice) - 1:
                tail_slice = tail_slice[nl + 1 :]
            if tail_slice.strip() and tail_slice.strip() not in extracted:
                extracted += tail_sep + tail_slice

    return extracted[:max_chars]


def _tail_truncate(logs: str, max_chars: int) -> str:
    prefix = "... [earlier logs truncated] ...\n\n"
    if max_chars <= len(prefix):
        return logs[-max_chars:]
    return prefix + logs[-(max_chars - len(prefix)) :]


def _trim_logs(logs: str, max_chars: int = 24000) -> str:
    """Keep error-focused windows and tail within max_chars."""
    return extract_error_focused_logs(logs, max_chars=max_chars)
