from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.config import settings
from app.db.models import Fixture, Gameweek, Player, Season, Team


def _seed_20_teams_and_38_gws(
    db: Session,
    *,
    current_gw: int = 5,
    next_gw: int = 6,
) -> tuple[Season, dict[int, Gameweek], list[Team]]:
    season = Season(name=settings.season_name, rules_version="v1")
    db.add(season)
    db.flush()

    gws: dict[int, Gameweek] = {}
    for n in range(1, 39):
        gw = Gameweek(
            season_id=season.id,
            number=n,
            name=f"Gameweek {n}",
            is_current=(n == current_gw),
            is_next=(n == next_gw),
            finished=(n <= current_gw),
        )
        db.add(gw)
        gws[n] = gw
    db.flush()

    teams: list[Team] = []
    for i in range(1, 21):
        team = Team(
            season_id=season.id,
            fpl_id=i,
            code=100 + i,
            name=f"Team {i:02d}",
            short_name=f"T{i:02d}",
            position=None,
            strength_attack_home=None,
            strength_attack_away=None,
            strength_defence_home=None,
            strength_defence_away=None,
        )
        db.add(team)
        teams.append(team)
    db.flush()
    return season, gws, teams


def test_unassigned_finished_fixture_does_not_disable_upcoming_gw_signals(
    client: TestClient, db_session: Session
) -> None:
    """Regression: a finished fixture with gameweek_id=None must not poison n_all and disable cumulative signals for upcoming GWs."""
    season, gws, teams = _seed_20_teams_and_38_gws(db_session, current_gw=5, next_gw=6)
    strong = teams[0]
    weak = teams[1]
    strong.position = 1
    weak.position = 20

    db_session.add_all(
        [
            Player(
                season_id=season.id,
                fpl_id=9001,
                team_id=strong.id,
                name="Strong Striker",
                web_name="StrFwd",
                position="FWD",
                price=100,
                minutes=450,
                xg=6.0,
                xa=2.5,
            ),
            Player(
                season_id=season.id,
                fpl_id=9002,
                team_id=weak.id,
                name="Weak Keeper",
                web_name="WekGk",
                position="GKP",
                price=45,
                minutes=450,
                xgc=12.0,
            ),
        ]
    )

    # Unassigned finished fixture (gameweek_id=None)
    db_session.add(
        Fixture(
            season_id=season.id,
            fpl_id=9999,
            gameweek_id=None,
            home_team_id=strong.id,
            away_team_id=weak.id,
            home_score=4,
            away_score=0,
            finished=True,
        )
    )

    # Target GW6 fixture
    db_session.add(
        Fixture(
            season_id=season.id,
            fpl_id=601,
            gameweek_id=gws[6].id,
            home_team_id=strong.id,
            away_team_id=weak.id,
            home_difficulty=3,
            away_difficulty=3,
            finished=False,
        )
    )
    db_session.commit()

    resp = client.get("/api/v1/team-insights?gameweek=6")
    assert resp.status_code == 200
    body = resp.json()
    str_entry = next(e for e in body["attack_rankings"] if e["team_id"] == strong.id)
    wek_entry = next(e for e in body["attack_rankings"] if e["team_id"] == weak.id)

    # Upcoming GW6 must still surface league_position and apply cumulative xG/xGC signals
    assert str_entry["league_position"] == 1
    assert wek_entry["league_position"] == 20
    assert str_entry["projected_goals"] > 1.5


def test_gw38_mixed_tgw_dgw_sgw_bgw_and_null_edge_cases(
    client: TestClient, db_session: Session
) -> None:
    """Boundary probe: 20 teams in GW38 with 3-fix TGW, 2-fix DGW, SGW, BGW, mixed kickoff tz, null stats, and finished None-score fixture."""
    season, gws, teams = _seed_20_teams_and_38_gws(db_session, current_gw=37, next_gw=38)

    # All players have 0 minutes and None xG/xA/xGC
    for idx, team in enumerate(teams):
        db_session.add(
            Player(
                season_id=season.id,
                fpl_id=1000 + idx,
                team_id=team.id,
                name=f"Player {idx}",
                web_name=f"P{idx}",
                position="GKP" if idx % 2 == 0 else "FWD",
                price=50,
                minutes=0,
                xg=None,
                xa=None,
                xgc=None,
            )
        )

    # Finished GW1 fixture with home_score=None should be safely ignored
    db_session.add(
        Fixture(
            season_id=season.id,
            fpl_id=101,
            gameweek_id=gws[1].id,
            home_team_id=teams[0].id,
            away_team_id=teams[1].id,
            home_score=None,
            away_score=1,
            finished=True,
        )
    )

    # GW38: T00 plays 3 fixtures (TGW, mixing naive & aware kickoffs), T04 plays 2 (DGW),
    # T01..T03, T05..T16 play 1 (SGW), T17..T19 play 0 (BGW)
    gw38_fixtures = [
        (0, 1, datetime(2027, 5, 24, 15, 0)),  # naive kickoff
        (0, 2, datetime(2027, 5, 24, 19, 0, tzinfo=timezone.utc)),  # aware kickoff
        (3, 0, None),
        (4, 5, datetime(2027, 5, 24, 15, 0, tzinfo=timezone.utc)),
        (6, 4, datetime(2027, 5, 24, 17, 30, tzinfo=timezone.utc)),
        (7, 8, None),
        (9, 10, None),
        (11, 12, None),
        (13, 14, None),
        (15, 16, None),
    ]
    for idx, (h, a, kickoff) in enumerate(gw38_fixtures):
        db_session.add(
            Fixture(
                season_id=season.id,
                fpl_id=3800 + idx,
                gameweek_id=gws[38].id,
                home_team_id=teams[h].id,
                away_team_id=teams[a].id,
                kickoff_at=kickoff,
                home_difficulty=None,
                away_difficulty=None,
                finished=False,
            )
        )
    db_session.commit()

    resp = client.get("/api/v1/team-insights?gameweek=38")
    assert resp.status_code == 200
    body = resp.json()
    assert body["gameweek"] == 38
    assert len(body["attack_rankings"]) == 20
    assert len(body["defence_rankings"]) == 20

    t0 = next(e for e in body["attack_rankings"] if e["team_id"] == teams[0].id)
    assert t0["fixture_count"] == 3
    assert t0["is_double_gameweek"] is True
    assert t0["is_blank_gameweek"] is False
    assert [f["opponent_id"] for f in t0["fixtures"]] == [
        teams[1].id,
        teams[2].id,
        teams[3].id,
    ]
    assert all(f["fdr"] is None for f in t0["fixtures"])

    bgw_entries = [e for e in body["attack_rankings"] if e["is_blank_gameweek"]]
    assert len(bgw_entries) == 3
    assert all(e["rank"] is None and e["projected_goals"] is None for e in bgw_entries)
