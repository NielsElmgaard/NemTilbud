import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { BackfillService } from "../../src/server/backfill/backfill-service.js";
import {
  type AppDatabase,
  createD1Database,
  createDatabase,
} from "../../src/server/db/client.js";
import * as schema from "../../src/server/db/schema.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
  ExternalQuantity,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  OfferDto,
  OffersResponse,
  ShoppingListResponse,
  WatchMatchesResponse,
} from "../../src/shared/types.js";
import { readAllD1MigrationsSql } from "../helpers/d1-migrations.js";
import { createStrictFakeD1 } from "../helpers/strict-fake-d1.js";
import { insertOffersWithProduct } from "../helpers/offer-product-links.js";

const NOW = new Date("2026-12-16T10:00:00.000Z");
const VALID_FROM = "2026-12-12T23:00:00.000Z";
const VALID_TO = "2026-12-19T22:59:59.000Z";
const SYNCED_AT = "2026-12-13T08:00:00.000Z";

const EMPTY_DATA_SOURCE: CircularDataSource = {
  sourceName: "fake",
  async fetchCirculars() {
    return [];
  },
  async fetchOffers() {
    return [];
  },
};

type AppDb = AppDatabase;

interface LegacyOfferSeed {
  chainId: string;
  externalId: string;
  title: string;
  description: string;
  /** Tjek `pricing.price` as stored before member pricing existed. */
  upstreamPrice: number;
  rawQuantity: ExternalQuantity | null;
  unitPriceMin: number | null;
  standardUnit: string | null;
  packSizeDisplay: string | null;
  /** Circular the Offer was listed in; defaults to the chain's weekly Circular. */
  circularKey?: string;
  validTo?: string;
}

async function seedCircular(
  db: AppDb,
  chainId: string,
  circularKey = `${chainId}-uge-51`,
  validTo = VALID_TO,
): Promise<string> {
  const circularId = `fake:${circularKey}`;
  await db.db
    .insert(schema.circulars)
    .values({
      id: circularId,
      chainId,
      source: "fake",
      externalId: circularKey,
      label: "Uge 51",
      validFrom: VALID_FROM,
      validTo,
      publishedAt: "2026-12-10T10:00:00.000Z",
      isNonFood: false,
      offerCount: 1,
      rawSnapshot: "{}",
      firstSyncedAt: SYNCED_AT,
      lastSyncedAt: SYNCED_AT,
    })
    .onConflictDoNothing();
  return circularId;
}

/**
 * Seeds an Offer row exactly as ingestion stored it before member pricing:
 * `total_price` is Tjek's `pricing.price`, no Member Requirement columns, and
 * the full upstream payload in `raw_snapshot`.
 */
async function seedLegacyOffer(db: AppDb, seed: LegacyOfferSeed): Promise<string> {
  const validTo = seed.validTo ?? VALID_TO;
  const circularId = await seedCircular(
    db,
    seed.chainId,
    seed.circularKey,
    validTo,
  );
  const id = `${seed.chainId}:${circularId}:${seed.externalId}`;
  await insertOffersWithProduct(db.db, {
    id,
    chainId: seed.chainId,
    circularId,
    source: "fake",
    externalId: seed.externalId,
    title: seed.title,
    description: seed.description,
    totalPrice: seed.upstreamPrice,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    validFrom: VALID_FROM,
    validTo,
    publishedAt: "2026-12-10T10:00:00.000Z",
    circularPage: 1,
    isNonFood: false,
    productId: null,
    categoryId: null,
    brand: null,
    unitPriceMin: seed.unitPriceMin,
    unitPriceMax: seed.unitPriceMin,
    standardUnit: seed.standardUnit,
    minBuyQuantity: 1,
    packSizeDisplay: seed.packSizeDisplay,
    rawQuantityJson: seed.rawQuantity ? JSON.stringify(seed.rawQuantity) : null,
    rawSnapshot: JSON.stringify({
      id: seed.externalId,
      heading: seed.title,
      description: seed.description,
      pricing: { price: seed.upstreamPrice, pre_price: null, currency: "DKK" },
      run_from: VALID_FROM,
      run_till: VALID_TO,
    }),
    firstSyncedAt: SYNCED_AT,
    lastSyncedAt: SYNCED_AT,
  });
  return id;
}

async function fetchOffers(app: ReturnType<typeof createApp>): Promise<OfferDto[]> {
  const res = await app.request("/api/offers?includeNonFood=true");
  expect(res.status).toBe(200);
  const body = (await res.json()) as OffersResponse;
  return body.groups.flatMap((g) => [g.bestOffer, ...g.alternativeOffers]);
}

/**
 * Fake upstream that republishes the seeded legacy Offers unchanged, the way
 * Tjek keeps serving the same current-week Circular until it expires.
 */
function republishingDataSource(seeds: LegacyOfferSeed[]): CircularDataSource {
  const circularKey = (seed: LegacyOfferSeed) =>
    seed.circularKey ?? `${seed.chainId}-uge-51`;
  return {
    sourceName: "fake",
    async fetchCirculars(chainExternalIds: string[]) {
      const seen = new Set<string>();
      const result: ExternalCircular[] = [];
      for (const seed of seeds) {
        const key = circularKey(seed);
        if (!chainExternalIds.includes(seed.chainId) || seen.has(key)) {
          continue;
        }
        seen.add(key);
        result.push({
          source: "fake",
          externalId: key,
          chainExternalId: seed.chainId,
          label: "Uge 51",
          validFrom: VALID_FROM,
          validTo: seed.validTo ?? VALID_TO,
          publishedAt: "2026-12-10T10:00:00.000Z",
          isNonFood: false,
          offerCount: 1,
          rawSnapshot: {},
        });
      }
      return result;
    },
    async fetchOffers(circularExternalId: string) {
      return seeds
        .filter((seed) => circularKey(seed) === circularExternalId)
        .map(
          (seed): ExternalOffer => ({
            source: "fake",
            externalId: seed.externalId,
            circularExternalId,
            chainExternalId: seed.chainId,
            title: seed.title,
            description: seed.description,
            totalPrice: seed.upstreamPrice,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: VALID_FROM,
            validTo: seed.validTo ?? VALID_TO,
            publishedAt: "2026-12-10T10:00:00.000Z",
            circularPage: 1,
            rawQuantity: seed.rawQuantity,
            rawSnapshot: { id: seed.externalId },
          }),
        );
    },
  };
}

function findOffer(all: OfferDto[], id: string): OfferDto {
  const offer = all.find((o) => o.id === id);
  expect(offer, `offer ${id}`).toBeDefined();
  return offer!;
}

function grams(size: number): ExternalQuantity {
  return {
    unitSymbol: "g",
    siUnitSymbol: "kg",
    siFactor: 0.001,
    sizeFrom: size,
    sizeTo: size,
    piecesFrom: 1,
    piecesTo: 1,
    piecesMin: null,
    piecesMax: null,
  };
}

/** Tjek quantity for a single piece (`pcs`), as mapped by the adapter. */
const PIECE_QUANTITY: ExternalQuantity = {
  unitSymbol: "pcs",
  siUnitSymbol: null,
  siFactor: null,
  sizeFrom: 1,
  sizeTo: 1,
  piecesFrom: 1,
  piecesTo: 1,
  piecesMin: null,
  piecesMax: null,
};

const AGURK: LegacyOfferSeed = {
  chainId: "lidl",
  externalId: "agurk",
  title: "Agurk",
  description: "Klasse 1. Pr. stk. 8,00 8.- Med Lidl Plus³ 1 Pr. stk. 6,00 6.-",
  upstreamPrice: 8,
  rawQuantity: PIECE_QUANTITY,
  unitPriceMin: 8,
  standardUnit: "stk",
  packSizeDisplay: "1 stk.",
};

const DANSKE_LOEG: LegacyOfferSeed = {
  chainId: "lidl",
  externalId: "loeg",
  title: "Danske løg",
  description: "Klasse 1. 2 kg. Pr. kg 6,00\nMed Lidl Plus³\nPr. kg 5,00",
  upstreamPrice: 12,
  rawQuantity: grams(2000),
  unitPriceMin: 6,
  standardUnit: "kg",
  packSizeDisplay: "2 kg",
};

const VITA_DOR: LegacyOfferSeed = {
  chainId: "lidl",
  externalId: "olie",
  title: "VITA D'OR olie",
  description:
    "1 l. Pr. l 12,00 Maks. 3 stk. pr. kunde.\nKuponpris ved køb på min. 200 kr.",
  upstreamPrice: 12,
  rawQuantity: null,
  unitPriceMin: 12,
  standardUnit: "l",
  packSizeDisplay: "1 l",
};

const SALATMESTEREN: LegacyOfferSeed = {
  chainId: "netto",
  externalId: "salat",
  title: "Salatmesteren pålægssalat",
  description:
    "150 g. Pr. kg 80,00 + PRIS 10:- Pr. kg 66,67 Gælder kun med Netto+ appen",
  upstreamPrice: 12,
  rawQuantity: grams(150),
  unitPriceMin: 80,
  standardUnit: "kg",
  packSizeDisplay: "150 g",
};

const PLAIN_REMA: LegacyOfferSeed = {
  chainId: "rema-1000",
  externalId: "skyr",
  title: "Skyr",
  description: "1 kg. Pr. kg 20,00",
  upstreamPrice: 20,
  rawQuantity: grams(1000),
  unitPriceMin: 20,
  standardUnit: "kg",
  packSizeDisplay: "1 kg",
};

const LURPAK: LegacyOfferSeed = {
  chainId: "365discount",
  externalId: "lurpak",
  title: "Lurpak smør eller smørbar",
  description:
    "Maks. 3 pakker pr. kunde\n200 g. Kg-pris 39,75. Medlemsrabat: 7,05.\nEt medlemskab af Coop koster et engangsbeløb på 200 kr. Læs mere på medlem.coop.dk\nPris ikke-medlem 15,00",
  upstreamPrice: 15,
  rawQuantity: grams(200),
  unitPriceMin: 75,
  standardUnit: "kg",
  packSizeDisplay: "200 g",
};

describe("Backfill re-normalizes stored Offers with member pricing (#73)", () => {
  const closables: Array<{ close(): void }> = [];

  afterEach(() => {
    while (closables.length > 0) {
      closables.pop()?.close();
    }
  });

  function setup() {
    const db = createDatabase(":memory:");
    closables.push(db);
    const app = createApp({ db, dataSource: EMPTY_DATA_SOURCE, clock: () => NOW });
    const backfill = new BackfillService({ db, clock: () => NOW });
    return { db, app, backfill };
  }

  it("adopts the Coop member price from the stored raw snapshot and stays idempotent across repeated runs", async () => {
    const { db, app, backfill } = setup();
    const lurpakId = await seedLegacyOffer(db, LURPAK);

    const before = findOffer(await fetchOffers(app), lurpakId);
    expect(before.totalPrice).toBe(15);
    expect(before.memberRequirement).toBeNull();

    const dryRun = await backfill.run({ dryRun: true });
    expect(dryRun.summary.memberPricingChangesCount).toBe(1);
    expect(findOffer(await fetchOffers(app), lurpakId).totalPrice).toBe(15);

    const first = await backfill.run({ dryRun: false });
    expect(first.summary.memberPricingChangesCount).toBe(1);

    const after = findOffer(await fetchOffers(app), lurpakId);
    expect(after.totalPrice).toBeCloseTo(7.95, 2);
    expect(after.nonMemberPrice).toBe(15);
    expect(after.memberRequirement).toEqual({
      label: "Coop-medlem",
      minBasketSpend: null,
      memberPriceUnparsed: false,
    });
    expect(after.unitPriceMin).toBeCloseTo(39.75, 2);
    expect(after.unitPriceMax).toBeCloseTo(39.75, 2);
    expect(after.standardUnit).toBe("kg");

    for (let run = 0; run < 2; run += 1) {
      const again = await backfill.run({ dryRun: false });
      expect(again.summary.hasChanges).toBe(false);
      expect(again.summary.offersUpdatedCount).toBe(0);
      expect(again.summary.memberPricingChangesCount).toBe(0);
    }
    const stable = findOffer(await fetchOffers(app), lurpakId);
    expect(stable.totalPrice).toBeCloseTo(7.95, 2);
    expect(stable.nonMemberPrice).toBe(15);
  });

  it("re-normalizes every Member Requirement shape while preserving offer IDs, Shopping List entries and Watch Matches", async () => {
    const { db, app, backfill } = setup();
    const agurkId = await seedLegacyOffer(db, AGURK);
    const loegId = await seedLegacyOffer(db, DANSKE_LOEG);
    const olieId = await seedLegacyOffer(db, VITA_DOR);
    const salatId = await seedLegacyOffer(db, SALATMESTEREN);
    const skyrId = await seedLegacyOffer(db, PLAIN_REMA);

    const addRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "offer", selectedOfferId: agurkId, quantity: 2 }),
    });
    expect(addRes.status).toBe(201);

    const [watch] = await db.db
      .insert(schema.watches)
      .values({
        name: "Salat",
        targetType: "keyword",
        targetQuery: "salat",
        conditionType: "any",
        createdAt: SYNCED_AT,
        updatedAt: SYNCED_AT,
      })
      .returning();
    await db.db.insert(schema.watchMatches).values({
      watchId: watch!.id,
      offerId: salatId,
      isSeen: true,
      seenAt: SYNCED_AT,
      matchedAt: SYNCED_AT,
    });

    const report = await backfill.run({ dryRun: false });
    expect(report.summary.memberPricingChangesCount).toBe(4);

    const all = await fetchOffers(app);
    expect(all.map((o) => o.id).sort()).toEqual(
      [agurkId, loegId, olieId, salatId, skyrId].sort(),
    );

    const agurk = findOffer(all, agurkId);
    expect(agurk.totalPrice).toBe(6);
    expect(agurk.nonMemberPrice).toBe(8);
    expect(agurk.unitPriceMin).toBe(6);
    expect(agurk.memberRequirement?.label).toBe("Lidl Plus");

    const loeg = findOffer(all, loegId);
    expect(loeg.totalPrice).toBe(10);
    expect(loeg.nonMemberPrice).toBe(12);
    expect(loeg.unitPriceMin).toBe(5);
    expect(loeg.memberRequirement?.label).toBe("Lidl Plus");

    const olie = findOffer(all, olieId);
    expect(olie.totalPrice).toBe(12);
    expect(olie.memberRequirement).toEqual(
      expect.objectContaining({ label: "Lidl Plus", minBasketSpend: 200 }),
    );

    const salat = findOffer(all, salatId);
    expect(salat.totalPrice).toBe(10);
    expect(salat.nonMemberPrice).toBe(12);
    expect(salat.unitPriceMin).toBeCloseTo(66.67, 2);
    expect(salat.memberRequirement?.label).toBe("Netto+");

    const skyr = findOffer(all, skyrId);
    expect(skyr.totalPrice).toBe(20);
    expect(skyr.nonMemberPrice).toBeNull();
    expect(skyr.memberRequirement).toBeNull();

    const listRes = await app.request("/api/shopping-list");
    const list = (await listRes.json()) as ShoppingListResponse;
    expect(list.entries).toHaveLength(1);
    expect(list.entries[0]!.selectedOfferId).toBe(agurkId);
    expect(list.entries[0]!.selectedOffer?.totalPrice).toBe(6);

    const matchesRes = await app.request("/api/watch-matches");
    const matches = (await matchesRes.json()) as WatchMatchesResponse;
    expect(matches.matches).toHaveLength(1);
    expect(matches.matches[0]!.offerId).toBe(salatId);
    expect(matches.matches[0]!.isSeen).toBe(true);
    expect(matches.matches[0]!.offer.totalPrice).toBe(10);

    const second = await backfill.run({ dryRun: false });
    expect(second.summary.hasChanges).toBe(false);
  });

  it("merges Offers that become canonical duplicates once the member price is adopted (ADR-0008), repointing Shopping List and Watch Matches", async () => {
    const { db, app, backfill } = setup();
    // Weekly Circular prints the dual price; a shorter app Circular lists the
    // same cucumber at the Lidl Plus price only. Before member pricing they
    // differed in totalPrice (8 vs 6) and were both kept.
    const weeklyId = await seedLegacyOffer(db, AGURK);
    const appOnlyId = await seedLegacyOffer(db, {
      ...AGURK,
      externalId: "agurk-app",
      circularKey: "lidl-plus-app",
      validTo: "2026-12-16T22:59:59.000Z",
      description: "Klasse 1. Med Lidl Plus³ 1 Pr. stk. 6,00 6.-",
      upstreamPrice: 6,
      unitPriceMin: 6,
    });

    const addRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "offer", selectedOfferId: appOnlyId }),
    });
    expect(addRes.status).toBe(201);
    const [watch] = await db.db
      .insert(schema.watches)
      .values({
        name: "Agurk",
        targetType: "keyword",
        targetQuery: "agurk",
        conditionType: "any",
        createdAt: SYNCED_AT,
        updatedAt: SYNCED_AT,
      })
      .returning();
    await db.db.insert(schema.watchMatches).values([
      { watchId: watch!.id, offerId: weeklyId, isSeen: false, matchedAt: SYNCED_AT },
      {
        watchId: watch!.id,
        offerId: appOnlyId,
        isSeen: true,
        seenAt: "2026-12-13T09:00:00.000Z",
        matchedAt: "2026-12-13T07:00:00.000Z",
      },
    ]);

    expect(
      (await fetchOffers(app)).filter((o) => o.chainId === "lidl"),
    ).toHaveLength(2);

    const dryRun = await backfill.run({ dryRun: true });
    expect(dryRun.summary.duplicateOffersMergedCount).toBe(1);
    expect(
      (await fetchOffers(app)).filter((o) => o.chainId === "lidl"),
    ).toHaveLength(2);

    const report = await backfill.run({ dryRun: false });
    expect(report.summary.duplicateOffersMergedCount).toBe(1);

    const lidlOffers = (await fetchOffers(app)).filter(
      (o) => o.chainId === "lidl",
    );
    expect(lidlOffers.map((o) => o.id)).toEqual([weeklyId]);
    expect(lidlOffers[0]!.totalPrice).toBe(6);
    expect(lidlOffers[0]!.nonMemberPrice).toBe(8);

    const list = (await (
      await app.request("/api/shopping-list")
    ).json()) as ShoppingListResponse;
    expect(list.entries.map((e) => e.selectedOfferId)).toEqual([weeklyId]);

    const matches = (await (
      await app.request("/api/watch-matches")
    ).json()) as WatchMatchesResponse;
    expect(matches.matches).toHaveLength(1);
    expect(matches.matches[0]!.offerId).toBe(weeklyId);
    expect(matches.matches[0]!.isSeen).toBe(true);

    const second = await backfill.run({ dryRun: false });
    expect(second.summary.hasChanges).toBe(false);
    expect(second.summary.duplicateOffersMergedCount).toBe(0);
  });

  it("keeps sync and backfill in agreement: sync re-normalizes legacy rows in place and later backfills find nothing to change", async () => {
    const db = createDatabase(":memory:");
    closables.push(db);
    const seeds = [AGURK, LURPAK];
    const app = createApp({
      db,
      dataSource: republishingDataSource(seeds),
      clock: () => NOW,
    });
    const backfill = new BackfillService({ db, clock: () => NOW });
    const agurkId = await seedLegacyOffer(db, AGURK);
    const lurpakId = await seedLegacyOffer(db, LURPAK);

    const addRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "offer", selectedOfferId: lurpakId }),
    });
    expect(addRes.status).toBe(201);

    for (let round = 0; round < 2; round += 1) {
      const syncRes = await app.request("/api/sync", { method: "POST" });
      expect(syncRes.status).toBe(200);

      const all = await fetchOffers(app);
      expect(all.map((o) => o.id).sort()).toEqual([agurkId, lurpakId].sort());
      expect(findOffer(all, agurkId)).toMatchObject({
        totalPrice: 6,
        nonMemberPrice: 8,
        unitPriceMin: 6,
      });
      const lurpak = findOffer(all, lurpakId);
      expect(lurpak.totalPrice).toBeCloseTo(7.95, 2);
      expect(lurpak.nonMemberPrice).toBe(15);
      expect(lurpak.memberRequirement?.label).toBe("Coop-medlem");

      // Sync stores only what the fake upstream returns as raw snapshot, so
      // backfill must recover the upstream price from the stored columns.
      const report = await backfill.run({ dryRun: false });
      expect(report.summary.offersUpdatedCount).toBe(0);
      expect(report.summary.memberPricingChangesCount).toBe(0);
      expect(report.summary.duplicateOffersMergedCount).toBe(0);
    }

    const list = (await (
      await app.request("/api/shopping-list")
    ).json()) as ShoppingListResponse;
    expect(list.entries.map((e) => e.selectedOfferId)).toEqual([lurpakId]);
    expect(list.entries[0]!.selectedOffer?.totalPrice).toBeCloseTo(7.95, 2);
  });

  it("re-normalizes, merges and stays idempotent on a D1 database built from migrations/d1", async () => {
    const sqlite = new Database(":memory:");
    closables.push(sqlite);
    sqlite.pragma("foreign_keys = ON");
    sqlite.exec(readAllD1MigrationsSql());
    const db = createD1Database(createStrictFakeD1(sqlite));
    const app = createApp({ db, dataSource: EMPTY_DATA_SOURCE, clock: () => NOW });
    const backfill = new BackfillService({ db, clock: () => NOW });

    const weeklyId = await seedLegacyOffer(db, AGURK);
    const appOnlyId = await seedLegacyOffer(db, {
      ...AGURK,
      externalId: "agurk-app",
      circularKey: "lidl-plus-app",
      validTo: "2026-12-16T22:59:59.000Z",
      description: "Klasse 1. Med Lidl Plus³ 1 Pr. stk. 6,00 6.-",
      upstreamPrice: 6,
      unitPriceMin: 6,
    });
    const lurpakId = await seedLegacyOffer(db, LURPAK);
    const addRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "offer", selectedOfferId: appOnlyId }),
    });
    expect(addRes.status).toBe(201);

    const first = await backfill.run({ dryRun: false });
    expect(first.summary.memberPricingChangesCount).toBe(3);
    expect(first.summary.duplicateOffersMergedCount).toBe(1);

    const all = await fetchOffers(app);
    expect(all.map((o) => o.id).sort()).toEqual([weeklyId, lurpakId].sort());
    expect(findOffer(all, weeklyId)).toMatchObject({
      totalPrice: 6,
      nonMemberPrice: 8,
      memberRequirement: { label: "Lidl Plus" },
    });
    expect(findOffer(all, lurpakId).totalPrice).toBeCloseTo(7.95, 2);

    const list = (await (
      await app.request("/api/shopping-list")
    ).json()) as ShoppingListResponse;
    expect(list.entries.map((e) => e.selectedOfferId)).toEqual([weeklyId]);

    const second = await backfill.run({ dryRun: false });
    expect(second.summary.hasChanges).toBe(false);
    expect(findOffer(await fetchOffers(app), lurpakId).totalPrice).toBeCloseTo(
      7.95,
      2,
    );
  });

  it("re-evaluates Watches after re-pricing so a member price under the threshold creates a Watch Match", async () => {
    const { db, app, backfill } = setup();
    const agurkId = await seedLegacyOffer(db, AGURK);
    const watchRes = await app.request("/api/watches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Billig agurk",
        targetType: "keyword",
        targetQuery: "agurk",
        conditionType: "max_total_price",
        thresholdValue: 7,
      }),
    });
    expect(watchRes.status).toBe(201);

    const fetchMatches = async () =>
      (await (await app.request("/api/watch-matches")).json()) as WatchMatchesResponse;
    expect((await fetchMatches()).matches).toEqual([]);

    await backfill.run({ dryRun: false });

    const after = await fetchMatches();
    expect(after.matches.map((m) => m.offer.id)).toEqual([agurkId]);
    expect(after.matches[0]!.offer).toMatchObject({
      totalPrice: 6,
      memberRequirement: { label: "Lidl Plus" },
    });
  });

  it("keeps the stored primary price when the raw snapshot lacks the upstream price of an app-only Offer", async () => {
    const { db, app, backfill } = setup();
    const offerId = await seedLegacyOffer(db, {
      chainId: "365discount",
      externalId: "kaffe",
      title: "Kaffe",
      description: "Medlemspris. Pris ikke-medlem 30,00",
      upstreamPrice: 25,
      rawQuantity: null,
      unitPriceMin: null,
      standardUnit: null,
      packSizeDisplay: null,
    });
    await db.db
      .update(schema.offers)
      .set({
        nonMemberPrice: 30,
        memberRequirementLabel: "Coop-medlem",
        rawSnapshot: JSON.stringify({ id: "kaffe" }),
      })
      .where(eq(schema.offers.id, offerId));

    const report = await backfill.run({ dryRun: false });

    expect(report.summary.memberPricingChangesCount).toBe(0);
    expect(findOffer(await fetchOffers(app), offerId)).toMatchObject({
      totalPrice: 25,
      nonMemberPrice: 30,
      memberRequirement: { label: "Coop-medlem" },
    });
  });

  it("does not count Offers merged away as duplicates among the updated Offers", async () => {
    const { db, backfill } = setup();
    await seedLegacyOffer(db, AGURK);
    await seedLegacyOffer(db, {
      ...AGURK,
      externalId: "agurk-app",
      circularKey: "lidl-plus-app",
      validTo: "2026-12-16T22:59:59.000Z",
      description: "Klasse 1. Med Lidl Plus³ 1 Pr. stk. 6,00 6.-",
      upstreamPrice: 6,
      unitPriceMin: 6,
    });

    const report = await backfill.run({ dryRun: true });

    expect(report.summary.duplicateOffersMergedCount).toBe(1);
    expect(report.summary.offersUpdatedCount).toBe(1);
  });
});
