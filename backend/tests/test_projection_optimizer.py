from datetime import datetime, timezone
import time

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.config import settings
from app.db.models import DataSnapshot, Fixture, Gameweek, Player, Season, Team
from app.schemas.squad import SquadPick, SquadState
from app.services.projection import project_player_gameweek
from app.services.rules import DEFAULT_RULES, validate_squad


def _seed_full_pool(db: Session) -> tuple[list[Player], list[Team]]:
    season = Season(name=settings.season_name, rules_version="v1")
    db.add(season)
    db.flush()

    gws = [Gameweek(season_id=season.id, number=n, name=f"Gameweek {n}", is_next=(n == 3)) for n in range(1, 39)]
    db.add_all(gws)
    db.flush()

    teams = [Team(season_id=season.id, fpl_id=i, name=f"Club {i}", short_name=f"C{i}") for i in range(1, 8)]
    db.add_all(teams)
    db.flush()

    specs = [
        # (fpl_id, club_idx, pos, price, form, mins, avail)
        (1, 0, "GKP", 50, 4.5, 450, "a"),
        (2, 1, "GKP", 45, 3.5, 450, "a"),
        (3, 6, "GKP", 50, 6.0, 450, "a"),
        (4, 0, "DEF", 60, 5.2, 450, "a"),
        (5, 1, "DEF", 55, 4.8, 450, "a"),
        (6, 2, "DEF", 50, 4.1, 450, "a"),
        (7, 3, "DEF", 45, 3.2, 450, "a"),
        (8, 4, "DEF", 45, 2.5, 270, "a"),
        (9, 5, "DEF", 50, 6.5, 450, "a"),
        (10, 1, "MID", 85, 6.2, 450, "a"),
        (11, 2, "MID", 75, 5.5, 450, "a"),
        (12, 3, "MID", 65, 4.5, 450, "a"),
        (13, 4, "MID", 55, 2.2, 180, "a"),
        (14, 5, "MID", 50, 3.0, 360, "a"),
        (15, 6, "MID", 90, 8.8, 450, "a"),
        (16, 0, "FWD", 95, 7.5, 450, "a"),
        (17, 2, "FWD", 75, 5.0, 450, "a"),
        (18, 3, "FWD", 60, 3.8, 450, "a"),
        (19, 6, "FWD", 85, 7.2, 450, "a"),
    ]
    players: list[Player] = []
    for fpl_id, c_idx, pos, price, form, mins, avail in specs:
        p = Player(
            season_id=season.id,
            fpl_id=fpl_id,
            team_id=teams[c_idx].id,
            name=f"Player {fpl_id}",
            web_name=f"P{fpl_id}",
            position=pos,
            price=price,
            form=form,
            minutes=mins,
            availability=avail,
            total_points=int(form * 5),
        )
        db.add(p)
        players.append(p)
    db.flush()

    # Seed fixtures for GW3..GW38 (club 6 gets favorable difficulty=2, club 4 gets tough=5)
    fpl_fix_id = 1
    for gw in gws[2:]:
        # Club 0 vs Club 1, Club 2 vs Club 3, Club 4 vs Club 5, Club 6 vs Club 0 (DGW for 0/6 test or simple)
        pairs = [(0, 1, 3, 3), (2, 3, 3, 3), (5, 4, 2, 5), (6, 4, 2, 5)]
        for h, a, hd, ad in pairs:
            db.add(
                Fixture(
                    season_id=season.id,
                    fpl_id=fpl_fix_id,
                    gameweek_id=gw.id,
                    home_team_id=teams[h].id,
                    away_team_id=teams[a].id,
                    home_difficulty=hd,
                    away_difficulty=ad,
                    finished=False,
                )
            )
            fpl_fix_id += 1
    db.commit()
    return players, teams


def _build_squad_from_players(players: list[Player]) -> SquadState:
    by_fpl = {p.fpl_id: p for p in players}
    xi_fpl = [1, 4, 5, 6, 7, 10, 11, 12, 16, 17, 18]
    bench_fpl = [2, 8, 13, 14]
    picks = []
    for idx, fid in enumerate(xi_fpl + bench_fpl, start=1):
        p = by_fpl[fid]
        picks.append(
            SquadPick(
                player_id=p.id,
                position_in_squad=idx,
                is_captain=(fid == 16),
                is_vice_captain=(fid == 10),
                purchase_price=p.price,
            )
        )
    return SquadState(picks=picks, bank=40, free_transfers=1)


def test_projection_blank_and_unavailable_and_double_gw(db_session: Session) -> None:
    players, teams = _seed_full_pool(db_session)
    saka_like = players[14]  # fpl_id=15, club 6, form 8.8

    # Blank gameweek when other teams play but club 6 has no fixture
    blank = project_player_gameweek(saka_like, 10, [], gw_has_any_fixtures=True)
    assert blank.expected_points == 0.0
    assert "Blank gameweek" in blank.drivers[0]

    # Single easy home fixture vs double fixture
    easy_home = Fixture(
        season_id=saka_like.season_id,
        fpl_id=999,
        home_team_id=teams[6].id,
        away_team_id=teams[4].id,
        home_difficulty=2,
        away_difficulty=5,
    )
    single = project_player_gameweek(saka_like, 3, [easy_home], gw_has_any_fixtures=True)
    double = project_player_gameweek(saka_like, 3, [easy_home, easy_home], gw_has_any_fixtures=True)
    assert single.expected_points > 4.0
    assert double.expected_points > single.expected_points * 1.7
    assert single.range[0] < single.expected_points < single.range[1]


def test_evaluate_plan_endpoint_legal_and_illegal(client: TestClient, db_session: Session) -> None:
    players, _ = _seed_full_pool(db_session)
    by_fpl = {p.fpl_id: p for p in players}
    squad = _build_squad_from_players(players)

    # Legal: transfer P13 (MID, price 55, form 2.2) -> P15 (MID, price 90, form 8.8), bank=40 -> remaining=5
    resp = client.post(
        "/api/v1/plans/evaluate",
        json={
            "squad": squad.model_dump(),
            "start_gameweek": 3,
            "end_gameweek": 7,
            "transfers": [{"gameweek": 3, "out_player_id": by_fpl[13].id, "in_player_id": by_fpl[15].id}],
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["is_legal"] is True
    assert body["remaining_bank"] == 5
    assert body["total_hit_cost"] == 0
    assert len(body["gameweek_breakdown"]) == 5

    # Illegal: transfer P14 (50) -> P15 (90) when bank=0 -> short by £4.0m
    broke_squad = squad.model_copy(update={"bank": 0})
    bad_resp = client.post(
        "/api/v1/plans/evaluate",
        json={
            "squad": broke_squad.model_dump(),
            "start_gameweek": 3,
            "end_gameweek": 5,
            "transfers": [{"gameweek": 3, "out_player_id": by_fpl[14].id, "in_player_id": by_fpl[15].id}],
        },
    )
    assert bad_resp.status_code == 200
    bad_body = bad_resp.json()
    assert bad_body["is_legal"] is False
    assert any("Insufficient budget" in r for r in bad_body["rejection_reasons"])


def test_optimize_full_season_horizon_bounded_and_legal(client: TestClient, db_session: Session) -> None:
    players, _ = _seed_full_pool(db_session)
    by_id = {p.id: p for p in players}
    by_fpl = {p.fpl_id: p for p in players}
    squad = _build_squad_from_players(players)

    t0 = time.perf_counter()
    resp = client.post(
        "/api/v1/plans/optimize",
        json={
            "squad": squad.model_dump(),
            "start_gameweek": 3,
            "end_gameweek": 38,
            "max_transfers_first_gw": 2,
            "locked_player_ids": [by_fpl[16].id],
            "excluded_player_ids": [by_fpl[19].id],
            "top_k": 5,
        },
    )
    elapsed = time.perf_counter() - t0
    assert resp.status_code == 200
    assert elapsed < 3.0

    data = resp.json()
    assert data["horizon_start_gw"] == 3
    assert data["horizon_end_gw"] == 38
    assert len(data["plans"]) >= 1

    # Verify top plan respects locked/excluded players and has 36 GWs
    top = data["plans"][0]
    assert len(top["gameweek_breakdown"]) == 36
    for move in top["transfers"]:
        assert move["out_player_id"] != by_fpl[16].id
        assert move["in_player_id"] != by_fpl[19].id
        assert validate_squad(squad.picks, by_id, DEFAULT_RULES) == []


def test_projections_endpoint_and_chip_rules(client: TestClient, db_session: Session) -> None:
    players, _ = _seed_full_pool(db_session)
    by_fpl = {p.fpl_id: p for p in players}
    squad = _build_squad_from_players(players)

    proj_resp = client.get("/api/v1/projections?gameweek=3")
    assert proj_resp.status_code == 200
    proj_data = proj_resp.json()
    assert proj_data["gameweek"] == 3
    assert len(proj_data["projections"]) == len(players)

    # Normal hold vs Triple Captain vs Bench Boost on GW3
    base_resp = client.post(
        "/api/v1/plans/evaluate",
        json={"squad": squad.model_dump(), "start_gameweek": 3, "end_gameweek": 3, "transfers": []},
    ).json()
    tc_resp = client.post(
        "/api/v1/plans/evaluate",
        json={
            "squad": squad.model_dump(),
            "start_gameweek": 3,
            "end_gameweek": 3,
            "transfers": [],
            "chips": {"3": "triple_captain"},
        },
    ).json()
    bb_resp = client.post(
        "/api/v1/plans/evaluate",
        json={
            "squad": squad.model_dump(),
            "start_gameweek": 3,
            "end_gameweek": 3,
            "transfers": [],
            "chips": {"3": "bench_boost"},
        },
    ).json()
    assert tc_resp["proposed_expected_points"] > base_resp["proposed_expected_points"]
    assert bb_resp["proposed_expected_points"] > base_resp["proposed_expected_points"]

    # Wildcard waives -4 hit on 2 transfers when only 1 FT
    wc_resp = client.post(
        "/api/v1/plans/evaluate",
        json={
            "squad": squad.model_dump(),
            "start_gameweek": 3,
            "end_gameweek": 3,
            "transfers": [
                {"gameweek": 3, "out_player_id": by_fpl[13].id, "in_player_id": by_fpl[15].id},
                {"gameweek": 3, "out_player_id": by_fpl[8].id, "in_player_id": by_fpl[9].id},
            ],
            "chips": {"3": "wildcard"},
        },
    ).json()
    assert wc_resp["is_legal"] is True
    assert wc_resp["total_hit_cost"] == 0


def test_optimize_propagates_stale_snapshot_and_supports_chips(client: TestClient, db_session: Session) -> None:
    players, _ = _seed_full_pool(db_session)
    squad = _build_squad_from_players(players)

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
                error_message="Upstream timeout",
            ),
        ]
    )
    db_session.commit()

    base_opt = client.post(
        "/api/v1/plans/optimize",
        json={
            "squad": squad.model_dump(),
            "start_gameweek": 3,
            "end_gameweek": 4,
            "max_transfers_first_gw": 0,
            "top_k": 1,
        },
    )
    assert base_opt.status_code == 200
    base_data = base_opt.json()
    assert base_data["is_stale"] is True
    assert base_data["data_as_of"] is not None

    # Invalid squad early return (15 picks with unknown player ID) also preserves is_stale=True
    invalid_picks = [p.model_copy() for p in squad.picks]
    invalid_picks[0] = invalid_picks[0].model_copy(update={"player_id": 999999})
    invalid_squad = squad.model_copy(update={"picks": invalid_picks})
    bad_opt = client.post(
        "/api/v1/plans/optimize",
        json={
            "squad": invalid_squad.model_dump(),
            "start_gameweek": 3,
            "end_gameweek": 4,
        },
    )
    assert bad_opt.status_code == 200
    assert bad_opt.json()["plans"] == []
    assert bad_opt.json()["is_stale"] is True

    # Chips support: Triple Captain increases net_expected_points over baseline
    tc_opt = client.post(
        "/api/v1/plans/optimize",
        json={
            "squad": squad.model_dump(),
            "start_gameweek": 3,
            "end_gameweek": 4,
            "max_transfers_first_gw": 0,
            "top_k": 1,
            "chips": {"3": "triple_captain"},
        },
    )
    assert tc_opt.status_code == 200
    tc_data = tc_opt.json()
    assert tc_data["is_stale"] is True
    assert tc_data["plans"][0]["net_expected_points"] > base_data["plans"][0]["net_expected_points"]


def test_teams_by_id_matchup_consistency_across_projections_and_optimizer(
    client: TestClient, db_session: Session
) -> None:
    players, teams = _seed_full_pool(db_session)
    # Club 6 plays Club 4 at home in GW3; give Club 6 strong attack and Club 4 weak defence
    teams[6].strength_attack_home = 1400
    teams[4].strength_defence_away = 1050
    db_session.commit()

    by_fpl = {p.fpl_id: p for p in players}
    p15 = by_fpl[15]  # Club 6 MID
    squad = _build_squad_from_players(players)

    proj_resp = client.get("/api/v1/projections?gameweek=3")
    assert proj_resp.status_code == 200
    proj_map = {p["player_id"]: p for p in proj_resp.json()["projections"]}
    p15_proj = proj_map[p15.id]
    assert any("Attacking edge vs C5" in d for d in p15_proj["drivers"])

    opt_resp = client.post(
        "/api/v1/plans/optimize",
        json={
            "squad": squad.model_dump(),
            "start_gameweek": 3,
            "end_gameweek": 3,
            "max_transfers_first_gw": 1,
            "top_k": 5,
        },
    )
    assert opt_resp.status_code == 200
    plans = opt_resp.json()["plans"]
    plan_with_p15 = next(
        (
            pl
            for pl in plans
            if any(m["in_player_id"] == p15.id for m in pl["transfers"])
        ),
        None,
    )
    assert plan_with_p15 is not None
    opt_p15_proj = next(
        pr
        for pr in plan_with_p15["gameweek_breakdown"][0]["player_projections"]
        if pr["player_id"] == p15.id
    )
    assert opt_p15_proj["expected_points"] == p15_proj["expected_points"]
    assert opt_p15_proj["drivers"] == p15_proj["drivers"]


def test_plan_requests_reject_out_of_range_chip_gameweeks(
    client: TestClient, db_session: Session
) -> None:
    players, _ = _seed_full_pool(db_session)
    squad = _build_squad_from_players(players)

    for bad_gw in ("0", "39", "-1"):
        eval_resp = client.post(
            "/api/v1/plans/evaluate",
            json={
                "squad": squad.model_dump(),
                "start_gameweek": 3,
                "end_gameweek": 5,
                "transfers": [],
                "chips": {bad_gw: "wildcard"},
            },
        )
        assert eval_resp.status_code == 422

        opt_resp = client.post(
            "/api/v1/plans/optimize",
            json={
                "squad": squad.model_dump(),
                "start_gameweek": 3,
                "end_gameweek": 5,
                "chips": {bad_gw: "triple_captain"},
            },
        )
        assert opt_resp.status_code == 422

        rec_resp = client.post(
            "/api/v1/plans/recommend",
            json={
                "squad": squad.model_dump(),
                "start_gameweek": 3,
                "horizon_gws": 3,
                "chips": {bad_gw: "bench_boost"},
            },
        )
        assert rec_resp.status_code == 422

    # Valid boundary gameweeks (1 and 38) remain accepted
    valid_resp = client.post(
        "/api/v1/plans/evaluate",
        json={
            "squad": squad.model_dump(),
            "start_gameweek": 3,
            "end_gameweek": 5,
            "transfers": [],
            "chips": {"1": "wildcard", "38": "bench_boost"},
        },
    )
    assert valid_resp.status_code == 200
