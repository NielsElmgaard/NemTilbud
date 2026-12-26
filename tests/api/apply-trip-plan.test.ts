import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  ApplyTripPlanResponse,
  OffersResponse,
  OptimizeTripPlanResponse,
  ShoppingListEntryDto,
  ShoppingListResponse,
} from "../../src/shared/types.js";

function createFakeDataSource(
  circularsByChain: Record<string, ExternalCircular[]> = {},
  offersByCircular: Record<string, ExternalOffer[]> = {},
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
  externalId: string,
  chainExternalId: string,
  offerCount: number,
  validFrom = "2026-11-28T23:00:00.000Z",
  validTo = "2026-12-05T22:59:59.000Z",
): ExternalCircular {
  return {
    source: "fake",
    externalId,
    chainExternalId,
    label: `${chainExternalId} uge 49`,
    validFrom,
    validTo,
    publishedAt: "2026-11-25T10:00:00.000Z",
    isNonFood: false,
    offerCount,
    rawSnapshot: { id: externalId },
  };
}

function makeOffer(
  externalId: string,
  circularExternalId: string,
  chainExternalId: string,
  title: string,
  description: string | null,
  totalPrice: number,
  overrides: Partial<ExternalOffer> = {},
): ExternalOffer {
  return {
    source: "fake",
    externalId,
    circularExternalId,
    chainExternalId,
    title,
    description,
    totalPrice,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    validFrom: "2026-11-28T23:00:00.000Z",
    validTo: "2026-12-05T22:59:59.000Z",
    publishedAt: "2026-11-25T10:00:00.000Z",
    circularPage: 1,
    rawQuantity: null,
    rawSnapshot: { id: externalId },
    ...overrides,
  };
}

describe("POST /api/shopping-list/apply-trip-plan & restore-snapshot API + SQLite seam (#193)", () => {
  it("applies recommended plan: updates selectedOfferId & label, preserves multibuy quantity, preserves category-fallback productId=null, and leaves uncovered & free-text untouched", async () => {
    const db = createDatabase(":memory:");
    const now = new Date("2026-11-30T10:00:00.000Z");

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [makeCircular("rema-c1", "rema-1000", 3)],
        netto: [makeCircular("netto-c1", "netto", 2)],
        lidl: [makeCircular("lidl-c1", "lidl", 1)],
      },
      {
        "rema-c1": [
          makeOffer("rema-butter", "rema-c1", "rema-1000", "Lurpak Smør 200 g", "200 g", 25),
          makeOffer("rema-cola-alt", "rema-c1", "rema-1000", "Coca-Cola eller Fanta", "1,5 l", 18),
          makeOffer("rema-unique", "rema-c1", "rema-1000", "Unik Rema Pesto", "190 g", 19),
        ],
        "netto-c1": [
          makeOffer(
            "netto-butter",
            "netto-c1",
            "netto",
            "Lurpak Smør 200 g",
            "200 g. Min. 2 stk.",
            18,
          ),
          makeOffer("netto-cola", "netto-c1", "netto", "Coca-Cola 1,5 l", "1,5 l", 12),
        ],
        "lidl-c1": [
          makeOffer("lidl-butter", "lidl-c1", "lidl", "Lurpak Smør 200 g", "200 g", 22),
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => now });
    await app.request("/api/sync", { method: "POST" });

    const offersData = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;
    const allOffers = offersData.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    const findOffer = (extId: string) => {
      const found = allOffers.find((o) => o.externalId === extId);
      if (!found) {
        throw new Error(`Missing offer ${extId}`);
      }
      return found;
    };

    const remaButter = findOffer("rema-butter");
    const nettoButter = findOffer("netto-butter");
    const remaColaAlt = findOffer("rema-cola-alt");
    const nettoCola = findOffer("netto-cola");
    const remaUnique = findOffer("rema-unique");

    // 1. Butter entry with quantity 1 (Netto offer has minBuyQuantity=2 -> must stay quantity=1!)
    const butterEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: remaButter.id,
          quantity: 1,
        }),
      })
    ).json()) as ShoppingListEntryDto;

    // 2. Alternative Offer entry added without productId (category-fallback: productId=null)
    const altEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: remaColaAlt.id,
          quantity: 2,
        }),
      })
    ).json()) as ShoppingListEntryDto;
    expect(altEntry.productId).toBeNull();
    expect(altEntry.categoryId).not.toBeNull();

    // 3. Uncovered offer entry (only in REMA 1000)
    const uncoveredEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: remaUnique.id,
          quantity: 1,
        }),
      })
    ).json()) as ShoppingListEntryDto;

    // 4. Free-text entry
    const freeTextEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "free_text",
          label: "Bagepapir",
          quantity: 3,
        }),
      })
    ).json()) as ShoppingListEntryDto;

    // Optimize with maxChains=1 over Netto + Lidl -> Netto covers both butter + cola, leaving remaUnique uncovered
    const planRes = (await (
      await app.request("/api/trip-plan/optimize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eligibleChainIds: ["netto", "lidl"],
          maxChains: 1,
          priorityMode: "max_coverage_then_lowest_total",
        }),
      })
    ).json()) as OptimizeTripPlanResponse;

    expect(planRes.recommendedPlan).not.toBeNull();
    expect(planRes.recommendedPlan!.chainIds).toEqual(["netto"]);

    const assignments = planRes.recommendedPlan!.chainGroups.flatMap((g) =>
      g.entries.map((e) => ({
        shoppingListEntryId: e.shoppingListEntryId,
        offerId: e.assignedOffer.offerId,
      })),
    );

    const applyRes = await app.request("/api/shopping-list/apply-trip-plan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ assignments }),
    });
    expect(applyRes.status).toBe(200);
    const applied = (await applyRes.json()) as ApplyTripPlanResponse;

    expect(applied.updatedCount).toBe(2);
    expect(applied.mergedCount).toBe(0);
    expect(applied.skippedCount).toBe(0);
    expect(applied.undoSnapshot.updatedEntries).toHaveLength(2);
    expect(applied.undoSnapshot.deletedEntries).toHaveLength(0);

    const listAfter = (await (
      await app.request("/api/shopping-list")
    ).json()) as ShoppingListResponse;
    const byId = new Map(listAfter.entries.map((e) => [e.id, e]));

    // Butter updated to Netto offer, quantity stays 1 (NOT raised to minBuyQuantity=2)
    expect(byId.get(butterEntry.id)).toMatchObject({
      selectedOfferId: nettoButter.id,
      label: nettoButter.title,
      quantity: 1,
      productId: butterEntry.productId,
      categoryId: butterEntry.categoryId,
    });

    // Category-fallback Alternative Offer entry switched to Netto Cola offer,
    // BUT keeps productId = null and original categoryId!
    expect(byId.get(altEntry.id)).toMatchObject({
      selectedOfferId: nettoCola.id,
      label: nettoCola.title,
      quantity: 2,
      productId: null,
      categoryId: altEntry.categoryId,
    });

    // Verify re-optimizing after apply still treats altEntry as a category-fallback match
    // (can still pick an Alternative Offer or different brand in the same category!)
    const rePlanRes = (await (
      await app.request("/api/trip-plan/optimize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eligibleChainIds: ["netto", "lidl"],
          maxChains: 1,
          priorityMode: "max_coverage_then_lowest_total",
        }),
      })
    ).json()) as OptimizeTripPlanResponse;
    const reAlt = rePlanRes.recommendedPlan?.chainGroups
      .flatMap((g) => g.entries)
      .find((e) => e.shoppingListEntryId === altEntry.id);
    expect(reAlt?.productId).toBeNull();

    // Uncovered entry untouched
    expect(byId.get(uncoveredEntry.id)).toMatchObject({
      selectedOfferId: remaUnique.id,
      label: remaUnique.title,
      quantity: 1,
    });

    // Free-text entry untouched
    expect(byId.get(freeTextEntry.id)).toMatchObject({
      kind: "free_text",
      label: "Bagepapir",
      quantity: 3,
      selectedOfferId: null,
    });

    db.close();
  });

  it("applies an alternative plan, skips expired/upcoming/checked/deleted/free-text with exact skippedCount, merges duplicate (offerId, productId), and restores everything via restore-snapshot", async () => {
    const db = createDatabase(":memory:");
    let currentTime = new Date("2026-11-30T10:00:00.000Z");

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [
          makeCircular("rema-c1", "rema-1000", 3),
          makeCircular(
            "rema-next",
            "rema-1000",
            1,
            "2026-12-06T00:00:00.000Z",
            "2026-12-12T23:59:59.000Z",
          ),
        ],
        netto: [makeCircular("netto-c1", "netto", 2)],
        lidl: [makeCircular("lidl-c1", "lidl", 1)],
      },
      {
        "rema-c1": [
          makeOffer("rema-milk", "rema-c1", "rema-1000", "Arla Letmælk 1 l", "1 l", 14),
          makeOffer("rema-cola-alt", "rema-c1", "rema-1000", "Coca-Cola eller Fanta", "1,5 l", 20),
          makeOffer("rema-bread", "rema-c1", "rema-1000", "Kohberg Rugbrød", "500 g", 18),
        ],
        "rema-next": [
          makeOffer(
            "rema-bread-next",
            "rema-next",
            "rema-1000",
            "Kohberg Rugbrød næste uge",
            "500 g",
            12,
            {
              validFrom: "2026-12-06T00:00:00.000Z",
              validTo: "2026-12-12T23:59:59.000Z",
            },
          ),
        ],
        "netto-c1": [
          makeOffer("netto-cola", "netto-c1", "netto", "Coca-Cola 1,5 l", "1,5 l", 12),
          makeOffer("netto-milk", "netto-c1", "netto", "Arla Letmælk 1 l", "1 l", 11),
        ],
        "lidl-c1": [
          makeOffer("lidl-milk", "lidl-c1", "lidl", "Arla Letmælk 1 l", "1 l", 12),
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => currentTime });
    await app.request("/api/sync", { method: "POST" });

    const offersData = (await (
      await app.request("/api/offers?window=all")
    ).json()) as OffersResponse;
    const allOffers = offersData.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    const findOffer = (extId: string) => {
      const found = allOffers.find((o) => o.externalId === extId);
      if (!found) {
        throw new Error(`Missing offer ${extId}`);
      }
      return found;
    };

    const remaMilk = findOffer("rema-milk");
    const nettoMilk = findOffer("netto-milk");
    const lidlMilk = findOffer("lidl-milk");
    const remaColaAlt = findOffer("rema-cola-alt");
    const nettoCola = findOffer("netto-cola");
    const remaBread = findOffer("rema-bread");
    const remaBreadNext = findOffer("rema-bread-next");

    // A checked entry on nettoCola must NOT be merged! Create and check it first
    // so subsequent unchecked POSTs do not merge into it.
    const checkedCola = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: nettoCola.id,
          quantity: 1,
        }),
      })
    ).json()) as ShoppingListEntryDto;
    await app.request(`/api/shopping-list/${checkedCola.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ checked: true }),
    });

    // Two distinct unchecked entries that both resolve to netto-cola (one linked to Cola, one from Alternative Offer with productId=cola)
    const entryA = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: remaColaAlt.id,
          productId: nettoCola.products[0]!.id,
          quantity: 2,
        }),
      })
    ).json()) as ShoppingListEntryDto;

    const entryB = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: nettoCola.id,
          quantity: 3,
        }),
      })
    ).json()) as ShoppingListEntryDto;

    // Milk entry for alternative plan test
    const milkEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: remaMilk.id,
          quantity: 1,
        }),
      })
    ).json()) as ShoppingListEntryDto;

    // Bread entry for upcoming offer skip test
    const breadEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: remaBread.id,
          quantity: 1,
        }),
      })
    ).json()) as ShoppingListEntryDto;

    // Free-text entry
    const freeText = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "free_text",
          label: "Smørrebrød",
          quantity: 1,
        }),
      })
    ).json()) as ShoppingListEntryDto;

    // Verify alternative plan works (Lidl milk instead of Netto milk)
    const planRes = (await (
      await app.request("/api/trip-plan/optimize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eligibleChainIds: ["netto", "lidl"],
          maxChains: 1,
          priorityMode: "max_coverage_then_lowest_total",
        }),
      })
    ).json()) as OptimizeTripPlanResponse;
    const altPlan = planRes.alternatives.find((a) => a.chainIds.includes("lidl"));
    expect(altPlan).toBeDefined();

    // Apply alternative plan + merge collision + skipped entries (upcoming, checked, deleted, free_text)
    const applyRes = await app.request("/api/shopping-list/apply-trip-plan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        assignments: [
          { shoppingListEntryId: milkEntry.id, offerId: lidlMilk.id },
          { shoppingListEntryId: entryA.id, offerId: nettoCola.id },
          { shoppingListEntryId: breadEntry.id, offerId: remaBreadNext.id }, // upcoming -> skip
          { shoppingListEntryId: checkedCola.id, offerId: nettoCola.id }, // checked -> skip
          { shoppingListEntryId: 999999, offerId: nettoMilk.id }, // deleted -> skip
          { shoppingListEntryId: freeText.id, offerId: nettoMilk.id }, // free_text -> skip
        ],
      }),
    });
    expect(applyRes.status).toBe(200);
    const applied = (await applyRes.json()) as ApplyTripPlanResponse;

    expect({
      updatedCount: applied.updatedCount,
      mergedCount: applied.mergedCount,
      skippedCount: applied.skippedCount,
    }).toEqual({
      updatedCount: 2,
      mergedCount: 1,
      skippedCount: 4,
    });
    expect(applied.undoSnapshot.deletedEntries).toHaveLength(1);
    expect(applied.undoSnapshot.deletedEntries[0]?.id).toBe(entryB.id);

    // Older entryA survived with summed quantity 2 + 3 = 5, entryB deleted, checkedCola untouched
    const byIdAfter = new Map(applied.entries.map((e) => [e.id, e]));
    expect(byIdAfter.get(milkEntry.id)).toMatchObject({
      selectedOfferId: lidlMilk.id,
      label: lidlMilk.title,
      quantity: 1,
    });
    expect(byIdAfter.get(entryA.id)).toMatchObject({
      selectedOfferId: nettoCola.id,
      label: nettoCola.title,
      quantity: 5,
    });
    expect(byIdAfter.has(entryB.id)).toBe(false);
    expect(byIdAfter.get(checkedCola.id)).toMatchObject({
      selectedOfferId: nettoCola.id,
      checked: true,
      quantity: 1,
    });
    expect(byIdAfter.get(breadEntry.id)).toMatchObject({
      selectedOfferId: remaBread.id,
      quantity: 1,
    });

    // Now test restore-snapshot -> fully restores original state including deleted entryB!
    const restoreRes = await app.request("/api/shopping-list/restore-snapshot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ undoSnapshot: applied.undoSnapshot }),
    });
    expect(restoreRes.status).toBe(200);
    const restored = (await restoreRes.json()) as ShoppingListResponse;
    const byIdRestored = new Map(restored.entries.map((e) => [e.id, e]));

    expect(byIdRestored.get(milkEntry.id)).toMatchObject({
      selectedOfferId: remaMilk.id,
      label: remaMilk.title,
      quantity: 1,
    });
    expect(byIdRestored.get(entryA.id)).toMatchObject({
      selectedOfferId: remaColaAlt.id,
      label: remaColaAlt.title,
      productId: nettoCola.products[0]!.id,
      quantity: 2,
    });
    expect(byIdRestored.get(entryB.id)).toMatchObject({
      selectedOfferId: nettoCola.id,
      label: nettoCola.title,
      quantity: 3,
    });

    // Advance clock past validTo -> offer is now expired -> skipped with skippedCount=1
    currentTime = new Date("2026-12-06T10:00:00.000Z");
    const expiredApply = (await (
      await app.request("/api/shopping-list/apply-trip-plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          assignments: [
            { shoppingListEntryId: milkEntry.id, offerId: nettoMilk.id },
          ],
        }),
      })
    ).json()) as ApplyTripPlanResponse;
    expect(expiredApply.updatedCount).toBe(0);
    expect(expiredApply.skippedCount).toBe(1);

    // Validation errors return 400
    expect(
      (
        await app.request("/api/shopping-list/apply-trip-plan", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ assignments: "bad" }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request("/api/shopping-list/restore-snapshot", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(400);

    db.close();
  });

  it("keeps category-fallback matching a 3rd offer at another chain after apply switches to a single-product offer, deduplicates duplicate assignments, and keeps live categoryId on product-linked entries", async () => {
    const db = createDatabase(":memory:");
    const now = new Date("2026-11-30T10:00:00.000Z");

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [makeCircular("rema-c1", "rema-1000", 2)],
        netto: [makeCircular("netto-c1", "netto", 1)],
        lidl: [makeCircular("lidl-c1", "lidl", 1)],
      },
      {
        "rema-c1": [
          makeOffer("rema-cola-alt", "rema-c1", "rema-1000", "Coca-Cola eller Fanta", "1,5 l", 20),
          makeOffer("rema-butter", "rema-c1", "rema-1000", "Lurpak Smør 200 g", "200 g", 25),
        ],
        "netto-c1": [
          makeOffer("netto-cola", "netto-c1", "netto", "Coca-Cola 1,5 l", "1,5 l", 15),
        ],
        "lidl-c1": [
          makeOffer("lidl-pepsi", "lidl-c1", "lidl", "Pepsi Max 1,5 l", "1,5 l", 10),
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => now });
    await app.request("/api/sync", { method: "POST" });

    const offersData = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;
    const allOffers = offersData.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    const findOffer = (extId: string) => {
      const found = allOffers.find((o) => o.externalId === extId);
      if (!found) {
        throw new Error(`Missing offer ${extId}`);
      }
      return found;
    };

    const remaColaAlt = findOffer("rema-cola-alt");
    const remaButter = findOffer("rema-butter");
    const nettoCola = findOffer("netto-cola");
    const lidlPepsi = findOffer("lidl-pepsi");

    // Card-added Alternative Offer (productId = null, category-fallback)
    const altEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: remaColaAlt.id,
          quantity: 1,
        }),
      })
    ).json()) as ShoppingListEntryDto;
    expect(altEntry.productId).toBeNull();
    expect(altEntry.categoryId).not.toBeNull();

    // Product-linked entry for testing live categoryId precedence
    const butterEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: remaButter.id,
          quantity: 1,
        }),
      })
    ).json()) as ShoppingListEntryDto;
    expect(butterEntry.productId).not.toBeNull();

    // Apply duplicate assignments for altEntry: last entry (nettoCola) wins and counts once.
    const applyRes = await app.request("/api/shopping-list/apply-trip-plan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        assignments: [
          { shoppingListEntryId: altEntry.id, offerId: "missing-offer" },
          { shoppingListEntryId: altEntry.id, offerId: nettoCola.id },
        ],
      }),
    });
    expect(applyRes.status).toBe(200);
    const applied = (await applyRes.json()) as ApplyTripPlanResponse;
    expect(applied.updatedCount).toBe(1);
    expect(applied.skippedCount).toBe(0);

    // Re-optimize against Lidl only -> even though altEntry now points to single-product
    // nettoCola, its preserved productId=null still triggers category-fallback and matches lidlPepsi!
    const lidlPlan = (await (
      await app.request("/api/trip-plan/optimize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eligibleChainIds: ["lidl"],
          maxChains: 1,
          priorityMode: "max_coverage_then_lowest_total",
        }),
      })
    ).json()) as OptimizeTripPlanResponse;

    const matchedInLidl = lidlPlan.recommendedPlan?.chainGroups
      .flatMap((g) => g.entries)
      .find((e) => e.shoppingListEntryId === altEntry.id);
    expect(matchedInLidl?.assignedOffer.offerId).toBe(lidlPepsi.id);
    expect(matchedInLidl?.productId).toBeNull();

    // Simulate reclassification of the live offer while shopping_list_entries.category_id is stale.
    const liveOfferCategory = db.sqlite!
      .prepare("SELECT category_id FROM offers WHERE id = ?")
      .get(remaButter.id) as { category_id: string };
    const otherCategory = db.sqlite!
      .prepare("SELECT id FROM categories WHERE id != ? LIMIT 1")
      .get(liveOfferCategory.category_id) as { id: string };
    const fallbackOtherCategory = db.sqlite!
      .prepare("SELECT id FROM categories WHERE id != ? LIMIT 1")
      .get(nettoCola.categoryId) as { id: string };

    db.sqlite!
      .prepare("UPDATE shopping_list_entries SET category_id = ? WHERE id = ?")
      .run(otherCategory.id, butterEntry.id);
    db.sqlite!
      .prepare("UPDATE shopping_list_entries SET category_id = ? WHERE id = ?")
      .run(fallbackOtherCategory.id, altEntry.id);

    const listAfter = (await (
      await app.request("/api/shopping-list")
    ).json()) as ShoppingListResponse;
    const byId = new Map(listAfter.entries.map((e) => [e.id, e]));
    expect(byId.get(butterEntry.id)?.categoryId).toBe(
      liveOfferCategory.category_id,
    );
    expect(byId.get(altEntry.id)?.categoryId).toBe(fallbackOtherCategory.id);

    db.close();
  });
});
