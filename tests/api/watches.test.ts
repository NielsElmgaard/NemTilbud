import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  DeleteWatchResponse,
  MarkAllWatchMatchesSeenResponse,
  OffersResponse,
  ShoppingListResponse,
  WatchDto,
  WatchesResponse,
  WatchMatchDto,
  WatchMatchesResponse,
  WatchMatchToShoppingListResponse,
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

describe("NemTilbud Ticket #8 Watches & Watch Matches API + SQLite seam", () => {
  it("supports creating, listing, editing, pausing/resuming, deleting, and validating Watches across all target types and conditions", async () => {
    const db = createDatabase(":memory:");
    const now = new Date("2026-11-30T10:00:00.000Z");

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [
          {
            source: "fake",
            externalId: "rema-w49",
            chainExternalId: "rema-1000",
            label: "REMA 1000 Uge 49",
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            isNonFood: false,
            offerCount: 2,
            rawSnapshot: { id: "rema-w49" },
          },
        ],
      },
      {
        "rema-w49": [
          {
            source: "fake",
            externalId: "rema-lurpak",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Lurpak smør",
            description: "200 g",
            totalPrice: 12,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "rema-lurpak" },
          },
          {
            source: "fake",
            externalId: "rema-koldskaal-expired",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Arla Koldskål",
            description: "1 l",
            totalPrice: 14,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-10T23:00:00.000Z",
            validTo: "2026-11-17T22:59:59.000Z",
            publishedAt: "2026-11-08T10:00:00.000Z",
            circularPage: 2,
            rawQuantity: null,
            rawSnapshot: { id: "rema-koldskaal-expired" },
          },
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => now });
    await app.request("/api/sync", { method: "POST" });

    const offersBody = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;
    const lurpakProductId = offersBody.groups[0]!.productId;

    // 1. Create Product watch with max_unit_price and explicit chainIds
    const createProductRes = await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Billig Lurpak",
        targetType: "product",
        targetProductId: lurpakProductId,
        conditionType: "max_unit_price",
        thresholdValue: 55,
        thresholdUnit: "kg",
        chainIds: ["rema-1000", "netto"],
      }),
    });
    expect(createProductRes.status).toBe(201);
    const productWatch = (await createProductRes.json()) as WatchDto;
    expect(productWatch).toMatchObject({
      name: "Billig Lurpak",
      targetType: "product",
      targetProductId: lurpakProductId,
      conditionType: "max_unit_price",
      thresholdValue: 55,
      thresholdUnit: "kg",
      chainIds: ["rema-1000", "netto"],
      isActive: true,
    });
    expect(productWatch.targetProductName).toBeTruthy();

    // 2. Create Brand watch with max_total_price and default chain scope (null)
    const createBrandRes = await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetType: "brand",
        targetQuery: "Arla",
        conditionType: "max_total_price",
        thresholdValue: 15,
      }),
    });
    expect(createBrandRes.status).toBe(201);
    const brandWatch = (await createBrandRes.json()) as WatchDto;
    expect(brandWatch).toMatchObject({
      name: "Arla",
      targetType: "brand",
      targetQuery: "Arla",
      conditionType: "max_total_price",
      thresholdValue: 15,
      thresholdUnit: null,
      chainIds: null,
      isActive: true,
    });

    // 3. Create Category watch with condition 'any'
    const createCategoryRes = await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetType: "category",
        targetCategoryId: "skrabeaeg-og-aeg",
        conditionType: "any",
      }),
    });
    expect(createCategoryRes.status).toBe(201);
    const categoryWatch = (await createCategoryRes.json()) as WatchDto;
    expect(categoryWatch).toMatchObject({
      targetType: "category",
      targetCategoryId: "skrabeaeg-og-aeg",
      targetCategoryName: "Skrabeæg & æg",
      conditionType: "any",
      thresholdValue: null,
      thresholdUnit: null,
      chainIds: null,
      isActive: true,
    });

    // 4. Create Keyword watch
    const createKeywordRes = await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetType: "keyword",
        targetQuery: "  mellemristet kaffe  ",
        conditionType: "any",
      }),
    });
    expect(createKeywordRes.status).toBe(201);
    const keywordWatch = (await createKeywordRes.json()) as WatchDto;
    expect(keywordWatch).toMatchObject({
      name: "mellemristet kaffe",
      targetType: "keyword",
      targetQuery: "mellemristet kaffe",
      conditionType: "any",
      isActive: true,
    });

    // GET /api/watches lists all 4
    const listRes = await app.request("/api/watches");
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as WatchesResponse;
    expect(listBody.watches).toHaveLength(4);

    // PATCH: pause, edit threshold & chainIds, then resume
    const pauseRes = await app.request(`/api/watches/${productWatch.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        isActive: false,
        thresholdValue: 50,
        chainIds: null,
      }),
    });
    expect(pauseRes.status).toBe(200);
    const paused = (await pauseRes.json()) as WatchDto;
    expect(paused).toMatchObject({
      id: productWatch.id,
      isActive: false,
      thresholdValue: 50,
      thresholdUnit: "kg",
      chainIds: null,
    });

    const resumeRes = await app.request(`/api/watches/${productWatch.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ isActive: true, name: "Lurpak maks 50" }),
    });
    expect(resumeRes.status).toBe(200);
    const resumed = (await resumeRes.json()) as WatchDto;
    expect(resumed.isActive).toBe(true);
    expect(resumed.name).toBe("Lurpak maks 50");

    // DELETE watch
    const delRes = await app.request(`/api/watches/${keywordWatch.id}`, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);
    const delBody = (await delRes.json()) as DeleteWatchResponse;
    expect(delBody).toEqual({ deleted: true, id: keywordWatch.id });

    expect(
      (await app.request(`/api/watches/${keywordWatch.id}`, { method: "DELETE" }))
        .status,
    ).toBe(404);

    // Validation errors
    expect(
      (
        await app.request("/api/watches", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            targetType: "product",
            targetProductId: "does-not-exist",
            conditionType: "any",
          }),
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await app.request("/api/watches", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            targetType: "keyword",
            targetQuery: "kaffe",
            conditionType: "max_unit_price",
            thresholdValue: 80,
          }),
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await app.request("/api/watches", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            targetType: "keyword",
            targetQuery: "kaffe",
            conditionType: "any",
            chainIds: ["unknown-chain"],
          }),
        })
      ).status,
    ).toBe(400);

    // Rejects empty chainIds: [] on POST and PATCH (null means default active Chains)
    expect(
      (
        await app.request("/api/watches", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            targetType: "keyword",
            targetQuery: "kaffe",
            conditionType: "any",
            chainIds: [],
          }),
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await app.request(`/api/watches/${productWatch.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            chainIds: [],
          }),
        })
      ).status,
    ).toBe(400);

    // Verify GET /api/products returns all canonical Products (including expired/off-offer ones) for Product Watch creation
    const productsRes = await app.request("/api/products");
    expect(productsRes.status).toBe(200);
    const productsBody = (await productsRes.json()) as {
      products: Array<{
        id: string;
        name: string;
        brand: string | null;
        categoryId: string;
        standardUnit: string | null;
      }>;
    };
    expect(productsBody.products).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: lurpakProductId,
          brand: "Lurpak",
          categoryId: "smoer-og-blandingsprodukter",
          standardUnit: "kg",
        }),
        expect.objectContaining({
          brand: "Arla",
          standardUnit: "l",
        }),
      ]),
    );
    // Current Offers view only has 1 active offer (Lurpak), while GET /api/products includes off-offer Arla Koldskål
    expect(offersBody.groups).toHaveLength(1);
    expect(productsBody.products).toHaveLength(2);

    db.close();
  });

  it("evaluates active and upcoming Offers against active Watches post-sync, enforces thresholds/Chain scope/paused state, deduplicates on re-sync, and emits WatchMatched events", async () => {
    const db = createDatabase(":memory:");
    const now = new Date("2026-11-30T10:00:00.000Z");

    const circularsByChain: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        {
          source: "fake",
          externalId: "rema-w49",
          chainExternalId: "rema-1000",
          label: "REMA 1000 Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          isNonFood: false,
          offerCount: 4,
          rawSnapshot: { id: "rema-w49" },
        },
        {
          source: "fake",
          externalId: "rema-w47-expired",
          chainExternalId: "rema-1000",
          label: "REMA 1000 Uge 47",
          validFrom: "2026-11-14T23:00:00.000Z",
          validTo: "2026-11-21T22:59:59.000Z",
          publishedAt: "2026-11-10T10:00:00.000Z",
          isNonFood: false,
          offerCount: 1,
          rawSnapshot: { id: "rema-w47-expired" },
        },
      ],
      "netto": [
        {
          source: "fake",
          externalId: "netto-w50-upcoming",
          chainExternalId: "netto",
          label: "Netto Uge 50",
          validFrom: "2026-12-05T23:00:00.000Z",
          validTo: "2026-12-12T22:59:59.000Z",
          publishedAt: "2026-11-30T08:00:00.000Z",
          isNonFood: false,
          offerCount: 2,
          rawSnapshot: { id: "netto-w50-upcoming" },
        },
      ],
      "lidl": [
        {
          source: "fake",
          externalId: "lidl-w49",
          chainExternalId: "lidl",
          label: "Lidl Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          isNonFood: false,
          offerCount: 2,
          rawSnapshot: { id: "lidl-w49" },
        },
      ],
    };

    const offersByCircular: Record<string, ExternalOffer[]> = {
      "rema-w49": [
        // Active Lurpak: 200 g for 12 kr -> 60 kr/kg (above 55 kr/kg threshold)
        {
          source: "fake",
          externalId: "rema-lurpak",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Lurpak smør",
          description: "200 g",
          totalPrice: 12,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          circularPage: 1,
          rawQuantity: null,
          rawSnapshot: { id: "rema-lurpak" },
        },
        // Active Arla milk: 1 l for 10 kr (satisfies Brand Arla max_total_price <= 12)
        {
          source: "fake",
          externalId: "rema-arla-milk",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Arla letmælk",
          description: "1 l",
          totalPrice: 10,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          circularPage: 2,
          rawQuantity: null,
          rawSnapshot: { id: "rema-arla-milk" },
        },
        // Active Arla expensive cheese: 25 kr (exceeds max_total_price 12)
        {
          source: "fake",
          externalId: "rema-arla-cheese",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Arla Havarti ost",
          description: "400 g",
          totalPrice: 25,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          circularPage: 3,
          rawQuantity: null,
          rawSnapshot: { id: "rema-arla-cheese" },
        },
        // Active eggs: 10 stk for 20 kr -> 2 kr/stk (category skrabeaeg-og-aeg)
        {
          source: "fake",
          externalId: "rema-eggs",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Skrabeæg 10 stk",
          description: "10 stk",
          totalPrice: 20,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          circularPage: 4,
          rawQuantity: null,
          rawSnapshot: { id: "rema-eggs" },
        },
      ],
      "rema-w47-expired": [
        // Expired super-cheap Lurpak: 5 kr -> 25 kr/kg (must NOT trigger Watch Match!)
        {
          source: "fake",
          externalId: "rema-lurpak-old",
          circularExternalId: "rema-w47-expired",
          chainExternalId: "rema-1000",
          title: "Lurpak smør",
          description: "200 g",
          totalPrice: 5,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-14T23:00:00.000Z",
          validTo: "2026-11-21T22:59:59.000Z",
          publishedAt: "2026-11-10T10:00:00.000Z",
          circularPage: 1,
          rawQuantity: null,
          rawSnapshot: { id: "rema-lurpak-old" },
        },
      ],
      "netto-w50-upcoming": [
        // Upcoming Lurpak: 250 g for 12.50 kr -> 50 kr/kg (satisfies <= 55 kr/kg!)
        {
          source: "fake",
          externalId: "netto-lurpak-next",
          circularExternalId: "netto-w50-upcoming",
          chainExternalId: "netto",
          title: "LURPAK Smør 250 g",
          description: "250 g",
          totalPrice: 12.5,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-12-05T23:00:00.000Z",
          validTo: "2026-12-12T22:59:59.000Z",
          publishedAt: "2026-11-30T08:00:00.000Z",
          circularPage: 1,
          rawQuantity: null,
          rawSnapshot: { id: "netto-lurpak-next" },
        },
        // Upcoming keyword coffee match
        {
          source: "fake",
          externalId: "netto-merrild",
          circularExternalId: "netto-w50-upcoming",
          chainExternalId: "netto",
          title: "Merrild mellemristet kaffe",
          description: "400 g",
          totalPrice: 32,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-12-05T23:00:00.000Z",
          validTo: "2026-12-12T22:59:59.000Z",
          publishedAt: "2026-11-30T08:00:00.000Z",
          circularPage: 2,
          rawQuantity: null,
          rawSnapshot: { id: "netto-merrild" },
        },
      ],
      "lidl-w49": [
        // Lidl is excluded from user's default active Chains in this test!
        {
          source: "fake",
          externalId: "lidl-arla-milk",
          circularExternalId: "lidl-w49",
          chainExternalId: "lidl",
          title: "Arla sødmælk",
          description: "1 l",
          totalPrice: 9,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          circularPage: 1,
          rawQuantity: null,
          rawSnapshot: { id: "lidl-arla-milk" },
        },
        // Lidl eggs: even though Lidl is not in default chains, an explicit chainIds: ["lidl"] watch SHOULD match it
        {
          source: "fake",
          externalId: "lidl-eggs",
          circularExternalId: "lidl-w49",
          chainExternalId: "lidl",
          title: "Øko skrabeæg 6 stk",
          description: "6 stk",
          totalPrice: 15,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          circularPage: 2,
          rawQuantity: null,
          rawSnapshot: { id: "lidl-eggs" },
        },
      ],
    };

    const emittedEvents: Array<{
      watchId: number;
      offerId: string;
      watchMatchId: number;
    }> = [];

    const dataSource = createFakeDataSource(circularsByChain, offersByCircular);
    const app = createApp({
      db,
      dataSource,
      clock: () => now,
      onWatchMatched: (event) => {
        emittedEvents.push({
          watchId: event.watchId,
          offerId: event.offerId,
          watchMatchId: event.watchMatchId,
        });
      },
    });

    // Restrict default active chains in settings to REMA 1000 & Netto (excluding Lidl)
    await app.request("/api/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ defaultChainIds: ["rema-1000", "netto"] }),
    });

    // Initial sync to populate canonical Lurpak Product (no watches yet -> 0 matches)
    await app.request("/api/sync", { method: "POST" });
    expect(emittedEvents).toHaveLength(0);

    const offersBody = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;
    const lurpakProductId = offersBody.groups.find((g) =>
      g.productName.toLowerCase().includes("lurpak"),
    )!.productId;

    // Create 5 Watches:
    // A. Product watch: Lurpak <= 55 kr/kg (default chains: REMA+Netto) -> matches upcoming Netto (50 kr/kg), NOT REMA (60 kr/kg), NOT expired REMA (25 kr/kg)
    const watchProduct = (await (
      await app.request("/api/watches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Lurpak under 55 kr/kg",
          targetType: "product",
          targetProductId: lurpakProductId,
          conditionType: "max_unit_price",
          thresholdValue: 55,
          thresholdUnit: "kg",
        }),
      })
    ).json()) as WatchDto;

    // B. Brand watch: Arla <= 12 kr total (default chains: REMA+Netto) -> matches REMA Arla milk (10 kr), NOT REMA cheese (25 kr), NOT Lidl Arla milk (out of default chain scope!)
    const watchBrand = (await (
      await app.request("/api/watches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Billig Arla",
          targetType: "brand",
          targetQuery: "arla",
          conditionType: "max_total_price",
          thresholdValue: 12,
        }),
      })
    ).json()) as WatchDto;

    // C. Category watch: Eggs restricted explicitly to Lidl -> matches Lidl eggs, NOT REMA eggs
    const watchCategory = (await (
      await app.request("/api/watches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Lidl æg",
          targetType: "category",
          targetCategoryId: "skrabeaeg-og-aeg",
          conditionType: "any",
          chainIds: ["lidl"],
        }),
      })
    ).json()) as WatchDto;

    // D. Keyword watch: "mellemristet kaffe" <= 90 kr/kg -> matches upcoming Netto Merrild (32 / 0.4 = 80 kr/kg)
    const watchKeyword = (await (
      await app.request("/api/watches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Mellemristet kaffe",
          targetType: "keyword",
          targetQuery: "mellemristet kaffe",
          conditionType: "max_unit_price",
          thresholdValue: 90,
          thresholdUnit: "kg",
        }),
      })
    ).json()) as WatchDto;

    // E. Paused watch: should NEVER create matches
    const watchPaused = (await (
      await app.request("/api/watches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Pauset æg",
          targetType: "category",
          targetCategoryId: "skrabeaeg-og-aeg",
          conditionType: "any",
          isActive: false,
        }),
      })
    ).json()) as WatchDto;

    // Run sync -> evaluates watches!
    await app.request("/api/sync", { method: "POST" });

    const matchesRes = await app.request("/api/watch-matches");
    expect(matchesRes.status).toBe(200);
    const matchesBody = (await matchesRes.json()) as WatchMatchesResponse;

    expect(matchesBody.totalCount).toBe(4);
    expect(matchesBody.unreadCount).toBe(4);
    expect(emittedEvents).toHaveLength(4);

    // Check exact expected matches
    const pairs = matchesBody.matches.map((m) => ({
      watchId: m.watchId,
      offerExternalChain: `${m.offer.chainId}:${m.offer.title}`,
      isUpcoming: m.offer.isUpcoming,
      isSeen: m.isSeen,
    }));

    expect(pairs).toEqual(
      expect.arrayContaining([
        {
          watchId: watchProduct.id,
          offerExternalChain: "netto:LURPAK Smør 250 g",
          isUpcoming: true,
          isSeen: false,
        },
        {
          watchId: watchBrand.id,
          offerExternalChain: "rema-1000:Arla letmælk",
          isUpcoming: false,
          isSeen: false,
        },
        {
          watchId: watchCategory.id,
          offerExternalChain: "lidl:Øko skrabeæg 6 stk",
          isUpcoming: false,
          isSeen: false,
        },
        {
          watchId: watchKeyword.id,
          offerExternalChain: "netto:Merrild mellemristet kaffe",
          isUpcoming: true,
          isSeen: false,
        },
      ]),
    );
    expect(
      matchesBody.matches.some((m) => m.watchId === watchPaused.id),
    ).toBe(false);

    // Re-syncing identical offers must deduplicate on (watchId, offerId) and emit ZERO new events
    await app.request("/api/sync", { method: "POST" });
    const afterResync = (await (
      await app.request("/api/watch-matches")
    ).json()) as WatchMatchesResponse;
    expect(afterResync.totalCount).toBe(4);
    expect(afterResync.unreadCount).toBe(4);
    expect(emittedEvents).toHaveLength(4);

    db.close();
  });

  it("supports marking single and all Watch Matches as seen, filtering unread, rejecting mismatched Unit Price units, and 1-click conversion to Shopping List", async () => {
    const db = createDatabase(":memory:");
    const now = new Date("2026-11-30T10:00:00.000Z");

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [
          {
            source: "fake",
            externalId: "rema-w49",
            chainExternalId: "rema-1000",
            label: "REMA 1000 Uge 49",
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            isNonFood: false,
            offerCount: 3,
            rawSnapshot: { id: "rema-w49" },
          },
        ],
      },
      {
        "rema-w49": [
          // 10 stk eggs -> 2 kr/stk (mismatches kr/kg threshold!)
          {
            source: "fake",
            externalId: "rema-eggs",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Skrabeæg 10 stk",
            description: "10 stk",
            totalPrice: 20,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "rema-eggs" },
          },
          // Coffee with missing pack size (null unitPriceMin -> must NOT match max_unit_price)
          {
            source: "fake",
            externalId: "rema-mystery-coffee",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Special kaffe pose",
            description: "Flere varianter",
            totalPrice: 25,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 2,
            rawQuantity: null,
            rawSnapshot: { id: "rema-mystery-coffee" },
          },
          // Lurpak butter 200 g for 10 kr -> 50 kr/kg
          {
            source: "fake",
            externalId: "rema-lurpak",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Lurpak smør",
            description: "200 g",
            totalPrice: 10,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 3,
            rawQuantity: null,
            rawSnapshot: { id: "rema-lurpak" },
          },
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => now });

    // Create watches BEFORE sync:
    // 1. Eggs with max_unit_price 10 kr/kg -> must NOT match 2 kr/stk (different unit)
    await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Æg kr/kg mismatch",
        targetType: "category",
        targetCategoryId: "skrabeaeg-og-aeg",
        conditionType: "max_unit_price",
        thresholdValue: 10,
        thresholdUnit: "kg",
      }),
    });

    // 2. Keyword "kaffe" with max_unit_price 100 kr/kg -> must NOT match null Unit Price offer
    await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Kaffe kr/kg",
        targetType: "keyword",
        targetQuery: "kaffe",
        conditionType: "max_unit_price",
        thresholdValue: 100,
        thresholdUnit: "kg",
      }),
    });

    // 3. Eggs any -> matches rema-eggs
    const eggsWatch = (await (
      await app.request("/api/watches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Alle æg",
          targetType: "category",
          targetCategoryId: "skrabeaeg-og-aeg",
          conditionType: "any",
        }),
      })
    ).json()) as WatchDto;

    // 4. Lurpak <= 55 kr/kg -> matches rema-lurpak
    const butterWatch = (await (
      await app.request("/api/watches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Lurpak <= 55",
          targetType: "brand",
          targetQuery: "Lurpak",
          conditionType: "max_unit_price",
          thresholdValue: 55,
          thresholdUnit: "kg",
        }),
      })
    ).json()) as WatchDto;

    await app.request("/api/sync", { method: "POST" });

    // Only 2 valid matches created
    const initialMatches = (await (
      await app.request("/api/watch-matches")
    ).json()) as WatchMatchesResponse;
    expect(initialMatches.totalCount).toBe(2);
    expect(initialMatches.unreadCount).toBe(2);

    const lurpakMatch = initialMatches.matches.find(
      (m) => m.watchId === butterWatch.id,
    )!;
    const eggsMatch = initialMatches.matches.find(
      (m) => m.watchId === eggsWatch.id,
    )!;
    expect(lurpakMatch).toBeDefined();
    expect(eggsMatch).toBeDefined();

    // 1-click convert Lurpak Watch Match to Shopping List
    const toListRes = await app.request(
      `/api/watch-matches/${lurpakMatch.id}/to-shopping-list`,
      { method: "POST" },
    );
    expect(toListRes.status).toBe(201);
    const toListBody =
      (await toListRes.json()) as WatchMatchToShoppingListResponse;
    expect(toListBody.created).toBe(true);
    expect(toListBody.entry).toMatchObject({
      kind: "offer",
      label: "Lurpak smør",
      quantity: 1,
      selectedOfferId: lurpakMatch.offerId,
      categoryId: "smoer-og-blandingsprodukter",
    });
    expect(toListBody.entry.selectedOffer?.chainId).toBe("rema-1000");

    // Clicking again increments quantity on existing Shopping List entry (200)
    const toListAgainRes = await app.request(
      `/api/watch-matches/${lurpakMatch.id}/to-shopping-list`,
      { method: "POST" },
    );
    expect(toListAgainRes.status).toBe(200);
    const toListAgainBody =
      (await toListAgainRes.json()) as WatchMatchToShoppingListResponse;
    expect(toListAgainBody.created).toBe(false);
    expect(toListAgainBody.entry.quantity).toBe(2);

    const shoppingList = (await (
      await app.request("/api/shopping-list")
    ).json()) as ShoppingListResponse;
    expect(shoppingList.entries).toHaveLength(1);
    expect(shoppingList.entries[0]!.quantity).toBe(2);

    // Mark single Watch Match as seen
    const seenRes = await app.request(
      `/api/watch-matches/${lurpakMatch.id}/seen`,
      { method: "PATCH" },
    );
    expect(seenRes.status).toBe(200);
    const seenMatch = (await seenRes.json()) as WatchMatchDto;
    expect(seenMatch.isSeen).toBe(true);
    expect(seenMatch.seenAt).toBe(now.toISOString());

    // unreadOnly=true returns only the remaining unread eggs match, while unreadCount is 1
    const unreadOnlyRes = (await (
      await app.request("/api/watch-matches?unreadOnly=true")
    ).json()) as WatchMatchesResponse;
    expect(unreadOnlyRes.unreadCount).toBe(1);
    expect(unreadOnlyRes.totalCount).toBe(2);
    expect(unreadOnlyRes.matches).toHaveLength(1);
    expect(unreadOnlyRes.matches[0]!.id).toBe(eggsMatch.id);

    // Mark all Watch Matches as seen
    const markAllRes = await app.request("/api/watch-matches/mark-all-seen", {
      method: "POST",
    });
    expect(markAllRes.status).toBe(200);
    const markAllBody =
      (await markAllRes.json()) as MarkAllWatchMatchesSeenResponse;
    expect(markAllBody).toEqual({ updatedCount: 1, unreadCount: 0 });

    const afterMarkAll = (await (
      await app.request("/api/watch-matches")
    ).json()) as WatchMatchesResponse;
    expect(afterMarkAll.unreadCount).toBe(0);
    expect(afterMarkAll.matches.every((m) => m.isSeen)).toBe(true);

    // 404/400 handling on unknown/invalid watch match IDs
    expect(
      (await app.request("/api/watch-matches/99999/seen", { method: "PATCH" }))
        .status,
    ).toBe(404);
    expect(
      (
        await app.request("/api/watch-matches/99999/to-shopping-list", {
          method: "POST",
        })
      ).status,
    ).toBe(404);
    expect(
      (await app.request("/api/watch-matches/abc/seen", { method: "PATCH" }))
        .status,
    ).toBe(400);

    db.close();
  });
});
