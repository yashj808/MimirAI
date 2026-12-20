import httpx
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.adapters.fpl_client import FPLClient
from app.api.v1.meta import get_meta_fpl_client
from app.config import settings
from app.db.models import Gameweek, Season
from app.db.session import get_db
from app.main import create_app


def test_live_endpoint_scopes_current_gameweek_to_active_season(db_session: Session) -> None:
    """Regression: GET /api/v1/live without ?gameweek= must scope is_current to settings.season_name."""
    old_season = Season(name="2024-25", rules_version="v1")
    active_season = Season(name=settings.season_name, rules_version="v1")
    db_session.add_all([old_season, active_season])
    db_session.flush()

    db_session.add_all(
        [
            Gameweek(season_id=old_season.id, number=38, name="Gameweek 38", is_current=True),
            Gameweek(season_id=active_season.id, number=3, name="Gameweek 3", is_current=True),
        ]
    )
    db_session.commit()

    requested_paths: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requested_paths.append(request.url.path)
        if request.url.path.endswith("/event/3/live/") or request.url.path.endswith("/event/38/live/"):
            return httpx.Response(200, json={"elements": []})
        return httpx.Response(404)

    mock_client = FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(handler),
    )

    app = create_app()
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_meta_fpl_client] = lambda: mock_client

    with TestClient(app) as tc:
        resp = tc.get("/api/v1/live")
        assert resp.status_code == 200
        assert resp.json()["gameweek"] == 3
        assert any(p.endswith("/event/3/live/") for p in requested_paths)
