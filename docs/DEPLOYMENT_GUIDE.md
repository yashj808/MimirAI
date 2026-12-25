# Deployment Guide — MimirAI FPL Transfer Planner

## 1. Recommended Production Topology
- **Frontend (`frontend/dist/`):** Static hosting behind a CDN (Cloudflare Pages, Vercel, or Nginx) serving HTTPS with immutable caching on `/assets/*` and SPA fallback to `index.html`.
- **Backend (`backend/`):** Containerized FastAPI (`uvicorn app.main:app --host 0.0.0.0 --port 8000`) behind an HTTPS reverse proxy (Nginx / Caddy / Cloudflare / Render / Fly.io).
  - **Single-worker MVP (SQLite):** Run **1 worker** (`--workers 1`) on a persistent volume with WAL mode enabled (already configured in `session.py`).
  - **Multi-worker Production:** Migrate `FPL_DATABASE_URL` to managed **PostgreSQL** (`asyncpg`/Alembic), move `_background_refresh_loop` to a single scheduled worker/cron (`FPL_ENABLE_AUTO_REFRESH=false` on web workers), and enforce rate limiting at the reverse proxy / Redis layer.

## 2. Required Production Environment Variables
See [`.env.example`](../.env.example) for full defaults:
```bash
FPL_ENVIRONMENT=production
FPL_DATABASE_URL=sqlite:///./data/fpl_planner.db   # or postgresql+psycopg://...
FPL_CORS_ORIGINS=["https://your-domain.com"]
FPL_RATE_LIMIT_ENABLED=true
FPL_RATE_LIMIT_PER_MINUTE=60
FPL_REFRESH_COOLDOWN_SECONDS=30
FPL_MAX_REQUEST_BODY_BYTES=262144
FPL_TRUST_PROXY_HEADERS=true                       # ONLY behind a single trusted reverse proxy
FPL_LOG_LEVEL=INFO
```
- When `FPL_ENVIRONMENT=production`:
  - `FPL_CORS_ORIGINS` must list explicit origins (including `"*"` fails fast with `ValueError` at startup to protect credentialed `mimir_sid` cookies).
  - `/docs`, `/redoc`, `/openapi.json`, `/dev/architecture`, and `/api/v1/meta/architecture` automatically return `404`.
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains` and `Secure` cookie flag on `mimir_sid` (including `DELETE /api/v1/entries/active` cookie clearing) are automatically enabled.

## 3. Reverse Proxy / CDN Security Headers (Frontend)
Configure the static host / reverse proxy to emit:
- `Strict-Transport-Security: max-age=31536000; includeSubDomains`
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Content-Security-Policy`: allow `'self'`, Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`), Premier League player photo CDN (`resources.premierleague.com`), and a hash/nonce for the inline dark-mode script in `frontend/index.html`.

## 4. Health Check, Backup & Rollback
- **Health / Readiness Probe:** `GET /health` (executes `SELECT 1` against DB; expects HTTP `200`).
- **Backup (SQLite):** Run online `sqlite3 fpl_planner.db ".backup '/backups/fpl_$(date +%F).db'"` daily (safe with WAL mode). Note: all FPL snapshot tables can also be fully rebuilt from upstream via `POST /api/v1/meta/refresh`.
- **Schema Migrations & Rollback:** On startup, `init_db()` applies additive table/column updates plus an idempotent transactional table-rebuild migration for legacy `entry_squad_cache` tables (preserving valid rows while migrating from unique `entry_id` to composite `(session_key, entry_id)` uniqueness). When rolling back to an older release that expects a pre-migration SQLite schema, restore the pre-upgrade SQLite backup taken before deployment.
