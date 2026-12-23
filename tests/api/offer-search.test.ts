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

  it("does not leak primary linked Product Brand across Alternative Offer siblings when offers.brand is null", async () => {
    const { app } = await createSyncedApp({
      netto: [
        makeOffer("netto", "arla-skyr", "Arla skyr", {
          description: "450 g",
        }),
        makeOffer("netto", "alt-skyr-yoghurt", "Skyr eller yoghurt", {
          description: "500 g",
        }),
      ],
    });

    const initialRes = await app.request("/api/offers?window=current");
    expect(initialRes.status).toBe(200);
    const initialBody = (await initialRes.json()) as OffersResponse;
    const allOffers = initialBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    const arlaSkyrProduct = allOffers.find((o) => o.title === "Arla skyr")
      ?.products[0];
    const altOffer = allOffers.find((o) => o.title === "Skyr eller yoghurt");
    expect(arlaSkyrProduct?.brand).toBe("Arla");
    expect(altOffer?.products).toHaveLength(2);

    const skyrProduct = altOffer!.products.find((p) =>
      p.name.toLowerCase().includes("skyr"),
    );
    const yoghurtProduct = altOffer!.products.find((p) =>
      p.name.toLowerCase().includes("yoghurt"),
    );
    expect(skyrProduct).toBeDefined();
    expect(yoghurtProduct).toBeDefined();

    // Merge the unbranded "Skyr" linked Product into "Arla skyr": the
    // Alternative Offer keeps offers.brand = null while its first linked
    // Product now carries brand = "Arla" (not present in the Offer title).
    const mergeRes = await app.request("/api/alias-rules/merge-products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceProductId: skyrProduct!.id,
        targetProductId: arlaSkyrProduct!.id,
      }),
    });
    expect(mergeRes.status).toBe(201);

    // Give the sibling Product an Item Type not present in the Offer title.
    const itemTypeRes = await app.request("/api/alias-rules/item-type", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId: yoghurtProduct!.id,
        itemTypeId: "skrabeaeg",
      }),
    });
    expect(itemTypeRes.status).toBe(201);

    const updatedRes = await app.request("/api/offers?window=current");
    expect(updatedRes.status).toBe(200);
    const updatedBody = (await updatedRes.json()) as OffersResponse;
    const updatedAltOffer = updatedBody.groups
      .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
      .find((o) => o.title === "Skyr eller yoghurt");
    expect(updatedAltOffer?.products[0]?.brand).toBe("Arla");
    expect(updatedAltOffer?.products[1]?.itemTypeName).toBe("Skrabeæg");
    expect(updatedAltOffer?.brand).toBeNull();

    // Single-Product Offer preserves its Brand fallback
    const arlaGroup = updatedBody.groups.find(
      (g) => g.bestOffer.title === "Arla skyr",
    );
    expect(arlaGroup?.brand).toBe("Arla");

    // Individual Product tokens still match the Alternative Offer
    expect(await searchOfferTitles(app, "arla")).toEqual([
      "Arla skyr",
      "Skyr eller yoghurt",
    ]);
    expect(await searchOfferTitles(app, "skrabeæg")).toEqual([
      "Skyr eller yoghurt",
    ]);

    // Combining Product A's Brand with Product B's Item Type must NOT match
    expect(await searchOfferTitles(app, "arla skrabeæg")).toEqual([]);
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

describe("Flat relevance sorting on GET /api/offers (#183)", () => {
  it("ranks all 5 relevance tiers in order, prefers all-primary multi-token matches, scores Alternative Offers and Product groups by best match, and tie-breaks by unit price -> total price -> product name", async () => {
    const { app } = await createSyncedApp({
      netto: [
        // Tier 5 (description only) in earliest Category (Frugt & grønt) with lowest price
        makeOffer("netto", "kaffe-desc", "Danske æbler", {
          description: "1 kg, perfekt til kaffe og kage",
          totalPrice: 5,
        }),
        // Tier 4 (context: Category "Kaffe & te")
        makeOffer("netto", "kaffe-cat", "Pickwick Earl Grey te", {
          description: "100 g, 20 breve",
          totalPrice: 10,
        }),
        // Tier 3 (compound word-end >= 4 chars in primary)
        makeOffer("netto", "kaffe-compound", "Starbucks Iskaffe", {
          description: "220 ml",
          totalPrice: 15,
        }),
        // Tier 2 (word-start prefix in primary)
        makeOffer("netto", "kaffe-prefix", "Kaffebønner hele", {
          description: "400 g",
          totalPrice: 40,
        }),
        // Tier 1 (whole word in primary) with higher price than all lower tiers
        makeOffer("netto", "kaffe-exact", "Merrild kaffe", {
          description: "400 g",
          totalPrice: 55,
        }),
        // Multi-token test: both tokens in primary (higher price) vs one in primary + one in description (lower price)
        makeOffer("netto", "arla-primary-desc", "Arla Letmælk", {
          description: "Laktosefri 1 liter",
          totalPrice: 10,
        }),
        makeOffer("netto", "arla-both-primary", "Arla Laktosefri mælk", {
          description: "1 liter",
          totalPrice: 18,
        }),
        // Tie-breaker within exact primary tier ("and")
        makeOffer("netto", "duck-expensive-unit", "Fransk and", {
          description: "2 kg",
          totalPrice: 80, // 40 kr/kg
        }),
        makeOffer("netto", "duck-cheap-unit-higher-total", "Økologisk and", {
          description: "3 kg",
          totalPrice: 90, // 30 kr/kg, total 90
        }),
        makeOffer("netto", "duck-cheap-unit-lower-total-b", "Bonde and", {
          description: "2 kg",
          totalPrice: 60, // 30 kr/kg, total 60
        }),
        makeOffer("netto", "duck-cheap-unit-lower-total-a", "Aften and", {
          description: "2 kg",
          totalPrice: 60, // 30 kr/kg, total 60
        }),
        // Prefix-only duck for comparing against Alternative Offer & Product group max score
        makeOffer("netto", "duck-prefix-only", "Andebryst", {
          description: "500 g",
          totalPrice: 35,
        }),
        // Alternative Offer linking two Products where one is exact primary ("Hel and") and one is prefix ("Andelår")
        makeOffer("netto", "duck-alt", "Andelår eller hel and", {
          description: "1 kg",
          totalPrice: 95,
        }),
      ],
      "rema-1000": [
        // Second Chain Offer for the same Product as a prefix-only Offer, reassigned below to test group max score
        makeOffer("rema-1000", "duck-group-exact-title", "Dansk and fersk", {
          description: "500 g",
          totalPrice: 45,
        }),
        makeOffer("rema-1000", "duck-group-prefix-title", "Andestykker fersk", {
          description: "500 g",
          totalPrice: 25,
        }),
      ],
    });

    // 1. 5-tier hierarchy on "kaffe" with omitted sort -> defaults to "relevance"
    const kaffeRes = await app.request(
      "/api/offers?window=current&includeNonFood=true&q=kaffe",
    );
    expect(kaffeRes.status).toBe(200);
    const kaffeBody = (await kaffeRes.json()) as OffersResponse;
    expect(kaffeBody.meta.sort).toBe("relevance");
    expect(kaffeBody.groups.map((g) => g.bestOffer.title)).toEqual([
      "Merrild kaffe", // Tier 1: whole word in primary
      "Kaffebønner hele", // Tier 2: word-start prefix in primary
      "Starbucks Iskaffe", // Tier 3: compound word-end (>= 4 chars) in primary
      "Pickwick Earl Grey te", // Tier 4: context (Category "Kaffe & te")
      "Danske æbler", // Tier 5: description only
    ]);

    // 2. Multi-token query ranks all-primary above primary + description even when pricier
    const arlaRes = await app.request(
      "/api/offers?window=current&includeNonFood=true&q=arla%20laktosefri",
    );
    expect(arlaRes.status).toBe(200);
    const arlaBody = (await arlaRes.json()) as OffersResponse;
    expect(arlaBody.meta.sort).toBe("relevance");
    expect(arlaBody.groups.map((g) => g.bestOffer.title)).toEqual([
      "Arla Laktosefri mælk",
      "Arla Letmælk",
    ]);

    // 3. Reassign "Dansk and fersk" (exact primary) into the same Product group as "Andestykker fersk" (prefix primary)
    const allRes = await app.request("/api/offers?window=current");
    const allBody = (await allRes.json()) as OffersResponse;
    const prefixGroupOffer = allBody.groups
      .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
      .find((o) => o.title === "Andestykker fersk");
    const exactTitleOffer = allBody.groups
      .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
      .find((o) => o.title === "Dansk and fersk");
    expect(prefixGroupOffer?.products[0]?.id).toBeTruthy();
    expect(exactTitleOffer?.id).toBeTruthy();

    const reassignRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        offerId: exactTitleOffer!.id,
        targetProductId: prefixGroupOffer!.products[0]!.id,
      }),
    });
    expect(reassignRes.status).toBe(201);

    // 4. Tie-breaking (unit price -> total price -> Danish alphabetical productName),
    //    Alternative Offer best-Product scoring, and Product group max surviving Offer score
    const duckRes = await app.request(
      "/api/offers?window=current&includeNonFood=true&q=and",
    );
    expect(duckRes.status).toBe(200);
    const duckBody = (await duckRes.json()) as OffersResponse;
    expect(duckBody.meta.sort).toBe("relevance");
    expect(duckBody.groups.map((g) => g.bestOffer.title)).toEqual([
      "Aften and", // exact, 30 kr/kg, 60 kr, "Aften and"
      "Bonde and", // exact, 30 kr/kg, 60 kr, "Bonde and"
      "Økologisk and", // exact, 30 kr/kg, 90 kr
      "Fransk and", // exact, 40 kr/kg
      "Andestykker fersk", // group inherits exact score from its surviving REMA Offer "Dansk and fersk", bestOffer is 50 kr/kg
      "Andelår eller hel and", // Alternative Offer gets exact score from "Hel and", 95 kr/kg
      "Andebryst", // prefix only (70 kr/kg) -> ranks below all exact-tier groups including pricier ones!
    ]);
  });

  it("applies default sort (relevance with q, category without q), falls back sort=relevance without q to category, and respects explicit sort overrides", async () => {
    const { app } = await createSyncedApp({
      netto: [
        // Frugt & grønt (sortOrder 1), cheap, matches "and" only via description
        makeOffer("netto", "apples-duck-desc", "Danske æbler", {
          description: "1 kg, god til and ved jul",
          totalPrice: 12, // 12 kr/kg
        }),
        // Kød & fjerkræ (sortOrder 3), pricier, matches "and" as exact primary
        makeOffer("netto", "whole-duck", "Hel and", {
          description: "Frost 3 kg",
          totalPrice: 120, // 40 kr/kg
        }),
        // Kød & fjerkræ (sortOrder 3), mid price, matches "and" as prefix primary
        makeOffer("netto", "duck-breast", "Andebryst", {
          description: "500 g",
          totalPrice: 35, // 70 kr/kg
        }),
      ],
    });

    // Without q -> defaults to category
    const browseRes = await app.request("/api/offers?window=current");
    expect(browseRes.status).toBe(200);
    const browseBody = (await browseRes.json()) as OffersResponse;
    expect(browseBody.meta.sort).toBe("category");
    expect(browseBody.groups.map((g) => g.bestOffer.title)).toEqual([
      "Danske æbler",
      "Hel and",
      "Andebryst",
    ]);

    // Explicit sort=relevance without q (or whitespace-only q) -> falls back to category
    for (const url of [
      "/api/offers?window=current&sort=relevance",
      "/api/offers?window=current&q=%20%20&sort=relevance",
    ]) {
      const res = await app.request(url);
      expect(res.status).toBe(200);
      const body = (await res.json()) as OffersResponse;
      expect(body.meta.sort).toBe("category");
      expect(body.groups.map((g) => g.bestOffer.title)).toEqual([
        "Danske æbler",
        "Hel and",
        "Andebryst",
      ]);
    }

    // With q and omitted sort -> defaults to relevance
    const defaultSearchRes = await app.request(
      "/api/offers?window=current&q=and",
    );
    expect(defaultSearchRes.status).toBe(200);
    const defaultSearchBody = (await defaultSearchRes.json()) as OffersResponse;
    expect(defaultSearchBody.meta.sort).toBe("relevance");
    expect(defaultSearchBody.groups.map((g) => g.bestOffer.title)).toEqual([
      "Hel and",
      "Andebryst",
      "Danske æbler",
    ]);

    // Explicit sort=category override with q
    const catOverrideRes = await app.request(
      "/api/offers?window=current&q=and&sort=category",
    );
    expect(catOverrideRes.status).toBe(200);
    const catOverrideBody = (await catOverrideRes.json()) as OffersResponse;
    expect(catOverrideBody.meta.sort).toBe("category");
    expect(catOverrideBody.groups.map((g) => g.bestOffer.title)).toEqual([
      "Danske æbler",
      "Hel and",
      "Andebryst",
    ]);

    // Explicit sort=unit_price override with q
    const unitOverrideRes = await app.request(
      "/api/offers?window=current&q=and&sort=unit_price",
    );
    expect(unitOverrideRes.status).toBe(200);
    const unitOverrideBody = (await unitOverrideRes.json()) as OffersResponse;
    expect(unitOverrideBody.meta.sort).toBe("unit_price");
    expect(unitOverrideBody.groups.map((g) => g.bestOffer.title)).toEqual([
      "Danske æbler", // 12 kr/kg
      "Hel and", // 40 kr/kg
      "Andebryst", // 70 kr/kg
    ]);

    // Explicit sort=total_price override with q
    const totalOverrideRes = await app.request(
      "/api/offers?window=current&q=and&sort=total_price",
    );
    expect(totalOverrideRes.status).toBe(200);
    const totalOverrideBody = (await totalOverrideRes.json()) as OffersResponse;
    expect(totalOverrideBody.meta.sort).toBe("total_price");
    expect(totalOverrideBody.groups.map((g) => g.bestOffer.title)).toEqual([
      "Danske æbler", // 12 kr
      "Andebryst", // 35 kr
      "Hel and", // 120 kr
    ]);

    // Explicit empty chainIds=[] with q still reports resolved meta.sort="relevance"
    const emptyChainsRes = await app.request(
      "/api/offers?window=current&q=and&chainIds=",
    );
    expect(emptyChainsRes.status).toBe(200);
    const emptyChainsBody = (await emptyChainsRes.json()) as OffersResponse;
    expect(emptyChainsBody.meta.sort).toBe("relevance");
    expect(emptyChainsBody.groups).toEqual([]);
  });
});
