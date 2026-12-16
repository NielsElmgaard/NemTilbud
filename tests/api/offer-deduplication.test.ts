import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase, type AppDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  OffersResponse,
  SyncRunResponse,
  WatchMatchesResponse,
} from "../../src/shared/types.js";

function createFakeDataSource(
  circularsByChain: Record<string, ExternalCircular[]>,
  offersByCircular: Record<string, ExternalOffer[]>,
): CircularDataSource {
  return {
    sourceName: "fake",
    async fetchCirculars(chainExternalIds: string[]) {
      const result: ExternalCircular[] = [];
      for (const chainExternalId of chainExternalIds) {
        result.push(...(circularsByChain[chainExternalId] ?? []));
      }
      return result;
    },
    async fetchOffers(circularExternalId: string) {
      return offersByCircular[circularExternalId] ?? [];
    },
  };
}

function makeCircular(
  overrides: Partial<ExternalCircular> &
    Pick<
      ExternalCircular,
      "externalId" | "chainExternalId" | "validFrom" | "validTo"
    >,
): ExternalCircular {
  return {
    source: "fake",
    label: overrides.externalId,
    publishedAt: "2026-11-25T10:00:00.000Z",
    isNonFood: false,
    offerCount: 1,
    rawSnapshot: { id: overrides.externalId },
    ...overrides,
  };
}

function makeOffer(
  overrides: Partial<ExternalOffer> &
    Pick<
      ExternalOffer,
      | "externalId"
      | "circularExternalId"
      | "chainExternalId"
      | "title"
      | "totalPrice"
      | "validFrom"
      | "validTo"
    >,
): ExternalOffer {
  return {
    source: "fake",
    description: null,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    publishedAt: "2026-11-25T10:00:00.000Z",
    circularPage: 1,
    rawQuantity: null,
    rawSnapshot: {},
    ...overrides,
  };
}

describe("Canonical Offer deduplication at ingestion (#66)", () => {
  const openDbs: AppDatabase[] = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it("deduplicates overlapping weekly and weekend Circular Offers per Chain even when weekend Circular is fetched first", async () => {
    const db = createDatabase(":memory:");
    openDbs.push(db);

    const weekendValidFrom = "2026-12-03T23:00:00.000Z";
    const weekendValidTo = "2026-12-05T22:59:59.000Z";
    const weeklyValidFrom = "2026-11-28T23:00:00.000Z";
    const weeklyValidTo = "2026-12-05T22:59:59.000Z";

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [
          makeCircular({
            externalId: "rema-weekend",
            chainExternalId: "rema-1000",
            label: "Weekendavis",
            validFrom: weekendValidFrom,
            validTo: weekendValidTo,
            publishedAt: "2026-12-01T10:00:00.000Z",
          }),
          makeCircular({
            externalId: "rema-weekly",
            chainExternalId: "rema-1000",
            label: "Ugeavis",
            validFrom: weeklyValidFrom,
            validTo: weeklyValidTo,
            publishedAt: "2026-11-25T10:00:00.000Z",
          }),
        ],
      },
      {
        "rema-weekend": [
          makeOffer({
            externalId: "weekend-lurpak",
            circularExternalId: "rema-weekend",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør 200 g",
            description: "200 g",
            totalPrice: 14,
            validFrom: weekendValidFrom,
            validTo: weekendValidTo,
            publishedAt: "2026-12-01T10:00:00.000Z",
          }),
        ],
        "rema-weekly": [
          makeOffer({
            externalId: "weekly-lurpak",
            circularExternalId: "rema-weekly",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør 200 g",
            description: "200 g",
            totalPrice: 14,
            validFrom: weeklyValidFrom,
            validTo: weeklyValidTo,
            publishedAt: "2026-11-25T10:00:00.000Z",
          }),
        ],
      },
    );

    const app = createApp({
      db,
      dataSource,
      clock: () => new Date("2026-12-04T10:00:00.000Z"),
    });

    const watchRes = await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetType: "keyword",
        targetQuery: "Lurpak",
        conditionType: "any",
      }),
    });
    expect(watchRes.status).toBe(201);

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as SyncRunResponse;

    expect(syncBody.totalCircularsIngested).toBe(2);
    expect(syncBody.totalOffersIngested).toBe(1);
    const remaResult = syncBody.chains.find((c) => c.chainId === "rema-1000");
    expect(remaResult?.circularsCount).toBe(2);
    expect(remaResult?.offersCount).toBe(1);

    const offersRes = await app.request("/api/offers?window=current");
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as OffersResponse;
    expect(offersBody.groups).toHaveLength(1);
    expect(offersBody.meta.totalOffers).toBe(1);
    expect(offersBody.groups[0]?.offerCount).toBe(1);
    expect(offersBody.groups[0]?.alternativeOffers).toHaveLength(0);

    const canonical = offersBody.groups[0]!.bestOffer;
    expect(canonical.id).toBe("rema-1000:fake:rema-weekly:weekly-lurpak");
    expect(canonical.circularId).toBe("fake:rema-weekly");
    expect(canonical.validFrom).toBe(weeklyValidFrom);
    expect(canonical.validTo).toBe(weeklyValidTo);
    expect(canonical.priceVerdict?.dataPointCount).toBe(1);

    const matchesRes = await app.request("/api/watch-matches");
    expect(matchesRes.status).toBe(200);
    const matchesBody = (await matchesRes.json()) as WatchMatchesResponse;
    expect(matchesBody.matches).toHaveLength(1);
    expect(matchesBody.matches[0]?.offerId).toBe(
      "rema-1000:fake:rema-weekly:weekly-lurpak",
    );
  });

  it("merges transitively overlapping Offers to the union validity window and picks canonical winner by duration, publishedAt (nulls last), and id", async () => {
    const db = createDatabase(":memory:");
    openDbs.push(db);

    const c1From = "2026-11-28T23:00:00.000Z";
    const c1To = "2026-12-03T22:59:59.000Z";
    const c2From = "2026-12-01T23:00:00.000Z";
    const c2To = "2026-12-06T22:59:59.000Z";
    const c3From = "2026-12-05T23:00:00.000Z";
    const c3To = "2026-12-08T22:59:59.000Z";

    const tieFrom = "2026-12-01T00:00:00.000Z";
    const tieTo = "2026-12-07T23:59:59.000Z";

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [
          makeCircular({
            externalId: "rema-c1",
            chainExternalId: "rema-1000",
            validFrom: c1From,
            validTo: c1To,
            publishedAt: null,
          }),
          makeCircular({
            externalId: "rema-c3",
            chainExternalId: "rema-1000",
            validFrom: c3From,
            validTo: c3To,
            publishedAt: "2026-11-20T08:00:00.000Z",
          }),
          makeCircular({
            externalId: "rema-c2",
            chainExternalId: "rema-1000",
            validFrom: c2From,
            validTo: c2To,
            publishedAt: "2026-11-27T08:00:00.000Z",
          }),
        ],
        netto: [
          makeCircular({
            externalId: "circ-b",
            chainExternalId: "netto",
            validFrom: tieFrom,
            validTo: tieTo,
            publishedAt: "2026-11-25T10:00:00.000Z",
          }),
          makeCircular({
            externalId: "circ-a",
            chainExternalId: "netto",
            validFrom: tieFrom,
            validTo: tieTo,
            publishedAt: "2026-11-25T10:00:00.000Z",
          }),
        ],
      },
      {
        "rema-c1": [
          makeOffer({
            externalId: "o1",
            circularExternalId: "rema-c1",
            chainExternalId: "rema-1000",
            title: "Kærgården Original 200 g",
            description: "200 g",
            totalPrice: 12,
            validFrom: c1From,
            validTo: c1To,
            publishedAt: null,
          }),
        ],
        "rema-c2": [
          makeOffer({
            externalId: "o2",
            circularExternalId: "rema-c2",
            chainExternalId: "rema-1000",
            title: "Kærgården Original 200 g",
            description: "200 g",
            totalPrice: 12,
            validFrom: c2From,
            validTo: c2To,
            publishedAt: "2026-11-27T08:00:00.000Z",
          }),
        ],
        "rema-c3": [
          makeOffer({
            externalId: "o3",
            circularExternalId: "rema-c3",
            chainExternalId: "rema-1000",
            title: "Kærgården Original 200 g",
            description: "200 g",
            totalPrice: 12,
            validFrom: c3From,
            validTo: c3To,
            publishedAt: "2026-11-20T08:00:00.000Z",
          }),
        ],
        "circ-b": [
          makeOffer({
            externalId: "milk-b",
            circularExternalId: "circ-b",
            chainExternalId: "netto",
            title: "Arla Letmælk 1 l",
            description: "1 l",
            totalPrice: 10,
            validFrom: tieFrom,
            validTo: tieTo,
            publishedAt: "2026-11-25T10:00:00.000Z",
          }),
        ],
        "circ-a": [
          makeOffer({
            externalId: "milk-a",
            circularExternalId: "circ-a",
            chainExternalId: "netto",
            title: "Arla Letmælk 1 l",
            description: "1 l",
            totalPrice: 10,
            validFrom: tieFrom,
            validTo: tieTo,
            publishedAt: "2026-11-25T10:00:00.000Z",
          }),
        ],
      },
    );

    const app = createApp({
      db,
      dataSource,
      clock: () => new Date("2026-12-07T12:00:00.000Z"),
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as SyncRunResponse;
    expect(syncBody.totalOffersIngested).toBe(2);
    expect(
      syncBody.chains.find((c) => c.chainId === "rema-1000")?.offersCount,
    ).toBe(1);
    expect(
      syncBody.chains.find((c) => c.chainId === "netto")?.offersCount,
    ).toBe(1);

    const offersRes = await app.request("/api/offers?window=all");
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as OffersResponse;
    expect(offersBody.meta.totalOffers).toBe(2);

    const allOffers = offersBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    const kaergaarden = allOffers.find((o) => o.chainId === "rema-1000");
    expect(kaergaarden?.id).toBe("rema-1000:fake:rema-c2:o2");
    expect(kaergaarden?.validFrom).toBe(c1From);
    expect(kaergaarden?.validTo).toBe(c3To);

    const milk = allOffers.find((o) => o.chainId === "netto");
    expect(milk?.id).toBe("netto:fake:circ-a:milk-a");
  });

  it("sorts non-food Circulars after food Circulars so Product categories are not polluted, prefers isNonFood=false, and computes mergedIsNonFood=all(isNonFood)", async () => {
    const db = createDatabase(":memory:");
    openDbs.push(db);

    const shortFrom = "2026-11-28T23:00:00.000Z";
    const shortTo = "2026-12-05T22:59:59.000Z";
    const longFrom = "2026-11-28T23:00:00.000Z";
    const longTo = "2026-12-12T22:59:59.000Z";

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [
          makeCircular({
            externalId: "rema-nonfood-long",
            chainExternalId: "rema-1000",
            label: "Non-food avis",
            validFrom: longFrom,
            validTo: longTo,
            isNonFood: true,
          }),
          makeCircular({
            externalId: "rema-nonfood-short",
            chainExternalId: "rema-1000",
            label: "Non-food weekend",
            validFrom: shortFrom,
            validTo: shortTo,
            isNonFood: true,
          }),
          makeCircular({
            externalId: "rema-food-short",
            chainExternalId: "rema-1000",
            label: "Dagligvarer",
            validFrom: shortFrom,
            validTo: shortTo,
            isNonFood: false,
          }),
        ],
      },
      {
        "rema-nonfood-long": [
          makeOffer({
            externalId: "nf-lurpak",
            circularExternalId: "rema-nonfood-long",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør 200 g",
            description: "200 g",
            totalPrice: 14,
            validFrom: longFrom,
            validTo: longTo,
          }),
          makeOffer({
            externalId: "nf-tools-long",
            circularExternalId: "rema-nonfood-long",
            chainExternalId: "rema-1000",
            title: "Værktøjssæt 12 dele",
            description: "12 stk",
            totalPrice: 99,
            validFrom: longFrom,
            validTo: longTo,
          }),
        ],
        "rema-nonfood-short": [
          makeOffer({
            externalId: "nf-tools-short",
            circularExternalId: "rema-nonfood-short",
            chainExternalId: "rema-1000",
            title: "Værktøjssæt 12 dele",
            description: "12 stk",
            totalPrice: 99,
            validFrom: shortFrom,
            validTo: shortTo,
          }),
        ],
        "rema-food-short": [
          makeOffer({
            externalId: "food-lurpak",
            circularExternalId: "rema-food-short",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør 200 g",
            description: "200 g",
            totalPrice: 14,
            validFrom: shortFrom,
            validTo: shortTo,
          }),
        ],
      },
    );

    const app = createApp({
      db,
      dataSource,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as SyncRunResponse;
    expect(syncBody.totalOffersIngested).toBe(2);

    const productsRes = await app.request("/api/products");
    expect(productsRes.status).toBe(200);
    const productsBody = (await productsRes.json()) as {
      products: Array<{ id: string; name: string; categoryId: string }>;
    };
    const lurpakProduct = productsBody.products.find((p) =>
      p.name.includes("Lurpak"),
    );
    expect(lurpakProduct?.categoryId).not.toBe("nonfood-og-diverse");
    expect(lurpakProduct?.categoryId).toBe("smoer-og-blandingsprodukter");

    const offersRes = await app.request(
      "/api/offers?window=all&includeNonFood=true",
    );
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as OffersResponse;
    expect(offersBody.meta.totalOffers).toBe(2);

    const allOffers = offersBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    const lurpakOffer = allOffers.find((o) => o.title.includes("Lurpak"));
    expect(lurpakOffer?.id).toBe("rema-1000:fake:rema-food-short:food-lurpak");
    expect(lurpakOffer?.isNonFood).toBe(false);
    expect(lurpakOffer?.categoryId).toBe("smoer-og-blandingsprodukter");
    expect(lurpakOffer?.validFrom).toBe(longFrom);
    expect(lurpakOffer?.validTo).toBe(longTo);

    const toolsOffer = allOffers.find((o) => o.title.includes("Værktøjssæt"));
    expect(toolsOffer?.id).toBe(
      "rema-1000:fake:rema-nonfood-long:nf-tools-long",
    );
    expect(toolsOffer?.isNonFood).toBe(true);
  });

  it("keeps distinct Offers separate for different pack sizes, minBuyQuantity, Chains, and non-overlapping consecutive weeks", async () => {
    const db = createDatabase(":memory:");
    openDbs.push(db);

    const w1From = "2026-11-14T23:00:00.000Z";
    const w1To = "2026-11-21T22:59:59.000Z";
    const w2From = "2026-11-21T23:00:00.000Z";
    const w2To = "2026-11-28T22:59:59.000Z";
    const w3From = "2026-11-28T23:00:00.000Z";
    const w3To = "2026-12-05T22:59:59.000Z";

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [
          makeCircular({
            externalId: "rema-w1",
            chainExternalId: "rema-1000",
            validFrom: w1From,
            validTo: w1To,
          }),
          makeCircular({
            externalId: "rema-w2",
            chainExternalId: "rema-1000",
            validFrom: w2From,
            validTo: w2To,
          }),
          makeCircular({
            externalId: "rema-w3",
            chainExternalId: "rema-1000",
            validFrom: w3From,
            validTo: w3To,
          }),
        ],
        netto: [
          makeCircular({
            externalId: "netto-w3",
            chainExternalId: "netto",
            validFrom: w3From,
            validTo: w3To,
          }),
        ],
      },
      {
        // Consecutive non-overlapping weeks for identical Kærgården offer (3 weeks -> 3 history points)
        "rema-w1": [
          makeOffer({
            externalId: "kaer-w1",
            circularExternalId: "rema-w1",
            chainExternalId: "rema-1000",
            title: "Kærgården Original 200 g",
            description: "200 g",
            totalPrice: 12,
            validFrom: w1From,
            validTo: w1To,
          }),
        ],
        "rema-w2": [
          makeOffer({
            externalId: "kaer-w2",
            circularExternalId: "rema-w2",
            chainExternalId: "rema-1000",
            title: "Kærgården Original 200 g",
            description: "200 g",
            totalPrice: 12,
            validFrom: w2From,
            validTo: w2To,
          }),
        ],
        "rema-w3": [
          makeOffer({
            externalId: "kaer-w3",
            circularExternalId: "rema-w3",
            chainExternalId: "rema-1000",
            title: "Kærgården Original 200 g",
            description: "200 g",
            totalPrice: 12,
            validFrom: w3From,
            validTo: w3To,
          }),
          // Same product, same price, different pack size (200 g vs 250 g)
          makeOffer({
            externalId: "lurpak-200",
            circularExternalId: "rema-w3",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør 200 g",
            description: "200 g",
            totalPrice: 15,
            validFrom: w3From,
            validTo: w3To,
          }),
          makeOffer({
            externalId: "lurpak-250",
            circularExternalId: "rema-w3",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør 250 g",
            description: "250 g",
            totalPrice: 15,
            validFrom: w3From,
            validTo: w3To,
          }),
          // Same product, same price, same unitPrice (50 kr/kg), different minBuyQuantity (1 x 400g vs 2 x 200g)
          makeOffer({
            externalId: "ost-1pk",
            circularExternalId: "rema-w3",
            chainExternalId: "rema-1000",
            title: "Riberhus Mellemlagret Ost",
            description: "400 g",
            totalPrice: 20,
            validFrom: w3From,
            validTo: w3To,
          }),
          makeOffer({
            externalId: "ost-2pk",
            circularExternalId: "rema-w3",
            chainExternalId: "rema-1000",
            title: "Riberhus Mellemlagret Ost",
            description: "2 pk for 20 kr (2 x 200 g)",
            totalPrice: 20,
            validFrom: w3From,
            validTo: w3To,
          }),
        ],
        "netto-w3": [
          // Identical Lurpak 200 g in a different Chain must stay distinct
          makeOffer({
            externalId: "netto-lurpak-200",
            circularExternalId: "netto-w3",
            chainExternalId: "netto",
            title: "Lurpak Smør 200 g",
            description: "200 g",
            totalPrice: 15,
            validFrom: w3From,
            validTo: w3To,
          }),
        ],
      },
    );

    const app = createApp({
      db,
      dataSource,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as SyncRunResponse;
    expect(syncBody.totalOffersIngested).toBe(8);
    expect(
      syncBody.chains.find((c) => c.chainId === "rema-1000")?.offersCount,
    ).toBe(7);
    expect(
      syncBody.chains.find((c) => c.chainId === "netto")?.offersCount,
    ).toBe(1);

    const currentRes = await app.request("/api/offers?window=current");
    expect(currentRes.status).toBe(200);
    const currentBody = (await currentRes.json()) as OffersResponse;
    // Current window has: Kærgården (1), Lurpak (2 in rema + 1 in netto = 3), Riberhus (2) = 6 offers
    expect(currentBody.meta.totalOffers).toBe(6);

    const kaerGroup = currentBody.groups.find((g) =>
      g.productName.includes("Kærgården"),
    );
    expect(kaerGroup?.priceVerdict?.dataPointCount).toBe(3);
    expect(kaerGroup?.priceVerdict?.status).toBe("average");

    const lurpakGroup = currentBody.groups.find((g) =>
      g.productName.includes("Lurpak"),
    );
    expect(lurpakGroup?.offerCount).toBe(3);

    const ostGroup = currentBody.groups.find((g) =>
      g.productName.includes("Riberhus"),
    );
    expect(ostGroup?.offerCount).toBe(2);
  });

  it("deduplicates across alias-equivalent titles and falls back to normalized title/packSizeDisplay when unitPrice is absent", async () => {
    const db = createDatabase(":memory:");
    openDbs.push(db);

    const validFrom = "2026-11-28T23:00:00.000Z";
    const validTo = "2026-12-05T22:59:59.000Z";

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [
          makeCircular({
            externalId: "rema-a",
            chainExternalId: "rema-1000",
            validFrom,
            validTo,
            publishedAt: "2026-11-25T10:00:00.000Z",
          }),
          makeCircular({
            externalId: "rema-b",
            chainExternalId: "rema-1000",
            validFrom,
            validTo,
            publishedAt: "2026-11-26T10:00:00.000Z",
          }),
        ],
      },
      {
        "rema-a": [
          makeOffer({
            externalId: "alias-1",
            circularExternalId: "rema-a",
            chainExternalId: "rema-1000",
            title: "Arla Lurpak Smør 200 g",
            description: "200 g",
            totalPrice: 14,
            validFrom,
            validTo,
            publishedAt: "2026-11-25T10:00:00.000Z",
          }),
          makeOffer({
            externalId: "no-unit-1",
            circularExternalId: "rema-a",
            chainExternalId: "rema-1000",
            title: "Blandet slikpose",
            description: null,
            totalPrice: 20,
            validFrom,
            validTo,
            publishedAt: "2026-11-25T10:00:00.000Z",
          }),
        ],
        "rema-b": [
          makeOffer({
            externalId: "alias-2",
            circularExternalId: "rema-b",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør 200g",
            description: "200 g",
            totalPrice: 14,
            validFrom,
            validTo,
            publishedAt: "2026-11-26T10:00:00.000Z",
          }),
          makeOffer({
            externalId: "no-unit-2",
            circularExternalId: "rema-b",
            chainExternalId: "rema-1000",
            title: "Blandet slikpose",
            description: null,
            totalPrice: 20,
            validFrom,
            validTo,
            publishedAt: "2026-11-26T10:00:00.000Z",
          }),
        ],
      },
    );

    const app = createApp({
      db,
      dataSource,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as SyncRunResponse;
    expect(syncBody.totalOffersIngested).toBe(2);

    const offersRes = await app.request("/api/offers?window=current");
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as OffersResponse;
    expect(offersBody.meta.totalOffers).toBe(2);
  });
});
