"""Matching a Chain's rows to Tjek v2 Offers (issue #143): words, prices, Unit Price ranges, dates.

Deliberately crude: the probes count overlaps, and every residual wrong or
missed match they print is checked by hand in the write-up.
"""

from __future__ import annotations

import datetime as dt
import re
import unicodedata

COPENHAGEN = dt.timezone(dt.timedelta(hours=1))  # CET; the probe weeks have no DST change
STOPWORDS = {
    "eller", "rema", "med", "uden", "dansk", "danske", "stk", "ltr", "eko", "oeko", "oekologisk",
    "oekologiske", "frost", "fersk", "kl", "land", "sort", "varen", "lidl", "pr", "the", "and", "dkk",
}


def local_day(value: str) -> dt.date:
    """The Danish calendar day of an ISO timestamp."""
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(COPENHAGEN).date()


def fold(text: str) -> str:
    text = text.lower().replace("æ", "ae").replace("ø", "oe").replace("å", "aa")
    text = unicodedata.normalize("NFKD", text)
    return "".join(ch for ch in text if not unicodedata.combining(ch))


def tokens(text: str) -> set[str]:
    return {t for t in re.findall(r"[a-z]{3,}", fold(text)) if t not in STOPWORDS}


def words_match(a: str, b: str) -> bool:
    """Equal, or one of five or more letters inside the other (Danish compounds: kyllingebryst in kyllingebrystfilet)."""
    return a == b or (min(len(a), len(b)) >= 5 and (a in b or b in a))


def word_score(name: str, brand: str, title: str) -> int:
    """2 per word of `name` found in `title`, 1 per word of `brand`. 0 means no match. A title that is only a
    brand ("Ritter Sport") matches on the brand alone."""
    title_words = tokens(title)
    name_hits = sum(1 for w in tokens(name) if any(words_match(w, v) for v in title_words))
    brand_hits = sum(1 for w in tokens(brand) if any(words_match(w, v) for v in title_words))
    return 2 * name_hits + brand_hits


def same_price(price: float | None, offer: dict) -> bool:
    """A source price equals the Offer's price: the primary (member) price NemTilbud stores (ADR-0009), or the
    upstream v2 price, which is the non-member price on a dual-priced Offer."""
    return price is not None and any(abs(price - offer[key]) < 0.005 for key in ("primaryPrice", "upstreamPrice"))


def in_unit_price_range(value: float, offer: dict) -> bool:
    """`value` lies inside the Offer's NemTilbud Unit Price range, with 1 % (and 1 øre) slack for rounding."""
    return offer["unitPriceMin"] * 0.99 - 0.01 <= value <= offer["unitPriceMax"] * 1.01 + 0.01


def is_alternative_offer(title: str) -> bool:
    """An Alternative Offer by its title, as #100 counted them: "eller", but not "med eller uden"."""
    return bool(re.search(r"\beller\b", title, re.IGNORECASE)) and not re.search(r"med eller uden", title, re.IGNORECASE)
