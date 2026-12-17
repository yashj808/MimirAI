# FPL Transfer Planner

A free, explainable Fantasy Premier League (FPL) transfer planner built with **FastAPI**, **SQLite / SQLAlchemy**, **React + TypeScript (Vite)**, and **Recharts**.

It imports a public FPL squad (read-only by Team ID) or accepts manual squad entry, enforces official FPL squad/club/budget/hit rules, projects per-player expected points with uncertainty ranges across a **full-season horizon (up to GW38)**, and ranks legal transfer plans with transparent, deterministic drivers.

---

## Project Structure

- `backend/` — FastAPI service, SQLAlchemy SQLite models, FPL API adapter, rules engine, explainable projection service, full-season optimizer, and historical backtest.
- `frontend/` — React + TypeScript + Vite client styled with **Tailwind CSS v4**, **shadcn/ui**, and **Watermelon Gridline Dashboard**, featuring `FreshnessBanner`, `SquadSetup`, `SquadPitchView`, `PlannerControls` (GW1–GW38), `PlanComparison` (Recharts), and `PlayerExplainDrawer`.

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
