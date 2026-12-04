import { describe, expect, it } from "vitest";
import fixture from "../fixtures/tjek-v2.json" with { type: "json" };
import { TjekDataSource } from "../../src/server/ingestion/tjek-data-source.js";

describe("TjekDataSource (adapter seam)", () => {
  it("filters out zero-offer and >16-day circulars, flags non-food circulars, and normalizes fields", async () => {
    const requestedUrls: string[] = [];
    const requestedHeaders: Array<HeadersInit | undefined> = [];

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      requestedHeaders.push(init?.headers);

      const parsed = new URL(url);
      const dealerId = parsed.searchParams.get("dealer_ids") ?? "";
      const catalogs =
        (fixture.catalogsByDealerId as Record<string, unknown[]>)[dealerId] ?? [];

      return new Response(JSON.stringify(catalogs), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const source = new TjekDataSource({ fetch: fakeFetch });
    const circulars = await source.fetchCirculars(["11deC", "9ba51", "71c90"]);

    expect(requestedUrls).toHaveLength(3);
    expect(requestedUrls[0]).toContain("/v2/catalogs");
    expect(requestedUrls[0]).toContain("dealer_ids=11deC");
    expect(new Headers(requestedHeaders[0]).get("user-agent")).toContain(
      "NemTilbud",
    );

    expect(circulars.map((c) => c.externalId)).toEqual([
      "RgqFXMK4",
      "C9AnLlYi",
      "LhRR3Hq1",
      "rychyFmb",
    ]);

    const remaCircular = circulars.find((c) => c.externalId === "RgqFXMK4");
    expect(remaCircular).toMatchObject({
      externalId: "RgqFXMK4",
      chainExternalId: "11deC",
      label: "Uge 49",
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T11:00:00.000Z",
      isNonFood: false,
      offerCount: 131,
    });
    expect(remaCircular?.rawSnapshot).toBeTruthy();

    const nettoNonFood = circulars.find((c) => c.externalId === "LhRR3Hq1");
    expect(nettoNonFood?.isNonFood).toBe(true);

    const nettoFood = circulars.find((c) => c.externalId === "C9AnLlYi");
    expect(nettoFood?.isNonFood).toBe(false);
  });

  it("paginates /v2/offers with limit=100 and maps real Tjek offer fields including mid-week start dates", async () => {
    const requestedOffsets: string[] = [];

    // Page 1: 100 items (first is real REMA current offer, rest synthetic copies with unique IDs)
    const page1 = [
      fixture.offersSample.remaCurrent,
      ...Array.from({ length: 99 }, (_, index) => ({
        ...fixture.offersSample.remaCurrent,
        id: `synthetic-offer-${index + 1}`,
      })),
    ];
    // Page 2: 2 real offers (mid-week upcoming Kærgården + multipack Faxe Kondi)
    const page2 = [
      fixture.offersSample.remaMidWeekUpcoming,
      fixture.offersSample.multipack365,
    ];

    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      expect(url.pathname).toContain("/v2/offers");
      expect(url.searchParams.get("catalog_ids")).toBe("RgqFXMK4");
      expect(url.searchParams.get("limit")).toBe("100");
      const offset = url.searchParams.get("offset") ?? "0";
      requestedOffsets.push(offset);

      const body = offset === "0" ? page1 : offset === "100" ? page2 : [];
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const source = new TjekDataSource({ fetch: fakeFetch });
    const offers = await source.fetchOffers("RgqFXMK4");

    expect(requestedOffsets).toEqual(["0", "100"]);
    expect(offers).toHaveLength(102);

    const first = offers[0];
    expect(first).toMatchObject({
      source: "tjek",
      externalId: "tbdyvO61-K3HlOoYncHzr",
      circularExternalId: "RgqFXMK4",
      chainExternalId: "11deC",
      title: "REMA 1000 Dansk ovnklar flæskesteg",
      totalPrice: 6.95,
      prePrice: null,
      currency: "DKK",
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      circularPage: 1,
      rawQuantity: {
        unitSymbol: "kg",
        siUnitSymbol: "kg",
        siFactor: 1,
        sizeFrom: 0.5,
        sizeTo: 0.5,
        piecesFrom: 1,
        piecesTo: 1,
        piecesMin: null,
        piecesMax: 2,
      },
    });
    expect(first?.imageUrl).toContain("image-transformer-api.tjek.com");
    expect(first?.rawSnapshot).toBeTruthy();

    const midWeek = offers[100];
    expect(midWeek).toMatchObject({
      externalId: "Lxf6nbJI6rNWBupxhAxzY",
      title: "Kærgården",
      totalPrice: 10,
      validFrom: "2026-12-02T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
    });

    const multipack = offers[101];
    expect(multipack?.description).toContain("24 x 33 cl");
    expect(multipack?.rawQuantity?.unitSymbol).toBe("cl");
  });

  it("maps canonical domain Chain IDs to Tjek dealer IDs inside the adapter (ADR-0003)", async () => {
    const requestedDealerIds: string[] = [];

    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      const dealerId = url.searchParams.get("dealer_ids") ?? "";
      requestedDealerIds.push(dealerId);
      const catalogs =
        (fixture.catalogsByDealerId as Record<string, unknown[]>)[dealerId] ?? [];

      return new Response(JSON.stringify(catalogs), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const source = new TjekDataSource({ fetch: fakeFetch });
    const circulars = await source.fetchCirculars([
      "rema-1000",
      "netto",
      "lidl",
      "meny",
      "365discount",
    ]);

    expect(requestedDealerIds).toEqual([
      "11deC",
      "9ba51",
      "71c90",
      "267e1m",
      "DWZE1w",
    ]);
    expect(circulars.map((c) => c.externalId)).toEqual([
      "RgqFXMK4",
      "C9AnLlYi",
      "LhRR3Hq1",
      "rychyFmb",
    ]);
  });
});
