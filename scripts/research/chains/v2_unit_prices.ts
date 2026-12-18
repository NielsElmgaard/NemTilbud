/**
 * Issue #143: the v2 Offers of one Chain, read through NemTilbud's own Tjek
 * adapter, with the primary price and Unit Price the sync would compute.
 *
 * Run from the repo root:
 *   npx tsx scripts/research/chains/v2_unit_prices.ts rema-1000 > v2-rema-1000.json
 *
 * Simplification: the sync decides non-food from the Offer's Category; here it
 * is the Circular's Non-food label only. REMA 1000 has no Non-food Circular.
 */

import { TjekDataSource } from "../../../src/server/ingestion/tjek-data-source.js";
import { normalizeOfferPricing } from "../../../src/server/normalization/offer-pricing.js";

const chainId = process.argv[2];
if (!chainId) {
  console.error("usage: v2_unit_prices.ts <chain-id>");
  process.exit(2);
}

const source = new TjekDataSource({ userAgent: "NemTilbud-research/0.1" });
const circulars = await source.fetchCirculars([chainId]);
const offers = [];
for (const circular of circulars) {
  for (const offer of await source.fetchOffers(circular.externalId)) {
    const { memberPricing, unitPrice } = normalizeOfferPricing({
      chainId,
      title: offer.title,
      description: offer.description,
      upstreamPrice: offer.totalPrice,
      rawQuantity: offer.rawQuantity,
      isNonFood: circular.isNonFood,
    });
    offers.push({
      id: offer.externalId,
      circularId: circular.externalId,
      circularLabel: circular.label,
      title: offer.title,
      description: offer.description,
      upstreamPrice: offer.totalPrice,
      primaryPrice: memberPricing.totalPrice,
      validFrom: offer.validFrom,
      validTo: offer.validTo,
      unitPriceMin: unitPrice.unitPriceMin,
      unitPriceMax: unitPrice.unitPriceMax,
      standardUnit: unitPrice.standardUnit,
      packSizeDisplay: unitPrice.packSizeDisplay,
      rawQuantity: offer.rawQuantity,
    });
  }
}

process.stdout.write(
  `${JSON.stringify(
    {
      fetchedAt: new Date().toISOString(),
      chainId,
      circulars: circulars.map((c) => ({
        id: c.externalId,
        label: c.label,
        validFrom: c.validFrom,
        validTo: c.validTo,
        offerCount: c.offerCount,
        isNonFood: c.isNonFood,
      })),
      offers,
    },
    null,
    1,
  )}\n`,
);
