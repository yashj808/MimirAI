import math
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Literal, Mapping, Optional, Sequence

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.config import settings
from app.db.models import DataSnapshot, Fixture, Gameweek, Player, Season, Team
from app.schemas.team_insights import (
    TeamFixtureInsight,
    TeamInsightEntry,
    TeamInsightsResponse,
)

Venue = Literal["home", "away"]

_PRIOR_STRENGTH = 6.0
_WEIGHT_GOALS = 0.40
_WEIGHT_XG = 0.45
_WEIGHT_POS = 0.15


@dataclass
class _TeamMatchStats:
    n_total: int = 0
    gf_total: int = 0
    ga_total: int = 0
    n_home: int = 0
    gf_home: int = 0
    ga_home: int = 0
    n_away: int = 0
    gf_away: int = 0
    ga_away: int = 0
    n_all: int = 0


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _utc_datetime(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _fixture_sort_key(fix: Fixture) -> tuple[bool, datetime, int]:
    kickoff = _utc_datetime(fix.kickoff_at)
    return (
        kickoff is None,
        kickoff if kickoff is not None else datetime.max.replace(tzinfo=timezone.utc),
        fix.fpl_id,
    )


def _availability_probability(player: Player) -> float:
    if player.availability in ("i", "s", "u"):
        return 0.0
    if player.chance_of_playing_next_round is not None:
        return _clamp(player.chance_of_playing_next_round / 100.0, 0.0, 1.0)
    if player.availability == "d":
        return 0.5
    return 1.0


def _compute_league_baselines(
    prior_finished_fixtures: Sequence[Fixture],
) -> tuple[float, float, float]:
    match_count = len(prior_finished_fixtures)
    if match_count >= 5:
        total_home = sum(
            fix.home_score for fix in prior_finished_fixtures if fix.home_score is not None
        )
        total_away = sum(
            fix.away_score for fix in prior_finished_fixtures if fix.away_score is not None
        )
        mu_home = _clamp(total_home / match_count, 1.00, 2.20)
        mu_away = _clamp(total_away / match_count, 0.80, 1.90)
    else:
        mu_home = 1.50
        mu_away = 1.22
    mu_overall = (mu_home + mu_away) / 2.0
    return mu_home, mu_away, mu_overall


def _compute_attack_index(
    team: Team,
    venue: Venue,
    stats: _TeamMatchStats,
    team_players: Sequence[Player],
    allow_cumulative: bool,
    mu_home: float,
    mu_away: float,
    mu_overall: float,
) -> float:
    mu_venue = mu_home if venue == "home" else mu_away
    signals: list[tuple[float, float]] = []

    if stats.n_total > 0:
        g_all = (stats.gf_total / stats.n_total) / mu_overall
        n_ven = stats.n_home if venue == "home" else stats.n_away
        gf_ven = stats.gf_home if venue == "home" else stats.gf_away
        if n_ven >= 2:
            g_ven = (gf_ven / n_ven) / mu_venue
            r_gf = 0.60 * g_ven + 0.40 * g_all
        else:
            r_gf = g_all
        s_goals_atk = (stats.n_total * r_gf + _PRIOR_STRENGTH) / (
            stats.n_total + _PRIOR_STRENGTH
        )
        signals.append((s_goals_atk, _WEIGHT_GOALS))

    m_avail_atk = 1.0
    if allow_cumulative and any(
        p.xg is not None and (p.minutes or 0) > 0 for p in team_players
    ):
        max_minutes = max(((p.minutes or 0) for p in team_players), default=0)
        m_xg = float(stats.n_total) if stats.n_total > 0 else max(1.0, max_minutes / 90.0)
        total_xg = sum(p.xg for p in team_players if p.xg is not None)
        xg_pm = total_xg / m_xg

        if any(p.xa is not None and (p.minutes or 0) > 0 for p in team_players):
            total_xa = sum(p.xa for p in team_players if p.xa is not None)
            xa_pm = total_xa / m_xg
            x_atk = 0.85 * (xg_pm / mu_overall) + 0.15 * (xa_pm / (0.72 * mu_overall))
        else:
            x_atk = xg_pm / mu_overall

        s_xg_atk = (m_xg * x_atk + _PRIOR_STRENGTH) / (m_xg + _PRIOR_STRENGTH)
        signals.append((s_xg_atk, _WEIGHT_XG))

        if total_xg > 0:
            missing_xg = sum(
                (1.0 - _availability_probability(p)) * p.xg
                for p in team_players
                if p.xg is not None
            )
            missing_xg_share = missing_xg / total_xg
            m_avail_atk = max(0.78, 1.0 - 0.35 * missing_xg_share)

    if allow_cumulative and team.position is not None:
        s_pos_atk = _clamp(1.0 + (10.5 - team.position) * 0.015, 0.80, 1.20)
        signals.append((s_pos_atk, _WEIGHT_POS))

    if signals:
        base_atk = sum(val * w for val, w in signals) / sum(w for _, w in signals)
    else:
        base_atk = 1.0

    return _clamp(base_atk * m_avail_atk, 0.45, 2.00)


def _compute_defence_vulnerability(
    team: Team,
    venue: Venue,
    stats: _TeamMatchStats,
    team_players: Sequence[Player],
    allow_cumulative: bool,
    mu_home: float,
    mu_away: float,
    mu_overall: float,
) -> float:
    mu_opp_venue = mu_away if venue == "home" else mu_home
    signals: list[tuple[float, float]] = []

    if stats.n_total > 0:
        d_all = (stats.ga_total / stats.n_total) / mu_overall
        n_ven = stats.n_home if venue == "home" else stats.n_away
        ga_ven = stats.ga_home if venue == "home" else stats.ga_away
        if n_ven >= 2:
            d_ven = (ga_ven / n_ven) / mu_opp_venue
            r_ga = 0.60 * d_ven + 0.40 * d_all
        else:
            r_ga = d_all
        s_goals_def = (stats.n_total * r_ga + _PRIOR_STRENGTH) / (
            stats.n_total + _PRIOR_STRENGTH
        )
        signals.append((s_goals_def, _WEIGHT_GOALS))

    m_avail_def = 1.0
    if allow_cumulative and any(
        p.position in ("GKP", "DEF") and p.xgc is not None and (p.minutes or 0) > 0
        for p in team_players
    ):
        max_minutes = max(((p.minutes or 0) for p in team_players), default=0)
        m_xg = float(stats.n_total) if stats.n_total > 0 else max(1.0, max_minutes / 90.0)
        min_def_mins = min(270, max(90, int(m_xg * 45)))
        qualifying = [
            p
            for p in team_players
            if p.position in ("GKP", "DEF")
            and p.xgc is not None
            and (p.minutes or 0) >= min_def_mins
        ]
        if not qualifying:
            qualifying = [
                p
                for p in team_players
                if p.position in ("GKP", "DEF")
                and p.xgc is not None
                and (p.minutes or 0) > 0
            ]

        total_def_mins = sum((p.minutes or 0) for p in qualifying)
        if total_def_mins > 0:
            total_def_xgc = sum(p.xgc for p in qualifying if p.xgc is not None)
            xgc_90 = (total_def_xgc * 90.0) / total_def_mins
            x_def = xgc_90 / mu_overall
            s_xgc_def = (m_xg * x_def + _PRIOR_STRENGTH) / (m_xg + _PRIOR_STRENGTH)
            signals.append((s_xgc_def, _WEIGHT_XG))

            missing_def_mins = sum(
                (1.0 - _availability_probability(p)) * (p.minutes or 0)
                for p in qualifying
            )
            missing_def_share = missing_def_mins / total_def_mins
            m_avail_def = min(1.15, 1.0 + 0.25 * missing_def_share)

    if allow_cumulative and team.position is not None:
        s_pos_def = _clamp(1.0 - (10.5 - team.position) * 0.015, 0.80, 1.20)
        signals.append((s_pos_def, _WEIGHT_POS))

    if signals:
        base_def = sum(val * w for val, w in signals) / sum(w for _, w in signals)
    else:
        base_def = 1.0

    return _clamp(base_def * m_avail_def, 0.45, 2.00)


def _compute_expected_goals_for_side(
    team: Team,
    opponent: Team,
    team_venue: Venue,
    fdr: Optional[int],
    alpha_by_team_venue: Mapping[tuple[int, Venue], float],
    delta_by_team_venue: Mapping[tuple[int, Venue], float],
    mu_home: float,
    mu_away: float,
) -> float:
    opp_venue: Venue = "away" if team_venue == "home" else "home"
    mu_venue = mu_home if team_venue == "home" else mu_away

    alpha = alpha_by_team_venue[(team.id, team_venue)]
    opp_delta = delta_by_team_venue[(opponent.id, opp_venue)]
    m_fdr = 1.0 + (3 - fdr) * 0.06 if fdr is not None else 1.0

    atk_val = (
        team.strength_attack_home if team_venue == "home" else team.strength_attack_away
    )
    opp_def_val = (
        opponent.strength_defence_away
        if team_venue == "home"
        else opponent.strength_defence_home
    )
    if (
        atk_val is not None
        and atk_val > 0
        and opp_def_val is not None
        and opp_def_val > 0
    ):
        m_str = _clamp(1.0 + (atk_val - opp_def_val) / 1500.0, 0.85, 1.15)
    else:
        m_str = 1.0

    return _clamp(mu_venue * alpha * opp_delta * m_fdr * m_str, 0.25, 3.80)


def _resolve_target_gameweek(
    requested_gw: Optional[int],
    gameweeks: Sequence[Gameweek],
) -> int:
    if requested_gw is not None:
        return requested_gw
    next_gw = next((gw.number for gw in gameweeks if gw.is_next), None)
    if next_gw is not None:
        return int(_clamp(next_gw, 1, settings.total_gameweeks))
    current_gw = next((gw.number for gw in gameweeks if gw.is_current), None)
    if current_gw is not None:
        return int(_clamp(current_gw, 1, settings.total_gameweeks))
    return 1


def build_team_insights_response(
    db: Session,
    gameweek: Optional[int] = None,
) -> TeamInsightsResponse:
    """Compute GW-specific team attack & defence rankings from live SQLite snapshots."""
    season = db.scalar(select(Season).where(Season.name == settings.season_name))
    if season is None:
        return TeamInsightsResponse(
            gameweek=gameweek or 1,
            total_gameweeks=settings.total_gameweeks,
            attack_rankings=[],
            defence_rankings=[],
            data_as_of=None,
            is_stale=True,
        )

    teams = list(db.scalars(select(Team).where(Team.season_id == season.id)).all())
    if not teams:
        return TeamInsightsResponse(
            gameweek=gameweek or 1,
            total_gameweeks=settings.total_gameweeks,
            attack_rankings=[],
            defence_rankings=[],
            data_as_of=None,
            is_stale=True,
        )

    gameweeks = list(
        db.scalars(select(Gameweek).where(Gameweek.season_id == season.id)).all()
    )
    gw_by_id = {gw.id: gw for gw in gameweeks}
    target_gw = _resolve_target_gameweek(gameweek, gameweeks)

    all_fixtures = list(
        db.scalars(select(Fixture).where(Fixture.season_id == season.id)).all()
    )
    players = list(
        db.scalars(select(Player).where(Player.season_id == season.id)).all()
    )

    teams_by_id = {t.id: t for t in teams}
    players_by_team: dict[int, list[Player]] = {t.id: [] for t in teams}
    for player in players:
        if player.team_id in players_by_team:
            players_by_team[player.team_id].append(player)

    stats_by_team: dict[int, _TeamMatchStats] = {t.id: _TeamMatchStats() for t in teams}
    prior_finished_fixtures: list[Fixture] = []
    target_fixtures_by_team: dict[int, list[Fixture]] = {t.id: [] for t in teams}

    for fix in all_fixtures:
        if (
            fix.finished
            and fix.home_score is not None
            and fix.away_score is not None
            and fix.gameweek_id is not None
            and fix.gameweek_id in gw_by_id
        ):
            if fix.home_team_id in stats_by_team:
                stats_by_team[fix.home_team_id].n_all += 1
            if fix.away_team_id in stats_by_team:
                stats_by_team[fix.away_team_id].n_all += 1

            if gw_by_id[fix.gameweek_id].number < target_gw:
                prior_finished_fixtures.append(fix)
                if fix.home_team_id in stats_by_team:
                    st_h = stats_by_team[fix.home_team_id]
                    st_h.n_total += 1
                    st_h.gf_total += fix.home_score
                    st_h.ga_total += fix.away_score
                    st_h.n_home += 1
                    st_h.gf_home += fix.home_score
                    st_h.ga_home += fix.away_score
                if fix.away_team_id in stats_by_team:
                    st_a = stats_by_team[fix.away_team_id]
                    st_a.n_total += 1
                    st_a.gf_total += fix.away_score
                    st_a.ga_total += fix.home_score
                    st_a.n_away += 1
                    st_a.gf_away += fix.away_score
                    st_a.ga_away += fix.home_score

        if (
            fix.gameweek_id is not None
            and fix.gameweek_id in gw_by_id
            and gw_by_id[fix.gameweek_id].number == target_gw
        ):
            if fix.home_team_id in target_fixtures_by_team:
                target_fixtures_by_team[fix.home_team_id].append(fix)
            if fix.away_team_id in target_fixtures_by_team:
                target_fixtures_by_team[fix.away_team_id].append(fix)

    mu_home, mu_away, mu_overall = _compute_league_baselines(prior_finished_fixtures)

    alpha_by_team_venue: dict[tuple[int, Venue], float] = {}
    delta_by_team_venue: dict[tuple[int, Venue], float] = {}
    for team in teams:
        st = stats_by_team[team.id]
        allow_cumulative = st.n_total == st.n_all
        team_players = players_by_team[team.id]
        for venue in ("home", "away"):
            v: Venue = venue
            alpha_by_team_venue[(team.id, v)] = _compute_attack_index(
                team=team,
                venue=v,
                stats=st,
                team_players=team_players,
                allow_cumulative=allow_cumulative,
                mu_home=mu_home,
                mu_away=mu_away,
                mu_overall=mu_overall,
            )
            delta_by_team_venue[(team.id, v)] = _compute_defence_vulnerability(
                team=team,
                venue=v,
                stats=st,
                team_players=team_players,
                allow_cumulative=allow_cumulative,
                mu_home=mu_home,
                mu_away=mu_away,
                mu_overall=mu_overall,
            )

    base_entries: list[TeamInsightEntry] = []
    for team in teams:
        st = stats_by_team[team.id]
        allow_cumulative = st.n_total == st.n_all
        league_position = team.position if allow_cumulative else None

        team_fixes = sorted(target_fixtures_by_team[team.id], key=_fixture_sort_key)
        fixture_insights: list[TeamFixtureInsight] = []
        raw_lambdas_for: list[float] = []
        raw_lambdas_against: list[float] = []
        raw_cs_probs: list[float] = []

        for fix in team_fixes:
            is_home = fix.home_team_id == team.id
            opp_id = fix.away_team_id if is_home else fix.home_team_id
            opponent = teams_by_id.get(opp_id)
            if opponent is None:
                continue

            team_venue: Venue = "home" if is_home else "away"
            opp_venue: Venue = "away" if is_home else "home"
            team_fdr = fix.home_difficulty if is_home else fix.away_difficulty
            opp_fdr = fix.away_difficulty if is_home else fix.home_difficulty

            lam_for = _compute_expected_goals_for_side(
                team=team,
                opponent=opponent,
                team_venue=team_venue,
                fdr=team_fdr,
                alpha_by_team_venue=alpha_by_team_venue,
                delta_by_team_venue=delta_by_team_venue,
                mu_home=mu_home,
                mu_away=mu_away,
            )
            lam_against = _compute_expected_goals_for_side(
                team=opponent,
                opponent=team,
                team_venue=opp_venue,
                fdr=opp_fdr,
                alpha_by_team_venue=alpha_by_team_venue,
                delta_by_team_venue=delta_by_team_venue,
                mu_home=mu_home,
                mu_away=mu_away,
            )
            p_cs = math.exp(-lam_against)

            raw_lambdas_for.append(lam_for)
            raw_lambdas_against.append(lam_against)
            raw_cs_probs.append(p_cs)

            fixture_insights.append(
                TeamFixtureInsight(
                    fixture_id=fix.id,
                    opponent_id=opponent.id,
                    opponent_short_name=opponent.short_name,
                    opponent_name=opponent.name,
                    is_home=is_home,
                    fdr=team_fdr,
                    projected_goals=round(lam_for, 2),
                    projected_goals_conceded=round(lam_against, 2),
                    clean_sheet_pct=round(p_cs * 100.0, 1),
                )
            )

        fixture_count = len(fixture_insights)
        if fixture_count == 0:
            base_entries.append(
                TeamInsightEntry(
                    rank=None,
                    team_id=team.id,
                    fpl_id=team.fpl_id,
                    team_code=team.code,
                    team_name=team.name,
                    team_short_name=team.short_name,
                    league_position=league_position,
                    fixture_count=0,
                    is_double_gameweek=False,
                    is_blank_gameweek=True,
                    fixtures=[],
                    projected_goals=None,
                    projected_goals_conceded=None,
                    clean_sheet_pct=None,
                )
            )
        else:
            prob_no_cs = 1.0
            for p_cs in raw_cs_probs:
                prob_no_cs *= 1.0 - p_cs
            clean_sheet_pct = round((1.0 - prob_no_cs) * 100.0, 1)

            base_entries.append(
                TeamInsightEntry(
                    rank=None,
                    team_id=team.id,
                    fpl_id=team.fpl_id,
                    team_code=team.code,
                    team_name=team.name,
                    team_short_name=team.short_name,
                    league_position=league_position,
                    fixture_count=fixture_count,
                    is_double_gameweek=fixture_count >= 2,
                    is_blank_gameweek=False,
                    fixtures=fixture_insights,
                    projected_goals=round(sum(raw_lambdas_for), 2),
                    projected_goals_conceded=round(sum(raw_lambdas_against), 2),
                    clean_sheet_pct=clean_sheet_pct,
                )
            )

    attack_sorted = sorted(
        base_entries,
        key=lambda e: (
            e.projected_goals is None,
            -(e.projected_goals if e.projected_goals is not None else 0.0),
            -e.fixture_count,
            e.league_position is None,
            e.league_position if e.league_position is not None else 0,
            e.team_short_name,
        ),
    )
    attack_rankings: list[TeamInsightEntry] = []
    attack_rank = 1
    for entry in attack_sorted:
        if entry.projected_goals is not None:
            attack_rankings.append(entry.model_copy(update={"rank": attack_rank}))
            attack_rank += 1
        else:
            attack_rankings.append(entry.model_copy(update={"rank": None}))

    defence_sorted = sorted(
        base_entries,
        key=lambda e: (
            e.clean_sheet_pct is None,
            -(e.clean_sheet_pct if e.clean_sheet_pct is not None else 0.0),
            e.projected_goals_conceded if e.projected_goals_conceded is not None else 0.0,
            e.league_position is None,
            e.league_position if e.league_position is not None else 0,
            e.team_short_name,
        ),
    )
    defence_rankings: list[TeamInsightEntry] = []
    defence_rank = 1
    for entry in defence_sorted:
        if entry.clean_sheet_pct is not None:
            defence_rankings.append(entry.model_copy(update={"rank": defence_rank}))
            defence_rank += 1
        else:
            defence_rankings.append(entry.model_copy(update={"rank": None}))

    latest_ok = db.scalar(
        select(DataSnapshot)
        .where(DataSnapshot.status == "ok")
        .order_by(desc(DataSnapshot.fetched_at))
        .limit(1)
    )
    latest_any = db.scalar(
        select(DataSnapshot).order_by(desc(DataSnapshot.fetched_at)).limit(1)
    )
    is_stale = latest_any is None or latest_any.status != "ok"
    data_as_of = _utc_datetime(latest_ok.fetched_at) if latest_ok else None

    return TeamInsightsResponse(
        gameweek=target_gw,
        total_gameweeks=settings.total_gameweeks,
        attack_rankings=attack_rankings,
        defence_rankings=defence_rankings,
        data_as_of=data_as_of,
        is_stale=is_stale,
    )
