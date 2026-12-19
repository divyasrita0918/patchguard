from app.services.patch_preparation import prepare_patch


def test_duplicate_multi_file_recount(tmp_path):
    (tmp_path / "a.py").write_text("one\ntwo\n")
    (tmp_path / "b.py").write_text("three\n")
    diff = ("--- a/a.py\n+++ b/a.py\n@@ -1,4 +1,6 @@\n one\n+extra\n two\n"
            "--- a/b.py\n+++ b/b.py\n@@ -1,4 +1,7 @@\n-three\n+four\n")
    result, report = prepare_patch(diff * 2, tmp_path)
    assert report["valid"], report
    assert report["files_modified"] == ["a.py", "b.py"]
    assert result.count("@@ -1,2 +1,3 @@") == 1


def test_stale_source_rejected(tmp_path):
    (tmp_path / "a.py").write_text("actual\n")
    _, report = prepare_patch("--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-stale\n+new\n", tmp_path)
    assert not report["valid"]
    assert report["errors"][0].startswith("Source mismatch")


def test_recount_preserves_policy_checks(tmp_path):
    _, report = prepare_patch("--- a/.env\n+++ b/.env\n@@ -1,7 +1,9 @@\n-old\n+new\n", tmp_path)
    assert not report["valid"]
    assert "forbidden" in report["errors"][0]


def test_fourteen_repeated_noops_trigger_regeneration(tmp_path):
    same = "--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-old\n+old\n"
    _, report = prepare_patch(same * 13 + same + " partial\n", tmp_path)
    assert not report["valid"]
    assert report["errors"][0].startswith("Invalid unified diff format: no effective changes")


def test_distinct_files_still_limited(tmp_path):
    diff = "".join(f"--- a/{i}.py\n+++ b/{i}.py\n@@ -1 +1 @@\n-old\n+new\n" for i in range(22))
    _, report = prepare_patch(diff, tmp_path)
    assert not report["valid"]
    assert "22 files" in report["errors"][0]


def test_remote_source_uses_requested_ref(tmp_path, monkeypatch):
    from unittest.mock import Mock
    from app.workers import pipeline_worker as worker

    client = Mock(is_configured=True)
    client.get_file_content.return_value = {"content": "remote"}
    monkeypatch.setattr(worker, "GitHubClient", lambda: client)
    monkeypatch.setattr(worker.tempfile, "mkdtemp", lambda **kwargs: str(tmp_path))
    repo, _ = worker._resolve_repo_workspace("org/project", "abc123", None, ["app.py"], False)
    assert (repo / "app.py").read_text() == "remote"
    client.get_file_content.assert_called_once_with("org/project", "app.py", ref="abc123")


def test_shifted_hunk_offset_realigned_for_double_blank_lines(tmp_path):
    (tmp_path / "app").mkdir()
    (tmp_path / "app" / "parser.py").write_text(
        '"""JSON parsing helper."""\n'
        "\n"
        "import json\n"
        "from typing import Any, Dict\n"
        "\n"
        "\n"
        "def safe_parse_json(raw: str) -> Dict[str, Any]:\n"
        '    """Parse JSON safely."""\n'
        "    return json.loads(raw)\n",
        encoding="utf-8",
    )
    shifted_diff = (
        "--- a/app/parser.py\n"
        "+++ b/app/parser.py\n"
        "@@ -5,4 +5,7 @@\n"
        " \n"
        " def safe_parse_json(raw: str) -> Dict[str, Any]:\n"
        '     """Parse JSON safely."""\n'
        "-    return json.loads(raw)\n"
        "+    try:\n"
        "+        return json.loads(raw)\n"
        "+    except json.JSONDecodeError:\n"
        "+        return {}\n"
    )
    result, report = prepare_patch(shifted_diff, tmp_path)
    assert report["valid"], report
    assert "@@ -6,4 +6,7 @@" in result


def test_remote_source_fetches_package_init_on_fallback(tmp_path, monkeypatch):
    from unittest.mock import Mock
    from app.workers import pipeline_worker as worker

    client = Mock(is_configured=True)
    client.download_repo_archive.return_value = False
    client.get_file_content.side_effect = lambda repo, path, ref: {"content": f"#{path}"}
    monkeypatch.setattr(worker, "GitHubClient", lambda: client)
    monkeypatch.setattr(worker.tempfile, "mkdtemp", lambda **kwargs: str(tmp_path))

    repo, _ = worker._resolve_repo_workspace("org/project", "abc123", None, ["app/parser.py"], False)
    assert (repo / "app" / "parser.py").read_text() == "#app/parser.py"
    assert (repo / "app" / "__init__.py").read_text() == "#app/__init__.py"


def test_github_client_download_repo_archive(tmp_path):
    import io
    import zipfile
    from unittest.mock import Mock
    from app.services.github_client import GitHubClient

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("org-proj-abc123/app.py", "def divide(a, b):\n    return a / b\n")
        zf.writestr("org-proj-abc123/app/__init__.py", "")
        zf.writestr("org-proj-abc123/app/parser.py", "import json\n")
        zf.writestr("org-proj-abc123/.git/HEAD", "ref: refs/heads/main\n")

    client = GitHubClient(token="ghp_testtoken12345678901234567890")
    client._request = Mock(return_value=Mock(content=buf.getvalue()))

    ok = client.download_repo_archive("org/proj", "abc123", tmp_path)
    assert ok is True
    assert (tmp_path / "app.py").exists()
    assert (tmp_path / "app" / "__init__.py").exists()
    assert (tmp_path / "app" / "parser.py").exists()
    assert not (tmp_path / ".git").exists()


def test_read_affected_files_includes_up_to_ten_files(tmp_path):
    from app.services.claude_patcher import _read_affected_files

    paths = []
    for i in range(8):
        name = f"mod_{i}.py"
        (tmp_path / name).write_text(f"val = {i}\n", encoding="utf-8")
        paths.append(name)

    ctx = _read_affected_files(tmp_path, paths)
    for name in paths:
        assert f"=== FILE: {name} ===" in ctx


def test_read_affected_files_discovers_imported_source_module(tmp_path):
    from app.services.claude_patcher import _read_affected_files

    (tmp_path / "app").mkdir()
    (tmp_path / "tests").mkdir()
    (tmp_path / "app" / "__init__.py").write_text("", encoding="utf-8")
    (tmp_path / "app" / "calculator.py").write_text("def add(a, b):\n    return a - b\n", encoding="utf-8")
    (tmp_path / "tests" / "test_calculator.py").write_text(
        "from app.calculator import add\n\ndef test_add():\n    assert add(2, 3) == 5\n",
        encoding="utf-8",
    )

    ctx = _read_affected_files(tmp_path, ["tests/test_calculator.py"])
    assert "=== FILE: app/calculator.py ===" in ctx
    assert ctx.index("=== FILE: app/calculator.py ===") < ctx.index("=== FILE: tests/test_calculator.py ===")


def test_trailing_markdown_separator_stripped(tmp_path):
    (tmp_path / "app.py").write_text("x = 1\n", encoding="utf-8")
    diff = "--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-x = 1\n+x = 2\n---\n"
    result, report = prepare_patch(diff, tmp_path)
    assert report["valid"], report
    assert not result.endswith("---\n")


def test_github_client_download_repo_archive_extracts_large_data_files(tmp_path):
    import io
    import zipfile
    from unittest.mock import Mock
    from app.services.github_client import GitHubClient

    buf = io.BytesIO()
    payload = b"x" * 2_500_000
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("org-proj-abc123/app.py", "def ok():\n    return True\n")
        zf.writestr("org-proj-abc123/data/large_dataset.json", payload)

    client = GitHubClient(token="ghp_testtoken12345678901234567890")
    client._request = Mock(return_value=Mock(content=buf.getvalue()))

    default_dir = tmp_path / "default_limits"
    ok = client.download_repo_archive("org/proj", "abc123", default_dir)
    assert ok is True
    assert (default_dir / "app.py").exists()
    assert (default_dir / "data" / "large_dataset.json").stat().st_size == len(payload)

    capped_dir = tmp_path / "capped_limits"
    ok_capped = client.download_repo_archive(
        "org/proj",
        "abc123",
        capped_dir,
        max_file_bytes=2_000_000,
    )
    assert ok_capped is True
    assert (capped_dir / "app.py").exists()
    assert not (capped_dir / "data" / "large_dataset.json").exists()
