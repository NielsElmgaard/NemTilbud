import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { BackfillService } from "../../src/server/backfill/backfill-service.js";
import { createDatabase, type AppDatabase } from "../../src/server/db/client.js";
import type {
  ExternalCircular,
  ExternalOffer,
  ExternalQuantity,
} from "../../src/server/ingestion/circular-data-source.js";
import * as schema from "../../src/server/db/schema.js";
import { normalizeUnitPrice } from "../../src/server/normalization/unit-price.js";
import type { OfferDto, OffersResponse } from "../../src/shared/types.js";
import { insertOffersWithProduct } from "../helpers/offer-product-links.js";

// #75: an Offer listed in a Non-food Circular stays non-food through deduplication
// (fixture: the production Netto AU51 rows).
const NOW = new Date("2026-12-16T10:00:00.000Z");
const VALID_FROM = "2026-12-11T23:00:00.000Z";
const VALID_TO = "2026-12-18T22:59:59.000Z";

const PCS: ExternalQuantity = {
  unitSymbol: "pcs",
  siUnitSymbol: "pcs",
  siFactor: 1,
  sizeFrom: 1,
  sizeTo: 1,
  piecesFrom: 1,
  piecesTo: 1,
  piecesMin: null,
  piecesMax: null,
};

interface Item {
  key: string;
  title: string;
  description: string;
  price: number;
}

const ITEMS: Item[] = [
  { key: "affald", title: "Foldbar affaldsbeholder", description: "4,8 liter.", price: 30 },
  { key: "isspand", title: "Isspand med låg", description: "Kapacitet: 1,3 liter.", price: 99 },
  { key: "luffer", title: "Luffer", description: "Flere varianter og kvaliteter.", price: 40 },
];

const CIRCULARS: ExternalCircular[] = [
  { externalId: "weekly", isNonFood: false, label: "Netto AU51" },
  { externalId: "nonfood", isNonFood: true, label: "Netto AU51 Nonfood" },
].map((c) => ({
  source: "fake",
  externalId: c.externalId,
  chainExternalId: "netto",
  label: c.label,
  validFrom: VALID_FROM,
  validTo: VALID_TO,
  publishedAt: "2026-12-10T10:00:00.000Z",
  isNonFood: c.isNonFood,
  offerCount: ITEMS.length,
  rawSnapshot: {},
}));

function offersFor(circularExternalId: string, items: Item[] = ITEMS): ExternalOffer[] {
  return items.map((item) => ({
    source: "fake",
    externalId: `${circularExternalId}-${item.key}`,
    circularExternalId,
    chainExternalId: "netto",
    title: item.title,
    description: item.description,
    totalPrice: item.price,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    validFrom: VALID_FROM,
    validTo: VALID_TO,
    publishedAt: "2026-12-10T10:00:00.000Z",
    circularPage: 1,
    rawQuantity: PCS,
    rawSnapshot: {
      id: `${circularExternalId}-${item.key}`,
      heading: item.title,
      description: item.description,
      pricing: { price: item.price, pre_price: null, currency: "DKK" },
    },
  }));
}

async function netto(app: ReturnType<typeof createApp>): Promise<OfferDto[]> {
  const res = await app.request("/api/offers?includeNonFood=true");
  const body = (await res.json()) as OffersResponse;
  return body.groups
    .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
    .filter((o) => o.chainId === "netto");
}

function describeOffers(all: OfferDto[]) {
  return all
    .map((o) => ({
      title: o.title,
      categoryId: o.categoryId,
      isNonFood: o.isNonFood,
      unit: o.standardUnit,
      unitPrice: o.unitPriceMin,
    }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

function syncingApp(
  db: AppDatabase,
  circulars: () => ExternalCircular[],
  items: Item[] = ITEMS,
) {
  return createApp({
    db,
    dataSource: {
      sourceName: "fake",
      async fetchCirculars(ids) {
        return circulars().filter((c) => ids.includes(c.chainExternalId));
      },
      async fetchOffers(id) {
        return offersFor(id, items);
      },
    },
    clock: () => NOW,
  });
}

const STORED_AT = "2026-12-13T08:00:00.000Z";

/** Stores one Offer row per Circular, as ingestion did before Offer deduplication (#68). */
async function seedPreDeduplicationRows(db: AppDatabase): Promise<void> {
  for (const circular of CIRCULARS) {
    const circularId = `fake:${circular.externalId}`;
    await db.db.insert(schema.circulars).values({
      id: circularId,
      chainId: "netto",
      source: "fake",
      externalId: circular.externalId,
      label: circular.label,
      validFrom: VALID_FROM,
      validTo: VALID_TO,
      publishedAt: circular.publishedAt,
      isNonFood: circular.isNonFood,
      offerCount: ITEMS.length,
      rawSnapshot: "{}",
      firstSyncedAt: STORED_AT,
      lastSyncedAt: STORED_AT,
    });
    for (const offer of offersFor(circular.externalId)) {
      const unitPrice = normalizeUnitPrice({
        title: offer.title,
        description: offer.description,
        totalPrice: offer.totalPrice,
        rawQuantity: offer.rawQuantity,
        isNonFood: circular.isNonFood,
      });
      await insertOffersWithProduct(db.db, {
        id: `netto:${circularId}:${offer.externalId}`,
        chainId: "netto",
        circularId,
        source: "fake",
        externalId: offer.externalId,
        title: offer.title,
        description: offer.description,
        totalPrice: offer.totalPrice,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: VALID_FROM,
        validTo: VALID_TO,
        publishedAt: offer.publishedAt,
        circularPage: 1,
        isNonFood: circular.isNonFood,
        productId: null,
        categoryId: circular.isNonFood ? "nonfood-og-diverse" : "kolonial-og-konserves",
        brand: null,
        ...unitPrice,
        rawQuantityJson: JSON.stringify(offer.rawQuantity),
        rawSnapshot: JSON.stringify(offer.rawSnapshot),
        firstSyncedAt: STORED_AT,
        lastSyncedAt: STORED_AT,
      });
    }
  }
}

const EXPECTED_NON_FOOD = ITEMS.map((item) => ({
  title: item.title,
  categoryId: "nonfood-og-diverse",
  isNonFood: true,
  unit: "stk",
  unitPrice: item.price,
})).sort((a, b) => a.title.localeCompare(b.title));

describe("Non-food Circular signal survives Offer deduplication (#75)", () => {
  const dbs: AppDatabase[] = [];
  afterEach(() => {
    while (dbs.length) dbs.pop()?.close();
  });

  function newDb(): AppDatabase {
    const db = createDatabase(":memory:");
    dbs.push(db);
    return db;
  }

  it("keeps items listed in both the weekly and the Non-food Circular non-food after sync", async () => {
    const app = syncingApp(newDb(), () => CIRCULARS);

    const sync = await app.request("/api/sync", { method: "POST" });
    expect(sync.status).toBe(200);

    expect(describeOffers(await netto(app))).toEqual(EXPECTED_NON_FOOD);
  });

  it("keeps existing non-food Products non-food when both Circulars sync, also on a second sync", async () => {
    let circulars = [CIRCULARS[1]!];
    const app = syncingApp(newDb(), () => circulars);
    await app.request("/api/sync", { method: "POST" });
    expect(describeOffers(await netto(app))).toEqual(EXPECTED_NON_FOOD);

    circulars = CIRCULARS;
    await app.request("/api/sync", { method: "POST" });
    expect(describeOffers(await netto(app))).toEqual(EXPECTED_NON_FOOD);

    await app.request("/api/sync", { method: "POST" });
    expect(describeOffers(await netto(app))).toEqual(EXPECTED_NON_FOOD);
  });

  it("backfill agrees with sync on rows from the weekly Circular: dry-run, apply and dry-run report no changes", async () => {
    // As in production: the surviving canonical rows come from the weekly Circular.
    const db = newDb();
    let circulars = [CIRCULARS[0]!];
    const app = syncingApp(db, () => circulars);
    const backfill = new BackfillService({ db, clock: () => NOW });
    await app.request("/api/sync", { method: "POST" });
    circulars = CIRCULARS;
    await app.request("/api/sync", { method: "POST" });
    expect(describeOffers(await netto(app))).toEqual(EXPECTED_NON_FOOD);

    const dryRun = await backfill.run({ dryRun: true });
    const apply = await backfill.run({ dryRun: false });
    const secondDryRun = await backfill.run({ dryRun: true });

    expect(dryRun.summary.hasChanges).toBe(false);
    expect(apply.summary.hasChanges).toBe(false);
    expect(secondDryRun.summary.hasChanges).toBe(false);
    expect(describeOffers(await netto(app))).toEqual(EXPECTED_NON_FOOD);
  });

  it("backfill merges pre-deduplication rows from both Circulars into non-food Offers, then finds nothing to change", async () => {
    const db = newDb();
    await seedPreDeduplicationRows(db);
    const app = syncingApp(db, () => []);
    const backfill = new BackfillService({ db, clock: () => NOW });

    const apply = await backfill.run({ dryRun: false });
    const secondDryRun = await backfill.run({ dryRun: true });

    expect(apply.summary.duplicateOffersMergedCount).toBe(ITEMS.length);
    expect(describeOffers(await netto(app))).toEqual(EXPECTED_NON_FOOD);
    expect(secondDryRun.summary.hasChanges).toBe(false);
  });

  it("an Offer listed only in a Non-food Circular takes its food Category when its own text has one", async () => {
    const items: Item[] = [
      { key: "marabou", title: "Marabou chokolade", description: "185 g.", price: 20 },
      { key: "kagerulle", title: "Kagerulle", description: "Træ.", price: 50 },
    ];
    const app = syncingApp(newDb(), () => [CIRCULARS[1]!], items);
    await app.request("/api/sync", { method: "POST" });

    const byTitle = Object.fromEntries(
      describeOffers(await netto(app)).map((o) => [o.title, o]),
    );
    expect(byTitle["Marabou chokolade"]).toMatchObject({
      categoryId: "slik-og-snacks",
      isNonFood: false,
    });
    expect(byTitle["Kagerulle"]).toMatchObject({
      categoryId: "nonfood-og-diverse",
      isNonFood: true,
    });
  });

  it("a Category reassignment Alias Rule still wins over the Non-food Circular listing", async () => {
    const db = newDb();
    const app = syncingApp(db, () => CIRCULARS);
    const backfill = new BackfillService({ db, clock: () => NOW });
    await app.request("/api/sync", { method: "POST" });
    const luffer = (await netto(app)).find((o) => o.title === "Luffer")!;

    const reassign = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        productId: luffer.products[0]?.id,
        targetCategoryId: "baby-og-smaaboern",
      }),
    });
    expect(reassign.status).toBe(201);
    await app.request("/api/sync", { method: "POST" });

    expect(
      describeOffers(await netto(app)).find((o) => o.title === "Luffer"),
    ).toMatchObject({ categoryId: "baby-og-smaaboern", isNonFood: false });
    expect((await backfill.run({ dryRun: true })).summary.hasChanges).toBe(false);
  });

  it("sync reconciling pre-deduplication rows keeps the Non-food Circular signal for backfill", async () => {
    const db = newDb();
    await seedPreDeduplicationRows(db);
    // The Circulars are no longer fetched: only reconciliation merges the rows.
    const app = syncingApp(db, () => []);
    const backfill = new BackfillService({ db, clock: () => NOW });
    await app.request("/api/sync", { method: "POST" });

    const apply = await backfill.run({ dryRun: false });
    const secondDryRun = await backfill.run({ dryRun: true });

    expect(apply.summary.duplicateOffersMergedCount).toBe(0);
    expect(describeOffers(await netto(app))).toEqual(EXPECTED_NON_FOOD);
    expect(secondDryRun.summary.hasChanges).toBe(false);
  });
});
