from collections import deque
import json
import time

from fastapi import status

AUTH_THROTTLED_PATHS = ("/api/auth/login", "/api/auth/register")
_RATE_LIMIT_BODY = json.dumps(
    {
        "error": "Rate Limit Exceeded",
        "detail": "Too many API requests. Please wait a moment and try again.",
    }
).encode("utf-8")


class InMemoryRateLimitMiddleware:
    """Pure ASGI sliding-window per-IP rate limiter with dedicated auth throttling and eviction."""

    def __init__(
        self,
        app,
        max_requests_per_minute: int = 120,
        auth_max_requests_per_minute: int = 30,
    ) -> None:
        self.app = app
        self.max_requests = max_requests_per_minute
        self.auth_max_requests = auth_max_requests_per_minute
        self._request_windows: dict[str, deque[float]] = {}
        self._last_sweep = time.monotonic()

    @staticmethod
    def _prune_window(window: deque[float], now: float) -> None:
        while window and now - window[0] > 60.0:
            window.popleft()

    def _evict_expired_buckets(self, now: float) -> None:
        if now - self._last_sweep < 60.0:
            return
        self._last_sweep = now
        stale_keys = []
        for key, dq in self._request_windows.items():
            self._prune_window(dq, now)
            if not dq:
                stale_keys.append(key)
        for key in stale_keys:
            del self._request_windows[key]

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http" or self.max_requests <= 0:
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        if not path.startswith("/api"):
            await self.app(scope, receive, send)
            return

        client = scope.get("client")
        client_ip = client[0] if client else "unknown"
        is_auth_route = path in AUTH_THROTTLED_PATHS
        bucket_key = f"auth:{client_ip}" if is_auth_route else f"api:{client_ip}"
        limit = (
            max(self.auth_max_requests, self.max_requests // 10)
            if is_auth_route and self.max_requests > 500
            else (self.auth_max_requests if is_auth_route else self.max_requests)
        )

        now = time.monotonic()
        self._evict_expired_buckets(now)
        window = self._request_windows.setdefault(bucket_key, deque())
        self._prune_window(window, now)

        if len(window) >= limit:
            if not window:
                del self._request_windows[bucket_key]
            await send(
                {
                    "type": "http.response.start",
                    "status": status.HTTP_429_TOO_MANY_REQUESTS,
                    "headers": [
                        (b"content-type", b"application/json"),
                        (b"content-length", str(len(_RATE_LIMIT_BODY)).encode("ascii")),
                    ],
                }
            )
            await send({"type": "http.response.body", "body": _RATE_LIMIT_BODY})
            return

        window.append(now)
        await self.app(scope, receive, send)
