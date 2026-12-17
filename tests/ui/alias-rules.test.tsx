// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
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
  MergeProductsRequest,
  OfferDto,
  OffersResponse,
  ProductOfferGroupDto,
  ReassignAliasRuleRequest,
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
  { id: "maelk-og-mejeri", name: "Mælk & mejeri", sortOrder: 6 },
  { id: "ost", name: "Ost", sortOrder: 8 },
  {
    id: "kolonial-og-konserves",
    name: "Kolonial & konserves",
    sortOrder: 14,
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
    offersCount: 3,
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
    categoryId: "maelk-og-mejeri",
    categoryName: "Mælk & mejeri",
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

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("Alias Rules Danish UI seam (Ticket #6)", () => {
  it("supports 1-click Product merge, Category & Offer reassignment, and viewing/deleting Alias Rules", async () => {
    const user = userEvent.setup();

    const havredrikOffer = makeOffer({
      id: "rema-havredrik",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      chainColor: "#014693",
      title: "Økologisk Havredrik Barista",
      totalPrice: 12,
      products: [{ id: "prod:havredrik-barista", name: "Økologisk Havredrik Barista", brand: null }],
      categoryId: "maelk-og-mejeri",
      categoryName: "Mælk & mejeri",
      unitPriceMin: 12,
      unitPriceMax: 12,
      standardUnit: "l",
      packSizeDisplay: "1 l",
    });

    const oatlyOffer = makeOffer({
      id: "netto-oatly",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      title: "Oatly iKaffe",
      totalPrice: 15,
      products: [{ id: "prod:oatly-ikaffe", name: "Oatly iKaffe", brand: null }],
      brand: "Oatly",
      categoryId: "maelk-og-mejeri",
      categoryName: "Mælk & mejeri",
      unitPriceMin: 15,
      unitPriceMax: 15,
      standardUnit: "l",
      packSizeDisplay: "1 l",
    });

    const specialOffer = makeOffer({
      id: "rema-special",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      chainColor: "#014693",
      title: "Gårdens Specialitet",
      totalPrice: 22,
      products: [{ id: "prod:gaardens-specialitet", name: "Gårdens Specialitet", brand: null }],
      categoryId: "kolonial-og-konserves",
      categoryName: "Kolonial & konserves",
      unitPriceMin: 88,
      unitPriceMax: 88,
      standardUnit: "kg",
      packSizeDisplay: "250 g",
    });

    let groupsState: ProductOfferGroupDto[] = [
      {
        productId: "prod:havredrik-barista",
        productName: "Økologisk Havredrik Barista",
        brand: null,
        categoryId: "maelk-og-mejeri",
        categoryName: "Mælk & mejeri",
        categorySortOrder: 6,
        bestOffer: havredrikOffer,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
      {
        productId: "prod:oatly-ikaffe",
        productName: "Oatly iKaffe",
        brand: "Oatly",
        categoryId: "maelk-og-mejeri",
        categoryName: "Mælk & mejeri",
        categorySortOrder: 6,
        bestOffer: oatlyOffer,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
      {
        productId: "prod:gaardens-specialitet",
        productName: "Gårdens Specialitet",
        brand: null,
        categoryId: "kolonial-og-konserves",
        categoryName: "Kolonial & konserves",
        categorySortOrder: 14,
        bestOffer: specialOffer,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
    ];

    let rulesState: AliasRuleDto[] = [];
    let nextRuleId = 1;
    const mergePayloads: MergeProductsRequest[] = [];
    const reassignPayloads: ReassignAliasRuleRequest[] = [];
    const deletedRuleIds: number[] = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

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
      if (url.startsWith("/api/offers")) {
        const response: OffersResponse = {
          groups: groupsState,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: groupsState.length,
            totalOffers: groupsState.reduce((acc, g) => acc + g.offerCount, 0),
          },
        };
        return jsonResponse(response);
      }
      if (url === "/api/alias-rules" && method === "GET") {
        const response: AliasRulesResponse = { rules: rulesState };
        return jsonResponse(response);
      }
      if (url === "/api/alias-rules/merge-products" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as MergeProductsRequest;
        mergePayloads.push(body);
        const source = groupsState.find((g) => g.productId === body.sourceProductId)!;
        const target = groupsState.find((g) => g.productId === body.targetProductId)!;
        const combinedOffers = [
          source.bestOffer,
          ...source.alternativeOffers,
          target.bestOffer,
          ...target.alternativeOffers,
        ].sort((a, b) => (a.unitPriceMin ?? 9999) - (b.unitPriceMin ?? 9999));

        const mergedTarget: ProductOfferGroupDto = {
          ...target,
          bestOffer: combinedOffers[0]!,
          alternativeOffers: combinedOffers.slice(1),
          offerCount: combinedOffers.length,
          chainCount: new Set(combinedOffers.map((o) => o.chainId)).size,
        };
        groupsState = groupsState
          .filter((g) => g.productId !== source.productId)
          .map((g) => (g.productId === target.productId ? mergedTarget : g));

        const rule: AliasRuleDto = {
          id: nextRuleId++,
          ruleType: "product_merge",
          matchScope: "product_key",
          matchKey: "oekologisk-havredrik-barista",
          sourceLabel: source.productName,
          sourceProductId: source.productId,
          targetProductId: target.productId,
          targetProductName: target.productName,
          targetCategoryId: null,
          targetCategoryName: null,
          createdAt: "2026-11-30T10:05:00.000Z",
          updatedAt: "2026-11-30T10:05:00.000Z",
        };
        rulesState = [rule, ...rulesState];
        return jsonResponse(
          {
            rule,
            affectedOfferCount: source.offerCount,
            targetProductId: target.productId,
            targetCategoryId: target.categoryId,
          } satisfies AliasRuleMutationResponse,
          201,
        );
      }
      if (url === "/api/alias-rules/reassign" && method === "POST") {
        const body = JSON.parse(
          String(init?.body ?? "{}"),
        ) as ReassignAliasRuleRequest;
        reassignPayloads.push(body);

        if (body.productId && body.targetCategoryId) {
          const cat = categoriesFixture.find(
            (c) => c.id === body.targetCategoryId,
          )!;
          const prod = groupsState.find((g) => g.productId === body.productId)!;
          groupsState = groupsState.map((g) =>
            g.productId === body.productId
              ? {
                  ...g,
                  categoryId: cat.id,
                  categoryName: cat.name,
                  categorySortOrder: cat.sortOrder,
                }
              : g,
          );
          const rule: AliasRuleDto = {
            id: nextRuleId++,
            ruleType: "category_reassignment",
            matchScope: "product_key",
            matchKey: "gaardens-specialitet",
            sourceLabel: prod.productName,
            sourceProductId: prod.productId,
            targetProductId: prod.productId,
            targetProductName: prod.productName,
            targetCategoryId: cat.id,
            targetCategoryName: cat.name,
            createdAt: "2026-11-30T10:06:00.000Z",
            updatedAt: "2026-11-30T10:06:00.000Z",
          };
          rulesState = [rule, ...rulesState];
          return jsonResponse(
            {
              rule,
              affectedOfferCount: 1,
              targetProductId: prod.productId,
              targetCategoryId: cat.id,
            } satisfies AliasRuleMutationResponse,
            201,
          );
        }

        return jsonResponse({ error: "Unsupported stub" }, 400);
      }
      if (url.startsWith("/api/alias-rules/") && method === "DELETE") {
        const id = Number.parseInt(url.split("/").pop() ?? "", 10);
        deletedRuleIds.push(id);
        rulesState = rulesState.filter((r) => r.id !== id);
        return jsonResponse({ deleted: true, id });
      }

      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    // Wait for initial 3 cards to render
    expect(
      await screen.findByText("Økologisk Havredrik Barista"),
    ).toBeInTheDocument();
    expect(screen.getByText("Oatly iKaffe")).toBeInTheDocument();
    expect(screen.getByText("Gårdens Specialitet")).toBeInTheDocument();

    // 1. 1-click Product merge: open Havredrik detail sheet -> ... -> Sammensmelt, then Sammensmelt on Oatly card
    const havredrikCard = screen
      .getByText("Økologisk Havredrik Barista")
      .closest("article")!;
    await user.click(havredrikCard);
    const havredrikDialog = await screen.findByRole("dialog", {
      name: /Økologisk Havredrik Barista/i,
    });
    await user.click(
      within(havredrikDialog).getByRole("button", { name: /flere handlinger/i }),
    );
    await user.click(
      within(havredrikDialog).getByRole("menuitem", { name: "Sammensmelt" }),
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      /Sammensmelt "Økologisk Havredrik Barista" med…/i,
    );
    expect(havredrikCard).toHaveAttribute("aria-current", "true");

    const oatlyCard = screen.getByText("Oatly iKaffe").closest("article")!;
    await user.click(
      within(oatlyCard).getByRole("button", { name: "Sammensmelt" }),
    );

    await waitFor(() => {
      expect(mergePayloads).toEqual([
        {
          sourceProductId: "prod:havredrik-barista",
          targetProductId: "prod:oatly-ikaffe",
        },
      ]);
    });

    // Collapsed immediately into Oatly iKaffe with +1 kæde metadata
    await waitFor(() => {
      expect(
        screen.queryByRole("heading", { name: "Økologisk Havredrik Barista" }),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByText(/\+1 kæde/i)).toBeInTheDocument();

    // 2. Category reassignment on Gårdens Specialitet via detail sheet -> ... -> Ret match
    const specialCard = screen
      .getByText("Gårdens Specialitet")
      .closest("article")!;
    await user.click(specialCard);
    const specialDialog = await screen.findByRole("dialog", {
      name: /Gårdens Specialitet/i,
    });
    await user.click(
      within(specialDialog).getByRole("button", { name: /flere handlinger/i }),
    );
    await user.click(
      within(specialDialog).getByRole("menuitem", { name: "Ret match" }),
    );
    await user.selectOptions(
      within(specialDialog).getByLabelText("Ny kategori"),
      "ost",
    );
    await user.click(
      within(specialDialog).getByRole("button", { name: "Gem kategori" }),
    );

    await waitFor(() => {
      expect(reassignPayloads).toEqual([
        {
          productId: "prod:gaardens-specialitet",
          targetCategoryId: "ost",
        },
      ]);
    });

    await waitFor(() => {
      expect(within(specialDialog).getByText("Ost")).toBeInTheDocument();
    });
    await user.click(within(specialDialog).getByRole("button", { name: "Luk" }));

    // 3. Open "Aliasregler" tab inside Settings, verify both rules appear, and delete one
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));

    const dialog = await screen.findByRole("dialog", { name: "Indstillinger" });
    await user.click(within(dialog).getByRole("tab", { name: "Aliasregler" }));
    expect(
      await within(dialog).findByText("Økologisk Havredrik Barista"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Oatly iKaffe")).toBeInTheDocument();
    expect(within(dialog).getByText("Gårdens Specialitet")).toBeInTheDocument();
    expect(within(dialog).getByText("Produktsammensmeltning")).toBeInTheDocument();
    expect(within(dialog).getByText("Kategoriskift")).toBeInTheDocument();

    const deleteButtons = within(dialog).getAllByRole("button", {
      name: "Slet",
    });
    expect(deleteButtons).toHaveLength(2);

    await user.click(deleteButtons[0]!);

    await waitFor(() => {
      expect(deletedRuleIds).toHaveLength(1);
    });
    await waitFor(() => {
      expect(
        within(dialog).getAllByRole("button", { name: "Slet" }),
      ).toHaveLength(1);
    });
  });

  it("reassigns an individual Offer to another canonical Product from the inline correction panel", async () => {
    const user = userEvent.setup();

    const lurpakOffer = makeOffer({
      id: "rema-lurpak",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      title: "Lurpak Smør",
      totalPrice: 12,
      products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: null }],
      categoryId: "maelk-og-mejeri",
      categoryName: "Mælk & mejeri",
      unitPriceMin: 60,
      unitPriceMax: 60,
      standardUnit: "kg",
      packSizeDisplay: "200 g",
    });

    const guldblokOffer = makeOffer({
      id: "netto-guldblok",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      title: "Mejeriet Guldblok",
      totalPrice: 11,
      products: [{ id: "prod:mejeriet-guldblok", name: "Mejeriet Guldblok", brand: null }],
      categoryId: "maelk-og-mejeri",
      categoryName: "Mælk & mejeri",
      unitPriceMin: 44,
      unitPriceMax: 44,
      standardUnit: "kg",
      packSizeDisplay: "250 g",
    });

    let groupsState: ProductOfferGroupDto[] = [
      {
        productId: "prod:lurpak-smoer",
        productName: "Lurpak Smør",
        brand: "Lurpak",
        categoryId: "maelk-og-mejeri",
        categoryName: "Mælk & mejeri",
        categorySortOrder: 6,
        bestOffer: lurpakOffer,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
      {
        productId: "prod:mejeriet-guldblok",
        productName: "Mejeriet Guldblok",
        brand: null,
        categoryId: "maelk-og-mejeri",
        categoryName: "Mælk & mejeri",
        categorySortOrder: 6,
        bestOffer: guldblokOffer,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
    ];

    const reassignPayloads: ReassignAliasRuleRequest[] = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(settingsFixture);
      if (url.startsWith("/api/offers")) {
        return jsonResponse({
          groups: groupsState,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: groupsState.length,
            totalOffers: groupsState.reduce((acc, g) => acc + g.offerCount, 0),
          },
        } satisfies OffersResponse);
      }
      if (url === "/api/alias-rules/reassign" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as ReassignAliasRuleRequest;
        reassignPayloads.push(body);
        groupsState = [
          {
            ...groupsState[0]!,
            bestOffer: guldblokOffer,
            alternativeOffers: [lurpakOffer],
            offerCount: 2,
            chainCount: 2,
          },
        ];
        return jsonResponse(
          {
            rule: {
              id: 1,
              ruleType: "offer_product_reassignment",
              matchScope: "title",
              matchKey: "mejeriet guldblok",
              sourceLabel: "Mejeriet Guldblok",
              sourceProductId: "prod:mejeriet-guldblok",
              targetProductId: "prod:lurpak-smoer",
              targetProductName: "Lurpak Smør",
              targetCategoryId: null,
              targetCategoryName: null,
              createdAt: "2026-11-30T10:10:00.000Z",
              updatedAt: "2026-11-30T10:10:00.000Z",
            },
            affectedOfferCount: 1,
            targetProductId: "prod:lurpak-smoer",
            targetCategoryId: "maelk-og-mejeri",
          } satisfies AliasRuleMutationResponse,
          201,
        );
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(await screen.findByText("Mejeriet Guldblok")).toBeInTheDocument();

    const guldblokCard = screen.getByText("Mejeriet Guldblok").closest("article")!;
    await user.click(guldblokCard);
    const guldblokDialog = await screen.findByRole("dialog", {
      name: /Mejeriet Guldblok/i,
    });
    await user.click(
      within(guldblokDialog).getByRole("button", { name: /flere handlinger/i }),
    );
    await user.click(
      within(guldblokDialog).getByRole("menuitem", { name: "Ret match" }),
    );
    await user.selectOptions(
      within(guldblokDialog).getByLabelText("Flyt tilbud til produkt"),
      "prod:lurpak-smoer",
    );
    await user.click(
      within(guldblokDialog).getByRole("button", { name: "Flyt tilbud" }),
    );

    await waitFor(() => {
      expect(reassignPayloads).toEqual([
        {
          offerId: "netto-guldblok",
          targetProductId: "prod:lurpak-smoer",
        },
      ]);
    });

    await waitFor(() => {
      expect(screen.getByText(/\+1 kæde/i)).toBeInTheDocument();
    });
  });

  it("reassigns an individual Offer's Category directly from the inline correction panel", async () => {
    const user = userEvent.setup();

    const specialOffer = makeOffer({
      id: "rema-special-cat",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      title: "Gårdens Specialitet",
      totalPrice: 22,
      products: [{ id: "prod:gaardens-specialitet", name: "Gårdens Specialitet", brand: null }],
      categoryId: "kolonial-og-konserves",
      categoryName: "Kolonial & konserves",
      unitPriceMin: 88,
      unitPriceMax: 88,
      standardUnit: "kg",
      packSizeDisplay: "250 g",
    });

    let groupsState: ProductOfferGroupDto[] = [
      {
        productId: "prod:gaardens-specialitet",
        productName: "Gårdens Specialitet",
        brand: null,
        categoryId: "kolonial-og-konserves",
        categoryName: "Kolonial & konserves",
        categorySortOrder: 14,
        bestOffer: specialOffer,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
    ];

    const reassignPayloads: ReassignAliasRuleRequest[] = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(settingsFixture);
      if (url.startsWith("/api/offers")) {
        return jsonResponse({
          groups: groupsState,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: groupsState.length,
            totalOffers: groupsState.reduce((acc, g) => acc + g.offerCount, 0),
          },
        } satisfies OffersResponse);
      }
      if (url === "/api/alias-rules/reassign" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as ReassignAliasRuleRequest;
        reassignPayloads.push(body);
        const cat = categoriesFixture.find((c) => c.id === body.targetCategoryId)!;
        groupsState = groupsState.map((g) => ({
          ...g,
          categoryId: cat.id,
          categoryName: cat.name,
          categorySortOrder: cat.sortOrder,
          bestOffer: {
            ...g.bestOffer,
            categoryId: cat.id,
            categoryName: cat.name,
          },
        }));
        return jsonResponse(
          {
            rule: {
              id: 1,
              ruleType: "category_reassignment",
              matchScope: "title",
              matchKey: "gårdens specialitet",
              sourceLabel: "Gårdens Specialitet",
              sourceProductId: "prod:gaardens-specialitet",
              targetProductId: null,
              targetProductName: null,
              targetCategoryId: cat.id,
              targetCategoryName: cat.name,
              createdAt: "2026-11-30T10:15:00.000Z",
              updatedAt: "2026-11-30T10:15:00.000Z",
            },
            affectedOfferCount: 1,
            targetProductId: "prod:gaardens-specialitet",
            targetCategoryId: cat.id,
          } satisfies AliasRuleMutationResponse,
          201,
        );
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(await screen.findByText("Gårdens Specialitet")).toBeInTheDocument();

    const card = screen.getByText("Gårdens Specialitet").closest("article")!;
    await user.click(card);
    const dialog = await screen.findByRole("dialog", {
      name: /Gårdens Specialitet/i,
    });
    await user.click(
      within(dialog).getByRole("button", { name: /flere handlinger/i }),
    );
    await user.click(within(dialog).getByRole("menuitem", { name: "Ret match" }));
    await user.selectOptions(
      within(dialog).getByLabelText("Gælder for"),
      "offer",
    );
    await user.selectOptions(within(dialog).getByLabelText("Ny kategori"), "ost");
    await user.click(within(dialog).getByRole("button", { name: "Gem kategori" }));

    await waitFor(() => {
      expect(reassignPayloads).toEqual([
        {
          offerId: "rema-special-cat",
          targetCategoryId: "ost",
        },
      ]);
    });

    await waitFor(() => {
      expect(within(dialog).getByText("Ost")).toBeInTheDocument();
    });
  });

  it("routes category changes on unlinked offer:* groups to offerId instead of sending productId", async () => {
    const user = userEvent.setup();

    const unlinkedOffer = makeOffer({
      id: "rema-unlinked-1",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      chainColor: "#014693",
      title: "Løst Tilbud",
      totalPrice: 19,
      products: [],
      categoryId: "kolonial-og-konserves",
      categoryName: "Kolonial & konserves",
    });

    let groupsState: ProductOfferGroupDto[] = [
      {
        productId: "offer:rema-unlinked-1",
        productName: "Løst Tilbud",
        brand: null,
        categoryId: "kolonial-og-konserves",
        categoryName: "Kolonial & konserves",
        categorySortOrder: 14,
        bestOffer: unlinkedOffer,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
    ];

    const reassignPayloads: ReassignAliasRuleRequest[] = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(settingsFixture);
      if (url.startsWith("/api/offers")) {
        return jsonResponse({
          groups: groupsState,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: groupsState.length,
            totalOffers: groupsState.reduce((acc, g) => acc + g.offerCount, 0),
          },
        } satisfies OffersResponse);
      }
      if (url === "/api/alias-rules/reassign" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as ReassignAliasRuleRequest;
        reassignPayloads.push(body);
        const cat = categoriesFixture.find((c) => c.id === body.targetCategoryId)!;
        groupsState = groupsState.map((g) => ({
          ...g,
          categoryId: cat.id,
          categoryName: cat.name,
          categorySortOrder: cat.sortOrder,
          bestOffer: {
            ...g.bestOffer,
            categoryId: cat.id,
            categoryName: cat.name,
          },
        }));
        return jsonResponse(
          {
            rule: {
              id: 1,
              ruleType: "category_reassignment",
              matchScope: "title",
              matchKey: "løst tilbud",
              sourceLabel: "Løst Tilbud",
              sourceProductId: null,
              targetProductId: null,
              targetProductName: null,
              targetCategoryId: cat.id,
              targetCategoryName: cat.name,
              createdAt: "2026-11-30T10:15:00.000Z",
              updatedAt: "2026-11-30T10:15:00.000Z",
            },
            affectedOfferCount: 1,
            targetProductId: null,
            targetCategoryId: cat.id,
          } satisfies AliasRuleMutationResponse,
          201,
        );
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(await screen.findByText("Løst Tilbud")).toBeInTheDocument();

    const card = screen.getByText("Løst Tilbud").closest("article")!;
    await user.click(card);
    const dialog = await screen.findByRole("dialog", { name: /Løst Tilbud/i });
    await user.click(
      within(dialog).getByRole("button", { name: /flere handlinger/i }),
    );
    const menu = within(dialog).getByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: "Sammensmelt" })).not.toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Ret match" }));
    expect(within(dialog).queryByLabelText("Gælder for")).not.toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText("Ny kategori"), "ost");
    await user.click(within(dialog).getByRole("button", { name: "Gem kategori" }));

    await waitFor(() => {
      expect(reassignPayloads).toEqual([
        {
          offerId: "rema-unlinked-1",
          targetCategoryId: "ost",
        },
      ]);
    });
  });

  it("loads GET /api/products lazily only when Alias Rule correction controls are opened and caches subsequent openings", async () => {
    const user = userEvent.setup();
    const productRequests: string[] = [];

    const oatlyOffer = makeOffer({
      id: "netto-oatly",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      title: "Oatly iKaffe",
      totalPrice: 15,
      products: [{ id: "prod:oatly-ikaffe", name: "Oatly iKaffe", brand: null }],
      brand: "Oatly",
      categoryId: "maelk-og-mejeri",
      categoryName: "Mælk & mejeri",
    });

    const havreOffer = makeOffer({
      id: "rema-havre",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      title: "Havredrik Barista",
      totalPrice: 12,
      products: [{ id: "prod:havredrik-barista", name: "Havredrik Barista", brand: null }],
      categoryId: "maelk-og-mejeri",
      categoryName: "Mælk & mejeri",
    });

    const groupsState: ProductOfferGroupDto[] = [
      {
        productId: "prod:oatly-ikaffe",
        productName: "Oatly iKaffe",
        brand: "Oatly",
        categoryId: "maelk-og-mejeri",
        categoryName: "Mælk & mejeri",
        categorySortOrder: 6,
        bestOffer: oatlyOffer,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
      {
        productId: "prod:havredrik-barista",
        productName: "Havredrik Barista",
        brand: null,
        categoryId: "maelk-og-mejeri",
        categoryName: "Mælk & mejeri",
        categorySortOrder: 6,
        bestOffer: havreOffer,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
    ];

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(settingsFixture);
      if (url.startsWith("/api/products")) {
        productRequests.push(url);
        return jsonResponse({
          products: [
            {
              id: "prod:oatly-ikaffe",
              name: "Oatly iKaffe",
              brand: "Oatly",
              categoryId: "maelk-og-mejeri",
              categoryName: "Mælk & mejeri",
              standardUnit: "l",
            },
            {
              id: "prod:havredrik-barista",
              name: "Havredrik Barista",
              brand: null,
              categoryId: "maelk-og-mejeri",
              categoryName: "Mælk & mejeri",
              standardUnit: "l",
            },
            {
              id: "prod:arla-letmaelk",
              name: "Arla Letmælk",
              brand: "Arla",
              categoryId: "maelk-og-mejeri",
              categoryName: "Mælk & mejeri",
              standardUnit: "l",
            },
          ],
        });
      }
      if (url.startsWith("/api/offers")) {
        return jsonResponse({
          groups: groupsState,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: groupsState.length,
            totalOffers: 2,
          },
        } satisfies OffersResponse);
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(await screen.findByText("Oatly iKaffe")).toBeInTheDocument();
    // Initial load must NOT request GET /api/products
    expect(productRequests).toHaveLength(0);

    // Open detail sheet then Ret match on Oatly card -> triggers GET /api/products once
    const oatlyCard = screen.getByText("Oatly iKaffe").closest("article")!;
    await user.click(oatlyCard);
    const oatlyDialog = await screen.findByRole("dialog", {
      name: /Oatly iKaffe/i,
    });
    expect(productRequests).toHaveLength(0);
    await user.click(
      within(oatlyDialog).getByRole("button", { name: /flere handlinger/i }),
    );
    await user.click(
      within(oatlyDialog).getByRole("menuitem", { name: "Ret match" }),
    );

    await waitFor(() => {
      expect(productRequests).toHaveLength(1);
    });
    const targetSelect = within(oatlyDialog).getByLabelText("Flyt tilbud til produkt");
    expect(
      await within(targetSelect).findByRole("option", {
        name: /Arla Letmælk/,
      }),
    ).toBeInTheDocument();

    // Close and open correction controls on another card -> served from cache (still 1 request)
    await user.click(within(oatlyDialog).getByRole("button", { name: "Luk" }));
    const havreCard = screen.getByText("Havredrik Barista").closest("article")!;
    await user.click(havreCard);
    const havreDialog = await screen.findByRole("dialog", {
      name: /Havredrik Barista/i,
    });
    await user.click(
      within(havreDialog).getByRole("button", { name: /flere handlinger/i }),
    );
    await user.click(
      within(havreDialog).getByRole("menuitem", { name: "Ret match" }),
    );

    const havreTargetSelect = within(havreDialog).getByLabelText("Flyt tilbud til produkt");
    expect(
      within(havreTargetSelect).getByRole("option", { name: /Arla Letmælk/ }),
    ).toBeInTheDocument();
    expect(productRequests).toHaveLength(1);
  });

  it("lazily mounts correction controls only on the opened card, excludes self from target products, and unmounts cleanly on close or merge", async () => {
    const user = userEvent.setup();

    const milkOffer = makeOffer({
      id: "rema-maelk",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      title: "Økologisk Sødmælk",
      totalPrice: 12,
      products: [{ id: "prod:soedmaelk", name: "Økologisk Sødmælk", brand: null }],
      categoryId: "maelk-og-mejeri",
      categoryName: "Mælk & mejeri",
    });

    const cheeseOffer = makeOffer({
      id: "netto-ost",
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      title: "Danbo Mellemlagret",
      totalPrice: 35,
      products: [{ id: "prod:danbo", name: "Danbo Mellemlagret", brand: null }],
      categoryId: "ost",
      categoryName: "Ost",
    });

    const groupsState: ProductOfferGroupDto[] = [
      {
        productId: "prod:soedmaelk",
        productName: "Økologisk Sødmælk",
        brand: null,
        categoryId: "maelk-og-mejeri",
        categoryName: "Mælk & mejeri",
        categorySortOrder: 6,
        bestOffer: milkOffer,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
      {
        productId: "prod:danbo",
        productName: "Danbo Mellemlagret",
        brand: null,
        categoryId: "ost",
        categoryName: "Ost",
        categorySortOrder: 8,
        bestOffer: cheeseOffer,
        alternativeOffers: [],
        offerCount: 1,
        chainCount: 1,
      },
    ];

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/sync/status")) return jsonResponse(syncStatusFixture);
      if (url.startsWith("/api/chains")) return jsonResponse({ chains: chainsFixture });
      if (url.startsWith("/api/categories")) return jsonResponse({ categories: categoriesFixture });
      if (url.startsWith("/api/settings")) return jsonResponse(settingsFixture);
      if (url.startsWith("/api/offers")) {
        return jsonResponse({
          groups: groupsState,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: groupsState.length,
            totalOffers: groupsState.length,
          },
        } satisfies OffersResponse);
      }
      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(await screen.findByText("Økologisk Sødmælk")).toBeInTheDocument();
    expect(screen.getByText("Danbo Mellemlagret")).toBeInTheDocument();

    // Closed cards must not mount any correction form controls
    expect(screen.queryByLabelText("Ny kategori")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Flyt tilbud til produkt"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Gem kategori" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Flyt tilbud" }),
    ).not.toBeInTheDocument();

    const milkCard = screen.getByText("Økologisk Sødmælk").closest("article")!;

    // Open detail sheet and Ret match on milkCard
    await user.click(milkCard);
    const milkDialog = await screen.findByRole("dialog", {
      name: /Økologisk Sødmælk/i,
    });
    expect(within(milkDialog).queryByLabelText("Ny kategori")).not.toBeInTheDocument();

    await user.click(
      within(milkDialog).getByRole("button", { name: /flere handlinger/i }),
    );
    await user.click(
      within(milkDialog).getByRole("menuitem", { name: "Ret match" }),
    );

    // Correction editor mounted inside milkDialog, excluding self from target products
    expect(within(milkDialog).getByLabelText("Ny kategori")).toHaveValue(
      "maelk-og-mejeri",
    );
    const targetProductSelect = within(milkDialog).getByLabelText(
      "Flyt tilbud til produkt",
    );
    expect(
      within(targetProductSelect).queryByRole("option", {
        name: /Økologisk Sødmælk/,
      }),
    ).not.toBeInTheDocument();
    expect(
      within(targetProductSelect).getByRole("option", {
        name: /Danbo Mellemlagret/,
      }),
    ).toBeInTheDocument();

    // Modify category without saving, then go back -> unmounts cleanly
    await user.selectOptions(
      within(milkDialog).getByLabelText("Ny kategori"),
      "ost",
    );
    await user.click(
      within(milkDialog).getByRole("button", { name: /tilbage/i }),
    );
    expect(
      within(milkDialog).queryByLabelText("Ny kategori"),
    ).not.toBeInTheDocument();

    // Reopening starts fresh at the product's current category
    await user.click(
      within(milkDialog).getByRole("button", { name: /flere handlinger/i }),
    );
    await user.click(
      within(milkDialog).getByRole("menuitem", { name: "Ret match" }),
    );
    expect(within(milkDialog).getByLabelText("Ny kategori")).toHaveValue(
      "maelk-og-mejeri",
    );

    // Returning back and starting + cancelling a merge closes the sheet cleanly
    await user.click(
      within(milkDialog).getByRole("button", { name: /tilbage/i }),
    );
    await user.click(
      within(milkDialog).getByRole("button", { name: /flere handlinger/i }),
    );
    await user.click(
      within(milkDialog).getByRole("menuitem", { name: "Sammensmelt" }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const mergeBanner = screen.getByRole("status");
    await user.click(
      within(mergeBanner).getByRole("button", { name: "Annuller" }),
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
