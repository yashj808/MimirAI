from collections.abc import Generator

from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import settings


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy ORM models."""


def _make_engine(database_url: str):
    is_sqlite = database_url.startswith("sqlite")
    connect_args = {"check_same_thread": False} if is_sqlite else {}
    eng = create_engine(database_url, connect_args=connect_args, future=True)
    if is_sqlite:
        @event.listens_for(eng, "connect")
        def _set_sqlite_pragmas(dbapi_conn, _connection_record):
            cursor = dbapi_conn.cursor()
            try:
                cursor.execute("PRAGMA foreign_keys=ON")
                cursor.execute("PRAGMA busy_timeout=5000")
                if ":memory:" not in database_url:
                    cursor.execute("PRAGMA journal_mode=WAL")
                    cursor.execute("PRAGMA synchronous=NORMAL")
            finally:
                cursor.close()
    return eng


engine = _make_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def _migrate_entry_squad_cache(conn) -> None:
    """Idempotently migrate legacy entry_squad_cache tables to session-scoped uniqueness."""
    cols = {row[1] for row in conn.execute(text("PRAGMA table_info('entry_squad_cache')")).fetchall()}
    index_rows = conn.execute(text("PRAGMA index_list('entry_squad_cache')")).fetchall()
    parsed_indexes: list[tuple[str, bool, tuple[str, ...]]] = []
    for _seq, idx_name, is_unique, _origin, _partial in index_rows:
        escaped_name = str(idx_name).replace('"', '""')
        info_rows = conn.execute(text(f'PRAGMA index_info("{escaped_name}")')).fetchall()
        idx_cols = tuple(r[2] for r in sorted(info_rows, key=lambda r: r[0]) if r[2] is not None)
        parsed_indexes.append((str(idx_name), bool(is_unique), idx_cols))

    required_cols = {
        "id",
        "season_id",
        "session_key",
        "entry_id",
        "entry_name",
        "gameweek",
        "squad_json",
        "used_chips_json",
        "calc_version",
        "cached_at",
        "expires_at",
    }
    missing_cols = required_cols - cols
    has_legacy_unique_entry_id = any(
        is_unique and idx_cols == ("entry_id",) for _name, is_unique, idx_cols in parsed_indexes
    )
    has_non_unique_entry_id = any(
        name == "ix_entry_squad_cache_entry_id" and not is_unique and idx_cols == ("entry_id",)
        for name, is_unique, idx_cols in parsed_indexes
    )
    has_non_unique_session_key = any(
        name == "ix_entry_squad_cache_session_key" and not is_unique and idx_cols == ("session_key",)
        for name, is_unique, idx_cols in parsed_indexes
    )
    has_unique_session_entry = any(
        is_unique and idx_cols == ("session_key", "entry_id")
        for _name, is_unique, idx_cols in parsed_indexes
    )

    if (
        not missing_cols
        and not has_legacy_unique_entry_id
        and has_non_unique_entry_id
        and has_non_unique_session_key
        and has_unique_session_entry
    ):
        return

    season_id_expr = (
        "CASE WHEN season_id IN (SELECT id FROM seasons) THEN season_id ELSE NULL END"
        if "season_id" in cols
        else "NULL"
    )
    session_key_expr = (
        "COALESCE(NULLIF(TRIM(session_key), ''), 'default')"
        if "session_key" in cols
        else "'default'"
    )
    used_chips_expr = "COALESCE(used_chips_json, '[]')" if "used_chips_json" in cols else "'[]'"
    calc_version_expr = "COALESCE(calc_version, 1)" if "calc_version" in cols else "1"
    if "cached_at" in cols:
        cached_at_expr = "cached_at"
    elif "fetched_at" in cols:
        cached_at_expr = "fetched_at"
    else:
        cached_at_expr = "CURRENT_TIMESTAMP"

    if "fetched_at" in cols and "cached_at" in cols:
        order_ts_expr = "COALESCE(fetched_at, cached_at)"
    else:
        order_ts_expr = cached_at_expr

    expires_at_expr = (
        "expires_at" if "expires_at" in cols else f"datetime({cached_at_expr}, '+7 days')"
    )
    entry_name_expr = (
        "COALESCE(entry_name, 'Entry ' || CAST(entry_id AS TEXT))"
        if "entry_name" in cols
        else "'Entry ' || CAST(entry_id AS TEXT)"
    )

    conn.execute(text("DROP TABLE IF EXISTS entry_squad_cache__new"))
    conn.execute(
        text(
            """
            CREATE TABLE entry_squad_cache__new (
                id INTEGER NOT NULL,
                season_id INTEGER,
                session_key VARCHAR(64) NOT NULL DEFAULT 'default',
                entry_id INTEGER NOT NULL,
                entry_name VARCHAR(128) NOT NULL,
                gameweek INTEGER NOT NULL,
                squad_json TEXT NOT NULL,
                used_chips_json TEXT NOT NULL DEFAULT '[]',
                calc_version INTEGER NOT NULL DEFAULT 1,
                cached_at DATETIME NOT NULL,
                expires_at DATETIME NOT NULL,
                PRIMARY KEY (id),
                FOREIGN KEY(season_id) REFERENCES seasons (id)
            )
            """
        )
    )
    conn.execute(
        text(
            f"""
            INSERT INTO entry_squad_cache__new (
                id,
                season_id,
                session_key,
                entry_id,
                entry_name,
                gameweek,
                squad_json,
                used_chips_json,
                calc_version,
                cached_at,
                expires_at
            )
            SELECT
                id,
                season_id,
                session_key,
                entry_id,
                entry_name,
                gameweek,
                squad_json,
                used_chips_json,
                calc_version,
                cached_at,
                expires_at
            FROM (
                SELECT
                    id,
                    {season_id_expr} AS season_id,
                    {session_key_expr} AS session_key,
                    entry_id,
                    {entry_name_expr} AS entry_name,
                    gameweek,
                    squad_json,
                    {used_chips_expr} AS used_chips_json,
                    {calc_version_expr} AS calc_version,
                    {cached_at_expr} AS cached_at,
                    {expires_at_expr} AS expires_at,
                    ROW_NUMBER() OVER (
                        PARTITION BY {session_key_expr}, entry_id
                        ORDER BY {order_ts_expr} DESC, id DESC
                    ) AS _rn
                FROM entry_squad_cache
                WHERE entry_id IS NOT NULL AND squad_json IS NOT NULL
            )
            WHERE _rn = 1
            """
        )
    )
    conn.execute(text("DROP TABLE entry_squad_cache"))
    conn.execute(text("ALTER TABLE entry_squad_cache__new RENAME TO entry_squad_cache"))
    conn.execute(
        text("CREATE INDEX ix_entry_squad_cache_season_id ON entry_squad_cache (season_id)")
    )
    conn.execute(
        text("CREATE INDEX ix_entry_squad_cache_session_key ON entry_squad_cache (session_key)")
    )
    conn.execute(
        text("CREATE INDEX ix_entry_squad_cache_entry_id ON entry_squad_cache (entry_id)")
    )
    conn.execute(
        text("CREATE INDEX ix_entry_squad_cache_cached_at ON entry_squad_cache (cached_at)")
    )
    conn.execute(
        text("CREATE INDEX ix_entry_squad_cache_expires_at ON entry_squad_cache (expires_at)")
    )
    conn.execute(
        text(
            "CREATE UNIQUE INDEX uq_entry_cache_session_entry ON entry_squad_cache (session_key, entry_id)"
        )
    )


def init_db(target_engine: Engine | None = None) -> None:
    """Create database tables if they do not exist and apply idempotent column/index migrations."""
    from app.db import models  # noqa: F401

    eng = target_engine or engine
    Base.metadata.create_all(bind=eng)
    if eng.dialect.name == "sqlite":
        with eng.begin() as conn:
            for table in ("teams", "players", "fixtures"):
                cols = {row[1] for row in conn.execute(text(f"PRAGMA table_info({table})")).fetchall()}
                if table in ("teams", "players") and "code" not in cols:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN code INTEGER"))
                if table == "teams":
                    if "position" not in cols:
                        conn.execute(text("ALTER TABLE teams ADD COLUMN position INTEGER"))
                elif table == "fixtures":
                    if "home_score" not in cols:
                        conn.execute(text("ALTER TABLE fixtures ADD COLUMN home_score INTEGER"))
                    if "away_score" not in cols:
                        conn.execute(text("ALTER TABLE fixtures ADD COLUMN away_score INTEGER"))
                elif table == "players":
                    if "cost_change_start" not in cols:
                        conn.execute(text("ALTER TABLE players ADD COLUMN cost_change_start INTEGER"))
                    if "yellow_cards" not in cols:
                        conn.execute(text("ALTER TABLE players ADD COLUMN yellow_cards INTEGER NOT NULL DEFAULT 0"))
                    if "red_cards" not in cols:
                        conn.execute(text("ALTER TABLE players ADD COLUMN red_cards INTEGER NOT NULL DEFAULT 0"))
                    if "xg" not in cols:
                        conn.execute(text("ALTER TABLE players ADD COLUMN xg REAL"))
                    if "xa" not in cols:
                        conn.execute(text("ALTER TABLE players ADD COLUMN xa REAL"))
                    if "xgc" not in cols:
                        conn.execute(text("ALTER TABLE players ADD COLUMN xgc REAL"))
                    if "penalties_order" not in cols:
                        conn.execute(text("ALTER TABLE players ADD COLUMN penalties_order INTEGER"))
                    if "set_piece_order" not in cols:
                        conn.execute(text("ALTER TABLE players ADD COLUMN set_piece_order INTEGER"))
            _migrate_entry_squad_cache(conn)


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a database session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
