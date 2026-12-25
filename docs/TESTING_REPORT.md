# Testing Report — MimirAI FPL Transfer Planner

**Test Run Date:** 2026-12-23

## 1. Automated Test Execution Summary

| Layer | Command | Result | Scope Covered |
| :--- | :--- | :--- | :--- |
| **Backend Unit, Integration & Security** | `cd backend; .\.venv\Scripts\python.exe -m pytest -v` | **61 passed, 0 failed** (verified after M1) | FPL adapter retries & null preservation, rules engine (quotas, selling price, FT rollover, Hypothesis property tests, GW19/GW32/GW38 yellow-card rules), 7-day `fpl_id` cache + neutral startup + next-GW resume, legacy `entry_squad_cache` table-rebuild upgrade migration, tactical matchup context, optimizer, recommender, security headers, negative `Content-Length` `400` + 413 body limit, bounded 64-bit `entry_id`/`player_id`, `chips` GW `1..38` validation, prod `"*"` CORS fail-fast `ValueError`, `clear_active_entry` cookie attributes, rate limiter, prod dev-endpoint gating, cross-user session isolation. |
| **Historical Backtest (Leakage-Safe)** | `cd backend; .\.venv\Scripts\python.exe scripts/backtest.py` | **PASSED** (`samples=36`, `Model MAE=0.7247`, `RMSE=0.895`, `Top-5 overlap=1.0`; verified after M1) | Strict pre-deadline walk-forward evaluation (`gw' < gw`). |
| **Frontend Production Build & Type-Check** | `cd frontend; npm run build` (`tsc -b && vite build`) | **PASSED** (0 chunk-size warnings; `index` `326.91 kB`, `recharts-vendor` `310.74 kB`, `react-vendor` `142.33 kB`, `chart-deps` `75.33 kB`, `ui-icons` `11.31 kB`; verified after M2) | Strict TypeScript (`noUnusedLocals`, `noUnusedParameters`) + chunk-split Vite bundle. |
| **Frontend Unit & Component Tests** | `cd frontend; npm test` (`vitest run`) | **10/10 files, 68/68 tests passed** (verified after M2) | `App`, `PlayerExplainDrawer`, `DraftsModal`, `drafts` persistence & challenger probes, `planStore` regression & `loadStoredState()` sanitization & `resetGameweek`, `SquadSetup` `"0"` FT preservation, `null` xP `"—"` / `"— xP"` rendering, `discipline` YC rules, `PlayerAvatar`, `RecommenderPage`, `ChipsBar`. |
| **End-to-End Browser Tests (Playwright)** | `cd frontend; npx playwright test` | **2/2 specs passed at audit baseline** (`planner.spec.ts`, `drafts.spec.ts`; pending final post-remediation verification gate) | Homescreen import + 404 handling, sidebar routes (`/`, `/fixtures`, `/players`), Custom FDR sync, Player Insights Drawer in dark (default) and light modes, Transfer Lab optimization, 2-slot Save Draft lifecycle across reloads, zero console/page errors. |
| **Frontend Prod Dependency Audit** | `cd frontend; npm audit --omit=dev --audit-level=high` | **PASSED** (`found 0 vulnerabilities` at audit baseline) | 287 production packages. |

## 2. Known Test Limitations
- Playwright E2E tests mock upstream `/api/v1/*` responses against `vite preview` for deterministic CI execution; live upstream FPL integration is covered via manual refresh and backend adapter tests.
- Python dependency scanning (`pip-audit`) and SAST (`bandit` / `semgrep`) are not installed in the local virtualenv; recommended for CI addition in `docs/DEPENDENCY_AUDIT.md`.
