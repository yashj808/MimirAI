# Production Readiness Assessment — MimirAI FPL Transfer Planner

**Assessment Date:** 2026-12-23  
**Final Decision:** **CONDITIONALLY READY FOR PRODUCTION**

## 1. Readiness Decision Rationale
All core functionality, data invariants (GW1–GW38 horizon, null preservation, live/stale fallback, yellow-card GW19/32/38 rules, tactical matchup context, 2-slot isolated Save Drafts, 7-day session-scoped `fpl_id` caching), and code-level security controls (cross-user session isolation with legacy `entry_squad_cache` SQLite table-rebuild migration, chunked+header 256 KB body limit + negative `Content-Length` `400` rejection, bounded per-IP route-prefix rate limiting, security headers, HSTS, production dev-endpoint gating, fail-fast production wildcard CORS check, bounded 64-bit `entry_id`/`player_id`, `chips` GW `1..38` validation, sanitized error responses, `loadStoredState()` validation, SQLite WAL mode) are implemented and verified with **61 backend tests**, **68 frontend unit tests**, **2 Playwright E2E suites** (audit baseline; pending final post-remediation verification gate), and **0 production npm vulnerabilities**.

The status is **CONDITIONALLY READY** (rather than unconditionally ready) due to explicit operational/infrastructure conditions that must be satisfied at deployment time:

## 2. Launch Conditions (Must Satisfy Before Public Traffic)

| Priority | Condition | Impact if Unaddressed | Owner / Action |
| :--- | :--- | :--- | :--- |
| **1 (Required for Multi-Worker)** | Deploy as **single worker** (`--workers 1`) while on SQLite, OR migrate to **PostgreSQL + Alembic + Redis/edge rate limiting** before scaling to multiple workers. | Concurrent SQLite writers across multiple processes can cause `database is locked`, and in-memory rate limits do not share across workers. | DevOps / Deployment config |
| **2 (Required at Launch)** | Serve behind **HTTPS** with `FPL_ENVIRONMENT=production`, explicit `FPL_CORS_ORIGINS`, and edge rate limiting / frontend CSP headers. | Missing TLS disables `Secure` cookies and HSTS; unconfigured CSP leaves frontend without browser-enforced script policy. | Infra / Reverse Proxy |
| **3 (Recommended Pre-Launch)** | Upgrade dev dependencies (`vite@8`, `vitest@5`, `jsdom@29`) to resolve the 8 dev-only `npm audit` advisories, and add `pip-audit` + `bandit` to CI. | Dev/CI supply-chain hygiene (0 impact on production runtime bundle). | Engineering |
| **4 (Housekeeping — Completed)** | Remove starter directory `fpl-insight/` and unused root `package.json`/`package-lock.json`, and ignore SQLite `*.db-shm`/`*.db-wal` files. | Resolved — root clutter deleted and WAL/SHM patterns added to `.gitignore`. | Engineering |
