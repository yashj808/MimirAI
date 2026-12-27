from fastapi import APIRouter

from app.api.v1 import entries, fixtures, meta, plans, players, team_insights

api_router = APIRouter()
api_router.include_router(meta.router, tags=["meta"])
api_router.include_router(players.router, tags=["players"])
api_router.include_router(fixtures.router, tags=["fixtures"])
api_router.include_router(entries.router, tags=["entries"])
api_router.include_router(plans.router, tags=["plans"])
api_router.include_router(team_insights.router, tags=["team-insights"])
