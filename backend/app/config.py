from typing import Literal, Optional

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application configuration loaded from environment variables or defaults."""

    model_config = SettingsConfigDict(env_prefix="FPL_", env_file=".env", extra="ignore")

    app_name: str = "MimirAI — FPL Transfer Planner"
    environment: Literal["development", "staging", "production"] = "development"
    api_v1_prefix: str = "/api/v1"
    database_url: str = "sqlite:///./fpl_planner.db"
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]

    # Security & operational hardening
    enable_dev_endpoints: Optional[bool] = None
    rate_limit_enabled: bool = True
    rate_limit_per_minute: int = 60
    refresh_cooldown_seconds: int = 30
    max_request_body_bytes: int = 262_144  # 256 KB
    trust_proxy_headers: bool = False
    log_level: str = "INFO"

    # FPL upstream configuration
    fpl_base_url: str = "https://fantasy.premierleague.com/api"
    fpl_request_timeout_seconds: float = 10.0
    fpl_max_retries: int = 3
    refresh_interval_minutes: int = 300
    post_deadline_refresh_delay_seconds: int = 180
    entry_cache_ttl_days: int = 7
    enable_auto_refresh: bool = True
    parser_version: str = "0.1.0"

    # Configurable season rules (FPL 2024/25+ defaults)
    season_name: str = "2026-27"
    total_gameweeks: int = 38
    squad_size: int = 15
    max_per_club: int = 3
    transfer_hit_cost: int = 4
    max_free_transfers: int = 5

    @model_validator(mode="after")
    def _validate_production_cors(self) -> "Settings":
        if self.environment == "production" and any(origin.strip() == "*" for origin in self.cors_origins):
            raise ValueError(
                "Wildcard '*' in cors_origins is not allowed in production because credentialed cookies require explicit origins."
            )
        return self

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def dev_endpoints_enabled(self) -> bool:
        if self.environment != "development":
            return False
        return self.enable_dev_endpoints is True


settings = Settings()
