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

logger = logging.getLogger(__name__)
router = APIRouter()

SESSION_COOKIE_NAME = "mimir_sid"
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
    # Also handle naive UTC timestamps stored by SQLite
    ref_naive = ref.replace(tzinfo=None)
    result = db.execute(
        delete(EntrySquadCache).where(
            (EntrySquadCache.expires_at <= ref) | (EntrySquadCache.expires_at <= ref_naive)
        )
    )
    removed = int(result.rowcount or 0)
    if removed:
        db.commit()
    return removed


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
        existing.cached_at = ts
        existing.expires_at = expires_at

    db.commit()
    db.refresh(existing)
    return existing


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


def _estimate_free_transfers(current_history: list[dict]) -> int:
    """Estimate available free transfers anchored at GW1=1, rolling +1 on 0-transfer GWs."""
    ordered = sorted(current_history, key=lambda row: int(row.get("event") or 0))
    ft = 1
    for row in ordered:
        event_num = int(row.get("event") or 0)
        if event_num <= 1:
            ft = 1
            continue
        if row.get("event_transfers") == 0:
            ft = min(settings.max_free_transfers, ft + 1)
        else:
            ft = 1
    return max(1, min(settings.max_free_transfers, ft))


@router.get("/entries/active", response_model=ActiveEntryResponse)
def get_active_entry(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> ActiveEntryResponse:
    """
    Return the caller's active cached fpl_id entry (scoped by HttpOnly session cookie)
    if valid within the 7-day TTL, starting at the next gameweek; otherwise return neutral state.
    """
    _apply_private_no_store(response)
    purge_expired_entry_cache(db)
    season = db.scalar(select(Season).where(Season.name == settings.season_name))
    start_gw = _resolve_next_gameweek(db, season)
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
    """Import a public FPL squad by entry ID (read-only), cached per session in SQLite for 7 days."""
    _apply_private_no_store(response)
    if entry_id <= 0 or entry_id > _SQLITE_MAX_INT:
        raise HTTPException(status_code=400, detail="entry_id must be a positive 64-bit integer.")

    purge_expired_entry_cache(db)
    season = db.scalar(select(Season).where(Season.name == settings.season_name))
    data_as_of, is_stale = _snapshot_freshness(db)
    session_key = _ensure_session_cookie(request, response)

    if not refresh:
        cached = db.scalar(
            select(EntrySquadCache).where(
                EntrySquadCache.session_key == session_key,
                EntrySquadCache.entry_id == entry_id,
            )
        )
        if cached is not None and (gameweek is None or cached.gameweek == gameweek):
            try:
                return _deserialize_cached_entry(cached, data_as_of, is_stale)
            except Exception:
                db.delete(cached)
                db.commit()

    player_stmt = select(Player)
    if season is not None:
        player_stmt = player_stmt.where(Player.season_id == season.id)

    players = db.scalars(player_stmt).all()
    if not players:
        raise HTTPException(
            status_code=503,
            detail="No player snapshot ingested yet. Refresh FPL data before importing an entry.",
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

    try:
        picks_data = await fpl_client.fetch_entry_picks(entry_id, target_gw)
    except FPLNotFoundError as exc:
        raise HTTPException(
            status_code=404,
            detail=f"Picks for entry {entry_id} in GW{target_gw} not found.",
        ) from exc
    except FPLAdapterError as exc:
        logger.warning(
            "Upstream FPL picks fetch failed for entry_id=%s gw=%s: %s",
            entry_id,
            target_gw,
            exc,
        )
        raise HTTPException(
            status_code=502,
            detail="Upstream FPL service is temporarily unavailable.",
        ) from exc

    raw_picks = picks_data.get("picks", [])
    if len(raw_picks) != 15:
        raise HTTPException(
            status_code=502,
            detail=f"Expected 15 picks for entry {entry_id} GW{target_gw}, got {len(raw_picks)}.",
        )

    squad_picks: list[SquadPick] = []
    for item in raw_picks:
        fpl_el_id = item.get("element")
        player = player_by_fpl_id.get(fpl_el_id)
        if player is None:
            raise HTTPException(
                status_code=422,
                detail=f"FPL element {fpl_el_id} not found in local player snapshot. Try refreshing data.",
            )
        squad_picks.append(
            SquadPick(
                player_id=player.id,
                position_in_squad=int(item["position"]),
                is_captain=bool(item.get("is_captain", False)),
                is_vice_captain=bool(item.get("is_vice_captain", False)),
                purchase_price=item.get("purchase_price"),
                selling_price=item.get("selling_price"),
            )
        )

    entry_history = picks_data.get("entry_history") or {}
    bank = int(entry_history.get("bank", entry_data.get("last_deadline_bank", 0)) or 0)

    current_history = history_data.get("current", [])
    free_transfers = _estimate_free_transfers(current_history if isinstance(current_history, list) else [])
    used_chips = _parse_used_chips(history_data.get("chips"))

    entry_response = EntrySquadResponse(
        entry_id=entry_id,
        entry_name=str(entry_data.get("name") or f"Entry {entry_id}"),
        gameweek=target_gw,
        squad=SquadState(picks=squad_picks, bank=bank, free_transfers=free_transfers),
        used_chips=used_chips,
        data_as_of=data_as_of,
        is_stale=is_stale,
    )
    _upsert_entry_cache(
        db,
        season.id if season is not None else None,
        session_key,
        entry_response,
    )
    return entry_response
