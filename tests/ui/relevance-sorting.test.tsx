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
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";

const originalMatchMedia = window.matchMedia;

const WINDOW = {
  validFrom: "2026-11-28T23:00:00.000Z",
  validTo: "2026-12-05T22:59:59.000Z",
  publishedAt: "2026-11-25T10:00:00.000Z",
};

const NOW = new Date("2026-11-30T10:00:00.000Z");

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
  window.history.replaceState(null, "", "/");
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: originalMatchMedia,
  });
});

function makeCircular(
  chainExternalId: string,
  offerCount: number,
): ExternalCircular {
  return {
    source: "fake",
    externalId: `${chainExternalId}-w49`,
    chainExternalId,
    label: "Uge 49",
    ...WINDOW,
    isNonFood: false,
    offerCount,
    rawSnapshot: {},
  };
}

function makeOffer(
  chainExternalId: string,
  externalId: string,
  title: string,
  options: {
    description?: string | null;
    totalPrice?: number;
  } = {},
): ExternalOffer {
  return {
    source: "fake",
    externalId,
    circularExternalId: `${chainExternalId}-w49`,
    chainExternalId,
    title,
    description: options.description ?? null,
    totalPrice: options.totalPrice ?? 25,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    ...WINDOW,
    circularPage: 1,
    rawQuantity: null,
    rawSnapshot: { id: externalId },
  };
}

async function createSyncedServerApp() {
  const offersByChain: Record<string, ExternalOffer[]> = {
    netto: [
      // Frugt & grønt (sortOrder 1), cheap, matches "and" only via description
      makeOffer("netto", "apples", "Danske æbler", {
        description: "1 kg, god til and ved jul",
        totalPrice: 12,
      }),
      // Frugt & grønt (sortOrder 1), does NOT match "and" (tests false-positive exclusion)
      makeOffer("netto", "oranges", "Store Appelsiner", {
        description: "Udenlandske appelsiner 1 kg",
        totalPrice: 10,
      }),
      // Kød & fjerkræ (sortOrder 3), exact primary match for "and", pricier
      makeOffer("netto", "whole-duck", "Hel and", {
        description: "Frost 3 kg",
        totalPrice: 120,
      }),
      // Kød & fjerkræ (sortOrder 3), prefix primary match for "and"
      makeOffer("netto", "duck-breast", "Andebryst", {
        description: "500 g",
        totalPrice: 35,
      }),
    ],
  };

  const db = createDatabase(":memory:");
  const dataSource: CircularDataSource = {
    sourceName: "fake",
    async fetchCirculars(chainExternalIds: string[]) {
      return chainExternalIds
        .filter((id) => (offersByChain[id]?.length ?? 0) > 0)
        .map((id) => makeCircular(id, offersByChain[id]!.length));
    },
    async fetchOffers(circularExternalId: string) {
      const chainId = circularExternalId.replace(/-w49$/, "");
      return offersByChain[chainId] ?? [];
    },
  };
  const server = createApp({ db, dataSource, clock: () => NOW });
  const syncRes = await server.request("/api/sync", { method: "POST" });
  expect(syncRes.status).toBe(200);

  const requestedUrls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    requestedUrls.push(url);
    return server.request(url, { ...init, signal: undefined });
  };

  return { server, fetchImpl, requestedUrls };
}

function getRenderedOfferTitles(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLHeadingElement>(".offer-card .offer-title"),
  ).map((el) => el.textContent?.trim() ?? "");
}

function getCategoryHeadings(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLHeadingElement>(".category-section-heading"),
  ).map((el) => el.textContent?.trim() ?? "");
}

describe("Relevance sorting in Browser Offers view (#183)", () => {
  it("desktop: auto-switches from Category headings to flat Relevance on search, restores on clear, hides Relevans when empty, preserves pre-search manual sort, and sends zero extra /api/offers requests", async () => {
    setDesktopMatchMedia(true);
    const { fetchImpl, requestedUrls } = await createSyncedServerApp();
    const user = userEvent.setup();

    render(<App fetchImpl={fetchImpl} />);

    // Wait for initial Offers across 2 Categories (Frugt & grønt, Kød & fjerkræ)
    expect(
      await screen.findByRole("heading", { name: "Hel and" }),
    ).toBeInTheDocument();

    const sortSelect = screen.getByLabelText("Sortér efter") as HTMLSelectElement;
    expect(sortSelect).toHaveValue("category");
    expect(
      within(sortSelect).queryByRole("option", { name: "Relevans" }),
    ).not.toBeInTheDocument();
    expect(getCategoryHeadings()).toHaveLength(2);

    const offersRequestsBeforeSearch = requestedUrls.filter((url) =>
      url.startsWith("/api/offers"),
    ).length;
    expect(offersRequestsBeforeSearch).toBeGreaterThan(0);

    // Typing "and" auto-switches to flat "relevance" list ranked by relevance
    const searchInput = screen.getByLabelText("Søg i tilbud");
    await user.type(searchInput, "and");

    await waitFor(() => {
      expect(sortSelect).toHaveValue("relevance");
      expect(
        within(sortSelect).getByRole("option", { name: "Relevans" }),
      ).toBeInTheDocument();
      expect(getCategoryHeadings()).toHaveLength(0);
      expect(getRenderedOfferTitles()).toEqual([
        "Hel and",
        "Andebryst",
        "Danske æbler",
      ]);
    });

    // Manually switching to "category" during search re-enables Category headings
    await user.selectOptions(sortSelect, "category");
    await waitFor(() => {
      expect(sortSelect).toHaveValue("category");
      expect(getCategoryHeadings()).toHaveLength(2);
      expect(getRenderedOfferTitles()).toEqual([
        "Danske æbler",
        "Hel and",
        "Andebryst",
      ]);
    });

    // Switching back to "relevance" flattens again
    await user.selectOptions(sortSelect, "relevance");
    await waitFor(() => {
      expect(getCategoryHeadings()).toHaveLength(0);
      expect(getRenderedOfferTitles()).toEqual([
        "Hel and",
        "Andebryst",
        "Danske æbler",
      ]);
    });

    // Clearing the search box restores "category", hides "Relevans", and restores Category headings
    await user.clear(searchInput);
    await waitFor(() => {
      expect(sortSelect).toHaveValue("category");
      expect(
        within(sortSelect).queryByRole("option", { name: "Relevans" }),
      ).not.toBeInTheDocument();
      expect(getCategoryHeadings()).toHaveLength(2);
    });

    // Manually choosing a non-default sort before searching preserves it during and after search
    await user.selectOptions(sortSelect, "unit_price");
    expect(sortSelect).toHaveValue("unit_price");

    await user.type(searchInput, "and");
    await waitFor(() => {
      expect(sortSelect).toHaveValue("unit_price");
      expect(
        within(sortSelect).getByRole("option", { name: "Relevans" }),
      ).toBeInTheDocument();
      expect(getRenderedOfferTitles()).toEqual([
        "Danske æbler",
        "Hel and",
        "Andebryst",
      ]);
    });

    await user.clear(searchInput);
    await waitFor(() => {
      expect(sortSelect).toHaveValue("unit_price");
      expect(
        within(sortSelect).queryByRole("option", { name: "Relevans" }),
      ).not.toBeInTheDocument();
    });

    // Zero additional /api/offers requests were made during typing/clearing/sorting (ADR-0005)
    const offersRequestsAfterSearch = requestedUrls.filter((url) =>
      url.startsWith("/api/offers"),
    ).length;
    expect(offersRequestsAfterSearch).toBe(offersRequestsBeforeSearch);
  });

  it("mobile: omits Sortér chip and Filtre badge for automatic Relevans, shows removable chip for manual sort during search, and resets sort to Relevans on Nulstil without clearing q", async () => {
    setDesktopMatchMedia(false);
    const { fetchImpl } = await createSyncedServerApp();
    const user = userEvent.setup();

    render(<App fetchImpl={fetchImpl} />);

    expect(
      await screen.findByRole("heading", { name: "Hel and" }),
    ).toBeInTheDocument();

    const searchInput = screen.getByLabelText("Søg i tilbud");
    await user.type(searchInput, "and");

    await waitFor(() => {
      expect(getRenderedOfferTitles()).toEqual([
        "Hel and",
        "Andebryst",
        "Danske æbler",
      ]);
    });

    // Automatic Relevans produces NO chip and NO badge count
    expect(
      screen.queryByRole("list", { name: "Aktive filtre" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filtre" })).toBeInTheDocument();

    // Opening Filtre sheet shows sort="relevance" and no Nulstil button
    await user.click(screen.getByRole("button", { name: "Filtre" }));
    let dialog = await screen.findByRole("dialog", { name: "Filtre" });
    expect(within(dialog).getByLabelText("Sortér efter")).toHaveValue(
      "relevance",
    );
    expect(
      within(dialog).queryByRole("button", { name: "Nulstil" }),
    ).not.toBeInTheDocument();

    // Manually switching to "category" during search shows Filtre (1) and "Sortér: Kategori" chip
    await user.selectOptions(
      within(dialog).getByLabelText("Sortér efter"),
      "category",
    );
    expect(
      within(dialog).getByRole("button", { name: "Nulstil" }),
    ).toBeInTheDocument();
    await user.click(
      within(dialog).getByRole("button", { name: /Vis \d+ tilbud/i }),
    );

    expect(
      screen.getByRole("button", { name: /Filtre \(1\)/i }),
    ).toBeInTheDocument();
    const chipStrip = screen.getByRole("list", { name: "Aktive filtre" });
    const sortChip = within(chipStrip).getByRole("button", {
      name: /Fjern filter: Sortér: Kategori/i,
    });
    expect(sortChip).toBeInTheDocument();

    // Removing the "Sortér: Kategori" chip returns to Relevans without clearing q
    await user.click(sortChip);
    await waitFor(() => {
      expect(
        screen.queryByRole("list", { name: "Aktive filtre" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Filtre" }),
      ).toBeInTheDocument();
      expect(searchInput).toHaveValue("and");
      expect(getRenderedOfferTitles()).toEqual([
        "Hel and",
        "Andebryst",
        "Danske æbler",
      ]);
    });

    // Open Filtre, change sort to "total_price" and filter by Category, then click Nulstil
    await user.click(screen.getByRole("button", { name: "Filtre" }));
    dialog = await screen.findByRole("dialog", { name: "Filtre" });
    await user.selectOptions(
      within(dialog).getByLabelText("Sortér efter"),
      "total_price",
    );
    await user.selectOptions(
      within(dialog).getByLabelText("Kategori"),
      "frugt-og-groent",
    );
    await user.click(
      within(dialog).getByRole("button", { name: /Vis \d+ tilbud/i }),
    );
    expect(
      screen.getByRole("button", { name: /Filtre \(2\)/i }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Filtre \(2\)/i }));
    dialog = await screen.findByRole("dialog", { name: "Filtre" });
    await user.click(within(dialog).getByRole("button", { name: "Nulstil" }));

    expect(within(dialog).getByLabelText("Sortér efter")).toHaveValue(
      "relevance",
    );
    expect(within(dialog).getByLabelText("Kategori")).toHaveValue("");
    expect(
      within(dialog).queryByRole("button", { name: "Nulstil" }),
    ).not.toBeInTheDocument();
    await user.click(
      within(dialog).getByRole("button", { name: /Vis \d+ tilbud/i }),
    );

    expect(searchInput).toHaveValue("and");
    expect(
      screen.queryByRole("list", { name: "Aktive filtre" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filtre" })).toBeInTheDocument();
    expect(getRenderedOfferTitles()).toEqual([
      "Hel and",
      "Andebryst",
      "Danske æbler",
    ]);

    // Clearing search restores Category and hides Relevans inside Filtre sheet
    await user.clear(searchInput);
    await user.click(screen.getByRole("button", { name: "Filtre" }));
    dialog = await screen.findByRole("dialog", { name: "Filtre" });
    const mobileSortSelect = within(dialog).getByLabelText("Sortér efter");
    expect(mobileSortSelect).toHaveValue("category");
    expect(
      within(mobileSortSelect).queryByRole("option", { name: "Relevans" }),
    ).not.toBeInTheDocument();
  });

  it("URL state: hydrates ?q=and into relevance, ?q=and&sort=category into category, falls back stale ?sort=relevance without q, syncs without transient sort flicker, and preserves restore target across tab switches", async () => {
    setDesktopMatchMedia(true);
    const { fetchImpl } = await createSyncedServerApp();
    const user = userEvent.setup();

    // 1. ?q=and boots directly into flat relevance without writing sort=relevance
    window.history.replaceState(null, "", "/?q=and");
    const view1 = render(<App fetchImpl={fetchImpl} />);
    await waitFor(() => {
      expect(screen.getByLabelText("Sortér efter")).toHaveValue("relevance");
      expect(getCategoryHeadings()).toHaveLength(0);
      expect(getRenderedOfferTitles()).toEqual([
        "Hel and",
        "Andebryst",
        "Danske æbler",
      ]);
    });
    expect(window.location.search).toBe("?q=and");

    // Switching tabs away and back preserves relevance and still restores category when q is cleared
    await user.click(screen.getByRole("tab", { name: /Indkøbsliste/i }));
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("tab")).toBe("shopping-list");
      expect(params.get("q")).toBe("and");
      expect(params.get("sort")).toBeNull();
    });
    await user.click(screen.getByRole("tab", { name: /Tilbud/i }));
    await waitFor(() => {
      expect(screen.getByLabelText("Sortér efter")).toHaveValue("relevance");
      expect(window.location.search).toBe("?q=and");
    });

    await user.clear(screen.getByLabelText("Søg i tilbud"));
    await waitFor(() => {
      expect(screen.getByLabelText("Sortér efter")).toHaveValue("category");
      expect(getCategoryHeadings()).toHaveLength(2);
      expect(window.location.search).toBe("");
    });
    view1.unmount();

    // 2. ?q=and&sort=category boots into explicit category sort and preserves sort=category
    window.history.replaceState(null, "", "/?q=and&sort=category");
    const view2 = render(<App fetchImpl={fetchImpl} />);
    await waitFor(() => {
      expect(screen.getByLabelText("Sortér efter")).toHaveValue("category");
      expect(getCategoryHeadings()).toHaveLength(2);
      expect(getRenderedOfferTitles()).toEqual([
        "Danske æbler",
        "Hel and",
        "Andebryst",
      ]);
    });
    expect(window.location.search).toBe("?q=and&sort=category");
    view2.unmount();

    // 3. Stale ?sort=relevance with no q falls back cleanly to category and strips sort from URL
    window.history.replaceState(null, "", "/?sort=relevance");
    const view3 = render(<App fetchImpl={fetchImpl} />);
    await waitFor(() => {
      const sortSelect = screen.getByLabelText("Sortér efter");
      expect(sortSelect).toHaveValue("category");
      expect(
        within(sortSelect).queryByRole("option", { name: "Relevans" }),
      ).not.toBeInTheDocument();
      expect(getCategoryHeadings()).toHaveLength(2);
      expect(window.location.search).toBe("");
    });
    view3.unmount();

    // 4. Typing from "/" omits sort without transient sort=category or sort=relevance flicker,
    //    and manual override writes sort=category while switching back omits sort
    window.history.replaceState(null, "", "/");
    const replaceSpy = vi.spyOn(window.history, "replaceState");
    render(<App fetchImpl={fetchImpl} />);
    expect(
      await screen.findByRole("heading", { name: "Hel and" }),
    ).toBeInTheDocument();
    replaceSpy.mockClear();

    const searchInput = screen.getByLabelText("Søg i tilbud");
    const sortSelect = screen.getByLabelText("Sortér efter");
    await user.type(searchInput, "and");
    await waitFor(() => {
      expect(window.location.search).toBe("?q=and");
    });

    const urlsWrittenDuringTyping = replaceSpy.mock.calls.map((call) =>
      String(call[2] ?? ""),
    );
    expect(urlsWrittenDuringTyping.some((u) => u.includes("sort="))).toBe(
      false,
    );

    await user.selectOptions(sortSelect, "category");
    await waitFor(() => {
      expect(window.location.search).toBe("?q=and&sort=category");
    });

    await user.selectOptions(sortSelect, "relevance");
    await waitFor(() => {
      expect(window.location.search).toBe("?q=and");
    });

    await user.clear(searchInput);
    await waitFor(() => {
      expect(window.location.search).toBe("");
    });
  });
});
