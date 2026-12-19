---
name: verify-fpl-app
description: >-
  Use this skill when verifying, building, or running the Explainable FPL Transfer Planner
  backend (FastAPI/pytest/backtest) and frontend (Vite/Vitest/Playwright) on Windows PowerShell.
---

# Verify & Run Explainable FPL Transfer Planner

## 1. Backend Verification
Run from `e:\MimirAI\backend` using the `.venv` Python directly (avoids PowerShell script execution policy issues):

```powershell
cd e:\MimirAI\backend
.\.venv\Scripts\python.exe -m pytest -v
.\.venv\Scripts\python.exe scripts/backtest.py
```

## 2. Frontend Build, Unit & E2E Verification
Run from `e:\MimirAI\frontend` (`npm run build` must succeed before Playwright previews `dist/`):

```powershell
cd e:\MimirAI\frontend
npm run build
npm test
npx playwright test
```

## 3. Local Dev Servers (for Live Browser Testing)
- **Backend (port 8000):**
  ```powershell
  cd e:\MimirAI\backend
  .\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
  ```
- **Frontend (port 5173):**
  ```powershell
  cd e:\MimirAI\frontend
  npm run dev -- --port 5173
  ```
- Refresh live FPL snapshot if stale:
  ```powershell
  Invoke-RestMethod -Method Post http://127.0.0.1:8000/api/v1/meta/refresh
  ```
