import asyncio
import logging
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
from app.db.models import DataSnapshot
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


async def _background_refresh_loop() -> None:
    """Keep live FPL data fresh on startup and every refresh_interval_minutes."""
    interval = max(1, settings.refresh_interval_minutes) * 60
    while True:
        try:
            with SessionLocal() as db:
                purge_expired_entry_cache(db)
                latest_ok = db.scalar(
                    select(DataSnapshot)
                    .where(DataSnapshot.status == "ok")
                    .order_by(desc(DataSnapshot.fetched_at))
                    .limit(1)
                )
                now = datetime.now(timezone.utc)
                needs_refresh = latest_ok is None
                if latest_ok is not None:
                    fetched = latest_ok.fetched_at
                    if fetched.tzinfo is None:
                        fetched = fetched.replace(tzinfo=timezone.utc)
                    needs_refresh = (now - fetched) >= timedelta(minutes=settings.refresh_interval_minutes)
                if needs_refresh:
                    await refresh_fpl_data(db)
        except Exception:
            logger.exception("Background FPL refresh loop encountered an error")
        await asyncio.sleep(interval)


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
