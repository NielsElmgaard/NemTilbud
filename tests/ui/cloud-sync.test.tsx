// @vitest-environment jsdom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.js";
import type {
  OfferDto,
  OffersResponse,
  ProductOfferGroupDto,
  SyncRunResponse,
  SyncStatusResponse,
  WatchMatchDto,
  WatchMatchesResponse,
} from "../../src/shared/types.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const initialOffer: OfferDto = {
  id: "rema-1000:w49:offer-1",
  chainId: "rema-1000",
  chainName: "REMA 1000",
  chainColor: "#014693",
  circularId: "tjek:w49",
  circularLabel: "Uge 49",
  externalId: "offer-1",
  title: "Arla Sødmælk",
  description: "1 l",
  totalPrice: 12,
  prePrice: null,
  currency: "DKK",
  imageUrl: null,
  validFrom: "2026-11-28T23:00:00.000Z",
  validTo: "2026-12-05T22:59:59.000Z",
  isNonFood: false,
  isUpcoming: false,
  isExpired: false,
  products: [{ id: "prod:arla-soedmaelk", name: "Arla Sødmælk", brand: null }],
  brand: "Arla",
  categoryId: "maelk-og-mejeri",
  categoryName: "Mælk & mejeri",
  unitPriceMin: 12,
  unitPriceMax: 12,
  standardUnit: "l",
  minBuyQuantity: 1,
  packSizeDisplay: "1 l",
  nonMemberPrice: null,
  memberRequirement: null,
};

const syncedOffer: OfferDto = {
  ...initialOffer,
  id: "netto:w50:offer-lurpak",
  chainId: "netto",
  chainName: "Netto",
  chainColor: "#E5B800",
  circularId: "tjek:w50",
  circularLabel: "Uge 50",
  externalId: "offer-lurpak",
  title: "Lurpak Smørbar",
  description: "200 g",
  totalPrice: 10,
  products: [{ id: "prod:lurpak-smoerbar", name: "Lurpak Smørbar", brand: null }],
  brand: "Lurpak",
  categoryId: "smoer-og-blandingsprodukter",
  categoryName: "Smør & blandingsprodukter",
  unitPriceMin: 50,
  unitPriceMax: 50,
  standardUnit: "kg",
  packSizeDisplay: "0,2 kg",
};

function makeOffersResponse(offersList: OfferDto[]): OffersResponse {
  const groups: ProductOfferGroupDto[] = offersList.map((offer, idx) => ({
    productId: offer.products[0]?.id ?? `prod:${idx}`,
    productName: offer.products[0]?.name ?? offer.title,
    brand: offer.brand,
    categoryId: offer.categoryId ?? "kolonial-og-konserves",
    categoryName: offer.categoryName ?? "Kolonial & konserves",
    categorySortOrder: idx + 1,
    bestOffer: offer,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
  }));
  return {
    groups,
    meta: {
      window: "current",
      sort: "category",
      totalGroups: groups.length,
      totalOffers: groups.length,
    },
  };
}

const baseStatus: SyncStatusResponse = {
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
      offersCount: 10,
    },
  ],
  isRunning: false,
  latestRun: null,
};

const lurpakMatch: WatchMatchDto = {
  id: 101,
  watchId: 1,
  watchName: "Lurpak under 15 kr",
  watchTargetType: "brand",
  watchItemTypeName: null,
  watchConditionType: "max_total_price",
  watchThresholdValue: 15,
  watchThresholdUnit: null,
  offerId: syncedOffer.id,
  offer: {
    id: syncedOffer.id,
    chainId: syncedOffer.chainId,
    chainName: syncedOffer.chainName,
    chainColor: syncedOffer.chainColor,
    title: syncedOffer.title,
    description: syncedOffer.description,
    totalPrice: syncedOffer.totalPrice,
    currency: syncedOffer.currency,
    validFrom: syncedOffer.validFrom,
    validTo: syncedOffer.validTo,
    isNonFood: false,
    isUpcoming: false,
    isExpired: false,
    productId: syncedOffer.products[0]?.id ?? null,
    productName: syncedOffer.products[0]?.name ?? null,
    brand: syncedOffer.brand,
    categoryId: syncedOffer.categoryId,
    categoryName: syncedOffer.categoryName,
    unitPriceMin: syncedOffer.unitPriceMin,
    unitPriceMax: syncedOffer.unitPriceMax,
    standardUnit: syncedOffer.standardUnit,
    minBuyQuantity: syncedOffer.minBuyQuantity,
    packSizeDisplay: syncedOffer.packSizeDisplay,
    nonMemberPrice: null,
    memberRequirement: null,
  },
  isSeen: false,
  seenAt: null,
  matchedAt: "2026-12-01T10:00:25.000Z",
};

describe("Cloud sync UI seam (202 loader, polling, error state & auto-refresh)", () => {
  it("shows visible loader on 202, disables duplicate taps, polls /api/sync/status, and refreshes Offers & Watch Matches on completion", async () => {
    const user = userEvent.setup();
    let syncPostCalls = 0;
    let statusPollsWhileRunning = 0;
    let allowComplete = false;
    let syncPhase: "idle" | "running" | "completed" = "idle";

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.startsWith("/api/sync/status")) {
        if (syncPhase === "running") {
          statusPollsWhileRunning += 1;
          if (allowComplete && statusPollsWhileRunning >= 2) {
            syncPhase = "completed";
          }
        }

        const payload: SyncStatusResponse =
          syncPhase === "running"
            ? {
                ...baseStatus,
                isRunning: true,
                latestRun: {
                  id: 7,
                  status: "running",
                  trigger: "manual",
                  startedAt: "2026-12-01T10:00:00.000Z",
                  finishedAt: null,
                  errorMessage: null,
                },
              }
            : syncPhase === "completed"
              ? {
                  ...baseStatus,
                  lastSuccessfulSyncAt: "2026-12-01T10:00:25.000Z",
                  isRunning: false,
                  latestRun: {
                    id: 7,
                    status: "completed",
                    trigger: "manual",
                    startedAt: "2026-12-01T10:00:00.000Z",
                    finishedAt: "2026-12-01T10:00:25.000Z",
                    errorMessage: null,
                  },
                }
              : baseStatus;

        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url === "/api/sync" && method === "POST") {
        syncPostCalls += 1;
        syncPhase = "running";
        const accepted: SyncRunResponse = {
          syncRunId: 7,
          status: "running",
          trigger: "manual",
          startedAt: "2026-12-01T10:00:00.000Z",
          finishedAt: null,
          totalCircularsIngested: 0,
          totalOffersIngested: 0,
          chains: [],
        };
        return new Response(JSON.stringify(accepted), {
          status: 202,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.startsWith("/api/offers")) {
        const list =
          syncPhase === "completed"
            ? [initialOffer, syncedOffer]
            : [initialOffer];
        return new Response(JSON.stringify(makeOffersResponse(list)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.startsWith("/api/watch-matches")) {
        const body: WatchMatchesResponse =
          syncPhase === "completed"
            ? { matches: [lurpakMatch], unreadCount: 1, totalCount: 1 }
            : { matches: [], unreadCount: 0, totalCount: 0 };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} syncPollIntervalMs={20} />);

    expect(await screen.findByText("Arla Sødmælk")).toBeInTheDocument();
    expect(screen.queryByText("Lurpak Smørbar")).not.toBeInTheDocument();

    // Open Indstillinger -> Kædestatus and click Opdater tilbud nu
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    const dialog = await screen.findByRole("dialog", { name: "Indstillinger" });
    await user.click(within(dialog).getByRole("tab", { name: "Kædestatus" }));
    await user.click(
      within(dialog).getByRole("button", { name: "Opdater tilbud nu" }),
    );

    // Visible loader + disabled button while running (duplicate tap does nothing)
    const statusBanner = await screen.findByRole("status");
    expect(statusBanner).toHaveTextContent(/Opdaterer tilbud/i);
    const disabledRefreshBtn = within(dialog).getByRole("button", {
      name: "Opdaterer...",
    });
    expect(disabledRefreshBtn).toBeDisabled();
    await user.click(disabledRefreshBtn);
    expect(syncPostCalls).toBe(1);

    // Allow background sync to complete on subsequent poll
    allowComplete = true;

    // After polling completes, loader disappears and Offers + Watch Matches auto-refresh
    expect(await screen.findByText("Lurpak Smørbar")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    // Watch Matches unread badge updated automatically
    const watchTab = screen.getByRole("tab", { name: /Nye fund/i });
    expect(watchTab).toHaveTextContent("1");
    expect(syncPostCalls).toBe(1);

    // Close settings and verify Watch Matches tab renders the newly synced Watch Match
    await user.click(within(dialog).getByRole("button", { name: "Luk" }));
    await user.click(watchTab);
    expect(await screen.findByText(/Lurpak under 15 kr/)).toBeInTheDocument();
  });

  it("displays a clear Danish error state when a cloud sync run fails and supports retry via 'Prøv igen'", async () => {
    const user = userEvent.setup();
    let runState: "failed" | "running" | "completed" = "failed";
    let polls = 0;

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.startsWith("/api/sync/status")) {
        if (runState === "running") {
          polls += 1;
          if (polls >= 1) {
            runState = "completed";
          }
        }

        const payload: SyncStatusResponse =
          runState === "failed"
            ? {
                ...baseStatus,
                isRunning: false,
                latestRun: {
                  id: 8,
                  status: "failed",
                  trigger: "manual",
                  startedAt: "2026-12-01T09:00:00.000Z",
                  finishedAt: "2026-12-01T09:00:10.000Z",
                  errorMessage: "Tjek API timeout",
                },
              }
            : runState === "running"
              ? {
                  ...baseStatus,
                  isRunning: true,
                  latestRun: {
                    id: 9,
                    status: "running",
                    trigger: "manual",
                    startedAt: "2026-12-01T10:00:00.000Z",
                    finishedAt: null,
                    errorMessage: null,
                  },
                }
              : {
                  ...baseStatus,
                  isRunning: false,
                  latestRun: {
                    id: 9,
                    status: "completed",
                    trigger: "manual",
                    startedAt: "2026-12-01T10:00:00.000Z",
                    finishedAt: "2026-12-01T10:00:20.000Z",
                    errorMessage: null,
                  },
                };

        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url === "/api/sync" && method === "POST") {
        runState = "running";
        const accepted: SyncRunResponse = {
          syncRunId: 9,
          status: "running",
          trigger: "manual",
          startedAt: "2026-12-01T10:00:00.000Z",
          finishedAt: null,
          totalCircularsIngested: 0,
          totalOffersIngested: 0,
          chains: [],
        };
        return new Response(JSON.stringify(accepted), {
          status: 202,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.startsWith("/api/offers")) {
        const list =
          runState === "completed" ? [initialOffer, syncedOffer] : [initialOffer];
        return new Response(JSON.stringify(makeOffersResponse(list)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} syncPollIntervalMs={20} />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Opdatering af tilbud fejlede/i);
    expect(alert).toHaveTextContent(/Tjek API timeout/);

    await user.click(within(alert).getByRole("button", { name: "Prøv igen" }));

    expect(await screen.findByText("Lurpak Smørbar")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("does not trigger POST /api/sync on mount when status is stale but autoSyncOnStale is false (cloud mode)", async () => {
    let syncPostCalls = 0;

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.startsWith("/api/sync/status")) {
        const staleCloudStatus: SyncStatusResponse = {
          ...baseStatus,
          isStale: true,
          isRunning: false,
          autoSyncOnStale: false,
        };
        return new Response(JSON.stringify(staleCloudStatus), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url === "/api/sync" && method === "POST") {
        syncPostCalls += 1;
        return new Response(JSON.stringify({}), { status: 202 });
      }

      if (url.startsWith("/api/offers")) {
        return new Response(JSON.stringify(makeOffersResponse([initialOffer])), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(await screen.findByText("Arla Sødmælk")).toBeInTheDocument();
    expect(syncPostCalls).toBe(0);
  });
});
