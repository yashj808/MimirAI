import hashlib
import json
from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.fpl_client import FPLAdapterError, FPLClient
from app.config import settings
from app.db.models import DataSnapshot, Fixture, Gameweek, Player, PlayerGameweekStat, Season, Team

POSITION_MAP = {
    1: "GKP",
    2: "DEF",
    3: "MID",
    4: "FWD",
}


def _parse_dt(value: Any) -> Optional[datetime]:
    if not value or not isinstance(value, str):
        return None
    normalized = value.replace("Z", "+00:00")
    try:
        return datetime.fromisoformat(normalized)
    except ValueError:
        return None


def _parse_float(value: Any) -> Optional[float]:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _parse_int(value: Any) -> Optional[int]:
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _parse_positive_int(value: Any) -> Optional[int]:
    parsed = _parse_int(value)
    if parsed is None or parsed <= 0:
        return None
    return parsed


def _compute_hash(payload: Any) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _get_or_create_season(db: Session, season_name: str) -> Season:
    season = db.scalar(select(Season).where(Season.name == season_name))
    if season is None:
        season = Season(name=season_name, rules_version="v1")
        db.add(season)
        db.flush()
    return season


def normalize_and_store_snapshot(
    db: Session,
    bootstrap: dict[str, Any],
    fixtures_payload: list[dict[str, Any]],
    fetched_at: Optional[datetime] = None,
) -> DataSnapshot:
    """Validate, normalize, and upsert bootstrap + fixture data into SQLite."""
    now = fetched_at or datetime.now(timezone.utc)
    season = _get_or_create_season(db, settings.season_name)

    # 1. Gameweeks
    gw_by_number: dict[int, Gameweek] = {
        gw.number: gw
        for gw in db.scalars(select(Gameweek).where(Gameweek.season_id == season.id)).all()
    }
    active_gw_id: Optional[int] = None
    for raw_ev in bootstrap["events"]:
        number = _parse_int(raw_ev.get("id"))
        if number is None:
            raise FPLAdapterError("Event missing integer 'id'")
        gw = gw_by_number.get(number)
        if gw is None:
            gw = Gameweek(season_id=season.id, number=number, name=str(raw_ev.get("name", f"Gameweek {number}")))
            db.add(gw)
            gw_by_number[number] = gw

        gw.name = str(raw_ev.get("name") or f"Gameweek {number}")
        gw.deadline_at = _parse_dt(raw_ev.get("deadline_time"))
        gw.finished = bool(raw_ev.get("finished", False))
        gw.is_current = bool(raw_ev.get("is_current", False))
        gw.is_next = bool(raw_ev.get("is_next", False))
        gw.status = "finished" if gw.finished else ("live" if gw.is_current else "upcoming")
        gw.data_checked_at = now
    db.flush()

    for gw in gw_by_number.values():
        if gw.is_current:
            active_gw_id = gw.id
            break
    if active_gw_id is None:
        for gw in gw_by_number.values():
            if gw.is_next:
                active_gw_id = gw.id
                break

    # 2. Teams
    team_by_fpl_id: dict[int, Team] = {
        t.fpl_id: t for t in db.scalars(select(Team).where(Team.season_id == season.id)).all()
    }
    for raw_team in bootstrap["teams"]:
        fpl_id = _parse_int(raw_team.get("id"))
        if fpl_id is None or not raw_team.get("name") or not raw_team.get("short_name"):
            raise FPLAdapterError("Team missing required id/name/short_name")
        team = team_by_fpl_id.get(fpl_id)
        if team is None:
            team = Team(
                season_id=season.id,
                fpl_id=fpl_id,
                name=str(raw_team["name"]),
                short_name=str(raw_team["short_name"]),
            )
            db.add(team)
            team_by_fpl_id[fpl_id] = team

        team.name = str(raw_team["name"])
        team.short_name = str(raw_team["short_name"])
        team.code = _parse_int(raw_team.get("code"))
        team.position = _parse_positive_int(raw_team.get("position"))
        team.strength_attack_home = _parse_positive_int(raw_team.get("strength_attack_home"))
        team.strength_attack_away = _parse_positive_int(raw_team.get("strength_attack_away"))
        team.strength_defence_home = _parse_positive_int(raw_team.get("strength_defence_home"))
        team.strength_defence_away = _parse_positive_int(raw_team.get("strength_defence_away"))
    db.flush()

    # 3. Players
    player_by_fpl_id: dict[int, Player] = {
        p.fpl_id: p for p in db.scalars(select(Player).where(Player.season_id == season.id)).all()
    }
    for raw_el in bootstrap["elements"]:
        fpl_id = _parse_int(raw_el.get("id"))
        team_fpl_id = _parse_int(raw_el.get("team"))
        el_type = _parse_int(raw_el.get("element_type"))
        now_cost = _parse_int(raw_el.get("now_cost"))
        if fpl_id is None or team_fpl_id not in team_by_fpl_id or el_type not in POSITION_MAP or now_cost is None:
            raise FPLAdapterError(f"Player {raw_el.get('id')} missing valid id/team/element_type/now_cost")

        first = str(raw_el.get("first_name") or "").strip()
        second = str(raw_el.get("second_name") or "").strip()
        web_name = str(raw_el.get("web_name") or second or first or f"Player {fpl_id}")
        full_name = f"{first} {second}".strip() or web_name

        player = player_by_fpl_id.get(fpl_id)
        if player is None:
            player = Player(
                season_id=season.id,
                fpl_id=fpl_id,
                team_id=team_by_fpl_id[team_fpl_id].id,
                name=full_name,
                web_name=web_name,
                position=POSITION_MAP[el_type],
                price=now_cost,
            )
            db.add(player)
            player_by_fpl_id[fpl_id] = player

        player.team_id = team_by_fpl_id[team_fpl_id].id
        player.code = _parse_int(raw_el.get("code"))
        player.name = full_name
        player.web_name = web_name
        player.position = POSITION_MAP[el_type]
        player.price = now_cost
        player.cost_change_start = _parse_int(raw_el.get("cost_change_start"))
        player.availability = str(raw_el.get("status") or "a")
        player.chance_of_playing_next_round = _parse_int(raw_el.get("chance_of_playing_next_round"))
        player.selected_by_percent = _parse_float(raw_el.get("selected_by_percent"))
        player.form = _parse_float(raw_el.get("form"))
        player.total_points = _parse_int(raw_el.get("total_points")) or 0
        player.minutes = _parse_int(raw_el.get("minutes")) or 0
        player.yellow_cards = _parse_int(raw_el.get("yellow_cards")) or 0
        player.red_cards = _parse_int(raw_el.get("red_cards")) or 0
        player.xg = _parse_float(raw_el.get("expected_goals"))
        player.xa = _parse_float(raw_el.get("expected_assists"))
        player.xgc = _parse_float(raw_el.get("expected_goals_conceded"))
        player.penalties_order = _parse_positive_int(raw_el.get("penalties_order"))
        corners = _parse_positive_int(raw_el.get("corners_and_indirect_freekicks_order"))
        fks = _parse_positive_int(raw_el.get("direct_freekicks_order"))
        player.set_piece_order = min([v for v in (corners, fks) if v is not None], default=None)
    db.flush()

    # 4. Fixtures
    fixture_by_fpl_id: dict[int, Fixture] = {
        f.fpl_id: f for f in db.scalars(select(Fixture).where(Fixture.season_id == season.id)).all()
    }
    for raw_fix in fixtures_payload:
        fpl_id = _parse_int(raw_fix.get("id"))
        home_fpl_id = _parse_int(raw_fix.get("team_h"))
        away_fpl_id = _parse_int(raw_fix.get("team_a"))
        if fpl_id is None or home_fpl_id not in team_by_fpl_id or away_fpl_id not in team_by_fpl_id:
            raise FPLAdapterError(f"Fixture {raw_fix.get('id')} has invalid id or team references")

        gw_num = _parse_int(raw_fix.get("event"))
        gw_id = gw_by_number[gw_num].id if gw_num is not None and gw_num in gw_by_number else None

        fixture = fixture_by_fpl_id.get(fpl_id)
        if fixture is None:
            fixture = Fixture(
                season_id=season.id,
                fpl_id=fpl_id,
                gameweek_id=gw_id,
                home_team_id=team_by_fpl_id[home_fpl_id].id,
                away_team_id=team_by_fpl_id[away_fpl_id].id,
            )
            db.add(fixture)
            fixture_by_fpl_id[fpl_id] = fixture

        fixture.gameweek_id = gw_id
        fixture.home_team_id = team_by_fpl_id[home_fpl_id].id
        fixture.away_team_id = team_by_fpl_id[away_fpl_id].id
        fixture.kickoff_at = _parse_dt(raw_fix.get("kickoff_time"))
        fixture.home_difficulty = _parse_int(raw_fix.get("team_h_difficulty"))
        fixture.away_difficulty = _parse_int(raw_fix.get("team_a_difficulty"))
        fixture.finished = bool(raw_fix.get("finished", False))
        if fixture.finished:
            fixture.home_score = _parse_int(raw_fix.get("team_h_score"))
            fixture.away_score = _parse_int(raw_fix.get("team_a_score"))
        else:
            fixture.home_score = None
            fixture.away_score = None

    snapshot = DataSnapshot(
        source="bootstrap+fixtures",
        fetched_at=now,
        season_id=season.id,
        gameweek_id=active_gw_id,
        payload_hash=_compute_hash({"bootstrap": bootstrap, "fixtures": fixtures_payload}),
        parser_version=settings.parser_version,
        status="ok",
    )
    db.add(snapshot)
    db.commit()
    db.refresh(snapshot)
    return snapshot


async def refresh_fpl_data(db: Session, client: Optional[FPLClient] = None) -> DataSnapshot:
    """Fetch latest FPL bootstrap + fixtures and store a snapshot; record error on failure."""
    fpl_client = client or FPLClient()
    now = datetime.now(timezone.utc)
    try:
        bootstrap = await fpl_client.fetch_bootstrap_static()
        fixtures = await fpl_client.fetch_fixtures()
        return normalize_and_store_snapshot(db, bootstrap, fixtures, fetched_at=now)
    except Exception as exc:
        db.rollback()
        err_snapshot = DataSnapshot(
            source="bootstrap+fixtures",
            fetched_at=now,
            payload_hash="",
            parser_version=settings.parser_version,
            status="error",
            error_message=str(exc)[:500],
        )
        db.add(err_snapshot)
        db.commit()
        db.refresh(err_snapshot)
        return err_snapshot


async def ingest_player_history(
    db: Session,
    player: Player,
    client: Optional[FPLClient] = None,
) -> list[PlayerGameweekStat]:
    """Fetch and upsert per-GW historical stats for a single player from element-summary."""
    fpl_client = client or FPLClient()
    now = datetime.now(timezone.utc)
    summary = await fpl_client.fetch_element_summary(player.fpl_id)

    gw_by_num = {
        gw.number: gw
        for gw in db.scalars(select(Gameweek).where(Gameweek.season_id == player.season_id)).all()
    }
    existing_by_gw_id = {
        row.gameweek_id: row
        for row in db.scalars(
            select(PlayerGameweekStat).where(PlayerGameweekStat.player_id == player.id)
        ).all()
    }

    updated: list[PlayerGameweekStat] = []
    for raw in summary.get("history", []):
        gw_num = _parse_int(raw.get("round"))
        if gw_num is None or gw_num not in gw_by_num:
            continue
        gw = gw_by_num[gw_num]
        stat = existing_by_gw_id.get(gw.id)
        if stat is None:
            stat = PlayerGameweekStat(player_id=player.id, gameweek_id=gw.id)
            db.add(stat)
            existing_by_gw_id[gw.id] = stat

        stat.minutes = _parse_int(raw.get("minutes"))
        stat.points = _parse_int(raw.get("total_points"))
        stat.goals = _parse_int(raw.get("goals_scored"))
        stat.assists = _parse_int(raw.get("assists"))
        stat.xg = _parse_float(raw.get("expected_goals"))
        stat.xa = _parse_float(raw.get("expected_assists"))
        stat.saves = _parse_int(raw.get("saves"))
        stat.clean_sheets = _parse_int(raw.get("clean_sheets"))
        stat.source_updated_at = now
        updated.append(stat)

    db.commit()
    return updated
