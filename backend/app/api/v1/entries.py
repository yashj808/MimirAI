import asyncio
import json
import logging
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import delete, desc, select
from sqlalchemy.orm import Session

from app.adapters.fpl_client import FPLAdapterError, FPLClient, FPLNotFoundError
from app.config import settings
from app.db.models import DataSnapshot, EntrySquadCache, Gameweek, Player, Season
from app.db.session import get_db
from app.schemas.squad import (
    ActiveEntryResponse,
    ChipName,
    EntrySquadResponse,
    SquadPick,
    SquadState,
    UsedChip,
)
from app.services.rules import calculate_selling_price

logger = logging.getLogger(__name__)
router = APIRouter()

SESSION_COOKIE_NAME = "mimir_sid"
ENTRY_CACHE_CALC_VERSION = 4
_SESSION_KEY_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
_SQLITE_MAX_INT = 9_223_372_036_854_775_807

FPL_CHIP_NAME_MAP: dict[str, ChipName] = {
    "wildcard": "wildcard",
    "freehit": "free_hit",
    "3xc": "triple_captain",
    "bboost": "bench_boost",
}


def _as_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def _get_session_key(request: Request) -> Optional[str]:
    raw = request.cookies.get(SESSION_COOKIE_NAME)
    if not raw or not _SESSION_KEY_RE.fullmatch(raw):
        return None
    return raw


def _apply_private_no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Cookie"


def _ensure_session_cookie(request: Request, response: Response) -> str:
    existing = _get_session_key(request)
    if existing:
        return existing
    sid = secrets.token_urlsafe(32)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=sid,
        max_age=max(1, settings.entry_cache_ttl_days) * 86400,
        httponly=True,
        samesite="lax",
        secure=settings.is_production,
        path="/",
    )
    return sid


def purge_expired_entry_cache(db: Session, now: Optional[datetime] = None) -> int:
    """Remove cached fpl_id entries whose 7-day TTL has expired via indexed SQL DELETE."""
    ref = _as_utc(now or datetime.now(timezone.utc))
    ref_naive = ref.replace(tzinfo=None)
    result = db.execute(
        delete(EntrySquadCache).where(
            (EntrySquadCache.expires_at <= ref) | (EntrySquadCache.expires_at <= ref_naive)
        ),
        execution_options={"synchronize_session": False},
    )
    removed = int(result.rowcount or 0)
    if removed:
        db.commit()
    return removed


def _resolve_current_gameweek(
    db: Session,
    season: Optional[Season],
    now: Optional[datetime] = None,
) -> Optional[int]:
    """
    Resolve the latest gameweek whose deadline has passed (current active GW).
    Uses Gameweek.is_current and any GW with deadline_at <= now so post-deadline
    caches are invalidated immediately even before bootstrap-static flips is_current.
    """
    stmt = select(Gameweek)
    if season is not None:
        stmt = stmt.where(Gameweek.season_id == season.id)
    gws = db.scalars(stmt).all()
    if not gws:
        return None

    ref = _as_utc(now or datetime.now(timezone.utc))
    latest: Optional[int] = None
    for gw in gws:
        if gw.is_current or gw.finished:
            latest = gw.number if latest is None else max(latest, gw.number)
        if gw.deadline_at is not None and _as_utc(gw.deadline_at) <= ref:
            latest = gw.number if latest is None else max(latest, gw.number)
    return latest


def _resolve_next_gameweek(db: Session, season: Optional[Season]) -> int:
    """Resolve the next gameweek to start the planner on when an fpl_id exists."""
    nxt_stmt = select(Gameweek).where(Gameweek.is_next.is_(True))
    cur_stmt = select(Gameweek).where(Gameweek.is_current.is_(True))
    if season is not None:
        nxt_stmt = nxt_stmt.where(Gameweek.season_id == season.id)
        cur_stmt = cur_stmt.where(Gameweek.season_id == season.id)

    nxt = db.scalar(nxt_stmt)
    if nxt is not None:
        return nxt.number
    cur = db.scalar(cur_stmt)
    if cur is not None:
        return min(settings.total_gameweeks, cur.number + 1)
    return 1


def _is_cache_behind_deadline(
    cached: EntrySquadCache,
    latest_deadline_gw: Optional[int],
) -> bool:
    """Return True when a newer GW deadline has passed since this squad was cached."""
    if latest_deadline_gw is None:
        return False
    return cached.gameweek < latest_deadline_gw


def _is_cache_calc_outdated(cached: EntrySquadCache) -> bool:
    """Return True when this cached row was computed by an older FT/squad calculation version."""
    return int(getattr(cached, "calc_version", 1) or 1) < ENTRY_CACHE_CALC_VERSION


def _is_cached_free_hit_week(cached: EntrySquadCache, requested_gw: int) -> bool:
    """Return True when requested_gw is a Free Hit week (so cache holds reverted picks, not FH picks)."""
    try:
        raw_chips = json.loads(cached.used_chips_json or "[]")
    except Exception:
        return False
    return requested_gw in _extract_free_hit_events(raw_chips)


def _needs_cache_refresh(
    cached: EntrySquadCache,
    latest_deadline_gw: Optional[int],
) -> bool:
    """Return True when a cached squad row must be re-fetched from upstream FPL."""
    return _is_cache_calc_outdated(cached) or _is_cache_behind_deadline(
        cached, latest_deadline_gw
    )


def _snapshot_freshness(db: Session) -> tuple[Optional[datetime], bool]:
    latest_ok = db.scalar(
        select(DataSnapshot)
        .where(DataSnapshot.status == "ok")
        .order_by(desc(DataSnapshot.fetched_at))
        .limit(1)
    )
    latest_any = db.scalar(select(DataSnapshot).order_by(desc(DataSnapshot.fetched_at)).limit(1))
    is_stale = latest_any is None or latest_any.status != "ok"
    return (latest_ok.fetched_at if latest_ok else None), is_stale


def _deserialize_cached_entry(
    row: EntrySquadCache,
    data_as_of: Optional[datetime],
    is_stale: bool,
) -> EntrySquadResponse:
    squad = SquadState.model_validate_json(row.squad_json)
    raw_chips = json.loads(row.used_chips_json or "[]")
    used_chips = [UsedChip.model_validate(item) for item in raw_chips]
    return EntrySquadResponse(
        entry_id=row.entry_id,
        entry_name=row.entry_name,
        gameweek=row.gameweek,
        squad=squad,
        used_chips=used_chips,
        data_as_of=data_as_of,
        is_stale=is_stale,
    )


def _upsert_entry_cache(
    db: Session,
    season_id: Optional[int],
    session_key: str,
    response: EntrySquadResponse,
    now: Optional[datetime] = None,
) -> EntrySquadCache:
    ts = _as_utc(now or datetime.now(timezone.utc))
    expires_at = ts + timedelta(days=max(1, settings.entry_cache_ttl_days))
    existing = db.scalar(
        select(EntrySquadCache).where(
            EntrySquadCache.session_key == session_key,
            EntrySquadCache.entry_id == response.entry_id,
        )
    )
    squad_json = response.squad.model_dump_json()
    used_chips_json = json.dumps([c.model_dump() for c in response.used_chips])

    if existing is None:
        existing = EntrySquadCache(
            season_id=season_id,
            session_key=session_key,
            entry_id=response.entry_id,
            entry_name=response.entry_name,
            gameweek=response.gameweek,
            squad_json=squad_json,
            used_chips_json=used_chips_json,
            calc_version=ENTRY_CACHE_CALC_VERSION,
            cached_at=ts,
            expires_at=expires_at,
        )
        db.add(existing)
    else:
        existing.season_id = season_id
        existing.entry_name = response.entry_name
        existing.gameweek = response.gameweek
        existing.squad_json = squad_json
        existing.used_chips_json = used_chips_json
        existing.calc_version = ENTRY_CACHE_CALC_VERSION
        existing.cached_at = ts
        existing.expires_at = expires_at

    db.commit()
    db.refresh(existing)
    return existing


def _extract_free_hit_events(raw_chips: object) -> set[int]:
    """Return all valid gameweek numbers where a Free Hit chip was played."""
    if not isinstance(raw_chips, list):
        return set()
    events: set[int] = set()
    for item in raw_chips:
        if not isinstance(item, dict):
            continue
        raw_name = str(item.get("name") or "").strip().lower()
        if raw_name not in {"freehit", "free_hit"}:
            continue
        raw_ev = item.get("event")
        if raw_ev is None or isinstance(raw_ev, bool):
            continue
        try:
            ev = int(raw_ev)
        except (TypeError, ValueError):
            continue
        if 1 <= ev <= settings.total_gameweeks:
            events.add(ev)
    return events


def _extract_wildcard_events(raw_chips: object) -> list[int]:
    """Return sorted unique gameweek numbers where a Wildcard chip was played."""
    if not isinstance(raw_chips, list):
        return []
    events: set[int] = set()
    for item in raw_chips:
        if not isinstance(item, dict):
            continue
        raw_name = str(item.get("name") or "").strip().lower()
        if raw_name != "wildcard":
            continue
        raw_ev = item.get("event")
        if raw_ev is None or isinstance(raw_ev, bool):
            continue
        try:
            ev = int(raw_ev)
        except (TypeError, ValueError):
            continue
        if 1 <= ev <= settings.total_gameweeks:
            events.add(ev)
    return sorted(events)


async def _reconstruct_pick_prices(
    *,
    entry_id: int,
    raw_picks: list[dict],
    picks_gw: int,
    started_event: int,
    chips_for_calc: list[dict],
    free_hit_events: set[int],
    player_by_fpl_id: dict[int, Player],
    fpl_client: FPLClient,
) -> dict[int, tuple[int, int]]:
    """
    Reconstruct personal (purchase_price, selling_price) for each owned player using
    public read-only FPL endpoints (matching Official FPL's Transfers pitch selling prices).
    Best-effort: returns {} on upstream failure and preserves None for unknown prices.
    """
    try:
        transfers = await fpl_client.fetch_entry_transfers(entry_id)
    except (FPLNotFoundError, FPLAdapterError) as exc:
        logger.debug("Skipping pick price reconstruction for entry_id=%s: %s", entry_id, exc)
        return {}

    latest_transfer_in: dict[int, tuple[int, int]] = {}
    valid_transfers: list[dict] = [t for t in transfers if isinstance(t, dict)]
    valid_transfers.sort(key=lambda t: (int(t.get("event") or 0), str(t.get("time") or "")))
    for tr in valid_transfers:
        raw_ev = tr.get("event")
        raw_el = tr.get("element_in")
        raw_cost = tr.get("element_in_cost")
        if (
            raw_ev is None
            or raw_el is None
            or raw_cost is None
            or isinstance(raw_ev, bool)
            or isinstance(raw_el, bool)
            or isinstance(raw_cost, bool)
        ):
            continue
        try:
            ev = int(raw_ev)
            el_id = int(raw_el)
            cost = int(raw_cost)
        except (TypeError, ValueError):
            continue
        if ev <= picks_gw and ev not in free_hit_events and cost > 0:
            latest_transfer_in[el_id] = (ev, cost)

    # Identify players brought in during any Wildcard gameweek (not listed in /transfers/)
    latest_wc_in: dict[int, int] = {}
    for wc_gw in _extract_wildcard_events(chips_for_calc):
        if not (started_event < wc_gw <= picks_gw):
            continue
        prev_gw = wc_gw - 1
        while prev_gw >= started_event and prev_gw in free_hit_events:
            prev_gw -= 1
        if prev_gw < started_event:
            continue
        try:
            wc_picks_data, prev_picks_data = await asyncio.gather(
                fpl_client.fetch_entry_picks(entry_id, wc_gw),
                fpl_client.fetch_entry_picks(entry_id, prev_gw),
            )
        except (FPLNotFoundError, FPLAdapterError):
            continue
        wc_ids = {
            int(p["element"])
            for p in wc_picks_data.get("picks", [])
            if isinstance(p, dict) and p.get("element") is not None
        }
        prev_ids = {
            int(p["element"])
            for p in prev_picks_data.get("picks", [])
            if isinstance(p, dict) and p.get("element") is not None
        }
        for eid in wc_ids - prev_ids:
            latest_wc_in[eid] = wc_gw

    purchase_by_fpl_id: dict[int, int] = {}
    summary_lookups: list[tuple[int, int]] = []

    for item in raw_picks:
        raw_el = item.get("element")
        if raw_el is None or isinstance(raw_el, bool):
            continue
        try:
            eid = int(raw_el)
        except (TypeError, ValueError):
            continue
        player = player_by_fpl_id.get(eid)
        if player is None:
            continue

        tr_info = latest_transfer_in.get(eid)
        wc_gw = latest_wc_in.get(eid)

        if tr_info is not None and (wc_gw is None or tr_info[0] > wc_gw):
            purchase_by_fpl_id[eid] = tr_info[1]
        elif wc_gw is not None:
            summary_lookups.append((eid, wc_gw))
        elif started_event == 1 and player.cost_change_start is not None:
            purchase = player.price - player.cost_change_start
            if purchase > 0:
                purchase_by_fpl_id[eid] = purchase
        else:
            summary_lookups.append((eid, max(1, started_event)))

    if summary_lookups:
        results = await asyncio.gather(
            *(fpl_client.fetch_element_summary(eid) for eid, _gw in summary_lookups),
            return_exceptions=True,
        )
        for (eid, acq_gw), summary in zip(summary_lookups, results):
            if isinstance(summary, BaseException) or not isinstance(summary, dict):
                continue
            history = summary.get("history")
            if not isinstance(history, list):
                continue
            matched_val: Optional[int] = None
            fallback_row: Optional[tuple[int, int]] = None
            for row in history:
                if not isinstance(row, dict):
                    continue
                raw_round = row.get("round")
                raw_value = row.get("value")
                if raw_round is None or raw_value is None or isinstance(raw_round, bool) or isinstance(raw_value, bool):
                    continue
                try:
                    rnd = int(raw_round)
                    val = int(raw_value)
                except (TypeError, ValueError):
                    continue
                if val <= 0:
                    continue
                if rnd == acq_gw:
                    matched_val = val
                    break
                if rnd > acq_gw and (fallback_row is None or rnd < fallback_row[0]):
                    fallback_row = (rnd, val)
            if matched_val is not None:
                purchase_by_fpl_id[eid] = matched_val
            elif fallback_row is not None:
                purchase_by_fpl_id[eid] = fallback_row[1]

    reconstructed: dict[int, tuple[int, int]] = {}
    for eid, purchase in purchase_by_fpl_id.items():
        player = player_by_fpl_id.get(eid)
        if player is None or purchase <= 0:
            continue
        selling = calculate_selling_price(purchase, player.price)
        reconstructed[eid] = (purchase, selling)
    return reconstructed


def _parse_used_chips(raw_chips: object) -> list[UsedChip]:
    """Normalize official FPL history['chips'] entries into UsedChip list."""
    if not isinstance(raw_chips, list):
        return []
    parsed: list[UsedChip] = []
    for item in raw_chips:
        if not isinstance(item, dict):
            continue
        raw_name = str(item.get("name") or "").strip().lower()
        mapped = FPL_CHIP_NAME_MAP.get(raw_name)
        raw_event = item.get("event")
        if mapped is None or raw_event is None:
            continue
        try:
            ev = int(raw_event)
        except (TypeError, ValueError):
            continue
        if 1 <= ev <= settings.total_gameweeks:
            parsed.append(UsedChip(name=mapped, event=ev))
    parsed.sort(key=lambda c: c.event)
    return parsed


def get_fpl_client() -> FPLClient:
    return FPLClient()


def _estimate_free_transfers(
    current_history: list[dict],
    chips: list[dict] | None = None,
    *,
    current_gameweek: int | None = None,
    next_gameweek: int | None = None,
) -> int:
    """
    Estimate available free transfers entering next_gameweek using modern 5-FT rollover rules.

    - Starts at 1 FT after the manager's starting gameweek.
    - Preserves banked FTs on Wildcard / Free Hit gameweeks without incrementing.
    - On standard gameweeks, rolls remaining = max(0, ft - transfers) and next_ft = min(max_ft, remaining + 1).
    - Preserves None/bool/invalid event_transfers as unknown (never coerces to 0).
    """
    max_ft = max(1, settings.max_free_transfers)

    if current_gameweek is not None:
        max_event: int | None = current_gameweek
    elif next_gameweek is not None:
        max_event = max(0, next_gameweek - 1)
    else:
        max_event = None

    ordered: list[tuple[int, dict]] = []
    for row in current_history:
        if not isinstance(row, dict):
            continue
        raw_event = row.get("event")
        if raw_event is None or isinstance(raw_event, bool):
            continue
        try:
            event_num = int(raw_event)
        except (TypeError, ValueError):
            continue
        if not (1 <= event_num <= settings.total_gameweeks):
            continue
        if max_event is not None and event_num > max_event:
            continue
        ordered.append((event_num, row))

    if not ordered:
        return 1

    ordered.sort(key=lambda item: item[0])

    ft_preserving_chip_events: set[int] = set()
    for item in chips or []:
        if not isinstance(item, dict):
            continue
        raw_name = str(item.get("name") or "").strip().lower()
        if raw_name not in {"wildcard", "freehit", "free_hit"}:
            continue
        raw_ev = item.get("event")
        if raw_ev is None or isinstance(raw_ev, bool):
            continue
        try:
            ev = int(raw_ev)
        except (TypeError, ValueError):
            continue
        if ev >= 1:
            ft_preserving_chip_events.add(ev)

    ft = 1
    for idx, (event_num, row) in enumerate(ordered):
        if idx == 0 or event_num <= 1:
            ft = 1
            continue
        if event_num in ft_preserving_chip_events:
            ft = min(max_ft, max(1, ft))
            continue

        raw_transfers = row.get("event_transfers")
        if raw_transfers is None or isinstance(raw_transfers, bool):
            ft = min(max_ft, max(1, ft))
            continue
        try:
            parsed_transfers = int(raw_transfers)
        except (TypeError, ValueError):
            ft = min(max_ft, max(1, ft))
            continue

        transfers = max(0, parsed_transfers)
        remaining = max(0, ft - transfers)
        ft = min(max_ft, remaining + 1)

    return max(1, min(max_ft, ft))


async def _fetch_and_cache_entry_squad(
    *,
    entry_id: int,
    session_key: str,
    season: Optional[Season],
    gameweek: Optional[int],
    db: Session,
    fpl_client: FPLClient,
) -> tuple[EntrySquadResponse, Optional[EntrySquadCache]]:
    """Fetch the latest public FPL squad for entry_id and upsert the 7-day session cache."""
    data_as_of, is_stale = _snapshot_freshness(db)
    player_stmt = select(Player)
    if season is not None:
        player_stmt = player_stmt.where(Player.season_id == season.id)

    players = db.scalars(player_stmt).all()
    if not players:
        raise HTTPException(
            status_code=503,
            detail="FPL player data is not ready yet. Please try again shortly.",
        )
    player_by_fpl_id = {p.fpl_id: p for p in players}

    try:
        entry_data = await fpl_client.fetch_entry(entry_id)
        history_data = await fpl_client.fetch_entry_history(entry_id)
    except FPLNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"FPL entry {entry_id} not found.") from exc
    except FPLAdapterError as exc:
        logger.warning("Upstream FPL entry fetch failed for entry_id=%s: %s", entry_id, exc)
        raise HTTPException(
            status_code=502,
            detail="Upstream FPL service is temporarily unavailable.",
        ) from exc

    target_gw = gameweek
    if target_gw is None:
        raw_current_event = entry_data.get("current_event")
        if raw_current_event is not None:
            try:
                parsed_ev = int(raw_current_event)
                if 1 <= parsed_ev <= settings.total_gameweeks:
                    target_gw = parsed_ev
            except (TypeError, ValueError):
                target_gw = None

    if target_gw is None:
        cur_stmt = select(Gameweek).where(Gameweek.is_current.is_(True))
        nxt_stmt = select(Gameweek).where(Gameweek.is_next.is_(True))
        if season is not None:
            cur_stmt = cur_stmt.where(Gameweek.season_id == season.id)
            nxt_stmt = nxt_stmt.where(Gameweek.season_id == season.id)
        cur = db.scalar(cur_stmt)
        if cur is not None:
            target_gw = cur.number
        else:
            nxt = db.scalar(nxt_stmt)
            if nxt is not None:
                target_gw = nxt.number

    if target_gw is None:
        raise HTTPException(
            status_code=404,
            detail=f"No gameweek picks available yet for entry {entry_id}.",
        )

    raw_chips_obj = history_data.get("chips", [])
    chips_for_calc: list[dict] = (
        [item for item in raw_chips_obj if isinstance(item, dict)]
        if isinstance(raw_chips_obj, list)
        else []
    )
    free_hit_events = _extract_free_hit_events(chips_for_calc)

    # Under official FPL rules, after a Free Hit gameweek the squad and bank
    # revert to the most recent prior non-Free-Hit gameweek for planning the next GW.
    # Only revert on default live-squad import (gameweek is None); explicit ?gameweek=N
    # requests continue to return that specific gameweek's picks.
    picks_gw = target_gw
    if gameweek is None and target_gw in free_hit_events and target_gw > 1:
        candidate_gw = target_gw - 1
        while candidate_gw >= 1 and candidate_gw in free_hit_events:
            candidate_gw -= 1
        if candidate_gw >= 1:
            picks_gw = candidate_gw

    try:
        picks_data = await fpl_client.fetch_entry_picks(entry_id, picks_gw)
    except FPLNotFoundError as exc:
        if picks_gw != target_gw:
            # Fallback if manager joined mid-season on a Free Hit GW and has no prior picks
            picks_gw = target_gw
            try:
                picks_data = await fpl_client.fetch_entry_picks(entry_id, target_gw)
            except FPLNotFoundError as inner_exc:
                raise HTTPException(
                    status_code=404,
                    detail=f"Picks for entry {entry_id} in GW{target_gw} not found.",
                ) from inner_exc
            except FPLAdapterError as inner_exc:
                logger.warning(
                    "Upstream FPL picks fetch failed for entry_id=%s gw=%s: %s",
                    entry_id,
                    target_gw,
                    inner_exc,
                )
                raise HTTPException(
                    status_code=502,
                    detail="Upstream FPL service is temporarily unavailable.",
                ) from inner_exc
        else:
            raise HTTPException(
                status_code=404,
                detail=f"Picks for entry {entry_id} in GW{target_gw} not found.",
            ) from exc
    except FPLAdapterError as exc:
        logger.warning(
            "Upstream FPL picks fetch failed for entry_id=%s gw=%s: %s",
            entry_id,
            picks_gw,
            exc,
        )
        raise HTTPException(
            status_code=502,
            detail="Upstream FPL service is temporarily unavailable.",
        ) from exc

    # Catch the post-deadline window where picks["active_chip"] already shows "freehit"
    # before history["chips"] includes the event.
    active_chip_raw = str(picks_data.get("active_chip") or "").strip().lower()
    if gameweek is None and picks_gw == target_gw and active_chip_raw in {"freehit", "free_hit"}:
        if target_gw not in free_hit_events:
            free_hit_events.add(target_gw)
            chips_for_calc.append({"name": "freehit", "event": target_gw})
        candidate_gw = target_gw - 1
        while candidate_gw >= 1 and candidate_gw in free_hit_events:
            candidate_gw -= 1
        if candidate_gw >= 1:
            try:
                picks_data = await fpl_client.fetch_entry_picks(entry_id, candidate_gw)
                picks_gw = candidate_gw
            except (FPLNotFoundError, FPLAdapterError):
                # Keep target_gw picks if prior GW picks are unavailable
                pass

    raw_picks = picks_data.get("picks", [])
    if len(raw_picks) != 15:
        raise HTTPException(
            status_code=502,
            detail=f"Expected 15 picks for entry {entry_id} GW{picks_gw}, got {len(raw_picks)}.",
        )

    needs_price_reconstruction = any(
        item.get("purchase_price") is None or item.get("selling_price") is None
        for item in raw_picks
        if isinstance(item, dict)
    )
    started_event = 1
    raw_started = entry_data.get("started_event")
    if raw_started is not None and not isinstance(raw_started, bool):
        try:
            parsed_started = int(raw_started)
            if 1 <= parsed_started <= settings.total_gameweeks:
                started_event = parsed_started
        except (TypeError, ValueError):
            started_event = 1

    reconstructed_prices: dict[int, tuple[int, int]] = {}
    if needs_price_reconstruction:
        reconstructed_prices = await _reconstruct_pick_prices(
            entry_id=entry_id,
            raw_picks=raw_picks,
            picks_gw=picks_gw,
            started_event=started_event,
            chips_for_calc=chips_for_calc,
            free_hit_events=free_hit_events,
            player_by_fpl_id=player_by_fpl_id,
            fpl_client=fpl_client,
        )

    squad_picks: list[SquadPick] = []
    for item in raw_picks:
        fpl_el_id = item.get("element")
        player = player_by_fpl_id.get(fpl_el_id)
        if player is None:
            raise HTTPException(
                status_code=422,
                detail="One or more players in this squad are not yet available in the current player pool. Please try again shortly.",
            )
        purchase_price = item.get("purchase_price")
        selling_price = item.get("selling_price")
        if fpl_el_id in reconstructed_prices:
            rec_purchase, rec_selling = reconstructed_prices[fpl_el_id]
            if purchase_price is None:
                purchase_price = rec_purchase
            if selling_price is None:
                selling_price = rec_selling
        squad_picks.append(
            SquadPick(
                player_id=player.id,
                position_in_squad=int(item["position"]),
                is_captain=bool(item.get("is_captain", False)),
                is_vice_captain=bool(item.get("is_vice_captain", False)),
                purchase_price=purchase_price,
                selling_price=selling_price,
            )
        )

    entry_history = picks_data.get("entry_history") or {}
    bank = int(entry_history.get("bank", entry_data.get("last_deadline_bank", 0)) or 0)

    next_gw = _resolve_next_gameweek(db, season)
    current_history = history_data.get("current", [])
    free_transfers = _estimate_free_transfers(
        current_history if isinstance(current_history, list) else [],
        chips_for_calc,
        current_gameweek=target_gw,
        next_gameweek=next_gw,
    )
    used_chips = _parse_used_chips(chips_for_calc)

    entry_response = EntrySquadResponse(
        entry_id=entry_id,
        entry_name=str(entry_data.get("name") or f"Entry {entry_id}"),
        gameweek=target_gw,
        squad=SquadState(picks=squad_picks, bank=bank, free_transfers=free_transfers),
        used_chips=used_chips,
        data_as_of=data_as_of,
        is_stale=is_stale,
    )
    cached_row: Optional[EntrySquadCache] = None
    if gameweek is None:
        cached_row = _upsert_entry_cache(
            db,
            season.id if season is not None else None,
            session_key,
            entry_response,
        )
    return entry_response, cached_row


@router.get("/entries/active", response_model=ActiveEntryResponse)
async def get_active_entry(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    fpl_client: FPLClient = Depends(get_fpl_client),
) -> ActiveEntryResponse:
    """
    Return the caller's active cached fpl_id entry (scoped by HttpOnly session cookie)
    if valid within the 7-day TTL, starting at the next gameweek. Automatically re-syncs
    with the live FPL API if a newer GW deadline has passed since the entry was cached.
    """
    _apply_private_no_store(response)
    purge_expired_entry_cache(db)
    season = db.scalar(select(Season).where(Season.name == settings.season_name))
    start_gw = _resolve_next_gameweek(db, season)
    latest_deadline_gw = _resolve_current_gameweek(db, season)
    session_key = _get_session_key(request)

    if session_key is None:
        return ActiveEntryResponse(
            has_active_entry=False,
            start_gameweek=start_gw,
            entry=None,
            expires_at=None,
        )

    stmt = (
        select(EntrySquadCache)
        .where(EntrySquadCache.session_key == session_key)
        .order_by(desc(EntrySquadCache.cached_at))
        .limit(1)
    )
    if season is not None:
        stmt = (
            select(EntrySquadCache)
            .where(
                EntrySquadCache.session_key == session_key,
                (EntrySquadCache.season_id == season.id) | (EntrySquadCache.season_id.is_(None)),
            )
            .order_by(desc(EntrySquadCache.cached_at))
            .limit(1)
        )
    cached = db.scalar(stmt)
    if cached is None:
        return ActiveEntryResponse(
            has_active_entry=False,
            start_gameweek=start_gw,
            entry=None,
            expires_at=None,
        )

    # Auto-sync live FPL squad whenever a GW deadline has passed or FT calculation version changed
    if _needs_cache_refresh(cached, latest_deadline_gw):
        try:
            fresh_resp, fresh_row = await _fetch_and_cache_entry_squad(
                entry_id=cached.entry_id,
                session_key=session_key,
                season=season,
                gameweek=None,
                db=db,
                fpl_client=fpl_client,
            )
            return ActiveEntryResponse(
                has_active_entry=True,
                start_gameweek=start_gw,
                entry=fresh_resp,
                expires_at=fresh_row.expires_at if fresh_row is not None else None,
            )
        except HTTPException as exc:
            logger.warning(
                "Post-deadline auto-sync failed for entry_id=%s (cached GW%s, deadline GW%s): %s",
                cached.entry_id,
                cached.gameweek,
                latest_deadline_gw,
                exc.detail,
            )
            data_as_of, _ = _snapshot_freshness(db)
            try:
                stale_resp = _deserialize_cached_entry(cached, data_as_of, is_stale=True)
                return ActiveEntryResponse(
                    has_active_entry=True,
                    start_gameweek=start_gw,
                    entry=stale_resp,
                    expires_at=cached.expires_at,
                )
            except Exception:
                db.delete(cached)
                db.commit()
                return ActiveEntryResponse(
                    has_active_entry=False,
                    start_gameweek=start_gw,
                    entry=None,
                    expires_at=None,
                )

    data_as_of, is_stale = _snapshot_freshness(db)
    try:
        entry_resp = _deserialize_cached_entry(cached, data_as_of, is_stale)
    except Exception:
        logger.warning("Corrupted EntrySquadCache row deleted for entry_id=%s", cached.entry_id)
        db.delete(cached)
        db.commit()
        return ActiveEntryResponse(
            has_active_entry=False,
            start_gameweek=start_gw,
            entry=None,
            expires_at=None,
        )

    return ActiveEntryResponse(
        has_active_entry=True,
        start_gameweek=start_gw,
        entry=entry_resp,
        expires_at=cached.expires_at,
    )


@router.delete("/entries/active")
def clear_active_entry(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> dict[str, int]:
    """Clear only the caller's cached fpl_id entries so the app returns to its neutral state."""
    _apply_private_no_store(response)
    session_key = _get_session_key(request)
    if session_key is None:
        return {"cleared": 0}
    rows = db.scalars(
        select(EntrySquadCache).where(EntrySquadCache.session_key == session_key)
    ).all()
    count = len(rows)
    for row in rows:
        db.delete(row)
    if count:
        db.commit()
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        httponly=True,
        samesite="lax",
        secure=settings.is_production,
    )
    return {"cleared": count}


@router.get("/entries/{entry_id}/squad", response_model=EntrySquadResponse)
async def get_entry_squad(
    entry_id: int,
    request: Request,
    response: Response,
    gameweek: Optional[int] = Query(default=None, ge=1, le=38),
    refresh: bool = Query(default=False),
    db: Session = Depends(get_db),
    fpl_client: FPLClient = Depends(get_fpl_client),
) -> EntrySquadResponse:
    """
    Import a public FPL squad by entry ID (read-only), cached per session in SQLite for 7 days
    and automatically invalidated whenever a new GW deadline passes.
    """
    _apply_private_no_store(response)
    if entry_id <= 0 or entry_id > _SQLITE_MAX_INT:
        raise HTTPException(status_code=400, detail="entry_id must be a positive 64-bit integer.")

    purge_expired_entry_cache(db)
    season = db.scalar(select(Season).where(Season.name == settings.season_name))
    latest_deadline_gw = _resolve_current_gameweek(db, season)
    data_as_of, is_stale = _snapshot_freshness(db)
    session_key = _ensure_session_cookie(request, response)

    cached: Optional[EntrySquadCache] = None
    if not refresh:
        cached = db.scalar(
            select(EntrySquadCache).where(
                EntrySquadCache.session_key == session_key,
                EntrySquadCache.entry_id == entry_id,
            )
        )
        cache_matches_request = (
            cached is not None
            and not _is_cache_calc_outdated(cached)
            and (
                (
                    gameweek is not None
                    and cached.gameweek == gameweek
                    and not _is_cached_free_hit_week(cached, gameweek)
                )
                or (gameweek is None and not _is_cache_behind_deadline(cached, latest_deadline_gw))
            )
        )
        if cache_matches_request and cached is not None:
            try:
                return _deserialize_cached_entry(cached, data_as_of, is_stale)
            except Exception:
                logger.warning("Corrupted EntrySquadCache row deleted for entry_id=%s", cached.entry_id)
                db.delete(cached)
                db.commit()
                cached = None

    try:
        entry_response, _ = await _fetch_and_cache_entry_squad(
            entry_id=entry_id,
            session_key=session_key,
            season=season,
            gameweek=gameweek,
            db=db,
            fpl_client=fpl_client,
        )
        return entry_response
    except HTTPException as exc:
        # If upstream failed transiently during a post-deadline auto-refresh, serve stale cache
        if cached is not None and gameweek is None and exc.status_code in (502, 503):
            logger.warning(
                "Serving stale cached squad for entry_id=%s (GW%s) after upstream error: %s",
                entry_id,
                cached.gameweek,
                exc.detail,
            )
            try:
                return _deserialize_cached_entry(cached, data_as_of, is_stale=True)
            except Exception:
                pass
        raise
