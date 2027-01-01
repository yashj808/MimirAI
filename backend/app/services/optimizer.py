from collections import defaultdict
from datetime import datetime
from typing import Mapping, Optional

from sqlalchemy.orm import Session

from app.db.models import Fixture, Player, Team
from app.schemas.plans import (
    CandidatePlan,
    GameweekPlanBreakdown,
    PlanOptimizeRequest,
    PlanOptimizeResponse,
    PlayerProjection,
    TransferMove,
)
from app.schemas.squad import SquadPick, SquadState
from app.services.evaluator import load_planner_context, load_teams_by_id
from app.services.explanation import summarize_plan_drivers
from app.services.projection import project_player_gameweek
from app.services.rules import (
    DEFAULT_RULES,
    apply_transfers_for_gameweek,
    get_pick_selling_price,
    validate_squad,
)


def _build_projection_cache(
    players_by_id: Mapping[int, Player],
    fixtures_by_gw: Mapping[int, list[Fixture]],
    start_gw: int,
    end_gw: int,
    data_as_of: Optional[datetime],
    teams_by_id: Optional[Mapping[int, Team]] = None,
) -> dict[int, dict[int, PlayerProjection]]:
    """Precompute per-player, per-GW projections once for the entire horizon."""
    cache: dict[int, dict[int, PlayerProjection]] = defaultdict(dict)
    for gw in range(start_gw, end_gw + 1):
        gw_fixtures = fixtures_by_gw.get(gw, [])
        gw_has_any = len(gw_fixtures) > 0
        fix_by_team: dict[int, list[Fixture]] = defaultdict(list)
        for fix in gw_fixtures:
            fix_by_team[fix.home_team_id].append(fix)
            fix_by_team[fix.away_team_id].append(fix)

        for pid, player in players_by_id.items():
            cache[pid][gw] = project_player_gameweek(
                player=player,
                gameweek=gw,
                team_fixtures=fix_by_team.get(player.team_id, []),
                gw_has_any_fixtures=gw_has_any,
                data_as_of=data_as_of,
                teams_by_id=teams_by_id,
            )
    return cache


def _select_best_xi_and_captain(
    picks: list[SquadPick],
    gw: int,
    players_by_id: Mapping[int, Player],
    proj_cache: Mapping[int, Mapping[int, PlayerProjection]],
    active_chip: Optional[str] = None,
) -> tuple[list[int], list[int], int, int, float, float, list[PlayerProjection]]:
    """Choose the highest-xP legal 11-player formation and captain for a given GW."""
    projs = [proj_cache[p.player_id][gw] for p in picks]
    proj_map = {pr.player_id: pr for pr in projs}

    by_pos: dict[str, list[SquadPick]] = {"GKP": [], "DEF": [], "MID": [], "FWD": []}
    for p in picks:
        by_pos[players_by_id[p.player_id].position].append(p)
    for pos_list in by_pos.values():
        pos_list.sort(key=lambda p: proj_map[p.player_id].expected_points, reverse=True)

    # Mandatory minimums: 1 GKP, 3 DEF, 2 MID, 1 FWD (= 7 players), plus top 4 outfielders
    xi_picks: list[SquadPick] = []
    xi_picks.append(by_pos["GKP"][0])
    xi_picks.extend(by_pos["DEF"][:3])
    xi_picks.extend(by_pos["MID"][:2])
    xi_picks.extend(by_pos["FWD"][:1])

    used_ids = {p.player_id for p in xi_picks}
    remaining_outfield = [
        p
        for pos in ("DEF", "MID", "FWD")
        for p in by_pos[pos]
        if p.player_id not in used_ids
    ]
    remaining_outfield.sort(key=lambda p: proj_map[p.player_id].expected_points, reverse=True)
    xi_picks.extend(remaining_outfield[:4])

    xi_ids_set = {p.player_id for p in xi_picks}
    bench_picks = [p for p in picks if p.player_id not in xi_ids_set]
    bench_picks.sort(key=lambda p: proj_map[p.player_id].expected_points, reverse=True)

    xi_sorted = sorted(xi_picks, key=lambda p: proj_map[p.player_id].expected_points, reverse=True)
    captain_id = xi_sorted[0].player_id
    vice_id = xi_sorted[1].player_id

    cap_extra = 2.0 if active_chip == "triple_captain" else 1.0
    xi_xp = sum(proj_map[p.player_id].expected_points for p in xi_picks) + (
        proj_map[captain_id].expected_points * cap_extra
    )
    bench_xp = sum(proj_map[p.player_id].expected_points for p in bench_picks)

    return (
        [p.player_id for p in xi_picks],
        [p.player_id for p in bench_picks],
        captain_id,
        vice_id,
        round(xi_xp, 2),
        round(bench_xp, 2),
        projs,
    )


def _score_candidate(
    initial_squad: SquadState,
    moves: list[TransferMove],
    start_gw: int,
    end_gw: int,
    players_by_id: Mapping[int, Player],
    proj_cache: Mapping[int, Mapping[int, PlayerProjection]],
    chips: Optional[Mapping[int, str]] = None,
) -> Optional[tuple[SquadState, int, float, float, list[GameweekPlanBreakdown]]]:
    current_squad = initial_squad.model_copy(deep=True)
    moves_by_gw: dict[int, list[TransferMove]] = defaultdict(list)
    for m in moves:
        moves_by_gw[m.gameweek].append(m)

    total_hits = 0
    gross_xp = 0.0
    breakdowns: list[GameweekPlanBreakdown] = []

    for gw in range(start_gw, end_gw + 1):
        gw_moves = moves_by_gw.get(gw, [])
        active_chip = chips.get(gw) if chips else None
        pre_fh_squad = current_squad.model_copy(deep=True) if active_chip == "free_hit" else None

        current_squad, ft_used, hit_cost, reasons = apply_transfers_for_gameweek(
            current_squad, gw_moves, players_by_id, DEFAULT_RULES, active_chip=active_chip
        )
        if reasons:
            return None

        total_hits += hit_cost
        xi_ids, bench_ids, cap_id, vice_id, xi_xp, bench_xp, projs = _select_best_xi_and_captain(
            current_squad.picks, gw, players_by_id, proj_cache, active_chip=active_chip
        )
        gw_gross = xi_xp + (bench_xp if active_chip == "bench_boost" else 0.0)
        gross_xp += gw_gross
        breakdowns.append(
            GameweekPlanBreakdown(
                gameweek=gw,
                starting_xi_ids=xi_ids,
                bench_ids=bench_ids,
                captain_id=cap_id,
                vice_captain_id=vice_id,
                starting_xi_expected_points=xi_xp,
                bench_expected_points=bench_xp,
                transfers=gw_moves,
                free_transfers_used=ft_used,
                hit_cost=hit_cost,
                net_expected_points=round(gw_gross - hit_cost, 2),
                player_projections=projs,
            )
        )

        if pre_fh_squad is not None:
            pre_fh_squad.free_transfers = current_squad.free_transfers
            current_squad = pre_fh_squad

    gross_xp = round(gross_xp, 2)
    net_xp = round(gross_xp - total_hits, 2)
    return current_squad, total_hits, gross_xp, net_xp, breakdowns


def optimize_transfer_plans(db: Session, request: PlanOptimizeRequest) -> PlanOptimizeResponse:
    if request.end_gameweek < request.start_gameweek:
        return PlanOptimizeResponse(
            plans=[],
            horizon_start_gw=request.start_gameweek,
            horizon_end_gw=request.end_gameweek,
            assumptions=["Invalid horizon: end_gameweek must be >= start_gameweek."],
        )

    players_by_id, fixtures_by_gw, data_as_of, _is_stale = load_planner_context(db)
    teams_by_id = load_teams_by_id(db)
    reasons = validate_squad(request.squad.picks, players_by_id, DEFAULT_RULES)
    if reasons:
        return PlanOptimizeResponse(
            plans=[],
            horizon_start_gw=request.start_gameweek,
            horizon_end_gw=request.end_gameweek,
            assumptions=reasons,
            data_as_of=data_as_of,
            is_stale=_is_stale,
        )

    proj_cache = _build_projection_cache(
        players_by_id,
        fixtures_by_gw,
        request.start_gameweek,
        request.end_gameweek,
        data_as_of,
        teams_by_id=teams_by_id,
    )

    # Hold (0 transfers) baseline
    hold_res = _score_candidate(
        request.squad,
        [],
        request.start_gameweek,
        request.end_gameweek,
        players_by_id,
        proj_cache,
        chips=request.chips,
    )
    assert hold_res is not None
    hold_squad, hold_hits, hold_gross, hold_net, hold_bds = hold_res

    candidates: list[tuple[str, list[TransferMove], SquadState, int, float, float, list[GameweekPlanBreakdown]]] = [
        ("Hold / Roll Free Transfer", [], hold_squad, hold_hits, hold_gross, hold_net, hold_bds)
    ]

    if request.max_transfers_first_gw >= 1:
        squad_ids = {p.player_id for p in request.squad.picks}
        locked_set = set(request.locked_player_ids)
        excluded_set = set(request.excluded_player_ids)

        # Rank replacement pool per position by total horizon xP
        horizon_xp: dict[int, float] = {
            pid: sum(proj_cache[pid][gw].expected_points for gw in range(request.start_gameweek, request.end_gameweek + 1))
            for pid in players_by_id
        }
        pool_by_pos: dict[str, list[Player]] = {"GKP": [], "DEF": [], "MID": [], "FWD": []}
        for pid, player in players_by_id.items():
            if pid not in squad_ids and pid not in excluded_set:
                pool_by_pos[player.position].append(player)
        for pos in pool_by_pos:
            pool_by_pos[pos].sort(key=lambda pl: horizon_xp[pl.id], reverse=True)
            pool_by_pos[pos] = pool_by_pos[pos][:12]

        removable_picks = [p for p in request.squad.picks if p.player_id not in locked_set]
        single_moves: list[tuple[float, TransferMove]] = []

        for out_pick in removable_picks:
            out_player = players_by_id[out_pick.player_id]
            sell_val = get_pick_selling_price(out_pick, out_player)
            max_price = request.squad.bank + sell_val
            for in_player in pool_by_pos[out_player.position]:
                if in_player.price > max_price:
                    continue
                move = TransferMove(
                    gameweek=request.start_gameweek,
                    out_player_id=out_player.id,
                    in_player_id=in_player.id,
                )
                scored = _score_candidate(
                    request.squad,
                    [move],
                    request.start_gameweek,
                    request.end_gameweek,
                    players_by_id,
                    proj_cache,
                    chips=request.chips,
                )
                if scored is None:
                    continue
                sq, hits, gross, net, bds = scored
                label = f"{out_player.web_name} -> {in_player.web_name}"
                candidates.append((label, [move], sq, hits, gross, net, bds))
                single_moves.append((net, move))

        if request.max_transfers_first_gw >= 2 and len(single_moves) >= 2:
            # Pair top-scoring single moves with distinct out/in players
            single_moves.sort(key=lambda item: item[0], reverse=True)
            top_singles = [m for _, m in single_moves[:10]]
            seen_pairs: set[frozenset[tuple[int, int]]] = set()
            for i in range(len(top_singles)):
                for j in range(i + 1, len(top_singles)):
                    m1, m2 = top_singles[i], top_singles[j]
                    if m1.out_player_id == m2.out_player_id or m1.in_player_id == m2.in_player_id:
                        continue
                    pair_key = frozenset({(m1.out_player_id, m1.in_player_id), (m2.out_player_id, m2.in_player_id)})
                    if pair_key in seen_pairs:
                        continue
                    seen_pairs.add(pair_key)
                    scored = _score_candidate(
                        request.squad,
                        [m1, m2],
                        request.start_gameweek,
                        request.end_gameweek,
                        players_by_id,
                        proj_cache,
                        chips=request.chips,
                    )
                    if scored is None:
                        continue
                    sq, hits, gross, net, bds = scored
                    p1_out = players_by_id[m1.out_player_id].web_name
                    p1_in = players_by_id[m1.in_player_id].web_name
                    p2_out = players_by_id[m2.out_player_id].web_name
                    p2_in = players_by_id[m2.in_player_id].web_name
                    label = f"{p1_out} -> {p1_in}, {p2_out} -> {p2_in}"
                    candidates.append((label, [m1, m2], sq, hits, gross, net, bds))

    candidates.sort(key=lambda c: c[5], reverse=True)
    top_candidates = candidates[: request.top_k]

    ranked_plans: list[CandidatePlan] = []
    for idx, (label, moves, sq, hits, gross, net, bds) in enumerate(top_candidates, start=1):
        ranked_plans.append(
            CandidatePlan(
                rank=idx,
                label=label,
                transfers=moves,
                remaining_bank=sq.bank,
                total_hit_cost=hits,
                gross_expected_points=gross,
                net_expected_points=net,
                net_gain_vs_hold=round(net - hold_net, 2),
                summary_drivers=summarize_plan_drivers(hold_bds, bds, hits),
                gameweek_breakdown=bds,
            )
        )

    return PlanOptimizeResponse(
        plans=ranked_plans,
        horizon_start_gw=request.start_gameweek,
        horizon_end_gw=request.end_gameweek,
        assumptions=[
            f"Evaluated across GW{request.start_gameweek}-GW{request.end_gameweek} (up to full season).",
            "Optimal legal Starting XI and 2x captain selected per gameweek.",
            "Transfer hits (-4 pts) deducted for transfers exceeding available free transfers.",
        ],
        data_as_of=data_as_of,
        is_stale=_is_stale,
    )
