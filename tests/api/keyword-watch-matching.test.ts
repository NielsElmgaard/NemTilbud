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
  OffersResponse,
  WatchDto,
  WatchMatchesResponse,
} from "../../src/shared/types.js";

const WINDOW = {
  validFrom: "2026-11-28T23:00:00.000Z",
  validTo: "2026-12-05T22:59:59.000Z",
  publishedAt: "2026-11-25T10:00:00.000Z",
};

const NOW = new Date("2026-11-30T10:00:00.000Z");

function makeCircular(
  chainExternalId: string,
  offerCount: number,
): ExternalCircular {
  return {
    source: "fake",
    externalId: `${chainExternalId}-w49`,
    chainExternalId,
    label: "Uge 49",
    ...WINDOW,
    isNonFood: false,
    offerCount,
    rawSnapshot: {},
  };
}

function makeOffer(
  chainExternalId: string,
  externalId: string,
  title: string,
  options: {
    description?: string | null;
    totalPrice?: number;
  } = {},
): ExternalOffer {
  return {
    source: "fake",
    externalId,
    circularExternalId: `${chainExternalId}-w49`,
    chainExternalId,
    title,
    description: options.description ?? null,
    totalPrice: options.totalPrice ?? 25,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    ...WINDOW,
    circularPage: 1,
    rawQuantity: null,
    rawSnapshot: { id: externalId },
  };
}

function createFixture(offersByChain: Record<string, ExternalOffer[]>) {
  const db = createDatabase(":memory:");
  const dataSource: CircularDataSource = {
    sourceName: "fake",
    async fetchCirculars(chainExternalIds: string[]) {
      return chainExternalIds
        .filter((id) => (offersByChain[id]?.length ?? 0) > 0)
        .map((id) => makeCircular(id, offersByChain[id]!.length));
    },
    async fetchOffers(circularExternalId: string) {
      const chainId = circularExternalId.replace(/-w49$/, "");
      return offersByChain[chainId] ?? [];
    },
  };
  const app = createApp({ db, dataSource, clock: () => NOW });
  return { app, db };
}

type App = ReturnType<typeof createApp>;

async function createKeywordWatch(
  app: App,
  targetQuery: string,
  extra: Partial<CreateWatchRequest> = {},
): Promise<WatchDto> {
  const res = await app.request("/api/watches", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      targetType: "keyword",
      targetQuery,
      conditionType: "any",
      ...extra,
    }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as WatchDto;
}

async function sync(app: App) {
  expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);
}

async function matchedOfferTitles(app: App, watchId: number): Promise<string[]> {
  const res = await app.request(`/api/watch-matches?watchId=${watchId}`);
  expect(res.status).toBe(200);
  const body = (await res.json()) as WatchMatchesResponse;
  return body.matches
    .map((m) => m.offer.title)
    .sort((a, b) => a.localeCompare(b, "da-DK"));
}

describe("Keyword Watch Danish-aware token matching (#182)", () => {
  it("matches whole words and word-start prefixes while excluding mid-word and short word-end noise", async () => {
    const { app, db } = createFixture({
      netto: [
        makeOffer("netto", "duck-1", "Hel and", {
          description: "Frost, ca. 3 kg",
        }),
        makeOffer("netto", "duck-2", "Andebryst", {
          description: "Fersk dansk andebryst",
        }),
        makeOffer("netto", "oranges", "Store Appelsiner", {
          description: "Udenlandske appelsiner i net",
        }),
        makeOffer("netto", "pork", "Frilandsgris koteletter"),
        makeOffer("netto", "soda", "Sodavand"),
        makeOffer("netto", "sparkling", "Danskvand"),
        makeOffer("netto", "eggs-1", "Friske æg", {
          description: "10 stk",
        }),
        makeOffer("netto", "eggs-2", "Skrabeæg 10 stk", {
          description: "10 stk",
        }),
        makeOffer("netto", "coldcut", "Pålæg"),
      ],
    });

    const duckWatch = await createKeywordWatch(app, "and");
    const eggWatch = await createKeywordWatch(app, "æg");

    await sync(app);

    expect(await matchedOfferTitles(app, duckWatch.id)).toEqual([
      "Andebryst",
      "Hel and",
    ]);
    expect(await matchedOfferTitles(app, eggWatch.id)).toEqual([
      "Friske æg",
      "Skrabeæg 10 stk",
    ]);

    db.close();
  });

  it("resolves Category name from the linked Product when the Offer itself has no category_id", async () => {
    const db = createDatabase(":memory:");
    let circularVersion = 1;
    const dataSource: CircularDataSource = {
      sourceName: "fake",
      async fetchCirculars(chainExternalIds: string[]) {
        if (!chainExternalIds.includes("netto")) {
          return [];
        }
        return [
          {
            source: "fake",
            externalId: `netto-w49-v${circularVersion}`,
            chainExternalId: "netto",
            label: "Uge 49",
            ...WINDOW,
            publishedAt:
              circularVersion === 1
                ? "2026-11-25T10:00:00.000Z"
                : "2026-11-26T10:00:00.000Z",
            isNonFood: false,
            offerCount: 1,
            rawSnapshot: {},
          },
        ];
      },
      async fetchOffers(circularExternalId: string) {
        return [
          {
            ...makeOffer("netto", `eggs-fallback-v${circularVersion}`, "Skrabeæg 10 stk", {
              description: "10 stk",
            }),
            circularExternalId,
            publishedAt:
              circularVersion === 1
                ? "2026-11-25T10:00:00.000Z"
                : "2026-11-26T10:00:00.000Z",
          },
        ];
      },
    };
    const app = createApp({ db, dataSource, clock: () => NOW });

    // Initial sync ingests the Offer and links it to a Product in Category "Skrabeæg & æg"
    await sync(app);

    // Simulate a stored Offer row whose own category_id is null while its linked Product carries the Category
    db.sqlite.exec("UPDATE offers SET category_id = NULL");

    const eggWatch = await createKeywordWatch(app, "æg");
    // Republished Circular deduplicates onto the stored Offer (preserving its null category_id)
    circularVersion = 2;
    await sync(app);

    expect(await matchedOfferTitles(app, eggWatch.id)).toEqual([
      "Skrabeæg 10 stk",
    ]);

    db.close();
  });

  it("matches Danish compound word-ends (>= 4 chars) on primary fields only and supports word-start description terms", async () => {
    const { app, db } = createFixture({
      netto: [
        makeOffer("netto", "milk-1", "Arla Sødmælk", {
          description: "1 liter",
        }),
        makeOffer("netto", "coffee-1", "Starbucks Iskaffe", {
          description: "220 ml",
        }),
        makeOffer("netto", "roast-1", "Flæskesteg", {
          description: "Med svær",
        }),
        makeOffer("netto", "oats-1", "Havregryn", {
          description: "Serveres med kold sødmælk eller iskaffe",
        }),
        makeOffer("netto", "butter-1", "Lurpak Smør", {
          description: "200 g",
        }),
        makeOffer("netto", "pasta-1", "Barilla Pasta", {
          description: "Laktosefri og økologisk fra Italien",
        }),
      ],
    });

    const milkWatch = await createKeywordWatch(app, "mælk");
    const coffeeWatch = await createKeywordWatch(app, "kaffe");
    const roastWatch = await createKeywordWatch(app, "steg");
    const contextSuffixWatch = await createKeywordWatch(app, "produkter");
    const lactoseFreeWatch = await createKeywordWatch(app, "laktosefri");
    const lactosePrefixWatch = await createKeywordWatch(app, "lakt");
    const organicWatch = await createKeywordWatch(app, "økologisk");
    const organicPrefixWatch = await createKeywordWatch(app, "øko");

    await sync(app);

    // Primary compound word-ends match; description compounds ("sødmælk", "iskaffe" on Havregryn) do not
    expect(await matchedOfferTitles(app, milkWatch.id)).toEqual([
      "Arla Sødmælk",
    ]);
    expect(await matchedOfferTitles(app, coffeeWatch.id)).toEqual([
      "Starbucks Iskaffe",
    ]);
    expect(await matchedOfferTitles(app, roastWatch.id)).toEqual([
      "Flæskesteg",
    ]);

    // Context field ("Smør & blandingsprodukter") does not compound word-end match
    expect(await matchedOfferTitles(app, contextSuffixWatch.id)).toEqual([]);

    // Description whole-word and word-start matches still trigger keyword Watches
    expect(await matchedOfferTitles(app, lactoseFreeWatch.id)).toEqual([
      "Barilla Pasta",
    ]);
    expect(await matchedOfferTitles(app, lactosePrefixWatch.id)).toEqual([
      "Barilla Pasta",
    ]);
    expect(await matchedOfferTitles(app, organicWatch.id)).toEqual([
      "Barilla Pasta",
    ]);
    expect(await matchedOfferTitles(app, organicPrefixWatch.id)).toEqual([
      "Barilla Pasta",
    ]);

    db.close();
  });

  it("matches Item Type names (ADR-0011), Brands, and Categories while excluding Chain names", async () => {
    const { app, db } = createFixture({
      netto: [
        makeOffer("netto", "red-cabbage", "Løgismose rødkål", {
          description: "500 g",
        }),
        makeOffer("netto", "roast", "Ribbensteg fra slagteren", {
          description: "1 kg",
        }),
        makeOffer("netto", "apples", "Danske æbler", {
          description: "Pose med 1 kg",
        }),
      ],
      "rema-1000": [
        makeOffer("rema-1000", "butter", "Lurpak Smør", {
          description: "200 g",
        }),
      ],
    });

    // Initial sync to create Products so we can assign an explicit Item Type via API
    await sync(app);

    const offersBody = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;
    const roastProductId = offersBody.groups.find(
      (g) => g.bestOffer.title === "Ribbensteg fra slagteren",
    )?.bestOffer.products[0]?.id;
    expect(roastProductId).toBeTruthy();

    expect(
      (
        await app.request("/api/alias-rules/item-type", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            productId: roastProductId,
            itemTypeId: "flaeskesteg",
          }),
        })
      ).status,
    ).toBe(201);

    const glassWatch = await createKeywordWatch(app, "glas");
    const roastItemTypeWatch = await createKeywordWatch(app, "flæskesteg");
    const brandWatch = await createKeywordWatch(app, "lurpak");
    const categoryWatch = await createKeywordWatch(app, "Frugt & grønt");
    const nettoChainWatch = await createKeywordWatch(app, "Netto");
    const remaChainWatch = await createKeywordWatch(app, "REMA");

    await sync(app);

    // Built-in Item Type ("Rødkål på glas") and assigned Item Type ("Flæskesteg") both match
    expect(await matchedOfferTitles(app, glassWatch.id)).toEqual([
      "Løgismose rødkål",
    ]);
    expect(await matchedOfferTitles(app, roastItemTypeWatch.id)).toEqual([
      "Ribbensteg fra slagteren",
    ]);

    // Brand and Category (with punctuation) match
    expect(await matchedOfferTitles(app, brandWatch.id)).toEqual([
      "Lurpak Smør",
    ]);
    expect(await matchedOfferTitles(app, categoryWatch.id)).toEqual([
      "Danske æbler",
      "Løgismose rødkål",
    ]);

    // Chain names are excluded from keyword Watches (Watches filter Chains separately)
    expect(await matchedOfferTitles(app, nettoChainWatch.id)).toEqual([]);
    expect(await matchedOfferTitles(app, remaChainWatch.id)).toEqual([]);

    db.close();
  });

  it("enforces multi-word AND logic across fields and evaluates Alternative Offers per linked Product (ADR-0010)", async () => {
    const { app, db } = createFixture({
      netto: [
        makeOffer("netto", "arla-lactosefree", "Arla Letmælk", {
          description: "Laktosefri 1 liter",
        }),
        makeOffer("netto", "arla-regular", "Arla Sødmælk", {
          description: "1 liter",
        }),
        makeOffer("netto", "other-lactosefree", "Naturli Havredrik", {
          description: "Laktosefri plantebaseret drik",
        }),
        makeOffer("netto", "alt-soda", "Coca-Cola eller Fanta", {
          description: "1,5 l",
        }),
        makeOffer("netto", "alt-salmon", "Gravad eller røget laks", {
          description: "150 g",
        }),
      ],
    });

    await sync(app);

    const offersBody = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;
    const salmonOffer = offersBody.groups
      .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
      .find((o) => o.title === "Gravad eller røget laks");
    expect(salmonOffer?.products).toHaveLength(2);
    const [firstProduct, secondProduct] = salmonOffer!.products;

    expect(
      (
        await app.request("/api/alias-rules/item-type", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            productId: firstProduct!.id,
            itemTypeId: "appelsiner",
          }),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await app.request("/api/alias-rules/item-type", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            productId: secondProduct!.id,
            itemTypeId: "skrabeaeg",
          }),
        })
      ).status,
    ).toBe(201);

    const andQueryWatch = await createKeywordWatch(app, "arla laktosefri");
    const fantaWatch = await createKeywordWatch(app, "fanta");
    const colaWatch = await createKeywordWatch(app, "Coca-Cola");
    const altItemTypeWatchA = await createKeywordWatch(app, "laks appelsiner");
    const altItemTypeWatchB = await createKeywordWatch(app, "laks skrabeæg");
    const splitAcrossProductsWatch = await createKeywordWatch(
      app,
      "appelsiner skrabeæg",
    );

    await sync(app);

    expect(await matchedOfferTitles(app, andQueryWatch.id)).toEqual([
      "Arla Letmælk",
    ]);
    expect(await matchedOfferTitles(app, fantaWatch.id)).toEqual([
      "Coca-Cola eller Fanta",
    ]);
    expect(await matchedOfferTitles(app, colaWatch.id)).toEqual([
      "Coca-Cola eller Fanta",
    ]);
    expect(await matchedOfferTitles(app, altItemTypeWatchA.id)).toEqual([
      "Gravad eller røget laks",
    ]);
    expect(await matchedOfferTitles(app, altItemTypeWatchB.id)).toEqual([
      "Gravad eller røget laks",
    ]);
    // Tokens that only exist on two different linked Products must NOT combine to match
    expect(await matchedOfferTitles(app, splitAcrossProductsWatch.id)).toEqual(
      [],
    );

    db.close();
  });

  it("normalizes foreign diacritics while keeping Danish æ, ø, and å distinct, and ignores punctuation-only queries", async () => {
    const { app, db } = createFixture({
      netto: [
        makeOffer("netto", "creme", "Crème fraîche 18%", {
          description: "200 g",
        }),
        makeOffer("netto", "rose", "Rosévin fra Provence", {
          description: "75 cl",
        }),
        makeOffer("netto", "angla", "Änglamark havregryn", {
          description: "1 kg",
        }),
        makeOffer("netto", "cabbage", "Spidskål", {
          description: "Frisk dansk kål",
        }),
        makeOffer("netto", "beer", "Tuborg Øl", {
          description: "6 x 33 cl",
        }),
        makeOffer("netto", "eggs", "Friske æg", {
          description: "10 stk",
        }),
      ],
    });

    const cremeWatch = await createKeywordWatch(app, "creme");
    const roseWatch = await createKeywordWatch(app, "rose");
    const anglaWatch = await createKeywordWatch(app, "anglamark");
    const kaalWatch = await createKeywordWatch(app, "kål");
    const kalWatch = await createKeywordWatch(app, "kal");
    const oelWatch = await createKeywordWatch(app, "øl");
    const olWatch = await createKeywordWatch(app, "ol");
    const aegWatch = await createKeywordWatch(app, "æg");
    const agWatch = await createKeywordWatch(app, "ag");
    const punctuationWatch = await createKeywordWatch(app, "---");

    await sync(app);

    expect(await matchedOfferTitles(app, cremeWatch.id)).toEqual([
      "Crème fraîche 18%",
    ]);
    expect(await matchedOfferTitles(app, roseWatch.id)).toEqual([
      "Rosévin fra Provence",
    ]);
    expect(await matchedOfferTitles(app, anglaWatch.id)).toEqual([
      "Änglamark havregryn",
    ]);

    expect(await matchedOfferTitles(app, kaalWatch.id)).toEqual(["Spidskål"]);
    expect(await matchedOfferTitles(app, kalWatch.id)).toEqual([]);
    // Both "Tuborg Øl" (title) and "Rosévin fra Provence" (Category "Øl, vin & spiritus") match "øl"
    expect(await matchedOfferTitles(app, oelWatch.id)).toEqual([
      "Rosévin fra Provence",
      "Tuborg Øl",
    ]);
    expect(await matchedOfferTitles(app, olWatch.id)).toEqual([]);
    expect(await matchedOfferTitles(app, aegWatch.id)).toEqual(["Friske æg"]);
    expect(await matchedOfferTitles(app, agWatch.id)).toEqual([]);
    expect(await matchedOfferTitles(app, punctuationWatch.id)).toEqual([]);

    db.close();
  });

  it("leaves existing persisted Watch Matches untouched while applying the sharper matcher to new Offers", async () => {
    const { app, db } = createFixture({
      netto: [
        makeOffer("netto", "soda-1", "Sodavand"),
        makeOffer("netto", "soda-2", "Danskvand"),
        makeOffer("netto", "duck-1", "Hel and"),
      ],
    });

    await sync(app);

    const duckWatch = await createKeywordWatch(app, "and");

    const offersBody = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;
    const sodaOfferId = offersBody.groups
      .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
      .find((o) => o.title === "Sodavand")?.id;
    expect(sodaOfferId).toBeTruthy();

    // Seed a historical Watch Match that existed before the sharper matcher shipped
    db.sqlite
      .prepare(
        `INSERT INTO watch_matches (watch_id, offer_id, is_seen, seen_at, matched_at)
         VALUES (?, ?, 1, '2026-11-29T12:00:00.000Z', '2026-11-29T10:00:00.000Z')`,
      )
      .run(duckWatch.id, sodaOfferId);

    await sync(app);

    // Historical match remains untouched; new match is created for "Hel and", NOT for "Danskvand"
    expect(await matchedOfferTitles(app, duckWatch.id)).toEqual([
      "Hel and",
      "Sodavand",
    ]);

    db.close();
  });
});
