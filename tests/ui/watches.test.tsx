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
  AppSettingsDto,
  CategoryDto,
  ChainDto,
  CreateWatchRequest,
  MarkAllWatchMatchesSeenResponse,
  OfferDto,
  OffersResponse,
  ProductOfferGroupDto,
  ShoppingListEntryDto,
  ShoppingListResponse,
  SyncStatusResponse,
  UpdateWatchRequest,
  WatchDto,
  WatchesResponse,
  WatchMatchDto,
  WatchMatchesResponse,
  WatchMatchToShoppingListResponse,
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
  { id: "skrabeaeg-og-aeg", name: "Skrabeæg & æg", sortOrder: 9 },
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
    offersCount: 2,
  })),
};

const settingsFixture: AppSettingsDto = {
  defaultChainIds: ["rema-1000", "netto", "lidl"],
  includeNonFood: false,
  tripPlanPriorityMode: "max_coverage_then_lowest_total",
  tripPlanMaxChains: 2,
  updatedAt: "2026-11-30T10:00:00.000Z",
};

const lurpakOffer: OfferDto = {
  id: "netto:w50:lurpak",
  chainId: "netto",
  chainName: "Netto",
  chainColor: "#E5B800",
  circularId: "fake:netto-w50",
  circularLabel: "Netto Uge 50",
  externalId: "netto-lurpak",
  title: "LURPAK Smør 250 g",
  description: "250 g",
  totalPrice: 12.5,
  prePrice: null,
  currency: "DKK",
  imageUrl: null,
  validFrom: "2026-12-05T23:00:00.000Z",
  validTo: "2026-12-12T22:59:59.000Z",
  isNonFood: false,
  isUpcoming: true,
  isExpired: false,
  productId: "prod:lurpak-smoer",
  productName: "Lurpak Smør",
  brand: "Lurpak",
  categoryId: "smoer-og-blandingsprodukter",
  categoryName: "Smør & blandingsprodukter",
  unitPriceMin: 50,
  unitPriceMax: 50,
  standardUnit: "kg",
  minBuyQuantity: 1,
  packSizeDisplay: "250 g",
  nextWeekWarning: null,
};

const eggsOffer: OfferDto = {
  id: "rema:w49:eggs",
  chainId: "rema-1000",
  chainName: "REMA 1000",
  chainColor: "#014693",
  circularId: "fake:rema-w49",
  circularLabel: "REMA 1000 Uge 49",
  externalId: "rema-eggs",
  title: "Skrabeæg 10 stk",
  description: "10 stk",
  totalPrice: 20,
  prePrice: null,
  currency: "DKK",
  imageUrl: null,
  validFrom: "2026-11-28T23:00:00.000Z",
  validTo: "2026-12-05T22:59:59.000Z",
  isNonFood: false,
  isUpcoming: false,
  isExpired: false,
  productId: "prod:skrabeaeg",
  productName: "Skrabeæg",
  brand: null,
  categoryId: "skrabeaeg-og-aeg",
  categoryName: "Skrabeæg & æg",
  unitPriceMin: 2,
  unitPriceMax: 2,
  standardUnit: "stk",
  minBuyQuantity: 1,
  packSizeDisplay: "10 stk",
  nextWeekWarning: null,
};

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
  },
  {
    productId: "prod:skrabeaeg",
    productName: "Skrabeæg",
    brand: null,
    categoryId: "skrabeaeg-og-aeg",
    categoryName: "Skrabeæg & æg",
    categorySortOrder: 9,
    bestOffer: eggsOffer,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createStatefulWatchesFetch(
  extraProducts: Array<{ productId: string; productName: string }> = [],
) {
  let nextWatchId = 3;
  let nextShoppingEntryId = 1;

  let watches: WatchDto[] = [
    {
      id: 1,
      name: "Billig Lurpak",
      targetType: "product",
      targetProductId: "prod:lurpak-smoer",
      targetProductName: "Lurpak Smør",
      targetCategoryId: null,
      targetCategoryName: null,
      targetQuery: null,
      conditionType: "max_unit_price",
      thresholdValue: 55,
      thresholdUnit: "kg",
      chainIds: null,
      isActive: true,
      createdAt: "2026-11-29T10:00:00.000Z",
      updatedAt: "2026-11-29T10:00:00.000Z",
    },
    {
      id: 2,
      name: "Alle skrabeæg",
      targetType: "category",
      targetProductId: null,
      targetProductName: null,
      targetCategoryId: "skrabeaeg-og-aeg",
      targetCategoryName: "Skrabeæg & æg",
      targetQuery: null,
      conditionType: "any",
      thresholdValue: null,
      thresholdUnit: null,
      chainIds: ["rema-1000"],
      isActive: true,
      createdAt: "2026-11-29T10:05:00.000Z",
      updatedAt: "2026-11-29T10:05:00.000Z",
    },
  ];

  let watchMatches: WatchMatchDto[] = [
    {
      id: 101,
      watchId: 1,
      watchName: "Billig Lurpak",
      watchTargetType: "product",
      watchConditionType: "max_unit_price",
      watchThresholdValue: 55,
      watchThresholdUnit: "kg",
      offerId: lurpakOffer.id,
      offer: {
        id: lurpakOffer.id,
        chainId: lurpakOffer.chainId,
        chainName: lurpakOffer.chainName,
        chainColor: lurpakOffer.chainColor,
        title: lurpakOffer.title,
        description: lurpakOffer.description,
        totalPrice: lurpakOffer.totalPrice,
        currency: lurpakOffer.currency,
        validFrom: lurpakOffer.validFrom,
        validTo: lurpakOffer.validTo,
        isNonFood: lurpakOffer.isNonFood,
        isUpcoming: lurpakOffer.isUpcoming,
        isExpired: lurpakOffer.isExpired,
        productId: lurpakOffer.productId,
        productName: lurpakOffer.productName,
        brand: lurpakOffer.brand,
        categoryId: lurpakOffer.categoryId,
        categoryName: lurpakOffer.categoryName,
        unitPriceMin: lurpakOffer.unitPriceMin,
        unitPriceMax: lurpakOffer.unitPriceMax,
        standardUnit: lurpakOffer.standardUnit,
        minBuyQuantity: lurpakOffer.minBuyQuantity,
        packSizeDisplay: lurpakOffer.packSizeDisplay,
      },
      isSeen: false,
      seenAt: null,
      matchedAt: "2026-11-30T10:00:00.000Z",
    },
    {
      id: 102,
      watchId: 2,
      watchName: "Alle skrabeæg",
      watchTargetType: "category",
      watchConditionType: "any",
      watchThresholdValue: null,
      watchThresholdUnit: null,
      offerId: eggsOffer.id,
      offer: {
        id: eggsOffer.id,
        chainId: eggsOffer.chainId,
        chainName: eggsOffer.chainName,
        chainColor: eggsOffer.chainColor,
        title: eggsOffer.title,
        description: eggsOffer.description,
        totalPrice: eggsOffer.totalPrice,
        currency: eggsOffer.currency,
        validFrom: eggsOffer.validFrom,
        validTo: eggsOffer.validTo,
        isNonFood: eggsOffer.isNonFood,
        isUpcoming: eggsOffer.isUpcoming,
        isExpired: eggsOffer.isExpired,
        productId: eggsOffer.productId,
        productName: eggsOffer.productName,
        brand: eggsOffer.brand,
        categoryId: eggsOffer.categoryId,
        categoryName: eggsOffer.categoryName,
        unitPriceMin: eggsOffer.unitPriceMin,
        unitPriceMax: eggsOffer.unitPriceMax,
        standardUnit: eggsOffer.standardUnit,
        minBuyQuantity: eggsOffer.minBuyQuantity,
        packSizeDisplay: eggsOffer.packSizeDisplay,
      },
      isSeen: false,
      seenAt: null,
      matchedAt: "2026-11-30T09:55:00.000Z",
    },
  ];

  const shoppingEntries: ShoppingListEntryDto[] = [];

  function buildShoppingListResponse(): ShoppingListResponse {
    return {
      entries: [...shoppingEntries],
      summary: {
        totalEntries: shoppingEntries.length,
        uncheckedEntries: shoppingEntries.filter((e) => !e.checked).length,
        checkedEntries: shoppingEntries.filter((e) => e.checked).length,
        offerEntries: shoppingEntries.filter((e) => e.kind === "offer").length,
        freeTextEntries: shoppingEntries.filter((e) => e.kind === "free_text")
          .length,
        warningCount: 0,
      },
    };
  }

  function buildWatchMatchesResponse(unreadOnly: boolean): WatchMatchesResponse {
    const unreadCount = watchMatches.filter((m) => !m.isSeen).length;
    const list = unreadOnly
      ? watchMatches.filter((m) => !m.isSeen)
      : [...watchMatches];
    return {
      matches: list,
      unreadCount,
      totalCount: watchMatches.length,
    };
  }

  const fetchImpl = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.pathname === "/api/chains") {
        return jsonResponse({ chains: chainsFixture });
      }
      if (url.pathname === "/api/categories") {
        return jsonResponse({ categories: categoriesFixture });
      }
      if (url.pathname === "/api/settings") {
        return jsonResponse(settingsFixture);
      }
      if (url.pathname === "/api/sync/status") {
        return jsonResponse(syncStatusFixture);
      }
      if (url.pathname === "/api/offers") {
        const res: OffersResponse = {
          groups: groupsFixture,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: groupsFixture.length,
            totalOffers: 2,
          },
        };
        return jsonResponse(res);
      }
      if (url.pathname === "/api/shopping-list" && method === "GET") {
        return jsonResponse(buildShoppingListResponse());
      }

      if (url.pathname === "/api/watches" && method === "GET") {
        return jsonResponse({ watches } satisfies WatchesResponse);
      }

      if (url.pathname === "/api/watches" && method === "POST") {
        const body = JSON.parse(
          String(init?.body ?? "{}"),
        ) as CreateWatchRequest;
        const cat = categoriesFixture.find(
          (c) => c.id === body.targetCategoryId,
        );
        const prod =
          groupsFixture.find((g) => g.productId === body.targetProductId) ??
          extraProducts.find((p) => p.productId === body.targetProductId);
        const derivedName =
          body.name?.trim() ||
          prod?.productName ||
          cat?.name ||
          body.targetQuery?.trim() ||
          "Overvågning";
        const created: WatchDto = {
          id: nextWatchId++,
          name: derivedName,
          targetType: body.targetType,
          targetProductId: body.targetProductId ?? null,
          targetProductName: prod?.productName ?? null,
          targetCategoryId: body.targetCategoryId ?? null,
          targetCategoryName: cat?.name ?? null,
          targetQuery: body.targetQuery?.trim() ?? null,
          conditionType: body.conditionType,
          thresholdValue: body.thresholdValue ?? null,
          thresholdUnit: body.thresholdUnit ?? null,
          chainIds: body.chainIds ?? null,
          isActive: body.isActive ?? true,
          createdAt: "2026-11-30T10:10:00.000Z",
          updatedAt: "2026-11-30T10:10:00.000Z",
        };
        watches = [created, ...watches];
        return jsonResponse(created, 201);
      }

      const watchItemMatch = /^\/api\/watches\/(\d+)$/.exec(url.pathname);
      if (watchItemMatch) {
        const id = Number(watchItemMatch[1]);
        const idx = watches.findIndex((w) => w.id === id);
        if (idx === -1) {
          return jsonResponse({ error: "Not found" }, 404);
        }
        if (method === "PATCH") {
          const patch = JSON.parse(
            String(init?.body ?? "{}"),
          ) as UpdateWatchRequest;
          const current = watches[idx]!;
          const updated: WatchDto = {
            ...current,
            name: patch.name !== undefined ? patch.name : current.name,
            targetType: patch.targetType ?? current.targetType,
            targetProductId:
              patch.targetProductId !== undefined
                ? patch.targetProductId
                : current.targetProductId,
            targetCategoryId:
              patch.targetCategoryId !== undefined
                ? patch.targetCategoryId
                : current.targetCategoryId,
            targetQuery:
              patch.targetQuery !== undefined
                ? patch.targetQuery
                : current.targetQuery,
            conditionType: patch.conditionType ?? current.conditionType,
            thresholdValue:
              patch.thresholdValue !== undefined
                ? patch.thresholdValue
                : current.thresholdValue,
            thresholdUnit:
              patch.thresholdUnit !== undefined
                ? patch.thresholdUnit
                : current.thresholdUnit,
            chainIds:
              patch.chainIds !== undefined ? patch.chainIds : current.chainIds,
            isActive:
              patch.isActive !== undefined ? patch.isActive : current.isActive,
            updatedAt: "2026-11-30T10:12:00.000Z",
          };
          watches[idx] = updated;
          return jsonResponse(updated);
        }
        if (method === "DELETE") {
          watches = watches.filter((w) => w.id !== id);
          watchMatches = watchMatches.filter((m) => m.watchId !== id);
          return jsonResponse({ deleted: true, id });
        }
      }

      if (url.pathname === "/api/watch-matches" && method === "GET") {
        const unreadOnly = url.searchParams.get("unreadOnly") === "true";
        return jsonResponse(buildWatchMatchesResponse(unreadOnly));
      }

      if (
        url.pathname === "/api/watch-matches/mark-all-seen" &&
        method === "POST"
      ) {
        let updatedCount = 0;
        watchMatches = watchMatches.map((m) => {
          if (!m.isSeen) {
            updatedCount += 1;
            return { ...m, isSeen: true, seenAt: "2026-11-30T10:15:00.000Z" };
          }
          return m;
        });
        return jsonResponse({
          updatedCount,
          unreadCount: 0,
        } satisfies MarkAllWatchMatchesSeenResponse);
      }

      const seenMatch = /^\/api\/watch-matches\/(\d+)\/seen$/.exec(url.pathname);
      if (seenMatch && method === "PATCH") {
        const id = Number(seenMatch[1]);
        const idx = watchMatches.findIndex((m) => m.id === id);
        if (idx === -1) {
          return jsonResponse({ error: "Not found" }, 404);
        }
        const updated: WatchMatchDto = {
          ...watchMatches[idx]!,
          isSeen: true,
          seenAt: "2026-11-30T10:14:00.000Z",
        };
        watchMatches[idx] = updated;
        return jsonResponse(updated);
      }

      const toListMatch =
        /^\/api\/watch-matches\/(\d+)\/to-shopping-list$/.exec(url.pathname);
      if (toListMatch && method === "POST") {
        const id = Number(toListMatch[1]);
        const match = watchMatches.find((m) => m.id === id);
        if (!match) {
          return jsonResponse({ error: "Not found" }, 404);
        }
        const existing = shoppingEntries.find(
          (e) =>
            e.kind === "offer" && !e.checked && e.selectedOfferId === match.offerId,
        );
        if (existing) {
          existing.quantity += 1;
          return jsonResponse(
            {
              entry: existing,
              created: false,
              match,
            } satisfies WatchMatchToShoppingListResponse,
            200,
          );
        }
        const created: ShoppingListEntryDto = {
          id: nextShoppingEntryId++,
          kind: "offer",
          label: match.offer.title,
          quantity: 1,
          checked: false,
          selectedOfferId: match.offerId,
          productId: match.offer.productId,
          productName: match.offer.productName,
          brand: match.offer.brand,
          categoryId: match.offer.categoryId,
          categoryName: match.offer.categoryName,
          selectedOffer: {
            id: match.offer.id,
            chainId: match.offer.chainId,
            chainName: match.offer.chainName,
            chainColor: match.offer.chainColor,
            title: match.offer.title,
            description: match.offer.description,
            totalPrice: match.offer.totalPrice,
            currency: match.offer.currency,
            validFrom: match.offer.validFrom,
            validTo: match.offer.validTo,
            isNonFood: match.offer.isNonFood,
            isUpcoming: match.offer.isUpcoming,
            isExpired: match.offer.isExpired,
            unitPriceMin: match.offer.unitPriceMin,
            unitPriceMax: match.offer.unitPriceMax,
            standardUnit: match.offer.standardUnit,
            minBuyQuantity: match.offer.minBuyQuantity,
            packSizeDisplay: match.offer.packSizeDisplay,
          },
          nextWeekWarning: null,
          createdAt: "2026-11-30T10:15:00.000Z",
          updatedAt: "2026-11-30T10:15:00.000Z",
        };
        shoppingEntries.push(created);
        return jsonResponse(
          {
            entry: created,
            created: true,
            match,
          } satisfies WatchMatchToShoppingListResponse,
          201,
        );
      }

      return jsonResponse({ error: "Not found" }, 404);
    },
  ) as unknown as typeof fetch;

  return { fetchImpl };
}

describe("NemTilbud Ticket #8 Watches & Watch Matches ('Nye fund') Danish UI seam", () => {
  it("shows unread badge in navigation, converts a Watch Match to Shopping List in 1 click, marks single & all as seen, and creates/edits/pauses/resumes/deletes Watches", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = createStatefulWatchesFetch();

    render(<App fetchImpl={fetchImpl} />);

    // 1. Navigation bar shows 'Nye fund' tab with unread badge "2"
    const watchMatchesTab = await screen.findByRole("tab", {
      name: /nye fund/i,
    });
    await waitFor(() => {
      expect(within(watchMatchesTab).getByText("2")).toBeInTheDocument();
    });

    // Switch to 'Nye fund' tab
    await user.click(watchMatchesTab);

    // Verify Watch Matches feed displays both unread matches
    expect(
      await screen.findByRole("heading", { name: /nye fund/i }),
    ).toBeInTheDocument();
    const lurpakMatchCard = screen
      .getByText("LURPAK Smør 250 g")
      .closest("li")!;
    expect(within(lurpakMatchCard).getByText("Netto")).toBeInTheDocument();
    expect(within(lurpakMatchCard).getByText("50,00 kr/kg")).toBeInTheDocument();
    expect(within(lurpakMatchCard).getByText(/kommende/i)).toBeInTheDocument();

    // 2. 1-click conversion of Watch Match to Shopping List
    await user.click(
      within(lurpakMatchCard).getByRole("button", {
        name: /tilføj til indkøbsliste/i,
      }),
    );

    const shoppingListTab = screen.getByRole("tab", {
      name: /indkøbsliste/i,
    });
    await waitFor(() => {
      expect(within(shoppingListTab).getByText("1")).toBeInTheDocument();
    });

    // 3. Mark single Watch Match as seen -> unread badge drops from 2 to 1
    await user.click(
      within(lurpakMatchCard).getByRole("button", { name: /markér som set/i }),
    );
    await waitFor(() => {
      expect(within(watchMatchesTab).getByText("1")).toBeInTheDocument();
    });

    // 4. Mark all Watch Matches as seen -> unread badge disappears
    await user.click(
      screen.getByRole("button", { name: /markér alle som set/i }),
    );
    await waitFor(() => {
      expect(within(watchMatchesTab).queryByText("1")).not.toBeInTheDocument();
    });

    // 5. Create a new Keyword Watch with max_unit_price and restricted Chain
    await user.selectOptions(
      screen.getByLabelText(/overvågningstype/i),
      "keyword",
    );
    await user.type(screen.getByLabelText(/søgeord/i), "kaffe");
    await user.selectOptions(
      screen.getByLabelText(/prisbetingelse/i),
      "max_unit_price",
    );
    await user.type(screen.getByLabelText(/maks\. pris/i), "85");
    await user.selectOptions(screen.getByLabelText(/enhed/i), "kg");

    // Uncheck default active chains -> submitting with 0 selected chains shows validation error and does not POST
    const useDefaultsCheckbox = screen.getByLabelText(/brug mine aktive kæder/i);
    await user.click(useDefaultsCheckbox);
    const watchForm = useDefaultsCheckbox.closest("form")!;
    await user.click(
      within(watchForm).getByRole("button", { name: /opret overvågning/i }),
    );
    expect(
      within(watchForm).getByRole("alert"),
    ).toHaveTextContent(/vælg mindst én kæde/i);

    // Now restrict to Netto and submit successfully
    await user.click(within(watchForm).getByLabelText("Netto"));

    await user.click(
      within(watchForm).getByRole("button", { name: /opret overvågning/i }),
    );

    // New watch appears in the Watches list
    const watchesSection = screen
      .getByRole("heading", { name: /mine overvågninger/i })
      .closest("section")!;
    expect(await within(watchesSection).findByText("kaffe")).toBeInTheDocument();

    const kaffeRow = within(watchesSection).getByText("kaffe").closest("li")!;
    expect(within(kaffeRow).getByText(/85.*kr\/kg/i)).toBeInTheDocument();
    expect(within(kaffeRow).getByText(/netto/i)).toBeInTheDocument();

    // 6. Pause and resume the newly created Watch
    await user.click(
      within(kaffeRow).getByRole("button", { name: /sæt på pause/i }),
    );
    await waitFor(() => {
      expect(within(kaffeRow).getByText(/pauset/i)).toBeInTheDocument();
    });
    await user.click(within(kaffeRow).getByRole("button", { name: /genoptag/i }));
    await waitFor(() => {
      expect(within(kaffeRow).getByText(/aktiv/i)).toBeInTheDocument();
    });

    // 7. Edit the Watch name
    await user.click(within(kaffeRow).getByRole("button", { name: /rediger/i }));
    const nameInput = screen.getByLabelText(/navn/i);
    await user.clear(nameInput);
    await user.type(nameInput, "Billig kaffe");
    await user.click(screen.getByRole("button", { name: /gem ændringer/i }));
    expect(
      await within(watchesSection).findByText("Billig kaffe"),
    ).toBeInTheDocument();

    // 8. Delete the Watch
    const editedRow = within(watchesSection)
      .getByText("Billig kaffe")
      .closest("li")!;
    await user.click(within(editedRow).getByRole("button", { name: /slet/i }));
    await waitFor(() => {
      expect(
        within(watchesSection).queryByText("Billig kaffe"),
      ).not.toBeInTheDocument();
    });

    // 9. Verify the converted Watch Match is present in the Shopping List tab
    await user.click(shoppingListTab);
    expect(await screen.findByText("LURPAK Smør 250 g")).toBeInTheDocument();
  });

  it("loads canonical Products from GET /api/products lazily when navigating to the Watches view and caches repeat visits", async () => {
    const user = userEvent.setup();
    const productRequests: string[] = [];
    const { fetchImpl: baseFetch } = createStatefulWatchesFetch([
      {
        productId: "prod:merrild-kaffe",
        productName: "Merrild Mellemristet Kaffe",
      },
    ]);

    const fetchWithOffOfferProduct = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://localhost");
        if (url.pathname === "/api/products") {
          productRequests.push(url.pathname);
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
                id: "prod:merrild-kaffe",
                name: "Merrild Mellemristet Kaffe",
                brand: "Merrild",
                categoryId: "kaffe-og-te",
                categoryName: "Kaffe & te",
                standardUnit: "kg",
              },
            ],
          });
        }
        if (url.pathname === "/api/offers") {
          // Simulate Offers view filtered down to empty!
          return jsonResponse({
            groups: [],
            meta: {
              window: "current",
              sort: "category",
              totalGroups: 0,
              totalOffers: 0,
            },
          } satisfies OffersResponse);
        }
        return baseFetch(input, init);
      },
    ) as unknown as typeof fetch;

    render(<App fetchImpl={fetchWithOffOfferProduct} />);

    // Wait for Offers view to settle -> GET /api/products must NOT have been requested
    expect(
      await screen.findByText(/Ingen aktuelle tilbud fundet/i),
    ).toBeInTheDocument();
    expect(productRequests).toHaveLength(0);

    const watchMatchesTab = screen.getByRole("tab", {
      name: /nye fund/i,
    });
    await user.click(watchMatchesTab);

    await waitFor(() => {
      expect(productRequests).toHaveLength(1);
    });

    // Switch back to Tilbud and return to Nye fund -> served from cache without refetching GET /api/products
    await user.click(screen.getByRole("tab", { name: /^tilbud$/i }));
    await user.click(watchMatchesTab);
    expect(productRequests).toHaveLength(1);

    await user.selectOptions(
      screen.getByLabelText(/overvågningstype/i),
      "product",
    );

    const productSelect = screen.getByLabelText(/^produkt$/i);
    expect(
      await within(productSelect).findByRole("option", {
        name: "Merrild Mellemristet Kaffe",
      }),
    ).toBeInTheDocument();

    await user.selectOptions(productSelect, "prod:merrild-kaffe");
    await user.click(screen.getByRole("button", { name: /opret overvågning/i }));

    const watchesSection = screen
      .getByRole("heading", { name: /mine overvågninger/i })
      .closest("section")!;
    expect(
      await within(watchesSection).findByText(
        "Produkt: Merrild Mellemristet Kaffe",
      ),
    ).toBeInTheDocument();
  });
});
