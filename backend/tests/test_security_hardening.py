from datetime import datetime, timedelta, timezone
import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.fpl_client import FPLClient
from app.api.v1.entries import SESSION_COOKIE_NAME, get_fpl_client
from app.config import Settings, settings
from app.db.models import Gameweek, Season
from app.db.session import _make_engine, get_db, init_db
from app.main import create_app
from app.security import SlidingWindowRateLimiter
from tests.test_rules import _make_picks_payload, _seed_entry_pool


def test_security_headers_present_on_api_responses(db_session: Session) -> None:
    app = create_app()
    app.dependency_overrides[get_db] = lambda: db_session

    with TestClient(app, base_url="https://testserver") as tc:
        resp = tc.get("/health")
        assert resp.status_code == 200
        assert resp.headers.get("x-content-type-options") == "nosniff"
        assert resp.headers.get("x-frame-options") == "DENY"
        assert resp.headers.get("referrer-policy") == "strict-origin-when-cross-origin"
        assert "camera=()" in (resp.headers.get("permissions-policy") or "")
        assert "frame-ancestors 'none'" in (resp.headers.get("content-security-policy") or "")


def test_request_size_limit_rejects_oversized_payload(db_session: Session) -> None:
    app = create_app()
    app.dependency_overrides[get_db] = lambda: db_session

    with TestClient(app, base_url="https://testserver") as tc:
        oversized = "x" * (settings.max_request_body_bytes + 1024)
        resp = tc.post(
            "/api/v1/plans/evaluate",
            content=oversized,
            headers={"Content-Type": "application/json"},
        )
        assert resp.status_code == 413
        assert resp.json()["detail"] == "Request payload too large."
        assert resp.headers.get("x-content-type-options") == "nosniff"
        assert resp.headers.get("x-frame-options") == "DENY"


def test_sliding_window_rate_limiter_enforces_limit() -> None:
    limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=60)
    assert limiter.check("1.2.3.4:/api/v1/live", now=100.0) == (True, 0)
    assert limiter.check("1.2.3.4:/api/v1/live", now=101.0) == (True, 0)
    allowed, retry_after = limiter.check("1.2.3.4:/api/v1/live", now=102.0)
    assert allowed is False
    assert retry_after >= 58
    # Different IP is unaffected
    assert limiter.check("5.6.7.8:/api/v1/live", now=102.0) == (True, 0)
    # Window expiry allows requests again
    assert limiter.check("1.2.3.4:/api/v1/live", now=161.0) == (True, 0)


def test_production_mode_disables_dev_endpoints_and_sets_hsts(
    db_session: Session, monkeypatch
) -> None:
    # 1. Default development mode is fail-closed when enable_dev_endpoints is unset
    monkeypatch.setattr(settings, "environment", "development")
    monkeypatch.setattr(settings, "enable_dev_endpoints", None)
    default_app = create_app()
    default_app.dependency_overrides[get_db] = lambda: db_session
    with TestClient(default_app) as tc_default:
        assert tc_default.get("/docs").status_code == 404
        assert tc_default.get("/redoc").status_code == 404
        assert tc_default.get("/openapi.json").status_code == 404
        assert tc_default.get("/dev/architecture").status_code == 404
        assert tc_default.get("/dev/architecture/data").status_code == 404
        assert tc_default.get("/api/v1/meta/architecture").status_code == 404

    # 2. Staging & production force dev endpoints off even if enable_dev_endpoints=True
    for env_name in ("staging", "production"):
        monkeypatch.setattr(settings, "environment", env_name)
        monkeypatch.setattr(settings, "enable_dev_endpoints", True)
        app = create_app()
        app.dependency_overrides[get_db] = lambda: db_session

        with TestClient(app, base_url="https://testserver") as tc:
            health = tc.get("/health")
            assert health.status_code == 200
            if env_name == "production":
                assert "max-age=31536000" in (health.headers.get("strict-transport-security") or "")
            assert tc.get("/docs").status_code == 404
            assert tc.get("/redoc").status_code == 404
            assert tc.get("/openapi.json").status_code == 404
            assert tc.get("/dev/architecture").status_code == 404
            assert tc.get("/dev/architecture/data").status_code == 404
            assert tc.get("/api/v1/meta/architecture").status_code == 404


def test_cross_user_entry_cache_isolation(db_session: Session) -> None:
    _seed_entry_pool(db_session, include_gw=True)
    season = db_session.query(Season).filter_by(name=settings.season_name).one()
    db_session.add(Gameweek(season_id=season.id, number=4, name="Gameweek 4", is_next=True))
    db_session.commit()

    picks_payload = _make_picks_payload()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/entry/77777/"):
            return httpx.Response(200, json={"id": 77777, "name": "User A XI", "current_event": 3})
        if request.url.path.endswith("/entry/77777/history/"):
            return httpx.Response(200, json={"current": [{"event": 1}], "chips": []})
        if request.url.path.endswith("/entry/77777/event/3/picks/"):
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

    with TestClient(app) as client_a, TestClient(app) as client_b:
        # User A imports entry 77777 -> receives HttpOnly session cookie
        imp_a = client_a.get("/api/v1/entries/77777/squad")
        assert imp_a.status_code == 200
        set_cookie = imp_a.headers.get("set-cookie") or ""
        assert f"{SESSION_COOKIE_NAME}=" in set_cookie
        assert "httponly" in set_cookie.lower()
        assert "samesite=lax" in set_cookie.lower()

        # User A sees their active entry with private, no-store cache headers
        active_a = client_a.get("/api/v1/entries/active")
        assert active_a.status_code == 200
        assert active_a.headers.get("cache-control") == "private, no-store"
        assert "cookie" in (active_a.headers.get("vary") or "").lower()
        assert active_a.json()["has_active_entry"] is True
        assert active_a.json()["entry"]["entry_id"] == 77777

        # User B (separate browser session) MUST NOT see User A's cached entry
        active_b = client_b.get("/api/v1/entries/active")
        assert active_b.status_code == 200
        assert active_b.json()["has_active_entry"] is False
        assert active_b.json()["entry"] is None

        # User B calling DELETE /entries/active MUST NOT clear User A's cache
        del_b = client_b.delete("/api/v1/entries/active")
        assert del_b.status_code == 200
        assert del_b.json()["cleared"] == 0
        assert client_a.get("/api/v1/entries/active").json()["has_active_entry"] is True


def test_legacy_entry_squad_cache_migration_enables_multi_session_isolation(tmp_path) -> None:
    db_path = tmp_path / "legacy_fpl.db"
    db_url = f"sqlite:///{db_path.as_posix()}"
    raw_engine = create_engine(db_url, connect_args={"check_same_thread": False}, future=True)

    # Simulate pre-hardening database: missing session_key/used_chips_json/season_id and UNIQUE(entry_id)
    with raw_engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE seasons (
                    id INTEGER NOT NULL PRIMARY KEY,
                    name VARCHAR(32) NOT NULL UNIQUE,
                    start_date DATETIME,
                    end_date DATETIME,
                    rules_version VARCHAR(32) NOT NULL
                )
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE TABLE entry_squad_cache (
                    id INTEGER NOT NULL PRIMARY KEY,
                    entry_id INTEGER NOT NULL,
                    entry_name VARCHAR(128) NOT NULL,
                    gameweek INTEGER NOT NULL,
                    squad_json TEXT NOT NULL,
                    cached_at DATETIME NOT NULL,
                    expires_at DATETIME NOT NULL
                )
                """
            )
        )
        conn.execute(
            text("CREATE UNIQUE INDEX ix_entry_squad_cache_entry_id ON entry_squad_cache (entry_id)")
        )
        now = datetime.now(timezone.utc)
        expires = now + timedelta(days=7)
        conn.execute(
            text(
                """
                INSERT INTO entry_squad_cache (id, entry_id, entry_name, gameweek, squad_json, cached_at, expires_at)
                VALUES (1, 99999, 'Legacy FC', 3, '{"picks": [], "bank": 0, "free_transfers": 1}', :cached_at, :expires_at)
                """
            ),
            {"cached_at": now.isoformat(), "expires_at": expires.isoformat()},
        )
    raw_engine.dispose()

    migrated_engine = _make_engine(db_url)
    try:
        init_db(migrated_engine)
        # Idempotent second run must be a safe no-op
        init_db(migrated_engine)

        with migrated_engine.connect() as conn:
            cols = {row[1] for row in conn.execute(text("PRAGMA table_info('entry_squad_cache')")).fetchall()}
            assert {"season_id", "session_key", "used_chips_json", "calc_version"}.issubset(cols)

            indexes = conn.execute(text("PRAGMA index_list('entry_squad_cache')")).fetchall()
            idx_map = {}
            for _seq, idx_name, is_unique, _origin, _partial in indexes:
                info = conn.execute(text(f'PRAGMA index_info("{idx_name}")')).fetchall()
                idx_cols = tuple(r[2] for r in sorted(info, key=lambda r: r[0]))
                idx_map[idx_name] = (bool(is_unique), idx_cols)

            assert idx_map["ix_entry_squad_cache_entry_id"] == (False, ("entry_id",))
            assert idx_map["ix_entry_squad_cache_session_key"] == (False, ("session_key",))
            assert idx_map["uq_entry_cache_session_entry"] == (True, ("session_key", "entry_id"))
            assert not any(u and c == ("entry_id",) for u, c in idx_map.values())

            legacy_row = conn.execute(
                text("SELECT session_key, used_chips_json, entry_name, calc_version FROM entry_squad_cache WHERE entry_id = 99999")
            ).one()
            assert legacy_row == ("default", "[]", "Legacy FC", 1)

        TestingSession = sessionmaker(bind=migrated_engine, autoflush=False, autocommit=False)
        session = TestingSession()
        try:
            _seed_entry_pool(session, include_gw=True)
            picks_payload = _make_picks_payload()

            def handler(request: httpx.Request) -> httpx.Response:
                if request.url.path.endswith("/entry/77777/"):
                    return httpx.Response(200, json={"id": 77777, "name": "Shared Public XI", "current_event": 3})
                if request.url.path.endswith("/entry/77777/history/"):
                    return httpx.Response(200, json={"current": [{"event": 1}], "chips": []})
                if request.url.path.endswith("/entry/77777/event/3/picks/"):
                    return httpx.Response(200, json=picks_payload)
                return httpx.Response(404)

            mock_client = FPLClient(
                base_url="https://example.test/api",
                max_retries=0,
                backoff_seconds=0.0,
                transport=httpx.MockTransport(handler),
            )
            app = create_app()

            def _override_db():
                with TestingSession() as s:
                    yield s

            app.dependency_overrides[get_db] = _override_db
            app.dependency_overrides[get_fpl_client] = lambda: mock_client

            with TestClient(app) as client_a, TestClient(app) as client_b:
                resp_a = client_a.get("/api/v1/entries/77777/squad")
                resp_b = client_b.get("/api/v1/entries/77777/squad")
                assert resp_a.status_code == 200
                assert resp_b.status_code == 200
                assert client_a.get("/api/v1/entries/active").json()["entry"]["entry_id"] == 77777
                assert client_b.get("/api/v1/entries/active").json()["entry"]["entry_id"] == 77777
        finally:
            session.close()
    finally:
        migrated_engine.dispose()


def test_legacy_entry_squad_cache_autoindex_and_duplicate_dedup(tmp_path) -> None:
    db_path = tmp_path / "autoindex_dup.db"
    db_url = f"sqlite:///{db_path.as_posix()}"
    raw_engine = create_engine(db_url, connect_args={"check_same_thread": False}, future=True)

    # Case 1: inline UNIQUE(entry_id) -> sqlite_autoindex_*
    with raw_engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE entry_squad_cache (
                    id INTEGER NOT NULL PRIMARY KEY,
                    entry_id INTEGER NOT NULL UNIQUE,
                    entry_name VARCHAR(128) NOT NULL,
                    gameweek INTEGER NOT NULL,
                    squad_json TEXT NOT NULL,
                    cached_at DATETIME NOT NULL,
                    expires_at DATETIME NOT NULL
                )
                """
            )
        )
    raw_engine.dispose()

    eng1 = _make_engine(db_url)
    try:
        init_db(eng1)
        with eng1.connect() as conn:
            indexes = conn.execute(text("PRAGMA index_list('entry_squad_cache')")).fetchall()
            parsed = []
            for _seq, idx_name, is_unique, _origin, _partial in indexes:
                info = conn.execute(text(f'PRAGMA index_info("{idx_name}")')).fetchall()
                parsed.append((idx_name, bool(is_unique), tuple(r[2] for r in sorted(info, key=lambda r: r[0]))))
            assert not any(u and cols == ("entry_id",) for _n, u, cols in parsed)
            assert ("uq_entry_cache_session_entry", True, ("session_key", "entry_id")) in parsed
    finally:
        eng1.dispose()

    # Case 2: duplicate (session_key, entry_id) rows on upgrade keep latest cached_at
    dup_db_path = tmp_path / "dup_rows.db"
    dup_url = f"sqlite:///{dup_db_path.as_posix()}"
    dup_raw = create_engine(dup_url, connect_args={"check_same_thread": False}, future=True)
    with dup_raw.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE entry_squad_cache (
                    id INTEGER NOT NULL PRIMARY KEY,
                    session_key VARCHAR(64) NOT NULL,
                    entry_id INTEGER NOT NULL,
                    entry_name VARCHAR(128) NOT NULL,
                    gameweek INTEGER NOT NULL,
                    squad_json TEXT NOT NULL,
                    cached_at DATETIME NOT NULL,
                    expires_at DATETIME NOT NULL
                )
                """
            )
        )
        t_old = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)
        t_new = datetime(2026, 12, 2, 10, 0, tzinfo=timezone.utc)
        expires = t_new + timedelta(days=7)
        conn.execute(
            text(
                """
                INSERT INTO entry_squad_cache (id, session_key, entry_id, entry_name, gameweek, squad_json, cached_at, expires_at)
                VALUES
                    (1, 'sess-1', 123, 'Older Name', 3, '{"picks": [], "bank": 0, "free_transfers": 1}', :t_old, :exp),
                    (2, 'sess-1', 123, 'Latest Name', 4, '{"picks": [], "bank": 5, "free_transfers": 2}', :t_new, :exp)
                """
            ),
            {"t_old": t_old.isoformat(), "t_new": t_new.isoformat(), "exp": expires.isoformat()},
        )
    dup_raw.dispose()

    eng2 = _make_engine(dup_url)
    try:
        init_db(eng2)
        with eng2.connect() as conn:
            rows = conn.execute(
                text("SELECT id, entry_name, gameweek FROM entry_squad_cache WHERE session_key='sess-1' AND entry_id=123")
            ).fetchall()
            assert rows == [(2, "Latest Name", 4)]
    finally:
        eng2.dispose()


@pytest.mark.asyncio
async def test_request_size_limit_rejects_negative_and_invalid_content_length(
    db_session: Session,
) -> None:
    app = create_app()
    app.dependency_overrides[get_db] = lambda: db_session

    for bad_cl in (b"-5", b"not-an-int"):
        messages = []
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": "/api/v1/plans/evaluate",
            "raw_path": b"/api/v1/plans/evaluate",
            "query_string": b"",
            "headers": [
                (b"host", b"testserver"),
                (b"origin", b"http://localhost:5173"),
                (b"content-length", bad_cl),
            ],
            "client": ("127.0.0.1", 12345),
            "server": ("testserver", 80),
        }

        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message):
            messages.append(message)

        await app(scope, receive, send)
        start = next(m for m in messages if m["type"] == "http.response.start")
        body = b"".join(m.get("body", b"") for m in messages if m["type"] == "http.response.body")
        headers = {k.lower(): v for k, v in start["headers"]}
        assert start["status"] == 400
        assert b"Invalid Content-Length header." in body
        assert headers.get(b"x-content-type-options") == b"nosniff"
        assert headers.get(b"access-control-allow-origin") == b"http://localhost:5173"


def test_production_wildcard_cors_rejected_fail_fast(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(ValueError, match="Wildcard '\\*'"):
        Settings(environment="production", cors_origins=["*"])

    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "cors_origins", ["*"])
    with pytest.raises(ValueError, match="Wildcard '\\*'"):
        create_app()


def test_unbounded_entry_and_player_ids_rejected_without_overflow(db_session: Session) -> None:
    app = create_app()
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_fpl_client] = lambda: FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(lambda _req: httpx.Response(404)),
    )

    too_big = 9_223_372_036_854_775_808  # 2^63, exceeds SQLite signed 64-bit max
    with TestClient(app, base_url="https://testserver") as tc:
        assert tc.get(f"/api/v1/entries/{too_big}/squad").status_code == 400
        assert tc.get("/api/v1/entries/0/squad").status_code == 400
        assert tc.get("/api/v1/entries/-1/squad").status_code == 400

        assert tc.get("/api/v1/players/0/insights").status_code == 404
        assert tc.get("/api/v1/players/-5/insights").status_code == 404
        assert tc.get(f"/api/v1/players/{too_big}/insights").status_code == 404


def test_clear_active_entry_deletes_cookie_with_matching_security_attributes(
    db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed_entry_pool(db_session, include_gw=True)
    picks_payload = _make_picks_payload()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/entry/77777/"):
            return httpx.Response(200, json={"id": 77777, "name": "Cookie XI", "current_event": 3})
        if request.url.path.endswith("/entry/77777/history/"):
            return httpx.Response(200, json={"current": [{"event": 1}], "chips": []})
        if request.url.path.endswith("/entry/77777/event/3/picks/"):
            return httpx.Response(200, json=picks_payload)
        return httpx.Response(404)

    mock_client = FPLClient(
        base_url="https://example.test/api",
        max_retries=0,
        backoff_seconds=0.0,
        transport=httpx.MockTransport(handler),
    )

    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "enable_dev_endpoints", None)
    app = create_app()
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_fpl_client] = lambda: mock_client

    with TestClient(app, base_url="https://testserver") as tc:
        imp = tc.get("/api/v1/entries/77777/squad")
        assert imp.status_code == 200
        del_resp = tc.delete("/api/v1/entries/active")
        assert del_resp.status_code == 200
        assert del_resp.json()["cleared"] == 1
        set_cookie = (del_resp.headers.get("set-cookie") or "").lower()
        assert f"{SESSION_COOKIE_NAME}=" in set_cookie
        assert "path=/" in set_cookie
        assert "httponly" in set_cookie
        assert "samesite=lax" in set_cookie
        assert "secure" in set_cookie
