---
description: Project guardrails and architecture invariants for the Explainable FPL Transfer Planner (MimirAI).
---

# MimirAI — Explainable FPL Transfer Planner Rules

## Product & Data Invariants
- **Full-season horizon:** Planning, fixtures, projections, and transfer optimization must support the entire remaining season up to **GW38** (never hard-cap at 5 gameweeks).
- **Live & fresh data first:** Keep data retrieval live and fresh via background auto-refresh plus manual refresh (`POST /api/v1/meta/refresh`). Always surface `data_as_of` and `is_stale`, fall back to the last valid SQLite snapshot on upstream errors, preserve `null`/`None` as unknown (never coerce to `0`), and never fabricate live values.
- **Read-only public FPL data:** Never request or store FPL passwords or session cookies. Store monetary values in integer tenths of a million (e.g., `65` = £6.5m).
- **Custom FDR:** User-defined 1–5 Fixture Difficulty Ratings (`overall`, `attack`, `defence`) saved in `localStorage` must stay synchronized across the Fixture Ticker, Pitch cards, Players table, and Player Insights Drawer.

## Tech Stack & Monorepo Layout
- **Backend (`backend/`):** Python 3.12, FastAPI, SQLAlchemy + **SQLite** (local MVP), Pydantic v2, `httpx`. Virtualenv is `backend/.venv` (with a leading dot).
- **Frontend (`frontend/`):** React, TypeScript, Vite, **Tailwind CSS v4**, **shadcn/ui** (`@/*` alias), and **Watermelon Gridline Dashboard** (`DashboardShell`, `dashboard.css`, `#0ab1ba` primary teal, light/dark mode). Always run `npm`, `npx shadcn`, and `npx playwright` inside `frontend/`, never from the repo root.
- **TypeScript strictness:** `noUnusedLocals` and `noUnusedParameters` are enabled; keep imports clean so `tsc -b && vite build` succeeds.

## Testing & Git Hygiene
- Maintain automated coverage across **pytest + Hypothesis** (backend), **leakage-safe backtest** (`backend/scripts/backtest.py`), **Vitest** (frontend unit), and **Playwright** (frontend E2E).
- Do **not** run `git commit` or `git push` unless explicitly instructed. Keep `LOCAL_COMMANDS.md`, `.venv/`, `*.db`, `node_modules/`, `frontend/dist/`, and `*.tsbuildinfo` git-ignored.

## Engineering Workflow
- Inspect the existing repository before modifying files.
- Prefer extending existing components and services over creating duplicates.
- Do not introduce new dependencies without explaining why.
- Preserve existing API contracts unless a change is explicitly approved.
- For significant changes, present an implementation plan before coding.
- Run relevant tests after modifications and report actual results.
- Never claim a test passed unless it was executed successfully.
- Ask before destructive database operations or changes to production data.
