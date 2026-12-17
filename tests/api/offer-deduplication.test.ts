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
  ShoppingListResponse,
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

  it("sorts non-food Circulars after food Circulars so Product categories are not polluted, and resolves each merged Offer with the Non-food Circular signal (#75)", async () => {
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
    // Its own text places Lurpak in a food Category, so the Non-food Circular
    // copy is food too and the longer validity window wins (ADR-0008).
    expect(lurpakOffer?.id).toBe("rema-1000:fake:rema-nonfood-long:nf-lurpak");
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

describe("Canonical Offer ID preservation & reconciliation across syncs (#67)", () => {
  const openDbs: AppDatabase[] = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it("preserves canonical Offer ID, expands validity to union, and keeps Watch Match and Shopping List entry linked when a subsequent sync brings an overlapping Circular under a different upstream ID", async () => {
    const db = createDatabase(":memory:");
    openDbs.push(db);

    const weeklyFrom = "2026-11-28T23:00:00.000Z";
    const weeklyTo = "2026-12-05T22:59:59.000Z";
    const weekendFrom = "2026-12-03T23:00:00.000Z";
    const weekendTo = "2026-12-06T22:59:59.000Z";

    let circularsByChain: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        makeCircular({
          externalId: "rema-weekly",
          chainExternalId: "rema-1000",
          label: "Ugeavis",
          validFrom: weeklyFrom,
          validTo: weeklyTo,
          publishedAt: "2026-11-25T10:00:00.000Z",
        }),
      ],
    };
    let offersByCircular: Record<string, ExternalOffer[]> = {
      "rema-weekly": [
        makeOffer({
          externalId: "weekly-lurpak",
          circularExternalId: "rema-weekly",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 14,
          validFrom: weeklyFrom,
          validTo: weeklyTo,
          publishedAt: "2026-11-25T10:00:00.000Z",
        }),
      ],
    };

    const mutableDataSource: CircularDataSource = {
      sourceName: "fake",
      async fetchCirculars(chainExternalIds: string[]) {
        return chainExternalIds.flatMap((id) => circularsByChain[id] ?? []);
      },
      async fetchOffers(circularExternalId: string) {
        return offersByCircular[circularExternalId] ?? [];
      },
    };

    let currentClock = new Date("2026-11-30T10:00:00.000Z");
    const app = createApp({
      db,
      dataSource: mutableDataSource,
      clock: () => currentClock,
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

    // Sync 1: weekly Circular
    const sync1Res = await app.request("/api/sync", { method: "POST" });
    expect(sync1Res.status).toBe(200);
    const canonicalOfferId = "rema-1000:fake:rema-weekly:weekly-lurpak";

    // User adds Offer to Shopping List
    const addRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "offer",
        selectedOfferId: canonicalOfferId,
        quantity: 1,
      }),
    });
    expect(addRes.status).toBe(201);

    // Sync 2: next day, feed drops weekly and delivers overlapping weekend Circular extending validTo
    currentClock = new Date("2026-12-04T10:00:00.000Z");
    circularsByChain = {
      "rema-1000": [
        makeCircular({
          externalId: "rema-weekend",
          chainExternalId: "rema-1000",
          label: "Weekendavis",
          validFrom: weekendFrom,
          validTo: weekendTo,
          publishedAt: "2026-12-01T10:00:00.000Z",
        }),
      ],
    };
    offersByCircular = {
      "rema-weekend": [
        makeOffer({
          externalId: "weekend-lurpak",
          circularExternalId: "rema-weekend",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 14,
          validFrom: weekendFrom,
          validTo: weekendTo,
          publishedAt: "2026-12-01T10:00:00.000Z",
        }),
      ],
    };

    const sync2Res = await app.request("/api/sync", { method: "POST" });
    expect(sync2Res.status).toBe(200);
    const sync2Body = (await sync2Res.json()) as SyncRunResponse;
    expect(sync2Body.totalOffersIngested).toBe(1);

    const offersRes = await app.request("/api/offers?window=all");
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as OffersResponse;
    expect(offersBody.meta.totalOffers).toBe(1);
    expect(offersBody.groups).toHaveLength(1);
    const persisted = offersBody.groups[0]!.bestOffer;
    expect(persisted.id).toBe(canonicalOfferId);
    expect(persisted.validFrom).toBe(weeklyFrom);
    expect(persisted.validTo).toBe(weekendTo);
    expect(persisted.isNonFood).toBe(false);

    const matchesRes = await app.request("/api/watch-matches");
    expect(matchesRes.status).toBe(200);
    const matchesBody = (await matchesRes.json()) as WatchMatchesResponse;
    expect(matchesBody.matches).toHaveLength(1);
    expect(matchesBody.matches[0]?.offerId).toBe(canonicalOfferId);

    const listRes = await app.request("/api/shopping-list");
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as ShoppingListResponse;
    expect(listBody.entries).toHaveLength(1);
    expect(listBody.entries[0]?.selectedOfferId).toBe(canonicalOfferId);
    expect(listBody.entries[0]?.selectedOffer?.validTo).toBe(weekendTo);
  });

  it("updates isNonFood to false, refreshes category/metadata, preserves canonical Offer ID and firstSyncedAt, and updates lastSyncedAt when a food Circular later overlaps a previously non-food Offer", async () => {
    const db = createDatabase(":memory:");
    openDbs.push(db);

    const nfFrom = "2026-11-28T23:00:00.000Z";
    const nfTo = "2026-12-05T22:59:59.000Z";
    const foodFrom = "2026-11-26T23:00:00.000Z";
    const foodTo = "2026-12-07T22:59:59.000Z";

    let circularsByChain: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        makeCircular({
          externalId: "rema-nonfood",
          chainExternalId: "rema-1000",
          label: "Non-food",
          validFrom: nfFrom,
          validTo: nfTo,
          isNonFood: true,
          publishedAt: "2026-11-25T10:00:00.000Z",
        }),
      ],
    };
    let offersByCircular: Record<string, ExternalOffer[]> = {
      "rema-nonfood": [
        makeOffer({
          externalId: "nf-lurpak",
          circularExternalId: "rema-nonfood",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 14,
          validFrom: nfFrom,
          validTo: nfTo,
          publishedAt: "2026-11-25T10:00:00.000Z",
        }),
      ],
    };

    const mutableDataSource: CircularDataSource = {
      sourceName: "fake",
      async fetchCirculars(chainExternalIds: string[]) {
        return chainExternalIds.flatMap((id) => circularsByChain[id] ?? []);
      },
      async fetchOffers(circularExternalId: string) {
        return offersByCircular[circularExternalId] ?? [];
      },
    };

    const sync1Time = "2026-11-29T10:00:00.000Z";
    const sync2Time = "2026-12-01T12:00:00.000Z";
    let currentClock = new Date(sync1Time);
    const app = createApp({
      db,
      dataSource: mutableDataSource,
      clock: () => currentClock,
    });

    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(
      200,
    );
    const originalId = "rema-1000:fake:rema-nonfood:nf-lurpak";

    // Sync 2: food Circular arrives alongside non-food Circular
    currentClock = new Date(sync2Time);
    circularsByChain = {
      "rema-1000": [
        ...circularsByChain["rema-1000"]!,
        makeCircular({
          externalId: "rema-food",
          chainExternalId: "rema-1000",
          label: "Dagligvarer",
          validFrom: foodFrom,
          validTo: foodTo,
          isNonFood: false,
          publishedAt: "2026-11-27T10:00:00.000Z",
        }),
      ],
    };
    offersByCircular = {
      ...offersByCircular,
      "rema-food": [
        makeOffer({
          externalId: "food-lurpak",
          circularExternalId: "rema-food",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 14,
          validFrom: foodFrom,
          validTo: foodTo,
          publishedAt: "2026-11-27T10:00:00.000Z",
        }),
      ],
    };

    const sync2Res = await app.request("/api/sync", { method: "POST" });
    expect(sync2Res.status).toBe(200);

    const offersRes = await app.request(
      "/api/offers?window=all&includeNonFood=false",
    );
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as OffersResponse;
    expect(offersBody.meta.totalOffers).toBe(1);
    const persisted = offersBody.groups[0]!.bestOffer;
    expect(persisted.id).toBe(originalId);
    expect(persisted.isNonFood).toBe(false);
    expect(persisted.categoryId).toBe("smoer-og-blandingsprodukter");
    expect(persisted.validFrom).toBe(foodFrom);
    expect(persisted.validTo).toBe(foodTo);

    const row = db.sqlite
      .prepare(
        "SELECT first_synced_at AS firstSyncedAt, last_synced_at AS lastSyncedAt FROM offers WHERE id = ?",
      )
      .get(originalId) as { firstSyncedAt: string; lastSyncedAt: string };
    expect(row.firstSyncedAt).toBe(sync1Time);
    expect(row.lastSyncedAt).toBe(sync2Time);
  });

  it("reconciles pre-existing duplicate Offers per Chain at sync start, repointing Shopping List entries and merging Watch Matches with isSeen/seenAt", async () => {
    const db = createDatabase(":memory:");
    openDbs.push(db);

    const app = createApp({
      db,
      dataSource: createFakeDataSource({}, {}),
      clock: () => new Date("2026-12-04T10:00:00.000Z"),
    });

    // Seed products, circulars, and pre-existing duplicate offers directly in SQLite
    const nowIso = "2026-11-25T10:00:00.000Z";
    db.sqlite
      .prepare(
        `INSERT INTO products (id, name, normalized_key, brand, category_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "prod:lurpak-smoer",
        "Lurpak Smør",
        "lurpak-smoer",
        "Lurpak",
        "smoer-og-blandingsprodukter",
        nowIso,
        nowIso,
      );
    db.sqlite
      .prepare(
        `INSERT INTO products (id, name, normalized_key, brand, category_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "prod:arla-letmaelk",
        "Arla Letmælk",
        "arla-letmaelk",
        "Arla",
        "maelk-og-mejeri",
        nowIso,
        nowIso,
      );
    db.sqlite
      .prepare(
        `INSERT INTO products (id, name, normalized_key, brand, category_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "prod:kaergaarden-original",
        "Kærgården Original",
        "kaergaarden-original",
        "Kærgården",
        "smoer-og-blandingsprodukter",
        nowIso,
        nowIso,
      );

    const seedCirculars = [
      { id: "fake:old-nf", ext: "old-nf", from: "2026-11-26T23:00:00.000Z", to: "2026-12-06T22:59:59.000Z", nf: 1 },
      { id: "fake:old-food", ext: "old-food", from: "2026-11-28T23:00:00.000Z", to: "2026-12-05T22:59:59.000Z", nf: 0 },
      { id: "fake:old-wknd", ext: "old-wknd", from: "2026-12-03T23:00:00.000Z", to: "2026-12-08T22:59:59.000Z", nf: 0 },
      { id: "fake:old-tie1", ext: "old-tie1", from: "2026-11-28T23:00:00.000Z", to: "2026-12-05T22:59:59.000Z", nf: 0 },
      { id: "fake:old-tie2", ext: "old-tie2", from: "2026-11-28T23:00:00.000Z", to: "2026-12-05T22:59:59.000Z", nf: 0 },
      { id: "fake:old-idtie", ext: "old-idtie", from: "2026-11-28T23:00:00.000Z", to: "2026-12-05T22:59:59.000Z", nf: 0 },
    ];
    for (const c of seedCirculars) {
      db.sqlite
        .prepare(
          `INSERT INTO circulars (id, chain_id, source, external_id, label, valid_from, valid_to, published_at, is_non_food, offer_count, raw_snapshot, first_synced_at, last_synced_at)
           VALUES (?, 'rema-1000', 'fake', ?, ?, ?, ?, ?, ?, 1, '{}', ?, ?)`,
        )
        .run(c.id, c.ext, c.ext, c.from, c.to, nowIso, c.nf, nowIso, nowIso);
    }

    const insertOfferRow = db.sqlite.prepare(
      `INSERT INTO offers (
        id, chain_id, circular_id, source, external_id, title, description,
        total_price, pre_price, currency, image_url, valid_from, valid_to, published_at,
        circular_page, is_non_food, category_id, brand,
        unit_price_min, unit_price_max, standard_unit, min_buy_quantity, pack_size_display,
        raw_quantity_json, raw_snapshot, first_synced_at, last_synced_at
      ) VALUES (?, 'rema-1000', ?, 'fake', ?, ?, '200 g', ?, NULL, 'DKK', NULL, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 1, ?, NULL, '{}', ?, ?)`,
    );
    const insertLink = db.sqlite.prepare(
      "INSERT INTO offer_products (offer_id, product_id) VALUES (?, ?)",
    );
    /** Inserts an Offer, linked to the Product given after `is_non_food`. */
    const insertOfferStmt = {
      run: (...params: Array<string | number | null>) => {
        const [productId] = params.splice(9, 1);
        insertOfferRow.run(...params);
        if (productId !== null) {
          insertLink.run(params[0], productId);
        }
      },
    };

    // Cluster 1: Lurpak Smør 200g @ 14 kr — B should win (food + longer duration than C)
    const offerA = "rema-1000:fake:old-nf:dup-a";
    const offerB = "rema-1000:fake:old-food:dup-b";
    const offerC = "rema-1000:fake:old-wknd:dup-c";
    insertOfferStmt.run(
      offerA, "fake:old-nf", "dup-a", "Lurpak Smør 200 g", 14,
      "2026-11-26T23:00:00.000Z", "2026-12-06T22:59:59.000Z", "2026-11-24T10:00:00.000Z",
      1, "prod:lurpak-smoer", "smoer-og-blandingsprodukter", "Lurpak", 70, 70, "kg", "200 g",
      "2026-11-25T10:00:00.000Z", "2026-11-25T10:00:00.000Z",
    );
    insertOfferStmt.run(
      offerB, "fake:old-food", "dup-b", "Lurpak Smør 200 g", 14,
      "2026-11-28T23:00:00.000Z", "2026-12-05T22:59:59.000Z", "2026-11-25T10:00:00.000Z",
      0, "prod:lurpak-smoer", "smoer-og-blandingsprodukter", "Lurpak", 70, 70, "kg", "200 g",
      "2026-11-26T10:00:00.000Z", "2026-11-26T10:00:00.000Z",
    );
    insertOfferStmt.run(
      offerC, "fake:old-wknd", "dup-c", "Lurpak Smør 200 g", 14,
      "2026-12-03T23:00:00.000Z", "2026-12-08T22:59:59.000Z", "2026-12-01T10:00:00.000Z",
      0, "prod:lurpak-smoer", "smoer-og-blandingsprodukter", "Lurpak", 70, 70, "kg", "200 g",
      "2026-12-01T10:00:00.000Z", "2026-12-01T10:00:00.000Z",
    );

    // Cluster 2: tie on isNonFood, duration, publishedAt (null) -> earliest firstSyncedAt wins (offerD)
    const offerD = "rema-1000:fake:old-tie1:z-id";
    const offerE = "rema-1000:fake:old-tie2:a-id";
    insertOfferStmt.run(
      offerD, "fake:old-tie1", "z-id", "Arla Letmælk 1 l", 10,
      "2026-11-28T23:00:00.000Z", "2026-12-05T22:59:59.000Z", null,
      0, "prod:arla-letmaelk", "maelk-og-mejeri", "Arla", 10, 10, "l", "1 l",
      "2026-11-26T08:00:00.000Z", "2026-11-26T08:00:00.000Z",
    );
    insertOfferStmt.run(
      offerE, "fake:old-tie2", "a-id", "Arla Letmælk 1 l", 10,
      "2026-11-28T23:00:00.000Z", "2026-12-05T22:59:59.000Z", null,
      0, "prod:arla-letmaelk", "maelk-og-mejeri", "Arla", 10, 10, "l", "1 l",
      "2026-11-27T08:00:00.000Z", "2026-11-27T08:00:00.000Z",
    );

    // Cluster 3: tie on everything including firstSyncedAt -> lexicographically smallest id wins (offerG)
    const offerF = "rema-1000:fake:old-idtie:b-offer";
    const offerG = "rema-1000:fake:old-idtie:a-offer";
    insertOfferStmt.run(
      offerF, "fake:old-idtie", "b-offer", "Kærgården Original 200 g", 12,
      "2026-11-28T23:00:00.000Z", "2026-12-05T22:59:59.000Z", "2026-11-25T10:00:00.000Z",
      0, "prod:kaergaarden-original", "smoer-og-blandingsprodukter", "Kærgården", 60, 60, "kg", "200 g",
      "2026-11-26T08:00:00.000Z", "2026-11-26T08:00:00.000Z",
    );
    insertOfferStmt.run(
      offerG, "fake:old-idtie", "a-offer", "Kærgården Original 200 g", 12,
      "2026-11-28T23:00:00.000Z", "2026-12-05T22:59:59.000Z", "2026-11-25T10:00:00.000Z",
      0, "prod:kaergaarden-original", "smoer-og-blandingsprodukter", "Kærgården", 60, 60, "kg", "200 g",
      "2026-11-26T08:00:00.000Z", "2026-11-26T08:00:00.000Z",
    );

    // Add shopping_list_entries pointing to redundant offers A and C
    const addARes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "offer", selectedOfferId: offerA, quantity: 1 }),
    });
    expect(addARes.status).toBe(201);
    const addCRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "offer", selectedOfferId: offerC, quantity: 2 }),
    });
    expect(addCRes.status).toBe(201);

    // Create 2 watches and seed watch_matches across winner & redundant offers
    const w1Res = await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "keyword", targetQuery: "Lurpak", conditionType: "any" }),
    });
    expect(w1Res.status).toBe(201);
    const w1 = (await w1Res.json()) as { id: number };
    const w2Res = await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "brand", targetQuery: "Lurpak", conditionType: "any" }),
    });
    expect(w2Res.status).toBe(201);
    const w2 = (await w2Res.json()) as { id: number };

    const seenAtIso = "2026-11-28T09:00:00.000Z";
    db.sqlite
      .prepare(
        `INSERT INTO watch_matches (watch_id, offer_id, is_seen, seen_at, matched_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(w1.id, offerB, 0, null, "2026-11-27T10:00:00.000Z");
    db.sqlite
      .prepare(
        `INSERT INTO watch_matches (watch_id, offer_id, is_seen, seen_at, matched_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(w1.id, offerA, 1, seenAtIso, "2026-11-25T10:00:00.000Z");
    db.sqlite
      .prepare(
        `INSERT INTO watch_matches (watch_id, offer_id, is_seen, seen_at, matched_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(w2.id, offerC, 0, null, "2026-12-01T10:00:00.000Z");

    // Run sync -> should reconcile all pre-existing duplicate clusters for rema-1000
    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);

    const offersRes = await app.request("/api/offers?window=all&includeNonFood=true");
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as OffersResponse;
    expect(offersBody.meta.totalOffers).toBe(3);

    const allOffers = offersBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    const lurpak = allOffers.find((o) => o.products.some((p) => p.id === "prod:lurpak-smoer"));
    expect(lurpak?.id).toBe(offerB);
    expect(lurpak?.isNonFood).toBe(false);
    expect(lurpak?.validFrom).toBe("2026-11-26T23:00:00.000Z");
    expect(lurpak?.validTo).toBe("2026-12-08T22:59:59.000Z");

    const letmaelk = allOffers.find((o) => o.products.some((p) => p.id === "prod:arla-letmaelk"));
    expect(letmaelk?.id).toBe(offerD);

    const kaergaarden = allOffers.find(
      (o) => o.products.some((p) => p.id === "prod:kaergaarden-original"),
    );
    expect(kaergaarden?.id).toBe(offerG);

    const listRes = await app.request("/api/shopping-list");
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as ShoppingListResponse;
    expect(listBody.entries).toHaveLength(2);
    for (const entry of listBody.entries) {
      expect(entry.selectedOfferId).toBe(offerB);
      expect(entry.selectedOffer?.validTo).toBe("2026-12-08T22:59:59.000Z");
    }

    const matchesRes = await app.request("/api/watch-matches");
    expect(matchesRes.status).toBe(200);
    const matchesBody = (await matchesRes.json()) as WatchMatchesResponse;
    expect(matchesBody.matches).toHaveLength(2);
    const m1 = matchesBody.matches.find((m) => m.watchId === w1.id);
    expect(m1?.offerId).toBe(offerB);
    expect(m1?.isSeen).toBe(true);
    expect(m1?.seenAt).toBe(seenAtIso);
    expect(m1?.matchedAt).toBe("2026-11-25T10:00:00.000Z");

    const m2 = matchesBody.matches.find((m) => m.watchId === w2.id);
    expect(m2?.offerId).toBe(offerB);
    expect(m2?.isSeen).toBe(false);
  });

  it("handles an existing (circularId, externalId) Offer changing price on re-sync while another Circular introduces an Offer at the old price without overwriting or duplicating", async () => {
    const db = createDatabase(":memory:");
    openDbs.push(db);

    const validFrom = "2026-11-28T23:00:00.000Z";
    const validTo = "2026-12-05T22:59:59.000Z";

    // Test both iteration orders across two chains:
    // - rema-1000: Circular A (18 kr, longer duration) iterates BEFORE Circular B (14 kr, old price)
    // - netto: Circular B (14 kr, longer duration) iterates BEFORE Circular A (18 kr, price changed)
    let circularsByChain: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        makeCircular({
          externalId: "rema-a",
          chainExternalId: "rema-1000",
          validFrom: "2026-11-27T23:00:00.000Z",
          validTo,
          publishedAt: "2026-11-24T10:00:00.000Z",
        }),
      ],
      netto: [
        makeCircular({
          externalId: "netto-a",
          chainExternalId: "netto",
          validFrom,
          validTo,
          publishedAt: "2026-11-25T10:00:00.000Z",
        }),
      ],
    };
    let offersByCircular: Record<string, ExternalOffer[]> = {
      "rema-a": [
        makeOffer({
          externalId: "lurpak-a",
          circularExternalId: "rema-a",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 14,
          validFrom: "2026-11-27T23:00:00.000Z",
          validTo,
        }),
      ],
      "netto-a": [
        makeOffer({
          externalId: "lurpak-a",
          circularExternalId: "netto-a",
          chainExternalId: "netto",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 14,
          validFrom,
          validTo,
        }),
      ],
    };

    const mutableDataSource: CircularDataSource = {
      sourceName: "fake",
      async fetchCirculars(chainExternalIds: string[]) {
        return chainExternalIds.flatMap((id) => circularsByChain[id] ?? []);
      },
      async fetchOffers(circularExternalId: string) {
        return offersByCircular[circularExternalId] ?? [];
      },
    };

    let currentClock = new Date("2026-11-29T10:00:00.000Z");
    const app = createApp({
      db,
      dataSource: mutableDataSource,
      clock: () => currentClock,
    });

    // Sync 1: both chains ingest Lurpak @ 14 kr
    const sync1Res = await app.request("/api/sync", { method: "POST" });
    expect(sync1Res.status).toBe(200);

    // Sync 2: Circular A updates lurpak-a price 14 -> 18 kr; Circular B introduces lurpak-b @ 14 kr
    currentClock = new Date("2026-11-30T10:00:00.000Z");
    circularsByChain = {
      "rema-1000": [
        ...circularsByChain["rema-1000"]!,
        makeCircular({
          externalId: "rema-b",
          chainExternalId: "rema-1000",
          validFrom,
          validTo,
          publishedAt: "2026-11-26T10:00:00.000Z",
        }),
      ],
      netto: [
        makeCircular({
          externalId: "netto-b",
          chainExternalId: "netto",
          validFrom: "2026-11-27T23:00:00.000Z",
          validTo,
          publishedAt: "2026-11-24T10:00:00.000Z",
        }),
        ...circularsByChain.netto!,
      ],
    };
    offersByCircular = {
      "rema-a": [
        makeOffer({
          externalId: "lurpak-a",
          circularExternalId: "rema-a",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 18,
          validFrom: "2026-11-27T23:00:00.000Z",
          validTo,
        }),
      ],
      "rema-b": [
        makeOffer({
          externalId: "lurpak-b",
          circularExternalId: "rema-b",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 14,
          validFrom,
          validTo,
        }),
      ],
      "netto-a": [
        makeOffer({
          externalId: "lurpak-a",
          circularExternalId: "netto-a",
          chainExternalId: "netto",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 18,
          validFrom,
          validTo,
        }),
      ],
      "netto-b": [
        makeOffer({
          externalId: "lurpak-b",
          circularExternalId: "netto-b",
          chainExternalId: "netto",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 14,
          validFrom: "2026-11-27T23:00:00.000Z",
          validTo,
        }),
      ],
    };

    const sync2Res = await app.request("/api/sync", { method: "POST" });
    expect(sync2Res.status).toBe(200);
    const sync2Body = (await sync2Res.json()) as SyncRunResponse;
    expect(sync2Body.totalOffersIngested).toBe(4);

    const offersRes = await app.request("/api/offers?window=all");
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as OffersResponse;
    expect(offersBody.meta.totalOffers).toBe(4);

    const allOffers = offersBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    for (const chainId of ["rema-1000", "netto"]) {
      const chainOffers = allOffers.filter((o) => o.chainId === chainId);
      expect(chainOffers).toHaveLength(2);
      const prefix = chainId === "rema-1000" ? "rema" : "netto";
      const offerA = chainOffers.find(
        (o) => o.id === `${chainId}:fake:${prefix}-a:lurpak-a`,
      );
      const offerB = chainOffers.find(
        (o) => o.id === `${chainId}:fake:${prefix}-b:lurpak-b`,
      );
      expect(offerA?.totalPrice).toBe(18);
      expect(offerB?.totalPrice).toBe(14);
    }
  });

  it("avoids leaving orphaned duplicate rows when an existing (circularId, externalId) Offer shifts price into overlap with another existing Offer", async () => {
    const db = createDatabase(":memory:");
    openDbs.push(db);

    const validFrom = "2026-11-28T23:00:00.000Z";
    const validTo = "2026-12-05T22:59:59.000Z";

    let circularsByChain: Record<string, ExternalCircular[]> = {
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
          publishedAt: "2026-11-24T10:00:00.000Z",
        }),
      ],
    };
    let offersByCircular: Record<string, ExternalOffer[]> = {
      "rema-a": [
        makeOffer({
          externalId: "lurpak-a",
          circularExternalId: "rema-a",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 14,
          validFrom,
          validTo,
        }),
      ],
      "rema-b": [
        makeOffer({
          externalId: "lurpak-b",
          circularExternalId: "rema-b",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 18,
          validFrom,
          validTo,
        }),
      ],
    };

    const mutableDataSource: CircularDataSource = {
      sourceName: "fake",
      async fetchCirculars(chainExternalIds: string[]) {
        return chainExternalIds.flatMap((id) => circularsByChain[id] ?? []);
      },
      async fetchOffers(circularExternalId: string) {
        return offersByCircular[circularExternalId] ?? [];
      },
    };

    const app = createApp({
      db,
      dataSource: mutableDataSource,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(
      200,
    );

    const addRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "offer",
        selectedOfferId: "rema-1000:fake:rema-a:lurpak-a",
        quantity: 1,
      }),
    });
    expect(addRes.status).toBe(201);

    // Sync 2: rema-a shifts from 14 kr to 18 kr, overlapping rema-b @ 18 kr (rema-b dropped or retained)
    circularsByChain = {
      "rema-1000": [
        makeCircular({
          externalId: "rema-a",
          chainExternalId: "rema-1000",
          validFrom,
          validTo,
          publishedAt: "2026-11-25T10:00:00.000Z",
        }),
      ],
    };
    offersByCircular = {
      "rema-a": [
        makeOffer({
          externalId: "lurpak-a",
          circularExternalId: "rema-a",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 18,
          validFrom,
          validTo,
        }),
      ],
    };

    const sync2Res = await app.request("/api/sync", { method: "POST" });
    expect(sync2Res.status).toBe(200);
    const sync2Body = (await sync2Res.json()) as SyncRunResponse;
    expect(sync2Body.totalOffersIngested).toBe(1);

    const offersRes = await app.request("/api/offers?window=all");
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as OffersResponse;
    expect(offersBody.meta.totalOffers).toBe(1);
    expect(offersBody.groups[0]?.bestOffer.totalPrice).toBe(18);

    const listRes = await app.request("/api/shopping-list");
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as ShoppingListResponse;
    expect(listBody.entries).toHaveLength(1);
    expect(listBody.entries[0]?.selectedOfferId).toBe(
      offersBody.groups[0]!.bestOffer.id,
    );
  });

  it("preserves the canonical ID and food categoryId (isNonFood=false) when a non-food Circular is re-synced alone after a previous food overlap", async () => {
    const db = createDatabase(":memory:");
    openDbs.push(db);

    const nfFrom = "2026-11-28T23:00:00.000Z";
    const nfTo = "2026-12-05T22:59:59.000Z";
    const foodFrom = "2026-11-26T23:00:00.000Z";
    const foodTo = "2026-12-07T22:59:59.000Z";

    let circularsByChain: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        makeCircular({
          externalId: "rema-nonfood",
          chainExternalId: "rema-1000",
          label: "Non-food",
          validFrom: nfFrom,
          validTo: nfTo,
          isNonFood: true,
          publishedAt: "2026-11-25T10:00:00.000Z",
        }),
      ],
    };
    let offersByCircular: Record<string, ExternalOffer[]> = {
      "rema-nonfood": [
        makeOffer({
          externalId: "nf-lurpak",
          circularExternalId: "rema-nonfood",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g nonfood",
          totalPrice: 14,
          validFrom: nfFrom,
          validTo: nfTo,
          publishedAt: "2026-11-25T10:00:00.000Z",
        }),
      ],
    };

    const mutableDataSource: CircularDataSource = {
      sourceName: "fake",
      async fetchCirculars(chainExternalIds: string[]) {
        return chainExternalIds.flatMap((id) => circularsByChain[id] ?? []);
      },
      async fetchOffers(circularExternalId: string) {
        return offersByCircular[circularExternalId] ?? [];
      },
    };

    const sync1Time = "2026-11-29T10:00:00.000Z";
    const sync2Time = "2026-12-01T12:00:00.000Z";
    const sync3Time = "2026-12-03T12:00:00.000Z";
    let currentClock = new Date(sync1Time);

    const app = createApp({
      db,
      dataSource: mutableDataSource,
      clock: () => currentClock,
    });

    // Sync 1: non-food only
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);
    const originalId = "rema-1000:fake:rema-nonfood:nf-lurpak";

    // Sync 2: food Circular overlaps and upgrades to isNonFood=false + food metadata
    currentClock = new Date(sync2Time);
    circularsByChain = {
      "rema-1000": [
        ...circularsByChain["rema-1000"]!,
        makeCircular({
          externalId: "rema-food",
          chainExternalId: "rema-1000",
          label: "Dagligvarer",
          validFrom: foodFrom,
          validTo: foodTo,
          isNonFood: false,
          publishedAt: "2026-11-27T10:00:00.000Z",
        }),
      ],
    };
    offersByCircular = {
      ...offersByCircular,
      "rema-food": [
        makeOffer({
          externalId: "food-lurpak",
          circularExternalId: "rema-food",
          chainExternalId: "rema-1000",
          title: "Arla Lurpak Smør 200 g",
          description: "200 g - Dansk smør",
          totalPrice: 14,
          validFrom: foodFrom,
          validTo: foodTo,
          publishedAt: "2026-11-27T10:00:00.000Z",
        }),
      ],
    };
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);

    // Sync 3: food Circular drops out, only non-food Circular remains (sameExternalTuple=true)
    currentClock = new Date(sync3Time);
    circularsByChain = {
      "rema-1000": [circularsByChain["rema-1000"]![0]!],
    };
    offersByCircular = {
      "rema-nonfood": offersByCircular["rema-nonfood"]!,
    };
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);

    const offersRes = await app.request(
      "/api/offers?window=all&includeNonFood=false",
    );
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as OffersResponse;
    expect(offersBody.meta.totalOffers).toBe(1);
    const persisted = offersBody.groups[0]!.bestOffer;
    expect(persisted.id).toBe(originalId);
    expect(persisted.isNonFood).toBe(false);
    expect(persisted.categoryId).toBe("smoer-og-blandingsprodukter");
    // Lurpak's own text is food (#75), so the re-synced copy is food as well
    // and, being the same external tuple, supplies the metadata.
    expect(persisted.title).toBe("Lurpak Smør 200 g");
    expect(persisted.description).toBe("200 g nonfood");

    const row = db.sqlite
      .prepare(
        "SELECT first_synced_at AS firstSyncedAt, last_synced_at AS lastSyncedAt FROM offers WHERE id = ?",
      )
      .get(originalId) as { firstSyncedAt: string; lastSyncedAt: string };
    expect(row.firstSyncedAt).toBe(sync1Time);
    expect(row.lastSyncedAt).toBe(sync3Time);
  });

  it("coalesces multiple non-overlapping incoming canonical Offers matching one wide pre-existing row into a single UPDATE and counts 1 persisted Offer", async () => {
    const db = createDatabase(":memory:");
    openDbs.push(db);

    let circularsByChain: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        makeCircular({
          externalId: "rema-wide",
          chainExternalId: "rema-1000",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-12T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
        }),
      ],
    };
    let offersByCircular: Record<string, ExternalOffer[]> = {
      "rema-wide": [
        makeOffer({
          externalId: "wide-lurpak",
          circularExternalId: "rema-wide",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 14,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-12T22:59:59.000Z",
        }),
      ],
    };

    const mutableDataSource: CircularDataSource = {
      sourceName: "fake",
      async fetchCirculars(chainExternalIds: string[]) {
        return chainExternalIds.flatMap((id) => circularsByChain[id] ?? []);
      },
      async fetchOffers(circularExternalId: string) {
        return offersByCircular[circularExternalId] ?? [];
      },
    };

    let currentClock = new Date("2026-11-29T10:00:00.000Z");
    const app = createApp({
      db,
      dataSource: mutableDataSource,
      clock: () => currentClock,
    });

    // Sync 1: single 2-week wide offer
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);
    const wideOfferId = "rema-1000:fake:rema-wide:wide-lurpak";

    // Sync 2: wide circular replaced by two non-overlapping consecutive weekly circulars
    currentClock = new Date("2026-12-01T10:00:00.000Z");
    const w1From = "2026-11-26T23:00:00.000Z";
    const w1To = "2026-12-03T22:59:59.000Z";
    const w2From = "2026-12-06T23:00:00.000Z";
    const w2To = "2026-12-15T22:59:59.000Z";

    circularsByChain = {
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
      ],
    };
    offersByCircular = {
      "rema-w1": [
        makeOffer({
          externalId: "w1-lurpak",
          circularExternalId: "rema-w1",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 14,
          validFrom: w1From,
          validTo: w1To,
        }),
      ],
      "rema-w2": [
        makeOffer({
          externalId: "w2-lurpak",
          circularExternalId: "rema-w2",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 14,
          validFrom: w2From,
          validTo: w2To,
        }),
      ],
    };

    const sync2Res = await app.request("/api/sync", { method: "POST" });
    expect(sync2Res.status).toBe(200);
    const sync2Body = (await sync2Res.json()) as SyncRunResponse;
    expect(sync2Body.totalOffersIngested).toBe(1);
    expect(
      sync2Body.chains.find((c) => c.chainId === "rema-1000")?.offersCount,
    ).toBe(1);

    const offersRes = await app.request("/api/offers?window=all");
    expect(offersRes.status).toBe(200);
    const offersBody = (await offersRes.json()) as OffersResponse;
    expect(offersBody.meta.totalOffers).toBe(1);
    const persisted = offersBody.groups[0]!.bestOffer;
    expect(persisted.id).toBe(wideOfferId);
    expect(persisted.validFrom).toBe(w1From);
    expect(persisted.validTo).toBe(w2To);
  });

  it("does not leak uncommitted Product mutations or newly created Products across Chains when a Chain batch fails", async () => {
    const db = createDatabase(":memory:");
    openDbs.push(db);

    const nowIso = "2026-11-25T10:00:00.000Z";
    db.sqlite
      .prepare(
        `INSERT INTO products (id, name, normalized_key, brand, category_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "prod:lurpak-smoer",
        "Lurpak Smør",
        "lurpak-smoer",
        "Lurpak",
        "nonfood-og-diverse",
        nowIso,
        nowIso,
      );

    // Abort offer inserts for rema-1000 so its batch fails mid-sync
    db.sqlite.exec(`
      CREATE TRIGGER fail_rema_offer_insert
      BEFORE INSERT ON offers
      WHEN NEW.chain_id = 'rema-1000'
      BEGIN
        SELECT RAISE(ABORT, 'simulated rema batch failure');
      END;
    `);

    const validFrom = "2026-11-28T23:00:00.000Z";
    const validTo = "2026-12-05T22:59:59.000Z";

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [
          makeCircular({
            externalId: "rema-c1",
            chainExternalId: "rema-1000",
            validFrom,
            validTo,
            isNonFood: false,
          }),
        ],
        netto: [
          makeCircular({
            externalId: "netto-c1",
            chainExternalId: "netto",
            validFrom,
            validTo,
            isNonFood: false,
          }),
        ],
      },
      {
        "rema-c1": [
          makeOffer({
            externalId: "rema-lurpak",
            circularExternalId: "rema-c1",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør 200 g",
            description: "200 g",
            totalPrice: 14,
            validFrom,
            validTo,
          }),
          makeOffer({
            externalId: "rema-new-coffee",
            circularExternalId: "rema-c1",
            chainExternalId: "rema-1000",
            title: "Merrild Kaffe 400 g",
            description: "400 g",
            totalPrice: 35,
            validFrom,
            validTo,
          }),
        ],
        "netto-c1": [
          makeOffer({
            externalId: "netto-new-coffee",
            circularExternalId: "netto-c1",
            chainExternalId: "netto",
            title: "Merrild Kaffe 400 g",
            description: "400 g",
            totalPrice: 35,
            validFrom,
            validTo,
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
    expect(syncBody.status).toBe("partial_failure");
    expect(
      syncBody.chains.find((c) => c.chainId === "rema-1000")?.status,
    ).toBe("error");
    expect(
      syncBody.chains.find((c) => c.chainId === "netto")?.status,
    ).toBe("success");
    expect(syncBody.totalOffersIngested).toBe(1);

    // Re-check DB product state: lurpak-smoer must remain uncommitted (nonfood-og-diverse),
    // while netto's Merrild Kaffe must be created cleanly in products.
    const lurpakRow = db.sqlite
      .prepare("SELECT category_id AS categoryId FROM products WHERE id = ?")
      .get("prod:lurpak-smoer") as { categoryId: string };
    expect(lurpakRow.categoryId).toBe("nonfood-og-diverse");

    const coffeeRow = db.sqlite
      .prepare("SELECT id FROM products WHERE normalized_key = ?")
      .get("merrild-kaffe") as { id: string } | undefined;
    expect(coffeeRow).toBeDefined();
  });
});
