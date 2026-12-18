"""Unified diff patch validation, path traversal protection, and before/after extraction."""

import posixpath
from pathlib import Path
from typing import Any, Dict, List

from unidiff import PatchSet

from app.config import get_settings
from app.services.security_scanner import (
    scan_patch_for_security_risks,
    scan_patched_files_ast,
)

FORBIDDEN_PATH_PREFIXES = (
    ".git/",
    ".github/workflows/",
    "secrets/",
)
FORBIDDEN_FILENAMES = {
    ".env",
    "id_rsa",
    "id_ed25519",
}
SAFE_ENV_TEMPLATES = {
    ".env.example",
    ".env.sample",
    ".env.template",
}


def validate_patch(patch_diff: str, repo_dir: Path | None = None) -> Dict[str, Any]:
    """
    Validate a unified diff against security and structural constraints.
    Returns validation report with `valid` boolean, `errors`, `files_modified`, and `before_after`.
    """
    settings = get_settings()
    errors: List[str] = []
    files_modified: List[str] = []

    if not patch_diff or not patch_diff.strip():
        return {
            "valid": False,
            "errors": ["Patch diff is empty."],
            "files_modified": [],
            "added_lines": 0,
            "removed_lines": 0,
            "before_after": [],
        }

    try:
        patch_set = PatchSet(patch_diff)
    except Exception as exc:
        return {
            "valid": False,
            "errors": [f"Invalid unified diff format: {exc}"],
            "files_modified": [],
            "added_lines": 0,
            "removed_lines": 0,
            "before_after": [],
        }

    if len(patch_set) == 0:
        errors.append("Patch contains no file modifications.")

    if len(patch_set) > settings.MAX_PATCH_FILES:
        errors.append(
            f"Patch modifies {len(patch_set)} files, exceeding limit of {settings.MAX_PATCH_FILES}."
        )

    total_added = 0
    total_removed = 0
    before_after: List[Dict[str, Any]] = []

    for patched_file in patch_set:
        rel_path = patched_file.path
        if not _is_safe_relative_path(rel_path):
            errors.append(f"Unsafe or forbidden file path detected: '{rel_path}'")
            continue

        if repo_dir is not None and patched_file.is_modified_file:
            target = (repo_dir / rel_path).resolve()
            try:
                target.relative_to(repo_dir.resolve())
            except ValueError:
                errors.append(f"Path traversal detected outside repository root: '{rel_path}'")
                continue

        files_modified.append(rel_path)
        total_added += patched_file.added
        total_removed += patched_file.removed

        before_lines: List[str] = []
        after_lines: List[str] = []
        for hunk in patched_file:
            for line in hunk:
                if line.is_context:
                    before_lines.append(line.value.rstrip("\n"))
                    after_lines.append(line.value.rstrip("\n"))
                elif line.is_removed:
                    before_lines.append(line.value.rstrip("\n"))
                elif line.is_added:
                    after_lines.append(line.value.rstrip("\n"))

        before_after.append(
            {
                "file": rel_path,
                "added": patched_file.added,
                "removed": patched_file.removed,
                "before": "\n".join(before_lines),
                "after": "\n".join(after_lines),
            }
        )

    if (total_added + total_removed) > settings.MAX_PATCH_LINES:
        errors.append(
            f"Patch changes {total_added + total_removed} lines, exceeding limit of {settings.MAX_PATCH_LINES}."
        )

    security_findings = scan_patch_for_security_risks(patch_diff)
    if repo_dir is not None and not errors:
        ast_findings = scan_patched_files_ast(repo_dir, patch_diff)
        seen_keys = {(f["rule"], f["file"], f.get("snippet", "")) for f in security_findings}
        for af in ast_findings:
            key = (af["rule"], af["file"], af.get("snippet", ""))
            if key not in seen_keys:
                seen_keys.add(key)
                security_findings.append(af)
    for finding in security_findings:
        errors.append(
            f"Security policy violation in {finding['file']}: {finding['rule']} ({finding['snippet']})"
        )

    return {
        "valid": len(errors) == 0,
        "errors": errors,
        "files_modified": files_modified,
        "added_lines": total_added,
        "removed_lines": total_removed,
        "before_after": before_after,
        "security_findings": security_findings,
    }


def _is_safe_relative_path(path_str: str) -> bool:
    """Reject absolute paths, Windows drive letters, null bytes, '..' traversal, and protected paths."""
    if not path_str or "\x00" in path_str:
        return False
    cleaned = path_str.replace("\\", "/").strip()
    if cleaned.startswith("/") or (len(cleaned) >= 2 and cleaned[1] == ":"):
        return False
    normalized = posixpath.normpath(cleaned)
    if normalized == ".." or normalized.startswith("../") or "/../" in normalized:
        return False

    lower = normalized.lower()
    if any(lower.startswith(prefix) for prefix in FORBIDDEN_PATH_PREFIXES):
        return False
    basename = posixpath.basename(lower)
    if basename in FORBIDDEN_FILENAMES:
        return False
    if basename.startswith(".env.") and basename not in SAFE_ENV_TEMPLATES:
        return False
    if any(part == ".env" or (part.startswith(".env.") and part not in SAFE_ENV_TEMPLATES) for part in lower.split("/")):
        return False
    return True
