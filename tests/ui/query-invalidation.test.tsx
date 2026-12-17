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
  AliasRuleDto,
  AliasRuleMutationResponse,
  AliasRulesResponse,
  AppSettingsDto,
  CategoryDto,
  ChainDto,
  OfferDto,
  OffersResponse,
  OptimizeTripPlanResponse,
  ProductOfferGroupDto,
  ProductPriceHistoryResponse,
  ProductSummaryDto,
  ShoppingListEntryDto,
  ShoppingListResponse,
  SyncStatusResponse,
  UpdateAppSettingsRequest,
  WatchDto,
  WatchMatchDto,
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
  { id: "maelk-og-mejeri", name: "Mælk & mejeri", sortOrder: 6 },
  { id: "ost", name: "Ost", sortOrder: 8 },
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
    products: [{ id: "prod:lurpak", name: overrides.title, brand: null }],
    brand: null,
    categoryId: "maelk-og-mejeri",
    categoryName: "Mælk & mejeri",
    unitPriceMin: 50,
    unitPriceMax: 50,
    standardUnit: "kg",
    minBuyQuantity: 1,
    packSizeDisplay: "200 g",
    nonMemberPrice: null,
    memberRequirement: null,
    nextWeekWarning: null,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("TanStack Query explicit invalidation matrix (#27)", () => {
  it("invalidates Offers, Products, Product history, Shopping List, Watch Matches, and Sync Status on manual sync", async () => {
    const user = userEvent.setup();
    let syncVersion = 1;
    const calls: Record<string, number> = {};
    const record = (key: string) => {
      calls[key] = (calls[key] ?? 0) + 1;
    };

    const lurpakOffer = makeOffer({
      id: "rema-lurpak",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      title: "Lurpak Smør",
      totalPrice: 12,
      products: [{ id: "prod:lurpak", name: "Lurpak Smør", brand: null }],
      brand: "Lurpak",
    });

    const settings: AppSettingsDto = {
      defaultChainIds: ["rema-1000", "netto"],
      includeNonFood: false,
      tripPlanPriorityMode: "max_coverage_then_lowest_total",
      tripPlanMaxChains: 2,
      updatedAt: "2026-11-30T10:00:00.000Z",
    };

    const stubFetch: typeof fetch = async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();
      record(`${method} ${url.pathname}`);

      if (url.pathname === "/api/sync/status") {
        return jsonResponse({
          ...syncStatusFixture,
          lastSuccessfulSyncAt:
            syncVersion === 1
              ? "2026-11-30T10:00:00.000Z"
              : "2026-11-30T12:00:00.000Z",
        });
      }
      if (url.pathname === "/api/chains") return jsonResponse({ chains: chainsFixture });
      if (url.pathname === "/api/categories") return jsonResponse({ categories: categoriesFixture });
      if (url.pathname === "/api/settings") return jsonResponse(settings);
      if (url.pathname === "/api/offers") {
        const groups: ProductOfferGroupDto[] = [
          {
            productId: "prod:lurpak",
            productName: syncVersion === 1 ? "Lurpak Smør" : "Lurpak Smør Opdateret",
            brand: "Lurpak",
            categoryId: "maelk-og-mejeri",
            categoryName: "Mælk & mejeri",
            categorySortOrder: 6,
            bestOffer: {
              ...lurpakOffer,
              totalPrice: syncVersion === 1 ? 12 : 10,
            },
            alternativeOffers: [],
            offerCount: 1,
            chainCount: 1,
          },
        ];
        return jsonResponse({
          groups,
          meta: { window: "current", sort: "category", totalGroups: 1, totalOffers: 1 },
        } satisfies OffersResponse);
      }
      if (url.pathname === "/api/products") {
        const products: ProductSummaryDto[] = [
          {
            id: "prod:lurpak",
            name: syncVersion === 1 ? "Lurpak Smør" : "Lurpak Smør Opdateret",
            brand: "Lurpak",
            categoryId: "maelk-og-mejeri",
            categoryName: "Mælk & mejeri",
            standardUnit: "kg",
            itemTypeId: null,
            itemTypeName: null,
          },
        ];
        return jsonResponse({ products });
      }
      if (url.pathname === "/api/products/prod%3Alurpak/history") {
        const history: ProductPriceHistoryResponse = {
          productId: "prod:lurpak",
          productName: syncVersion === 1 ? "Lurpak Smør" : "Lurpak Smør Opdateret",
          brand: "Lurpak",
          categoryId: "maelk-og-mejeri",
          categoryName: "Mælk & mejeri",
          summary: {
            standardUnit: "kg",
            medianUnitPrice: syncVersion === 1 ? 60 : 50,
            minUnitPrice: 40,
            maxUnitPrice: 70,
            dataPointCount: 3,
            minimumDataPoints: 3,
            hasSufficientHistory: true,
            windowStart: "2025-11-30T10:00:00.000Z",
            windowEnd: "2026-11-30T10:00:00.000Z",
          },
          points: [],
        };
        return jsonResponse(history);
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
      if (url.pathname === "/api/watches") {
        return jsonResponse({ watches: [] });
      }
      if (url.pathname === "/api/watch-matches") {
        return jsonResponse({
          matches: [],
          unreadCount: syncVersion === 1 ? 0 : 2,
          totalCount: syncVersion === 1 ? 0 : 2,
        } satisfies WatchMatchesResponse);
      }
      if (url.pathname === "/api/sync" && method === "POST") {
        syncVersion = 2;
        return jsonResponse({ status: "completed" });
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();

    // Open Product history tab once via ProductDetailSheet (cached) and open Watches tab once (fetches /api/products)
    await user.click(screen.getByText("Lurpak Smør").closest("article")!);
    const dialog1 = await screen.findByRole("dialog", {
      name: /Lurpak Smør/i,
    });
    await user.click(
      within(dialog1).getByRole("tab", { name: "Prishistorik" }),
    );
    expect(await within(dialog1).findByText("60,00 kr/kg")).toBeInTheDocument();
    await user.click(within(dialog1).getByRole("button", { name: "Luk" }));

    await user.click(screen.getByRole("tab", { name: /nye fund/i }));
    await waitFor(() => {
      expect(calls["GET /api/products"]).toBe(1);
    });
    await user.click(screen.getByRole("tab", { name: /^tilbud$/i }));

    const beforeSync = { ...calls };

    // Trigger manual sync via Settings -> Kædestatus -> Opdater tilbud nu
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    const syncDialog = await screen.findByRole("dialog", {
      name: "Indstillinger",
    });
    await user.click(
      within(syncDialog).getByRole("tab", { name: "Kædestatus" }),
    );
    await user.click(
      within(syncDialog).getByRole("button", { name: "Opdater tilbud nu" }),
    );
    await user.click(within(syncDialog).getByRole("button", { name: "Luk" }));

    expect(
      await screen.findByText("Lurpak Smør Opdateret"),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(calls["GET /api/sync/status"]).toBe((beforeSync["GET /api/sync/status"] ?? 0) + 1);
      expect(calls["GET /api/offers"]).toBe((beforeSync["GET /api/offers"] ?? 0) + 1);
      expect(calls["GET /api/shopping-list"]).toBe((beforeSync["GET /api/shopping-list"] ?? 0) + 1);
      expect(calls["GET /api/watch-matches"]).toBe((beforeSync["GET /api/watch-matches"] ?? 0) + 1);
    });
    // Products query was invalidated (marked stale) and refetches when navigating back to Watches
    expect(calls["GET /api/products"]).toBe(beforeSync["GET /api/products"]);
    await user.click(screen.getByRole("tab", { name: /nye fund/i }));
    await waitFor(() => {
      expect(calls["GET /api/products"]).toBe((beforeSync["GET /api/products"] ?? 0) + 1);
    });
    await user.click(screen.getByRole("tab", { name: /^tilbud$/i }));
    // Watches rules were not modified by sync
    expect(calls["GET /api/watches"]).toBe(beforeSync["GET /api/watches"]);
    // Unread Watch Match badge reflects post-sync matches
    expect(screen.getByRole("tab", { name: /nye fund/i })).toHaveTextContent("2");

    // Reopen Product history tab -> invalidated by sync, so refetches fresh 50,00 kr/kg
    await user.click(
      screen.getByText("Lurpak Smør Opdateret").closest("article")!,
    );
    const dialog2 = await screen.findByRole("dialog", {
      name: /Lurpak Smør Opdateret/i,
    });
    await user.click(
      within(dialog2).getByRole("tab", { name: "Prishistorik" }),
    );
    expect(await within(dialog2).findByText("50,00 kr/kg")).toBeInTheDocument();
    expect(calls["GET /api/products/prod%3Alurpak/history"]).toBe(2);
  });

  it("invalidates Alias Rules on delete without refetching Offers, Products, or Shopping List, and invalidates all affected queries on reassignment", async () => {
    const user = userEvent.setup();
    const calls: Record<string, number> = {};
    const record = (key: string) => {
      calls[key] = (calls[key] ?? 0) + 1;
    };

    const specialOffer = makeOffer({
      id: "rema-special",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      title: "Gårdens Specialitet",
      totalPrice: 22,
      products: [{ id: "prod:special", name: "Gårdens Specialitet", brand: null }],
      categoryId: "maelk-og-mejeri",
      categoryName: "Mælk & mejeri",
    });

    let rules: AliasRuleDto[] = [
      {
        id: 10,
        ruleType: "category_reassignment",
        matchScope: "product_key",
        matchKey: "special",
        sourceLabel: "Gårdens Specialitet",
        sourceProductId: "prod:special",
        targetProductId: "prod:special",
        targetProductName: "Gårdens Specialitet",
        targetCategoryId: "ost",
        targetCategoryName: "Ost",
        createdAt: "2026-11-30T10:00:00.000Z",
        updatedAt: "2026-11-30T10:00:00.000Z",
      },
    ];
    let currentCategoryName = "Mælk & mejeri";
    let currentCategoryId = "maelk-og-mejeri";

    const settings: AppSettingsDto = {
      defaultChainIds: ["rema-1000", "netto"],
      includeNonFood: false,
      tripPlanPriorityMode: "max_coverage_then_lowest_total",
      tripPlanMaxChains: 2,
      updatedAt: "2026-11-30T10:00:00.000Z",
    };

    const stubFetch: typeof fetch = async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();
      record(`${method} ${url.pathname}`);

      if (url.pathname === "/api/sync/status") return jsonResponse(syncStatusFixture);
      if (url.pathname === "/api/chains") return jsonResponse({ chains: chainsFixture });
      if (url.pathname === "/api/categories") return jsonResponse({ categories: categoriesFixture });
      if (url.pathname === "/api/settings") return jsonResponse(settings);
      if (url.pathname === "/api/offers") {
        return jsonResponse({
          groups: [
            {
              productId: "prod:special",
              productName: "Gårdens Specialitet",
              brand: null,
              categoryId: currentCategoryId,
              categoryName: currentCategoryName,
              categorySortOrder: 6,
              bestOffer: {
                ...specialOffer,
                categoryId: currentCategoryId,
                categoryName: currentCategoryName,
              },
              alternativeOffers: [],
              offerCount: 1,
              chainCount: 1,
            },
          ],
          meta: { window: "current", sort: "category", totalGroups: 1, totalOffers: 1 },
        } satisfies OffersResponse);
      }
      if (url.pathname === "/api/products") {
        return jsonResponse({
          products: [
            {
              id: "prod:special",
              name: "Gårdens Specialitet",
              brand: null,
              categoryId: currentCategoryId,
              categoryName: currentCategoryName,
              standardUnit: "kg",
            },
          ],
        });
      }
      if (url.pathname === "/api/products/prod%3Aspecial/history") {
        return jsonResponse({
          productId: "prod:special",
          productName: "Gårdens Specialitet",
          brand: null,
          categoryId: currentCategoryId,
          categoryName: currentCategoryName,
          summary: {
            standardUnit: "kg",
            medianUnitPrice: 50,
            minUnitPrice: 50,
            maxUnitPrice: 50,
            dataPointCount: 3,
            minimumDataPoints: 3,
            hasSufficientHistory: true,
            windowStart: "2025-11-30T10:00:00.000Z",
            windowEnd: "2026-11-30T10:00:00.000Z",
          },
          points: [],
        } satisfies ProductPriceHistoryResponse);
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
        });
      }
      if (url.pathname === "/api/alias-rules" && method === "GET") {
        return jsonResponse({ rules } satisfies AliasRulesResponse);
      }
      if (url.pathname === "/api/alias-rules/10" && method === "DELETE") {
        rules = rules.filter((r) => r.id !== 10);
        return jsonResponse({ deleted: true, id: 10 });
      }
      if (url.pathname === "/api/alias-rules/reassign" && method === "POST") {
        currentCategoryId = "ost";
        currentCategoryName = "Ost";
        const newRule: AliasRuleDto = {
          id: 11,
          ruleType: "category_reassignment",
          matchScope: "product_key",
          matchKey: "special",
          sourceLabel: "Gårdens Specialitet",
          sourceProductId: "prod:special",
          targetProductId: "prod:special",
          targetProductName: "Gårdens Specialitet",
          targetCategoryId: "ost",
          targetCategoryName: "Ost",
          createdAt: "2026-11-30T10:05:00.000Z",
          updatedAt: "2026-11-30T10:05:00.000Z",
        };
        rules = [newRule];
        return jsonResponse(
          {
            rule: newRule,
            affectedOfferCount: 1,
            targetProductId: "prod:special",
            targetCategoryId: "ost",
          } satisfies AliasRuleMutationResponse,
          201,
        );
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);
    expect(await screen.findByText("Gårdens Specialitet")).toBeInTheDocument();

    // Open history tab once via detail sheet so it's cached
    await user.click(screen.getByText("Gårdens Specialitet").closest("article")!);
    const historyDialog1 = await screen.findByRole("dialog", {
      name: /Gårdens Specialitet/i,
    });
    await user.click(
      within(historyDialog1).getByRole("tab", { name: "Prishistorik" }),
    );
    expect(
      await within(historyDialog1).findByText("12 mdr. median"),
    ).toBeInTheDocument();
    await user.click(within(historyDialog1).getByRole("button", { name: "Luk" }));

    // Open Settings -> Aliasregler tab -> fetches GET /api/alias-rules once
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    const rulesDialog = await screen.findByRole("dialog", {
      name: "Indstillinger",
    });
    await user.click(
      within(rulesDialog).getByRole("tab", { name: "Aliasregler" }),
    );
    expect(
      await within(rulesDialog).findByText("Gårdens Specialitet"),
    ).toBeInTheDocument();

    const beforeDelete = { ...calls };

    // Delete Alias Rule -> invalidates ONLY Alias Rules (refetches GET /api/alias-rules, NOT offers/products/shopping-list)
    await user.click(within(rulesDialog).getByRole("button", { name: "Slet" }));
    expect(
      await within(rulesDialog).findByText(/Ingen gemte aliasregler endnu/i),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(calls["GET /api/alias-rules"]).toBe(
        (beforeDelete["GET /api/alias-rules"] ?? 0) + 1,
      );
    });
    expect(calls["GET /api/offers"]).toBe(beforeDelete["GET /api/offers"]);
    expect(calls["GET /api/products"]).toBe(beforeDelete["GET /api/products"]);
    expect(calls["GET /api/shopping-list"]).toBe(beforeDelete["GET /api/shopping-list"]);

    await user.click(within(rulesDialog).getByRole("button", { name: "Luk" }));

    // Open Ret match inside detail sheet (loads products) and reassign category -> invalidates Offers, Products, Product history, Shopping List, Alias Rules
    const card = screen.getByText("Gårdens Specialitet").closest("article")!;
    await user.click(card);
    const specialDetailForEdit = await screen.findByRole("dialog", {
      name: /Gårdens Specialitet/i,
    });
    await user.click(
      within(specialDetailForEdit).getByRole("button", {
        name: /flere handlinger/i,
      }),
    );
    await user.click(
      within(specialDetailForEdit).getByRole("menuitem", { name: "Ret match" }),
    );
    await waitFor(() => {
      expect(calls["GET /api/products"]).toBe(1);
    });

    const beforeReassign = { ...calls };
    await user.selectOptions(
      within(specialDetailForEdit).getByLabelText("Ny kategori"),
      "ost",
    );
    await user.click(
      within(specialDetailForEdit).getByRole("button", { name: "Gem kategori" }),
    );

    await waitFor(() => {
      expect(within(specialDetailForEdit).getByText("Ost")).toBeInTheDocument();
      expect(calls["GET /api/offers"]).toBe((beforeReassign["GET /api/offers"] ?? 0) + 1);
      expect(calls["GET /api/products"]).toBe((beforeReassign["GET /api/products"] ?? 0) + 1);
      expect(calls["GET /api/shopping-list"]).toBe(
        (beforeReassign["GET /api/shopping-list"] ?? 0) + 1,
      );
    });
    await user.click(
      within(specialDetailForEdit).getByRole("button", { name: "Luk" }),
    );

    // Reopen Settings -> Aliasregler tab -> refetches invalidated GET /api/alias-rules and shows new rule
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    const rulesDialog2 = await screen.findByRole("dialog", {
      name: "Indstillinger",
    });
    await user.click(
      within(rulesDialog2).getByRole("tab", { name: "Aliasregler" }),
    );
    expect(
      await within(rulesDialog2).findByText("Gårdens Specialitet"),
    ).toBeInTheDocument();
    expect(calls["GET /api/alias-rules"]).toBe(
      (beforeReassign["GET /api/alias-rules"] ?? 0) + 1,
    );
    await user.click(within(rulesDialog2).getByRole("button", { name: "Luk" }));

    // Reopen Product history tab -> invalidated by reassignment, so refetches fresh category
    await user.click(screen.getByText("Gårdens Specialitet").closest("article")!);
    const historyDialog2 = await screen.findByRole("dialog", {
      name: /Gårdens Specialitet/i,
    });
    await user.click(
      within(historyDialog2).getByRole("tab", { name: "Prishistorik" }),
    );
    expect(
      await within(historyDialog2).findByText("12 mdr. median"),
    ).toBeInTheDocument();
    expect(within(historyDialog2).getByText("Ost")).toBeInTheDocument();
    await waitFor(() => {
      expect(calls["GET /api/products/prod%3Aspecial/history"]).toBe(2);
    });
  });

  it("invalidates Watches, Watch Matches, Shopping List, and active Trip Plan across Settings, Shopping List, Watch, and Watch Match mutations", async () => {
    const user = userEvent.setup();
    const calls: Record<string, number> = {};
    const record = (key: string) => {
      calls[key] = (calls[key] ?? 0) + 1;
    };

    let settings: AppSettingsDto = {
      defaultChainIds: ["rema-1000", "netto"],
      includeNonFood: false,
      tripPlanPriorityMode: "max_coverage_then_lowest_total",
      tripPlanMaxChains: 2,
      updatedAt: "2026-11-30T10:00:00.000Z",
    };

    let entries: ShoppingListEntryDto[] = [];
    let watches: WatchDto[] = [
      {
        id: 1,
        name: "Billig Lurpak",
        targetType: "keyword",
        targetProductId: null,
        targetProductName: null,
        targetCategoryId: null,
        targetCategoryName: null,
        targetItemTypeId: null,
        targetItemTypeName: null,
        targetQuery: "lurpak",
        conditionType: "any",
        thresholdValue: null,
        thresholdUnit: null,
        chainIds: null,
        isActive: true,
        createdAt: "2026-11-30T10:00:00.000Z",
        updatedAt: "2026-11-30T10:00:00.000Z",
      },
    ];
    let matches: WatchMatchDto[] = [
      {
        id: 101,
        watchId: 1,
        watchName: "Billig Lurpak",
        watchTargetType: "keyword",
        watchItemTypeName: null,
        watchConditionType: "any",
        watchThresholdValue: null,
        watchThresholdUnit: null,
        offerId: "rema-lurpak",
        offer: {
          id: "rema-lurpak",
          chainId: "rema-1000",
          chainName: "REMA 1000",
          chainColor: "#014693",
          title: "Lurpak Smør",
          description: null,
          totalPrice: 12,
          currency: "DKK",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          isNonFood: false,
          isUpcoming: false,
          isExpired: false,
          productId: "prod:lurpak",
          productName: "Lurpak Smør",
          brand: "Lurpak",
          categoryId: "maelk-og-mejeri",
          categoryName: "Mælk & mejeri",
          unitPriceMin: 60,
          unitPriceMax: 60,
          standardUnit: "kg",
          minBuyQuantity: 1,
          packSizeDisplay: "200 g",
          nonMemberPrice: null,
          memberRequirement: null,
        },
        isSeen: false,
        seenAt: null,
        matchedAt: "2026-11-30T10:00:00.000Z",
      },
    ];

    const stubFetch: typeof fetch = async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();
      record(`${method} ${url.pathname}`);

      if (url.pathname === "/api/sync/status") return jsonResponse(syncStatusFixture);
      if (url.pathname === "/api/chains") return jsonResponse({ chains: chainsFixture });
      if (url.pathname === "/api/categories") return jsonResponse({ categories: categoriesFixture });
      if (url.pathname === "/api/settings") {
        if (method === "PATCH") {
          const patch = JSON.parse(String(init?.body ?? "{}")) as UpdateAppSettingsRequest;
          settings = { ...settings, ...patch };
        }
        return jsonResponse(settings);
      }
      if (url.pathname === "/api/offers") {
        return jsonResponse({
          groups: [],
          meta: { window: "current", sort: "category", totalGroups: 0, totalOffers: 0 },
        } satisfies OffersResponse);
      }
      if (url.pathname === "/api/products") {
        return jsonResponse({ products: [] });
      }
      if (url.pathname === "/api/shopping-list" && method === "GET") {
        return jsonResponse({
          entries,
          summary: {
            totalEntries: entries.length,
            uncheckedEntries: entries.filter((e) => !e.checked).length,
            checkedEntries: entries.filter((e) => e.checked).length,
            offerEntries: entries.filter((e) => e.kind === "offer").length,
            freeTextEntries: entries.filter((e) => e.kind === "free_text").length,
            warningCount: 0,
          },
        } satisfies ShoppingListResponse);
      }
      if (url.pathname === "/api/shopping-list" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { label: string };
        const entry: ShoppingListEntryDto = {
          id: entries.length + 1,
          kind: "free_text",
          label: body.label,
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
          createdAt: "2026-11-30T10:05:00.000Z",
          updatedAt: "2026-11-30T10:05:00.000Z",
        };
        entries = [...entries, entry];
        return jsonResponse(entry, 201);
      }
      if (url.pathname === "/api/watches" && method === "GET") {
        return jsonResponse({ watches });
      }
      if (url.pathname === "/api/watches" && method === "POST") {
        const created: WatchDto = {
          id: 2,
          name: "kaffe",
          targetType: "keyword",
          targetProductId: null,
          targetProductName: null,
          targetCategoryId: null,
          targetCategoryName: null,
          targetItemTypeId: null,
          targetItemTypeName: null,
          targetQuery: "kaffe",
          conditionType: "any",
          thresholdValue: null,
          thresholdUnit: null,
          chainIds: null,
          isActive: true,
          createdAt: "2026-11-30T10:06:00.000Z",
          updatedAt: "2026-11-30T10:06:00.000Z",
        };
        watches = [created, ...watches];
        return jsonResponse(created, 201);
      }
      if (url.pathname === "/api/watches/2" && method === "DELETE") {
        watches = watches.filter((w) => w.id !== 2);
        return jsonResponse({ deleted: true, id: 2 });
      }
      if (url.pathname === "/api/watch-matches" && method === "GET") {
        return jsonResponse({
          matches,
          unreadCount: matches.filter((m) => !m.isSeen).length,
          totalCount: matches.length,
        } satisfies WatchMatchesResponse);
      }
      if (url.pathname === "/api/watch-matches/101/seen" && method === "PATCH") {
        matches = matches.map((m) => (m.id === 101 ? { ...m, isSeen: true } : m));
        return jsonResponse(matches[0]);
      }
      if (url.pathname === "/api/watch-matches/101/to-shopping-list" && method === "POST") {
        const entry: ShoppingListEntryDto = {
          id: 99,
          kind: "offer",
          label: "Lurpak Smør",
          quantity: 1,
          checked: false,
          selectedOfferId: "rema-lurpak",
          productId: "prod:lurpak",
          productName: "Lurpak Smør",
          brand: "Lurpak",
          categoryId: "maelk-og-mejeri",
          categoryName: "Mælk & mejeri",
          selectedOffer: matches[0]!.offer,
          nextWeekWarning: null,
          createdAt: "2026-11-30T10:07:00.000Z",
          updatedAt: "2026-11-30T10:07:00.000Z",
        };
        entries = [...entries, entry];
        return jsonResponse({ entry, created: true, match: matches[0] }, 201);
      }
      if (url.pathname === "/api/trip-plan/optimize" && method === "POST") {
        return jsonResponse({
          status: "optimal",
          priorityMode: settings.tripPlanPriorityMode,
          maxChains: settings.tripPlanMaxChains,
          effectiveMaxChains: 2,
          eligibleChainIds: settings.defaultChainIds,
          includeNonFood: settings.includeNonFood,
          evaluatedSubsetCount: 1,
          totalOfferEntryCount: entries.filter((e) => e.kind === "offer").length,
          freeTextEntryCount: entries.filter((e) => e.kind === "free_text").length,
          fullCoverageFeasible: true,
          minChainsForFullCoverage: 1,
          recommendedPlan: {
            chainIds: [],
            chains: [],
            chainGroups: [],
            coveredEntryCount: 0,
            totalOfferEntryCount: 0,
            uncoveredEntryCount: 0,
            coverageRatio: 1,
            isFullCoverage: true,
            grandTotal: 0,
            selectedBaselineTotal: 0,
            savingsVsSelected: 0,
            uncoveredEntries: [],
          },
          alternatives: [],
          uncoveredEntries: [],
          freeTextEntries: entries
            .filter((e) => e.kind === "free_text")
            .map((e) => ({
              shoppingListEntryId: e.id,
              label: e.label,
              quantity: e.quantity,
            })),
        } satisfies OptimizeTripPlanResponse);
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);
    await screen.findByRole("tab", { name: /nye fund/i });

    // 1. Go to Indkøbsplan tab -> computes Trip Plan
    await user.click(screen.getByRole("tab", { name: /indkøbsplan/i }));
    await waitFor(() => {
      expect(calls["POST /api/trip-plan/optimize"]).toBe(1);
    });

    // 2. While Trip Plan is active, change Settings (toggle includeNonFood) -> updates Offers, Shopping List, and active Trip Plan
    const beforeSettings = { ...calls };
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    const settingsDialog = await screen.findByRole("dialog", { name: "Indstillinger" });
    await user.click(within(settingsDialog).getByLabelText(/vis nonfood-tilbud/i));
    await user.click(within(settingsDialog).getByRole("button", { name: "Gem indstillinger" }));

    await waitFor(() => {
      expect(calls["GET /api/shopping-list"]).toBe(
        (beforeSettings["GET /api/shopping-list"] ?? 0) + 1,
      );
      expect(calls["POST /api/trip-plan/optimize"]).toBe(
        (beforeSettings["POST /api/trip-plan/optimize"] ?? 0) + 1,
      );
    });
    // Switching back to Tilbud fetches Offers for the updated Settings key (includeNonFood=true)
    await user.click(screen.getByRole("tab", { name: /^tilbud$/i }));
    await waitFor(() => {
      expect(calls["GET /api/offers"]).toBe((beforeSettings["GET /api/offers"] ?? 0) + 1);
    });

    // 3. Switch to Indkøbsliste, add free-text item -> invalidates Shopping List & stale Trip Plan
    await user.click(screen.getByRole("tab", { name: /indkøbsliste/i }));
    const beforeAdd = { ...calls };
    await user.type(screen.getByLabelText(/tilføj fritekst-vare/i), "Sødmælk");
    await user.click(screen.getByRole("button", { name: /^tilføj$/i }));

    expect(await screen.findByText("Sødmælk")).toBeInTheDocument();
    expect(calls["GET /api/shopping-list"]).toBe(
      (beforeAdd["GET /api/shopping-list"] ?? 0) + 1,
    );
    // Trip Plan not refetched while hidden, but invalidated so revisiting it recomputes!
    expect(calls["POST /api/trip-plan/optimize"]).toBe(
      beforeAdd["POST /api/trip-plan/optimize"],
    );

    await user.click(screen.getByRole("tab", { name: /indkøbsplan/i }));
    expect(await screen.findByText("Sødmælk")).toBeInTheDocument();
    expect(calls["POST /api/trip-plan/optimize"]).toBe(
      (beforeAdd["POST /api/trip-plan/optimize"] ?? 0) + 1,
    );

    // Revisiting Indkøbsplan without changes serves from cache
    await user.click(screen.getByRole("tab", { name: /indkøbsliste/i }));
    await user.click(screen.getByRole("tab", { name: /indkøbsplan/i }));
    expect(calls["POST /api/trip-plan/optimize"]).toBe(
      (beforeAdd["POST /api/trip-plan/optimize"] ?? 0) + 1,
    );

    // 4. Switch to Nye fund -> test Watch create (only Watches), Watch delete (Watches + Watch Matches), Watch Match seen (Watch Matches), and convert-to-shopping-list (Shopping List)
    const mainNav = screen.getByRole("tablist", { name: /hovednavigation/i });
    await user.click(within(mainNav).getByRole("tab", { name: /nye fund/i }));

    const subTablist = await screen.findByRole("tablist", {
      name: /nye fund og overvågninger/i,
    });
    await user.click(
      within(subTablist).getByRole("tab", { name: /overvågninger/i }),
    );

    const beforeCreateWatch = { ...calls };
    await user.click(
      screen.getByRole("button", { name: /\+ ny overvågning/i }),
    );
    const createDialog = await screen.findByRole("dialog", {
      name: /ny overvågning/i,
    });
    await user.type(within(createDialog).getByLabelText(/søgeord/i), "kaffe");
    await user.click(
      within(createDialog).getByRole("button", { name: /opret overvågning/i }),
    );
    expect(await screen.findByText("kaffe")).toBeInTheDocument();
    expect(calls["GET /api/watches"]).toBe((beforeCreateWatch["GET /api/watches"] ?? 0) + 1);
    expect(calls["GET /api/watch-matches"]).toBe(beforeCreateWatch["GET /api/watch-matches"]);

    const beforeDeleteWatch = { ...calls };
    const kaffeRow = screen.getByText("kaffe").closest("li")!;
    await user.click(
      within(kaffeRow).getByRole("button", { name: /handlinger for kaffe/i }),
    );
    await user.click(
      within(within(kaffeRow).getByRole("menu")).getByRole("menuitem", {
        name: /slet/i,
      }),
    );
    await waitFor(() => {
      expect(screen.queryByText("kaffe")).not.toBeInTheDocument();
      expect(calls["GET /api/watches"]).toBe((beforeDeleteWatch["GET /api/watches"] ?? 0) + 1);
      expect(calls["GET /api/watch-matches"]).toBe(
        (beforeDeleteWatch["GET /api/watch-matches"] ?? 0) + 1,
      );
    });

    await user.click(
      within(subTablist).getByRole("tab", { name: /nye fund/i }),
    );

    const beforeSeen = { ...calls };
    await user.click(screen.getByRole("button", { name: /^set$/i }));
    await waitFor(() => {
      expect(calls["GET /api/watch-matches"]).toBe((beforeSeen["GET /api/watch-matches"] ?? 0) + 1);
    });

    const beforeConvert = { ...calls };
    await user.click(
      screen.getByRole("button", { name: /tilføj.*indkøbsliste/i }),
    );
    await waitFor(() => {
      expect(calls["GET /api/shopping-list"]).toBe(
        (beforeConvert["GET /api/shopping-list"] ?? 0) + 1,
      );
    });
  });
});
