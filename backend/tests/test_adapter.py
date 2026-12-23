import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.fpl_client import FPLAdapterError, FPLClient
from app.db.models import DataSnapshot, Fixture, Player, Team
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
async def test_adapter_ingests_matchup_fields_and_zero_strength_nulls(db_session: Session) -> None:
    bootstrap = _load_json("sample_bootstrap.json")
    # Team 1: zeroed strengths (as in live 2026-27 FPL API) + valid league position
    bootstrap["teams"][0].update(
        {
            "position": 1,
            "strength_attack_home": 0,
            "strength_attack_away": 0,
            "strength_defence_home": 0,
            "strength_defence_away": 0,
        }
    )
    # Team 2: missing/0 position -> None
    bootstrap["teams"][1]["position"] = 0

    # Player 10: xG/xA/xGC, penalties_order=1, corners=2, direct_fk=1 -> set_piece_order=1
    bootstrap["elements"][0].update(
        {
            "expected_goals": "3.45",
            "expected_assists": "2.10",
            "expected_goals_conceded": "4.20",
            "penalties_order": 1,
            "corners_and_indirect_freekicks_order": 2,
            "direct_freekicks_order": 1,
        }
    )
    # Player 20: missing xG/xA/xGC and 0 orders -> None
    bootstrap["elements"][1].update(
        {
            "penalties_order": 0,
            "corners_and_indirect_freekicks_order": None,
            "direct_freekicks_order": 0,
        }
    )

    fixtures = [
        {
            "id": 101,
            "event": 1,
            "team_h": 1,
            "team_a": 2,
            "kickoff_time": "2026-08-15T14:00:00Z",
            "team_h_difficulty": 2,
            "team_a_difficulty": 4,
            "team_h_score": 2,
            "team_a_score": 0,
            "finished": True,
        },
        {
            "id": 102,
            "event": 3,
            "team_h": 2,
            "team_a": 1,
            "kickoff_time": "2026-08-29T14:00:00Z",
            "team_h_difficulty": 4,
            "team_a_difficulty": 2,
            "team_h_score": 0,
            "team_a_score": 0,
            "finished": False,
        },
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/bootstrap-static/"):
            return httpx.Response(200, json=bootstrap)
        if request.url.path.endswith("/fixtures/"):
            return httpx.Response(200, json=fixtures)
        return httpx.Response(404)

    client = FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(handler),
    )
    snapshot = await refresh_fpl_data(db_session, client=client)
    assert snapshot.status == "ok"

    ars = db_session.scalar(select(Team).where(Team.fpl_id == 1))
    avl = db_session.scalar(select(Team).where(Team.fpl_id == 2))
    assert ars is not None and avl is not None
    assert ars.position == 1
    assert ars.strength_attack_home is None
    assert ars.strength_attack_away is None
    assert ars.strength_defence_home is None
    assert ars.strength_defence_away is None
    assert avl.position is None

    saka = db_session.scalar(select(Player).where(Player.fpl_id == 10))
    watkins = db_session.scalar(select(Player).where(Player.fpl_id == 20))
    assert saka is not None and watkins is not None
    assert saka.xg == 3.45
    assert saka.xa == 2.10
    assert saka.xgc == 4.20
    assert saka.penalties_order == 1
    assert saka.set_piece_order == 1
    assert watkins.xg is None
    assert watkins.xa is None
    assert watkins.xgc is None
    assert watkins.penalties_order is None
    assert watkins.set_piece_order is None

    finished_fix = db_session.scalar(select(Fixture).where(Fixture.fpl_id == 101))
    unfinished_fix = db_session.scalar(select(Fixture).where(Fixture.fpl_id == 102))
    assert finished_fix is not None and unfinished_fix is not None
    assert finished_fix.home_score == 2
    assert finished_fix.away_score == 0
    assert unfinished_fix.home_score is None
    assert unfinished_fix.away_score is None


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
