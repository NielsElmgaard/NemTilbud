# Alias Rule proposals from the near-duplicate detector

NemTilbud does not turn the backfill's near-duplicate pairs into proposed
**Alias Rules** for the user to confirm. The detector stays a count in the
backfill report.

## Why this is out of scope

The detector compares the words in two **Product** keys within a **Category**.
Different items often share most of their words, so nearly all its pairs are
correct as separate **Products**:

```text
Hakket dansk grisekød 8-12%  |  hakket oksekød 8-12%
Tulip Bacon i skiver         |  Tulip Bacon i tern
Faxe Kondi                   |  Faxe Kondi Booster
```

On 2026-12-22 it flagged 354 pairs among 1640 Products in production. Read by
name, about 25–28 of them were real duplicates (7–8 %). The user would reject
more than nine proposals out of ten, and one wrong yes merges two different
items and mixes their price history. It also misses duplicates: "Viognier" and
the typo "Viogtnier" share no word, so they are never flagged.

About half of the real duplicates follow one pattern, a **Brand** with and
without a generic word ("Leffe" and "Leffe øl"). A deterministic matching rule
suits that better than one confirmed Alias Rule per pair, because it could also
cover Brands added later. #168 tracks it.

The rest are few enough to merge one at a time in the app, which already saves
the Alias Rule.

## What would change this

A detector where most pairs are real duplicates. The proposals would then be
worth confirming.

## Prior requests

- #91: "Near-duplicate detector proposes Alias Rules for confirmation"
