// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.js";
import {
  createAppQueryClient,
  shoppingListQueryPrefix,
  tripPlanQueryPrefix,
} from "../../src/client/query-client.js";
import type {
  AppSettingsDto,
  CategoryDto,
  ChainDto,
  ClearShoppingListResponse,
  CreateShoppingListEntryRequest,
  NextWeekWarningDto,
  OfferDto,
  OffersResponse,
  ProductOfferGroupDto,
  ShoppingListEntryDto,
  ShoppingListResponse,
  SyncStatusResponse,
  UpdateShoppingListEntryRequest,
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
  { id: "pasta-ris-og-korn", name: "Pasta, ris & korn", sortOrder: 13 },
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
  defaultChainIds: ["rema-1000", "netto", "lidl"],
  includeNonFood: false,
  tripPlanPriorityMode: "max_coverage_then_lowest_total",
  tripPlanMaxChains: 2,
  updatedAt: "2026-11-30T10:00:00.000Z",
};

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
  upcomingValidFrom: "2026-12-05T23:00:00.000Z",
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
  upcomingOfferId: "lidl:w50:gevalia",
  upcomingTitle: "Gevalia mellemristet kaffe",
  upcomingProductId: "prod:gevalia-kaffe",
  upcomingProductName: "Gevalia Mellemristet Kaffe",
  upcomingBrand: "Gevalia",
  upcomingChainId: "lidl",
  upcomingChainName: "Lidl",
  upcomingChainColor: "#0347A1",
  upcomingValidFrom: "2026-12-02T23:00:00.000Z",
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

const nettoLurpak = makeOffer({
  id: "netto:w49:lurpak",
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
  nextWeekWarning: exactProductWarning,
});

const remaLurpak = makeOffer({
  id: "rema:w49:lurpak",
  chainId: "rema-1000",
  chainName: "REMA 1000",
  chainColor: "#014693",
  title: "Lurpak smør",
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

const remaMerrild = makeOffer({
  id: "rema:w49:merrild",
  chainId: "rema-1000",
  chainName: "REMA 1000",
  chainColor: "#014693",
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

const lidlPasta = makeOffer({
  id: "lidl:w49:pasta",
  chainId: "lidl",
  chainName: "Lidl",
  chainColor: "#0347A1",
  title: "Barilla Pasta",
  totalPrice: 30,
  products: [{ id: "prod:barilla-pasta", name: "Barilla Pasta", brand: null }],
  brand: "Barilla",
  categoryId: "pasta-ris-og-korn",
  categoryName: "Pasta, ris & korn",
  unitPriceMin: 20,
  unitPriceMax: 20,
  standardUnit: "kg",
  minBuyQuantity: 3,
  packSizeDisplay: "3 x 500 g",
  nextWeekWarning: null,
});

const allOffersFixture = [nettoLurpak, remaLurpak, remaMerrild, lidlPasta];

const groupsFixture: ProductOfferGroupDto[] = [
  {
    productId: "prod:lurpak-smoer",
    productName: "Lurpak Smør",
    brand: "Lurpak",
    categoryId: "smoer-og-blandingsprodukter",
    categoryName: "Smør & blandingsprodukter",
    categorySortOrder: 7,
    bestOffer: nettoLurpak,
    alternativeOffers: [remaLurpak],
    offerCount: 2,
    chainCount: 2,
    nextWeekWarning: exactProductWarning,
  },
  {
    productId: "prod:merrild-kaffe",
    productName: "Merrild Mellemristet Kaffe",
    brand: "Merrild",
    categoryId: "kaffe-og-te",
    categoryName: "Kaffe & te",
    categorySortOrder: 11,
    bestOffer: remaMerrild,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
    nextWeekWarning: softCategoryWarning,
  },
  {
    productId: "prod:barilla-pasta",
    productName: "Barilla Pasta",
    brand: "Barilla",
    categoryId: "pasta-ris-og-korn",
    categoryName: "Pasta, ris & korn",
    categorySortOrder: 13,
    bestOffer: lidlPasta,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
    nextWeekWarning: null,
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createStatefulStubFetch() {
  let nextId = 1;
  let entries: ShoppingListEntryDto[] = [];

  function buildListResponse(): ShoppingListResponse {
    const sorted = [...entries].sort((a, b) => {
      if (a.checked !== b.checked) {
        return a.checked ? 1 : -1;
      }
      return a.id - b.id;
    });
    return {
      entries: sorted,
      summary: {
        totalEntries: sorted.length,
        uncheckedEntries: sorted.filter((e) => !e.checked).length,
        checkedEntries: sorted.filter((e) => e.checked).length,
        offerEntries: sorted.filter((e) => e.kind === "offer").length,
        freeTextEntries: sorted.filter((e) => e.kind === "free_text").length,
        warningCount: sorted.filter((e) => e.nextWeekWarning !== null).length,
      },
    };
  }

  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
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
      const response: OffersResponse = {
        groups: groupsFixture,
        meta: {
          window: "current",
          sort: "category",
          totalGroups: groupsFixture.length,
          totalOffers: allOffersFixture.length,
        },
      };
      return jsonResponse(response);
    }

    if (url.pathname === "/api/shopping-list" && method === "GET") {
      return jsonResponse(buildListResponse());
    }

    if (url.pathname === "/api/shopping-list" && method === "POST") {
      const body = JSON.parse(
        String(init?.body ?? "{}"),
      ) as CreateShoppingListEntryRequest;
      const nowIso = "2026-11-30T10:05:00.000Z";

      if (body.kind === "offer") {
        const offer = allOffersFixture.find((o) => o.id === body.selectedOfferId);
        if (!offer) {
          return jsonResponse({ error: "Not found" }, 404);
        }
        const existing = entries.find(
          (e) =>
            e.kind === "offer" &&
            !e.checked &&
            e.selectedOfferId === offer.id,
        );
        if (existing) {
          existing.quantity += body.quantity ?? 1;
          existing.updatedAt = nowIso;
          return jsonResponse(existing, 200);
        }
        const created: ShoppingListEntryDto = {
          id: nextId++,
          kind: "offer",
          label: offer.title,
          quantity: body.quantity ?? 1,
          checked: false,
          selectedOfferId: offer.id,
          productId: offer.products[0]?.id ?? null,
          productName: offer.products[0]?.name ?? null,
          brand: offer.brand,
          categoryId: offer.categoryId,
          categoryName: offer.categoryName,
          selectedOffer: {
            id: offer.id,
            chainId: offer.chainId,
            chainName: offer.chainName,
            chainColor: offer.chainColor,
            title: offer.title,
            description: offer.description,
            totalPrice: offer.totalPrice,
            currency: offer.currency,
            validFrom: offer.validFrom,
            validTo: offer.validTo,
            isNonFood: offer.isNonFood,
            isUpcoming: offer.isUpcoming,
            isExpired: offer.isExpired,
            unitPriceMin: offer.unitPriceMin,
            unitPriceMax: offer.unitPriceMax,
            standardUnit: offer.standardUnit,
            minBuyQuantity: offer.minBuyQuantity,
            packSizeDisplay: offer.packSizeDisplay,
            nonMemberPrice: null,
            memberRequirement: null,
          },
          nextWeekWarning: offer.nextWeekWarning ?? null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        entries.push(created);
        return jsonResponse(created, 201);
      }

      const created: ShoppingListEntryDto = {
        id: nextId++,
        kind: "free_text",
        label: body.label.trim(),
        quantity: body.quantity ?? 1,
        checked: false,
        selectedOfferId: null,
        productId: null,
        productName: null,
        brand: null,
        categoryId: null,
        categoryName: null,
        selectedOffer: null,
        nextWeekWarning: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      entries.push(created);
      return jsonResponse(created, 201);
    }

    const itemMatch = /^\/api\/shopping-list\/(\d+)$/.exec(url.pathname);
    if (itemMatch) {
      const id = Number(itemMatch[1]);
      const index = entries.findIndex((e) => e.id === id);
      if (index === -1) {
        return jsonResponse({ error: "Not found" }, 404);
      }
      if (method === "PATCH") {
        const patch = JSON.parse(
          String(init?.body ?? "{}"),
        ) as UpdateShoppingListEntryRequest;
        const current = entries[index]!;
        const updated: ShoppingListEntryDto = {
          ...current,
          quantity: patch.quantity ?? current.quantity,
          checked: patch.checked ?? current.checked,
          label: patch.label ?? current.label,
        };
        entries[index] = updated;
        return jsonResponse(updated);
      }
      if (method === "DELETE") {
        entries.splice(index, 1);
        return jsonResponse({ deleted: true, id });
      }
    }

    if (url.pathname === "/api/shopping-list" && method === "DELETE") {
      const scope = url.searchParams.get("scope");
      const before = entries.length;
      if (scope === "checked") {
        entries = entries.filter((e) => !e.checked);
        return jsonResponse({
          deletedCount: before - entries.length,
          scope: "checked",
        } satisfies ClearShoppingListResponse);
      }
      if (scope === "all") {
        entries = [];
        return jsonResponse({
          deletedCount: before,
          scope: "all",
        } satisfies ClearShoppingListResponse);
      }
      return jsonResponse({ error: "Invalid scope" }, 400);
    }

    return jsonResponse({ error: "Not found" }, 404);
  }) as unknown as typeof fetch;

  return { fetchImpl };
}

describe("NemTilbud Ticket #7 Unified Shopping List UI", () => {
  it("adds clicked Offers (including competing Chain alternatives & multi-buy) and free-text entries, manages quantities/checked/delete/clear, and surfaces Next-Week Warnings", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = createStatefulStubFetch();

    render(<App fetchImpl={fetchImpl} />);

    // 1. Add competing REMA 1000 Lurpak alternative Offer (not Netto bestOffer) from ProductDetailSheet
    const lurpakHeading = await screen.findByRole("heading", {
      name: "Lurpak Smør",
    });
    const lurpakCard = lurpakHeading.closest("article")!;
    await user.click(lurpakCard);
    const lurpakDialog = await screen.findByRole("dialog", {
      name: /Lurpak Smør/i,
    });
    const altList = within(lurpakDialog).getByRole("list");
    const remaRow = within(altList).getByText("REMA 1000").closest("li")!;
    await user.click(
      within(remaRow).getByRole("button", { name: /^tilføj$/i }),
    );
    await user.click(within(lurpakDialog).getByRole("button", { name: "Luk" }));

    // 2. Add Merrild coffee (which carries a soft Category Next-Week Warning)
    const merrildCard = screen
      .getByRole("heading", { name: "Merrild Mellemristet Kaffe" })
      .closest("article")!;
    await user.click(
      within(merrildCard).getByRole("button", { name: /tilføj.*indkøbsliste/i }),
    );

    // 3. Add Barilla Pasta (multi-buy Min. 3 stk.)
    const pastaCard = screen
      .getByRole("heading", { name: "Barilla Pasta" })
      .closest("article")!;
    await user.click(
      within(pastaCard).getByRole("button", { name: /tilføj.*indkøbsliste/i }),
    );

    // Switch to Shopping List tab (shows unchecked count badge "3")
    const shoppingListTab = screen.getByRole("tab", {
      name: /indkøbsliste/i,
    });
    await waitFor(() => {
      expect(within(shoppingListTab).getByText("3")).toBeInTheDocument();
    });
    await user.click(shoppingListTab);

    // Verify Shopping List heading and clicked REMA 1000 Offer details (NOT Netto!)
    expect(
      await screen.findByRole("heading", { name: /indkøbsliste/i }),
    ).toBeInTheDocument();

    const lurpakRow = screen.getByText("Lurpak smør").closest("li")!;
    expect(within(lurpakRow).getByText("REMA 1000")).toBeInTheDocument();
    expect(within(lurpakRow).getByText("12 kr.")).toBeInTheDocument();
    expect(within(lurpakRow).getByText("60,00 kr/kg")).toBeInTheDocument();
    expect(within(lurpakRow).getByText("200 g")).toBeInTheDocument();
    expect(
      within(lurpakRow).queryByText("Smør & blandingsprodukter"),
    ).not.toBeInTheDocument();
    expect(within(lurpakRow).queryByText(/i alt/i)).not.toBeInTheDocument();

    // Exact-Product Next-Week Warning is surfaced directly on the Shopping List entry
    const productWarningBtn = within(lurpakRow).getByRole("button", {
      name: /vent.*billigere/i,
    });
    expect(productWarningBtn).toHaveAttribute("data-warning-kind", "product");
    await user.click(productWarningBtn);
    expect(within(lurpakRow).getByText("Netto")).toBeInTheDocument();
    expect(within(lurpakRow).getByText(/44,00 kr\/kg/i)).toBeInTheDocument();

    // Soft Category Next-Week Warning is surfaced directly on Merrild entry
    const merrildRow = screen
      .getByText("Merrild Mellemristet Kaffe")
      .closest("li")!;
    const categoryWarningBtn = within(merrildRow).getByRole("button", {
      name: /billigere i kategorien/i,
    });
    expect(categoryWarningBtn).toHaveAttribute("data-warning-kind", "category");

    // Multi-buy badge shown on Barilla Pasta entry; incrementing quantity > 1 shows I alt even within 1 bundle
    const pastaRow = screen.getByText("Barilla Pasta").closest("li")!;
    expect(within(pastaRow).getByText("Lidl")).toBeInTheDocument();
    expect(within(pastaRow).getByText("Min. 3 stk.")).toBeInTheDocument();
    expect(within(pastaRow).queryByText(/i alt/i)).not.toBeInTheDocument();
    await user.click(within(pastaRow).getByRole("button", { name: /øg antal/i }));
    await waitFor(() => {
      expect(within(pastaRow).getByText("2 stk.")).toBeInTheDocument();
      expect(within(pastaRow).getByText(/i alt:\s*30 kr\./i)).toBeInTheDocument();
    });

    // 4. Add free-text non-offer entry ("bagepapir")
    const freeTextInput = screen.getByLabelText(/tilføj fritekst/i);
    await user.type(freeTextInput, "bagepapir");
    await user.click(screen.getByRole("button", { name: /^tilføj$/i }));

    expect(await screen.findByText("bagepapir")).toBeInTheDocument();
    expect(freeTextInput).toHaveValue("");
    const bakingPaperRow = screen.getByText("bagepapir").closest("li")!;
    expect(within(bakingPaperRow).queryByText("Fritekst")).not.toBeInTheDocument();

    // 5. Adjust quantity: increment Lurpak from 1 -> 2 (shows "I alt: 24 kr."), decrement back to 1 (and disabled at 1)
    const decreaseLurpak = within(lurpakRow).getByRole("button", {
      name: /mindsk antal/i,
    });
    expect(decreaseLurpak).toBeDisabled();
    const increaseLurpak = within(lurpakRow).getByRole("button", {
      name: /øg antal/i,
    });
    await user.click(increaseLurpak);
    await waitFor(() => {
      expect(within(lurpakRow).getByText("2 stk.")).toBeInTheDocument();
      expect(within(lurpakRow).getByText(/i alt:\s*24 kr\./i)).toBeInTheDocument();
    });
    expect(decreaseLurpak).toBeEnabled();
    await user.click(decreaseLurpak);
    await waitFor(() => {
      expect(within(lurpakRow).getByText("1 stk.")).toBeInTheDocument();
      expect(within(lurpakRow).queryByText(/i alt/i)).not.toBeInTheDocument();
    });

    // 6. Toggle checked state on "bagepapir" -> moves into "Afkrydsede" while active entries stay in their chain groups
    const bakingPaperCheckbox = within(bakingPaperRow).getByRole("checkbox");
    await user.click(bakingPaperCheckbox);
    await waitFor(() => {
      const checkedHeading = screen.getByRole("heading", {
        name: /afkrydsede/i,
      });
      const checkedSection = checkedHeading.closest("div")!;
      expect(within(checkedSection).getByText("bagepapir")).toBeInTheDocument();
      expect(
        within(checkedSection).getByRole("checkbox"),
      ).toBeChecked();
    });
    const remaHeading = screen.getByRole("heading", { name: /rema 1000/i });
    const remaSection = remaHeading.closest("div")!;
    expect(within(remaSection).getByText("Lurpak smør")).toBeInTheDocument();
    expect(within(remaSection).queryByText("bagepapir")).not.toBeInTheDocument();

    await user.click(
      within(pastaRow).getByRole("button", { name: /fjern/i }),
    );
    await waitFor(() => {
      expect(screen.queryByText("Barilla Pasta")).not.toBeInTheDocument();
    });

    // Bulk clear actions live inside the header "..." overflow menu
    expect(
      screen.queryByRole("menuitem", { name: /ryd afkrydsede/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /ryd afkrydsede/i }),
    ).not.toBeInTheDocument();

    // Clear checked -> removes "bagepapir", keeps Lurpak + Merrild
    const menuTrigger = screen.getByRole("button", {
      name: /flere handlinger/i,
    });
    expect(menuTrigger).toHaveAttribute("aria-expanded", "false");
    await user.click(menuTrigger);
    expect(menuTrigger).toHaveAttribute("aria-expanded", "true");
    const overflowMenu = screen.getByRole("menu");
    await user.click(
      within(overflowMenu).getByRole("menuitem", { name: /ryd afkrydsede/i }),
    );
    await waitFor(() => {
      expect(screen.queryByText("bagepapir")).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByText("Lurpak smør")).toBeInTheDocument();
    expect(screen.getByText("Merrild Mellemristet Kaffe")).toBeInTheDocument();

    // Re-open menu: Ryd afkrydsede is now disabled (0 checked), Ryd alle is enabled
    await user.click(screen.getByRole("button", { name: /flere handlinger/i }));
    const secondMenu = screen.getByRole("menu");
    expect(
      within(secondMenu).getByRole("menuitem", { name: /ryd afkrydsede/i }),
    ).toBeDisabled();
    const clearAllItem = within(secondMenu).getByRole("menuitem", {
      name: /ryd alle/i,
    });
    expect(clearAllItem).toBeEnabled();

    // Clear all -> empties entire Shopping List
    await user.click(clearAllItem);
    await waitFor(() => {
      expect(
        screen.getByText(/din indkøbsliste er tom/i),
      ).toBeInTheDocument();
    });

    // Empty state: both Ryd afkrydsede and Ryd alle remain disabled in the menu
    await user.click(screen.getByRole("button", { name: /flere handlinger/i }));
    const emptyMenu = screen.getByRole("menu");
    expect(
      within(emptyMenu).getByRole("menuitem", { name: /ryd afkrydsede/i }),
    ).toBeDisabled();
    expect(
      within(emptyMenu).getByRole("menuitem", { name: /ryd alle/i }),
    ).toBeDisabled();

    // Escape closes the menu, and outside click also closes it
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /flere handlinger/i }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await user.click(
      screen.getByRole("heading", { name: /indkøbsliste/i }),
    );
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("preserves Udløbet on expired offers while omitting Category and Kommende badges on Shopping List rows", async () => {
    const user = userEvent.setup();
    const preseededEntries: ShoppingListEntryDto[] = [
      {
        id: 101,
        kind: "offer",
        label: "Udløbet Smør",
        quantity: 1,
        checked: false,
        selectedOfferId: "netto:w48:expired",
        productId: "prod:lurpak-smoer",
        productName: "Lurpak Smør",
        brand: "Lurpak",
        categoryId: "smoer-og-blandingsprodukter",
        categoryName: "Smør & blandingsprodukter",
        selectedOffer: {
          id: "netto:w48:expired",
          chainId: "netto",
          chainName: "Netto",
          chainColor: "#E5B800",
          title: "Udløbet Smør",
          description: null,
          totalPrice: 15,
          currency: "DKK",
          validFrom: "2026-11-21T23:00:00.000Z",
          validTo: "2026-11-28T22:59:59.000Z",
          isNonFood: false,
          isUpcoming: true,
          isExpired: true,
          unitPriceMin: 60,
          unitPriceMax: 60,
          standardUnit: "kg",
          minBuyQuantity: 1,
          packSizeDisplay: "250 g",
          nonMemberPrice: null,
          memberRequirement: null,
        },
        nextWeekWarning: null,
        createdAt: "2026-11-30T10:00:00.000Z",
        updatedAt: "2026-11-30T10:00:00.000Z",
      },
    ];

    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(
        typeof input === "string" ? input : input.toString(),
        "http://localhost",
      );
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
        return jsonResponse({
          groups: groupsFixture,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: groupsFixture.length,
            totalOffers: allOffersFixture.length,
          },
        } satisfies OffersResponse);
      }
      if (url.pathname === "/api/shopping-list") {
        return jsonResponse({
          entries: preseededEntries,
          summary: {
            totalEntries: 1,
            uncheckedEntries: 1,
            checkedEntries: 0,
            offerEntries: 1,
            freeTextEntries: 0,
            warningCount: 0,
          },
        } satisfies ShoppingListResponse);
      }
      return jsonResponse({ error: "Not found" }, 404);
    }) as unknown as typeof fetch;

    render(<App fetchImpl={fetchImpl} />);
    const shoppingListTab = await screen.findByRole("tab", {
      name: /indkøbsliste/i,
    });
    await user.click(shoppingListTab);

    const row = (await screen.findByText("Udløbet Smør")).closest("li")!;
    expect(within(row).getByText("Udløbet")).toBeInTheDocument();
    expect(within(row).queryByText("Kommende")).not.toBeInTheDocument();
    expect(
      within(row).queryByText("Smør & blandingsprodukter"),
    ).not.toBeInTheDocument();
  });

  it("opens a SheetModal from the row text area to edit free-text label, reuse Offers cache, link to current or next-week Offer, and invalidate Shopping List + Trip Plan", async () => {
    const user = userEvent.setup();
    const queryClient = createAppQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const upcomingLurpak = makeOffer({
      id: "lidl:w50:lurpak",
      chainId: "lidl",
      chainName: "Lidl",
      chainColor: "#0347A1",
      title: "Lurpak Smørbar",
      totalPrice: 11,
      isUpcoming: true,
      validFrom: "2026-12-05T23:00:00.000Z",
      validTo: "2026-12-12T22:59:59.000Z",
      products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: "Lurpak" }],
      brand: "Lurpak",
      categoryId: "smoer-og-blandingsprodukter",
      categoryName: "Smør & blandingsprodukter",
      unitPriceMin: 44,
      unitPriceMax: 44,
      standardUnit: "kg",
      packSizeDisplay: "250 g",
    });

    let currentOffersFetchCount = 0;
    const upcomingOffersUrls: string[] = [];
    const patchPayloads: Array<{ id: number; body: UpdateShoppingListEntryRequest }> = [];

    let entries: ShoppingListEntryDto[] = [
      {
        id: 10,
        kind: "free_text",
        label: "lurpk",
        quantity: 2,
        checked: false,
        selectedOfferId: null,
        productId: null,
        productName: null,
        brand: null,
        categoryId: null,
        categoryName: null,
        selectedOffer: null,
        nextWeekWarning: null,
        createdAt: "2026-11-30T10:00:00.000Z",
        updatedAt: "2026-11-30T10:00:00.000Z",
      },
    ];

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string" ? input : input.toString(),
        "http://localhost",
      );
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
        const win = url.searchParams.get("window") ?? "current";
        if (win === "upcoming") {
          upcomingOffersUrls.push(`${url.pathname}${url.search}`);
          return jsonResponse({
            groups: [
              {
                productId: "prod:lurpak-smoer",
                productName: "Lurpak Smør",
                brand: "Lurpak",
                categoryId: "smoer-og-blandingsprodukter",
                categoryName: "Smør & blandingsprodukter",
                categorySortOrder: 7,
                bestOffer: upcomingLurpak,
                alternativeOffers: [],
                offerCount: 1,
                chainCount: 1,
                nextWeekWarning: null,
              },
            ],
            meta: {
              window: "upcoming",
              sort: "category",
              totalGroups: 1,
              totalOffers: 1,
            },
          } satisfies OffersResponse);
        }
        currentOffersFetchCount += 1;
        return jsonResponse({
          groups: groupsFixture,
          meta: {
            window: "current",
            sort: "category",
            totalGroups: groupsFixture.length,
            totalOffers: allOffersFixture.length,
          },
        } satisfies OffersResponse);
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
      const itemMatch = /^\/api\/shopping-list\/(\d+)$/.exec(url.pathname);
      if (itemMatch && method === "PATCH") {
        const id = Number(itemMatch[1]);
        const body = JSON.parse(String(init?.body ?? "{}")) as UpdateShoppingListEntryRequest;
        patchPayloads.push({ id, body });
        const current = entries.find((e) => e.id === id)!;
        if (body.selectedOfferId === upcomingLurpak.id) {
          const updated: ShoppingListEntryDto = {
            ...current,
            kind: "offer",
            label: upcomingLurpak.title,
            selectedOfferId: upcomingLurpak.id,
            productId: upcomingLurpak.products[0]!.id,
            productName: upcomingLurpak.products[0]!.name,
            brand: upcomingLurpak.brand,
            categoryId: upcomingLurpak.categoryId,
            categoryName: upcomingLurpak.categoryName,
            selectedOffer: {
              id: upcomingLurpak.id,
              chainId: upcomingLurpak.chainId,
              chainName: upcomingLurpak.chainName,
              chainColor: upcomingLurpak.chainColor,
              title: upcomingLurpak.title,
              description: null,
              totalPrice: upcomingLurpak.totalPrice,
              currency: "DKK",
              validFrom: upcomingLurpak.validFrom,
              validTo: upcomingLurpak.validTo,
              isNonFood: false,
              isUpcoming: true,
              isExpired: false,
              unitPriceMin: 44,
              unitPriceMax: 44,
              standardUnit: "kg",
              minBuyQuantity: 1,
              packSizeDisplay: "250 g",
              nonMemberPrice: null,
              memberRequirement: null,
            },
          };
          entries = entries.map((e) => (e.id === id ? updated : e));
          return jsonResponse(updated);
        }
        const updated: ShoppingListEntryDto = {
          ...current,
          label: body.label?.trim() ?? current.label,
        };
        entries = entries.map((e) => (e.id === id ? updated : e));
        return jsonResponse(updated);
      }
      return jsonResponse({ error: "Not found" }, 404);
    }) as unknown as typeof fetch;

    render(<App fetchImpl={fetchImpl} queryClient={queryClient} />);

    // Wait for Offers tab to warm the current Offers cache (ADR-0005)
    await screen.findByText("Lurpak Smør");
    expect(currentOffersFetchCount).toBe(1);

    await user.click(await screen.findByRole("tab", { name: /indkøbsliste/i }));
    const row = (await screen.findByText("lurpk")).closest("li")!;

    // No extra icon buttons in row controls (only minus, plus, delete)
    const controls = row.querySelector(".shopping-list-controls")!;
    expect(controls.querySelectorAll("button")).toHaveLength(3);

    // Tap row text area to open edit SheetModal
    await user.click(within(row).getByText("lurpk"));
    const dialog = await screen.findByRole("dialog");

    // Current Offers cache was reused without another network fetch
    expect(currentOffersFetchCount).toBe(1);

    // Search input is prefilled with the entry's free-text label
    const searchInput = within(dialog).getByRole("searchbox");
    expect(searchInput).toHaveValue("lurpk");

    // Edit label and save
    const labelInput = within(dialog).getByLabelText(/varenavn/i);
    await user.clear(labelInput);
    await user.type(labelInput, "Lurpak");
    await user.click(within(dialog).getByRole("button", { name: /gem navn/i }));

    await waitFor(() => {
      expect(patchPayloads).toContainEqual({ id: 10, body: { label: "Lurpak" } });
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: shoppingListQueryPrefix(),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: tripPlanQueryPrefix(),
    });

    // Dialog closed; reopen on renamed row and link to a next-week Offer
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    const renamedRow = (await screen.findByText("Lurpak")).closest("li")!;
    await user.click(within(renamedRow).getByText("Lurpak"));
    const linkDialog = await screen.findByRole("dialog");

    expect(within(linkDialog).getByRole("searchbox")).toHaveValue("Lurpak");
    // Current offers match Lurpak from cache
    expect(within(linkDialog).getByText(/netto/i)).toBeInTheDocument();
    expect(currentOffersFetchCount).toBe(1);

    // Switch to Næste uge
    await user.click(within(linkDialog).getByRole("button", { name: /næste uge/i }));
    await waitFor(() => {
      expect(within(linkDialog).getByText("Lurpak Smørbar")).toBeInTheDocument();
    });
    expect(upcomingOffersUrls[0]).toContain("window=upcoming");
    expect(upcomingOffersUrls[0]).toContain("includeNonFood=false");
    expect(upcomingOffersUrls[0]).toContain("chainIds=rema-1000%2Cnetto%2Clidl");

    invalidateSpy.mockClear();
    await user.click(within(linkDialog).getByRole("button", { name: /lurpak smørbar/i }));

    await waitFor(() => {
      expect(patchPayloads).toContainEqual({
        id: 10,
        body: { selectedOfferId: upcomingLurpak.id, productId: "prod:lurpak-smoer" },
      });
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: shoppingListQueryPrefix(),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: tripPlanQueryPrefix(),
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(await screen.findByText("Lurpak Smørbar")).toBeInTheDocument();
  });

  it("switches an expired offer entry to a specific Product card on an Alternative Offer and surfaces PATCH errors", async () => {
    const user = userEvent.setup();
    const queryClient = createAppQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const altSodaOffer = makeOffer({
      id: "rema:w49:soda-alt",
      chainId: "rema-1000",
      chainName: "REMA 1000",
      chainColor: "#014693",
      title: "Coca-Cola eller Fanta",
      totalPrice: 12,
      products: [
        { id: "prod:coca-cola", name: "Coca-Cola", brand: "Coca-Cola" },
        { id: "prod:fanta", name: "Fanta", brand: "Fanta" },
      ],
      brand: null,
      categoryId: "sodavand",
      categoryName: "Sodavand",
      unitPriceMin: 8,
      unitPriceMax: 8,
      standardUnit: "l",
      packSizeDisplay: "1,5 l",
    });

    const patchPayloads: Array<{ id: number; body: UpdateShoppingListEntryRequest }> = [];
    let shouldFailNextPatch = true;

    let entries: ShoppingListEntryDto[] = [
      {
        id: 20,
        kind: "offer",
        label: "Coca-Cola (udløbet)",
        quantity: 2,
        checked: false,
        selectedOfferId: "netto:w48:old-cola",
        productId: "prod:coca-cola",
        productName: "Coca-Cola",
        brand: "Coca-Cola",
        categoryId: "sodavand",
        categoryName: "Sodavand",
        selectedOffer: {
          id: "netto:w48:old-cola",
          chainId: "netto",
          chainName: "Netto",
          chainColor: "#E5B800",
          title: "Coca-Cola (udløbet)",
          description: null,
          totalPrice: 15,
          currency: "DKK",
          validFrom: "2026-11-21T23:00:00.000Z",
          validTo: "2026-11-28T22:59:59.000Z",
          isNonFood: false,
          isUpcoming: false,
          isExpired: true,
          unitPriceMin: 10,
          unitPriceMax: 10,
          standardUnit: "l",
          minBuyQuantity: 1,
          packSizeDisplay: "1,5 l",
          nonMemberPrice: null,
          memberRequirement: null,
        },
        nextWeekWarning: null,
        createdAt: "2026-11-30T10:00:00.000Z",
        updatedAt: "2026-11-30T10:00:00.000Z",
      },
    ];

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string" ? input : input.toString(),
        "http://localhost",
      );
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
        return jsonResponse({
          groups: [
            {
              productId: "products:prod:coca-cola+prod:fanta",
              productName: "Coca-Cola / Fanta",
              brand: null,
              categoryId: "sodavand",
              categoryName: "Sodavand",
              categorySortOrder: 15,
              bestOffer: altSodaOffer,
              alternativeOffers: [],
              offerCount: 1,
              chainCount: 1,
              nextWeekWarning: null,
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
      if (url.pathname === "/api/shopping-list" && method === "GET") {
        return jsonResponse({
          entries,
          summary: {
            totalEntries: 1,
            uncheckedEntries: 1,
            checkedEntries: 0,
            offerEntries: 1,
            freeTextEntries: 0,
            warningCount: 0,
          },
        } satisfies ShoppingListResponse);
      }
      const itemMatch = /^\/api\/shopping-list\/(\d+)$/.exec(url.pathname);
      if (itemMatch && method === "PATCH") {
        const id = Number(itemMatch[1]);
        const body = JSON.parse(String(init?.body ?? "{}")) as UpdateShoppingListEntryRequest;
        patchPayloads.push({ id, body });
        if (shouldFailNextPatch) {
          shouldFailNextPatch = false;
          return jsonResponse({ error: "Tilbuddet kunne ikke opdateres" }, 400);
        }
        const updated: ShoppingListEntryDto = {
          ...entries[0]!,
          label: altSodaOffer.title,
          selectedOfferId: altSodaOffer.id,
          productId: body.productId ?? null,
          productName: "Fanta",
          selectedOffer: {
            id: altSodaOffer.id,
            chainId: altSodaOffer.chainId,
            chainName: altSodaOffer.chainName,
            chainColor: altSodaOffer.chainColor,
            title: altSodaOffer.title,
            description: null,
            totalPrice: altSodaOffer.totalPrice,
            currency: "DKK",
            validFrom: altSodaOffer.validFrom,
            validTo: altSodaOffer.validTo,
            isNonFood: false,
            isUpcoming: false,
            isExpired: false,
            unitPriceMin: 8,
            unitPriceMax: 8,
            standardUnit: "l",
            minBuyQuantity: 1,
            packSizeDisplay: "1,5 l",
            nonMemberPrice: null,
            memberRequirement: null,
          },
        };
        entries = [updated];
        return jsonResponse(updated);
      }
      return jsonResponse({ error: "Not found" }, 404);
    }) as unknown as typeof fetch;

    render(<App fetchImpl={fetchImpl} queryClient={queryClient} />);
    await user.click(await screen.findByRole("tab", { name: /indkøbsliste/i }));

    const row = (await screen.findByText("Coca-Cola (udløbet)")).closest("li")!;
    await user.click(within(row).getByText("Coca-Cola (udløbet)"));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("searchbox")).toHaveValue("Coca-Cola");

    // Both alternative Products appear as selectable cards
    expect(
      await within(dialog).findByRole("button", { name: /^coca-cola\b/i }),
    ).toBeInTheDocument();
    const fantaCard = within(dialog).getByRole("button", { name: /^fanta\b/i });

    // First attempt fails -> error alert shown and dialog stays open
    await user.click(fantaCard);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /tilbuddet kunne ikke opdateres/i,
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    // Retry succeeds -> sends concrete productId for Fanta and invalidates caches
    invalidateSpy.mockClear();
    await user.click(within(dialog).getByRole("button", { name: /^fanta\b/i }));

    await waitFor(() => {
      expect(patchPayloads).toHaveLength(2);
      expect(patchPayloads[1]).toEqual({
        id: 20,
        body: { selectedOfferId: altSodaOffer.id, productId: "prod:fanta" },
      });
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: shoppingListQueryPrefix(),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: tripPlanQueryPrefix(),
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(await screen.findByText("Coca-Cola eller Fanta")).toBeInTheDocument();
  });
});

function makeShoppingListEntry(
  overrides: Partial<ShoppingListEntryDto> & Pick<ShoppingListEntryDto, "id" | "label">,
): ShoppingListEntryDto {
  return {
    kind: "free_text",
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
    createdAt: "2026-11-30T10:00:00.000Z",
    updatedAt: "2026-11-30T10:00:00.000Z",
    ...overrides,
  };
}

function makeEntryOffer(
  overrides: Partial<NonNullable<ShoppingListEntryDto["selectedOffer"]>> &
    Pick<
      NonNullable<ShoppingListEntryDto["selectedOffer"]>,
      "id" | "chainId" | "chainName" | "chainColor" | "title" | "totalPrice"
    >,
): NonNullable<ShoppingListEntryDto["selectedOffer"]> {
  return {
    description: null,
    currency: "DKK",
    validFrom: "2026-11-29T23:00:00.000Z",
    validTo: "2026-12-05T22:59:59.000Z",
    isNonFood: false,
    isUpcoming: false,
    isExpired: false,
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

function renderAppWithEntries(entries: ShoppingListEntryDto[]) {
  const checkedEntries = entries.filter((entry) => entry.checked).length;
  const offerEntries = entries.filter((entry) => entry.kind === "offer").length;
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(
      typeof input === "string" ? input : input.toString(),
      "http://localhost",
    );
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
      return jsonResponse({
        groups: groupsFixture,
        meta: {
          window: "current",
          sort: "category",
          totalGroups: groupsFixture.length,
          totalOffers: allOffersFixture.length,
        },
      } satisfies OffersResponse);
    }
    if (url.pathname === "/api/shopping-list") {
      return jsonResponse({
        entries,
        summary: {
          totalEntries: entries.length,
          uncheckedEntries: entries.length - checkedEntries,
          checkedEntries,
          offerEntries,
          freeTextEntries: entries.length - offerEntries,
          warningCount: entries.filter((entry) => entry.nextWeekWarning !== null)
            .length,
        },
      } satisfies ShoppingListResponse);
    }
    return jsonResponse({ error: "Not found" }, 404);
  }) as unknown as typeof fetch;

  return render(<App fetchImpl={fetchImpl} />);
}

function installStorageStub() {
  const store = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  const original = Object.getOwnPropertyDescriptor(window, "localStorage");
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: storage,
  });
  return {
    storage,
    restore() {
      if (original) {
        Object.defineProperty(window, "localStorage", original);
      } else {
        delete (window as { localStorage?: Storage }).localStorage;
      }
    },
  };
}

describe("NemTilbud Ticket #191 Store-ready Shopping List UI", () => {
  it("groups unchecked entries by chain in chains sort order, followed by Uden kæde and Afkrydsede, omitting empty groups", async () => {
    const user = userEvent.setup();
    const entries: ShoppingListEntryDto[] = [
      makeShoppingListEntry({
        id: 1,
        kind: "offer",
        label: "Lidl Pasta",
        selectedOfferId: "lidl:1",
        selectedOffer: makeEntryOffer({
          id: "lidl:1",
          chainId: "lidl",
          chainName: "Lidl",
          chainColor: "#0347A1",
          title: "Lidl Pasta",
          totalPrice: 15,
        }),
      }),
      makeShoppingListEntry({
        id: 2,
        label: "Bagepapir",
      }),
      makeShoppingListEntry({
        id: 3,
        kind: "offer",
        label: "REMA Smør",
        selectedOfferId: "rema:1",
        selectedOffer: makeEntryOffer({
          id: "rema:1",
          chainId: "rema-1000",
          chainName: "REMA 1000",
          chainColor: "#014693",
          title: "REMA Smør",
          totalPrice: 12,
        }),
      }),
      makeShoppingListEntry({
        id: 4,
        kind: "offer",
        label: "Købt kaffe",
        checked: true,
        selectedOfferId: "netto:1",
        selectedOffer: makeEntryOffer({
          id: "netto:1",
          chainId: "netto",
          chainName: "Netto",
          chainColor: "#E5B800",
          title: "Købt kaffe",
          totalPrice: 40,
        }),
      }),
    ];

    renderAppWithEntries(entries);
    await user.click(
      await screen.findByRole("tab", { name: /indkøbsliste/i }),
    );
    await screen.findByText("REMA Smør");

    const sectionHeadings = screen
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent ?? "");

    // Netto has only a checked item, so Netto must NOT appear as an empty unchecked chain group.
    expect(sectionHeadings).toHaveLength(4);
    expect(sectionHeadings[0]).toMatch(/REMA 1000/);
    expect(sectionHeadings[1]).toMatch(/Lidl/);
    expect(sectionHeadings[2]).toMatch(/Uden kæde/);
    expect(sectionHeadings[3]).toMatch(/Afkrydsede/);

    const checkedGroup = screen
      .getByRole("heading", { name: /afkrydsede/i })
      .closest<HTMLElement>(".shopping-list-group")!;
    expect(within(checkedGroup).getByText("Købt kaffe")).toBeInTheDocument();

    const noChainGroup = screen
      .getByRole("heading", { name: /uden kæde/i })
      .closest<HTMLElement>(".shopping-list-group")!;
    expect(within(noChainGroup).getByText("Bagepapir")).toBeInTheDocument();
  });

  it("toggles between Pr. kæde and Flad view and persists the choice in localStorage without changing URL params", async () => {
    const storageStub = installStorageStub();
    try {
      const user = userEvent.setup();
      const entries: ShoppingListEntryDto[] = [
        makeShoppingListEntry({
          id: 1,
          kind: "offer",
          label: "REMA Smør",
          selectedOfferId: "rema:1",
          selectedOffer: makeEntryOffer({
            id: "rema:1",
            chainId: "rema-1000",
            chainName: "REMA 1000",
            chainColor: "#014693",
            title: "REMA Smør",
            totalPrice: 12,
          }),
        }),
        makeShoppingListEntry({
          id: 2,
          label: "Bagepapir",
        }),
      ];

      const firstRender = renderAppWithEntries(entries);
      await user.click(
        await screen.findByRole("tab", { name: /indkøbsliste/i }),
      );
      await screen.findByText("REMA Smør");

      const groupedBtn = screen.getByRole("button", { name: "Pr. kæde" });
      const flatBtn = screen.getByRole("button", { name: "Flad" });
      expect(groupedBtn).toHaveAttribute("aria-pressed", "true");
      expect(flatBtn).toHaveAttribute("aria-pressed", "false");

      const searchBefore = window.location.search;
      await user.click(flatBtn);

      expect(flatBtn).toHaveAttribute("aria-pressed", "true");
      expect(groupedBtn).toHaveAttribute("aria-pressed", "false");
      expect(window.location.search).toBe(searchBefore);
      expect(
        screen.getByRole("heading", { name: /skal købes/i }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("heading", { name: /uden kæde/i }),
      ).not.toBeInTheDocument();
      expect(storageStub.storage.length).toBe(1);

      // Remounting preserves the persisted "Flad" choice.
      firstRender.unmount();
      renderAppWithEntries(entries);
      await user.click(
        await screen.findByRole("tab", { name: /indkøbsliste/i }),
      );
      await screen.findByText("REMA Smør");
      expect(screen.getByRole("button", { name: "Flad" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(
        screen.getByRole("heading", { name: /skal købes/i }),
      ).toBeInTheDocument();

      // Switching back restores chain grouping.
      await user.click(screen.getByRole("button", { name: "Pr. kæde" }));
      expect(
        screen.getByRole("heading", { name: /rema 1000/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { name: /uden kæde/i }),
      ).toBeInTheDocument();
    } finally {
      storageStub.restore();
    }
  });

  it("collapses and expands chain, Uden kæde, and Afkrydsede groups via accessible header buttons starting open", async () => {
    const user = userEvent.setup();
    const entries: ShoppingListEntryDto[] = [
      makeShoppingListEntry({
        id: 1,
        kind: "offer",
        label: "REMA Smør",
        selectedOfferId: "rema:1",
        selectedOffer: makeEntryOffer({
          id: "rema:1",
          chainId: "rema-1000",
          chainName: "REMA 1000",
          chainColor: "#014693",
          title: "REMA Smør",
          totalPrice: 12,
        }),
      }),
      makeShoppingListEntry({ id: 2, label: "Bagepapir" }),
      makeShoppingListEntry({
        id: 3,
        kind: "offer",
        label: "Købt kaffe",
        checked: true,
        selectedOfferId: "netto:1",
        selectedOffer: makeEntryOffer({
          id: "netto:1",
          chainId: "netto",
          chainName: "Netto",
          chainColor: "#E5B800",
          title: "Købt kaffe",
          totalPrice: 40,
        }),
      }),
    ];

    renderAppWithEntries(entries);
    await user.click(
      await screen.findByRole("tab", { name: /indkøbsliste/i }),
    );
    await screen.findByText("REMA Smør");

    const remaToggle = within(
      screen.getByRole("heading", { name: /rema 1000/i }),
    ).getByRole("button");
    const noChainToggle = within(
      screen.getByRole("heading", { name: /uden kæde/i }),
    ).getByRole("button");
    const checkedToggle = within(
      screen.getByRole("heading", { name: /afkrydsede/i }),
    ).getByRole("button");

    expect(remaToggle).toHaveAttribute("aria-expanded", "true");
    expect(noChainToggle).toHaveAttribute("aria-expanded", "true");
    expect(checkedToggle).toHaveAttribute("aria-expanded", "true");

    await user.click(remaToggle);
    expect(remaToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("REMA Smør")).not.toBeInTheDocument();
    expect(screen.getByText("Bagepapir")).toBeInTheDocument();

    await user.click(noChainToggle);
    expect(noChainToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Bagepapir")).not.toBeInTheDocument();

    await user.click(checkedToggle);
    expect(checkedToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Købt kaffe")).not.toBeInTheDocument();

    await user.click(remaToggle);
    expect(remaToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("REMA Smør")).toBeInTheDocument();
  });

  it("shows estimated total, chain subtotals with multibuy and member pricing, omitted note, and Næste uge signal on upcoming offers", async () => {
    const user = userEvent.setup();
    const entries: ShoppingListEntryDto[] = [
      makeShoppingListEntry({
        id: 1,
        kind: "offer",
        label: "Lurpak smør",
        quantity: 1,
        selectedOfferId: "rema:1",
        selectedOffer: makeEntryOffer({
          id: "rema:1",
          chainId: "rema-1000",
          chainName: "REMA 1000",
          chainColor: "#014693",
          title: "Lurpak smør",
          totalPrice: 12.5,
          nonMemberPrice: 15,
          memberRequirement: {
            label: "REMA App",
            minBasketSpend: null,
            memberPriceUnparsed: false,
          },
        }),
      }),
      makeShoppingListEntry({
        id: 2,
        kind: "offer",
        label: "Bananer",
        quantity: 4,
        selectedOfferId: "rema:2",
        selectedOffer: makeEntryOffer({
          id: "rema:2",
          chainId: "rema-1000",
          chainName: "REMA 1000",
          chainColor: "#014693",
          title: "Bananer",
          totalPrice: 20,
          minBuyQuantity: 3,
        }),
      }),
      makeShoppingListEntry({
        id: 3,
        kind: "offer",
        label: "Næste uges kaffe",
        quantity: 1,
        selectedOfferId: "lidl:1",
        selectedOffer: makeEntryOffer({
          id: "lidl:1",
          chainId: "lidl",
          chainName: "Lidl",
          chainColor: "#0347A1",
          title: "Næste uges kaffe",
          totalPrice: 29.95,
          isUpcoming: true,
          isExpired: false,
        }),
      }),
      makeShoppingListEntry({
        id: 4,
        kind: "offer",
        label: "Udløbet juice",
        quantity: 1,
        selectedOfferId: "lidl:2",
        selectedOffer: makeEntryOffer({
          id: "lidl:2",
          chainId: "lidl",
          chainName: "Lidl",
          chainColor: "#0347A1",
          title: "Udløbet juice",
          totalPrice: 10,
          isUpcoming: false,
          isExpired: true,
        }),
      }),
      makeShoppingListEntry({
        id: 5,
        kind: "offer",
        label: "Købt pasta",
        quantity: 2,
        checked: true,
        selectedOfferId: "netto:1",
        selectedOffer: makeEntryOffer({
          id: "netto:1",
          chainId: "netto",
          chainName: "Netto",
          chainColor: "#E5B800",
          title: "Købt pasta",
          totalPrice: 15,
        }),
      }),
      makeShoppingListEntry({
        id: 6,
        label: "Bagepapir",
      }),
    ];

    renderAppWithEntries(entries);
    await user.click(
      await screen.findByRole("tab", { name: /indkøbsliste/i }),
    );
    await screen.findByText("Lurpak smør");

    // Grand total: 12.50 + ceil(4/3)*20 (=40) + 29.95 = 82,45 kr. (excludes expired, checked, free text)
    expect(screen.getByText(/82,45 kr\./)).toBeInTheDocument();
    expect(
      screen.getByText(/2 poster uden gyldig pris/i),
    ).toBeInTheDocument();

    // Chain subtotals in headers
    const remaHeading = screen.getByRole("heading", { name: /rema 1000/i });
    expect(remaHeading).toHaveTextContent(/52,50 kr\./);

    const lidlHeading = screen.getByRole("heading", { name: /lidl/i });
    expect(lidlHeading).toHaveTextContent(/29,95 kr\./);

    // Upcoming valid offer shows "Næste uge" signal; expired row does not.
    const upcomingRow = screen.getByText("Næste uges kaffe").closest("li")!;
    expect(within(upcomingRow).getByText("Næste uge")).toBeInTheDocument();

    const expiredRow = screen.getByText("Udløbet juice").closest("li")!;
    expect(within(expiredRow).getByText("Udløbet")).toBeInTheDocument();
    expect(within(expiredRow).queryByText("Næste uge")).not.toBeInTheDocument();
  });

  it("omits estimated total price and chain subtotal when 0 unchecked entries have a valid price", async () => {
    const user = userEvent.setup();
    const entries: ShoppingListEntryDto[] = [
      makeShoppingListEntry({ id: 1, label: "Bagepapir" }),
      makeShoppingListEntry({
        id: 2,
        kind: "offer",
        label: "Udløbet juice",
        selectedOfferId: "lidl:2",
        selectedOffer: makeEntryOffer({
          id: "lidl:2",
          chainId: "lidl",
          chainName: "Lidl",
          chainColor: "#0347A1",
          title: "Udløbet juice",
          totalPrice: 10,
          isExpired: true,
        }),
      }),
    ];

    renderAppWithEntries(entries);
    await user.click(
      await screen.findByRole("tab", { name: /indkøbsliste/i }),
    );
    await screen.findByText("Bagepapir");

    expect(screen.queryByText(/\b0(?:,00)? kr\./)).not.toBeInTheDocument();
    expect(screen.queryByText(/est\.\s*total/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/2 poster uden gyldig pris/i),
    ).toBeInTheDocument();

    const lidlHeading = screen.getByRole("heading", { name: /lidl/i });
    expect(lidlHeading).not.toHaveTextContent(/kr\./);
  });

  it("copies and shares formatted plain-text list via header overflow menu with confirmation feedback", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    const share = vi.fn().mockResolvedValue(undefined);
    const originalClipboard = Object.getOwnPropertyDescriptor(
      navigator,
      "clipboard",
    );
    const originalShare = Object.getOwnPropertyDescriptor(navigator, "share");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: share,
    });

    try {
      const entries: ShoppingListEntryDto[] = [
        makeShoppingListEntry({
          id: 1,
          kind: "offer",
          label: "Lurpak smør",
          quantity: 2,
          selectedOfferId: "rema:1",
          selectedOffer: makeEntryOffer({
            id: "rema:1",
            chainId: "rema-1000",
            chainName: "REMA 1000",
            chainColor: "#014693",
            title: "Lurpak smør",
            totalPrice: 12.5,
            memberRequirement: {
            label: "REMA App",
            minBasketSpend: null,
            memberPriceUnparsed: false,
          },
          }),
        }),
        makeShoppingListEntry({
          id: 2,
          kind: "offer",
          label: "Bananer",
          quantity: 4,
          selectedOfferId: "lidl:1",
          selectedOffer: makeEntryOffer({
            id: "lidl:1",
            chainId: "lidl",
            chainName: "Lidl",
            chainColor: "#0347A1",
            title: "Bananer",
            totalPrice: 20,
            minBuyQuantity: 3,
            isUpcoming: true,
          }),
        }),
        makeShoppingListEntry({
          id: 3,
          kind: "offer",
          label: "Gammel juice",
          quantity: 1,
          selectedOfferId: "lidl:2",
          selectedOffer: makeEntryOffer({
            id: "lidl:2",
            chainId: "lidl",
            chainName: "Lidl",
            chainColor: "#0347A1",
            title: "Gammel juice",
            totalPrice: 10,
            isExpired: true,
          }),
        }),
        makeShoppingListEntry({
          id: 4,
          kind: "offer",
          label: "Købt kaffe",
          quantity: 1,
          checked: true,
          selectedOfferId: "netto:1",
          selectedOffer: makeEntryOffer({
            id: "netto:1",
            chainId: "netto",
            chainName: "Netto",
            chainColor: "#E5B800",
            title: "Købt kaffe",
            totalPrice: 40,
          }),
        }),
        makeShoppingListEntry({
          id: 5,
          label: "Bagepapir",
          quantity: 2,
        }),
      ];

      renderAppWithEntries(entries);
      await user.click(
        await screen.findByRole("tab", { name: /indkøbsliste/i }),
      );
      await screen.findByText("Lurpak smør");

      await user.click(screen.getByRole("button", { name: /flere handlinger/i }));
      const menu = screen.getByRole("menu");
      await user.click(
        within(menu).getByRole("menuitem", { name: "Kopiér liste" }),
      );

      const expectedText = [
        "REMA 1000",
        "- 2x Lurpak smør — 25 kr. (REMA App)",
        "Subtotal: 25 kr.",
        "",
        "Lidl",
        "- 4x Bananer — 40 kr. (næste uge, min. 3 stk.)",
        "- Gammel juice — 10 kr. (udløbet)",
        "Subtotal: 40 kr.",
        "",
        "Uden kæde",
        "- 2x Bagepapir",
        "",
        "Estimeret total: 65 kr. (ekskl. 2 poster uden gyldig pris)",
      ].join("\n");

      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText).toHaveBeenCalledWith(expectedText);
      expect(await screen.findByRole("status")).toHaveTextContent(
        /liste kopieret/i,
      );

      await user.click(screen.getByRole("button", { name: /flere handlinger/i }));
      await user.click(
        within(screen.getByRole("menu")).getByRole("menuitem", {
          name: "Del liste",
        }),
      );
      expect(share).toHaveBeenCalledTimes(1);
      expect(share).toHaveBeenCalledWith({
        title: "Indkøbsliste",
        text: expectedText,
      });
    } finally {
      if (originalClipboard) {
        Object.defineProperty(navigator, "clipboard", originalClipboard);
      } else {
        delete (navigator as { clipboard?: Clipboard }).clipboard;
      }
      if (originalShare) {
        Object.defineProperty(navigator, "share", originalShare);
      } else {
        delete (navigator as { share?: Navigator["share"] }).share;
      }
    }
  });

  it("hides Del liste when navigator.share is unavailable and disables Kopiér liste when 0 unchecked entries remain", async () => {
    const originalShare = Object.getOwnPropertyDescriptor(navigator, "share");
    delete (navigator as { share?: Navigator["share"] }).share;

    try {
      const user = userEvent.setup();
      const entries: ShoppingListEntryDto[] = [
        makeShoppingListEntry({
          id: 1,
          label: "Købt bagepapir",
          checked: true,
        }),
      ];

      renderAppWithEntries(entries);
      await user.click(
        await screen.findByRole("tab", { name: /indkøbsliste/i }),
      );
      await screen.findByText("Købt bagepapir");

      await user.click(screen.getByRole("button", { name: /flere handlinger/i }));
      const menu = screen.getByRole("menu");
      expect(
        within(menu).getByRole("menuitem", { name: "Kopiér liste" }),
      ).toBeDisabled();
      expect(
        within(menu).queryByRole("menuitem", { name: "Del liste" }),
      ).not.toBeInTheDocument();
    } finally {
      if (originalShare) {
        Object.defineProperty(navigator, "share", originalShare);
      }
    }
  });
});
