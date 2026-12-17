// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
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
  {
    id: "smoer-og-blandingsprodukter",
    name: "Smør & blandingsprodukter",
    sortOrder: 7,
  },
  { id: "kaffe-og-te", name: "Kaffe & te", sortOrder: 11 },
  { id: "morgenmad", name: "Morgenmad", sortOrder: 12 },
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
    offersCount: 3,
  })),
};

const settingsFixture: AppSettingsDto = {
  defaultChainIds: ["rema-1000", "netto", "lidl"],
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
    nextWeekWarning: null,
    ...overrides,
  };
}

const exactProductWarning: NextWeekWarningDto = {
  kind: "product",
  upcomingOfferId: "netto:w50:lurpak",
  upcomingTitle: "LURPAK Smør 250 g",
  upcomingProductId: "prod:lurpak-smoer",
  upcomingProductName: "Lurpak Smør",
  upcomingBrand: "Lurpak",
  upcomingChainId: "netto",
  upcomingChainName: "Netto",
  upcomingChainColor: "#E5B800",
  upcomingValidFrom: "2026-12-05T23:00:00.000Z", // 6. dec. Europe/Copenhagen
  upcomingValidTo: "2026-12-12T22:59:59.000Z",
  upcomingTotalPrice: 11,
  upcomingUnitPriceMin: 44,
  upcomingUnitPriceMax: 44,
  upcomingStandardUnit: "kg",
  upcomingPackSizeDisplay: "250 g",
  upcomingMinBuyQuantity: 1,
  savingsPerUnit: 16,
  savingsPercent: 26.7,
};

const softCategoryWarning: NextWeekWarningDto = {
  kind: "category",
  upcomingOfferId: "lidl:w49:gevalia",
  upcomingTitle: "Gevalia mellemristet kaffe",
  upcomingProductId: "prod:gevalia-kaffe",
  upcomingProductName: "Gevalia Mellemristet Kaffe",
  upcomingBrand: "Gevalia",
  upcomingChainId: "lidl",
  upcomingChainName: "Lidl",
  upcomingChainColor: "#0347A1",
  upcomingValidFrom: "2026-12-02T23:00:00.000Z", // 3. dec. Europe/Copenhagen
  upcomingValidTo: "2026-12-05T22:59:59.000Z",
  upcomingTotalPrice: 30,
  upcomingUnitPriceMin: 75,
  upcomingUnitPriceMax: 75,
  upcomingStandardUnit: "kg",
  upcomingPackSizeDisplay: "400 g",
  upcomingMinBuyQuantity: 1,
  savingsPerUnit: 25,
  savingsPercent: 25,
};

const lurpakOffer = makeOffer({
  id: "rema:w49:lurpak",
  chainId: "rema-1000",
  chainName: "REMA 1000",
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
  nextWeekWarning: exactProductWarning,
});

const merrildOffer = makeOffer({
  id: "rema:w49:merrild",
  chainId: "rema-1000",
  chainName: "REMA 1000",
  title: "Merrild Mellemristet Kaffe",
  totalPrice: 40,
  products: [{ id: "prod:merrild-kaffe", name: "Merrild Mellemristet Kaffe", brand: null }],
  brand: "Merrild",
  categoryId: "kaffe-og-te",
  categoryName: "Kaffe & te",
  unitPriceMin: 100,
  unitPriceMax: 100,
  standardUnit: "kg",
  packSizeDisplay: "400 g",
  nextWeekWarning: softCategoryWarning,
});

const oatsOffer = makeOffer({
  id: "rema:w49:oats",
  chainId: "rema-1000",
  chainName: "REMA 1000",
  title: "OTA Solgryn Havregryn",
  totalPrice: 15,
  products: [{ id: "prod:ota-solgryn", name: "OTA Solgryn Havregryn", brand: null }],
  brand: "OTA Solgryn",
  categoryId: "morgenmad",
  categoryName: "Morgenmad",
  unitPriceMin: 15,
  unitPriceMax: 15,
  standardUnit: "kg",
  packSizeDisplay: "1000 g",
  nextWeekWarning: null,
});

const groupsFixture: ProductOfferGroupDto[] = [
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
    nextWeekWarning: exactProductWarning,
  },
  {
    productId: "prod:merrild-kaffe",
    productName: "Merrild Mellemristet Kaffe",
    brand: "Merrild",
    categoryId: "kaffe-og-te",
    categoryName: "Kaffe & te",
    categorySortOrder: 11,
    bestOffer: merrildOffer,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
    nextWeekWarning: softCategoryWarning,
  },
  {
    productId: "prod:ota-solgryn",
    productName: "OTA Solgryn Havregryn",
    brand: "OTA Solgryn",
    categoryId: "morgenmad",
    categoryName: "Morgenmad",
    categorySortOrder: 12,
    bestOffer: oatsOffer,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
    nextWeekWarning: null,
  },
];

function createStubFetch(): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");

    if (url.pathname === "/api/chains") {
      return new Response(JSON.stringify({ chains: chainsFixture }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.pathname === "/api/categories") {
      return new Response(JSON.stringify({ categories: categoriesFixture }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.pathname === "/api/settings") {
      return new Response(JSON.stringify(settingsFixture), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.pathname === "/api/sync/status") {
      return new Response(JSON.stringify(syncStatusFixture), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.pathname === "/api/offers") {
      const response: OffersResponse = {
        groups: groupsFixture,
        meta: {
          window: "current",
          sort: "category",
          totalGroups: groupsFixture.length,
          totalOffers: 3,
        },
      };
      return new Response(JSON.stringify(response), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Not found" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
}

describe("NemTilbud Ticket #5 Next-Week Warnings UI", () => {
  it("distinguishes strong exact-Product Next-Week Warnings from softer Category hints and reveals upcoming Chain, start date, and Unit Price on inspection", async () => {
    const user = userEvent.setup();
    render(<App fetchImpl={createStubFetch()} />);

    const lurpakHeading = await screen.findByRole("heading", {
      name: "Lurpak Smør",
    });
    const lurpakCard = lurpakHeading.closest("article");
    expect(lurpakCard).not.toBeNull();

    const merrildHeading = screen.getByRole("heading", {
      name: "Merrild Mellemristet Kaffe",
    });
    const merrildCard = merrildHeading.closest("article");
    expect(merrildCard).not.toBeNull();

    const oatsHeading = screen.getByRole("heading", {
      name: "OTA Solgryn Havregryn",
    });
    const oatsCard = oatsHeading.closest("article");
    expect(oatsCard).not.toBeNull();

    // 1. Exact-Product warning signal appears on default card; full details open in ProductDetailSheet
    expect(
      within(lurpakCard!).getByText("Vent · billigere snart"),
    ).toBeInTheDocument();
    await user.click(lurpakCard!);
    const lurpakDialog = await screen.findByRole("dialog", {
      name: /Lurpak Smør/i,
    });
    const productWarningBtn = within(lurpakDialog).getByRole("button", {
      name: /vent.*billigere/i,
    });
    expect(productWarningBtn).toHaveAttribute("data-warning-kind", "product");
    expect(productWarningBtn).toHaveAttribute("aria-expanded", "true");
    expect(within(lurpakDialog).getByText("Netto")).toBeInTheDocument();
    expect(
      within(lurpakDialog).getByText(/fra 6\. dec\./i),
    ).toBeInTheDocument();
    expect(
      within(lurpakDialog).getByText(/44,00 kr\/kg/i),
    ).toBeInTheDocument();
    await user.click(within(lurpakDialog).getByRole("button", { name: "Luk" }));

    // 2. Category hint is hidden from default card and expanded inside ProductDetailSheet
    expect(within(merrildCard!).queryByText(/billigere/i)).toBeNull();
    await user.click(merrildCard!);
    const merrildDialog = await screen.findByRole("dialog", {
      name: /Merrild Mellemristet Kaffe/i,
    });
    const categoryWarningBtn = within(merrildDialog).getByRole("button", {
      name: /billigere i kategorien/i,
    });
    expect(categoryWarningBtn).toHaveAttribute("data-warning-kind", "category");
    expect(categoryWarningBtn).toHaveAttribute("aria-expanded", "true");
    expect(
      within(merrildDialog).getByText(/Gevalia Mellemristet Kaffe/i),
    ).toBeInTheDocument();
    expect(within(merrildDialog).getByText("Lidl")).toBeInTheDocument();
    expect(
      within(merrildDialog).getByText(/fra 3\. dec\./i),
    ).toBeInTheDocument();
    expect(
      within(merrildDialog).getByText(/75,00 kr\/kg/i),
    ).toBeInTheDocument();
    await user.click(within(merrildDialog).getByRole("button", { name: "Luk" }));

    // 3. Offer without Next-Week Warning renders no warning on card or in detail sheet
    expect(within(oatsCard!).queryByText(/billigere/i)).toBeNull();
    await user.click(oatsCard!);
    const oatsDialog = await screen.findByRole("dialog", {
      name: /OTA Solgryn Havregryn/i,
    });
    expect(
      within(oatsDialog).queryByRole("button", {
        name: /billigere/i,
      }),
    ).toBeNull();
  });
});
