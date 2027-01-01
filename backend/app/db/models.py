from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text, TypeDecorator, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.session import Base


class UTCDateTime(TypeDecorator):
    """Store UTC datetimes consistently across SQLite (naive UTC) and TZ-aware SQL dialects."""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value: Optional[datetime], dialect) -> Optional[datetime]:
        if value is None:
            return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        else:
            value = value.astimezone(timezone.utc)
        return value.replace(tzinfo=None) if dialect.name == "sqlite" else value

    def process_result_value(self, value: Optional[datetime], dialect) -> Optional[datetime]:
        if value is None:
            return None
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)


class Season(Base):
    __tablename__ = "seasons"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    start_date: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    end_date: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    rules_version: Mapped[str] = mapped_column(String(32), default="v1", nullable=False)


class Gameweek(Base):
    __tablename__ = "gameweeks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), nullable=False, index=True)
    number: Mapped[int] = mapped_column(Integer, nullable=False)
    name: Mapped[str] = mapped_column(String(32), nullable=False)
    deadline_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime(), nullable=True)
    status: Mapped[str] = mapped_column(String(32), default="upcoming", nullable=False)
    is_current: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_next: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    finished: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    data_checked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (UniqueConstraint("season_id", "number", name="uq_gameweek_season_number"),)


class Team(Base):
    __tablename__ = "teams"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), nullable=False, index=True)
    fpl_id: Mapped[int] = mapped_column(Integer, nullable=False)
    code: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    short_name: Mapped[str] = mapped_column(String(8), nullable=False)
    strength_attack_home: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    strength_attack_away: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    strength_defence_home: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    strength_defence_away: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    position: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    players: Mapped[list["Player"]] = relationship(back_populates="team")

    __table_args__ = (UniqueConstraint("season_id", "fpl_id", name="uq_team_season_fpl_id"),)


class Player(Base):
    __tablename__ = "players"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), nullable=False, index=True)
    fpl_id: Mapped[int] = mapped_column(Integer, nullable=False)
    code: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    team_id: Mapped[int] = mapped_column(ForeignKey("teams.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    web_name: Mapped[str] = mapped_column(String(64), nullable=False)
    position: Mapped[str] = mapped_column(String(8), nullable=False, index=True)  # GKP, DEF, MID, FWD
    price: Mapped[int] = mapped_column(Integer, nullable=False)  # tenths of a million (65 = £6.5m)
    cost_change_start: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    availability: Mapped[str] = mapped_column(String(16), default="a", nullable=False)
    chance_of_playing_next_round: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    selected_by_percent: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    form: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    total_points: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    minutes: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    yellow_cards: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    red_cards: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    xg: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    xa: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    xgc: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    penalties_order: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    set_piece_order: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    team: Mapped["Team"] = relationship(back_populates="players")

    __table_args__ = (UniqueConstraint("season_id", "fpl_id", name="uq_player_season_fpl_id"),)


class PlayerGameweekStat(Base):
    __tablename__ = "player_gameweek_stats"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    player_id: Mapped[int] = mapped_column(ForeignKey("players.id"), nullable=False, index=True)
    gameweek_id: Mapped[int] = mapped_column(ForeignKey("gameweeks.id"), nullable=False, index=True)
    minutes: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    points: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    goals: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    assists: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    xg: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    xa: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    saves: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    clean_sheets: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    source_updated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (UniqueConstraint("player_id", "gameweek_id", name="uq_player_gw_stat"),)


class Fixture(Base):
    __tablename__ = "fixtures"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    season_id: Mapped[int] = mapped_column(ForeignKey("seasons.id"), nullable=False, index=True)
    fpl_id: Mapped[int] = mapped_column(Integer, nullable=False)
    gameweek_id: Mapped[Optional[int]] = mapped_column(ForeignKey("gameweeks.id"), nullable=True, index=True)
    home_team_id: Mapped[int] = mapped_column(ForeignKey("teams.id"), nullable=False)
    away_team_id: Mapped[int] = mapped_column(ForeignKey("teams.id"), nullable=False)
    kickoff_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    home_difficulty: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    away_difficulty: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    home_score: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    away_score: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    finished: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    __table_args__ = (UniqueConstraint("season_id", "fpl_id", name="uq_fixture_season_fpl_id"),)


class DataSnapshot(Base):
    __tablename__ = "data_snapshots"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    source: Mapped[str] = mapped_column(String(64), nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    season_id: Mapped[Optional[int]] = mapped_column(ForeignKey("seasons.id"), nullable=True)
    gameweek_id: Mapped[Optional[int]] = mapped_column(ForeignKey("gameweeks.id"), nullable=True)
    payload_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    parser_version: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)  # ok, error, stale
    error_message: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)


class EntrySquadCache(Base):
    __tablename__ = "entry_squad_cache"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    season_id: Mapped[Optional[int]] = mapped_column(ForeignKey("seasons.id"), nullable=True, index=True)
    session_key: Mapped[str] = mapped_column(String(64), default="default", nullable=False, index=True)
    entry_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    entry_name: Mapped[str] = mapped_column(String(128), nullable=False)
    gameweek: Mapped[int] = mapped_column(Integer, nullable=False)
    squad_json: Mapped[str] = mapped_column(Text, nullable=False)
    used_chips_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    calc_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    cached_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)

    __table_args__ = (UniqueConstraint("session_key", "entry_id", name="uq_entry_cache_session_entry"),)
