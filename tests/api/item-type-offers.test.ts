import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type { OfferDto, OffersResponse } from "../../src/shared/types.js";

/** Offers name each linked Product's Item Type for the detail view (#126). */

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
): ExternalOffer {
  return {
    source: "fake",
    externalId,
    circularExternalId: `${chainExternalId}-w49`,
    chainExternalId,
    title,
    description: null,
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
    offer("netto", "n2", "PÅLÆKKER Pålæg"),
  ],
  lidl: [offer("lidl", "l1", "Gravad eller røget laks")],
};

describe("Item Type on Offers (ADR-0011, #126)", () => {
  it("each Offer names its Products' Item Types, or none", async () => {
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
    expect((await app.request("/api/sync", { method: "POST" })).status).toBe(
      200,
    );

    const res = await app.request(
      "/api/offers?window=current&chainIds=netto,lidl",
    );
    const body = (await res.json()) as OffersResponse;
    const byTitle = new Map<string, OfferDto>(
      body.groups
        .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
        .map((o) => [o.title, o]),
    );
    const itemTypesOf = (title: string) =>
      byTitle
        .get(title)
        ?.products.map((p) => [p.name, p.itemTypeId, p.itemTypeName]);

    expect(itemTypesOf("Flæskesteg Af Dansk Gris")).toEqual([
      ["Flæskesteg Af Dansk Gris", "flaeskesteg", "Flæskesteg"],
    ]);
    expect(itemTypesOf("PÅLÆKKER Pålæg")).toEqual([
      ["PÅLÆKKER Pålæg", null, null],
    ]);
    expect(itemTypesOf("Gravad eller røget laks")).toEqual(
      expect.arrayContaining([
        ["Gravad laks", "gravad-laks", "Gravad laks"],
        ["røget laks", "roeget-laks", "Røget laks"],
      ]),
    );
  });
});
