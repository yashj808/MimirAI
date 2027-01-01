import asyncio
from typing import Any

import httpx

from app.config import settings


class FPLAdapterError(Exception):
    """Raised when the upstream FPL API fails or returns an invalid payload shape."""


class FPLNotFoundError(FPLAdapterError):
    """Raised when the upstream FPL API returns HTTP 404 (non-transient)."""


class FPLClient:
    """Async HTTP client for public Fantasy Premier League API endpoints."""

    def __init__(
        self,
        base_url: str | None = None,
        timeout_seconds: float | None = None,
        max_retries: int | None = None,
        backoff_seconds: float = 0.5,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = (base_url or settings.fpl_base_url).rstrip("/")
        self.timeout_seconds = timeout_seconds or settings.fpl_request_timeout_seconds
        self.max_retries = settings.fpl_max_retries if max_retries is None else max_retries
        self.backoff_seconds = backoff_seconds
        self._transport = transport

    async def _get_json(self, path: str) -> Any:
        url = f"{self.base_url}{path}"
        last_error: Exception | None = None

        async with httpx.AsyncClient(
            timeout=self.timeout_seconds,
            transport=self._transport,
            headers={"User-Agent": "fpl-transfer-planner/0.1.0"},
        ) as client:
            for attempt in range(self.max_retries + 1):
                try:
                    response = await client.get(url)
                    if response.status_code == 429 or response.status_code >= 500:
                        raise httpx.HTTPStatusError(
                            f"Transient upstream status {response.status_code}",
                            request=response.request,
                            response=response,
                        )
                    if response.status_code == 404:
                        raise FPLNotFoundError(
                            f"Upstream FPL API returned 404 for {path}"
                        )
                    if response.status_code >= 400:
                        raise FPLAdapterError(
                            f"Upstream FPL API returned {response.status_code} for {path}"
                        )
                    return response.json()
                except FPLAdapterError:
                    raise
                except (httpx.TimeoutException, httpx.TransportError, httpx.HTTPStatusError, ValueError) as exc:
                    last_error = exc
                    if attempt < self.max_retries:
                        await asyncio.sleep(self.backoff_seconds * (2**attempt))
                        continue
                    break

        raise FPLAdapterError(f"Failed to fetch {path}: {last_error}") from last_error

    async def fetch_bootstrap_static(self) -> dict[str, Any]:
        data = await self._get_json("/bootstrap-static/")
        if not isinstance(data, dict):
            raise FPLAdapterError("bootstrap-static payload must be a JSON object")
        for required_key in ("events", "teams", "elements"):
            if required_key not in data or not isinstance(data[required_key], list):
                raise FPLAdapterError(f"bootstrap-static missing required list '{required_key}'")
        return data

    async def fetch_fixtures(self) -> list[dict[str, Any]]:
        data = await self._get_json("/fixtures/")
        if not isinstance(data, list):
            raise FPLAdapterError("fixtures payload must be a JSON array")
        for item in data:
            if not isinstance(item, dict) or "id" not in item or "team_h" not in item or "team_a" not in item:
                raise FPLAdapterError("fixtures item missing required keys (id, team_h, team_a)")
        return data

    async def fetch_element_summary(self, fpl_player_id: int) -> dict[str, Any]:
        data = await self._get_json(f"/element-summary/{fpl_player_id}/")
        if not isinstance(data, dict) or "history" not in data or "fixtures" not in data:
            raise FPLAdapterError(f"element-summary/{fpl_player_id} missing required keys")
        return data

    async def fetch_entry(self, entry_id: int) -> dict[str, Any]:
        data = await self._get_json(f"/entry/{entry_id}/")
        if not isinstance(data, dict) or "id" not in data:
            raise FPLAdapterError(f"entry/{entry_id} payload is invalid")
        return data

    async def fetch_entry_history(self, entry_id: int) -> dict[str, Any]:
        data = await self._get_json(f"/entry/{entry_id}/history/")
        if not isinstance(data, dict) or "current" not in data:
            raise FPLAdapterError(f"entry/{entry_id}/history payload is invalid")
        return data

    async def fetch_entry_picks(self, entry_id: int, gameweek: int) -> dict[str, Any]:
        data = await self._get_json(f"/entry/{entry_id}/event/{gameweek}/picks/")
        if not isinstance(data, dict) or "picks" not in data or not isinstance(data["picks"], list):
            raise FPLAdapterError(f"entry/{entry_id}/event/{gameweek}/picks payload is invalid")
        return data

    async def fetch_entry_transfers(self, entry_id: int) -> list[dict[str, Any]]:
        data = await self._get_json(f"/entry/{entry_id}/transfers/")
        if not isinstance(data, list):
            raise FPLAdapterError(f"entry/{entry_id}/transfers payload is invalid")
        return data

    async def fetch_event_live(self, gameweek: int) -> dict[str, Any]:
        data = await self._get_json(f"/event/{gameweek}/live/")
        if not isinstance(data, dict) or "elements" not in data or not isinstance(data["elements"], list):
            raise FPLAdapterError(f"event/{gameweek}/live payload is invalid")
        return data
