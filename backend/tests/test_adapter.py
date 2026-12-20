import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.fpl_client import FPLAdapterError, FPLClient
from app.db.models import DataSnapshot, Fixture, Player
from app.services.refresh import refresh_fpl_data

FIXTURES_DIR = Path(__file__).parent / "fixtures"


def _load_json(name: str):
    return json.loads((FIXTURES_DIR / name).read_text(encoding="utf-8"))


@pytest.mark.asyncio
async def test_adapter_ingests_valid_snapshot_and_preserves_nulls(db_session: Session) -> None:
    bootstrap = _load_json("sample_bootstrap.json")
    # Remove optional fields on second player to ensure None is preserved, not coerced to 0
    bootstrap["elements"][1]["chance_of_playing_next_round"] = None
    bootstrap["elements"][1]["form"] = None
    fixtures = _load_json("sample_fixtures.json")

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/bootstrap-static/"):
            return httpx.Response(200, json=bootstrap)
        if request.url.path.endswith("/fixtures/"):
            return httpx.Response(200, json=fixtures)
        return httpx.Response(404)

    client = FPLClient(
        base_url="https://example.test/api",
        max_retries=1,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(handler),
    )

    snapshot = await refresh_fpl_data(db_session, client=client)
    assert snapshot.status == "ok"

    watkins = db_session.scalar(select(Player).where(Player.fpl_id == 20))
    assert watkins is not None
    assert watkins.chance_of_playing_next_round is None
    assert watkins.form is None

    fix_102 = db_session.scalar(select(Fixture).where(Fixture.fpl_id == 102))
    assert fix_102 is not None
    assert fix_102.home_difficulty is None
    assert fix_102.kickoff_at is None


@pytest.mark.asyncio
async def test_adapter_retries_transient_503_then_succeeds() -> None:
    bootstrap = _load_json("sample_bootstrap.json")
    calls = {"count": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        if calls["count"] < 3:
            return httpx.Response(503, text="Service Unavailable")
        return httpx.Response(200, json=bootstrap)

    client = FPLClient(
        base_url="https://example.test/api",
        max_retries=2,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(handler),
    )
    data = await client.fetch_bootstrap_static()
    assert calls["count"] == 3
    assert len(data["elements"]) == 2


@pytest.mark.asyncio
async def test_adapter_rejects_malformed_schema() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"unexpected": "shape"})

    client = FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(handler),
    )
    with pytest.raises(FPLAdapterError, match="missing required list"):
        await client.fetch_bootstrap_static()


@pytest.mark.asyncio
async def test_stale_fallback_serves_cached_players_after_upstream_failure(
    client: TestClient,
    db_session: Session,
) -> None:
    bootstrap = _load_json("sample_bootstrap.json")
    fixtures = _load_json("sample_fixtures.json")

    def ok_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/bootstrap-static/"):
            return httpx.Response(200, json=bootstrap)
        return httpx.Response(200, json=fixtures)

    ok_client = FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(ok_handler),
    )
    first = await refresh_fpl_data(db_session, client=ok_client)
    assert first.status == "ok"

    def fail_handler(_request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("Simulated upstream timeout")

    fail_client = FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(fail_handler),
    )
    second = await refresh_fpl_data(db_session, client=fail_client)
    assert second.status == "error"

    snapshots = db_session.scalars(select(DataSnapshot)).all()
    assert len(snapshots) == 2

    meta_resp = client.get("/api/v1/meta")
    assert meta_resp.status_code == 200
    meta_body = meta_resp.json()
    assert meta_body["is_stale"] is True
    assert meta_body["data_as_of"] is not None
    assert "Simulated upstream timeout" in meta_body["stale_reason"]

    players_resp = client.get("/api/v1/players")
    assert players_resp.status_code == 200
    assert players_resp.json()["count"] == 2
    assert players_resp.json()["is_stale"] is True
