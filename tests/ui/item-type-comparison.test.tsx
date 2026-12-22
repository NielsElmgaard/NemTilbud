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
import { insertOffer, insertProduct } from "../helpers/offer-product-seed.js";

/**
 * The Offer detail view compares the Offer with other current Offers of the
 * same Item Type, from every selected Chain and every Brand (ADR-0011, #126).
 */

afterEach(() => {
  cleanup();
});

const NOW = new Date("2026-12-02T12:00:00.000Z");
const CURRENT_WEEK = {
  validFrom: "2026-11-30T00:00:00.000Z",
  validTo: "2026-12-06T23:59:59.000Z",
};
const NEXT_WEEK = {
  validFrom: "2026-12-07T00:00:00.000Z",
  validTo: "2026-12-13T23:59:59.000Z",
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

interface SeedProduct {
  id: string;
  name: string;
  brand: string | null;
  itemTypeId: string | null;
}

interface SeedItemOffer {
  id: string;
  chainId: string;
  title: string;
  productIds: string[];
  unitPrice: number;
  unit: "kg" | "l" | "stk";
  validFrom: string;
  validTo: string;
}

const PRODUCTS: SeedProduct[] = [
  {
    id: "flaeskesteg-dansk-gris",
    name: "Flæskesteg Af Dansk Gris",
    brand: null,
    itemTypeId: "flaeskesteg",
  },
  {
    id: "coop-flaeskesteg",
    name: "Coop ovnklar flæskesteg",
    brand: "Coop",
    itemTypeId: "flaeskesteg",
  },
  {
    id: "madvaerket-flaeskesteg",
    name: "MADVÆRKET Flæskesteg",
    brand: null,
    itemTypeId: "flaeskesteg",
  },
  {
    id: "rema-flaeskesteg",
    name: "REMA 1000 Færdigstegt flæskesteg",
    brand: "REMA 1000",
    itemTypeId: "flaeskesteg",
  },
  {
    id: "palaekker-palaeg",
    name: "PÅLÆKKER Pålæg",
    brand: "PÅLÆKKER",
    itemTypeId: null,
  },
  { id: "gravad-laks", name: "Gravad laks", brand: null, itemTypeId: "gravad-laks" },
  { id: "roeget-laks", name: "Røget laks", brand: null, itemTypeId: "roeget-laks" },
  {
    id: "rema-roeget-laks",
    name: "REMA 1000 Røget laks",
    brand: "REMA 1000",
    itemTypeId: "roeget-laks",
  },
];

const OFFERS: SeedItemOffer[] = [
  {
    id: "netto-flaeskesteg",
    chainId: "netto",
    title: "Flæskesteg Af Dansk Gris",
    productIds: ["flaeskesteg-dansk-gris"],
    unitPrice: 60,
    unit: "kg",
    ...CURRENT_WEEK,
  },
  {
    id: "365-flaeskesteg",
    chainId: "365discount",
    title: "Coop ovnklar flæskesteg",
    productIds: ["coop-flaeskesteg"],
    unitPrice: 79,
    unit: "kg",
    ...CURRENT_WEEK,
  },
  {
    id: "lidl-flaeskesteg",
    chainId: "lidl",
    title: "MADVÆRKET Flæskesteg",
    productIds: ["madvaerket-flaeskesteg"],
    unitPrice: 55,
    unit: "kg",
    ...CURRENT_WEEK,
  },
  {
    id: "rema-flaeskesteg",
    chainId: "rema-1000",
    title: "REMA 1000 Færdigstegt flæskesteg",
    productIds: ["rema-flaeskesteg"],
    unitPrice: 45,
    unit: "stk",
    ...CURRENT_WEEK,
  },
  {
    id: "meny-flaeskesteg-next-week",
    chainId: "meny",
    title: "Flæskesteg Af Dansk Gris",
    productIds: ["flaeskesteg-dansk-gris"],
    unitPrice: 40,
    unit: "kg",
    ...NEXT_WEEK,
  },
  {
    id: "netto-palaeg",
    chainId: "netto",
    title: "PÅLÆKKER Pålæg",
    productIds: ["palaekker-palaeg"],
    unitPrice: 100,
    unit: "kg",
    ...CURRENT_WEEK,
  },
  {
    id: "lidl-gravad-eller-roeget-laks",
    chainId: "lidl",
    title: "Gravad eller røget laks",
    productIds: ["gravad-laks", "roeget-laks"],
    unitPrice: 200,
    unit: "kg",
    ...CURRENT_WEEK,
  },
  {
    id: "rema-roeget-laks",
    chainId: "rema-1000",
    title: "REMA 1000 Røget laks",
    productIds: ["rema-roeget-laks"],
    unitPrice: 180,
    unit: "kg",
    ...CURRENT_WEEK,
  },
];

function renderAppAgainstServer() {
  const db = createDatabase(":memory:");
  const sqlite = db.sqlite!;
  for (const product of PRODUCTS) {
    insertProduct(sqlite, product);
    sqlite
      .prepare(`UPDATE products SET item_type_id = ? WHERE id = ?`)
      .run(product.itemTypeId, product.id);
  }
  for (const { unit, ...offer } of OFFERS) {
    insertOffer(sqlite, offer);
    sqlite
      .prepare(`UPDATE offers SET standard_unit = ? WHERE id = ?`)
      .run(unit, offer.id);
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
}

async function openDetail(cardName: string): Promise<HTMLElement> {
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: cardName }, { timeout: 3000 }),
  );
  return screen.findByRole("dialog", { name: new RegExp(cardName) });
}

/** Each row's text, in order. */
function rowsOf(list: HTMLElement): string[] {
  return within(list)
    .getAllByRole("listitem")
    .map((item) => item.textContent ?? "");
}

describe("Item Type comparison in the Offer detail view (#126)", () => {
  it("lists the other current flæskesteg Offers from every selected Chain, kr/kg ranked by Unit Price and kr/stk after, unranked", async () => {
    renderAppAgainstServer();
    const dialog = await openDetail("Flæskesteg Af Dansk Gris");

    const comparison = within(dialog).getByRole("region", {
      name: /Flæskesteg på tilbud/,
    });
    const ranked = within(comparison).getByRole("list", {
      name: "Pris pr. kg",
    });
    const rankedRows = rowsOf(ranked);
    expect(rankedRows).toHaveLength(2);
    expect(rankedRows[0]).toContain("MADVÆRKET Flæskesteg");
    expect(rankedRows[0]).toContain("Lidl");
    expect(rankedRows[1]).toContain("Coop ovnklar flæskesteg");
    expect(rankedRows[1]).toContain("365discount");

    const unranked = within(comparison).getByRole("list", {
      name: "Kan ikke sammenlignes (anden enhed)",
    });
    const unrankedRows = rowsOf(unranked);
    expect(unrankedRows).toHaveLength(1);
    expect(unrankedRows[0]).toContain("REMA 1000 Færdigstegt flæskesteg");
    expect(unrankedRows[0]).toContain("kr/stk");

    // The viewed Offer and next week's Offer are not listed.
    expect(within(comparison).queryByText(/Netto|MENY/)).not.toBeInTheDocument();
  });

  it("lists no Offers from a Chain the user has deselected", async () => {
    renderAppAgainstServer();
    const user = userEvent.setup();
    await screen.findByRole(
      "button",
      { name: "Flæskesteg Af Dansk Gris" },
      { timeout: 3000 },
    );

    await user.click(screen.getByRole("button", { name: /^Filtre$/i }));
    const filterDialog = await screen.findByRole("dialog", { name: "Filtre" });
    await user.click(within(filterDialog).getByRole("button", { name: "Lidl" }));
    await user.click(
      within(filterDialog).getByRole("button", { name: /Vis \d+ tilbud/i }),
    );
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "MADVÆRKET Flæskesteg" }),
      ).not.toBeInTheDocument();
    });

    const dialog = await openDetail("Flæskesteg Af Dansk Gris");
    const comparison = within(dialog).getByRole("region", {
      name: /Flæskesteg på tilbud/,
    });
    const rankedRows = rowsOf(
      within(comparison).getByRole("list", { name: "Pris pr. kg" }),
    );
    expect(rankedRows).toHaveLength(1);
    expect(rankedRows[0]).toContain("Coop ovnklar flæskesteg");
    expect(rankedRows[0]).toContain("365discount");
    const unrankedRows = rowsOf(
      within(comparison).getByRole("list", {
        name: "Kan ikke sammenlignes (anden enhed)",
      }),
    );
    expect(unrankedRows).toHaveLength(1);
    expect(unrankedRows[0]).toContain("REMA 1000 Færdigstegt flæskesteg");
    expect(
      within(comparison).queryByText(/MADVÆRKET|Lidl/),
    ).not.toBeInTheDocument();
  });

  it("compares an Offer from next week's Circular with the current Offers only", async () => {
    renderAppAgainstServer();
    const user = userEvent.setup();
    await screen.findByRole(
      "button",
      { name: "Flæskesteg Af Dansk Gris" },
      { timeout: 3000 },
    );
    await user.click(screen.getByRole("button", { name: "Næste uge" }));
    const dialog = await openDetail("Flæskesteg Af Dansk Gris");

    const comparison = await within(dialog).findByRole(
      "region",
      { name: /Flæskesteg på tilbud/ },
      { timeout: 3000 },
    );
    const ranked = await within(comparison).findByRole("list", {
      name: "Pris pr. kg",
    });
    const rows = rowsOf(ranked);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("Lidl");
    expect(rows[1]).toContain("Netto");
    expect(rows[2]).toContain("365discount");
    expect(within(comparison).queryByText("MENY")).not.toBeInTheDocument();
  });

  it("shows no comparison for an Offer whose Product has no Item Type", async () => {
    renderAppAgainstServer();
    const dialog = await openDetail("PÅLÆKKER Pålæg");

    expect(
      within(dialog).queryByRole("region", { name: /på tilbud/ }),
    ).not.toBeInTheDocument();
  });

  it("shows one comparison per Product section of an Alternative Offer", async () => {
    renderAppAgainstServer();
    const dialog = await openDetail("Gravad eller røget laks");
    const user = userEvent.setup();

    const gravad = within(dialog).getByRole("region", { name: "Gravad laks" });
    await user.click(
      within(gravad).getByRole("button", { name: /Sammenlign gravad laks/ }),
    );
    expect(
      within(gravad).getByText(/Ingen andre gravad laks på tilbud/),
    ).toBeInTheDocument();

    const roeget = within(dialog).getByRole("region", { name: "Røget laks" });
    await user.click(
      within(roeget).getByRole("button", { name: /Sammenlign røget laks/ }),
    );
    const rows = rowsOf(
      within(roeget).getByRole("list", { name: "Pris pr. kg" }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("REMA 1000 Røget laks");
  });
});
