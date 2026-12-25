# Incident Response Runbook — MimirAI FPL Transfer Planner

## 1. Severity Classification
- **SEV-1 (Critical):** Service down (`/health` failing), suspected data corruption, or active abuse/DoS exhausting server resources.
- **SEV-2 (High):** Upstream FPL API outage / schema drift causing prolonged `is_stale=true` or HTTP `502` on entry imports.
- **SEV-3 (Low):** Individual player photo 404s (handled by blank black avatar fallback) or single-GW history lag.

## 2. Common Playbooks

### A. Upstream FPL API Outage or Rate Limit (`429` / `503` / Schema Drift)
1. **Expected App Behavior:** `refresh_fpl_data` rolls back failed writes, records a `DataSnapshot(status="error")`, keeps the last valid SQLite snapshot active, and surfaces `is_stale=true` with `data_as_of` in the UI.
2. **Response:**
   - Check backend logs (`mimirai.api`) for upstream status codes.
   - Increase `FPL_REFRESH_INTERVAL_MINUTES` (e.g., to `60`) or temporarily set `FPL_ENABLE_AUTO_REFRESH=false` to stop retry traffic while serving cached snapshots.
   - Once upstream recovers, trigger `POST /api/v1/meta/refresh` and verify `GET /api/v1/meta` returns `is_stale: false`.

### B. Traffic Spike / Abuse on Expensive Endpoints
1. Tighten `FPL_RATE_LIMIT_PER_MINUTE` (e.g., `20`) and `FPL_REFRESH_COOLDOWN_SECONDS` (e.g., `120`), and enable edge/WAF rate limiting on `/api/v1/plans/*` and `/api/v1/entries/*`.
2. Verify `FPL_TRUST_PROXY_HEADERS` matches your reverse proxy topology so real client IPs are rate-limited accurately.

### C. Corrupted SQLite Snapshot or `entry_squad_cache`
1. Stop the backend process, restore the latest daily SQLite backup (or delete `fpl_planner.db` to rebuild cleanly), restart, and run `POST /api/v1/meta/refresh`.
2. Because user plans, Custom FDR, watchlist, and 2 Saved Drafts live in browser `localStorage`, rebuilding the server snapshot DB does not delete user planner state.
