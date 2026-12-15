"""Claude Code CLI integration for minimal unified diff patch generation."""

import difflib
import logging
import os
import shutil
import subprocess
from pathlib import Path
from typing import Any, Dict, List

from app.config import get_settings

logger = logging.getLogger(__name__)


def generate_patch_with_claude(
    repo_dir: Path,
    diagnosis: Dict[str, Any],
    doc_references: List[Dict[str, Any]],
    logs: str,
    is_demo: bool = False,
) -> Dict[str, Any]:
    """
    Generate a minimal unified diff patch using Claude Code CLI (`claude -p`).
    Falls back to explicit demo adapter only when credentials/CLI are unavailable and demo mode is allowed.
    """
    settings = get_settings()
    claude_bin = shutil.which(settings.CLAUDE_CLI_PATH)

    if settings.claude_configured and claude_bin:
        try:
            diff_text = _invoke_claude_cli(
                claude_bin=claude_bin,
                repo_dir=repo_dir,
                diagnosis=diagnosis,
                doc_references=doc_references,
                logs=logs,
                timeout=settings.AI_TIMEOUT_SECONDS,
                api_key=settings.ANTHROPIC_API_KEY,
            )
            if diff_text.strip():
                return {
                    "mode": "claude_code_cli",
                    "patch_diff": diff_text,
                    "summary": "Generated minimal unified diff via Claude Code CLI.",
                }
        except Exception as exc:
            logger.error("Claude Code CLI failed: %s", exc)
            if not settings.ALLOW_DEMO_MODE and not is_demo:
                raise RuntimeError(f"Claude Code CLI error: {exc}") from exc

    if not settings.ALLOW_DEMO_MODE and not is_demo:
        raise RuntimeError(
            "Claude Code CLI or ANTHROPIC_API_KEY is not configured and demo mode is disabled."
        )

    return _demo_generate_patch(
        repo_dir=repo_dir,
        diagnosis=diagnosis,
        reason="Claude Code CLI / ANTHROPIC_API_KEY not configured; using explicit demo adapter.",
    )


def _invoke_claude_cli(
    claude_bin: str,
    repo_dir: Path,
    diagnosis: Dict[str, Any],
    doc_references: List[Dict[str, Any]],
    logs: str,
    timeout: int,
    api_key: str,
) -> str:
    """Invoke Claude Code CLI in non-interactive print mode to produce a unified diff."""
    docs_text = "\n".join(f"- {d.get('title')}: {d.get('url')}" for d in doc_references[:3])
    prompt = (
        "You are PatchGuard's automated code repair agent. "
        "Generate ONLY a minimal, valid unified diff (git diff format starting with `diff --git` or `--- a/`). "
        "Do NOT include markdown fences or explanations. "
        "Only modify the minimal necessary lines in permitted source files.\n\n"
        f"Root Cause: {diagnosis.get('root_cause')}\n"
        f"Repair Approach: {diagnosis.get('repair_approach')}\n"
        f"Affected Files: {', '.join(diagnosis.get('affected_files', []))}\n"
        f"Documentation:\n{docs_text}\n\n"
        f"Failure Logs:\n{logs[:4000]}"
    )

    env = os.environ.copy()
    env["ANTHROPIC_API_KEY"] = api_key

    proc = subprocess.run(
        [claude_bin, "-p", prompt, "--output-format", "text"],
        cwd=str(repo_dir),
        env=env,
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"Claude CLI exited with {proc.returncode}: {proc.stderr[:400]}")

    output = proc.stdout.strip()
    # Strip accidental markdown code fences if present
    if output.startswith("```"):
        lines = output.splitlines()
        if lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        output = "\n".join(lines).strip()
    return output


def _demo_generate_patch(repo_dir: Path, diagnosis: Dict[str, Any], reason: str) -> Dict[str, Any]:
    """Generate a real unified diff against the sample repository file for demonstration."""
    calc_path = repo_dir / "app" / "calculator.py"
    if calc_path.exists():
        content = calc_path.read_text(encoding="utf-8")
        old_expr = "return round(price + (price * discount_percent / 100), 2)"
        new_expr = "return round(price - (price * discount_percent / 100), 2)"
        if old_expr in content:
            updated = content.replace(old_expr, new_expr, 1)
            diff_lines = list(
                difflib.unified_diff(
                    content.splitlines(keepends=True),
                    updated.splitlines(keepends=True),
                    fromfile="a/app/calculator.py",
                    tofile="b/app/calculator.py",
                    n=3,
                )
            )
            return {
                "mode": "demo_adapter",
                "demo_notice": reason,
                "patch_diff": "".join(diff_lines),
                "summary": "Generated minimal unified diff fixing discount operator in app/calculator.py.",
            }

    return {
        "mode": "demo_adapter",
        "demo_notice": reason,
        "patch_diff": (
            "--- a/app/calculator.py\n"
            "+++ b/app/calculator.py\n"
            "@@ -12,1 +12,1 @@\n"
            "-    return round(price + (price * discount_percent / 100), 2)\n"
            "+    return round(price - (price * discount_percent / 100), 2)\n"
        ),
        "summary": "Demo patch generated for app/calculator.py.",
    }
