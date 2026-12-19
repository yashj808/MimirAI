import asyncio
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timedelta, timezone

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import desc, select, text
from sqlalchemy.orm import Session

from app.api.dev_architecture import dev_router
from app.api.v1 import api_router
from app.config import settings
from app.db.models import DataSnapshot
from app.db.session import SessionLocal, get_db, init_db
from app.schemas.meta import HealthResponse
from app.services.refresh import refresh_fpl_data


async def _background_refresh_loop() -> None:
    """Keep live FPL data fresh on startup and every refresh_interval_minutes."""
    interval = max(1, settings.refresh_interval_minutes) * 60
    while True:
        try:
            with SessionLocal() as db:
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
            pass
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
    app = FastAPI(title=settings.app_name, version="0.1.0", lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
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
    app.include_router(dev_router)
    return app


app = create_app()
