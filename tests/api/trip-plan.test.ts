import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  AppSettingsDto,
  OffersResponse,
  OptimizeTripPlanResponse,
  ShoppingListEntryDto,
} from "../../src/shared/types.js";

function createFakeDataSource(
  circularsByChain: Record<string, ExternalCircular[]> = {},
  offersByCircular: Record<string, ExternalOffer[]> = {},
): CircularDataSource {
  return {
    sourceName: "fake",
    async fetchCirculars(chainExternalIds: string[]) {
      const result: ExternalCircular[] = [];
      for (const chainExternalId of chainExternalIds) {
        result.push(...(circularsByChain[chainExternalId] ?? []));
      }
      return result;
    },
    async fetchOffers(circularExternalId: string) {
      return offersByCircular[circularExternalId] ?? [];
    },
  };
}

describe("NemTilbud Ticket #9 Configurable K-Chain Trip Plan Optimizer API + SQLite seam", () => {
  it("migrates legacy app_settings tables cleanly and persists tripPlanPriorityMode and tripPlanMaxChains via GET/PATCH /api/settings", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nemtilbud-t9-"));
    const dbPath = path.join(tmpDir, "legacy.db");

    try {
      // Create a legacy SQLite DB where app_settings lacks trip_plan_* columns
      const legacy = new Database(dbPath);
      legacy.exec(`
        CREATE TABLE app_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          default_chain_ids_json TEXT NOT NULL,
          include_non_food INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );
        INSERT INTO app_settings (id, default_chain_ids_json, include_non_food, updated_at)
        VALUES (1, '["rema-1000","netto","lidl"]', 0, '2026-11-01T10:00:00.000Z');
      `);
      legacy.close();

      // Reopen via createDatabase -> idempotent PRAGMA/ALTER migration adds columns with defaults
      const db = createDatabase(dbPath);
      const now = new Date("2026-11-30T10:00:00.000Z");
      const app = createApp({
        db,
        dataSource: createFakeDataSource(),
        clock: () => now,
      });

      const initialRes = await app.request("/api/settings");
      expect(initialRes.status).toBe(200);
      const initialSettings = (await initialRes.json()) as AppSettingsDto;
      expect(initialSettings).toMatchObject({
        defaultChainIds: ["rema-1000", "netto", "lidl"],
        includeNonFood: false,
        tripPlanPriorityMode: "max_coverage_then_lowest_total",
        tripPlanMaxChains: 2,
      });

      // Persist updated Trip Plan priority mode and max Chain count N
      const patchRes = await app.request("/api/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tripPlanPriorityMode: "full_coverage_only",
          tripPlanMaxChains: 3,
        }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as AppSettingsDto;
      expect(patched).toMatchObject({
        defaultChainIds: ["rema-1000", "netto", "lidl"],
        tripPlanPriorityMode: "full_coverage_only",
        tripPlanMaxChains: 3,
      });

      // Verify persisted across subsequent GET
      const afterGet = (await (
        await app.request("/api/settings")
      ).json()) as AppSettingsDto;
      expect(afterGet.tripPlanPriorityMode).toBe("full_coverage_only");
      expect(afterGet.tripPlanMaxChains).toBe(3);

      // Reject invalid priority mode and max Chain count
      const badModeRes = await app.request("/api/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tripPlanPriorityMode: "cheapest_magic" }),
      });
      expect(badModeRes.status).toBe(400);

      const badMaxRes = await app.request("/api/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tripPlanMaxChains: 0 }),
      });
      expect(badMaxRes.status).toBe(400);

      db.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("evaluates all subsets <= N via canonical productId, computes per-Chain subtotals/savings, excludes checked items, separates uncovered and free-text entries, and returns top-3 alternatives", async () => {
    const db = createDatabase(":memory:");
    const now = new Date("2026-11-30T10:00:00.000Z");

    const makeCircular = (
      externalId: string,
      chainExternalId: string,
      label: string,
      offerCount: number,
    ): ExternalCircular => ({
      source: "fake",
      externalId,
      chainExternalId,
      label,
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T10:00:00.000Z",
      isNonFood: false,
      offerCount,
      rawSnapshot: { id: externalId },
    });

    const makeOffer = (
      externalId: string,
      circularExternalId: string,
      chainExternalId: string,
      title: string,
      description: string,
      totalPrice: number,
    ): ExternalOffer => ({
      source: "fake",
      externalId,
      circularExternalId,
      chainExternalId,
      title,
      description,
      totalPrice,
      prePrice: null,
      currency: "DKK",
      imageUrl: null,
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T10:00:00.000Z",
      circularPage: 1,
      rawQuantity: null,
      rawSnapshot: { id: externalId },
    });

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [makeCircular("rema-w49", "rema-1000", "REMA 1000 Uge 49", 3)],
        "netto": [makeCircular("netto-w49", "netto", "Netto Uge 49", 3)],
        "lidl": [makeCircular("lidl-w49", "lidl", "Lidl Uge 49", 3)],
        "meny": [makeCircular("meny-w49", "meny", "MENY Uge 49", 2)],
      },
      {
        "rema-w49": [
          makeOffer("rema-lurpak", "rema-w49", "rema-1000", "Lurpak smør", "200 g", 18),
          makeOffer("rema-milk", "rema-w49", "rema-1000", "Arla letmælk", "1 l", 12),
          makeOffer("rema-pasta", "rema-w49", "rema-1000", "Barilla pasta", "500 g", 15),
        ],
        "netto-w49": [
          makeOffer("netto-lurpak", "netto-w49", "netto", "Lurpak smør", "200 g", 14),
          makeOffer("netto-milk", "netto-w49", "netto", "Arla letmælk", "1 l", 11),
          makeOffer("netto-eggs", "netto-w49", "netto", "Danæg skrabeæg", "10 stk.", 24),
        ],
        "lidl-w49": [
          makeOffer("lidl-lurpak", "lidl-w49", "lidl", "Lurpak smør", "200 g", 16),
          makeOffer("lidl-milk", "lidl-w49", "lidl", "Arla letmælk", "1 l", 10),
          makeOffer("lidl-coffee", "lidl-w49", "lidl", "Merrild kaffe", "400 g", 32),
        ],
        "meny-w49": [
          makeOffer("meny-coffee", "meny-w49", "meny", "Merrild kaffe", "400 g", 45),
          makeOffer("meny-eggs", "meny-w49", "meny", "Danæg skrabeæg", "10 stk.", 28),
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => now });
    await app.request("/api/sync", { method: "POST" });

    const offersBody = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;

    const findOffer = (chainId: string, titlePart: string) => {
      const offer = offersBody.groups
        .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
        .find(
          (o) =>
            o.chainId === chainId &&
            o.title.toLowerCase().includes(titlePart.toLowerCase()),
        );
      expect(offer).toBeDefined();
      return offer!;
    };

    const remaLurpak = findOffer("rema-1000", "lurpak");
    const remaMilk = findOffer("rema-1000", "letmælk");
    const remaPasta = findOffer("rema-1000", "barilla");
    const menyCoffee = findOffer("meny", "merrild");
    const menyEggs = findOffer("meny", "danæg");

    // User clicks only REMA 1000 and MENY offers (baseline = 36 + 24 + 45 + 28 = 133 kr.)
    const addOffer = async (selectedOfferId: string, quantity = 1) =>
      (await (
        await app.request("/api/shopping-list", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "offer", selectedOfferId, quantity }),
        })
      ).json()) as ShoppingListEntryDto;

    await addOffer(remaLurpak.id, 2);
    await addOffer(remaMilk.id, 2);
    await addOffer(menyCoffee.id, 1);
    await addOffer(menyEggs.id, 1);
    const checkedPasta = await addOffer(remaPasta.id, 1);

    // Mark Barilla pasta as checked -> must be excluded from Trip Plan
    await app.request(`/api/shopping-list/${checkedPasta.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ checked: true }),
    });

    // Add free-text entry -> must appear separated in freeTextEntries
    await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "free_text", label: "bagepapir", quantity: 1 }),
    });

    // Optimize over 4 eligible Chains with N = 2
    const optimizeRes = await app.request("/api/trip-plan/optimize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        eligibleChainIds: ["rema-1000", "netto", "lidl", "meny"],
        maxChains: 2,
        priorityMode: "max_coverage_then_lowest_total",
      }),
    });
    expect(optimizeRes.status).toBe(200);
    const planRes = (await optimizeRes.json()) as OptimizeTripPlanResponse;

    expect(planRes.status).toBe("optimal");
    expect(planRes.priorityMode).toBe("max_coverage_then_lowest_total");
    expect(planRes.evaluatedSubsetCount).toBe(10); // C(4,1) + C(4,2)
    expect(planRes.totalOfferEntryCount).toBe(4);
    expect(planRes.freeTextEntryCount).toBe(1);
    expect(planRes.fullCoverageFeasible).toBe(true);
    expect(planRes.minChainsForFullCoverage).toBe(2);

    // Recommended plan: {netto, lidl} -> 4/4 covered, grandTotal 104 kr., baseline 133 kr., savings 29 kr.
    expect(planRes.recommendedPlan).not.toBeNull();
    const rec = planRes.recommendedPlan!;
    expect(rec.chainIds).toEqual(["netto", "lidl"]);
    expect(rec.coveredEntryCount).toBe(4);
    expect(rec.uncoveredEntryCount).toBe(0);
    expect(rec.isFullCoverage).toBe(true);
    expect(rec.grandTotal).toBe(104);
    expect(rec.selectedBaselineTotal).toBe(133);
    expect(rec.savingsVsSelected).toBe(29);
    expect(rec.chainGroups).toHaveLength(2);

    const nettoGroup = rec.chainGroups.find((g) => g.chainId === "netto")!;
    const lidlGroup = rec.chainGroups.find((g) => g.chainId === "lidl")!;
    expect(nettoGroup.entryCount).toBe(2);
    expect(nettoGroup.subtotal).toBe(52); // Lurpak 2*14=28 + Eggs 24
    expect(nettoGroup.savingsVsSelected).toBe(12); // (36-28) + (28-24)
    expect(lidlGroup.entryCount).toBe(2);
    expect(lidlGroup.subtotal).toBe(52); // Milk 2*10=20 + Coffee 32
    expect(lidlGroup.savingsVsSelected).toBe(17); // (24-20) + (45-32)
    expect(
      nettoGroup.entries.every((e) => e.switchedChain === true),
    ).toBe(true);

    // Uncovered and free-text separation
    expect(planRes.uncoveredEntries).toEqual([]);
    expect(planRes.freeTextEntries).toEqual([
      expect.objectContaining({ label: "bagepapir", quantity: 1 }),
    ]);

    // Top 3 alternatives ranked by coverage then lowest total
    expect(planRes.alternatives).toHaveLength(3);
    expect(
      planRes.alternatives.map((a) => ({
        chainIds: a.chainIds,
        covered: a.coveredEntryCount,
        grandTotal: a.grandTotal,
        savings: a.savingsVsSelected,
      })),
    ).toEqual([
      { chainIds: ["lidl", "meny"], covered: 4, grandTotal: 112, savings: 21 },
      { chainIds: ["netto", "meny"], covered: 4, grandTotal: 119, savings: 14 },
      { chainIds: ["rema-1000", "meny"], covered: 4, grandTotal: 133, savings: 0 },
    ]);

    // Now test N = 1 -> best single chain is Netto (3/4 covered, 74 kr., Merrild uncovered)
    const singleChainRes = (await (
      await app.request("/api/trip-plan/optimize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eligibleChainIds: ["rema-1000", "netto", "lidl", "meny"],
          maxChains: 1,
          priorityMode: "max_coverage_then_lowest_total",
        }),
      })
    ).json()) as OptimizeTripPlanResponse;

    expect(singleChainRes.fullCoverageFeasible).toBe(false);
    expect(singleChainRes.minChainsForFullCoverage).toBe(2);
    expect(singleChainRes.recommendedPlan?.chainIds).toEqual(["netto"]);
    expect(singleChainRes.recommendedPlan?.coveredEntryCount).toBe(3);
    expect(singleChainRes.recommendedPlan?.grandTotal).toBe(74);
    expect(singleChainRes.uncoveredEntries).toHaveLength(1);
    expect(singleChainRes.uncoveredEntries[0]).toMatchObject({
      label: "Merrild kaffe",
      reason: "not_in_selected_chains",
    });
    expect(singleChainRes.alternatives.map((a) => a.chainIds)).toEqual([
      ["lidl"],
      ["rema-1000"],
      ["meny"],
    ]);

    db.close();
  });

  it("enforces all three priority modes (max_coverage_then_lowest_total, lowest_total_then_max_coverage, full_coverage_only feasible & infeasible) and uses persisted settings defaults", async () => {
    const db = createDatabase(":memory:");
    const now = new Date("2026-11-30T10:00:00.000Z");

    const makeCircular = (
      externalId: string,
      chainExternalId: string,
      label: string,
      offerCount: number,
    ): ExternalCircular => ({
      source: "fake",
      externalId,
      chainExternalId,
      label,
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T10:00:00.000Z",
      isNonFood: false,
      offerCount,
      rawSnapshot: { id: externalId },
    });

    const makeOffer = (
      externalId: string,
      circularExternalId: string,
      chainExternalId: string,
      title: string,
      description: string,
      totalPrice: number,
    ): ExternalOffer => ({
      source: "fake",
      externalId,
      circularExternalId,
      chainExternalId,
      title,
      description,
      totalPrice,
      prePrice: null,
      currency: "DKK",
      imageUrl: null,
      validFrom: "2026-11-28T23:00:00.000Z",
      validTo: "2026-12-05T22:59:59.000Z",
      publishedAt: "2026-11-25T10:00:00.000Z",
      circularPage: 1,
      rawQuantity: null,
      rawSnapshot: { id: externalId },
    });

    // 3 offer-backed items across 4 Chains:
    // - Item A (Lurpak smør): REMA 10, Netto 12, MENY 20
    // - Item B (Arla letmælk): REMA 10, Lidl 18, MENY 20
    // - Item C (Merrild kaffe): Lidl 40, MENY 50
    // Note tie at grandTotal = 20:
    //   {rema-1000} covers 2/3 (Lurpak 10 + Milk 10) = 20 kr
    //   {netto} covers 1/3 (Lurpak 12) = 12 kr  (strictly lowest grandTotal)
    //   {lidl} covers 2/3 (Milk 18 + Coffee 40) = 58 kr
    //   {meny} covers 3/3 (20 + 20 + 50) = 90 kr
    //   {rema-1000, lidl} covers 3/3 (10 + 10 + 40) = 60 kr
    //   {netto, lidl} covers 3/3 (12 + 18 + 40) = 70 kr
    //   {rema-1000, meny} covers 3/3 (10 + 10 + 50) = 70 kr
    const dataSource = createFakeDataSource(
      {
        "rema-1000": [makeCircular("rema-w49", "rema-1000", "REMA 1000 Uge 49", 2)],
        "netto": [makeCircular("netto-w49", "netto", "Netto Uge 49", 1)],
        "lidl": [makeCircular("lidl-w49", "lidl", "Lidl Uge 49", 2)],
        "meny": [makeCircular("meny-w49", "meny", "MENY Uge 49", 3)],
      },
      {
        "rema-w49": [
          makeOffer("rema-lurpak", "rema-w49", "rema-1000", "Lurpak smør", "200 g", 10),
          makeOffer("rema-milk", "rema-w49", "rema-1000", "Arla letmælk", "1 l", 10),
        ],
        "netto-w49": [
          makeOffer("netto-lurpak", "netto-w49", "netto", "Lurpak smør", "200 g", 12),
        ],
        "lidl-w49": [
          makeOffer("lidl-milk", "lidl-w49", "lidl", "Arla letmælk", "1 l", 18),
          makeOffer("lidl-coffee", "lidl-w49", "lidl", "Merrild kaffe", "400 g", 40),
        ],
        "meny-w49": [
          makeOffer("meny-lurpak", "meny-w49", "meny", "Lurpak smør", "200 g", 20),
          makeOffer("meny-milk", "meny-w49", "meny", "Arla letmælk", "1 l", 20),
          makeOffer("meny-coffee", "meny-w49", "meny", "Merrild kaffe", "400 g", 50),
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => now });
    await app.request("/api/sync", { method: "POST" });

    const offersBody = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;

    const findOffer = (chainId: string, titlePart: string) =>
      offersBody.groups
        .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
        .find(
          (o) =>
            o.chainId === chainId &&
            o.title.toLowerCase().includes(titlePart.toLowerCase()),
        )!;

    for (const offer of [
      findOffer("meny", "lurpak"),
      findOffer("meny", "letmælk"),
      findOffer("meny", "merrild"),
    ]) {
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "offer", selectedOfferId: offer.id }),
      });
    }

    // 1. max_coverage_then_lowest_total with N = 2 -> {rema-1000, lidl} (3/3, 60 kr.)
    const maxCovRes = (await (
      await app.request("/api/trip-plan/optimize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eligibleChainIds: ["rema-1000", "netto", "lidl", "meny"],
          maxChains: 2,
          priorityMode: "max_coverage_then_lowest_total",
        }),
      })
    ).json()) as OptimizeTripPlanResponse;
    expect(maxCovRes.status).toBe("optimal");
    expect(maxCovRes.recommendedPlan?.chainIds).toEqual(["rema-1000", "lidl"]);
    expect(maxCovRes.recommendedPlan?.grandTotal).toBe(60);
    expect(maxCovRes.recommendedPlan?.coveredEntryCount).toBe(3);

    // 2. lowest_total_then_max_coverage with N = 2 -> {netto} (12 kr, 1/3) beats {rema-1000} (20 kr, 2/3)
    const lowTotalRes = (await (
      await app.request("/api/trip-plan/optimize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eligibleChainIds: ["rema-1000", "netto", "lidl", "meny"],
          maxChains: 2,
          priorityMode: "lowest_total_then_max_coverage",
        }),
      })
    ).json()) as OptimizeTripPlanResponse;
    expect(lowTotalRes.status).toBe("optimal");
    expect(lowTotalRes.recommendedPlan?.chainIds).toEqual(["netto"]);
    expect(lowTotalRes.recommendedPlan?.grandTotal).toBe(12);
    expect(lowTotalRes.recommendedPlan?.coveredEntryCount).toBe(1);
    expect(lowTotalRes.alternatives[0]?.chainIds).toEqual(["rema-1000"]);
    expect(lowTotalRes.alternatives[0]?.grandTotal).toBe(20);
    expect(lowTotalRes.alternatives[0]?.coveredEntryCount).toBe(2);

    // 3. full_coverage_only when feasible with N = 1 (MENY alone covers 3/3 for 90 kr)
    //    Only 100%-coverage subsets appear in recommendedPlan & alternatives!
    const fullFeasibleRes = (await (
      await app.request("/api/trip-plan/optimize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eligibleChainIds: ["rema-1000", "netto", "lidl", "meny"],
          maxChains: 1,
          priorityMode: "full_coverage_only",
        }),
      })
    ).json()) as OptimizeTripPlanResponse;
    expect(fullFeasibleRes.status).toBe("optimal");
    expect(fullFeasibleRes.fullCoverageFeasible).toBe(true);
    expect(fullFeasibleRes.minChainsForFullCoverage).toBe(1);
    expect(fullFeasibleRes.recommendedPlan?.chainIds).toEqual(["meny"]);
    expect(fullFeasibleRes.recommendedPlan?.isFullCoverage).toBe(true);
    expect(fullFeasibleRes.alternatives).toEqual([]); // No other single chain has 100% coverage!

    // 4. full_coverage_only when INFEASIBLE (exclude MENY, use N = 1 -> requires at least 2 Chains: {rema-1000, lidl} or {netto, lidl})
    //    Also test that persisted settings drive POST /api/trip-plan/optimize with empty body!
    await app.request("/api/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        defaultChainIds: ["rema-1000", "netto", "lidl"],
        tripPlanMaxChains: 1,
        tripPlanPriorityMode: "full_coverage_only",
      }),
    });

    const infeasibleRes = (await (
      await app.request("/api/trip-plan/optimize", { method: "POST" })
    ).json()) as OptimizeTripPlanResponse;

    expect(infeasibleRes.status).toBe("full_coverage_infeasible");
    expect(infeasibleRes.priorityMode).toBe("full_coverage_only");
    expect(infeasibleRes.maxChains).toBe(1);
    expect(infeasibleRes.eligibleChainIds).toEqual(["rema-1000", "netto", "lidl"]);
    expect(infeasibleRes.fullCoverageFeasible).toBe(false);
    expect(infeasibleRes.minChainsForFullCoverage).toBe(2);
    // Fallback returns highest-coverage option ({rema-1000}, 2/3, 20 kr) with Merrild uncovered
    expect(infeasibleRes.recommendedPlan?.chainIds).toEqual(["rema-1000"]);
    expect(infeasibleRes.recommendedPlan?.isFullCoverage).toBe(false);
    expect(infeasibleRes.uncoveredEntries).toHaveLength(1);
    expect(infeasibleRes.uncoveredEntries[0]?.label).toBe("Merrild kaffe");

    db.close();
  });

  it("accurately computes multi-buy minBuyQuantity and requested quantity checkout costs, handles non-food/expired/empty lists, and rejects invalid inputs", async () => {
    const db = createDatabase(":memory:");
    let currentTime = new Date("2026-11-30T10:00:00.000Z");

    const dataSource = createFakeDataSource(
      {
        "rema-1000": [
          {
            source: "fake",
            externalId: "rema-w49",
            chainExternalId: "rema-1000",
            label: "REMA 1000 Uge 49",
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            isNonFood: false,
            offerCount: 2,
            rawSnapshot: { id: "rema-w49" },
          },
          {
            source: "fake",
            externalId: "rema-nonfood",
            chainExternalId: "rema-1000",
            label: "REMA Nonfood Uge 49",
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            isNonFood: true,
            offerCount: 1,
            rawSnapshot: { id: "rema-nonfood" },
          },
        ],
        "netto": [
          {
            source: "fake",
            externalId: "netto-w49",
            chainExternalId: "netto",
            label: "Netto Uge 49",
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            isNonFood: false,
            offerCount: 1,
            rawSnapshot: { id: "netto-w49" },
          },
        ],
      },
      {
        "rema-w49": [
          // Multi-buy "3 for 30 kr." -> minBuyQuantity = 3, totalPrice = 30
          {
            source: "fake",
            externalId: "rema-pasta",
            circularExternalId: "rema-w49",
            chainExternalId: "rema-1000",
            title: "Barilla pasta",
            description: "3 for 30 kr.\n500 g",
            totalPrice: 30,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "rema-pasta" },
          },
        ],
        "rema-nonfood": [
          {
            source: "fake",
            externalId: "rema-lamp",
            circularExternalId: "rema-nonfood",
            chainExternalId: "rema-1000",
            title: "Bordlampe",
            description: "1 stk.",
            totalPrice: 99,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "rema-lamp" },
          },
        ],
        "netto-w49": [
          // Single-unit 12 kr.
          {
            source: "fake",
            externalId: "netto-pasta",
            circularExternalId: "netto-w49",
            chainExternalId: "netto",
            title: "Barilla pasta",
            description: "500 g",
            totalPrice: 12,
            prePrice: null,
            currency: "DKK",
            imageUrl: null,
            validFrom: "2026-11-28T23:00:00.000Z",
            validTo: "2026-12-05T22:59:59.000Z",
            publishedAt: "2026-11-25T10:00:00.000Z",
            circularPage: 1,
            rawQuantity: null,
            rawSnapshot: { id: "netto-pasta" },
          },
        ],
      },
    );

    const app = createApp({ db, dataSource, clock: () => currentTime });
    await app.request("/api/sync", { method: "POST" });

    // Empty Shopping List -> status: "empty"
    const emptyRes = (await (
      await app.request("/api/trip-plan/optimize", { method: "POST" })
    ).json()) as OptimizeTripPlanResponse;
    expect(emptyRes.status).toBe("empty");
    expect(emptyRes.recommendedPlan).toBeNull();
    expect(emptyRes.alternatives).toEqual([]);

    const offersBody = (await (
      await app.request("/api/offers?window=current&includeNonFood=true")
    ).json()) as OffersResponse;
    const remaPasta = offersBody.groups
      .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
      .find(
        (o) =>
          o.chainId === "rema-1000" &&
          o.title.toLowerCase().includes("barilla"),
      )!;
    expect(remaPasta.minBuyQuantity).toBe(3);

    // Add REMA's "3 for 30 kr." pasta with quantity = 1
    const pastaEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "offer",
          selectedOfferId: remaPasta.id,
          quantity: 1,
        }),
      })
    ).json()) as ShoppingListEntryDto;

    const optimize = async () =>
      (await (
        await app.request("/api/trip-plan/optimize", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            eligibleChainIds: ["rema-1000", "netto"],
            maxChains: 1,
          }),
        })
      ).json()) as OptimizeTripPlanResponse;

    // qty = 1: REMA bundle costs 30 kr (1 bundle = 3 units), Netto single costs 12 kr -> Netto wins, saves 18 kr
    const qty1 = await optimize();
    expect(qty1.recommendedPlan?.chainIds).toEqual(["netto"]);
    expect(qty1.recommendedPlan?.grandTotal).toBe(12);
    expect(qty1.recommendedPlan?.selectedBaselineTotal).toBe(30);
    expect(qty1.recommendedPlan?.savingsVsSelected).toBe(18);
    expect(qty1.alternatives[0]?.chainIds).toEqual(["rema-1000"]);
    expect(qty1.alternatives[0]?.grandTotal).toBe(30);
    expect(qty1.alternatives[0]?.chainGroups[0]?.entries[0]).toMatchObject({
      bundleCount: 1,
      effectiveUnits: 3,
      checkoutTotal: 30,
    });

    // qty = 3: REMA bundle costs 30 kr (1 bundle = 3 units), Netto costs 36 kr -> REMA wins!
    await app.request(`/api/shopping-list/${pastaEntry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ quantity: 3 }),
    });
    const qty3 = await optimize();
    expect(qty3.recommendedPlan?.chainIds).toEqual(["rema-1000"]);
    expect(qty3.recommendedPlan?.grandTotal).toBe(30);
    expect(qty3.recommendedPlan?.savingsVsSelected).toBe(0);
    expect(qty3.recommendedPlan?.chainGroups[0]?.entries[0]).toMatchObject({
      quantity: 3,
      bundleCount: 1,
      effectiveUnits: 3,
      checkoutTotal: 30,
    });

    // qty = 4: REMA requires ceil(4/3) = 2 bundles = 6 units for 60 kr; Netto costs 4 * 12 = 48 kr -> Netto wins, saves 12 kr!
    await app.request(`/api/shopping-list/${pastaEntry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ quantity: 4 }),
    });
    const qty4 = await optimize();
    expect(qty4.recommendedPlan?.chainIds).toEqual(["netto"]);
    expect(qty4.recommendedPlan?.grandTotal).toBe(48);
    expect(qty4.recommendedPlan?.selectedBaselineTotal).toBe(60);
    expect(qty4.recommendedPlan?.savingsVsSelected).toBe(12);
    expect(qty4.alternatives[0]?.chainIds).toEqual(["rema-1000"]);
    expect(qty4.alternatives[0]?.grandTotal).toBe(60);
    expect(qty4.alternatives[0]?.chainGroups[0]?.entries[0]).toMatchObject({
      quantity: 4,
      bundleCount: 2,
      effectiveUnits: 6,
      checkoutTotal: 60,
    });

    // Also verify includeNonFood filtering: add Bordlampe (non-food) to Shopping List
    const remaLamp = offersBody.groups
      .flatMap((g) => [g.bestOffer, ...g.alternativeOffers])
      .find((o) => o.title.toLowerCase().includes("bordlampe"))!;
    const lampEntry = (await (
      await app.request("/api/shopping-list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "offer", selectedOfferId: remaLamp.id }),
      })
    ).json()) as ShoppingListEntryDto;

    const excludeNonFoodRes = (await (
      await app.request("/api/trip-plan/optimize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eligibleChainIds: ["rema-1000", "netto"],
          maxChains: 2,
          includeNonFood: false,
        }),
      })
    ).json()) as OptimizeTripPlanResponse;
    expect(excludeNonFoodRes.uncoveredEntries).toEqual([
      expect.objectContaining({
        shoppingListEntryId: lampEntry.id,
        reason: "no_valid_offer",
      }),
    ]);

    const includeNonFoodRes = (await (
      await app.request("/api/trip-plan/optimize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eligibleChainIds: ["rema-1000", "netto"],
          maxChains: 2,
          includeNonFood: true,
        }),
      })
    ).json()) as OptimizeTripPlanResponse;
    expect(includeNonFoodRes.uncoveredEntries).toEqual([]);
    expect(includeNonFoodRes.recommendedPlan?.coveredEntryCount).toBe(2);
    expect(includeNonFoodRes.recommendedPlan?.grandTotal).toBe(147); // Netto pasta 48 + REMA lamp 99

    await app.request(`/api/shopping-list/${lampEntry.id}`, { method: "DELETE" });

    // Advance Clock past expiry -> no currently valid offers -> status: "no_matching_offers", uncovered with reason "no_valid_offer"
    currentTime = new Date("2026-12-08T10:00:00.000Z");
    const expiredRes = await optimize();
    expect(expiredRes.status).toBe("no_matching_offers");
    expect(expiredRes.recommendedPlan).toBeNull();
    expect(expiredRes.uncoveredEntries).toHaveLength(1);
    expect(expiredRes.uncoveredEntries[0]?.reason).toBe("no_valid_offer");

    // Validation errors return 400
    expect(
      (
        await app.request("/api/trip-plan/optimize", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ eligibleChainIds: [] }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request("/api/trip-plan/optimize", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ maxChains: 0 }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request("/api/trip-plan/optimize", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ priorityMode: "invalid_mode" }),
        })
      ).status,
    ).toBe(400);

    db.close();
  });
});
