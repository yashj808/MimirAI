from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

from app.schemas.squad import SquadState

ChipType = Literal["wildcard", "free_hit", "triple_captain", "bench_boost"]
RiskProfile = Literal["safe", "balanced", "differential"]


def _validate_chip_gameweeks(chips: dict[int, ChipType]) -> dict[int, ChipType]:
    seen_per_half: set[tuple[int, ChipType]] = set()
    free_hit_gws: list[int] = []
    for gw, chip in sorted(chips.items()):
        if gw < 1 or gw > 38:
            raise ValueError(f"Chip gameweek {gw} must be between 1 and 38.")
        half = 1 if gw <= 19 else 2
        if (half, chip) in seen_per_half:
            raise ValueError(
                f"Chip '{chip}' can only be played once in half {half} (GW{'1-19' if half == 1 else '20-38'})."
            )
        seen_per_half.add((half, chip))
        if chip == "free_hit":
            free_hit_gws.append(gw)
    for i in range(1, len(free_hit_gws)):
        if free_hit_gws[i] == free_hit_gws[i - 1] + 1:
            raise ValueError(
                f"Free Hit cannot be played in consecutive gameweeks (GW{free_hit_gws[i - 1]} and GW{free_hit_gws[i]})."
            )
    return chips


class TransferMove(BaseModel):
    gameweek: int = Field(ge=1, le=38)
    out_player_id: int
    in_player_id: int


class PlayerProjection(BaseModel):
    player_id: int
    gameweek: int = Field(ge=1, le=38)
    expected_points: float
    expected_minutes: float
    range: tuple[float, float]
    drivers: list[str]
    components: dict[str, Optional[float]] = Field(default_factory=dict)
    data_as_of: Optional[datetime] = None


class GameweekPlanBreakdown(BaseModel):
    gameweek: int = Field(ge=1, le=38)
    starting_xi_ids: list[int]
    bench_ids: list[int]
    captain_id: int
    vice_captain_id: int
    starting_xi_expected_points: float
    bench_expected_points: float
    transfers: list[TransferMove] = Field(default_factory=list)
    free_transfers_used: int = 0
    hit_cost: int = 0
    net_expected_points: float
    player_projections: list[PlayerProjection] = Field(default_factory=list)


class PlanEvaluateRequest(BaseModel):
    squad: SquadState
    start_gameweek: int = Field(ge=1, le=38)
    end_gameweek: int = Field(ge=1, le=38)
    transfers: list[TransferMove] = Field(default_factory=list)
    chips: dict[int, ChipType] = Field(default_factory=dict)

    @field_validator("chips")
    @classmethod
    def validate_chip_gameweeks(cls, value: dict[int, ChipType]) -> dict[int, ChipType]:
        return _validate_chip_gameweeks(value)


class ProjectionsResponse(BaseModel):
    gameweek: int = Field(ge=1, le=38)
    projections: list[PlayerProjection]
    data_as_of: Optional[datetime] = None
    is_stale: bool = False


class PlanEvaluateResponse(BaseModel):
    is_legal: bool
    rejection_reasons: list[str] = Field(default_factory=list)
    remaining_bank: int
    total_hit_cost: int
    baseline_expected_points: float
    proposed_expected_points: float
    net_expected_gain: float
    gameweek_breakdown: list[GameweekPlanBreakdown] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)
    data_as_of: Optional[datetime] = None
    is_stale: bool = False


class PlanOptimizeRequest(BaseModel):
    squad: SquadState
    start_gameweek: int = Field(ge=1, le=38)
    end_gameweek: int = Field(ge=1, le=38)
    max_transfers_first_gw: int = Field(default=1, ge=0, le=2)
    locked_player_ids: list[int] = Field(default_factory=list)
    excluded_player_ids: list[int] = Field(default_factory=list)
    top_k: int = Field(default=5, ge=1, le=20)
    chips: dict[int, ChipType] = Field(default_factory=dict)

    @field_validator("chips")
    @classmethod
    def validate_chip_gameweeks(cls, value: dict[int, ChipType]) -> dict[int, ChipType]:
        return _validate_chip_gameweeks(value)


class CandidatePlan(BaseModel):
    rank: int
    label: str
    transfers: list[TransferMove]
    remaining_bank: int
    total_hit_cost: int
    gross_expected_points: float
    net_expected_points: float
    net_gain_vs_hold: float
    summary_drivers: list[str]
    gameweek_breakdown: list[GameweekPlanBreakdown]


class PlanOptimizeResponse(BaseModel):
    plans: list[CandidatePlan]
    horizon_start_gw: int
    horizon_end_gw: int
    assumptions: list[str] = Field(default_factory=list)
    data_as_of: Optional[datetime] = None
    is_stale: bool = False


class TransferRecommendRequest(BaseModel):
    squad: SquadState
    start_gameweek: int = Field(ge=1, le=38)
    horizon_gws: int = Field(default=6, ge=1, le=38)
    risk_profile: RiskProfile = "balanced"
    locked_player_ids: list[int] = Field(default_factory=list)
    excluded_player_ids: list[int] = Field(default_factory=list)
    chips: dict[int, ChipType] = Field(default_factory=dict)

    @field_validator("chips")
    @classmethod
    def validate_chip_gameweeks(cls, value: dict[int, ChipType]) -> dict[int, ChipType]:
        return _validate_chip_gameweeks(value)


class PlayerDeltaSummary(BaseModel):
    out_player_id: int
    out_web_name: str
    in_player_id: int
    in_web_name: str
    out_eo_estimate: Optional[float] = None
    in_eo_estimate: Optional[float] = None
    out_horizon_xp: float
    in_horizon_xp: float
    xp_gain_over_horizon: float
    out_form: Optional[float] = None
    in_form: Optional[float] = None
    drivers: list[str] = Field(default_factory=list)


class WeeklyRecommendation(BaseModel):
    gameweek: int = Field(ge=1, le=38)
    action: Literal["transfer", "roll"]
    transfers: list[TransferMove] = Field(default_factory=list)
    player_deltas: list[PlayerDeltaSummary] = Field(default_factory=list)
    free_transfers_before: int
    free_transfers_after: int
    hit_cost: int = 0
    expected_points_with_action: float
    expected_points_if_hold: float
    net_gain_this_gw: float
    cumulative_net_gain_vs_hold: float
    eo_signal: str
    reasoning: list[str] = Field(default_factory=list)
    remaining_bank: int


class TransferRecommendResponse(BaseModel):
    primary_decision: Literal["transfer", "roll"]
    risk_profile: RiskProfile
    horizon_start_gw: int
    horizon_end_gw: int
    headline: str
    immediate_recommendation: WeeklyRecommendation
    next_6gw_roadmap: list[WeeklyRecommendation] = Field(default_factory=list)
    total_horizon_projected_points: float
    total_hold_projected_points: float
    total_horizon_net_gain_vs_hold: float
    assumptions: list[str] = Field(default_factory=list)
    data_as_of: Optional[datetime] = None
    is_stale: bool = False
