from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field


class TeamFixtureInsight(BaseModel):
    fixture_id: int
    opponent_id: int
    opponent_short_name: str
    opponent_name: str
    is_home: bool
    fdr: Optional[int] = None
    projected_goals: float
    projected_goals_conceded: float
    clean_sheet_pct: float


class TeamInsightEntry(BaseModel):
    rank: Optional[int] = None
    team_id: int
    fpl_id: int
    team_code: Optional[int] = None
    team_name: str
    team_short_name: str
    league_position: Optional[int] = None
    fixture_count: int
    is_double_gameweek: bool
    is_blank_gameweek: bool
    fixtures: list[TeamFixtureInsight] = Field(default_factory=list)
    projected_goals: Optional[float] = None
    projected_goals_conceded: Optional[float] = None
    clean_sheet_pct: Optional[float] = None


class TeamInsightsResponse(BaseModel):
    gameweek: int = Field(ge=1, le=38)
    total_gameweeks: int = 38
    attack_rankings: list[TeamInsightEntry]
    defence_rankings: list[TeamInsightEntry]
    data_as_of: Optional[datetime] = None
    is_stale: bool = False
