"""Security scanning, secret redaction, and pip-audit integration."""

import ast
import json
import logging
import re
import subprocess
import textwrap
from pathlib import Path
from typing import Any, Dict, List, Set, Tuple

from unidiff import PatchSet

logger = logging.getLogger(__name__)

# Patterns for secret redaction in logs and outputs
SECRET_PATTERNS: List[Tuple[str, re.Pattern[str]]] = [
    ("github_pat", re.compile(r"gh[pousr]_[A-Za-z0-9_]{20,255}")),
    ("github_fine_pat", re.compile(r"github_pat_[A-Za-z0-9_]{20,255}")),
    ("openai_or_anthropic_key", re.compile(r"sk-[A-Za-z0-9\-_]{20,255}")),
    ("google_api_key", re.compile(r"AIza[0-9A-Za-z\-_]{35}")),
    ("aws_access_key", re.compile(r"AKIA[0-9A-Z]{16}")),
    ("bearer_token", re.compile(r"(?i)Bearer\s+[A-Za-z0-9\-._~+/]+=*")),
    ("generic_secret_kv", re.compile(r"(?i)(api[_-]?key|token|secret|password|passwd|auth)\s*[:=]\s*['\"]?([A-Za-z0-9\-._~+/]{12,})['\"]?")),
    ("private_key_block", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----")),
]

# Dangerous code patterns in patches
DANGEROUS_CODE_PATTERNS: List[Tuple[str, re.Pattern[str]]] = [
    ("subprocess_shell_true", re.compile(r"subprocess\.(run|Popen|call|check_output)\([^)]*shell\s*=\s*True")),
    ("os_system", re.compile(r"\bos\.(system|popen)\s*\(")),
    ("eval_or_exec", re.compile(r"\b(eval|exec)\s*\(")),
    ("curl_pipe_sh", re.compile(r"(curl|wget)\s+[^\n]*\|\s*(sh|bash)")),
    ("pickle_loads", re.compile(r"\bpickle\.(loads|load)\s*\(")),
    ("yaml_unsafe_load", re.compile(r"\byaml\.load\s*\((?![^)]*Loader\s*=\s*(?:yaml\.)?C?SafeLoader)[^)]*\)")),
    ("rm_rf_root", re.compile(r"rm\s+-rf\s+/")),
]

DANGEROUS_GETATTR_NAMES = {"system", "popen", "eval", "exec", "loads", "load", "__import__"}


def redact_secrets(text: str) -> Tuple[str, int]:
    """Redact known secret patterns from text. Returns (redacted_text, count)."""
    if not text:
        return "", 0

    redacted = text
    total_redactions = 0

    for label, pattern in SECRET_PATTERNS:
        matches = list(pattern.finditer(redacted))
        if matches:
            total_redactions += len(matches)
            if label == "generic_secret_kv":
                redacted = pattern.sub(lambda m: f"{m.group(1)}=[REDACTED:{label}]", redacted)
            else:
                redacted = pattern.sub(f"[REDACTED:{label}]", redacted)

    return redacted, total_redactions


def scan_patch_for_security_risks(patch_diff: str) -> List[Dict[str, str]]:
    """Scan added lines in a unified diff for dangerous code patterns."""
    findings: List[Dict[str, str]] = []
    if not patch_diff:
        return findings

    current_file = "unknown"
    added_py_lines: Dict[str, List[str]] = {}
    for line in patch_diff.splitlines():
        if line.startswith("+++ b/"):
            current_file = line[6:].strip()
            continue
        if line.startswith("+") and not line.startswith("+++"):
            added_code = line[1:]
            if current_file.endswith(".py"):
                added_py_lines.setdefault(current_file, []).append(added_code)
            for rule_name, pattern in DANGEROUS_CODE_PATTERNS:
                if pattern.search(added_code):
                    findings.append(
                        {
                            "rule": rule_name,
                            "file": current_file,
                            "severity": "HIGH",
                            "snippet": added_code.strip()[:120],
                        }
                    )

    seen_keys = {(f["rule"], f["file"]) for f in findings}
    for py_file, lines in added_py_lines.items():
        snippet_src = textwrap.dedent("\n".join(lines))
        for af in scan_python_ast_for_security_risks(snippet_src, py_file):
            if (af["rule"], af["file"]) not in seen_keys:
                seen_keys.add((af["rule"], af["file"]))
                findings.append(af)
    return findings


def _dotted_name(node: ast.AST) -> str:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        prefix = _dotted_name(node.value)
        return f"{prefix}.{node.attr}" if prefix else node.attr
    return ""


def scan_python_ast_for_security_risks(
    source_code: str,
    file_path: str,
    target_lines: Set[int] | None = None,
) -> List[Dict[str, str]]:
    """Analyze Python AST for dangerous calls (multi-line or obfuscated), optionally scoped to target_lines."""
    if not source_code.strip():
        return []
    try:
        tree = ast.parse(source_code)
    except SyntaxError:
        return []

    lines = source_code.splitlines()
    findings: List[Dict[str, str]] = []

    def _snippet(node: ast.AST) -> str:
        start = getattr(node, "lineno", 1) - 1
        end = getattr(node, "end_lineno", start + 1)
        return " ".join(line.strip() for line in lines[start:end])[:120]

    def _in_scope(node: ast.AST) -> bool:
        if target_lines is None:
            return True
        start = getattr(node, "lineno", 0)
        end = getattr(node, "end_lineno", start)
        return any(ln in target_lines for ln in range(start, end + 1))

    for node in ast.walk(tree):
        if not isinstance(node, ast.Call) or not _in_scope(node):
            continue

        callee = _dotted_name(node.func)
        rule: str | None = None

        if callee in ("eval", "exec", "__import__"):
            rule = "eval_or_exec"
        elif callee in ("os.system", "os.popen"):
            rule = "os_system"
        elif callee in ("pickle.load", "pickle.loads"):
            rule = "pickle_loads"
        elif callee in ("subprocess.getoutput", "subprocess.getstatusoutput"):
            rule = "subprocess_shell_true"
        elif callee in (
            "subprocess.run",
            "subprocess.Popen",
            "subprocess.call",
            "subprocess.check_call",
            "subprocess.check_output",
        ):
            for kw in node.keywords:
                if kw.arg == "shell" and isinstance(kw.value, ast.Constant) and kw.value.value is True:
                    rule = "subprocess_shell_true"
                    break
        elif callee == "yaml.load":
            safe_loader = False
            for kw in node.keywords:
                if kw.arg == "Loader" and _dotted_name(kw.value).endswith(("SafeLoader", "CSafeLoader")):
                    safe_loader = True
                    break
            if not safe_loader:
                rule = "yaml_unsafe_load"
        elif callee == "getattr" and len(node.args) >= 2:
            attr_arg = node.args[1]
            if isinstance(attr_arg, ast.Constant) and attr_arg.value in DANGEROUS_GETATTR_NAMES:
                rule = "dynamic_dangerous_attr"

        if rule:
            findings.append(
                {
                    "rule": rule,
                    "file": file_path,
                    "severity": "HIGH",
                    "snippet": _snippet(node),
                }
            )

    return findings


def scan_patched_files_ast(repo_dir: Path, patch_diff: str) -> List[Dict[str, str]]:
    """Reconstruct patched Python files in memory and run AST security checks on added/changed lines."""
    if not patch_diff or not repo_dir:
        return []
    try:
        patch_set = PatchSet(patch_diff)
    except Exception:
        return []

    findings: List[Dict[str, str]] = []
    repo_root = repo_dir.resolve()
    for pf in patch_set:
        if pf.is_removed_file or not pf.path.endswith(".py"):
            continue
        target_lines = {
            line.target_line_no
            for hunk in pf
            for line in hunk
            if line.is_added and line.target_line_no is not None
        }
        if not target_lines:
            continue

        if pf.is_added_file:
            patched_source = "".join(line.value for hunk in pf for line in hunk if line.is_added)
        else:
            src_path = (repo_dir / pf.path).resolve()
            if not src_path.is_relative_to(repo_root) or not src_path.is_file():
                continue
            orig_lines = src_path.read_text(encoding="utf-8", errors="replace").splitlines(keepends=True)
            new_lines: List[str] = []
            cursor = 0
            for hunk in pf:
                hunk_start_idx = max(0, hunk.source_start - int(hunk.source_length > 0))
                while cursor < hunk_start_idx and cursor < len(orig_lines):
                    new_lines.append(orig_lines[cursor])
                    cursor += 1
                for line in hunk:
                    if line.is_context:
                        if cursor < len(orig_lines):
                            new_lines.append(orig_lines[cursor])
                            cursor += 1
                        else:
                            new_lines.append(line.value)
                    elif line.is_removed:
                        cursor += 1
                    elif line.is_added:
                        new_lines.append(line.value)
            while cursor < len(orig_lines):
                new_lines.append(orig_lines[cursor])
                cursor += 1
            patched_source = "".join(new_lines)

        findings.extend(scan_python_ast_for_security_risks(patched_source, pf.path, target_lines=target_lines))
    return findings


def run_pip_audit(repo_dir: Path, timeout_seconds: int = 45) -> Dict[str, Any]:
    """Run pip-audit against requirements.txt in repo_dir if present."""
    req_file = repo_dir / "requirements.txt"
    if not req_file.exists():
        return {
            "executed": False,
            "passed": True,
            "vulnerabilities": [],
            "vulnerability_count": 0,
            "summary": "No requirements.txt found; skipped dependency audit.",
        }

    cmd = ["pip-audit", "-r", str(req_file), "--format", "json", "--progress-spinner", "off"]
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(repo_dir),
            capture_output=True,
            text=True,
            timeout=timeout_seconds,
        )
        vulnerabilities: List[Dict[str, Any]] = []
        raw_out = proc.stdout.strip()
        if raw_out:
            try:
                parsed = json.loads(raw_out)
                deps = parsed.get("dependencies", []) if isinstance(parsed, dict) else parsed
                for dep in deps:
                    for vuln in dep.get("vulns", []):
                        vulnerabilities.append(
                            {
                                "package": dep.get("name"),
                                "version": dep.get("version"),
                                "id": vuln.get("id"),
                                "fix_versions": vuln.get("fix_versions", []),
                                "description": (vuln.get("description") or "")[:300],
                            }
                        )
            except json.JSONDecodeError:
                logger.warning("Could not parse pip-audit JSON output")

        passed = proc.returncode == 0 and len(vulnerabilities) == 0
        return {
            "executed": True,
            "passed": passed,
            "vulnerabilities": vulnerabilities,
            "vulnerability_count": len(vulnerabilities),
            "summary": (
                "No known vulnerabilities detected by pip-audit."
                if passed
                else f"Detected {len(vulnerabilities)} dependency vulnerabilities."
            ),
            "stderr": redact_secrets(proc.stderr[:500])[0] if proc.stderr else "",
        }
    except FileNotFoundError:
        return {
            "executed": False,
            "passed": True,
            "vulnerabilities": [],
            "vulnerability_count": 0,
            "summary": "pip-audit binary not found in environment.",
        }
    except subprocess.TimeoutExpired:
        return {
            "executed": False,
            "passed": False,
            "vulnerabilities": [],
            "vulnerability_count": 0,
            "summary": f"pip-audit timed out after {timeout_seconds}s.",
        }


def run_security_scan(
    repo_dir: Path,
    patch_diff: str,
    secrets_redacted_count: int = 0,
    sandbox_pip_audit: Dict[str, Any] | None = None,
) -> Dict[str, Any]:
    """Combine patch static/AST security checks, secret redaction status, and pip-audit."""
    patch_findings = scan_patch_for_security_risks(patch_diff)
    ast_findings = scan_patched_files_ast(repo_dir, patch_diff)
    seen_keys = {(f["rule"], f["file"], f.get("snippet", "")) for f in patch_findings}
    for af in ast_findings:
        key = (af["rule"], af["file"], af.get("snippet", ""))
        if key not in seen_keys:
            seen_keys.add(key)
            patch_findings.append(af)
    dep_audit = sandbox_pip_audit if sandbox_pip_audit is not None else run_pip_audit(repo_dir)

    passed = len(patch_findings) == 0 and bool(dep_audit.get("passed", True))
    return {
        "passed": passed,
        "patch_security_findings": patch_findings,
        "patch_findings_count": len(patch_findings),
        "dependency_audit": dep_audit,
        "secrets_redacted_from_logs": secrets_redacted_count,
        "checks": [
            {
                "name": "Static Patch Security Scan",
                "status": "PASSED" if len(patch_findings) == 0 else "FAILED",
                "details": (
                    "No dangerous patterns (shell=True, eval, exec, etc.) found in patch."
                    if len(patch_findings) == 0
                    else f"Found {len(patch_findings)} dangerous pattern(s)."
                ),
            },
            {
                "name": "Dependency Vulnerability Scan (pip-audit)",
                "status": "PASSED" if dep_audit.get("passed", True) else "FAILED",
                "details": dep_audit.get("summary", "Completed"),
            },
            {
                "name": "Secret Redaction & Hygiene",
                "status": "PASSED",
                "details": f"Redacted {secrets_redacted_count} secret(s) from workflow logs.",
            },
        ],
    }
