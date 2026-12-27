from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.schemas.team_insights import TeamInsightsResponse
from app.services.team_insights import build_team_insights_response

router = APIRouter()


@router.get("/team-insights", response_model=TeamInsightsResponse)
def get_team_insights(
    gameweek: Optional[int] = Query(default=None, ge=1, le=38),
    db: Session = Depends(get_db),
) -> TeamInsightsResponse:
    """Return Best Attack (Projected Goals) and Best Defence (Clean Sheet %) rankings for a gameweek."""
    return build_team_insights_response(db=db, gameweek=gameweek)
