# Dependency & Supply Chain Audit — MimirAI

**Audit Date:** 2027-01-02

## 1. Frontend (`frontend/package.json` / `package-lock.json`)
- **Production Runtime (`npm audit --omit=dev`):** **0 vulnerabilities** across 287 production dependencies.
- **Development Dependencies (`npm audit`):** **8 vulnerabilities** (3 critical, 2 high, 3 moderate) across 215 dev dependencies—**not shipped in `frontend/dist/` production assets**:

| Package | Installed Range | Severity | Advisory | Scope & Remediation |
| :--- | :--- | :--- | :--- | :--- |
| `tinypool` (via `vitest`) | `<=2.1.1` | **CRITICAL** | GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr | Dev/CI test runner only. Upgrade to `vitest@5.x` (breaking change; test migration required). |
| `parse5` (via `jsdom`) | `7.0.0–8.1.0` | **HIGH** | GHSA-wp8c-jm64-5g84 | Dev/CI JSDOM parser only. Upgrade to `jsdom@29.x` (breaking change). |
| `@vitest/mocker` (via `vitest`) | `<=4.1.11` | **MODERATE** | GHSA-82fw-gwwq-j7x9, GHSA-qxg6-89mg-rqv8 | Dev/CI test runner only. Upgrade with `vitest@5.x`. |
| `esbuild` (via `vite`) | `<=0.24.2` | **MODERATE** | GHSA-67mh-4wv8-2f99 | Local dev server only (never bind `vite` dev server to `0.0.0.0`). Upgrade to `vite@8.x` (breaking change). |

**CI Enforcement:** `.github/workflows/ci.yml` runs `npm audit --omit=dev --audit-level=high` on every push/PR to fail fast on any production runtime vulnerability.

## 2. Backend (`backend/pyproject.toml`)
- Core installed runtime packages: `fastapi 0.168.0`, `starlette 1.10.0`, `pydantic 2.14.4`, `pydantic-settings 2.16.4`, `SQLAlchemy 2.1.10`, `httpx 0.29.0`, `uvicorn 0.56.0`, `pandas 3.1.2`.
- **Tooling Gap (Documented):** `pip-audit`, `bandit`, and `semgrep` are not installed in the local virtualenv. Before public launch, add `pip-audit` and `bandit -r app/` to `.github/workflows/ci.yml` and pin production dependencies with a lockfile (`uv.lock` or `pip-compile`).
- **Core runtime slimming:** `pandas` was moved out of core `dependencies` into the optional `[project.optional-dependencies].analytics` extra in `backend/pyproject.toml` since no runtime endpoint or script imports it.
