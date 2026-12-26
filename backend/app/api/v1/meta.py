import asyncio
import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from app.adapters.fpl_client import FPLAdapterError, FPLClient
from app.config import settings
from app.db.models import (
    DataSnapshot,
    Fixture,
    Gameweek,
    Player,
    PlayerGameweekStat,
    Season,
    Team,
)
from app.db.session import get_db
from app.schemas.meta import (
    ArchitectureEdge,
    ArchitectureNode,
    DatabaseMetrics,
    MetaResponse,
    RouteInfo,
    SystemArchitectureResponse,
)
from app.services.refresh import refresh_fpl_data

logger = logging.getLogger(__name__)
router = APIRouter()
_refresh_lock = asyncio.Lock()


def get_meta_fpl_client() -> FPLClient:
    return FPLClient()


@router.get("/meta", response_model=MetaResponse)
def get_meta(db: Session = Depends(get_db)) -> MetaResponse:
    """Return current season, gameweek status, and data freshness."""
    season = db.scalar(select(Season).where(Season.name == settings.season_name))
    current_gw = None
    next_gw = None
    if season:
        cur = db.scalar(
            select(Gameweek).where(Gameweek.season_id == season.id, Gameweek.is_current.is_(True))
        )
        nxt = db.scalar(
            select(Gameweek).where(Gameweek.season_id == season.id, Gameweek.is_next.is_(True))
        )
        current_gw = cur.number if cur else None
        next_gw = nxt.number if nxt else None

    latest_ok = db.scalar(
        select(DataSnapshot)
        .where(DataSnapshot.status == "ok")
        .order_by(desc(DataSnapshot.fetched_at))
        .limit(1)
    )
    latest_any = db.scalar(
        select(DataSnapshot).order_by(desc(DataSnapshot.fetched_at)).limit(1)
    )

    is_stale = False
    stale_reason = None
    if latest_any and latest_any.status != "ok":
        is_stale = True
        stale_reason = (
            "Latest upstream refresh failed; serving cached data."
            if settings.is_production
            else (latest_any.error_message or "Latest upstream refresh failed; serving cached data.")
        )
    elif latest_ok is None:
        is_stale = True
        stale_reason = "No upstream snapshot ingested yet."

    data_as_of = latest_ok.fetched_at if latest_ok else None
    if data_as_of and data_as_of.tzinfo is None:
        data_as_of = data_as_of.replace(tzinfo=timezone.utc)

    return MetaResponse(
        season=settings.season_name,
        current_gameweek=current_gw,
        next_gameweek=next_gw,
        total_gameweeks=settings.total_gameweeks,
        data_as_of=data_as_of,
        is_stale=is_stale,
        stale_reason=stale_reason,
        parser_version=settings.parser_version,
    )


@router.post("/meta/refresh", response_model=MetaResponse)
async def trigger_refresh(db: Session = Depends(get_db)) -> MetaResponse:
    """Trigger an upstream FPL refresh (with singleflight lock & cooldown); falls back to cache on failure."""
    async with _refresh_lock:
        if settings.refresh_cooldown_seconds > 0 and settings.rate_limit_enabled:
            latest_ok = db.scalar(
                select(DataSnapshot)
                .where(DataSnapshot.status == "ok")
                .order_by(desc(DataSnapshot.fetched_at))
                .limit(1)
            )
            if latest_ok is not None:
                fetched = latest_ok.fetched_at
                if fetched.tzinfo is None:
                    fetched = fetched.replace(tzinfo=timezone.utc)
                if (datetime.now(timezone.utc) - fetched) < timedelta(seconds=settings.refresh_cooldown_seconds):
                    return get_meta(db)
        await refresh_fpl_data(db)
    return get_meta(db)


def _collect_routes(app: Any) -> list[RouteInfo]:
    collected: list[RouteInfo] = []
    paths = app.openapi().get("paths", {})
    for path, ops in paths.items():
        if not isinstance(ops, dict):
            continue
        methods = sorted(
            m.upper() for m in ops.keys() if m.lower() in {"get", "post", "put", "patch", "delete"}
        )
        if not methods:
            continue
        first_op = next(iter(ops.values()), {})
        op_name = first_op.get("operationId", "") if isinstance(first_op, dict) else ""
        collected.append(RouteInfo(path=str(path), methods=methods, name=str(op_name)))
    return collected


@router.get("/meta/architecture", response_model=SystemArchitectureResponse)
def get_system_architecture(
    request: Request,
    db: Session = Depends(get_db),
) -> SystemArchitectureResponse:
    """Developer observability endpoint returning live system topology, DB counts, routes, and Mermaid diagram."""
    if not settings.dev_endpoints_enabled:
        raise HTTPException(status_code=404, detail="Not found.")
    meta = get_meta(db)
    metrics = DatabaseMetrics(
        seasons=db.scalar(select(func.count()).select_from(Season)) or 0,
        gameweeks=db.scalar(select(func.count()).select_from(Gameweek)) or 0,
        teams=db.scalar(select(func.count()).select_from(Team)) or 0,
        players=db.scalar(select(func.count()).select_from(Player)) or 0,
        fixtures=db.scalar(select(func.count()).select_from(Fixture)) or 0,
        player_gameweek_stats=db.scalar(select(func.count()).select_from(PlayerGameweekStat)) or 0,
        data_snapshots=db.scalar(select(func.count()).select_from(DataSnapshot)) or 0,
    )

    routes = sorted(_collect_routes(request.app), key=lambda r: r.path)

    nodes = [
        ArchitectureNode(
            id="frontend",
            label="React + Vite + Gridline UI",
            layer="client",
            status="ok",
            description="Interactive GW1-GW38 Pitch, Homescreen (fpl_id import), Fixture Ticker, Players Pool, and Transfer Lab.",
            metrics_summary="Routes: /, /fixtures, /players",
        ),
        ArchitectureNode(
            id="localstorage",
            label="Browser localStorage",
            layer="client",
            status="ok",
            description="Persists active squad, per-GW transfers, chips, watchlist, and Custom FDR (overall/attack/defence) without requiring accounts.",
            metrics_summary="Key: fpl_planner_v2_state (JSON)",
        ),
        ArchitectureNode(
            id="api",
            label="FastAPI /api/v1 Router",
            layer="backend",
            status="ok",
            description="Typed Pydantic v2 request validation, CORS middleware, error status mapping (400/404/502/503), and OpenAPI schema.",
            metrics_summary=f"{len(routes)} registered endpoints",
        ),
        ArchitectureNode(
            id="rules",
            label="FPL Rules Engine",
            layer="service",
            status="ok",
            description="Enforces 15-player quotas (2/5/5/3), max 3 per club, starting XI formation, selling price math, FT rollover (1-5), hits (-4), and chips.",
            metrics_summary="SeasonRules (GW1-GW38)",
        ),
        ArchitectureNode(
            id="projection",
            label="Projection & Matchup Service",
            layer="service",
            status="ok",
            description="xP model blending expected minutes, shrunk xG/xA per 90, clean-sheet odds, fixture difficulty, and tactical matchup context.",
            metrics_summary="Outputs: xP, [low, high], drivers, components",
        ),
        ArchitectureNode(
            id="optimizer",
            label="Full-Season Optimizer",
            layer="service",
            status="ok",
            description="Precomputes horizon projections (GW1-GW38), enumerates legal 0-2 transfer plans, selects optimal XI + captain per GW, and ranks by net xP.",
            metrics_summary="Bounded search + legality validation",
        ),
        ArchitectureNode(
            id="refresh",
            label="Refresh Worker & Auto-Refresh",
            layer="ingestion",
            status="stale" if meta.is_stale else "ok",
            description="Startup + periodic background loop normalizing bootstrap-static, fixtures, and element-summary with exponential backoff.",
            metrics_summary=f"Auto: {'ON' if settings.enable_auto_refresh else 'OFF'} ({settings.refresh_interval_minutes}m)",
        ),
        ArchitectureNode(
            id="sqlite",
            label="SQLite (SQLAlchemy ORM)",
            layer="storage",
            status="ok",
            description="Normalized local snapshot store with stale-cache fallback and null preservation (never coercing unknown stats to 0).",
            metrics_summary=f"{metrics.players} players · {metrics.fixtures} fixtures · {metrics.data_snapshots} snapshots",
        ),
        ArchitectureNode(
            id="fpl_api",
            label="Public FPL API (Read-Only)",
            layer="external",
            status="stale" if meta.is_stale else "ok",
            description="Official Fantasy Premier League public read-only JSON endpoints (no passwords, cookies, or API keys required).",
            metrics_summary=settings.fpl_base_url,
        ),
    ]

    edges = [
        ArchitectureEdge(
            id="fe-ls",
            source="frontend",
            target="localstorage",
            label="Persist Client Plan & Custom FDR",
            protocol="Browser Storage API (JSON)",
            input_format="StoredPlannerState { squad, transfersByGw, chipsByGw, watchlistIds, customFdr }",
            output_format="Hydrated state on mount + live ComputedGwState per GW1..GW38",
        ),
        ArchitectureEdge(
            id="fe-api",
            source="frontend",
            target="api",
            label="Client Requests & Live Telemetry",
            protocol="HTTP / REST JSON",
            input_format="GET /meta, /players, /fixtures, /entries/{id}/squad, /projections?gameweek=N | POST /plans/optimize, /meta/refresh",
            output_format="Typed JSON envelopes with { data_as_of: ISO-8601, is_stale: bool } + domain payloads",
        ),
        ArchitectureEdge(
            id="api-rules",
            source="api",
            target="rules",
            label="Validate Squad & Apply Transfers",
            protocol="Python Service Call",
            input_format="(SquadState, TransferMove[], players_by_id, active_chip?)",
            output_format="(next_squad: SquadState, ft_used: int, hit_cost: int, rejection_reasons: str[])",
        ),
        ArchitectureEdge(
            id="api-proj",
            source="api",
            target="projection",
            label="Compute Per-GW Player xP & Matchups",
            protocol="Python Service Call",
            input_format="(Player, gameweek: int, Fixture[], recent_stats: PlayerGameweekStat[], teams_by_id)",
            output_format="PlayerProjection { expected_points, expected_minutes, range: [lo, hi], drivers[], components }",
        ),
        ArchitectureEdge(
            id="api-opt",
            source="api",
            target="optimizer",
            label="Rank Full-Season Transfer Plans",
            protocol="Python Service Call",
            input_format="PlanOptimizeRequest { squad, start_gameweek, end_gameweek, max_transfers_first_gw, chips }",
            output_format="PlanOptimizeResponse { plans: CandidatePlan[], horizon_start_gw, horizon_end_gw, is_stale }",
        ),
        ArchitectureEdge(
            id="api-db",
            source="api",
            target="sqlite",
            label="Read Active Season Snapshots",
            protocol="SQLAlchemy 2.0 ORM (SQL)",
            input_format="SELECT Season, Gameweek, Team, Player, Fixture, PlayerGameweekStat, DataSnapshot",
            output_format="Normalized ORM rows (prices in integer tenths, e.g. 65 = £6.5m; NULL preserved)",
        ),
        ArchitectureEdge(
            id="api-fpl",
            source="api",
            target="fpl_api",
            label="On-Demand Public Entry & Live Reads",
            protocol="HTTPS JSON (httpx AsyncClient)",
            input_format="GET /entry/{id}/, /entry/{id}/history/, /entry/{id}/event/{gw}/picks/, /event/{gw}/live/",
            output_format="Public JSON -> mapped to EntrySquadResponse (404 on missing ID, 502 on upstream error)",
        ),
        ArchitectureEdge(
            id="refresh-fpl",
            source="refresh",
            target="fpl_api",
            label="Scheduled & Manual Upstream Pull",
            protocol="HTTPS JSON (Retries + Exponential Backoff)",
            input_format="GET /bootstrap-static/, /fixtures/, /element-summary/{fpl_id}/",
            output_format="Validated raw dicts/lists (FPLAdapterError on schema drift or timeout)",
        ),
        ArchitectureEdge(
            id="refresh-db",
            source="refresh",
            target="sqlite",
            label="Upsert Normalized Snapshot",
            protocol="SQLAlchemy Transaction",
            input_format="Normalized Season, Gameweek[], Team[], Player[], Fixture[], DataSnapshot(payload_hash)",
            output_format="Committed DataSnapshot(status='ok'|'error'); preserves last valid snapshot on failure",
        ),
    ]

    mermaid = "\n".join(
        [
            "flowchart LR",
            '    FE["React + Vite + Gridline UI"] <--> LS["localStorage (Plans & Custom FDR)"]',
            '    FE -->|REST /api/v1| API["FastAPI Service"]',
            '    API --> Rules["Rules Engine (Quotas, Budget, Chips)"]',
            '    API --> Proj["Projection & Matchup Service"]',
            '    API --> Opt["Full-Season Optimizer (GW1-GW38)"]',
            f'    API --> DB["SQLite ({metrics.players} players, {metrics.fixtures} fixtures)"]',
            '    Refresh["Refresh Worker & Auto-Refresh Loop"] -->|Retries + Backoff| FPL["Public FPL API (Read-Only)"]',
            "    Refresh -->|Normalized Snapshots| DB",
        ]
    )

    return SystemArchitectureResponse(
        app_name=settings.app_name,
        season=meta.season,
        parser_version=settings.parser_version,
        auto_refresh_enabled=settings.enable_auto_refresh,
        refresh_interval_minutes=settings.refresh_interval_minutes,
        data_as_of=meta.data_as_of,
        is_stale=meta.is_stale,
        stale_reason=meta.stale_reason,
        database_metrics=metrics,
        nodes=nodes,
        edges=edges,
        routes=routes,
        mermaid=mermaid,
        generated_at=datetime.now(timezone.utc),
    )


@router.get("/live")
async def get_live_gameweek(
    gameweek: Optional[int] = Query(default=None, ge=1, le=38),
    db: Session = Depends(get_db),
    fpl_client: FPLClient = Depends(get_meta_fpl_client),
) -> dict[str, Any]:
    """Best-effort live gameweek player stats from public FPL /event/{gw}/live/."""
    target_gw = gameweek
    if target_gw is None:
        season = db.scalar(select(Season).where(Season.name == settings.season_name))
        cur_stmt = select(Gameweek).where(Gameweek.is_current.is_(True))
        if season is not None:
            cur_stmt = cur_stmt.where(Gameweek.season_id == season.id)
        cur = db.scalar(cur_stmt)
        target_gw = cur.number if cur else 1

    fetched_at = datetime.now(timezone.utc)
    try:
        payload = await fpl_client.fetch_event_live(target_gw)
    except FPLAdapterError as exc:
        logger.warning("Live gameweek feed failed for gw=%s: %s", target_gw, exc)
        raise HTTPException(
            status_code=502,
            detail=f"Live gameweek feed temporarily unavailable for GW{target_gw}.",
        ) from exc

    elements = [
        {
            "fpl_id": el.get("id"),
            "minutes": (el.get("stats") or {}).get("minutes"),
            "total_points": (el.get("stats") or {}).get("total_points"),
            "goals_scored": (el.get("stats") or {}).get("goals_scored"),
            "assists": (el.get("stats") or {}).get("assists"),
            "bonus": (el.get("stats") or {}).get("bonus"),
            "bps": (el.get("stats") or {}).get("bps"),
        }
        for el in payload.get("elements", [])
    ]
    return {
        "gameweek": target_gw,
        "count": len(elements),
        "elements": elements,
        "fetched_at": fetched_at.isoformat(),
        "disclaimer": "Best-effort public FPL live feed; not guaranteed real-time.",
    }
