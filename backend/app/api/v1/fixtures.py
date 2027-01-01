from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.config import settings
from app.db.models import DataSnapshot, Fixture, Gameweek, Season, Team
from app.db.session import get_db
from app.schemas.fixtures import FixtureOut, FixturesResponse, GameweekOut

router = APIRouter()


def _as_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


@router.get("/fixtures", response_model=FixturesResponse)
def list_fixtures(
    start_gw: Optional[int] = Query(default=None, ge=1, le=38),
    end_gw: Optional[int] = Query(default=None, ge=1, le=38),
    horizon: Optional[int] = Query(default=None, ge=1, le=38),
    db: Session = Depends(get_db),
) -> FixturesResponse:
    """List fixtures across a gameweek range or full-season horizon."""
    season = db.scalar(select(Season).where(Season.name == settings.season_name))
    team_stmt = select(Team)
    gw_stmt = select(Gameweek)
    fix_stmt = select(Fixture)
    if season is not None:
        team_stmt = team_stmt.where(Team.season_id == season.id)
        gw_stmt = gw_stmt.where(Gameweek.season_id == season.id)
        fix_stmt = fix_stmt.where(Fixture.season_id == season.id)

    teams = {t.id: t.short_name for t in db.scalars(team_stmt).all()}
    gws = {g.id: g.number for g in db.scalars(gw_stmt).all()}

    if season is None:
        gameweeks_out: list[GameweekOut] = []
    else:
        gw_rows = db.scalars(
            select(Gameweek)
            .where(
                Gameweek.season_id == season.id,
                Gameweek.number >= 1,
                Gameweek.number <= settings.total_gameweeks,
            )
            .order_by(Gameweek.number.asc())
        ).all()
        gameweeks_out = [
            GameweekOut(
                number=gw.number,
                name=gw.name,
                deadline_at=_as_utc(gw.deadline_at),
                status=gw.status,
                is_current=gw.is_current,
                is_next=gw.is_next,
                finished=gw.finished,
            )
            for gw in gw_rows
        ]

    effective_start = start_gw
    if effective_start is None:
        nxt_stmt = select(Gameweek).where(Gameweek.is_next.is_(True))
        if season is not None:
            nxt_stmt = nxt_stmt.where(Gameweek.season_id == season.id)
        nxt = db.scalar(nxt_stmt)
        effective_start = nxt.number if nxt else 1

    effective_end = end_gw
    if effective_end is None:
        if horizon is not None:
            effective_end = min(settings.total_gameweeks, effective_start + horizon - 1)
        else:
            effective_end = settings.total_gameweeks

    rows = db.scalars(fix_stmt.order_by(Fixture.kickoff_at, Fixture.fpl_id)).all()
    filtered: list[FixtureOut] = []
    for f in rows:
        gw_num = gws.get(f.gameweek_id) if f.gameweek_id is not None else None
        if gw_num is not None and (gw_num < effective_start or gw_num > effective_end):
            continue
        filtered.append(
            FixtureOut(
                id=f.id,
                fpl_id=f.fpl_id,
                gameweek=gw_num,
                home_team_id=f.home_team_id,
                home_team_short=teams.get(f.home_team_id, "UNK"),
                away_team_id=f.away_team_id,
                away_team_short=teams.get(f.away_team_id, "UNK"),
                kickoff_at=f.kickoff_at,
                home_difficulty=f.home_difficulty,
                away_difficulty=f.away_difficulty,
                finished=f.finished,
            )
        )

    latest_ok = db.scalar(
        select(DataSnapshot)
        .where(DataSnapshot.status == "ok")
        .order_by(desc(DataSnapshot.fetched_at))
        .limit(1)
    )
    latest_any = db.scalar(select(DataSnapshot).order_by(desc(DataSnapshot.fetched_at)).limit(1))
    is_stale = latest_any is None or latest_any.status != "ok"

    return FixturesResponse(
        fixtures=filtered,
        gameweeks=gameweeks_out,
        start_gameweek=effective_start,
        end_gameweek=effective_end,
        data_as_of=_as_utc(latest_ok.fetched_at if latest_ok else None),
        is_stale=is_stale,
    )
