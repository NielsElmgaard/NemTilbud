import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  ClearShoppingListResponse,
  OffersResponse,
  ShoppingListEntryDto,
  ShoppingListResponse,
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

describe("NemTilbud Ticket #7 Unified Shopping List API + SQLite seam", () => {
  it("adds offer-backed and free-text entries, preserving clicked Chain and Offer alongside canonical Product and Category links", async () => {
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
        "netto": [
          {
            source: "fake",
            externalId: "netto-w49",
            chainExternalId: "netto",
            label: "Netto Uge 49",
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            isNonFood: false,
            offerCount: 1,
            rawSnapshot: { id: "netto-w49" },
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
            externalId: "rema-pasta",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Barilla pasta",
            description: "3 for 30 kr.\n500 g",
            totalPrice: 30,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 2,
            rawQuantity: null,
            rawSnapshot: { id: "rema-pasta" },
          },
        ],
        "netto-w49": [
          {
            source: "fake",
            externalId: "netto-lurpak",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "LURPAK Smør 250 g",
            description: "250 g",
            totalPrice: 13.5,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "netto-lurpak" },
          },
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => now });
    await app.request("/api/sync", { method: "POST" });

    // Look up the REMA 1000 Lurpak offer (note: Netto is cheaper per kg, 54 vs 60 kr/kg,
    // so REMA is an alternative offer on the same canonical Product).
    const offersRes = await app.request("/api/offers?window=current");
    const offersBody = (await offersRes.json()) as OffersResponse;
    const lurpakGroup = offersBody.groups.find((g) =>
      g.productName.toLowerCase().includes("lurpak"),
    );
    expect(lurpakGroup).toBeDefined();
    expect(lurpakGroup?.bestOffer.chainId).toBe("netto");
    const remaLurpakOffer = lurpakGroup?.alternativeOffers.find(
      (o) => o.chainId === "rema-1000",
    );
    expect(remaLurpakOffer).toBeDefined();

    // Add specifically the REMA 1000 Lurpak Offer to the Shopping List
    const addOfferRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "offer",
        selectedOfferId: remaLurpakOffer!.id,
        quantity: 2,
      }),
    });
    expect(addOfferRes.status).toBe(201);
    const createdOfferEntry = (await addOfferRes.json()) as ShoppingListEntryDto;
    expect(createdOfferEntry).toMatchObject({
      kind: "offer",
      label: "Lurpak smør",
      quantity: 2,
      checked: false,
      selectedOfferId: remaLurpakOffer!.id,
      productId: lurpakGroup!.productId,
      categoryId: "smoer-og-blandingsprodukter",
      categoryName: "Smør & blandingsprodukter",
    });
    expect(createdOfferEntry.selectedOffer).toMatchObject({
      id: remaLurpakOffer!.id,
      chainId: "rema-1000",
      chainName: "REMA 1000",
      title: "Lurpak smør",
      totalPrice: 12,
      unitPriceMin: 60,
      standardUnit: "kg",
      minBuyQuantity: 1,
      packSizeDisplay: "200 g",
    });

    // Adding the same unchecked Offer again increments quantity instead of duplicating
    const addAgainRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "offer",
        selectedOfferId: remaLurpakOffer!.id,
      }),
    });
    expect(addAgainRes.status).toBe(200);
    const incrementedEntry = (await addAgainRes.json()) as ShoppingListEntryDto;
    expect(incrementedEntry.id).toBe(createdOfferEntry.id);
    expect(incrementedEntry.quantity).toBe(3);

    // Add a multi-buy Offer
    const pastaOffer = offersBody.groups
      .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
      .find((o) => o.title.toLowerCase().includes("barilla"));
    expect(pastaOffer).toBeDefined();
    expect(pastaOffer?.minBuyQuantity).toBe(3);
    const addPastaRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "offer",
        selectedOfferId: pastaOffer!.id,
      }),
    });
    expect(addPastaRes.status).toBe(201);
    const pastaEntry = (await addPastaRes.json()) as ShoppingListEntryDto;
    expect(pastaEntry.selectedOffer?.minBuyQuantity).toBe(3);
    expect(pastaEntry.selectedOffer?.totalPrice).toBe(30);

    // Add a free-text non-offer entry alongside offer-backed entries
    const addFreeTextRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "free_text",
        label: "  bagepapir  ",
      }),
    });
    expect(addFreeTextRes.status).toBe(201);
    const freeTextEntry = (await addFreeTextRes.json()) as ShoppingListEntryDto;
    expect(freeTextEntry).toMatchObject({
      kind: "free_text",
      label: "bagepapir",
      quantity: 1,
      checked: false,
      selectedOfferId: null,
      productId: null,
      categoryId: null,
      selectedOffer: null,
      nextWeekWarning: null,
    });

    // GET /api/shopping-list returns all entries and accurate summary
    const listRes = await app.request("/api/shopping-list");
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as ShoppingListResponse;
    expect(listBody.entries).toHaveLength(3);
    expect(listBody.summary).toEqual({
      totalEntries: 3,
      uncheckedEntries: 3,
      checkedEntries: 0,
      offerEntries: 2,
      freeTextEntries: 1,
      warningCount: 0,
    });

    db.close();
  });

  it("supports updating quantities (>= 1), toggling checked state, deleting entries, clearing checked or all entries, and rejects invalid inputs", async () => {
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
            offerCount: 1,
            rawSnapshot: { id: "rema-w49" },
          },
        ],
      },
      {
        "rema-w49": [
          {
            source: "fake",
            externalId: "rema-milk",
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
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "rema-milk" },
          },
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => now });
    await app.request("/api/sync", { method: "POST" });

    const offersBody = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;
    const milkOffer = offersBody.groups[0]!.bestOffer;

    // Add offer entry + two free-text entries
    const milkEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "offer", selectedOfferId: milkOffer.id }),
      })
    ).json()) as ShoppingListEntryDto;

    const yeastEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "free_text", label: "gær", quantity: 2 }),
      })
    ).json()) as ShoppingListEntryDto;

    const bakingPaperEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "free_text", label: "bagepapir" }),
      })
    ).json()) as ShoppingListEntryDto;

    // PATCH quantity and checked state
    const patchMilkRes = await app.request(`/api/shopping-list/${milkEntry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ quantity: 4, checked: true }),
    });
    expect(patchMilkRes.status).toBe(200);
    const patchedMilk = (await patchMilkRes.json()) as ShoppingListEntryDto;
    expect(patchedMilk.quantity).toBe(4);
    expect(patchedMilk.checked).toBe(true);

    // Reject invalid quantities (0, negative, float)
    for (const invalidQty of [0, -2, 1.5]) {
      const badRes = await app.request(`/api/shopping-list/${milkEntry.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ quantity: invalidQty }),
      });
      expect(badRes.status).toBe(400);
    }

    // Reject empty free-text label, unknown offer id, invalid kind, invalid scope
    expect(
      (
        await app.request("/api/shopping-list", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "free_text", label: "   " }),
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await app.request("/api/shopping-list", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "offer", selectedOfferId: "non-existent" }),
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await app.request("/api/shopping-list", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "invalid" }),
        })
      ).status,
    ).toBe(400);

    expect(
      (await app.request("/api/shopping-list", { method: "DELETE" })).status,
    ).toBe(400);

    // Ordering: unchecked entries first, checked entries below
    const beforeClear = (await (
      await app.request("/api/shopping-list")
    ).json()) as ShoppingListResponse;
    expect(beforeClear.entries.map((e) => e.id)).toEqual([
      yeastEntry.id,
      bakingPaperEntry.id,
      milkEntry.id,
    ]);
    expect(beforeClear.summary).toMatchObject({
      totalEntries: 3,
      uncheckedEntries: 2,
      checkedEntries: 1,
    });

    // Adding an already-checked offer again creates a fresh unchecked entry
    const reAddCheckedOfferRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "offer", selectedOfferId: milkOffer.id }),
    });
    expect(reAddCheckedOfferRes.status).toBe(201);
    const freshMilk = (await reAddCheckedOfferRes.json()) as ShoppingListEntryDto;
    expect(freshMilk.id).not.toBe(milkEntry.id);
    expect(freshMilk.checked).toBe(false);

    // Delete individual entry
    const deleteRes = await app.request(
      `/api/shopping-list/${bakingPaperEntry.id}`,
      { method: "DELETE" },
    );
    expect(deleteRes.status).toBe(200);
    expect(
      (
        await app.request(`/api/shopping-list/${bakingPaperEntry.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(404);
    expect(
      (await app.request("/api/shopping-list/not-a-number", { method: "DELETE" }))
        .status,
    ).toBe(400);

    // Clear checked entries only -> removes original checked milkEntry, keeps yeast + freshMilk
    const clearCheckedRes = await app.request(
      "/api/shopping-list?scope=checked",
      { method: "DELETE" },
    );
    expect(clearCheckedRes.status).toBe(200);
    const clearCheckedBody =
      (await clearCheckedRes.json()) as ClearShoppingListResponse;
    expect(clearCheckedBody).toEqual({ deletedCount: 1, scope: "checked" });

    const afterClearChecked = (await (
      await app.request("/api/shopping-list")
    ).json()) as ShoppingListResponse;
    expect(afterClearChecked.entries.map((e) => e.id)).toEqual([
      yeastEntry.id,
      freshMilk.id,
    ]);

    // Clear all entries
    const clearAllRes = await app.request("/api/shopping-list?scope=all", {
      method: "DELETE",
    });
    expect(clearAllRes.status).toBe(200);
    const clearAllBody = (await clearAllRes.json()) as ClearShoppingListResponse;
    expect(clearAllBody).toEqual({ deletedCount: 2, scope: "all" });

    const afterClearAll = (await (
      await app.request("/api/shopping-list")
    ).json()) as ShoppingListResponse;
    expect(afterClearAll.entries).toHaveLength(0);
    expect(afterClearAll.summary.totalEntries).toBe(0);

    db.close();
  });

  it("propagates exact-Product and soft-Category Next-Week Warnings onto offer-backed Shopping List entries, scoped to active Chains and Clock", async () => {
    const db = createDatabase(":memory:");
    let currentTime = new Date("2026-11-30T10:00:00.000Z");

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
        "netto": [
          {
            source: "fake",
            externalId: "netto-w50",
            chainExternalId: "netto",
            label: "Netto Uge 50",
            validFrom: "2026-12-05T23:00:00.000Z",
            validTo: "2026-12-12T22:59:59.000Z",
            publishedAt: "2026-11-30T08:00:00.000Z",
            isNonFood: false,
            offerCount: 1,
            rawSnapshot: { id: "netto-w50" },
          },
        ],
        "lidl": [
          {
            source: "fake",
            externalId: "lidl-w50",
            chainExternalId: "lidl",
            label: "Lidl Uge 50",
            validFrom: "2026-12-06T00:00:00.000Z",
            validTo: "2026-12-12T23:59:59.000Z",
            publishedAt: "2026-11-30T08:00:00.000Z",
            isNonFood: false,
            offerCount: 1,
            rawSnapshot: { id: "lidl-w50" },
          },
        ],
      },
      {
        "rema-w49": [
          // Lurpak 60 kr/kg -> exact-Product cheaper at Netto next week (44 kr/kg)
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
          // Merrild coffee 100 kr/kg -> soft Category hint from Gevalia at Lidl next week (75 kr/kg)
          {
            source: "fake",
            externalId: "rema-merrild",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Merrild mellemristet kaffe",
            description: "400 g",
            totalPrice: 40,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 2,
            rawQuantity: null,
            rawSnapshot: { id: "rema-merrild" },
          },
        ],
        "netto-w50": [
          {
            source: "fake",
            externalId: "netto-lurpak",
            circularExternalId: "netto-w50",
            chainExternalId: "netto",
            title: "LURPAK Smør",
            description: "250 g",
            totalPrice: 11,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-12-05T23:00:00.000Z",
            validTo: "2026-12-12T22:59:59.000Z",
            publishedAt: "2026-11-30T08:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "netto-lurpak" },
          },
        ],
        "lidl-w50": [
          {
            source: "fake",
            externalId: "lidl-gevalia",
            circularExternalId: "lidl-w50",
            chainExternalId: "lidl",
            title: "Gevalia mellemristet kaffe",
            description: "400 g",
            totalPrice: 30,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-12-06T00:00:00.000Z",
            validTo: "2026-12-12T23:59:59.000Z",
            publishedAt: "2026-11-30T08:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "lidl-gevalia" },
          },
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => currentTime });
    await app.request("/api/sync", { method: "POST" });

    const offersBody = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;
    const allOffers = offersBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    const lurpakOffer = allOffers.find((o) =>
      o.title.toLowerCase().includes("lurpak"),
    )!;
    const merrildOffer = allOffers.find((o) =>
      o.title.toLowerCase().includes("merrild"),
    )!;

    await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "offer", selectedOfferId: lurpakOffer.id }),
    });
    await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "offer", selectedOfferId: merrildOffer.id }),
    });
    await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "free_text", label: "bagepapir" }),
    });

    // With default active chains (all 5 chains): both warnings surface
    const listAll = (await (
      await app.request("/api/shopping-list")
    ).json()) as ShoppingListResponse;
    expect(listAll.summary.warningCount).toBe(2);

    const lurpakEntry = listAll.entries.find(
      (e) => e.selectedOfferId === lurpakOffer.id,
    );
    expect(lurpakEntry?.nextWeekWarning).toMatchObject({
      kind: "product",
      upcomingChainId: "netto",
      upcomingUnitPriceMin: 44,
      savingsPerUnit: 16,
    });

    const merrildEntry = listAll.entries.find(
      (e) => e.selectedOfferId === merrildOffer.id,
    );
    expect(merrildEntry?.nextWeekWarning).toMatchObject({
      kind: "category",
      upcomingChainId: "lidl",
      upcomingUnitPriceMin: 75,
      savingsPerUnit: 25,
    });

    const freeTextEntry = listAll.entries.find((e) => e.kind === "free_text");
    expect(freeTextEntry?.nextWeekWarning).toBeNull();

    // Scoping active Chains via ?chainIds=rema-1000,netto hides Lidl's Category hint while keeping Netto's Product warning
    const listScoped = (await (
      await app.request("/api/shopping-list?chainIds=rema-1000,netto")
    ).json()) as ShoppingListResponse;
    expect(listScoped.summary.warningCount).toBe(1);
    expect(
      listScoped.entries.find((e) => e.selectedOfferId === lurpakOffer.id)
        ?.nextWeekWarning?.kind,
    ).toBe("product");
    expect(
      listScoped.entries.find((e) => e.selectedOfferId === merrildOffer.id)
        ?.nextWeekWarning,
    ).toBeNull();

    // Updating default active chains in settings to only REMA 1000 hides both warnings when chainIds param is omitted
    await app.request("/api/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ defaultChainIds: ["rema-1000"] }),
    });
    const listRemaOnly = (await (
      await app.request("/api/shopping-list")
    ).json()) as ShoppingListResponse;
    expect(listRemaOnly.summary.warningCount).toBe(0);

    // Advance Clock past next week's start -> current offers are now expired -> no warnings
    currentTime = new Date("2026-12-07T10:00:00.000Z");
    const listNextWeek = (await (
      await app.request("/api/shopping-list?chainIds=rema-1000,netto,lidl")
    ).json()) as ShoppingListResponse;
    expect(listNextWeek.summary.warningCount).toBe(0);
    expect(
      listNextWeek.entries.find((e) => e.selectedOfferId === lurpakOffer.id)
        ?.selectedOffer?.isExpired,
    ).toBe(true);

    db.close();
  });

  it("edits free-text label and links a free-text entry to a single-product Offer in-place, preserving quantity and validating offer existence", async () => {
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
            offerCount: 1,
            rawSnapshot: { id: "rema-w49" },
          },
        ],
      },
      {
        "rema-w49": [
          {
            source: "fake",
            externalId: "rema-milk",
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
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "rema-milk" },
          },
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => now });
    await app.request("/api/sync", { method: "POST" });

    const offersBody = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;
    const milkGroup = offersBody.groups[0]!;
    const milkOffer = milkGroup.bestOffer;

    const freeTextEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "free_text", label: "mælk", quantity: 3 }),
      })
    ).json()) as ShoppingListEntryDto;

    // 1. Edit label
    const renamedRes = await app.request(`/api/shopping-list/${freeTextEntry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "  øko letmælk  " }),
    });
    expect(renamedRes.status).toBe(200);
    const renamed = (await renamedRes.json()) as ShoppingListEntryDto;
    expect(renamed).toMatchObject({
      id: freeTextEntry.id,
      kind: "free_text",
      label: "øko letmælk",
      quantity: 3,
      selectedOfferId: null,
    });

    // Reject empty label
    const badLabelRes = await app.request(`/api/shopping-list/${freeTextEntry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "   " }),
    });
    expect(badLabelRes.status).toBe(400);

    // Reject unknown selectedOfferId
    const missingOfferRes = await app.request(`/api/shopping-list/${freeTextEntry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ selectedOfferId: "does-not-exist" }),
    });
    expect(missingOfferRes.status).toBe(404);

    // Reject blank selectedOfferId
    const blankOfferRes = await app.request(`/api/shopping-list/${freeTextEntry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ selectedOfferId: "   " }),
    });
    expect(blankOfferRes.status).toBe(400);

    // Reject productId without selectedOfferId
    const productWithoutOfferRes = await app.request(
      `/api/shopping-list/${freeTextEntry.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ productId: milkGroup.productId }),
      },
    );
    expect(productWithoutOfferRes.status).toBe(400);

    // 2. Link free-text entry to the Offer in-place
    const linkedRes = await app.request(`/api/shopping-list/${freeTextEntry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ selectedOfferId: milkOffer.id }),
    });
    expect(linkedRes.status).toBe(200);
    const linked = (await linkedRes.json()) as ShoppingListEntryDto;
    expect(linked).toMatchObject({
      id: freeTextEntry.id,
      kind: "offer",
      label: "Arla letmælk",
      quantity: 3,
      checked: false,
      selectedOfferId: milkOffer.id,
      productId: milkGroup.productId,
      categoryId: milkGroup.categoryId,
    });
    expect(linked.selectedOffer).toMatchObject({
      id: milkOffer.id,
      chainId: "rema-1000",
      totalPrice: 10,
    });

    db.close();
  });

  it("validates productId for Alternative Offers on PATCH, switches offers in-place, merges duplicate unchecked entries, and never merges checked entries", async () => {
    const db = createDatabase(":memory:");
    const now = new Date("2026-11-30T10:00:00.000Z");

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [
          {
            source: "fake",
            externalId: "rema-w48",
            chainExternalId: "rema-1000",
            label: "REMA 1000 Uge 48",
            validFrom: "2026-11-21T23:00:00.000Z",
            validTo: "2026-11-28T22:59:59.000Z",
            publishedAt: "2026-11-18T10:00:00.000Z",
            isNonFood: false,
            offerCount: 1,
            rawSnapshot: { id: "rema-w48" },
          },
          {
            source: "fake",
            externalId: "rema-w49",
            chainExternalId: "rema-1000",
            label: "REMA 1000 Uge 49",
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            isNonFood: false,
            offerCount: 1,
            rawSnapshot: { id: "rema-w49" },
          },
        ],
      },
      {
        "rema-w48": [
          {
            source: "fake",
            externalId: "rema-old-soda",
            circularExternalId: "rema-w48",
            chainExternalId: "rema-1000",
            title: "Coca-Cola",
            description: "1,5 l",
            totalPrice: 15,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-21T23:00:00.000Z",
            validTo: "2026-11-28T22:59:59.000Z",
            publishedAt: "2026-11-18T10:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "rema-old-soda" },
          },
        ],
        "rema-w49": [
          {
            source: "fake",
            externalId: "rema-alt-soda",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Coca-Cola eller Fanta",
            description: "1,5 l",
            totalPrice: 12,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "rema-alt-soda" },
          },
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => now });
    await app.request("/api/sync", { method: "POST" });

    const allOffersBody = (await (
      await app.request("/api/offers?window=all")
    ).json()) as OffersResponse;
    const allOffers = allOffersBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    const expiredCola = allOffers.find((o) => o.externalId === "rema-old-soda")!;
    const altSodaOffer = allOffers.find((o) => o.externalId === "rema-alt-soda")!;
    expect(altSodaOffer.products.length).toBe(2);
    const colaProduct = altSodaOffer.products.find((p) =>
      p.name.toLowerCase().includes("coca"),
    )!;
    const fantaProduct = altSodaOffer.products.find((p) =>
      p.name.toLowerCase().includes("fanta"),
    )!;

    // Seed: expired Coca-Cola entry (qty 2) + free-text entry (qty 1) + checked Coca-Cola alt entry (qty 5)
    const expiredEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: expiredCola.id,
          quantity: 2,
        }),
      })
    ).json()) as ShoppingListEntryDto;

    const freeTextEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "free_text",
          label: "cola",
          quantity: 1,
        }),
      })
    ).json()) as ShoppingListEntryDto;

    const checkedEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: altSodaOffer.id,
          productId: colaProduct.id,
          quantity: 5,
        }),
      })
    ).json()) as ShoppingListEntryDto;
    await app.request(`/api/shopping-list/${checkedEntry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ checked: true }),
    });

    // Reject invalid productId on Alternative Offer (400)
    const badProductRes = await app.request(`/api/shopping-list/${expiredEntry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        selectedOfferId: altSodaOffer.id,
        productId: "prod:not-in-offer",
      }),
    });
    expect(badProductRes.status).toBe(400);

    // Switch expired Coca-Cola to Alternative Offer with specific productId (does NOT merge with checkedEntry)
    const switchedRes = await app.request(`/api/shopping-list/${expiredEntry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        selectedOfferId: altSodaOffer.id,
        productId: colaProduct.id,
      }),
    });
    expect(switchedRes.status).toBe(200);
    const switched = (await switchedRes.json()) as ShoppingListEntryDto;
    expect(switched).toMatchObject({
      id: expiredEntry.id,
      kind: "offer",
      label: altSodaOffer.title,
      quantity: 2,
      checked: false,
      selectedOfferId: altSodaOffer.id,
      productId: colaProduct.id,
    });

    // Link free-text entry to the same (altSodaOffer, fantaProduct) -> different productId, stays separate
    const fantaRes = await app.request(`/api/shopping-list/${freeTextEntry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        selectedOfferId: altSodaOffer.id,
        productId: fantaProduct.id,
      }),
    });
    expect(fantaRes.status).toBe(200);
    const fantaEntry = (await fantaRes.json()) as ShoppingListEntryDto;
    expect(fantaEntry.id).toBe(freeTextEntry.id);
    expect(fantaEntry.productId).toBe(fantaProduct.id);
    expect(fantaEntry.quantity).toBe(1);

    // Switch fantaEntry to (altSodaOffer, colaProduct) -> merges into unchecked switched entry (qty 2 + 1 = 3)
    const mergedRes = await app.request(`/api/shopping-list/${fantaEntry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        selectedOfferId: altSodaOffer.id,
        productId: colaProduct.id,
      }),
    });
    expect(mergedRes.status).toBe(200);
    const merged = (await mergedRes.json()) as ShoppingListEntryDto;
    expect(merged).toMatchObject({
      id: switched.id,
      quantity: 3,
      checked: false,
      selectedOfferId: altSodaOffer.id,
      productId: colaProduct.id,
    });

    // List now contains only the merged unchecked entry (qty 3) and the untouched checked entry (qty 5)
    const listBody = (await (
      await app.request("/api/shopping-list")
    ).json()) as ShoppingListResponse;
    expect(listBody.entries).toHaveLength(2);
    expect(listBody.entries.map((e) => ({ id: e.id, qty: e.quantity, checked: e.checked }))).toEqual([
      { id: switched.id, qty: 3, checked: false },
      { id: checkedEntry.id, qty: 5, checked: true },
    ]);

    db.close();
  });
});
