from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel

Position = Literal["GKP", "DEF", "MID", "FWD"]


class PlayerOut(BaseModel):
    id: int
    fpl_id: int
    team_id: int
    team_short_name: str
    team_code: Optional[int] = None
    photo_code: Optional[int] = None
    name: str
    web_name: str
    position: Position
    price: int  # tenths of a million (65 = £6.5m)
    availability: str
    chance_of_playing_next_round: Optional[int] = None
    selected_by_percent: Optional[float] = None
    form: Optional[float] = None
    total_points: int
    minutes: int


class PlayersResponse(BaseModel):
    players: list[PlayerOut]
    count: int
    data_as_of: Optional[datetime] = None
    is_stale: bool = False


class PlayerHistoryRow(BaseModel):
    gameweek: int
    minutes: Optional[int] = None
    points: Optional[int] = None
    goals: Optional[int] = None
    assists: Optional[int] = None
    xg: Optional[float] = None
    xa: Optional[float] = None
    saves: Optional[int] = None
    clean_sheets: Optional[int] = None


class MatchupContext(BaseModel):
    gameweek: int
    opponent_short: str
    is_home: bool
    official_fdr: Optional[int] = None
    team_attack_strength: Optional[int] = None
    opponent_defence_strength: Optional[int] = None
    summary: str


class PlayerInsightsResponse(BaseModel):
    player: PlayerOut
    recent_history: list[PlayerHistoryRow]
    xg_per_90: Optional[float] = None
    xa_per_90: Optional[float] = None
    avg_minutes_recent: Optional[float] = None
    matchup_context: Optional[MatchupContext] = None
    data_as_of: Optional[datetime] = None
    is_stale: bool = False
