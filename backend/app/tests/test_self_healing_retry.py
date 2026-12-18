"""Unit tests for the self-healing sandbox retry loop (up to MAX_SANDBOX_RETRIES)."""

from unittest.mock import patch

from app.config import get_settings
from app.models.models import ExecutionHistory, JobStatus, Repository, WorkflowFailure
from app.workers.pipeline_worker import run_repair_pipeline


BAD_DIFF = (
    "--- a/app/calculator.py\n"
    "+++ b/app/calculator.py\n"
    "@@ -9,5 +9,5 @@\n"
    " def calculate_discount(price: float, discount_percent: float) -> float:\n"
    "     \"\"\"Apply a percentage discount to price.\"\"\"\n"
    "     if price < 0 or not (0 <= discount_percent <= 100):\n"
    "         raise ValueError(\"Invalid price or discount percentage\")\n"
    "-    return round(price + (price * discount_percent / 100), 2)\n"
    "+    return round(price * 1.0, 2)\n"
)

GOOD_DIFF = (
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


def _create_failure(db_session, run_id: str) -> WorkflowFailure:
    repo = Repository(
        full_name="acme/retry-test",
        owner="acme",
        name="retry-test",
        default_branch="main",
        language="Python",
    )
    db_session.add(repo)
    db_session.flush()
    failure = WorkflowFailure(
        repository_id=repo.id,
        github_run_id=run_id,
        workflow_name="CI",
        branch="main",
        commit_sha="abcdef1234567890",
        status=JobStatus.RECEIVED,
        is_demo=True,
    )
    db_session.add(failure)
    db_session.commit()
    db_session.refresh(failure)
    return failure


def test_self_healing_retry_succeeds_on_second_attempt(db_session):
    failure = _create_failure(db_session, "retry-run-1")

    with (
        patch("app.workers.pipeline_worker.retrieve_workflow_logs", return_value=("AssertionError", 0, "demo")),
        patch("app.workers.pipeline_worker.analyze_failure_with_gemini", return_value={
            "mode": "demo_adapter",
            "error_classification": "TEST_FAILURE",
            "root_cause": "Wrong sign",
            "affected_files": ["app/calculator.py"],
            "search_keywords": ["pytest"],
        }),
        patch("app.workers.pipeline_worker.search_documentation", return_value=[]),
        patch("app.workers.pipeline_worker.generate_patch_with_claude", side_effect=[
            {"mode": "mock", "patch_diff": BAD_DIFF},
            {"mode": "mock", "patch_diff": GOOD_DIFF},
        ]) as mock_patcher,
        patch("app.workers.pipeline_worker.validate_patch_in_sandbox", side_effect=[
            {
                "execution_mode": "docker_sandbox",
                "passed": False,
                "baseline": {"exit_code": 1, "passed": False, "output": "FAILED", "timed_out": False},
                "patched": {"exit_code": 1, "passed": False, "output": "FAILED test_calculate_discount", "timed_out": False},
                "pip_audit": {"executed": True, "passed": True, "vulnerabilities": [], "vulnerability_count": 0, "summary": "ok"},
            },
            {
                "execution_mode": "docker_sandbox",
                "passed": True,
                "baseline": {"exit_code": 1, "passed": False, "output": "FAILED", "timed_out": False},
                "patched": {"exit_code": 0, "passed": True, "output": "4 passed", "timed_out": False},
                "pip_audit": {"executed": True, "passed": True, "vulnerabilities": [], "vulnerability_count": 0, "summary": "ok"},
            },
        ]) as mock_sandbox,
        patch("app.workers.pipeline_worker.run_security_scan", return_value={"passed": True, "checks": []}),
    ):
        run_repair_pipeline(failure.id, db_session=db_session)

    db_session.refresh(failure)
    assert failure.status == JobStatus.AWAITING_APPROVAL
    assert failure.sandbox_result_json["passed"] is True
    assert failure.patch_diff == GOOD_DIFF
    assert mock_patcher.call_count == 2
    assert mock_sandbox.call_count == 2

    stages = [h.stage for h in db_session.query(ExecutionHistory).filter(ExecutionHistory.failure_id == failure.id).all()]
    assert "SANDBOX_RETRY" in stages


def test_self_healing_retries_up_to_four_times(db_session, monkeypatch):
    monkeypatch.setenv("MAX_SANDBOX_RETRIES", "4")
    get_settings.cache_clear()
    failure = _create_failure(db_session, "retry-run-2")

    fail_sandbox = {
        "execution_mode": "docker_sandbox",
        "passed": False,
        "baseline": {"exit_code": 1, "passed": False, "output": "FAILED", "timed_out": False},
        "patched": {"exit_code": 1, "passed": False, "output": "STILL FAILING", "timed_out": False},
        "pip_audit": {"executed": True, "passed": True, "vulnerabilities": [], "vulnerability_count": 0, "summary": "ok"},
    }

    bad_diffs = [
        {"mode": "mock", "patch_diff": BAD_DIFF.replace("1.0", f"{i}.0")}
        for i in range(1, 7)
    ]

    try:
        with (
            patch("app.workers.pipeline_worker.retrieve_workflow_logs", return_value=("AssertionError", 0, "demo")),
            patch("app.workers.pipeline_worker.analyze_failure_with_gemini", return_value={
                "mode": "demo_adapter",
                "error_classification": "TEST_FAILURE",
                "root_cause": "Wrong sign",
                "affected_files": ["app/calculator.py"],
                "search_keywords": ["pytest"],
            }),
            patch("app.workers.pipeline_worker.search_documentation", return_value=[]),
            patch("app.workers.pipeline_worker.generate_patch_with_claude", side_effect=bad_diffs) as mock_patcher,
            patch("app.workers.pipeline_worker.validate_patch_in_sandbox", return_value=fail_sandbox) as mock_sandbox,
            patch("app.workers.pipeline_worker.run_security_scan", return_value={"passed": True, "checks": []}),
        ):
            run_repair_pipeline(failure.id, db_session=db_session)

        db_session.refresh(failure)
        assert failure.status == JobStatus.AWAITING_APPROVAL
        assert failure.sandbox_result_json["passed"] is False
        assert mock_patcher.call_count == 5
        assert mock_sandbox.call_count == 5

        retry_stages = [
            h for h in db_session.query(ExecutionHistory).filter(ExecutionHistory.failure_id == failure.id).all()
            if h.stage == "SANDBOX_RETRY"
        ]
        assert len(retry_stages) == 4
    finally:
        monkeypatch.delenv("MAX_SANDBOX_RETRIES", raising=False)
        get_settings.cache_clear()


def test_self_healing_stops_early_when_third_attempt_passes(db_session, monkeypatch):
    monkeypatch.setenv("MAX_SANDBOX_RETRIES", "4")
    get_settings.cache_clear()
    failure = _create_failure(db_session, "retry-run-3")

    fail_sandbox = {
        "execution_mode": "docker_sandbox",
        "passed": False,
        "baseline": {"exit_code": 1, "passed": False, "output": "FAILED", "timed_out": False},
        "patched": {"exit_code": 1, "passed": False, "output": "STILL FAILING", "timed_out": False},
        "pip_audit": {"executed": True, "passed": True, "vulnerabilities": [], "vulnerability_count": 0, "summary": "ok"},
    }
    pass_sandbox = {
        "execution_mode": "docker_sandbox",
        "passed": True,
        "baseline": {"exit_code": 1, "passed": False, "output": "FAILED", "timed_out": False},
        "patched": {"exit_code": 0, "passed": True, "output": "4 passed", "timed_out": False},
        "pip_audit": {"executed": True, "passed": True, "vulnerabilities": [], "vulnerability_count": 0, "summary": "ok"},
    }

    try:
        with (
            patch("app.workers.pipeline_worker.retrieve_workflow_logs", return_value=("AssertionError", 0, "demo")),
            patch("app.workers.pipeline_worker.analyze_failure_with_gemini", return_value={
                "mode": "demo_adapter",
                "error_classification": "TEST_FAILURE",
                "root_cause": "Wrong sign",
                "affected_files": ["app/calculator.py"],
                "search_keywords": ["pytest"],
            }),
            patch("app.workers.pipeline_worker.search_documentation", return_value=[]),
            patch("app.workers.pipeline_worker.generate_patch_with_claude", side_effect=[
                {"mode": "mock", "patch_diff": BAD_DIFF},
                {"mode": "mock", "patch_diff": BAD_DIFF.replace("1.0", "2.0")},
                {"mode": "mock", "patch_diff": GOOD_DIFF},
            ]) as mock_patcher,
            patch("app.workers.pipeline_worker.validate_patch_in_sandbox", side_effect=[
                fail_sandbox,
                fail_sandbox,
                pass_sandbox,
            ]) as mock_sandbox,
            patch("app.workers.pipeline_worker.run_security_scan", return_value={"passed": True, "checks": []}),
        ):
            run_repair_pipeline(failure.id, db_session=db_session)

        db_session.refresh(failure)
        assert failure.status == JobStatus.AWAITING_APPROVAL
        assert failure.sandbox_result_json["passed"] is True
        assert failure.patch_diff == GOOD_DIFF
        assert mock_patcher.call_count == 3
        assert mock_sandbox.call_count == 3
    finally:
        monkeypatch.delenv("MAX_SANDBOX_RETRIES", raising=False)
        get_settings.cache_clear()
