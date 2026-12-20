from typing import Mapping, Optional

from sqlalchemy.orm import Session

from app.db.models import Player
from app.schemas.plans import (
    PlayerDeltaSummary,
    PlayerProjection,
    RiskProfile,
    TransferMove,
    TransferRecommendRequest,
    TransferRecommendResponse,
    WeeklyRecommendation,
)
from app.schemas.squad import SquadState
from app.services.evaluator import load_planner_context, load_teams_by_id
from app.services.optimizer import (
    _build_projection_cache,
    _score_candidate,
    _select_best_xi_and_captain,
)
from app.services.rules import (
    DEFAULT_RULES,
    apply_transfers_for_gameweek,
    get_pick_selling_price,
    validate_squad,
)

# Option value (in composite points) of banking a free transfer when below the 5-FT cap.
ROLL_OPTION_VALUE = 1.5


def estimate_effective_ownership(
    player: Player,
    gw_xp: float,
    max_gw_xp: float,
) -> Optional[float]:
    """
    Estimate Effective Ownership (EO%) from public overall ownership (`selected_by_percent`).
    Returns None when ownership is unknown (never coerces None to 0).
    Adds a transparent captaincy uplift for high-owned top-projected captaincy candidates.
    """
    if player.selected_by_percent is None:
        return None
    base = max(0.0, float(player.selected_by_percent))
    if max_gw_xp > 0 and gw_xp >= max_gw_xp * 0.85 and gw_xp >= 5.5 and base >= 10.0:
        cap_share = min(0.45, ((gw_xp / max_gw_xp) - 0.80) * 1.75)
        eo = min(185.0, base * (1.0 + max(0.0, cap_share)))
    else:
        eo = base
    return round(eo, 1)


def _eo_composite_bonus(
    out_eo: Optional[float],
    in_eo: Optional[float],
    risk_profile: RiskProfile,
    xp_gain: float,
) -> float:
    """Risk-adjusted EO% score contribution in composite xP-equivalent points."""
    if out_eo is None or in_eo is None:
        return 0.0
    delta_eo = in_eo - out_eo
    if risk_profile == "safe":
        # Reward covering high-EO template assets to protect rank
        return round(0.018 * delta_eo, 3)
    if risk_profile == "differential":
        # Reward lower-EO upside picks only when they also project positively
        if xp_gain > 0:
            return round(-0.014 * delta_eo, 3)
        return 0.0
    # balanced: modest template awareness without overriding raw xP
    return round(0.006 * delta_eo, 3)


def _stats_composite_bonus(
    out_player: Player,
    in_player: Player,
    out_proj: PlayerProjection,
    in_proj: PlayerProjection,
) -> float:
    """Form and availability/minutes adjustment so flagged or benched assets are prioritized out."""
    bonus = 0.0
    if out_player.availability in ("i", "s", "u") or out_proj.expected_minutes < 30:
        bonus += 1.2
    elif out_player.availability == "d" or out_proj.expected_minutes < 55:
        bonus += 0.5

    if in_player.availability in ("i", "s", "u"):
        bonus -= 3.0
    elif in_player.availability == "d":
        bonus -= 0.8

    if out_player.form is not None and in_player.form is not None:
        bonus += max(-0.8, min(0.8, (in_player.form - out_player.form) * 0.12))

    return round(bonus, 3)


def _describe_eo_signal(
    deltas: list[PlayerDeltaSummary],
    risk_profile: RiskProfile,
) -> str:
    if not deltas:
        return "No ownership shift (rolling free transfer preserves flexibility)."
    parts: list[str] = []
    for d in deltas:
        if d.out_eo_estimate is not None and d.in_eo_estimate is not None:
            diff = round(d.in_eo_estimate - d.out_eo_estimate, 1)
            if diff >= 10.0:
                tag = "Rank shield (higher est. EO%)"
            elif diff <= -10.0:
                tag = "Differential swing (lower est. EO%)"
            else:
                tag = "Neutral est. EO% shift"
            parts.append(
                f"{tag}: {d.in_web_name} ~{d.in_eo_estimate:.1f}% vs {d.out_web_name} ~{d.out_eo_estimate:.1f}%"
            )
        else:
            parts.append(f"Ownership data unavailable for {d.out_web_name} -> {d.in_web_name}")
    if risk_profile == "safe":
        prefix = "Safe profile"
    elif risk_profile == "differential":
        prefix = "Differential profile"
    else:
        prefix = "Balanced profile"
    return f"{prefix}: " + "; ".join(parts)


def _build_delta_summary(
    move: TransferMove,
    gw: int,
    end_gw: int,
    players_by_id: Mapping[int, Player],
    proj_cache: Mapping[int, Mapping[int, PlayerProjection]],
    max_gw_xp: float,
) -> PlayerDeltaSummary:
    out_p = players_by_id[move.out_player_id]
    in_p = players_by_id[move.in_player_id]
    out_h_xp = round(sum(proj_cache[out_p.id][g].expected_points for g in range(gw, end_gw + 1)), 2)
    in_h_xp = round(sum(proj_cache[in_p.id][g].expected_points for g in range(gw, end_gw + 1)), 2)
    out_eo = estimate_effective_ownership(out_p, proj_cache[out_p.id][gw].expected_points, max_gw_xp)
    in_eo = estimate_effective_ownership(in_p, proj_cache[in_p.id][gw].expected_points, max_gw_xp)

    drivers: list[str] = []
    xp_diff = round(in_h_xp - out_h_xp, 2)
    drivers.append(f"{xp_diff:+.2f} xP over GW{gw}-GW{end_gw} ({in_h_xp:.1f} vs {out_h_xp:.1f})")
    if in_p.form is not None and out_p.form is not None:
        drivers.append(f"Form {in_p.form:.1f} vs {out_p.form:.1f}")
    if out_p.availability in ("i", "s", "u", "d"):
        drivers.append(f"{out_p.web_name} availability flag ({out_p.availability})")
    in_gw_drivers = proj_cache[in_p.id][gw].drivers
    if in_gw_drivers:
        drivers.append(f"GW{gw}: {in_gw_drivers[0]}")

    return PlayerDeltaSummary(
        out_player_id=out_p.id,
        out_web_name=out_p.web_name,
        in_player_id=in_p.id,
        in_web_name=in_p.web_name,
        out_eo_estimate=out_eo,
        in_eo_estimate=in_eo,
        out_horizon_xp=out_h_xp,
        in_horizon_xp=in_h_xp,
        xp_gain_over_horizon=xp_diff,
        out_form=out_p.form,
        in_form=in_p.form,
        drivers=drivers,
    )


def recommend_transfers(
    db: Session,
    request: TransferRecommendRequest,
) -> TransferRecommendResponse:
    """
    AI Transfer Recommender:
    1. Decides whether to make a transfer or roll in `start_gameweek` using xP,
       estimated EO%, form/availability stats, hit costs, and FT rollover value.
    2. Simulates a sequential multi-GW roadmap (default 6 GWs, clamped to GW38)
       showing recommended moves or rolls week-by-week with projected point impact.
    """
    players_by_id, fixtures_by_gw, data_as_of, is_stale = load_planner_context(db)
    teams_by_id = load_teams_by_id(db)

    validation_errors = validate_squad(request.squad.picks, players_by_id, DEFAULT_RULES)
    if validation_errors:
        raise ValueError("; ".join(validation_errors))

    start_gw = request.start_gameweek
    end_gw = min(38, start_gw + request.horizon_gws - 1)
    locked_set = set(request.locked_player_ids)
    excluded_set = set(request.excluded_player_ids)

    proj_cache = _build_projection_cache(
        players_by_id,
        fixtures_by_gw,
        start_gw,
        end_gw,
        data_as_of,
        teams_by_id=teams_by_id,
    )

    # Pure Hold (0 transfers across the entire horizon) baseline
    hold_scored = _score_candidate(
        request.squad,
        [],
        start_gw,
        end_gw,
        players_by_id,
        proj_cache,
        chips=request.chips,
    )
    if hold_scored is None:
        raise ValueError("Unable to evaluate baseline hold squad across requested horizon.")
    _, _, _, hold_total_net, hold_breakdowns = hold_scored
    hold_xp_by_gw = {bd.gameweek: bd.net_expected_points for bd in hold_breakdowns}

    current_squad = request.squad.model_copy(deep=True)
    roadmap: list[WeeklyRecommendation] = []
    cumulative_net_gain = 0.0
    total_recommended_points = 0.0

    for gw in range(start_gw, end_gw + 1):
        active_chip = request.chips.get(gw)
        ft_before = current_squad.free_transfers
        max_gw_xp = max(
            (proj_cache[pid][gw].expected_points for pid in players_by_id),
            default=0.0,
        )

        # Baseline if we roll in this GW (from current_squad across gw..end_gw)
        roll_eval = _score_candidate(
            current_squad,
            [],
            gw,
            end_gw,
            players_by_id,
            proj_cache,
            chips=request.chips,
        )
        assert roll_eval is not None
        _, _, _, roll_rem_net, _ = roll_eval

        # Option value of rolling a free transfer when below the 5-FT cap
        can_bank_ft = ft_before < DEFAULT_RULES.max_free_transfers and active_chip not in (
            "wildcard",
            "free_hit",
        )
        roll_threshold = ROLL_OPTION_VALUE if can_bank_ft else 0.0

        # Build top candidate pool per position for remaining window gw..end_gw
        squad_ids = {p.player_id for p in current_squad.picks}
        rem_xp = {
            pid: sum(proj_cache[pid][g].expected_points for g in range(gw, end_gw + 1))
            for pid in players_by_id
        }
        pool_by_pos: dict[str, list[Player]] = {"GKP": [], "DEF": [], "MID": [], "FWD": []}
        for pid, pl in players_by_id.items():
            if pid not in squad_ids and pid not in excluded_set:
                pool_by_pos[pl.position].append(pl)
        for pos in pool_by_pos:
            pool_by_pos[pos].sort(key=lambda pl: rem_xp[pl.id], reverse=True)
            pool_by_pos[pos] = pool_by_pos[pos][:10]

        removable = [p for p in current_squad.picks if p.player_id not in locked_set]

        best_score = roll_threshold
        best_moves: list[TransferMove] = []
        best_net_rem_gain = 0.0
        best_eo_bonus = 0.0
        best_stats_bonus = 0.0
        single_candidates: list[tuple[float, TransferMove, float, float, float]] = []

        for out_pick in removable:
            out_p = players_by_id[out_pick.player_id]
            sell_val = get_pick_selling_price(out_pick, out_p)
            max_price = current_squad.bank + sell_val
            out_eo = estimate_effective_ownership(
                out_p, proj_cache[out_p.id][gw].expected_points, max_gw_xp
            )

            for in_p in pool_by_pos[out_p.position]:
                if in_p.price > max_price:
                    continue
                move = TransferMove(gameweek=gw, out_player_id=out_p.id, in_player_id=in_p.id)
                scored = _score_candidate(
                    current_squad,
                    [move],
                    gw,
                    end_gw,
                    players_by_id,
                    proj_cache,
                    chips=request.chips,
                )
                if scored is None:
                    continue
                _, _, _, cand_rem_net, _ = scored
                net_rem_gain = round(cand_rem_net - roll_rem_net, 2)
                in_eo = estimate_effective_ownership(
                    in_p, proj_cache[in_p.id][gw].expected_points, max_gw_xp
                )
                eo_bonus = _eo_composite_bonus(out_eo, in_eo, request.risk_profile, net_rem_gain)
                stats_bonus = _stats_composite_bonus(
                    out_p, in_p, proj_cache[out_p.id][gw], proj_cache[in_p.id][gw]
                )
                composite = round(net_rem_gain + eo_bonus + stats_bonus, 3)
                single_candidates.append((composite, move, net_rem_gain, eo_bonus, stats_bonus))

                if composite > best_score and net_rem_gain > 0:
                    best_score = composite
                    best_moves = [move]
                    best_net_rem_gain = net_rem_gain
                    best_eo_bonus = eo_bonus
                    best_stats_bonus = stats_bonus

        # On the immediate GW, also consider a 2-transfer move if manager has >= 2 FTs or wildcard/FH
        if gw == start_gw and (ft_before >= 2 or active_chip in ("wildcard", "free_hit")):
            single_candidates.sort(key=lambda item: item[0], reverse=True)
            top_singles = single_candidates[:6]
            for i in range(len(top_singles)):
                for j in range(i + 1, len(top_singles)):
                    _, m1, _, eo1, st1 = top_singles[i]
                    _, m2, _, eo2, st2 = top_singles[j]
                    if m1.out_player_id == m2.out_player_id or m1.in_player_id == m2.in_player_id:
                        continue
                    scored = _score_candidate(
                        current_squad,
                        [m1, m2],
                        gw,
                        end_gw,
                        players_by_id,
                        proj_cache,
                        chips=request.chips,
                    )
                    if scored is None:
                        continue
                    _, _, _, cand_rem_net, _ = scored
                    net_rem_gain = round(cand_rem_net - roll_rem_net, 2)
                    eo_bonus = round(eo1 + eo2, 3)
                    stats_bonus = round(st1 + st2, 3)
                    # Require meaningful extra gain over single move to spend 2 FTs
                    pair_threshold = best_score + (0.9 if can_bank_ft else 0.2)
                    composite = round(net_rem_gain + eo_bonus + stats_bonus, 3)
                    if composite > pair_threshold and net_rem_gain > best_net_rem_gain:
                        best_score = composite
                        best_moves = [m1, m2]
                        best_net_rem_gain = net_rem_gain
                        best_eo_bonus = eo_bonus
                        best_stats_bonus = stats_bonus

        # Apply the chosen action (transfer or roll) to advance squad state
        pre_fh_squad = current_squad.model_copy(deep=True) if active_chip == "free_hit" else None
        next_squad, _ft_used, hit_cost, apply_errors = apply_transfers_for_gameweek(
            current_squad, best_moves, players_by_id, DEFAULT_RULES, active_chip=active_chip
        )
        if apply_errors:
            # Fallback safely to rolling if anything unexpected occurred
            best_moves = []
            next_squad, _ft_used, hit_cost, _ = apply_transfers_for_gameweek(
                current_squad, [], players_by_id, DEFAULT_RULES, active_chip=active_chip
            )

        _, _, _, _, xi_xp, bench_xp, _ = _select_best_xi_and_captain(
            next_squad.picks, gw, players_by_id, proj_cache, active_chip=active_chip
        )
        gw_net_with_action = round(
            xi_xp + (bench_xp if active_chip == "bench_boost" else 0.0) - hit_cost, 2
        )
        gw_hold_net = hold_xp_by_gw[gw]
        net_gain_this_gw = round(gw_net_with_action - gw_hold_net, 2)
        cumulative_net_gain = round(cumulative_net_gain + net_gain_this_gw, 2)
        total_recommended_points = round(total_recommended_points + gw_net_with_action, 2)

        deltas = [
            _build_delta_summary(m, gw, end_gw, players_by_id, proj_cache, max_gw_xp)
            for m in best_moves
        ]
        eo_signal = _describe_eo_signal(deltas, request.risk_profile)

        reasoning: list[str] = []
        if best_moves:
            move_names = ", ".join(f"{d.out_web_name} -> {d.in_web_name}" for d in deltas)
            reasoning.append(
                f"Projected {best_net_rem_gain:+.2f} net xP over GW{gw}-GW{end_gw} via {move_names}."
            )
            if hit_cost > 0:
                reasoning.append(f"Includes -{hit_cost} pt transfer hit (still net-positive over horizon).")
            if abs(best_eo_bonus) >= 0.15:
                reasoning.append(
                    f"EO% profile adjustment ({request.risk_profile}): {best_eo_bonus:+.2f} composite pts."
                )
            if abs(best_stats_bonus) >= 0.25:
                reasoning.append(
                    f"Form & availability signal: {best_stats_bonus:+.2f} composite pts."
                )
        else:
            if single_candidates:
                top_single = max(single_candidates, key=lambda item: item[0])
                top_m = top_single[1]
                top_gain = top_single[2]
                out_name = players_by_id[top_m.out_player_id].web_name
                in_name = players_by_id[top_m.in_player_id].web_name
                reasoning.append(
                    f"Best single move ({out_name} -> {in_name}) projects only {top_gain:+.2f} net xP over GW{gw}-GW{end_gw}."
                )
            if can_bank_ft:
                reasoning.append(
                    f"Rolling banks an extra free transfer ({ft_before} -> {next_squad.free_transfers} FT) for stronger future flexibility."
                )
            else:
                reasoning.append("No legal transfer improves expected points over holding.")

        roadmap.append(
            WeeklyRecommendation(
                gameweek=gw,
                action="transfer" if best_moves else "roll",
                transfers=best_moves,
                player_deltas=deltas,
                free_transfers_before=ft_before,
                free_transfers_after=next_squad.free_transfers,
                hit_cost=hit_cost,
                expected_points_with_action=gw_net_with_action,
                expected_points_if_hold=gw_hold_net,
                net_gain_this_gw=net_gain_this_gw,
                cumulative_net_gain_vs_hold=cumulative_net_gain,
                eo_signal=eo_signal,
                reasoning=reasoning,
                remaining_bank=next_squad.bank,
            )
        )

        # Carry forward squad (revert Free Hit picks after GW)
        if pre_fh_squad is not None:
            pre_fh_squad.free_transfers = next_squad.free_transfers
            current_squad = pre_fh_squad
        else:
            current_squad = next_squad

    immediate = roadmap[0]
    total_net_gain = round(total_recommended_points - hold_total_net, 2)

    if immediate.action == "transfer":
        move_str = ", ".join(
            f"{d.out_web_name} -> {d.in_web_name}" for d in immediate.player_deltas
        )
        headline = (
            f"Make transfer in GW{start_gw}: {move_str} "
            f"({total_net_gain:+.1f} net xP across GW{start_gw}-GW{end_gw})."
        )
    else:
        headline = (
            f"Roll free transfer in GW{start_gw} ({immediate.free_transfers_before} -> "
            f"{immediate.free_transfers_after} FT) — save flexibility for upcoming swings."
        )

    return TransferRecommendResponse(
        primary_decision=immediate.action,
        risk_profile=request.risk_profile,
        horizon_start_gw=start_gw,
        horizon_end_gw=end_gw,
        headline=headline,
        immediate_recommendation=immediate,
        next_6gw_roadmap=roadmap,
        total_horizon_projected_points=total_recommended_points,
        total_hold_projected_points=hold_total_net,
        total_horizon_net_gain_vs_hold=total_net_gain,
        assumptions=[
            f"Sequential lookahead simulated across GW{start_gw}-GW{end_gw} (clamped to GW38).",
            "Estimated EO% is derived from public overall ownership (`selected_by_percent`) plus captaincy uplift for top-projected captains; official live top-10k EO% is not exposed by the public FPL API.",
            f"Rolling a free transfer carries a +{ROLL_OPTION_VALUE:.1f} composite option-value bonus when below the 5-FT cap to avoid marginal sideways moves.",
            "Every recommended move is validated against FPL budget, selling-price, 3-per-club, and positional quotas.",
        ],
        data_as_of=data_as_of,
        is_stale=is_stale,
    )
