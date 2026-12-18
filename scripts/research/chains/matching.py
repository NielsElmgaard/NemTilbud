"""Word matching between a Chain's product names and Tjek v2 Offer titles (issue #143).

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
