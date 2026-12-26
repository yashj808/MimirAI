from collections import defaultdict, deque
import time
from typing import Callable

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config import settings


class SlidingWindowRateLimiter:
    """Bounded in-memory per-IP sliding-window rate limiter for public endpoints."""

    MAX_BUCKETS = 10_000

    def __init__(self, max_requests: int, window_seconds: int = 60) -> None:
        self.max_requests = max(1, max_requests)
        self.window_seconds = max(1, window_seconds)
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def _evict_expired(self, cutoff: float) -> None:
        stale_keys = [k for k, q in self._buckets.items() if not q or q[-1] <= cutoff]
        for k in stale_keys:
            del self._buckets[k]
        if len(self._buckets) > self.MAX_BUCKETS:
            # Drop oldest keys to keep memory strictly bounded
            excess = len(self._buckets) - self.MAX_BUCKETS
            for k in list(self._buckets.keys())[:excess]:
                del self._buckets[k]

    def check(self, key: str, now: float | None = None) -> tuple[bool, int]:
        ts = now if now is not None else time.monotonic()
        cutoff = ts - self.window_seconds
        if len(self._buckets) >= self.MAX_BUCKETS:
            self._evict_expired(cutoff)
        bucket = self._buckets[key]
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= self.max_requests:
            retry_after = max(1, int(self.window_seconds - (ts - bucket[0])) + 1)
            return False, retry_after
        bucket.append(ts)
        return True, 0

    def clear(self) -> None:
        self._buckets.clear()


def get_client_ip(request: Request) -> str:
    """Extract client IP safely (uses rightmost hop when behind a single trusted reverse proxy)."""
    if settings.trust_proxy_headers:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            parts = [p.strip() for p in forwarded.split(",") if p.strip()]
            if parts:
                return parts[-1]
    return request.client.host if request.client else "unknown"


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Attach OWASP-recommended HTTP security headers to every response."""

    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault(
            "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
        )
        path = request.url.path
        if path.startswith("/dev/architecture") and not path.endswith("/data"):
            response.headers.setdefault(
                "Content-Security-Policy",
                "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
            )
        elif not (settings.dev_endpoints_enabled and path in ("/docs", "/redoc")):
            response.headers.setdefault(
                "Content-Security-Policy",
                "default-src 'none'; frame-ancestors 'none'",
            )
        if settings.is_production:
            response.headers.setdefault(
                "Strict-Transport-Security",
                "max-age=31536000; includeSubDomains",
            )
        return response


class RequestSizeLimitMiddleware:
    """Pure ASGI middleware rejecting oversized request bodies (both Content-Length and chunked)."""

    def __init__(self, app: ASGIApp, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max(1024, max_bytes)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = dict(scope.get("headers") or [])
        raw_cl = headers.get(b"content-length")
        if raw_cl is not None:
            try:
                content_length = int(raw_cl.decode("latin-1"))
            except ValueError:
                resp = JSONResponse(
                    status_code=400,
                    content={"detail": "Invalid Content-Length header."},
                )
                await resp(scope, receive, send)
                return
            if content_length < 0:
                resp = JSONResponse(
                    status_code=400,
                    content={"detail": "Invalid Content-Length header."},
                )
                await resp(scope, receive, send)
                return
            if content_length > self.max_bytes:
                resp = JSONResponse(
                    status_code=413,
                    content={"detail": "Request payload too large."},
                )
                await resp(scope, receive, send)
                return

        bytes_seen = 0
        exceeded = False

        async def limited_receive() -> Message:
            nonlocal bytes_seen, exceeded
            message = await receive()
            if message["type"] == "http.request":
                body = message.get("body", b"")
                bytes_seen += len(body)
                if bytes_seen > self.max_bytes:
                    exceeded = True
                    raise _PayloadTooLargeError()
            return message

        try:
            await self.app(scope, limited_receive, send)
        except _PayloadTooLargeError:
            if exceeded:
                resp = JSONResponse(
                    status_code=413,
                    content={"detail": "Request payload too large."},
                )
                await resp(scope, receive, send)


class _PayloadTooLargeError(Exception):
    pass


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Enforce per-IP rate limiting keyed by route prefix on expensive / upstream-hitting routes."""

    RATE_LIMITED_PREFIXES = (
        "/api/v1/meta/refresh",
        "/api/v1/plans/optimize",
        "/api/v1/plans/recommend",
        "/api/v1/plans/evaluate",
        "/api/v1/entries/",
        "/api/v1/live",
    )

    def __init__(self, app, limiter: SlidingWindowRateLimiter) -> None:
        super().__init__(app)
        self.limiter = limiter

    def _match_bucket(self, request: Request) -> str | None:
        path = request.url.path
        for prefix in self.RATE_LIMITED_PREFIXES:
            if path.startswith(prefix):
                return prefix
        if path.startswith("/api/v1/players/") and path.endswith("/insights"):
            return "/api/v1/players/*/insights"
        return None

    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        if settings.rate_limit_enabled:
            bucket = self._match_bucket(request)
            if bucket is not None:
                client_ip = get_client_ip(request)
                allowed, retry_after = self.limiter.check(f"{client_ip}:{bucket}")
                if not allowed:
                    return JSONResponse(
                        status_code=429,
                        content={"detail": "Too many requests. Please retry later."},
                        headers={"Retry-After": str(retry_after)},
                    )
        return await call_next(request)
