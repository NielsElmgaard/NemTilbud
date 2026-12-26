// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.js";
import {
  createAppQueryClient,
  shoppingListQueryPrefix,
  tripPlanQueryPrefix,
} from "../../src/client/query-client.js";
import type {
  ApplyTripPlanRequest,
  ApplyTripPlanResponse,
  CategoryDto,
  ChainDto,
  OffersResponse,
  OptimizeTripPlanResponse,
  RestoreShoppingListSnapshotRequest,
  ShoppingListEntryDto,
  ShoppingListResponse,
  ShoppingListUndoSnapshot,
  SyncStatusResponse,
  TripPlanOptionDto,
} from "../../src/shared/types.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const chainsFixture: ChainDto[] = [
  {
    id: "rema-1000",
    name: "REMA 1000",
    externalId: "rema-1000",
    color: "#014693",
    logoUrl: null,
    isActiveByDefault: true,
  },
  {
    id: "netto",
    name: "Netto",
    externalId: "netto",
    color: "#E5B800",
    logoUrl: null,
    isActiveByDefault: true,
  },
  {
    id: "lidl",
    name: "Lidl",
    externalId: "lidl",
    color: "#0347A1",
    logoUrl: null,
    isActiveByDefault: true,
  },
];

const categoriesFixture: CategoryDto[] = [
  { id: "mejeri", name: "Mejeri", sortOrder: 1 },
];

const syncStatusFixture: SyncStatusResponse = {
  lastSuccessfulSyncAt: "2026-11-30T10:00:00.000Z",
  isStale: false,
  staleThresholdHours: 12,
  chains: chainsFixture.map((chain) => ({
    chainId: chain.id,
    chainName: chain.name,
    chainColor: chain.color,
    lastSyncAt: "2026-11-30T10:00:00.000Z",
    lastSuccessfulSyncAt: "2026-11-30T10:00:00.000Z",
    lastStatus: "success",
    lastError: null,
    circularsCount: 1,
    offersCount: 2,
  })),
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeEntry(
  overrides: Partial<ShoppingListEntryDto> & { id: number; label: string },
): ShoppingListEntryDto {
  return {
    kind: "offer",
    quantity: 1,
    checked: false,
    selectedOfferId: "offer-rema-milk",
    productId: "prod-milk",
    productName: "Arla Letmælk",
    brand: "Arla",
    categoryId: "mejeri",
    categoryName: "Mejeri",
    selectedOffer: {
      id: "offer-rema-milk",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      chainColor: "#014693",
      title: overrides.label,
      description: "1 l",
      totalPrice: 14,
      currency: "DKK",
      validFrom: "2026-11-29T00:00:00.000Z",
      validTo: "2026-12-05T23:59:59.000Z",
      isNonFood: false,
      isUpcoming: false,
      isExpired: false,
      unitPriceMin: 14,
      unitPriceMax: null,
      standardUnit: "l",
      minBuyQuantity: 1,
      packSizeDisplay: "1 l",
      nonMemberPrice: null,
      memberRequirement: null,
    },
    nextWeekWarning: null,
    createdAt: "2026-11-30T09:00:00.000Z",
    updatedAt: "2026-11-30T09:00:00.000Z",
    ...overrides,
  };
}

function buildOption(
  chainId: string,
  chainName: string,
  chainColor: string,
  offerId: string,
  selectedOfferId: string,
  price: number,
  selectedPrice: number,
): TripPlanOptionDto {
  return {
    chainIds: [chainId],
    chains: [{ chainId, chainName, chainColor }],
    chainGroups: [
      {
        chainId,
        chainName,
        chainColor,
        entries: [
          {
            shoppingListEntryId: 1,
            label: "Arla Letmælk",
            quantity: 1,
            productId: "prod-milk",
            productName: "Arla Letmælk",
            categoryId: "mejeri",
            categoryName: "Mejeri",
            selectedOfferId,
            selectedChainId: "rema-1000",
            selectedChainName: "REMA 1000",
            selectedOfferTotalPrice: selectedPrice,
            selectedOfferMinBuyQuantity: 1,
            selectedOfferCheckoutTotal: selectedPrice,
            assignedOffer: {
              offerId,
              chainId,
              chainName,
              chainColor,
              title: `Arla Letmælk (${chainName})`,
              totalPrice: price,
              unitPriceMin: price,
              unitPriceMax: null,
              standardUnit: "l",
              minBuyQuantity: 1,
              packSizeDisplay: "1 l",
              validFrom: "2026-11-29T00:00:00.000Z",
              validTo: "2026-12-05T23:59:59.000Z",
              nonMemberPrice: null,
              memberRequirement: null,
            },
            switchedChain: chainId !== "rema-1000",
            bundleCount: 1,
            effectiveUnits: 1,
            checkoutTotal: price,
            savingsVsSelected: selectedPrice - price,
          },
        ],
        entryCount: 1,
        subtotal: price,
        selectedBaselineSubtotal: selectedPrice,
        savingsVsSelected: selectedPrice - price,
      },
    ],
    coveredEntryCount: 1,
    totalOfferEntryCount: 1,
    uncoveredEntryCount: 0,
    coverageRatio: 1,
    isFullCoverage: true,
    grandTotal: price,
    selectedBaselineTotal: selectedPrice,
    savingsVsSelected: selectedPrice - price,
    uncoveredEntries: [],
  };
}

function createApplyHarness(options?: {
  initialOfferId?: string;
  applyCounts?: { updatedCount: number; mergedCount: number; skippedCount: number };
  recommendedAlreadyApplied?: boolean;
}) {
  const initialOfferId = options?.initialOfferId ?? "offer-rema-milk";
  const applyCounts = options?.applyCounts ?? {
    updatedCount: 1,
    mergedCount: 0,
    skippedCount: 0,
  };
  let entries: ShoppingListEntryDto[] = [
    makeEntry({
      id: 1,
      label: "Arla Letmælk (REMA 1000)",
      selectedOfferId: initialOfferId,
    }),
  ];

  const applyRequests: ApplyTripPlanRequest[] = [];
  const restoreRequests: RestoreShoppingListSnapshotRequest[] = [];
  let tripPlanFetchCount = 0;

  const undoSnapshot: ShoppingListUndoSnapshot = {
    updatedEntries: [
      {
        id: 1,
        kind: "offer",
        label: "Arla Letmælk (REMA 1000)",
        quantity: 1,
        checked: false,
        selectedOfferId: initialOfferId,
        productId: "prod-milk",
        categoryId: "mejeri",
        createdAt: "2026-11-30T09:00:00.000Z",
        updatedAt: "2026-11-30T09:00:00.000Z",
      },
    ],
    deletedEntries: [],
  };

  const toListResponse = (): ShoppingListResponse => ({
    entries,
    summary: {
      totalEntries: entries.length,
      uncheckedEntries: entries.filter((e) => !e.checked).length,
      checkedEntries: entries.filter((e) => e.checked).length,
      offerEntries: entries.filter((e) => e.kind === "offer").length,
      freeTextEntries: entries.filter((e) => e.kind === "free_text").length,
      warningCount: 0,
    },
  });

  const buildPlan = (): OptimizeTripPlanResponse => {
    const recOfferId = options?.recommendedAlreadyApplied
      ? initialOfferId
      : "offer-netto-milk";
    return {
      status: "optimal",
      priorityMode: "max_coverage_then_lowest_total",
      maxChains: 1,
      effectiveMaxChains: 1,
      eligibleChainIds: ["rema-1000", "netto", "lidl"],
      includeNonFood: false,
      evaluatedSubsetCount: 3,
      totalOfferEntryCount: 1,
      freeTextEntryCount: 0,
      fullCoverageFeasible: true,
      minChainsForFullCoverage: 1,
      recommendedPlan: buildOption(
        options?.recommendedAlreadyApplied ? "rema-1000" : "netto",
        options?.recommendedAlreadyApplied ? "REMA 1000" : "Netto",
        options?.recommendedAlreadyApplied ? "#014693" : "#E5B800",
        recOfferId,
        initialOfferId,
        10,
        14,
      ),
      alternatives: [
        buildOption(
          "lidl",
          "Lidl",
          "#0347A1",
          "offer-lidl-milk",
          initialOfferId,
          12,
          14,
        ),
      ],
      uncoveredEntries: [],
      freeTextEntries: [],
    };
  };

  const fetchMock: typeof fetch = async (input, init) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();

    if (url.pathname === "/api/auth/session") {
      return jsonResponse({ authenticated: true, authEnabled: false });
    }
    if (url.pathname === "/api/sync/status") {
      return jsonResponse(syncStatusFixture);
    }
    if (url.pathname === "/api/chains") {
      return jsonResponse({ chains: chainsFixture });
    }
    if (url.pathname === "/api/categories") {
      return jsonResponse({ categories: categoriesFixture });
    }
    if (url.pathname === "/api/settings") {
      return jsonResponse({
        defaultChainIds: ["rema-1000", "netto", "lidl"],
        includeNonFood: false,
        tripPlanPriorityMode: "max_coverage_then_lowest_total",
        tripPlanMaxChains: 1,
        updatedAt: "2026-11-30T10:00:00.000Z",
      });
    }
    if (url.pathname === "/api/offers") {
      const body: OffersResponse = {
        groups: [],
        meta: {
          window: "current",
          sort: "category",
          totalGroups: 0,
          totalOffers: 0,
        },
      };
      return jsonResponse(body);
    }
    if (url.pathname === "/api/watches") {
      return jsonResponse({ watches: [] });
    }
    if (url.pathname === "/api/watch-matches") {
      return jsonResponse({ matches: [], unreadCount: 0, totalCount: 0 });
    }
    if (url.pathname === "/api/trip-plan/optimize" && method === "POST") {
      tripPlanFetchCount += 1;
      return jsonResponse(buildPlan());
    }
    if (url.pathname === "/api/shopping-list" && method === "GET") {
      return jsonResponse(toListResponse());
    }
    if (url.pathname === "/api/shopping-list/apply-trip-plan" && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as ApplyTripPlanRequest;
      applyRequests.push(body);
      const assignedOfferId = body.assignments[0]?.offerId ?? "offer-netto-milk";
      entries = entries.map((e) => ({
        ...e,
        selectedOfferId: assignedOfferId,
        label:
          assignedOfferId === "offer-lidl-milk"
            ? "Arla Letmælk (Lidl)"
            : "Arla Letmælk (Netto)",
      }));
      const response: ApplyTripPlanResponse = {
        ...toListResponse(),
        ...applyCounts,
        undoSnapshot:
          applyCounts.updatedCount === 0 && applyCounts.mergedCount === 0
            ? { updatedEntries: [], deletedEntries: [] }
            : undoSnapshot,
      };
      return jsonResponse(response);
    }
    if (url.pathname === "/api/shopping-list/restore-snapshot" && method === "POST") {
      const body = JSON.parse(
        String(init?.body ?? "{}"),
      ) as RestoreShoppingListSnapshotRequest;
      restoreRequests.push(body);
      entries = [
        makeEntry({
          id: 1,
          label: "Arla Letmælk (REMA 1000)",
          selectedOfferId: initialOfferId,
        }),
      ];
      return jsonResponse(toListResponse());
    }
    if (url.pathname.startsWith("/api/shopping-list/") && method === "PATCH") {
      const patch = JSON.parse(String(init?.body ?? "{}")) as {
        checked?: boolean;
        quantity?: number;
      };
      const id = Number(url.pathname.split("/").pop());
      entries = entries.map((e) =>
        e.id === id ? { ...e, ...patch } : e,
      );
      return jsonResponse(entries.find((e) => e.id === id));
    }

    throw new Error(`Unhandled request: ${method} ${url.pathname}`);
  };

  return {
    fetchMock,
    applyRequests,
    restoreRequests,
    getTripPlanFetchCount: () => tripPlanFetchCount,
  };
}

describe("Trip Plan 'Brug denne plan' + one-shot Fortryd UI seam (#193)", () => {
  it("applies recommended plan, navigates to Shopping List with undo banner, invalidates both queries, and rolls back via Fortryd", async () => {
    const user = userEvent.setup();
    const queryClient = createAppQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const harness = createApplyHarness({
      applyCounts: { updatedCount: 1, mergedCount: 0, skippedCount: 1 },
    });

    render(<App fetchImpl={harness.fetchMock} queryClient={queryClient} />);

    await user.click(await screen.findByRole("tab", { name: /indkøbsplan/i }));
    const applyButton = await screen.findByRole("button", {
      name: /brug denne plan/i,
    });
    expect(applyButton).toBeEnabled();

    invalidateSpy.mockClear();
    await user.click(applyButton);

    await waitFor(() => {
      expect(harness.applyRequests).toHaveLength(1);
    });
    expect(harness.applyRequests[0]).toEqual({
      assignments: [{ shoppingListEntryId: 1, offerId: "offer-netto-milk" }],
    });

    // Navigates straight to Shopping List tab and displays banner with Fortryd + Luk
    expect(
      await screen.findByRole("heading", { name: /indkøbsliste/i }),
    ).toBeInTheDocument();
    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent(/opdaterede 1 vare efter indkøbsplanen/i);
    expect(banner).toHaveTextContent(/1 sprunget over/i);
    expect(
      await screen.findByText("Arla Letmælk (Netto)"),
    ).toBeInTheDocument();

    // Invalidated both Shopping List and Trip Plan queries
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: shoppingListQueryPrefix(),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: tripPlanQueryPrefix(),
    });

    // Clicking Fortryd restores snapshot, hides banner, and invalidates both queries
    invalidateSpy.mockClear();
    await user.click(screen.getByRole("button", { name: /^fortryd$/i }));

    await waitFor(() => {
      expect(harness.restoreRequests).toHaveLength(1);
    });
    expect(
      screen.queryByText(/opdaterede 1 vare efter indkøbsplanen/i),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByText("Arla Letmælk (REMA 1000)"),
    ).toBeInTheDocument();
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: shoppingListQueryPrefix(),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: tripPlanQueryPrefix(),
    });
  });

  it("applies a selected alternative plan and auto-hides the undo banner on subsequent Shopping List edit", async () => {
    const user = userEvent.setup();
    const harness = createApplyHarness({
      applyCounts: { updatedCount: 1, mergedCount: 1, skippedCount: 0 },
    });

    render(<App fetchImpl={harness.fetchMock} />);

    await user.click(await screen.findByRole("tab", { name: /indkøbsplan/i }));
    await user.click(await screen.findByRole("button", { name: /^vis plan$/i }));

    await user.click(
      await screen.findByRole("button", { name: /brug denne plan/i }),
    );

    await waitFor(() => {
      expect(harness.applyRequests).toHaveLength(1);
    });
    expect(harness.applyRequests[0]).toEqual({
      assignments: [{ shoppingListEntryId: 1, offerId: "offer-lidl-milk" }],
    });

    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent(/1 flettet/i);
    expect(await screen.findByText("Arla Letmælk (Lidl)")).toBeInTheDocument();

    // Any subsequent Shopping List mutation automatically clears the undo banner
    await user.click(
      screen.getByRole("checkbox", { name: /marker arla letmælk/i }),
    );
    await waitFor(() => {
      expect(
        screen.queryByText(/opdaterede 1 vare efter indkøbsplanen/i),
      ).not.toBeInTheDocument();
    });
  });

  it("disables apply button as 'Allerede på indkøbslisten' when 0 covered entries change, and allows dismissing banner with Luk", async () => {
    const user = userEvent.setup();
    const harness = createApplyHarness({
      recommendedAlreadyApplied: true,
    });

    render(<App fetchImpl={harness.fetchMock} />);

    await user.click(await screen.findByRole("tab", { name: /indkøbsplan/i }));
    const disabledBtn = await screen.findByRole("button", {
      name: /allerede på indkøbslisten/i,
    });
    expect(disabledBtn).toBeDisabled();

    // Switching to alternative plan (which differs) re-enables 'Brug denne plan'
    await user.click(await screen.findByRole("button", { name: /^vis plan$/i }));
    const enabledBtn = await screen.findByRole("button", {
      name: /brug denne plan/i,
    });
    expect(enabledBtn).toBeEnabled();
    await user.click(enabledBtn);

    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent(/opdaterede 1 vare efter indkøbsplanen/i);
    await user.click(screen.getByRole("button", { name: /^luk$/i }));
    expect(
      screen.queryByText(/opdaterede 1 vare efter indkøbsplanen/i),
    ).not.toBeInTheDocument();
  });
});
