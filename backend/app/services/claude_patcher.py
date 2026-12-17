"""Code patch generation via Claude Code CLI or Gemini API (zero-paid-API fallback)."""

import difflib
import logging
import os
import shutil
import subprocess
from pathlib import Path
from typing import Any, Dict, List

import httpx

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
    Generate a minimal unified diff patch.
    Priority:
      1. Darkbloom OpenAI-compatible API when DARKBLOOM_API_KEY is configured and AI_PROVIDER is auto/darkbloom.
      2. Claude Code CLI (`claude -p`) when ANTHROPIC_API_KEY + CLI are available.
      3. Google Gemini API (`GEMINI_API_KEY`) when configured.
      4. Explicit demo adapter when no AI credentials are configured and demo mode is allowed.
    """
    settings = get_settings()
    provider = settings.AI_PROVIDER.lower().strip()
    claude_bin = shutil.which(settings.CLAUDE_CLI_PATH)

    if settings.deepseek_configured and provider in ("auto", "deepseek"):
        try:
            diff_text = _invoke_openai_compatible_patcher(
                repo_dir=repo_dir,
                diagnosis=diagnosis,
                doc_references=doc_references,
                logs=logs,
                api_key=settings.effective_deepseek_api_key,
                base_url=settings.effective_deepseek_base_url,
                model=settings.DEEPSEEK_MODEL,
                timeout=settings.AI_TIMEOUT_SECONDS,
            )
            if diff_text.strip():
                return {
                    "mode": "deepseek_api_patcher",
                    "model": settings.DEEPSEEK_MODEL,
                    "patch_diff": diff_text,
                    "summary": f"Generated minimal unified diff via DeepSeek ({settings.DEEPSEEK_MODEL}).",
                }
        except Exception as exc:
            logger.error("DeepSeek patcher failed: %s", exc)
            if provider == "deepseek" and not settings.ALLOW_DEMO_MODE and not is_demo:
                raise RuntimeError(f"DeepSeek patcher error: {exc}") from exc

    if settings.darkbloom_configured and provider in ("auto", "darkbloom"):
        try:
            diff_text = _invoke_openai_compatible_patcher(
                repo_dir=repo_dir,
                diagnosis=diagnosis,
                doc_references=doc_references,
                logs=logs,
                api_key=settings.DARKBLOOM_API_KEY,
                base_url=settings.DARKBLOOM_BASE_URL,
                model=settings.DARKBLOOM_MODEL,
                timeout=settings.AI_TIMEOUT_SECONDS,
            )
            if diff_text.strip():
                return {
                    "mode": "darkbloom_api_patcher",
                    "model": settings.DARKBLOOM_MODEL,
                    "patch_diff": diff_text,
                    "summary": f"Generated minimal unified diff via Darkbloom ({settings.DARKBLOOM_MODEL}).",
                }
        except Exception as exc:
            logger.error("Darkbloom patcher failed: %s", exc)
            if provider == "darkbloom" and not settings.ALLOW_DEMO_MODE and not is_demo:
                raise RuntimeError(f"Darkbloom patcher error: {exc}") from exc

    if settings.claude_configured and claude_bin and provider in ("auto", "claude"):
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
            if not settings.gemini_configured and not settings.ALLOW_DEMO_MODE and not is_demo:
                raise RuntimeError(f"Claude Code CLI error: {exc}") from exc

    if settings.gemini_configured:
        try:
            diff_text = _invoke_gemini_patcher(
                repo_dir=repo_dir,
                diagnosis=diagnosis,
                doc_references=doc_references,
                logs=logs,
                api_key=settings.GEMINI_API_KEY,
                model=settings.GEMINI_MODEL,
                timeout=settings.AI_TIMEOUT_SECONDS,
            )
            if diff_text.strip():
                return {
                    "mode": "gemini_api_patcher",
                    "model": settings.GEMINI_MODEL,
                    "patch_diff": diff_text,
                    "summary": f"Generated minimal unified diff via Gemini ({settings.GEMINI_MODEL}).",
                }
        except Exception as exc:
            logger.error("Gemini patcher failed: %s", exc)
            if not settings.ALLOW_DEMO_MODE and not is_demo:
                raise RuntimeError(f"Gemini patcher error: {exc}") from exc

    if not settings.ALLOW_DEMO_MODE and not is_demo:
        raise RuntimeError(
            "Neither Claude Code CLI nor GEMINI_API_KEY is configured and demo mode is disabled."
        )

    return _demo_generate_patch(
        repo_dir=repo_dir,
        diagnosis=diagnosis,
        reason="No live AI patcher credentials configured; using explicit demo adapter.",
    )


def _strip_code_fences(text: str) -> str:
    output = text.lstrip().rstrip("\r\n")
    if output.startswith("```"):
        lines = output.splitlines()
        if lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        output = "\n".join(lines)
    return output


def _read_affected_files(repo_dir: Path, affected_files: List[str]) -> str:
    snippets: List[str] = []
    for rel_path in affected_files[:5]:
        cleaned = rel_path.replace("\\", "/").lstrip("/")
        if ".." in cleaned.split("/"):
            continue
        target = (repo_dir / cleaned).resolve()
        try:
            target.relative_to(repo_dir.resolve())
        except ValueError:
            continue
        if target.is_file():
            content = target.read_text(encoding="utf-8", errors="replace")[:6000]
            snippets.append(f"=== FILE: {cleaned} ===\n{content}")
    return "\n\n".join(snippets)


def _invoke_openai_compatible_patcher(
    repo_dir: Path,
    diagnosis: Dict[str, Any],
    doc_references: List[Dict[str, Any]],
    logs: str,
    api_key: str,
    base_url: str,
    model: str,
    timeout: int,
) -> str:
    """Use an OpenAI-compatible API (DeepSeek / Darkbloom) to generate a minimal unified diff."""
    files_context = _read_affected_files(repo_dir, diagnosis.get("affected_files", []))
    docs_text = "\n".join(f"- {d.get('title')}: {d.get('url')}" for d in doc_references[:3])
    prompt = (
        "You are PatchGuard's automated code repair engine.\n"
        "Output ONLY a valid unified diff (starting with `--- a/...` and `+++ b/...`) with exact line counts.\n"
        "Do NOT include markdown fences, prose, or explanations.\n"
        "Fix all failing tests in the supplied source. Emit each changed file once. Never repeat unchanged code as a removal and addition. Do not edit tests.\n\n"
        f"Root Cause: {diagnosis.get('root_cause')}\n"
        f"Repair Approach: {diagnosis.get('repair_approach')}\n"
        f"Documentation:\n{docs_text}\n\n"
        f"Repository Files:\n{files_context}\n\n"
        f"Failure Logs:\n{logs[:4000]}"
    )
    url = f"{base_url.rstrip('/')}/chat/completions"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": "Output only a valid unified diff. Include each file once. Copy context and removed lines exactly from source."},
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.1,
        "max_tokens": 2048,
    }
    with httpx.Client(timeout=timeout) as client:
        resp = client.post(url, headers=headers, json=payload)
    resp.raise_for_status()
    data = resp.json()
    raw_text = data["choices"][0]["message"]["content"]
    diff = _strip_code_fences(raw_text)
    if diff and not diff.endswith("\n"):
        diff += "\n"
    return diff


def _invoke_gemini_patcher(
    repo_dir: Path,
    diagnosis: Dict[str, Any],
    doc_references: List[Dict[str, Any]],
    logs: str,
    api_key: str,
    model: str,
    timeout: int,
) -> str:
    """Use Google Gemini API to generate a minimal unified diff from diagnosis and source files."""
    files_context = _read_affected_files(repo_dir, diagnosis.get("affected_files", []))
    docs_text = "\n".join(f"- {d.get('title')}: {d.get('url')}" for d in doc_references[:3])
    prompt = (
        "You are PatchGuard's automated code repair engine.\n"
        "Output ONLY a valid unified diff (starting with `--- a/...` and `+++ b/...`) with exact line counts.\n"
        "Do NOT include markdown fences, prose, or explanations.\n"
        "Fix all failing tests in the supplied source. Emit each changed file once. Never repeat unchanged code as a removal and addition. Do not edit tests.\n\n"
        f"Root Cause: {diagnosis.get('root_cause')}\n"
        f"Repair Approach: {diagnosis.get('repair_approach')}\n"
        f"Documentation:\n{docs_text}\n\n"
        f"Repository Files:\n{files_context}\n\n"
        f"Failure Logs:\n{logs[:4000]}"
    )
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.1},
    }
    with httpx.Client(timeout=timeout) as client:
        resp = client.post(url, params={"key": api_key}, json=payload)
    resp.raise_for_status()
    data = resp.json()
    raw_text = (
        data.get("candidates", [{}])[0]
        .get("content", {})
        .get("parts", [{}])[0]
        .get("text", "")
    )
    diff = _strip_code_fences(raw_text)
    if diff and not diff.endswith("\n"):
        diff += "\n"
    return diff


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

    return _strip_code_fences(proc.stdout)


def _demo_generate_patch(repo_dir: Path, diagnosis: Dict[str, Any], reason: str) -> Dict[str, Any]:
    """Generate a real unified diff against the sample repository file for demonstration."""
    calc_path = repo_dir / "app" / "calculator.py"
    if calc_path.exists():
        content = calc_path.read_text(encoding="utf-8")
        if "return a - b" in content:
            updated = content.replace("return a - b", "return a + b", 1)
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
                "summary": "Generated minimal unified diff fixing `add(a, b)` operator in app/calculator.py.",
            }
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
