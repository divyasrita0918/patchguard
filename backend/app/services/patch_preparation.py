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
        if not target.is_relative_to(repo.resolve()) or target in seen:
            errors.append(f"Unsafe or repeated patch target: {file.path}")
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
            start = hunk.source_start - int(bool(expected))
            if start < cursor or start > len(source) or source[start:start+len(expected)] != expected:
                errors.append(f"Source mismatch: {file.path} at line {hunk.source_start}. Copy exact source lines and offsets.")
                break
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
        if candidate == diff:
            return candidate, report
        canonical = "".join(rebuilt)
        return canonical, validate_patch(canonical, repo_dir=repo)
    report["valid"] = False
    return candidate, report
