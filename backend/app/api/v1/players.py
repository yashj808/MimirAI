from datetime import datetime, timedelta, timezone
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
from app.services.projection import build_matchup_context, project_player_gameweek
from app.services.refresh import ingest_player_history
from app.services.rules import evaluate_yellow_card_risk

router = APIRouter()
_SQLITE_MAX_INT = 9_223_372_036_854_775_807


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
            yellow_cards=p.yellow_cards,
            red_cards=p.red_cards,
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
    if player_id <= 0 or player_id > _SQLITE_MAX_INT:
        raise HTTPException(status_code=404, detail=f"Player {player_id} not found.")
    season = db.scalar(select(Season).where(Season.name == settings.season_name))
    player_stmt = select(Player).options(joinedload(Player.team)).where(Player.id == player_id)
    if season is not None:
        player_stmt = player_stmt.where(Player.season_id == season.id)
    player = db.scalar(player_stmt)
    if player is None:
        raise HTTPException(status_code=404, detail=f"Player {player_id} not found.")

    gw_stmt = select(Gameweek)
    if season is not None:
        gw_stmt = gw_stmt.where(Gameweek.season_id == season.id)
    gw_by_id = {gw.id: gw for gw in db.scalars(gw_stmt).all()}

    stats = db.scalars(
        select(PlayerGameweekStat).where(PlayerGameweekStat.player_id == player.id)
    ).all()

    latest_played_gw = max(
        (gw.number for gw in gw_by_id.values() if gw.finished or gw.is_current),
        default=0,
    )
    max_cached_gw = max(
        (gw_by_id[s.gameweek_id].number for s in stats if s.gameweek_id in gw_by_id),
        default=0,
    )
    has_live_gw = any(gw.is_current and not gw.finished for gw in gw_by_id.values())
    latest_stat_updated = max(
        (s.source_updated_at for s in stats if s.source_updated_at is not None),
        default=None,
    )
    now = datetime.now(timezone.utc)
    if latest_stat_updated is not None and latest_stat_updated.tzinfo is None:
        latest_stat_updated = latest_stat_updated.replace(tzinfo=timezone.utc)
    live_cache_expired = has_live_gw and (
        latest_stat_updated is None
        or (now - latest_stat_updated) >= timedelta(minutes=settings.refresh_interval_minutes)
    )
    needs_history_refresh = (
        refresh or not stats or (latest_played_gw > max_cached_gw) or live_cache_expired
    )

    is_stale = False
    if needs_history_refresh:
        try:
            await ingest_player_history(db, player, client=fpl_client)
            stats = db.scalars(
                select(PlayerGameweekStat).where(PlayerGameweekStat.player_id == player.id)
            ).all()
        except (FPLNotFoundError, FPLAdapterError):
            is_stale = True

    team_stmt = select(Team)
    if season is not None:
        team_stmt = team_stmt.where(Team.season_id == season.id)
    teams_by_id = {t.id: t for t in db.scalars(team_stmt).all()}

    sorted_stats = sorted(
        (s for s in stats if s.gameweek_id in gw_by_id),
        key=lambda s: gw_by_id[s.gameweek_id].number,
    )
    recent_stats = sorted_stats[-5:]
    recent_gw_ids = [s.gameweek_id for s in recent_stats]
    recent_fixtures_by_gw: dict[int, list[Fixture]] = {}
    if recent_gw_ids:
        recent_fix_stmt = select(Fixture).where(
            Fixture.gameweek_id.in_(recent_gw_ids),
            (Fixture.home_team_id == player.team_id) | (Fixture.away_team_id == player.team_id),
        )
        if season is not None:
            recent_fix_stmt = recent_fix_stmt.where(Fixture.season_id == season.id)
        for fix in db.scalars(recent_fix_stmt).all():
            if fix.gameweek_id is not None:
                recent_fixtures_by_gw.setdefault(fix.gameweek_id, []).append(fix)

    rows: list[PlayerHistoryRow] = []
    recent_stat_ids = {id(s) for s in recent_stats}
    for s in sorted_stats:
        gw = gw_by_id[s.gameweek_id]
        opp_short: Optional[str] = None
        is_home: Optional[bool] = None
        if id(s) in recent_stat_ids:
            gw_fixtures = recent_fixtures_by_gw.get(s.gameweek_id, [])
            if len(gw_fixtures) == 1:
                fix = gw_fixtures[0]
                is_home = fix.home_team_id == player.team_id
                opp_id = fix.away_team_id if is_home else fix.home_team_id
                opp_team = teams_by_id.get(opp_id)
                opp_short = opp_team.short_name if opp_team else None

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
                opponent_short=opp_short,
                is_home=is_home,
            )
        )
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

    latest_ok = db.scalar(
        select(DataSnapshot)
        .where(DataSnapshot.status == "ok")
        .order_by(desc(DataSnapshot.fetched_at))
        .limit(1)
    )
    latest_any = db.scalar(select(DataSnapshot).order_by(desc(DataSnapshot.fetched_at)).limit(1))
    snapshot_stale = latest_any is None or latest_any.status != "ok"
    is_stale = is_stale or snapshot_stale

    matchup = None
    projection = None
    target_gw_obj = next((g for g in gw_by_id.values() if g.number == target_gw), None)
    if target_gw_obj is not None:
        gw_any_stmt = select(Fixture.id).where(Fixture.gameweek_id == target_gw_obj.id)
        if season is not None:
            gw_any_stmt = gw_any_stmt.where(Fixture.season_id == season.id)
        gw_has_any = db.scalar(gw_any_stmt.limit(1)) is not None

        fix_stmt = select(Fixture).where(
            Fixture.gameweek_id == target_gw_obj.id,
            (Fixture.home_team_id == player.team_id) | (Fixture.away_team_id == player.team_id),
        )
        if season is not None:
            fix_stmt = fix_stmt.where(Fixture.season_id == season.id)
        team_fixtures = sorted(
            db.scalars(fix_stmt).all(),
            key=lambda f: (f.kickoff_at is None, f.kickoff_at, f.fpl_id),
        )

        if team_fixtures:
            primary_fixture = team_fixtures[0]
            opp_id = (
                primary_fixture.away_team_id
                if primary_fixture.home_team_id == player.team_id
                else primary_fixture.home_team_id
            )

            season_fix_stmt = select(Fixture).where(Fixture.finished.is_(True))
            if season is not None:
                season_fix_stmt = season_fix_stmt.where(Fixture.season_id == season.id)
            season_fixtures = list(db.scalars(season_fix_stmt).all())

            team_players_stmt = select(Player).where(Player.team_id.in_([player.team_id, opp_id]))
            if season is not None:
                team_players_stmt = team_players_stmt.where(Player.season_id == season.id)
            team_players_by_team_id: dict[int, list[Player]] = {}
            for tp in db.scalars(team_players_stmt).all():
                team_players_by_team_id.setdefault(tp.team_id, []).append(tp)

            matchup = build_matchup_context(
                player=player,
                fixture=primary_fixture,
                gameweek=target_gw,
                teams_by_id=teams_by_id,
                season_fixtures=season_fixtures,
                recent_stats=sorted_stats,
                gw_by_id=gw_by_id,
                team_players_by_team_id=team_players_by_team_id,
                extra_fixtures=team_fixtures[1:],
            )

        projection = project_player_gameweek(
            player=player,
            gameweek=target_gw,
            team_fixtures=team_fixtures,
            gw_has_any_fixtures=gw_has_any,
            data_as_of=latest_ok.fetched_at if latest_ok else None,
            recent_stats=sorted_stats,
            teams_by_id=teams_by_id,
        )

    upcoming_fixture_projections: dict[int, float] = {}
    upcoming_gw_ids = [
        gw.id for gw in gw_by_id.values() if gw.number >= target_gw
    ]
    if upcoming_gw_ids:
        upcoming_fix_stmt = select(Fixture).where(
            Fixture.gameweek_id.in_(upcoming_gw_ids),
            (Fixture.home_team_id == player.team_id) | (Fixture.away_team_id == player.team_id),
        )
        if season is not None:
            upcoming_fix_stmt = upcoming_fix_stmt.where(Fixture.season_id == season.id)
        for fix in db.scalars(upcoming_fix_stmt).all():
            if fix.gameweek_id is None or fix.gameweek_id not in gw_by_id:
                continue
            fix_gw_num = gw_by_id[fix.gameweek_id].number
            fix_proj = project_player_gameweek(
                player=player,
                gameweek=fix_gw_num,
                team_fixtures=[fix],
                gw_has_any_fixtures=True,
                data_as_of=latest_ok.fetched_at if latest_ok else None,
                recent_stats=sorted_stats,
                teams_by_id=teams_by_id,
            )
            upcoming_fixture_projections[fix.id] = fix_proj.expected_points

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
        yellow_cards=player.yellow_cards,
        red_cards=player.red_cards,
    )
    discipline_risk = evaluate_yellow_card_risk(
        player.yellow_cards, target_gw, player.red_cards
    )
    return PlayerInsightsResponse(
        player=player_out,
        recent_history=recent_rows,
        xg_per_90=xg_per_90,
        xa_per_90=xa_per_90,
        avg_minutes_recent=avg_mins,
        matchup_context=matchup,
        discipline_risk=discipline_risk,
        projection=projection,
        upcoming_fixture_projections=upcoming_fixture_projections,
        data_as_of=latest_ok.fetched_at if latest_ok else None,
        is_stale=is_stale,
    )
