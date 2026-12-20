from datetime import datetime
from typing import Mapping, Optional

from app.db.models import Fixture, Player, PlayerGameweekStat, Team
from app.schemas.plans import PlayerProjection
from app.schemas.players import MatchupContext

POSITION_BASE_ATTACK = {
    "GKP": 0.15,
    "DEF": 0.65,
    "MID": 1.65,
    "FWD": 2.05,
}

GOAL_POINTS_BY_POS = {
    "GKP": 6.0,
    "DEF": 6.0,
    "MID": 5.0,
    "FWD": 4.0,
}

CLEAN_SHEET_POINTS = {
    "GKP": 4.0,
    "DEF": 4.0,
    "MID": 1.0,
    "FWD": 0.0,
}

CS_PROB_BY_DIFFICULTY = {
    1: 0.45,
    2: 0.36,
    3: 0.28,
    4: 0.20,
    5: 0.14,
}


def _availability_probability(player: Player) -> float:
    if player.availability in ("i", "s", "u"):
        return 0.0
    if player.chance_of_playing_next_round is not None:
        return max(0.0, min(1.0, player.chance_of_playing_next_round / 100.0))
    if player.availability == "d":
        return 0.5
    return 1.0


def build_matchup_context(
    player: Player,
    fixture: Fixture,
    gameweek: int,
    teams_by_id: Mapping[int, Team],
) -> MatchupContext:
    """Summarize team-vs-opponent strength context honestly from FPL team strength inputs."""
    is_home = fixture.home_team_id == player.team_id
    opp_id = fixture.away_team_id if is_home else fixture.home_team_id
    own_team = teams_by_id.get(player.team_id)
    opp_team = teams_by_id.get(opp_id)
    opp_short = opp_team.short_name if opp_team else "UNK"
    fdr = fixture.home_difficulty if is_home else fixture.away_difficulty

    team_atk = (
        (own_team.strength_attack_home if is_home else own_team.strength_attack_away)
        if own_team
        else None
    )
    opp_def = (
        (opp_team.strength_defence_away if is_home else opp_team.strength_defence_home)
        if opp_team
        else None
    )

    if team_atk and opp_def:
        diff = team_atk - opp_def
        if diff >= 100:
            summary = f"Favorable attacking matchup: {own_team.short_name if own_team else 'Team'} attack ({team_atk}) outrates {opp_short} defence ({opp_def})."
        elif diff <= -100:
            summary = f"Tough attacking matchup: {opp_short} defence ({opp_def}) outrates {own_team.short_name if own_team else 'Team'} attack ({team_atk})."
        else:
            summary = f"Balanced matchup: attack ({team_atk}) vs {opp_short} defence ({opp_def})."
    else:
        summary = f"Official fixture difficulty rating {fdr if fdr is not None else 'unknown'} vs {opp_short} ({'Home' if is_home else 'Away'})."

    return MatchupContext(
        gameweek=gameweek,
        opponent_short=opp_short,
        is_home=is_home,
        official_fdr=fdr,
        team_attack_strength=team_atk,
        opponent_defence_strength=opp_def,
        summary=summary,
    )


def project_player_gameweek(
    player: Player,
    gameweek: int,
    team_fixtures: list[Fixture],
    gw_has_any_fixtures: bool,
    data_as_of: Optional[datetime] = None,
    recent_stats: Optional[list[PlayerGameweekStat]] = None,
    teams_by_id: Optional[Mapping[int, Team]] = None,
) -> PlayerProjection:
    """
    Explainable xP model for a single player in a single gameweek.
    Uses availability, expected minutes, shrunk xG/xA (when available) or form,
    clean-sheet probability, and fixture/team-strength matchup adjustments.
    """
    avail_prob = _availability_probability(player)

    if gw_has_any_fixtures and not team_fixtures:
        return PlayerProjection(
            player_id=player.id,
            gameweek=gameweek,
            expected_points=0.0,
            expected_minutes=0.0,
            range=(0.0, 0.0),
            drivers=["Blank gameweek (no fixture)"],
            components={
                "appearance": 0.0,
                "attacking": 0.0,
                "clean_sheet": 0.0,
                "fixture_adjustment": 0.0,
            },
            data_as_of=data_as_of,
        )

    if avail_prob == 0.0:
        return PlayerProjection(
            player_id=player.id,
            gameweek=gameweek,
            expected_points=0.0,
            expected_minutes=0.0,
            range=(0.0, 0.0),
            drivers=["Unavailable / injured"],
            components={
                "appearance": 0.0,
                "attacking": 0.0,
                "clean_sheet": 0.0,
                "fixture_adjustment": 0.0,
            },
            data_as_of=data_as_of,
        )

    # Expected minutes: use recent GW minutes if available, else season minutes with shrinkage
    recent_mins = [s.minutes for s in (recent_stats or []) if s.minutes is not None]
    if recent_mins:
        avg_recent = sum(recent_mins[-5:]) / len(recent_mins[-5:])
        base_mins = min(90.0, max(0.0, avg_recent))
    else:
        base_mins = (
            70.0
            if player.minutes < 90
            else min(90.0, max(50.0, 65.0 + min(25.0, player.minutes / 30.0)))
        )
    expected_minutes = round(base_mins * avail_prob, 1)

    mins_factor = expected_minutes / 90.0
    appearance_pts = (
        (1.0 if expected_minutes > 0 else 0.0) * avail_prob
        + min(1.0, expected_minutes / 60.0) * avail_prob
    )

    # Attacking rate: prefer shrunk historical xG/xA per 90 when available
    pos_base = POSITION_BASE_ATTACK.get(player.position, 1.2)
    used_xg_signal = False
    xgi_rows = [
        s
        for s in (recent_stats or [])
        if s.minutes is not None and s.minutes > 0 and (s.xg is not None or s.xa is not None)
    ]
    if xgi_rows:
        sample_mins = sum(s.minutes or 0 for s in xgi_rows)
        total_xg = sum(s.xg or 0.0 for s in xgi_rows)
        total_xa = sum(s.xa or 0.0 for s in xgi_rows)
        if sample_mins >= 90:
            goal_pts = GOAL_POINTS_BY_POS.get(player.position, 5.0)
            xgi_pts_per_90 = ((total_xg * goal_pts) + (total_xa * 3.0)) * (90.0 / sample_mins)
            weight = min(0.8, sample_mins / 450.0)
            attacking_base = weight * xgi_pts_per_90 + (1.0 - weight) * pos_base
            used_xg_signal = True
        else:
            attacking_base = pos_base
    elif player.form is not None and player.minutes >= 90:
        observed_signal = max(0.0, player.form - 2.0)
        weight = min(0.75, player.minutes / 450.0)
        attacking_base = weight * observed_signal + (1.0 - weight) * pos_base
    else:
        attacking_base = pos_base

    fixtures_to_score = team_fixtures if team_fixtures else [None]
    total_appearance = 0.0
    total_attacking = 0.0
    total_cs = 0.0
    total_fix_adj = 0.0
    difficulties: list[int] = []
    strength_edge_note: Optional[str] = None

    for fix in fixtures_to_score:
        strength_adj = 0.0
        if fix is None:
            difficulty = 3
            is_home = False
        else:
            is_home = fix.home_team_id == player.team_id
            raw_diff = fix.home_difficulty if is_home else fix.away_difficulty
            difficulty = raw_diff if raw_diff is not None else 3
            if teams_by_id:
                own = teams_by_id.get(player.team_id)
                opp = teams_by_id.get(fix.away_team_id if is_home else fix.home_team_id)
                if own and opp:
                    atk = own.strength_attack_home if is_home else own.strength_attack_away
                    opp_def = opp.strength_defence_away if is_home else opp.strength_defence_home
                    if atk is not None and opp_def is not None:
                        strength_adj = max(-0.18, min(0.18, (atk - opp_def) / 1000.0))
                        if strength_adj >= 0.08:
                            strength_edge_note = f"Attacking edge vs {opp.short_name}"
                        elif strength_adj <= -0.08:
                            strength_edge_note = f"Tough defence at {opp.short_name}"
        difficulties.append(difficulty)

        fix_mult = 1.0 + (3 - difficulty) * 0.08 + (0.04 if is_home else 0.0) + strength_adj
        cs_prob = CS_PROB_BY_DIFFICULTY.get(difficulty, 0.28)
        cs_pts = CLEAN_SHEET_POINTS.get(player.position, 0.0) * cs_prob * mins_factor

        atk_pts = attacking_base * mins_factor
        adj_delta = atk_pts * (fix_mult - 1.0)

        total_appearance += appearance_pts
        total_attacking += atk_pts
        total_cs += cs_pts
        total_fix_adj += adj_delta

    total_xp = round(max(0.0, total_appearance + total_attacking + total_cs + total_fix_adj), 2)
    low = round(max(0.0, total_xp * 0.45), 2)
    high = round(total_xp * 1.65 + 1.0, 2)

    drivers: list[str] = []
    if len(fixtures_to_score) > 1:
        drivers.append(f"Double gameweek ({len(fixtures_to_score)} fixtures)")
    if used_xg_signal:
        drivers.append("Backed by historical xG/xA per 90")
    if expected_minutes >= 70:
        drivers.append("High expected minutes")
    elif avail_prob < 1.0:
        drivers.append("Availability doubt reduces minutes")
    if not used_xg_signal and player.form is not None and player.form >= 5.0:
        drivers.append(f"Strong recent form ({player.form:.1f})")
    if strength_edge_note:
        drivers.append(strength_edge_note)
    else:
        avg_diff = sum(difficulties) / len(difficulties)
        if avg_diff <= 2.5:
            drivers.append("Favorable fixture difficulty")
        elif avg_diff >= 3.8:
            drivers.append("Tough fixture difficulty")
    if not drivers:
        drivers.append("Baseline positional rate")

    return PlayerProjection(
        player_id=player.id,
        gameweek=gameweek,
        expected_points=total_xp,
        expected_minutes=expected_minutes,
        range=(low, high),
        drivers=drivers[:3],
        components={
            "appearance": round(total_appearance, 2),
            "attacking": round(total_attacking, 2),
            "clean_sheet": round(total_cs, 2),
            "fixture_adjustment": round(total_fix_adj, 2),
        },
        data_as_of=data_as_of,
    )
