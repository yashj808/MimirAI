<p align="center">
  <img src="assets/banner.svg" alt="MimirAI — FPL Transfer Planner" width="100%" />
</p>

# MimirAI — FPL Transfer Planner

A free Fantasy Premier League (FPL) transfer planner built with **FastAPI**, **SQLite / SQLAlchemy**, **React + TypeScript (Vite)**, **Tailwind CSS v4**, and **Recharts**.

It imports a public FPL squad (read-only by Team ID) or accepts manual squad entry, enforces official FPL squad/club/budget/hit/5-FT rollover rules, projects per-player expected points with uncertainty ranges across a **full-season horizon (GW1–GW38)**, ranks team attack & defence per gameweek, and recommends legal transfer plans with transparent, deterministic drivers.

---

## Key Features

- **Full-Season Planning (GW1–GW38):** Fixtures, gameweek deadlines, projections, chip scheduling, and transfer optimization across the entire remaining season.
- **Modern 5-FT Rollover & Smart Transfer Normalization:** Accurate 1–5 free transfer rollover (preserving banked FTs on Wildcard & Free Hit), live **Bank** recalculation on transfer-out selection, **Gameweek Deadline** countdown KPI, same-GW round-trip transfer cancellation (`A → B` then `B → A` = `0` transfers), and chain collapsing (`A → B → C` = `A → C`).
- **Saved Transfer Drafts (2 slots):** Save up to 2 named drafts locally in `localStorage` — load, rename, update, or delete each draft independently while preserving global Custom FDR and watchlist settings. Page refresh automatically exits any active draft back to your live squad.
- **Team Insights (`/team-insights`):** GW1–GW38 rankings for **Best Attack** (projected goals) and **Best Defence** (clean sheet %) using venue-split Bayesian-shrunk Poisson modeling with official Premier League club crests.
- **Transfer Recommender (`/recommender`) & Optimizer:** Risk-profiled transfer vs. roll verdicts, EO% impact, and 6-GW roadmaps alongside full-season plan optimization.
- **Tactical Matchup Context, Per-Fixture `xP` & Yellow-Card Tracking:** Data-backed pros, cons, verdict score, and conclusion from live FPL team home/away records, structured upcoming fixture cards with real backend-computed per-fixture `xP` and run summaries (Avg FDR, total `xP`, Home/Away split) up to GW38, plus Premier League yellow-card suspension thresholds (`5 YC` up to GW19, `10 YC` up to GW32, `15 YC` up to GW38).
- **Automated Background & Post-Deadline Sync:** Refreshes live FPL data automatically every **5 hours (300m)** plus once **3 minutes after every gameweek deadline**, with 7-day session-scoped squad caching (`mimir_sid` HttpOnly cookie) and graceful stale-cache fallback on upstream errors.
- **Dashboard & Custom FDR (1–5):** Official FPL API FDR below the pitch by default, switching seamlessly to user-defined `overall`, `attack`, and `defence` Custom FDR across the Dashboard, Fixture Ticker, Pitch cards, Players table, and Player Insights Drawer.
- **Production Web Polish & Privacy:** Minimalist dark-first Watermelon Gridline UI (clickable top-left home logo, bottom-sidebar dark/light mode switch, compact footer freshness indicator, and mobile-only top bar), responsive mobile breakpoints + sticky mobile CTA, custom 404 page, `/privacy` policy page, opt-in cookie banner + first-party consent-gated local analytics, per-route meta titles/descriptions, Open Graph image, favicons set, `robots.txt`, and `sitemap.xml` (`VITE_SITE_URL`).

---

## Security & Information Hygiene

- **Read-only public FPL data:** Never requests, transmits, or stores FPL passwords, login credentials, or user accounts.
- **Fail-closed developer endpoints & production hardening (`FPL_ENVIRONMENT=production`):** `/docs`, `/redoc`, `/openapi.json`, `/dev/architecture`, `/dev/architecture/data`, and `/api/v1/meta/architecture` are **disabled (`404`) by default everywhere**, can only be opted in locally with `FPL_ENABLE_DEV_ENDPOINTS=true` while `FPL_ENVIRONMENT=development`, and are always blocked in `staging` and `production`. Production enforces OWASP security headers + HSTS, 256 KB request body limit, sliding-window rate limiting, explicit CORS allowlists, sanitized `5xx` and `stale_reason` responses, and zero internal stack traces or database details in user-facing UI.
- **Privacy-first analytics:** Zero analytics events are recorded before explicit opt-in or after decline; no third-party tracking scripts or hardcoded secrets.

---

## Project Structure

- `backend/` — FastAPI service, SQLAlchemy SQLite (WAL) models, FPL API adapter, security middleware, rules engine (quotas, budget, 5-FT rollover, chips, YC thresholds), projection & matchup service, Team Insights service, full-season optimizer, transfer recommender, and leakage-safe backtest.
- `frontend/` — React + TypeScript + Vite client styled with **Tailwind CSS v4**, **shadcn/ui**, and **Watermelon Gridline Dashboard** (`DashboardShell`, dark mode default), featuring `HomeView`, `VisualPitch`, `ChipsBar`, `FixtureTicker`, `DraftsModal`, `DecisionWorkspace`, `RecommenderPage`, `FixturesPage`, `PlayersPage`, `TeamInsightsPage`, `PrivacyPage`, `NotFoundPage`, `CookieBanner`, `MobileStickyCta`, `FreshnessBanner`, `SquadSetup`, `CustomFdrModal`, `PlannerControls`, `PlanComparison`, and `PlayerExplainDrawer`.
- `docs/` — Architecture, security, engineering, deployment, dependency, testing, threat model, incident response, and production readiness documentation ([ARCHITECTURE.md](docs/ARCHITECTURE.md), [SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md), [DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md), [PRODUCTION_READINESS.md](docs/PRODUCTION_READINESS.md)).
- `.env.example` / `backend/.env.example` — Environment configuration templates (copy to `backend/.env` for local or production overrides; never commit `.env` files).

---

## Local Setup & Running

### 1. Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

Data refreshes automatically on startup, every 5 hours, and 3 minutes after each GW deadline. You can also trigger an immediate sync locally via API:

```powershell
Invoke-RestMethod -Method Post http://127.0.0.1:8000/api/v1/meta/refresh
```

### 2. Frontend

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` in your browser. When building for production hosting, set `VITE_SITE_URL=https://<your-domain>` before running `npm run build` so `robots.txt`, `sitemap.xml`, canonical links, and Open Graph URLs resolve to your live domain.

---

## Testing & Verification

### Backend (`pytest` + Hypothesis)

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

### Historical Backtest (Leakage-Safe)

```powershell
cd backend
.\.venv\Scripts\python.exe scripts/backtest.py
```

### Frontend (`Vitest` + Production Build)

```powershell
cd frontend
npm run build
npm test
```

### End-to-End Tests (Playwright)

```powershell
cd frontend
npx playwright test
```

---

## Disclaimer

Projections are statistical estimates, not official Fantasy Premier League advice. Public FPL Team IDs are used read-only; this app never asks for or stores FPL passwords or login cookies.
