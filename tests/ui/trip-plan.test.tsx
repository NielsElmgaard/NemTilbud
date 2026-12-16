// @vitest-environment jsdom
import {
  act,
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
  AppSettingsDto,
  CategoryDto,
  ChainDto,
  OffersResponse,
  OptimizeTripPlanRequest,
  OptimizeTripPlanResponse,
  ShoppingListResponse,
  SyncStatusResponse,
  TripPlanOptionDto,
  UpdateAppSettingsRequest,
} from "../../src/shared/types.js";

const originalMatchMedia = window.matchMedia;

function setDesktopMatchMedia(isDesktop: boolean) {
  let currentMatches = isDesktop;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      get matches() {
        return query.includes("min-width: 1024px") ? currentMatches : false;
      },
      media: query,
      onchange: null,
      addEventListener: vi.fn(
        (_type: string, cb: (event: MediaQueryListEvent) => void) => {
          listeners.add(cb);
        },
      ),
      removeEventListener: vi.fn(
        (_type: string, cb: (event: MediaQueryListEvent) => void) => {
          listeners.delete(cb);
        },
      ),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

  return (nextIsDesktop: boolean) => {
    currentMatches = nextIsDesktop;
    const event = {
      matches: nextIsDesktop,
      media: "(min-width: 1024px)",
    } as MediaQueryListEvent;
    for (const listener of listeners) {
      listener(event);
    }
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: originalMatchMedia,
  });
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
  {
    id: "meny",
    name: "MENY",
    externalId: "meny",
    color: "#CD0931",
    logoUrl: null,
    isActiveByDefault: true,
  },
];

const categoriesFixture: CategoryDto[] = [
  {
    id: "smoer-og-blandingsprodukter",
    name: "Smør & blandingsprodukter",
    sortOrder: 7,
  },
];

const syncStatusFixture: SyncStatusResponse = {
  lastSuccessfulSyncAt: "2026-11-30T10:00:00.000Z",
  isStale: false,
  staleThresholdHours: 12,
  chains: chainsFixture.map((c) => ({
    chainId: c.id,
    chainName: c.name,
    chainColor: c.color,
    lastSyncAt: "2026-11-30T10:00:00.000Z",
    lastSuccessfulSyncAt: "2026-11-30T10:00:00.000Z",
    lastStatus: "success",
    lastError: null,
    circularsCount: 1,
    offersCount: 4,
  })),
};

const shoppingListFixture: ShoppingListResponse = {
  entries: [
    {
      id: 1,
      kind: "offer",
      label: "Lurpak smør",
      quantity: 2,
      checked: false,
      selectedOfferId: "rema:w49:lurpak",
      productId: "prod:lurpak",
      productName: "Lurpak Smør",
      brand: "Lurpak",
      categoryId: "smoer-og-blandingsprodukter",
      categoryName: "Smør & blandingsprodukter",
      selectedOffer: {
        id: "rema:w49:lurpak",
        chainId: "rema-1000",
        chainName: "REMA 1000",
        chainColor: "#014693",
        title: "Lurpak smør",
        description: "200 g",
        totalPrice: 18,
        currency: "DKK",
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        isNonFood: false,
        isUpcoming: false,
        isExpired: false,
        unitPriceMin: 90,
        unitPriceMax: 90,
        standardUnit: "kg",
        minBuyQuantity: 1,
        packSizeDisplay: "200 g",
        nonMemberPrice: null,
        memberRequirement: null,
      },
      nextWeekWarning: null,
      createdAt: "2026-11-30T10:00:00.000Z",
      updatedAt: "2026-11-30T10:00:00.000Z",
    },
    {
      id: 2,
      kind: "offer",
      label: "Barilla pasta",
      quantity: 3,
      checked: false,
      selectedOfferId: "lidl:w49:pasta",
      productId: "prod:pasta",
      productName: "Barilla Pasta",
      brand: "Barilla",
      categoryId: "pasta-ris-og-korn",
      categoryName: "Pasta, ris & korn",
      selectedOffer: {
        id: "lidl:w49:pasta",
        chainId: "lidl",
        chainName: "Lidl",
        chainColor: "#0347A1",
        title: "Barilla pasta",
        description: "3 for 30 kr.",
        totalPrice: 30,
        currency: "DKK",
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        isNonFood: false,
        isUpcoming: false,
        isExpired: false,
        unitPriceMin: 10,
        unitPriceMax: 10,
        standardUnit: "stk",
        minBuyQuantity: 3,
        packSizeDisplay: "3 stk.",
        nonMemberPrice: null,
        memberRequirement: null,
      },
      nextWeekWarning: null,
      createdAt: "2026-11-30T10:01:00.000Z",
      updatedAt: "2026-11-30T10:01:00.000Z",
    },
    {
      id: 3,
      kind: "offer",
      label: "Merrild kaffe",
      quantity: 1,
      checked: false,
      selectedOfferId: "meny:w49:coffee",
      productId: "prod:coffee",
      productName: "Merrild Kaffe",
      brand: "Merrild",
      categoryId: "kaffe-og-te",
      categoryName: "Kaffe & te",
      selectedOffer: {
        id: "meny:w49:coffee",
        chainId: "meny",
        chainName: "MENY",
        chainColor: "#CD0931",
        title: "Merrild kaffe",
        description: "400 g",
        totalPrice: 45,
        currency: "DKK",
        validFrom: "2026-11-28T23:00:00.000Z",
        validTo: "2026-12-05T22:59:59.000Z",
        isNonFood: false,
        isUpcoming: false,
        isExpired: false,
        unitPriceMin: 112.5,
        unitPriceMax: 112.5,
        standardUnit: "kg",
        minBuyQuantity: 1,
        packSizeDisplay: "400 g",
        nonMemberPrice: null,
        memberRequirement: null,
      },
      nextWeekWarning: null,
      createdAt: "2026-11-30T10:02:00.000Z",
      updatedAt: "2026-11-30T10:02:00.000Z",
    },
    {
      id: 4,
      kind: "free_text",
      label: "bagepapir",
      quantity: 1,
      checked: false,
      selectedOfferId: null,
      productId: null,
      productName: null,
      brand: null,
      categoryId: null,
      categoryName: null,
      selectedOffer: null,
      nextWeekWarning: null,
      createdAt: "2026-11-30T10:03:00.000Z",
      updatedAt: "2026-11-30T10:03:00.000Z",
    },
  ],
  summary: {
    totalEntries: 4,
    uncheckedEntries: 4,
    checkedEntries: 0,
    offerEntries: 3,
    freeTextEntries: 1,
    warningCount: 0,
  },
};

function makeOption(
  chainIds: string[],
  grandTotal: number,
  selectedBaselineTotal: number,
  coveredEntryCount: number,
  includeUncoveredCoffee: boolean,
): TripPlanOptionDto {
  const chains = chainIds.map((id) => {
    const found = chainsFixture.find((c) => c.id === id)!;
    return { chainId: found.id, chainName: found.name, chainColor: found.color };
  });

  const chainGroups = chains.map((chain, index) => {
    if (chain.chainId === "netto") {
      return {
        chainId: "netto",
        chainName: "Netto",
        chainColor: "#E5B800",
        entryCount: 1,
        subtotal: 28,
        selectedBaselineSubtotal: 36,
        savingsVsSelected: 8,
        entries: [
          {
            shoppingListEntryId: 1,
            label: "Lurpak smør",
            quantity: 2,
            productId: "prod:lurpak",
            productName: "Lurpak Smør",
            categoryId: "smoer-og-blandingsprodukter",
            categoryName: "Smør & blandingsprodukter",
            selectedOfferId: "rema:w49:lurpak",
            selectedChainId: "rema-1000",
            selectedChainName: "REMA 1000",
            selectedOfferTotalPrice: 18,
            selectedOfferMinBuyQuantity: 1,
            selectedOfferCheckoutTotal: 36,
            assignedOffer: {
              offerId: "netto:w49:lurpak",
              chainId: "netto",
              chainName: "Netto",
              chainColor: "#E5B800",
              title: "Lurpak smør",
              totalPrice: 14,
              unitPriceMin: 70,
              unitPriceMax: 70,
              standardUnit: "kg" as const,
              minBuyQuantity: 1,
              packSizeDisplay: "200 g",
              nonMemberPrice: null,
              memberRequirement: null,
              validFrom: "2026-11-28T23:00:00.000Z",
              validTo: "2026-12-05T22:59:59.000Z",
            },
            switchedChain: true,
            bundleCount: 2,
            effectiveUnits: 2,
            checkoutTotal: 28,
            savingsVsSelected: 8,
          },
        ],
      };
    }

    return {
      chainId: chain.chainId,
      chainName: chain.chainName,
      chainColor: chain.chainColor,
      entryCount: 1,
      subtotal: index === 0 ? grandTotal : Math.max(30, grandTotal - 28),
      selectedBaselineSubtotal: selectedBaselineTotal - (chainIds.includes("netto") ? 36 : 0),
      savingsVsSelected: 0,
      entries: [
        {
          shoppingListEntryId: 2,
          label: "Barilla pasta",
          quantity: 3,
          productId: "prod:pasta",
          productName: "Barilla Pasta",
          categoryId: "pasta-ris-og-korn",
          categoryName: "Pasta, ris & korn",
          selectedOfferId: "lidl:w49:pasta",
          selectedChainId: "lidl",
          selectedChainName: "Lidl",
          selectedOfferTotalPrice: 30,
          selectedOfferMinBuyQuantity: 3,
          selectedOfferCheckoutTotal: 30,
          assignedOffer: {
            offerId: `${chain.chainId}:w49:pasta`,
            chainId: chain.chainId,
            chainName: chain.chainName,
            chainColor: chain.chainColor,
            title: "Barilla pasta",
            totalPrice: 30,
            unitPriceMin: 10,
            unitPriceMax: 10,
            standardUnit: "stk" as const,
            minBuyQuantity: 3,
            packSizeDisplay: "3 stk.",
            nonMemberPrice: null,
            memberRequirement: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
          },
          switchedChain: chain.chainId !== "lidl",
          bundleCount: 1,
          effectiveUnits: 3,
          checkoutTotal: 30,
          savingsVsSelected: 0,
        },
      ],
    };
  });

  const uncoveredEntries = includeUncoveredCoffee
    ? [
        {
          shoppingListEntryId: 3,
          label: "Merrild kaffe",
          quantity: 1,
          productId: "prod:coffee",
          productName: "Merrild Kaffe",
          categoryId: "kaffe-og-te",
          categoryName: "Kaffe & te",
          selectedOfferId: "meny:w49:coffee",
          selectedChainId: "meny",
          selectedChainName: "MENY",
          selectedOfferTotalPrice: 45,
          selectedOfferMinBuyQuantity: 1,
          selectedOfferCheckoutTotal: 45,
          reason: "not_in_selected_chains" as const,
        },
      ]
    : [];

  return {
    chainIds,
    chains,
    chainGroups,
    coveredEntryCount,
    totalOfferEntryCount: 3,
    uncoveredEntryCount: 3 - coveredEntryCount,
    coverageRatio: Math.round((coveredEntryCount / 3) * 100) / 100,
    isFullCoverage: coveredEntryCount === 3,
    grandTotal,
    selectedBaselineTotal,
    savingsVsSelected: selectedBaselineTotal - grandTotal,
    uncoveredEntries,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createTripPlanHarness(options?: { noMatchWhenOnlyRema?: boolean }) {
  let settings: AppSettingsDto = {
    defaultChainIds: ["rema-1000", "netto", "lidl", "meny"],
    includeNonFood: false,
    tripPlanPriorityMode: "max_coverage_then_lowest_total",
    tripPlanMaxChains: 2,
    updatedAt: "2026-11-30T10:00:00.000Z",
  };

  const optimizeCalls: OptimizeTripPlanRequest[] = [];
  const settingsPatches: UpdateAppSettingsRequest[] = [];

  const stubFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();

    if (url.pathname === "/api/chains") {
      return jsonResponse({ chains: chainsFixture });
    }
    if (url.pathname === "/api/categories") {
      return jsonResponse({ categories: categoriesFixture });
    }
    if (url.pathname === "/api/sync/status") {
      return jsonResponse(syncStatusFixture);
    }
    if (url.pathname === "/api/settings") {
      if (method === "PATCH") {
        const patch = JSON.parse(
          String(init?.body ?? "{}"),
        ) as UpdateAppSettingsRequest;
        settingsPatches.push(patch);
        settings = { ...settings, ...patch };
      }
      return jsonResponse(settings);
    }
    if (url.pathname === "/api/offers") {
      const res: OffersResponse = {
        groups: [],
        meta: { window: "current", sort: "category", totalGroups: 0, totalOffers: 0 },
      };
      return jsonResponse(res);
    }
    if (url.pathname === "/api/shopping-list") {
      return jsonResponse(shoppingListFixture);
    }
    if (url.pathname === "/api/trip-plan/optimize" && method === "POST") {
      const body = JSON.parse(
        String(init?.body ?? "{}"),
      ) as OptimizeTripPlanRequest;
      optimizeCalls.push(body);

      const priorityMode =
        body.priorityMode ?? settings.tripPlanPriorityMode;
      const maxChains = body.maxChains ?? settings.tripPlanMaxChains;
      const eligibleChainIds =
        body.eligibleChainIds ?? settings.defaultChainIds;

      if (
        options?.noMatchWhenOnlyRema &&
        eligibleChainIds.length === 1 &&
        eligibleChainIds[0] === "rema-1000"
      ) {
        const response: OptimizeTripPlanResponse = {
          status: "no_matching_offers",
          priorityMode,
          maxChains,
          effectiveMaxChains: 1,
          eligibleChainIds,
          includeNonFood: body.includeNonFood ?? false,
          evaluatedSubsetCount: 1,
          totalOfferEntryCount: 3,
          freeTextEntryCount: 1,
          fullCoverageFeasible: false,
          minChainsForFullCoverage: null,
          recommendedPlan: null,
          alternatives: [],
          uncoveredEntries: [
            {
              shoppingListEntryId: 1,
              label: "Lurpak smør",
              quantity: 2,
              productId: "prod:lurpak",
              productName: "Lurpak Smør",
              categoryId: "smoer-og-blandingsprodukter",
              categoryName: "Smør & blandingsprodukter",
              selectedOfferId: "rema:w49:lurpak",
              selectedChainId: "rema-1000",
              selectedChainName: "REMA 1000",
              selectedOfferTotalPrice: 18,
              selectedOfferMinBuyQuantity: 1,
              selectedOfferCheckoutTotal: 36,
              reason: "no_valid_offer",
            },
          ],
          freeTextEntries: [
            { shoppingListEntryId: 4, label: "bagepapir", quantity: 1 },
          ],
        };
        return jsonResponse(response);
      }

      if (priorityMode === "full_coverage_only" && maxChains < 3) {
        const fallback = makeOption(["netto", "lidl"], 58, 66, 2, true);
        const response: OptimizeTripPlanResponse = {
          status: "full_coverage_infeasible",
          priorityMode,
          maxChains,
          effectiveMaxChains: Math.min(maxChains, eligibleChainIds.length),
          eligibleChainIds,
          includeNonFood: body.includeNonFood ?? false,
          evaluatedSubsetCount: 10,
          totalOfferEntryCount: 3,
          freeTextEntryCount: 1,
          fullCoverageFeasible: false,
          minChainsForFullCoverage: 3,
          recommendedPlan: fallback,
          alternatives: [
            makeOption(["rema-1000", "lidl"], 66, 66, 2, true),
          ],
          uncoveredEntries: fallback.uncoveredEntries,
          freeTextEntries: [
            { shoppingListEntryId: 4, label: "bagepapir", quantity: 1 },
          ],
        };
        return jsonResponse(response);
      }

      const primary =
        priorityMode === "lowest_total_then_max_coverage"
          ? makeOption(["netto"], 28, 36, 1, true)
          : makeOption(["netto", "lidl"], 58, 66, 2, true);

      const alternatives = [
        makeOption(["rema-1000", "lidl"], 66, 66, 2, true),
        makeOption(["netto", "meny"], 73, 81, 2, false),
        makeOption(["lidl", "meny"], 75, 75, 2, false),
      ];

      const response: OptimizeTripPlanResponse = {
        status: "optimal",
        priorityMode,
        maxChains,
        effectiveMaxChains: Math.min(maxChains, eligibleChainIds.length),
        eligibleChainIds,
        includeNonFood: body.includeNonFood ?? false,
        evaluatedSubsetCount: 10,
        totalOfferEntryCount: 3,
        freeTextEntryCount: 1,
        fullCoverageFeasible: maxChains >= 3,
        minChainsForFullCoverage: 3,
        recommendedPlan: primary,
        alternatives,
        uncoveredEntries: primary.uncoveredEntries,
        freeTextEntries: [
          { shoppingListEntryId: 4, label: "bagepapir", quantity: 1 },
        ],
      };
      return jsonResponse(response);
    }

    return jsonResponse({ error: "Not found" }, 404);
  }) as unknown as typeof fetch;

  return { stubFetch, optimizeCalls, settingsPatches };
}

describe("NemTilbud Trip Plan Optimizer Danish UI seam", () => {
  it("below 1024 px shows compact summary bar + recommended plan above the fold, configures options via Tilpas SheetModal, prevents deselecting last Chain, and switches alternatives", async () => {
    const user = userEvent.setup();
    const { stubFetch, optimizeCalls, settingsPatches } = createTripPlanHarness();

    render(<App fetchImpl={stubFetch} />);

    const tripPlanTab = await screen.findByRole("tab", {
      name: /indkøbsplan/i,
    });
    await user.click(tripPlanTab);

    await waitFor(() => {
      expect(optimizeCalls.length).toBeGreaterThanOrEqual(1);
    });
    expect(optimizeCalls[0]).toMatchObject({
      maxChains: 2,
      priorityMode: "max_coverage_then_lowest_total",
    });

    // Recommended plan appears immediately beneath compact summary strip (without inline config controls)
    expect(await screen.findByText("58 kr.")).toBeInTheDocument();
    expect(screen.getAllByText(/spar 8 kr\./i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/højst 2 kæder/i)).toBeInTheDocument();
    expect(screen.getByText(/flest varer/i)).toBeInTheDocument();
    expect(screen.getByText(/4 kæder/i)).toBeInTheDocument();

    const tilpasButton = screen.getByRole("button", { name: /^tilpas$/i });
    expect(screen.queryByLabelText(/optimeringsprioritet/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/maks\. antal kæder/i)).not.toBeInTheDocument();

    const nettoChainCard = screen.getByRole("region", {
      name: /kædeplan for netto/i,
    });
    // Summary strip Tilpas button precedes Chain card in DOM order
    expect(
      tilpasButton.compareDocumentPosition(nettoChainCard) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    expect(within(nettoChainCard).getByText("Lurpak smør")).toBeInTheDocument();
    expect(within(nettoChainCard).getAllByText("28 kr.")).toHaveLength(2);
    expect(
      within(nettoChainCard).getByText(/skiftet fra rema 1000/i),
    ).toBeInTheDocument();

    const lidlChainCard = screen.getByRole("region", {
      name: /kædeplan for lidl/i,
    });
    expect(within(lidlChainCard).getByText("Barilla pasta")).toBeInTheDocument();
    expect(within(lidlChainCard).getByText(/min\. 3 stk\./i)).toBeInTheDocument();

    // Secondary sections: uncovered, free-text, and alternatives switching
    const uncoveredSection = screen.getByRole("region", {
      name: /ikke dækkede/i,
    });
    expect(within(uncoveredSection).getByText("Merrild kaffe")).toBeInTheDocument();

    const freeTextSection = screen.getByRole("region", {
      name: /fritekstvarer/i,
    });
    expect(within(freeTextSection).getByText("bagepapir")).toBeInTheDocument();

    const alternativesSection = screen.getByRole("region", {
      name: /alternative kædekombinationer/i,
    });
    const altItems = within(alternativesSection).getAllByRole("listitem");
    expect(altItems).toHaveLength(3);
    expect(within(alternativesSection).getByText(/66 kr\./)).toBeInTheDocument();
    expect(within(alternativesSection).getByText(/73 kr\./)).toBeInTheDocument();
    expect(within(alternativesSection).getByText(/75 kr\./)).toBeInTheDocument();

    await user.click(
      within(altItems[0]!).getByRole("button", { name: /vis plan/i }),
    );
    expect(await screen.findByText(/viser alternativ #1/i)).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /tilbage til anbefalet/i }),
    );
    expect(screen.queryByText(/viser alternativ #1/i)).not.toBeInTheDocument();

    // Open mobile Tilpas SheetModal
    await user.click(tilpasButton);
    const tilpasDialog = await screen.findByRole("dialog", {
      name: /tilpas/i,
    });

    // Toggle eligible Chains inside sheet and verify last remaining Chain cannot be deselected
    const eligibleChainsGroup = within(tilpasDialog).getByRole("group", {
      name: /vælg mulige kæder/i,
    });
    await user.click(
      within(eligibleChainsGroup).getByRole("button", { name: "MENY" }),
    );
    await waitFor(() => {
      expect(
        optimizeCalls.some(
          (c) =>
            Array.isArray(c.eligibleChainIds) &&
            !c.eligibleChainIds.includes("meny"),
        ),
      ).toBe(true);
    });

    await user.click(
      within(eligibleChainsGroup).getByRole("button", { name: "Lidl" }),
    );
    await user.click(
      within(eligibleChainsGroup).getByRole("button", { name: "Netto" }),
    );
    const remaChip = within(eligibleChainsGroup).getByRole("button", {
      name: "REMA 1000",
    });
    expect(remaChip).toBeDisabled();
    // Re-enable Lidl and Netto for the next checks
    await user.click(
      within(eligibleChainsGroup).getByRole("button", { name: "Lidl" }),
    );
    await user.click(
      within(eligibleChainsGroup).getByRole("button", { name: "Netto" }),
    );

    // Switch priority mode inside sheet -> live infeasible notice updates
    const prioritySelect = within(tilpasDialog).getByLabelText(
      /optimeringsprioritet/i,
    );
    await user.selectOptions(prioritySelect, "full_coverage_only");

    await waitFor(() => {
      expect(
        optimizeCalls.some((c) => c.priorityMode === "full_coverage_only"),
      ).toBe(true);
    });
    expect(
      await screen.findByText(/100 % dækning er ikke mulig/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/mindst 3 kæder/i)).toBeInTheDocument();

    // Change max Chain count N to 3 inside sheet
    const maxChainsSelect = within(tilpasDialog).getByLabelText(
      /maks\. antal kæder/i,
    );
    await user.selectOptions(maxChainsSelect, "3");

    await waitFor(() => {
      expect(
        optimizeCalls.some(
          (c) => c.maxChains === 3 && c.priorityMode === "full_coverage_only",
        ),
      ).toBe(true);
    });

    // Save defaults and trigger Genberegn from inside the sheet
    await user.click(
      within(tilpasDialog).getByRole("button", { name: /gem som standard/i }),
    );
    await waitFor(() => {
      expect(settingsPatches).toHaveLength(1);
    });
    expect(settingsPatches[0]).toEqual({
      tripPlanPriorityMode: "full_coverage_only",
      tripPlanMaxChains: 3,
    });

    const optimizeCallsBeforeRefresh = optimizeCalls.length;
    await user.click(
      within(tilpasDialog).getByRole("button", { name: /genberegn/i }),
    );
    await waitFor(() => {
      expect(optimizeCalls.length).toBeGreaterThan(optimizeCallsBeforeRefresh);
    });

    // Close sheet and confirm summary strip reflects updated configuration
    await user.click(
      within(tilpasDialog).getByRole("button", { name: /vis indkøbsplan/i }),
    );
    expect(screen.queryByRole("dialog", { name: /tilpas/i })).not.toBeInTheDocument();
    expect(screen.getByText(/højst 3 kæder/i)).toBeInTheDocument();
    expect(screen.getByText(/100 % dækning/i)).toBeInTheDocument();
    expect(screen.getByText(/3 kæder/i)).toBeInTheDocument();

    // Save defaults directly from SettingsModal
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    const settingsDialog = await screen.findByRole("dialog", {
      name: "Indstillinger",
    });
    await user.selectOptions(
      within(settingsDialog).getByLabelText(/prioritet for indkøbsplan/i),
      "lowest_total_then_max_coverage",
    );
    await user.selectOptions(
      within(settingsDialog).getByLabelText(/standard maks\. antal kæder/i),
      "2",
    );
    await user.click(
      within(settingsDialog).getByRole("button", { name: "Gem indstillinger" }),
    );

    await waitFor(() => {
      expect(settingsPatches).toHaveLength(2);
    });
    expect(settingsPatches[1]).toMatchObject({
      tripPlanPriorityMode: "lowest_total_then_max_coverage",
      tripPlanMaxChains: 2,
    });
  });

  it("at >= 1024 px renders Trip Plan controls inline above the plan without Tilpas sheet", async () => {
    setDesktopMatchMedia(true);
    const user = userEvent.setup();
    const { stubFetch, optimizeCalls, settingsPatches } = createTripPlanHarness();

    render(<App fetchImpl={stubFetch} />);

    await user.click(await screen.findByRole("tab", { name: /indkøbsplan/i }));

    await waitFor(() => {
      expect(optimizeCalls.length).toBeGreaterThanOrEqual(1);
    });
    expect(await screen.findByText("58 kr.")).toBeInTheDocument();

    // No Tilpas button or dialog on desktop; controls are inline
    expect(
      screen.queryByRole("button", { name: /^tilpas$/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: /tilpas/i }),
    ).not.toBeInTheDocument();

    const maxChainsSelect = screen.getByLabelText(/maks\. antal kæder/i);
    const prioritySelect = screen.getByLabelText(/optimeringsprioritet/i);
    const eligibleChainsGroup = screen.getByRole("group", {
      name: /vælg mulige kæder/i,
    });

    await user.click(
      within(eligibleChainsGroup).getByRole("button", { name: "MENY" }),
    );
    await user.selectOptions(prioritySelect, "lowest_total_then_max_coverage");
    await user.selectOptions(maxChainsSelect, "3");

    await waitFor(() => {
      expect(
        optimizeCalls.some(
          (c) =>
            c.maxChains === 3 &&
            c.priorityMode === "lowest_total_then_max_coverage" &&
            Array.isArray(c.eligibleChainIds) &&
            !c.eligibleChainIds.includes("meny"),
        ),
      ).toBe(true);
    });

    const beforeRefresh = optimizeCalls.length;
    await user.click(screen.getByRole("button", { name: /genberegn/i }));
    await waitFor(() => {
      expect(optimizeCalls.length).toBeGreaterThan(beforeRefresh);
    });

    await user.click(
      screen.getByRole("button", { name: /gem som standard/i }),
    );
    await waitFor(() => {
      expect(settingsPatches).toHaveLength(1);
    });
    expect(settingsPatches[0]).toEqual({
      tripPlanPriorityMode: "lowest_total_then_max_coverage",
      tripPlanMaxChains: 3,
    });
  });

  it("auto-closes Tilpas SheetModal when viewport widens past 1024 px and displays no-matching-offers notice", async () => {
    const updateViewport = setDesktopMatchMedia(false);
    const user = userEvent.setup();
    const { stubFetch } = createTripPlanHarness({ noMatchWhenOnlyRema: true });

    render(<App fetchImpl={stubFetch} />);

    await user.click(await screen.findByRole("tab", { name: /indkøbsplan/i }));
    expect(await screen.findByText("58 kr.")).toBeInTheDocument();

    // Open mobile Tilpas sheet and deselect everything except REMA 1000
    await user.click(screen.getByRole("button", { name: /^tilpas$/i }));
    const tilpasDialog = await screen.findByRole("dialog", {
      name: /tilpas/i,
    });
    const eligibleChainsGroup = within(tilpasDialog).getByRole("group", {
      name: /vælg mulige kæder/i,
    });
    await user.click(
      within(eligibleChainsGroup).getByRole("button", { name: "MENY" }),
    );
    await user.click(
      within(eligibleChainsGroup).getByRole("button", { name: "Lidl" }),
    );
    await user.click(
      within(eligibleChainsGroup).getByRole("button", { name: "Netto" }),
    );

    expect(
      await screen.findByText(
        /ingen af dine åbne tilbudsvarer har et aktuelt tilbud/i,
      ),
    ).toBeInTheDocument();

    // Widen viewport past 1024 px -> Tilpas sheet closes automatically and inline controls appear
    act(() => {
      updateViewport(true);
    });

    expect(
      screen.queryByRole("dialog", { name: /tilpas/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText(/maks\. antal kæder/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/optimeringsprioritet/i)).toBeInTheDocument();
  });

  it("never renders 'undefined' in the mobile summary strip when priorityMode has an unexpected value", async () => {
    setDesktopMatchMedia(false);
    const user = userEvent.setup();
    const { stubFetch: baseFetch } = createTripPlanHarness();
    const stubFetch: typeof fetch = async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      if (url.pathname === "/api/settings" && (init?.method ?? "GET").toUpperCase() === "GET") {
        return jsonResponse({
          defaultChainIds: ["rema-1000", "netto", "lidl", "meny"],
          includeNonFood: false,
          tripPlanPriorityMode: "custom_mode",
          tripPlanMaxChains: 2,
          updatedAt: "2026-11-30T10:00:00.000Z",
        });
      }
      return baseFetch(input, init);
    };

    render(<App fetchImpl={stubFetch} />);

    await user.click(await screen.findByRole("tab", { name: /indkøbsplan/i }));
    expect(await screen.findByText(/højst 2 kæder/i)).toBeInTheDocument();
    expect(screen.queryByText(/undefined/i)).not.toBeInTheDocument();
    expect(screen.getByText(/custom_mode/i)).toBeInTheDocument();
  });
});
