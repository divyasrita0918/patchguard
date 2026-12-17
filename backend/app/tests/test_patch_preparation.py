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
    diff = "".join(f"--- a/{i}.py\n+++ b/{i}.py\n@@ -1 +1 @@\n-old\n+new\n" for i in range(14))
    _, report = prepare_patch(diff, tmp_path)
    assert not report["valid"]
    assert "14 files" in report["errors"][0]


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
