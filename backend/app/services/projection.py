from datetime import datetime
from typing import Literal, Mapping, Optional, Sequence

from app.db.models import Fixture, Gameweek, Player, PlayerGameweekStat, Team
from app.schemas.plans import PlayerProjection
from app.schemas.players import MatchupContext, MatchupFactor, TeamRecordSummary, VerdictLabel
from app.services.rules import evaluate_yellow_card_risk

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


def _compute_team_xgc_per_90(team_players: Optional[Sequence[Player]]) -> Optional[float]:
    if not team_players:
        return None
    def_players = [
        p
        for p in team_players
        if p.position in ("GKP", "DEF") and p.xgc is not None and (p.minutes or 0) >= 270
    ]
    if not def_players:
        return None
    total_mins = sum(p.minutes or 0 for p in def_players)
    if total_mins <= 0:
        return None
    total_xgc = sum(p.xgc for p in def_players if p.xgc is not None)
    xgc_per_90 = round((total_xgc * 90.0) / total_mins, 2)
    return 0.0 if xgc_per_90 == 0 else xgc_per_90


def _build_team_record(
    team_id: Optional[int],
    team: Optional[Team],
    venue_scope: Literal["home", "away", "overall"],
    gameweek: int,
    season_fixtures: Optional[Sequence[Fixture]],
    gw_by_id: Optional[Mapping[int, Gameweek]],
    team_players: Optional[Sequence[Player]],
) -> Optional[TeamRecordSummary]:
    if team_id is None or not season_fixtures:
        return None

    played = wins = draws = losses = goals_for = goals_against = clean_sheets = 0
    venue_played = venue_wins = venue_draws = venue_losses = 0
    venue_goals_for = venue_goals_against = venue_clean_sheets = 0

    for fix in season_fixtures:
        if not fix.finished or fix.home_score is None or fix.away_score is None:
            continue
        if gw_by_id is not None and fix.gameweek_id is not None and fix.gameweek_id in gw_by_id:
            if gw_by_id[fix.gameweek_id].number >= gameweek:
                continue

        if fix.home_team_id == team_id:
            gf = fix.home_score
            ga = fix.away_score
            fix_venue = "home"
        elif fix.away_team_id == team_id:
            gf = fix.away_score
            ga = fix.home_score
            fix_venue = "away"
        else:
            continue

        played += 1
        goals_for += gf
        goals_against += ga
        if gf > ga:
            wins += 1
        elif gf == ga:
            draws += 1
        else:
            losses += 1
        if ga == 0:
            clean_sheets += 1

        if fix_venue == venue_scope:
            venue_played += 1
            venue_goals_for += gf
            venue_goals_against += ga
            if gf > ga:
                venue_wins += 1
            elif gf == ga:
                venue_draws += 1
            else:
                venue_losses += 1
            if ga == 0:
                venue_clean_sheets += 1

    if played == 0:
        return None

    return TeamRecordSummary(
        team_short=team.short_name if team else "UNK",
        league_position=team.position if team else None,
        played=played,
        wins=wins,
        draws=draws,
        losses=losses,
        goals_for=goals_for,
        goals_against=goals_against,
        clean_sheets=clean_sheets,
        venue_scope=venue_scope,
        venue_played=venue_played,
        venue_wins=venue_wins,
        venue_draws=venue_draws,
        venue_losses=venue_losses,
        venue_goals_for=venue_goals_for,
        venue_goals_against=venue_goals_against,
        venue_clean_sheets=venue_clean_sheets,
        xgc_per_90=_compute_team_xgc_per_90(team_players),
    )


def _record_rates(
    record: Optional[TeamRecordSummary],
) -> Optional[tuple[float, float, float, str, int]]:
    if record is None:
        return None
    if record.venue_played >= 2:
        n = record.venue_played
        return (
            record.venue_goals_for / n,
            record.venue_goals_against / n,
            record.venue_clean_sheets / n,
            record.venue_scope,
            n,
        )
    if record.played >= 2:
        n = record.played
        return (
            record.goals_for / n,
            record.goals_against / n,
            record.clean_sheets / n,
            "overall",
            n,
        )
    return None


def build_matchup_context(
    player: Player,
    fixture: Fixture,
    gameweek: int,
    teams_by_id: Mapping[int, Team],
    season_fixtures: Optional[Sequence[Fixture]] = None,
    recent_stats: Optional[Sequence[PlayerGameweekStat]] = None,
    gw_by_id: Optional[Mapping[int, Gameweek]] = None,
    team_players_by_team_id: Optional[Mapping[int, Sequence[Player]]] = None,
    extra_fixtures: Optional[Sequence[Fixture]] = None,
) -> MatchupContext:
    """Summarize honest, data-backed matchup pros, cons, verdict, and conclusion from FPL data."""
    is_home = fixture.home_team_id == player.team_id
    opp_id = fixture.away_team_id if is_home else fixture.home_team_id
    own_team = teams_by_id.get(player.team_id)
    opp_team = teams_by_id.get(opp_id)
    own_short = own_team.short_name if own_team else "Team"
    opp_short = opp_team.short_name if opp_team else "UNK"
    fdr = fixture.home_difficulty if is_home else fixture.away_difficulty

    raw_team_atk = (
        (own_team.strength_attack_home if is_home else own_team.strength_attack_away)
        if own_team
        else None
    )
    raw_opp_def = (
        (opp_team.strength_defence_away if is_home else opp_team.strength_defence_home)
        if opp_team
        else None
    )
    team_atk = raw_team_atk if raw_team_atk is not None and raw_team_atk > 0 else None
    opp_def = raw_opp_def if raw_opp_def is not None and raw_opp_def > 0 else None
    strength_data_available = team_atk is not None and opp_def is not None

    own_scope: Literal["home", "away", "overall"] = (
        ("home" if is_home else "away") if season_fixtures is not None else "overall"
    )
    opp_scope: Literal["home", "away", "overall"] = (
        ("away" if is_home else "home") if season_fixtures is not None else "overall"
    )
    own_record = _build_team_record(
        team_id=player.team_id,
        team=own_team,
        venue_scope=own_scope,
        gameweek=gameweek,
        season_fixtures=season_fixtures,
        gw_by_id=gw_by_id,
        team_players=team_players_by_team_id.get(player.team_id) if team_players_by_team_id else None,
    )
    opp_record = _build_team_record(
        team_id=opp_id,
        team=opp_team,
        venue_scope=opp_scope,
        gameweek=gameweek,
        season_fixtures=season_fixtures,
        gw_by_id=gw_by_id,
        team_players=team_players_by_team_id.get(opp_id) if team_players_by_team_id else None,
    )

    recent_window = list(recent_stats or [])[-5:]
    recent_mins = [s.minutes for s in recent_window if s.minutes is not None]
    avg_min = sum(recent_mins) / len(recent_mins) if recent_mins else None

    xgi_rows = [
        s
        for s in recent_window
        if (s.minutes or 0) > 0 and (s.xg is not None or s.xa is not None)
    ]
    xgi_min = sum(s.minutes or 0 for s in xgi_rows)
    if xgi_min >= 90:
        xgi_90: Optional[float] = (
            (sum(s.xg or 0.0 for s in xgi_rows) + sum(s.xa or 0.0 for s in xgi_rows)) * 90.0
        ) / xgi_min
    elif (player.xg is not None or player.xa is not None) and (player.minutes or 0) >= 180:
        xgi_90 = (((player.xg or 0.0) + (player.xa or 0.0)) * 90.0) / player.minutes
    else:
        xgi_90 = None

    saves_per_90: Optional[float] = None
    if player.position == "GKP":
        save_rows = [s for s in recent_window if s.saves is not None and (s.minutes or 0) > 0]
        save_min = sum(s.minutes or 0 for s in save_rows)
        if save_min >= 90:
            saves_per_90 = (sum(s.saves or 0 for s in save_rows) * 90.0) / save_min

    pros: list[MatchupFactor] = []
    cons: list[MatchupFactor] = []

    # 1. Double Gameweek
    if extra_fixtures:
        extra_parts: list[str] = []
        for ef in extra_fixtures:
            ef_is_home = ef.home_team_id == player.team_id
            ef_opp_id = ef.away_team_id if ef_is_home else ef.home_team_id
            ef_opp_team = teams_by_id.get(ef_opp_id)
            ef_opp_short = ef_opp_team.short_name if ef_opp_team else "UNK"
            ef_fdr = ef.home_difficulty if ef_is_home else ef.away_difficulty
            extra_parts.append(
                f"{'vs' if ef_is_home else '@'} {ef_opp_short} (FDR {ef_fdr if ef_fdr is not None else '?'})"
            )
        extra_desc = ", ".join(extra_parts)
        pros.append(
            MatchupFactor(
                label="Double Gameweek",
                detail=f"Double gameweek ({1 + len(extra_fixtures)} fixtures): also plays {extra_desc}.",
                impact=2.0,
            )
        )

    # 2. Official FDR
    if fdr == 1:
        pros.append(
            MatchupFactor(
                label="Official FDR 1",
                detail=f"FPL assigns the easiest difficulty rating (1/5) against {opp_short}.",
                impact=2.5,
            )
        )
    elif fdr == 2:
        pros.append(
            MatchupFactor(
                label="Official FDR 2",
                detail=f"Favorable official fixture difficulty (2/5) against {opp_short}.",
                impact=1.5,
            )
        )
    elif fdr == 4:
        cons.append(
            MatchupFactor(
                label="Official FDR 4",
                detail=f"Tough official fixture difficulty (4/5) against {opp_short}.",
                impact=-1.5,
            )
        )
    elif fdr == 5:
        cons.append(
            MatchupFactor(
                label="Official FDR 5",
                detail=f"FPL assigns the hardest difficulty rating (5/5) against {opp_short}.",
                impact=-2.5,
            )
        )

    # 3. Venue Split
    if own_record is not None and own_record.venue_played >= 3:
        venue_ppg = (own_record.venue_wins * 3 + own_record.venue_draws) / own_record.venue_played
        gf_pm = own_record.venue_goals_for / own_record.venue_played
        record_str = f"{own_record.venue_wins}W-{own_record.venue_draws}D-{own_record.venue_losses}L"
        if is_home:
            if venue_ppg >= 1.8:
                pros.append(
                    MatchupFactor(
                        label="Strong Home Form",
                        detail=f"{own_short} average {venue_ppg:.2f} PPG and {gf_pm:.2f} goals/game at home ({record_str}).",
                        impact=1.0,
                    )
                )
            elif venue_ppg <= 1.0:
                cons.append(
                    MatchupFactor(
                        label="Modest Home Return",
                        detail=f"{own_short} have just {venue_ppg:.2f} PPG at home ({record_str}).",
                        impact=-0.8,
                    )
                )
            else:
                pros.append(
                    MatchupFactor(
                        label="Home Advantage",
                        detail=f"{own_short} hold a {record_str} home record ({gf_pm:.2f} goals/game).",
                        impact=0.5,
                    )
                )
        else:
            if venue_ppg >= 1.8:
                pros.append(
                    MatchupFactor(
                        label="Strong Away Form",
                        detail=f"{own_short} thrive away from home with {venue_ppg:.2f} PPG ({record_str}).",
                        impact=0.6,
                    )
                )
            elif venue_ppg <= 1.0:
                cons.append(
                    MatchupFactor(
                        label="Tough Away Record",
                        detail=f"{own_short} have struggled away ({venue_ppg:.2f} PPG, {record_str}).",
                        impact=-1.0,
                    )
                )
            else:
                cons.append(
                    MatchupFactor(
                        label="Away Travel",
                        detail=f"{own_short} play away with {venue_ppg:.2f} PPG on the road ({record_str}).",
                        impact=-0.4,
                    )
                )
    else:
        if is_home:
            pros.append(
                MatchupFactor(
                    label="Home Venue",
                    detail=f"{own_short} play at home against {opp_short}.",
                    impact=0.5,
                )
            )
        else:
            cons.append(
                MatchupFactor(
                    label="Away Venue",
                    detail=f"{own_short} travel away to {opp_short}.",
                    impact=-0.5,
                )
            )

    # 4. Team & Opponent Positional Matchup
    own_rates = _record_rates(own_record)
    opp_rates = _record_rates(opp_record)

    if player.position in ("MID", "FWD"):
        if opp_rates is not None and opp_record is not None:
            _opp_gf_pm, opp_ga_pm, _opp_cs_rate, opp_scope_lbl, opp_n = opp_rates
            opp_xgc = opp_record.xgc_per_90
            xgc_note = f" and {opp_xgc:.2f} xGC/90" if opp_xgc is not None else ""
            if opp_ga_pm >= 1.60 or (opp_xgc is not None and opp_xgc >= 1.55):
                pros.append(
                    MatchupFactor(
                        label="Leaky Opponent Defence",
                        detail=f"{opp_short} concede {opp_ga_pm:.2f} goals/match ({opp_scope_lbl}, {opp_n} MP){xgc_note}.",
                        impact=1.8,
                    )
                )
            elif opp_ga_pm <= 0.90 or (opp_xgc is not None and opp_xgc <= 1.00):
                cons.append(
                    MatchupFactor(
                        label="Stingy Opponent Defence",
                        detail=f"{opp_short} allow just {opp_ga_pm:.2f} goals/match ({opp_scope_lbl}, {opp_n} MP){xgc_note}.",
                        impact=-1.8,
                    )
                )

        if own_rates is not None:
            own_gf_pm, _own_ga_pm, _own_cs_rate, own_scope_lbl, own_n = own_rates
            if own_gf_pm >= 1.80:
                pros.append(
                    MatchupFactor(
                        label="High-Scoring Team Attack",
                        detail=f"{own_short} score {own_gf_pm:.2f} goals/match ({own_scope_lbl}, {own_n} MP).",
                        impact=1.0,
                    )
                )
            elif own_gf_pm <= 0.95:
                cons.append(
                    MatchupFactor(
                        label="Low Team Goal Output",
                        detail=f"{own_short} average just {own_gf_pm:.2f} goals/match ({own_scope_lbl}, {own_n} MP).",
                        impact=-0.8,
                    )
                )
    elif player.position in ("GKP", "DEF"):
        if opp_rates is not None:
            opp_gf_pm, _opp_ga_pm, _opp_cs_rate, opp_scope_lbl, opp_n = opp_rates
            if opp_gf_pm <= 1.00:
                pros.append(
                    MatchupFactor(
                        label="Low-Scoring Opponent",
                        detail=f"{opp_short} score just {opp_gf_pm:.2f} goals/match ({opp_scope_lbl}, {opp_n} MP).",
                        impact=1.8,
                    )
                )
            elif opp_gf_pm >= 1.75:
                cons.append(
                    MatchupFactor(
                        label="High-Scoring Opponent",
                        detail=f"{opp_short} score {opp_gf_pm:.2f} goals/match ({opp_scope_lbl}, {opp_n} MP).",
                        impact=-1.8,
                    )
                )

        if own_rates is not None:
            _own_gf_pm, own_ga_pm, own_cs_rate, own_scope_lbl, own_n = own_rates
            if own_ga_pm <= 1.00 or own_cs_rate >= 0.40:
                pros.append(
                    MatchupFactor(
                        label="Solid Team Defence",
                        detail=f"{own_short} concede {own_ga_pm:.2f} goals/match with {round(own_cs_rate * 100)}% clean sheets ({own_scope_lbl}, {own_n} MP).",
                        impact=1.2,
                    )
                )
            elif own_ga_pm >= 1.65:
                cons.append(
                    MatchupFactor(
                        label="Leaky Team Defence",
                        detail=f"{own_short} concede {own_ga_pm:.2f} goals/match ({own_scope_lbl}, {own_n} MP).",
                        impact=-1.2,
                    )
                )

    # 5. Player Role & Positional Profile
    if player.position in ("MID", "FWD"):
        if xgi_90 is not None:
            if xgi_90 >= 0.55:
                pros.append(
                    MatchupFactor(
                        label="High xGI Involvement",
                        detail=f"{player.web_name} averages {xgi_90:.2f} xGI/90.",
                        impact=1.2,
                    )
                )
            elif xgi_90 < 0.20 and (player.minutes or 0) >= 180:
                cons.append(
                    MatchupFactor(
                        label="Low Attacking Threat",
                        detail=f"{player.web_name} averages {xgi_90:.2f} xGI/90 across {player.minutes} mins.",
                        impact=-0.8,
                    )
                )
        elif player.form is not None and (player.minutes or 0) >= 90:
            if player.form >= 5.5:
                pros.append(
                    MatchupFactor(
                        label="Strong Form",
                        detail=f"{player.web_name} enters in strong FPL form ({player.form:.1f}).",
                        impact=0.8,
                    )
                )
            elif player.form <= 2.5:
                cons.append(
                    MatchupFactor(
                        label="Cold Form",
                        detail=f"{player.web_name} enters in quiet FPL form ({player.form:.1f}).",
                        impact=-0.7,
                    )
                )
        if player.penalties_order == 1:
            pros.append(
                MatchupFactor(
                    label="Penalty Taker",
                    detail=f"{player.web_name} is first-choice penalty taker for {own_short}.",
                    impact=0.5,
                )
            )
    elif player.position == "DEF":
        def_upside_parts: list[str] = []
        if xgi_90 is not None and xgi_90 >= 0.20:
            def_upside_parts.append(f"{xgi_90:.2f} xGI/90")
        if player.set_piece_order == 1:
            def_upside_parts.append("first-choice set-piece duty")
        if def_upside_parts:
            pros.append(
                MatchupFactor(
                    label="Attacking / Set-Piece Upside",
                    detail=f"{player.web_name} offers {' and '.join(def_upside_parts)}.",
                    impact=0.7,
                )
            )
    elif player.position == "GKP":
        if saves_per_90 is not None and saves_per_90 >= 3.0:
            if opp_rates is not None and opp_rates[0] >= 1.50:
                pros.append(
                    MatchupFactor(
                        label="Save Volume Upside",
                        detail=f"{player.web_name} averages {saves_per_90:.1f} saves/90 against a busy {opp_short} attack ({opp_rates[0]:.2f} goals/match).",
                        impact=0.5,
                    )
                )
            elif fdr is not None and fdr >= 4:
                pros.append(
                    MatchupFactor(
                        label="Save Volume Upside",
                        detail=f"{player.web_name} averages {saves_per_90:.1f} saves/90 in a demanding FDR {fdr} fixture.",
                        impact=0.5,
                    )
                )

    # 6. Team Strength Differential (when available and < 2 opponent played matches)
    if strength_data_available and (opp_record is None or opp_record.played < 2):
        assert team_atk is not None and opp_def is not None
        diff = team_atk - opp_def
        if diff >= 100:
            pros.append(
                MatchupFactor(
                    label="Strength Edge",
                    detail=f"{own_short} attack ({team_atk}) outrates {opp_short} defence ({opp_def}).",
                    impact=1.5,
                )
            )
        elif diff <= -100:
            cons.append(
                MatchupFactor(
                    label="Strength Deficit",
                    detail=f"{opp_short} defence ({opp_def}) outrates {own_short} attack ({team_atk}).",
                    impact=-1.5,
                )
            )

    # 7. League Table Gap
    if (
        own_team is not None
        and opp_team is not None
        and own_team.position is not None
        and opp_team.position is not None
    ):
        pos_gap = opp_team.position - own_team.position
        if pos_gap >= 6:
            pros.append(
                MatchupFactor(
                    label="Table Advantage",
                    detail=f"{own_short} (#{own_team.position}) sit {pos_gap} places above {opp_short} (#{opp_team.position}).",
                    impact=0.6,
                )
            )
        elif pos_gap <= -6:
            cons.append(
                MatchupFactor(
                    label="Table Disadvantage",
                    detail=f"{opp_short} (#{opp_team.position}) sit {-pos_gap} places above {own_short} (#{own_team.position}).",
                    impact=-0.6,
                )
            )

    # 8. Minutes, Availability & Discipline
    if player.availability in ("i", "s", "u"):
        cons.append(
            MatchupFactor(
                label="Availability Risk",
                detail=f"{player.web_name} is currently flagged unavailable (status '{player.availability}').",
                impact=-3.0,
            )
        )
    elif player.availability == "d" or (
        player.chance_of_playing_next_round is not None and player.chance_of_playing_next_round < 100
    ):
        chance_note = (
            f" ({player.chance_of_playing_next_round}% chance of playing)"
            if player.chance_of_playing_next_round is not None
            else ""
        )
        cons.append(
            MatchupFactor(
                label="Fitness Doubt",
                detail=f"{player.web_name} carries a fitness doubt{chance_note}.",
                impact=-1.8,
            )
        )

    if avg_min is not None:
        if avg_min >= 80:
            pros.append(
                MatchupFactor(
                    label="Nailed Minutes",
                    detail=f"{player.web_name} averaged {avg_min:.1f} mins across recent GWs.",
                    impact=0.6,
                )
            )
        elif avg_min < 60:
            cons.append(
                MatchupFactor(
                    label="Rotation Risk",
                    detail=f"{player.web_name} averaged just {avg_min:.1f} mins across recent GWs.",
                    impact=-1.0,
                )
            )

    yellow_cards = getattr(player, "yellow_cards", 0) or 0
    red_cards = getattr(player, "red_cards", 0) or 0
    discipline_risk = evaluate_yellow_card_risk(yellow_cards, gameweek, red_cards)
    if discipline_risk.is_one_card_away:
        cons.append(
            MatchupFactor(
                label="Suspension Risk",
                detail=discipline_risk.summary,
                impact=-0.5,
            )
        )

    # 9. Sort, Score, Verdict & Conclusion
    pros.sort(key=lambda factor: factor.impact, reverse=True)
    cons.sort(key=lambda factor: factor.impact)

    raw_score = sum(p.impact for p in pros) + sum(c.impact for c in cons)
    verdict_score = round(max(-10.0, min(10.0, raw_score)), 1)
    if verdict_score == 0:
        verdict_score = 0.0
    if verdict_score >= 1.5:
        verdict: VerdictLabel = "Favorable"
    elif verdict_score <= -1.5:
        verdict = "Tough"
    else:
        verdict = "Balanced"

    header = f"{verdict} {'home' if is_home else 'away'} matchup {'vs' if is_home else 'at'} {opp_short} (net {verdict_score:+.1f})"
    if pros and cons:
        conclusion = (
            f"{header}: {pros[0].label} ({pros[0].detail.rstrip('.')}) is tempered by "
            f"{cons[0].label.lower()} ({cons[0].detail.rstrip('.')})."
        )
    elif pros:
        conclusion = f"{header}: {pros[0].detail}"
    elif cons:
        conclusion = f"{header}: {cons[0].detail}"
    elif fdr is not None:
        conclusion = f"{header}: Official FDR {fdr}."
    else:
        conclusion = f"{header}: Limited match data available."

    return MatchupContext(
        gameweek=gameweek,
        opponent_id=opp_id,
        opponent_short=opp_short,
        is_home=is_home,
        official_fdr=fdr,
        team_attack_strength=team_atk,
        opponent_defence_strength=opp_def,
        summary=conclusion,
        verdict=verdict,
        verdict_score=verdict_score,
        conclusion=conclusion,
        pros=pros,
        cons=cons,
        own_team_record=own_record,
        opponent_record=opp_record,
        strength_data_available=strength_data_available,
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
        unavail_driver = (
            "Suspended" if player.availability == "s" else "Unavailable / injured"
        )
        return PlayerProjection(
            player_id=player.id,
            gameweek=gameweek,
            expected_points=0.0,
            expected_minutes=0.0,
            range=(0.0, 0.0),
            drivers=[unavail_driver],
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
    yellow_cards = getattr(player, "yellow_cards", 0) or 0
    red_cards = getattr(player, "red_cards", 0) or 0
    discipline_risk = evaluate_yellow_card_risk(yellow_cards, gameweek, red_cards)

    # Mild expected-minutes discount when 1 yellow card away from a suspension
    card_risk_mult = 0.95 if discipline_risk.is_one_card_away else 1.0
    expected_minutes = round(base_mins * avail_prob * card_risk_mult, 1)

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
                    if atk is not None and opp_def is not None and atk > 0 and opp_def > 0:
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
    if discipline_risk.is_one_card_away:
        drivers.append(
            f"Suspension risk: {discipline_risk.yellow_cards} YC (1 from {discipline_risk.ban_matches}-match ban, GW{discipline_risk.cutoff_gameweek} rule)"
        )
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
