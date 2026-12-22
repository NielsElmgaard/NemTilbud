import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { BackfillService } from "../../src/server/backfill/backfill-service.js";
import {
  type AppDatabase,
  createD1Database,
  createDatabase,
} from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type { OffersResponse, ProductsResponse } from "../../src/shared/types.js";
import { createStrictFakeD1 } from "../helpers/strict-fake-d1.js";

/**
 * A backfill keeps what an Alias Rule decided: the target of a merge or a
 * reassignment gets its key, Brand and Category from its own Offers only,
 * never from an Alternative Offer's whole title or from an Offer the rule
 * moved to it (#153, #154).
 */

const NOW = new Date("2026-11-30T10:00:00.000Z");
const WEEK_49_WINDOW = {
  validFrom: "2026-11-28T23:00:00.000Z",
  validTo: "2026-12-05T22:59:59.000Z",
  publishedAt: "2026-11-25T10:00:00.000Z",
};

const PISKEFLOEDE = "Karolines Køkken piskefløde 36%";
const SOEDMAELK = "Arla sødmælk 3.5%";
const AEBLEJUICE = "Rynkeby æblejuice";
const THREE = `${PISKEFLOEDE}, ${SOEDMAELK} eller ${AEBLEJUICE}`;
const TWO = `${PISKEFLOEDE} eller ${SOEDMAELK}`;

const PRODUCT_IDS: Record<string, string> = {
  [PISKEFLOEDE]: "prod:karolines-koekken-piskefloede-36",
  [SOEDMAELK]: "prod:arla-soedmaelk-3-5",
  [AEBLEJUICE]: "prod:rynkeby-aeblejuice",
};

/** One Circular with an Offer for each title; the title's index is its id. */
function dataSourceWith(titles: readonly string[]): CircularDataSource {
  return {
    sourceName: "fake",
    async fetchCirculars(chainExternalIds: string[]) {
      return chainExternalIds.includes("netto")
        ? [
            {
              source: "fake",
              externalId: "netto-w49",
              chainExternalId: "netto",
              label: "Uge 49",
              ...WEEK_49_WINDOW,
              isNonFood: false,
              offerCount: titles.length,
              rawSnapshot: {},
            },
          ]
        : [];
    },
    async fetchOffers(): Promise<ExternalOffer[]> {
      return titles.map((title, index) => ({
        source: "fake",
        externalId: `o-${index}`,
        circularExternalId: "netto-w49",
        chainExternalId: "netto",
        title,
        description: "1 l",
        totalPrice: 15 + index,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        ...WEEK_49_WINDOW,
        circularPage: 1,
        rawQuantity: null,
        rawSnapshot: {},
      }));
    },
  };
}

const DATABASES = ["local SQLite", "D1"] as const;

describe.each(DATABASES)("Backfill after an Alias Rule moved Offers, on %s", (kind) => {
  const closables: Array<{ close(): void }> = [];
  afterEach(() => {
    while (closables.length > 0) closables.pop()?.close();
  });

  async function syncOffers(titles: readonly string[]) {
    const local = createDatabase(":memory:");
    closables.push(local);
    const db: AppDatabase =
      kind === "D1" ? createD1Database(createStrictFakeD1(local.sqlite)) : local;
    const app = createApp({ db, dataSource: dataSourceWith(titles), clock: () => NOW });
    const post = async (url: string, body: unknown = {}) => {
      const res = await app.request(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.ok).toBe(true);
    };
    await post("/api/sync");

    const read = async () => {
      const { products } = (await (
        await app.request("/api/products")
      ).json()) as ProductsResponse;
      const { groups } = (await (
        await app.request("/api/offers?includeNonFood=true")
      ).json()) as OffersResponse;
      const productIdsByTitle: Record<string, string[]> = {};
      for (const group of groups) {
        for (const offer of [group.bestOffer, ...group.alternativeOffers]) {
          productIdsByTitle[offer.title] = offer.products.map((p) => p.id).sort();
        }
      }
      return {
        products: products
          .map(({ id, name, brand, categoryId }) => ({ id, name, brand, categoryId }))
          .sort((a, b) => (a.id < b.id ? -1 : 1)),
        productIdsByTitle,
      };
    };
    const backfill = (dryRun: boolean) =>
      new BackfillService({ db, clock: () => NOW }).run({ dryRun });
    /** A dry-run and repeated applies find nothing to change. */
    const expectBackfillsToChangeNothing = async () => {
      const before = await read();
      expect((await backfill(true)).summary.hasChanges).toBe(false);
      for (let run = 1; run <= 3; run += 1) {
        expect((await backfill(false)).summary.hasChanges).toBe(false);
        expect(await read()).toEqual(before);
      }
    };
    return { local, post, read, backfill, expectBackfillsToChangeNothing };
  }

  const setups = [
    { name: "three Products", offers: [THREE], items: [PISKEFLOEDE, SOEDMAELK, AEBLEJUICE] },
    { name: "only the two merged", offers: [TWO], items: [PISKEFLOEDE, SOEDMAELK] },
    {
      name: "three Products, sødmælk with an Offer of its own",
      offers: [THREE, SOEDMAELK],
      items: [PISKEFLOEDE, SOEDMAELK, AEBLEJUICE],
    },
    {
      name: "only the two merged, sødmælk with an Offer of its own",
      offers: [TWO, SOEDMAELK],
      items: [PISKEFLOEDE, SOEDMAELK],
    },
    {
      name: "three Products, each with an Offer of its own",
      offers: [THREE, PISKEFLOEDE, SOEDMAELK, AEBLEJUICE],
      items: [PISKEFLOEDE, SOEDMAELK, AEBLEJUICE],
    },
  ];
  const merges = setups.flatMap(({ name, offers, items }) =>
    items.flatMap((source) =>
      items
        .filter((target) => target !== source)
        .map((target) => ({ name, offers, items, source, target })),
    ),
  );

  it.each(merges)("keeps $source merged into $target: $name", async (merge) => {
    const { post, read, expectBackfillsToChangeNothing } = await syncOffers(merge.offers);
    await post("/api/alias-rules/merge-products", {
      sourceProductId: PRODUCT_IDS[merge.source],
      targetProductId: PRODUCT_IDS[merge.target],
    });
    const remaining = merge.items
      .filter((item) => item !== merge.source)
      .map((item) => PRODUCT_IDS[item])
      .sort();
    const merged = await read();
    expect(merged.products.map((p) => p.id)).toEqual(remaining);
    expect(merged.productIdsByTitle[merge.offers[0]!]).toEqual(remaining);

    await expectBackfillsToChangeNothing();
  });

  it("keeps an Offer reassigned to a Product that has no Offer of its own", async () => {
    const { post, read, expectBackfillsToChangeNothing } = await syncOffers([
      THREE,
      "Thise letmælk 1.5%",
    ]);
    await post("/api/alias-rules/reassign", {
      offerId: "netto:fake:netto-w49:o-1",
      targetProductId: PRODUCT_IDS[PISKEFLOEDE],
    });
    expect((await read()).productIdsByTitle["Thise letmælk 1.5%"]).toEqual([
      PRODUCT_IDS[PISKEFLOEDE],
    ]);

    await expectBackfillsToChangeNothing();
  });

  it("keeps a merge into a Product whose own Offer only resembles the alternative", async () => {
    const similar = "Arla frisk sødmælk mild 3.5%";
    const { post, read, expectBackfillsToChangeNothing } = await syncOffers([
      TWO,
      similar,
    ]);
    await post("/api/alias-rules/merge-products", {
      sourceProductId: PRODUCT_IDS[PISKEFLOEDE],
      targetProductId: PRODUCT_IDS[SOEDMAELK],
    });
    expect((await read()).productIdsByTitle).toEqual({
      [TWO]: [PRODUCT_IDS[SOEDMAELK]],
      [similar]: [PRODUCT_IDS[SOEDMAELK]],
    });

    await expectBackfillsToChangeNothing();
  });

  it("still refreshes the target's Brand and Category from its own Offer", async () => {
    const { local, post, read, backfill, expectBackfillsToChangeNothing } =
      await syncOffers([THREE, PISKEFLOEDE, SOEDMAELK]);
    await post("/api/alias-rules/merge-products", {
      sourceProductId: PRODUCT_IDS[PISKEFLOEDE],
      targetProductId: PRODUCT_IDS[SOEDMAELK],
    });
    const merged = await read();
    // As an older classifier could have stored it.
    local.sqlite
      .prepare(
        `UPDATE products SET normalized_key = 'gammel-noegle', brand = NULL,
           category_id = 'kolonial-og-konserves' WHERE id = ?`,
      )
      .run(PRODUCT_IDS[SOEDMAELK]);

    expect((await backfill(false)).summary.hasChanges).toBe(true);

    expect(await read()).toEqual(merged);
    expect(
      local.sqlite
        .prepare("SELECT normalized_key AS key FROM products WHERE id = ?")
        .get(PRODUCT_IDS[SOEDMAELK]),
    ).toEqual({ key: "arla-soedmaelk-3-5" });
    await expectBackfillsToChangeNothing();
  });
});
