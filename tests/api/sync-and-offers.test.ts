import { describe, expect, it } from "vitest";
import { createDatabase } from "../../src/server/db/client.js";
import { createApp } from "../../src/server/app.js";
import { runCliSync } from "../../src/server/cli/sync.js";
import type { OffersResponse } from "../../src/shared/types.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";

function createFakeDataSource(
  circularsByChain: Record<string, ExternalCircular[]>,
  offersByCircular: Record<string, ExternalOffer[]>,
  failingChains: Record<string, string> = {},
): CircularDataSource {
  return {
    sourceName: "fake",
    async fetchCirculars(chainExternalIds: string[]) {
      const result: ExternalCircular[] = [];
      for (const chainExternalId of chainExternalIds) {
        const failure = failingChains[chainExternalId];
        if (failure) {
          throw new Error(failure);
        }
        result.push(...(circularsByChain[chainExternalId] ?? []));
      }
      return result;
    },
    async fetchOffers(circularExternalId: string) {
      return offersByCircular[circularExternalId] ?? [];
    },
  };
}

describe("NemTilbud HTTP API + SQLite seam", () => {
  it("seeds the five initial Chains and ~15-25 canonical Danish Categories on startup", async () => {
    const db = createDatabase(":memory:");
    const app = createApp({
      db,
      dataSource: createFakeDataSource({}, {}),
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    const chainsRes = await app.request("/api/chains");
    expect(chainsRes.status).toBe(200);
    const chainsBody = (await chainsRes.json()) as {
      chains: Array<{ id: string; name: string; externalId: string }>;
    };

    expect(chainsBody.chains.map((c) => c.name)).toEqual([
      "REMA 1000",
      "Netto",
      "Lidl",
      "MENY",
      "365discount",
    ]);
    expect(chainsBody.chains.map((c) => c.externalId)).toEqual([
      "rema-1000",
      "netto",
      "lidl",
      "meny",
      "365discount",
    ]);

    const categoriesRes = await app.request("/api/categories");
    expect(categoriesRes.status).toBe(200);
    const categoriesBody = (await categoriesRes.json()) as {
      categories: Array<{ id: string; name: string }>;
    };

    expect(categoriesBody.categories.length).toBeGreaterThanOrEqual(15);
    expect(categoriesBody.categories.length).toBeLessThanOrEqual(25);
    expect(categoriesBody.categories.map((c) => c.name)).toEqual(
      expect.arrayContaining([
        "Frugt & grønt",
        "Brød & bagværk",
        "Mælk & mejeri",
        "Skrabeæg & æg",
        "Smør & blandingsprodukter",
      ]),
    );

    db.close();
  });

  it("syncs Circulars and Offers and returns only currently valid Offers in the current view, excluding upcoming Offers", async () => {
    const now = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [
          {
            source: "fake",
            externalId: "rema-w49",
            chainExternalId: "rema-1000",
            label: "Uge 49",
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T11:00:00.000Z",
            isNonFood: false,
            offerCount: 2,
            rawSnapshot: { id: "rema-w49" },
          },
        ],
        "netto": [
          {
            source: "fake",
            externalId: "netto-w49-nonfood",
            chainExternalId: "netto",
            label: "Netto uge 49 Nonfood",
            validFrom: "2026-11-27T23:00:00.000Z",
            validTo: "2026-12-04T22:59:59.000Z",
            publishedAt: "2026-11-26T08:00:00.000Z",
            isNonFood: true,
            offerCount: 1,
            rawSnapshot: { id: "netto-w49-nonfood" },
          },
        ],
      },
      {
        "rema-w49": [
          {
            source: "fake",
            externalId: "offer-current-1",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "REMA 1000 Dansk ovnklar flæskesteg",
            description: "PR. ½ KG",
            totalPrice: 6.95,
            prePrice: null,
            currency: "DKK",
            imageUrl: "https://example.test/flaeskesteg.webp",
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T11:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "offer-current-1" },
          },
          {
            source: "fake",
            externalId: "offer-midweek-upcoming",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Kærgården",
            description: "200 g",
            totalPrice: 10,
            prePrice: null,
            currency: "DKK",
            imageUrl: "https://example.test/kaergaarden.webp",
            validFrom: "2026-12-02T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T11:00:00.000Z",
            circularPage: 27,
            rawQuantity: null,
            rawSnapshot: { id: "offer-midweek-upcoming" },
          },
        ],
        "netto-w49-nonfood": [
          {
            source: "fake",
            externalId: "offer-nonfood-1",
            circularExternalId: "netto-w49-nonfood",
            chainExternalId: "netto",
            title: "Kronelys",
            description: "10-pak",
            totalPrice: 35,
            prePrice: null,
            currency: "DKK",
            imageUrl: "https://example.test/kronelys.webp",
            validFrom: "2026-11-27T23:00:00.000Z",
            validTo: "2026-12-04T22:59:59.000Z",
            publishedAt: "2026-11-26T08:00:00.000Z",
            circularPage: 6,
            rawQuantity: null,
            rawSnapshot: { id: "offer-nonfood-1" },
          },
        ],
      },
    );

    const app = createApp({
      db,
      dataSource,
      clock: () => now,
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as {
      status: string;
      totalCircularsIngested: number;
      totalOffersIngested: number;
    };
    expect(syncBody.status).toBe("completed");
    expect(syncBody.totalCircularsIngested).toBe(2);
    expect(syncBody.totalOffersIngested).toBe(3);

    // Current offers view excludes upcoming mid-week Kærgården and omits flat offers array
    const currentRes = await app.request("/api/offers");
    expect(currentRes.status).toBe(200);
    const currentBody = (await currentRes.json()) as OffersResponse;

    expect("offers" in currentBody).toBe(false);
    expect(currentBody.meta.totalGroups).toBe(2);
    expect(currentBody.meta.totalOffers).toBe(2);

    const currentOffers = currentBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    expect(currentOffers).toHaveLength(2);
    expect(currentOffers.map((o) => o.title)).toEqual(
      expect.arrayContaining([
        "Kronelys",
        "REMA 1000 Dansk ovnklar flæskesteg",
      ]),
    );
    const flaeskesteg = currentOffers.find((o) =>
      o.title.includes("flæskesteg"),
    );
    expect(flaeskesteg).toMatchObject({
      chainName: "REMA 1000",
      totalPrice: 6.95,
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      imageUrl: "https://example.test/flaeskesteg.webp",
      isNonFood: false,
    });

    // Filtering out non-food offers
    const foodOnlyRes = await app.request("/api/offers?includeNonFood=false");
    const foodOnlyBody = (await foodOnlyRes.json()) as OffersResponse;
    expect(
      foodOnlyBody.groups
        .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
        .map((o) => o.title),
    ).toEqual(["REMA 1000 Dansk ovnklar flæskesteg"]);

    // Upcoming view contains mid-week Kærgården
    const upcomingRes = await app.request("/api/offers?window=upcoming");
    const upcomingBody = (await upcomingRes.json()) as OffersResponse;
    const upcomingOffers = upcomingBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    expect(upcomingOffers).toHaveLength(1);
    expect(upcomingOffers[0]).toMatchObject({
      title: "Kærgården",
      isUpcoming: true,
    });

    db.close();
  });

  it("re-syncs idempotently without duplicates and retains expired Offers indefinitely", async () => {
    let currentTime = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");

    let currentPrice = 15;
    let weekNumber = 49;

    const dataSource: CircularDataSource = {
      sourceName: "fake",
      async fetchCirculars(chainExternalIds) {
        if (!chainExternalIds.includes("rema-1000")) {
          return [];
        }
        if (weekNumber === 49) {
          return [
            {
              source: "fake",
              externalId: "rema-w49",
              chainExternalId: "rema-1000",
              label: "Uge 49",
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T11:00:00.000Z",
              isNonFood: false,
              offerCount: 1,
              rawSnapshot: { week: 49 },
            },
          ];
        }
        return [
          {
            source: "fake",
            externalId: "rema-w50",
            chainExternalId: "rema-1000",
            label: "Uge 50",
            validFrom: "2026-12-05T23:00:00.000Z",
            validTo: "2026-12-12T22:59:59.000Z",
            publishedAt: "2026-12-02T11:00:00.000Z",
            isNonFood: false,
            offerCount: 1,
            rawSnapshot: { week: 50 },
          },
        ];
      },
      async fetchOffers(circularExternalId) {
        if (circularExternalId === "rema-w49") {
          return [
            {
              source: "fake",
              externalId: "schulstad-1",
              circularExternalId: "rema-w49",
              chainExternalId: "rema-1000",
              title: "Schulstad Brød",
              description: "470-1080 g",
              totalPrice: currentPrice,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T11:00:00.000Z",
              circularPage: 9,
              rawQuantity: null,
              rawSnapshot: { price: currentPrice },
            },
          ];
        }
        return [
          {
            source: "fake",
            externalId: "lurpak-1",
            circularExternalId: "rema-w50",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør",
            description: "200 g",
            totalPrice: 14,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-12-05T23:00:00.000Z",
            validTo: "2026-12-12T22:59:59.000Z",
            publishedAt: "2026-12-02T11:00:00.000Z",
            circularPage: 2,
            rawQuantity: null,
            rawSnapshot: { price: 14 },
          },
        ];
      },
    };

    const app = createApp({
      db,
      dataSource,
      clock: () => currentTime,
    });

    // First sync
    await app.request("/api/sync", { method: "POST" });

    // Second sync with updated price on same offer (idempotent update, no duplicate)
    currentPrice = 12;
    await app.request("/api/sync", { method: "POST" });

    const afterResyncRes = await app.request("/api/offers?window=all");
    const afterResyncBody = (await afterResyncRes.json()) as OffersResponse;
    const afterResyncOffers = afterResyncBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    expect(afterResyncOffers).toHaveLength(1);
    expect(afterResyncOffers[0]).toMatchObject({
      title: "Schulstad Brød",
      totalPrice: 12,
    });

    // Advance clock into next week and sync new circular
    currentTime = new Date("2026-12-07T10:00:00.000Z");
    weekNumber = 50;
    await app.request("/api/sync", { method: "POST" });

    // Current view only shows week 50 offer
    const currentWeekRes = await app.request("/api/offers");
    const currentWeekBody = (await currentWeekRes.json()) as OffersResponse;
    expect(
      currentWeekBody.groups
        .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
        .map((o) => o.title),
    ).toEqual(["Lurpak Smør"]);

    // All-time view retains expired week 49 offer indefinitely
    const allTimeRes = await app.request("/api/offers?window=all");
    const allTimeBody = (await allTimeRes.json()) as OffersResponse;
    const allTimeOffers = allTimeBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    expect(allTimeOffers).toHaveLength(2);
    expect(
      allTimeOffers.find((o) => o.title === "Schulstad Brød")?.isExpired,
    ).toBe(true);
    expect(
      allTimeOffers.find((o) => o.title === "Lurpak Smør")?.isExpired,
    ).toBe(false);

    db.close();
  });

  it("isolates per-Chain sync failures and reports >12h staleness accurately via GET /api/sync/status", async () => {
    let currentTime = new Date("2026-11-30T08:00:00.000Z");
    const db = createDatabase(":memory:");

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [
          {
            source: "fake",
            externalId: "rema-w49",
            chainExternalId: "rema-1000",
            label: "Uge 49",
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T11:00:00.000Z",
            isNonFood: false,
            offerCount: 1,
            rawSnapshot: { id: "rema-w49" },
          },
        ],
      },
      {
        "rema-w49": [
          {
            source: "fake",
            externalId: "offer-rema-1",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Arla Letmælk",
            description: "1 liter",
            totalPrice: 10,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T11:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "offer-rema-1" },
          },
        ],
      },
      {
        "netto": "Tjek 503 Service Unavailable for Netto",
      },
    );

    const app = createApp({
      db,
      dataSource,
      clock: () => currentTime,
    });

    // Before first sync: stale = true
    const initialStatusRes = await app.request("/api/sync/status");
    expect(initialStatusRes.status).toBe(200);
    const initialStatus = (await initialStatusRes.json()) as {
      isStale: boolean;
      lastSuccessfulSyncAt: string | null;
      staleThresholdHours: number;
      chains: Array<{ chainId: string; lastStatus: string }>;
    };
    expect(initialStatus.isStale).toBe(true);
    expect(initialStatus.lastSuccessfulSyncAt).toBeNull();
    expect(initialStatus.staleThresholdHours).toBe(12);
    expect(initialStatus.chains.every((c) => c.lastStatus === "never")).toBe(
      true,
    );

    // Sync with Netto failing -> REMA 1000 still succeeds
    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as {
      status: string;
      totalOffersIngested: number;
      chains: Array<{
        chainId: string;
        status: string;
        errorMessage: string | null;
      }>;
    };
    expect(syncBody.status).toBe("partial_failure");
    expect(syncBody.totalOffersIngested).toBe(1);
    expect(
      syncBody.chains.find((c) => c.chainId === "netto"),
    ).toMatchObject({
      status: "error",
      errorMessage: "Tjek 503 Service Unavailable for Netto",
    });
    expect(
      syncBody.chains.find((c) => c.chainId === "rema-1000")?.status,
    ).toBe("success");

    // REMA offer is persisted despite Netto error
    const offersRes = await app.request("/api/offers");
    const offersBody = (await offersRes.json()) as OffersResponse;
    expect(
      offersBody.groups
        .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
        .map((o) => o.title),
    ).toEqual(["Arla Letmælk"]);

    // Status right after sync: fresh (not stale) and surfaces Netto error
    const freshStatusRes = await app.request("/api/sync/status");
    const freshStatus = (await freshStatusRes.json()) as {
      isStale: boolean;
      lastSuccessfulSyncAt: string | null;
      chains: Array<{
        chainId: string;
        lastStatus: string;
        lastError: string | null;
        lastSyncAt: string | null;
      }>;
    };
    expect(freshStatus.isStale).toBe(false);
    expect(freshStatus.lastSuccessfulSyncAt).toBe("2026-11-30T08:00:00.000Z");
    expect(
      freshStatus.chains.find((c) => c.chainId === "netto"),
    ).toMatchObject({
      lastStatus: "error",
      lastError: "Tjek 503 Service Unavailable for Netto",
    });

    // Advance 11h 59m -> still not stale
    currentTime = new Date("2026-11-30T19:59:00.000Z");
    const stillFresh = (await (
      await app.request("/api/sync/status")
    ).json()) as { isStale: boolean };
    expect(stillFresh.isStale).toBe(false);

    // Advance past 12h (12h 01m) -> stale!
    currentTime = new Date("2026-11-30T20:01:00.000Z");
    const staleNow = (await (await app.request("/api/sync/status")).json()) as {
      isStale: boolean;
    };
    expect(staleNow.isStale).toBe(true);

    db.close();
  });

  it("wires CLI sync identically to POST /api/sync so Alias Rules and Watch evaluation both execute", async () => {
    const now = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");

    const circularsByChain: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        {
          source: "fake",
          externalId: "rema-w49",
          chainExternalId: "rema-1000",
          label: "Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          isNonFood: false,
          offerCount: 1,
          rawSnapshot: { id: "rema-w49" },
        },
      ],
    };

    const offersByCircular: Record<string, ExternalOffer[]> = {
      "rema-w49": [
        {
          source: "fake",
          externalId: "rema-mystery-1",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Gårdens Specialitet",
          description: "250 g",
          totalPrice: 20,
          prePrice: null,
          currency: "DKK",
          imageUrl: null,
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          circularPage: 1,
          rawQuantity: null,
          rawSnapshot: { id: "rema-mystery-1" },
        },
      ],
    };

    const dataSource = createFakeDataSource(circularsByChain, offersByCircular);
    const app = createApp({ db, dataSource, clock: () => now });

    // Seed initial product, then create a persisted Category Alias Rule + Category Watch
    await app.request("/api/sync", { method: "POST" });
    const initialOffers = (await (
      await app.request("/api/offers?window=current")
    ).json()) as { groups: Array<{ productId: string }> };
    const mysteryProductId = initialOffers.groups[0]!.productId;

    const aliasRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        productId: mysteryProductId,
        targetCategoryId: "ost",
      }),
    });
    expect(aliasRes.status).toBe(201);

    const watchRes = await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Alle oste",
        targetType: "category",
        targetCategoryId: "ost",
        conditionType: "any",
      }),
    });
    expect(watchRes.status).toBe(201);

    // Publish a new offer with a different pack size in a new circular and run CLI sync
    circularsByChain["rema-1000"] = [
      {
        source: "fake",
        externalId: "rema-w50",
        chainExternalId: "rema-1000",
        label: "Uge 50",
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        isNonFood: false,
        offerCount: 1,
        rawSnapshot: { id: "rema-w50" },
      },
    ];
    offersByCircular["rema-w50"] = [
      {
        source: "fake",
        externalId: "rema-mystery-2",
        circularExternalId: "rema-w50",
        chainExternalId: "rema-1000",
        title: "Gårdens Specialitet 300 g",
        description: "300 g",
        totalPrice: 22,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        publishedAt: "2026-11-25T10:00:00.000Z",
        circularPage: 1,
        rawQuantity: null,
        rawSnapshot: { id: "rema-mystery-2" },
      },
    ];

    const cliResult = await runCliSync({
      db,
      dataSource,
      clock: () => now,
      silent: true,
    });
    expect(cliResult.trigger).toBe("cli");
    expect(cliResult.status).toBe("completed");

    // Alias Rule kept Category = "ost" AND WatchEvaluator created a Watch Match for the new offer!
    const ostOffers = (await (
      await app.request("/api/offers?window=current&categoryId=ost")
    ).json()) as OffersResponse;
    expect(
      ostOffers.groups
        .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
        .some(
          (o) => o.externalId === "rema-mystery-2" && o.categoryId === "ost",
        ),
    ).toBe(true);

    const matchesBody = (await (
      await app.request("/api/watch-matches")
    ).json()) as { matches: Array<{ offer: { title: string } }> };
    expect(
      matchesBody.matches.some((m) =>
        m.offer.title.includes("Gårdens Specialitet 300 g"),
      ),
    ).toBe(true);

    db.close();
  });

  it("derives offer isNonFood from resolved categoryId in mixed circulars and filters via includeNonFood (#12)", async () => {
    const db = createDatabase(":memory:");
    const now = new Date("2026-11-30T10:00:00.000Z");
    const app = createApp({
      db,
      clock: () => now,
      dataSource: createFakeDataSource(
        {
          lidl: [
            {
              source: "fake",
              externalId: "lidl-w50",
              chainExternalId: "lidl",
              label: "Lidl avis (uge 50)",
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T10:00:00.000Z",
              isNonFood: false,
              offerCount: 3,
              rawSnapshot: { id: "lidl-w50" },
            },
          ],
        },
        {
          "lidl-w50": [
            {
              source: "fake",
              externalId: "lidl-parkside",
              circularExternalId: "lidl-w50",
              chainExternalId: "lidl",
              title: "PARKSIDE Våd- og tørsuger",
              description: null,
              totalPrice: 349,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T10:00:00.000Z",
              circularPage: 1,
              rawQuantity: null,
              rawSnapshot: { id: "lidl-parkside" },
            },
            {
              source: "fake",
              externalId: "lidl-lampe",
              circularExternalId: "lidl-w50",
              chainExternalId: "lidl",
              title: "Lampe kålpølse",
              description: "400 g",
              totalPrice: 30,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T10:00:00.000Z",
              circularPage: 2,
              rawQuantity: null,
              rawSnapshot: { id: "lidl-lampe" },
            },
            {
              source: "fake",
              externalId: "lidl-ariel",
              circularExternalId: "lidl-w50",
              chainExternalId: "lidl",
              title: "Ariel Vaskemiddel",
              description: "1000 ml",
              totalPrice: 45,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T10:00:00.000Z",
              circularPage: 3,
              rawQuantity: null,
              rawSnapshot: { id: "lidl-ariel" },
            },
          ],
        },
      ),
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);

    const foodOnlyBody = (await (
      await app.request("/api/offers?window=current&includeNonFood=false")
    ).json()) as OffersResponse;
    const foodOnlyOffers = foodOnlyBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    expect(foodOnlyOffers.map((o) => o.externalId)).not.toContain(
      "lidl-parkside",
    );
    expect(foodOnlyOffers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          externalId: "lidl-lampe",
          isNonFood: false,
        }),
        expect.objectContaining({
          externalId: "lidl-ariel",
          categoryId: "husholdning",
          isNonFood: false,
        }),
      ]),
    );

    const withNonFoodBody = (await (
      await app.request("/api/offers?window=current&includeNonFood=true")
    ).json()) as OffersResponse;
    const withNonFoodOffers = withNonFoodBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    expect(withNonFoodOffers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          externalId: "lidl-parkside",
          categoryId: "nonfood-og-diverse",
          isNonFood: true,
        }),
      ]),
    );

    db.close();
  });

  it("resolves latest non-null standardUnit per Product in GET /api/products and preserves raw_snapshot on ingestion (#24)", async () => {
    const db = createDatabase(":memory:");
    const now = new Date("2026-11-30T10:00:00.000Z");

    const app = createApp({
      db,
      clock: () => now,
      dataSource: createFakeDataSource(
        {
          "rema-1000": [
            {
              source: "fake",
              externalId: "rema-w48",
              chainExternalId: "rema-1000",
              label: "Uge 48",
              validFrom: "2026-11-14T23:00:00.000Z",
              validTo: "2026-11-21T22:59:59.000Z",
              publishedAt: "2026-11-11T10:00:00.000Z",
              isNonFood: false,
              offerCount: 1,
              rawSnapshot: { id: "rema-w48", payload: "raw-circular-48" },
            },
            {
              source: "fake",
              externalId: "rema-w49",
              chainExternalId: "rema-1000",
              label: "Uge 49",
              validFrom: "2026-11-21T23:00:00.000Z",
              validTo: "2026-11-28T22:59:59.000Z",
              publishedAt: "2026-11-18T10:00:00.000Z",
              isNonFood: false,
              offerCount: 1,
              rawSnapshot: { id: "rema-w49", payload: "raw-circular-49" },
            },
            {
              source: "fake",
              externalId: "rema-w50",
              chainExternalId: "rema-1000",
              label: "Uge 50",
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T10:00:00.000Z",
              isNonFood: false,
              offerCount: 2,
              rawSnapshot: { id: "rema-w50", payload: "raw-circular-50" },
            },
          ],
        },
        {
          "rema-w48": [
            {
              source: "fake",
              externalId: "eggs-w48-stk",
              circularExternalId: "rema-w48",
              chainExternalId: "rema-1000",
              title: "Danæg Skrabeæg",
              description: "10 stk",
              totalPrice: 20,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-14T23:00:00.000Z",
              validTo: "2026-11-21T22:59:59.000Z",
              publishedAt: "2026-11-11T10:00:00.000Z",
              circularPage: 1,
              rawQuantity: null,
              rawSnapshot: { id: "eggs-w48-stk", payload: "raw-offer-48" },
            },
          ],
          "rema-w49": [
            {
              source: "fake",
              externalId: "eggs-w49-kg",
              circularExternalId: "rema-w49",
              chainExternalId: "rema-1000",
              title: "Danæg Skrabeæg",
              description: "600 g",
              totalPrice: 24,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-21T23:00:00.000Z",
              validTo: "2026-11-28T22:59:59.000Z",
              publishedAt: "2026-11-18T10:00:00.000Z",
              circularPage: 1,
              rawQuantity: null,
              rawSnapshot: { id: "eggs-w49-kg", payload: "raw-offer-49" },
            },
          ],
          "rema-w50": [
            {
              source: "fake",
              externalId: "eggs-w50-null",
              circularExternalId: "rema-w50",
              chainExternalId: "rema-1000",
              title: "Danæg Skrabeæg",
              description: null,
              totalPrice: 22,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T10:00:00.000Z",
              circularPage: 1,
              rawQuantity: null,
              rawSnapshot: { id: "eggs-w50-null", payload: "raw-offer-50" },
            },
            {
              source: "fake",
              externalId: "mystery-null-unit",
              circularExternalId: "rema-w50",
              chainExternalId: "rema-1000",
              title: "Mysteriepose",
              description: null,
              totalPrice: 15,
              prePrice: null,
              currency: "DKK",
              imageUrl: null,
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
              publishedAt: "2026-11-25T10:00:00.000Z",
              circularPage: 2,
              rawQuantity: null,
              rawSnapshot: { id: "mystery-null-unit", payload: "raw-mystery" },
            },
          ],
        },
      ),
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);

    // Circular ingestion continues storing raw_snapshot in SQLite
    const circularSnapshots = db.sqlite
      .prepare("SELECT raw_snapshot FROM circulars")
      .all() as Array<{ raw_snapshot: string }>;
    expect(circularSnapshots).toHaveLength(3);
    expect(
      circularSnapshots.every((r) => r.raw_snapshot.includes("raw-circular-")),
    ).toBe(true);

    const offerSnapshots = db.sqlite
      .prepare("SELECT raw_snapshot FROM offers")
      .all() as Array<{ raw_snapshot: string }>;
    expect(offerSnapshots).toHaveLength(4);
    expect(
      offerSnapshots.some((r) => r.raw_snapshot.includes("raw-offer-49")),
    ).toBe(true);

    const productsRes = await app.request("/api/products");
    expect(productsRes.status).toBe(200);
    const productsBody = (await productsRes.json()) as {
      products: Array<{
        id: string;
        name: string;
        categoryName: string;
        standardUnit: string | null;
      }>;
    };

    expect(productsBody.products).toHaveLength(2);
    expect(productsBody.products.map((p) => p.name)).toEqual([
      "Danæg Skrabeæg",
      "Mysteriepose",
    ]);
    // Latest non-null unit is "kg" from W49 (ignoring older "stk" in W48 and newer null in W50)
    expect(productsBody.products[0]).toMatchObject({
      name: "Danæg Skrabeæg",
      standardUnit: "kg",
    });
    expect(productsBody.products[1]).toMatchObject({
      name: "Mysteriepose",
      standardUnit: null,
    });

    db.close();
  });
});
