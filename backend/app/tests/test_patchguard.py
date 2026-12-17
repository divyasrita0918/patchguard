"""Unit and integration tests for PatchGuard."""

import hashlib
import hmac
import json
from pathlib import Path
from unittest.mock import MagicMock, patch

from app.config import get_settings
from app.models.models import JobStatus, Repository, WorkflowFailure
from app.services.claude_patcher import generate_patch_with_claude
from app.services.docker_validator import validate_patch_in_sandbox
from app.services.gemini_analyzer import analyze_failure_with_gemini
from app.services.patch_validator import validate_patch
from app.services.pr_creator import create_pull_request_for_failure
from app.services.security_scanner import redact_secrets, run_security_scan
from app.services.webhook_service import verify_github_signature


def _sign_payload(body: bytes, secret: str) -> str:
    digest = hmac.new(secret.encode("utf-8"), msg=body, digestmod=hashlib.sha256).hexdigest()
    return f"sha256={digest}"


def test_webhook_signature_verification():
    body = b'{"action":"completed"}'
    secret = "super-secret"
    valid_sig = _sign_payload(body, secret)

    assert verify_github_signature(body, valid_sig, secret=secret) is True
    assert verify_github_signature(body, "sha256=deadbeef", secret=secret) is False
    assert verify_github_signature(body, None, secret=secret) is False
    assert verify_github_signature(body, valid_sig, secret="") is False


def test_webhook_endpoint_rejects_invalid_signature(client):
    resp = client.post(
        "/api/webhooks/github",
        content=b"{}",
        headers={
            "X-GitHub-Event": "workflow_run",
            "X-Hub-Signature-256": "sha256=invalid",
        },
    )
    assert resp.status_code == 401


def test_webhook_deduplication_and_allowlist(client, db_session):
    payload = {
        "action": "completed",
        "workflow_run": {
            "id": 999001,
            "name": "CI Pipeline",
            "conclusion": "failure",
            "head_branch": "main",
            "head_sha": "abcdef1234567890",
            "html_url": "https://github.com/acme/demo/actions/runs/999001",
            "head_commit": {"message": "broken commit"},
        },
        "repository": {
            "full_name": "acme/demo",
            "default_branch": "main",
            "language": "Python",
        },
        "sender": {"login": "dev1"},
    }
    body = json.dumps(payload).encode("utf-8")
    sig = _sign_payload(body, "test-webhook-secret-123")
    headers = {
        "X-GitHub-Event": "workflow_run",
        "X-Hub-Signature-256": sig,
        "Content-Type": "application/json",
    }

    with patch("app.api.routes.run_repair_pipeline"):
        first = client.post("/api/webhooks/github", content=body, headers=headers)
        assert first.status_code == 200
        assert first.json()["status"] == "accepted"

        second = client.post("/api/webhooks/github", content=body, headers=headers)
        assert second.status_code == 200
        assert second.json()["status"] == "duplicate_ignored"


def test_secret_redaction():
    raw = "token=ghp_1234567890abcdefghij1234567890abcdef and key=AIzaSyA123456789012345678901234567890123"
    redacted, count = redact_secrets(raw)
    assert count >= 2
    assert "ghp_" not in redacted
    assert "AIzaSy" not in redacted
    assert "[REDACTED:" in redacted


def test_patch_validation_security_rules():
    valid_diff = (
        "--- a/app/calculator.py\n"
        "+++ b/app/calculator.py\n"
        "@@ -1,2 +1,2 @@\n"
        " def f():\n"
        "-    return 1\n"
        "+    return 2\n"
    )
    res_ok = validate_patch(valid_diff)
    assert res_ok["valid"] is True
    assert res_ok["files_modified"] == ["app/calculator.py"]

    traversal_diff = (
        "--- a/../../etc/passwd\n"
        "+++ b/../../etc/passwd\n"
        "@@ -1 +1 @@\n"
        "-a\n"
        "+b\n"
    )
    res_trav = validate_patch(traversal_diff)
    assert res_trav["valid"] is False

    dangerous_diff = (
        "--- a/app/calculator.py\n"
        "+++ b/app/calculator.py\n"
        "@@ -1,2 +1,3 @@\n"
        " def f():\n"
        "+    eval('__import__(\"os\").system(\"id\")')\n"
        "     return 1\n"
    )
    res_danger = validate_patch(dangerous_diff)
    assert res_danger["valid"] is False


def test_gemini_analyzer_mocked_real_api(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "dummy-key-for-mock-test")
    get_settings.cache_clear()

    mock_response = MagicMock()
    mock_response.raise_for_status.return_value = None
    mock_response.json.return_value = {
        "candidates": [
            {
                "content": {
                    "parts": [
                        {
                            "text": json.dumps(
                                {
                                    "root_cause": "Wrong arithmetic sign",
                                    "error_classification": "TEST_FAILURE",
                                    "affected_files": ["app/calculator.py"],
                                    "explanation": "Used + instead of -.",
                                    "repair_approach": "Replace + with -.",
                                    "confidence": 0.98,
                                    "search_keywords": ["pytest assertion"],
                                }
                            )
                        }
                    ]
                }
            }
        ]
    }

    with patch("app.services.gemini_analyzer.httpx.Client") as mock_client:
        mock_client.return_value.__enter__.return_value.post.return_value = mock_response
        diag = analyze_failure_with_gemini(
            logs="AssertionError: 120.0 == 80.0",
            repo_full_name="acme/demo",
            workflow_name="CI",
            branch="main",
        )
        assert diag["mode"] == "gemini_api"
        assert diag["confidence"] == 0.98
        assert diag["error_classification"] == "TEST_FAILURE"

    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    get_settings.cache_clear()


def test_darkbloom_analyzer_and_patcher(monkeypatch):
    monkeypatch.setenv("DARKBLOOM_API_KEY", "db-test-key")
    monkeypatch.setenv("AI_PROVIDER", "darkbloom")
    get_settings.cache_clear()

    diag_response = MagicMock()
    diag_response.raise_for_status.return_value = None
    diag_response.json.return_value = {
        "choices": [
            {
                "message": {
                    "content": json.dumps(
                        {
                            "root_cause": "Wrong arithmetic operator",
                            "error_classification": "TEST_FAILURE",
                            "affected_files": ["app/calculator.py"],
                            "explanation": "Used + instead of -.",
                            "repair_approach": "Replace + with -.",
                            "confidence": 0.95,
                            "search_keywords": ["pytest assertion"],
                        }
                    )
                }
            }
        ]
    }

    with patch("app.services.gemini_analyzer.httpx.Client") as mock_client:
        mock_client.return_value.__enter__.return_value.post.return_value = diag_response
        diag = analyze_failure_with_gemini(
            logs="AssertionError: 120.0 == 80.0",
            repo_full_name="acme/demo",
            workflow_name="CI",
            branch="main",
        )
        assert diag["mode"] == "darkbloom_api"
        assert diag["confidence"] == 0.95

    sample_repo = Path(__file__).resolve().parents[3] / "sample-repo"
    fake_diff = (
        "--- a/app/calculator.py\n"
        "+++ b/app/calculator.py\n"
        "@@ -9,5 +9,5 @@\n"
        " def calculate_discount(price: float, discount_percent: float) -> float:\n"
        "     \"\"\"Apply a percentage discount to price.\"\"\"\n"
        "     if price < 0 or not (0 <= discount_percent <= 100):\n"
        "         raise ValueError(\"Invalid price or discount percentage\")\n"
        "-    return round(price + (price * discount_percent / 100), 2)\n"
        "+    return round(price - (price * discount_percent / 100), 2)\n"
    )
    patch_response = MagicMock()
    patch_response.raise_for_status.return_value = None
    patch_response.json.return_value = {
        "choices": [{"message": {"content": fake_diff}}]
    }

    with patch("app.services.claude_patcher.httpx.Client") as mock_client:
        mock_client.return_value.__enter__.return_value.post.return_value = patch_response
        res = generate_patch_with_claude(
            repo_dir=sample_repo,
            diagnosis=diag,
            doc_references=[],
            logs="AssertionError",
        )
        assert res["mode"] == "darkbloom_api_patcher"
        assert "+    return round(price - (price * discount_percent / 100), 2)" in res["patch_diff"]

    monkeypatch.delenv("DARKBLOOM_API_KEY", raising=False)
    monkeypatch.delenv("AI_PROVIDER", raising=False)
    get_settings.cache_clear()


def test_deepseek_analyzer_and_patcher(monkeypatch):
    monkeypatch.setenv("API_KEY", "ds-test-key")
    monkeypatch.setenv("BASE_URL", "https://api.deepseek.com/v1")
    monkeypatch.setenv("DEEPSEEK_MODEL", "deepseek-chat")
    monkeypatch.setenv("AI_PROVIDER", "deepseek")
    get_settings.cache_clear()

    diag_response = MagicMock()
    diag_response.raise_for_status.return_value = None
    diag_response.json.return_value = {
        "choices": [
            {
                "message": {
                    "content": json.dumps(
                        {
                            "root_cause": "Wrong arithmetic operator",
                            "error_classification": "TEST_FAILURE",
                            "affected_files": ["app/calculator.py"],
                            "explanation": "Used + instead of -.",
                            "repair_approach": "Replace + with -.",
                            "confidence": 0.96,
                            "search_keywords": ["pytest assertion"],
                        }
                    )
                }
            }
        ]
    }

    with patch("app.services.gemini_analyzer.httpx.Client") as mock_client:
        mock_client.return_value.__enter__.return_value.post.return_value = diag_response
        diag = analyze_failure_with_gemini(
            logs="AssertionError: 120.0 == 80.0",
            repo_full_name="acme/demo",
            workflow_name="CI",
            branch="main",
        )
        assert diag["mode"] == "deepseek_api"
        assert diag["confidence"] == 0.96

    sample_repo = Path(__file__).resolve().parents[3] / "sample-repo"
    fake_diff = (
        "--- a/app/calculator.py\n"
        "+++ b/app/calculator.py\n"
        "@@ -9,5 +9,5 @@\n"
        " def calculate_discount(price: float, discount_percent: float) -> float:\n"
        "     \"\"\"Apply a percentage discount to price.\"\"\"\n"
        "     if price < 0 or not (0 <= discount_percent <= 100):\n"
        "         raise ValueError(\"Invalid price or discount percentage\")\n"
        "-    return round(price + (price * discount_percent / 100), 2)\n"
        "+    return round(price - (price * discount_percent / 100), 2)\n"
    )
    patch_response = MagicMock()
    patch_response.raise_for_status.return_value = None
    patch_response.json.return_value = {
        "choices": [{"message": {"content": fake_diff}}]
    }

    with patch("app.services.claude_patcher.httpx.Client") as mock_client:
        mock_client.return_value.__enter__.return_value.post.return_value = patch_response
        res = generate_patch_with_claude(
            repo_dir=sample_repo,
            diagnosis=diag,
            doc_references=[],
            logs="AssertionError",
        )
        assert res["mode"] == "deepseek_api_patcher"
        assert "+    return round(price - (price * discount_percent / 100), 2)" in res["patch_diff"]

    monkeypatch.delenv("API_KEY", raising=False)
    monkeypatch.delenv("BASE_URL", raising=False)
    monkeypatch.delenv("DEEPSEEK_MODEL", raising=False)
    monkeypatch.delenv("AI_PROVIDER", raising=False)
    get_settings.cache_clear()


def test_patcher_uses_gemini_when_claude_unavailable(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "dummy-gemini-key")
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    get_settings.cache_clear()

    sample_repo = Path(__file__).resolve().parents[3] / "sample-repo"
    fake_diff = (
        "--- a/app/calculator.py\n"
        "+++ b/app/calculator.py\n"
        "@@ -9,5 +9,5 @@\n"
        " def calculate_discount(price: float, discount_percent: float) -> float:\n"
        "     \"\"\"Apply a percentage discount to price.\"\"\"\n"
        "     if price < 0 or not (0 <= discount_percent <= 100):\n"
        "         raise ValueError(\"Invalid price or discount percentage\")\n"
        "-    return round(price + (price * discount_percent / 100), 2)\n"
        "+    return round(price - (price * discount_percent / 100), 2)\n"
    )
    mock_response = MagicMock()
    mock_response.raise_for_status.return_value = None
    mock_response.json.return_value = {
        "candidates": [{"content": {"parts": [{"text": f"```diff\n{fake_diff}```"}]}}]
    }

    with patch("app.services.claude_patcher.httpx.Client") as mock_client:
        mock_client.return_value.__enter__.return_value.post.return_value = mock_response
        res = generate_patch_with_claude(
            repo_dir=sample_repo,
            diagnosis={"root_cause": "Wrong sign", "affected_files": ["app/calculator.py"]},
            doc_references=[],
            logs="AssertionError",
        )
        assert res["mode"] == "gemini_api_patcher"
        assert "+    return round(price - (price * discount_percent / 100), 2)" in res["patch_diff"]

    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    get_settings.cache_clear()


def test_darkbloom_analyzer_and_patcher(monkeypatch):
    monkeypatch.setenv("DARKBLOOM_API_KEY", "db-test-key")
    monkeypatch.setenv("AI_PROVIDER", "darkbloom")
    get_settings.cache_clear()

    diag_response = MagicMock()
    diag_response.raise_for_status.return_value = None
    diag_response.json.return_value = {
        "choices": [
            {
                "message": {
                    "content": json.dumps(
                        {
                            "root_cause": "Wrong arithmetic operator",
                            "error_classification": "TEST_FAILURE",
                            "affected_files": ["app/calculator.py"],
                            "explanation": "Used + instead of -.",
                            "repair_approach": "Replace + with -.",
                            "confidence": 0.95,
                            "search_keywords": ["pytest assertion"],
                        }
                    )
                }
            }
        ]
    }

    with patch("app.services.gemini_analyzer.httpx.Client") as mock_client:
        mock_client.return_value.__enter__.return_value.post.return_value = diag_response
        diag = analyze_failure_with_gemini(
            logs="AssertionError: 120.0 == 80.0",
            repo_full_name="acme/demo",
            workflow_name="CI",
            branch="main",
        )
        assert diag["mode"] == "darkbloom_api"
        assert diag["confidence"] == 0.95

    sample_repo = Path(__file__).resolve().parents[3] / "sample-repo"
    fake_diff = (
        "--- a/app/calculator.py\n"
        "+++ b/app/calculator.py\n"
        "@@ -9,5 +9,5 @@\n"
        " def calculate_discount(price: float, discount_percent: float) -> float:\n"
        "     \"\"\"Apply a percentage discount to price.\"\"\"\n"
        "     if price < 0 or not (0 <= discount_percent <= 100):\n"
        "         raise ValueError(\"Invalid price or discount percentage\")\n"
        "-    return round(price + (price * discount_percent / 100), 2)\n"
        "+    return round(price - (price * discount_percent / 100), 2)\n"
    )
    patch_response = MagicMock()
    patch_response.raise_for_status.return_value = None
    patch_response.json.return_value = {
        "choices": [{"message": {"content": fake_diff}}]
    }

    with patch("app.services.claude_patcher.httpx.Client") as mock_client:
        mock_client.return_value.__enter__.return_value.post.return_value = patch_response
        res = generate_patch_with_claude(
            repo_dir=sample_repo,
            diagnosis=diag,
            doc_references=[],
            logs="AssertionError",
        )
        assert res["mode"] == "darkbloom_api_patcher"
        assert "+    return round(price - (price * discount_percent / 100), 2)" in res["patch_diff"]

    monkeypatch.delenv("DARKBLOOM_API_KEY", raising=False)
    monkeypatch.delenv("AI_PROVIDER", raising=False)
    get_settings.cache_clear()


def test_deepseek_analyzer_and_patcher(monkeypatch):
    monkeypatch.setenv("API_KEY", "ds-test-key")
    monkeypatch.setenv("BASE_URL", "https://api.deepseek.com/v1")
    monkeypatch.setenv("DEEPSEEK_MODEL", "deepseek-chat")
    monkeypatch.setenv("AI_PROVIDER", "deepseek")
    get_settings.cache_clear()

    diag_response = MagicMock()
    diag_response.raise_for_status.return_value = None
    diag_response.json.return_value = {
        "choices": [
            {
                "message": {
                    "content": json.dumps(
                        {
                            "root_cause": "Wrong arithmetic operator",
                            "error_classification": "TEST_FAILURE",
                            "affected_files": ["app/calculator.py"],
                            "explanation": "Used + instead of -.",
                            "repair_approach": "Replace + with -.",
                            "confidence": 0.96,
                            "search_keywords": ["pytest assertion"],
                        }
                    )
                }
            }
        ]
    }

    with patch("app.services.gemini_analyzer.httpx.Client") as mock_client:
        mock_client.return_value.__enter__.return_value.post.return_value = diag_response
        diag = analyze_failure_with_gemini(
            logs="AssertionError: 120.0 == 80.0",
            repo_full_name="acme/demo",
            workflow_name="CI",
            branch="main",
        )
        assert diag["mode"] == "deepseek_api"
        assert diag["confidence"] == 0.96

    sample_repo = Path(__file__).resolve().parents[3] / "sample-repo"
    fake_diff = (
        "--- a/app/calculator.py\n"
        "+++ b/app/calculator.py\n"
        "@@ -9,5 +9,5 @@\n"
        " def calculate_discount(price: float, discount_percent: float) -> float:\n"
        "     \"\"\"Apply a percentage discount to price.\"\"\"\n"
        "     if price < 0 or not (0 <= discount_percent <= 100):\n"
        "         raise ValueError(\"Invalid price or discount percentage\")\n"
        "-    return round(price + (price * discount_percent / 100), 2)\n"
        "+    return round(price - (price * discount_percent / 100), 2)\n"
    )
    patch_response = MagicMock()
    patch_response.raise_for_status.return_value = None
    patch_response.json.return_value = {
        "choices": [{"message": {"content": fake_diff}}]
    }

    with patch("app.services.claude_patcher.httpx.Client") as mock_client:
        mock_client.return_value.__enter__.return_value.post.return_value = patch_response
        res = generate_patch_with_claude(
            repo_dir=sample_repo,
            diagnosis=diag,
            doc_references=[],
            logs="AssertionError",
        )
        assert res["mode"] == "deepseek_api_patcher"
        assert "+    return round(price - (price * discount_percent / 100), 2)" in res["patch_diff"]

    monkeypatch.delenv("API_KEY", raising=False)
    monkeypatch.delenv("BASE_URL", raising=False)
    monkeypatch.delenv("DEEPSEEK_MODEL", raising=False)
    monkeypatch.delenv("AI_PROVIDER", raising=False)
    get_settings.cache_clear()


def test_sandbox_validation_on_sample_repo():
    sample_repo = Path(__file__).resolve().parents[3] / "sample-repo"
    patch_diff = (
        "--- a/app/calculator.py\n"
        "+++ b/app/calculator.py\n"
        "@@ -9,5 +9,5 @@\n"
        " def calculate_discount(price: float, discount_percent: float) -> float:\n"
        "     \"\"\"Apply a percentage discount to price.\"\"\"\n"
        "     if price < 0 or not (0 <= discount_percent <= 100):\n"
        "         raise ValueError(\"Invalid price or discount percentage\")\n"
        "-    return round(price + (price * discount_percent / 100), 2)\n"
        "+    return round(price - (price * discount_percent / 100), 2)\n"
    )
    result = validate_patch_in_sandbox(sample_repo, patch_diff)
    assert result["baseline"]["exit_code"] != 0
    assert result["patched"]["exit_code"] == 0
    assert result["passed"] is True
    assert result["improvement_verified"] is True

    sec = run_security_scan(sample_repo, patch_diff, secrets_redacted_count=0, sandbox_pip_audit=result["pip_audit"])
    assert sec["passed"] is True


def test_end_to_end_demo_approval_and_pr(client):
    # 1. Trigger sync demo pipeline
    trigger = client.post(
        "/api/demo/trigger?run_sync=true",
        json={"repository_full_name": "patchguard-demo/sample-python-app"},
    )
    assert trigger.status_code == 201
    data = trigger.json()
    failure_id = data["id"]
    assert data["status"] == JobStatus.AWAITING_APPROVAL.value
    assert data["sandbox_result_json"]["passed"] is True
    assert data["security_scan_json"]["passed"] is True
    assert "--- a/app/calculator.py" in data["patch_diff"]

    # 2. Approval without explicit confirmation must fail
    bad_approval = client.post(
        f"/api/failures/{failure_id}/approval",
        json={"decision": "approve", "reviewer": "alice", "confirmed": False},
    )
    assert bad_approval.status_code == 400

    # 3. Explicit approval succeeds
    good_approval = client.post(
        f"/api/failures/{failure_id}/approval",
        json={"decision": "approve", "reviewer": "alice", "comment": "LGTM", "confirmed": True},
    )
    assert good_approval.status_code == 200
    assert good_approval.json()["status"] == JobStatus.APPROVED.value

    # 4. Create Pull Request
    pr_resp = client.post(f"/api/failures/{failure_id}/pr")
    assert pr_resp.status_code == 200
    pr_data = pr_resp.json()
    assert pr_data["status"] == JobStatus.PR_CREATED.value
    assert pr_data["pr_url"].startswith("https://github.com/patchguard-demo/sample-python-app/pull/")

    # 5. Verify PR appears in /api/prs
    prs = client.get("/api/prs")
    assert prs.status_code == 200
    assert any(item["id"] == failure_id for item in prs.json())


def test_real_github_pr_creator_with_mocked_client(db_session, monkeypatch):
    monkeypatch.setenv("GITHUB_TOKEN", "ghp_mockedtoken12345678901234567890")
    get_settings.cache_clear()

    repo = Repository(
        full_name="acme/billing",
        owner="acme",
        name="billing",
        default_branch="main",
        language="Python",
    )
    db_session.add(repo)
    db_session.flush()

    failure = WorkflowFailure(
        repository_id=repo.id,
        github_run_id="555111",
        workflow_name="CI",
        branch="main",
        commit_sha="1234567890abcdef",
        status=JobStatus.APPROVED,
        is_demo=False,
        approved_by="bob",
        patch_diff=(
            "--- a/app/calculator.py\n"
            "+++ b/app/calculator.py\n"
            "@@ -1,2 +1,2 @@\n"
            " def calculate_discount(price, discount_percent):\n"
            "-    return round(price + (price * discount_percent / 100), 2)\n"
            "+    return round(price - (price * discount_percent / 100), 2)\n"
        ),
        diagnosis_json={"error_classification": "TEST_FAILURE", "root_cause": "Wrong sign"},
        sandbox_result_json={"baseline": {"exit_code": 1}, "patched": {"exit_code": 0}},
        security_scan_json={"passed": True},
    )
    db_session.add(failure)
    db_session.commit()

    with patch("app.services.pr_creator.GitHubClient") as mock_gh_cls:
        gh = mock_gh_cls.return_value
        gh.is_configured = True
        gh.get_branch_sha.return_value = "basesha123"
        gh.get_file_content.return_value = {
            "path": "app/calculator.py",
            "sha": "filesha1",
            "content": "def calculate_discount(price, discount_percent):\n    return round(price + (price * discount_percent / 100), 2)\n",
        }
        gh.create_pull_request.return_value = {
            "number": 42,
            "html_url": "https://github.com/acme/billing/pull/42",
        }

        updated = create_pull_request_for_failure(db_session, failure)
        assert updated.status == JobStatus.PR_CREATED
        assert updated.pr_number == 42
        assert updated.pr_url == "https://github.com/acme/billing/pull/42"

    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    get_settings.cache_clear()


def test_auto_poller_detects_new_failure(db_session, monkeypatch):
    monkeypatch.setenv("GITHUB_TOKEN", "ghp_mockedtoken12345678901234567890")
    get_settings.cache_clear()

    repo = Repository(
        full_name="acme/auto-poll-test",
        owner="acme",
        name="auto-poll-test",
        default_branch="main",
        language="Python",
        is_allowed=True,
        is_active=True,
    )
    db_session.add(repo)
    db_session.commit()

    from app.workers.pipeline_worker import poll_repositories_for_failures

    with patch("app.workers.pipeline_worker.GitHubClient") as mock_gh_cls:
        gh = mock_gh_cls.return_value
        gh.is_configured = True
        gh.list_workflow_runs.return_value = [
            {
                "id": 777888,
                "name": "CI",
                "head_branch": "main",
                "head_sha": "deadbeef1234",
                "html_url": "https://github.com/acme/auto-poll-test/actions/runs/777888",
                "head_commit": {"message": "failing commit"},
            }
        ]

        created_first = poll_repositories_for_failures(db_session=db_session, run_pipeline=False)
        assert len(created_first) == 1

        # Second poll must deduplicate the same run ID
        created_second = poll_repositories_for_failures(db_session=db_session, run_pipeline=False)
        assert created_second == []

    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    get_settings.cache_clear()


def test_approval_queues_background_pr_when_auto_create_pr_enabled(client, db_session):
    repo = Repository(
        full_name="acme/bg-approval",
        owner="acme",
        name="bg-approval",
        default_branch="main",
        language="Python",
        is_allowed=True,
        is_active=True,
    )
    db_session.add(repo)
    db_session.flush()
    failure = WorkflowFailure(
        repository_id=repo.id,
        github_run_id="bg-pr-run-1",
        workflow_name="CI",
        branch="main",
        commit_sha="deadbeef1234",
        status=JobStatus.AWAITING_APPROVAL,
        is_demo=True,
        patch_diff="--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-x = 1\n+x = 2\n",
    )
    db_session.add(failure)
    db_session.commit()

    with patch("app.api.routes.run_pr_creation_background") as bg_task:
        resp = client.post(
            f"/api/failures/{failure.id}/approval",
            json={
                "decision": "approve",
                "reviewer": "alice",
                "confirmed": True,
                "auto_create_pr": True,
            },
        )

    assert resp.status_code == 200
    assert resp.json()["status"] == JobStatus.APPROVED.value
    bg_task.assert_called_once_with(failure.id)


def test_create_pr_async_dispatches_background_task(client, db_session):
    repo = Repository(
        full_name="acme/bg-pr-endpoint",
        owner="acme",
        name="bg-pr-endpoint",
        default_branch="main",
        language="Python",
        is_allowed=True,
        is_active=True,
    )
    db_session.add(repo)
    db_session.flush()
    failure = WorkflowFailure(
        repository_id=repo.id,
        github_run_id="bg-pr-run-2",
        workflow_name="CI",
        branch="main",
        commit_sha="deadbeef1234",
        status=JobStatus.APPROVED,
        approval_status="APPROVED",
        approved_by="alice",
        is_demo=True,
        patch_diff="--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-x = 1\n+x = 2\n",
    )
    db_session.add(failure)
    db_session.commit()

    with patch("app.api.routes.run_pr_creation_background") as bg_task:
        resp = client.post(f"/api/failures/{failure.id}/pr?run_sync=false")

    assert resp.status_code == 200
    assert resp.json()["status"] == JobStatus.APPROVED.value
    bg_task.assert_called_once_with(failure.id)


def test_run_pr_creation_background_records_failure_on_error(db_session, monkeypatch):
    from sqlalchemy.orm import sessionmaker
    from app.models.models import ExecutionHistory
    from app.services import pr_creator

    repo = Repository(
        full_name="acme/bg-pr-err",
        owner="acme",
        name="bg-pr-err",
        default_branch="main",
        language="Python",
        is_allowed=True,
        is_active=True,
    )
    db_session.add(repo)
    db_session.flush()
    failure = WorkflowFailure(
        repository_id=repo.id,
        github_run_id="bg-pr-run-3",
        workflow_name="CI",
        branch="main",
        commit_sha="deadbeef1234",
        status=JobStatus.APPROVED,
        approval_status="APPROVED",
        approved_by="alice",
        is_demo=False,
        patch_diff="--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-x = 1\n+x = 2\n",
    )
    db_session.add(failure)
    db_session.commit()

    test_session_maker = sessionmaker(autocommit=False, autoflush=False, bind=db_session.get_bind())
    monkeypatch.setattr(pr_creator, "SessionLocal", test_session_maker)
    monkeypatch.setattr(
        pr_creator,
        "create_pull_request_for_failure",
        MagicMock(side_effect=pr_creator.PRCreationError("GitHub 403 error")),
    )

    pr_creator.run_pr_creation_background(failure.id)
    db_session.refresh(failure)
    assert failure.status == JobStatus.FAILED
    assert "GitHub 403 error" in (failure.error_message or "")
    hist = (
        db_session.query(ExecutionHistory)
        .filter_by(failure_id=failure.id, stage="PR_CREATION_FAILED")
        .one()
    )
    assert hist.to_status == JobStatus.FAILED.value
