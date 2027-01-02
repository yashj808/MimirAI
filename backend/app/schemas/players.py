from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field

from app.schemas.plans import PlayerProjection

Position = Literal["GKP", "DEF", "MID", "FWD"]
VerdictLabel = Literal["Favorable", "Balanced", "Tough"]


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
    yellow_cards: int = 0
    red_cards: int = 0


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
    opponent_short: Optional[str] = None
    is_home: Optional[bool] = None


class MatchupFactor(BaseModel):
    label: str
    detail: str
    impact: float  # Positive for pros, negative for cons


class TeamRecordSummary(BaseModel):
    team_short: str
    league_position: Optional[int] = None
    played: int = 0
    wins: int = 0
    draws: int = 0
    losses: int = 0
    goals_for: int = 0
    goals_against: int = 0
    clean_sheets: int = 0
    venue_scope: Literal["home", "away", "overall"] = "overall"
    venue_played: int = 0
    venue_wins: int = 0
    venue_draws: int = 0
    venue_losses: int = 0
    venue_goals_for: int = 0
    venue_goals_against: int = 0
    venue_clean_sheets: int = 0
    xgc_per_90: Optional[float] = None


class MatchupContext(BaseModel):
    gameweek: int
    opponent_id: Optional[int] = None
    opponent_short: str
    is_home: bool
    official_fdr: Optional[int] = None
    team_attack_strength: Optional[int] = None
    opponent_defence_strength: Optional[int] = None
    summary: str

    verdict: VerdictLabel
    verdict_score: float
    conclusion: str
    pros: list[MatchupFactor] = Field(default_factory=list)
    cons: list[MatchupFactor] = Field(default_factory=list)
    own_team_record: Optional[TeamRecordSummary] = None
    opponent_record: Optional[TeamRecordSummary] = None
    strength_data_available: bool = False


class DisciplineRisk(BaseModel):
    yellow_cards: int
    red_cards: int = 0
    threshold: int  # 5 (<=GW19), 10 (<=GW32), or 15 (<=GW38)
    cutoff_gameweek: int  # 19, 32, or 38
    cards_remaining: int
    ban_matches: int  # 1, 2, or 3
    is_one_card_away: bool
    is_threshold_reached: bool
    summary: str


class PlayerInsightsResponse(BaseModel):
    player: PlayerOut
    recent_history: list[PlayerHistoryRow]
    xg_per_90: Optional[float] = None
    xa_per_90: Optional[float] = None
    avg_minutes_recent: Optional[float] = None
    matchup_context: Optional[MatchupContext] = None
    discipline_risk: Optional[DisciplineRisk] = None
    projection: Optional[PlayerProjection] = None
    upcoming_fixture_projections: dict[int, float] = Field(default_factory=dict)
    data_as_of: Optional[datetime] = None
    is_stale: bool = False
