# AI extraction prototype (issue #90)

Throwaway scripts that measure whether Gemini finds Brands and item text in Offer titles better than the fixed rules. They change nothing in the app. The export only reads production, and everything they write is under `data/ai-extraction/`, which git ignores.

They compare three variants:

1. **Rules:** the matching as it is.
2. **AI Brands + rules:** the Brands the model finds are added to the fixed list, and the rules do the rest.
3. **AI fields:** the Product key is built from the model's fields alone.

## Setup

1. In [AI Studio](https://aistudio.google.com), make an API key in a project without a billing account. The model is free there, within the limits AI Studio shows. Google may use what is sent to improve its products, so send only Circular text.
2. Put the key in `.env` as `GEMINI_API_KEY=...`. Never commit it.

## Run

From the repo root:

```sh
# 1. Export the Offer titles (read-only, needs a Wrangler login)
mkdir -p data/ai-extraction
npx wrangler@4 d1 execute nemtilbud --remote --json --command "SELECT DISTINCT title, description, chain_id AS chain FROM offers ORDER BY title, chain_id" > data/ai-extraction/offers.json

# 2. Try 20 titles, then all of them, then all again to measure stability
npx tsx --env-file=.env scripts/research/ai-extraction/extract.ts --run 1 --limit 20
npx tsx --env-file=.env scripts/research/ai-extraction/extract.ts --run 1
npx tsx --env-file=.env scripts/research/ai-extraction/extract.ts --run 2

# 3. Write the report from the cached answers (no API calls)
npx tsx scripts/research/ai-extraction/report.ts > data/ai-extraction/report.md
```

Each request holds 20 titles, in another order per run. On 2026-12-22 the free tier allowed 15 requests a minute, so a full run of about 1,950 titles takes about 7 minutes. An interrupted or partly failed run continues where it stopped when the same command runs again. A changed prompt starts a new cache.

## Brand answer key

`brand-answer-key.json` holds 150 titles with the correct Brand, or null: 50 from Øl, vin & spiritus and 100 spread over the other Categories. It was drafted before the model had seen any title. `accepted` lists other names that also count. Brand scores are preliminary until `approval.status` is `approved`.
