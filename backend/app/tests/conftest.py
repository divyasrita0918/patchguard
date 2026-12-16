"""Pytest fixtures for PatchGuard backend tests."""

import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

# Configure isolated test environment before importing app modules
os.environ["DATABASE_URL"] = "sqlite:///./test_patchguard.db"
os.environ["GITHUB_WEBHOOK_SECRET"] = "test-webhook-secret-123"
os.environ["ALLOWED_REPOSITORIES"] = ""
os.environ["API_KEY"] = ""
os.environ["BASE_URL"] = ""
os.environ["DEEPSEEK_API_KEY"] = ""
os.environ["DARKBLOOM_API_KEY"] = ""
os.environ["GEMINI_API_KEY"] = ""
os.environ["ANTHROPIC_API_KEY"] = ""
os.environ["GITHUB_TOKEN"] = ""
os.environ["AI_PROVIDER"] = "auto"
os.environ["DOCKER_ENABLED"] = "false"
os.environ["ALLOW_DEMO_MODE"] = "true"
os.environ["AUTO_POLL_ENABLED"] = "false"

from app.config import get_settings  # noqa: E402
from app.database import Base, get_db  # noqa: E402
from app.main import create_app  # noqa: E402


@pytest.fixture(scope="function")
def db_session(tmp_path: Path):
    db_file = tmp_path / "test.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


@pytest.fixture(scope="function")
def client(db_session):
    get_settings.cache_clear()
    app = create_app()

    def _override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as c:
        yield c
