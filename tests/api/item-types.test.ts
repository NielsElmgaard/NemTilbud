import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import {
  BackfillService,
  formatBackfillReportText,
} from "../../src/server/backfill/backfill-service.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  AliasRuleMutationResponse,
  ProductsResponse,
  ProductSummaryDto,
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
  description: string | null = null,
): ExternalOffer {
  return {
    source: "fake",
    externalId,
    circularExternalId: `${chainExternalId}-w49`,
    chainExternalId,
    title,
    description,
    totalPrice: 50,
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
  netto: [
    offer("netto", "n1", "Flæskesteg Af Dansk Gris"),
    offer("netto", "n2", "Hel dansk kylling"),
    offer("netto", "n3", "PÅLÆKKER Pålæg"),
  ],
  "365discount": [offer("365discount", "c1", "Coop ovnklar flæskesteg")],
  lidl: [
    offer("lidl", "l1", "MADVÆRKET Flæskesteg"),
    offer("lidl", "l2", "Gravad eller røget laks"),
  ],
  "rema-1000": [offer("rema-1000", "r1", "REMA 1000 Hel dansk kylling")],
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

async function sync(app: ReturnType<typeof createApp>) {
  expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);
}

async function productsByName(
  app: ReturnType<typeof createApp>,
): Promise<Map<string, ProductSummaryDto>> {
  const res = await app.request("/api/products");
  const body = (await res.json()) as ProductsResponse;
  return new Map(body.products.map((p) => [p.name, p]));
}

describe("Item Type at sync (ADR-0011, #125)", () => {
  it("gives new Products their Item Type while each Brand stays its own Product", async () => {
    const { app } = createFixture();
    await sync(app);

    const products = await productsByName(app);
    const itemTypeOf = (name: string) => products.get(name)?.itemTypeId;

    expect(itemTypeOf("Flæskesteg Af Dansk Gris")).toBe("flaeskesteg");
    expect(itemTypeOf("Coop ovnklar flæskesteg")).toBe("flaeskesteg");
    expect(itemTypeOf("MADVÆRKET Flæskesteg")).toBe("flaeskesteg");
    expect(products.get("MADVÆRKET Flæskesteg")?.itemTypeName).toBe("Flæskesteg");
    expect(itemTypeOf("Hel dansk kylling")).toBe("hel-kylling");
    expect(itemTypeOf("REMA 1000 Hel dansk kylling")).toBe("hel-kylling");
    expect(itemTypeOf("PÅLÆKKER Pålæg")).toBeNull();
    expect(itemTypeOf("Gravad laks")).toBe("gravad-laks");
    expect(itemTypeOf("røget laks")).toBe("roeget-laks");
  });

  it("an Alias Rule moves a Product to another Item Type or to none, and the next sync keeps it", async () => {
    const { app } = createFixture();
    await sync(app);
    const before = await productsByName(app);
    const coop = before.get("Coop ovnklar flæskesteg")!;
    const pålæg = before.get("PÅLÆKKER Pålæg")!;

    const clear = await app.request("/api/alias-rules/item-type", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: coop.id, itemTypeId: null }),
    });
    expect(clear.status).toBe(201);
    const clearBody = (await clear.json()) as AliasRuleMutationResponse;
    expect(clearBody.rule.ruleType).toBe("item_type_assignment");
    expect(clearBody.rule.targetItemTypeId).toBeNull();

    const assign = await app.request("/api/alias-rules/item-type", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: pålæg.id, itemTypeId: "medister" }),
    });
    expect(assign.status).toBe(201);

    await sync(app);
    const after = await productsByName(app);
    expect(after.get("Coop ovnklar flæskesteg")?.itemTypeId).toBeNull();
    expect(after.get("PÅLÆKKER Pålæg")?.itemTypeId).toBe("medister");
    expect(after.get("Flæskesteg Af Dansk Gris")?.itemTypeId).toBe("flaeskesteg");
  });

  it("an Item Type rule and a Category rule on the same Product live side by side", async () => {
    const { app } = createFixture();
    await sync(app);
    const coop = (await productsByName(app)).get("Coop ovnklar flæskesteg")!;

    const category = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: coop.id, targetCategoryId: "frost" }),
    });
    expect(category.status).toBe(201);
    const itemType = await app.request("/api/alias-rules/item-type", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: coop.id, itemTypeId: null }),
    });
    expect(itemType.status).toBe(201);

    const rules = (await (await app.request("/api/alias-rules")).json()) as {
      rules: Array<{ ruleType: string }>;
    };
    expect(rules.rules.map((r) => r.ruleType).sort()).toEqual([
      "category_reassignment",
      "item_type_assignment",
    ]);
  });

  it("rejects an unknown Item Type or Product", async () => {
    const { app } = createFixture();
    await sync(app);
    const coop = (await productsByName(app)).get("Coop ovnklar flæskesteg")!;

    const unknownType = await app.request("/api/alias-rules/item-type", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: coop.id, itemTypeId: "nope" }),
    });
    expect(unknownType.status).toBe(404);
    const unknownProduct = await app.request("/api/alias-rules/item-type", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: "prod:nope", itemTypeId: null }),
    });
    expect(unknownProduct.status).toBe(404);
  });
});

describe("Item Type backfill (ADR-0011, #125)", () => {
  async function syncedWithoutItemTypes() {
    const fixture = createFixture();
    await sync(fixture.app);
    const pålæg = (await productsByName(fixture.app)).get("PÅLÆKKER Pålæg")!;
    const rule = await fixture.app.request("/api/alias-rules/item-type", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: pålæg.id, itemTypeId: "medister" }),
    });
    expect(rule.status).toBe(201);
    // As in production before the backfill: no Product has an Item Type.
    fixture.db.sqlite.exec("UPDATE products SET item_type_id = NULL");
    return fixture;
  }

  it("the dry-run reports Item Type assignments and the Products without one, and changes nothing", async () => {
    const { app, db } = await syncedWithoutItemTypes();
    const service = new BackfillService({
      db,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    const report = await service.run({ dryRun: true });

    expect(report.summary.itemTypeChangesCount).toBe(8);
    expect(report.itemTypes.counts).toEqual([
      { itemTypeId: "flaeskesteg", name: "Flæskesteg", productCount: 3 },
      { itemTypeId: "hel-kylling", name: "Hel kylling", productCount: 2 },
      { itemTypeId: "medister", name: "Medister", productCount: 1 },
      { itemTypeId: "gravad-laks", name: "Gravad laks", productCount: 1 },
      { itemTypeId: "roeget-laks", name: "Røget laks", productCount: 1 },
    ]);
    expect(report.itemTypes.productsWithoutItemTypeCount).toBe(0);
    expect(report.summary.hasChanges).toBe(true);
    expect(formatBackfillReportText(report)).toContain("Flæskesteg: 3");
    const products = await productsByName(app);
    expect([...products.values()].every((p) => p.itemTypeId === null)).toBe(true);
  });

  it("the dry-run lists every Product without an Item Type, however few examples it shows elsewhere", async () => {
    const { app, db } = createFixture();
    await sync(app);
    const coop = (await productsByName(app)).get("Coop ovnklar flæskesteg")!;
    const pålæg = (await productsByName(app)).get("PÅLÆKKER Pålæg")!;
    const clear = await app.request("/api/alias-rules/item-type", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: coop.id, itemTypeId: null }),
    });
    expect(clear.status).toBe(201);
    const service = new BackfillService({
      db,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    const report = await service.run({ dryRun: true, maxExamples: 1 });

    expect(report.itemTypes.productsWithoutItemTypeCount).toBe(2);
    expect(report.itemTypes.productsWithoutItemType).toEqual([
      { productId: coop.id, name: "Coop ovnklar flæskesteg" },
      { productId: pålæg.id, name: "PÅLÆKKER Pålæg" },
    ]);
    const text = formatBackfillReportText(report);
    expect(text).toContain(`Coop ovnklar flæskesteg [${coop.id}]`);
    expect(text).toContain(`PÅLÆKKER Pålæg [${pålæg.id}]`);
  });

  it("the apply sets the Item Types, keeps the Alias Rules', and a second run finds nothing to change", async () => {
    const { app, db } = await syncedWithoutItemTypes();
    const coop = (await productsByName(app)).get("Coop ovnklar flæskesteg")!;
    const clear = await app.request("/api/alias-rules/item-type", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: coop.id, itemTypeId: null }),
    });
    expect(clear.status).toBe(201);
    const service = new BackfillService({
      db,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    await service.run({ dryRun: false });

    const products = await productsByName(app);
    expect(products.get("Flæskesteg Af Dansk Gris")?.itemTypeId).toBe("flaeskesteg");
    expect(products.get("MADVÆRKET Flæskesteg")?.itemTypeId).toBe("flaeskesteg");
    expect(products.get("Hel dansk kylling")?.itemTypeId).toBe("hel-kylling");
    expect(products.get("PÅLÆKKER Pålæg")?.itemTypeId).toBe("medister");
    expect(products.get("Coop ovnklar flæskesteg")?.itemTypeId).toBeNull();

    const second = await service.run({ dryRun: true });
    expect(second.summary.itemTypeChangesCount).toBe(0);
    expect(second.summary.hasChanges).toBe(false);
    expect(second.itemTypes.productsWithoutItemType).toEqual([
      { productId: coop.id, name: "Coop ovnklar flæskesteg" },
    ]);
  });
});

describe("Item Type when a Product turns non-food (ADR-0011)", () => {
  // "Hele kyllinger" has no Category keyword, so a Non-food Circular listing
  // makes its Offer, and its Product, non-food. It falls back to Kolonial &
  // konserves, where its Hel kylling keyword gives no Item Type.
  function createNonFoodFixture() {
    const listing = { isNonFood: false };
    const db = createDatabase(":memory:");
    const dataSource: CircularDataSource = {
      sourceName: "fake",
      async fetchCirculars(chainExternalIds: string[]) {
        return chainExternalIds
          .filter((id) => id === "netto")
          .map((id) => ({ ...circular(id), isNonFood: listing.isNonFood }));
      },
      async fetchOffers() {
        return [offer("netto", "n1", "Hele kyllinger")];
      },
    };
    const app = createApp({
      db,
      dataSource,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });
    return { app, db, listing };
  }

  async function product(app: ReturnType<typeof createApp>) {
    return (await productsByName(app)).get("Hele kyllinger")!;
  }

  it("sync clears the Item Type when it moves an existing Product to non-food", async () => {
    const { app, db, listing } = createNonFoodFixture();
    await sync(app);
    db.sqlite.exec("UPDATE products SET item_type_id = 'hel-kylling'");
    expect((await product(app)).itemTypeId).toBe("hel-kylling");

    listing.isNonFood = true;
    await sync(app);
    const nonFood = await product(app);
    expect(nonFood.categoryId).toBe("nonfood-og-diverse");
    expect(nonFood.itemTypeId).toBeNull();
  });

  it("at sync an Alias Rule's Item Type wins even when the Product turns non-food", async () => {
    const { app, listing } = createNonFoodFixture();
    await sync(app);
    const rule = await app.request("/api/alias-rules/item-type", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId: (await product(app)).id,
        itemTypeId: "medister",
      }),
    });
    expect(rule.status).toBe(201);

    listing.isNonFood = true;
    await sync(app);
    const nonFood = await product(app);
    expect(nonFood.categoryId).toBe("nonfood-og-diverse");
    expect(nonFood.itemTypeId).toBe("medister");
  });

  it("the backfill keeps an Alias Rule's Item Type on a non-food Product", async () => {
    const { app, db, listing } = createNonFoodFixture();
    listing.isNonFood = true;
    await sync(app);
    const nonFood = await product(app);
    expect(nonFood.categoryId).toBe("nonfood-og-diverse");
    expect(nonFood.itemTypeId).toBeNull();
    const rule = await app.request("/api/alias-rules/item-type", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: nonFood.id, itemTypeId: "hel-kylling" }),
    });
    expect(rule.status).toBe(201);
    const service = new BackfillService({
      db,
      clock: () => new Date("2026-11-30T10:00:00.000Z"),
    });

    const report = await service.run({ dryRun: false });

    expect(report.summary.itemTypeChangesCount).toBe(0);
    expect((await product(app)).itemTypeId).toBe("hel-kylling");
  });
});
