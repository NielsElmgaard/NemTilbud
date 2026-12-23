import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type { OffersResponse } from "../../src/shared/types.js";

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
    rawQuantity?: ExternalOffer["rawQuantity"];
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
    rawQuantity: options.rawQuantity ?? null,
    rawSnapshot: { id: externalId },
  };
}

async function createSyncedApp(
  offersByChain: Record<string, ExternalOffer[]>,
) {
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
  const syncRes = await app.request("/api/sync", { method: "POST" });
  expect(syncRes.status).toBe(200);
  return { app, db };
}

async function searchOfferTitles(
  app: ReturnType<typeof createApp>,
  q: string,
): Promise<string[]> {
  const res = await app.request(
    `/api/offers?window=current&includeNonFood=true&q=${encodeURIComponent(q)}`,
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as OffersResponse;
  return body.groups
    .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
    .map((o) => o.title)
    .sort((a, b) => a.localeCompare(b, "da-DK"));
}

describe("Danish-aware token matching on GET /api/offers (#181)", () => {
  it("matches whole words and word-start prefixes while excluding mid-word and short word-end noise", async () => {
    const { app } = await createSyncedApp({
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
        makeOffer("netto", "shrimp", "Grønlandske rejer"),
        makeOffer("netto", "dessert", "Risalamande"),
        makeOffer("netto", "soda", "Sodavand"),
        makeOffer("netto", "sparkling", "Danskvand"),
        makeOffer("netto", "friland", "Friland hakket svinekød"),
        makeOffer("netto", "blend", "Bageblanding", {
          description: "Nemt blandingsforhold med vand",
        }),
        makeOffer("netto", "pate", "Leverpostej"),
        makeOffer("netto", "cheese", "Mellemlagret ost"),
        makeOffer("netto", "sausage", "Pølser"),
        makeOffer("netto", "beer", "Carlsberg øl"),
        makeOffer("netto", "coldcut", "Pålæg"),
        makeOffer("netto", "cup", "Yoghurt bæger"),
        makeOffer("netto", "eggs", "Friske æg", {
          description: "10 stk",
        }),
      ],
    });

    expect(await searchOfferTitles(app, "and")).toEqual([
      "Andebryst",
      "Hel and",
    ]);
    expect(await searchOfferTitles(app, "ost")).toEqual(["Mellemlagret ost"]);
    expect(await searchOfferTitles(app, "øl")).toEqual(["Carlsberg øl"]);
    expect(await searchOfferTitles(app, "æg")).toEqual(["Friske æg"]);
  });

  it("matches Danish compound word-ends (>= 4 chars) on primary fields only, while descriptions and context stay whole-word/word-start only", async () => {
    const { app } = await createSyncedApp({
      netto: [
        makeOffer("netto", "milk-1", "Arla Sødmælk", {
          description: "1 liter",
        }),
        makeOffer("netto", "milk-2", "Arla Skummetmælk", {
          description: "1 liter",
        }),
        makeOffer("netto", "coffee-1", "Starbucks Iskaffe", {
          description: "220 ml",
        }),
        makeOffer("netto", "roast-1", "Flæskesteg", {
          description: "Med svær",
        }),
        makeOffer("netto", "cake-1", "Gulerodskage", {
          description: "Friskbagt 400 g",
        }),
        makeOffer("netto", "oats-1", "Havregryn", {
          description: "Serveres med kold sødmælk eller flæskesteg",
        }),
        makeOffer("netto", "butter-1", "Lurpak Smør", {
          description: "200 g",
        }),
        makeOffer("netto", "pasta-1", "Barilla Pasta", {
          description: "Laktosefri og økologisk fra Italien",
        }),
      ],
    });

    // Compound word-end matches (>= 4 chars) on primary fields; description compound ("sødmælk", "flæskesteg" on Havregryn) is excluded
    expect(await searchOfferTitles(app, "mælk")).toEqual([
      "Arla Skummetmælk",
      "Arla Sødmælk",
    ]);
    expect(await searchOfferTitles(app, "kaffe")).toEqual([
      "Starbucks Iskaffe",
    ]);
    expect(await searchOfferTitles(app, "steg")).toEqual(["Flæskesteg"]);
    expect(await searchOfferTitles(app, "kage")).toEqual(["Gulerodskage"]);

    // Context field ("Smør & blandingsprodukter") must NOT compound word-end match "produkter"
    expect(await searchOfferTitles(app, "produkter")).toEqual([]);

    // Description whole-word and word-start matching remains supported
    expect(await searchOfferTitles(app, "laktosefri")).toEqual([
      "Barilla Pasta",
    ]);
    expect(await searchOfferTitles(app, "lakt")).toEqual(["Barilla Pasta"]);
    expect(await searchOfferTitles(app, "økologisk")).toEqual([
      "Barilla Pasta",
    ]);
    expect(await searchOfferTitles(app, "øko")).toEqual(["Barilla Pasta"]);
  });

  it("matches Item Type names (ADR-0011), Brands, Categories with punctuation, and Chain names", async () => {
    const { app } = await createSyncedApp({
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

    // Item Type "Rødkål på glas" makes "glas" searchable even though it is absent from title/description
    expect(await searchOfferTitles(app, "glas")).toEqual(["Løgismose rødkål"]);

    // Explicitly assigning an Item Type via API makes that Item Type searchable
    const allRes = await app.request("/api/offers?window=current");
    const allBody = (await allRes.json()) as OffersResponse;
    const roastProductId = allBody.groups.find(
      (g) => g.bestOffer.title === "Ribbensteg fra slagteren",
    )?.bestOffer.products[0]?.id;
    expect(roastProductId).toBeTruthy();

    const assignRes = await app.request("/api/alias-rules/item-type", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId: roastProductId,
        itemTypeId: "flaeskesteg",
      }),
    });
    expect(assignRes.status).toBe(201);
    expect(await searchOfferTitles(app, "flæskesteg")).toEqual([
      "Ribbensteg fra slagteren",
    ]);

    // Brand search
    expect(await searchOfferTitles(app, "lurpak")).toEqual(["Lurpak Smør"]);

    // Category search including '&' punctuation
    expect(await searchOfferTitles(app, "Frugt & grønt")).toEqual([
      "Danske æbler",
      "Løgismose rødkål",
    ]);
    expect(await searchOfferTitles(app, "Kød & fjerkræ")).toEqual([
      "Ribbensteg fra slagteren",
    ]);

    // Chain search
    expect(await searchOfferTitles(app, "REMA")).toEqual(["Lurpak Smør"]);
    expect(await searchOfferTitles(app, "Netto")).toEqual([
      "Danske æbler",
      "Løgismose rødkål",
      "Ribbensteg fra slagteren",
    ]);
  });

  it("enforces multi-token AND logic across fields and evaluates Alternative Offers per linked Product (ADR-0010)", async () => {
    const { app } = await createSyncedApp({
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

    // Multi-token AND across primary + description fields
    expect(await searchOfferTitles(app, "arla laktosefri")).toEqual([
      "Arla Letmælk",
    ]);

    // Alternative Offer matching by single alternative and hyphenated query
    expect(await searchOfferTitles(app, "fanta")).toEqual([
      "Coca-Cola eller Fanta",
    ]);
    expect(await searchOfferTitles(app, "Coca-Cola")).toEqual([
      "Coca-Cola eller Fanta",
    ]);

    // Alternative Offer evaluates each linked Product + Offer-level fields independently
    const allRes = await app.request("/api/offers?window=current");
    const allBody = (await allRes.json()) as OffersResponse;
    const salmonOffer = allBody.groups
      .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
      .find((o) => o.title === "Gravad eller røget laks");
    expect(salmonOffer?.products).toHaveLength(2);
    const [firstProduct, secondProduct] = salmonOffer!.products;

    expect(
      (
        await app.request("/api/alias-rules/item-type", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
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
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productId: secondProduct!.id,
            itemTypeId: "skrabeaeg",
          }),
        })
      ).status,
    ).toBe(201);

    // Combining Offer title + one linked Product's Item Type matches
    expect(await searchOfferTitles(app, "laks appelsiner")).toEqual([
      "Gravad eller røget laks",
    ]);
    expect(await searchOfferTitles(app, "laks skrabeæg")).toEqual([
      "Gravad eller røget laks",
    ]);
    // Combining tokens that only exist on two different linked Products must NOT match
    expect(await searchOfferTitles(app, "appelsiner skrabeæg")).toEqual([]);
  });

  it("normalizes foreign diacritics while keeping Danish æ, ø, and å distinct, and handles punctuation-only queries", async () => {
    const { app } = await createSyncedApp({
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

    // Foreign diacritics fold to ASCII base letters
    expect(await searchOfferTitles(app, "creme")).toEqual(["Crème fraîche 18%"]);
    expect(await searchOfferTitles(app, "fraiche")).toEqual([
      "Crème fraîche 18%",
    ]);
    expect(await searchOfferTitles(app, "rose")).toEqual([
      "Rosévin fra Provence",
    ]);
    expect(await searchOfferTitles(app, "rosé")).toEqual([
      "Rosévin fra Provence",
    ]);
    expect(await searchOfferTitles(app, "anglamark")).toEqual([
      "Änglamark havregryn",
    ]);
    expect(await searchOfferTitles(app, "änglamark")).toEqual([
      "Änglamark havregryn",
    ]);

    // Danish æ, ø, å remain strictly distinct from a, o, a
    expect(await searchOfferTitles(app, "kål")).toEqual(["Spidskål"]);
    expect(await searchOfferTitles(app, "kal")).toEqual([]);
    // Both "Tuborg Øl" (title) and "Rosévin fra Provence" (Category "Øl, vin & spiritus") match "øl"
    expect(await searchOfferTitles(app, "øl")).toEqual([
      "Rosévin fra Provence",
      "Tuborg Øl",
    ]);
    expect(await searchOfferTitles(app, "ol")).toEqual([]);
    expect(await searchOfferTitles(app, "æg")).toEqual(["Friske æg"]);
    expect(await searchOfferTitles(app, "ag")).toEqual([]);

    // Punctuation-only query returns 0 results rather than matching everything
    expect(await searchOfferTitles(app, "---")).toEqual([]);
    expect(await searchOfferTitles(app, "&")).toEqual([]);
    // Whitespace-only query acts as empty (returns all 6 Offers)
    expect(await searchOfferTitles(app, "   ")).toHaveLength(6);
  });
});
