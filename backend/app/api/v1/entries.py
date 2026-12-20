from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.adapters.fpl_client import FPLAdapterError, FPLClient, FPLNotFoundError
from app.config import settings
from app.db.models import DataSnapshot, Gameweek, Player, Season
from app.db.session import get_db
from app.schemas.squad import ChipName, EntrySquadResponse, SquadPick, SquadState, UsedChip

router = APIRouter()

FPL_CHIP_NAME_MAP: dict[str, ChipName] = {
    "wildcard": "wildcard",
    "freehit": "free_hit",
    "3xc": "triple_captain",
    "bboost": "bench_boost",
}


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


@router.get("/entries/{entry_id}/squad", response_model=EntrySquadResponse)
async def get_entry_squad(
    entry_id: int,
    gameweek: Optional[int] = Query(default=None, ge=1, le=38),
    db: Session = Depends(get_db),
    fpl_client: FPLClient = Depends(get_fpl_client),
) -> EntrySquadResponse:
    """Import a public FPL squad by entry ID (read-only)."""
    if entry_id <= 0:
        raise HTTPException(status_code=400, detail="entry_id must be a positive integer.")

    season = db.scalar(select(Season).where(Season.name == settings.season_name))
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
        raise HTTPException(status_code=502, detail=f"FPL API import failed: {exc}") from exc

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
        raise HTTPException(status_code=502, detail=f"FPL API import failed: {exc}") from exc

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

    # Estimate free transfers conservatively from recent history if not explicitly exposed
    current_history = history_data.get("current", [])
    free_transfers = _estimate_free_transfers(current_history if isinstance(current_history, list) else [])
    used_chips = _parse_used_chips(history_data.get("chips"))

    latest_ok = db.scalar(
        select(DataSnapshot)
        .where(DataSnapshot.status == "ok")
        .order_by(desc(DataSnapshot.fetched_at))
        .limit(1)
    )
    latest_any = db.scalar(select(DataSnapshot).order_by(desc(DataSnapshot.fetched_at)).limit(1))
    is_stale = latest_any is None or latest_any.status != "ok"

    return EntrySquadResponse(
        entry_id=entry_id,
        entry_name=str(entry_data.get("name") or f"Entry {entry_id}"),
        gameweek=target_gw,
        squad=SquadState(picks=squad_picks, bank=bank, free_transfers=free_transfers),
        used_chips=used_chips,
        data_as_of=latest_ok.fetched_at if latest_ok else None,
        is_stale=is_stale,
    )
