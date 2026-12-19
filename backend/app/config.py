from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application configuration loaded from environment variables or defaults."""

    model_config = SettingsConfigDict(env_prefix="FPL_", env_file=".env", extra="ignore")

    app_name: str = "Explainable FPL Transfer Planner"
    api_v1_prefix: str = "/api/v1"
    database_url: str = "sqlite:///./fpl_planner.db"
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]

    # FPL upstream configuration
    fpl_base_url: str = "https://fantasy.premierleague.com/api"
    fpl_request_timeout_seconds: float = 10.0
    fpl_max_retries: int = 3
    refresh_interval_minutes: int = 15
    enable_auto_refresh: bool = True
    parser_version: str = "0.1.0"

    # Configurable season rules (FPL 2024/25+ defaults)
    season_name: str = "2026-27"
    total_gameweeks: int = 38
    squad_size: int = 15
    max_per_club: int = 3
    transfer_hit_cost: int = 4
    max_free_transfers: int = 5


settings = Settings()
