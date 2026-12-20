from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.db.models import DataSnapshot, Fixture, Gameweek, Player, Season, Team
from app.services.recommender import estimate_effective_ownership


def _seed_recommender_world(db: Session, start_gw: int = 10, end_gw: int = 16) -> list[int]:
    """Seed 6 teams, 15 squad players + 2 strong targets across multiple GWs."""
    season = Season(name="2026-27")
    db.add(season)
    db.flush()

    teams: list[Team] = []
    for idx in range(1, 7):
        t = Team(
            season_id=season.id,
            fpl_id=idx,
            code=idx,
            name=f"Team {idx}",
            short_name=f"T{idx}",
            strength_attack_home=1220,
            strength_attack_away=1200,
            strength_defence_home=1180,
            strength_defence_away=1160,
        )
        db.add(t)
        teams.append(t)
    db.flush()

    for gw in range(start_gw, end_gw + 1):
        gw_row = Gameweek(
            season_id=season.id,
            number=gw,
            name=f"GW{gw}",
            is_next=(gw == start_gw),
        )
        db.add(gw_row)
        db.flush()
        # Pair teams so every team plays each GW; teams[3] and teams[4] are both home with FDR 2
        for pair in ((0, 1), (3, 2), (4, 5)):
            db.add(
                Fixture(
                    season_id=season.id,
                    fpl_id=gw * 10 + pair[0],
                    gameweek_id=gw_row.id,
                    home_team_id=teams[pair[0]].id,
                    away_team_id=teams[pair[1]].id,
                    home_difficulty=2,
                    away_difficulty=3,
                    finished=False,
                )
            )

    # 15 squad players: starting XI (1 GKP, 4 DEF, 4 MID, 2 FWD) + bench (1 GKP, 1 DEF, 1 MID, 1 FWD)
    positions = (
        ["GKP"] + ["DEF"] * 4 + ["MID"] * 4 + ["FWD"] * 2
        + ["GKP", "DEF", "MID", "FWD"]
    )
    squad_ids: list[int] = []
    for i, pos in enumerate(positions, start=1):
        # Make starting MID #8 injured so there's a clear upgrade candidate
        is_injured_mid = i == 8
        p = Player(
            season_id=season.id,
            fpl_id=i,
            team_id=teams[(i - 1) % 6].id,
            name=f"Squad Player {i}",
            web_name=f"Player{i}",
            position=pos,
            price=60 if pos in ("MID", "FWD") else 45,
            availability="i" if is_injured_mid else "a",
            chance_of_playing_next_round=0 if is_injured_mid else 100,
            selected_by_percent=12.0,
            form=0.5 if is_injured_mid else 5.5,
            total_points=40,
            minutes=0 if is_injured_mid else 900,
        )
        db.add(p)
        db.flush()
        squad_ids.append(p.id)

    # Target A: High-EO template midfielder (on team 4, which has only 2 squad players)
    db.add(
        Player(
            season_id=season.id,
            fpl_id=101,
            team_id=teams[3].id,
            name="Template Star",
            web_name="TemplateStar",
            position="MID",
            price=65,
            availability="a",
            chance_of_playing_next_round=100,
            selected_by_percent=62.5,
            form=8.2,
            total_points=95,
            minutes=900,
        )
    )
    # Target B: Low-EO differential midfielder (on team 5, which has only 2 squad players)
    db.add(
        Player(
            season_id=season.id,
            fpl_id=102,
            team_id=teams[4].id,
            name="Diff Gem",
            web_name="DiffGem",
            position="MID",
            price=65,
            availability="a",
            chance_of_playing_next_round=100,
            selected_by_percent=3.4,
            form=8.2,
            total_points=95,
            minutes=900,
        )
    )

    db.add(
        DataSnapshot(
            source="fpl_bootstrap",
            fetched_at=datetime.now(timezone.utc),
            season_id=season.id,
            payload_hash="test_hash",
            parser_version="v1",
            status="ok",
        )
    )
    db.commit()
    return squad_ids


def _build_squad_payload(squad_ids: list[int], bank: int = 20, free_transfers: int = 1) -> dict:
    return {
        "picks": [
            {
                "player_id": pid,
                "position_in_squad": idx,
                "is_captain": idx == 1,
                "is_vice_captain": idx == 2,
            }
            for idx, pid in enumerate(squad_ids, start=1)
        ],
        "bank": bank,
        "free_transfers": free_transfers,
    }


def test_recommender_suggests_transfer_and_6gw_roadmap(client: TestClient, db_session: Session):
    squad_ids = _seed_recommender_world(db_session, start_gw=10, end_gw=16)

    resp = client.post(
        "/api/v1/plans/recommend",
        json={
            "squad": _build_squad_payload(squad_ids, bank=20, free_transfers=1),
            "start_gameweek": 10,
            "horizon_gws": 6,
            "risk_profile": "balanced",
        },
    )
    assert resp.status_code == 200
    data = resp.json()

    assert data["primary_decision"] == "transfer"
    assert data["horizon_start_gw"] == 10
    assert data["horizon_end_gw"] == 15
    assert len(data["next_6gw_roadmap"]) == 6
    assert data["total_horizon_net_gain_vs_hold"] > 0

    imm = data["immediate_recommendation"]
    assert imm["gameweek"] == 10
    assert imm["action"] == "transfer"
    assert len(imm["transfers"]) == 1
    assert imm["transfers"][0]["out_player_id"] == squad_ids[7]  # injured Player8
    assert len(imm["player_deltas"]) == 1
    assert imm["player_deltas"][0]["in_eo_estimate"] is not None


def test_recommender_rolls_when_no_meaningful_upgrade(client: TestClient, db_session: Session):
    squad_ids = _seed_recommender_world(db_session, start_gw=10, end_gw=15)
    # Heal Player8 and remove targets so holding/rolling is optimal
    injured = db_session.query(Player).filter(Player.id == squad_ids[7]).first()
    assert injured is not None
    injured.availability = "a"
    injured.chance_of_playing_next_round = 100
    injured.form = 8.5
    injured.minutes = 900
    db_session.query(Player).filter(Player.fpl_id.in_([101, 102])).delete()
    db_session.commit()

    resp = client.post(
        "/api/v1/plans/recommend",
        json={
            "squad": _build_squad_payload(squad_ids, bank=20, free_transfers=1),
            "start_gameweek": 10,
            "horizon_gws": 6,
            "risk_profile": "balanced",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["primary_decision"] == "roll"
    imm = data["immediate_recommendation"]
    assert imm["action"] == "roll"
    assert imm["free_transfers_before"] == 1
    assert imm["free_transfers_after"] == 2
    assert imm["hit_cost"] == 0


def test_recommender_risk_profiles_respect_eo(client: TestClient, db_session: Session):
    squad_ids = _seed_recommender_world(db_session, start_gw=10, end_gw=15)

    safe_resp = client.post(
        "/api/v1/plans/recommend",
        json={
            "squad": _build_squad_payload(squad_ids, bank=20, free_transfers=1),
            "start_gameweek": 10,
            "horizon_gws": 6,
            "risk_profile": "safe",
        },
    )
    diff_resp = client.post(
        "/api/v1/plans/recommend",
        json={
            "squad": _build_squad_payload(squad_ids, bank=20, free_transfers=1),
            "start_gameweek": 10,
            "horizon_gws": 6,
            "risk_profile": "differential",
        },
    )
    assert safe_resp.status_code == 200
    assert diff_resp.status_code == 200

    safe_in = safe_resp.json()["immediate_recommendation"]["player_deltas"][0]["in_web_name"]
    diff_in = diff_resp.json()["immediate_recommendation"]["player_deltas"][0]["in_web_name"]
    assert safe_in == "TemplateStar"
    assert diff_in == "DiffGem"


def test_recommender_clamps_horizon_at_gw38(client: TestClient, db_session: Session):
    squad_ids = _seed_recommender_world(db_session, start_gw=36, end_gw=38)

    resp = client.post(
        "/api/v1/plans/recommend",
        json={
            "squad": _build_squad_payload(squad_ids, bank=20, free_transfers=1),
            "start_gameweek": 36,
            "horizon_gws": 6,
            "risk_profile": "balanced",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["horizon_start_gw"] == 36
    assert data["horizon_end_gw"] == 38
    assert len(data["next_6gw_roadmap"]) == 3


def test_estimate_eo_preserves_none():
    p = Player(
        fpl_id=999,
        team_id=1,
        name="Unknown Own",
        web_name="UnknownOwn",
        position="MID",
        price=50,
        availability="a",
        selected_by_percent=None,
    )
    assert estimate_effective_ownership(p, 6.0, 7.0) is None


def test_recommender_rejects_invalid_squad(client: TestClient, db_session: Session):
    _seed_recommender_world(db_session, start_gw=10, end_gw=15)
    resp = client.post(
        "/api/v1/plans/recommend",
        json={
            "squad": {"picks": [], "bank": 0, "free_transfers": 1},
            "start_gameweek": 10,
            "horizon_gws": 6,
        },
    )
    assert resp.status_code in (400, 422)
