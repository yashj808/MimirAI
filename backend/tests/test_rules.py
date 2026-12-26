from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient
from hypothesis import given
from hypothesis import strategies as st
from sqlalchemy.orm import Session

from app.adapters.fpl_client import FPLClient
from app.api.v1.entries import get_fpl_client
from app.config import settings
from app.db.models import Gameweek, Player, Season, Team
from app.db.session import get_db
from app.main import create_app
from app.schemas.plans import TransferMove
from app.schemas.squad import SquadPick, SquadState
from app.services.rules import (
    DEFAULT_RULES,
    apply_transfers_for_gameweek,
    calculate_selling_price,
    validate_squad,
)


def _mock_pool() -> dict[int, Player]:
    """Create a 25-player pool across 6 clubs with all 4 positions."""
    pool: dict[int, Player] = {}
    specs = [
        # (id, team_id, pos, price)
        (1, 1, "GKP", 50),
        (2, 2, "GKP", 45),
        (3, 3, "GKP", 40),
        (4, 1, "DEF", 60),
        (5, 2, "DEF", 55),
        (6, 3, "DEF", 50),
        (7, 4, "DEF", 45),
        (8, 5, "DEF", 45),
        (9, 6, "DEF", 40),
        (10, 1, "MID", 100),
        (11, 2, "MID", 85),
        (12, 3, "MID", 75),
        (13, 4, "MID", 65),
        (14, 5, "MID", 55),
        (15, 6, "MID", 50),
        (16, 1, "FWD", 95),
        (17, 2, "FWD", 90),
        (18, 3, "FWD", 75),
        (19, 4, "FWD", 60),
    ]
    for pid, tid, pos, price in specs:
        pool[pid] = SimpleNamespace(id=pid, team_id=tid, position=pos, price=price)  # type: ignore[assignment]
    return pool


def _legal_squad() -> SquadState:
    # 2 GKP (1,2), 5 DEF (4,5,6,7,8), 5 MID (10,11,12,13,14), 3 FWD (16,17,18)
    # Club counts: 1->3 (1,4,10), 2->3 (2,5,11), 3->3 (6,12,18), 4->2 (7,13), 5->2 (8,14), wait 16,17 -> club 1&2 would be 4!
    # Let's use 16(club1)->swap to 19(club4), 17(club2)->swap to 18(club3)... let's make club counts <= 3:
    # GKP: 1(c1), 2(c2)
    # DEF: 4(c1), 5(c2), 6(c3), 7(c4), 8(c5)
    # MID: 11(c2), 12(c3), 13(c4), 14(c5), 15(c6)
    # FWD: 16(c1), 18(c3), 19(c4)
    # Counts: c1=3(1,4,16), c2=3(2,5,11), c3=3(6,12,18), c4=3(7,13,19), c5=2(8,14), c6=1(15)
    xi_ids = [1, 4, 5, 6, 7, 11, 12, 13, 16, 18, 19]
    bench_ids = [2, 8, 14, 15]
    picks = []
    for idx, pid in enumerate(xi_ids + bench_ids, start=1):
        picks.append(
            SquadPick(
                player_id=pid,
                position_in_squad=idx,
                is_captain=(pid == 16),
                is_vice_captain=(pid == 11),
                purchase_price=_mock_pool()[pid].price,
            )
        )
    return SquadState(picks=picks, bank=20, free_transfers=1)


def test_selling_price_rule() -> None:
    assert calculate_selling_price(60, 60) == 60
    assert calculate_selling_price(60, 58) == 58
    assert calculate_selling_price(60, 61) == 60  # +0.1 profit -> +0.0 selling
    assert calculate_selling_price(60, 62) == 61  # +0.2 profit -> +0.1 selling
    assert calculate_selling_price(60, 65) == 62  # +0.5 profit -> +0.2 selling


def test_legal_squad_validates_and_rejects_club_and_budget_violations() -> None:
    pool = _mock_pool()
    squad = _legal_squad()
    assert validate_squad(squad.picks, pool, DEFAULT_RULES) == []

    # Transferring 14 (club5, price 55) -> 10 (club1, price 100) violates BOTH club limit (c1=4) and budget (20 + 55 - 100 = -25)
    move = TransferMove(gameweek=3, out_player_id=14, in_player_id=10)
    _, _, _, reasons = apply_transfers_for_gameweek(squad, [move], pool, DEFAULT_RULES)
    assert any("Insufficient budget" in r for r in reasons)
    assert any("Club limit exceeded" in r for r in reasons)


def test_hit_cost_and_free_transfer_rollover() -> None:
    pool = _mock_pool()
    squad = _legal_squad()
    # Roll 0 transfers -> next_ft becomes 2
    next_sq, ft_used, hit, reasons = apply_transfers_for_gameweek(squad, [], pool, DEFAULT_RULES)
    assert reasons == []
    assert ft_used == 0
    assert hit == 0
    assert next_sq.free_transfers == 2

    # Make 2 legal transfers when only 1 FT -> -4 hit
    # Out: 7(DEF, c4, 45) -> 9(DEF, c6, 40); Out: 14(MID, c5, 55) -> 13? already in squad, use 9 & wait:
    # Let's transfer 2(GKP, c2, 45) -> 3(GKP, c3? c3 already has 3: 6,12,18!)
    # Add a club-5 GKP (20) and club-6 FWD (21) to pool
    pool[20] = SimpleNamespace(id=20, team_id=5, position="GKP", price=45)  # type: ignore[assignment]
    pool[21] = SimpleNamespace(id=21, team_id=6, position="DEF", price=40)  # type: ignore[assignment]
    moves = [
        TransferMove(gameweek=3, out_player_id=2, in_player_id=20),
        TransferMove(gameweek=3, out_player_id=7, in_player_id=21),
    ]
    next_sq2, ft_used2, hit2, reasons2 = apply_transfers_for_gameweek(squad, moves, pool, DEFAULT_RULES)
    assert reasons2 == []
    assert ft_used2 == 1
    assert hit2 == 4
    assert next_sq2.free_transfers == 1


@given(
    purchase=st.integers(min_value=40, max_value=150),
    current=st.integers(min_value=35, max_value=160),
)
def test_property_selling_price_bounded(purchase: int, current: int) -> None:
    sp = calculate_selling_price(purchase, current)
    if current <= purchase:
        assert sp == current
    else:
        assert purchase <= sp <= current


def test_entry_squad_import_endpoint(db_session: Session) -> None:
    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()
    gw = Gameweek(season_id=season.id, number=3, name="Gameweek 3", is_current=True)
    db_session.add(gw)
    teams = [Team(season_id=season.id, fpl_id=i, name=f"Team {i}", short_name=f"T{i}") for i in range(1, 7)]
    db_session.add_all(teams)
    db_session.flush()

    pool = _mock_pool()
    for pid, p in pool.items():
        db_session.add(
            Player(
                season_id=season.id,
                fpl_id=100 + pid,
                team_id=teams[p.team_id - 1].id,
                name=f"Player {pid}",
                web_name=f"P{pid}",
                position=p.position,
                price=p.price,
            )
        )
    db_session.commit()

    legal = _legal_squad()
    picks_payload = {
        "entry_history": {"bank": 15},
        "picks": [
            {
                "element": 100 + pick.player_id,
                "position": pick.position_in_squad,
                "is_captain": pick.is_captain,
                "is_vice_captain": pick.is_vice_captain,
                "purchase_price": pick.purchase_price,
                "selling_price": pick.purchase_price,
            }
            for pick in legal.picks
        ],
    }

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/entry/12345/"):
            return httpx.Response(200, json={"id": 12345, "name": "Mimir FC", "last_deadline_bank": 15})
        if request.url.path.endswith("/entry/12345/history/"):
            return httpx.Response(
                200,
                json={
                    "current": [{"event": 1}, {"event": 2, "event_transfers": 0}],
                    "chips": [
                        {"name": "bboost", "event": 1},
                        {"name": "wildcard", "event": 8},
                        {"name": "3xc", "event": 3},
                    ],
                },
            )
        if request.url.path.endswith("/entry/12345/event/3/picks/"):
            return httpx.Response(200, json=picks_payload)
        return httpx.Response(404)

    mock_client = FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(handler),
    )

    app = create_app()
    from app.db.session import get_db

    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_fpl_client] = lambda: mock_client

    with TestClient(app) as tc:
        resp = tc.get("/api/v1/entries/12345/squad")
        assert resp.status_code == 200
        data = resp.json()
        assert data["entry_name"] == "Mimir FC"
        assert data["gameweek"] == 3
        assert data["squad"]["bank"] == 15
        assert data["squad"]["free_transfers"] == 2
        assert len(data["squad"]["picks"]) == 15
        assert data["used_chips"] == [
            {"name": "bench_boost", "event": 1},
            {"name": "triple_captain", "event": 3},
            {"name": "wildcard", "event": 8},
        ]


def _seed_entry_pool(db_session: Session, *, include_gw: bool = True) -> None:
    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()
    if include_gw:
        db_session.add(Gameweek(season_id=season.id, number=3, name="Gameweek 3", is_current=True))
    teams = [Team(season_id=season.id, fpl_id=i, name=f"Team {i}", short_name=f"T{i}") for i in range(1, 7)]
    db_session.add_all(teams)
    db_session.flush()
    for pid, p in _mock_pool().items():
        db_session.add(
            Player(
                season_id=season.id,
                fpl_id=100 + pid,
                team_id=teams[p.team_id - 1].id,
                name=f"Player {pid}",
                web_name=f"P{pid}",
                position=p.position,
                price=p.price,
            )
        )
    db_session.commit()


def _make_picks_payload() -> dict:
    legal = _legal_squad()
    return {
        "entry_history": {"bank": 10},
        "picks": [
            {
                "element": 100 + pick.player_id,
                "position": pick.position_in_squad,
                "is_captain": pick.is_captain,
                "is_vice_captain": pick.is_vice_captain,
                "purchase_price": pick.purchase_price,
                "selling_price": pick.purchase_price,
            }
            for pick in legal.picks
        ],
    }


def test_entry_squad_validation_and_snapshot_errors(db_session: Session) -> None:
    app = create_app()
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_fpl_client] = lambda: FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(lambda _req: httpx.Response(404)),
    )

    with TestClient(app) as tc:
        for bad_id in (0, -5):
            r = tc.get(f"/api/v1/entries/{bad_id}/squad")
            assert r.status_code == 400

        # Empty player snapshot -> 503
        r_empty = tc.get("/api/v1/entries/12345/squad")
        assert r_empty.status_code == 503


@pytest.mark.parametrize(
    ("scenario", "expected_status"),
    [
        ("entry_404", 404),
        ("picks_404", 404),
        ("no_current_event_no_gw", 404),
        ("upstream_500", 502),
        ("upstream_timeout", 502),
    ],
)
def test_entry_squad_upstream_and_gw_error_mapping(
    db_session: Session, scenario: str, expected_status: int
) -> None:
    _seed_entry_pool(db_session, include_gw=(scenario != "no_current_event_no_gw"))

    def handler(request: httpx.Request) -> httpx.Response:
        if scenario == "upstream_timeout":
            raise httpx.ReadTimeout("timeout", request=request)
        if scenario == "upstream_500":
            return httpx.Response(500)
        if scenario == "entry_404":
            return httpx.Response(404)
        if request.url.path.endswith("/entry/12345/"):
            current_event = None if scenario == "no_current_event_no_gw" else 3
            return httpx.Response(200, json={"id": 12345, "name": "Test XI", "current_event": current_event})
        if request.url.path.endswith("/entry/12345/history/"):
            return httpx.Response(200, json={"current": []})
        if request.url.path.endswith("/event/3/picks/"):
            return httpx.Response(404)
        return httpx.Response(404)

    mock_client = FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(handler),
    )
    app = create_app()
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_fpl_client] = lambda: mock_client

    with TestClient(app) as tc:
        resp = tc.get("/api/v1/entries/12345/squad")
        assert resp.status_code == expected_status


@pytest.mark.parametrize(
    ("history_rows", "expected_ft"),
    [
        ([{"event": 1, "event_transfers": 0}], 1),
        ([{"event": 1, "event_transfers": 0}, {"event": 2, "event_transfers": 0}], 2),
        (
            [
                {"event": 1, "event_transfers": 0},
                {"event": 2, "event_transfers": 0},
                {"event": 3, "event_transfers": 0},
                {"event": 4, "event_transfers": 0},
                {"event": 5, "event_transfers": 0},
                {"event": 6, "event_transfers": 0},
            ],
            5,
        ),
        (
            [
                {"event": 1, "event_transfers": 0},
                {"event": 2, "event_transfers": 0},
                {"event": 3, "event_transfers": 0},
                {"event": 4, "event_transfers": 1},
            ],
            1,
        ),
    ],
)
def test_entry_squad_multi_gw_free_transfer_rollover(
    db_session: Session, history_rows: list[dict], expected_ft: int
) -> None:
    _seed_entry_pool(db_session, include_gw=True)
    picks_payload = _make_picks_payload()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/entry/12345/"):
            return httpx.Response(200, json={"id": 12345, "name": "Rollover XI", "current_event": 3})
        if request.url.path.endswith("/entry/12345/history/"):
            return httpx.Response(200, json={"current": history_rows})
        if request.url.path.endswith("/entry/12345/event/3/picks/"):
            return httpx.Response(200, json=picks_payload)
        return httpx.Response(404)

    mock_client = FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(handler),
    )
    app = create_app()
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_fpl_client] = lambda: mock_client

    with TestClient(app) as tc:
        resp = tc.get("/api/v1/entries/12345/squad")
        assert resp.status_code == 200
        assert resp.json()["squad"]["free_transfers"] == expected_ft


def test_yellow_card_suspension_rules_gw19_gw32_gw38() -> None:
    from types import SimpleNamespace
    from app.services.projection import project_player_gameweek
    from app.services.rules import evaluate_yellow_card_risk

    # 4 yellow cards before GW19 -> 1 card away from 1-match ban
    r_gw18 = evaluate_yellow_card_risk(yellow_cards=4, gameweek=18)
    assert r_gw18.threshold == 5
    assert r_gw18.cutoff_gameweek == 19
    assert r_gw18.ban_matches == 1
    assert r_gw18.cards_remaining == 1
    assert r_gw18.is_one_card_away is True
    assert r_gw18.is_threshold_reached is False

    # 5 yellow cards in GW19 -> 1-match ban threshold reached
    r_gw19_ban = evaluate_yellow_card_risk(yellow_cards=5, gameweek=19)
    assert r_gw19_ban.threshold == 5
    assert r_gw19_ban.is_threshold_reached is True
    assert r_gw19_ban.ban_matches == 1

    # After GW19 (GW20) -> 5-card amnesty passed; now tracks 10-card GW32 rule
    r_gw20 = evaluate_yellow_card_risk(yellow_cards=4, gameweek=20)
    assert r_gw20.threshold == 10
    assert r_gw20.cutoff_gameweek == 32
    assert r_gw20.ban_matches == 2
    assert r_gw20.cards_remaining == 6
    assert r_gw20.is_one_card_away is False

    # 9 yellow cards in GW32 -> 1 card away from 2-match ban
    r_gw32 = evaluate_yellow_card_risk(yellow_cards=9, gameweek=32)
    assert r_gw32.threshold == 10
    assert r_gw32.cutoff_gameweek == 32
    assert r_gw32.ban_matches == 2
    assert r_gw32.is_one_card_away is True

    # After GW32 (GW33) -> 10-card amnesty passed; now tracks 15-card GW38 rule
    r_gw33 = evaluate_yellow_card_risk(yellow_cards=9, gameweek=33)
    assert r_gw33.threshold == 15
    assert r_gw33.cutoff_gameweek == 38
    assert r_gw33.ban_matches == 3
    assert r_gw33.cards_remaining == 6
    assert r_gw33.is_one_card_away is False

    # 14 yellow cards in GW38 -> 1 card away from 3-match ban (GW38 rule)
    r_gw38_risk = evaluate_yellow_card_risk(yellow_cards=14, gameweek=38)
    assert r_gw38_risk.threshold == 15
    assert r_gw38_risk.cutoff_gameweek == 38
    assert r_gw38_risk.ban_matches == 3
    assert r_gw38_risk.is_one_card_away is True

    # 15 yellow cards in GW38 -> threshold reached
    r_gw38_ban = evaluate_yellow_card_risk(yellow_cards=15, gameweek=38)
    assert r_gw38_ban.is_threshold_reached is True
    assert r_gw38_ban.ban_matches == 3

    # Projection surfaces suspension risk driver when 1 yellow card away
    risky_player = SimpleNamespace(
        id=99,
        team_id=1,
        position="MID",
        price=70,
        availability="a",
        chance_of_playing_next_round=100,
        form=5.0,
        minutes=900,
        yellow_cards=4,
        red_cards=0,
    )
    proj = project_player_gameweek(
        player=risky_player,  # type: ignore[arg-type]
        gameweek=18,
        team_fixtures=[],
        gw_has_any_fixtures=False,
    )
    assert any("Suspension risk: 4 YC" in d and "GW19" in d for d in proj.drivers)

    # Suspended player (availability='s') projects 0 xP with 'Suspended' driver
    suspended_player = SimpleNamespace(
        id=100,
        team_id=1,
        position="MID",
        price=70,
        availability="s",
        chance_of_playing_next_round=0,
        form=5.0,
        minutes=900,
        yellow_cards=5,
        red_cards=0,
    )
    proj_s = project_player_gameweek(
        player=suspended_player,  # type: ignore[arg-type]
        gameweek=19,
        team_fixtures=[],
        gw_has_any_fixtures=False,
    )
    assert proj_s.expected_points == 0.0
    assert proj_s.drivers == ["Suspended"]


def test_entry_fpl_id_7day_cache_neutral_startup_and_next_gw_resume(db_session: Session) -> None:
    from datetime import datetime, timedelta, timezone
    from app.db.models import EntrySquadCache

    _seed_entry_pool(db_session, include_gw=True)
    # Add next gameweek (GW4) alongside current GW3
    season = db_session.query(Season).filter_by(name=settings.season_name).one()
    db_session.add(Gameweek(season_id=season.id, number=4, name="Gameweek 4", is_next=True))
    db_session.commit()

    picks_payload = _make_picks_payload()
    upstream_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal upstream_calls
        if request.url.path.endswith("/entry/55555/"):
            upstream_calls += 1
            return httpx.Response(200, json={"id": 55555, "name": "Cached FC", "current_event": 3})
        if request.url.path.endswith("/entry/55555/history/"):
            return httpx.Response(200, json={"current": [{"event": 1}, {"event": 2, "event_transfers": 0}], "chips": []})
        if request.url.path.endswith("/entry/55555/event/3/picks/"):
            return httpx.Response(200, json=picks_payload)
        return httpx.Response(404)

    mock_client = FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(handler),
    )
    app = create_app()
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_fpl_client] = lambda: mock_client

    with TestClient(app) as tc:
        # 1. Neutral starting point when no fpl_id is cached
        active0 = tc.get("/api/v1/entries/active")
        assert active0.status_code == 200
        body0 = active0.json()
        assert body0["has_active_entry"] is False
        assert body0["entry"] is None
        assert body0["start_gameweek"] == 4

        # 2. Import fpl_id -> fetched from upstream & cached for 7 days
        imp1 = tc.get("/api/v1/entries/55555/squad")
        assert imp1.status_code == 200
        assert upstream_calls == 1

        # 3. Second request hits 7-day SQLite cache without calling upstream again
        imp2 = tc.get("/api/v1/entries/55555/squad")
        assert imp2.status_code == 200
        assert imp2.json()["entry_name"] == "Cached FC"
        assert upstream_calls == 1

        # 4. Active entry endpoint resumes at next gameweek (GW4)
        active1 = tc.get("/api/v1/entries/active")
        assert active1.status_code == 200
        body1 = active1.json()
        assert body1["has_active_entry"] is True
        assert body1["start_gameweek"] == 4
        assert body1["entry"]["entry_id"] == 55555
        assert body1["entry"]["entry_name"] == "Cached FC"
        assert body1["expires_at"] is not None

        # 5. Simulate 7-day expiration -> cache automatically cleared & returns neutral
        cached_row = db_session.query(EntrySquadCache).filter_by(entry_id=55555).one()
        cached_row.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db_session.commit()

        active2 = tc.get("/api/v1/entries/active")
        assert active2.status_code == 200
        body2 = active2.json()
        assert body2["has_active_entry"] is False
        assert body2["entry"] is None
        assert db_session.query(EntrySquadCache).count() == 0

        # 6. Re-import and explicitly clear via DELETE /api/v1/entries/active
        imp3 = tc.get("/api/v1/entries/55555/squad")
        assert imp3.status_code == 200
        assert upstream_calls == 2
        cleared = tc.delete("/api/v1/entries/active")
        assert cleared.status_code == 200
        assert cleared.json()["cleared"] == 1
        assert tc.get("/api/v1/entries/active").json()["has_active_entry"] is False
