// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.js";
import type {
  AppSettingsDto,
  CategoryDto,
  ChainDto,
  OfferDto,
  OffersResponse,
  PriceVerdictDto,
  ProductOfferGroupDto,
  SyncStatusResponse,
} from "../../src/shared/types.js";

const originalMatchMedia = window.matchMedia;

function setDesktopMatchMedia(isDesktop: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("min-width: 1024px") ? isDesktop : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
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
];

const categoriesFixture: CategoryDto[] = [
  { id: "frugt-og-groent", name: "Frugt & grønt", sortOrder: 1 },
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

const settingsFixture: AppSettingsDto = {
  defaultChainIds: ["rema-1000", "netto"],
  includeNonFood: false,
  tripPlanPriorityMode: "max_coverage_then_lowest_total",
  tripPlanMaxChains: 2,
  updatedAt: "2026-11-30T10:00:00.000Z",
};

function makeOffer(
  overrides: Partial<OfferDto> &
    Pick<OfferDto, "id" | "chainId" | "chainName" | "title" | "totalPrice">,
): OfferDto {
  return {
    chainColor: "#014693",
    circularId: "fake:w49",
    circularLabel: "Uge 49",
    externalId: overrides.id,
    description: null,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    validFrom: "2026-11-28T23:00:00.000Z",
    validTo: "2026-12-05T22:59:59.000Z",
    isNonFood: false,
    isUpcoming: false,
    isExpired: false,
    products: [{ id: "prod:generic", name: overrides.title, brand: null }],
    brand: null,
    categoryId: "smoer-og-blandingsprodukter",
    categoryName: "Smør & blandingsprodukter",
    unitPriceMin: null,
    unitPriceMax: null,
    standardUnit: null,
    minBuyQuantity: 1,
    packSizeDisplay: null,
    nonMemberPrice: null,
    memberRequirement: null,
    ...overrides,
  };
}

const greatVerdict: PriceVerdictDto = {
  status: "great",
  standardUnit: "kg",
  currentUnitPrice: 54,
  medianUnitPrice: 70,
  minUnitPrice: 50,
  maxUnitPrice: 80,
  deltaAbsolute: -16,
  deltaPercent: -22.9,
  dataPointCount: 4,
  minimumDataPoints: 3,
};

const averageVerdict: PriceVerdictDto = {
  status: "average",
  standardUnit: "stk",
  currentUnitPrice: 10,
  medianUnitPrice: 10,
  minUnitPrice: 9,
  maxUnitPrice: 12,
  deltaAbsolute: 0,
  deltaPercent: 0,
  dataPointCount: 4,
  minimumDataPoints: 3,
};

const lurpakOffer = makeOffer({
  id: "netto-lurpak",
  chainId: "netto",
  chainName: "Netto",
  chainColor: "#E5B800",
  title: "LURPAK Smør 250 g",
  totalPrice: 13.5,
  products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: null }],
  brand: "Lurpak",
  categoryId: "smoer-og-blandingsprodukter",
  categoryName: "Smør & blandingsprodukter",
  unitPriceMin: 54,
  unitPriceMax: 54,
  standardUnit: "kg",
  packSizeDisplay: "250 g",
  priceVerdict: greatVerdict,
});

const avocadoOffer = makeOffer({
  id: "rema-avocado",
  chainId: "rema-1000",
  chainName: "REMA 1000",
  title: "Avocado 2 stk",
  totalPrice: 20,
  products: [{ id: "prod:avocado", name: "Avocado", brand: null }],
  categoryId: "frugt-og-groent",
  categoryName: "Frugt & grønt",
  unitPriceMin: 10,
  unitPriceMax: 10,
  standardUnit: "stk",
  packSizeDisplay: "2 stk",
  priceVerdict: averageVerdict,
});

const currentGroups: ProductOfferGroupDto[] = [
  {
    productId: "prod:avocado",
    productName: "Avocado",
    brand: null,
    categoryId: "frugt-og-groent",
    categoryName: "Frugt & grønt",
    categorySortOrder: 1,
    bestOffer: avocadoOffer,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
    priceVerdict: averageVerdict,
    nextWeekWarning: null,
  },
  {
    productId: "prod:lurpak-smoer",
    productName: "Lurpak Smør",
    brand: "Lurpak",
    categoryId: "smoer-og-blandingsprodukter",
    categoryName: "Smør & blandingsprodukter",
    categorySortOrder: 7,
    bestOffer: lurpakOffer,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
    priceVerdict: greatVerdict,
    nextWeekWarning: null,
  },
];

const upcomingKaergaardenOffer = makeOffer({
  id: "rema-kaergaarden-next",
  chainId: "rema-1000",
  chainName: "REMA 1000",
  title: "Kærgården Original 200 g",
  totalPrice: 12,
  isUpcoming: true,
  products: [{ id: "prod:kaergaarden", name: "Kærgården", brand: null }],
  brand: "Kærgården",
  categoryId: "smoer-og-blandingsprodukter",
  categoryName: "Smør & blandingsprodukter",
  unitPriceMin: 60,
  unitPriceMax: 60,
  standardUnit: "kg",
  packSizeDisplay: "200 g",
  priceVerdict: greatVerdict,
});

const upcomingBananaOffer = makeOffer({
  id: "netto-banana-next",
  chainId: "netto",
  chainName: "Netto",
  chainColor: "#E5B800",
  title: "Bananer 1 kg",
  totalPrice: 15,
  isUpcoming: true,
  products: [{ id: "prod:banan", name: "Bananer", brand: null }],
  categoryId: "frugt-og-groent",
  categoryName: "Frugt & grønt",
  unitPriceMin: 15,
  unitPriceMax: 15,
  standardUnit: "kg",
  packSizeDisplay: "1 kg",
  priceVerdict: averageVerdict,
});

const upcomingGroups: ProductOfferGroupDto[] = [
  {
    productId: "prod:banan",
    productName: "Bananer",
    brand: null,
    categoryId: "frugt-og-groent",
    categoryName: "Frugt & grønt",
    categorySortOrder: 1,
    bestOffer: upcomingBananaOffer,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
    priceVerdict: averageVerdict,
    nextWeekWarning: null,
  },
  {
    productId: "prod:kaergaarden",
    productName: "Kærgården",
    brand: "Kærgården",
    categoryId: "smoer-og-blandingsprodukter",
    categoryName: "Smør & blandingsprodukter",
    categorySortOrder: 7,
    bestOffer: upcomingKaergaardenOffer,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
    priceVerdict: greatVerdict,
    nextWeekWarning: null,
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createStubFetch() {
  const offerRequests: string[] = [];
  const shoppingListRequests: string[] = [];
  const tripPlanRequests: string[] = [];

  const stubFetch: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("/api/sync/status")) {
      return jsonResponse(syncStatusFixture);
    }
    if (url.startsWith("/api/chains")) {
      return jsonResponse({ chains: chainsFixture });
    }
    if (url.startsWith("/api/categories")) {
      return jsonResponse({ categories: categoriesFixture });
    }
    if (url.startsWith("/api/settings")) {
      return jsonResponse(settingsFixture);
    }
    if (url.startsWith("/api/shopping-list")) {
      shoppingListRequests.push(url);
      return jsonResponse({
        entries: [],
        summary: {
          totalEntries: 0,
          uncheckedEntries: 0,
          checkedEntries: 0,
          offerEntries: 0,
          freeTextEntries: 0,
          warningCount: 0,
        },
      });
    }
    if (url.startsWith("/api/watches")) {
      return jsonResponse({ watches: [] });
    }
    if (url.startsWith("/api/watch-matches")) {
      return jsonResponse({ matches: [], unreadCount: 0, totalCount: 0 });
    }
    if (url.startsWith("/api/trip-plan/optimize")) {
      tripPlanRequests.push(url);
      return jsonResponse({
        priorityMode: "max_coverage_then_lowest_total",
        maxChains: 2,
        eligibleChainIds: ["rema-1000", "netto"],
        totalEntriesConsidered: 0,
        coveredEntriesCount: 0,
        uncoveredEntries: [],
        freeTextEntries: [],
        chains: [],
        totalEstimatedPrice: 0,
        alternatives: [],
      });
    }
    if (url.startsWith("/api/offers")) {
      offerRequests.push(url);
      const parsed = new URL(url, "http://localhost");
      const win = parsed.searchParams.get("window") ?? "current";
      const groups = win === "upcoming" ? upcomingGroups : currentGroups;
      return jsonResponse({
        groups,
        meta: {
          window: win === "upcoming" ? "upcoming" : "current",
          sort: "category",
          totalGroups: groups.length,
          totalOffers: groups.length,
        },
      } satisfies OffersResponse);
    }
    return new Response("Not found", { status: 404 });
  };

  return { stubFetch, offerRequests, shoppingListRequests, tripPlanRequests };
}

describe("NemTilbud Ticket #28 browser URL synchronization UI seam", () => {
  it("updates window.location.search via history.replaceState on search input with zero pushState or extra network calls, and omits empty q when cleared", async () => {
    const user = userEvent.setup();
    const { stubFetch, offerRequests, shoppingListRequests } = createStubFetch();
    const replaceStateSpy = vi.spyOn(window.history, "replaceState");
    const pushStateSpy = vi.spyOn(window.history, "pushState");

    render(<App fetchImpl={stubFetch} />);
    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();

    await waitFor(() => {
      expect(offerRequests).toHaveLength(1);
      expect(shoppingListRequests).toHaveLength(1);
    });
    expect(window.location.search).toBe("");

    const searchInput = screen.getByLabelText("Søg i tilbud");
    await user.type(searchInput, "lurpak");

    await waitFor(() => {
      expect(window.location.search).toBe("?q=lurpak");
      expect(screen.queryByText("Avocado")).not.toBeInTheDocument();
    });

    expect(pushStateSpy).not.toHaveBeenCalled();
    expect(replaceStateSpy).toHaveBeenCalled();
    expect(offerRequests).toHaveLength(1);
    expect(shoppingListRequests).toHaveLength(1);

    await user.clear(searchInput);

    await waitFor(() => {
      expect(window.location.search).toBe("");
      expect(screen.getByText("Avocado")).toBeInTheDocument();
    });
    expect(pushStateSpy).not.toHaveBeenCalled();
    expect(offerRequests).toHaveLength(1);
    expect(shoppingListRequests).toHaveLength(1);
  });

  it("synchronizes tab, window, categoryId, goodOffersOnly, and sort via replaceState, omits defaults, and preserves unrelated params", async () => {
    setDesktopMatchMedia(true);
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/?foo=bar");
    const { stubFetch, offerRequests, shoppingListRequests } = createStubFetch();
    const replaceStateSpy = vi.spyOn(window.history, "replaceState");
    const pushStateSpy = vi.spyOn(window.history, "pushState");

    render(<App fetchImpl={stubFetch} />);
    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();
    expect(window.location.search).toBe("?foo=bar");

    // 1. Category filter -> categoryId param, zero extra requests
    await user.selectOptions(
      screen.getByLabelText("Kategori"),
      "smoer-og-blandingsprodukter",
    );
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("foo")).toBe("bar");
      expect(params.get("categoryId")).toBe("smoer-og-blandingsprodukter");
      expect(params.has("tab")).toBe(false);
      expect(params.has("window")).toBe(false);
      expect(params.has("sort")).toBe(false);
      expect(params.has("goodOffersOnly")).toBe(false);
      expect(params.has("q")).toBe(false);
    });
    expect(offerRequests).toHaveLength(1);

    // 2. Toggle "Kun gode tilbud" -> goodOffersOnly=true, zero extra requests
    await user.click(screen.getByLabelText("Kun gode tilbud"));
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("goodOffersOnly")).toBe("true");
    });
    expect(offerRequests).toHaveLength(1);

    // 3. Change sort -> sort=unit_price, zero extra requests
    await user.selectOptions(screen.getByLabelText("Sortér efter"), "unit_price");
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("sort")).toBe("unit_price");
    });
    expect(offerRequests).toHaveLength(1);

    // 4. Switch validity window to "Næste uge" -> window=upcoming (fetches upcoming once)
    await user.click(screen.getByRole("button", { name: "Næste uge" }));
    expect(await screen.findByText("Kærgården")).toBeInTheDocument();
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("window")).toBe("upcoming");
    });
    expect(offerRequests).toHaveLength(2);

    // 5. Switch tab to "Indkøbsliste" -> tab=shopping-list (preserving active offer filters in URL)
    await user.click(screen.getByRole("tab", { name: /Indkøbsliste/i }));
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("tab")).toBe("shopping-list");
      expect(params.get("window")).toBe("upcoming");
      expect(params.get("categoryId")).toBe("smoer-og-blandingsprodukter");
      expect(params.get("goodOffersOnly")).toBe("true");
      expect(params.get("sort")).toBe("unit_price");
      expect(params.get("foo")).toBe("bar");
    });

    // 6. Switch back to "Tilbud" and reset all filters to defaults -> defaults omitted, only foo=bar stays
    await user.click(screen.getByRole("tab", { name: "Tilbud" }));
    await user.click(screen.getByRole("button", { name: "Denne uge" }));
    await user.selectOptions(screen.getByLabelText("Kategori"), "");
    await user.click(screen.getByLabelText("Kun gode tilbud"));
    await user.selectOptions(screen.getByLabelText("Sortér efter"), "category");

    await waitFor(() => {
      expect(window.location.search).toBe("?foo=bar");
    });

    expect(pushStateSpy).not.toHaveBeenCalled();
    expect(replaceStateSpy).toHaveBeenCalled();
    expect(offerRequests).toHaveLength(2);
    expect(shoppingListRequests).toHaveLength(1);
  });

  it("restores window, search query, categoryId, goodOffersOnly, and sort from window.location.search on mount", async () => {
    setDesktopMatchMedia(true);
    window.history.replaceState(
      null,
      "",
      "/?tab=offers&window=upcoming&q=k%C3%A6rg%C3%A5rden&categoryId=smoer-og-blandingsprodukter&goodOffersOnly=true&sort=unit_price",
    );
    const { stubFetch, offerRequests } = createStubFetch();

    render(<App fetchImpl={stubFetch} />);

    expect(await screen.findByText("Kærgården")).toBeInTheDocument();
    expect(screen.queryByText("Bananer")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Næste uge" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByLabelText("Søg i tilbud")).toHaveValue("kærgården");
    expect(screen.getByLabelText("Kategori")).toHaveValue(
      "smoer-og-blandingsprodukter",
    );
    expect(screen.getByLabelText("Kun gode tilbud")).toBeChecked();
    expect(screen.getByLabelText("Sortér efter")).toHaveValue("unit_price");

    // Fetches upcoming directly without fetching current first
    expect(offerRequests).toHaveLength(1);
    expect(offerRequests[0]).toContain("window=upcoming");

    // Default tab=offers is omitted from URL after mount sync
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.has("tab")).toBe(false);
      expect(params.get("window")).toBe("upcoming");
      expect(params.get("q")).toBe("kærgården");
      expect(params.get("categoryId")).toBe("smoer-og-blandingsprodukter");
      expect(params.get("goodOffersOnly")).toBe("true");
      expect(params.get("sort")).toBe("unit_price");
    });
  });

  it("restores active non-default tab from window.location.search on mount while keeping Offer filters intact", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/?tab=trip-plan&q=lurpak");
    const { stubFetch, tripPlanRequests } = createStubFetch();

    render(<App fetchImpl={stubFetch} />);

    await waitFor(() => {
      expect(
        screen.getByRole("tab", { name: "Indkøbsplan" }),
      ).toHaveAttribute("aria-selected", "true");
      expect(tripPlanRequests).toHaveLength(1);
    });

    await user.click(screen.getByRole("tab", { name: "Tilbud" }));
    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();
    expect(screen.queryByText("Avocado")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Søg i tilbud")).toHaveValue("lurpak");
    await waitFor(() => {
      expect(window.location.search).toBe("?q=lurpak");
    });
  });

  it("falls back to defaults for invalid URL enum/boolean params and cleans them from window.location.search", async () => {
    setDesktopMatchMedia(true);
    window.history.replaceState(
      null,
      "",
      "/?tab=bogus&window=all&sort=unknown&goodOffersOnly=maybe&categoryId=+",
    );
    const { stubFetch, offerRequests } = createStubFetch();

    render(<App fetchImpl={stubFetch} />);

    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();
    expect(screen.getByText("Avocado")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Tilbud" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("button", { name: "Denne uge" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByLabelText("Sortér efter")).toHaveValue("category");
    expect(screen.getByLabelText("Kun gode tilbud")).not.toBeChecked();
    expect(screen.getByLabelText("Kategori")).toHaveValue("");

    expect(offerRequests).toHaveLength(1);
    expect(offerRequests[0]).toContain("window=current");

    await waitFor(() => {
      expect(window.location.search).toBe("");
    });
  });

  it("reproduces the exact view when unmounting and remounting (simulating page reload)", async () => {
    const user = userEvent.setup();
    const firstMount = createStubFetch();

    const { unmount } = render(<App fetchImpl={firstMount.stubFetch} />);
    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Næste uge" }));
    expect(await screen.findByText("Kærgården")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Søg i tilbud"), "kærgården");
    await user.click(screen.getByRole("tab", { name: /Nye fund/i }));

    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("tab")).toBe("watch-matches");
      expect(params.get("window")).toBe("upcoming");
      expect(params.get("q")).toBe("kærgården");
    });

    unmount();

    const secondMount = createStubFetch();
    render(<App fetchImpl={secondMount.stubFetch} />);

    await waitFor(() => {
      const mainNav = screen.getByRole("tablist", { name: /hovednavigation/i });
      expect(
        within(mainNav).getByRole("tab", { name: /Nye fund/i }),
      ).toHaveAttribute("aria-selected", "true");
    });

    await user.click(screen.getByRole("tab", { name: "Tilbud" }));
    expect(await screen.findByText("Kærgården")).toBeInTheDocument();
    expect(screen.queryByText("Bananer")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Næste uge" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByLabelText("Søg i tilbud")).toHaveValue("kærgården");
  });

  it("restores active filter chips on mobile (< 1024px), keeps chainIds/includeNonFood out of URL, and syncs chip removal via replaceState with zero redundant fetches", async () => {
    const user = userEvent.setup();
    window.history.replaceState(
      null,
      "",
      "/?window=upcoming&categoryId=smoer-og-blandingsprodukter&goodOffersOnly=true&sort=unit_price",
    );
    const { stubFetch, offerRequests, shoppingListRequests } = createStubFetch();
    const pushStateSpy = vi.spyOn(window.history, "pushState");

    render(<App fetchImpl={stubFetch} />);

    expect(await screen.findByText("Kærgården")).toBeInTheDocument();
    expect(offerRequests).toHaveLength(1);
    expect(shoppingListRequests).toHaveLength(1);

    // Mobile chrome shows Filtre (3) badge and 3 active chips immediately on mount
    expect(screen.getByRole("button", { name: /Filtre.*3/i })).toBeInTheDocument();
    const chipStrip = screen.getByRole("list", { name: "Aktive filtre" });
    expect(
      within(chipStrip).getByRole("button", {
        name: /Kategori: Smør & blandingsprodukter/i,
      }),
    ).toBeInTheDocument();
    expect(
      within(chipStrip).getByRole("button", { name: /Kun gode tilbud/i }),
    ).toBeInTheDocument();
    expect(
      within(chipStrip).getByRole("button", { name: /Sortér: Laveste enhedspris/i }),
    ).toBeInTheDocument();

    // Open Filtre, toggle Chain + includeNonFood -> neither chainIds nor includeNonFood is added to URL
    await user.click(screen.getByRole("button", { name: /Filtre.*3/i }));
    const dialog = await screen.findByRole("dialog", { name: "Filtre" });
    expect(within(dialog).getByLabelText("Kategori")).toHaveValue(
      "smoer-og-blandingsprodukter",
    );
    expect(within(dialog).getByLabelText("Kun gode tilbud")).toBeChecked();
    expect(within(dialog).getByLabelText("Sortér efter")).toHaveValue("unit_price");

    await user.click(within(dialog).getByRole("button", { name: "Netto" }));
    await user.click(within(dialog).getByLabelText("Vis nonfood-tilbud"));
    await user.click(within(dialog).getByRole("button", { name: /Vis \d+ tilbud/i }));

    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.has("chainIds")).toBe(false);
      expect(params.has("includeNonFood")).toBe(false);
      expect(params.get("categoryId")).toBe("smoer-og-blandingsprodukter");
      expect(params.get("goodOffersOnly")).toBe("true");
      expect(params.get("sort")).toBe("unit_price");
    });

    const requestsBeforeChipRemoval = offerRequests.length;
    const shoppingRequestsBeforeChipRemoval = shoppingListRequests.length;

    // Remove the 3 URL-synced chips directly -> updates URL via replaceState with zero extra fetches
    await user.click(
      within(chipStrip).getByRole("button", {
        name: /Kategori: Smør & blandingsprodukter/i,
      }),
    );
    await user.click(
      within(chipStrip).getByRole("button", { name: /Kun gode tilbud/i }),
    );
    await user.click(
      within(chipStrip).getByRole("button", { name: /Sortér: Laveste enhedspris/i }),
    );

    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("window")).toBe("upcoming");
      expect(params.has("categoryId")).toBe(false);
      expect(params.has("goodOffersOnly")).toBe(false);
      expect(params.has("sort")).toBe(false);
      expect(params.has("chainIds")).toBe(false);
      expect(params.has("includeNonFood")).toBe(false);
    });
    expect(pushStateSpy).not.toHaveBeenCalled();
    expect(offerRequests).toHaveLength(requestsBeforeChipRemoval);
    expect(shoppingListRequests).toHaveLength(shoppingRequestsBeforeChipRemoval);
  });
});
