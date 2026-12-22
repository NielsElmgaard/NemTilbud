# AI extraction of Brand and item text (#90)

Measured on 2026-12-22 with the scripts in `scripts/research/ai-extraction/`. Brand scores are **preliminary**: Niels has not approved the answer key.

## Recommendation

Use AI only to propose **Brands** for the fixed list, and add those that Niels confirms. Matching stays deterministic, so ADR-0001 stands. Do not build Product keys from AI answers.

## Setup

- 1,942 inputs: the alternatives (ADR-0010) of all Offers in production on 2026-12-22, the golden set (#87) and the answer key.
- `gemini-3.5-flash-lite` on the free tier, 20 titles per request, all inputs asked twice in different batches.
- The answer key has 150 titles, 50 of them from Øl, vin & spiritus. Claude drafted it before Gemini had seen any title. Only 16 have no Brand, so invented Brands are measured weakly.

## Results (run 1)

| | Rules today | AI Brands + rules | AI fields as key |
|---|---|---|---|
| Wrong Merges | 0 | 1 | 5 |
| Missed Merges | 12 | 11 | 13 |
| Returned Brands correct | 44/44 (100 %) | 128/130 (98.5 %) | 127/129 (98.4 %) |
| Titles with correct Brand | 60/150 (40 %) | 144/150 (96 %) | 143/150 (95 %) |
| The same, Øl, vin & spiritus | 9/50 (18 %) | 48/50 (96 %) | 47/50 (94 %) |

With run 2's answers, AI Brands + rules gives 1 Wrong Merge, 11 Missed Merges, 128/130 and 143/150. AI fields as key gives 3 Wrong Merges, 12 Missed Merges, 127/128 and 143/150.

| Threshold in the brief | AI Brands + rules | AI fields as key |
|---|---|---|
| 0 Wrong Merges | **No** (1) | **No** (5) |
| At least 95 % of returned Brands correct | Yes | Yes |
| Clearly more titles with the correct Brand | Yes | Yes |

## Why not AI fields as key

- They drop words that tell Products apart: "Citroner" / "Økologiske citroner", "Appelsiner" / "STORE APPELSINER", "Rødløg" / "Samsø rødløg".
- They are not stable. Between the runs 20.1 % of the keys changed, so without a permanent cache a Product would lose its history.

## What to handle with AI-proposed Brands

- **They hardly change merging.** The golden set gains one merge ("To Øl Implosion") and one Wrong Merge. The gain is in Brands themselves, for example Brand Watches.
- **One Wrong Merge.** With Juliane as a Brand, "JULIANE FRITGÅENDE AND" (frozen) and "FERSK FRITGÅENDE JULIANE AND" (fresh) land on one Product, because fuzzy matching is looser between Offers with the same Brand (0.65 against 0.85). Fresh against frozen must be kept apart before Juliane is added.
- **The proposals need a human.** Run 1 proposes 447 names and the two runs together 491. Among them are ordinary words ("Dansk", "Frilandsgris", "Premium"), misspellings ("Culineares" for Culinea), double Brands ("Tuborg/Carlsberg"), sub-lines ("Faustino 1") and the word "null". An ordinary word on the list hits every title that contains it.
- **Two runs find more than one.** Ignoring case and punctuation, 6.8 % of the Brands differ between the runs, mostly a Brand in one and none in the other.

New Brands change Product keys, so adding them needs a sync and a backfill in production.

## Cost and limits

- Paid: nothing. At paid prices all requests would have cost $0.49, and 350 new titles a day about $1.27 a month.
- The free tier allowed 15 requests a minute. Of 4,024 extractions 140 failed, all from that limit or a busy model (HTTP 503). A rerun answered every one of them.
- The free tier lets Google use what is sent. Only Circular text and Chain names were sent.
