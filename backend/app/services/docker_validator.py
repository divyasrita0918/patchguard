"""Isolated Docker sandbox execution for validating patches safely."""

import logging
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List

from unidiff import PatchSet

from app.config import get_settings
from app.services.security_scanner import redact_secrets, run_pip_audit

logger = logging.getLogger(__name__)

_DOCKER_STATUS_CACHE: tuple[float, bool] | None = None
_DOCKER_STATUS_TTL_SECONDS = 20.0


def is_docker_available(use_cache: bool = True) -> bool:
    """Return True if Docker CLI and daemon are reachable (short TTL cache for UI status)."""
    global _DOCKER_STATUS_CACHE
    now = time.monotonic()
    if use_cache and _DOCKER_STATUS_CACHE is not None:
        ts, cached_val = _DOCKER_STATUS_CACHE
        if (now - ts) < _DOCKER_STATUS_TTL_SECONDS:
            return cached_val
    try:
        proc = subprocess.run(
            ["docker", "info", "--format", "{{.ServerVersion}}"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        ok = proc.returncode == 0
    except Exception:
        ok = False
    _DOCKER_STATUS_CACHE = (now, ok)
    return ok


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
            if hunk_start_idx > len(original_lines):
                raise ValueError(
                    f"Patch conflict in {rel_path}: hunk start line {hunk.source_start} exceeds file length."
                )
            while cursor < hunk_start_idx and cursor < len(original_lines):
                new_lines.append(original_lines[cursor])
                cursor += 1

            for line in hunk:
                if line.is_context:
                    if cursor >= len(original_lines):
                        raise ValueError(
                            f"Patch conflict in {rel_path}: unexpected EOF at context line."
                        )
                    if original_lines[cursor].rstrip("\r\n") != line.value.rstrip("\r\n"):
                        raise ValueError(
                            f"Patch conflict in {rel_path}: context mismatch at line {cursor + 1}."
                        )
                    new_lines.append(original_lines[cursor])
                    cursor += 1
                elif line.is_removed:
                    if cursor >= len(original_lines):
                        raise ValueError(
                            f"Patch conflict in {rel_path}: unexpected EOF at removed line."
                        )
                    if original_lines[cursor].rstrip("\r\n") != line.value.rstrip("\r\n"):
                        raise ValueError(
                            f"Patch conflict in {rel_path}: removed line mismatch at line {cursor + 1}."
                        )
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

        docker_ok = settings.DOCKER_ENABLED and is_docker_available(use_cache=False)
        image_ready = docker_ok and _docker_image_exists(settings.SANDBOX_IMAGE)
        fallback_reason: str | None = None

        if docker_ok and image_ready:
            execution_mode = "docker_sandbox"
            wheelhouse_dir = _prepare_sandbox_wheelhouse(patched_dir, temp_root, settings)
            baseline_run = _run_pytest_in_docker(baseline_dir, settings, wheelhouse_dir=wheelhouse_dir)
            patched_run = _run_pytest_in_docker(patched_dir, settings, wheelhouse_dir=wheelhouse_dir)
            pip_audit_res = _run_pip_audit_in_docker(patched_dir, settings)
        else:
            if not settings.DOCKER_ENABLED:
                fallback_reason = "DOCKER_ENABLED is set to false"
            elif not docker_ok:
                fallback_reason = "Docker daemon not reachable"
            else:
                fallback_reason = f"Sandbox image '{settings.SANDBOX_IMAGE}' not built"

            if settings.REQUIRE_DOCKER_SANDBOX:
                raise RuntimeError(
                    f"Strict Docker sandbox required (REQUIRE_DOCKER_SANDBOX=true), "
                    f"but unavailable: {fallback_reason}."
                )

            logger.warning(
                "Docker sandbox unavailable (%s); using isolated temp-dir subprocess.",
                fallback_reason,
            )
            execution_mode = "isolated_tempdir_fallback"
            baseline_run = _run_pytest_subprocess(baseline_dir, settings.SANDBOX_TIMEOUT_SECONDS)
            patched_run = _run_pytest_subprocess(patched_dir, settings.SANDBOX_TIMEOUT_SECONDS)
            pip_audit_res = run_pip_audit(patched_dir, timeout_seconds=45)

        baseline_failed = baseline_run["exit_code"] != 0
        patched_passed = patched_run["exit_code"] == 0

        baseline_metrics = _parse_pytest_summary(baseline_run.get("output", ""), baseline_run["exit_code"])
        patched_metrics = _parse_pytest_summary(patched_run.get("output", ""), patched_run["exit_code"])
        baseline_run["test_metrics"] = baseline_metrics
        patched_run["test_metrics"] = patched_metrics

        health_comparison = {
            "before_pct": baseline_metrics["pass_rate"],
            "after_pct": patched_metrics["pass_rate"],
            "delta_pct": round(patched_metrics["pass_rate"] - baseline_metrics["pass_rate"], 1),
            "before_passed": baseline_metrics["passed"],
            "before_total": baseline_metrics["executed"],
            "after_passed": patched_metrics["passed"],
            "after_total": patched_metrics["executed"],
            "before_collection_error": baseline_metrics["collection_error"],
            "after_collection_error": patched_metrics["collection_error"],
        }

        return {
            "execution_mode": execution_mode,
            "fallback_reason": fallback_reason,
            "passed": patched_passed,
            "applied_files": applied_files,
            "baseline": baseline_run,
            "patched": patched_run,
            "health_comparison": health_comparison,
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


def _parse_pytest_summary(output: str, exit_code: int) -> Dict[str, Any]:
    """Parse exact test counts and pass rate percentage from pytest output."""
    counts = {
        "passed": 0,
        "failed": 0,
        "errors": 0,
        "skipped": 0,
    }
    summary_matches = re.findall(r"=+\s*([^\n=]+?)\s+in\s+[\d.]+s\s*=+", output or "")
    if summary_matches:
        summary_line = summary_matches[-1]
        for count_str, label in re.findall(r"(\d+)\s+(passed|failed|errors?|skipped)", summary_line):
            key = "errors" if label.startswith("error") else label
            counts[key] += int(count_str)

    executed = counts["passed"] + counts["failed"] + counts["errors"]
    total = executed + counts["skipped"]
    collection_error = executed == 0 and exit_code != 0

    if executed > 0:
        pass_rate = round((counts["passed"] / executed) * 100, 1)
    elif exit_code == 0 and total > 0:
        pass_rate = 100.0
    elif exit_code == 0:
        pass_rate = 100.0
    else:
        pass_rate = 0.0

    return {
        "passed": counts["passed"],
        "failed": counts["failed"],
        "errors": counts["errors"],
        "skipped": counts["skipped"],
        "executed": executed,
        "total": total,
        "pass_rate": pass_rate,
        "collection_error": collection_error,
    }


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


def _has_requirements(req_file: Path) -> bool:
    if not req_file.is_file():
        return False
    for line in req_file.read_text(encoding="utf-8", errors="replace").splitlines():
        stripped = line.strip()
        if stripped and not stripped.startswith("#"):
            return True
    return False


def _prepare_sandbox_wheelhouse(workspace: Path, temp_root: Path, settings: Any) -> Path | None:
    """Return a wheelhouse directory for offline dependency installation inside --network=none."""
    req_file = workspace / "requirements.txt"
    if not _has_requirements(req_file):
        return None

    configured_dir = (getattr(settings, "SANDBOX_WHEELHOUSE_DIR", "") or "").strip()
    if configured_dir:
        candidate = Path(configured_dir)
        if candidate.is_dir():
            return candidate

    if not getattr(settings, "SANDBOX_PREFETCH_WHEELS", True):
        return None

    wheelhouse_dir = temp_root / "wheelhouse"
    wheelhouse_dir.mkdir(parents=True, exist_ok=True)
    try:
        proc = subprocess.run(
            [
                sys.executable,
                "-m",
                "pip",
                "download",
                "--only-binary=:all:",
                "--quiet",
                "-r",
                str(req_file),
                "-d",
                str(wheelhouse_dir),
            ],
            capture_output=True,
            text=True,
            timeout=60,
        )
        if proc.returncode == 0 and any(wheelhouse_dir.iterdir()):
            return wheelhouse_dir
        logger.debug("Wheel prefetch did not produce wheels: %s", proc.stderr[:300])
    except Exception as exc:
        logger.debug("Wheel prefetch skipped: %s", exc)
    return None


def _run_pytest_in_docker(
    workspace: Path,
    settings: Any,
    wheelhouse_dir: Path | None = None,
) -> Dict[str, Any]:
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
    ]
    if wheelhouse_dir is not None and _has_requirements(workspace / "requirements.txt"):
        cmd.extend(["-v", f"{wheelhouse_dir.resolve()}:/wheelhouse:ro"])
        cmd.extend([
            settings.SANDBOX_IMAGE,
            "sh",
            "-c",
            (
                "pip install --quiet --no-index --find-links=/wheelhouse "
                "--target=/tmp/deps -r /workspace/requirements.txt && "
                "PYTHONPATH=/workspace:/tmp/deps python -m pytest -v --tb=short "
                "-o cache_dir=/tmp/pytest_cache"
            ),
        ])
    else:
        cmd.extend([
            settings.SANDBOX_IMAGE,
            "python", "-m", "pytest", "-v", "--tb=short", "-o", "cache_dir=/tmp/pytest_cache",
        ])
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
            "execution_mode": "docker_sandbox",
            "vulnerabilities": [],
            "vulnerability_count": 0,
            "summary": "pip-audit passed inside sandbox.",
        }
    host_res = run_pip_audit(workspace, timeout_seconds=45)
    host_res["execution_mode"] = "host_online_fallback"
    return host_res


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
