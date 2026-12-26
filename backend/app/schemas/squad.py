from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field

ChipName = Literal["wildcard", "free_hit", "triple_captain", "bench_boost"]


class UsedChip(BaseModel):
    name: ChipName
    event: int = Field(ge=1, le=38)


class SquadPick(BaseModel):
    player_id: int
    position_in_squad: int = Field(ge=1, le=15)
    is_captain: bool = False
    is_vice_captain: bool = False
    purchase_price: Optional[int] = Field(default=None, ge=0)  # tenths of a million
    selling_price: Optional[int] = Field(default=None, ge=0)  # tenths of a million


class SquadState(BaseModel):
    picks: list[SquadPick] = Field(min_length=15, max_length=15)
    bank: int = Field(ge=0)  # tenths of a million
    free_transfers: int = Field(default=1, ge=0, le=5)


class EntrySquadResponse(BaseModel):
    entry_id: int
    entry_name: str
    gameweek: int
    squad: SquadState
    used_chips: list[UsedChip] = Field(default_factory=list)
    data_as_of: Optional[datetime] = None
    is_stale: bool = False
    disclaimer: str = (
        "Public FPL team data is read-only. Projections are estimates, not official FPL advice."
    )


class ActiveEntryResponse(BaseModel):
    has_active_entry: bool
    start_gameweek: int
    entry: Optional[EntrySquadResponse] = None
    expires_at: Optional[datetime] = None
