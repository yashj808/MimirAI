from collections import defaultdict
from datetime import datetime
from typing import Mapping, Optional

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.config import settings
from app.db.models import DataSnapshot, Fixture, Gameweek, Player, Season, Team
from app.schemas.plans import (
    GameweekPlanBreakdown,
    PlanEvaluateRequest,
    PlanEvaluateResponse,
    PlayerProjection,
    TransferMove,
)
from app.schemas.squad import SquadState
from app.services.explanation import summarize_plan_drivers
from app.services.projection import project_player_gameweek
from app.services.rules import DEFAULT_RULES, apply_transfers_for_gameweek, validate_squad


def load_planner_context(
    db: Session,
) -> tuple[dict[int, Player], dict[int, list[Fixture]], Optional[datetime], bool]:
    """Load players, fixtures grouped by GW number, and snapshot freshness."""
    season = db.scalar(select(Season).where(Season.name == settings.season_name))
    player_stmt = select(Player)
    gw_stmt = select(Gameweek)
    fix_stmt = select(Fixture)
    if season is not None:
        player_stmt = player_stmt.where(Player.season_id == season.id)
        gw_stmt = gw_stmt.where(Gameweek.season_id == season.id)
        fix_stmt = fix_stmt.where(Fixture.season_id == season.id)

    players_by_id = {p.id: p for p in db.scalars(player_stmt).all()}
    gw_num_by_id = {gw.id: gw.number for gw in db.scalars(gw_stmt).all()}
    fixtures_by_gw: dict[int, list[Fixture]] = defaultdict(list)
    for fix in db.scalars(fix_stmt).all():
        if fix.gameweek_id is not None and fix.gameweek_id in gw_num_by_id:
            fixtures_by_gw[gw_num_by_id[fix.gameweek_id]].append(fix)

    latest_ok = db.scalar(
        select(DataSnapshot)
        .where(DataSnapshot.status == "ok")
        .order_by(desc(DataSnapshot.fetched_at))
        .limit(1)
    )
    latest_any = db.scalar(select(DataSnapshot).order_by(desc(DataSnapshot.fetched_at)).limit(1))
    is_stale = latest_any is None or latest_any.status != "ok"
    data_as_of = latest_ok.fetched_at if latest_ok else None
    return players_by_id, fixtures_by_gw, data_as_of, is_stale


def load_teams_by_id(db: Session) -> dict[int, Team]:
    """Load teams keyed by ID, scoped to active Season when present."""
    season = db.scalar(select(Season).where(Season.name == settings.season_name))
    team_stmt = select(Team)
    if season is not None:
        team_stmt = team_stmt.where(Team.season_id == season.id)
    return {t.id: t for t in db.scalars(team_stmt).all()}


def score_squad_gameweek(
    squad: SquadState,
    gameweek: int,
    players_by_id: Mapping[int, Player],
    gw_fixtures: list[Fixture],
    transfers: list[TransferMove],
    ft_used: int,
    hit_cost: int,
    data_as_of: Optional[datetime],
    active_chip: Optional[str] = None,
    teams_by_id: Optional[Mapping[int, Team]] = None,
) -> GameweekPlanBreakdown:
    gw_has_any = len(gw_fixtures) > 0
    fixtures_by_team: dict[int, list[Fixture]] = defaultdict(list)
    for fix in gw_fixtures:
        fixtures_by_team[fix.home_team_id].append(fix)
        fixtures_by_team[fix.away_team_id].append(fix)

    projections: list[PlayerProjection] = []
    proj_by_pid: dict[int, PlayerProjection] = {}
    for pick in squad.picks:
        player = players_by_id[pick.player_id]
        proj = project_player_gameweek(
            player=player,
            gameweek=gameweek,
            team_fixtures=fixtures_by_team.get(player.team_id, []),
            gw_has_any_fixtures=gw_has_any,
            data_as_of=data_as_of,
            teams_by_id=teams_by_id,
        )
        projections.append(proj)
        proj_by_pid[pick.player_id] = proj

    xi_picks = [p for p in squad.picks if p.position_in_squad <= DEFAULT_RULES.starting_xi_size]
    bench_picks = [p for p in squad.picks if p.position_in_squad > DEFAULT_RULES.starting_xi_size]

    captain_pick = next(p for p in xi_picks if p.is_captain)
    vice_pick = next(p for p in xi_picks if p.is_vice_captain)

    xi_xp = sum(proj_by_pid[p.player_id].expected_points for p in xi_picks)
    # Captain multiplier (2x normally -> +1x extra; 3x with Triple Captain -> +2x extra)
    cap_extra = 2.0 if active_chip == "triple_captain" else 1.0
    xi_xp += proj_by_pid[captain_pick.player_id].expected_points * cap_extra
    bench_xp = sum(proj_by_pid[p.player_id].expected_points for p in bench_picks)

    xi_xp = round(xi_xp, 2)
    bench_xp = round(bench_xp, 2)
    gross = xi_xp + (bench_xp if active_chip == "bench_boost" else 0.0)
    net_xp = round(gross - hit_cost, 2)

    return GameweekPlanBreakdown(
        gameweek=gameweek,
        starting_xi_ids=[p.player_id for p in xi_picks],
        bench_ids=[p.player_id for p in bench_picks],
        captain_id=captain_pick.player_id,
        vice_captain_id=vice_pick.player_id,
        starting_xi_expected_points=xi_xp,
        bench_expected_points=bench_xp,
        transfers=transfers,
        free_transfers_used=ft_used,
        hit_cost=hit_cost,
        net_expected_points=net_xp,
        player_projections=projections,
    )


def simulate_plan(
    initial_squad: SquadState,
    start_gw: int,
    end_gw: int,
    transfers: list[TransferMove],
    players_by_id: Mapping[int, Player],
    fixtures_by_gw: Mapping[int, list[Fixture]],
    data_as_of: Optional[datetime],
    chips: Optional[Mapping[int, str]] = None,
    teams_by_id: Optional[Mapping[int, Team]] = None,
) -> tuple[bool, list[str], SquadState, int, list[GameweekPlanBreakdown]]:
    reasons = validate_squad(initial_squad.picks, players_by_id, DEFAULT_RULES)
    if reasons:
        return False, reasons, initial_squad, 0, []

    transfers_by_gw: dict[int, list[TransferMove]] = defaultdict(list)
    for move in transfers:
        if move.gameweek < start_gw or move.gameweek > end_gw:
            return (
                False,
                [f"Transfer in GW{move.gameweek} is outside horizon GW{start_gw}-GW{end_gw}."],
                initial_squad,
                0,
                [],
            )
        transfers_by_gw[move.gameweek].append(move)

    current_squad = initial_squad.model_copy(deep=True)
    total_hits = 0
    breakdowns: list[GameweekPlanBreakdown] = []

    for gw in range(start_gw, end_gw + 1):
        gw_moves = transfers_by_gw.get(gw, [])
        active_chip = chips.get(gw) if chips else None
        pre_fh_squad = current_squad.model_copy(deep=True) if active_chip == "free_hit" else None

        current_squad, ft_used, hit_cost, gw_reasons = apply_transfers_for_gameweek(
            current_squad, gw_moves, players_by_id, DEFAULT_RULES, active_chip=active_chip
        )
        if gw_reasons:
            return False, gw_reasons, current_squad, total_hits, []

        total_hits += hit_cost
        bd = score_squad_gameweek(
            squad=current_squad,
            gameweek=gw,
            players_by_id=players_by_id,
            gw_fixtures=fixtures_by_gw.get(gw, []),
            transfers=gw_moves,
            ft_used=ft_used,
            hit_cost=hit_cost,
            data_as_of=data_as_of,
            active_chip=active_chip,
            teams_by_id=teams_by_id,
        )
        breakdowns.append(bd)

        if pre_fh_squad is not None:
            pre_fh_squad.free_transfers = current_squad.free_transfers
            current_squad = pre_fh_squad

    return True, [], current_squad, total_hits, breakdowns


def evaluate_transfer_plan(db: Session, request: PlanEvaluateRequest) -> PlanEvaluateResponse:
    if request.end_gameweek < request.start_gameweek:
        return PlanEvaluateResponse(
            is_legal=False,
            rejection_reasons=["end_gameweek must be >= start_gameweek."],
            remaining_bank=request.squad.bank,
            total_hit_cost=0,
            baseline_expected_points=0.0,
            proposed_expected_points=0.0,
            net_expected_gain=0.0,
        )

    players_by_id, fixtures_by_gw, data_as_of, is_stale = load_planner_context(db)
    teams_by_id = load_teams_by_id(db)

    base_ok, base_reasons, _, _, base_bds = simulate_plan(
        request.squad,
        request.start_gameweek,
        request.end_gameweek,
        [],
        players_by_id,
        fixtures_by_gw,
        data_as_of,
        teams_by_id=teams_by_id,
    )
    if not base_ok:
        return PlanEvaluateResponse(
            is_legal=False,
            rejection_reasons=base_reasons,
            remaining_bank=request.squad.bank,
            total_hit_cost=0,
            baseline_expected_points=0.0,
            proposed_expected_points=0.0,
            net_expected_gain=0.0,
            data_as_of=data_as_of,
            is_stale=is_stale,
        )

    prop_ok, prop_reasons, final_squad, total_hits, prop_bds = simulate_plan(
        request.squad,
        request.start_gameweek,
        request.end_gameweek,
        request.transfers,
        players_by_id,
        fixtures_by_gw,
        data_as_of,
        chips=request.chips,
        teams_by_id=teams_by_id,
    )
    if not prop_ok:
        return PlanEvaluateResponse(
            is_legal=False,
            rejection_reasons=prop_reasons,
            remaining_bank=request.squad.bank,
            total_hit_cost=0,
            baseline_expected_points=round(sum(g.net_expected_points for g in base_bds), 2),
            proposed_expected_points=0.0,
            net_expected_gain=0.0,
            data_as_of=data_as_of,
            is_stale=is_stale,
        )

    base_total = round(sum(g.net_expected_points for g in base_bds), 2)
    prop_total = round(sum(g.net_expected_points for g in prop_bds), 2)
    assumptions = summarize_plan_drivers(base_bds, prop_bds, total_hits)
    assumptions.append("Starting XI uses slots 1-11 with 2x captain multiplier; bench points excluded from XI total.")

    return PlanEvaluateResponse(
        is_legal=True,
        rejection_reasons=[],
        remaining_bank=final_squad.bank,
        total_hit_cost=total_hits,
        baseline_expected_points=base_total,
        proposed_expected_points=prop_total,
        net_expected_gain=round(prop_total - base_total, 2),
        gameweek_breakdown=prop_bds,
        assumptions=assumptions,
        data_as_of=data_as_of,
        is_stale=is_stale,
    )
