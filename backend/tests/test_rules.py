from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient
from hypothesis import given
from hypothesis import strategies as st
from sqlalchemy.orm import Session

from app.adapters.fpl_client import FPLClient
from app.api.v1.entries import _estimate_free_transfers, get_fpl_client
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


def _seed_entry_pool(db_session: Session, *, include_gw: bool = True, gw_number: int = 3) -> None:
    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()
    if include_gw:
        db_session.add(
            Gameweek(season_id=season.id, number=gw_number, name=f"Gameweek {gw_number}", is_current=True)
        )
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
            3,
        ),
    ],
)
def test_entry_squad_multi_gw_free_transfer_rollover(
    db_session: Session, history_rows: list[dict], expected_ft: int
) -> None:
    final_gw = int(history_rows[-1]["event"])
    _seed_entry_pool(db_session, include_gw=True, gw_number=final_gw)
    picks_payload = _make_picks_payload()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/entry/12345/"):
            return httpx.Response(200, json={"id": 12345, "name": "Rollover XI", "current_event": final_gw})
        if request.url.path.endswith("/entry/12345/history/"):
            return httpx.Response(200, json={"current": history_rows})
        if request.url.path.endswith(f"/entry/12345/event/{final_gw}/picks/"):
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
        data = resp.json()
        assert data["gameweek"] == final_gw
        assert data["squad"]["free_transfers"] == expected_ft


def test_estimate_free_transfers_entry_1368333_history_and_endpoint(db_session: Session) -> None:
    # Exact recorded GW1..GW17 history and chips for FPL entry 1368333
    history_1368333 = [
        {"event": 1, "event_transfers": 0},
        {"event": 2, "event_transfers": 0},
        {"event": 3, "event_transfers": 1},
        {"event": 4, "event_transfers": 1},
        {"event": 5, "event_transfers": 2},
        {"event": 6, "event_transfers": 1},
        {"event": 7, "event_transfers": 1},
        {"event": 8, "event_transfers": 0},
        {"event": 9, "event_transfers": 1},
        {"event": 10, "event_transfers": 0},
        {"event": 11, "event_transfers": 0},
        {"event": 12, "event_transfers": 1},
        {"event": 13, "event_transfers": 2},
        {"event": 14, "event_transfers": 1},
        {"event": 15, "event_transfers": 0},
        {"event": 16, "event_transfers": 0},
        {"event": 17, "event_transfers": 1},
    ]
    chips_1368333 = [
        {"name": "bboost", "time": "2026-08-21T17:29:41.506482Z", "event": 1},
        {"name": "3xc", "time": "2026-09-04T17:22:36.391578Z", "event": 3},
        {"name": "wildcard", "time": "2026-10-18T19:10:24.259149Z", "event": 8},
    ]
    assert (
        _estimate_free_transfers(
            history_1368333,
            chips_1368333,
            current_gameweek=17,
            next_gameweek=18,
        )
        == 4
    )

    _seed_entry_pool(db_session, include_gw=True, gw_number=17)
    season = db_session.query(Season).filter_by(name=settings.season_name).one()
    db_session.add(Gameweek(season_id=season.id, number=18, name="Gameweek 18", is_next=True))
    db_session.commit()

    picks_payload = _make_picks_payload()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/entry/1368333/"):
            return httpx.Response(
                200,
                json={"id": 1368333, "name": "Entry 1368333 XI", "current_event": 17, "started_event": 1},
            )
        if request.url.path.endswith("/entry/1368333/history/"):
            return httpx.Response(200, json={"current": history_1368333, "chips": chips_1368333})
        if request.url.path.endswith("/entry/1368333/event/17/picks/"):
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
        resp = tc.get("/api/v1/entries/1368333/squad")
        assert resp.status_code == 200
        data = resp.json()
        assert data["entry_id"] == 1368333
        assert data["gameweek"] == 17
        assert data["squad"]["free_transfers"] == 4
        assert data["used_chips"] == [
            {"name": "bench_boost", "event": 1},
            {"name": "triple_captain", "event": 3},
            {"name": "wildcard", "event": 8},
        ]


@pytest.mark.parametrize("chip_name", ["wildcard", "freehit", "free_hit"])
@pytest.mark.parametrize("banked_ft", [1, 2, 3, 4, 5])
def test_estimate_free_transfers_wildcard_and_freehit_preserve_banked_ft(
    chip_name: str, banked_ft: int
) -> None:
    # Build GW1..(banked_ft) with 0 transfers so entering chip GW we hold exactly banked_ft
    history = [{"event": gw, "event_transfers": 0} for gw in range(1, banked_ft + 1)]
    chip_gw = banked_ft + 1
    history.append({"event": chip_gw, "event_transfers": 4})
    chips = [{"name": chip_name, "event": chip_gw}]

    assert (
        _estimate_free_transfers(
            history,
            chips,
            current_gameweek=chip_gw,
            next_gameweek=chip_gw + 1,
        )
        == banked_ft
    )


def test_estimate_free_transfers_4ft_midseason_hit_null_and_bool_edge_cases() -> None:
    # 4-FT rollover: GW1..GW4 rolling 0 -> 4 FTs for GW5
    assert _estimate_free_transfers(
        [{"event": 1, "event_transfers": 0}, {"event": 2, "event_transfers": 0}, {"event": 3, "event_transfers": 0}, {"event": 4, "event_transfers": 0}],
        current_gameweek=4,
        next_gameweek=5,
    ) == 4

    # 4 FTs held, 1 transfer made in GW5 -> remaining=3, next_ft=4
    assert _estimate_free_transfers(
        [
            {"event": 1, "event_transfers": 0},
            {"event": 2, "event_transfers": 0},
            {"event": 3, "event_transfers": 0},
            {"event": 4, "event_transfers": 0},
            {"event": 5, "event_transfers": 1},
        ],
        current_gameweek=5,
        next_gameweek=6,
    ) == 4

    # Mid-season join at GW10: initial GW10 exits with 1 FT even if event_transfers=5, rolls to 2 in GW11
    assert _estimate_free_transfers(
        [{"event": 10, "event_transfers": 5}, {"event": 11, "event_transfers": 0}],
        current_gameweek=11,
        next_gameweek=12,
    ) == 2

    # Cap at 5, then hit transfers (> banked FT) clamps remaining to 0 -> next_ft = 1
    assert _estimate_free_transfers(
        [{"event": gw, "event_transfers": 0} for gw in range(1, 8)] + [{"event": 8, "event_transfers": 8}],
        current_gameweek=8,
        next_gameweek=9,
    ) == 1

    # None event_transfers preserved as unknown (never coerced to 0, so does not add +1)
    assert _estimate_free_transfers(
        [{"event": 1, "event_transfers": 0}, {"event": 2, "event_transfers": None}],
        current_gameweek=2,
        next_gameweek=3,
    ) == 1

    # bool values in event_transfers, event, or chip event must be rejected (never treated as 0/1)
    assert _estimate_free_transfers(
        [
            {"event": 1, "event_transfers": 0},
            {"event": 2, "event_transfers": 0},  # -> 2 FTs
            {"event": 3, "event_transfers": False},  # bool ignored -> stays 2 FTs
            {"event": True, "event_transfers": 5},  # bool event ignored
        ],
        chips=[{"name": "wildcard", "event": True}],
        current_gameweek=3,
        next_gameweek=4,
    ) == 2

    # Future rows beyond current_gameweek (or next_gameweek - 1) are excluded, unordered rows sorted
    assert _estimate_free_transfers(
        [
            {"event": 4, "event_transfers": 3},
            {"event": 2, "event_transfers": 0},
            {"event": 1, "event_transfers": 0},
            {"event": 3, "event_transfers": 0},
        ],
        current_gameweek=3,
        next_gameweek=4,
    ) == 3
    assert _estimate_free_transfers(
        [{"event": 1, "event_transfers": 0}, {"event": 2, "event_transfers": 0}, {"event": 3, "event_transfers": 0}],
        next_gameweek=3,
    ) == 2


@given(
    start_gw=st.integers(min_value=1, max_value=10),
    steps=st.lists(
        st.tuples(
            st.integers(min_value=0, max_value=10),
            st.sampled_from([None, "wildcard", "freehit", "free_hit", "bboost", "3xc"]),
        ),
        min_size=1,
        max_size=25,
    ),
    shuffle_seed=st.randoms(),
)
def test_property_estimate_free_transfers_modern_5ft_model(
    start_gw: int,
    steps: list[tuple[int, str | None]],
    shuffle_seed,
) -> None:
    history_rows = []
    chips = []
    for offset, (transfers, chip) in enumerate(steps):
        gw = start_gw + offset
        if gw > settings.total_gameweeks:
            break
        history_rows.append({"event": gw, "event_transfers": transfers})
        if chip is not None:
            chips.append({"name": chip, "event": gw})

    # Reference model in chronological order
    max_ft = settings.max_free_transfers
    expected_ft = 1
    chip_map = {c["event"]: c["name"] for c in chips}
    for idx, row in enumerate(history_rows):
        gw = row["event"]
        if idx == 0 or gw <= 1:
            expected_ft = 1
        elif chip_map.get(gw) in {"wildcard", "freehit", "free_hit"}:
            expected_ft = min(max_ft, max(1, expected_ft))
        else:
            remaining = max(0, expected_ft - row["event_transfers"])
            expected_ft = min(max_ft, remaining + 1)

    shuffled_rows = list(history_rows)
    shuffle_seed.shuffle(shuffled_rows)
    last_gw = history_rows[-1]["event"]

    actual = _estimate_free_transfers(
        shuffled_rows,
        chips,
        current_gameweek=last_gw,
        next_gameweek=last_gw + 1,
    )
    assert 1 <= actual <= max_ft
    assert actual == expected_ft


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


def test_entry_cache_outdated_calc_version_refetches_and_updates_ft(db_session: Session) -> None:
    import json
    from datetime import datetime, timedelta, timezone
    from app.api.v1.entries import ENTRY_CACHE_CALC_VERSION
    from app.db.models import EntrySquadCache

    _seed_entry_pool(db_session, include_gw=True, gw_number=17)
    season = db_session.query(Season).filter_by(name=settings.season_name).one()
    db_session.add(Gameweek(season_id=season.id, number=18, name="Gameweek 18", is_next=True))
    db_session.commit()

    picks_payload = _make_picks_payload()
    history_1368333 = [
        {"event": 1, "event_transfers": 0},
        {"event": 2, "event_transfers": 0},
        {"event": 3, "event_transfers": 1},
        {"event": 4, "event_transfers": 1},
        {"event": 5, "event_transfers": 2},
        {"event": 6, "event_transfers": 1},
        {"event": 7, "event_transfers": 1},
        {"event": 8, "event_transfers": 0},
        {"event": 9, "event_transfers": 1},
        {"event": 10, "event_transfers": 0},
        {"event": 11, "event_transfers": 0},
        {"event": 12, "event_transfers": 1},
        {"event": 13, "event_transfers": 2},
        {"event": 14, "event_transfers": 1},
        {"event": 15, "event_transfers": 0},
        {"event": 16, "event_transfers": 0},
        {"event": 17, "event_transfers": 1},
    ]
    chips_1368333 = [
        {"name": "bboost", "event": 1},
        {"name": "3xc", "event": 3},
        {"name": "wildcard", "event": 8},
    ]
    upstream_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal upstream_calls
        if request.url.path.endswith("/entry/1368333/"):
            upstream_calls += 1
            return httpx.Response(200, json={"id": 1368333, "name": "Stale FT XI", "current_event": 17})
        if request.url.path.endswith("/entry/1368333/history/"):
            return httpx.Response(200, json={"current": history_1368333, "chips": chips_1368333})
        if request.url.path.endswith("/entry/1368333/event/17/picks/"):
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

    sid = "sess_calc_version_test_123456"
    now = datetime.now(timezone.utc)
    stale_squad_json = json.dumps(
        {
            "picks": [
                {
                    "player_id": p.player_id,
                    "position_in_squad": p.position_in_squad,
                    "is_captain": p.is_captain,
                    "is_vice_captain": p.is_vice_captain,
                    "purchase_price": p.purchase_price,
                    "selling_price": p.selling_price,
                }
                for p in _legal_squad().picks
            ],
            "bank": 27,
            "free_transfers": 1,
        }
    )
    db_session.add(
        EntrySquadCache(
            season_id=season.id,
            session_key=sid,
            entry_id=1368333,
            entry_name="Old FT XI",
            gameweek=17,
            squad_json=stale_squad_json,
            used_chips_json="[]",
            calc_version=1,
            cached_at=now,
            expires_at=now + timedelta(days=7),
        )
    )
    db_session.commit()

    with TestClient(app) as tc:
        tc.cookies.set("mimir_sid", sid)
        # 1. GET /entries/active detects calc_version=1 < ENTRY_CACHE_CALC_VERSION -> re-fetches FT=4
        active_resp = tc.get("/api/v1/entries/active")
        assert active_resp.status_code == 200
        active_data = active_resp.json()
        assert active_data["has_active_entry"] is True
        assert active_data["entry"]["squad"]["free_transfers"] == 4
        assert upstream_calls == 1

        row = db_session.query(EntrySquadCache).filter_by(session_key=sid, entry_id=1368333).one()
        assert row.calc_version == ENTRY_CACHE_CALC_VERSION
        assert json.loads(row.squad_json)["free_transfers"] == 4

        # 2. Subsequent GET /entries/{id}/squad hits updated cache without another upstream fetch
        squad_resp = tc.get("/api/v1/entries/1368333/squad")
        assert squad_resp.status_code == 200
        assert squad_resp.json()["squad"]["free_transfers"] == 4
        assert upstream_calls == 1

        # 3. Downgrade calc_version back to 1 -> GET /entries/{id}/squad also detects & re-fetches
        row.calc_version = 1
        row.squad_json = stale_squad_json
        db_session.commit()

        squad_resp2 = tc.get("/api/v1/entries/1368333/squad")
        assert squad_resp2.status_code == 200
        assert squad_resp2.json()["squad"]["free_transfers"] == 4
        assert upstream_calls == 2

        db_session.refresh(row)
        assert row.calc_version == ENTRY_CACHE_CALC_VERSION
        assert json.loads(row.squad_json)["free_transfers"] == 4


def test_entry_cache_auto_resyncs_after_gw_deadline_passes(db_session: Session) -> None:
    _seed_entry_pool(db_session, include_gw=True)
    season = db_session.query(Season).filter_by(name=settings.season_name).one()
    gw3 = db_session.query(Gameweek).filter_by(season_id=season.id, number=3).one()
    gw4 = Gameweek(season_id=season.id, number=4, name="Gameweek 4", is_next=True)
    gw5 = Gameweek(season_id=season.id, number=5, name="Gameweek 5", is_next=False)
    db_session.add_all([gw4, gw5])
    db_session.commit()

    gw3_picks = _make_picks_payload()
    gw4_picks = _make_picks_payload()
    gw4_picks["entry_history"]["bank"] = 42  # Distinct post-deadline bank

    current_upstream_gw = 3
    upstream_fetches: list[int] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/entry/88888/"):
            return httpx.Response(
                200,
                json={"id": 88888, "name": "Deadline Sync XI", "current_event": current_upstream_gw},
            )
        if request.url.path.endswith("/entry/88888/history/"):
            return httpx.Response(200, json={"current": [{"event": 1}], "chips": []})
        if request.url.path.endswith("/entry/88888/event/3/picks/"):
            upstream_fetches.append(3)
            return httpx.Response(200, json=gw3_picks)
        if request.url.path.endswith("/entry/88888/event/4/picks/"):
            upstream_fetches.append(4)
            return httpx.Response(200, json=gw4_picks)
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
        # 1. Import before GW4 deadline -> caches GW3 squad
        res1 = tc.get("/api/v1/entries/88888/squad")
        assert res1.status_code == 200
        assert res1.json()["gameweek"] == 3
        assert res1.json()["squad"]["bank"] == 10
        assert upstream_fetches == [3]

        # 2. Simulate GW4 deadline passing: GW3 finishes, GW4 is current, GW5 is next
        gw3.is_current = False
        gw3.finished = True
        gw4.is_current = True
        gw4.is_next = False
        gw5.is_next = True
        db_session.commit()
        current_upstream_gw = 4

        # 3. GET /api/v1/entries/active MUST auto-resync to GW4 (not serve stale GW3 cache!)
        active_post = tc.get("/api/v1/entries/active")
        assert active_post.status_code == 200
        body = active_post.json()
        assert body["has_active_entry"] is True
        assert body["start_gameweek"] == 5
        assert body["entry"]["gameweek"] == 4
        assert body["entry"]["squad"]["bank"] == 42
        assert upstream_fetches == [3, 4]

        # 4. Subsequent GET /entries/88888/squad now serves fresh GW4 cache without re-fetching
        res2 = tc.get("/api/v1/entries/88888/squad")
        assert res2.status_code == 200
        assert res2.json()["gameweek"] == 4
        assert res2.json()["squad"]["bank"] == 42
        assert upstream_fetches == [3, 4]


def test_entry_squad_reverts_picks_and_bank_after_free_hit_and_preserves_ft(
    db_session: Session,
) -> None:
    """Official FPL Free Hit rule: revert picks & bank to pre-FH GW, preserve banked FT (no +1)."""
    _seed_entry_pool(db_session, include_gw=True, gw_number=18)
    season = db_session.query(Season).filter_by(name=settings.season_name).one()
    db_session.add(Gameweek(season_id=season.id, number=19, name="Gameweek 19", is_next=True))
    db_session.commit()

    gw17_picks = _make_picks_payload()
    gw17_picks["entry_history"]["bank"] = 27
    gw17_picks["active_chip"] = None

    # Distinct GW18 Free Hit squad (swap player 14 -> 10 in slot 11? Wait player 10 is MID; swap 16 -> 17? Let's just use distinct bank & swap captain to 11 so picks differ cleanly)
    gw18_fh_picks = _make_picks_payload()
    gw18_fh_picks["entry_history"]["bank"] = 5
    gw18_fh_picks["active_chip"] = "freehit"
    for p in gw18_fh_picks["picks"]:
        p["is_captain"] = p["element"] == 111
        p["is_vice_captain"] = p["element"] == 116

    history_rows = [
        {"event": 1, "event_transfers": 0},
        {"event": 2, "event_transfers": 0},
        {"event": 3, "event_transfers": 1},
        {"event": 4, "event_transfers": 1},
        {"event": 5, "event_transfers": 2},
        {"event": 6, "event_transfers": 1},
        {"event": 7, "event_transfers": 1},
        {"event": 8, "event_transfers": 0},
        {"event": 9, "event_transfers": 1},
        {"event": 10, "event_transfers": 0},
        {"event": 11, "event_transfers": 0},
        {"event": 12, "event_transfers": 1},
        {"event": 13, "event_transfers": 2},
        {"event": 14, "event_transfers": 1},
        {"event": 15, "event_transfers": 0},
        {"event": 16, "event_transfers": 0},
        {"event": 17, "event_transfers": 1},
        {"event": 18, "event_transfers": 0},
    ]
    chips_with_fh = [
        {"name": "bboost", "event": 1},
        {"name": "3xc", "event": 3},
        {"name": "wildcard", "event": 8},
        {"name": "freehit", "event": 18},
    ]
    chips_without_fh_yet = [c for c in chips_with_fh if c["name"] != "freehit"]

    include_fh_in_history = True
    fetched_pick_gws: list[int] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/entry/1368333/"):
            return httpx.Response(
                200,
                json={"id": 1368333, "name": "Entry 1368333 XI", "current_event": 18},
            )
        if request.url.path.endswith("/entry/1368333/history/"):
            return httpx.Response(
                200,
                json={
                    "current": history_rows,
                    "chips": chips_with_fh if include_fh_in_history else chips_without_fh_yet,
                },
            )
        if request.url.path.endswith("/entry/1368333/event/17/picks/"):
            fetched_pick_gws.append(17)
            return httpx.Response(200, json=gw17_picks)
        if request.url.path.endswith("/entry/1368333/event/18/picks/"):
            fetched_pick_gws.append(18)
            return httpx.Response(200, json=gw18_fh_picks)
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
        # 1. Default live import when GW18 is Free Hit in history["chips"]
        resp = tc.get("/api/v1/entries/1368333/squad")
        assert resp.status_code == 200
        data = resp.json()
        assert data["gameweek"] == 18  # Synced through GW18 deadline
        assert data["squad"]["bank"] == 27  # Reverted to GW17 bank (not 5)
        assert data["squad"]["free_transfers"] == 4  # Preserved 4 FT (not 5, not 1)
        cap_id = next(p["player_id"] for p in data["squad"]["picks"] if p["is_captain"])
        assert cap_id == 16  # GW17 captain, not GW18 FH captain (11)
        assert {"name": "free_hit", "event": 18} in data["used_chips"]
        assert fetched_pick_gws == [17]

        # 2. Subsequent /entries/active hits cache without re-fetching
        active_resp = tc.get("/api/v1/entries/active")
        assert active_resp.status_code == 200
        assert active_resp.json()["entry"]["squad"]["bank"] == 27
        assert fetched_pick_gws == [17]

        # 3. Explicit ?gameweek=18 still returns GW18's Free Hit picks directly
        explicit_resp = tc.get("/api/v1/entries/1368333/squad?gameweek=18")
        assert explicit_resp.status_code == 200
        explicit_data = explicit_resp.json()
        assert explicit_data["squad"]["bank"] == 5
        explicit_cap = next(p["player_id"] for p in explicit_data["squad"]["picks"] if p["is_captain"])
        assert explicit_cap == 11
        assert fetched_pick_gws == [17, 18]

        # 4. Post-deadline safeguard: history["chips"] lags behind picks["active_chip"] == "freehit"
        include_fh_in_history = False
        fetched_pick_gws.clear()
        lag_resp = tc.get("/api/v1/entries/1368333/squad?refresh=true")
        assert lag_resp.status_code == 200
        lag_data = lag_resp.json()
        assert lag_data["gameweek"] == 18
        assert lag_data["squad"]["bank"] == 27  # Reverted to GW17 bank
        assert lag_data["squad"]["free_transfers"] == 4  # Preserved 4 FT (not 5!)
        lag_cap = next(p["player_id"] for p in lag_data["squad"]["picks"] if p["is_captain"])
        assert lag_cap == 16
        assert {"name": "free_hit", "event": 18} in lag_data["used_chips"]
        assert fetched_pick_gws == [18, 17]


def test_chip_validation_rejects_consecutive_free_hit_and_same_half_duplicates() -> None:
    from pydantic import ValidationError
    from app.schemas.plans import PlanEvaluateRequest, PlanOptimizeRequest

    squad = _legal_squad()

    # Consecutive Free Hits across GW19 -> GW20 boundary rejected
    with pytest.raises(ValidationError, match="consecutive gameweeks"):
        PlanEvaluateRequest(
            squad=squad,
            start_gameweek=18,
            end_gameweek=21,
            chips={19: "free_hit", 20: "free_hit"},
        )

    with pytest.raises(ValidationError, match="consecutive gameweeks"):
        PlanOptimizeRequest(
            squad=squad,
            start_gameweek=18,
            end_gameweek=21,
            chips={19: "free_hit", 20: "free_hit"},
        )

    # Same-half duplicate chip rejected
    with pytest.raises(ValidationError, match="once in half 1"):
        PlanEvaluateRequest(
            squad=squad,
            start_gameweek=1,
            end_gameweek=19,
            chips={1: "wildcard", 10: "wildcard"},
        )

    # Non-consecutive Free Hits across halves (GW18 + GW20) allowed
    ok_fh = PlanEvaluateRequest(
        squad=squad,
        start_gameweek=18,
        end_gameweek=21,
        chips={18: "free_hit", 20: "free_hit"},
    )
    assert ok_fh.chips == {18: "free_hit", 20: "free_hit"}

    # Consecutive Wildcards across halves (GW19 + GW20) allowed
    ok_wc = PlanOptimizeRequest(
        squad=squad,
        start_gameweek=19,
        end_gameweek=21,
        chips={19: "wildcard", 20: "wildcard"},
    )
    assert ok_wc.chips == {19: "wildcard", 20: "wildcard"}


def test_entry_squad_reconstructs_purchase_and_selling_prices_from_public_fpl_data(
    db_session: Session,
) -> None:
    """Reconstruct exact personal purchase/selling prices from /transfers/, cost_change_start, and WC picks."""
    _seed_entry_pool(db_session, include_gw=True, gw_number=17)
    season = db_session.query(Season).filter_by(name=settings.season_name).one()
    db_session.add(Gameweek(season_id=season.id, number=18, name="Gameweek 18", is_next=True))

    # Set distinct prices & cost_change_start for GW1 / transfer / wildcard / drop checks
    # player 1 (fpl 101): GW1 owned, now 62, cost_change_start +2 -> purchase 60, sell 61
    # player 4 (fpl 104): transferred in GW3 at 47, now 59 -> sell 47 + (12 // 2) = 53
    # player 5 (fpl 105): transferred in GW14 at 69, now 66 (drop) -> sell 66
    # player 6 (fpl 106): brought in on GW8 Wildcard, now 55, GW8 value 50 -> sell 52
    # player 7 (fpl 107): GW1 owned, now 45, cost_change_start 0 -> purchase 45, sell 45 (also verify FH transfer ignored)
    price_overrides = {
        1: (62, 2),
        4: (59, 10),
        5: (66, -3),
        6: (55, 5),
        7: (45, 0),
    }
    for pid, (price, ccs) in price_overrides.items():
        p = db_session.query(Player).filter_by(season_id=season.id, fpl_id=100 + pid).one()
        p.price = price
        p.cost_change_start = ccs
    db_session.commit()

    legal = _legal_squad()
    # Public FPL picks payloads omit purchase_price & selling_price
    gw17_picks = {
        "entry_history": {"bank": 27},
        "picks": [
            {
                "element": 100 + pick.player_id,
                "position": pick.position_in_squad,
                "is_captain": pick.is_captain,
                "is_vice_captain": pick.is_vice_captain,
            }
            for pick in legal.picks
        ],
    }
    # GW7 picks omit player 6 (fpl 106), so GW8 Wildcard diff identifies player 6 as WC acquisition
    gw7_picks = {
        "entry_history": {"bank": 10},
        "picks": [
            {
                "element": 999 if pick.player_id == 6 else 100 + pick.player_id,
                "position": pick.position_in_squad,
                "is_captain": pick.is_captain,
                "is_vice_captain": pick.is_vice_captain,
            }
            for pick in legal.picks
        ],
    }
    gw8_picks = gw17_picks

    element_summary_calls: list[int] = []

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/entry/1368333/"):
            return httpx.Response(
                200,
                json={"id": 1368333, "name": "Price Test XI", "current_event": 17, "started_event": 1},
            )
        if path.endswith("/entry/1368333/history/"):
            return httpx.Response(
                200,
                json={
                    "current": [{"event": i, "event_transfers": 0} for i in range(1, 18)],
                    "chips": [{"name": "wildcard", "event": 8}, {"name": "freehit", "event": 16}],
                },
            )
        if path.endswith("/entry/1368333/transfers/"):
            return httpx.Response(
                200,
                json=[
                    {"event": 3, "time": "2026-09-01T10:00:00Z", "element_in": 104, "element_in_cost": 47},
                    {"event": 14, "time": "2026-12-01T10:00:00Z", "element_in": 105, "element_in_cost": 69},
                    # Free Hit transfer in GW16 must be ignored
                    {"event": 16, "time": "2026-12-15T10:00:00Z", "element_in": 107, "element_in_cost": 40},
                ],
            )
        if path.endswith("/entry/1368333/event/17/picks/"):
            return httpx.Response(200, json=gw17_picks)
        if path.endswith("/entry/1368333/event/8/picks/"):
            return httpx.Response(200, json=gw8_picks)
        if path.endswith("/entry/1368333/event/7/picks/"):
            return httpx.Response(200, json=gw7_picks)
        if path.endswith("/element-summary/106/"):
            element_summary_calls.append(106)
            return httpx.Response(200, json={"history": [{"round": 8, "value": 50}], "fixtures": []})
        if "/element-summary/" in path:
            eid = int(path.rstrip("/").split("/")[-1])
            element_summary_calls.append(eid)
            return httpx.Response(200, json={"history": [{"round": 1, "value": 50}], "fixtures": []})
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
        resp = tc.get("/api/v1/entries/1368333/squad")
        assert resp.status_code == 200
        picks_by_pid = {p["player_id"]: p for p in resp.json()["squad"]["picks"]}

        # Map player.id back via fpl_id
        id_by_fpl = {
            p.fpl_id: p.id for p in db_session.query(Player).filter_by(season_id=season.id).all()
        }
        p1 = picks_by_pid[id_by_fpl[101]]
        assert (p1["purchase_price"], p1["selling_price"]) == (60, 61)
        p4 = picks_by_pid[id_by_fpl[104]]
        assert (p4["purchase_price"], p4["selling_price"]) == (47, 53)
        p5 = picks_by_pid[id_by_fpl[105]]
        assert (p5["purchase_price"], p5["selling_price"]) == (69, 66)
        p6 = picks_by_pid[id_by_fpl[106]]
        assert (p6["purchase_price"], p6["selling_price"]) == (50, 52)
        p7 = picks_by_pid[id_by_fpl[107]]
        assert (p7["purchase_price"], p7["selling_price"]) == (45, 45)
        # Only WC-acquired player 106 (not GW1 player 101!) triggered element-summary
        assert 101 not in element_summary_calls
        assert 106 in element_summary_calls
