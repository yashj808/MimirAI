from datetime import datetime
from typing import Optional

from pydantic import BaseModel


class HealthResponse(BaseModel):
    status: str
    database: str
    timestamp: datetime


class MetaResponse(BaseModel):
    season: str
    current_gameweek: Optional[int] = None
    next_gameweek: Optional[int] = None
    total_gameweeks: int = 38
    data_as_of: Optional[datetime] = None
    is_stale: bool = False
    stale_reason: Optional[str] = None
    parser_version: str


class RouteInfo(BaseModel):
    path: str
    methods: list[str]
    name: str


class ArchitectureNode(BaseModel):
    id: str
    label: str
    layer: str
    status: str
    description: str = ""
    metrics_summary: Optional[str] = None


class ArchitectureEdge(BaseModel):
    id: str
    source: str
    target: str
    label: str
    protocol: str
    input_format: str
    output_format: str


class DatabaseMetrics(BaseModel):
    seasons: int
    gameweeks: int
    teams: int
    players: int
    fixtures: int
    player_gameweek_stats: int
    data_snapshots: int


class SystemArchitectureResponse(BaseModel):
    app_name: str
    season: str
    parser_version: str
    auto_refresh_enabled: bool
    refresh_interval_minutes: int
    data_as_of: Optional[datetime] = None
    is_stale: bool
    stale_reason: Optional[str] = None
    database_metrics: DatabaseMetrics
    nodes: list[ArchitectureNode]
    edges: list[ArchitectureEdge]
    routes: list[RouteInfo]
    mermaid: str
    generated_at: datetime
