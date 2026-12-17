// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.js";
import type {
  OffersResponse,
  ProductOfferGroupDto,
  SyncStatusResponse,
} from "../../src/shared/types.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const sampleGroup: ProductOfferGroupDto = {
  productId: "prod:lurpak-smoer",
  productName: "Lurpak Smør",
  brand: "Lurpak",
  categoryId: "smoer-og-blandingsprodukter",
  categoryName: "Smør & blandingsprodukter",
  categorySortOrder: 7,
  bestOffer: {
    id: "rema-1000:c1:o1",
    chainId: "rema-1000",
    chainName: "REMA 1000",
    chainColor: "#014693",
    circularId: "c1",
    circularLabel: "Uge 49",
    externalId: "o1",
    title: "Lurpak Smør 200g",
    description: null,
    totalPrice: 12,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    validFrom: "2026-11-28T23:00:00.000Z",
    validTo: "2026-12-05T22:59:59.000Z",
    isNonFood: false,
    isUpcoming: false,
    isExpired: false,
    products: [{ id: "prod:lurpak-smoer", name: "Lurpak Smør", brand: null }],
    brand: "Lurpak",
    categoryId: "smoer-og-blandingsprodukter",
    categoryName: "Smør & blandingsprodukter",
    unitPriceMin: 60,
    unitPriceMax: 60,
    standardUnit: "kg",
    minBuyQuantity: 1,
    packSizeDisplay: "200 g",
    nonMemberPrice: null,
    memberRequirement: null,
  },
  alternativeOffers: [],
  offerCount: 1,
  chainCount: 1,
};

const freshSyncStatus: SyncStatusResponse = {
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
      offersCount: 1,
    },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("NemTilbud Password Auth React UI seam (#47)", () => {
  it("shows login form when unauthenticated, shows error on wrong password, and transitions into the app on valid login", async () => {
    const user = userEvent.setup();
    let authenticated = false;
    const protectedCalls: string[] = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url === "/api/auth/session") {
        return jsonResponse({ authenticated, authEnabled: true });
      }

      if (url === "/api/auth/login" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          password?: string;
        };
        if (body.password === "rigtig-kode") {
          authenticated = true;
          return jsonResponse({ authenticated: true, authEnabled: true });
        }
        return jsonResponse({ error: "Forkert adgangskode" }, 401);
      }

      if (!authenticated) {
        protectedCalls.push(`${method} ${url}`);
        return jsonResponse({ error: "Ikke logget ind" }, 401);
      }

      if (url.startsWith("/api/sync/status")) {
        return jsonResponse(freshSyncStatus);
      }

      if (url.startsWith("/api/offers")) {
        const response: OffersResponse = {
          groups: [sampleGroup],
          meta: {
            window: "current",
            sort: "category",
            totalGroups: 1,
            totalOffers: 1,
          },
        };
        return jsonResponse(response);
      }

      return jsonResponse({ error: "Not found" }, 404);
    };

    render(<App fetchImpl={stubFetch} />);

    const passwordInput = await screen.findByLabelText(/adgangskode/i);
    expect(passwordInput).toHaveAttribute("type", "password");
    expect(passwordInput).toHaveAttribute("autocomplete", "current-password");
    expect(passwordInput.closest("form")).not.toBeNull();
    expect(protectedCalls).toHaveLength(0);

    // Wrong password shows error message and stays on login screen
    await user.type(passwordInput, "forkert");
    await user.click(screen.getByRole("button", { name: /log ind/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /forkert adgangskode/i,
    );
    expect(screen.queryByRole("tab", { name: /tilbud/i })).not.toBeInTheDocument();

    // Correct password transitions into the authenticated app
    await user.clear(passwordInput);
    await user.type(passwordInput, "rigtig-kode");
    await user.click(screen.getByRole("button", { name: /log ind/i }));

    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /tilbud/i })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByLabelText(/adgangskode/i)).not.toBeInTheDocument();
    });
  });

  it("treats 404 on /api/auth/session as open local mode and switches to login screen if a protected route returns 401", async () => {
    const user = userEvent.setup();
    let expireSession = false;

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url === "/api/auth/session") {
        // Simulates legacy/stubbed environments that return 404 for /api/auth/session
        return jsonResponse({ error: "Not found" }, 404);
      }

      if (url === "/api/auth/login" && method === "POST") {
        expireSession = false;
        return jsonResponse({ authenticated: true, authEnabled: true });
      }

      if (expireSession) {
        return jsonResponse({ error: "Ikke logget ind" }, 401);
      }

      if (url.startsWith("/api/sync/status")) {
        return jsonResponse(freshSyncStatus);
      }

      if (url.startsWith("/api/offers")) {
        return jsonResponse({
          groups: [sampleGroup],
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

    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();

    // Settings modal should NOT show "Log ud" when auth is disabled
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    const dialog = await screen.findByRole("dialog", { name: "Indstillinger" });
    expect(
      dialog.querySelector(".settings-logout-button"),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Luk" }));

    // Simulate mid-session 401 on an API call (e.g., triggering manual sync)
    expireSession = true;
    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    await user.click(screen.getByRole("tab", { name: /kædestatus/i }));
    await user.click(
      screen.getByRole("button", { name: /opdater tilbud nu/i }),
    );

    expect(await screen.findByLabelText(/adgangskode/i)).toBeInTheDocument();
  });

  it("provides a Log ud action in Settings when authEnabled is true that calls POST /api/auth/logout and returns to login", async () => {
    const user = userEvent.setup();
    let authenticated = true;
    let logoutCalls = 0;

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url === "/api/auth/session") {
        return jsonResponse({ authenticated, authEnabled: true });
      }

      if (url === "/api/auth/logout" && method === "POST") {
        logoutCalls += 1;
        authenticated = false;
        return jsonResponse({ authenticated: false, authEnabled: true });
      }

      if (url === "/api/auth/login" && method === "POST") {
        authenticated = true;
        return jsonResponse({ authenticated: true, authEnabled: true });
      }

      if (!authenticated) {
        return jsonResponse({ error: "Ikke logget ind" }, 401);
      }

      if (url.startsWith("/api/sync/status")) {
        return jsonResponse(freshSyncStatus);
      }

      if (url.startsWith("/api/offers")) {
        return jsonResponse({
          groups: [sampleGroup],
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

    expect(await screen.findByText("Lurpak Smør")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Indstillinger" }));
    const dialog = await screen.findByRole("dialog", { name: "Indstillinger" });
    const logoutButton = dialog.querySelector(
      ".settings-logout-button",
    ) as HTMLButtonElement | null;
    expect(logoutButton).not.toBeNull();
    expect(logoutButton).toHaveTextContent(/log ud/i);

    await user.click(logoutButton!);

    expect(await screen.findByLabelText(/adgangskode/i)).toBeInTheDocument();
    expect(logoutCalls).toBe(1);
    expect(screen.queryByRole("dialog", { name: "Indstillinger" })).not.toBeInTheDocument();
  });

  it("does not flash .app-shell or LoginView while /api/auth/session is pending, and uses Glossary-compliant copy in LoginView", async () => {
    let resolveSession!: (res: Response) => void;
    const pendingSessionPromise = new Promise<Response>((resolve) => {
      resolveSession = resolve;
    });

    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/session") {
        return pendingSessionPromise;
      }
      return jsonResponse({ error: "Not found" }, 404);
    };

    const { container } = render(<App fetchImpl={stubFetch} />);

    // While session check is pending: neither .app-shell nor password login form is mounted
    expect(container.querySelector(".app-shell")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /tilbud/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/adgangskode/i)).not.toBeInTheDocument();

    // Resolve as unauthenticated -> LoginView mounts with Glossary-compliant Danish copy
    resolveSession(jsonResponse({ authenticated: false, authEnabled: true }));

    expect(await screen.findByLabelText(/adgangskode/i)).toBeInTheDocument();
    expect(container.querySelector(".app-shell")).not.toBeInTheDocument();
    expect(screen.queryByText(/overvågninger/i)).not.toBeInTheDocument();
    expect(screen.getByText(/nye fund/i)).toBeInTheDocument();
  });

  it("fails closed on non-404 /api/auth/session 500 or network errors without mounting .app-shell and supports retry", async () => {
    const user = userEvent.setup();
    let sessionCallCount = 0;
    const protectedCalls: string[] = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url === "/api/auth/session") {
        sessionCallCount += 1;
        if (sessionCallCount === 1) {
          return jsonResponse({ error: "Intern serverfejl" }, 500);
        }
        return jsonResponse({ authenticated: false, authEnabled: true });
      }

      protectedCalls.push(`${method} ${url}`);
      return jsonResponse({ error: "Ikke logget ind" }, 401);
    };

    const { container } = render(<App fetchImpl={stubFetch} />);

    // Fails closed: shows Danish error alert and retry button, never mounts .app-shell or calls protected routes
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/intern serverfejl/i);
    expect(container.querySelector(".app-shell")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /tilbud/i })).not.toBeInTheDocument();
    expect(protectedCalls).toHaveLength(0);

    // Retry resolves session check and shows LoginView
    await user.click(screen.getByRole("button", { name: /prøv igen/i }));
    expect(await screen.findByLabelText(/adgangskode/i)).toBeInTheDocument();
    expect(sessionCallCount).toBe(2);
    expect(protectedCalls).toHaveLength(0);
  });
});
