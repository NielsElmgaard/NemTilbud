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
  OptimizeTripPlanResponse,
  PriceVerdictDto,
  ProductOfferGroupDto,
  ShoppingListEntryDto,
  ShoppingListEntryOfferDto,
  ShoppingListResponse,
  SyncStatusResponse,
  TripPlanOptionDto,
  WatchMatchesResponse,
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
function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const lidlChain: ChainDto = {
  id: "lidl",
  name: "Lidl",
  externalId: "lidl",
  color: "#0050AA",
  logoUrl: null,
  isActiveByDefault: true,
};

function makeGroup(offer: OfferDto): ProductOfferGroupDto {
  return {
    productId: offer.products[0]?.id ?? `offer:${offer.id}`,
    productName: offer.products[0]?.name ?? offer.title,
    brand: null,
    categoryId: offer.categoryId ?? "ost",
    categoryName: offer.categoryName ?? "Ost",
    categorySortOrder: 7,
    bestOffer: offer,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
    priceVerdict: offer.priceVerdict ?? null,
  };
}

function createStubFetch(groups: ProductOfferGroupDto[]): typeof fetch {
  const chains = [...chainsFixture, lidlChain];
  return async (input) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");
    if (url.pathname === "/api/sync/status") return jsonResponse(syncStatusFixture);
    if (url.pathname === "/api/chains") return jsonResponse({ chains });
    if (url.pathname === "/api/categories") return jsonResponse({ categories: categoriesFixture });
    if (url.pathname === "/api/settings") {
      return jsonResponse({ ...settingsFixture, defaultChainIds: chains.map((c) => c.id) });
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
    return jsonResponse({ error: "Not found" }, 404);
  };
}

const lidlAgurk = makeOffer({
  id: "lidl-agurk",
  chainId: "lidl",
  chainName: "Lidl",
  chainColor: "#0050AA",
  title: "Agurk",
  products: [{ id: "prod:agurk", name: "Agurk", brand: null }],
  categoryId: "ost",
  categoryName: "Ost",
  totalPrice: 6,
  nonMemberPrice: 8,
  memberRequirement: { label: "Lidl Plus", minBasketSpend: null, memberPriceUnparsed: false },
  unitPriceMin: 6,
  unitPriceMax: 6,
  standardUnit: "stk",
  packSizeDisplay: null,
  minBuyQuantity: 2,
  priceVerdict: greatVerdict,
});

const nettoBroccoli = makeOffer({
  id: "netto-broccoli",
  chainId: "netto",
  chainName: "Netto",
  chainColor: "#E5B800",
  title: "Dansk broccoli",
  products: [{ id: "prod:broccoli", name: "Dansk broccoli", brand: null }],
  categoryId: "ost",
  categoryName: "Ost",
  totalPrice: 12,
  nonMemberPrice: null,
  memberRequirement: { label: "Netto+", minBasketSpend: null, memberPriceUnparsed: false },
  unitPriceMin: 12,
  unitPriceMax: 12,
  standardUnit: "stk",
  packSizeDisplay: null,
});

describe("Ticket #70 Member Requirement on Offer cards and detail sheet", () => {
  it("shows only the primary member price on the card with a calm Member Requirement marker in the metadata row, keeping the signal slot", async () => {
    render(<App fetchImpl={createStubFetch([makeGroup(lidlAgurk)])} />);

    const card = (await screen.findByRole("heading", { name: "Agurk" })).closest("article")!;

    expect(within(card).getByText("6 kr.")).toBeInTheDocument();
    expect(within(card).queryByText(/8 kr\./)).not.toBeInTheDocument();

    const meta = card.querySelector(".offer-card-meta")!;
    expect(within(meta as HTMLElement).getByText("Lidl Plus")).toBeInTheDocument();
    expect(within(meta as HTMLElement).getByText("Min. 2 stk.")).toBeInTheDocument();

    const signalSlot = card.querySelector(".offer-card-signal-slot")!;
    expect(signalSlot).not.toBeNull();
    expect(within(signalSlot as HTMLElement).queryByText("Lidl Plus")).not.toBeInTheDocument();
    expect(within(card).getByText(/Skarpt tilbud/i)).toBeInTheDocument();
  });

  it("shows both member and non-member prices in the detail sheet for dual-priced Offers", async () => {
    const user = userEvent.setup();
    render(<App fetchImpl={createStubFetch([makeGroup(lidlAgurk)])} />);

    const card = (await screen.findByRole("heading", { name: "Agurk" })).closest("article")!;
    await user.click(card);

    const dialog = await screen.findByRole("dialog", { name: /Agurk/i });
    expect(within(dialog).getByText("6 kr. med Lidl Plus · 8 kr. uden")).toBeInTheDocument();
  });

  it("shows the Member Requirement clearly in the detail sheet for app-only Offers", async () => {
    const user = userEvent.setup();
    render(<App fetchImpl={createStubFetch([makeGroup(nettoBroccoli)])} />);

    const card = (await screen.findByRole("heading", { name: "Dansk broccoli" })).closest("article")!;
    const meta = card.querySelector(".offer-card-meta") as HTMLElement;
    expect(within(meta).getByText("Netto+")).toBeInTheDocument();

    await user.click(card);

    const dialog = await screen.findByRole("dialog", { name: /Dansk broccoli/i });
    expect(within(dialog).getByText("Kræver Netto+")).toBeInTheDocument();
    expect(within(dialog).queryByText(/uden$/)).not.toBeInTheDocument();
  });
});

const lidlOlie = makeOffer({
  id: "lidl-olie",
  chainId: "lidl",
  chainName: "Lidl",
  chainColor: "#0050AA",
  title: "VITA D'OR olie",
  products: [{ id: "prod:olie", name: "VITA D'OR olie", brand: null }],
  categoryId: "ost",
  categoryName: "Ost",
  totalPrice: 12,
  nonMemberPrice: null,
  memberRequirement: { label: "Lidl Plus", minBasketSpend: 200, memberPriceUnparsed: false },
  unitPriceMin: 12,
  unitPriceMax: 12,
  standardUnit: "l",
  packSizeDisplay: "1 l",
});

const lidlMoppeklud = makeOffer({
  id: "lidl-moppeklud",
  chainId: "lidl",
  chainName: "Lidl",
  chainColor: "#0050AA",
  title: "VILEDA Moppeklud",
  products: [{ id: "prod:moppeklud", name: "VILEDA Moppeklud", brand: null }],
  categoryId: "ost",
  categoryName: "Ost",
  description: "Pris uden Lidl Plus 69,00 pr. stk.\nMed Lidl Plus Ta’ 2 for 100.-",
  totalPrice: 100,
  nonMemberPrice: null,
  memberRequirement: { label: "Lidl Plus", minBasketSpend: null, memberPriceUnparsed: true },
  unitPriceMin: null,
  unitPriceMax: null,
  standardUnit: null,
  packSizeDisplay: null,
});

const UNPARSED_NOTE = /Medlemsprisen kunne ikke aflæses automatisk/;

describe("Ticket #71 minimum-spend and unparsed Member Requirements", () => {
  it("shows the minimum basket spend next to the Member Requirement on the card and in the detail sheet", async () => {
    const user = userEvent.setup();
    render(<App fetchImpl={createStubFetch([makeGroup(lidlOlie)])} />);

    const card = (await screen.findByRole("heading", { name: "VITA D'OR olie" })).closest("article")!;
    const meta = card.querySelector(".offer-card-meta") as HTMLElement;
    expect(within(meta).getByText("Lidl Plus · min. 200 kr.")).toBeInTheDocument();

    await user.click(card);

    const dialog = await screen.findByRole("dialog", { name: /VITA D'OR olie/i });
    expect(within(dialog).getByText("Kræver Lidl Plus · min. 200 kr.")).toBeInTheDocument();
    expect(within(dialog).queryByText(UNPARSED_NOTE)).not.toBeInTheDocument();
  });

  it("shows a discreet unparsed-price note only in the detail sheet, never on the card", async () => {
    const user = userEvent.setup();
    render(<App fetchImpl={createStubFetch([makeGroup(lidlMoppeklud), makeGroup(lidlAgurk)])} />);

    const card = (await screen.findByRole("heading", { name: "VILEDA Moppeklud" })).closest("article")!;
    expect(within(card).getByText("100 kr.")).toBeInTheDocument();
    expect(within(card.querySelector(".offer-card-meta") as HTMLElement).getByText("Lidl Plus")).toBeInTheDocument();
    expect(screen.queryByText(UNPARSED_NOTE)).not.toBeInTheDocument();

    await user.click(card);

    const dialog = await screen.findByRole("dialog", { name: /VILEDA Moppeklud/i });
    expect(within(dialog).getByText(UNPARSED_NOTE)).toBeInTheDocument();
    expect(within(dialog).getByText(/tilbudsteksten/)).toBeInTheDocument();
  });

  it("does not show the unparsed-price note for Offers whose member price was parsed", async () => {
    const user = userEvent.setup();
    render(<App fetchImpl={createStubFetch([makeGroup(lidlAgurk)])} />);

    await user.click((await screen.findByRole("heading", { name: "Agurk" })).closest("article")!);

    const dialog = await screen.findByRole("dialog", { name: /Agurk/i });
    expect(within(dialog).queryByText(UNPARSED_NOTE)).not.toBeInTheDocument();
  });
});

const lidlCouponRequirement = {
  label: "Lidl Plus",
  minBasketSpend: 200,
  memberPriceUnparsed: false,
};

const lidlAgurkRowOffer: ShoppingListEntryOfferDto = {
  id: "lidl-agurk",
  chainId: "lidl",
  chainName: "Lidl",
  chainColor: "#0050AA",
  title: "Agurk",
  description: null,
  totalPrice: 6,
  currency: "DKK",
  validFrom: "2026-11-28T23:00:00.000Z",
  validTo: "2026-12-05T22:59:59.000Z",
  isNonFood: false,
  isUpcoming: false,
  isExpired: false,
  unitPriceMin: 6,
  unitPriceMax: 6,
  standardUnit: "stk",
  minBuyQuantity: 1,
  packSizeDisplay: null,
  nonMemberPrice: 8,
  memberRequirement: lidlCouponRequirement,
};

const remaMaelkRowOffer: ShoppingListEntryOfferDto = {
  ...lidlAgurkRowOffer,
  id: "rema-maelk",
  chainId: "rema-1000",
  chainName: "REMA 1000",
  chainColor: "#014693",
  title: "Letmælk",
  totalPrice: 10,
  unitPriceMin: 10,
  unitPriceMax: 10,
  nonMemberPrice: null,
  memberRequirement: null,
};

function shoppingListEntry(
  id: number,
  offer: ShoppingListEntryOfferDto,
  quantity: number,
): ShoppingListEntryDto {
  return {
    id,
    kind: "offer",
    label: offer.title,
    quantity,
    checked: false,
    selectedOfferId: offer.id,
    productId: `prod:${offer.id}`,
    productName: offer.title,
    brand: null,
    categoryId: null,
    categoryName: null,
    selectedOffer: offer,
    nextWeekWarning: null,
    createdAt: "2026-11-30T10:00:00.000Z",
    updatedAt: "2026-11-30T10:00:00.000Z",
  };
}

const shoppingListWithMemberOffer: ShoppingListResponse = {
  entries: [
    shoppingListEntry(1, lidlAgurkRowOffer, 2),
    shoppingListEntry(2, remaMaelkRowOffer, 1),
  ],
  summary: {
    totalEntries: 2,
    uncheckedEntries: 2,
    checkedEntries: 0,
    offerEntries: 2,
    freeTextEntries: 0,
    warningCount: 0,
  },
};

const tripPlanWithMemberOffer: TripPlanOptionDto = {
  chainIds: ["lidl"],
  chains: [{ chainId: "lidl", chainName: "Lidl", chainColor: "#0050AA" }],
  chainGroups: [
    {
      chainId: "lidl",
      chainName: "Lidl",
      chainColor: "#0050AA",
      entryCount: 1,
      subtotal: 12,
      selectedBaselineSubtotal: 12,
      savingsVsSelected: 0,
      entries: [
        {
          shoppingListEntryId: 1,
          label: "Agurk",
          quantity: 2,
          productId: "prod:lidl-agurk",
          productName: "Agurk",
          categoryId: null,
          categoryName: null,
          selectedOfferId: "lidl-agurk",
          selectedChainId: "lidl",
          selectedChainName: "Lidl",
          selectedOfferTotalPrice: 6,
          selectedOfferMinBuyQuantity: 1,
          selectedOfferCheckoutTotal: 12,
          assignedOffer: {
            offerId: "lidl-agurk",
            chainId: "lidl",
            chainName: "Lidl",
            chainColor: "#0050AA",
            title: "Agurk",
            totalPrice: 6,
            unitPriceMin: 6,
            unitPriceMax: 6,
            standardUnit: "stk",
            minBuyQuantity: 1,
            packSizeDisplay: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            nonMemberPrice: 8,
            memberRequirement: lidlCouponRequirement,
          },
          switchedChain: false,
          bundleCount: 2,
          effectiveUnits: 2,
          checkoutTotal: 12,
          savingsVsSelected: 0,
        },
      ],
    },
  ],
  coveredEntryCount: 1,
  totalOfferEntryCount: 1,
  uncoveredEntryCount: 0,
  coverageRatio: 1,
  isFullCoverage: true,
  grandTotal: 12,
  selectedBaselineTotal: 12,
  savingsVsSelected: 0,
  uncoveredEntries: [],
};

const tripPlanResponse: OptimizeTripPlanResponse = {
  status: "optimal",
  priorityMode: "max_coverage_then_lowest_total",
  maxChains: 2,
  effectiveMaxChains: 2,
  eligibleChainIds: ["rema-1000", "netto", "lidl"],
  includeNonFood: false,
  evaluatedSubsetCount: 6,
  totalOfferEntryCount: 1,
  freeTextEntryCount: 0,
  fullCoverageFeasible: true,
  minChainsForFullCoverage: 1,
  recommendedPlan: tripPlanWithMemberOffer,
  alternatives: [],
  uncoveredEntries: [],
  freeTextEntries: [],
};

const watchMatchesResponse: WatchMatchesResponse = {
  unreadCount: 1,
  totalCount: 1,
  matches: [
    {
      id: 1,
      watchId: 1,
      watchName: "Billig agurk",
      watchTargetType: "keyword",
      watchItemTypeName: null,
      watchConditionType: "max_total_price",
      watchThresholdValue: 6.5,
      watchThresholdUnit: null,
      offerId: "lidl-agurk",
      offer: {
        ...lidlAgurkRowOffer,
        productId: "prod:lidl-agurk",
        productName: "Agurk",
        brand: null,
        categoryId: null,
        categoryName: null,
      },
      isSeen: false,
      seenAt: null,
      matchedAt: "2026-11-30T10:00:00.000Z",
    },
  ],
};

function createRowsStubFetch(): typeof fetch {
  const offersFetch = createStubFetch([]);
  return async (input, init) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.pathname === "/api/shopping-list" && method === "GET") {
      return jsonResponse(shoppingListWithMemberOffer);
    }
    if (url.pathname === "/api/trip-plan/optimize" && method === "POST") {
      return jsonResponse(tripPlanResponse);
    }
    if (url.pathname === "/api/watch-matches" && method === "GET") {
      return jsonResponse(watchMatchesResponse);
    }
    if (url.pathname === "/api/watches" && method === "GET") {
      return jsonResponse({ watches: [] });
    }
    return offersFetch(input, init);
  };
}

const LIDL_PLUS_MARKER = /^Lidl Plus/;

describe("Ticket #72 Member Requirement on Shopping List, Trip Plan and Watch Match rows", () => {
  it("marks Shopping List rows backed by a member Offer and totals them with the primary price", async () => {
    const user = userEvent.setup();
    render(<App fetchImpl={createRowsStubFetch()} />);

    await user.click(await screen.findByRole("tab", { name: /indkøbsliste/i }));

    const memberRow = (await screen.findByText("Agurk")).closest("li")!;
    expect(within(memberRow).getByText(LIDL_PLUS_MARKER)).toHaveClass(
      "member-requirement-marker",
    );
    expect(within(memberRow).getByText("6 kr.")).toBeInTheDocument();
    expect(within(memberRow).getByText("I alt: 12 kr.")).toBeInTheDocument();
    expect(within(memberRow).queryByText(/8 kr\./)).not.toBeInTheDocument();

    const plainRow = screen.getByText("Letmælk").closest("li")!;
    expect(
      plainRow.querySelector(".member-requirement-marker"),
    ).toBeNull();
  });

  it("marks Trip Plan checklist entries that carry a Member Requirement", async () => {
    const user = userEvent.setup();
    render(<App fetchImpl={createRowsStubFetch()} />);

    await user.click(await screen.findByRole("tab", { name: /indkøbsplan/i }));

    const item = (await screen.findByText("Agurk", { selector: ".trip-plan-entry-title" }))
      .closest("li")!;
    expect(within(item).getByText(LIDL_PLUS_MARKER)).toHaveClass(
      "member-requirement-marker",
    );
  });

  it("marks Watch Match rows that carry a Member Requirement", async () => {
    const user = userEvent.setup();
    render(<App fetchImpl={createRowsStubFetch()} />);

    const mainNav = await screen.findByRole("tablist", { name: /hovednavigation/i });
    await user.click(await within(mainNav).findByRole("tab", { name: /nye fund/i }));

    const row = (await screen.findByText("Agurk", { selector: ".watch-match-title" }))
      .closest("li")!;
    const meta = row.querySelector(".offer-card-meta") as HTMLElement;
    expect(within(meta).getByText(LIDL_PLUS_MARKER)).toHaveClass(
      "member-requirement-marker",
    );
    expect(within(row).getByText("6 kr.")).toBeInTheDocument();
  });
});
