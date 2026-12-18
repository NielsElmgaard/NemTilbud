"""A polite GET for the issue #143 probes.

Stdlib only. Sends no credentials or cookies, pauses between requests, and
logs every exchange (status, time, rate-limit headers) for the trust question.
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request

USER_AGENT = "NemTilbud-research/0.1"
PAUSE_SECONDS = 1.0

LOG: list[dict] = []


def _interesting_headers(headers) -> dict[str, str]:
    keep = {}
    for name, value in headers.items():
        lower = name.lower()
        if any(part in lower for part in ("rate", "limit", "retry")) or lower in {"server", "cache-control", "x-cache", "via", "link"}:
            keep[lower] = value
    return keep


def get(url: str, accept: str = "application/json", pause: float = PAUSE_SECONDS, timeout: float = 60) -> tuple[int, bytes]:
    """GET `url`; returns (status, body). Never raises on an HTTP error status. A failure below HTTP (DNS,
    TLS, timeout) returns status 0 and the error text as the body."""
    time.sleep(pause)
    request = urllib.request.Request(url, headers={"user-agent": USER_AGENT, "accept": accept})
    started = time.monotonic()
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read()
            status, headers = response.status, response.headers
    except urllib.error.HTTPError as error:
        body, status, headers = error.read(), error.code, error.headers
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        body, status, headers = str(getattr(error, "reason", error)).encode("utf-8"), 0, {}
    LOG.append(
        {"url": url, "status": status, "seconds": round(time.monotonic() - started, 3), "headers": _interesting_headers(headers)}
    )
    return status, body


def get_json(url: str, pause: float = PAUSE_SECONDS):
    status, body = get(url, pause=pause)
    if status != 200:
        raise RuntimeError(f"GET {url}: HTTP {status}: {body[:200]!r}")
    return json.loads(body)


def log_summary() -> dict:
    statuses: dict[str, int] = {}
    for entry in LOG:
        statuses[str(entry["status"])] = statuses.get(str(entry["status"]), 0) + 1
    rate_headers = sorted({name for entry in LOG for name in entry["headers"] if "rate" in name or "limit" in name or "retry" in name})
    return {"requests": len(LOG), "statuses": statuses, "rate_limit_headers": rate_headers}
