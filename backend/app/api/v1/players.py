from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import desc, select
from sqlalchemy.orm import Session, joinedload

from app.adapters.fpl_client import FPLAdapterError, FPLClient, FPLNotFoundError
from app.config import settings
from app.db.models import DataSnapshot, Fixture, Gameweek, Player, PlayerGameweekStat, Season, Team
from app.db.session import get_db
from app.schemas.players import (
    PlayerHistoryRow,
    PlayerInsightsResponse,
    PlayerOut,
    PlayersResponse,
    Position,
)
from app.services.projection import build_matchup_context
from app.services.refresh import ingest_player_history

router = APIRouter()


def get_players_fpl_client() -> FPLClient:
    return FPLClient()


@router.get("/players", response_model=PlayersResponse)
def list_players(
    position: Optional[Position] = Query(default=None),
    team: Optional[str] = Query(default=None, description="Team short name, e.g. ARS"),
    search: Optional[str] = Query(default=None, max_length=64),
    db: Session = Depends(get_db),
) -> PlayersResponse:
    """List normalized players with optional position, team, and search filters."""
    season = db.scalar(select(Season).where(Season.name == settings.season_name))
    stmt = select(Player).options(joinedload(Player.team))
    if season is not None:
        stmt = stmt.where(Player.season_id == season.id)
    if position:
        stmt = stmt.where(Player.position == position)
    if search:
        pattern = f"%{search.strip()}%"
        stmt = stmt.where((Player.name.ilike(pattern)) | (Player.web_name.ilike(pattern)))

    rows = db.scalars(stmt.order_by(desc(Player.total_points), Player.web_name)).all()
    if team:
        team_upper = team.strip().upper()
        rows = [p for p in rows if p.team and p.team.short_name.upper() == team_upper]

    latest_ok = db.scalar(
        select(DataSnapshot)
        .where(DataSnapshot.status == "ok")
        .order_by(desc(DataSnapshot.fetched_at))
        .limit(1)
    )
    latest_any = db.scalar(select(DataSnapshot).order_by(desc(DataSnapshot.fetched_at)).limit(1))
    is_stale = latest_any is None or latest_any.status != "ok"

    players = [
        PlayerOut(
            id=p.id,
            fpl_id=p.fpl_id,
            team_id=p.team_id,
            team_short_name=p.team.short_name if p.team else "UNK",
            team_code=p.team.code if p.team else None,
            photo_code=p.code,
            name=p.name,
            web_name=p.web_name,
            position=p.position,  # type: ignore[arg-type]
            price=p.price,
            availability=p.availability,
            chance_of_playing_next_round=p.chance_of_playing_next_round,
            selected_by_percent=p.selected_by_percent,
            form=p.form,
            total_points=p.total_points,
            minutes=p.minutes,
        )
        for p in rows
    ]
    return PlayersResponse(
        players=players,
        count=len(players),
        data_as_of=latest_ok.fetched_at if latest_ok else None,
        is_stale=is_stale,
    )


@router.get("/players/{player_id}/insights", response_model=PlayerInsightsResponse)
async def get_player_insights(
    player_id: int,
    gameweek: Optional[int] = Query(default=None, ge=1, le=38),
    refresh: bool = Query(default=False),
    db: Session = Depends(get_db),
    fpl_client: FPLClient = Depends(get_players_fpl_client),
) -> PlayerInsightsResponse:
    """Return recent GW history (xG/xA/minutes) and matchup context for a player."""
    season = db.scalar(select(Season).where(Season.name == settings.season_name))
    player_stmt = select(Player).options(joinedload(Player.team)).where(Player.id == player_id)
    if season is not None:
        player_stmt = player_stmt.where(Player.season_id == season.id)
    player = db.scalar(player_stmt)
    if player is None:
        raise HTTPException(status_code=404, detail=f"Player {player_id} not found.")

    stats = db.scalars(
        select(PlayerGameweekStat).where(PlayerGameweekStat.player_id == player.id)
    ).all()

    is_stale = False
    if refresh or not stats:
        try:
            await ingest_player_history(db, player, client=fpl_client)
            stats = db.scalars(
                select(PlayerGameweekStat).where(PlayerGameweekStat.player_id == player.id)
            ).all()
        except (FPLNotFoundError, FPLAdapterError):
            is_stale = True

    gw_stmt = select(Gameweek)
    if season is not None:
        gw_stmt = gw_stmt.where(Gameweek.season_id == season.id)
    gw_by_id = {gw.id: gw for gw in db.scalars(gw_stmt).all()}
    rows: list[PlayerHistoryRow] = []
    for s in stats:
        gw = gw_by_id.get(s.gameweek_id)
        if gw is None:
            continue
        rows.append(
            PlayerHistoryRow(
                gameweek=gw.number,
                minutes=s.minutes,
                points=s.points,
                goals=s.goals,
                assists=s.assists,
                xg=s.xg,
                xa=s.xa,
                saves=s.saves,
                clean_sheets=s.clean_sheets,
            )
        )
    rows.sort(key=lambda r: r.gameweek)
    recent_rows = rows[-5:]

    total_mins = sum(r.minutes or 0 for r in rows)
    xg_vals = [r.xg for r in rows if r.xg is not None]
    xa_vals = [r.xa for r in rows if r.xa is not None]
    xg_per_90 = round((sum(xg_vals) * 90.0) / total_mins, 2) if total_mins > 0 and xg_vals else None
    xa_per_90 = round((sum(xa_vals) * 90.0) / total_mins, 2) if total_mins > 0 and xa_vals else None
    rec_mins = [r.minutes for r in recent_rows if r.minutes is not None]
    avg_mins = round(sum(rec_mins) / len(rec_mins), 1) if rec_mins else None

    target_gw = gameweek
    if target_gw is None:
        nxt_stmt = select(Gameweek).where(Gameweek.is_next.is_(True))
        if season is not None:
            nxt_stmt = nxt_stmt.where(Gameweek.season_id == season.id)
        nxt = db.scalar(nxt_stmt)
        target_gw = nxt.number if nxt else 1

    matchup = None
    target_gw_obj = next((g for g in gw_by_id.values() if g.number == target_gw), None)
    if target_gw_obj is not None:
        fix_stmt = select(Fixture).where(
            Fixture.gameweek_id == target_gw_obj.id,
            (Fixture.home_team_id == player.team_id) | (Fixture.away_team_id == player.team_id),
        )
        if season is not None:
            fix_stmt = fix_stmt.where(Fixture.season_id == season.id)
        fix = db.scalar(fix_stmt)
        if fix is not None:
            team_stmt = select(Team)
            if season is not None:
                team_stmt = team_stmt.where(Team.season_id == season.id)
            teams_by_id = {t.id: t for t in db.scalars(team_stmt).all()}
            matchup = build_matchup_context(player, fix, target_gw, teams_by_id)

    latest_ok = db.scalar(
        select(DataSnapshot)
        .where(DataSnapshot.status == "ok")
        .order_by(desc(DataSnapshot.fetched_at))
        .limit(1)
    )
    latest_any = db.scalar(select(DataSnapshot).order_by(desc(DataSnapshot.fetched_at)).limit(1))
    snapshot_stale = latest_any is None or latest_any.status != "ok"
    is_stale = is_stale or snapshot_stale
    player_out = PlayerOut(
        id=player.id,
        fpl_id=player.fpl_id,
        team_id=player.team_id,
        team_short_name=player.team.short_name if player.team else "UNK",
        team_code=player.team.code if player.team else None,
        photo_code=player.code,
        name=player.name,
        web_name=player.web_name,
        position=player.position,  # type: ignore[arg-type]
        price=player.price,
        availability=player.availability,
        chance_of_playing_next_round=player.chance_of_playing_next_round,
        selected_by_percent=player.selected_by_percent,
        form=player.form,
        total_points=player.total_points,
        minutes=player.minutes,
    )
    return PlayerInsightsResponse(
        player=player_out,
        recent_history=recent_rows,
        xg_per_90=xg_per_90,
        xa_per_90=xa_per_90,
        avg_minutes_recent=avg_mins,
        matchup_context=matchup,
        data_as_of=latest_ok.fetched_at if latest_ok else None,
        is_stale=is_stale,
    )
