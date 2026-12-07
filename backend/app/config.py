from __future__ import annotations

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parent.parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str = f"sqlite:///{(ROOT_DIR / 'backend' / 'data' / 'analyst_hub.db').as_posix()}"

    llm_provider: str = "mock"  # mock | openai | gemini
    llm_api_key: str = ""
    llm_base_url: str = "https://api.openai.com/v1"
    llm_model: str = "gpt-4o-mini"

    embedding_provider: str = "local"  # local | openai | gemini
    embedding_model: str = "text-embedding-3-small"

    openmetadata_base_url: str = "http://127.0.0.1:8585/api/v1"
    openmetadata_jwt_token: str = "local-dev-jwt"

    confluence_base_url: str = "http://127.0.0.1:8090/wiki"
    confluence_email: str = "analyst@local.dev"
    confluence_api_token: str = "local-dev-token"

    watchdog_poll_seconds: int = 60
    backend_public_url: str = "http://127.0.0.1:8000"
    public_relative_links: bool = False


settings = Settings()
