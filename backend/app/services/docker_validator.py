"""Isolated Docker sandbox execution for validating patches safely."""

import logging
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, Dict, List

from unidiff import PatchSet

from app.config import get_settings
from app.services.security_scanner import redact_secrets, run_pip_audit

logger = logging.getLogger(__name__)


def is_docker_available() -> bool:
    """Return True if Docker CLI and daemon are reachable."""
    try:
        proc = subprocess.run(
            ["docker", "info", "--format", "{{.ServerVersion}}"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        return proc.returncode == 0
    except Exception:
        return False


def apply_unified_diff_to_dir(target_dir: Path, patch_diff: str) -> List[str]:
    """
    Apply a validated unified diff to files inside target_dir.
    Returns list of modified relative file paths.
    """
    patch_set = PatchSet(patch_diff)
    modified: List[str] = []

    for patched_file in patch_set:
        rel_path = patched_file.path
        file_path = (target_dir / rel_path).resolve()
        file_path.relative_to(target_dir.resolve())

        if patched_file.is_removed_file:
            if file_path.exists():
                file_path.unlink()
            modified.append(rel_path)
            continue

        if patched_file.is_added_file:
            file_path.parent.mkdir(parents=True, exist_ok=True)
            lines = [
                line.value for hunk in patched_file for line in hunk if line.is_added
            ]
            file_path.write_text("".join(lines), encoding="utf-8")
            modified.append(rel_path)
            continue

        original_lines = file_path.read_text(encoding="utf-8").splitlines(keepends=True)
        new_lines: List[str] = []
        cursor = 0

        for hunk in patched_file:
            hunk_start_idx = max(0, hunk.source_start - int(hunk.source_length > 0))
            while cursor < hunk_start_idx and cursor < len(original_lines):
                new_lines.append(original_lines[cursor])
                cursor += 1

            for line in hunk:
                if line.is_context:
                    if cursor < len(original_lines):
                        new_lines.append(original_lines[cursor])
                        cursor += 1
                    else:
                        new_lines.append(line.value)
                elif line.is_removed:
                    cursor += 1
                elif line.is_added:
                    new_lines.append(line.value)

        while cursor < len(original_lines):
            new_lines.append(original_lines[cursor])
            cursor += 1

        file_path.write_text("".join(new_lines), encoding="utf-8")
        modified.append(rel_path)

    return modified


def validate_patch_in_sandbox(
    source_repo_dir: Path,
    patch_diff: str,
) -> Dict[str, Any]:
    """
    Create an isolated temporary environment, run baseline pytest, apply the patch,
    run pytest + pip-audit in an isolated Docker container (no network, non-root,
    resource limits, no Docker socket), compare results, and destroy temp env.
    """
    settings = get_settings()
    temp_root = Path(tempfile.mkdtemp(prefix="patchguard_sandbox_"))

    try:
        baseline_dir = temp_root / "baseline"
        patched_dir = temp_root / "patched"

        shutil.copytree(
            source_repo_dir,
            baseline_dir,
            ignore=shutil.ignore_patterns(".git", "__pycache__", ".pytest_cache", ".venv", "venv"),
        )
        shutil.copytree(baseline_dir, patched_dir)

        # Apply patch only to patched_dir
        applied_files = apply_unified_diff_to_dir(patched_dir, patch_diff)

        docker_ok = settings.DOCKER_ENABLED and is_docker_available()
        image_ready = docker_ok and _docker_image_exists(settings.SANDBOX_IMAGE)

        if docker_ok and image_ready:
            execution_mode = "docker_sandbox"
            baseline_run = _run_pytest_in_docker(baseline_dir, settings)
            patched_run = _run_pytest_in_docker(patched_dir, settings)
            pip_audit_res = _run_pip_audit_in_docker(patched_dir, settings)
        else:
            reason = (
                "Docker daemon not reachable"
                if not docker_ok
                else f"Sandbox image '{settings.SANDBOX_IMAGE}' not built"
            )
            logger.warning("Docker sandbox unavailable (%s); using isolated temp-dir subprocess.", reason)
            execution_mode = "isolated_tempdir_fallback"
            baseline_run = _run_pytest_subprocess(baseline_dir, settings.SANDBOX_TIMEOUT_SECONDS)
            patched_run = _run_pytest_subprocess(patched_dir, settings.SANDBOX_TIMEOUT_SECONDS)
            pip_audit_res = run_pip_audit(patched_dir, timeout_seconds=45)

        baseline_failed = baseline_run["exit_code"] != 0
        patched_passed = patched_run["exit_code"] == 0

        return {
            "execution_mode": execution_mode,
            "passed": patched_passed,
            "applied_files": applied_files,
            "baseline": baseline_run,
            "patched": patched_run,
            "improvement_verified": baseline_failed and patched_passed,
            "pip_audit": pip_audit_res,
            "security_controls": {
                "non_root_user": execution_mode == "docker_sandbox",
                "network_disabled": execution_mode == "docker_sandbox",
                "no_docker_socket": True,
                "privileged": False,
                "memory_limit": settings.SANDBOX_MEMORY_LIMIT,
                "timeout_seconds": settings.SANDBOX_TIMEOUT_SECONDS,
            },
        }
    finally:
        shutil.rmtree(temp_root, ignore_errors=True)


def _docker_image_exists(image: str) -> bool:
    try:
        proc = subprocess.run(
            ["docker", "image", "inspect", image],
            capture_output=True,
            text=True,
            timeout=5,
        )
        return proc.returncode == 0
    except Exception:
        return False


def _run_pytest_in_docker(workspace: Path, settings: Any) -> Dict[str, Any]:
    cmd = [
        "docker", "run", "--rm",
        "--network=none",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges:true",
        f"--memory={settings.SANDBOX_MEMORY_LIMIT}",
        f"--cpu-quota={settings.SANDBOX_CPU_QUOTA}",
        f"--pids-limit={settings.SANDBOX_PIDS_LIMIT}",
        "--user=1000:1000",
        "-v", f"{workspace.resolve()}:/workspace:ro",
        "-w", "/workspace",
        settings.SANDBOX_IMAGE,
        "python", "-m", "pytest", "-v", "--tb=short", "-o", "cache_dir=/tmp/pytest_cache",
    ]
    return _exec_command(cmd, timeout=settings.SANDBOX_TIMEOUT_SECONDS)


def _run_pip_audit_in_docker(workspace: Path, settings: Any) -> Dict[str, Any]:
    req_file = workspace / "requirements.txt"
    if not req_file.exists():
        return {
            "executed": False,
            "passed": True,
            "vulnerabilities": [],
            "vulnerability_count": 0,
            "summary": "No requirements.txt found.",
        }
    # pip-audit needs vulnerability DB or local cache; in offline --network=none container we try local cache
    cmd = [
        "docker", "run", "--rm",
        "--network=none",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges:true",
        f"--memory={settings.SANDBOX_MEMORY_LIMIT}",
        "--user=1000:1000",
        "-v", f"{workspace.resolve()}:/workspace:ro",
        "-w", "/workspace",
        settings.SANDBOX_IMAGE,
        "pip-audit", "-r", "requirements.txt", "--progress-spinner", "off",
    ]
    res = _exec_command(cmd, timeout=45)
    if res["exit_code"] == 0:
        return {
            "executed": True,
            "passed": True,
            "vulnerabilities": [],
            "vulnerability_count": 0,
            "summary": "pip-audit passed inside sandbox.",
        }
    return run_pip_audit(workspace, timeout_seconds=45)


def _run_pytest_subprocess(workspace: Path, timeout: int) -> Dict[str, Any]:
    cmd = [sys.executable, "-m", "pytest", "-v", "--tb=short"]
    env = os.environ.copy()
    env["PYTHONPATH"] = str(workspace)
    return _exec_command(cmd, cwd=workspace, timeout=timeout, env=env)


def _exec_command(
    cmd: List[str],
    cwd: Path | None = None,
    timeout: int = 90,
    env: Dict[str, str] | None = None,
) -> Dict[str, Any]:
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd) if cwd else None,
            env=env,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        out, _ = redact_secrets(f"{proc.stdout}\n{proc.stderr}".strip())
        return {
            "exit_code": proc.returncode,
            "passed": proc.returncode == 0,
            "output": out[:12000],
            "timed_out": False,
        }
    except subprocess.TimeoutExpired:
        return {
            "exit_code": 124,
            "passed": False,
            "output": f"Execution timed out after {timeout}s.",
            "timed_out": True,
        }
    except Exception as exc:
        return {
            "exit_code": 1,
            "passed": False,
            "output": f"Execution failed: {exc}",
            "timed_out": False,
        }
