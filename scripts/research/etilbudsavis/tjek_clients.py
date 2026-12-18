"""Minimal clients for the two Tjek surfaces compared in issue #100.

Stdlib only. The app API key is read from ETILBUDSAVIS_APP_API_KEY; it is the
public key embedded in the eTilbudsavis Android app (see
sshine/etilbudsavis-rs, re/analysis/api.md) and is never committed here.
"""

from __future__ import annotations

import base64
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field

APP_URL = "https://etilbudsavis.tjek.com/"
V2_URL = "https://api.etilbudsavis.dk/v2"
USER_AGENT = "NemTilbud-research/0.1"

# Same dealer ids and search circle as src/server/ingestion/tjek-data-source.ts.
CHAINS: dict[str, str] = {
    "rema-1000": "11deC",
    "netto": "9ba51",
    "lidl": "71c90",
    "meny": "267e1m",
    "365discount": "DWZE1w",
}
V2_LAT, V2_LNG, V2_RADIUS = "55.6761", "12.5683", "50000"
COPENHAGEN_GEOHASH = "u3buv"


def app_api_key() -> str:
    key = os.environ.get("ETILBUDSAVIS_APP_API_KEY", "").strip()
    if not key:
        sys.exit(
            "Set ETILBUDSAVIS_APP_API_KEY to the eTilbudsavis app's public key "
            "(sshine/etilbudsavis-rs, re/analysis/api.md)."
        )
    return key


def _sort_keys(value):
    if isinstance(value, dict):
        return {k: _sort_keys(value[k]) for k in sorted(value)}
    if isinstance(value, list):
        return [_sort_keys(v) for v in value]
    return value


def encode_key(data_key: str, params) -> str:
    payload = json.dumps(_sort_keys([data_key, params]), separators=(",", ":"), ensure_ascii=False)
    return base64.b64encode(payload.encode("utf-8")).decode("ascii")


@dataclass
class RequestLog:
    """Every HTTP exchange, for the rate-limit question (Q5)."""

    entries: list[dict] = field(default_factory=list)

    def add(self, surface: str, status: int, seconds: float, headers: dict[str, str], keys: int) -> None:
        self.entries.append(
            {"surface": surface, "status": status, "seconds": round(seconds, 3), "keys": keys, "headers": headers}
        )


LOG = RequestLog()


def _interesting_headers(headers) -> dict[str, str]:
    keep = {}
    for name, value in headers.items():
        lower = name.lower()
        if "rate" in lower or "limit" in lower or "retry" in lower or lower in {"cf-cache-status", "x-cache", "server", "via"}:
            keep[lower] = value
    return keep


def _send(surface: str, request: urllib.request.Request, keys: int) -> bytes:
    for attempt in range(4):
        started = time.monotonic()
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                body = response.read()
                LOG.add(surface, response.status, time.monotonic() - started, _interesting_headers(response.headers), keys)
                return body
        except urllib.error.HTTPError as error:
            LOG.add(surface, error.code, time.monotonic() - started, _interesting_headers(error.headers), keys)
            if error.code == 429 or error.code >= 500:
                retry_after = error.headers.get("retry-after")
                time.sleep(float(retry_after) if retry_after else 2 ** attempt)
                continue
            raise
    raise RuntimeError(f"{surface}: gave up after retries")


def app_location(geohash: str = COPENHAGEN_GEOHASH) -> str:
    return urllib.parse.quote(json.dumps({"country": "DK", "geohash": geohash, "source": "manual"}, separators=(",", ":")))


def app_read(requests: list[tuple[str, object]], geohash: str = COPENHAGEN_GEOHASH) -> list[dict]:
    """POST one batch of [dataKey, params] reads; returns the NDJSON lines in request order."""
    keys = [encode_key(k, p) for k, p in requests]
    body = json.dumps({"data": keys}).encode("utf-8")
    request = urllib.request.Request(
        APP_URL,
        data=body,
        method="POST",
        headers={
            "x-api-key": app_api_key(),
            "x-location": app_location(geohash),
            "content-type": "application/json",
            "user-agent": USER_AGENT,
        },
    )
    raw = _send("app", request, len(keys)).decode("utf-8")
    by_key = {}
    for line in raw.splitlines():
        if line.strip():
            record = json.loads(line)
            by_key[record["key"]] = record
    return [by_key.get(k, {"key": k, "status": "missing"}) for k in keys]


def app_read_chunked(requests: list[tuple[str, object]], chunk: int = 40, geohash: str = COPENHAGEN_GEOHASH) -> list[dict]:
    """Like app_read, in batches of `chunk` keys; the API takes at most 50 keys per request."""
    out: list[dict] = []
    for start in range(0, len(requests), chunk):
        out.extend(app_read(requests[start : start + chunk], geohash))
    return out


def app_value(data_key: str, params, geohash: str = COPENHAGEN_GEOHASH):
    record = app_read([(data_key, params)], geohash)[0]
    if record.get("status") != "success":
        raise RuntimeError(f"{data_key} {params}: {record}")
    return record["value"]


def app_offers(params: dict, geohash: str = COPENHAGEN_GEOHASH, page_size: int = 100) -> list[dict]:
    """Page through the `offers` data key."""
    out: list[dict] = []
    offset = 0
    while True:
        value = app_value("offers", {**params, "pagination": {"limit": page_size, "offset": offset}}, geohash)
        page = value.get("data", [])
        out.extend(page)
        if len(page) < page_size:
            return out
        offset += page_size


def v2_get(path: str, params: dict[str, str]) -> object:
    url = f"{V2_URL}/{path}?{urllib.parse.urlencode(params)}"
    request = urllib.request.Request(url, headers={"accept": "application/json", "user-agent": USER_AGENT})
    return json.loads(_send("v2", request, 1))


def v2_circle() -> dict[str, str]:
    return {"r_lat": V2_LAT, "r_lng": V2_LNG, "r_radius": V2_RADIUS, "r_locale": "da_DK"}


def v2_catalogs(dealer_id: str) -> list[dict]:
    return v2_get("catalogs", {"dealer_ids": dealer_id, "limit": "100", **v2_circle()})  # type: ignore[return-value]


def v2_chain_offers(dealer_id: str) -> tuple[set[str], list[dict]]:
    """The v2 Circular ids of a Chain, and every Offer in them, as the Tjek adapter reads them."""
    catalog_ids = {c["id"] for c in v2_catalogs(dealer_id) if (c.get("offer_count") or 0) > 0}
    offers = [offer for catalog_id in sorted(catalog_ids) for offer in v2_offers(catalog_id)]
    return catalog_ids, offers


def v2_offers(catalog_id: str) -> list[dict]:
    out: list[dict] = []
    offset = 0
    while True:
        page = v2_get("offers", {"catalog_ids": catalog_id, "limit": "100", "offset": str(offset), **v2_circle()})
        out.extend(page)  # type: ignore[arg-type]
        if len(page) < 100:  # type: ignore[arg-type]
            return out
        offset += 100
