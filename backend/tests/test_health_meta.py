from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.config import settings
from app.db.models import DataSnapshot, Fixture, Gameweek, Player, Season, Team


def test_health_endpoint(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["database"] == "ok"
    assert "timestamp" in body


def test_meta_empty_db_reports_stale(client: TestClient) -> None:
    response = client.get("/api/v1/meta")
    assert response.status_code == 200
    body = response.json()
    assert body["season"] == settings.season_name
    assert body["total_gameweeks"] == 38
    assert body["is_stale"] is True
    assert body["data_as_of"] is None


def test_players_and_fixtures_with_seeded_data(client: TestClient, db_session: Session) -> None:
    now = datetime.now(timezone.utc)
    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()

    gw2 = Gameweek(season_id=season.id, number=2, name="Gameweek 2", is_current=True)
    gw3 = Gameweek(season_id=season.id, number=3, name="Gameweek 3", is_next=True)
    db_session.add_all([gw2, gw3])
    db_session.flush()

    ars = Team(season_id=season.id, fpl_id=1, name="Arsenal", short_name="ARS")
    avl = Team(season_id=season.id, fpl_id=2, name="Aston Villa", short_name="AVL")
    db_session.add_all([ars, avl])
    db_session.flush()

    saka = Player(
        season_id=season.id,
        fpl_id=10,
        team_id=ars.id,
        name="Bukayo Saka",
        web_name="Saka",
        position="MID",
        price=100,
        availability="a",
        chance_of_playing_next_round=100,
        selected_by_percent=38.5,
        form=7.2,
        total_points=42,
        minutes=450,
    )
    watkins = Player(
        season_id=season.id,
        fpl_id=20,
        team_id=avl.id,
        name="Ollie Watkins",
        web_name="Watkins",
        position="FWD",
        price=90,
        availability="a",
        total_points=35,
        minutes=430,
    )
    db_session.add_all([saka, watkins])

    fixture = Fixture(
        season_id=season.id,
        fpl_id=101,
        gameweek_id=gw3.id,
        home_team_id=ars.id,
        away_team_id=avl.id,
        home_difficulty=3,
        away_difficulty=4,
        finished=False,
    )
    snapshot = DataSnapshot(
        source="bootstrap-static",
        fetched_at=now,
        season_id=season.id,
        gameweek_id=gw2.id,
        payload_hash="abc123",
        parser_version=settings.parser_version,
        status="ok",
    )
    db_session.add_all([fixture, snapshot])
    db_session.commit()

    meta_resp = client.get("/api/v1/meta")
    assert meta_resp.status_code == 200
    assert meta_resp.json()["is_stale"] is False
    assert meta_resp.json()["current_gameweek"] == 2
    assert meta_resp.json()["next_gameweek"] == 3

    players_resp = client.get("/api/v1/players?position=MID&team=ARS")
    assert players_resp.status_code == 200
    pdata = players_resp.json()
    assert pdata["count"] == 1
    assert pdata["players"][0]["web_name"] == "Saka"
    assert pdata["players"][0]["price"] == 100

    fixtures_resp = client.get("/api/v1/fixtures?horizon=36")
    assert fixtures_resp.status_code == 200
    fdata = fixtures_resp.json()
    assert fdata["start_gameweek"] == 3
    assert fdata["end_gameweek"] == 38
    assert len(fdata["fixtures"]) == 1
    assert fdata["fixtures"][0]["home_team_short"] == "ARS"

    arch_resp = client.get("/api/v1/meta/architecture")
    assert arch_resp.status_code == 200
    arch = arch_resp.json()
    assert arch["season"] == settings.season_name
    assert arch["is_stale"] is False
    assert arch["database_metrics"]["players"] == 2
    assert arch["database_metrics"]["fixtures"] == 1
    assert any(r["path"] == "/api/v1/meta/architecture" for r in arch["routes"])
    assert arch["mermaid"].startswith("flowchart LR")
    assert all(e["protocol"] and e["input_format"] and e["output_format"] for e in arch["edges"])

    dev_html = client.get("/dev/architecture")
    assert dev_html.status_code == 200
    assert "text/html" in dev_html.headers["content-type"]
    assert "System Architecture" in dev_html.text

    dev_data = client.get("/dev/architecture/data")
    assert dev_data.status_code == 200
    assert dev_data.json()["database_metrics"]["players"] == 2
