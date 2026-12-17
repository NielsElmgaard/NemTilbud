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
  ProductPriceHistoryResponse,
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
  { id: "broed-og-bagvaerk", name: "Brød & bagværk", sortOrder: 2 },
  {
    id: "smoer-og-blandingsprodukter",
    name: "Smør & blandingsprodukter",
    sortOrder: 7,
  },
  { id: "kaffe-og-te", name: "Kaffe & te", sortOrder: 11 },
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
    offersCount: 5,
  })),
};

const defaultSettings: AppSettingsDto = {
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
    unitPriceMin: 50,
    unitPriceMax: 50,
    standardUnit: "kg",
    minBuyQuantity: 1,
    packSizeDisplay: "200 g",
    nonMemberPrice: null,
    memberRequirement: null,
    priceVerdict: null,
    ...overrides,
  };
}

const greatVerdict: PriceVerdictDto = {
  status: "great",
  standardUnit: "kg",
  currentUnitPrice: 50,
  medianUnitPrice: 65,
  minUnitPrice: 50,
  maxUnitPrice: 80,
  deltaAbsolute: -15,
  deltaPercent: -23.1,
  dataPointCount: 4,
  minimumDataPoints: 3,
};

const highVerdict: PriceVerdictDto = {
  status: "high",
  standardUnit: "kg",
  currentUnitPrice: 26,
  medianUnitPrice: 22,
  minUnitPrice: 18,
  maxUnitPrice: 26,
  deltaAbsolute: 4,
  deltaPercent: 18.2,
  dataPointCount: 3,
  minimumDataPoints: 3,
};

const neutralVerdict: PriceVerdictDto = {
  status: "insufficient_history",
  standardUnit: "kg",
  currentUnitPrice: 90,
  medianUnitPrice: null,
  minUnitPrice: null,
  maxUnitPrice: null,
  deltaAbsolute: null,
  deltaPercent: null,
  dataPointCount: 2,
  minimumDataPoints: 3,
};

const lurpakOffer = makeOffer({
  id: "rema-lurpak",
  chainId: "rema-1000",
  chainName: "REMA 1000",
  chainColor: "#014693",
  title: "Lurpak Smør",
  totalPrice: 10,
  products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: null }],
  brand: "Lurpak",
  categoryId: "smoer-og-blandingsprodukter",
  categoryName: "Smør & blandingsprodukter",
  unitPriceMin: 50,
  unitPriceMax: 50,
  standardUnit: "kg",
  packSizeDisplay: "200 g",
  priceVerdict: greatVerdict,
});

const kohbergOffer = makeOffer({
  id: "netto-kohberg",
  chainId: "netto",
  chainName: "Netto",
  chainColor: "#E5B800",
  title: "Kohberg Rugbrød",
  totalPrice: 13,
  products: [{ id: "prod:kohberg-rugbroed", name: "Kohberg Rugbrød", brand: null }],
  brand: "Kohberg",
  categoryId: "broed-og-bagvaerk",
  categoryName: "Brød & bagværk",
  unitPriceMin: 26,
  unitPriceMax: 26,
  standardUnit: "kg",
  packSizeDisplay: "500 g",
  priceVerdict: highVerdict,
});

const merrildOffer = makeOffer({
  id: "lidl-merrild",
  chainId: "lidl",
  chainName: "Lidl",
  chainColor: "#0347A1",
  title: "Merrild Kaffe",
  totalPrice: 36,
  products: [{ id: "prod:merrild-kaffe", name: "Merrild Kaffe", brand: null }],
  brand: "Merrild",
  categoryId: "kaffe-og-te",
  categoryName: "Kaffe & te",
  unitPriceMin: 90,
  unitPriceMax: 90,
  standardUnit: "kg",
  packSizeDisplay: "400 g",
  priceVerdict: neutralVerdict,
});

const allGroups: ProductOfferGroupDto[] = [
  {
    productId: "prod:kohberg-rugbroed",
    productName: "Kohberg Rugbrød",
    brand: "Kohberg",
    categoryId: "broed-og-bagvaerk",
    categoryName: "Brød & bagværk",
    categorySortOrder: 2,
    bestOffer: kohbergOffer,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
    priceVerdict: highVerdict,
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
  },
  {
    productId: "prod:merrild-kaffe",
    productName: "Merrild Kaffe",
    brand: "Merrild",
    categoryId: "kaffe-og-te",
    categoryName: "Kaffe & te",
    categorySortOrder: 11,
    bestOffer: merrildOffer,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
    priceVerdict: neutralVerdict,
  },
];

export const lurpakHistoryFixture: ProductPriceHistoryResponse = {
  productId: "prod:lurpak-smoer",
  productName: "Lurpak Smør",
  brand: "Lurpak",
  categoryId: "smoer-og-blandingsprodukter",
  categoryName: "Smør & blandingsprodukter",
  summary: {
    standardUnit: "kg",
    medianUnitPrice: 65,
    minUnitPrice: 50,
    maxUnitPrice: 80,
    dataPointCount: 4,
    minimumDataPoints: 3,
    hasSufficientHistory: true,
    windowStart: "2025-11-30T10:00:00.000Z",
    windowEnd: "2026-11-30T10:00:00.000Z",
  },
  points: [
    {
      offerId: "o1",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      chainColor: "#014693",
      circularId: "c1",
      circularLabel: "Uge 7",
      title: "Lurpak Smør",
      totalPrice: 12,
      unitPrice: 60,
      unitPriceMin: 60,
      unitPriceMax: 60,
      standardUnit: "kg",
      packSizeDisplay: "200 g",
      minBuyQuantity: 1,
      validFrom: "2026-02-08T00:00:00.000Z",
      validTo: "2026-02-15T23:59:59.000Z",
      isUpcoming: false,
      isExpired: true,
      withinRolling12Months: true,
    },
    {
      offerId: "o2",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      circularId: "c2",
      circularLabel: "Uge 24",
      title: "Lurpak Smør 250 g",
      totalPrice: 20,
      unitPrice: 80,
      unitPriceMin: 80,
      unitPriceMax: 80,
      standardUnit: "kg",
      packSizeDisplay: "250 g",
      minBuyQuantity: 1,
      validFrom: "2026-06-08T00:00:00.000Z",
      validTo: "2026-06-15T23:59:59.000Z",
      isUpcoming: false,
      isExpired: true,
      withinRolling12Months: true,
    },
    {
      offerId: "o3",
      chainId: "lidl",
      chainName: "Lidl",
      chainColor: "#0347A1",
      circularId: "c3",
      circularLabel: "Uge 36",
      title: "Lurpak Smør",
      totalPrice: 14,
      unitPrice: 70,
      unitPriceMin: 70,
      unitPriceMax: 70,
      standardUnit: "kg",
      packSizeDisplay: "200 g",
      minBuyQuantity: 1,
      validFrom: "2026-09-06T00:00:00.000Z",
      validTo: "2026-09-13T23:59:59.000Z",
      isUpcoming: false,
      isExpired: true,
      withinRolling12Months: true,
    },
    {
      offerId: "o4",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      chainColor: "#014693",
      circularId: "c4",
      circularLabel: "Uge 49",
      title: "Lurpak Smør",
      totalPrice: 10,
      unitPrice: 50,
      unitPriceMin: 50,
      unitPriceMax: 50,
      standardUnit: "kg",
      packSizeDisplay: "200 g",
      minBuyQuantity: 1,
      validFrom: "2026-11-28T00:00:00.000Z",
      validTo: "2026-12-05T23:59:59.000Z",
      isUpcoming: false,
      isExpired: false,
      withinRolling12Months: true,
    },
  ],
};

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("NemTilbud Ticket #4 Price History & Price Verdict Danish UI seam", () => {
  it("renders Price Verdicts (delta vs median and neutral < 3 state), filters with 'Kun gode tilbud', and sorts by 'Bedste prisvurdering'", async () => {
    const user = userEvent.setup();
    const offerRequests: string[] = [];

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(defaultSettings);
      if (url.startsWith("/api/offers")) {
        offerRequests.push(url);
        const response: OffersResponse = {
          groups: allGroups,
          meta: {
            window: "current",
            sort: "category",
            goodOffersOnly: false,
            totalGroups: allGroups.length,
            totalOffers: allGroups.length,
          },
        };
        return jsonResponse(response);
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    // Default cards show only positive Price Verdict (-23,1%); Over median (+18,2%) and For få prisdata live inside ProductDetailSheet
    const lurpakCard = (await screen.findByText("Lurpak Smør")).closest("article")!;
    await waitFor(() => {
      expect(offerRequests).toHaveLength(1);
    });
    expect(within(lurpakCard).getByText("Skarpt tilbud")).toBeInTheDocument();
    expect(within(lurpakCard).getByText(/-23,1%/)).toBeInTheDocument();
    expect(screen.queryByText(/\+18,2%/)).not.toBeInTheDocument();
    expect(screen.queryByText(/For få prisdata/i)).not.toBeInTheDocument();

    // Inspect Kohberg Rugbrød and Merrild Kaffe detail sheets for full Price Verdicts
    await user.click(screen.getByText("Kohberg Rugbrød").closest("article")!);
    const kohbergDialog = await screen.findByRole("dialog", {
      name: /Kohberg Rugbrød/i,
    });
    expect(
      within(kohbergDialog).getByText(/\+18,2%.*median/i),
    ).toBeInTheDocument();
    await user.click(within(kohbergDialog).getByRole("button", { name: "Luk" }));

    await user.click(screen.getByText("Merrild Kaffe").closest("article")!);
    const merrildDialog = await screen.findByRole("dialog", {
      name: /Merrild Kaffe/i,
    });
    expect(
      within(merrildDialog).getByText(/For få prisdata/i),
    ).toBeInTheDocument();
    await user.click(within(merrildDialog).getByRole("button", { name: "Luk" }));

    // Open Filtre sheet to toggle "Kun gode tilbud", verify its explanatory tooltip, and test Escape behavior
    await user.click(screen.getByRole("button", { name: /^Filtre$/i }));
    const filterDialog = await screen.findByRole("dialog", { name: "Filtre" });

    const goodOffersToggle = within(filterDialog).getByLabelText("Kun gode tilbud");
    expect(goodOffersToggle).toHaveAccessibleDescription(
      /under 12 mdr\. median.*mindst 3 målinger/i,
    );

    const tooltipTrigger = within(filterDialog).getByRole("button", {
      name: "Hvad betyder Kun gode tilbud?",
    });
    const tooltip = within(filterDialog).getByRole("tooltip");
    expect(tooltip).toHaveTextContent(
      /under 12 mdr\. median.*mindst 3 målinger/i,
    );
    expect(tooltipTrigger).toHaveAttribute("aria-expanded", "false");

    // Clicking the info trigger opens the tooltip without toggling the checkbox
    await user.click(tooltipTrigger);
    expect(tooltipTrigger).toHaveAttribute("aria-expanded", "true");
    expect(goodOffersToggle).not.toBeChecked();

    // Pressing Escape dismisses only the tooltip while keeping the Filtre sheet open
    await user.keyboard("{Escape}");
    expect(tooltipTrigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("dialog", { name: "Filtre" })).toBeInTheDocument();

    await user.click(goodOffersToggle);
    await waitFor(() => {
      expect(
        within(filterDialog).getByRole("button", { name: "Vis 1 tilbud" }),
      ).toBeInTheDocument();
    });
    await user.click(
      within(filterDialog).getByRole("button", { name: "Vis 1 tilbud" }),
    );

    await waitFor(() => {
      expect(screen.queryByText("Kohberg Rugbrød")).not.toBeInTheDocument();
      expect(screen.queryByText("Merrild Kaffe")).not.toBeInTheDocument();
    });
    expect(screen.getByText("Lurpak Smør")).toBeInTheDocument();
    expect(offerRequests).toHaveLength(1);

    // Clear "Kun gode tilbud" via active chip and sort by "Bedste prisvurdering" inside Filtre sheet
    await user.click(
      screen.getByRole("button", { name: /Kun gode tilbud/i }),
    );
    await user.click(screen.getByRole("button", { name: /^Filtre$/i }));
    const reopenedFilterDialog = await screen.findByRole("dialog", {
      name: "Filtre",
    });
    await user.selectOptions(
      within(reopenedFilterDialog).getByLabelText("Sortér efter"),
      "price_verdict",
    );
    await user.click(
      within(reopenedFilterDialog).getByRole("button", { name: "Vis 3 tilbud" }),
    );

    await waitFor(() => {
      const headings = screen
        .getAllByRole("heading", { level: 3 })
        .map((el) => el.textContent);
      expect(headings).toEqual([
        "Lurpak Smør",
        "Kohberg Rugbrød",
        "Merrild Kaffe",
      ]);
    });
    expect(offerRequests).toHaveLength(1);
  });

  it("opens Product detail modal showing interactive SVG Price History chart, 12-month median/min/max callouts, and Chain/date point details", async () => {
    const user = userEvent.setup();
    const historyRequests: string[] = [];

    const merrildHistoryFixture: ProductPriceHistoryResponse = {
      productId: "prod:merrild-kaffe",
      productName: "Merrild Kaffe",
      brand: "Merrild",
      categoryId: "kaffe-og-te",
      categoryName: "Kaffe & te",
      summary: {
        standardUnit: "kg",
        medianUnitPrice: 90,
        minUnitPrice: 85,
        maxUnitPrice: 95,
        dataPointCount: 2,
        minimumDataPoints: 3,
        hasSufficientHistory: false,
        windowStart: "2025-11-30T10:00:00.000Z",
        windowEnd: "2026-11-30T10:00:00.000Z",
      },
      points: [
        {
          offerId: "m1",
          chainId: "lidl",
          chainName: "Lidl",
          chainColor: "#0347A1",
          circularId: "c1",
          circularLabel: "Uge 40",
          title: "Merrild Kaffe",
          totalPrice: 34,
          unitPrice: 85,
          unitPriceMin: 85,
          unitPriceMax: 85,
          standardUnit: "kg",
          packSizeDisplay: "400 g",
          minBuyQuantity: 1,
          validFrom: "2026-10-01T00:00:00.000Z",
          validTo: "2026-10-08T23:59:59.000Z",
          isUpcoming: false,
          isExpired: true,
          withinRolling12Months: true,
        },
        {
          offerId: "m2",
          chainId: "rema-1000",
          chainName: "REMA 1000",
          chainColor: "#014693",
          circularId: "c2",
          circularLabel: "Uge 49",
          title: "Merrild Kaffe",
          totalPrice: 38,
          unitPrice: 95,
          unitPriceMin: 95,
          unitPriceMax: 95,
          standardUnit: "kg",
          packSizeDisplay: "400 g",
          minBuyQuantity: 1,
          validFrom: "2026-11-28T00:00:00.000Z",
          validTo: "2026-12-05T23:59:59.000Z",
          isUpcoming: false,
          isExpired: false,
          withinRolling12Months: true,
        },
      ],
    };

    let resolveHistoryPromise: ((res: Response) => void) | null = null;

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(defaultSettings);
      if (url.startsWith("/api/offers")) {
        return jsonResponse({
          groups: allGroups,
          meta: {
            window: "current",
            sort: "category",
            goodOffersOnly: false,
            totalGroups: allGroups.length,
            totalOffers: allGroups.length,
          },
        } satisfies OffersResponse);
      }
      if (url.includes("/api/products/") && url.endsWith("/history")) {
        historyRequests.push(url);
        if (url.includes("lurpak")) {
          return new Promise<Response>((resolve) => {
            resolveHistoryPromise = resolve;
          });
        }
        if (url.includes("merrild")) {
          return jsonResponse(merrildHistoryFixture);
        }
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();

    // Open Product detail sheet on Tilbud tab -> zero history fetch until Prishistorik is selected
    await user.click(screen.getByText("Lurpak Smør").closest("article")!);
    const dialog = await screen.findByRole("dialog", {
      name: /Lurpak Smør/i,
    });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(historyRequests).toHaveLength(0);
    expect(
      within(dialog).getByRole("tab", { name: "Tilbud" }),
    ).toHaveAttribute("aria-selected", "true");

    // Select Prishistorik tab inside the same SheetModal
    await user.click(within(dialog).getByRole("tab", { name: "Prishistorik" }));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(historyRequests).toHaveLength(1);
    expect(
      await within(dialog).findByText("Henter prishistorik..."),
    ).toBeInTheDocument();

    resolveHistoryPromise!(jsonResponse(lurpakHistoryFixture));

    // 12-month median, lowest, and highest callouts rendered inside the same sheet
    expect(await within(dialog).findByText("12 mdr. median")).toBeInTheDocument();
    expect(within(dialog).getByText("65,00 kr/kg")).toBeInTheDocument();
    expect(within(dialog).getByText("Laveste (12 mdr.)")).toBeInTheDocument();
    expect(within(dialog).getAllByText("50,00 kr/kg").length).toBeGreaterThanOrEqual(1);
    expect(within(dialog).getByText("Højeste (12 mdr.)")).toBeInTheDocument();
    expect(within(dialog).getAllByText("80,00 kr/kg").length).toBeGreaterThanOrEqual(1);

    // Historical Offers list rendered inside the same sheet
    expect(
      within(dialog).getByRole("heading", { name: "Historiske tilbud (4)" }),
    ).toBeInTheDocument();

    // Interactive SVG chart with focusable/clickable points
    const nettoPoint = within(dialog).getByRole("button", {
      name: /Netto.*80,00 kr\/kg/i,
    });
    await user.hover(nettoPoint);
    // Tooltip / active point detail shows Chain, Unit Price, total price
    const tooltip = within(dialog).getByTestId("price-history-tooltip");
    expect(tooltip).toHaveTextContent("Netto");
    expect(tooltip).toHaveTextContent("80,00 kr/kg");
    expect(tooltip).toHaveTextContent("20 kr.");

    // Close sheet
    await user.click(within(dialog).getByRole("button", { name: "Luk" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Open detail sheet then Prishistorik tab for Merrild Kaffe (< 3 points) -> shows neutral insufficient-history notice
    await user.click(screen.getByText("Merrild Kaffe").closest("article")!);
    const merrildDialog = await screen.findByRole("dialog", {
      name: /Merrild Kaffe/i,
    });
    expect(historyRequests).toHaveLength(1);
    await user.click(
      within(merrildDialog).getByRole("tab", { name: "Prishistorik" }),
    );
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(
      await within(merrildDialog).findByText(/mindst 3.*målinger/i),
    ).toBeInTheDocument();
    expect(historyRequests).toHaveLength(2);

    // Close Merrild sheet and reopen Lurpak Smør -> defaults to Tilbud, then Prishistorik serves from cache without refetching
    await user.click(within(merrildDialog).getByRole("button", { name: "Luk" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByText("Lurpak Smør").closest("article")!);
    const reopenedLurpakDialog = await screen.findByRole("dialog", {
      name: /Lurpak Smør/i,
    });
    expect(
      within(reopenedLurpakDialog).getByRole("tab", { name: "Tilbud" }),
    ).toHaveAttribute("aria-selected", "true");
    await user.click(
      within(reopenedLurpakDialog).getByRole("tab", { name: "Prishistorik" }),
    );
    expect(
      within(reopenedLurpakDialog).getByText("65,00 kr/kg"),
    ).toBeInTheDocument();
    expect(historyRequests).toHaveLength(2);
  });

  it("displays an in-sheet error alert when Prishistorik fails to load while keeping Tilbud tab functional", async () => {
    const user = userEvent.setup();

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(defaultSettings);
      if (url.startsWith("/api/offers")) {
        return jsonResponse({
          groups: allGroups,
          meta: {
            window: "current",
            sort: "category",
            goodOffersOnly: false,
            totalGroups: allGroups.length,
            totalOffers: allGroups.length,
          },
        } satisfies OffersResponse);
      }
      if (url.includes("/api/products/") && url.endsWith("/history")) {
        return new Response(
          JSON.stringify({ error: "Prishistorik midlertidigt utilgængelig" }),
          { status: 500, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    await user.click(
      (await screen.findByText("Lurpak Smør")).closest("article")!,
    );
    const dialog = await screen.findByRole("dialog", { name: /Lurpak Smør/i });
    await user.click(within(dialog).getByRole("tab", { name: "Prishistorik" }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(/Prishistorik midlertidigt utilgængelig/i);

    await user.click(within(dialog).getByRole("tab", { name: "Tilbud" }));
    expect(
      within(dialog).getByRole("button", { name: /tilføj til indkøbsliste/i }),
    ).toBeInTheDocument();
  });

  it("renders accessible chart points and guards single-point and empty history edge cases without NaN values", async () => {
    const user = userEvent.setup();

    const singlePointHistory: ProductPriceHistoryResponse = {
      productId: "prod:kohberg-rugbroed",
      productName: "Kohberg Rugbrød",
      brand: "Kohberg",
      categoryId: "broed-og-bagvaerk",
      categoryName: "Brød & bagværk",
      summary: {
        standardUnit: "kg",
        medianUnitPrice: 26,
        minUnitPrice: 26,
        maxUnitPrice: 26,
        dataPointCount: 1,
        minimumDataPoints: 3,
        hasSufficientHistory: false,
        windowStart: "2025-11-30T10:00:00.000Z",
        windowEnd: "2026-11-30T10:00:00.000Z",
      },
      points: [
        {
          offerId: "k1",
          chainId: "netto",
          chainName: "Netto",
          chainColor: "#E5B800",
          circularId: "c1",
          circularLabel: "Uge 49",
          title: "Kohberg Rugbrød",
          totalPrice: 13,
          unitPrice: 26,
          unitPriceMin: 26,
          unitPriceMax: 26,
          standardUnit: "kg",
          packSizeDisplay: "500 g",
          minBuyQuantity: 1,
          validFrom: "2026-11-28T00:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          isUpcoming: false,
          isExpired: false,
          withinRolling12Months: true,
        },
      ],
    };

    const emptyHistory: ProductPriceHistoryResponse = {
      productId: "prod:merrild-kaffe",
      productName: "Merrild Kaffe",
      brand: "Merrild",
      categoryId: "kaffe-og-te",
      categoryName: "Kaffe & te",
      summary: {
        standardUnit: null,
        medianUnitPrice: null,
        minUnitPrice: null,
        maxUnitPrice: null,
        dataPointCount: 0,
        minimumDataPoints: 3,
        hasSufficientHistory: false,
        windowStart: "2025-11-30T10:00:00.000Z",
        windowEnd: "2026-11-30T10:00:00.000Z",
      },
      points: [],
    };

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(defaultSettings);
      if (url.startsWith("/api/offers")) {
        return jsonResponse({
          groups: allGroups,
          meta: {
            window: "current",
            sort: "category",
            goodOffersOnly: false,
            totalGroups: allGroups.length,
            totalOffers: allGroups.length,
          },
        } satisfies OffersResponse);
      }
      if (url.includes("lurpak") && url.endsWith("/history")) {
        return jsonResponse(lurpakHistoryFixture);
      }
      if (url.includes("kohberg") && url.endsWith("/history")) {
        return jsonResponse(singlePointHistory);
      }
      if (url.includes("merrild") && url.endsWith("/history")) {
        return jsonResponse(emptyHistory);
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    // 1. Multi-point chart exposes accessible graph and non-NaN point controls
    await user.click(
      (await screen.findByText("Lurpak Smør")).closest("article")!,
    );
    const lurpakDialog = await screen.findByRole("dialog", {
      name: /Lurpak Smør/i,
    });
    await user.click(
      within(lurpakDialog).getByRole("tab", { name: "Prishistorik" }),
    );
    const chartSvg = await within(lurpakDialog).findByRole("img", {
      name: /Prishistorik graf/i,
    });
    expect(chartSvg).toBeInTheDocument();
    const multiPointButtons = within(lurpakDialog).getAllByRole("button", {
      name: /kr\/kg/i,
    });
    expect(multiPointButtons).toHaveLength(4);
    for (const pointButton of multiPointButtons) {
      expect(pointButton).not.toHaveAccessibleName(/NaN/);
    }
    expect(
      within(lurpakDialog).getByTestId("price-history-tooltip"),
    ).not.toHaveTextContent("NaN");

    await user.click(within(lurpakDialog).getByRole("button", { name: "Luk" }));

    // 2. Single-point chart renders active point control and valid readout
    await user.click(screen.getByText("Kohberg Rugbrød").closest("article")!);
    const kohbergDialog = await screen.findByRole("dialog", {
      name: /Kohberg Rugbrød/i,
    });
    await user.click(
      within(kohbergDialog).getByRole("tab", { name: "Prishistorik" }),
    );
    const singleChartSvg = await within(kohbergDialog).findByRole("img", {
      name: /Prishistorik graf/i,
    });
    expect(singleChartSvg).toBeInTheDocument();
    const singlePointButton = within(kohbergDialog).getByRole("button", {
      name: /Netto.*26,00 kr\/kg/i,
    });
    expect(singlePointButton).toHaveAttribute("aria-pressed", "true");
    expect(singlePointButton).not.toHaveAccessibleName(/NaN/);
    expect(
      within(kohbergDialog).getByTestId("price-history-tooltip"),
    ).toHaveTextContent("26,00 kr/kg");
    await user.click(within(kohbergDialog).getByRole("button", { name: "Luk" }));

    // 3. Empty history renders Danish empty-state message cleanly
    await user.click(screen.getByText("Merrild Kaffe").closest("article")!);
    const merrildDialog = await screen.findByRole("dialog", {
      name: /Merrild Kaffe/i,
    });
    await user.click(
      within(merrildDialog).getByRole("tab", { name: "Prishistorik" }),
    );
    expect(
      await within(merrildDialog).findByText(
        "Ingen gyldige enhedspriser registreret for dette produkt endnu.",
      ),
    ).toBeInTheDocument();
  });

  it("provides wide touch-friendly hit bands for every historical point and updates readout via click and keyboard Enter/Space", async () => {
    const user = userEvent.setup();

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(defaultSettings);
      if (url.startsWith("/api/offers")) {
        return jsonResponse({
          groups: allGroups,
          meta: {
            window: "current",
            sort: "category",
            goodOffersOnly: false,
            totalGroups: allGroups.length,
            totalOffers: allGroups.length,
          },
        } satisfies OffersResponse);
      }
      if (url.includes("lurpak") && url.endsWith("/history")) {
        return jsonResponse(lurpakHistoryFixture);
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    await user.click(
      (await screen.findByText("Lurpak Smør")).closest("article")!,
    );
    const dialog = await screen.findByRole("dialog", {
      name: /Lurpak Smør/i,
    });
    await user.click(within(dialog).getByRole("tab", { name: "Prishistorik" }));

    const febRemaPoint = await within(dialog).findByRole("button", {
      name: /REMA 1000.*60,00 kr\/kg/i,
    });
    const nettoPoint = within(dialog).getByRole("button", {
      name: /Netto.*80,00 kr\/kg/i,
    });
    const lidlPoint = within(dialog).getByRole("button", {
      name: /Lidl.*70,00 kr\/kg/i,
    });
    const novRemaPoint = within(dialog).getByRole("button", {
      name: /REMA 1000.*50,00 kr\/kg/i,
    });

    // Latest point starts active with aria-pressed="true"
    expect(novRemaPoint).toHaveAttribute("aria-pressed", "true");
    expect(febRemaPoint).toHaveAttribute("aria-pressed", "false");
    const tooltip = within(dialog).getByTestId("price-history-tooltip");
    expect(tooltip).toHaveTextContent("REMA 1000");
    expect(tooltip).toHaveTextContent("50,00 kr/kg");
    expect(tooltip).toHaveTextContent("10 kr.");

    // Every historical point is exposed as a focusable interactive button
    for (const pointButton of [febRemaPoint, nettoPoint, lidlPoint, novRemaPoint]) {
      expect(pointButton).toBeInTheDocument();
      expect(pointButton).toHaveAttribute("tabindex", "0");
    }

    // Clicking the point button updates selected point readout
    await user.click(febRemaPoint);
    expect(febRemaPoint).toHaveAttribute("aria-pressed", "true");
    expect(novRemaPoint).toHaveAttribute("aria-pressed", "false");
    expect(tooltip).toHaveTextContent("REMA 1000");
    expect(tooltip).toHaveTextContent("60,00 kr/kg");
    expect(tooltip).toHaveTextContent("12 kr.");

    // Keyboard Enter updates active point readout even after pointer hover moved elsewhere
    lidlPoint.focus();
    await user.hover(novRemaPoint);
    expect(tooltip).toHaveTextContent("50,00 kr/kg");
    await user.keyboard("{Enter}");
    expect(lidlPoint).toHaveAttribute("aria-pressed", "true");
    expect(tooltip).toHaveTextContent("Lidl");
    expect(tooltip).toHaveTextContent("70,00 kr/kg");
    expect(tooltip).toHaveTextContent("14 kr.");

    // Keyboard Space updates active point readout
    nettoPoint.focus();
    await user.hover(febRemaPoint);
    expect(tooltip).toHaveTextContent("60,00 kr/kg");
    await user.keyboard(" ");
    expect(nettoPoint).toHaveAttribute("aria-pressed", "true");
    expect(tooltip).toHaveTextContent("Netto");
    expect(tooltip).toHaveTextContent("80,00 kr/kg");
    expect(tooltip).toHaveTextContent("20 kr.");
  });
});
