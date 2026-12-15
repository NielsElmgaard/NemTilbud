import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";

function createMutableDataSource() {
  let circularsByChain: Record<string, ExternalCircular[]> = {};
  let offersByCircular: Record<string, ExternalOffer[]> = {};

  const dataSource: CircularDataSource = {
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

  return {
    dataSource,
    setData(
      nextCirculars: Record<string, ExternalCircular[]>,
      nextOffers: Record<string, ExternalOffer[]>,
    ) {
      circularsByChain = nextCirculars;
      offersByCircular = nextOffers;
    },
  };
}

function makeCircular(
  externalId: string,
  chainExternalId: string,
  validFrom: string,
  validTo: string,
  label = externalId,
): ExternalCircular {
  return {
    source: "fake",
    externalId,
    chainExternalId,
    label,
    validFrom,
    validTo,
    publishedAt: validFrom,
    isNonFood: false,
    offerCount: 1,
    rawSnapshot: { id: externalId },
  };
}

function makeWeightOffer(params: {
  externalId: string;
  circularExternalId: string;
  chainExternalId: string;
  title: string;
  totalPrice: number;
  grams: number | null;
  validFrom: string;
  validTo: string;
}): ExternalOffer {
  return {
    source: "fake",
    externalId: params.externalId,
    circularExternalId: params.circularExternalId,
    chainExternalId: params.chainExternalId,
    title: params.title,
    description: params.grams ? `${params.grams} g` : "Flere varianter",
    totalPrice: params.totalPrice,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    validFrom: params.validFrom,
    validTo: params.validTo,
    publishedAt: params.validFrom,
    circularPage: 1,
    rawQuantity: params.grams
      ? {
          unitSymbol: "g",
          siUnitSymbol: "kg",
          siFactor: 0.001,
          sizeFrom: params.grams,
          sizeTo: params.grams,
          piecesFrom: 1,
          piecesTo: 1,
          piecesMin: null,
          piecesMax: null,
        }
      : null,
    rawSnapshot: { id: params.externalId },
  };
}

describe("NemTilbud Ticket #4 Price History & Price Verdict HTTP API + SQLite seam", () => {
  it("computes rolling 12-month median/min/max Price Verdict, handles < 3 neutral state, ignores null Unit Price, avoids re-sync double-counting, and expires points beyond 12 months", async () => {
    const db = createDatabase(":memory:");
    const feed = createMutableDataSource();
    let now = new Date("2025-11-10T10:00:00.000Z");

    const app = createApp({
      db,
      dataSource: feed.dataSource,
      clock: () => now,
    });

    // Week 1 (Nov 2025): Lurpak Smør 200 g @ 12 kr -> 60 kr/kg (REMA 1000)
    // Plus an offer for the same Product without valid Unit Price (should be ignored in history count)
    feed.setData(
      {
        "rema-1000": [
          makeCircular(
            "rema-2025-w46",
            "rema-1000",
            "2025-11-08T00:00:00.000Z",
            "2025-11-15T23:59:59.000Z",
            "Uge 46 2025",
          ),
        ],
      },
      {
        "rema-2025-w46": [
          makeWeightOffer({
            externalId: "lurpak-w46",
            circularExternalId: "rema-2025-w46",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør",
            totalPrice: 12,
            grams: 200,
            validFrom: "2025-11-08T00:00:00.000Z",
            validTo: "2025-11-15T23:59:59.000Z",
          }),
          makeWeightOffer({
            externalId: "lurpak-w46-nosize",
            circularExternalId: "rema-2025-w46",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør",
            totalPrice: 15,
            grams: null,
            validFrom: "2025-11-08T00:00:00.000Z",
            validTo: "2025-11-15T23:59:59.000Z",
          }),
        ],
      },
    );

    await app.request("/api/sync", { method: "POST" });

    // Re-sync the exact same circular to confirm no double-counting
    await app.request("/api/sync", { method: "POST" });

    let offersRes = await app.request("/api/offers");
    expect(offersRes.status).toBe(200);
    let body = (await offersRes.json()) as {
      groups: Array<{
        productId: string;
        productName: string;
        priceVerdict: {
          status: string;
          dataPointCount: number;
          medianUnitPrice: number | null;
          minUnitPrice: number | null;
          maxUnitPrice: number | null;
          deltaAbsolute: number | null;
          deltaPercent: number | null;
        };
      }>;
    };

    expect(body.groups).toHaveLength(1);
    expect(body.groups[0]?.priceVerdict).toMatchObject({
      status: "insufficient_history",
      dataPointCount: 1,
      medianUnitPrice: null,
      deltaAbsolute: null,
      deltaPercent: null,
    });

    // Week 2 (Feb 2026): Lurpak Smør 250 g @ 17.50 kr -> 70 kr/kg (Netto)
    now = new Date("2026-02-10T10:00:00.000Z");
    feed.setData(
      {
        "netto": [
          makeCircular(
            "netto-2026-w07",
            "netto",
            "2026-02-08T00:00:00.000Z",
            "2026-02-15T23:59:59.000Z",
            "Uge 7 2026",
          ),
        ],
      },
      {
        "netto-2026-w07": [
          makeWeightOffer({
            externalId: "lurpak-w07",
            circularExternalId: "netto-2026-w07",
            chainExternalId: "netto",
            title: "Lurpak Smør",
            totalPrice: 17.5,
            grams: 250,
            validFrom: "2026-02-08T00:00:00.000Z",
            validTo: "2026-02-15T23:59:59.000Z",
          }),
        ],
      },
    );
    await app.request("/api/sync", { method: "POST" });

    // Re-sync again to ensure count stays at 2
    await app.request("/api/sync", { method: "POST" });

    offersRes = await app.request("/api/offers");
    body = (await offersRes.json()) as typeof body;
    expect(body.groups[0]?.priceVerdict).toMatchObject({
      status: "insufficient_history",
      dataPointCount: 2,
      medianUnitPrice: null,
    });

    // Week 3 (May 2026): Lurpak Smør 200 g @ 10 kr -> 50 kr/kg (Lidl)
    // Rolling 12m points: [50, 60, 70] -> median = 60, min = 50, max = 70
    // Current offer 50 kr/kg -> deltaAbsolute = -10, deltaPercent = -16.7% -> "great"
    now = new Date("2026-05-10T10:00:00.000Z");
    feed.setData(
      {
        "lidl": [
          makeCircular(
            "lidl-2026-w19",
            "lidl",
            "2026-05-08T00:00:00.000Z",
            "2026-05-15T23:59:59.000Z",
            "Uge 19 2026",
          ),
        ],
      },
      {
        "lidl-2026-w19": [
          makeWeightOffer({
            externalId: "lurpak-w19",
            circularExternalId: "lidl-2026-w19",
            chainExternalId: "lidl",
            title: "Lurpak Smør",
            totalPrice: 10,
            grams: 200,
            validFrom: "2026-05-08T00:00:00.000Z",
            validTo: "2026-05-15T23:59:59.000Z",
          }),
        ],
      },
    );
    await app.request("/api/sync", { method: "POST" });

    offersRes = await app.request("/api/offers");
    body = (await offersRes.json()) as typeof body;
    expect(body.groups[0]?.priceVerdict).toMatchObject({
      status: "great",
      dataPointCount: 3,
      medianUnitPrice: 60,
      minUnitPrice: 50,
      maxUnitPrice: 70,
      deltaAbsolute: -10,
      deltaPercent: -16.7,
    });

    // Advance Clock beyond 12 months from Nov 2025 (to Dec 2026) and sync a 4th offer @ 80 kr/kg
    // Nov 2025 (60 kr/kg) has now expired past the rolling 12-month window!
    // Remaining in 12m window: Feb 2026 (70), May 2026 (50), Dec 2026 (80) -> median = 70, min = 50, max = 80
    // Current 80 vs median 70 -> +10 kr/kg, +14.3% -> "high"
    now = new Date("2026-12-10T10:00:00.000Z");
    feed.setData(
      {
        "rema-1000": [
          makeCircular(
            "rema-2026-w50",
            "rema-1000",
            "2026-12-08T00:00:00.000Z",
            "2026-12-15T23:59:59.000Z",
            "Uge 50 2026",
          ),
        ],
      },
      {
        "rema-2026-w50": [
          makeWeightOffer({
            externalId: "lurpak-w50",
            circularExternalId: "rema-2026-w50",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør",
            totalPrice: 16,
            grams: 200,
            validFrom: "2026-12-08T00:00:00.000Z",
            validTo: "2026-12-15T23:59:59.000Z",
          }),
        ],
      },
    );
    await app.request("/api/sync", { method: "POST" });

    offersRes = await app.request("/api/offers");
    body = (await offersRes.json()) as typeof body;
    expect(body.groups[0]?.priceVerdict).toMatchObject({
      status: "high",
      dataPointCount: 3,
      medianUnitPrice: 70,
      minUnitPrice: 50,
      maxUnitPrice: 80,
      deltaAbsolute: 10,
      deltaPercent: 14.3,
    });

    // Advance Clock to June 2027 (more than 12 months past May 2026):
    // Only Dec 2026 (80) + June 2027 (65) remain in the rolling 12-month window -> < 3 points -> insufficient_history
    now = new Date("2027-06-10T10:00:00.000Z");
    feed.setData(
      {
        "netto": [
          makeCircular(
            "netto-2027-w23",
            "netto",
            "2027-06-08T00:00:00.000Z",
            "2027-06-15T23:59:59.000Z",
            "Uge 23 2027",
          ),
        ],
      },
      {
        "netto-2027-w23": [
          makeWeightOffer({
            externalId: "lurpak-2027-w23",
            circularExternalId: "netto-2027-w23",
            chainExternalId: "netto",
            title: "Lurpak Smør",
            totalPrice: 13,
            grams: 200,
            validFrom: "2027-06-08T00:00:00.000Z",
            validTo: "2027-06-15T23:59:59.000Z",
          }),
        ],
      },
    );
    await app.request("/api/sync", { method: "POST" });

    offersRes = await app.request("/api/offers");
    body = (await offersRes.json()) as typeof body;
    expect(body.groups[0]?.priceVerdict).toMatchObject({
      status: "insufficient_history",
      dataPointCount: 2,
      medianUnitPrice: null,
    });

    db.close();
  });

  it("returns ordered historical Unit Price series and rolling 12-month summary stats from GET /api/products/:id/history and 404 for unknown Products", async () => {
    const db = createDatabase(":memory:");
    const feed = createMutableDataSource();
    let now = new Date("2025-10-10T10:00:00.000Z");

    const app = createApp({
      db,
      dataSource: feed.dataSource,
      clock: () => now,
    });

    // Old point (> 12 months before final clock 2026-11-30): Oct 2025 @ 40 kr/kg
    feed.setData(
      {
        "rema-1000": [
          makeCircular(
            "rema-2025-w41",
            "rema-1000",
            "2025-10-08T00:00:00.000Z",
            "2025-10-15T23:59:59.000Z",
            "Uge 41 2025",
          ),
        ],
      },
      {
        "rema-2025-w41": [
          makeWeightOffer({
            externalId: "kaergaarden-old",
            circularExternalId: "rema-2025-w41",
            chainExternalId: "rema-1000",
            title: "Kærgården",
            totalPrice: 8,
            grams: 200,
            validFrom: "2025-10-08T00:00:00.000Z",
            validTo: "2025-10-15T23:59:59.000Z",
          }),
        ],
      },
    );
    await app.request("/api/sync", { method: "POST" });

    // Point 1 in 12m window: Jan 2026 @ 50 kr/kg (Netto)
    now = new Date("2026-01-10T10:00:00.000Z");
    feed.setData(
      {
        "netto": [
          makeCircular(
            "netto-2026-w02",
            "netto",
            "2026-01-08T00:00:00.000Z",
            "2026-01-15T23:59:59.000Z",
            "Uge 2 2026",
          ),
        ],
      },
      {
        "netto-2026-w02": [
          makeWeightOffer({
            externalId: "kaergaarden-jan",
            circularExternalId: "netto-2026-w02",
            chainExternalId: "netto",
            title: "Kærgården",
            totalPrice: 10,
            grams: 200,
            validFrom: "2026-01-08T00:00:00.000Z",
            validTo: "2026-01-15T23:59:59.000Z",
          }),
        ],
      },
    );
    await app.request("/api/sync", { method: "POST" });

    // Point 2 in 12m window: Jun 2026 @ 60 kr/kg (Lidl)
    now = new Date("2026-06-10T10:00:00.000Z");
    feed.setData(
      {
        "lidl": [
          makeCircular(
            "lidl-2026-w24",
            "lidl",
            "2026-06-08T00:00:00.000Z",
            "2026-06-15T23:59:59.000Z",
            "Uge 24 2026",
          ),
        ],
      },
      {
        "lidl-2026-w24": [
          makeWeightOffer({
            externalId: "kaergaarden-jun",
            circularExternalId: "lidl-2026-w24",
            chainExternalId: "lidl",
            title: "Kærgården",
            totalPrice: 12,
            grams: 200,
            validFrom: "2026-06-08T00:00:00.000Z",
            validTo: "2026-06-15T23:59:59.000Z",
          }),
        ],
      },
    );
    await app.request("/api/sync", { method: "POST" });

    // Point 3 in 12m window: Nov 2026 @ 70 kr/kg (REMA 1000) + 1 invalid null-size offer
    now = new Date("2026-11-30T10:00:00.000Z");
    feed.setData(
      {
        "rema-1000": [
          makeCircular(
            "rema-2026-w49",
            "rema-1000",
            "2026-11-28T00:00:00.000Z",
            "2026-12-05T23:59:59.000Z",
            "Uge 49 2026",
          ),
        ],
      },
      {
        "rema-2026-w49": [
          makeWeightOffer({
            externalId: "kaergaarden-nov",
            circularExternalId: "rema-2026-w49",
            chainExternalId: "rema-1000",
            title: "Kærgården",
            totalPrice: 14,
            grams: 200,
            validFrom: "2026-11-28T00:00:00.000Z",
            validTo: "2026-12-05T23:59:59.000Z",
          }),
          makeWeightOffer({
            externalId: "kaergaarden-nov-nosize",
            circularExternalId: "rema-2026-w49",
            chainExternalId: "rema-1000",
            title: "Kærgården",
            totalPrice: 20,
            grams: null,
            validFrom: "2026-11-28T00:00:00.000Z",
            validTo: "2026-12-05T23:59:59.000Z",
          }),
        ],
      },
    );
    await app.request("/api/sync", { method: "POST" });

    const offersRes = await app.request("/api/offers");
    const offersBody = (await offersRes.json()) as {
      groups: Array<{ productId: string }>;
    };
    const productId = offersBody.groups[0]?.productId;
    expect(productId).toBeTruthy();

    const historyRes = await app.request(
      `/api/products/${encodeURIComponent(productId!)}/history`,
    );
    expect(historyRes.status).toBe(200);
    const historyBody = (await historyRes.json()) as {
      productId: string;
      productName: string;
      categoryName: string;
      summary: {
        standardUnit: string | null;
        medianUnitPrice: number | null;
        minUnitPrice: number | null;
        maxUnitPrice: number | null;
        dataPointCount: number;
        hasSufficientHistory: boolean;
      };
      points: Array<{
        chainName: string;
        totalPrice: number;
        unitPrice: number;
        validFrom: string;
        validTo: string;
        withinRolling12Months: boolean;
      }>;
    };

    expect(historyBody.productId).toBe(productId);
    expect(historyBody.productName).toMatch(/Kærgården/i);

    // 4 valid historical points ordered chronologically (null-size excluded)
    expect(historyBody.points).toHaveLength(4);
    expect(historyBody.points.map((p) => p.unitPrice)).toEqual([40, 50, 60, 70]);
    expect(historyBody.points.map((p) => p.chainName)).toEqual([
      "REMA 1000",
      "Netto",
      "Lidl",
      "REMA 1000",
    ]);
    expect(historyBody.points.map((p) => p.withinRolling12Months)).toEqual([
      false,
      true,
      true,
      true,
    ]);

    // Rolling 12-month summary excludes the Oct 2025 (40 kr/kg) point
    expect(historyBody.summary).toMatchObject({
      standardUnit: "kg",
      medianUnitPrice: 60,
      minUnitPrice: 50,
      maxUnitPrice: 70,
      dataPointCount: 3,
      hasSufficientHistory: true,
    });

    // Unknown Product returns 404
    const notFoundRes = await app.request("/api/products/unknown-id/history");
    expect(notFoundRes.status).toBe(404);

    db.close();
  });

  it("filters by goodOffersOnly=true (strictly below 12-month median with >= 3 points) and sorts by best relative Price Verdict (sort=price_verdict)", async () => {
    const db = createDatabase(":memory:");
    const feed = createMutableDataSource();

    // Helper to build a 1-liter milk offer
    const makeLiterOffer = (params: {
      externalId: string;
      circularExternalId: string;
      chainExternalId: string;
      title: string;
      totalPrice: number;
      validFrom: string;
      validTo: string;
    }): ExternalOffer => ({
      source: "fake",
      externalId: params.externalId,
      circularExternalId: params.circularExternalId,
      chainExternalId: params.chainExternalId,
      title: params.title,
      description: "1 liter",
      totalPrice: params.totalPrice,
      prePrice: null,
      currency: "DKK",
      imageUrl: null,
      validFrom: params.validFrom,
      validTo: params.validTo,
      publishedAt: params.validFrom,
      circularPage: 1,
      rawQuantity: {
        unitSymbol: "l",
        siUnitSymbol: "l",
        siFactor: 1,
        sizeFrom: 1,
        sizeTo: 1,
        piecesFrom: 1,
        piecesTo: 1,
        piecesMin: null,
        piecesMax: null,
      },
      rawSnapshot: { id: params.externalId },
    });

    // Week 1 (Feb 2026)
    let now = new Date("2026-02-10T10:00:00.000Z");
    const app = createApp({
      db,
      dataSource: feed.dataSource,
      clock: () => now,
    });

    feed.setData(
      {
        "rema-1000": [
          makeCircular(
            "rema-w1",
            "rema-1000",
            "2026-02-08T00:00:00.000Z",
            "2026-02-15T23:59:59.000Z",
          ),
        ],
      },
      {
        "rema-w1": [
          makeWeightOffer({
            externalId: "lurpak-1",
            circularExternalId: "rema-w1",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør",
            totalPrice: 12, // 60 kr/kg
            grams: 200,
            validFrom: "2026-02-08T00:00:00.000Z",
            validTo: "2026-02-15T23:59:59.000Z",
          }),
          makeLiterOffer({
            externalId: "arla-1",
            circularExternalId: "rema-w1",
            chainExternalId: "rema-1000",
            title: "Arla Letmælk",
            totalPrice: 10, // 10 kr/l
            validFrom: "2026-02-08T00:00:00.000Z",
            validTo: "2026-02-15T23:59:59.000Z",
          }),
          makeWeightOffer({
            externalId: "kohberg-1",
            circularExternalId: "rema-w1",
            chainExternalId: "rema-1000",
            title: "Kohberg Rugbrød",
            totalPrice: 10, // 20 kr/kg
            grams: 500,
            validFrom: "2026-02-08T00:00:00.000Z",
            validTo: "2026-02-15T23:59:59.000Z",
          }),
          makeWeightOffer({
            externalId: "bakkedal-1",
            circularExternalId: "rema-w1",
            chainExternalId: "rema-1000",
            title: "Bakkedal Smør",
            totalPrice: 10, // 50 kr/kg
            grams: 200,
            validFrom: "2026-02-08T00:00:00.000Z",
            validTo: "2026-02-15T23:59:59.000Z",
          }),
        ],
      },
    );
    await app.request("/api/sync", { method: "POST" });

    // Week 2 (Jun 2026)
    now = new Date("2026-06-10T10:00:00.000Z");
    feed.setData(
      {
        "netto": [
          makeCircular(
            "netto-w2",
            "netto",
            "2026-06-08T00:00:00.000Z",
            "2026-06-15T23:59:59.000Z",
          ),
        ],
      },
      {
        "netto-w2": [
          makeWeightOffer({
            externalId: "lurpak-2",
            circularExternalId: "netto-w2",
            chainExternalId: "netto",
            title: "Lurpak Smør",
            totalPrice: 16, // 80 kr/kg
            grams: 200,
            validFrom: "2026-06-08T00:00:00.000Z",
            validTo: "2026-06-15T23:59:59.000Z",
          }),
          makeLiterOffer({
            externalId: "arla-2",
            circularExternalId: "netto-w2",
            chainExternalId: "netto",
            title: "Arla Letmælk",
            totalPrice: 12, // 12 kr/l
            validFrom: "2026-06-08T00:00:00.000Z",
            validTo: "2026-06-15T23:59:59.000Z",
          }),
          makeWeightOffer({
            externalId: "kohberg-2",
            circularExternalId: "netto-w2",
            chainExternalId: "netto",
            title: "Kohberg Rugbrød",
            totalPrice: 12, // 24 kr/kg
            grams: 500,
            validFrom: "2026-06-08T00:00:00.000Z",
            validTo: "2026-06-15T23:59:59.000Z",
          }),
          makeWeightOffer({
            externalId: "bakkedal-2",
            circularExternalId: "netto-w2",
            chainExternalId: "netto",
            title: "Bakkedal Smør",
            totalPrice: 10, // 50 kr/kg
            grams: 200,
            validFrom: "2026-06-08T00:00:00.000Z",
            validTo: "2026-06-15T23:59:59.000Z",
          }),
        ],
      },
    );
    await app.request("/api/sync", { method: "POST" });

    // Week 3 (Nov 2026 - current week)
    // Lurpak: historical [60, 80, 50, 70] -> sorted [50, 60, 70, 80], median = 65
    //   REMA 50 kr/kg -> -23.1% ("great")
    //   Lidl 70 kr/kg -> +7.7% ("high") -> excluded when goodOffersOnly=true!
    // Arla Letmælk: [10, 12, 9.5] -> median = 10, current 9.5 -> -5.0% ("good")
    // Bakkedal Smør: [50, 50, 50] -> median = 50, current 50 -> 0% ("average")
    // Kohberg Rugbrød: [20, 24, 26] -> median = 24, current 26 -> +8.3% ("high")
    // Merrild Kaffe: [90] -> 1 point -> "insufficient_history"
    now = new Date("2026-11-30T10:00:00.000Z");
    feed.setData(
      {
        "rema-1000": [
          makeCircular(
            "rema-w3",
            "rema-1000",
            "2026-11-28T00:00:00.000Z",
            "2026-12-05T23:59:59.000Z",
          ),
        ],
        "lidl": [
          makeCircular(
            "lidl-w3",
            "lidl",
            "2026-11-28T00:00:00.000Z",
            "2026-12-05T23:59:59.000Z",
          ),
        ],
      },
      {
        "rema-w3": [
          makeWeightOffer({
            externalId: "lurpak-3-rema",
            circularExternalId: "rema-w3",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør",
            totalPrice: 10, // 50 kr/kg
            grams: 200,
            validFrom: "2026-11-28T00:00:00.000Z",
            validTo: "2026-12-05T23:59:59.000Z",
          }),
          makeLiterOffer({
            externalId: "arla-3",
            circularExternalId: "rema-w3",
            chainExternalId: "rema-1000",
            title: "Arla Letmælk",
            totalPrice: 9.5, // 9.5 kr/l
            validFrom: "2026-11-28T00:00:00.000Z",
            validTo: "2026-12-05T23:59:59.000Z",
          }),
          makeWeightOffer({
            externalId: "kohberg-3",
            circularExternalId: "rema-w3",
            chainExternalId: "rema-1000",
            title: "Kohberg Rugbrød",
            totalPrice: 13, // 26 kr/kg
            grams: 500,
            validFrom: "2026-11-28T00:00:00.000Z",
            validTo: "2026-12-05T23:59:59.000Z",
          }),
          makeWeightOffer({
            externalId: "bakkedal-3",
            circularExternalId: "rema-w3",
            chainExternalId: "rema-1000",
            title: "Bakkedal Smør",
            totalPrice: 10, // 50 kr/kg
            grams: 200,
            validFrom: "2026-11-28T00:00:00.000Z",
            validTo: "2026-12-05T23:59:59.000Z",
          }),
          makeWeightOffer({
            externalId: "merrild-1",
            circularExternalId: "rema-w3",
            chainExternalId: "rema-1000",
            title: "Merrild Kaffe",
            totalPrice: 36, // 90 kr/kg
            grams: 400,
            validFrom: "2026-11-28T00:00:00.000Z",
            validTo: "2026-12-05T23:59:59.000Z",
          }),
        ],
        "lidl-w3": [
          makeWeightOffer({
            externalId: "lurpak-3-lidl",
            circularExternalId: "lidl-w3",
            chainExternalId: "lidl",
            title: "Lurpak Smør",
            totalPrice: 14, // 70 kr/kg (above median 65)
            grams: 200,
            validFrom: "2026-11-28T00:00:00.000Z",
            validTo: "2026-12-05T23:59:59.000Z",
          }),
        ],
      },
    );
    await app.request("/api/sync", { method: "POST" });

    // 1. Test sort=price_verdict
    const sortedRes = await app.request("/api/offers?sort=price_verdict");
    expect(sortedRes.status).toBe(200);
    const sortedBody = (await sortedRes.json()) as {
      groups: Array<{
        productName: string;
        alternativeOffers: Array<{ chainName: string }>;
        priceVerdict: {
          status: string;
          deltaPercent: number | null;
        };
      }>;
      meta: { sort: string };
    };

    expect(sortedBody.meta.sort).toBe("price_verdict");
    expect(sortedBody.groups.map((g) => g.productName)).toEqual([
      "Lurpak Smør",
      "Arla Letmælk",
      "Bakkedal Smør",
      "Kohberg Rugbrød",
      "Merrild Kaffe",
    ]);
    expect(sortedBody.groups[0]?.priceVerdict.deltaPercent).toBe(-23.1);
    expect(sortedBody.groups[1]?.priceVerdict.deltaPercent).toBe(-5);
    expect(sortedBody.groups[2]?.priceVerdict.deltaPercent).toBe(0);
    expect(sortedBody.groups[3]?.priceVerdict.deltaPercent).toBe(8.3);
    expect(sortedBody.groups[4]?.priceVerdict.status).toBe("insufficient_history");

    // 2. Test goodOffersOnly=true ("Kun gode tilbud") + sort=price_verdict
    const goodRes = await app.request(
      "/api/offers?goodOffersOnly=true&sort=price_verdict",
    );
    expect(goodRes.status).toBe(200);
    const goodBody = (await goodRes.json()) as {
      groups: Array<{
        productName: string;
        bestOffer: { externalId: string; chainName: string; unitPriceMin: number };
        alternativeOffers: Array<{ chainName: string }>;
      }>;
      meta: { goodOffersOnly: boolean };
    };

    expect(goodBody.meta.goodOffersOnly).toBe(true);
    expect(goodBody.groups.map((g) => g.productName)).toEqual([
      "Lurpak Smør",
      "Arla Letmælk",
    ]);
    // Lidl's 70 kr/kg Lurpak (above median 65) must NOT appear in alternativeOffers
    expect(goodBody.groups[0]?.bestOffer.chainName).toBe("REMA 1000");
    expect(goodBody.groups[0]?.alternativeOffers).toHaveLength(0);
    expect(goodBody.groups.map((g) => g.bestOffer.externalId)).toEqual([
      "lurpak-3-rema",
      "arla-3",
    ]);

    db.close();
  });

  it("deduplicates same-Chain overlapping Offers in computeVerdictsForOffers and getProductHistory so duplicates neither inflate dataPointCount nor skew median", async () => {
    const db = createDatabase(":memory:");
    const feed = createMutableDataSource();
    let now = new Date("2026-09-10T10:00:00.000Z");

    const app = createApp({
      db,
      dataSource: feed.dataSource,
      clock: () => now,
    });

    // Point 1 (Sep 2026): Netto Lurpak 200g @ 12 kr (60 kr/kg)
    feed.setData(
      {
        netto: [
          makeCircular(
            "netto-2026-w37",
            "netto",
            "2026-09-08T00:00:00.000Z",
            "2026-09-15T23:59:59.000Z",
            "Uge 37",
          ),
        ],
      },
      {
        "netto-2026-w37": [
          makeWeightOffer({
            externalId: "lurpak-netto-w37",
            circularExternalId: "netto-2026-w37",
            chainExternalId: "netto",
            title: "Lurpak Smør",
            totalPrice: 12,
            grams: 200,
            validFrom: "2026-09-08T00:00:00.000Z",
            validTo: "2026-09-15T23:59:59.000Z",
          }),
        ],
      },
    );
    await app.request("/api/sync", { method: "POST" });

    // Week 2 (Nov 2026): REMA 1000 has 3 overlapping duplicates (2 in ugeavis, 1 in weekendavis) @ 10 kr / 200g = 50 kr/kg
    // Without dedup: 1 + 3 = 4 points (>= 3) -> false verdict! With dedup: 1 + 1 = 2 points (< 3) -> insufficient_history.
    now = new Date("2026-11-29T10:00:00.000Z");
    feed.setData(
      {
        "rema-1000": [
          makeCircular(
            "rema-2026-w48",
            "rema-1000",
            "2026-11-24T00:00:00.000Z",
            "2026-12-01T23:59:59.000Z",
            "Uge 48",
          ),
          makeCircular(
            "rema-2026-w48-weekend",
            "rema-1000",
            "2026-11-27T00:00:00.000Z",
            "2026-12-02T23:59:59.000Z",
            "Weekendavis 48",
          ),
        ],
      },
      {
        "rema-2026-w48": [
          makeWeightOffer({
            externalId: "lurpak-rema-dup-1",
            circularExternalId: "rema-2026-w48",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør",
            totalPrice: 10,
            grams: 200,
            validFrom: "2026-11-24T00:00:00.000Z",
            validTo: "2026-12-01T23:59:59.000Z",
          }),
          {
            ...makeWeightOffer({
              externalId: "lurpak-rema-dup-2-img",
              circularExternalId: "rema-2026-w48",
              chainExternalId: "rema-1000",
              title: "Lurpak Smør",
              totalPrice: 10,
              grams: 200,
              validFrom: "2026-11-24T00:00:00.000Z",
              validTo: "2026-12-01T23:59:59.000Z",
            }),
            imageUrl: "https://example.com/lurpak-best.jpg",
          },
        ],
        "rema-2026-w48-weekend": [
          makeWeightOffer({
            externalId: "lurpak-rema-dup-3-weekend",
            circularExternalId: "rema-2026-w48-weekend",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør",
            totalPrice: 10,
            grams: 200,
            validFrom: "2026-11-27T00:00:00.000Z",
            validTo: "2026-12-02T23:59:59.000Z",
          }),
        ],
      },
    );
    await app.request("/api/sync", { method: "POST" });

    let offersRes = await app.request("/api/offers");
    expect(offersRes.status).toBe(200);
    let offersBody = (await offersRes.json()) as {
      groups: Array<{
        productId: string;
        priceVerdict: {
          status: string;
          dataPointCount: number;
          medianUnitPrice: number | null;
        };
      }>;
    };
    expect(offersBody.groups[0]?.priceVerdict).toMatchObject({
      status: "insufficient_history",
      dataPointCount: 2,
      medianUnitPrice: null,
    });

    const lurpakProductId = offersBody.groups[0]!.productId;
    let historyRes = await app.request(
      `/api/products/${encodeURIComponent(lurpakProductId)}/history`,
    );
    expect(historyRes.status).toBe(200);
    let historyBody = (await historyRes.json()) as {
      summary: { dataPointCount: number; hasSufficientHistory: boolean };
      points: Array<{ circularLabel: string; unitPrice: number }>;
    };
    expect(historyBody.summary).toMatchObject({
      dataPointCount: 2,
      hasSufficientHistory: false,
    });
    expect(historyBody.points).toHaveLength(2);

    // Add Lidl (70 kr/kg) + distinct REMA 250g variant (15 kr / 250g = 60 kr/kg) in same week
    // Distinct points: [60 (Netto), 50 (REMA 200g deduplicated), 70 (Lidl), 60 (REMA 250g)] -> median = 60, count = 4
    feed.setData(
      {
        lidl: [
          makeCircular(
            "lidl-2026-w48",
            "lidl",
            "2026-11-24T00:00:00.000Z",
            "2026-12-01T23:59:59.000Z",
            "Lidl Uge 48",
          ),
        ],
        "rema-1000": [
          makeCircular(
            "rema-2026-w48-var",
            "rema-1000",
            "2026-11-24T00:00:00.000Z",
            "2026-12-01T23:59:59.000Z",
            "Uge 48 Variant",
          ),
        ],
      },
      {
        "lidl-2026-w48": [
          makeWeightOffer({
            externalId: "lurpak-lidl-w48",
            circularExternalId: "lidl-2026-w48",
            chainExternalId: "lidl",
            title: "Lurpak Smør",
            totalPrice: 14,
            grams: 200,
            validFrom: "2026-11-24T00:00:00.000Z",
            validTo: "2026-12-01T23:59:59.000Z",
          }),
        ],
        "rema-2026-w48-var": [
          makeWeightOffer({
            externalId: "lurpak-rema-250g",
            circularExternalId: "rema-2026-w48-var",
            chainExternalId: "rema-1000",
            title: "Lurpak Smør",
            totalPrice: 15,
            grams: 250,
            validFrom: "2026-11-24T00:00:00.000Z",
            validTo: "2026-12-01T23:59:59.000Z",
          }),
        ],
      },
    );
    await app.request("/api/sync", { method: "POST" });

    offersRes = await app.request("/api/offers");
    offersBody = (await offersRes.json()) as typeof offersBody;
    expect(offersBody.groups[0]?.priceVerdict).toMatchObject({
      status: "great",
      dataPointCount: 4,
      medianUnitPrice: 60,
    });

    historyRes = await app.request(
      `/api/products/${encodeURIComponent(lurpakProductId)}/history`,
    );
    historyBody = (await historyRes.json()) as typeof historyBody;
    expect(historyBody.summary).toMatchObject({
      dataPointCount: 4,
      hasSufficientHistory: true,
    });
    expect(historyBody.points).toHaveLength(4);

    db.close();
  });
});
