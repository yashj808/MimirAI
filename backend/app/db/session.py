from collections.abc import Generator

from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import settings


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy ORM models."""


def _make_engine(database_url: str):
    connect_args = {"check_same_thread": False} if database_url.startswith("sqlite") else {}
    return create_engine(database_url, connect_args=connect_args, future=True)


engine = _make_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def init_db() -> None:
    """Create database tables if they do not exist and apply idempotent column migrations."""
    from app.db import models  # noqa: F401

    Base.metadata.create_all(bind=engine)
    if settings.database_url.startswith("sqlite"):
        with engine.begin() as conn:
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


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a database session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
