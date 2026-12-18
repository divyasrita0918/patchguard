"""Application configuration loaded from environment variables."""

from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """PatchGuard runtime configuration."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Application
    APP_NAME: str = "PatchGuard"
    APP_VERSION: str = "1.0.0"
    ENVIRONMENT: str = "development"
    DEBUG: bool = False
    FRONTEND_URL: str = "http://localhost:5173"
    BACKEND_URL: str = "http://localhost:8000"

    # Database
    DATABASE_URL: str = "sqlite:///./patchguard.db"

    # AI Integrations
    AI_PROVIDER: str = "auto"  # auto | deepseek | darkbloom | gemini | claude
    API_KEY: str = ""
    BASE_URL: str = ""
    DEEPSEEK_API_KEY: str = ""
    DEEPSEEK_BASE_URL: str = "https://api.deepseek.com/v1"
    DEEPSEEK_MODEL: str = "deepseek-chat"
    DARKBLOOM_API_KEY: str = ""
    DARKBLOOM_BASE_URL: str = "https://api.darkbloom.dev/v1"
    DARKBLOOM_MODEL: str = "ternary-bonsai-2-27b"
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-2.5-flash"
    ANTHROPIC_API_KEY: str = ""
    CLAUDE_CLI_PATH: str = "claude"

    # GitHub Integration
    GITHUB_TOKEN: str = ""
    GITHUB_WEBHOOK_SECRET: str = ""
    GITHUB_API_BASE: str = "https://api.github.com"

    # Security & Allowlisting
    DASHBOARD_API_TOKEN: str = ""  # Optional bearer/API token protecting mutating control-plane endpoints
    ALLOWED_REPOSITORIES: str = ""  # Comma-separated owner/repo list; empty means allow connected repos
    ALLOW_DEMO_MODE: bool = True
    MAX_PATCH_LINES: int = 300
    MAX_PATCH_FILES: int = 20
    MAX_SANDBOX_RETRIES: int = 4

    # Docker Sandbox
    SANDBOX_IMAGE: str = "patchguard-sandbox:latest"
    SANDBOX_TIMEOUT_SECONDS: int = 90
    SANDBOX_MEMORY_LIMIT: str = "512m"
    SANDBOX_CPU_QUOTA: int = 50000  # 50% of 1 CPU
    SANDBOX_PIDS_LIMIT: int = 128
    DOCKER_ENABLED: bool = True
    REQUIRE_DOCKER_SANDBOX: bool = False
    SANDBOX_WHEELHOUSE_DIR: str = ""
    SANDBOX_PREFETCH_WHEELS: bool = True

    # Timeouts & Auto-Polling
    AI_TIMEOUT_SECONDS: int = 60
    GITHUB_TIMEOUT_SECONDS: int = 30
    AUTO_POLL_ENABLED: bool = True
    GITHUB_POLL_INTERVAL_SECONDS: int = 30

    # Sample repo path for local demo & testing
    SAMPLE_REPO_PATH: str = str(Path(__file__).resolve().parents[2] / "sample-repo")

    @property
    def allowed_repo_list(self) -> List[str]:
        if not self.ALLOWED_REPOSITORIES.strip():
            return []
        return [r.strip().lower() for r in self.ALLOWED_REPOSITORIES.split(",") if r.strip()]

    @property
    def effective_deepseek_api_key(self) -> str:
        return (self.DEEPSEEK_API_KEY or self.API_KEY).strip()

    @property
    def effective_deepseek_base_url(self) -> str:
        return (self.BASE_URL or self.DEEPSEEK_BASE_URL).strip().rstrip("/")

    @property
    def deepseek_configured(self) -> bool:
        return bool(self.effective_deepseek_api_key)

    @property
    def darkbloom_configured(self) -> bool:
        return bool(self.DARKBLOOM_API_KEY and self.DARKBLOOM_API_KEY.strip())

    @property
    def gemini_configured(self) -> bool:
        return bool(self.GEMINI_API_KEY and self.GEMINI_API_KEY.strip())

    @property
    def claude_configured(self) -> bool:
        return bool(self.ANTHROPIC_API_KEY and self.ANTHROPIC_API_KEY.strip())

    @property
    def github_configured(self) -> bool:
        return bool(self.GITHUB_TOKEN and self.GITHUB_TOKEN.strip())

    @property
    def webhook_secret_configured(self) -> bool:
        return bool(self.GITHUB_WEBHOOK_SECRET and self.GITHUB_WEBHOOK_SECRET.strip())

    @property
    def dashboard_auth_enabled(self) -> bool:
        return bool(self.DASHBOARD_API_TOKEN and self.DASHBOARD_API_TOKEN.strip())


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings."""
    return Settings()
