# Threat Model — MimirAI FPL Transfer Planner

## 1. System Assets & Trust Boundaries
- **Public FPL API (`fantasy.premierleague.com/api`):** Untrusted external upstream JSON source (read-only).
- **Backend FastAPI Service:** Trusted compute boundary enforcing validation, rate limits, security headers, and session-scoped caching.
- **SQLite / Production DB:** Stores normalized public FPL snapshots (`seasons`, `teams`, `players`, `fixtures`, `player_gameweek_stats`, `data_snapshots`) and session-scoped `entry_squad_cache` (7-day TTL).
- **Browser Client (`localStorage` + `mimir_sid` Cookie):** Stores user's active plan, 2 saved drafts, Custom FDR, and watchlist locally.

## 2. STRIDE Threat Analysis

| Category | Threat | Mitigation Implemented | Residual Risk |
| :--- | :--- | :--- | :--- |
| **Spoofing** | Attacker guesses or plants another user's `mimir_sid` cookie to access cached `fpl_id`. | 256-bit `secrets.token_urlsafe(32)` `HttpOnly; SameSite=Lax` (`Secure` in prod) cookie with strict charset validation, matching `delete_cookie` attributes on `DELETE /api/v1/entries/active`, and composite `(session_key, entry_id)` DB uniqueness enforced via `init_db()` migration. | Low (public FPL Team IDs contain no private PII or auth secrets). |
| **Tampering** | Malicious client sends illegal squads, negative budgets, out-of-range gameweeks/IDs, tampered `localStorage`, or oversized JSON payloads to `/plans/*`. | Strict Pydantic v2 schemas (`chips` GW `1..38`, 64-bit bounded `entry_id`/`player_id`), `rules.py` server-side legality engine, `loadStoredState()`/`drafts.ts` client validation, negative `Content-Length` `400` rejection, and 256 KB ASGI body limit (`413`). | Low. |
| **Repudiation** | Abuse or upstream refresh flooding without audit trail. | Structured server-side request/error logging (`mimirai.api`). | Medium — add centralized log aggregation (e.g., Datadog/CloudWatch) in prod. |
| **Information Disclosure** | Cross-user leak via proxy caching or stack traces in 500/502 responses. | `Cache-Control: private, no-store`, `Vary: Cookie` on `/entries/*`; sanitized 500/502 responses; `/docs` & `/dev/*` disabled in prod. | Low. |
| **Denial of Service** | Flooding `/meta/refresh`, `/plans/optimize`, or `/entries/{id}/squad` to exhaust CPU/memory or trigger FPL upstream `429`. | Bounded per-IP route-prefix rate limiter (`429`), 30s refresh cooldown + `asyncio.Lock`, bounded optimizer search (top-12 pool / C(10,2) pairs), chunked 256 KB body cap. | Medium — enforce edge/CDN rate limiting (Cloudflare/Nginx) in production. |
| **Elevation of Privilege** | Accessing developer observability routes in production. | `FPL_ENVIRONMENT=production` disables `/dev/architecture`, `/api/v1/meta/architecture`, `/docs`, `/redoc`, `/openapi.json`. | Low. |
