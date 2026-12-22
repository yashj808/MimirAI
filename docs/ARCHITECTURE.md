# System Architecture — MimirAI FPL Transfer Planner

This document provides developer observability into the end-to-end architecture, data flow, and live introspection endpoint (`GET /api/v1/meta/architecture`).

## 1. High-Level System Topology

```mermaid
flowchart LR
    subgraph Client["Frontend (React + TypeScript + Vite + Watermelon Gridline)"]
        Home["HomeView (/) — fpl_id Import, Pitch, Dashboard FDR & DraftsModal"]
        Pitch["VisualPitch (Faces + YC Flags) & ChipsBar (GW1-GW38)"]
        Work["DecisionWorkspace (Players, Ticker, Custom FDR, Summary, Transfer Lab)"]
        Pages["RecommenderPage (/recommender), FixturesPage (/fixtures) & PlayersPage (/players)"]
        Drawer["PlayerExplainDrawer (xG/xA, Tactical Matchup Context, Custom FDR)"]
        Store["usePlanStore (localStorage: Plans, 2 Saved Drafts, Watchlist, Custom FDR)"]
    end

    subgraph Backend["Backend (FastAPI + SQLAlchemy + SQLite)"]
        Router["/api/v1 Router & /health"]
        Rules["Rules Engine (Quotas, 3/Club, Selling Price, Hits, Chips, YC GW19/32/38)"]
        Proj["Projection & Tactical Matchup Service (xG/xA Shrinkage + Pros/Cons/Verdict)"]
        Eval["Plan Evaluator (/plans/evaluate)"]
        Opt["Full-Season Optimizer (/plans/optimize)"]
        Refresh["Refresh Worker + Background Auto-Refresh Loop"]
        Arch["Developer Observability (/api/v1/meta/architecture)"]
        DB["SQLite (seasons, gameweeks, teams, players, fixtures, player_gameweek_stats, data_snapshots)"]
    end

    subgraph External["Upstream Data (Read-Only)"]
        FPL["Public FPL API (bootstrap-static, fixtures, element-summary, entry, event/live)"]
    end

    Home --> Store
    Pitch --> Store
    Work --> Store
    Client -->|REST JSON| Router
    Router --> Rules
    Router --> Proj
    Router --> Eval
    Router --> Opt
    Router --> Arch
    Router --> DB
    Refresh -->|Bounded Retries & Backoff| FPL
    Refresh -->|Normalized Snapshots| DB
```

## 2. Live Data & Request Lifecycle

```mermaid
sequenceDiagram
    participant Dev as User / Developer
    participant UI as React Client (:5173)
    participant API as FastAPI (:8000)
    participant DB as SQLite
    participant FPL as Public FPL API

    Note over API,FPL: Startup & periodic background auto-refresh (every 15m)
    API->>FPL: GET /bootstrap-static/ & /fixtures/
    alt Upstream OK
        API->>DB: Upsert normalized rows + DataSnapshot(status="ok")
    else Upstream Error / Timeout
        API->>DB: Record DataSnapshot(status="error"), keep last valid cache
    end

    Dev->>UI: Enter fpl_id on Homescreen (/)
    UI->>API: GET /api/v1/entries/{entry_id}/squad
    API->>FPL: GET /entry/{id}/, /history/, /event/{gw}/picks/
    API-->>UI: Normalized 15-man squad + bank + FT + data_as_of
    UI->>API: GET /api/v1/projections?gameweek={gw}
    API->>DB: Read players, fixtures, teams
    API-->>UI: Per-player xP, range, drivers, is_stale
```

## 3. Standalone Developer Observability Endpoint (Separate from Main Website)

Open the standalone interactive architecture & I/O data-flow visualizer directly on the backend (not exposed on the end-user frontend at `:5173`):

- **Interactive Visual UI:** `http://127.0.0.1:8000/dev/architecture` ([dev_architecture.py](file:///e:/MimirAI/backend/app/api/dev_architecture.py))
- **Live JSON Telemetry:** `http://127.0.0.1:8000/dev/architecture/data` (or `GET /api/v1/meta/architecture`)

```powershell
Invoke-RestMethod http://127.0.0.1:8000/dev/architecture/data | ConvertTo-Json -Depth 5
```

- **Safe by default:** Read-only; exposes no secrets, credentials, or raw user data.
