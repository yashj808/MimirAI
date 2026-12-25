# MimirAI — FPL Transfer Planner

A free Fantasy Premier League (FPL) transfer planner built with **FastAPI**, **SQLite / SQLAlchemy**, **React + TypeScript (Vite)**, **Tailwind CSS v4**, and **Recharts**.

It imports a public FPL squad (read-only by Team ID) or accepts manual squad entry, enforces official FPL squad/club/budget/hit rules, projects per-player expected points with uncertainty ranges across a **full-season horizon (up to GW38)**, and ranks legal transfer plans with transparent, deterministic drivers.

---

## Key Features

- **Full-season planning (GW1–GW38):** Fixtures, projections, chip scheduling, and transfer optimization across the entire remaining season.
- **Saved Transfer Drafts (2 slots):** Save up to 2 named drafts locally in `localStorage`—load, rename, update, or delete each draft independently while preserving global Custom FDR and watchlist settings.
- **Live & fresh data:** Background auto-refresh plus manual refresh (`POST /api/v1/meta/refresh`) and automatic per-player GW match-history refresh, always surfacing `data_as_of` and `is_stale` with SQLite snapshot fallback on upstream errors.
- **Tactical Matchup Context:** Data-backed pros, cons, verdict score (`Favorable` / `Balanced` / `Tough`), and calculated conclusion derived from live FPL team home/away records, positional signals, and official FDR.
- **Yellow-Card Suspension Tracking:** Premier League / FPL accumulation rules (`5 YC` up to GW19 → 1-match ban, `10 YC` up to GW32 → 2-match ban, `15 YC` up to GW38 → 3-match ban) flagged across pitch cards, player tables, and Player Insights.
- **Dashboard & Custom FDR (1–5):** Official FPL API FDR shown below the pitch by default, seamlessly switching to user-defined `overall`, `attack`, and `defence` Custom FDR synchronized across the Dashboard, Fixture Ticker, Pitch cards, Players table, and Player Insights Drawer.
- **Dark-first Watermelon Gridline UI:** Defaults to dark mode (with light mode toggle), custom Mimir branding, face-only player avatars with blank black fallback, and deterministic projection drivers.

---

## Project Structure

- `backend/` — FastAPI service, SQLAlchemy SQLite models, FPL API adapter, rules engine (quotas, budget, chips, yellow-card suspension thresholds), projection & matchup service, full-season optimizer, transfer recommender, and historical backtest.
- `frontend/` — React + TypeScript + Vite client styled with **Tailwind CSS v4**, **shadcn/ui**, and **Watermelon Gridline Dashboard** (`DashboardShell`, dark mode default), featuring `HomeView`, `VisualPitch`, `ChipsBar`, `FixtureTicker`, `DraftsModal`, `DecisionWorkspace`, `RecommenderPage`, `FixturesPage`, `PlayersPage`, `FreshnessBanner`, `SquadSetup`, `CustomFdrModal`, `PlannerControls` (GW1–GW38), `PlanComparison` (Recharts), and `PlayerExplainDrawer`.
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

Trigger an initial FPL data snapshot (or click **Refresh FPL Data** in the UI):

```powershell
Invoke-RestMethod -Method Post http://127.0.0.1:8000/api/v1/meta/refresh
```

### 2. Frontend

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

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

Projections are statistical estimates, not official Fantasy Premier League advice. Public FPL Team IDs are used read-only; this app never asks for or stores FPL passwords or session cookies.
