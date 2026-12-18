"""Issue #143: which service shows each Chain's Circular on the Chain's own website.

Reads each Chain's tilbudsavis page once (5 requests) and reports which known
Circular services its HTML names, with the Tjek dealer or publication ids it
contains. Reading a page to see which API it calls is all this does.

    python3 probe_circular_pages.py circular-pages.json
"""

from __future__ import annotations

import datetime as dt
import json
import re
import sys

from polite_http import get, log_summary

PAGES = {
    "rema-1000": "https://rema1000.dk/avis",
    "netto": "https://netto.dk/netto-avisen/",
    "lidl": "https://www.lidl.dk/c/tilbudsavis/s10013730",
    "meny": "https://meny.dk/ugensavis",
    "365discount": "https://365discount.coop.dk/365avis/",
}

# A service, and text in a page's HTML that shows the page loads it.
MARKERS = {
    "Tjek": [r"squid-api\.tjek\.com", r"sgn-sdk", r"shopgun", r"etilbudsavis"],
    "iPaper": [r"ipaper\.io", r"ugensavis\.meny\.dk"],
    "Schwarz leaflets": [r"leaflets\.schwarz"],
}
TJEK_IDS = {
    "dealer ids": r"(?:dealer_?[iI]d|business_id|sgnDealerID)\W{1,4}([0-9A-Za-z_-]{4,12})",
    "publication ids": r"data-publication-id=\W?([0-9A-Za-z_-]{6,12})",
}


def main(out_path: str) -> None:
    report: dict = {"fetchedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "pages": {}}
    for chain, url in PAGES.items():
        status, body = get(url, accept="text/html")
        html = body.decode("utf-8", "replace")
        report["pages"][chain] = {
            "url": url,
            "status": status,
            "services": {
                service: sorted({m.group(0) for pattern in patterns for m in re.finditer(pattern, html, re.IGNORECASE)})
                for service, patterns in MARKERS.items()
                if any(re.search(pattern, html, re.IGNORECASE) for pattern in patterns)
            },
            **{name: sorted(set(re.findall(pattern, html))) for name, pattern in TJEK_IDS.items()},
        }
    report["http"] = log_summary()
    json.dump(report, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: probe_circular_pages.py <out.json>")
    main(sys.argv[1])
