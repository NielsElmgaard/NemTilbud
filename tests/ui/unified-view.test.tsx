// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.js";
import type {
  AppSettingsDto,
  CategoryDto,
  ChainDto,
  OfferDto,
  OffersResponse,
  ProductOfferGroupDto,
  SyncStatusResponse,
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
    productId: "prod:generic",
    productName: overrides.title,
    brand: null,
    categoryId: "smoer-og-blandingsprodukter",
    categoryName: "Smør & blandingsprodukter",
    unitPriceMin: null,
    unitPriceMax: null,
    standardUnit: null,
    minBuyQuantity: 1,
    packSizeDisplay: null,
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
  productId: "prod:lurpak-smoer",
  productName: "Lurpak Smør",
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
  productId: "prod:lurpak-smoer",
  productName: "Lurpak Smør",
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
  productId: "prod:kohberg-velsmag",
  productName: "Kohberg Velsmag",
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
  productId: "prod:avocado",
  productName: "Avocado",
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
  productId: "prod:diverse-julepynt",
  productName: "Diverse julepynt",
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
  productId: "prod:kaergaarden",
  productName: "Kærgården",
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
          offers: [avocadoMultiBuy, kohbergRange, lurpakNetto, lurpakRema],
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

    // Alternative REMA 1000 offer is hidden until expanded
    expect(screen.queryByText("60,00 kr/kg")).not.toBeInTheDocument();

    // Expand competing Chains section
    const expandBtn = screen.getByRole("button", { name: /1 andet tilbud/i });
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");
    await user.click(expandBtn);

    expect(expandBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("60,00 kr/kg")).toBeInTheDocument();
    expect(screen.getByText("200 g")).toBeInTheDocument();
    expect(screen.getByText("12 kr.")).toBeInTheDocument();

    // Collapse back
    await user.click(expandBtn);
    expect(screen.queryByText("60,00 kr/kg")).not.toBeInTheDocument();
  });

  it("toggles Chains temporarily via quick chips without overwriting saved defaults, and persists defaults via Settings", async () => {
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
          offers: filteredGroups.map((g) => g.bestOffer),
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

  it("switches between Denne uge and Næste uge and applies category, search, and sort controls", async () => {
    const user = userEvent.setup();
    const settings: AppSettingsDto = {
      defaultChainIds: ["rema-1000", "netto", "lidl"],
      includeNonFood: false,
      tripPlanPriorityMode: "max_coverage_then_lowest_total",
      tripPlanMaxChains: 2,
      updatedAt: "2026-11-30T10:00:00.000Z",
    };

    const offerRequests: string[] = [];

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(settings);
      if (url.startsWith("/api/offers")) {
        offerRequests.push(url);
        const parsed = new URL(url, "http://localhost");
        const win = parsed.searchParams.get("window") ?? "current";
        const groups = win === "upcoming" ? upcomingGroups : currentGroups;
        return jsonResponse({
          groups,
          offers: groups.map((g) => g.bestOffer),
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

    render(<App fetchImpl={stubFetch} />);
    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();

    // Switch to "Næste uge"
    await user.click(screen.getByRole("button", { name: "Næste uge" }));
    expect(await screen.findByText("Kærgården")).toBeInTheDocument();
    expect(offerRequests.some((u) => u.includes("window=upcoming"))).toBe(true);

    // Filter by category
    await user.selectOptions(
      screen.getByLabelText("Kategori"),
      "smoer-og-blandingsprodukter",
    );
    await waitFor(() => {
      expect(
        offerRequests.some((u) =>
          u.includes("categoryId=smoer-og-blandingsprodukter"),
        ),
      ).toBe(true);
    });

    // Change sort order to lowest Unit Price
    await user.selectOptions(screen.getByLabelText("Sortér efter"), "unit_price");
    await waitFor(() => {
      expect(offerRequests.some((u) => u.includes("sort=unit_price"))).toBe(true);
    });

    // Type search query
    await user.type(screen.getByLabelText("Søg i tilbud"), "lurpak");
    await waitFor(() => {
      expect(offerRequests.some((u) => u.includes("q=lurpak"))).toBe(true);
    });
  });
});
