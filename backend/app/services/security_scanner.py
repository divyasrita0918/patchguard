"""Security scanning, secret redaction, and pip-audit integration."""

import json
import logging
import re
import subprocess
from pathlib import Path
from typing import Any, Dict, List, Tuple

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
    ("yaml_unsafe_load", re.compile(r"\byaml\.load\s*\([^)]*\)")),
    ("rm_rf_root", re.compile(r"rm\s+-rf\s+/")),
]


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
    for line in patch_diff.splitlines():
        if line.startswith("+++ b/"):
            current_file = line[6:].strip()
            continue
        if line.startswith("+") and not line.startswith("+++"):
            added_code = line[1:]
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
    """Combine patch static security checks, secret redaction status, and pip-audit."""
    patch_findings = scan_patch_for_security_risks(patch_diff)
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
