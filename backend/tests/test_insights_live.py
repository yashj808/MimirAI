import math
from datetime import datetime, timedelta, timezone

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
from app.services.projection import build_matchup_context, project_player_gameweek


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
        assert body["matchup_context"]["opponent_id"] == ips.id
        assert body["matchup_context"]["opponent_short"] == "IPS"
        assert body["matchup_context"]["is_home"] is True
        assert body["matchup_context"]["verdict"] == "Favorable"
        assert body["matchup_context"]["verdict_score"] > 0
        assert body["matchup_context"]["conclusion"] == body["matchup_context"]["summary"]
        assert "Favorable home matchup vs IPS" in body["matchup_context"]["summary"]
        assert body["matchup_context"]["strength_data_available"] is True
        assert len(body["matchup_context"]["pros"]) >= 1
        assert body["projection"] is not None
        assert body["projection"]["player_id"] == saka.id
        assert body["projection"]["gameweek"] == 3
        assert body["projection"]["expected_points"] > 0
        assert any("xG/xA" in d for d in body["projection"]["drivers"])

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
        assert body["recent_history"][0]["opponent_short"] is None
        assert body["recent_history"][0]["is_home"] is None


def test_player_insights_chronological_sort_history_opponents_dgw_bgw_and_nulls(
    db_session: Session,
) -> None:
    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()

    gws = [
        Gameweek(
            season_id=season.id,
            number=n,
            name=f"Gameweek {n}",
            finished=(n <= 6),
            is_next=(n == 7),
        )
        for n in range(1, 9)
    ]
    db_session.add_all(gws)
    db_session.flush()
    gw_by_num = {g.number: g for g in gws}

    ars = Team(
        season_id=season.id,
        fpl_id=1,
        name="Arsenal",
        short_name="ARS",
        strength_attack_home=1350,
        strength_attack_away=1310,
        strength_defence_home=1320,
        strength_defence_away=1290,
    )
    che = Team(
        season_id=season.id,
        fpl_id=2,
        name="Chelsea",
        short_name="CHE",
        strength_attack_home=1250,
        strength_attack_away=1220,
        strength_defence_home=1200,
        strength_defence_away=1180,
    )
    avl = Team(
        season_id=season.id,
        fpl_id=3,
        name="Aston Villa",
        short_name="AVL",
        strength_attack_home=1230,
        strength_attack_away=1200,
        strength_defence_home=1190,
        strength_defence_away=1170,
    )
    db_session.add_all([ars, che, avl])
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
        chance_of_playing_next_round=None,
        selected_by_percent=None,
        form=None,
        total_points=45,
        minutes=450,
    )
    db_session.add(saka)
    db_session.flush()

    # Insert stats intentionally OUT of chronological order:
    # GW1 (10 min), GW6 (90 min, null goals/assists/saves/cs), GW2 (80 min, DGW in history),
    # GW5 (90 min), GW3 (90 min), GW4 (90 min, no fixture stored).
    # Last 5 chronologically are GW2..GW6 -> avg mins = (80+90+90+90+90)/5 = 88.0.
    # If unsorted by insertion order, GW1 (10 min) would wrongly be in [-5:]!
    db_session.add_all(
        [
            PlayerGameweekStat(
                player_id=saka.id,
                gameweek_id=gw_by_num[1].id,
                minutes=10,
                points=1,
                goals=0,
                assists=0,
                xg=0.05,
                xa=0.02,
            ),
            PlayerGameweekStat(
                player_id=saka.id,
                gameweek_id=gw_by_num[6].id,
                minutes=90,
                points=None,
                goals=None,
                assists=None,
                xg=None,
                xa=None,
                saves=None,
                clean_sheets=None,
            ),
            PlayerGameweekStat(
                player_id=saka.id,
                gameweek_id=gw_by_num[2].id,
                minutes=80,
                points=7,
                goals=1,
                assists=0,
                xg=0.4,
                xa=0.2,
            ),
            PlayerGameweekStat(
                player_id=saka.id,
                gameweek_id=gw_by_num[5].id,
                minutes=90,
                points=6,
                goals=0,
                assists=1,
                xg=0.3,
                xa=0.4,
            ),
            PlayerGameweekStat(
                player_id=saka.id,
                gameweek_id=gw_by_num[3].id,
                minutes=90,
                points=8,
                goals=1,
                assists=0,
                xg=0.5,
                xa=0.1,
            ),
            PlayerGameweekStat(
                player_id=saka.id,
                gameweek_id=gw_by_num[4].id,
                minutes=90,
                points=5,
                goals=0,
                assists=1,
                xg=0.2,
                xa=0.3,
            ),
        ]
    )

    # History fixtures:
    # GW2: DGW for ARS (2 fixtures -> opponent_short & is_home must stay None)
    # GW3: ARS home vs CHE (single fixture -> CHE, is_home=True)
    # GW4: no fixture for ARS -> None, None
    # GW5: ARS away at AVL (single fixture -> AVL, is_home=False)
    # GW6: ARS home vs AVL (single fixture -> AVL, is_home=True)
    # Target GW7: DGW for ARS (vs CHE home, @ AVL away)
    # Target GW8: BGW for ARS (CHE vs AVL exists, ARS has 0 fixtures)
    db_session.add_all(
        [
            Fixture(
                season_id=season.id,
                fpl_id=201,
                gameweek_id=gw_by_num[2].id,
                home_team_id=ars.id,
                away_team_id=che.id,
                home_difficulty=3,
                away_difficulty=4,
                finished=True,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=202,
                gameweek_id=gw_by_num[2].id,
                home_team_id=avl.id,
                away_team_id=ars.id,
                home_difficulty=3,
                away_difficulty=3,
                finished=True,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=203,
                gameweek_id=gw_by_num[3].id,
                home_team_id=ars.id,
                away_team_id=che.id,
                home_difficulty=3,
                away_difficulty=4,
                finished=True,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=205,
                gameweek_id=gw_by_num[5].id,
                home_team_id=avl.id,
                away_team_id=ars.id,
                home_difficulty=3,
                away_difficulty=3,
                finished=True,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=206,
                gameweek_id=gw_by_num[6].id,
                home_team_id=ars.id,
                away_team_id=avl.id,
                home_difficulty=3,
                away_difficulty=4,
                finished=True,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=2071,
                gameweek_id=gw_by_num[7].id,
                home_team_id=ars.id,
                away_team_id=che.id,
                home_difficulty=2,
                away_difficulty=4,
                finished=False,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=2072,
                gameweek_id=gw_by_num[7].id,
                home_team_id=avl.id,
                away_team_id=ars.id,
                home_difficulty=3,
                away_difficulty=2,
                finished=False,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=2081,
                gameweek_id=gw_by_num[8].id,
                home_team_id=che.id,
                away_team_id=avl.id,
                home_difficulty=3,
                away_difficulty=3,
                finished=False,
            ),
        ]
    )
    db_session.add(
        DataSnapshot(
            source="fpl_bootstrap",
            fetched_at=datetime(2026, 12, 18, 9, 0, tzinfo=timezone.utc),
            payload_hash="ok-hash-2",
            parser_version="0.1.0",
            status="ok",
        )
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
        # DGW GW7 check
        dgw_resp = tc.get(f"/api/v1/players/{saka.id}/insights?gameweek=7")
        assert dgw_resp.status_code == 200
        dgw_body = dgw_resp.json()

        # Null preservation on player
        assert dgw_body["player"]["chance_of_playing_next_round"] is None
        assert dgw_body["player"]["selected_by_percent"] is None
        assert dgw_body["player"]["form"] is None

        # Chronological last 5 GWs: 2, 3, 4, 5, 6
        hist = dgw_body["recent_history"]
        assert [row["gameweek"] for row in hist] == [2, 3, 4, 5, 6]
        assert dgw_body["avg_minutes_recent"] == 88.0

        # History opponent_short & is_home: DGW -> None, single -> populated, missing -> None
        assert hist[0]["opponent_short"] is None and hist[0]["is_home"] is None  # GW2 DGW
        assert hist[1]["opponent_short"] == "CHE" and hist[1]["is_home"] is True  # GW3 home
        assert hist[2]["opponent_short"] is None and hist[2]["is_home"] is None  # GW4 missing
        assert hist[3]["opponent_short"] == "AVL" and hist[3]["is_home"] is False  # GW5 away
        assert hist[4]["opponent_short"] == "AVL" and hist[4]["is_home"] is True  # GW6 home

        # Strict null preservation on GW6 stats (never coerced to 0)
        assert hist[4]["points"] is None
        assert hist[4]["goals"] is None
        assert hist[4]["assists"] is None
        assert hist[4]["xg"] is None
        assert hist[4]["xa"] is None
        assert hist[4]["saves"] is None
        assert hist[4]["clean_sheets"] is None

        # DGW matchup & projection (uses true last-5 minutes = 88.0, not GW1's 10 min)
        assert dgw_body["matchup_context"]["opponent_id"] == che.id
        assert dgw_body["matchup_context"]["opponent_short"] == "CHE"
        assert dgw_body["projection"] is not None
        assert dgw_body["projection"]["gameweek"] == 7
        assert dgw_body["projection"]["expected_minutes"] == 88.0
        assert "Double gameweek (2 fixtures)" in dgw_body["projection"]["drivers"]

        # BGW GW8 check
        bgw_resp = tc.get(f"/api/v1/players/{saka.id}/insights?gameweek=8")
        assert bgw_resp.status_code == 200
        bgw_body = bgw_resp.json()
        assert bgw_body["matchup_context"] is None
        assert bgw_body["projection"] is not None
        assert bgw_body["projection"]["gameweek"] == 8
        assert bgw_body["projection"]["expected_points"] == 0.0
        assert bgw_body["projection"]["expected_minutes"] == 0.0
        assert bgw_body["projection"]["drivers"] == ["Blank gameweek (no fixture)"]


def test_player_insights_auto_refreshes_when_new_gw_is_played(db_session: Session) -> None:
    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()
    gw1 = Gameweek(season_id=season.id, number=1, name="Gameweek 1", finished=True)
    gw2 = Gameweek(season_id=season.id, number=2, name="Gameweek 2", is_current=True, finished=False)
    gw3 = Gameweek(season_id=season.id, number=3, name="Gameweek 3", is_next=True)
    db_session.add_all([gw1, gw2, gw3])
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

    # Only GW1 is cached, while GW2 is now current/live
    db_session.add(
        PlayerGameweekStat(
            player_id=saka.id,
            gameweek_id=gw1.id,
            minutes=90,
            points=5,
            goals=0,
            assists=1,
            xg=0.2,
            xa=0.3,
        )
    )
    db_session.commit()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/element-summary/10/"):
            return httpx.Response(
                200,
                json={
                    "fixtures": [],
                    "history": [
                        {"round": 1, "minutes": 90, "total_points": 5, "goals_scored": 0, "assists": 1, "expected_goals": "0.20", "expected_assists": "0.30", "saves": 0, "clean_sheets": 0},
                        {"round": 2, "minutes": 90, "total_points": 12, "goals_scored": 2, "assists": 0, "expected_goals": "0.95", "expected_assists": "0.15", "saves": 0, "clean_sheets": 1},
                    ],
                },
            )
        return httpx.Response(404)

    app = create_app()
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_players_fpl_client] = lambda: FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(handler),
    )

    with TestClient(app) as tc:
        resp = tc.get(f"/api/v1/players/{saka.id}/insights?gameweek=3")
        assert resp.status_code == 200
        body = resp.json()
        assert [row["gameweek"] for row in body["recent_history"]] == [1, 2]
        assert body["recent_history"][1]["points"] == 12


def test_matchup_zero_or_null_strengths_never_fabricated() -> None:
    ars = Team(
        id=1,
        season_id=1,
        fpl_id=1,
        name="Arsenal",
        short_name="ARS",
        strength_attack_home=0,
        strength_attack_away=0,
        strength_defence_home=0,
        strength_defence_away=0,
    )
    lee = Team(
        id=2,
        season_id=1,
        fpl_id=2,
        name="Leeds",
        short_name="LEE",
        strength_attack_home=None,
        strength_attack_away=None,
        strength_defence_home=0,
        strength_defence_away=None,
    )
    saka = Player(
        id=10,
        season_id=1,
        fpl_id=10,
        team_id=1,
        name="Bukayo Saka",
        web_name="Saka",
        position="MID",
        price=100,
        availability="a",
        minutes=0,
    )
    fix = Fixture(
        id=101,
        season_id=1,
        fpl_id=101,
        gameweek_id=1,
        home_team_id=1,
        away_team_id=2,
        home_difficulty=3,
        away_difficulty=4,
        finished=False,
    )

    mc = build_matchup_context(saka, fix, 1, {1: ars, 2: lee})
    assert mc.team_attack_strength is None
    assert mc.opponent_defence_strength is None
    assert mc.strength_data_available is False
    assert mc.own_team_record is None
    assert mc.opponent_record is None
    assert mc.summary == mc.conclusion
    assert all("Strength" not in f.label for f in mc.pros + mc.cons)


def test_matchup_real_fixture_records_leakage_guard_and_xgc_per_90(db_session: Session) -> None:
    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()

    gws = [
        Gameweek(
            season_id=season.id,
            number=n,
            name=f"Gameweek {n}",
            finished=(n <= 4),
            is_next=(n == 4),
        )
        for n in range(1, 6)
    ]
    db_session.add_all(gws)
    db_session.flush()
    gw_by_num = {g.number: g for g in gws}

    ars = Team(
        season_id=season.id,
        fpl_id=1,
        name="Arsenal",
        short_name="ARS",
        position=1,
        strength_attack_home=0,
        strength_defence_home=0,
    )
    wol = Team(
        season_id=season.id,
        fpl_id=2,
        name="Wolves",
        short_name="WOL",
        position=19,
        strength_attack_away=0,
        strength_defence_away=0,
    )
    che = Team(season_id=season.id, fpl_id=3, name="Chelsea", short_name="CHE", position=6)
    db_session.add_all([ars, wol, che])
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
        total_points=30,
        minutes=270,
        xg=1.8,
        xa=0.9,
        xgc=2.5,
        penalties_order=1,
    )
    raya = Player(
        season_id=season.id,
        fpl_id=11,
        team_id=ars.id,
        name="David Raya",
        web_name="Raya",
        position="GKP",
        price=55,
        availability="a",
        minutes=270,
        xgc=1.8,
    )
    # Wolves defenders: one with >= 270 mins, one with < 270 mins (must be excluded from xGC/90)
    wol_gk = Player(
        season_id=season.id,
        fpl_id=21,
        team_id=wol.id,
        name="Jose Sa",
        web_name="Sa",
        position="GKP",
        price=45,
        availability="a",
        minutes=270,
        xgc=5.4,  # 1.80 xGC/90
    )
    wol_sub_def = Player(
        season_id=season.id,
        fpl_id=22,
        team_id=wol.id,
        name="Sub Defender",
        web_name="SubDef",
        position="DEF",
        price=40,
        availability="a",
        minutes=90,
        xgc=5.0,
    )
    wol_mid = Player(
        season_id=season.id,
        fpl_id=23,
        team_id=wol.id,
        name="Wolves Mid",
        web_name="WolMid",
        position="MID",
        price=55,
        availability="a",
        minutes=270,
        xgc=6.0,
    )
    db_session.add_all([saka, raya, wol_gk, wol_sub_def, wol_mid])
    db_session.flush()

    # GW1-3 finished fixtures (prior to target GW4):
    # ARS: GW1 Home vs CHE 3-0 (W, CS), GW2 Home vs WOL 2-0 (W, CS), GW3 Away at CHE 1-1 (D)
    # -> ARS overall: 3P 2W-1D-0L, GF 6, GA 1, CS 2; Home: 2P 2W-0D-0L, GF 5, GA 0, CS 2
    # WOL: GW1 Away at CHE 1-3 (L), GW2 Away at ARS 0-2 (L), GW3 Home vs CHE 1-2 (L)
    # -> WOL overall: 3P 0W-0D-3L, GF 2, GA 7, CS 0; Away: 2P 0W-0D-2L, GF 1, GA 5, CS 0
    # Leakage fixtures (MUST be excluded for target_gw=4):
    # - GW4 finished fixture (gw == target_gw)
    # - GW5 finished fixture (gw > target_gw)
    # - GW2 unfinished fixture with non-null scores
    db_session.add_all(
        [
            Fixture(
                season_id=season.id,
                fpl_id=301,
                gameweek_id=gw_by_num[1].id,
                home_team_id=ars.id,
                away_team_id=che.id,
                home_score=3,
                away_score=0,
                finished=True,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=302,
                gameweek_id=gw_by_num[2].id,
                home_team_id=ars.id,
                away_team_id=wol.id,
                home_score=2,
                away_score=0,
                finished=True,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=303,
                gameweek_id=gw_by_num[3].id,
                home_team_id=che.id,
                away_team_id=ars.id,
                home_score=1,
                away_score=1,
                finished=True,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=304,
                gameweek_id=gw_by_num[1].id,
                home_team_id=che.id,
                away_team_id=wol.id,
                home_score=3,
                away_score=1,
                finished=True,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=305,
                gameweek_id=gw_by_num[3].id,
                home_team_id=wol.id,
                away_team_id=che.id,
                home_score=1,
                away_score=2,
                finished=True,
            ),
            # Unfinished fixture in GW2 should never count
            Fixture(
                season_id=season.id,
                fpl_id=306,
                gameweek_id=gw_by_num[2].id,
                home_team_id=wol.id,
                away_team_id=ars.id,
                home_score=9,
                away_score=9,
                finished=False,
            ),
            # Target GW4 fixture: ARS (home) vs WOL (away), marked finished=True to verify gw < target_gw leakage guard!
            Fixture(
                season_id=season.id,
                fpl_id=307,
                gameweek_id=gw_by_num[4].id,
                home_team_id=ars.id,
                away_team_id=wol.id,
                home_difficulty=2,
                away_difficulty=5,
                home_score=5,
                away_score=0,
                finished=True,
            ),
            # Future GW5 fixture
            Fixture(
                season_id=season.id,
                fpl_id=308,
                gameweek_id=gw_by_num[5].id,
                home_team_id=ars.id,
                away_team_id=che.id,
                home_score=4,
                away_score=4,
                finished=True,
            ),
        ]
    )
    db_session.add(
        PlayerGameweekStat(
            player_id=saka.id,
            gameweek_id=gw_by_num[3].id,
            minutes=90,
            points=10,
            goals=1,
            assists=0,
            xg=0.7,
            xa=0.3,
        )
    )
    db_session.add(
        DataSnapshot(
            source="bootstrap+fixtures",
            fetched_at=datetime(2026, 12, 18, 8, 0, tzinfo=timezone.utc),
            payload_hash="ok-real-records",
            parser_version="0.1.0",
            status="ok",
        )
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
        resp = tc.get(f"/api/v1/players/{saka.id}/insights?gameweek=4")
        assert resp.status_code == 200
        mc = resp.json()["matchup_context"]

    assert mc["strength_data_available"] is False
    assert mc["team_attack_strength"] is None
    assert mc["opponent_defence_strength"] is None
    assert mc["verdict"] == "Favorable"

    own = mc["own_team_record"]
    opp = mc["opponent_record"]
    assert own == {
        "team_short": "ARS",
        "league_position": 1,
        "played": 3,
        "wins": 2,
        "draws": 1,
        "losses": 0,
        "goals_for": 6,
        "goals_against": 1,
        "clean_sheets": 2,
        "venue_scope": "home",
        "venue_played": 2,
        "venue_wins": 2,
        "venue_draws": 0,
        "venue_losses": 0,
        "venue_goals_for": 5,
        "venue_goals_against": 0,
        "venue_clean_sheets": 2,
        "xgc_per_90": 0.6,
    }
    assert opp == {
        "team_short": "WOL",
        "league_position": 19,
        "played": 3,
        "wins": 0,
        "draws": 0,
        "losses": 3,
        "goals_for": 2,
        "goals_against": 7,
        "clean_sheets": 0,
        "venue_scope": "away",
        "venue_played": 2,
        "venue_wins": 0,
        "venue_draws": 0,
        "venue_losses": 2,
        "venue_goals_for": 1,
        "venue_goals_against": 5,
        "venue_clean_sheets": 0,
        "xgc_per_90": 1.8,
    }

    pro_labels = {f["label"] for f in mc["pros"]}
    assert "Official FDR 2" in pro_labels
    assert "Leaky Opponent Defence" in pro_labels
    assert "High-Scoring Team Attack" in pro_labels
    assert "High xGI Involvement" in pro_labels
    assert "Penalty Taker" in pro_labels
    assert "Table Advantage" in pro_labels
    assert "Nailed Minutes" in pro_labels


def test_dgw_deterministic_ordering_and_bgw_matchup_none(db_session: Session) -> None:
    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()

    gw1 = Gameweek(season_id=season.id, number=1, name="Gameweek 1", finished=True)
    gw2 = Gameweek(season_id=season.id, number=2, name="Gameweek 2", is_next=True)
    gw3 = Gameweek(season_id=season.id, number=3, name="Gameweek 3")
    db_session.add_all([gw1, gw2, gw3])
    db_session.flush()

    ars = Team(season_id=season.id, fpl_id=1, name="Arsenal", short_name="ARS")
    bha = Team(season_id=season.id, fpl_id=2, name="Brighton", short_name="BHA")
    eve = Team(season_id=season.id, fpl_id=3, name="Everton", short_name="EVE")
    db_session.add_all([ars, bha, eve])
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
        minutes=90,
    )
    db_session.add(saka)
    db_session.flush()

    t_early = datetime(2026, 8, 22, 12, 30, tzinfo=timezone.utc)
    t_late = t_early + timedelta(days=3)

    # Insert later kickoff (lower fpl_id) BEFORE earlier kickoff (higher fpl_id), plus a null kickoff
    # Deterministic order: (kickoff_at is None, kickoff_at, fpl_id) -> BHA (t_early, 900) must anchor!
    db_session.add_all(
        [
            Fixture(
                season_id=season.id,
                fpl_id=100,
                gameweek_id=gw2.id,
                home_team_id=eve.id,
                away_team_id=ars.id,
                kickoff_at=t_late,
                home_difficulty=3,
                away_difficulty=3,
                finished=False,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=50,
                gameweek_id=gw2.id,
                home_team_id=ars.id,
                away_team_id=eve.id,
                kickoff_at=None,
                home_difficulty=2,
                away_difficulty=4,
                finished=False,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=900,
                gameweek_id=gw2.id,
                home_team_id=ars.id,
                away_team_id=bha.id,
                kickoff_at=t_early,
                home_difficulty=2,
                away_difficulty=4,
                finished=False,
            ),
            # GW3: only BHA vs EVE (ARS has Blank GW)
            Fixture(
                season_id=season.id,
                fpl_id=901,
                gameweek_id=gw3.id,
                home_team_id=bha.id,
                away_team_id=eve.id,
                finished=False,
            ),
        ]
    )
    db_session.add(
        PlayerGameweekStat(
            player_id=saka.id,
            gameweek_id=gw1.id,
            minutes=90,
            points=8,
            goals=1,
            assists=0,
        )
    )
    db_session.add(
        DataSnapshot(
            source="bootstrap+fixtures",
            fetched_at=datetime(2026, 8, 20, 8, 0, tzinfo=timezone.utc),
            payload_hash="ok-dgw-order",
            parser_version="0.1.0",
            status="ok",
        )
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
        dgw_mc = tc.get(f"/api/v1/players/{saka.id}/insights?gameweek=2").json()["matchup_context"]
        assert dgw_mc["opponent_id"] == bha.id
        assert dgw_mc["opponent_short"] == "BHA"
        assert dgw_mc["is_home"] is True
        dgw_factor = next(f for f in dgw_mc["pros"] if f["label"] == "Double Gameweek")
        assert dgw_factor["impact"] == 2.0
        assert "3 fixtures" in dgw_factor["detail"]
        assert "@ EVE (FDR 3)" in dgw_factor["detail"]
        assert "vs EVE (FDR 2)" in dgw_factor["detail"]

        bgw_mc = tc.get(f"/api/v1/players/{saka.id}/insights?gameweek=3").json()["matchup_context"]
        assert bgw_mc is None


def test_matchup_positional_rules_gw1_signals_recent_slicing_and_xp_unchanged() -> None:
    ars = Team(id=1, season_id=1, fpl_id=1, name="Arsenal", short_name="ARS", position=2)
    bur = Team(id=2, season_id=1, fpl_id=2, name="Burnley", short_name="BUR", position=18)
    mci = Team(id=3, season_id=1, fpl_id=3, name="Man City", short_name="MCI", position=1)
    teams = {1: ars, 2: bur, 3: mci}

    gw1 = Gameweek(id=1, season_id=1, number=1, name="Gameweek 1", finished=True)
    gw2 = Gameweek(id=2, season_id=1, number=2, name="Gameweek 2", finished=True)
    gw3 = Gameweek(id=3, season_id=1, number=3, name="Gameweek 3", finished=True)
    gw_by_id = {1: gw1, 2: gw2, 3: gw3}

    # Finished fixtures for DEF / GKP / MID positional rules
    season_fixtures = [
        # ARS solid defence: 1 clean sheet (50% >= 40%), 0.5 GA/match
        Fixture(id=1, season_id=1, fpl_id=1, gameweek_id=1, home_team_id=1, away_team_id=2, home_score=2, away_score=0, finished=True),
        Fixture(id=2, season_id=1, fpl_id=2, gameweek_id=2, home_team_id=1, away_team_id=3, home_score=2, away_score=1, finished=True),
        # BUR low-scoring: 0 goals in 2 matches
        Fixture(id=3, season_id=1, fpl_id=3, gameweek_id=2, home_team_id=2, away_team_id=3, home_score=0, away_score=3, finished=True),
        # MCI high-scoring: 3 goals vs BUR + 2 vs ARS = 5 goals in 2? Wait: ARS beat MCI 1-0, so add another MCI match
        Fixture(id=4, season_id=1, fpl_id=4, gameweek_id=3, home_team_id=3, away_team_id=2, home_score=4, away_score=0, finished=True),
    ]

    # 1) GW1 with ZERO finished fixtures still surfaces player-level signals (xGI/90, penalties_order, set_piece_order, form)
    gw1_fix = Fixture(
        id=10, season_id=1, fpl_id=10, gameweek_id=1, home_team_id=1, away_team_id=2, home_difficulty=2, away_difficulty=4, finished=False
    )
    gw1_mid = Player(
        id=10, season_id=1, fpl_id=10, team_id=1, name="Mid", web_name="Mid", position="MID",
        price=90, availability="a", minutes=270, xg=1.5, xa=0.6, penalties_order=1,
    )
    gw1_mid_mc = build_matchup_context(gw1_mid, gw1_fix, 1, teams, season_fixtures=[])
    assert gw1_mid_mc.own_team_record is None
    assert {"High xGI Involvement", "Penalty Taker"}.issubset({f.label for f in gw1_mid_mc.pros})

    gw1_def = Player(
        id=11, season_id=1, fpl_id=11, team_id=1, name="Def", web_name="Def", position="DEF",
        price=55, availability="d", chance_of_playing_next_round=75, minutes=180, set_piece_order=1, yellow_cards=4,
    )
    gw1_def_mc = build_matchup_context(gw1_def, gw1_fix, 1, teams, season_fixtures=[])
    assert "Attacking / Set-Piece Upside" in {f.label for f in gw1_def_mc.pros}
    assert {"Fitness Doubt", "Suspension Risk"}.issubset({f.label for f in gw1_def_mc.cons})

    # 2) DEF positional matchup with real records (Low-Scoring Opponent, Solid Team Defence)
    def_mc = build_matchup_context(
        gw1_def,
        Fixture(id=11, season_id=1, fpl_id=11, gameweek_id=3, home_team_id=1, away_team_id=2, home_difficulty=2, away_difficulty=4, finished=False),
        3,
        teams,
        season_fixtures=season_fixtures,
        gw_by_id=gw_by_id,
    )
    assert {"Low-Scoring Opponent", "Solid Team Defence"}.issubset({f.label for f in def_mc.pros})

    # 3) GKP Save Volume Upside vs high-scoring opponent + recent_stats[-5:] slicing
    gkp = Player(
        id=12, season_id=1, fpl_id=12, team_id=2, name="Keeper", web_name="Keeper", position="GKP",
        price=45, availability="a", minutes=540,
    )
    # Index 0 has 10 mins & 0 saves; last 5 have 90 mins & 4 saves each -> saves/90 = 4.0, avg_min = 90.0
    six_stats = [
        PlayerGameweekStat(player_id=12, gameweek_id=1, minutes=10, saves=0),
        *[PlayerGameweekStat(player_id=12, gameweek_id=1, minutes=90, saves=4) for _ in range(5)],
    ]
    gkp_fix = Fixture(
        id=12, season_id=1, fpl_id=12, gameweek_id=4, home_team_id=2, away_team_id=3, home_difficulty=5, away_difficulty=2, finished=False
    )
    gkp_mc = build_matchup_context(
        gkp, gkp_fix, 4, teams, season_fixtures=season_fixtures, recent_stats=six_stats, gw_by_id=gw_by_id
    )
    gkp_pros = {f.label for f in gkp_mc.pros}
    gkp_cons = {f.label for f in gkp_mc.cons}
    assert "Save Volume Upside" in gkp_pros
    assert "Nailed Minutes" in gkp_pros
    assert "High-Scoring Opponent" in gkp_cons
    assert "Leaky Team Defence" in gkp_cons

    # 4) project_player_gameweek (xP) remains completely unchanged regardless of matchup-only fields
    plain_ars = Team(id=1, season_id=1, fpl_id=1, name="Arsenal", short_name="ARS", position=None)
    plain_bur = Team(id=2, season_id=1, fpl_id=2, name="Burnley", short_name="BUR", position=None)
    plain_mid = Player(
        id=10, season_id=1, fpl_id=10, team_id=1, name="Mid", web_name="Mid", position="MID",
        price=90, availability="a", minutes=270, form=6.0,
    )
    enriched_mid = Player(
        id=10, season_id=1, fpl_id=10, team_id=1, name="Mid", web_name="Mid", position="MID",
        price=90, availability="a", minutes=270, form=6.0, xg=8.5, xa=4.2, xgc=1.1,
        penalties_order=1, set_piece_order=1,
    )
    plain_fix = Fixture(id=10, season_id=1, fpl_id=10, gameweek_id=3, home_team_id=1, away_team_id=2, home_difficulty=2, away_difficulty=4, finished=False)
    scored_fix = Fixture(id=10, season_id=1, fpl_id=10, gameweek_id=3, home_team_id=1, away_team_id=2, home_difficulty=2, away_difficulty=4, home_score=3, away_score=0, finished=False)

    xp_plain = project_player_gameweek(plain_mid, 3, [plain_fix], True, teams_by_id={1: plain_ars, 2: plain_bur})
    xp_enriched = project_player_gameweek(enriched_mid, 3, [scored_fix], True, teams_by_id=teams)
    assert xp_plain == xp_enriched


def test_matchup_zero_net_score_never_negative_zero() -> None:
    """IEEE-754 cancellation (e.g. +1.2 + -0.8 + -0.4 = -2.22e-16) must not emit -0.0."""
    aaa = Team(id=1, season_id=1, fpl_id=1, name="Alpha", short_name="AAA", position=8)
    bbb = Team(id=2, season_id=1, fpl_id=2, name="Bravo", short_name="BBB", position=7)
    ccc = Team(id=3, season_id=1, fpl_id=3, name="Charlie", short_name="CCC", position=9)
    teams = {1: aaa, 2: bbb, 3: ccc}
    gws = {
        n: Gameweek(id=n, season_id=1, number=n, name=f"Gameweek {n}", finished=(n < 4))
        for n in range(1, 5)
    }
    # AAA away: 1W-1D-1L (1.33 PPG -> Away Travel -0.4) and 1 goal in 3 matches (0.33 GF/g -> Low Team Goal Output -0.8)
    # BBB home: 2 draws (1.50 GF/g, 1.50 GA/g -> neutral)
    fixtures = [
        Fixture(id=1, season_id=1, fpl_id=1, gameweek_id=1, home_team_id=3, away_team_id=1, home_score=0, away_score=1, finished=True),
        Fixture(id=2, season_id=1, fpl_id=2, gameweek_id=2, home_team_id=3, away_team_id=1, home_score=0, away_score=0, finished=True),
        Fixture(id=3, season_id=1, fpl_id=3, gameweek_id=3, home_team_id=3, away_team_id=1, home_score=2, away_score=0, finished=True),
        Fixture(id=4, season_id=1, fpl_id=4, gameweek_id=1, home_team_id=2, away_team_id=3, home_score=1, away_score=1, finished=True),
        Fixture(id=5, season_id=1, fpl_id=5, gameweek_id=2, home_team_id=2, away_team_id=3, home_score=2, away_score=2, finished=True),
    ]
    next_fix = Fixture(
        id=6, season_id=1, fpl_id=6, gameweek_id=4, home_team_id=2, away_team_id=1, away_difficulty=3, finished=False
    )
    mid = Player(
        id=1,
        season_id=1,
        fpl_id=1,
        team_id=1,
        name="Midfielder",
        web_name="Mid",
        position="MID",
        price=65,
        availability="a",
        minutes=270,
        xg=1.5,
        xa=0.6,
    )

    mc = build_matchup_context(mid, next_fix, 4, teams, season_fixtures=fixtures, gw_by_id=gws)
    assert mc.verdict == "Balanced"
    assert mc.verdict_score == 0.0
    assert math.copysign(1.0, mc.verdict_score) == 1.0
    assert "(net +0.0)" in mc.conclusion
    assert "(net -0.0)" not in mc.conclusion
    assert mc.summary == mc.conclusion
