import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { BackfillService } from "../../src/server/backfill/backfill-service.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  OfferDto,
  OffersResponse,
  ProductsResponse,
  WatchMatchesResponse,
} from "../../src/shared/types.js";

/** Sync splits an Alternative Offer into one Product per alternative (#105, ADR-0010). */

const WEEK_49_WINDOW = {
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
    ...WEEK_49_WINDOW,
    isNonFood: false,
    offerCount: 0,
    rawSnapshot: { id: `${chainExternalId}-w49` },
  };
}

function offer(
  chainExternalId: string,
  externalId: string,
  title: string,
  description: string | null = "1,5 l",
): ExternalOffer {
  return {
    source: "fake",
    externalId,
    circularExternalId: `${chainExternalId}-w49`,
    chainExternalId,
    title,
    description,
    totalPrice: 15,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    ...WEEK_49_WINDOW,
    circularPage: 1,
    rawQuantity: null,
    rawSnapshot: { id: externalId },
  };
}

function createMutableDataSource(
  offersByChain: Record<string, ExternalOffer[]>,
): CircularDataSource {
  return {
    sourceName: "fake",
    async fetchCirculars(chainExternalIds: string[]) {
      return chainExternalIds
        .filter((id) => offersByChain[id])
        .map((id) => circular(id));
    },
    async fetchOffers(circularExternalId: string) {
      return offersByChain[circularExternalId.replace(/-w49$/, "")] ?? [];
    },
  };
}

function setup(offersByChain: Record<string, ExternalOffer[]>) {
  const db = createDatabase(":memory:");
  const app = createApp({
    db,
    dataSource: createMutableDataSource(offersByChain),
    clock: () => new Date("2026-11-30T10:00:00.000Z"),
  });
  const sync = async () => {
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(
      200,
    );
  };
  const offersByTitle = async (): Promise<Map<string, OfferDto>> => {
    const body = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;
    const byTitle = new Map<string, OfferDto>();
    for (const group of body.groups) {
      for (const o of [group.bestOffer, ...group.alternativeOffers]) {
        byTitle.set(o.title, o);
      }
    }
    return byTitle;
  };
  const productNamesOf = async (title: string) =>
    ((await offersByTitle()).get(title)?.products ?? [])
      .map((p) => p.name)
      .sort();
  return { db, app, sync, offersByTitle, productNamesOf };
}

describe("Sync splits Alternative Offers (#105)", () => {
  const closables: Array<{ close(): void }> = [];
  afterEach(() => {
    while (closables.length > 0) closables.pop()?.close();
  });

  it("links 'Coca-Cola eller Fanta' to the Coca-Cola Product of a plain Coca-Cola Offer, so a Product Watch on it gets a Watch Match", async () => {
    const offersByChain: Record<string, ExternalOffer[]> = {
      netto: [offer("netto", "netto-cola", "Coca-Cola")],
    };
    const { db, app, sync, offersByTitle } = setup(offersByChain);
    closables.push(db);
    await sync();
    const colaProduct = (await offersByTitle()).get("Coca-Cola")!.products[0]!;

    const watchRes = await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Cola",
        targetType: "product",
        targetProductId: colaProduct.id,
        conditionType: "any",
      }),
    });
    expect(watchRes.status).toBe(201);

    offersByChain["rema-1000"] = [
      offer("rema-1000", "rema-cola-fanta", "Coca-Cola eller Fanta"),
    ];
    await sync();

    const alternativeOffer = (await offersByTitle()).get(
      "Coca-Cola eller Fanta",
    )!;
    expect(alternativeOffer.products.map((p) => p.name).sort()).toEqual([
      "Coca-Cola",
      "Fanta",
    ]);
    expect(alternativeOffer.products.map((p) => p.id)).toContain(
      colaProduct.id,
    );

    const matches = (await (
      await app.request("/api/watch-matches")
    ).json()) as WatchMatchesResponse;
    expect(matches.matches.map((m) => m.offerId)).toContain(
      alternativeOffer.id,
    );
  });

  it("gives each alternative its Brand and item type as ADR-0010 says", async () => {
    const { db, sync, productNamesOf } = setup({
      netto: [
        offer("netto", "a", "Arla Mælk, piskefløde eller madlavningsfløde"),
        offer(
          "netto",
          "b",
          "Anthon Berg chokoladeæske eller Spangsberg New Originals",
        ),
        offer("netto", "c", "Tuborg eller Carlsberg øl"),
        offer("netto", "d", "Grimbergen, Jacobsen eller 1664 Blanc"),
      ],
    });
    closables.push(db);
    await sync();

    expect(
      await productNamesOf("Arla Mælk, piskefløde eller madlavningsfløde"),
    ).toEqual(["Arla Mælk", "Arla madlavningsfløde", "Arla piskefløde"]);
    expect(
      await productNamesOf(
        "Anthon Berg chokoladeæske eller Spangsberg New Originals",
      ),
    ).toEqual(["Anthon Berg chokoladeæske", "Spangsberg New Originals"]);
    expect(await productNamesOf("Tuborg eller Carlsberg øl")).toEqual([
      "Carlsberg",
      "Tuborg",
    ]);
    expect(
      await productNamesOf("Grimbergen, Jacobsen eller 1664 Blanc"),
    ).toEqual(["1664 Blanc", "Grimbergen", "Jacobsen"]);
  });

  it("links 'Tulip bacon i skiver eller i tern' to two bacon Products, which a backfill leaves alone (#159)", async () => {
    const title = "Tulip bacon i skiver eller i tern";
    const { db, app, sync, productNamesOf } = setup({
      "365discount": [
        offer(
          "365discount",
          "bacon",
          title,
          "2 x 150/3 x 100 g. Kg-pris 66,67. 1 pakke.",
        ),
      ],
    });
    closables.push(db);
    await sync();

    expect(await productNamesOf(title)).toEqual([
      "Tulip bacon i skiver",
      "Tulip bacon i tern",
    ]);
    const { products } = (await (
      await app.request("/api/products")
    ).json()) as ProductsResponse;
    expect(
      products.map((p) => [p.id, p.name, p.categoryId]).sort(),
    ).toEqual([
      ["prod:tulip-bacon-skiver", "Tulip bacon i skiver", "koed-og-fjerkrae"],
      ["prod:tulip-bacon-tern", "Tulip bacon i tern", "koed-og-fjerkrae"],
    ]);

    const report = await new BackfillService({
      db,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    }).run({ dryRun: true });
    expect(report.summary.hasChanges).toBe(false);
    expect(report.productCategoryChanges).toEqual([]);
  });

  it("keeps 'med eller uden' and a Multi-item Offer as one Product each", async () => {
    const { db, sync, productNamesOf } = setup({
      lidl: [
        offer("lidl", "nornir", "Nornir Vand med eller uden brus"),
        offer(
          "lidl",
          "milbona",
          "MILBONA",
          "[1] Skyr: 450 g [2] Græsk yoghurt: 1 kg",
        ),
      ],
    });
    closables.push(db);
    await sync();

    expect(await productNamesOf("Nornir Vand med eller uden brus")).toHaveLength(
      1,
    );
    expect(await productNamesOf("MILBONA")).toHaveLength(1);
  });

  it("keeps an Alternative Offer on the one Product a title-scoped Alias Rule assigns it to", async () => {
    const { db, app, sync, offersByTitle } = setup({
      netto: [
        offer("netto", "cola-fanta", "Coca-Cola eller Fanta"),
        offer("netto", "faxe", "Faxe Kondi"),
      ],
    });
    closables.push(db);
    await sync();
    const before = await offersByTitle();
    const target = before.get("Faxe Kondi")!.products[0]!;

    const reassignRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        offerId: before.get("Coca-Cola eller Fanta")!.id,
        targetProductId: target.id,
      }),
    });
    expect(reassignRes.status).toBe(201);
    await sync();

    expect(
      (await offersByTitle())
        .get("Coca-Cola eller Fanta")!
        .products.map((p) => p.id),
    ).toEqual([target.id]);
  });

  it("puts a wine alternative named only by its name in the wine Category of its Offer, without its vintage (#137)", async () => {
    const title =
      "THOR APPASSIMENTO, PETER WEINBACH RIESLING MEDIUM DRY ELLER CRUDO 2025";
    const { db, app, sync, offersByTitle } = setup({
      meny: [
        offer("meny", "wine", title, "Italien/Tyskland. 75 cl. Literpris 73,33."),
      ],
    });
    closables.push(db);
    await sync();

    const linkedIds = (await offersByTitle())
      .get(title)!
      .products.map((p) => p.id);
    const { products } = (await (
      await app.request("/api/products")
    ).json()) as ProductsResponse;
    expect(
      products
        .filter((p) => linkedIds.includes(p.id))
        .map((p) => [p.name, p.categoryId])
        .sort(),
    ).toEqual([
      ["Crudo", "oel-vin-og-spiritus"],
      ["Peter Weinbach Riesling Medium Dry", "oel-vin-og-spiritus"],
      ["Thor Appassimento", "oel-vin-og-spiritus"],
    ]);
  });

  it("puts an alternative that matches no Category rule in the Category of its Offer (#176)", async () => {
    const title = "THEM Havarti, Guld eller Fætter Kras";
    const { db, app, sync, offersByTitle } = setup({
      lidl: [offer("lidl", "them", title, "150-200 g.")],
    });
    closables.push(db);
    await sync();

    const linkedIds = (await offersByTitle())
      .get(title)!
      .products.map((p) => p.id);
    const { products } = (await (
      await app.request("/api/products")
    ).json()) as ProductsResponse;
    expect(
      products
        .filter((p) => linkedIds.includes(p.id))
        .map((p) => p.categoryId),
    ).toEqual(["ost", "ost", "ost"]);
  });
});
