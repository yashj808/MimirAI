import math
from datetime import datetime, timezone

from fastapi.testclient import TestClient
from hypothesis import HealthCheck, given, settings as hyp_settings, strategies as st
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import settings
from app.db.models import DataSnapshot, Fixture, Gameweek, Player, Season, Team
from app.db.session import Base, get_db
from app.main import create_app


def _make_memory_session() -> Session:
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    return TestingSessionLocal()


def _seed_basic_season(
    db: Session,
    *,
    num_gws: int = 38,
    current_gw: int | None = 5,
    next_gw: int | None = 6,
) -> tuple[Season, dict[int, Gameweek]]:
    season = Season(name=settings.season_name, rules_version="v1")
    db.add(season)
    db.flush()
    gws: dict[int, Gameweek] = {}
    for n in range(1, num_gws + 1):
        gw = Gameweek(
            season_id=season.id,
            number=n,
            name=f"Gameweek {n}",
            is_current=(n == current_gw),
            is_next=(n == next_gw),
            finished=(current_gw is not None and n <= current_gw),
        )
        db.add(gw)
        gws[n] = gw
    db.flush()
    return season, gws


def test_team_insights_empty_db_returns_stale_empty_rankings(client: TestClient) -> None:
    resp = client.get("/api/v1/team-insights")
    assert resp.status_code == 200
    body = resp.json()
    assert body["gameweek"] == 1
    assert body["total_gameweeks"] == 38
    assert body["attack_rankings"] == []
    assert body["defence_rankings"] == []
    assert body["data_as_of"] is None
    assert body["is_stale"] is True


def test_team_insights_gameweek_validation_and_default_resolution(
    client: TestClient, db_session: Session
) -> None:
    season, gws = _seed_basic_season(db_session, current_gw=17, next_gw=18)
    ars = Team(season_id=season.id, fpl_id=1, name="Arsenal", short_name="ARS")
    avl = Team(season_id=season.id, fpl_id=2, name="Aston Villa", short_name="AVL")
    db_session.add_all([ars, avl])
    db_session.flush()

    # GW18 fixture and GW38 fixture
    db_session.add_all(
        [
            Fixture(
                season_id=season.id,
                fpl_id=1801,
                gameweek_id=gws[18].id,
                home_team_id=ars.id,
                away_team_id=avl.id,
                home_difficulty=2,
                away_difficulty=4,
                finished=False,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=3801,
                gameweek_id=gws[38].id,
                home_team_id=avl.id,
                away_team_id=ars.id,
                home_difficulty=3,
                away_difficulty=3,
                finished=False,
            ),
        ]
    )
    db_session.commit()

    # Omitting gameweek resolves to is_next (18)
    resp_default = client.get("/api/v1/team-insights")
    assert resp_default.status_code == 200
    assert resp_default.json()["gameweek"] == 18

    # Full-season horizon up to GW38 is supported
    resp_gw38 = client.get("/api/v1/team-insights?gameweek=38")
    assert resp_gw38.status_code == 200
    body38 = resp_gw38.json()
    assert body38["gameweek"] == 38
    assert body38["total_gameweeks"] == 38
    assert len(body38["attack_rankings"]) == 2

    # Out-of-bounds gameweeks rejected with 422
    assert client.get("/api/v1/team-insights?gameweek=0").status_code == 422
    assert client.get("/api/v1/team-insights?gameweek=39").status_code == 422

    # Fallback to is_current when no gameweek has is_next=True
    gws[18].is_next = False
    db_session.commit()
    resp_current = client.get("/api/v1/team-insights")
    assert resp_current.status_code == 200
    assert resp_current.json()["gameweek"] == 17


def test_team_insights_freshness_utc_and_stale_fallback(
    client: TestClient, db_session: Session
) -> None:
    season, gws = _seed_basic_season(db_session, current_gw=1, next_gw=2)
    ars = Team(season_id=season.id, fpl_id=1, name="Arsenal", short_name="ARS")
    che = Team(season_id=season.id, fpl_id=2, name="Chelsea", short_name="CHE")
    db_session.add_all([ars, che])
    db_session.flush()
    db_session.add(
        Fixture(
            season_id=season.id,
            fpl_id=201,
            gameweek_id=gws[2].id,
            home_team_id=ars.id,
            away_team_id=che.id,
            finished=False,
        )
    )

    # Naive datetime stored in SQLite for ok snapshot -> must serialize as UTC-aware
    t_ok = datetime(2026, 12, 20, 9, 30, 0)
    db_session.add(
        DataSnapshot(
            source="bootstrap-static",
            fetched_at=t_ok,
            season_id=season.id,
            payload_hash="ok-1",
            parser_version=settings.parser_version,
            status="ok",
        )
    )
    db_session.commit()

    fresh_resp = client.get("/api/v1/team-insights?gameweek=2")
    assert fresh_resp.status_code == 200
    fresh = fresh_resp.json()
    assert fresh["is_stale"] is False
    assert fresh["data_as_of"] is not None
    assert fresh["data_as_of"].endswith("Z") or "+00:00" in fresh["data_as_of"]

    # Subsequent error snapshot -> is_stale=True while preserving last valid data_as_of
    db_session.add(
        DataSnapshot(
            source="bootstrap-static",
            fetched_at=datetime(2026, 12, 20, 10, 0, 0, tzinfo=timezone.utc),
            season_id=season.id,
            payload_hash="err-1",
            parser_version=settings.parser_version,
            status="error",
            error_message="Upstream 503",
        )
    )
    db_session.commit()

    stale_resp = client.get("/api/v1/team-insights?gameweek=2")
    assert stale_resp.status_code == 200
    stale = stale_resp.json()
    assert stale["is_stale"] is True
    assert stale["data_as_of"] == fresh["data_as_of"]


def test_team_insights_null_strengths_fdr_and_metadata_preserved(
    client: TestClient, db_session: Session
) -> None:
    """Live DB has None for strength_attack/defence_home/away; never coerce to 0 or fabricate."""
    season, gws = _seed_basic_season(db_session, current_gw=4, next_gw=5)
    t1 = Team(
        season_id=season.id,
        fpl_id=1,
        code=None,
        name="Alpha FC",
        short_name="ALP",
        position=None,
        strength_attack_home=None,
        strength_attack_away=None,
        strength_defence_home=None,
        strength_defence_away=None,
    )
    t2 = Team(
        season_id=season.id,
        fpl_id=2,
        code=None,
        name="Beta United",
        short_name="BET",
        position=None,
        strength_attack_home=None,
        strength_attack_away=None,
        strength_defence_home=None,
        strength_defence_away=None,
    )
    db_session.add_all([t1, t2])
    db_session.flush()

    # Players with None xg/xa/xgc
    db_session.add_all(
        [
            Player(
                season_id=season.id,
                fpl_id=101,
                team_id=t1.id,
                name="Alpha Fwd",
                web_name="AlphaFwd",
                position="FWD",
                price=70,
                minutes=180,
                xg=None,
                xa=None,
                xgc=None,
            ),
            Player(
                season_id=season.id,
                fpl_id=201,
                team_id=t2.id,
                name="Beta Gk",
                web_name="BetaGk",
                position="GKP",
                price=45,
                minutes=180,
                xg=None,
                xa=None,
                xgc=None,
            ),
        ]
    )

    # Target GW5 fixture with None difficulties
    db_session.add(
        Fixture(
            season_id=season.id,
            fpl_id=501,
            gameweek_id=gws[5].id,
            home_team_id=t1.id,
            away_team_id=t2.id,
            home_difficulty=None,
            away_difficulty=None,
            finished=False,
        )
    )
    db_session.commit()

    resp = client.get("/api/v1/team-insights?gameweek=5")
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["attack_rankings"]) == 2
    assert len(body["defence_rankings"]) == 2

    for entry in body["attack_rankings"] + body["defence_rankings"]:
        assert entry["team_code"] is None
        assert entry["league_position"] is None
        assert len(entry["fixtures"]) == 1
        assert entry["fixtures"][0]["fdr"] is None
        assert 0.25 <= entry["projected_goals"] <= 3.80
        assert 0.25 <= entry["projected_goals_conceded"] <= 3.80
        assert 0.0 < entry["clean_sheet_pct"] < 100.0


def test_team_insights_dgw_and_bgw_aggregation_and_sorting(
    client: TestClient, db_session: Session
) -> None:
    season, gws = _seed_basic_season(db_session, current_gw=5, next_gw=6)
    ars = Team(season_id=season.id, fpl_id=1, code=3, name="Arsenal", short_name="ARS", position=1)
    che = Team(season_id=season.id, fpl_id=2, code=8, name="Chelsea", short_name="CHE", position=4)
    wol = Team(season_id=season.id, fpl_id=3, code=39, name="Wolves", short_name="WOL", position=19)
    blank_team = Team(
        season_id=season.id, fpl_id=4, code=99, name="Blank FC", short_name="BLK", position=10
    )
    db_session.add_all([ars, che, wol, blank_team])
    db_session.flush()

    # Give ARS strong prior attacking & defensive numbers, WOL weak
    for gw_num in range(1, 6):
        db_session.add_all(
            [
                Fixture(
                    season_id=season.id,
                    fpl_id=gw_num * 10 + 1,
                    gameweek_id=gws[gw_num].id,
                    home_team_id=ars.id,
                    away_team_id=wol.id,
                    home_score=3,
                    away_score=0,
                    finished=True,
                ),
                Fixture(
                    season_id=season.id,
                    fpl_id=gw_num * 10 + 2,
                    gameweek_id=gws[gw_num].id,
                    home_team_id=che.id,
                    away_team_id=blank_team.id,
                    home_score=1,
                    away_score=1,
                    finished=True,
                ),
            ]
        )

    # GW6: ARS has a Double Gameweek (vs WOL home, @ CHE away); blank_team has 0 fixtures (BGW)
    db_session.add_all(
        [
            Fixture(
                season_id=season.id,
                fpl_id=601,
                gameweek_id=gws[6].id,
                home_team_id=ars.id,
                away_team_id=wol.id,
                home_difficulty=2,
                away_difficulty=5,
                kickoff_at=datetime(2026, 12, 26, 15, 0, tzinfo=timezone.utc),
                finished=False,
            ),
            Fixture(
                season_id=season.id,
                fpl_id=602,
                gameweek_id=gws[6].id,
                home_team_id=che.id,
                away_team_id=ars.id,
                home_difficulty=4,
                away_difficulty=3,
                kickoff_at=datetime(2026, 12, 29, 20, 0, tzinfo=timezone.utc),
                finished=False,
            ),
        ]
    )
    db_session.commit()

    resp = client.get("/api/v1/team-insights?gameweek=6")
    assert resp.status_code == 200
    body = resp.json()
    atk = body["attack_rankings"]
    dfn = body["defence_rankings"]

    # Active teams ranked 1..3, BGW team sorted last with rank=None and null metrics
    assert [e["rank"] for e in atk] == [1, 2, 3, None]
    assert [e["rank"] for e in dfn] == [1, 2, 3, None]

    blk_atk = atk[-1]
    blk_dfn = dfn[-1]
    assert blk_atk["team_short_name"] == "BLK"
    assert blk_atk["is_blank_gameweek"] is True
    assert blk_atk["is_double_gameweek"] is False
    assert blk_atk["fixture_count"] == 0
    assert blk_atk["fixtures"] == []
    assert blk_atk["projected_goals"] is None
    assert blk_atk["projected_goals_conceded"] is None
    assert blk_atk["clean_sheet_pct"] is None
    assert blk_dfn["team_short_name"] == "BLK"
    assert blk_dfn["rank"] is None
    assert blk_dfn["clean_sheet_pct"] is None

    # ARS DGW checks
    ars_atk = next(e for e in atk if e["team_short_name"] == "ARS")
    assert ars_atk["is_double_gameweek"] is True
    assert ars_atk["is_blank_gameweek"] is False
    assert ars_atk["fixture_count"] == 2
    assert [f["opponent_short_name"] for f in ars_atk["fixtures"]] == ["WOL", "CHE"]
    assert ars_atk["fixtures"][0]["is_home"] is True
    assert ars_atk["fixtures"][1]["is_home"] is False

    # DGW projected_goals sums per-fixture lambdas (allowing rounding tolerance)
    fix_sum = sum(f["projected_goals"] for f in ars_atk["fixtures"])
    assert abs(ars_atk["projected_goals"] - fix_sum) <= 0.02

    # DGW clean_sheet_pct uses 1 - prod(1 - p_i), strictly higher than either single fixture and <= 100
    p1 = ars_atk["fixtures"][0]["clean_sheet_pct"] / 100.0
    p2 = ars_atk["fixtures"][1]["clean_sheet_pct"] / 100.0
    expected_dgw_cs = (1.0 - (1.0 - p1) * (1.0 - p2)) * 100.0
    assert abs(ars_atk["clean_sheet_pct"] - expected_dgw_cs) <= 0.3
    assert ars_atk["clean_sheet_pct"] > max(
        ars_atk["fixtures"][0]["clean_sheet_pct"],
        ars_atk["fixtures"][1]["clean_sheet_pct"],
    )
    assert ars_atk["clean_sheet_pct"] <= 100.0

    # Attack rankings sorted descending by projected_goals; ARS tops with 2 fixtures
    assert atk[0]["team_short_name"] == "ARS"
    active_atk_goals = [e["projected_goals"] for e in atk if e["projected_goals"] is not None]
    assert active_atk_goals == sorted(active_atk_goals, reverse=True)

    # Defence rankings sorted descending by clean_sheet_pct
    active_dfn_cs = [e["clean_sheet_pct"] for e in dfn if e["clean_sheet_pct"] is not None]
    assert active_dfn_cs == sorted(active_dfn_cs, reverse=True)


def test_team_insights_temporal_leakage_guard(
    client: TestClient, db_session: Session
) -> None:
    """Inspecting an earlier GW must not leak future finished fixtures, unassigned fixtures, or cumulative player/position stats."""
    season, gws = _seed_basic_season(db_session, current_gw=5, next_gw=6)
    ars = Team(season_id=season.id, fpl_id=1, name="Arsenal", short_name="ARS", position=1)
    wol = Team(season_id=season.id, fpl_id=2, name="Wolves", short_name="WOL", position=20)
    db_session.add_all([ars, wol])
    db_session.flush()

    # Cumulative player stats reflect future GW1..GW5 performance
    db_session.add_all(
        [
            Player(
                season_id=season.id,
                fpl_id=11,
                team_id=ars.id,
                name="Saka",
                web_name="Saka",
                position="MID",
                price=100,
                minutes=450,
                xg=5.5,
                xa=3.0,
            ),
            Player(
                season_id=season.id,
                fpl_id=12,
                team_id=ars.id,
                name="Raya",
                web_name="Raya",
                position="GKP",
                price=55,
                minutes=450,
                xgc=1.0,
            ),
            Player(
                season_id=season.id,
                fpl_id=21,
                team_id=wol.id,
                name="WolGk",
                web_name="WolGk",
                position="GKP",
                price=45,
                minutes=450,
                xgc=14.0,
            ),
        ]
    )

    # Unassigned fixture (gameweek_id=None) must never be counted
    db_session.add(
        Fixture(
            season_id=season.id,
            fpl_id=9999,
            gameweek_id=None,
            home_team_id=ars.id,
            away_team_id=wol.id,
            home_score=9,
            away_score=0,
            finished=True,
        )
    )

    # Target GW2 fixture (not yet finished in historical view of GW2)
    db_session.add(
        Fixture(
            season_id=season.id,
            fpl_id=201,
            gameweek_id=gws[2].id,
            home_team_id=ars.id,
            away_team_id=wol.id,
            home_difficulty=3,
            away_difficulty=3,
            home_score=4,
            away_score=0,
            finished=True,
        )
    )
    # Future GW3..GW5 blowout fixtures
    for n in (3, 4, 5):
        db_session.add(
            Fixture(
                season_id=season.id,
                fpl_id=n * 100 + 1,
                gameweek_id=gws[n].id,
                home_team_id=ars.id,
                away_team_id=wol.id,
                home_score=5,
                away_score=0,
                finished=True,
            )
        )
    db_session.commit()

    # Inspecting GW2 when GW2..GW5 have finished fixtures (N_t=0 < N_all_t=4):
    # ARS and WOL have 0 prior finished fixtures and cumulative Player/position stats must be ignored,
    # so with neutral FDR=3 both teams must get baseline-symmetric projections!
    resp_gw2 = client.get("/api/v1/team-insights?gameweek=2")
    assert resp_gw2.status_code == 200
    body2 = resp_gw2.json()
    ars_gw2 = next(e for e in body2["attack_rankings"] if e["team_short_name"] == "ARS")
    wol_gw2 = next(e for e in body2["attack_rankings"] if e["team_short_name"] == "WOL")
    assert ars_gw2["projected_goals"] == 1.5
    assert wol_gw2["projected_goals"] == 1.22

    # Inspecting GW6 (all finished fixtures are < 6, so N_t == N_all_t):
    # Now prior form + cumulative xG/xGC + league position apply, boosting ARS strongly vs WOL
    db_session.add(
        Fixture(
            season_id=season.id,
            fpl_id=601,
            gameweek_id=gws[6].id,
            home_team_id=ars.id,
            away_team_id=wol.id,
            home_difficulty=3,
            away_difficulty=3,
            finished=False,
        )
    )
    db_session.commit()

    resp_gw6 = client.get("/api/v1/team-insights?gameweek=6")
    assert resp_gw6.status_code == 200
    body6 = resp_gw6.json()
    ars_gw6 = next(e for e in body6["attack_rankings"] if e["team_short_name"] == "ARS")
    wol_gw6 = next(e for e in body6["attack_rankings"] if e["team_short_name"] == "WOL")
    assert ars_gw6["projected_goals"] > ars_gw2["projected_goals"]
    assert wol_gw6["projected_goals"] < wol_gw2["projected_goals"]


@hyp_settings(max_examples=25, deadline=None, suppress_health_check=[HealthCheck.too_slow])
@given(
    strong_goals=st.integers(min_value=2, max_value=5),
    weak_conceded=st.integers(min_value=2, max_value=5),
    easy_fdr=st.integers(min_value=1, max_value=2),
    hard_fdr=st.integers(min_value=4, max_value=5),
    use_strength=st.booleans(),
)
def test_team_insights_domain_bounds_and_monotonicity_hypothesis(
    strong_goals: int,
    weak_conceded: int,
    easy_fdr: int,
    hard_fdr: int,
    use_strength: bool,
) -> None:
    db = _make_memory_session()
    try:
        season, gws = _seed_basic_season(db, current_gw=4, next_gw=5)
        strong = Team(
            season_id=season.id,
            fpl_id=1,
            name="Strong",
            short_name="STR",
            position=1,
            strength_attack_home=1350 if use_strength else None,
            strength_attack_away=1320 if use_strength else None,
            strength_defence_home=1340 if use_strength else None,
            strength_defence_away=1310 if use_strength else None,
        )
        weak = Team(
            season_id=season.id,
            fpl_id=2,
            name="Weak",
            short_name="WEK",
            position=20,
            strength_attack_home=1050 if use_strength else None,
            strength_attack_away=1030 if use_strength else None,
            strength_defence_home=1040 if use_strength else None,
            strength_defence_away=1020 if use_strength else None,
        )
        avg_opp = Team(
            season_id=season.id,
            fpl_id=3,
            name="Average",
            short_name="AVG",
            position=10,
            strength_attack_home=1180 if use_strength else None,
            strength_attack_away=1180 if use_strength else None,
            strength_defence_home=1180 if use_strength else None,
            strength_defence_away=1180 if use_strength else None,
        )
        db.add_all([strong, weak, avg_opp])
        db.flush()

        # Prior finished matches GW1..GW4
        for n in range(1, 5):
            db.add_all(
                [
                    Fixture(
                        season_id=season.id,
                        fpl_id=n * 10 + 1,
                        gameweek_id=gws[n].id,
                        home_team_id=strong.id,
                        away_team_id=weak.id,
                        home_score=strong_goals,
                        away_score=0,
                        finished=True,
                    ),
                    Fixture(
                        season_id=season.id,
                        fpl_id=n * 10 + 2,
                        gameweek_id=gws[n].id,
                        home_team_id=avg_opp.id,
                        away_team_id=weak.id,
                        home_score=weak_conceded,
                        away_score=1,
                        finished=True,
                    ),
                ]
            )

        # GW5: Strong hosts Weak (easy FDR for Strong, hard FDR for Weak)
        db.add(
            Fixture(
                season_id=season.id,
                fpl_id=501,
                gameweek_id=gws[5].id,
                home_team_id=strong.id,
                away_team_id=weak.id,
                home_difficulty=easy_fdr,
                away_difficulty=hard_fdr,
                finished=False,
            )
        )
        db.commit()

        app = create_app()
        app.dependency_overrides[get_db] = lambda: db
        with TestClient(app) as tc:
            resp = tc.get("/api/v1/team-insights?gameweek=5")
            assert resp.status_code == 200
            body = resp.json()

        by_short = {e["team_short_name"]: e for e in body["attack_rankings"]}
        str_entry = by_short["STR"]
        wek_entry = by_short["WEK"]

        for entry in (str_entry, wek_entry):
            fix = entry["fixtures"][0]
            assert 0.25 <= fix["projected_goals"] <= 3.80
            assert 0.25 <= fix["projected_goals_conceded"] <= 3.80
            assert 0.0 < fix["clean_sheet_pct"] < 100.0
            expected_cs = round(math.exp(-fix["projected_goals_conceded"]) * 100.0, 1)
            # Rounding lambda to 2 decimal places shifts exp(-lambda)*100 by up to ~0.44
            assert abs(fix["clean_sheet_pct"] - expected_cs) <= 0.5

        # Stronger attack & easier FDR -> higher projected goals & lower opponent clean sheet %
        assert str_entry["projected_goals"] > wek_entry["projected_goals"]
        assert str_entry["clean_sheet_pct"] > wek_entry["clean_sheet_pct"]
    finally:
        db.close()
