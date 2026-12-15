import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type { OffersResponse } from "../../src/shared/types.js";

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

describe("NemTilbud Ticket #5 Next-Week Warnings API + SQLite seam", () => {
  it("attaches a strong exact-Product Next-Week Warning when an upcoming Offer sells the same Product at a strictly lower Unit Price", async () => {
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
            externalId: "netto-w50",
            chainExternalId: "netto",
            label: "Netto Uge 50",
            validFrom: "2026-12-05T23:00:00.000Z",
            validTo: "2026-12-12T22:59:59.000Z",
            publishedAt: "2026-11-30T08:00:00.000Z",
            isNonFood: false,
            offerCount: 2,
            rawSnapshot: { id: "netto-w50" },
          },
        ],
      },
      {
        "rema-w49": [
          {
            source: "fake",
            externalId: "rema-lurpak-w49",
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
            rawSnapshot: { id: "rema-lurpak-w49" },
          },
          {
            source: "fake",
            externalId: "rema-havregryn-w49",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Ota Solgryn havregryn",
            description: "1000 g",
            totalPrice: 15,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 2,
            rawQuantity: null,
            rawSnapshot: { id: "rema-havregryn-w49" },
          },
        ],
        "netto-w50": [
          {
            source: "fake",
            externalId: "netto-lurpak-w50",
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
            rawSnapshot: { id: "netto-lurpak-w50" },
          },
          {
            source: "fake",
            externalId: "netto-havregryn-w50",
            circularExternalId: "netto-w50",
            chainExternalId: "netto",
            title: "Ota Solgryn havregryn",
            description: "1000 g",
            totalPrice: 15,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-12-05T23:00:00.000Z",
            validTo: "2026-12-12T22:59:59.000Z",
            publishedAt: "2026-11-30T08:00:00.000Z",
            circularPage: 2,
            rawQuantity: null,
            rawSnapshot: { id: "netto-havregryn-w50" },
          },
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => now });
    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);

    const currentRes = await app.request(
      "/api/offers?window=current&chainIds=rema-1000,netto",
    );
    expect(currentRes.status).toBe(200);
    const currentBody = (await currentRes.json()) as OffersResponse;

    const lurpakGroup = currentBody.groups.find((g) =>
      g.productName.toLowerCase().includes("lurpak"),
    );
    expect(lurpakGroup).toBeDefined();
    // Current: 12 kr / 0.2 kg = 60 kr/kg; Upcoming Netto: 11 kr / 0.25 kg = 44 kr/kg
    expect(lurpakGroup?.bestOffer.unitPriceMin).toBe(60);
    expect(lurpakGroup?.nextWeekWarning).toMatchObject({
      kind: "product",
      upcomingChainId: "netto",
      upcomingChainName: "Netto",
      upcomingValidFrom: "2026-12-05T23:00:00.000Z",
      upcomingTotalPrice: 11,
      upcomingUnitPriceMin: 44,
      upcomingStandardUnit: "kg",
      savingsPerUnit: 16,
    });
    expect(lurpakGroup?.bestOffer.nextWeekWarning).toEqual(
      lurpakGroup?.nextWeekWarning,
    );

    // Equal Unit Price (15 kr/kg vs 15 kr/kg) must NOT trigger a warning
    const oatsGroup = currentBody.groups.find((g) =>
      g.bestOffer.title.toLowerCase().includes("havregryn"),
    );
    expect(oatsGroup).toBeDefined();
    expect(oatsGroup?.nextWeekWarning).toBeNull();
    expect(oatsGroup?.bestOffer.nextWeekWarning).toBeNull();

    // Upcoming view offers must NOT carry next-week warnings themselves
    const upcomingRes = await app.request(
      "/api/offers?window=upcoming&chainIds=rema-1000,netto",
    );
    expect(upcomingRes.status).toBe(200);
    const upcomingBody = (await upcomingRes.json()) as OffersResponse;
    expect(upcomingBody.groups.length).toBeGreaterThan(0);
    for (const group of upcomingBody.groups) {
      expect(group.nextWeekWarning).toBeNull();
      expect(group.bestOffer.nextWeekWarning).toBeNull();
    }

    db.close();
  });

  it("attaches a softer Category-level Next-Week Warning for a different cheaper Product in the same Category, respects standardUnit, and gives exact-Product precedence", async () => {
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
            offerCount: 3,
            rawSnapshot: { id: "lidl-w50" },
          },
        ],
      },
      {
        "rema-w49": [
          // Current butter 1: Lurpak Smør at 60 kr/kg (no cheaper Lurpak upcoming, but cheaper Kærgården upcoming in same category!)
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
          // Current coffee: Merrild kaffe at 100 kr/kg — next week BOTH Merrild (85 kr/kg) AND Gevalia (75 kr/kg) are upcoming -> exact-Product MUST win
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
          // Current eggs priced per stk: 2.50 kr/stk (10 stk for 25 kr) — upcoming eggs priced per kg must NOT falsely match
          {
            source: "fake",
            externalId: "rema-eggs",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Danske skrabeæg",
            description: "10 stk.",
            totalPrice: 25,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 3,
            rawQuantity: null,
            rawSnapshot: { id: "rema-eggs" },
          },
        ],
        "lidl-w50": [
          // Different product in Smør & blandingsprodukter: Kærgården at 45 kr/kg (< 60 kr/kg)
          {
            source: "fake",
            externalId: "lidl-kaergaarden",
            circularExternalId: "lidl-w50",
            chainExternalId: "lidl",
            title: "Arla Kærgården original",
            description: "200 g",
            totalPrice: 9,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-12-06T00:00:00.000Z",
            validTo: "2026-12-12T23:59:59.000Z",
            publishedAt: "2026-11-30T08:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "lidl-kaergaarden" },
          },
          // Exact product Merrild kaffe at 85 kr/kg (34 kr / 0.4 kg)
          {
            source: "fake",
            externalId: "lidl-merrild",
            circularExternalId: "lidl-w50",
            chainExternalId: "lidl",
            title: "Merrild mellemristet kaffe",
            description: "400 g",
            totalPrice: 34,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-12-06T00:00:00.000Z",
            validTo: "2026-12-12T23:59:59.000Z",
            publishedAt: "2026-11-30T08:00:00.000Z",
            circularPage: 2,
            rawQuantity: null,
            rawSnapshot: { id: "lidl-merrild" },
          },
          // Different coffee Gevalia at 75 kr/kg (30 kr / 0.4 kg) — cheaper in category, but Merrild exact match should take precedence for Merrild!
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
            circularPage: 3,
            rawQuantity: null,
            rawSnapshot: { id: "lidl-gevalia" },
          },
          // Upcoming eggs priced per kg (2 kr/kg) — numerically smaller than 2.50 kr/stk, but different standardUnit so must NOT trigger!
          {
            source: "fake",
            externalId: "lidl-eggs-kg",
            circularExternalId: "lidl-w50",
            chainExternalId: "lidl",
            title: "Økologiske skrabeæg",
            description: "1 kg",
            totalPrice: 2,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-12-06T00:00:00.000Z",
            validTo: "2026-12-12T23:59:59.000Z",
            publishedAt: "2026-11-30T08:00:00.000Z",
            circularPage: 4,
            rawQuantity: null,
            rawSnapshot: { id: "lidl-eggs-kg" },
          },
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => now });
    await app.request("/api/sync", { method: "POST" });

    const res = await app.request(
      "/api/offers?window=current&chainIds=rema-1000,lidl",
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as OffersResponse;

    // 1. Lurpak gets soft Category hint pointing to Lidl Kærgården (45 kr/kg vs 60 kr/kg)
    const lurpakGroup = body.groups.find((g) =>
      g.bestOffer.title.toLowerCase().includes("lurpak"),
    );
    expect(lurpakGroup).toBeDefined();
    expect(lurpakGroup?.nextWeekWarning).toMatchObject({
      kind: "category",
      upcomingChainId: "lidl",
      upcomingChainName: "Lidl",
      upcomingValidFrom: "2026-12-06T00:00:00.000Z",
      upcomingTotalPrice: 9,
      upcomingUnitPriceMin: 45,
      upcomingStandardUnit: "kg",
      savingsPerUnit: 15,
    });
    expect(lurpakGroup?.nextWeekWarning?.upcomingProductId).not.toBe(
      lurpakGroup?.productId,
    );

    // 2. Merrild gets exact-Product warning (85 kr/kg) even though Gevalia is 75 kr/kg in same category
    const merrildGroup = body.groups.find((g) =>
      g.bestOffer.title.toLowerCase().includes("merrild"),
    );
    expect(merrildGroup).toBeDefined();
    expect(merrildGroup?.nextWeekWarning).toMatchObject({
      kind: "product",
      upcomingChainId: "lidl",
      upcomingUnitPriceMin: 85,
      upcomingStandardUnit: "kg",
      savingsPerUnit: 15,
    });

    // 3. Skrabeæg (kr/stk) has no warning (no upcoming kr/stk offer in Skrabeæg & æg)
    const eggsGroup = body.groups.find((g) =>
      g.bestOffer.title.toLowerCase().includes("skrabeæg"),
    );
    expect(eggsGroup).toBeDefined();
    expect(eggsGroup?.nextWeekWarning).toBeNull();

    db.close();
  });

  it("triggers Next-Week Warnings identically for mid-week future-starting Offers inside a current Circular and clears them once Clock advances", async () => {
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
      },
      {
        "rema-w49": [
          // Currently valid Monday–Saturday: Kærgården 200 g for 14 kr (70 kr/kg)
          {
            source: "fake",
            externalId: "rema-kaergaarden-mon",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Arla Kærgården",
            description: "200 g",
            totalPrice: 14,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "rema-kaergaarden-mon" },
          },
          // Mid-week drop INSIDE the same current Circular, starting Thu Dec 3: Kærgården 200 g for 10 kr (50 kr/kg)
          {
            source: "fake",
            externalId: "rema-kaergaarden-midweek",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Arla Kærgården",
            description: "200 g",
            totalPrice: 10,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-12-02T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 27,
            rawQuantity: null,
            rawSnapshot: { id: "rema-kaergaarden-midweek" },
          },
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => currentTime });
    await app.request("/api/sync", { method: "POST" });

    // On Monday Nov 30: mid-week offer is upcoming -> triggers exact-Product warning
    const mondayRes = await app.request(
      "/api/offers?window=current&chainIds=rema-1000",
    );
    const mondayBody = (await mondayRes.json()) as OffersResponse;
    expect(mondayBody.groups).toHaveLength(1);
    expect(mondayBody.groups[0]?.bestOffer.unitPriceMin).toBe(70);
    expect(mondayBody.groups[0]?.nextWeekWarning).toMatchObject({
      kind: "product",
      upcomingChainId: "rema-1000",
      upcomingChainName: "REMA 1000",
      upcomingValidFrom: "2026-12-02T23:00:00.000Z",
      upcomingTotalPrice: 10,
      upcomingUnitPriceMin: 50,
      upcomingStandardUnit: "kg",
      savingsPerUnit: 20,
    });

    // Advance Clock to Thursday Dec 3: mid-week offer is now current (bestOffer = 50 kr/kg) -> no warning
    currentTime = new Date("2026-12-03T10:00:00.000Z");
    const thursdayRes = await app.request(
      "/api/offers?window=current&chainIds=rema-1000",
    );
    const thursdayBody = (await thursdayRes.json()) as OffersResponse;
    expect(thursdayBody.groups).toHaveLength(1);
    expect(thursdayBody.groups[0]?.bestOffer.unitPriceMin).toBe(50);
    expect(thursdayBody.groups[0]?.nextWeekWarning).toBeNull();

    db.close();
  });

  it("scopes Next-Week Warnings strictly to active Chains and respects includeNonFood", async () => {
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
          {
            source: "fake",
            externalId: "netto-w50-nonfood",
            chainExternalId: "netto",
            label: "Netto Uge 50 Nonfood",
            validFrom: "2026-12-05T23:00:00.000Z",
            validTo: "2026-12-12T22:59:59.000Z",
            publishedAt: "2026-11-30T08:00:00.000Z",
            isNonFood: true,
            offerCount: 1,
            rawSnapshot: { id: "netto-w50-nonfood" },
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
            offerCount: 2,
            rawSnapshot: { id: "lidl-w50" },
          },
        ],
      },
      {
        "rema-w49": [
          // REMA current: Lurpak Smør 64 kr/kg (16 kr / 250 g)
          {
            source: "fake",
            externalId: "rema-lurpak",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Lurpak smør",
            description: "250 g",
            totalPrice: 16,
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
          // REMA current non-food Offer at 25 kr/stk (hidden when includeNonFood=false)
          {
            source: "fake",
            externalId: "rema-nonfood-box",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Opbevaringsboks",
            description: "2 stk.",
            totalPrice: 50,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 2,
            rawQuantity: null,
            rawSnapshot: { id: "rema-nonfood-box" },
          },
        ],
        "netto-w49": [
          // Netto current: Lurpak Smør 54 kr/kg (13.50 kr / 250 g) — cheaper today than Lidl next week!
          {
            source: "fake",
            externalId: "netto-lurpak",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Lurpak smør",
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
        "netto-w50-nonfood": [
          // Nonfood upcoming offer at 10 kr/stk (must be ignored when includeNonFood=false)
          {
            source: "fake",
            externalId: "netto-nonfood-box",
            circularExternalId: "netto-w50-nonfood",
            chainExternalId: "netto",
            title: "Opbevaringsboks",
            description: "2 stk.",
            totalPrice: 20,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-12-05T23:00:00.000Z",
            validTo: "2026-12-12T22:59:59.000Z",
            publishedAt: "2026-11-30T08:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "netto-nonfood-box" },
          },
        ],
        "lidl-w50": [
          // Lidl next week: Lurpak Smør 58 kr/kg (14.50 kr / 250 g) — cheaper than REMA (64), NOT cheaper than Netto (54)
          {
            source: "fake",
            externalId: "lidl-lurpak",
            circularExternalId: "lidl-w50",
            chainExternalId: "lidl",
            title: "Lurpak smør",
            description: "250 g",
            totalPrice: 14.5,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-12-06T00:00:00.000Z",
            validTo: "2026-12-12T23:59:59.000Z",
            publishedAt: "2026-11-30T08:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "lidl-lurpak" },
          },
          // Lidl next week: Kærgården 40 kr/kg — cheaper category substitute, ONLY when Lidl is active
          {
            source: "fake",
            externalId: "lidl-kaergaarden",
            circularExternalId: "lidl-w50",
            chainExternalId: "lidl",
            title: "Arla Kærgården",
            description: "250 g",
            totalPrice: 10,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-12-06T00:00:00.000Z",
            validTo: "2026-12-12T23:59:59.000Z",
            publishedAt: "2026-11-30T08:00:00.000Z",
            circularPage: 2,
            rawQuantity: null,
            rawSnapshot: { id: "lidl-kaergaarden" },
          },
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => now });
    await app.request("/api/sync", { method: "POST" });

    // 1. Only REMA active (Lidl inactive, includeNonFood=false): NO warning at all!
    const remaOnlyRes = await app.request(
      "/api/offers?window=current&chainIds=rema-1000&includeNonFood=false",
    );
    const remaOnlyBody = (await remaOnlyRes.json()) as OffersResponse;
    expect(remaOnlyBody.groups).toHaveLength(1);
    expect(remaOnlyBody.groups[0]?.bestOffer.chainId).toBe("rema-1000");
    expect(remaOnlyBody.groups[0]?.nextWeekWarning).toBeNull();

    // 2. REMA + Lidl active (Netto inactive): REMA (64) is bestOffer -> Lidl Lurpak (58) triggers exact-Product warning!
    const remaLidlRes = await app.request(
      "/api/offers?window=current&chainIds=rema-1000,lidl&includeNonFood=false",
    );
    const remaLidlBody = (await remaLidlRes.json()) as OffersResponse;
    expect(remaLidlBody.groups).toHaveLength(1);
    expect(remaLidlBody.groups[0]?.bestOffer.chainId).toBe("rema-1000");
    expect(remaLidlBody.groups[0]?.nextWeekWarning).toMatchObject({
      kind: "product",
      upcomingChainId: "lidl",
      upcomingUnitPriceMin: 58,
    });

    // 3. REMA + Netto + Lidl active: Netto (54) is bestOffer -> Lidl Lurpak (58) is NOT cheaper than 54,
    //    so exact-Product warning does NOT trigger on bestOffer, while Lidl Kærgården (40) triggers soft Category hint on bestOffer,
    //    AND alternativeOffer (REMA 64) still knows about Lidl Lurpak (58)!
    const allThreeRes = await app.request(
      "/api/offers?window=current&chainIds=rema-1000,netto,lidl&includeNonFood=false",
    );
    const allThreeBody = (await allThreeRes.json()) as OffersResponse;
    expect(allThreeBody.groups).toHaveLength(1);
    expect(allThreeBody.groups[0]?.bestOffer.chainId).toBe("netto");
    expect(allThreeBody.groups[0]?.nextWeekWarning).toMatchObject({
      kind: "category",
      upcomingChainId: "lidl",
      upcomingUnitPriceMin: 40,
    });
    expect(allThreeBody.groups[0]?.alternativeOffers[0]?.chainId).toBe("rema-1000");
    expect(allThreeBody.groups[0]?.alternativeOffers[0]?.nextWeekWarning).toMatchObject({
      kind: "product",
      upcomingChainId: "lidl",
      upcomingUnitPriceMin: 58,
    });

    // 4. REMA + Netto active (Lidl inactive, includeNonFood=false): non-food Netto upcoming Offer is excluded,
    //    while includeNonFood=true reveals the non-food Product and its Next-Week Warning
    const remaNettoRes = await app.request(
      "/api/offers?window=current&chainIds=rema-1000,netto&includeNonFood=false",
    );
    const remaNettoBody = (await remaNettoRes.json()) as OffersResponse;
    expect(remaNettoBody.groups).toHaveLength(1);
    expect(remaNettoBody.groups[0]?.nextWeekWarning).toBeNull();

    const remaNettoWithNonFoodRes = await app.request(
      "/api/offers?window=current&chainIds=rema-1000,netto&includeNonFood=true",
    );
    const remaNettoWithNonFoodBody =
      (await remaNettoWithNonFoodRes.json()) as OffersResponse;
    expect(remaNettoWithNonFoodBody.groups).toHaveLength(2);
    const nonFoodGroup = remaNettoWithNonFoodBody.groups.find(
      (g) => g.bestOffer.externalId === "rema-nonfood-box",
    );
    expect(nonFoodGroup?.nextWeekWarning).toMatchObject({
      kind: "product",
      upcomingChainId: "netto",
      upcomingUnitPriceMin: 10,
    });

    db.close();
  });
});
