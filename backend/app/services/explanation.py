from app.schemas.plans import GameweekPlanBreakdown


def summarize_plan_drivers(
    baseline: list[GameweekPlanBreakdown],
    proposed: list[GameweekPlanBreakdown],
    total_hit_cost: int,
) -> list[str]:
    """Generate deterministic, rule-based explanation drivers from computed plan deltas."""
    if not baseline or not proposed:
        return ["No gameweeks evaluated."]

    base_xi = sum(gw.starting_xi_expected_points for gw in baseline)
    prop_xi = sum(gw.starting_xi_expected_points for gw in proposed)
    delta_xi = round(prop_xi - base_xi, 2)

    base_mins = sum(
        p.expected_minutes
        for gw in baseline
        for p in gw.player_projections
        if p.player_id in gw.starting_xi_ids
    )
    prop_mins = sum(
        p.expected_minutes
        for gw in proposed
        for p in gw.player_projections
        if p.player_id in gw.starting_xi_ids
    )
    delta_mins = round(prop_mins - base_mins, 1)

    drivers: list[str] = []
    if delta_xi > 0.2:
        drivers.append(f"Starting XI projected +{delta_xi:.2f} xP before hits")
    elif delta_xi < -0.2:
        drivers.append(f"Starting XI projected {delta_xi:.2f} xP before hits")
    else:
        drivers.append("Minimal change in starting XI expected points")

    if delta_mins > 15:
        drivers.append(f"Higher projected starting XI minutes (+{delta_mins:.0f} mins)")
    elif delta_mins < -15:
        drivers.append(f"Lower projected starting XI minutes ({delta_mins:.0f} mins)")

    if total_hit_cost > 0:
        drivers.append(f"Includes -{total_hit_cost} pts in transfer hit costs")
    else:
        drivers.append("Zero transfer hit cost")

    return drivers
