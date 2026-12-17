// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../../src/client/App.js";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type { CircularDataSource } from "../../src/server/ingestion/circular-data-source.js";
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
    return server.request(url, init);
  };
  render(<App fetchImpl={fetchImpl} />);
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
