# System Architecture — MimirAI FPL Transfer Planner

This document provides developer observability into the end-to-end architecture, data flow, and live introspection endpoint (`GET /api/v1/meta/architecture`).

## 1. High-Level System Topology

```mermaid
flowchart LR
    subgraph Client["Frontend (React + TypeScript + Vite + Watermelon Gridline · Dark Default)"]
        Home["HomeView (/) — Above-the-Fold CTA, fpl_id Import, Pitch, Dashboard FDR & DraftsModal"]
        Pitch["VisualPitch (Faces, YC Flags, Live Bank Recalc, GW Deadline KPI) & ChipsBar (GW1–GW38)"]
        Work["DecisionWorkspace (Players, Ticker, Custom FDR, Summary, Transfer Lab)"]
        Pages["Recommender (/recommender), Fixtures (/fixtures), Players (/players), Team Insights (/team-insights), Privacy (/privacy) & Custom 404"]
        Drawer["PlayerExplainDrawer (xG/xA, Tactical Matchup Context, Upcoming Fixture Cards w/ Per-Fixture xP & Custom FDR)"]
        UX["Shell, SEO & Privacy Layer (Clickable Home Logo, Bottom-Sidebar Theme Switch, Compact Footer Freshness, usePageMetadata, mimirSeoPlugin, CookieBanner, Consent-Gated Analytics, MobileStickyCta)"]
        Store["usePlanStore (localStorage: Normalized Transfers, 2 Saved Drafts [exit on refresh], Watchlist, Custom FDR)"]
    end

    subgraph Backend["Backend (FastAPI + Security Middleware + SQLAlchemy + SQLite WAL)"]
        Router["/api/v1 Router, /health & HttpOnly mimir_sid Cookie"]
        Rules["Rules Engine (Quotas, 3/Club, Selling Price, 5-FT Rollover + WC/FH, Hits, Chips, YC GW19/32/38)"]
        Proj["Projection & Tactical Matchup Service (xG/xA Shrinkage + Pros/Cons/Verdict)"]
        Insights["Team Insights (Attack xG / Defence CS%) & Transfer Recommender (6-GW Roadmap)"]
        Eval["Plan Evaluator (/plans/evaluate)"]
        Opt["Full-Season Optimizer (/plans/optimize)"]
        Refresh["Refresh Worker (5h Loop + Backend-Only Post-Deadline Sync)"]
        Arch["Developer Observability (/dev/architecture & /api/v1/meta/architecture)"]
        DB["SQLite WAL (seasons, gameweeks[deadline_at], teams, players, fixtures, player_gameweek_stats, data_snapshots, entry_squad_cache)"]
    end

    subgraph External["Upstream Data (Read-Only)"]
        FPL["Public FPL API (bootstrap-static, fixtures, element-summary, entry, event/live)"]
    end

    Home --> Store
    Pitch --> Store
    Work --> Store
    Pages --> Store
    Drawer --> Store
    UX --> Pages
    Client -->|REST JSON + mimir_sid| Router
    Router --> Rules
    Router --> Proj
    Router --> Insights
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
    participant User as User / Stakeholder
    participant UI as React Client (:5173)
    participant API as FastAPI (:8000)
    participant DB as SQLite (WAL)
    participant FPL as Public FPL API

    Note over API,FPL: Startup + 5-hour auto-refresh (300m) + single post-deadline refresh (deadline_at + 3m)
    API->>FPL: GET /bootstrap-static/ & /fixtures/
    alt Upstream OK
        API->>DB: Upsert normalized rows (incl. GW1–GW38 deadline_at) + DataSnapshot(status="ok")
    else Upstream Error / Timeout
        API->>DB: Record DataSnapshot(status="error"), keep last valid cache
    end

    User->>UI: Open app / enter fpl_id on Homescreen (/)
    UI->>API: GET /api/v1/entries/active (or GET /api/v1/entries/{id}/squad)
    API->>DB: Check 7-day EntrySquadCache (mimir_sid, calc_version, deadline)
    opt Cache miss, outdated calc_version, or post-deadline
        API->>FPL: GET /entry/{id}/, /history/, /event/{gw}/picks/
        API->>DB: Upsert EntrySquadCache (5-FT rollover + used chips)
    end
    API-->>UI: Normalized 15-man squad + bank + 1–5 FT + data_as_of
    UI->>API: GET /api/v1/fixtures, /projections?gameweek={gw}, /team-insights
    API->>DB: Read players, fixtures, gameweek deadlines, teams
    API-->>UI: Per-player xP, GW deadlines, Team Insights, is_stale
```

## 3. Standalone Developer Observability & Production Isolation

The standalone interactive architecture & I/O data-flow visualizer is **disabled (`404`) by default everywhere** (never exposed on the end-user frontend at `:5173`, and permanently blocked in `staging` and `production` even if `FPL_ENABLE_DEV_ENDPOINTS=true`). To view it locally during development, start the backend with `FPL_ENVIRONMENT=development` and `FPL_ENABLE_DEV_ENDPOINTS=true`:

- **Interactive Visual UI:** `http://127.0.0.1:8000/dev/architecture` ([dev_architecture.py](file:///e:/MimirAI/backend/app/api/dev_architecture.py))
- **Live JSON Telemetry:** `http://127.0.0.1:8000/dev/architecture/data` (or `GET /api/v1/meta/architecture`)

```powershell
$env:FPL_ENABLE_DEV_ENDPOINTS="true"
Invoke-RestMethod http://127.0.0.1:8000/dev/architecture/data | ConvertTo-Json -Depth 5
```

- **Production Information-Disclosure Guardrails:**
  - `/docs`, `/redoc`, `/openapi.json`, `/dev/architecture`, `/dev/architecture/data`, and `/api/v1/meta/architecture` fail closed (`404`) by default and are always disabled when `FPL_ENVIRONMENT=staging` or `FPL_ENVIRONMENT=production`.
  - Unhandled exceptions return generic `{"detail": "Internal server error."}` without stack traces; `stale_reason` and frontend `5xx` errors are sanitized so raw upstream or internal infrastructure details are never shown to end users.
  - User-facing UI avoids exposing internal database engine names, raw proxy bodies, or third-party tracking scripts.
