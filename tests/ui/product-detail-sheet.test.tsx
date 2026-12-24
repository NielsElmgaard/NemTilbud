// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  ShoppingListEntryDto,
  ShoppingListResponse,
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
];

const categoriesFixture: CategoryDto[] = [
  {
    id: "smoer-og-blandingsprodukter",
    name: "Smør & blandingsprodukter",
    sortOrder: 7,
  },
  { id: "kaffe-og-te", name: "Kaffe & te", sortOrder: 11 },
  { id: "ost", name: "Ost", sortOrder: 8 },
];

const syncStatusFixture: SyncStatusResponse = {
  lastSuccessfulSyncAt: "2026-11-30T10:00:00.000Z",
  isStale: false,
  staleThresholdHours: 24,
  chains: chainsFixture.map((chain) => ({
    chainId: chain.id,
    chainName: chain.name,
    chainColor: chain.color,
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

function makeOffer(overrides: Partial<OfferDto> & Pick<OfferDto, "id" | "title">): OfferDto {
  return {
    chainId: "rema-1000",
    chainName: "REMA 1000",
    chainColor: "#014693",
    circularId: "c1",
    circularLabel: "Uge 49",
    externalId: overrides.id,
    description: null,
    totalPrice: 15,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    validFrom: "2026-11-28T23:00:00.000Z",
    validTo: "2026-12-05T22:59:59.000Z",
    isNonFood: false,
    isUpcoming: false,
    isExpired: false,
    products: [{ id: "prod:default", name: overrides.title, brand: null }],
    brand: null,
    categoryId: "smoer-og-blandingsprodukter",
    categoryName: "Smør & blandingsprodukter",
    unitPriceMin: 60,
    unitPriceMax: 60,
    standardUnit: "kg",
    minBuyQuantity: 1,
    packSizeDisplay: "250 g",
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
  dataPointCount: 5,
  minimumDataPoints: 3,
};

const goodVerdict: PriceVerdictDto = {
  status: "good",
  standardUnit: "kg",
  currentUnitPrice: 80,
  medianUnitPrice: 90,
  minUnitPrice: 75,
  maxUnitPrice: 100,
  deltaAbsolute: -10,
  deltaPercent: -11.1,
  dataPointCount: 5,
  minimumDataPoints: 3,
};

const highVerdict: PriceVerdictDto = {
  status: "high",
  standardUnit: "kg",
  currentUnitPrice: 65,
  medianUnitPrice: 55,
  minUnitPrice: 50,
  maxUnitPrice: 70,
  deltaAbsolute: 10,
  deltaPercent: 18.2,
  dataPointCount: 4,
  minimumDataPoints: 3,
};

const productWarning: NextWeekWarningDto = {
  kind: "product",
  upcomingOfferId: "netto-lurpak-next",
  upcomingTitle: "Lurpak Smør",
  upcomingProductId: "prod:lurpak-smoer",
  upcomingProductName: "Lurpak Smør",
  upcomingBrand: "Lurpak",
  upcomingChainId: "netto",
  upcomingChainName: "Netto",
  upcomingChainColor: "#E5B800",
  upcomingValidFrom: "2026-12-06T00:00:00.000Z",
  upcomingValidTo: "2026-12-12T23:59:59.000Z",
  upcomingTotalPrice: 11,
  upcomingUnitPriceMin: 44,
  upcomingUnitPriceMax: 44,
  upcomingStandardUnit: "kg",
  upcomingPackSizeDisplay: "250 g",
  upcomingMinBuyQuantity: 1,
  savingsPerUnit: 10,
  savingsPercent: 18.5,
};

const categoryWarning: NextWeekWarningDto = {
  kind: "category",
  upcomingOfferId: "netto-kaffe-next",
  upcomingTitle: "Gevalia Kaffe",
  upcomingProductId: "prod:gevalia",
  upcomingProductName: "Gevalia Mellemristet Kaffe",
  upcomingBrand: "Gevalia",
  upcomingChainId: "netto",
  upcomingChainName: "Netto",
  upcomingChainColor: "#E5B800",
  upcomingValidFrom: "2026-12-06T00:00:00.000Z",
  upcomingValidTo: "2026-12-12T23:59:59.000Z",
  upcomingTotalPrice: 30,
  upcomingUnitPriceMin: 75,
  upcomingUnitPriceMax: 75,
  upcomingStandardUnit: "kg",
  upcomingPackSizeDisplay: "400 g",
  upcomingMinBuyQuantity: 1,
  savingsPerUnit: 10,
  savingsPercent: 12,
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("NemTilbud Ticket #36 Distilled Offer Cards & Product Detail Sheet", () => {
  it("enforces the 5-data-point Offer card budget, strict signal priority, and + button add without opening details", async () => {
    const user = userEvent.setup();
    let shoppingEntries: ShoppingListEntryDto[] = [];

    const lurpakBest = makeOffer({
      id: "rema-lurpak",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      title: "LURPAK SMØR BLOK 250G",
      description: "Kun denne uge i REMA 1000",
      totalPrice: 13.5,
      products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: null }],
      unitPriceMin: 54,
      unitPriceMax: 54,
      packSizeDisplay: "250 g",
      minBuyQuantity: 2,
      isUpcoming: true,
      priceVerdict: greatVerdict,
      nextWeekWarning: productWarning,
    });
    const lurpakAlt = makeOffer({
      id: "netto-lurpak",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      title: "Lurpak Smør",
      totalPrice: 15,
      products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: null }],
      unitPriceMin: 60,
      unitPriceMax: 60,
      packSizeDisplay: "250 g",
    });

    const merrildBest = makeOffer({
      id: "rema-merrild",
      title: "Merrild Mellemristet Kaffe",
      totalPrice: 32,
      products: [{ id: "prod:merrild", name: "Merrild Mellemristet Kaffe", brand: null }],
      categoryId: "kaffe-og-te",
      categoryName: "Kaffe & te",
      unitPriceMin: 80,
      unitPriceMax: 80,
      packSizeDisplay: "400 g",
      priceVerdict: goodVerdict,
      nextWeekWarning: categoryWarning,
    });

    const ostBest = makeOffer({
      id: "netto-ost",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      title: "Danbo Mellemlagret",
      totalPrice: 39,
      products: [{ id: "prod:danbo", name: "Danbo Mellemlagret", brand: null }],
      categoryId: "ost",
      categoryName: "Ost",
      unitPriceMin: 65,
      unitPriceMax: 65,
      packSizeDisplay: "600 g",
      priceVerdict: highVerdict,
      nextWeekWarning: null,
    });

    const groups: ProductOfferGroupDto[] = [
      {
        productId: "prod:lurpak-smoer",
        productName: "Lurpak Smør",
        brand: "Lurpak",
        categoryId: "smoer-og-blandingsprodukter",
        categoryName: "Smør & blandingsprodukter",
        categorySortOrder: 7,
        bestOffer: lurpakBest,
        alternativeOffers: [lurpakAlt],
        offerCount: 2,
        chainCount: 2,
        priceVerdict: greatVerdict,
        nextWeekWarning: productWarning,
      },
      {
        productId: "prod:merrild",
        productName: "Merrild Mellemristet Kaffe",
        brand: "Merrild",
        categoryId: "kaffe-og-te",
        categoryName: "Kaffe & te",
        categorySortOrder: 11,
        bestOffer: merrildBest,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
        priceVerdict: goodVerdict,
        nextWeekWarning: categoryWarning,
      },
      {
        productId: "prod:danbo",
        productName: "Danbo Mellemlagret",
        brand: null,
        categoryId: "ost",
        categoryName: "Ost",
        categorySortOrder: 8,
        bestOffer: ostBest,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
        priceVerdict: highVerdict,
        nextWeekWarning: null,
      },
    ];

    const stubFetch: typeof fetch = async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.pathname === "/api/sync/status") return jsonResponse(syncStatusFixture);
      if (url.pathname === "/api/chains") return jsonResponse({ chains: chainsFixture });
      if (url.pathname === "/api/categories") return jsonResponse({ categories: categoriesFixture });
      if (url.pathname === "/api/settings") return jsonResponse(settingsFixture);
      if (url.pathname === "/api/products/prod%3Ahavredrik/history") {
        return jsonResponse({
          productId: "prod:havredrik",
          productName: "Økologisk Havredrik Barista",
          brand: null,
          categoryId: "kaffe-og-te",
          categoryName: "Kaffe & te",
          summary: {
            standardUnit: "kg",
            medianUnitPrice: 14,
            minUnitPrice: 12,
            maxUnitPrice: 16,
            dataPointCount: 3,
            minimumDataPoints: 3,
            hasSufficientHistory: true,
            windowStart: "2025-11-30T10:00:00.000Z",
            windowEnd: "2026-11-30T10:00:00.000Z",
          },
          points: [],
        });
      }
      if (url.pathname === "/api/offers") {
        return jsonResponse({
          groups,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: groups.length,
            totalOffers: 4,
          },
        } satisfies OffersResponse);
      }
      if (url.pathname === "/api/shopping-list" && method === "GET") {
        return jsonResponse({
          entries: shoppingEntries,
          summary: {
            totalEntries: shoppingEntries.length,
            uncheckedEntries: shoppingEntries.filter((e) => !e.checked).length,
            checkedEntries: 0,
            offerEntries: shoppingEntries.length,
            freeTextEntries: 0,
            warningCount: 0,
          },
        } satisfies ShoppingListResponse);
      }
      if (url.pathname === "/api/shopping-list" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          selectedOfferId: string;
        };
        const existing = shoppingEntries.find(
          (e) => e.selectedOfferId === body.selectedOfferId,
        );
        if (existing) {
          shoppingEntries = shoppingEntries.map((e) =>
            e.id === existing.id ? { ...e, quantity: e.quantity + 1 } : e,
          );
          return jsonResponse(
            shoppingEntries.find((e) => e.id === existing.id),
            200,
          );
        }
        const created: ShoppingListEntryDto = {
          id: 1,
          kind: "offer",
          label: lurpakBest.products[0]?.name ?? lurpakBest.title,
          quantity: 1,
          checked: false,
          selectedOfferId: body.selectedOfferId,
          productId: lurpakBest.products[0]?.id ?? null,
          productName: lurpakBest.products[0]?.name ?? null,
          brand: lurpakBest.brand,
          categoryId: lurpakBest.categoryId,
          categoryName: lurpakBest.categoryName,
          selectedOffer: lurpakBest,
          nextWeekWarning: productWarning,
          createdAt: "2026-11-30T10:05:00.000Z",
          updatedAt: "2026-11-30T10:05:00.000Z",
        };
        shoppingEntries = [created];
        return jsonResponse(created, 201);
      }
      return jsonResponse({ error: "Not found" }, 404);
    };

    render(<App fetchImpl={stubFetch} />);

    // 1. Lurpak card: Product-level warning wins over "Skarpt tilbud" verdict; metadata shows chain, pack size, multibuy, +1 kæde; hides raw title, description, Kommende
    const lurpakCard = (
      await screen.findByRole("heading", { name: "Lurpak Smør" })
    ).closest("article")!;
    expect(within(lurpakCard).getByText("REMA 1000")).toBeInTheDocument();
    expect(within(lurpakCard).getByText("250 g")).toBeInTheDocument();
    expect(within(lurpakCard).getByText("Min. 2 stk.")).toBeInTheDocument();
    expect(within(lurpakCard).getByText(/\+1 kæde/i)).toBeInTheDocument();
    expect(within(lurpakCard).getByText("13,50 kr.")).toBeInTheDocument();
    expect(within(lurpakCard).getByText("54,00 kr/kg")).toBeInTheDocument();
    expect(
      within(lurpakCard).getByText("Vent · billigere snart"),
    ).toBeInTheDocument();

    expect(within(lurpakCard).queryByText(/Skarpt tilbud/i)).toBeNull();
    expect(within(lurpakCard).queryByText("LURPAK SMØR BLOK 250G")).toBeNull();
    expect(within(lurpakCard).queryByText(/Kun denne uge/i)).toBeNull();
    expect(within(lurpakCard).queryByText("Kommende")).toBeNull();

    // 2. Merrild card: no product warning, so positive Price Verdict ("Godt tilbud" -11,1%) wins; category warning hidden from card
    const merrildCard = screen
      .getByRole("heading", { name: "Merrild Mellemristet Kaffe" })
      .closest("article")!;
    expect(within(merrildCard).getByText(/Godt tilbud/i)).toBeInTheDocument();
    expect(within(merrildCard).getByText(/-11,1%/)).toBeInTheDocument();
    expect(
      within(merrildCard).queryByText(/Billigere i kategorien/i),
    ).toBeNull();

    // 3. Danbo card: "Over median" verdict is hidden on default card
    const danboCard = screen
      .getByRole("heading", { name: "Danbo Mellemlagret" })
      .closest("article")!;
    expect(within(danboCard).queryByText(/Over median/i)).toBeNull();
    expect(within(danboCard).queryByText(/\+18,2%/)).toBeNull();

    // 4. Clicking + button adds to Shopping List without opening the detail dialog
    const addBtn = within(lurpakCard).getByRole("button", {
      name: /tilføj lurpak smør til indkøbsliste/i,
    });
    await user.click(addBtn);

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      const updatedAddBtn = within(lurpakCard).getByRole("button", {
        name: /på indkøbslisten \(1\)/i,
      });
      expect(updatedAddBtn).toHaveTextContent("1");
    });
  });

  it("opens ProductDetailSheet on card tap with full disclosures, expanded Next-Week Warnings, alternative Offers, and Escape/backdrop dismissal", async () => {
    const user = userEvent.setup();
    const addedOfferIds: string[] = [];
    const historyRequests: string[] = [];

    const insufficientVerdict: PriceVerdictDto = {
      status: "insufficient_history",
      standardUnit: "kg",
      currentUnitPrice: 80,
      medianUnitPrice: null,
      minUnitPrice: null,
      maxUnitPrice: null,
      deltaAbsolute: null,
      deltaPercent: null,
      dataPointCount: 2,
      minimumDataPoints: 3,
    };

    const lurpakBest = makeOffer({
      id: "rema-lurpak",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      title: "LURPAK SMØR BLOK 250G",
      description: "Kun denne uge i REMA 1000",
      imageUrl: "https://example.com/lurpak.jpg",
      totalPrice: 13.5,
      products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: null }],
      unitPriceMin: 54,
      unitPriceMax: 54,
      packSizeDisplay: "250 g",
      minBuyQuantity: 2,
      priceVerdict: greatVerdict,
      nextWeekWarning: productWarning,
    });
    const lurpakAlt = makeOffer({
      id: "netto-lurpak",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      title: "Lurpak Smør",
      totalPrice: 15,
      products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: null }],
      unitPriceMin: 60,
      unitPriceMax: 60,
      packSizeDisplay: "250 g",
    });

    const merrildBest = makeOffer({
      id: "rema-merrild",
      title: "Merrild Mellemristet Kaffe",
      totalPrice: 32,
      products: [{ id: "prod:merrild", name: "Merrild Mellemristet Kaffe", brand: null }],
      categoryId: "kaffe-og-te",
      categoryName: "Kaffe & te",
      unitPriceMin: 80,
      unitPriceMax: 80,
      packSizeDisplay: "400 g",
      priceVerdict: insufficientVerdict,
      nextWeekWarning: categoryWarning,
    });

    const unlinkedBest = makeOffer({
      id: "rema-unlinked",
      title: "Løst Tilbud",
      totalPrice: 19,
      products: [],
      categoryId: "ost",
      categoryName: "Ost",
      unitPriceMin: null,
      unitPriceMax: null,
      standardUnit: null,
      packSizeDisplay: null,
    });

    const groups: ProductOfferGroupDto[] = [
      {
        productId: "prod:lurpak-smoer",
        productName: "Lurpak Smør",
        brand: "Lurpak",
        categoryId: "smoer-og-blandingsprodukter",
        categoryName: "Smør & blandingsprodukter",
        categorySortOrder: 7,
        bestOffer: lurpakBest,
        alternativeOffers: [lurpakAlt],
        offerCount: 2,
        chainCount: 2,
        priceVerdict: greatVerdict,
        nextWeekWarning: productWarning,
      },
      {
        productId: "prod:merrild",
        productName: "Merrild Mellemristet Kaffe",
        brand: "Merrild",
        categoryId: "kaffe-og-te",
        categoryName: "Kaffe & te",
        categorySortOrder: 11,
        bestOffer: merrildBest,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
        priceVerdict: insufficientVerdict,
        nextWeekWarning: categoryWarning,
      },
      {
        productId: "offer:rema-unlinked",
        productName: "Løst Tilbud",
        brand: null,
        categoryId: "ost",
        categoryName: "Ost",
        categorySortOrder: 8,
        bestOffer: unlinkedBest,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
    ];

    const stubFetch: typeof fetch = async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.pathname === "/api/sync/status") return jsonResponse(syncStatusFixture);
      if (url.pathname === "/api/chains") return jsonResponse({ chains: chainsFixture });
      if (url.pathname === "/api/categories") return jsonResponse({ categories: categoriesFixture });
      if (url.pathname === "/api/settings") return jsonResponse(settingsFixture);
      if (url.pathname === "/api/products/prod%3Ahavredrik/history") {
        return jsonResponse({
          productId: "prod:havredrik",
          productName: "Økologisk Havredrik Barista",
          brand: null,
          categoryId: "kaffe-og-te",
          categoryName: "Kaffe & te",
          summary: {
            standardUnit: "kg",
            medianUnitPrice: 14,
            minUnitPrice: 12,
            maxUnitPrice: 16,
            dataPointCount: 3,
            minimumDataPoints: 3,
            hasSufficientHistory: true,
            windowStart: "2025-11-30T10:00:00.000Z",
            windowEnd: "2026-11-30T10:00:00.000Z",
          },
          points: [],
        });
      }
      if (url.pathname === "/api/offers") {
        return jsonResponse({
          groups,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: groups.length,
            totalOffers: 4,
          },
        } satisfies OffersResponse);
      }
      if (url.pathname.startsWith("/api/products/") && url.pathname.endsWith("/history")) {
        historyRequests.push(url.pathname);
        return jsonResponse({ error: "Not found" }, 404);
      }
      if (url.pathname === "/api/shopping-list" && method === "GET") {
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
        } satisfies ShoppingListResponse);
      }
      if (url.pathname === "/api/shopping-list" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          selectedOfferId: string;
        };
        addedOfferIds.push(body.selectedOfferId);
        return jsonResponse(
          {
            id: addedOfferIds.length,
            kind: "offer",
            label: "Tilbud",
            quantity: 1,
            checked: false,
            selectedOfferId: body.selectedOfferId,
            productId: null,
            productName: null,
            brand: null,
            categoryId: null,
            categoryName: null,
            selectedOffer: null,
            nextWeekWarning: null,
            createdAt: "2026-11-30T10:05:00.000Z",
            updatedAt: "2026-11-30T10:05:00.000Z",
          } satisfies ShoppingListEntryDto,
          201,
        );
      }
      return jsonResponse({ error: "Not found" }, 404);
    };

    render(<App fetchImpl={stubFetch} />);

    const lurpakCard = (
      await screen.findByRole("heading", { name: "Lurpak Smør" })
    ).closest("article")!;
    await user.click(lurpakCard);

    const dialog = await screen.findByRole("dialog", { name: /Lurpak Smør/i });
    expect(
      within(dialog).getByText("Smør & blandingsprodukter"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("LURPAK SMØR BLOK 250G")).toBeInTheDocument();
    expect(within(dialog).getByText("Kun denne uge i REMA 1000")).toBeInTheDocument();
    expect(within(dialog).getByText(/Skarpt tilbud/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/-22,9% vs\. median/i)).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Samme vare kommer billigere:/i),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("44,00 kr/kg")).toBeInTheDocument();
    expect(within(dialog).getByText("60,00 kr/kg")).toBeInTheDocument();
    const sheetTabs = within(dialog).getByRole("tablist");
    expect(
      within(sheetTabs).getByRole("tab", { name: "Tilbud" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      within(sheetTabs).getByRole("tab", { name: "Prishistorik" }),
    ).toHaveAttribute("aria-selected", "false");
    expect(historyRequests).toHaveLength(0);

    // Add alternative offer from inside detail sheet
    const altList = within(dialog).getByRole("list");
    const nettoRow = within(altList).getByText("Netto").closest("li")!;
    await user.click(
      within(nettoRow).getByRole("button", { name: /^tilføj$/i }),
    );
    await waitFor(() => {
      expect(addedOfferIds).toContain("netto-lurpak");
    });

    // Escape closes detail sheet
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();

    // Reopen and close via backdrop click
    await user.click(lurpakCard);
    const reopened = await screen.findByRole("dialog", { name: /Lurpak Smør/i });
    await user.click(reopened.parentElement!);
    expect(screen.queryByRole("dialog")).toBeNull();

    // Merrild shows expanded category warning and insufficient-history explanation
    const merrildCard = screen
      .getByRole("heading", { name: "Merrild Mellemristet Kaffe" })
      .closest("article")!;
    await user.click(merrildCard);
    const merrildDialog = await screen.findByRole("dialog", {
      name: /Merrild Mellemristet Kaffe/i,
    });
    expect(
      within(merrildDialog).getByText(
        /Billigere alternativ i kategorien: Gevalia Mellemristet Kaffe/i,
      ),
    ).toBeInTheDocument();
    expect(within(merrildDialog).getByText("75,00 kr/kg")).toBeInTheDocument();
    expect(
      within(merrildDialog).getByText(/For få prisdata/i),
    ).toBeInTheDocument();
    expect(
      within(merrildDialog).getByText(/\(2\/3 mdr\.-data\)/i),
    ).toBeInTheDocument();
    await user.click(within(merrildDialog).getByRole("button", { name: "Luk" }));

    // Unlinked offer:* group omits Prishistorik tab and tablist
    const unlinkedCard = screen
      .getByRole("heading", { name: "Løst Tilbud" })
      .closest("article")!;
    await user.click(unlinkedCard);
    const unlinkedDialog = await screen.findByRole("dialog", {
      name: /Løst Tilbud/i,
    });
    expect(within(unlinkedDialog).queryByRole("tablist")).toBeNull();
    expect(
      within(unlinkedDialog).queryByRole("tab", { name: /Prishistorik/i }),
    ).toBeNull();
    expect(
      within(unlinkedDialog).queryByRole("button", { name: /Prishistorik/i }),
    ).toBeNull();
  });

  it("exposes Ret match (with lazy /api/products and Tilbage navigation) and Sammensmelt (with sticky merge banner and detail suppression) via the header overflow menu", async () => {
    const user = userEvent.setup();
    const productRequests: string[] = [];

    const havreBest = makeOffer({
      id: "rema-havre",
      title: "Økologisk Havredrik Barista",
      totalPrice: 12,
      products: [{ id: "prod:havredrik", name: "Økologisk Havredrik Barista", brand: null }],
      categoryId: "kaffe-og-te",
      categoryName: "Kaffe & te",
    });
    const oatlyBest = makeOffer({
      id: "netto-oatly",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      title: "Oatly iKaffe",
      totalPrice: 15,
      products: [{ id: "prod:oatly", name: "Oatly iKaffe", brand: null }],
      categoryId: "kaffe-og-te",
      categoryName: "Kaffe & te",
    });
    const unlinkedBest = makeOffer({
      id: "rema-unlinked",
      title: "Løst Tilbud",
      totalPrice: 19,
      products: [],
      categoryId: "ost",
      categoryName: "Ost",
    });

    const groups: ProductOfferGroupDto[] = [
      {
        productId: "prod:havredrik",
        productName: "Økologisk Havredrik Barista",
        brand: null,
        categoryId: "kaffe-og-te",
        categoryName: "Kaffe & te",
        categorySortOrder: 11,
        bestOffer: havreBest,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
      {
        productId: "prod:oatly",
        productName: "Oatly iKaffe",
        brand: "Oatly",
        categoryId: "kaffe-og-te",
        categoryName: "Kaffe & te",
        categorySortOrder: 11,
        bestOffer: oatlyBest,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
      {
        productId: "offer:rema-unlinked",
        productName: "Løst Tilbud",
        brand: null,
        categoryId: "ost",
        categoryName: "Ost",
        categorySortOrder: 8,
        bestOffer: unlinkedBest,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
    ];

    const stubFetch: typeof fetch = async (input) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");

      if (url.pathname === "/api/sync/status") return jsonResponse(syncStatusFixture);
      if (url.pathname === "/api/chains") return jsonResponse({ chains: chainsFixture });
      if (url.pathname === "/api/categories") return jsonResponse({ categories: categoriesFixture });
      if (url.pathname === "/api/settings") return jsonResponse(settingsFixture);
      if (url.pathname === "/api/shopping-list") {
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
        } satisfies ShoppingListResponse);
      }
      if (url.pathname === "/api/products") {
        productRequests.push(url.pathname);
        return jsonResponse({
          products: [
            {
              id: "prod:havredrik",
              name: "Økologisk Havredrik Barista",
              brand: null,
              categoryId: "kaffe-og-te",
              categoryName: "Kaffe & te",
              standardUnit: "kg",
            },
            {
              id: "prod:oatly",
              name: "Oatly iKaffe",
              brand: "Oatly",
              categoryId: "kaffe-og-te",
              categoryName: "Kaffe & te",
              standardUnit: "kg",
            },
            {
              id: "prod:arla",
              name: "Arla Barista",
              brand: "Arla",
              categoryId: "kaffe-og-te",
              categoryName: "Kaffe & te",
              standardUnit: "kg",
            },
          ],
        });
      }
      if (url.pathname === "/api/products/prod%3Ahavredrik/history") {
        return jsonResponse({
          productId: "prod:havredrik",
          productName: "Økologisk Havredrik Barista",
          brand: null,
          categoryId: "kaffe-og-te",
          categoryName: "Kaffe & te",
          summary: {
            standardUnit: "kg",
            medianUnitPrice: 14,
            minUnitPrice: 12,
            maxUnitPrice: 16,
            dataPointCount: 3,
            minimumDataPoints: 3,
            hasSufficientHistory: true,
            windowStart: "2025-11-30T10:00:00.000Z",
            windowEnd: "2026-11-30T10:00:00.000Z",
          },
          points: [],
        });
      }
      if (url.pathname === "/api/offers") {
        return jsonResponse({
          groups,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: groups.length,
            totalOffers: groups.length,
          },
        } satisfies OffersResponse);
      }
      return jsonResponse({ error: "Not found" }, 404);
    };

    render(<App fetchImpl={stubFetch} />);

    const havreCard = (
      await screen.findByRole("heading", { name: "Økologisk Havredrik Barista" })
    ).closest("article")!;
    expect(productRequests).toHaveLength(0);

    // Open detail sheet -> overflow menu -> Ret match lazily fetches /api/products
    await user.click(havreCard);
    const dialog = await screen.findByRole("dialog", {
      name: /Økologisk Havredrik Barista/i,
    });
    expect(productRequests).toHaveLength(0);

    const overflowBtn = within(dialog).getByRole("button", {
      name: /flere handlinger/i,
    });
    await user.click(overflowBtn);
    const menu = within(dialog).getByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Sammensmelt" })).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Ret match" }));

    await waitFor(() => {
      expect(productRequests).toHaveLength(1);
    });
    const targetSelect = within(dialog).getByLabelText("Flyt tilbud til produkt");
    expect(
      await within(targetSelect).findByRole("option", { name: /Arla Barista/ }),
    ).toBeInTheDocument();

    // Tilbage returns to Tilbud details view inside the same sheet
    await user.click(within(dialog).getByRole("button", { name: /tilbage/i }));
    expect(
      within(dialog).queryByLabelText("Flyt tilbud til produkt"),
    ).toBeNull();
    expect(
      within(dialog).getByRole("button", { name: /tilføj til indkøbsliste/i }),
    ).toBeInTheDocument();

    // Choose Sammensmelt -> closes sheet, shows sticky merge banner, marks source selected, replaces + on canonical candidates
    await user.click(
      within(dialog).getByRole("button", { name: /flere handlinger/i }),
    );
    await user.click(
      within(dialog).getByRole("menuitem", { name: "Sammensmelt" }),
    );

    expect(screen.queryByRole("dialog")).toBeNull();
    const mergeBanner = screen.getByRole("status");
    expect(mergeBanner).toHaveTextContent(
      /Sammensmelt "Økologisk Havredrik Barista" med…/i,
    );
    expect(havreCard).toHaveAttribute("aria-current", "true");
    expect(within(havreCard).getByText("Valgt")).toBeInTheDocument();

    const oatlyCard = screen
      .getByRole("heading", { name: "Oatly iKaffe" })
      .closest("article")!;
    expect(
      within(oatlyCard).getByRole("button", { name: "Sammensmelt" }),
    ).toBeInTheDocument();

    const unlinkedCard = screen
      .getByRole("heading", { name: "Løst Tilbud" })
      .closest("article")!;
    expect(
      within(unlinkedCard).queryByRole("button", { name: "Sammensmelt" }),
    ).toBeNull();

    // Tapping candidate card body during merge mode does NOT open detail sheet
    await user.click(within(oatlyCard).getByText("15 kr."));
    expect(screen.queryByRole("dialog")).toBeNull();

    // Cancel merge mode restores normal + buttons and allows opening detail sheet on unlinked card
    await user.click(within(mergeBanner).getByRole("button", { name: "Annuller" }));
    expect(screen.queryByRole("status")).toBeNull();
    await user.click(unlinkedCard);
    const unlinkedDialog2 = await screen.findByRole("dialog", {
      name: /Løst Tilbud/i,
    });
    await user.click(
      within(unlinkedDialog2).getByRole("button", { name: /flere handlinger/i }),
    );
    const unlinkedMenu = within(unlinkedDialog2).getByRole("menu");
    expect(
      within(unlinkedMenu).getByRole("menuitem", { name: "Ret match" }),
    ).toBeInTheDocument();
    expect(
      within(unlinkedMenu).queryByRole("menuitem", { name: "Sammensmelt" }),
    ).toBeNull();
    await user.click(
      within(unlinkedDialog2).getByRole("button", { name: "Luk" }),
    );

    // Navigating Prishistorik -> ... -> Ret match -> Tilbage keeps tab navigation clean without stale state
    await user.click(havreCard);
    const havreDialog = await screen.findByRole("dialog", {
      name: /Økologisk Havredrik Barista/i,
    });
    await user.click(
      within(havreDialog).getByRole("tab", { name: "Prishistorik" }),
    );
    expect(
      await within(havreDialog).findByText("14,00 kr/kg"),
    ).toBeInTheDocument();

    await user.click(
      within(havreDialog).getByRole("button", { name: /flere handlinger/i }),
    );
    await user.click(
      within(havreDialog).getByRole("menuitem", { name: "Ret match" }),
    );
    expect(within(havreDialog).queryByRole("tablist")).toBeNull();
    expect(
      within(havreDialog).getByLabelText("Flyt tilbud til produkt"),
    ).toBeInTheDocument();

    await user.click(
      within(havreDialog).getByRole("button", { name: /tilbage/i }),
    );
    const restoredTabs = within(havreDialog).getByRole("tablist");
    expect(
      within(restoredTabs).getByRole("tab", { name: "Prishistorik" }),
    ).toHaveAttribute("aria-selected", "true");
    await user.click(within(restoredTabs).getByRole("tab", { name: "Tilbud" }));
    expect(
      within(havreDialog).getByRole("button", {
        name: /tilføj til indkøbsliste/i,
      }),
    ).toBeInTheDocument();

    // Closing and opening another product resets to Tilbud tab
    await user.click(within(havreDialog).getByRole("button", { name: "Luk" }));
    await user.click(oatlyCard);
    const oatlyDialog = await screen.findByRole("dialog", {
      name: /Oatly iKaffe/i,
    });
    expect(
      within(oatlyDialog).getByRole("tab", { name: "Tilbud" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      within(oatlyDialog).getByRole("tab", { name: "Prishistorik" }),
    ).toHaveAttribute("aria-selected", "false");
  });

  it("exposes Sammensmelt in the overflow menu for canonical prod: groups even when only 1 product is loaded and search is active", async () => {
    const user = userEvent.setup();
    const havreBest = makeOffer({
      id: "rema-havre",
      title: "Økologisk Havredrik Barista",
      totalPrice: 12,
      products: [{ id: "prod:havredrik", name: "Økologisk Havredrik Barista", brand: null }],
      categoryId: "kaffe-og-te",
      categoryName: "Kaffe & te",
    });

    const singleGroup: ProductOfferGroupDto[] = [
      {
        productId: "prod:havredrik",
        productName: "Økologisk Havredrik Barista",
        brand: null,
        categoryId: "kaffe-og-te",
        categoryName: "Kaffe & te",
        categorySortOrder: 11,
        bestOffer: havreBest,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
    ];

    const stubFetch: typeof fetch = async (input) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");

      if (url.pathname === "/api/sync/status") return jsonResponse(syncStatusFixture);
      if (url.pathname === "/api/chains") return jsonResponse({ chains: chainsFixture });
      if (url.pathname === "/api/categories") return jsonResponse({ categories: categoriesFixture });
      if (url.pathname === "/api/settings") return jsonResponse(settingsFixture);
      if (url.pathname === "/api/offers") {
        return jsonResponse({
          groups: singleGroup,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: 1,
            totalOffers: 1,
          },
        } satisfies OffersResponse);
      }
      return jsonResponse({ error: "Not found" }, 404);
    };

    render(<App fetchImpl={stubFetch} />);

    const searchInput = await screen.findByRole("searchbox", {
      name: "Søg i tilbud",
    });
    await user.type(searchInput, "Havredrik");

    const havreCard = (
      await screen.findByRole("heading", { name: "Økologisk Havredrik Barista" })
    ).closest("article")!;
    await user.click(havreCard);

    const dialog = await screen.findByRole("dialog", {
      name: /Økologisk Havredrik Barista/i,
    });
    await user.click(
      within(dialog).getByRole("button", { name: /flere handlinger/i }),
    );
    const menu = within(dialog).getByRole("menu");
    const mergeItem = within(menu).getByRole("menuitem", {
      name: "Sammensmelt",
    });
    expect(mergeItem).toBeInTheDocument();

    await user.click(mergeItem);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      /Sammensmelt "Økologisk Havredrik Barista" med…/i,
    );
    expect(screen.getByRole("searchbox", { name: "Søg i tilbud" })).toBeEnabled();
  });

  it("closes only the overflow menu on first Escape and closes ProductDetailSheet on second Escape", async () => {
    const user = userEvent.setup();
    const havreBest = makeOffer({
      id: "rema-havre",
      title: "Økologisk Havredrik Barista",
      totalPrice: 12,
      products: [{ id: "prod:havredrik", name: "Økologisk Havredrik Barista", brand: null }],
      categoryId: "kaffe-og-te",
      categoryName: "Kaffe & te",
    });

    const groups: ProductOfferGroupDto[] = [
      {
        productId: "prod:havredrik",
        productName: "Økologisk Havredrik Barista",
        brand: null,
        categoryId: "kaffe-og-te",
        categoryName: "Kaffe & te",
        categorySortOrder: 11,
        bestOffer: havreBest,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
    ];

    const stubFetch: typeof fetch = async (input) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");

      if (url.pathname === "/api/sync/status") return jsonResponse(syncStatusFixture);
      if (url.pathname === "/api/chains") return jsonResponse({ chains: chainsFixture });
      if (url.pathname === "/api/categories") return jsonResponse({ categories: categoriesFixture });
      if (url.pathname === "/api/settings") return jsonResponse(settingsFixture);
      if (url.pathname === "/api/offers") {
        return jsonResponse({
          groups,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: 1,
            totalOffers: 1,
          },
        } satisfies OffersResponse);
      }
      return jsonResponse({ error: "Not found" }, 404);
    };

    render(<App fetchImpl={stubFetch} />);

    const havreCard = (
      await screen.findByRole("heading", { name: "Økologisk Havredrik Barista" })
    ).closest("article")!;
    await user.click(havreCard);

    const dialog = await screen.findByRole("dialog", {
      name: /Økologisk Havredrik Barista/i,
    });
    await user.click(
      within(dialog).getByRole("button", { name: /flere handlinger/i }),
    );
    expect(within(dialog).getByRole("menu")).toBeInTheDocument();

    // First Escape closes only the overflow menu, keeping the sheet open
    await user.keyboard("{Escape}");
    expect(within(dialog).queryByRole("menu")).toBeNull();
    expect(
      screen.getByRole("dialog", { name: /Økologisk Havredrik Barista/i }),
    ).toBeInTheDocument();

    // Second Escape closes the sheet
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders a stable Alle tilbud list, switches focused Offer details and badges on row click without reordering, preserves per-row add with mergedOfferIds, and preselects focused offerId in Ret match", async () => {
    const user = userEvent.setup();
    const addedOfferIds: string[] = [];

    const lurpakBest = makeOffer({
      id: "rema-lurpak-200",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      chainColor: "#014693",
      title: "LURPAK 200G UGEAVIS",
      description: "Klassisk Lurpak smør 200 g",
      imageUrl: "https://example.com/lurpak-200.jpg",
      totalPrice: 12,
      products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: null }],
      unitPriceMin: 60,
      unitPriceMax: 60,
      packSizeDisplay: "200 g",
      minBuyQuantity: 1,
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      isNonFood: false,
      isUpcoming: false,
      priceVerdict: goodVerdict,
      nextWeekWarning: null,
    });

    const lurpakAltSameChain = makeOffer({
      id: "rema-lurpak-250",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      chainColor: "#014693",
      title: "LURPAK STOR PAKKE 250G",
      description: "Ekstra stor pakke i weekendavis",
      imageUrl: "https://example.com/lurpak-250.jpg",
      totalPrice: 16.25,
      products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: null }],
      unitPriceMin: 65,
      unitPriceMax: 65,
      packSizeDisplay: "250 g",
      minBuyQuantity: 2,
      validFrom: "2026-12-03T00:00:00.000Z",
      validTo: "2026-12-06T22:59:59.000Z",
      isNonFood: true,
      isUpcoming: true,
      priceVerdict: highVerdict,
      nextWeekWarning: productWarning,
    });

    const lurpakAltNetto = makeOffer({
      id: "netto-lurpak-200",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      title: "LURPAK NETTO",
      description: "Netto tilbud",
      imageUrl: "https://example.com/lurpak-netto.jpg",
      totalPrice: 14,
      products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: null }],
      unitPriceMin: 70,
      unitPriceMax: 70,
      packSizeDisplay: "200 g",
      mergedOfferIds: ["netto-lurpak-dup"],
    });

    const groups: ProductOfferGroupDto[] = [
      {
        productId: "prod:lurpak-smoer",
        productName: "Lurpak Smør",
        brand: "Lurpak",
        categoryId: "smoer-og-blandingsprodukter",
        categoryName: "Smør & blandingsprodukter",
        categorySortOrder: 7,
        bestOffer: lurpakBest,
        alternativeOffers: [lurpakAltSameChain, lurpakAltNetto],
        offerCount: 3,
        chainCount: 2,
        priceVerdict: goodVerdict,
        nextWeekWarning: null,
      },
    ];

    let shoppingEntries: ShoppingListEntryDto[] = [
      {
        id: 10,
        kind: "offer",
        label: "Lurpak Smør",
        quantity: 1,
        checked: false,
        selectedOfferId: "netto-lurpak-dup",
        productId: "prod:lurpak-smoer",
        productName: "Lurpak Smør",
        brand: "Lurpak",
        categoryId: "smoer-og-blandingsprodukter",
        categoryName: "Smør & blandingsprodukter",
        selectedOffer: lurpakAltNetto,
        nextWeekWarning: null,
        createdAt: "2026-11-30T10:00:00.000Z",
        updatedAt: "2026-11-30T10:00:00.000Z",
      },
    ];

    const stubFetch: typeof fetch = async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.pathname === "/api/sync/status") return jsonResponse(syncStatusFixture);
      if (url.pathname === "/api/chains") return jsonResponse({ chains: chainsFixture });
      if (url.pathname === "/api/categories") return jsonResponse({ categories: categoriesFixture });
      if (url.pathname === "/api/settings") return jsonResponse(settingsFixture);
      if (url.pathname === "/api/products") {
        return jsonResponse({
          products: [
            {
              id: "prod:lurpak-smoer",
              name: "Lurpak Smør",
              brand: "Lurpak",
              categoryId: "smoer-og-blandingsprodukter",
              categoryName: "Smør & blandingsprodukter",
              standardUnit: "kg",
            },
            {
              id: "prod:oatly",
              name: "Oatly iKaffe",
              brand: "Oatly",
              categoryId: "kaffe-og-te",
              categoryName: "Kaffe & te",
              standardUnit: "kg",
            },
          ],
        });
      }
      if (url.pathname === "/api/offers") {
        return jsonResponse({
          groups,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: 1,
            totalOffers: 3,
          },
        } satisfies OffersResponse);
      }
      if (url.pathname === "/api/shopping-list" && method === "GET") {
        return jsonResponse({
          entries: shoppingEntries,
          summary: {
            totalEntries: shoppingEntries.length,
            uncheckedEntries: shoppingEntries.length,
            checkedEntries: 0,
            offerEntries: shoppingEntries.length,
            freeTextEntries: 0,
            warningCount: 0,
          },
        } satisfies ShoppingListResponse);
      }
      if (url.pathname === "/api/shopping-list" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          selectedOfferId: string;
        };
        addedOfferIds.push(body.selectedOfferId);
        const created: ShoppingListEntryDto = {
          id: 11 + addedOfferIds.length,
          kind: "offer",
          label: "Lurpak Smør",
          quantity: 1,
          checked: false,
          selectedOfferId: body.selectedOfferId,
          productId: "prod:lurpak-smoer",
          productName: "Lurpak Smør",
          brand: "Lurpak",
          categoryId: "smoer-og-blandingsprodukter",
          categoryName: "Smør & blandingsprodukter",
          selectedOffer: lurpakAltSameChain,
          nextWeekWarning: null,
          createdAt: "2026-11-30T10:05:00.000Z",
          updatedAt: "2026-11-30T10:05:00.000Z",
        };
        shoppingEntries = [...shoppingEntries, created];
        return jsonResponse(created, 201);
      }
      return jsonResponse({ error: "Not found" }, 404);
    };

    render(<App fetchImpl={stubFetch} />);

    const lurpakCard = (
      await screen.findByRole("heading", { name: "Lurpak Smør" })
    ).closest("article")!;
    await user.click(lurpakCard);

    const dialog = await screen.findByRole("dialog", { name: /Lurpak Smør/i });

    // Top section starts focused on bestOffer (REMA 200 g)
    expect(within(dialog).getByText("LURPAK 200G UGEAVIS")).toBeInTheDocument();
    expect(within(dialog).getByText("Klassisk Lurpak smør 200 g")).toBeInTheDocument();
    expect(within(dialog).getByRole("img", { name: "LURPAK 200G UGEAVIS" })).toHaveAttribute(
      "src",
      "https://example.com/lurpak-200.jpg",
    );

    // Stable list below shows all 3 offers with Billigst marker and aria-pressed on focused row
    expect(within(dialog).getByRole("heading", { name: "Alle tilbud (3)" })).toBeInTheDocument();
    const offersList = within(dialog).getByRole("list");
    const listItems = within(offersList).getAllByRole("listitem");
    expect(listItems).toHaveLength(3);

    expect(within(listItems[0]!).getByText("Billigst")).toBeInTheDocument();
    expect(within(listItems[0]!).getByRole("button", { pressed: true })).toBeInTheDocument();
    expect(within(listItems[1]!).getByRole("button", { pressed: false })).toBeInTheDocument();
    expect(within(listItems[2]!).getByRole("button", { pressed: false })).toBeInTheDocument();

    // Netto row reflects quantity 1 from collapsed mergedOfferIds ("netto-lurpak-dup")
    expect(
      within(listItems[2]!).getByRole("button", { name: /på liste \(1\) · \+1/i }),
    ).toBeInTheDocument();

    // Clicking per-row add button on Netto adds netto-lurpak-200 WITHOUT changing focused top offer
    await user.click(
      within(listItems[2]!).getByRole("button", { name: /på liste \(1\) · \+1/i }),
    );
    await waitFor(() => {
      expect(addedOfferIds).toContain("netto-lurpak-200");
    });
    expect(within(dialog).getByText("LURPAK 200G UGEAVIS")).toBeInTheDocument();
    expect(within(listItems[0]!).getByRole("button", { pressed: true })).toBeInTheDocument();

    // Clicking row 2 (REMA 250g) switches focused top section without reordering list
    await user.click(within(listItems[1]!).getByRole("button", { pressed: false }));

    expect(within(dialog).getByText("LURPAK STOR PAKKE 250G")).toBeInTheDocument();
    expect(within(dialog).getByText("Ekstra stor pakke i weekendavis")).toBeInTheDocument();
    expect(within(dialog).getByRole("img", { name: "LURPAK STOR PAKKE 250G" })).toHaveAttribute(
      "src",
      "https://example.com/lurpak-250.jpg",
    );
    expect(within(dialog).getByText("Nonfood")).toBeInTheDocument();
    expect(within(dialog).getByText("Kommende")).toBeInTheDocument();
    const topOfferSection = dialog.querySelector<HTMLElement>(
      ".detail-sheet-best-offer",
    )!;
    expect(within(topOfferSection).getByText("REMA 1000")).toBeInTheDocument();
    expect(within(topOfferSection).getByText("250 g")).toBeInTheDocument();
    expect(within(topOfferSection).getByText("Min. 2 stk.")).toBeInTheDocument();
    expect(within(topOfferSection).getByText("3. dec. – 6. dec.")).toBeInTheDocument();
    expect(within(topOfferSection).getByText("16,25 kr.")).toBeInTheDocument();
    expect(within(topOfferSection).getByText("65,00 kr/kg")).toBeInTheDocument();
    expect(within(topOfferSection).getByText(/Over median/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/Samme vare kommer billigere:/i)).toBeInTheDocument();

    const updatedItems = within(within(dialog).getByRole("list")).getAllByRole("listitem");
    expect(updatedItems.map((li) => li.textContent)).toHaveLength(3);
    expect(within(updatedItems[0]!).getByRole("button", { pressed: false })).toBeInTheDocument();
    expect(within(updatedItems[1]!).getByRole("button", { pressed: true })).toBeInTheDocument();

    // Primary button adds the currently focused offer (rema-lurpak-250)
    await user.click(
      within(dialog).getByRole("button", { name: /^tilføj til indkøbsliste$/i }),
    );
    await waitFor(() => {
      expect(addedOfferIds).toContain("rema-lurpak-250");
    });

    // Opening Ret match preselects the currently focused offerId (rema-lurpak-250)
    await user.click(within(dialog).getByRole("button", { name: /flere handlinger/i }));
    await user.click(within(dialog).getByRole("menuitem", { name: "Ret match" }));

    const moveSelect = await within(dialog).findByLabelText("Tilbud der flyttes");
    expect(moveSelect).toHaveValue("rema-lurpak-250");
  });

  it("shows each alternative's own Unit Price and pack size, also in a Product's list of Alternative Offers (#147)", async () => {
    const user = userEvent.setup();
    const dairy = {
      categoryId: "ost",
      categoryName: "Ost",
      standardUnit: "l",
    } as const;
    const alternativeOffer = makeOffer({
      ...dairy,
      id: "rema-mejeri",
      title: "Karolines Køkken piskefløde eller Arla sødmælk",
      totalPrice: 10,
      unitPriceMin: 10,
      unitPriceMax: 20,
      packSizeDisplay: "0,5–1 l",
      products: [
        {
          id: "prod:arla-soedmaelk",
          name: "Arla sødmælk",
          brand: "Arla",
          unitPriceMin: 10,
          unitPriceMax: 10,
          packSizeDisplay: "1 l",
        },
        // Without values of its own: the Offer's apply.
        { id: "prod:floede", name: "Karolines Køkken piskefløde", brand: null },
      ],
    });
    const milkOffer = makeOffer({
      ...dairy,
      id: "netto-maelk",
      chainId: "netto",
      chainName: "Netto",
      title: "Arla sødmælk",
      totalPrice: 12,
      unitPriceMin: 12,
      unitPriceMax: 12,
      packSizeDisplay: "1 l",
      products: [{ id: "prod:arla-soedmaelk", name: "Arla sødmælk", brand: "Arla" }],
    });
    const groupOf = (offer: OfferDto, productId: string): ProductOfferGroupDto => ({
      productId,
      productName: offer.title,
      brand: null,
      categoryId: "ost",
      categoryName: "Ost",
      categorySortOrder: 8,
      bestOffer: offer,
      alternativeOffers: [],
      offerCount: 1,
      chainCount: 1,
    });
    const groups = [
      groupOf(alternativeOffer, "offer:rema-mejeri"),
      groupOf(milkOffer, "prod:arla-soedmaelk"),
    ];
    const responses: Record<string, unknown> = {
      "/api/sync/status": syncStatusFixture,
      "/api/chains": { chains: chainsFixture },
      "/api/categories": { categories: categoriesFixture },
      "/api/settings": settingsFixture,
      "/api/offers": {
        groups,
        meta: { window: "current", sort: "category", totalGroups: 2, totalOffers: 2 },
      } satisfies OffersResponse,
    };
    render(
      <App
        fetchImpl={async (input) => {
          const { pathname } = new URL(String(input), "http://localhost");
          return pathname in responses
            ? jsonResponse(responses[pathname])
            : jsonResponse({ error: "Not found" }, 404);
        }}
      />,
    );

    await user.click(
      await screen.findByRole("button", { name: alternativeOffer.title }),
    );
    let dialog = await screen.findByRole("dialog");
    const milk = within(dialog).getByRole("region", { name: "Arla sødmælk" });
    expect(within(milk).getByText("10,00 kr/l")).toBeInTheDocument();
    expect(within(milk).getByText("1 l")).toBeInTheDocument();
    const cream = within(dialog).getByRole("region", {
      name: "Karolines Køkken piskefløde",
    });
    expect(within(cream).getByText("10,00–20,00 kr/l")).toBeInTheDocument();
    expect(within(cream).getByText("0,5–1 l")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Arla sødmælk" }));
    dialog = await screen.findByRole("dialog");
    const shared = within(dialog).getByRole("region", {
      name: /Også på tilbud som alternativ/,
    });
    expect(within(shared).getByText("10,00 kr/l")).toBeInTheDocument();
    expect(within(shared).getByText("1 l")).toBeInTheDocument();
  });
});

describe("Offer Variants in ProductDetailSheet (#185)", () => {
  function renderOffers(groups: ProductOfferGroupDto[]) {
    const responses: Record<string, unknown> = {
      "/api/sync/status": syncStatusFixture,
      "/api/chains": { chains: chainsFixture },
      "/api/categories": { categories: categoriesFixture },
      "/api/settings": settingsFixture,
      "/api/offers": {
        groups,
        meta: {
          window: "current",
          sort: "category",
          totalGroups: groups.length,
          totalOffers: groups.reduce((acc, g) => acc + g.offerCount, 0),
        },
      } satisfies OffersResponse,
    };
    return render(
      <App
        fetchImpl={async (input) => {
          const { pathname } = new URL(String(input), "http://localhost");
          return pathname in responses
            ? jsonResponse(responses[pathname])
            : jsonResponse({ error: "Not found" }, 404);
        }}
      />,
    );
  }

  it("renders Varianter (N) directly below the primary Offer box as a non-interactive text list without image boxes", async () => {
    const user = userEvent.setup();
    const bestOffer = makeOffer({
      id: "rema-bologna-is",
      title: "REMA 1000 Bologna Italiensk is",
      totalPrice: 30,
      unitPriceMin: 40,
      unitPriceMax: 40,
      standardUnit: "l",
      packSizeDisplay: "750 ml",
      products: [
        {
          id: "prod:rema-bologna-is",
          name: "REMA 1000 Bologna Italiensk is",
          brand: "REMA 1000",
        },
      ],
      nextWeekWarning: productWarning,
      variants: [
        { name: "CARAMELLO IS", size: 750, unit: "milliliter", imageUrl: null },
        { name: "Pistacie is", size: 0.75, unit: "liter", imageUrl: null },
      ],
    });
    const altOffer = makeOffer({
      id: "netto-bologna-is",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      title: "REMA 1000 Bologna Italiensk is",
      totalPrice: 35,
      unitPriceMin: 46.67,
      unitPriceMax: 46.67,
      standardUnit: "l",
      packSizeDisplay: "750 ml",
      products: [
        {
          id: "prod:rema-bologna-is",
          name: "REMA 1000 Bologna Italiensk is",
          brand: "REMA 1000",
        },
      ],
      variants: [],
    });

    renderOffers([
      {
        productId: "prod:rema-bologna-is",
        productName: "REMA 1000 Bologna Italiensk is",
        brand: "REMA 1000",
        categoryId: "ost",
        categoryName: "Ost",
        categorySortOrder: 8,
        bestOffer,
        alternativeOffers: [altOffer],
        offerCount: 2,
        chainCount: 2,
        nextWeekWarning: productWarning,
      },
    ]);

    await user.click(
      await screen.findByRole("button", { name: "REMA 1000 Bologna Italiensk is" }),
    );
    const dialog = await screen.findByRole("dialog");

    const variantsHeading = within(dialog).getByRole("heading", {
      name: "Varianter (2)",
    });
    const variantsSection = variantsHeading.closest("section");
    expect(variantsSection).not.toBeNull();
    const bestOfferSection = dialog.querySelector(".detail-sheet-best-offer");
    const warningEl = dialog.querySelector(".next-week-warning");
    const alternativesSection = dialog.querySelector(".detail-sheet-alternatives");
    expect(bestOfferSection).not.toBeNull();
    expect(warningEl).not.toBeNull();
    expect(alternativesSection).not.toBeNull();

    // Variant A placement: best-offer < variants < warning < all offers
    expect(
      bestOfferSection!.compareDocumentPosition(variantsSection!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      variantsSection!.compareDocumentPosition(warningEl!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      variantsSection!.compareDocumentPosition(alternativesSection!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Text formatting & no empty image boxes or interactive controls
    expect(within(variantsSection!).getByText("Caramello is")).toBeInTheDocument();
    expect(within(variantsSection!).getByText("750 ml")).toBeInTheDocument();
    expect(within(variantsSection!).getByText("Pistacie is")).toBeInTheDocument();
    expect(within(variantsSection!).getByText("0,75 l")).toBeInTheDocument();
    expect(variantsSection!.querySelectorAll("img")).toHaveLength(0);
    expect(within(variantsSection!).queryAllByRole("button")).toHaveLength(0);
    expect(within(variantsSection!).queryAllByRole("link")).toHaveLength(0);
  });

  it("hides Varianter for Offers with 0 variants, 1 variant, or duplicates collapsing to 1", async () => {
    const user = userEvent.setup();
    const zeroOffer = makeOffer({
      id: "zero-offer",
      title: "Zero Variant Offer",
      products: [{ id: "prod:zero", name: "Zero Variant Offer", brand: null }],
      variants: [],
    });
    const oneOffer = makeOffer({
      id: "one-offer",
      title: "One Variant Offer",
      products: [{ id: "prod:one", name: "One Variant Offer", brand: null }],
      variants: [{ name: "Lurpak Smør", size: 200, unit: "gram", imageUrl: null }],
    });
    const dupOffer = makeOffer({
      id: "dup-offer",
      title: "Duplicate Variant Offer",
      products: [{ id: "prod:dup", name: "Duplicate Variant Offer", brand: null }],
      variants: [
        { name: "CARAMELLO IS", size: 750, unit: "milliliter", imageUrl: null },
        { name: "  caramello is ", size: 750, unit: "milliliter", imageUrl: null },
      ],
    });
    const groupOf = (offer: OfferDto, productId: string): ProductOfferGroupDto => ({
      productId,
      productName: offer.title,
      brand: null,
      categoryId: "ost",
      categoryName: "Ost",
      categorySortOrder: 8,
      bestOffer: offer,
      alternativeOffers: [],
      offerCount: 1,
      chainCount: 1,
    });

    renderOffers([
      groupOf(zeroOffer, "prod:zero"),
      groupOf(oneOffer, "prod:one"),
      groupOf(dupOffer, "prod:dup"),
    ]);

    for (const title of [
      "Zero Variant Offer",
      "One Variant Offer",
      "Duplicate Variant Offer",
    ]) {
      await user.click(await screen.findByRole("button", { name: title }));
      const dialog = await screen.findByRole("dialog");
      expect(
        within(dialog).queryByRole("heading", { name: /^Varianter/ }),
      ).not.toBeInTheDocument();
      await user.keyboard("{Escape}");
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
    }
  });

  it("deduplicates exact duplicates, keeps distinct size/unit/imageUrl items, and formats ALL CAPS and Danish units", async () => {
    const user = userEvent.setup();
    const offer = makeOffer({
      id: "format-offer",
      title: "Blandet pakke",
      products: [{ id: "prod:format", name: "Blandet pakke", brand: null }],
      variants: [
        { name: "SØDMÆLK 3,5%", size: 1, unit: "liter", imageUrl: null },
        { name: "  sødmælk 3,5%  ", size: 1, unit: "liter", imageUrl: null },
        { name: "SØDMÆLK 3,5%", size: 0.5, unit: "liter", imageUrl: null },
        { name: "Arla Letmælk", size: 420, unit: "gram", imageUrl: null },
        { name: "MAGNUM", size: 6, unit: "piece", imageUrl: "https://example.test/a.webp" },
        { name: "MAGNUM", size: 6, unit: "piece", imageUrl: "https://example.test/b.webp" },
        { name: "Kaffe uden størrelse", size: null, unit: null, imageUrl: null },
      ],
    });

    renderOffers([
      {
        productId: "prod:format",
        productName: "Blandet pakke",
        brand: null,
        categoryId: "ost",
        categoryName: "Ost",
        categorySortOrder: 8,
        bestOffer: offer,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
    ]);

    await user.click(await screen.findByRole("button", { name: "Blandet pakke" }));
    const dialog = await screen.findByRole("dialog");

    // 7 raw rows minus 1 exact duplicate = 6 unique variants
    const heading = within(dialog).getByRole("heading", { name: "Varianter (6)" });
    const section = heading.closest("section")!;
    const strip = section.querySelector(".detail-variants-strip");
    expect(strip).not.toBeNull();
    const cards = Array.from(strip!.querySelectorAll(".detail-variant-card"));
    expect(cards).toHaveLength(6);

    // Variants with images come first (preserving relative order), followed by imageless ones
    expect(cards[0]).toHaveTextContent("Magnum6 stk.");
    expect(cards[0]?.querySelector("img")).toHaveAttribute(
      "src",
      "https://example.test/a.webp",
    );
    expect(cards[1]).toHaveTextContent("Magnum6 stk.");
    expect(cards[1]?.querySelector("img")).toHaveAttribute(
      "src",
      "https://example.test/b.webp",
    );
    expect(cards[2]).toHaveTextContent("Sødmælk 3,5%1 l");
    expect(cards[2]?.querySelector("img")).toBeNull();
    expect(cards[2]?.querySelector(".detail-variant-placeholder")).not.toBeNull();
    expect(cards[3]).toHaveTextContent("Sødmælk 3,5%0,5 l");
    expect(cards[3]?.querySelector(".detail-variant-placeholder")).not.toBeNull();
    expect(cards[4]).toHaveTextContent("Arla Letmælk420 g");
    expect(cards[4]?.querySelector(".detail-variant-placeholder")).not.toBeNull();
    expect(cards[5]).toHaveTextContent("Kaffe uden størrelse");
    expect(cards[5]?.querySelector(".detail-variant-placeholder")).not.toBeNull();
    expect(section.querySelector(".detail-variants-text-list")).toBeNull();
  });

  it("places Varianter (N) above Gælder for on an Alternative Offer", async () => {
    const user = userEvent.setup();
    const altOffer = makeOffer({
      id: "rema-alt",
      title: "Coca-Cola eller Fanta",
      products: [
        { id: "prod:coca-cola", name: "Coca-Cola", brand: "Coca-Cola" },
        { id: "prod:fanta", name: "Fanta", brand: "Fanta" },
      ],
      nextWeekWarning: productWarning,
      variants: [
        { name: "COCA-COLA REGULAR", size: 1.5, unit: "liter", imageUrl: null },
        { name: "Fanta Orange", size: 1.5, unit: "liter", imageUrl: null },
      ],
    });

    renderOffers([
      {
        productId: "offer:rema-alt",
        productName: "Coca-Cola eller Fanta",
        brand: null,
        categoryId: "ost",
        categoryName: "Ost",
        categorySortOrder: 8,
        bestOffer: altOffer,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
    ]);

    await user.click(
      await screen.findByRole("button", { name: "Coca-Cola eller Fanta" }),
    );
    const dialog = await screen.findByRole("dialog");

    const bestOfferSection = dialog.querySelector(".detail-sheet-best-offer")!;
    const variantsSection = within(dialog)
      .getByRole("heading", { name: "Varianter (2)" })
      .closest("section")!;
    const offerProductsSection = dialog.querySelector(".detail-sheet-offer-products")!;
    const warningEl = dialog.querySelector(".next-week-warning")!;

    expect(
      bestOfferSection.compareDocumentPosition(variantsSection) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      variantsSection.compareDocumentPosition(offerProductsSection) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      offerProductsSection.compareDocumentPosition(warningEl) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("updates or hides Varianter (N) when switching focused Offer under Alle tilbud and ignores variant taps", async () => {
    const user = userEvent.setup();
    const shoppingListRequests: string[] = [];
    const offerA = makeOffer({
      id: "rema-is",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      title: "Italiensk is",
      totalPrice: 25,
      products: [{ id: "prod:is", name: "Italiensk is", brand: null }],
      variants: [
        { name: "VANILJE", size: 750, unit: "milliliter", imageUrl: null },
        { name: "CHOKOLADE", size: 750, unit: "milliliter", imageUrl: null },
      ],
    });
    const offerB = makeOffer({
      id: "netto-is",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      title: "Italiensk is",
      totalPrice: 29,
      products: [{ id: "prod:is", name: "Italiensk is", brand: null }],
      variants: [
        { name: "Jordbær", size: 500, unit: "milliliter", imageUrl: null },
        { name: "Stracciatella", size: 500, unit: "milliliter", imageUrl: null },
        { name: "Lemon", size: 500, unit: "milliliter", imageUrl: null },
      ],
    });
    const offerC = makeOffer({
      id: "lidl-is",
      chainId: "rema-1000",
      chainName: "Lidl",
      title: "Italiensk is",
      totalPrice: 32,
      products: [{ id: "prod:is", name: "Italiensk is", brand: null }],
      variants: [{ name: "Solo", size: 500, unit: "milliliter", imageUrl: null }],
    });

    const responses: Record<string, unknown> = {
      "/api/sync/status": syncStatusFixture,
      "/api/chains": { chains: chainsFixture },
      "/api/categories": { categories: categoriesFixture },
      "/api/settings": settingsFixture,
      "/api/offers": {
        groups: [
          {
            productId: "prod:is",
            productName: "Italiensk is",
            brand: null,
            categoryId: "ost",
            categoryName: "Ost",
            categorySortOrder: 8,
            bestOffer: offerA,
            alternativeOffers: [offerB, offerC],
            offerCount: 3,
            chainCount: 3,
          },
        ],
        meta: { window: "current", sort: "category", totalGroups: 1, totalOffers: 3 },
      } satisfies OffersResponse,
    };

    render(
      <App
        fetchImpl={async (input, init) => {
          const { pathname } = new URL(String(input), "http://localhost");
          if (pathname === "/api/shopping-list" && init?.method === "POST") {
            shoppingListRequests.push(pathname);
            return jsonResponse({}, 201);
          }
          return pathname in responses
            ? jsonResponse(responses[pathname])
            : jsonResponse({ error: "Not found" }, 404);
        }}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Italiensk is" }));
    const dialog = await screen.findByRole("dialog");

    // Starts with offerA (2 variants)
    expect(
      within(dialog).getByRole("heading", { name: "Varianter (2)" }),
    ).toBeInTheDocument();
    // Clicking a variant chip opens no modal and does not add to shopping list
    await user.click(within(dialog).getByText("Vanilje"));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(shoppingListRequests).toHaveLength(0);

    // Switch to offerB (3 variants)
    const nettoRow = within(dialog).getByRole("button", { name: /Netto.*29 kr\./ });
    await user.click(nettoRow);
    expect(
      within(dialog).getByRole("heading", { name: "Varianter (3)" }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Stracciatella")).toBeInTheDocument();

    // Switch to offerC (1 variant -> hidden)
    const lidlRow = within(dialog).getByRole("button", { name: /Lidl.*32 kr\./ });
    await user.click(lidlRow);
    expect(
      within(dialog).queryByRole("heading", { name: /^Varianter/ }),
    ).not.toBeInTheDocument();
  });

  it("falls back to neutral placeholder on individual image error, collapses to text list when all images fail, and resets when switching Offer (#186)", async () => {
    const user = userEvent.setup();
    const offerWithImages = makeOffer({
      id: "rema-bologna",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      title: "Bologna Italiensk is",
      totalPrice: 25,
      products: [{ id: "prod:bologna", name: "Bologna Italiensk is", brand: null }],
      variants: [
        { name: "Limone", size: null, unit: null, imageUrl: null },
        { name: "CARAMELLO", size: 750, unit: "milliliter", imageUrl: "https://example.test/caramello.webp" },
        { name: "CIOCCOLATO", size: 750, unit: "milliliter", imageUrl: "https://example.test/cioccolato.webp" },
      ],
    });
    const offerOther = makeOffer({
      id: "netto-bologna",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      title: "Bologna Italiensk is",
      totalPrice: 29,
      products: [{ id: "prod:bologna", name: "Bologna Italiensk is", brand: null }],
      variants: [
        { name: "VANILJE", size: 750, unit: "milliliter", imageUrl: "https://example.test/vanilje.webp" },
        { name: "PISTACCHIO", size: 750, unit: "milliliter", imageUrl: "https://example.test/pistacchio.webp" },
      ],
    });

    renderOffers([
      {
        productId: "prod:bologna",
        productName: "Bologna Italiensk is",
        brand: null,
        categoryId: "ost",
        categoryName: "Ost",
        categorySortOrder: 8,
        bestOffer: offerWithImages,
        alternativeOffers: [offerOther],
        offerCount: 2,
        chainCount: 2,
      },
    ]);

    await user.click(await screen.findByRole("button", { name: "Bologna Italiensk is" }));
    const dialog = await screen.findByRole("dialog");

    // Initially: images first (Caramello, Cioccolato), missing last (Limone)
    let section = within(dialog).getByRole("heading", { name: "Varianter (3)" }).closest("section")!;
    const firstCards = section.querySelectorAll(".detail-variant-card");
    expect(firstCards).toHaveLength(3);
    expect(firstCards[0]).toHaveTextContent("Caramello750 ml");
    expect(firstCards[1]).toHaveTextContent("Cioccolato750 ml");
    expect(firstCards[2]).toHaveTextContent("Limone");

    // First image fails -> strip stays, failed card shows neutral placeholder
    const caramelloImg = section.querySelector('img[alt="Caramello"]')!;
    fireEvent.error(caramelloImg);
    expect(section.querySelector(".detail-variants-strip")).not.toBeNull();
    expect(section.querySelector('img[alt="Caramello"]')).toBeNull();
    expect(section.querySelectorAll(".detail-variant-placeholder")).toHaveLength(2);
    expect(section.querySelector('img[alt="Cioccolato"]')).not.toBeNull();

    // Remaining image fails -> falls back to compact text list without empty image boxes
    const cioccolatoImg = section.querySelector('img[alt="Cioccolato"]')!;
    fireEvent.error(cioccolatoImg);
    expect(section.querySelector(".detail-variants-strip")).toBeNull();
    expect(section.querySelectorAll(".detail-variant-placeholder")).toHaveLength(0);
    expect(section.querySelectorAll("img")).toHaveLength(0);
    expect(within(section).getAllByRole("listitem")).toHaveLength(3);

    // Switch to offerOther -> fresh strip shown with its images
    await user.click(within(dialog).getByRole("button", { name: /Netto.*29 kr\./ }));
    section = within(dialog).getByRole("heading", { name: "Varianter (2)" }).closest("section")!;
    expect(section.querySelector(".detail-variants-strip")).not.toBeNull();
    expect(section.querySelectorAll("img")).toHaveLength(2);

    // Switch back to offerWithImages -> failed image state is reset!
    await user.click(within(dialog).getByRole("button", { name: /REMA 1000.*25 kr\./ }));
    section = within(dialog).getByRole("heading", { name: "Varianter (3)" }).closest("section")!;
    expect(section.querySelector(".detail-variants-strip")).not.toBeNull();
    expect(section.querySelectorAll("img")).toHaveLength(2);
    expect(section.querySelectorAll(".detail-variant-placeholder")).toHaveLength(1);
  });

  it("shows desktop scroll arrow buttons when the variant strip overflows and scrolls without opening modals or mutating shopping list (#186)", async () => {
    const user = userEvent.setup();
    const shoppingListRequests: string[] = [];
    const scrollByMock = vi.fn();

    // Mock layout dimensions so the strip reports horizontal overflow in jsdom.
    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("detail-variants-strip") ? 320 : 0;
      });
    const scrollWidthSpy = vi
      .spyOn(HTMLElement.prototype, "scrollWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("detail-variants-strip") ? 800 : 0;
      });

    try {
      const offer = makeOffer({
        id: "rema-pizza",
        title: "Modena Pizza",
        products: [{ id: "prod:pizza", name: "Modena Pizza", brand: null }],
        variants: [
          { name: "Bolognese", size: 440, unit: "gram", imageUrl: "https://example.test/1.webp" },
          { name: "Diavola", size: 430, unit: "gram", imageUrl: "https://example.test/2.webp" },
          { name: "Margherita", size: 420, unit: "gram", imageUrl: "https://example.test/3.webp" },
          { name: "Pepperoni", size: 400, unit: "gram", imageUrl: "https://example.test/4.webp" },
        ],
      });

      const responses: Record<string, unknown> = {
        "/api/sync/status": syncStatusFixture,
        "/api/chains": { chains: chainsFixture },
        "/api/categories": { categories: categoriesFixture },
        "/api/settings": settingsFixture,
        "/api/offers": {
          groups: [
            {
              productId: "prod:pizza",
              productName: "Modena Pizza",
              brand: null,
              categoryId: "ost",
              categoryName: "Ost",
              categorySortOrder: 8,
              bestOffer: offer,
              alternativeOffers: [],
              offerCount: 1,
              chainCount: 1,
            },
          ],
          meta: { window: "current", sort: "category", totalGroups: 1, totalOffers: 1 },
        } satisfies OffersResponse,
      };

      render(
        <App
          fetchImpl={async (input, init) => {
            const { pathname } = new URL(String(input), "http://localhost");
            if (pathname === "/api/shopping-list" && init?.method === "POST") {
              shoppingListRequests.push(pathname);
              return jsonResponse({}, 201);
            }
            return pathname in responses
              ? jsonResponse(responses[pathname])
              : jsonResponse({ error: "Not found" }, 404);
          }}
        />,
      );

      await user.click(await screen.findByRole("button", { name: "Modena Pizza" }));
      const dialog = await screen.findByRole("dialog");
      const section = within(dialog).getByRole("heading", { name: "Varianter (4)" }).closest("section")!;
      const strip = section.querySelector(".detail-variants-strip") as HTMLElement;
      strip.scrollBy = scrollByMock;

      const prevBtn = await within(section).findByRole("button", { name: "Forrige varianter" });
      const nextBtn = within(section).getByRole("button", { name: "Næste varianter" });
      expect(prevBtn).toBeDisabled();
      expect(nextBtn).toBeEnabled();

      // Clicking a variant card stays non-interactive
      await user.click(within(section).getByText("Bolognese"));
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      expect(shoppingListRequests).toHaveLength(0);

      // Clicking next arrow scrolls right without side effects
      await user.click(nextBtn);
      expect(scrollByMock).toHaveBeenCalledTimes(1);
      expect(scrollByMock.mock.calls[0]?.[0]).toMatchObject({
        left: expect.any(Number),
        behavior: "smooth",
      });
      expect(scrollByMock.mock.calls[0]?.[0].left).toBeGreaterThan(0);
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      expect(shoppingListRequests).toHaveLength(0);

      // Simulate scroll to end -> prev enabled, next disabled
      Object.defineProperty(strip, "scrollLeft", { value: 480, configurable: true });
      fireEvent.scroll(strip);
      expect(prevBtn).toBeEnabled();
      expect(nextBtn).toBeDisabled();
    } finally {
      clientWidthSpy.mockRestore();
      scrollWidthSpy.mockRestore();
    }
  });
});
