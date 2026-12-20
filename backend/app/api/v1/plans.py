from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.db.models import Fixture
from app.db.session import get_db
from app.schemas.plans import (
    PlanEvaluateRequest,
    PlanEvaluateResponse,
    PlanOptimizeRequest,
    PlanOptimizeResponse,
    ProjectionsResponse,
    TransferRecommendRequest,
    TransferRecommendResponse,
)
from app.services.evaluator import evaluate_transfer_plan, load_planner_context, load_teams_by_id
from app.services.optimizer import optimize_transfer_plans
from app.services.projection import project_player_gameweek
from app.services.recommender import recommend_transfers

router = APIRouter()


@router.get("/projections", response_model=ProjectionsResponse)
def get_gameweek_projections(
    gameweek: int = Query(ge=1, le=38),
    db: Session = Depends(get_db),
) -> ProjectionsResponse:
    """Return live explainable expected-points projections for all players in a gameweek."""
    players_by_id, fixtures_by_gw, data_as_of, is_stale = load_planner_context(db)
    teams_by_id = load_teams_by_id(db)
    gw_fixtures = fixtures_by_gw.get(gameweek, [])
    gw_has_any = len(gw_fixtures) > 0
    fix_by_team: dict[int, list[Fixture]] = defaultdict(list)
    for fix in gw_fixtures:
        fix_by_team[fix.home_team_id].append(fix)
        fix_by_team[fix.away_team_id].append(fix)

    projections = [
        project_player_gameweek(
            player=player,
            gameweek=gameweek,
            team_fixtures=fix_by_team.get(player.team_id, []),
            gw_has_any_fixtures=gw_has_any,
            data_as_of=data_as_of,
            teams_by_id=teams_by_id,
        )
        for player in players_by_id.values()
    ]
    return ProjectionsResponse(
        gameweek=gameweek,
        projections=projections,
        data_as_of=data_as_of,
        is_stale=is_stale,
    )


@router.post("/plans/evaluate", response_model=PlanEvaluateResponse)
def evaluate_plan(
    payload: PlanEvaluateRequest,
    db: Session = Depends(get_db),
) -> PlanEvaluateResponse:
    """Evaluate a proposed transfer plan across the selected gameweek horizon."""
    return evaluate_transfer_plan(db, payload)


@router.post("/plans/optimize", response_model=PlanOptimizeResponse)
def optimize_plan(
    payload: PlanOptimizeRequest,
    db: Session = Depends(get_db),
) -> PlanOptimizeResponse:
    """Rank legal transfer plans across the chosen horizon (up to GW38)."""
    return optimize_transfer_plans(db, payload)


@router.post("/plans/recommend", response_model=TransferRecommendResponse)
def recommend_plan(
    payload: TransferRecommendRequest,
    db: Session = Depends(get_db),
) -> TransferRecommendResponse:
    """AI Transfer Recommender: decide transfer vs roll using EO%, stats, and 6-GW roadmap."""
    try:
        return recommend_transfers(db, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
