// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.js";
import type {
  OfferDto,
  OffersResponse,
  ProductOfferGroupDto,
  SyncStatusResponse,
} from "../../src/shared/types.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const sampleOffers: OfferDto[] = [
  {
    id: "rema-1000:tjek:RgqFXMK4:offer-1",
    chainId: "rema-1000",
    chainName: "REMA 1000",
    chainColor: "#014693",
    circularId: "tjek:RgqFXMK4",
    circularLabel: "Uge 49",
    externalId: "offer-1",
    title: "REMA 1000 Dansk ovnklar flæskesteg",
    description: "PR. ½ KG",
    totalPrice: 6.95,
    prePrice: null,
    currency: "DKK",
    imageUrl: "https://example.test/flaeskesteg.webp",
    validFrom: "2026-11-28T23:00:00.000Z",
    validTo: "2026-12-05T22:59:59.000Z",
    isNonFood: false,
    isUpcoming: false,
    isExpired: false,
    products: [{ id: "prod:rema-1000-dansk-ovnklar-flaeskesteg", name: "REMA 1000 Dansk ovnklar flæskesteg", brand: null }],
    brand: "REMA 1000",
    categoryId: "koed-og-fjerkrae",
    categoryName: "Kød & fjerkræ",
    unitPriceMin: 13.9,
    unitPriceMax: 13.9,
    standardUnit: "kg",
    minBuyQuantity: 1,
    packSizeDisplay: "0,5 kg",
    nonMemberPrice: null,
    memberRequirement: null,
  },
];

const sampleGroups: ProductOfferGroupDto[] = [
  {
    productId: "prod:rema-1000-dansk-ovnklar-flaeskesteg",
    productName: "REMA 1000 Dansk ovnklar flæskesteg",
    brand: "REMA 1000",
    categoryId: "koed-og-fjerkrae",
    categoryName: "Kød & fjerkræ",
    categorySortOrder: 1,
    bestOffer: sampleOffers[0]!,
    alternativeOffers: [],
    offerCount: 1,
    chainCount: 1,
  },
];

function makeOffersResponse(groups: ProductOfferGroupDto[]): OffersResponse {
  return {
    groups,
    meta: {
      window: "current",
      sort: "category",
      totalGroups: groups.length,
      totalOffers: groups.reduce((sum, g) => sum + g.offerCount, 0),
    },
  };
}

const freshStatusWithPartialError: SyncStatusResponse = {
  lastSuccessfulSyncAt: "2026-11-30T10:00:00.000Z",
  isStale: false,
  staleThresholdHours: 12,
  chains: [
    {
      chainId: "rema-1000",
      chainName: "REMA 1000",
      chainColor: "#014693",
      lastSyncAt: "2026-11-30T10:00:00.000Z",
      lastSuccessfulSyncAt: "2026-11-30T10:00:00.000Z",
      lastStatus: "success",
      lastError: null,
      circularsCount: 1,
      offersCount: 131,
    },
    {
      chainId: "netto",
      chainName: "Netto",
      chainColor: "#E5B800",
      lastSyncAt: "2026-11-30T10:00:00.000Z",
      lastSuccessfulSyncAt: null,
      lastStatus: "error",
      lastError: "Tjek 503 Service Unavailable",
      circularsCount: 0,
      offersCount: 0,
    },
  ],
};

describe("NemTilbud Danish UI seam", () => {
  it("renders currently valid Offers and per-Chain sync status including errors without auto-syncing when fresh", async () => {
    const syncCalls: string[] = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/sync/status")) {
        return new Response(JSON.stringify(freshStatusWithPartialError), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.startsWith("/api/offers")) {
        return new Response(JSON.stringify(makeOffersResponse(sampleGroups)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url === "/api/sync" && method === "POST") {
        syncCalls.push(url);
        return new Response(JSON.stringify({}), { status: 200 });
      }

      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(
      await screen.findByText("REMA 1000 Dansk ovnklar flæskesteg"),
    ).toBeInTheDocument();
    expect(screen.getByText("6,95 kr.")).toBeInTheDocument();
    expect(screen.getAllByText("REMA 1000").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByAltText("REMA 1000 Dansk ovnklar flæskesteg"),
    ).toHaveAttribute("src", "https://example.test/flaeskesteg.webp");

    // Inline sync status, raw chain errors, and standalone admin buttons are removed from main flow
    expect(
      screen.queryByText(/Tjek 503 Service Unavailable/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Opdater tilbud" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Aliasregler" }),
    ).not.toBeInTheDocument();

    // Primary navigation tabs are present in tablist
    expect(screen.getByRole("tablist", { name: "Hovednavigation" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Tilbud" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Nye fund" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Indkøbsliste" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Indkøbsplan" })).toBeInTheDocument();

    // Fresh status should not trigger automatic POST /api/sync
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Indstillinger" }),
      ).toBeEnabled();
    });
    expect(syncCalls).toHaveLength(0);
  });

  it("opens unified Settings SheetModal and dismisses via Luk, Escape, and backdrop click", async () => {
    const user = userEvent.setup();

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.startsWith("/api/sync/status")) {
        return new Response(JSON.stringify(freshStatusWithPartialError), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.startsWith("/api/offers")) {
        return new Response(JSON.stringify(makeOffersResponse(sampleGroups)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(
      await screen.findByText("REMA 1000 Dansk ovnklar flæskesteg"),
    ).toBeInTheDocument();

    // Open and close via Luk
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    const dialog = await screen.findByRole("dialog", { name: "Indstillinger" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    await user.click(screen.getByRole("button", { name: "Luk" }));
    expect(
      screen.queryByRole("dialog", { name: "Indstillinger" }),
    ).not.toBeInTheDocument();

    // Open and close via Escape key
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    expect(
      await screen.findByRole("dialog", { name: "Indstillinger" }),
    ).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(
      screen.queryByRole("dialog", { name: "Indstillinger" }),
    ).not.toBeInTheDocument();

    // Open and close via backdrop click
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    const reopened = await screen.findByRole("dialog", {
      name: "Indstillinger",
    });
    await user.click(reopened.parentElement!);
    expect(
      screen.queryByRole("dialog", { name: "Indstillinger" }),
    ).not.toBeInTheDocument();
  });

  it("shows conditional error banner with 'Se status' deep-link to Kædestatus and triggers manual sync via 'Opdater tilbud nu' and 'Prøv igen'", async () => {
    const user = userEvent.setup();
    let synced = false;
    const syncTriggers: string[] = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/sync/status")) {
        return new Response(
          JSON.stringify(
            synced
              ? {
                  ...freshStatusWithPartialError,
                  chains: freshStatusWithPartialError.chains.map((chain) => ({
                    ...chain,
                    lastStatus: "success",
                    lastError: null,
                    offersCount: 140,
                  })),
                }
              : freshStatusWithPartialError,
          ),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }

      if (url.startsWith("/api/offers")) {
        const currentGroups = synced
          ? [
              ...sampleGroups,
              {
                productId: "prod:henriettelund-skrabeaeg",
                productName: "HENRIETTELUND Skrabeæg",
                brand: "HENRIETTELUND",
                categoryId: "koed-og-fjerkrae",
                categoryName: "Kød & fjerkræ",
                categorySortOrder: 1,
                bestOffer: {
                  ...sampleOffers[0]!,
                  id: "lidl:tjek:rychyFmb:offer-2",
                  chainId: "lidl",
                  chainName: "Lidl",
                  chainColor: "#0347A1",
                  title: "HENRIETTELUND Skrabeæg",
                  productId: "prod:henriettelund-skrabeaeg",
                  productName: "HENRIETTELUND Skrabeæg",
                  totalPrice: 10,
                },
                alternativeOffers: [],
                offerCount: 1,
                chainCount: 1,
              },
            ]
          : sampleGroups;
        return new Response(JSON.stringify(makeOffersResponse(currentGroups)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url === "/api/sync" && method === "POST") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as {
          trigger?: string;
        };
        syncTriggers.push(parsed.trigger ?? "");
        synced = true;
        return new Response(JSON.stringify({ status: "completed" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(
      await screen.findByText("REMA 1000 Dansk ovnklar flæskesteg"),
    ).toBeInTheDocument();

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/Netto/i);

    // Se status deep-links directly into Settings -> Kædestatus tab
    await user.click(within(alert).getByRole("button", { name: "Se status" }));
    const dialog = await screen.findByRole("dialog", { name: "Indstillinger" });
    expect(
      within(dialog).getByRole("tab", { name: "Kædestatus" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      within(dialog).getByText(/Tjek 503 Service Unavailable/),
    ).toBeInTheDocument();

    // Opdater tilbud nu inside Kædestatus triggers manual sync and clears banner
    await user.click(
      within(dialog).getByRole("button", { name: "Opdater tilbud nu" }),
    );

    expect(
      await screen.findByText("HENRIETTELUND Skrabeæg"),
    ).toBeInTheDocument();
    expect(screen.getByText("10 kr.")).toBeInTheDocument();
    expect(syncTriggers).toEqual(["manual"]);
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("suppresses alert banner when active Chains are OK or never-synced, and triggers manual sync via 'Prøv igen' when an active Chain fails", async () => {
    const user = userEvent.setup();
    const syncTriggers: string[] = [];

    const okAndNeverStatus: SyncStatusResponse = {
      lastSuccessfulSyncAt: "2026-11-30T10:00:00.000Z",
      isStale: false,
      staleThresholdHours: 12,
      chains: [
        {
          chainId: "rema-1000",
          chainName: "REMA 1000",
          chainColor: "#014693",
          lastSyncAt: "2026-11-30T10:00:00.000Z",
          lastSuccessfulSyncAt: "2026-11-30T10:00:00.000Z",
          lastStatus: "success",
          lastError: null,
          circularsCount: 1,
          offersCount: 131,
        },
        {
          chainId: "netto",
          chainName: "Netto",
          chainColor: "#E5B800",
          lastSyncAt: null,
          lastSuccessfulSyncAt: null,
          lastStatus: "never",
          lastError: null,
          circularsCount: 0,
          offersCount: 0,
        },
      ],
    };

    const { unmount } = render(
      <App
        fetchImpl={async (input) => {
          const url = typeof input === "string" ? input : input.toString();
          if (url.startsWith("/api/sync/status")) {
            return new Response(JSON.stringify(okAndNeverStatus), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.startsWith("/api/offers")) {
            return new Response(
              JSON.stringify(makeOffersResponse(sampleGroups)),
              {
                status: 200,
                headers: { "content-type": "application/json" },
              },
            );
          }
          return new Response("Not found", { status: 404 });
        }}
      />,
    );

    expect(
      await screen.findByText("REMA 1000 Dansk ovnklar flæskesteg"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    unmount();

    // Now test inactive failing chain (no banner) vs active failing chain (banner + Prøv igen)
    let hasRecovered = false;
    render(
      <App
        fetchImpl={async (input, init) => {
          const url = typeof input === "string" ? input : input.toString();
          const method = init?.method ?? "GET";
          if (url.startsWith("/api/chains")) {
            return new Response(
              JSON.stringify({
                chains: [
                  { id: "rema-1000", name: "REMA 1000", color: "#014693" },
                  { id: "netto", name: "Netto", color: "#E5B800" },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.startsWith("/api/settings")) {
            return new Response(
              JSON.stringify({
                defaultChainIds: ["rema-1000"],
                includeNonFood: false,
                tripPlanPriorityMode: "max_coverage_then_lowest_total",
                tripPlanMaxChains: 2,
                updatedAt: "2026-11-30T10:00:00.000Z",
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.startsWith("/api/sync/status")) {
            return new Response(
              JSON.stringify(
                hasRecovered ? okAndNeverStatus : freshStatusWithPartialError,
              ),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.startsWith("/api/offers")) {
            return new Response(
              JSON.stringify(makeOffersResponse(sampleGroups)),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url === "/api/sync" && method === "POST") {
            const parsed = JSON.parse(String(init?.body ?? "{}")) as {
              trigger?: string;
            };
            syncTriggers.push(parsed.trigger ?? "");
            hasRecovered = true;
            return new Response(JSON.stringify({ status: "completed" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("Not found", { status: 404 });
        }}
      />,
    );

    expect(
      await screen.findByText("REMA 1000 Dansk ovnklar flæskesteg"),
    ).toBeInTheDocument();
    // Netto is inactive by default, so no alert banner yet
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Activate Netto via mobile Filtre sheet -> alert banner appears with Prøv igen
    await user.click(screen.getByRole("button", { name: /^Filtre$/i }));
    const filterDialog = await screen.findByRole("dialog", { name: "Filtre" });
    await user.click(within(filterDialog).getByRole("button", { name: "Netto" }));
    await user.click(
      within(filterDialog).getByRole("button", { name: /Vis \d+ tilbud/i }),
    );
    const alert = await screen.findByRole("alert");
    await user.click(within(alert).getByRole("button", { name: "Prøv igen" }));
    expect(syncTriggers).toEqual(["manual"]);
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("automatically triggers sync on app open when status reports stale (> 12h)", async () => {
    let isStale = true;
    const syncTriggers: string[] = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/sync/status")) {
        return new Response(
          JSON.stringify({
            ...freshStatusWithPartialError,
            isStale,
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }

      if (url.startsWith("/api/offers")) {
        return new Response(
          JSON.stringify(makeOffersResponse(isStale ? [] : sampleGroups)),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }

      if (url === "/api/sync" && method === "POST") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as {
          trigger?: string;
        };
        syncTriggers.push(parsed.trigger ?? "");
        isStale = false;
        return new Response(JSON.stringify({ status: "completed" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(
      await screen.findByText("REMA 1000 Dansk ovnklar flæskesteg"),
    ).toBeInTheDocument();
    expect(syncTriggers).toEqual(["auto"]);
  });

  it("lazy-loads Alias Rules only when the Aliasregler tab inside Settings is selected", async () => {
    const user = userEvent.setup();
    let aliasRuleRequests = 0;
    let deletedRuleIds: number[] = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.startsWith("/api/sync/status")) {
        return new Response(
          JSON.stringify({
            ...freshStatusWithPartialError,
            chains: [freshStatusWithPartialError.chains[0]!],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.startsWith("/api/offers")) {
        return new Response(JSON.stringify(makeOffersResponse(sampleGroups)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url === "/api/alias-rules" && method === "GET") {
        aliasRuleRequests += 1;
        const rules = deletedRuleIds.includes(1)
          ? []
          : [
              {
                id: 1,
                ruleType: "product_merge",
                matchScope: "product_key",
                matchKey: "flaeskesteg",
                sourceLabel: "Dansk flæskesteg",
                sourceProductId: "prod:flaeskesteg",
                targetProductId: "prod:rema-1000-dansk-ovnklar-flaeskesteg",
                targetProductName: "REMA 1000 Dansk ovnklar flæskesteg",
                targetCategoryId: "koed-og-fjerkrae",
                targetCategoryName: "Kød & fjerkræ",
                createdAt: "2026-11-30T10:00:00.000Z",
                updatedAt: "2026-11-30T10:00:00.000Z",
              },
            ];
        return new Response(JSON.stringify({ rules }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url === "/api/alias-rules/1" && method === "DELETE") {
        deletedRuleIds.push(1);
        return new Response(JSON.stringify({ deleted: true, id: 1 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);
    expect(
      await screen.findByText("REMA 1000 Dansk ovnklar flæskesteg"),
    ).toBeInTheDocument();

    expect(aliasRuleRequests).toBe(0);

    // Open Settings (Standarder) and switch to Kædestatus: still no alias-rules request
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    const dialog = await screen.findByRole("dialog", { name: "Indstillinger" });
    expect(aliasRuleRequests).toBe(0);

    await user.click(within(dialog).getByRole("tab", { name: "Kædestatus" }));
    expect(aliasRuleRequests).toBe(0);

    // Select Aliasregler tab: lazily fetches GET /api/alias-rules
    await user.click(within(dialog).getByRole("tab", { name: "Aliasregler" }));
    expect(await within(dialog).findByText("Dansk flæskesteg")).toBeInTheDocument();
    expect(aliasRuleRequests).toBe(1);

    await user.click(within(dialog).getByRole("button", { name: "Slet" }));
    expect(
      await within(dialog).findByText(/Ingen gemte aliasregler endnu/i),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        /Åbn et tilbud og vælg "Sammensmelt" eller "Ret match"/i,
      ),
    ).toBeInTheDocument();
    expect(deletedRuleIds).toEqual([1]);
  });

  it("displays accurate Stage 1 empty-state Danish microcopy when no offers match or no chains are selected", async () => {
    const user = userEvent.setup();
    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.startsWith("/api/sync/status")) {
        return new Response(
          JSON.stringify({
            ...freshStatusWithPartialError,
            chains: [freshStatusWithPartialError.chains[0]!],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.startsWith("/api/chains")) {
        return new Response(
          JSON.stringify({
            chains: [{ id: "rema-1000", name: "REMA 1000", color: "#014693" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.startsWith("/api/settings")) {
        return new Response(
          JSON.stringify({
            defaultChainIds: ["rema-1000"],
            includeNonFood: false,
            tripPlanPriorityMode: "max_coverage_then_lowest_total",
            tripPlanMaxChains: 2,
            updatedAt: "2026-11-30T10:00:00.000Z",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.startsWith("/api/offers")) {
        return new Response(JSON.stringify(makeOffersResponse([])), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(
      await screen.findByText(
        /Ingen aktuelle tilbud fundet\. Prøv at justere dine filtre, eller åbn Indstillinger → Kædestatus og vælg "Opdater tilbud nu"\./i,
      ),
    ).toBeInTheDocument();

    // Deselect the only active chain via Filtre sheet
    await user.click(screen.getByRole("button", { name: /^Filtre$/i }));
    const filterDialog = await screen.findByRole("dialog", { name: "Filtre" });
    await user.click(
      within(filterDialog).getByRole("button", { name: "REMA 1000" }),
    );
    await user.click(
      within(filterDialog).getByRole("button", { name: /Vis \d+ tilbud/i }),
    );

    expect(
      await screen.findByText(
        /Ingen kæder valgt\. Vælg en eller flere kæder under Filtre for at se tilbud\./i,
      ),
    ).toBeInTheDocument();
  });

  it("renders only one role='alert' banner when both a Chain sync error and an Offers fetch failure occur", async () => {
    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.startsWith("/api/sync/status")) {
        return new Response(JSON.stringify(freshStatusWithPartialError), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.startsWith("/api/offers")) {
        return new Response(
          JSON.stringify({ error: "Tilbudsdatabase utilgængelig" }),
          {
            status: 500,
            headers: { "content-type": "application/json" },
          },
        );
      }

      return new Response("Not found", { status: 404 });
    };

    render(<App fetchImpl={stubFetch} />);

    expect(
      await screen.findByText(/Kunne ikke hente tilbud fra Netto\./i),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(
        screen.queryByText("Henter tilbud..."),
      ).not.toBeInTheDocument();
    });

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent(/Kunne ikke hente tilbud fra Netto\./i);
  });
});
