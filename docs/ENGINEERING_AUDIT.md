# Engineering Audit — MimirAI FPL Transfer Planner

**Audit Date:** 2026-12-23  
**Scope:** Full monorepo (`backend/`, `frontend/`, `.github/workflows/ci.yml`, configuration & persistence).

## 1. Architecture & Code Quality Assessment
- **Backend (`FastAPI` + `SQLAlchemy 2.0` + `Pydantic v2` + `httpx`):**
  - Clean separation of concerns across `adapters/` (upstream FPL HTTP client), `db/` (ORM models, WAL pragmas, and transactional `entry_squad_cache` table-rebuild migration), `schemas/` (typed Pydantic contracts including `1..38` gameweek validation on `chips`), `services/` (rules, projections, optimizer, recommender, refresh), and `api/v1/` (thin HTTP routers with bounded 64-bit integer path validation).
  - Monetary values stored consistently in integer tenths of £1m; unknown/missing metrics preserved as `None` (never coerced to `0`).
  - `backend/pyproject.toml` sets `asyncio_default_fixture_loop_scope = "function"` to keep `pytest-asyncio` clean of deprecation warnings.
- **Frontend (`React 18` + `TypeScript` + `Vite` + `Tailwind CSS v4` + `shadcn/ui`):**
  - Strict TypeScript (`noUnusedLocals`, `noUnusedParameters`) passes cleanly (`tsc -b && vite build`) with zero chunk-size warnings.
  - Client state cleanly encapsulated in `usePlanStore` (with hardened `loadStoredState()` validation/sanitization for `fpl_planner_v2_state`) + `lib/drafts.ts` (2 isolated saved drafts, global Custom FDR `1..5` & watchlist).
  - Missing/unloaded `null` projections are rendered as `"—"` / `"— xP"` and sorted with `-Infinity` fallback (`VisualPitch.tsx`, `DecisionWorkspace.tsx`, `PlayersPage.tsx`), and explicit `"0"` free transfers are preserved in `SquadSetup.tsx`.
  - Dead/orphaned template files (`PlayerRecentTrend.tsx`, `SquadPitchView.tsx`, unused `watermelon/gridline-dashboard` demo/dashboard/profile-menu components, and placeholder `"Documents"` nav button) removed.

## 2. Findings & Remediations

| ID | Severity | Component | Root Cause | Status | Remediation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| ENG-1 | **HIGH** | `backend/app/db/session.py` | Default SQLite rollback journal without WAL or `busy_timeout` risks `database is locked` under concurrent reads/writes. | **Remediated** (single-node); **Residual** (multi-worker) | Enabled `PRAGMA journal_mode=WAL`, `synchronous=NORMAL`, `busy_timeout=5000`, `foreign_keys=ON`, and idempotent transactional table-rebuild migration for legacy `entry_squad_cache`. Multi-worker production requires PostgreSQL + Alembic. |
| ENG-2 | **HIGH** | `backend/app/api/v1/entries.py` | `purge_expired_entry_cache` loaded all rows into Python memory (`select().all()`). | **Remediated** | Replaced with single indexed SQL `DELETE FROM entry_squad_cache WHERE expires_at <= :ref`. |
| ENG-3 | **MEDIUM** | `backend/app/main.py` | Bare `except Exception: pass` in `_background_refresh_loop` swallowed background errors silently. | **Remediated** | Added structured logging (`logging.basicConfig`) and `logger.exception(...)` plus global unhandled exception handler. |
| ENG-4 | **MEDIUM** | `backend/app/api/v1/meta.py` | Concurrent `POST /api/v1/meta/refresh` calls could trigger duplicate upstream fetches (cache stampede). | **Remediated** | Added `asyncio.Lock` singleflight guard and configurable `refresh_cooldown_seconds` (30s). |
| ENG-5 | **MEDIUM** | `backend/app/api/v1/*` | Synchronous SQLAlchemy ORM calls run inside `async def` endpoints (`entries.py`, `players.py`, `meta.py`). | **Open (Residual)** | Acceptable for low-concurrency single-node MVP; offload via `run_in_threadpool` or async SQLAlchemy (`asyncpg`) before high-traffic scale. |
| ENG-6 | **LOW** | `frontend/vite.config.ts` | Initial bundle exceeded Vite 500 kB warning (`recharts-vendor` remained `520.21 kB` prior to `chart-deps` split). | **Remediated** | Refined `manualChunks` (`react-vendor` `142.33 kB`, `recharts-vendor` `310.74 kB`, `chart-deps` `75.33 kB`, `ui-icons` `11.31 kB`, `index` `326.91 kB`), eliminating all Vite `> 500 kB` chunk-size warnings. |
| ENG-7 | **LOW** | Repo Root & `frontend/src/` | Unused template files (`SquadPitchView.tsx`, `watermelon/gridline-dashboard` demo/dashboard/profile-menu), root starter `fpl-insight/`, and unused root `package.json`/`package-lock.json` remained in working tree. | **Remediated** | Removed dead frontend template files/placeholder UI controls and deleted `fpl-insight/`, root `package.json`, and root `package-lock.json`. |
