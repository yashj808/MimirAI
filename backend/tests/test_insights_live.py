from datetime import datetime, timezone

import httpx
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.adapters.fpl_client import FPLClient
from app.api.v1.meta import get_meta_fpl_client
from app.api.v1.players import get_players_fpl_client
from app.config import settings
from app.db.models import DataSnapshot, Fixture, Gameweek, Player, PlayerGameweekStat, Season, Team
from app.db.session import get_db
from app.main import create_app
from app.services.projection import project_player_gameweek


def test_player_insights_ingests_history_and_computes_matchup(db_session: Session) -> None:
    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()
    gw1 = Gameweek(season_id=season.id, number=1, name="Gameweek 1", finished=True)
    gw2 = Gameweek(season_id=season.id, number=2, name="Gameweek 2", finished=True)
    gw3 = Gameweek(season_id=season.id, number=3, name="Gameweek 3", is_next=True)
    db_session.add_all([gw1, gw2, gw3])
    db_session.flush()

    ars = Team(
        season_id=season.id,
        fpl_id=1,
        name="Arsenal",
        short_name="ARS",
        strength_attack_home=1360,
        strength_defence_home=1340,
    )
    ips = Team(
        season_id=season.id,
        fpl_id=2,
        name="Ipswich",
        short_name="IPS",
        strength_attack_away=1080,
        strength_defence_away=1100,
    )
    db_session.add_all([ars, ips])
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
        form=7.5,
        total_points=20,
        minutes=180,
    )
    db_session.add(saka)
    db_session.flush()

    fix = Fixture(
        season_id=season.id,
        fpl_id=101,
        gameweek_id=gw3.id,
        home_team_id=ars.id,
        away_team_id=ips.id,
        home_difficulty=2,
        away_difficulty=5,
        finished=False,
    )
    db_session.add(fix)
    db_session.commit()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/element-summary/10/"):
            return httpx.Response(
                200,
                json={
                    "fixtures": [],
                    "history": [
                        {
                            "round": 1,
                            "minutes": 90,
                            "total_points": 11,
                            "goals_scored": 1,
                            "assists": 1,
                            "expected_goals": "0.65",
                            "expected_assists": "0.45",
                            "saves": 0,
                            "clean_sheets": 1,
                        },
                        {
                            "round": 2,
                            "minutes": 90,
                            "total_points": 9,
                            "goals_scored": 1,
                            "assists": 0,
                            "expected_goals": "0.55",
                            "expected_assists": "0.35",
                            "saves": 0,
                            "clean_sheets": 1,
                        },
                    ],
                },
            )
        if request.url.path.endswith("/event/3/live/"):
            return httpx.Response(
                200,
                json={
                    "elements": [
                        {
                            "id": 10,
                            "stats": {
                                "minutes": 75,
                                "total_points": 8,
                                "goals_scored": 1,
                                "assists": 0,
                                "bonus": 2,
                                "bps": 34,
                            },
                        }
                    ]
                },
            )
        return httpx.Response(404)

    mock_client = FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(handler),
    )

    app = create_app()
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_players_fpl_client] = lambda: mock_client
    app.dependency_overrides[get_meta_fpl_client] = lambda: mock_client

    with TestClient(app) as tc:
        resp = tc.get(f"/api/v1/players/{saka.id}/insights?gameweek=3")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["recent_history"]) == 2
        assert body["xg_per_90"] == 0.6
        assert body["xa_per_90"] == 0.4
        assert body["avg_minutes_recent"] == 90.0
        assert "Favorable attacking matchup" in body["matchup_context"]["summary"]

        live_resp = tc.get("/api/v1/live?gameweek=3")
        assert live_resp.status_code == 200
        live_body = live_resp.json()
        assert live_body["gameweek"] == 3
        assert live_body["elements"][0]["total_points"] == 8

    # Verify xG/xA + team strength projection signal
    stats = db_session.query(PlayerGameweekStat).filter_by(player_id=saka.id).all()
    proj = project_player_gameweek(
        player=saka,
        gameweek=3,
        team_fixtures=[fix],
        gw_has_any_fixtures=True,
        recent_stats=stats,
        teams_by_id={ars.id: ars, ips.id: ips},
    )
    assert any("xG/xA" in d for d in proj.drivers)
    assert any("Attacking edge" in d for d in proj.drivers)


def test_player_insights_reflects_error_snapshot_staleness(db_session: Session) -> None:
    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()
    gw1 = Gameweek(season_id=season.id, number=1, name="Gameweek 1", finished=True)
    gw2 = Gameweek(season_id=season.id, number=2, name="Gameweek 2", is_next=True)
    db_session.add_all([gw1, gw2])
    db_session.flush()

    ars = Team(season_id=season.id, fpl_id=1, name="Arsenal", short_name="ARS")
    db_session.add(ars)
    db_session.flush()

    saka = Player(
        season_id=season.id,
        fpl_id=10,
        team_id=ars.id,
        name="Bukayo Saka",
        web_name="Saka",
        position="MID",
        price=100,
    )
    db_session.add(saka)
    db_session.flush()

    db_session.add(
        PlayerGameweekStat(
            player_id=saka.id,
            gameweek_id=gw1.id,
            minutes=90,
            points=10,
            goals=1,
            assists=0,
            xg=0.5,
            xa=0.2,
        )
    )
    t_ok = datetime(2026, 12, 17, 7, 0, tzinfo=timezone.utc)
    t_err = datetime(2026, 12, 17, 8, 0, tzinfo=timezone.utc)
    db_session.add_all(
        [
            DataSnapshot(
                source="fpl_bootstrap",
                fetched_at=t_ok,
                payload_hash="ok-hash",
                parser_version="0.1.0",
                status="ok",
            ),
            DataSnapshot(
                source="fpl_bootstrap",
                fetched_at=t_err,
                payload_hash="err-hash",
                parser_version="0.1.0",
                status="error",
                error_message="Upstream 503",
            ),
        ]
    )
    db_session.commit()

    app = create_app()
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_players_fpl_client] = lambda: FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(lambda _req: httpx.Response(500)),
    )

    with TestClient(app) as tc:
        resp = tc.get(f"/api/v1/players/{saka.id}/insights?gameweek=2")
        assert resp.status_code == 200
        body = resp.json()
        assert body["is_stale"] is True
        assert body["data_as_of"] is not None
        assert len(body["recent_history"]) == 1
