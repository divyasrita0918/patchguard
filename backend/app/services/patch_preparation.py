"""Prepare model-generated diffs before sandboxing. Keep policy checks mandatory."""
import difflib
import re
from pathlib import Path

from unidiff import PatchSet

from app.services.patch_validator import validate_patch


def recount(diff: str) -> str:
    lines = diff.replace("\r\n", "\n").splitlines(keepends=True)
    if not lines:
        return ""
    if not lines[-1].endswith("\n"):
        lines[-1] += "\n"
    while lines and lines[-1].strip() in ("---", "+++", "```"):
        lines.pop()
    if not lines:
        return ""
    while len(lines) % 2 == 0 and lines[:len(lines)//2] == lines[len(lines)//2:]:
        lines = lines[:len(lines)//2]

    i = 0
    while i < len(lines):
        header = re.fullmatch(r"@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)\n", lines[i])
        if not header:
            i += 1
            continue
        start = i
        i += 1
        old = new = 0
        while i < len(lines):
            line = lines[i]
            if line.startswith("--- ") and i+1 < len(lines) and lines[i+1].startswith("+++ "):
                break
            if line.startswith("\\ No newline"):
                i += 1
                continue
            if line[0] not in " +-":
                break
            old += line[0] != "+"
            new += line[0] != "-"
            i += 1
        if old or new:
            lines[start] = f"@@ -{header[1]},{old} +{header[2]},{new} @@{header[3]}\n"
    return "".join(lines)


def _locate_hunk_start(
    source: list[str],
    expected: list[str],
    approx_start: int,
    cursor: int,
) -> tuple[int | None, bool]:
    """Find exact or unambiguously shifted 0-based hunk start at or after cursor."""
    if not expected:
        return (approx_start, False) if cursor <= approx_start <= len(source) else (None, False)
    if cursor <= approx_start <= len(source) - len(expected):
        if source[approx_start:approx_start + len(expected)] == expected:
            return approx_start, False
    if not any(line.strip() for line in expected):
        return None, False

    matches = [
        idx
        for idx in range(cursor, len(source) - len(expected) + 1)
        if source[idx:idx + len(expected)] == expected
    ]
    if len(matches) == 1:
        if len(expected) >= 2 or abs(matches[0] - max(approx_start, cursor)) <= 20:
            return matches[0], True
    elif len(matches) > 1 and len(expected) >= 2:
        ranked = sorted(matches, key=lambda idx: abs(idx - approx_start))
        best_dist = abs(ranked[0] - approx_start)
        if best_dist <= 15 and best_dist < abs(ranked[1] - approx_start):
            return ranked[0], True
    return None, False


def prepare_patch(diff: str, repo: Path):
    candidate = recount(diff)
    # Deduplicate complete, byte-identical sections only. Never trim distinct edits.
    boundary = r"(?m)(?=^diff --git )" if candidate.startswith("diff --git ") else r"(?m)(?=^--- [^\n]+\n\+\+\+ [^\n]+\n@@ )"
    candidate = "".join(dict.fromkeys(re.split(boundary, candidate)))
    report = validate_patch(candidate, repo_dir=repo)
    if not report["valid"]:
        return candidate, report

    errors = report["errors"]
    seen = set()
    rebuilt = []
    adjusted = False
    files = PatchSet(candidate)
    if all(file.is_modified_file and all(
        [line.value for line in h if line.is_context or line.is_removed] ==
        [line.value for line in h if line.is_context or line.is_added]
        for h in file
    ) for file in files):
        report["valid"] = False
        errors.append("Invalid unified diff format: no effective changes. Replace faulty code with a different implementation.")
        return candidate, report

    for file in files:
        target = (repo / file.path).resolve()
        if not target.is_relative_to(repo.resolve()):
            errors.append(f"Unsafe patch target: {file.path}")
            continue
        if target in seen:
            errors.append(f"Repeated patch target: {file.path}. Emit each file only once.")
            continue
        seen.add(target)
        if file.is_added_file:
            rebuilt.append(str(file))
            if target.exists():
                errors.append(f"Source mismatch: {file.path} already exists")
            continue
        if not target.is_file():
            errors.append(f"Source mismatch: {file.path} missing from workspace")
            continue
        source = target.read_text(encoding="utf-8").splitlines()
        updated = []
        cursor = 0
        for hunk in file:
            expected = [line.value.rstrip("\n") for line in hunk if line.is_context or line.is_removed]
            approx_start = hunk.source_start - int(bool(expected))
            start, shifted = _locate_hunk_start(source, expected, approx_start, cursor)
            if start is None:
                errors.append(f"Source mismatch: {file.path} at line {hunk.source_start}. Copy exact source lines and offsets.")
                break
            adjusted = adjusted or shifted
            updated.extend(source[cursor:start])
            updated.extend(line.value.rstrip("\n") for line in hunk if line.is_context or line.is_added)
            cursor = start + len(expected)
        updated.extend(source[cursor:])
        if file.is_removed_file:
            if updated:
                errors.append(f"Source mismatch: incomplete removal of {file.path}")
            rebuilt.append(str(file))
        else:
            rebuilt.extend(difflib.unified_diff(
                [line + "\n" for line in source], [line + "\n" for line in updated],
                fromfile="a/" + file.path, tofile="b/" + file.path, n=3,
            ))
    if not report["added_lines"] and not report["removed_lines"]:
        errors.append("Invalid unified diff format: no edits found")
    if not errors:
        # Keep already correct, source-verified patches byte-for-byte for review.
        if not adjusted and candidate == diff:
            return candidate, report
        canonical = "".join(rebuilt)
        return canonical, validate_patch(canonical, repo_dir=repo)
    report["valid"] = False
    return candidate, report
