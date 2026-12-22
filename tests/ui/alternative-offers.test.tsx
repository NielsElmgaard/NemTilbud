// @vitest-environment jsdom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../../src/client/App.js";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type { CircularDataSource } from "../../src/server/ingestion/circular-data-source.js";
import type { ShoppingListResponse } from "../../src/shared/types.js";
import {
  insertOffer,
  insertProduct,
  type SeedOffer,
} from "../helpers/offer-product-seed.js";

/**
 * The client renders an Offer's Product set as the real API serves it (#104,
 * ADR-0010): the stubbed fetch hands every request but a sync to the server.
 */

afterEach(() => {
  cleanup();
});

const NOW = new Date("2026-12-02T12:00:00.000Z");
const CURRENT_WEEK = {
  validFrom: "2026-11-30T00:00:00.000Z",
  validTo: "2026-12-06T23:59:59.000Z",
};

const emptyDataSource: CircularDataSource = {
  sourceName: "fake",
  async fetchCirculars() {
    return [];
  },
  async fetchOffers() {
    return [];
  },
};

function renderAppAgainstServer(offersToSeed: SeedOffer[]) {
  const db = createDatabase(":memory:");
  const sqlite = db.sqlite!;
  insertProduct(sqlite, { id: "cola", name: "Cola", brand: "Coca-Cola" });
  insertProduct(sqlite, { id: "fanta", name: "Appelsinvand", brand: "Fanta" });
  for (const offer of offersToSeed) {
    insertOffer(sqlite, offer);
  }
  const server = createApp({
    db,
    dataSource: emptyDataSource,
    clock: () => NOW,
  });
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === "/api/sync" && init?.method === "POST") {
      return new Response("{}", { status: 200 });
    }
    // jsdom replaces AbortSignal, and Node's own Request rejects jsdom's signals.
    return server.request(url, { ...init, signal: undefined });
  };
  render(<App fetchImpl={fetchImpl} />);
  return { server };
}

describe("Offer list with an Offer's Product set (#104)", () => {
  it("renders an Offer linked to two Products as one card, also when a search narrows the list", async () => {
    renderAppAgainstServer([
      {
        id: "netto-cola-eller-fanta",
        chainId: "netto",
        title: "Coca-Cola eller Fanta",
        productIds: ["cola", "fanta"],
        unitPrice: 10,
        ...CURRENT_WEEK,
      },
    ]);

    expect(
      await screen.findAllByRole(
        "heading",
        { name: "Coca-Cola eller Fanta" },
        { timeout: 3000 },
      ),
    ).toHaveLength(1);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Søg i tilbud"), "Appelsinvand");

    await waitFor(() =>
      expect(
        screen.getAllByRole("heading", { name: "Coca-Cola eller Fanta" }),
      ).toHaveLength(1),
      { timeout: 3000 },
    );
  });

  it("names a single-Product Offer's card after its Product, as before", async () => {
    renderAppAgainstServer([
      {
        id: "netto-cola",
        chainId: "netto",
        title: "Coca-Cola 1,5 l",
        productIds: ["cola"],
        unitPrice: 10,
        ...CURRENT_WEEK,
      },
    ]);

    expect(
      await screen.findAllByRole(
        "heading",
        { name: "Cola" },
        { timeout: 3000 },
      ),
    ).toHaveLength(1);
  });
});

function pastWeek(monthsAgo: number): { validFrom: string; validTo: string } {
  const month = String(12 - monthsAgo).padStart(2, "0");
  return {
    validFrom: `2026-${month}-01T00:00:00.000Z`,
    validTo: `2026-${month}-07T23:59:59.000Z`,
  };
}

/** Cola has been 8 kr./l and Fanta 20 kr./l in each of the last 3 months. */
const PAST_COLA_AND_FANTA: SeedOffer[] = [1, 2, 3].flatMap((monthsAgo) => [
  {
    id: `netto-cola-${monthsAgo}`,
    chainId: "netto",
    productIds: ["cola"],
    unitPrice: 8,
    ...pastWeek(monthsAgo),
  },
  {
    id: `netto-fanta-${monthsAgo}`,
    chainId: "netto",
    productIds: ["fanta"],
    unitPrice: 20,
    ...pastWeek(monthsAgo),
  },
]);

const ALTERNATIVE_OFFER: SeedOffer = {
  id: "netto-cola-eller-fanta",
  chainId: "netto",
  title: "Coca-Cola eller Fanta",
  productIds: ["cola", "fanta"],
  unitPrice: 10,
  ...CURRENT_WEEK,
};

async function openDetail(cardName: string): Promise<HTMLElement> {
  const user = userEvent.setup();
  const trigger = await screen.findByRole(
    "button",
    { name: cardName },
    { timeout: 3000 },
  );
  await user.click(trigger);
  return screen.findByRole("dialog", { name: new RegExp(cardName) });
}

describe("Alternative Offer detail view (#106)", () => {
  it("shows one card with the best Price Verdict and one section per Product with its own verdict and price history", async () => {
    renderAppAgainstServer([...PAST_COLA_AND_FANTA, ALTERNATIVE_OFFER]);

    const card = (
      await screen.findByRole(
        "button",
        { name: "Coca-Cola eller Fanta" },
        { timeout: 3000 },
      )
    ).closest("article")!;
    expect(within(card).getByText("Skarpt tilbud")).toBeInTheDocument();

    const dialog = await openDetail("Coca-Cola eller Fanta");
    const colaSection = within(dialog).getByRole("region", { name: "Cola" });
    const fantaSection = within(dialog).getByRole("region", {
      name: "Appelsinvand",
    });
    expect(within(colaSection).getByText("Over median")).toBeInTheDocument();
    expect(
      within(fantaSection).getByText("Skarpt tilbud"),
    ).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(
      within(fantaSection).getByRole("button", { name: "Vis prishistorik" }),
    );
    expect(
      await within(fantaSection).findByText("Historiske tilbud (4)"),
    ).toBeInTheDocument();
    expect(
      within(colaSection).queryByText(/Historiske tilbud/),
    ).not.toBeInTheDocument();
  });

  it("links an entry added from a Product's section to that Product, and one added from the card to none", async () => {
    const { server } = renderAppAgainstServer([ALTERNATIVE_OFFER]);
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole(
        "button",
        { name: "Tilføj Coca-Cola eller Fanta til indkøbsliste" },
        { timeout: 3000 },
      ),
    );
    const dialog = await openDetail("Coca-Cola eller Fanta");
    await user.click(
      within(
        within(dialog).getByRole("region", { name: "Appelsinvand" }),
      ).getByRole("button", { name: "Tilføj Appelsinvand til indkøbsliste" }),
    );

    await waitFor(async () => {
      const list = (await (
        await server.request("/api/shopping-list")
      ).json()) as ShoppingListResponse;
      expect(
        list.entries.map((e) => [e.selectedOfferId, e.productId]),
      ).toEqual([
        [ALTERNATIVE_OFFER.id, null],
        [ALTERNATIVE_OFFER.id, "fanta"],
      ]);
    });
    await waitFor(() =>
      expect(
        within(
          within(dialog).getByRole("region", { name: "Appelsinvand" }),
        ).getByRole("button", {
          name: "På indkøbslisten (1) · tilføj Appelsinvand til indkøbsliste",
        }),
      ).toBeInTheDocument(),
    );
    expect(
      within(
        within(dialog).getByRole("region", { name: "Cola" }),
      ).getByRole("button", { name: "Tilføj Cola til indkøbsliste" }),
    ).toBeInTheDocument();
    // The Offer's own button counts only the entry it adds to: the card's.
    expect(
      within(dialog).getByRole("button", {
        name: "På indkøbslisten (1) · +1",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "På indkøbslisten (1) · tilføj Coca-Cola eller Fanta til indkøbsliste",
      }),
    ).toBeInTheDocument();
  });

  it("lists the Alternative Offer under its full title in a Product's own view", async () => {
    renderAppAgainstServer([
      {
        id: "rema-cola",
        chainId: "rema-1000",
        title: "Coca-Cola 1,5 l",
        productIds: ["cola"],
        unitPrice: 12,
        ...CURRENT_WEEK,
      },
      ALTERNATIVE_OFFER,
    ]);

    const dialog = await openDetail("Cola");
    const shared = within(dialog).getByRole("region", {
      name: /Også på tilbud som alternativ/,
    });
    expect(
      within(shared).getByText("Coca-Cola eller Fanta"),
    ).toBeInTheDocument();
  });

  it("shows a single-Product Offer as before, without Product sections", async () => {
    renderAppAgainstServer([
      {
        id: "netto-cola",
        chainId: "netto",
        title: "Coca-Cola 1,5 l",
        productIds: ["cola"],
        unitPrice: 10,
        ...CURRENT_WEEK,
      },
    ]);

    const dialog = await openDetail("Cola");
    expect(within(dialog).getByRole("tab", { name: "Prishistorik" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("region")).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: "Vis prishistorik" }),
    ).not.toBeInTheDocument();
  });
});
