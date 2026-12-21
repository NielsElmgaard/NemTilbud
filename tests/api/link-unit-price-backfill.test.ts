import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import {
  BackfillService,
  formatBackfillReportText,
} from "../../src/server/backfill/backfill-service.js";
import { createDatabase } from "../../src/server/db/client.js";
import { type AppDatabase, createD1Database } from "../../src/server/db/database.js";
import type {
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  OfferVariant,
  OfferVariantsAnswer,
} from "../../src/server/ingestion/offer-variant-source.js";
import type { OfferDto, OffersResponse } from "../../src/shared/types.js";
import { readAllD1MigrationsSql } from "../helpers/d1-migrations.js";
import { createStrictFakeD1 } from "../helpers/strict-fake-d1.js";

/**
 * The other two ways an Offer's links change, a backfill and a merge of two
 * Products, keep correct link Unit Prices (#150, ADR-0012).
 */

const NOW = new Date("2026-12-02T12:00:00.000Z");
const WEEK = {
  validFrom: "2026-11-30T00:00:00.000Z",
  validTo: "2026-12-06T23:59:59.000Z",
  publishedAt: "2026-11-25T10:00:00.000Z",
};
const CIRCULAR: ExternalCircular = {
  source: "fake",
  externalId: "uge",
  chainExternalId: "rema-1000",
  label: "Uge 49",
  ...WEEK,
  isNonFood: false,
  offerCount: 1,
  rawSnapshot: {},
};

const CREAM = "Karolines Køkken piskefløde 36%";
const MILK = "Arla sødmælk 3.5%";
const JUICE = "Rynkeby æblejuice";
const CREAM_VARIANT: OfferVariant = { name: "PISKEFLØDE 36%", size: 0.5, unit: "liter" };
const MILK_VARIANT: OfferVariant = { name: "SØDMÆLK 3,5%", size: 1, unit: "liter" };
const JUICE_VARIANT: OfferVariant = {
  name: "RYNKEBY ÆBLEJUICE",
  size: 250,
  unit: "milliliter",
};

/** [Unit Price min, Unit Price max, pack size] */
type Values = [number | null, number | null, string | null];
const OFFERS_OWN: Values = [10, 40, "0,25–1 l"];
const CREAM_OWN: Values = [20, 20, "0,5 l"];
const MILK_OWN: Values = [10, 10, "1 l"];
const JUICE_OWN: Values = [40, 40, "250 ml"];

/** Cream, milk or juice, 0,25–1 l for 10 kr.: 10–40 kr/l. */
function drinksOffer(overrides: Partial<ExternalOffer> = {}): ExternalOffer {
  return {
    source: "fake",
    externalId: "drikke",
    circularExternalId: "uge",
    chainExternalId: "rema-1000",
    title: `${CREAM}, ${MILK} eller ${JUICE}`,
    description: "0,25-1 l",
    totalPrice: 10,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    ...WEEK,
    circularPage: 1,
    rawQuantity: {
      unitSymbol: "l",
      siUnitSymbol: "l",
      siFactor: 1,
      sizeFrom: 0.25,
      sizeTo: 1,
      piecesFrom: 1,
      piecesTo: 1,
      piecesMin: null,
      piecesMax: null,
    },
    rawSnapshot: {},
    ...overrides,
  };
}

function read(...variants: OfferVariant[]): OfferVariantsAnswer {
  return { status: "read", variants };
}
const ALL_READ = read(CREAM_VARIANT, MILK_VARIANT, JUICE_VARIANT);

describe.each(["local SQLite", "D1"] as const)(
  "Link Unit Prices outside a sync, on %s (#150)",
  (kind) => {
    const closables: Array<{ close(): void }> = [];
    afterEach(() => {
      while (closables.length > 0) closables.pop()?.close();
    });

    async function openDb(): Promise<{ db: AppDatabase; sqlite: Database.Database }> {
      if (kind === "local SQLite") {
        const db = createDatabase(":memory:");
        closables.push(db);
        return { db, sqlite: db.sqlite };
      }
      const sqlite = new Database(":memory:");
      sqlite.pragma("foreign_keys = ON");
      closables.push(sqlite);
      const fakeD1 = createStrictFakeD1(sqlite);
      await fakeD1.exec!(readAllD1MigrationsSql());
      return { db: createD1Database(fakeD1), sqlite };
    }

    /** A database after one sync of the Offers with the given answers. */
    async function synced(
      offers: ExternalOffer[],
      answers: Record<string, OfferVariantsAnswer>,
      circulars: ExternalCircular[] = [CIRCULAR],
    ) {
      const { db, sqlite } = await openDb();
      const app = createApp({
        db,
        clock: () => NOW,
        dataSource: {
          sourceName: "fake",
          fetchCirculars: async (chainIds) =>
            circulars.filter((c) => chainIds.includes(c.chainExternalId)),
          fetchOffers: async (id) =>
            offers.filter((o) => o.circularExternalId === id),
        },
        variantSource: { fetchVariants: async () => new Map(Object.entries(answers)) },
      });
      const post = async (path: string, body?: unknown) => {
        const res = await app.request(path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        expect(res.status).toBeLessThan(300);
      };
      await post("/api/sync");

      const offerDtos = async (): Promise<OfferDto[]> => {
        const body = (await (
          await app.request("/api/offers?window=current")
        ).json()) as OffersResponse;
        return body.groups.flatMap((g) => [g.bestOffer, ...g.alternativeOffers]);
      };
      return {
        sqlite,
        post,
        offerDtos,
        async products(): Promise<Record<string, Values>> {
          const dtos = await offerDtos();
          expect(dtos).toHaveLength(1);
          return Object.fromEntries(
            dtos[0]!.products.map((p) => [
              p.name,
              [p.unitPriceMin, p.unitPriceMax, p.packSizeDisplay] as Values,
            ]),
          );
        },
        async productId(name: string): Promise<string> {
          return (await offerDtos())
            .flatMap((o) => o.products)
            .find((p) => p.name === name)!.id;
        },
        backfill: (dryRun: boolean, maxExamples?: number) =>
          new BackfillService({ db, clock: () => NOW }).run({ dryRun, maxExamples }),
        /** As when the matching rules found none of the variants. */
        clearLinkUnitPrices: () =>
          sqlite.exec(
            "UPDATE offer_products SET unit_price_min = NULL, unit_price_max = NULL, pack_size_display = NULL",
          ),
      };
    }

    describe("backfill", () => {
      it("a dry-run counts and lists changed link Unit Prices and writes nothing", async () => {
        const s = await synced([drinksOffer()], {
          drikke: read(CREAM_VARIANT, MILK_VARIANT),
        });
        s.sqlite
          .prepare(
            `UPDATE offer_products
             SET unit_price_min = NULL, unit_price_max = NULL, pack_size_display = NULL
             WHERE product_id = ?`,
          )
          .run(await s.productId(CREAM));
        s.sqlite
          .prepare(
            `UPDATE offer_products SET unit_price_min = 12, unit_price_max = 12
             WHERE product_id = ?`,
          )
          .run(await s.productId(MILK));
        const before = await s.products();

        const report = await s.backfill(true);

        expect(report.summary).toMatchObject({
          linkUnitPriceChangesCount: 2,
          unitPriceChangesCount: 0,
          offersUpdatedCount: 1,
          hasChanges: true,
        });
        expect(report.linkUnitPriceChanges).toHaveLength(2);
        expect(report.linkUnitPriceChanges).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              productName: CREAM,
              standardUnit: "l",
              before: null,
              after: { unitPriceMin: 20, unitPriceMax: 20, packSizeDisplay: "0,5 l" },
            }),
            expect.objectContaining({
              productName: MILK,
              before: { unitPriceMin: 12, unitPriceMax: 12, packSizeDisplay: "1 l" },
              after: { unitPriceMin: 10, unitPriceMax: 10, packSizeDisplay: "1 l" },
            }),
          ]),
        );
        const text = formatBackfillReportText(report);
        expect(text).toContain("Ændrede enhedspriser pr. produkt (2 af 2):");
        expect(text).toContain(`${CREAM}: ingen -> 20.00 kr/l (0,5 l)`);
        expect(text).toContain(`${MILK}: 12.00 kr/l (1 l) -> 10.00 kr/l (1 l)`);
        expect(await s.products()).toEqual(before);

        const capped = await s.backfill(true, 1);
        expect(capped.linkUnitPriceChanges).toHaveLength(1);
        expect(capped.summary.linkUnitPriceChangesCount).toBe(2);
      });

      it("an apply updates an Offer when only its link Unit Prices change; a second finds no changes", async () => {
        const s = await synced([drinksOffer()], { drikke: ALL_READ });
        s.clearLinkUnitPrices();

        await s.backfill(false);

        const expected = { [CREAM]: CREAM_OWN, [MILK]: MILK_OWN, [JUICE]: JUICE_OWN };
        expect(await s.products()).toEqual(expected);
        const second = await s.backfill(false);
        expect(second.summary).toMatchObject({
          hasChanges: false,
          linkUnitPriceChangesCount: 0,
        });
        expect(await s.products()).toEqual(expected);
      });

      it("keeps link Unit Prices when something else about the Offer changes", async () => {
        const s = await synced([drinksOffer()], { drikke: ALL_READ });
        const before = await s.products();
        s.sqlite.exec("UPDATE offers SET category_id = 'koed-og-fjerkrae'");

        const { summary } = await s.backfill(false);

        expect(summary).toMatchObject({
          categoryChangesCount: 1,
          linkUnitPriceChangesCount: 0,
        });
        expect(await s.products()).toEqual(before);
      });

      it("clears a link Unit Price its variants no longer give", async () => {
        const s = await synced([drinksOffer()], { drikke: ALL_READ });
        s.sqlite.exec(`UPDATE offers SET variants_json = '${JSON.stringify([MILK_VARIANT])}'`);

        await s.backfill(false);

        expect(await s.products()).toEqual({
          [CREAM]: OFFERS_OWN,
          [MILK]: MILK_OWN,
          [JUICE]: OFFERS_OWN,
        });
      });

      it("changes nothing for an Offer without stored variants", async () => {
        const s = await synced([drinksOffer()], {});

        const { summary } = await s.backfill(false);

        expect(summary).toMatchObject({ hasChanges: false, linkUnitPriceChangesCount: 0 });
        expect(await s.products()).toEqual({
          [CREAM]: OFFERS_OWN,
          [MILK]: OFFERS_OWN,
          [JUICE]: OFFERS_OWN,
        });
      });

      it.each(["drikke", "kopi"])(
        "gives the survivor of merged duplicates the variants only '%s' has",
        async (withVariants) => {
          const weekend = "2026-12-04T00:00:00.000Z";
          const s = await synced(
            [
              drinksOffer(),
              drinksOffer({
                externalId: "kopi",
                circularExternalId: "weekend",
                validFrom: weekend,
                totalPrice: 11,
              }),
            ],
            { [withVariants]: ALL_READ },
            [CIRCULAR, { ...CIRCULAR, externalId: "weekend", validFrom: weekend }],
          );
          // Re-pricing makes the two identical.
          s.sqlite.exec("UPDATE offers SET total_price = 10 WHERE external_id = 'kopi'");

          const { summary } = await s.backfill(false);

          expect(summary.duplicateOffersMergedCount).toBe(1);
          expect(await s.products()).toEqual({
            [CREAM]: CREAM_OWN,
            [MILK]: MILK_OWN,
            [JUICE]: JUICE_OWN,
          });
          expect((await s.backfill(false)).summary.hasChanges).toBe(false);
        },
      );

      it("recomputes more Offers than fit in one statement", async () => {
        const offers = Array.from({ length: 45 }, (_, i) =>
          drinksOffer({ externalId: `drikke-${i}`, totalPrice: 10 + i }),
        );
        const s = await synced(
          offers,
          Object.fromEntries(offers.map((o) => [o.externalId, ALL_READ])),
        );
        const before = await s.offerDtos();
        s.clearLinkUnitPrices();

        const { summary } = await s.backfill(false);

        expect(summary.linkUnitPriceChangesCount).toBe(135);
        expect(await s.offerDtos()).toEqual(before);
      });
    });

    describe("Alias Rules", () => {
      async function merge(
        s: Awaited<ReturnType<typeof synced>>,
        source: string,
        target: string,
      ) {
        await s.post("/api/alias-rules/merge-products", {
          sourceProductId: await s.productId(source),
          targetProductId: await s.productId(target),
        });
      }

      it("a merge moves the link Unit Price to a Product the Offer was not linked to", async () => {
        const s = await synced([drinksOffer()], { drikke: ALL_READ });
        s.sqlite.exec(
          `INSERT INTO products (id, name, normalized_key, brand, category_id, created_at, updated_at)
           VALUES ('prod:ny', 'Ny', 'ny', NULL, 'maelk-og-mejeri', '2026-01-01', '2026-01-01')`,
        );

        await s.post("/api/alias-rules/merge-products", {
          sourceProductId: await s.productId(CREAM),
          targetProductId: "prod:ny",
        });

        expect(await s.products()).toEqual({
          Ny: CREAM_OWN,
          [MILK]: MILK_OWN,
          [JUICE]: JUICE_OWN,
        });
      });

      it.each<[string, string, string, Values, string, Values]>([
        ["sizes in one unit", CREAM, MILK, [10, 20, "0,5–1 l"], JUICE, JUICE_OWN],
        ["sizes in two units", JUICE, CREAM, [20, 40, "0,25–0,5 l"], MILK, MILK_OWN],
      ])(
        "a merge of two of an Offer's Products gives the range covering both: %s",
        async (_, source, target, covering, other, otherOwn) => {
          const s = await synced([drinksOffer()], { drikke: ALL_READ });
          await merge(s, source, target);
          expect(await s.products()).toEqual({ [target]: covering, [other]: otherOwn });
        },
      );

      it.each([
        [CREAM, MILK],
        [MILK, CREAM],
      ])(
        "a merge of %s into %s gives none when one of them had none",
        async (source, target) => {
          const s = await synced([drinksOffer()], {
            drikke: read(CREAM_VARIANT, JUICE_VARIANT),
          });
          await merge(s, source, target);
          expect(await s.products()).toEqual({
            [target]: OFFERS_OWN,
            [JUICE]: JUICE_OWN,
          });
        },
      );

      it("a backfill after a merge finds the same range from the stored variants", async () => {
        const milkOffer = drinksOffer({ externalId: "maelk", title: MILK });
        const s = await synced([drinksOffer(), milkOffer], { drikke: ALL_READ });
        await merge(s, CREAM, MILK);
        const merged = await s.offerDtos();

        const { summary } = await s.backfill(false);

        expect(summary.linkUnitPriceChangesCount).toBe(0);
        expect(await s.offerDtos()).toEqual(merged);
      });

      it("a merge keeps the pack count and size range of a multipack", async () => {
        const rawQuantity = {
          ...drinksOffer().rawQuantity!,
          piecesFrom: 4,
          piecesTo: 4,
        };
        const s = await synced([drinksOffer({ totalPrice: 40, rawQuantity })], {
          drikke: read(CREAM_VARIANT, MILK_VARIANT, { ...MILK_VARIANT, size: 0.75 }),
        });
        expect((await s.products())[MILK]).toEqual([10, 13.33, "4 x 0,75–1 l"]);
        await merge(s, CREAM, MILK);
        expect((await s.products())[MILK]).toEqual([10, 20, "4 x 0,5–1 l"]);
      });

      it("a merge covers both on more Offers than fit in one statement", async () => {
        const offers = Array.from({ length: 45 }, (_, i) =>
          drinksOffer({ externalId: `drikke-${i}`, totalPrice: 10 + i }),
        );
        const s = await synced(
          offers,
          Object.fromEntries(offers.map((o) => [o.externalId, ALL_READ])),
        );

        await merge(s, CREAM, MILK);

        const dtos = await s.offerDtos();
        expect(dtos).toHaveLength(45);
        for (const { totalPrice, products } of dtos) {
          expect(products.find((p) => p.name === MILK)).toMatchObject({
            unitPriceMin: totalPrice,
            unitPriceMax: totalPrice * 2,
            packSizeDisplay: "0,5–1 l",
          });
        }
      });

      it("assigning a title to one Product leaves one link with the Offer's Unit Price", async () => {
        const s = await synced([drinksOffer()], { drikke: ALL_READ });
        const [offer] = await s.offerDtos();

        await s.post("/api/alias-rules/reassign", {
          offerId: offer!.id,
          targetProductId: await s.productId(MILK),
        });

        expect(await s.products()).toEqual({ [MILK]: OFFERS_OWN });
        expect((await s.backfill(true)).summary.linkUnitPriceChangesCount).toBe(0);
      });
    });
  },
);
