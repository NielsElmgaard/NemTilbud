// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.js";
import type {
  OfferDto,
  OffersResponse,
  ProductOfferGroupDto,
  SyncStatusResponse,
} from "../../src/shared/types.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const sampleOffers: OfferDto[] = [
  {
    id: "rema-1000:tjek:RgqFXMK4:offer-1",
    chainId: "rema-1000",
    chainName: "REMA 1000",
    chainColor: "#014693",
    circularId: "tjek:RgqFXMK4",
    circularLabel: "Uge 49",
    externalId: "offer-1",
    title: "REMA 1000 Dansk ovnklar flæskesteg",
    description: "PR. ½ KG",
    totalPrice: 6.95,
    prePrice: null,
    currency: "DKK",
    imageUrl: "https://example.test/flaeskesteg.webp",
    validFrom: "2026-11-28T23:00:00.000Z",
    validTo: "2026-12-05T22:59:59.000Z",
    isNonFood: false,
    isUpcoming: false,
    isExpired: false,
    productId: "prod:rema-1000-dansk-ovnklar-flaeskesteg",
    productName: "REMA 1000 Dansk ovnklar flæskesteg",
    brand: "REMA 1000",
    categoryId: "koed-og-fjerkrae",
    categoryName: "Kød & fjerkræ",
    unitPriceMin: 13.9,
    unitPriceMax: 13.9,
    standardUnit: "kg",
    minBuyQuantity: 1,
    packSizeDisplay: "0,5 kg",
  },
];

const sampleGroups: ProductOfferGroupDto[] = [
  {
    productId: "prod:rema-1000-dansk-ovnklar-flaeskesteg",
    productName: "REMA 1000 Dansk ovnklar flæskesteg",
    brand: "REMA 1000",
    categoryId: "koed-og-fjerkrae",
    categoryName: "Kød & fjerkræ",
    categorySortOrder: 1,
    bestOffer: sampleOffers[0]!,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
  },
];

function makeOffersResponse(groups: ProductOfferGroupDto[]): OffersResponse {
  return {
    groups,
    meta: {
      window: "current",
      sort: "category",
      totalGroups: groups.length,
      totalOffers: groups.reduce((sum, g) => sum + g.offerCount, 0),
    },
  };
}

const freshStatusWithPartialError: SyncStatusResponse = {
  lastSuccessfulSyncAt: "2026-11-30T10:00:00.000Z",
  isStale: false,
  staleThresholdHours: 12,
  chains: [
    {
      chainId: "rema-1000",
      chainName: "REMA 1000",
      chainColor: "#014693",
      lastSyncAt: "2026-11-30T10:00:00.000Z",
      lastSuccessfulSyncAt: "2026-11-30T10:00:00.000Z",
      lastStatus: "success",
      lastError: null,
      circularsCount: 1,
      offersCount: 131,
    },
    {
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      lastSyncAt: "2026-11-30T10:00:00.000Z",
      lastSuccessfulSyncAt: null,
      lastStatus: "error",
      lastError: "Tjek 503 Service Unavailable",
      circularsCount: 0,
      offersCount: 0,
    },
  ],
};

describe("NemTilbud Danish UI seam", () => {
  it("renders currently valid Offers and per-Chain sync status including errors without auto-syncing when fresh", async () => {
    const syncCalls: string[] = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/sync/status")) {
        return new Response(JSON.stringify(freshStatusWithPartialError), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.startsWith("/api/offers")) {
        return new Response(JSON.stringify(makeOffersResponse(sampleGroups)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url === "/api/sync" && method === "POST") {
        syncCalls.push(url);
        return new Response(JSON.stringify({}), { status: 200 });
      }

      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(
      await screen.findByText("REMA 1000 Dansk ovnklar flæskesteg"),
    ).toBeInTheDocument();
    expect(screen.getByText("6,95 kr.")).toBeInTheDocument();
    expect(screen.getAllByText("REMA 1000").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByAltText("REMA 1000 Dansk ovnklar flæskesteg"),
    ).toHaveAttribute("src", "https://example.test/flaeskesteg.webp");

    // Per-chain error state is surfaced clearly
    expect(screen.getByText(/Tjek 503 Service Unavailable/)).toBeInTheDocument();

    // Fresh status should not trigger automatic POST /api/sync
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Opdater tilbud" }),
      ).toBeEnabled();
    });
    expect(syncCalls).toHaveLength(0);
  });

  it("triggers manual sync via 'Opdater tilbud' and updates displayed Offers", async () => {
    const user = userEvent.setup();
    let synced = false;
    const syncTriggers: string[] = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/sync/status")) {
        return new Response(JSON.stringify(freshStatusWithPartialError), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.startsWith("/api/offers")) {
        const currentGroups = synced
          ? [
              ...sampleGroups,
              {
                productId: "prod:henriettelund-skrabeaeg",
                productName: "HENRIETTELUND Skrabeæg",
                brand: "HENRIETTELUND",
                categoryId: "koed-og-fjerkrae",
                categoryName: "Kød & fjerkræ",
                categorySortOrder: 1,
                bestOffer: {
                  ...sampleOffers[0]!,
                  id: "lidl:tjek:rychyFmb:offer-2",
                  chainId: "lidl",
                  chainName: "Lidl",
                  chainColor: "#0347A1",
                  title: "HENRIETTELUND Skrabeæg",
                  productId: "prod:henriettelund-skrabeaeg",
                  productName: "HENRIETTELUND Skrabeæg",
                  totalPrice: 10,
                },
                alternativeOffers: [],
                offerCount: 1,
                chainCount: 1,
              },
            ]
          : sampleGroups;
        return new Response(JSON.stringify(makeOffersResponse(currentGroups)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url === "/api/sync" && method === "POST") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as {
          trigger?: string;
        };
        syncTriggers.push(parsed.trigger ?? "");
        synced = true;
        return new Response(JSON.stringify({ status: "completed" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(
      await screen.findByText("REMA 1000 Dansk ovnklar flæskesteg"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Opdater tilbud" }));

    expect(
      await screen.findByText("HENRIETTELUND Skrabeæg"),
    ).toBeInTheDocument();
    expect(screen.getByText("10 kr.")).toBeInTheDocument();
    expect(syncTriggers).toEqual(["manual"]);
  });

  it("automatically triggers sync on app open when status reports stale (> 12h)", async () => {
    let isStale = true;
    const syncTriggers: string[] = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/sync/status")) {
        return new Response(
          JSON.stringify({
            ...freshStatusWithPartialError,
            isStale,
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }

      if (url.startsWith("/api/offers")) {
        return new Response(
          JSON.stringify(makeOffersResponse(isStale ? [] : sampleGroups)),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }

      if (url === "/api/sync" && method === "POST") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as {
          trigger?: string;
        };
        syncTriggers.push(parsed.trigger ?? "");
        isStale = false;
        return new Response(JSON.stringify({ status: "completed" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(
      await screen.findByText("REMA 1000 Dansk ovnklar flæskesteg"),
    ).toBeInTheDocument();
    expect(syncTriggers).toEqual(["auto"]);
  });
});
