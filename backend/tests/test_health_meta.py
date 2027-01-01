from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import main as app_main
from app.api.v1 import meta as meta_api
from app.config import settings
from app.db.models import DataSnapshot, Fixture, Gameweek, Player, Season, Team
from app.db.session import get_db
from app.main import _as_utc, _run_refresh_cycle, create_app
from app.schemas.meta import MetaResponse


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


def test_players_and_fixtures_with_seeded_data(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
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

    # Fail-closed by default: architecture endpoints are disabled unless explicitly opted in
    assert client.get("/api/v1/meta/architecture").status_code == 404
    assert client.get("/dev/architecture").status_code == 404
    assert client.get("/dev/architecture/data").status_code == 404

    # Explicitly opt in during development to verify live observability endpoints
    monkeypatch.setattr(settings, "environment", "development")
    monkeypatch.setattr(settings, "enable_dev_endpoints", True)
    dev_app = create_app()
    dev_app.dependency_overrides[get_db] = lambda: db_session
    with TestClient(dev_app) as dev_client:
        arch_resp = dev_client.get("/api/v1/meta/architecture")
        assert arch_resp.status_code == 200
        arch = arch_resp.json()
        assert arch["season"] == settings.season_name
        assert arch["is_stale"] is False
        assert arch["database_metrics"]["players"] == 2
        assert arch["database_metrics"]["fixtures"] == 1
        assert any(r["path"] == "/api/v1/meta/architecture" for r in arch["routes"])
        assert arch["mermaid"].startswith("flowchart LR")
        assert all(e["protocol"] and e["input_format"] and e["output_format"] for e in arch["edges"])
        node_ids = {n["id"] for n in arch["nodes"]}
        assert {"frontend", "localstorage", "api", "rules", "projection", "insights", "optimizer", "refresh", "sqlite", "fpl_api"} <= node_ids
        fe_node = next(n for n in arch["nodes"] if n["id"] == "frontend")
        assert "/team-insights" in fe_node["metrics_summary"]
        assert "/recommender" in fe_node["metrics_summary"]

        dev_html = dev_client.get("/dev/architecture")
        assert dev_html.status_code == 200
        assert "text/html" in dev_html.headers["content-type"]
        assert "System Architecture" in dev_html.text
        for nid in node_ids:
            assert f"{nid}:" in dev_html.text

        dev_data = dev_client.get("/dev/architecture/data")
        assert dev_data.status_code == 200
        assert dev_data.json()["database_metrics"]["players"] == 2


def test_refresh_config_defaults_and_meta_refresh_without_deadline_ui(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert settings.refresh_interval_minutes == 300
    assert settings.post_deadline_refresh_delay_seconds == 180
    assert settings.post_deadline_refresh_delay_seconds > 0
    assert "deadline_at" not in MetaResponse.model_fields

    async def fake_refresh(db: Session) -> DataSnapshot:
        season = Season(name=settings.season_name, rules_version="v1")
        db.add(season)
        db.flush()
        gw = Gameweek(
            season_id=season.id,
            number=17,
            name="Gameweek 17",
            is_current=True,
            deadline_at=datetime(2026, 12, 26, 11, 0, tzinfo=timezone.utc),
        )
        gw_next = Gameweek(
            season_id=season.id,
            number=18,
            name="Gameweek 18",
            is_next=True,
            deadline_at=datetime(2026, 12, 30, 18, 30, tzinfo=timezone.utc),
        )
        db.add_all([gw, gw_next])
        db.flush()
        snap = DataSnapshot(
            source="bootstrap-static",
            fetched_at=datetime.now(timezone.utc),
            season_id=season.id,
            gameweek_id=gw.id,
            payload_hash="refresh123",
            parser_version=settings.parser_version,
            status="ok",
        )
        db.add(snap)
        db.commit()
        return snap

    monkeypatch.setattr(meta_api, "refresh_fpl_data", fake_refresh)

    refresh_resp = client.post("/api/v1/meta/refresh")
    assert refresh_resp.status_code == 200
    refresh_body = refresh_resp.json()
    assert refresh_body["is_stale"] is False
    assert refresh_body["current_gameweek"] == 17
    assert refresh_body["next_gameweek"] == 18
    assert refresh_body["data_as_of"] is not None
    assert "deadline_at" not in refresh_body

    meta_resp = client.get("/api/v1/meta")
    assert meta_resp.status_code == 200
    assert "deadline_at" not in meta_resp.json()


def _seed_scheduler_season(
    db_session: Session,
    *,
    last_ok_at: datetime | None,
    deadlines: list[tuple[int, datetime]],
) -> Season:
    season = Season(name=settings.season_name, rules_version="v1")
    db_session.add(season)
    db_session.flush()
    for gw_num, dl in deadlines:
        db_session.add(
            Gameweek(
                season_id=season.id,
                number=gw_num,
                name=f"Gameweek {gw_num}",
                deadline_at=dl,
            )
        )
    if last_ok_at is not None:
        db_session.add(
            DataSnapshot(
                source="bootstrap-static",
                fetched_at=last_ok_at,
                season_id=season.id,
                payload_hash="seed",
                parser_version=settings.parser_version,
                status="ok",
            )
        )
    db_session.commit()
    return season


@pytest.mark.asyncio
async def test_scheduler_waits_inside_delay_window_and_triggers_once_after_delay(
    db_session: Session,
) -> None:
    dl17 = datetime(2026, 12, 26, 11, 0, tzinfo=timezone.utc)
    dl18 = datetime(2026, 12, 30, 18, 30, tzinfo=timezone.utc)
    delay = timedelta(seconds=settings.post_deadline_refresh_delay_seconds)
    # Last ok refresh was 1 hour before deadline -> periodic (300m) is NOT due yet
    _seed_scheduler_season(
        db_session,
        last_ok_at=dl17 - timedelta(hours=1),
        deadlines=[(17, dl17), (18, dl18)],
    )

    calls: list[datetime] = []
    triggered: set[tuple[int, datetime]] = set()

    async def ok_refresh(db: Session, ts: datetime) -> DataSnapshot:
        calls.append(ts)
        snap = DataSnapshot(
            source="bootstrap-static",
            fetched_at=ts,
            payload_hash=f"h-{len(calls)}",
            parser_version=settings.parser_version,
            status="ok",
        )
        db.add(snap)
        db.commit()
        return snap

    # 1. Inside delay window (dl17 + 60s < dl17 + 180s): must NOT refresh; sleeps remaining 120s
    t_wait = dl17 + timedelta(seconds=60)
    sleep_wait = await _run_refresh_cycle(
        db_session,
        now=t_wait,
        triggered_deadlines=triggered,
        refresh_fn=lambda db: ok_refresh(db, t_wait),
    )
    assert calls == []
    assert sleep_wait == pytest.approx(120.0)

    # 2. Once now >= dl17 + delay: runs exactly ONE post-deadline refresh and advances to GW18 + delay
    t_due = dl17 + delay + timedelta(seconds=5)
    sleep_after = await _run_refresh_cycle(
        db_session,
        now=t_due,
        triggered_deadlines=triggered,
        refresh_fn=lambda db: ok_refresh(db, t_due),
    )
    assert calls == [t_due]
    assert (17, dl17) in triggered
    # Periodic reset to t_due + 300m (5h) which is earlier than dl18 (4 days away)
    assert sleep_after == pytest.approx(settings.refresh_interval_minutes * 60.0)

    # 3. Subsequent tick shortly after does NOT re-trigger
    t_next = t_due + timedelta(seconds=30)
    sleep_next = await _run_refresh_cycle(
        db_session,
        now=t_next,
        triggered_deadlines=triggered,
        refresh_fn=lambda db: ok_refresh(db, t_next),
    )
    assert calls == [t_due]
    assert sleep_next == pytest.approx(settings.refresh_interval_minutes * 60.0 - 30.0)

    # 4. Fresh process restart (triggered_deadlines=set()) also does NOT re-trigger because fetched_at >= trigger_at
    sleep_restart = await _run_refresh_cycle(
        db_session,
        now=t_next,
        triggered_deadlines=set(),
        refresh_fn=lambda db: ok_refresh(db, t_next),
    )
    assert calls == [t_due]
    assert sleep_restart == pytest.approx(settings.refresh_interval_minutes * 60.0 - 30.0)


@pytest.mark.asyncio
async def test_scheduler_naive_sqlite_datetimes_and_next_gw_advance(
    db_session: Session,
) -> None:
    dl17_naive = datetime(2026, 12, 26, 11, 0)  # naive as returned by SQLite
    dl18_naive = datetime(2026, 12, 26, 13, 0)  # 2h later (< 300m periodic window)
    assert _as_utc(dl17_naive) == datetime(2026, 12, 26, 11, 0, tzinfo=timezone.utc)

    _seed_scheduler_season(
        db_session,
        last_ok_at=dl17_naive - timedelta(minutes=30),
        deadlines=[(17, dl17_naive), (18, dl18_naive)],
    )

    calls = 0
    triggered: set[tuple[int, datetime]] = set()
    now_due = datetime(2026, 12, 26, 11, 3, 0, tzinfo=timezone.utc)

    async def ok_refresh(db: Session) -> DataSnapshot:
        nonlocal calls
        calls += 1
        snap = DataSnapshot(
            source="bootstrap-static",
            fetched_at=now_due.replace(tzinfo=None),  # naive SQLite timestamp
            payload_hash="naive-ok",
            parser_version=settings.parser_version,
            status="ok",
        )
        db.add(snap)
        db.commit()
        return snap

    sleep_s = await _run_refresh_cycle(
        db_session,
        now=now_due,
        triggered_deadlines=triggered,
        refresh_fn=ok_refresh,
    )
    assert calls == 1
    # Next wake should be dl18 + 180s (13:03:00 UTC), which is 2h00m (7200s) away (< 300m)
    assert sleep_s == pytest.approx(7200.0)


@pytest.mark.asyncio
async def test_scheduler_cold_start_discovers_season_deadlines_and_anti_spin_on_error(
    db_session: Session,
) -> None:
    now0 = datetime(2026, 12, 26, 10, 0, tzinfo=timezone.utc)
    dl_soon = now0 + timedelta(minutes=10)  # +180s delay = 13m away (< 300m)
    triggered: set[tuple[int, datetime]] = set()

    async def cold_start_refresh(db: Session) -> DataSnapshot:
        season = Season(name=settings.season_name, rules_version="v1")
        db.add(season)
        db.flush()
        db.add(Gameweek(season_id=season.id, number=17, name="Gameweek 17", deadline_at=dl_soon))
        snap = DataSnapshot(
            source="bootstrap-static",
            fetched_at=now0,
            payload_hash="cold-start",
            parser_version=settings.parser_version,
            status="ok",
        )
        db.add(snap)
        db.commit()
        return snap

    # Empty DB triggers initial refresh and immediately discovers newly seeded GW17 deadline
    sleep0 = await _run_refresh_cycle(
        db_session,
        now=now0,
        triggered_deadlines=triggered,
        refresh_fn=cold_start_refresh,
    )
    assert sleep0 == pytest.approx(10 * 60 + settings.post_deadline_refresh_delay_seconds)

    # Now advance past dl_soon + delay, and simulate upstream failure (status="error")
    t_fail = dl_soon + timedelta(seconds=settings.post_deadline_refresh_delay_seconds + 5)
    err_calls = 0

    async def error_refresh(db: Session) -> DataSnapshot:
        nonlocal err_calls
        err_calls += 1
        snap = DataSnapshot(
            source="bootstrap-static",
            fetched_at=t_fail,
            payload_hash="err",
            parser_version=settings.parser_version,
            status="error",
            error_message="Upstream 503",
        )
        db.add(snap)
        db.commit()
        return snap

    sleep_err = await _run_refresh_cycle(
        db_session,
        now=t_fail,
        triggered_deadlines=triggered,
        refresh_fn=error_refresh,
    )
    assert err_calls == 1
    assert (17, dl_soon) in triggered
    # Anti-spin-loop: backs off to remaining 300-minute periodic window from now0 (never 1s spin-loop)
    expected_remaining = settings.refresh_interval_minutes * 60.0 - (t_fail - now0).total_seconds()
    assert sleep_err == pytest.approx(expected_remaining)

    # Subsequent tick does not spin-loop on the already-attempted deadline
    sleep_after_err = await _run_refresh_cycle(
        db_session,
        now=t_fail + timedelta(seconds=10),
        triggered_deadlines=triggered,
        refresh_fn=error_refresh,
    )
    assert err_calls == 1
    assert sleep_after_err == pytest.approx(expected_remaining - 10.0)


@pytest.mark.asyncio
async def test_scheduler_anti_spin_when_no_valid_snapshot_on_error(
    db_session: Session,
) -> None:
    t0 = datetime(2026, 12, 26, 10, 0, tzinfo=timezone.utc)
    calls = 0

    async def failing_refresh(db: Session) -> DataSnapshot:
        nonlocal calls
        calls += 1
        snap = DataSnapshot(
            source="bootstrap-static",
            fetched_at=t0,
            payload_hash="err-empty",
            parser_version=settings.parser_version,
            status="error",
            error_message="Upstream down",
        )
        db.add(snap)
        db.commit()
        return snap

    sleep_s = await _run_refresh_cycle(
        db_session,
        now=t0,
        triggered_deadlines=set(),
        refresh_fn=failing_refresh,
    )
    assert calls == 1
    assert sleep_s == pytest.approx(settings.refresh_interval_minutes * 60.0)


@pytest.mark.asyncio
async def test_scheduler_clock_boundary_catchup_returns_1s(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    dl17 = datetime(2026, 12, 26, 11, 0, tzinfo=timezone.utc)
    trigger_at = dl17 + timedelta(seconds=settings.post_deadline_refresh_delay_seconds)
    # Periodic refresh is due at t_start (just before trigger_at), and wall clock crosses trigger_at during refresh
    t_start = trigger_at - timedelta(seconds=2)
    t_end = trigger_at + timedelta(seconds=2)
    _seed_scheduler_season(
        db_session,
        last_ok_at=t_start - timedelta(minutes=settings.refresh_interval_minutes + 1),
        deadlines=[(17, dl17)],
    )

    clock_ticks = iter([t_start, t_end])

    class _MockDateTime:
        @staticmethod
        def now(_tz=None):
            return next(clock_ticks)

    monkeypatch.setattr(app_main, "datetime", _MockDateTime)

    async def periodic_refresh_before_trigger(db: Session) -> DataSnapshot:
        snap = DataSnapshot(
            source="bootstrap-static",
            fetched_at=trigger_at - timedelta(seconds=1),  # still < trigger_at
            payload_hash="boundary",
            parser_version=settings.parser_version,
            status="ok",
        )
        db.add(snap)
        db.commit()
        return snap

    sleep_s = await _run_refresh_cycle(
        db_session,
        now=None,
        triggered_deadlines=set(),
        refresh_fn=periodic_refresh_before_trigger,
    )
    assert sleep_s == pytest.approx(1.0)
