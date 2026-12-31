import asyncio
import logging
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timedelta, timezone

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import desc, select, text
from sqlalchemy.orm import Session

from app.api.dev_architecture import dev_router
from app.api.v1 import api_router
from app.api.v1.entries import purge_expired_entry_cache
from app.config import settings
from app.db.models import DataSnapshot, Gameweek, Season
from app.db.session import SessionLocal, get_db, init_db
from app.schemas.meta import HealthResponse
from app.security import (
    RateLimitMiddleware,
    RequestSizeLimitMiddleware,
    SecurityHeadersMiddleware,
    SlidingWindowRateLimiter,
)
from app.services.refresh import refresh_fpl_data

logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("mimirai.api")


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _load_scheduler_state(db: Session) -> tuple[DataSnapshot | None, list[Gameweek]]:
    latest_ok = db.scalar(
        select(DataSnapshot)
        .where(DataSnapshot.status == "ok")
        .order_by(desc(DataSnapshot.fetched_at))
        .limit(1)
    )
    season = db.scalar(select(Season).where(Season.name == settings.season_name))
    season_gws = (
        list(
            db.scalars(
                select(Gameweek).where(
                    Gameweek.season_id == season.id,
                    Gameweek.deadline_at.is_not(None),
                )
            ).all()
        )
        if season is not None
        else []
    )
    return latest_ok, season_gws


async def _run_refresh_cycle(
    db: Session,
    *,
    now: datetime | None = None,
    triggered_deadlines: set[tuple[int, datetime]] | None = None,
    refresh_fn: Callable[[Session], Awaitable[DataSnapshot]] | None = None,
) -> float:
    """Run one background refresh evaluation cycle and return seconds until next wake."""
    current_now = _as_utc(now or datetime.now(timezone.utc))
    purge_expired_entry_cache(db, now=current_now)

    interval = timedelta(minutes=max(1, settings.refresh_interval_minutes))
    delay = timedelta(seconds=max(0, settings.post_deadline_refresh_delay_seconds))
    triggered_set = triggered_deadlines if triggered_deadlines is not None else set()

    latest_ok, season_gws = _load_scheduler_state(db)

    periodic_due = latest_ok is None or (current_now - _as_utc(latest_ok.fetched_at)) >= interval
    deadline_due = False
    due_dl_key: tuple[int, datetime] | None = None

    passed = [gw for gw in season_gws if gw.deadline_at is not None and _as_utc(gw.deadline_at) <= current_now]
    if passed:
        latest_passed = max(
            passed,
            key=lambda gw: (_as_utc(gw.deadline_at), gw.number),  # type: ignore[arg-type]
        )
        dl_utc = _as_utc(latest_passed.deadline_at)  # type: ignore[arg-type]
        dl_key = (latest_passed.number, dl_utc)
        trigger_at = dl_utc + delay
        already_satisfied = (dl_key in triggered_set) or (
            latest_ok is not None and _as_utc(latest_ok.fetched_at) >= trigger_at
        )
        if not already_satisfied and current_now >= trigger_at:
            deadline_due = True
            due_dl_key = dl_key

    if periodic_due or deadline_due:
        fn = refresh_fn or refresh_fpl_data
        await fn(db)
        if deadline_due and due_dl_key is not None and triggered_deadlines is not None:
            triggered_deadlines.add(due_dl_key)
        latest_ok, season_gws = _load_scheduler_state(db)
        eval_now = current_now if now is not None else datetime.now(timezone.utc)
    else:
        eval_now = current_now

    # Catch up immediately if a passed deadline became due while a prior refresh was running
    eval_passed = [gw for gw in season_gws if gw.deadline_at is not None and _as_utc(gw.deadline_at) <= eval_now]
    if eval_passed:
        eval_latest_passed = max(
            eval_passed,
            key=lambda gw: (_as_utc(gw.deadline_at), gw.number),  # type: ignore[arg-type]
        )
        eval_dl_utc = _as_utc(eval_latest_passed.deadline_at)  # type: ignore[arg-type]
        eval_dl_key = (eval_latest_passed.number, eval_dl_utc)
        eval_trigger_at = eval_dl_utc + delay
        eval_satisfied = (eval_dl_key in triggered_set) or (
            latest_ok is not None and _as_utc(latest_ok.fetched_at) >= eval_trigger_at
        )
        if eval_trigger_at <= eval_now and not eval_satisfied:
            return 1.0

    if latest_ok is not None and _as_utc(latest_ok.fetched_at) + interval > eval_now:
        periodic_next = _as_utc(latest_ok.fetched_at) + interval
    else:
        periodic_next = eval_now + interval

    future_dl_triggers = [
        _as_utc(gw.deadline_at) + delay
        for gw in season_gws
        if gw.deadline_at is not None
        and (_as_utc(gw.deadline_at) + delay) > eval_now
        and (gw.number, _as_utc(gw.deadline_at)) not in triggered_set
    ]
    next_dl_trigger = min(future_dl_triggers, default=None)

    next_wake = min(periodic_next, next_dl_trigger) if next_dl_trigger is not None else periodic_next
    return max(1.0, (next_wake - eval_now).total_seconds())


async def _background_refresh_loop() -> None:
    """Keep live FPL data fresh on startup, every refresh_interval_minutes, and post-deadline."""
    triggered_deadlines: set[tuple[int, datetime]] = set()
    while True:
        sleep_seconds = max(1, settings.refresh_interval_minutes) * 60.0
        try:
            with SessionLocal() as db:
                sleep_seconds = await _run_refresh_cycle(
                    db,
                    triggered_deadlines=triggered_deadlines,
                )
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Background FPL refresh loop encountered an error")
        await asyncio.sleep(sleep_seconds)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    task: asyncio.Task[None] | None = None
    if settings.enable_auto_refresh:
        task = asyncio.create_task(_background_refresh_loop())
    try:
        yield
    finally:
        if task is not None:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


def create_app() -> FastAPI:
    docs_enabled = settings.dev_endpoints_enabled
    app = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        lifespan=lifespan,
        docs_url="/docs" if docs_enabled else None,
        redoc_url="/redoc" if docs_enabled else None,
        openapi_url="/openapi.json" if docs_enabled else None,
    )

    allow_all_origins = any(origin.strip() == "*" for origin in settings.cors_origins)
    if settings.is_production and allow_all_origins:
        raise ValueError(
            "Wildcard '*' in cors_origins is not allowed in production because credentialed cookies require explicit origins."
        )
    # Starlette executes middleware LIFO: register inner limiters first, security & CORS outermost
    app.add_middleware(
        RateLimitMiddleware,
        limiter=SlidingWindowRateLimiter(
            max_requests=settings.rate_limit_per_minute,
            window_seconds=60,
        ),
    )
    app.add_middleware(
        RequestSizeLimitMiddleware,
        max_bytes=settings.max_request_body_bytes,
    )
    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=not allow_all_origins,
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Accept"],
    )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content={"detail": "Internal server error."},
        )

    @app.get("/health", response_model=HealthResponse, tags=["health"])
    def health(db: Session = Depends(get_db)) -> HealthResponse:
        db.execute(text("SELECT 1"))
        return HealthResponse(
            status="ok",
            database="ok",
            timestamp=datetime.now(timezone.utc),
        )

    app.include_router(api_router, prefix=settings.api_v1_prefix)
    if docs_enabled:
        app.include_router(dev_router)
    return app


app = create_app()
