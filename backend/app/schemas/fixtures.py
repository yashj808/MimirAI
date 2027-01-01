from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field


class GameweekOut(BaseModel):
    number: int = Field(ge=1, le=38)
    name: str
    deadline_at: Optional[datetime] = None
    status: str
    is_current: bool = False
    is_next: bool = False
    finished: bool = False


class FixtureOut(BaseModel):
    id: int
    fpl_id: int
    gameweek: Optional[int] = None
    home_team_id: int
    home_team_short: str
    away_team_id: int
    away_team_short: str
    kickoff_at: Optional[datetime] = None
    home_difficulty: Optional[int] = None
    away_difficulty: Optional[int] = None
    finished: bool


class FixturesResponse(BaseModel):
    fixtures: list[FixtureOut]
    gameweeks: list[GameweekOut] = Field(default_factory=list)
    start_gameweek: Optional[int] = None
    end_gameweek: Optional[int] = None
    data_as_of: Optional[datetime] = None
    is_stale: bool = False
