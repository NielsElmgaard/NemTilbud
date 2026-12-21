"""Issue #143: trust facts for every route in the write-up.

For each route: whether its host resolves, one unauthenticated GET (status,
content type, rate-limit headers), the host's robots.txt, and the earliest
Wayback Machine capture under its path. About 40 requests in all, one a
second; sends no keys, tokens or cookies.

    python3 probe_routes.py routes.json
"""

from __future__ import annotations

import datetime as dt
import json
import re
import socket
import sys
import urllib.parse

from polite_http import LOG, get, log_summary

# (Chain, route, URL to GET, Wayback prefix to date it)
ROUTES = [
    ("rema-1000", "REMA web shop API v3", "https://api.digital.rema1000.dk/api/v3/products?per_page=1", "api.digital.rema1000.dk/api/"),
    ("rema-1000", "REMA web shop API v3, offers collection", "https://api.digital.rema1000.dk/api/v3/offers", None),
    ("rema-1000", "REMA website API (cphapp)", "https://cphapp.rema1000.dk/api/v1/campaigns", "cphapp.rema1000.dk/api/"),
    ("rema-1000", "Tjek (squid-api), REMA dealer", "https://squid-api.tjek.com/v2/catalogs?dealer_ids=11deC&limit=1", "squid-api.tjek.com/"),
    ("netto", "Salling Group leaflet offers (netto.dk config)", "https://api.sallinggroup.com/v1/leaflet-offers", "api.sallinggroup.com/v1/leaflet-offers"),
    ("netto", "Salling Group developer portal", "https://developer.sallinggroup.com/api-reference", "developer.sallinggroup.com/"),
    ("lidl", "Schwarz leaflet API v4", "https://endpoints.leaflets.schwarz/v4/flyer?flyer_identifier=d-13-19-dec&region_id=0&region_code=0", "endpoints.leaflets.schwarz/"),
    ("meny", "MENY Circular (iPaper flipbook)", "https://ugensavis.meny.dk/", "ugensavis.meny.dk/"),
    ("meny", "MENY website API (Drupal)", "https://api.meny.dk/", "api.meny.dk/"),
    ("365discount", "Coop API Management, marketing paper offers", "https://api.cl.coop.dk/marketingapi/v1.1/marketing/paperoffers", "api.cl.coop.dk/"),
    ("365discount", "Coop developer portal", "https://coopapi.developer.azure-api.net/", "coopapi.developer.azure-api.net/"),
]

# Hosts a developer programme would live on (Q1): do they resolve at all?
PORTAL_HOSTS = [
    "developer.rema1000.dk", "api.rema1000.dk", "apiportal.rema.no", "developer.sallinggroup.com",
    "documents.sallinggroup.com", "developer.lidl.dk", "developer.dagrofa.dk", "api.dagrofa.dk",
    "developer.coop.dk", "coopapi.developer.azure-api.net",
]

MAIN_SITES = ["https://rema1000.dk", "https://netto.dk", "https://www.lidl.dk", "https://meny.dk", "https://365discount.coop.dk"]


def resolves(host: str) -> bool:
    try:
        socket.getaddrinfo(host, 443)
        return True
    except socket.gaierror:
        return False


def robots(origin: str) -> dict:
    status, body = get(f"{origin}/robots.txt", accept="text/plain")
    lines = [line.strip() for line in body.decode("utf-8", "replace").splitlines()] if status == 200 else []
    return {"status": status, "rules": [line for line in lines if line.lower().startswith(("disallow", "allow", "user-agent"))][:40]}


def earliest_capture(prefix: str) -> dict:
    """The earliest Wayback capture under `prefix`, overall and per API version (/v1/ … /v4/).

    CDX sorts by URL, not time, so this asks for the first capture of every URL (collapse=urlkey) and takes
    the minimum. If the answer reaches the limit, the minimum is over a subset only: "truncated" says so.
    The CDX server is sometimes "Temporarily Offline"; up to three tries."""
    query = urllib.parse.urlencode(
        {"url": prefix, "matchType": "prefix", "output": "json", "fl": "timestamp,original,statuscode", "collapse": "urlkey", "limit": "20000"}
    )
    for _ in range(3):
        status, body = get(f"https://web.archive.org/cdx/search/cdx?{query}", pause=3.0, timeout=180)
        if status == 200 and body.strip().startswith(b"["):
            break
    else:
        return {"status": status, "error": body[:80].decode("utf-8", "replace")}
    rows = json.loads(body)[1:]
    if not rows:
        return {"status": status, "earliest": None, "urls": 0}

    def day(timestamp: str) -> str:
        return f"{timestamp[:4]}-{timestamp[4:6]}-{timestamp[6:8]}"

    first = min(rows, key=lambda row: row[0])
    versions = {}
    for timestamp, original, _ in rows:
        match = re.search(r"/(v\d)(?:/|\?|$)", original)
        if match and (match.group(1) not in versions or timestamp < versions[match.group(1)]):
            versions[match.group(1)] = timestamp
    return {
        "status": status,
        "urls": len(rows),
        "truncated": len(rows) >= 20000,
        "earliest": day(first[0]),
        "earliestUrl": first[1],
        "latestFirstCapture": day(max(row[0] for row in rows)),
        "earliestByVersion": {v: day(t) for v, t in sorted(versions.items())},
    }


def coop_apim_catalogue() -> dict:
    """The anonymous API and product lists of Coop's Azure API Management developer portal."""
    base = "https://coopapi.developer.azure-api.net/developer"
    version = "api-version=2022-04-01-preview"
    out: dict = {}
    status, body = get(f"{base}/apis?$top=100&$skip=0&skipWorkspaces=true&{version}")
    out["apisStatus"] = status
    if status == 200:
        out["apis"] = sorted(api.get("name") or api.get("id") for api in json.loads(body).get("value", []))
    # The operations of the two APIs that look like Circular data (ids from the API list).
    for api_id in ("580de3cd1665650ccc43590b", "offerapiv2"):
        status, body = get(f"{base}/apis/{api_id}/operations?$top=50&{version}")
        if status == 200:
            out[f"operations:{api_id}"] = sorted(
                f"{op.get('method')} {op.get('urlTemplate')}" for op in json.loads(body).get("value", [])
            )
        else:
            out[f"operations:{api_id}"] = status
    status, body = get(f"{base}/products?$top=50&{version}")
    out["productsStatus"] = status
    if status == 200:
        out["products"] = [
            {"name": p.get("name"), "approvalRequired": p.get("approvalRequired"), "terms": p.get("terms"), "description": (p.get("description") or "")[:300]}
            for p in json.loads(body).get("value", [])
        ]
    return out


def main(out_path: str) -> None:
    report = {"fetchedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "routes": [], "robots": {}}
    report["portalHostsResolve"] = {host: resolves(host) for host in PORTAL_HOSTS}
    origins = set(MAIN_SITES)
    for chain, name, url, wayback in ROUTES:
        host = urllib.parse.urlsplit(url).hostname or ""
        entry = {"chain": chain, "route": name, "url": url, "resolves": resolves(host)}
        if entry["resolves"]:
            status, body = get(url)
            entry["status"] = status
            entry["headers"] = LOG[-1]["headers"]
            entry["bodyStart"] = body[:160].decode("utf-8", "replace")
            origins.add(f"https://{host}")
        if wayback:
            entry["wayback"] = earliest_capture(wayback)
        report["routes"].append(entry)
    for origin in sorted(origins):
        report["robots"][origin] = robots(origin)
    report["coopApim"] = coop_apim_catalogue()
    report["http"] = log_summary()
    json.dump(report, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: probe_routes.py <out.json>")
    main(sys.argv[1])
