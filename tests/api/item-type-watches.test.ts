import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  CreateWatchRequest,
  ItemTypesResponse,
  WatchDto,
  WatchesResponse,
  WatchMatchesResponse,
} from "../../src/shared/types.js";

const WINDOW = {
  validFrom: "2026-11-28T23:00:00.000Z",
  validTo: "2026-12-05T22:59:59.000Z",
  publishedAt: "2026-11-25T10:00:00.000Z",
};

function circular(chainExternalId: string): ExternalCircular {
  return {
    source: "fake",
    externalId: `${chainExternalId}-w49`,
    chainExternalId,
    label: "Uge 49",
    ...WINDOW,
    isNonFood: false,
    offerCount: 1,
    rawSnapshot: {},
  };
}

function offer(
  chainExternalId: string,
  externalId: string,
  title: string,
  description: string,
  totalPrice: number,
): ExternalOffer {
  return {
    source: "fake",
    externalId,
    circularExternalId: `${chainExternalId}-w49`,
    chainExternalId,
    title,
    description,
    totalPrice,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    ...WINDOW,
    circularPage: 1,
    rawQuantity: null,
    rawSnapshot: { id: externalId },
  };
}

const OFFERS: Record<string, ExternalOffer[]> = {
  netto: [offer("netto", "n-appelsiner", "Appelsiner", "1 kg", 10)],
  "365discount": [
    offer("365discount", "c-appelsiner", "Coop appelsiner", "2 kg", 20),
  ],
  lidl: [offer("lidl", "l-appelsiner", "Appelsiner", "1 kg", 25)],
  "rema-1000": [
    offer("rema-1000", "r-frugt", "Bananer eller appelsiner", "1 kg", 12),
    offer("rema-1000", "r-clementiner", "Clementiner", "1 kg", 8),
  ],
};

function createFixture() {
  const db = createDatabase(":memory:");
  const dataSource: CircularDataSource = {
    sourceName: "fake",
    async fetchCirculars(chainExternalIds: string[]) {
      return chainExternalIds.filter((id) => OFFERS[id]).map(circular);
    },
    async fetchOffers(circularExternalId: string) {
      return OFFERS[circularExternalId.replace(/-w49$/, "")] ?? [];
    },
  };
  const app = createApp({
    db,
    dataSource,
    clock: () => new Date("2026-11-30T10:00:00.000Z"),
  });
  return { app, db };
}

type App = ReturnType<typeof createApp>;

async function createWatch(
  app: App,
  request: CreateWatchRequest,
): Promise<Response> {
  return app.request("/api/watches", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  });
}

async function sync(app: App) {
  expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);
}

async function matchedOfferIds(app: App, watchId: number): Promise<string[]> {
  const res = await app.request(`/api/watch-matches?watchId=${watchId}`);
  const body = (await res.json()) as WatchMatchesResponse;
  return body.matches.map((m) => m.offerId).sort();
}

describe("Watch on an Item Type (ADR-0011, #127)", () => {
  it("matches Offers of every Brand with that Item Type under a max Unit Price", async () => {
    const { app } = createFixture();
    const res = await createWatch(app, {
      targetType: "item_type",
      targetItemTypeId: "appelsiner",
      conditionType: "max_unit_price",
      thresholdValue: 15,
      thresholdUnit: "kg",
    });
    expect(res.status).toBe(201);
    const watch = (await res.json()) as WatchDto;
    expect(watch).toMatchObject({
      name: "Appelsiner",
      targetType: "item_type",
      targetItemTypeId: "appelsiner",
      targetItemTypeName: "Appelsiner",
    });

    await sync(app);

    const ids = await matchedOfferIds(app, watch.id);
    expect(ids.some((id) => id.includes("n-appelsiner"))).toBe(true);
    expect(ids.some((id) => id.includes("c-appelsiner"))).toBe(true);
    expect(ids.some((id) => id.includes("l-appelsiner"))).toBe(false);
    expect(ids.some((id) => id.includes("r-clementiner"))).toBe(false);
  });

  it("matches an Alternative Offer when one of its Products has the Item Type", async () => {
    const { app } = createFixture();
    const watch = (await (
      await createWatch(app, {
        targetType: "item_type",
        targetItemTypeId: "appelsiner",
        conditionType: "any",
        chainIds: ["rema-1000"],
      })
    ).json()) as WatchDto;

    await sync(app);

    const ids = await matchedOfferIds(app, watch.id);
    expect(ids).toHaveLength(1);
    expect(ids[0]).toContain("r-frugt");
  });

  it("limits matches to the Watch's Chains", async () => {
    const { app } = createFixture();
    const watch = (await (
      await createWatch(app, {
        targetType: "item_type",
        targetItemTypeId: "appelsiner",
        conditionType: "any",
        chainIds: ["netto", "lidl"],
      })
    ).json()) as WatchDto;

    await sync(app);

    const ids = await matchedOfferIds(app, watch.id);
    expect(ids).toHaveLength(2);
    expect(ids.some((id) => id.includes("n-appelsiner"))).toBe(true);
    expect(ids.some((id) => id.includes("l-appelsiner"))).toBe(true);
  });

  it("rejects an unknown Item Type", async () => {
    const { app } = createFixture();
    const res = await createWatch(app, {
      targetType: "item_type",
      targetItemTypeId: "findes-ikke",
      conditionType: "any",
    });
    expect(res.status).toBe(404);
  });

  it("names the Item Type on its Watch Matches, even when the Watch is renamed", async () => {
    const { app } = createFixture();
    const watch = (await (
      await createWatch(app, {
        name: "Billige appelsiner",
        targetType: "item_type",
        targetItemTypeId: "appelsiner",
        conditionType: "any",
        chainIds: ["netto"],
      })
    ).json()) as WatchDto;

    await sync(app);

    const res = await app.request(`/api/watch-matches?watchId=${watch.id}`);
    const body = (await res.json()) as WatchMatchesResponse;
    expect(body.matches).toHaveLength(1);
    expect(body.matches[0]).toMatchObject({
      watchName: "Billige appelsiner",
      watchTargetType: "item_type",
      watchItemTypeName: "Appelsiner",
    });
  });

  it("keeps a Watch whose Item Type is no longer in the list, and it matches nothing", async () => {
    const { app, db } = createFixture();
    // An Item Type taken out of the code list keeps its row, but no Product
    // gets it any more.
    db.sqlite.exec(
      "INSERT INTO item_types (id, name, category_id, sort_order, created_at) VALUES ('udgaaet', 'Udgået', 'frugt-og-groent', 999, '2026-11-01T00:00:00.000Z')",
    );
    const watch = (await (
      await createWatch(app, {
        targetType: "item_type",
        targetItemTypeId: "udgaaet",
        conditionType: "any",
      })
    ).json()) as WatchDto;

    await sync(app);

    const watches = (await (
      await app.request("/api/watches")
    ).json()) as WatchesResponse;
    expect(watches.watches.map((w) => w.id)).toContain(watch.id);
    expect(await matchedOfferIds(app, watch.id)).toEqual([]);
  });

  it("lists the Item Types to pick from in list order", async () => {
    const { app } = createFixture();
    const res = await app.request("/api/item-types");
    expect(res.status).toBe(200);
    const body = (await res.json()) as ItemTypesResponse;
    expect(body.itemTypes[0]).toEqual({
      id: "flaeskesteg",
      name: "Flæskesteg",
      categoryId: "koed-og-fjerkrae",
      sortOrder: 1,
    });
    expect(body.itemTypes.map((t) => t.name)).toContain("Appelsiner");
  });
});
