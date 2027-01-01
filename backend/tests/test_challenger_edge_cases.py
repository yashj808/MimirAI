import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy.orm import Session

from app import main as app_main
from app.api.v1.entries import _estimate_free_transfers, _resolve_next_gameweek
from app.config import settings
from app.db.models import DataSnapshot, Gameweek, Season
from app.main import _as_utc, _background_refresh_loop, _run_refresh_cycle
from app.schemas.plans import TransferMove
from app.schemas.squad import SquadPick, SquadState
from app.services.rules import DEFAULT_RULES, apply_transfers_for_gameweek


def test_estimate_free_transfers_boundary_and_type_cases(db_session: Session) -> None:
    # Pre-GW1 / empty history
    assert _estimate_free_transfers([], current_gameweek=None, next_gameweek=1) == 1

    # GW1 Wildcard/Free Hit still exits with 1 FT
    assert (
        _estimate_free_transfers(
            [{"event": 1, "event_transfers": 4}, {"event": 2, "event_transfers": 0}],
            chips=[{"name": "wildcard", "event": 1}],
            current_gameweek=2,
            next_gameweek=3,
        )
        == 2
    )

    # 5 banked FTs followed by consecutive Wildcard + Free Hit preserves 5 FTs
    assert (
        _estimate_free_transfers(
            [{"event": gw, "event_transfers": 0} for gw in range(1, 7)]
            + [{"event": 7, "event_transfers": 5}, {"event": 8, "event_transfers": 6}],
            chips=[{"name": "WildCard", "event": 7}, {"name": "FREE_HIT", "event": 8}],
            current_gameweek=8,
            next_gameweek=9,
        )
        == 5
    )

    # Live GW in progress: current_history already contains upcoming GW18 row while current_gw=17
    live_hist = [{"event": gw, "event_transfers": 0} for gw in range(1, 18)] + [
        {"event": 18, "event_transfers": 4}
    ]
    assert _estimate_free_transfers(live_hist, current_gameweek=17, next_gameweek=18) == 5

    # GW38 finished boundary and _resolve_next_gameweek cap at 38
    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()
    db_session.add(Gameweek(season_id=season.id, number=38, name="Gameweek 38", is_current=True))
    db_session.commit()
    assert _resolve_next_gameweek(db_session, season) == 38
    assert (
        _estimate_free_transfers(
            [{"event": gw, "event_transfers": 0} for gw in range(1, 39)],
            current_gameweek=38,
            next_gameweek=38,
        )
        == 5
    )

    # Type handling: string "2", negative clamped to 0, unparseable float string preserves FT
    base = [{"event": 1, "event_transfers": 0}, {"event": 2, "event_transfers": 0}]
    assert _estimate_free_transfers([*base, {"event": 3, "event_transfers": "2"}], current_gameweek=3) == 1
    assert _estimate_free_transfers([*base, {"event": 3, "event_transfers": -3}], current_gameweek=3) == 3
    assert _estimate_free_transfers([*base, {"event": 3, "event_transfers": "2.0"}], current_gameweek=3) == 2


def test_estimate_free_transfers_matches_rules_engine_differential() -> None:
    pool = {}
    for pid in range(1, 31):
        pos = (
            "GKP"
            if pid in (1, 2, 16, 17, 18)
            else "DEF"
            if pid in (3, 4, 5, 6, 7, 19, 20, 21, 22, 23)
            else "MID"
            if pid in (8, 9, 10, 11, 12, 24, 25, 26, 27, 28)
            else "FWD"
        )
        pool[pid] = SimpleNamespace(id=pid, team_id=pid, position=pos, price=45)

    xi_pids = [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13]
    bench_pids = [2, 12, 14, 15]
    picks = [
        SquadPick(
            player_id=pid,
            position_in_squad=idx,
            is_captain=(pid == 13),
            is_vice_captain=(pid == 8),
            purchase_price=45,
        )
        for idx, pid in enumerate(xi_pids + bench_pids, start=1)
    ]
    cur_sq = SquadState(picks=picks, bank=100, free_transfers=1)

    seq = [
        (2, 0, None),
        (3, 0, None),
        (4, 1, None),
        (5, 0, None),
        (6, 0, None),
        (7, 3, "wildcard"),
        (8, 2, "free_hit"),
        (9, 1, None),
        (10, 0, None),
    ]
    hist = [{"event": 1, "event_transfers": 0}]
    chips: list[dict] = []

    for gw, n_tr, chip in seq:
        hist.append({"event": gw, "event_transfers": n_tr})
        if chip:
            chips.append({"name": chip, "event": gw})

        moves: list[TransferMove] = []
        avail_out = [p.player_id for p in cur_sq.picks if p.position_in_squad > 11][:n_tr]
        cur_ids = {p.player_id for p in cur_sq.picks}
        for out_id in avail_out:
            out_pos = pool[out_id].position
            in_id = next(
                pid
                for pid, pl in pool.items()
                if pl.position == out_pos
                and pid not in cur_ids
                and pid not in {m.in_player_id for m in moves}
            )
            moves.append(TransferMove(gameweek=gw, out_player_id=out_id, in_player_id=in_id))

        next_sq, _, _, reasons = apply_transfers_for_gameweek(
            cur_sq, moves, pool, DEFAULT_RULES, active_chip=chip  # type: ignore[arg-type]
        )
        assert reasons == []
        if chip == "free_hit":
            cur_sq = SquadState(
                picks=cur_sq.picks,
                bank=cur_sq.bank,
                free_transfers=next_sq.free_transfers,
            )
        else:
            cur_sq = next_sq

        assert _estimate_free_transfers(hist, chips, current_gameweek=gw) == cur_sq.free_transfers


@pytest.mark.asyncio
async def test_scheduler_multiple_past_deadlines_timezone_now_and_exact_boundary(
    db_session: Session,
) -> None:
    bst = timezone(timedelta(hours=1))
    dl17_utc = datetime(2026, 8, 15, 17, 30, tzinfo=timezone.utc)
    dl18_utc = datetime(2026, 8, 15, 20, 30, tzinfo=timezone.utc)
    delay = timedelta(seconds=settings.post_deadline_refresh_delay_seconds)

    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()
    for n in range(1, 18):
        db_session.add(
            Gameweek(
                season_id=season.id,
                number=n,
                name=f"Gameweek {n}",
                deadline_at=dl17_utc - timedelta(days=7 * (17 - n)),
            )
        )
    db_session.add(Gameweek(season_id=season.id, number=18, name="Gameweek 18", deadline_at=dl18_utc))
    db_session.add(
        DataSnapshot(
            source="bootstrap-static",
            fetched_at=dl17_utc - timedelta(minutes=30),
            season_id=season.id,
            payload_hash="seed-multi",
            parser_version=settings.parser_version,
            status="ok",
        )
    )
    db_session.commit()

    triggered: set[tuple[int, datetime]] = set()
    calls: list[datetime] = []

    async def ok_refresh(db: Session, ts: datetime) -> DataSnapshot:
        calls.append(ts)
        snap = DataSnapshot(
            source="bootstrap-static",
            fetched_at=ts,
            season_id=season.id,
            payload_hash=f"ok-{len(calls)}",
            parser_version=settings.parser_version,
            status="ok",
        )
        db.add(snap)
        db.commit()
        return snap

    # Exact deadline timestamp in BST (+01:00) == 17:30 UTC: must wait full delay (180s)
    now_bst_exact = datetime(2026, 8, 15, 18, 30, tzinfo=bst)
    assert _as_utc(now_bst_exact) == dl17_utc
    sleep_exact = await _run_refresh_cycle(
        db_session,
        now=now_bst_exact,
        triggered_deadlines=triggered,
        refresh_fn=lambda db: ok_refresh(db, dl17_utc),
    )
    assert calls == []
    assert sleep_exact == pytest.approx(float(settings.post_deadline_refresh_delay_seconds))

    # Exact trigger_at = dl17 + delay -> triggers GW17 once and wakes for GW18 + delay (3h)
    trig17 = dl17_utc + delay
    sleep_trig = await _run_refresh_cycle(
        db_session,
        now=trig17.astimezone(bst),
        triggered_deadlines=triggered,
        refresh_fn=lambda db: ok_refresh(db, trig17),
    )
    assert calls == [trig17]
    assert triggered == {(17, dl17_utc)}
    assert sleep_trig == pytest.approx(3 * 3600.0)


@pytest.mark.asyncio
async def test_background_refresh_loop_recovers_from_error_and_cancels_cleanly(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = 0
    entered_sleep = asyncio.Event()
    orig_sleep = asyncio.sleep

    class _SessionCtx:
        def __enter__(self):
            return db_session

        def __exit__(self, *_args):
            return False

    async def fake_cycle(_db, *, triggered_deadlines=None, **_kwargs):
        nonlocal calls
        calls += 1
        if calls == 1:
            raise RuntimeError("transient scheduler failure")
        entered_sleep.set()
        return 300.0

    async def fake_sleep(_seconds: float) -> None:
        if calls == 1:
            await orig_sleep(0.01)
        else:
            await orig_sleep(10.0)

    monkeypatch.setattr(app_main, "SessionLocal", lambda: _SessionCtx())
    monkeypatch.setattr(app_main, "_run_refresh_cycle", fake_cycle)
    monkeypatch.setattr(app_main.asyncio, "sleep", fake_sleep)

    task = asyncio.create_task(_background_refresh_loop())
    await asyncio.wait_for(entered_sleep.wait(), timeout=2.0)
    await orig_sleep(0.01)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert calls >= 2
