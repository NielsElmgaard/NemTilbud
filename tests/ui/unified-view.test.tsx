// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.js";
import type {
  AppSettingsDto,
  CategoryDto,
  ChainDto,
  NextWeekWarningDto,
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
];

const categoriesFixture: CategoryDto[] = [
  { id: "frugt-og-groent", name: "Frugt & grønt", sortOrder: 1 },
  { id: "broed-og-bagvaerk", name: "Brød & bagværk", sortOrder: 2 },
  {
    id: "smoer-og-blandingsprodukter",
    name: "Smør & blandingsprodukter",
    sortOrder: 7,
  },
  { id: "nonfood-og-diverse", name: "Nonfood & diverse", sortOrder: 21 },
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
    offersCount: 10,
  })),
};

function makeOffer(overrides: Partial<OfferDto> & Pick<OfferDto, "id" | "chainId" | "chainName" | "title" | "totalPrice">): OfferDto {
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

const lurpakNetto = makeOffer({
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
});

const lurpakRema = makeOffer({
  id: "rema-lurpak",
  chainId: "rema-1000",
  chainName: "REMA 1000",
  chainColor: "#014693",
  title: "Lurpak Smør",
  totalPrice: 12,
  products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: null }],
  brand: "Lurpak",
  categoryId: "smoer-og-blandingsprodukter",
  categoryName: "Smør & blandingsprodukter",
  unitPriceMin: 60,
  unitPriceMax: 60,
  standardUnit: "kg",
  packSizeDisplay: "200 g",
  validFrom: "2026-11-29T00:00:00.000Z",
  validTo: "2026-12-05T22:59:59.000Z",
});

const kohbergRange = makeOffer({
  id: "lidl-kohberg",
  chainId: "lidl",
  chainName: "Lidl",
  chainColor: "#0347A1",
  title: "Kohberg Velsmag",
  totalPrice: 10,
  products: [{ id: "prod:kohberg-velsmag", name: "Kohberg Velsmag", brand: null }],
  brand: "Kohberg",
  categoryId: "broed-og-bagvaerk",
  categoryName: "Brød & bagværk",
  unitPriceMin: 16.67,
  unitPriceMax: 26.32,
  standardUnit: "kg",
  packSizeDisplay: "380–600 g",
});

const avocadoMultiBuy = makeOffer({
  id: "rema-avocado",
  chainId: "rema-1000",
  chainName: "REMA 1000",
  chainColor: "#014693",
  title: "Avocado",
  description: "3 for 30 kr.",
  totalPrice: 30,
  products: [{ id: "prod:avocado", name: "Avocado", brand: null }],
  categoryId: "frugt-og-groent",
  categoryName: "Frugt & grønt",
  unitPriceMin: 10,
  unitPriceMax: 10,
  standardUnit: "stk",
  minBuyQuantity: 3,
  packSizeDisplay: "3 stk.",
});

const missingSizeOffer = makeOffer({
  id: "netto-julepynt",
  chainId: "netto",
  chainName: "Netto",
  chainColor: "#E5B800",
  title: "Diverse julepynt",
  description: "Flere varianter",
  totalPrice: 25,
  isNonFood: true,
  products: [{ id: "prod:diverse-julepynt", name: "Diverse julepynt", brand: null }],
  categoryId: "nonfood-og-diverse",
  categoryName: "Nonfood & diverse",
  unitPriceMin: null,
  unitPriceMax: null,
  standardUnit: null,
  minBuyQuantity: 1,
  packSizeDisplay: null,
});

const upcomingKaergaarden = makeOffer({
  id: "rema-kaergaarden-next",
  chainId: "rema-1000",
  chainName: "REMA 1000",
  chainColor: "#014693",
  title: "Kærgården",
  totalPrice: 10,
  isUpcoming: true,
  validFrom: "2026-12-03T00:00:00.000Z",
  validTo: "2026-12-05T22:59:59.000Z",
  products: [{ id: "prod:kaergaarden", name: "Kærgården", brand: null }],
  brand: "Kærgården",
  categoryId: "smoer-og-blandingsprodukter",
  categoryName: "Smør & blandingsprodukter",
  unitPriceMin: 50,
  unitPriceMax: 50,
  standardUnit: "kg",
  packSizeDisplay: "200 g",
});

const currentGroups: ProductOfferGroupDto[] = [
  {
    productId: "prod:avocado",
    productName: "Avocado",
    brand: null,
    categoryId: "frugt-og-groent",
    categoryName: "Frugt & grønt",
    categorySortOrder: 1,
    bestOffer: avocadoMultiBuy,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
  },
  {
    productId: "prod:kohberg-velsmag",
    productName: "Kohberg Velsmag",
    brand: "Kohberg",
    categoryId: "broed-og-bagvaerk",
    categoryName: "Brød & bagværk",
    categorySortOrder: 2,
    bestOffer: kohbergRange,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
  },
  {
    productId: "prod:lurpak-smoer",
    productName: "Lurpak Smør",
    brand: "Lurpak",
    categoryId: "smoer-og-blandingsprodukter",
    categoryName: "Smør & blandingsprodukter",
    categorySortOrder: 7,
    bestOffer: lurpakNetto,
    alternativeOffers: [lurpakRema],
    offerCount: 2,
    chainCount: 2,
  },
  {
    productId: "prod:diverse-julepynt",
    productName: "Diverse julepynt",
    brand: null,
    categoryId: "nonfood-og-diverse",
    categoryName: "Nonfood & diverse",
    categorySortOrder: 21,
    bestOffer: missingSizeOffer,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
  },
];

const upcomingGroups: ProductOfferGroupDto[] = [
  {
    productId: "prod:kaergaarden",
    productName: "Kærgården",
    brand: "Kærgården",
    categoryId: "smoer-og-blandingsprodukter",
    categoryName: "Smør & blandingsprodukter",
    categorySortOrder: 7,
    bestOffer: upcomingKaergaarden,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
  },
];

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("NemTilbud unified view Danish UI seam (Ticket #3)", () => {
  it("renders Unit Prices, size ranges, multi-buy badges, and expands collapsed Product cards to show competing Chains", async () => {
    const user = userEvent.setup();
    const settings: AppSettingsDto = {
      defaultChainIds: ["rema-1000", "netto", "lidl"],
      includeNonFood: false,
      tripPlanPriorityMode: "max_coverage_then_lowest_total",
      tripPlanMaxChains: 2,
      updatedAt: "2026-11-30T10:00:00.000Z",
    };

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(settings);
      if (url.startsWith("/api/offers")) {
        const response: OffersResponse = {
          groups: currentGroups,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: currentGroups.length,
            totalOffers: 4,
          },
        };
        return jsonResponse(response);
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    // Collapsed Lurpak Smør card shows cheapest Unit Price (Netto 54,00 kr/kg)
    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();
    expect(screen.getByText("54,00 kr/kg")).toBeInTheDocument();
    expect(screen.getByText("13,50 kr.")).toBeInTheDocument();

    // Size-range card shows min–max Unit Price and pack range
    expect(screen.getByText("Kohberg Velsmag")).toBeInTheDocument();
    expect(screen.getByText("16,67–26,32 kr/kg")).toBeInTheDocument();
    expect(screen.getByText("380–600 g")).toBeInTheDocument();

    // Multi-buy card displays Min. 3 stk. badge + unit price + checkout total
    expect(screen.getByText("Avocado")).toBeInTheDocument();
    expect(screen.getByText("Min. 3 stk.")).toBeInTheDocument();
    expect(screen.getByText("10,00 kr/stk")).toBeInTheDocument();
    expect(screen.getByText("30 kr.")).toBeInTheDocument();

    // Missing-size card gracefully displays pack total price without errors
    expect(screen.getByText("Diverse julepynt")).toBeInTheDocument();
    expect(screen.getByText("25 kr.")).toBeInTheDocument();

    // Alternative REMA 1000 offer is hidden behind +1 kæde until tapping card to open ProductDetailSheet
    expect(screen.getByText(/\+1 kæde/i)).toBeInTheDocument();
    expect(screen.queryByText("60,00 kr/kg")).not.toBeInTheDocument();

    await user.click(screen.getByText("Lurpak Smør").closest("article")!);
    const detailDialog = await screen.findByRole("dialog", {
      name: /Lurpak Smør/i,
    });
    expect(within(detailDialog).getByText("60,00 kr/kg")).toBeInTheDocument();
    expect(within(detailDialog).getByText("200 g")).toBeInTheDocument();
    expect(within(detailDialog).getByText("12 kr.")).toBeInTheDocument();

    // Close detail sheet
    await user.click(within(detailDialog).getByRole("button", { name: "Luk" }));
    expect(screen.queryByText("60,00 kr/kg")).not.toBeInTheDocument();
  });

  it("toggles Chains temporarily via quick chips without overwriting saved defaults, and persists defaults via Settings", async () => {
    setDesktopMatchMedia(true);
    const user = userEvent.setup();
    let settings: AppSettingsDto = {
      defaultChainIds: ["rema-1000", "netto", "lidl"],
      includeNonFood: false,
      tripPlanPriorityMode: "max_coverage_then_lowest_total",
      tripPlanMaxChains: 2,
      updatedAt: "2026-11-30T10:00:00.000Z",
    };

    const offerRequests: string[] = [];
    const settingsPatches: unknown[] = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) {
        if (method === "PATCH") {
          const patch = JSON.parse(String(init?.body ?? "{}")) as Partial<AppSettingsDto>;
          settingsPatches.push(patch);
          settings = { ...settings, ...patch };
        }
        return jsonResponse(settings);
      }
      if (url.startsWith("/api/offers")) {
        offerRequests.push(url);
        const parsed = new URL(url, "http://localhost");
        const activeChainIds = (parsed.searchParams.get("chainIds") ?? "")
          .split(",")
          .filter(Boolean);
        const filteredGroups = currentGroups.filter((g) =>
          activeChainIds.length === 0
            ? false
            : activeChainIds.includes(g.bestOffer.chainId),
        );
        return jsonResponse({
          groups: filteredGroups,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: filteredGroups.length,
            totalOffers: filteredGroups.length,
          },
        } satisfies OffersResponse);
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();

    // Toggle off Netto via quick chip -> refetches with rema-1000,lidl, NO PATCH /api/settings
    const nettoChip = screen.getByRole("button", { name: "Netto" });
    expect(nettoChip).toHaveAttribute("aria-pressed", "true");
    await user.click(nettoChip);

    await waitFor(() => {
      expect(nettoChip).toHaveAttribute("aria-pressed", "false");
      expect(
        offerRequests.some((u) => u.includes("chainIds=rema-1000%2Clidl")),
      ).toBe(true);
    });
    expect(settingsPatches).toHaveLength(0);

    // Open Settings panel and save default active chains = ["rema-1000", "netto"]
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    const lidlDefaultCheckbox = screen.getByLabelText("Lidl");
    await user.click(lidlDefaultCheckbox);
    await user.click(screen.getByRole("button", { name: "Gem indstillinger" }));

    await waitFor(() => {
      expect(settingsPatches).toHaveLength(1);
    });
    expect(settingsPatches[0]).toMatchObject({
      defaultChainIds: ["rema-1000", "netto"],
    });
  });

  it("fetches initial Offers and Shopping List once, caches window switches, and applies category, search, and sort controls client-side without extra requests", async () => {
    setDesktopMatchMedia(true);
    const user = userEvent.setup();
    const settings: AppSettingsDto = {
      defaultChainIds: ["rema-1000", "netto", "lidl"],
      includeNonFood: false,
      tripPlanPriorityMode: "max_coverage_then_lowest_total",
      tripPlanMaxChains: 2,
      updatedAt: "2026-11-30T10:00:00.000Z",
    };

    const offerRequests: string[] = [];
    const shoppingListRequests: string[] = [];

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(settings);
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
            totalOffers: groups.reduce((sum, g) => sum + g.offerCount, 0),
          },
        } satisfies OffersResponse);
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);
    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();

    // Wait for initial bootstrap to settle and verify no double-fetch on initial mount
    await waitFor(() => {
      expect(offerRequests).toHaveLength(1);
      expect(shoppingListRequests).toHaveLength(1);
    });
    expect(offerRequests[0]).not.toMatch(/[?&](q|categoryId|goodOffersOnly|sort)=/);

    const countAfterInit = offerRequests.length;

    // Filter by category client-side -> ZERO extra requests
    await user.selectOptions(
      screen.getByLabelText("Kategori"),
      "smoer-og-blandingsprodukter",
    );
    await waitFor(() => {
      expect(screen.queryByText("Avocado")).not.toBeInTheDocument();
    });
    expect(screen.getByText("Lurpak Smør")).toBeInTheDocument();
    expect(screen.queryByText("Kohberg Velsmag")).not.toBeInTheDocument();
    expect(offerRequests).toHaveLength(countAfterInit);
    expect(shoppingListRequests).toHaveLength(1);

    // Reset category and change sort order to lowest Unit Price -> ZERO extra requests
    await user.selectOptions(screen.getByLabelText("Kategori"), "");
    await user.selectOptions(screen.getByLabelText("Sortér efter"), "unit_price");
    await waitFor(() => {
      const headings = screen
        .getAllByRole("heading", { level: 3 })
        .map((el) => el.textContent);
      // Avocado (10 kr/stk), Kohberg (16.67 kr/kg), Lurpak (54 kr/kg), Diverse julepynt (null)
      expect(headings).toEqual([
        "Avocado",
        "Kohberg Velsmag",
        "Lurpak Smør",
        "Diverse julepynt",
      ]);
    });
    expect(offerRequests).toHaveLength(countAfterInit);
    expect(shoppingListRequests).toHaveLength(1);

    // Search "rema" narrows Lurpak Smør to REMA 1000 (60,00 kr/kg) and hides Netto alternative -> ZERO extra requests
    const searchInput = screen.getByLabelText("Søg i tilbud");
    await user.type(searchInput, "rema");
    await waitFor(() => {
      expect(screen.queryByText("Kohberg Velsmag")).not.toBeInTheDocument();
      expect(screen.getByText("60,00 kr/kg")).toBeInTheDocument();
    });
    expect(screen.getByText("Avocado")).toBeInTheDocument();
    expect(screen.queryByText(/\+1 kæde/i)).not.toBeInTheDocument();
    expect(offerRequests).toHaveLength(countAfterInit);
    expect(shoppingListRequests).toHaveLength(1);

    // Search "lurpak" -> only Lurpak Smør (back to Netto 54,00 kr/kg), ZERO extra requests
    await user.clear(searchInput);
    await user.type(searchInput, "lurpak");
    await waitFor(() => {
      expect(screen.queryByText("Avocado")).not.toBeInTheDocument();
      expect(screen.getByText("54,00 kr/kg")).toBeInTheDocument();
    });
    expect(offerRequests).toHaveLength(countAfterInit);
    expect(shoppingListRequests).toHaveLength(1);

    await user.clear(searchInput);
    await waitFor(() => {
      expect(screen.getByText("Avocado")).toBeInTheDocument();
    });

    // Switch to "Næste uge" -> fetches upcoming window once
    await user.click(screen.getByRole("button", { name: "Næste uge" }));
    expect(await screen.findByText("Kærgården")).toBeInTheDocument();
    expect(offerRequests).toHaveLength(2);
    expect(offerRequests[1]).toContain("window=upcoming");
    expect(shoppingListRequests).toHaveLength(1);

    // Switch back to "Denne uge" and again to "Næste uge" -> served from TanStack Query cache!
    await user.click(screen.getByRole("button", { name: "Denne uge" }));
    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Næste uge" }));
    expect(await screen.findByText("Kærgården")).toBeInTheDocument();
    expect(offerRequests).toHaveLength(2);
    expect(shoppingListRequests).toHaveLength(1);
  });

  it("recalculates narrowed group Price Verdict and Next-Week Warning, refetches on includeNonFood change, and isolates cache per App mount", async () => {
    setDesktopMatchMedia(true);
    const user = userEvent.setup();
    const settings: AppSettingsDto = {
      defaultChainIds: ["rema-1000", "netto", "lidl"],
      includeNonFood: false,
      tripPlanPriorityMode: "max_coverage_then_lowest_total",
      tripPlanMaxChains: 2,
      updatedAt: "2026-11-30T10:00:00.000Z",
    };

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

    const highVerdict: PriceVerdictDto = {
      status: "high",
      standardUnit: "kg",
      currentUnitPrice: 60,
      medianUnitPrice: 54,
      minUnitPrice: 50,
      maxUnitPrice: 65,
      deltaAbsolute: 6,
      deltaPercent: 11.1,
      dataPointCount: 4,
      minimumDataPoints: 3,
    };

    const remaWarning: NextWeekWarningDto = {
      kind: "product",
      upcomingOfferId: "lidl-lurpak-next",
      upcomingTitle: "Lurpak Smør",
      upcomingProductId: "prod:lurpak-smoer",
      upcomingProductName: "Lurpak Smør",
      upcomingBrand: "Lurpak",
      upcomingChainId: "lidl",
      upcomingChainName: "Lidl",
      upcomingChainColor: "#0347A1",
      upcomingValidFrom: "2026-12-06T00:00:00.000Z",
      upcomingValidTo: "2026-12-12T23:59:59.000Z",
      upcomingTotalPrice: 12,
      upcomingUnitPriceMin: 48,
      upcomingUnitPriceMax: 48,
      upcomingStandardUnit: "kg",
      upcomingPackSizeDisplay: "250 g",
      upcomingMinBuyQuantity: 1,
      savingsPerUnit: 12,
      savingsPercent: 20,
    };

    const nettoBestWithVerdict: OfferDto = {
      ...lurpakNetto,
      priceVerdict: greatVerdict,
      nextWeekWarning: null,
    };

    const remaAltWithWarning: OfferDto = {
      ...lurpakRema,
      priceVerdict: highVerdict,
      nextWeekWarning: remaWarning,
    };

    const lurpakGroup: ProductOfferGroupDto = {
      productId: "prod:lurpak-smoer",
      productName: "Lurpak Smør",
      brand: "Lurpak",
      categoryId: "smoer-og-blandingsprodukter",
      categoryName: "Smør & blandingsprodukter",
      categorySortOrder: 7,
      bestOffer: nettoBestWithVerdict,
      alternativeOffers: [remaAltWithWarning],
      offerCount: 2,
      chainCount: 2,
      priceVerdict: greatVerdict,
      nextWeekWarning: null,
    };

    const offerRequestsA: string[] = [];
    const stubFetchA: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(settings);
      if (url.startsWith("/api/offers")) {
        offerRequestsA.push(url);
        return jsonResponse({
          groups: [lurpakGroup],
          meta: {
            window: "current",
            sort: "category",
            totalGroups: 1,
            totalOffers: 2,
          },
        } satisfies OffersResponse);
      }
      return new Response("Not found", { status: 404 });
    };

    const { unmount } = render(<App fetchImpl={stubFetchA} />);

    // Initially Netto is bestOffer: card shows Skarpt tilbud (-22,9%) and no Next-Week Warning
    const lurpakCard = (await screen.findByText("Lurpak Smør")).closest("article")!;
    expect(within(lurpakCard).getByText("Skarpt tilbud")).toBeInTheDocument();
    expect(within(lurpakCard).getByText(/-22,9%/)).toBeInTheDocument();
    expect(screen.queryByText(/Vent · billigere snart/i)).not.toBeInTheDocument();

    // Searching "rema" narrows to REMA 1000 offer -> group verdict & Next-Week Warning recalculate with zero requests
    const searchInput = screen.getByLabelText("Søg i tilbud");
    await user.type(searchInput, "rema");
    await waitFor(() => {
      expect(within(lurpakCard).queryByText("Skarpt tilbud")).not.toBeInTheDocument();
      expect(within(lurpakCard).getByText(/Vent · billigere snart/i)).toBeInTheDocument();
    });
    // High verdict (+11,1% vs. median) is deferred to detail sheet; expanded warning details also live there
    expect(screen.queryByText(/\+11,1%/)).not.toBeInTheDocument();
    await user.click(screen.getByText("Lurpak Smør").closest("article")!);
    const lurpakDialog = await screen.findByRole("dialog", {
      name: /Lurpak Smør/i,
    });
    expect(
      within(lurpakDialog).getByText(/\+11,1%.*median/i),
    ).toBeInTheDocument();
    expect(
      within(lurpakDialog).getByText(/Samme vare kommer billigere:/i),
    ).toBeInTheDocument();
    expect(within(lurpakDialog).getByText("48,00 kr/kg")).toBeInTheDocument();
    await user.click(within(lurpakDialog).getByRole("button", { name: "Luk" }));
    expect(offerRequestsA).toHaveLength(1);

    // Toggling includeNonFood triggers a fresh GET /api/offers with includeNonFood=true
    await user.click(screen.getByLabelText("Vis nonfood-tilbud"));
    await waitFor(() => {
      expect(
        offerRequestsA.some((u) => u.includes("includeNonFood=true")),
      ).toBe(true);
    });

    unmount();

    // Second App mount uses an isolated QueryClient (no shared cache from first mount)
    const offerRequestsB: string[] = [];
    const milkOffer = makeOffer({
      id: "rema-maelk",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      title: "Økologisk Sødmælk",
      totalPrice: 11,
      products: [{ id: "prod:soedmaelk", name: "Økologisk Sødmælk", brand: null }],
      unitPriceMin: 11,
      unitPriceMax: 11,
      standardUnit: "l",
      packSizeDisplay: "1 l",
    });

    const stubFetchB: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(settings);
      if (url.startsWith("/api/offers")) {
        offerRequestsB.push(url);
        return jsonResponse({
          groups: [
            {
              productId: "prod:soedmaelk",
              productName: "Økologisk Sødmælk",
              brand: null,
              categoryId: "smoer-og-blandingsprodukter",
              categoryName: "Smør & blandingsprodukter",
              categorySortOrder: 7,
              bestOffer: milkOffer,
              alternativeOffers: [],
              offerCount: 1,
              chainCount: 1,
            },
          ],
          meta: {
            window: "current",
            sort: "category",
            totalGroups: 1,
            totalOffers: 1,
          },
        } satisfies OffersResponse);
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetchB} />);
    expect(await screen.findByText("Økologisk Sødmælk")).toBeInTheDocument();
    expect(screen.queryByText("Lurpak Smør")).not.toBeInTheDocument();
    expect(offerRequestsB).toHaveLength(1);
  });

  it("keeps all matching Product cards in the Category grid DOM without virtualization/pagination and preserves search/window state across tab switches", async () => {
    const user = userEvent.setup();
    const settings: AppSettingsDto = {
      defaultChainIds: ["rema-1000", "netto", "lidl"],
      includeNonFood: false,
      tripPlanPriorityMode: "max_coverage_then_lowest_total",
      tripPlanMaxChains: 2,
      updatedAt: "2026-11-30T10:00:00.000Z",
    };

    const manyGroups: ProductOfferGroupDto[] = [];
    const targetCategories = categoriesFixture.slice(0, 3);
    for (let catIdx = 0; catIdx < targetCategories.length; catIdx++) {
      const cat = targetCategories[catIdx]!;
      for (let itemIdx = 1; itemIdx <= 8; itemIdx++) {
        const idx = catIdx * 8 + itemIdx;
        const productId = `prod:bulk-${idx}`;
        const productName = `Bulk Vare ${String(idx).padStart(2, "0")}`;
        const mainOffer = makeOffer({
          id: `offer-bulk-${idx}-a`,
          chainId: "rema-1000",
          chainName: "REMA 1000",
          title: productName,
          totalPrice: 10 + itemIdx,
          products: [{ id: productId, name: productName, brand: null }],
          categoryId: cat.id,
          categoryName: cat.name,
          unitPriceMin: 20 + itemIdx,
          unitPriceMax: 20 + itemIdx,
          standardUnit: "kg",
          packSizeDisplay: "500 g",
        });
        const altOffer =
          idx === 1
            ? makeOffer({
                id: `offer-bulk-${idx}-b`,
                chainId: "netto",
                chainName: "Netto",
                chainColor: "#E5B800",
                title: productName,
                totalPrice: 49.5,
                products: [{ id: productId, name: productName, brand: null }],
                categoryId: cat.id,
                categoryName: cat.name,
                unitPriceMin: 99,
                unitPriceMax: 99,
                standardUnit: "kg",
                packSizeDisplay: "500 g",
              })
            : null;
        manyGroups.push({
          productId,
          productName,
          brand: null,
          categoryId: cat.id,
          categoryName: cat.name,
          categorySortOrder: cat.sortOrder,
          bestOffer: mainOffer,
          alternativeOffers: altOffer ? [altOffer] : [],
          offerCount: altOffer ? 2 : 1,
          chainCount: altOffer ? 2 : 1,
        });
      }
    }

    const offerRequests: string[] = [];
    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(settings);
      if (url.startsWith("/api/shopping-list")) {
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
      if (url.startsWith("/api/offers")) {
        offerRequests.push(url);
        return jsonResponse({
          groups: manyGroups,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: manyGroups.length,
            totalOffers: manyGroups.reduce((sum, g) => sum + g.offerCount, 0),
          },
        } satisfies OffersResponse);
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    // All 24 cards across all 3 category sections are rendered simultaneously in DOM
    expect(await screen.findByText("Bulk Vare 01")).toBeInTheDocument();
    expect(screen.getByText("Bulk Vare 24")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Aktuelle tilbud (24)" }),
    ).toBeInTheDocument();
    for (const cat of targetCategories) {
      expect(
        screen.getByRole("heading", { level: 3, name: `${cat.name} (8)` }),
      ).toBeInTheDocument();
    }
    expect(screen.getAllByRole("article")).toHaveLength(24);
    expect(screen.queryByLabelText("Ny kategori")).not.toBeInTheDocument();

    // Open ProductDetailSheet for Bulk Vare 01 to inspect alternative offer, close, then open & close Settings modal
    await user.click(screen.getByText("Bulk Vare 01").closest("article")!);
    const bulkDialog = await screen.findByRole("dialog", {
      name: /Bulk Vare 01/i,
    });
    expect(within(bulkDialog).getByText("99,00 kr/kg")).toBeInTheDocument();
    await user.click(within(bulkDialog).getByRole("button", { name: "Luk" }));
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    expect(screen.getByRole("dialog", { name: "Indstillinger" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Luk" }));
    expect(screen.getAllByRole("article")).toHaveLength(24);

    // Filter with search -> narrows cards immediately, switch tabs & return -> search preserved with zero extra requests
    const searchInput = screen.getByLabelText("Søg i tilbud");
    await user.type(searchInput, "Bulk Vare 24");
    await waitFor(() => {
      expect(screen.getAllByRole("article")).toHaveLength(1);
    });
    expect(screen.getByText("Bulk Vare 24")).toBeInTheDocument();
    expect(screen.queryByText("Bulk Vare 01")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /indkøbsliste/i }));
    expect(
      await screen.findByRole("heading", { name: /indkøbsliste/i }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Tilbud" }));
    expect(screen.getByLabelText("Søg i tilbud")).toHaveValue("Bulk Vare 24");
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByText("Bulk Vare 24")).toBeInTheDocument();

    // Clearing search restores all 24 cards in the Category grid
    await user.clear(screen.getByLabelText("Søg i tilbud"));
    await waitFor(() => {
      expect(screen.getAllByRole("article")).toHaveLength(24);
    });
    expect(offerRequests).toHaveLength(1);
  });

  it("renders compact search, Filtre trigger, and week toggle below 1024px with live-updating Filtre SheetModal, and inline filters at >= 1024px", async () => {
    const user = userEvent.setup();
    const settings: AppSettingsDto = {
      defaultChainIds: ["rema-1000", "netto", "lidl"],
      includeNonFood: false,
      tripPlanPriorityMode: "max_coverage_then_lowest_total",
      tripPlanMaxChains: 2,
      updatedAt: "2026-11-30T10:00:00.000Z",
    };

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(settings);
      if (url.startsWith("/api/offers")) {
        return jsonResponse({
          groups: currentGroups,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: currentGroups.length,
            totalOffers: 4,
          },
        } satisfies OffersResponse);
      }
      return new Response("Not found", { status: 404 });
    };

    // 1. Mobile/tablet (< 1024px): missing matchMedia defaults to mobile-first
    const { unmount } = render(<App fetchImpl={stubFetch} />);
    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();

    expect(screen.getByLabelText("Søg i tilbud")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Filtre$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Denne uge" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Næste uge" })).toBeInTheDocument();

    // Secondary filters and Chain chips are hidden from default above-the-fold view
    expect(screen.queryByLabelText("Kategori")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Sortér efter")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Kun gode tilbud")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Vis nonfood-tilbud")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Netto" })).not.toBeInTheDocument();

    // Open Filtre sheet -> live count "Vis 4 tilbud"
    await user.click(screen.getByRole("button", { name: /^Filtre$/i }));
    const dialog = await screen.findByRole("dialog", { name: "Filtre" });
    expect(within(dialog).getByRole("button", { name: "Netto" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Kategori")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Sortér efter")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Kun gode tilbud")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Vis nonfood-tilbud")).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Vis 4 tilbud" }),
    ).toBeInTheDocument();

    // Filter inside sheet -> live button count updates to "Vis 1 tilbud"
    await user.selectOptions(
      within(dialog).getByLabelText("Kategori"),
      "smoer-og-blandingsprodukter",
    );
    await waitFor(() => {
      expect(
        within(dialog).getByRole("button", { name: "Vis 1 tilbud" }),
      ).toBeInTheDocument();
    });

    // Click "Vis 1 tilbud" -> closes sheet and shows filtered offer
    await user.click(within(dialog).getByRole("button", { name: "Vis 1 tilbud" }));
    expect(screen.queryByRole("dialog", { name: "Filtre" })).not.toBeInTheDocument();
    expect(screen.getByText("Lurpak Smør")).toBeInTheDocument();
    expect(screen.queryByText("Avocado")).not.toBeInTheDocument();

    unmount();

    // 2. Desktop (>= 1024px): primary filters and Chain strip render inline without Filtre drawer
    setDesktopMatchMedia(true);
    render(<App fetchImpl={stubFetch} />);
    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Filtre/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Netto" })).toBeInTheDocument();
    expect(screen.getByLabelText("Kategori")).toBeInTheDocument();
    expect(screen.getByLabelText("Sortér efter")).toBeInTheDocument();
    expect(screen.getByLabelText("Kun gode tilbud")).toBeInTheDocument();
    expect(screen.getByLabelText("Vis nonfood-tilbud")).toBeInTheDocument();
  });

  it("shows active filter count badge, removable filter chips (excluding window and q), and Nulstil reset action below 1024px", async () => {
    const user = userEvent.setup();
    let settings: AppSettingsDto = {
      defaultChainIds: ["rema-1000", "netto", "lidl"],
      includeNonFood: false,
      tripPlanPriorityMode: "max_coverage_then_lowest_total",
      tripPlanMaxChains: 2,
      updatedAt: "2026-11-30T10:00:00.000Z",
    };

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(settings);
      if (url.startsWith("/api/offers")) {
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

    const { unmount } = render(<App fetchImpl={stubFetch} />);
    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();

    // Changing window and search query must NOT add badge, chips, or Nulstil
    await user.click(screen.getByRole("button", { name: "Næste uge" }));
    expect(await screen.findByText("Kærgården")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Søg i tilbud"), "kær");
    expect(screen.getByRole("button", { name: "Filtre" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Aktive filtre" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Filtre" }));
    let dialog = await screen.findByRole("dialog", { name: "Filtre" });
    expect(within(dialog).queryByRole("button", { name: "Nulstil" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /Vis \d+ tilbud/i }));

    await user.clear(screen.getByLabelText("Søg i tilbud"));
    await user.click(screen.getByRole("button", { name: "Denne uge" }));
    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();

    // Open Filtre and change all 5 non-default filter dimensions
    await user.click(screen.getByRole("button", { name: "Filtre" }));
    dialog = await screen.findByRole("dialog", { name: "Filtre" });

    await user.click(within(dialog).getByRole("button", { name: "Netto" }));
    await user.selectOptions(
      within(dialog).getByLabelText("Kategori"),
      "smoer-og-blandingsprodukter",
    );
    await user.selectOptions(within(dialog).getByLabelText("Sortér efter"), "unit_price");
    await user.click(within(dialog).getByLabelText("Kun gode tilbud"));
    await user.click(within(dialog).getByLabelText("Vis nonfood-tilbud"));

    expect(within(dialog).getByRole("button", { name: "Nulstil" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /Vis \d+ tilbud/i }));

    // Badge shows 5 active filters and removable chip strip renders beneath week toggle
    expect(screen.getByRole("button", { name: /Filtre.*5/i })).toBeInTheDocument();
    const chipStrip = screen.getByRole("list", { name: "Aktive filtre" });
    expect(
      within(chipStrip).getByRole("button", { name: /Kategori: Smør & blandingsprodukter/i }),
    ).toBeInTheDocument();
    expect(
      within(chipStrip).getByRole("button", { name: /Kun gode tilbud/i }),
    ).toBeInTheDocument();
    expect(
      within(chipStrip).getByRole("button", { name: /Sortér: Laveste enhedspris/i }),
    ).toBeInTheDocument();
    expect(
      within(chipStrip).getByRole("button", { name: /Kæder \(2\/3\)/i }),
    ).toBeInTheDocument();
    expect(
      within(chipStrip).getByRole("button", { name: /Vis nonfood-tilbud/i }),
    ).toBeInTheDocument();

    // Remove chips one by one -> resets each filter and updates count
    await user.click(
      within(chipStrip).getByRole("button", { name: /Kæder \(2\/3\)/i }),
    );
    expect(screen.getByRole("button", { name: /Filtre.*4/i })).toBeInTheDocument();
    expect(
      within(chipStrip).queryByRole("button", { name: /Kæder/i }),
    ).not.toBeInTheDocument();

    await user.click(
      within(chipStrip).getByRole("button", { name: /Vis nonfood-tilbud/i }),
    );
    await user.click(
      within(chipStrip).getByRole("button", { name: /Sortér: Laveste enhedspris/i }),
    );
    await user.click(
      within(chipStrip).getByRole("button", { name: /Kun gode tilbud/i }),
    );
    await user.click(
      within(chipStrip).getByRole("button", { name: /Kategori: Smør & blandingsprodukter/i }),
    );

    expect(screen.queryByRole("list", { name: "Aktive filtre" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filtre" })).toBeInTheDocument();

    unmount();

    // When defaultIncludeNonFood is true, turning nonfood off counts as non-default and Nulstil restores defaults without clearing q/window
    settings = { ...settings, includeNonFood: true };
    render(<App fetchImpl={stubFetch} />);
    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Næste uge" }));
    await user.type(screen.getByLabelText("Søg i tilbud"), "kær");
    await user.click(screen.getByRole("button", { name: "Filtre" }));
    dialog = await screen.findByRole("dialog", { name: "Filtre" });

    await user.click(within(dialog).getByLabelText("Vis nonfood-tilbud"));
    expect(within(dialog).getByLabelText("Vis nonfood-tilbud")).not.toBeChecked();
    await user.selectOptions(within(dialog).getByLabelText("Sortér efter"), "total_price");
    await user.click(within(dialog).getByRole("button", { name: /Vis \d+ tilbud/i }));

    expect(screen.getByRole("button", { name: /Filtre.*2/i })).toBeInTheDocument();
    const chipStrip2 = screen.getByRole("list", { name: "Aktive filtre" });
    expect(within(chipStrip2).getByRole("button", { name: /nonfood/i })).toBeInTheDocument();

    // Open Filtre and click Nulstil -> restores includeNonFood=true and effective default sort=relevance (since q="kær"), while keeping window=upcoming & q="kær"
    await user.click(screen.getByRole("button", { name: /Filtre.*2/i }));
    dialog = await screen.findByRole("dialog", { name: "Filtre" });
    await user.click(within(dialog).getByRole("button", { name: "Nulstil" }));

    expect(within(dialog).getByLabelText("Vis nonfood-tilbud")).toBeChecked();
    expect(within(dialog).getByLabelText("Sortér efter")).toHaveValue("relevance");
    expect(within(dialog).queryByRole("button", { name: "Nulstil" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /Vis \d+ tilbud/i }));

    expect(screen.queryByRole("list", { name: "Aktive filtre" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Næste uge" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByLabelText("Søg i tilbud")).toHaveValue("kær");
  });

  it("computes +N kæde(r) from distinct chainCount instead of alternativeOffers.length and sums mergedOfferIds shopping list quantities", async () => {
    const settings: AppSettingsDto = {
      defaultChainIds: ["rema-1000", "netto", "lidl"],
      includeNonFood: false,
      tripPlanPriorityMode: "max_coverage_then_lowest_total",
      tripPlanMaxChains: 2,
      updatedAt: "2026-11-30T10:00:00.000Z",
    };

    const remaVariant200 = makeOffer({
      id: "rema-lurpak-200",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      chainColor: "#014693",
      title: "Lurpak Smør 200 g",
      totalPrice: 12,
      products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: null }],
      unitPriceMin: 60,
      unitPriceMax: 60,
      packSizeDisplay: "200 g",
      mergedOfferIds: ["rema-lurpak-dup"],
    });
    const remaVariant250 = makeOffer({
      id: "rema-lurpak-250",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      chainColor: "#014693",
      title: "Lurpak Smør 250 g",
      totalPrice: 16,
      products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: null }],
      unitPriceMin: 64,
      unitPriceMax: 64,
      packSizeDisplay: "250 g",
    });

    const nettoKaffe200 = makeOffer({
      id: "netto-kaffe-200",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      title: "Merrild Kaffe 200 g",
      totalPrice: 20,
      products: [{ id: "prod:merrild", name: "Merrild Kaffe", brand: null }],
      unitPriceMin: 100,
      unitPriceMax: 100,
      packSizeDisplay: "200 g",
    });
    const nettoKaffe400 = makeOffer({
      id: "netto-kaffe-400",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      title: "Merrild Kaffe 400 g",
      totalPrice: 42,
      products: [{ id: "prod:merrild", name: "Merrild Kaffe", brand: null }],
      unitPriceMin: 105,
      unitPriceMax: 105,
      packSizeDisplay: "400 g",
    });
    const remaKaffe400 = makeOffer({
      id: "rema-kaffe-400",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      chainColor: "#014693",
      title: "Merrild Kaffe 400 g",
      totalPrice: 44,
      products: [{ id: "prod:merrild", name: "Merrild Kaffe", brand: null }],
      unitPriceMin: 110,
      unitPriceMax: 110,
      packSizeDisplay: "400 g",
    });

    const groups: ProductOfferGroupDto[] = [
      {
        // Same-chain variants only (chainCount = 1, alternativeOffers = 1) -> NO +N kæde badge
        productId: "prod:lurpak-smoer",
        productName: "Lurpak Smør",
        brand: "Lurpak",
        categoryId: "smoer-og-blandingsprodukter",
        categoryName: "Smør & blandingsprodukter",
        categorySortOrder: 7,
        bestOffer: remaVariant200,
        alternativeOffers: [remaVariant250],
        offerCount: 2,
        chainCount: 1,
      },
      {
        // 3 offers across 2 chains (chainCount = 2, alternativeOffers = 2) -> "+1 kæde", not "+2 kæder"
        productId: "prod:merrild",
        productName: "Merrild Kaffe",
        brand: "Merrild",
        categoryId: "smoer-og-blandingsprodukter",
        categoryName: "Smør & blandingsprodukter",
        categorySortOrder: 7,
        bestOffer: nettoKaffe200,
        alternativeOffers: [nettoKaffe400, remaKaffe400],
        offerCount: 3,
        chainCount: 2,
      },
    ];

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(settings);
      if (url.startsWith("/api/offers")) {
        return jsonResponse({
          groups,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: groups.length,
            totalOffers: 5,
          },
        } satisfies OffersResponse);
      }
      if (url.startsWith("/api/shopping-list")) {
        return jsonResponse({
          entries: [
            {
              id: 1,
              kind: "offer",
              label: "Lurpak Smør",
              quantity: 2,
              checked: false,
              selectedOfferId: "rema-lurpak-dup",
              productId: "prod:lurpak-smoer",
              productName: "Lurpak Smør",
              brand: "Lurpak",
              categoryId: "smoer-og-blandingsprodukter",
              categoryName: "Smør & blandingsprodukter",
              selectedOffer: remaVariant200,
              nextWeekWarning: null,
              createdAt: "2026-11-30T10:00:00.000Z",
              updatedAt: "2026-11-30T10:00:00.000Z",
            },
          ],
          summary: {
            totalEntries: 1,
            uncheckedEntries: 1,
            checkedEntries: 0,
            offerEntries: 1,
            freeTextEntries: 0,
            warningCount: 0,
          },
        });
      }
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    const lurpakCard = (
      await screen.findByRole("heading", { name: "Lurpak Smør" })
    ).closest("article")!;
    expect(within(lurpakCard).queryByText(/\+\d+\s+kæde/i)).toBeNull();
    // Quantity 2 from collapsed duplicate ID ("rema-lurpak-dup") is reflected on card button
    expect(
      within(lurpakCard).getByRole("button", {
        name: /på indkøbslisten \(2\)/i,
      }),
    ).toBeInTheDocument();

    const merrildCard = screen
      .getByRole("heading", { name: "Merrild Kaffe" })
      .closest("article")!;
    expect(within(merrildCard).getByText("+1 kæde")).toBeInTheDocument();
    expect(within(merrildCard).queryByText("+2 kæder")).toBeNull();
  });
});
