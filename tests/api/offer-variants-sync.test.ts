import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/server/app.js";
import { BackfillService } from "../../src/server/backfill/backfill-service.js";
import { runCliSync } from "../../src/server/cli/sync.js";
import { type LocalAppDatabase, createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  OfferVariant,
  OfferVariantsAnswer,
  OfferVariantSource,
} from "../../src/server/ingestion/offer-variant-source.js";
import { preferStoredVariants } from "../../src/server/ingestion/offer-variants.js";
import type { OffersResponse, SyncRunResponse } from "../../src/shared/types.js";

const NOW = new Date("2026-12-02T12:00:00.000Z");
const WEEK = {
  validFrom: "2026-11-30T00:00:00.000Z",
  validTo: "2026-12-06T23:59:59.000Z",
};
const WEEKEND = {
  validFrom: "2026-12-04T00:00:00.000Z",
  validTo: "2026-12-06T23:59:59.000Z",
};
const CREAM: OfferVariant = {
  name: "PISKEFLØDE 36%",
  size: 0.5,
  unit: "liter",
  imageUrl: null,
};
const MILK: OfferVariant = {
  name: "SØDMÆLK 3,5%",
  size: 1,
  unit: "liter",
  imageUrl: null,
};
const CREAM_WITH_IMAGE: OfferVariant = {
  ...CREAM,
  imageUrl: "https://example.test/piskefloede.webp",
};
const MILK_WITH_IMAGE: OfferVariant = {
  ...MILK,
  imageUrl: "https://example.test/soedmaelk.webp",
};

function circular(
  externalId: string,
  chainExternalId = "rema-1000",
  window = WEEK,
): ExternalCircular {
  return {
    source: "fake",
    externalId,
    chainExternalId,
    label: externalId,
    ...window,
    publishedAt: "2026-11-25T10:00:00.000Z",
    isNonFood: false,
    offerCount: 1,
    rawSnapshot: {},
  };
}

function offer(
  externalId: string,
  circularExternalId: string,
  overrides: Partial<ExternalOffer> = {},
): ExternalOffer {
  return {
    source: "fake",
    externalId,
    circularExternalId,
    chainExternalId: "rema-1000",
    title: "Lurpak Smør 200 g",
    description: "200 g",
    totalPrice: 14,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    ...WEEK,
    publishedAt: "2026-11-25T10:00:00.000Z",
    circularPage: 1,
    rawQuantity: null,
    rawSnapshot: {},
    ...overrides,
  };
}

function read(...variants: OfferVariant[]): OfferVariantsAnswer {
  return { status: "read", variants };
}

const UNAVAILABLE: OfferVariantsAnswer = { status: "unavailable", cause: "HTTP 403" };

/** What the two sources return; tests change it between syncs. */
interface Upstream {
  circulars: ExternalCircular[];
  offers: ExternalOffer[];
  answers: Record<string, OfferVariantsAnswer>;
}

describe("Offer variants from the variant source (#146)", () => {
  const openDbs: LocalAppDatabase[] = [];
  let logged: string[] = [];

  beforeEach(() => {
    logged = [];
    for (const method of ["log", "warn"] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => {
        logged.push(args.join(" "));
      });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  function dataSourceOf(upstream: Upstream): CircularDataSource {
    return {
      sourceName: "fake",
      async fetchCirculars(chainIds) {
        return upstream.circulars.filter((c) =>
          chainIds.includes(c.chainExternalId),
        );
      },
      async fetchOffers(circularExternalId) {
        return upstream.offers.filter(
          (o) => o.circularExternalId === circularExternalId,
        );
      },
    };
  }

  function setUp(upstream: Upstream, variantSource?: OfferVariantSource | null) {
    const db = createDatabase(":memory:");
    openDbs.push(db);
    const app = createApp({
      db,
      clock: () => NOW,
      dataSource: dataSourceOf(upstream),
      variantSource:
        variantSource === null
          ? undefined
          : (variantSource ?? {
              fetchVariants: async (ids) =>
                new Map(
                  ids.flatMap((id) => {
                    const answer = upstream.answers[id];
                    return answer ? [[id, answer] as const] : [];
                  }),
                ),
            }),
    });
    return {
      db,
      app,
      async sync() {
        const res = await app.request("/api/sync", { method: "POST" });
        expect(res.status).toBe(200);
        return (await res.json()) as SyncRunResponse;
      },
      /** The stored variants per Offer `externalId`; null means never read. */
      stored(): Record<string, OfferVariant[] | null> {
        const rows = db.sqlite
          .prepare("SELECT external_id AS id, variants_json AS json FROM offers")
          .all() as Array<{ id: string; json: string | null }>;
        return Object.fromEntries(
          rows.map(({ id, json }) => [id, json === null ? null : JSON.parse(json)]),
        );
      },
    };
  }

  it("stores each Offer's variants, and tells read without variants from never read", async () => {
    const { sync, stored } = setUp({
      circulars: [circular("uge")],
      offers: [
        offer("mejeri", "uge", {
          title: "Karolines Køkken piskefløde 36% eller Arla sødmælk 3.5%",
        }),
        offer("smoer", "uge"),
        offer("kaffe", "uge", { title: "Merrild Kaffe 400 g", description: "400 g" }),
      ],
      answers: {
        mejeri: read(CREAM_WITH_IMAGE, MILK, MILK),
        smoer: read(),
        kaffe: UNAVAILABLE,
      },
    });

    await sync();

    expect(stored()).toEqual({
      mejeri: [CREAM_WITH_IMAGE, MILK, MILK],
      smoer: [],
      kaffe: null,
    });
  });

  it("keeps stored variants when a later answer is unavailable or empty, also when the price changed", async () => {
    const upstream: Upstream = {
      circulars: [circular("uge")],
      offers: [offer("smoer", "uge")],
      answers: { smoer: read(CREAM) },
    };
    const { db, sync, stored } = setUp(upstream);
    await sync();

    for (const answer of [UNAVAILABLE, read()]) {
      upstream.answers = { smoer: answer };
      upstream.offers = [
        offer("smoer", "uge", { totalPrice: upstream.offers[0]!.totalPrice + 1 }),
      ];
      await sync();
      expect(stored()).toEqual({ smoer: [CREAM] });
    }
    expect(db.sqlite.prepare("SELECT total_price AS p FROM offers").all()).toEqual([
      { p: 16 },
    ]);

    upstream.answers = { smoer: read(MILK) };
    await sync();
    expect(stored()).toEqual({ smoer: [MILK] });
  });

  it("upgrades imageless stored variants when a new read carries imageUrl, and never downgrades on empty, unavailable or imageless re-reads", async () => {
    const upstream: Upstream = {
      circulars: [circular("uge")],
      offers: [offer("smoer", "uge")],
      answers: { smoer: read(CREAM) },
    };
    const { db, app, sync, stored } = setUp(upstream);
    await sync();

    // Simulate a legacy row stored before #186 (no imageUrl property at all).
    db.sqlite
      .prepare("UPDATE offers SET variants_json = ? WHERE external_id = ?")
      .run(
        JSON.stringify([{ name: "PISKEFLØDE 36%", size: 0.5, unit: "liter" }]),
        "smoer",
      );

    upstream.answers = { smoer: read(CREAM_WITH_IMAGE) };
    await sync();
    expect(stored()).toEqual({ smoer: [CREAM_WITH_IMAGE] });

    for (const answer of [UNAVAILABLE, read(), read(MILK)]) {
      upstream.answers = { smoer: answer };
      await sync();
      expect(stored()).toEqual({ smoer: [CREAM_WITH_IMAGE] });
    }

    const res = await app.request("/api/offers?window=current");
    const body = (await res.json()) as OffersResponse;
    expect(body.groups[0]?.bestOffer.variants).toEqual([CREAM_WITH_IMAGE]);
  });

  it("merges per-variant imageUrl across stored and fresh reads while keeping fresh read order and ignoring non-https URLs", async () => {
    const upstream: Upstream = {
      circulars: [circular("uge")],
      offers: [offer("mejeri", "uge")],
      answers: { mejeri: read(CREAM_WITH_IMAGE, MILK) },
    };
    const { sync, stored } = setUp(upstream);
    await sync();

    // Fresh read carries image for MILK only (and reversed order); CREAM image must be retained.
    upstream.answers = {
      mejeri: read(MILK_WITH_IMAGE, { ...CREAM, name: "  piskefløde   36% " }),
    };
    await sync();
    expect(stored()).toEqual({
      mejeri: [
        MILK_WITH_IMAGE,
        { name: "  piskefløde   36% ", size: 0.5, unit: "liter", imageUrl: CREAM_WITH_IMAGE.imageUrl },
      ],
    });

    // Non-https stored URL must not outrank valid imageless variants.
    const imageless = JSON.stringify([CREAM]);
    const insecure = JSON.stringify([
      { ...MILK, imageUrl: "http://example.test/insecure.webp" },
    ]);
    expect(preferStoredVariants(imageless, insecure)).toBe(imageless);
    // Ambiguous duplicate keys with distinct images in another candidate are not guessed.
    const baseWithOtherImage = JSON.stringify([
      CREAM_WITH_IMAGE,
      { name: "MAGNUM", size: 6, unit: "piece", imageUrl: null },
    ]);
    const ambiguous = JSON.stringify([
      { name: "MAGNUM", size: 6, unit: "piece", imageUrl: "https://example.test/a.webp" },
      { name: "MAGNUM", size: 6, unit: "piece", imageUrl: "https://example.test/b.webp" },
    ]);
    expect(preferStoredVariants(baseWithOtherImage, ambiguous)).toBe(baseWithOtherImage);
  });

  it("remembers that an Offer was read without variants when the next answer is unavailable", async () => {
    const upstream: Upstream = {
      circulars: [circular("uge")],
      offers: [offer("smoer", "uge")],
      answers: { smoer: read() },
    };
    const { sync, stored } = setUp(upstream);
    await sync();
    upstream.answers = {};
    await sync();

    expect(stored()).toEqual({ smoer: [] });
  });

  describe("when duplicate Offers are merged", () => {
    // The Offer from the longer Circular survives (ADR-0008).
    const duplicates = {
      circulars: [circular("uge"), circular("weekend", "rema-1000", WEEKEND)],
      offers: [offer("survivor", "uge"), offer("duplicate", "weekend", WEEKEND)],
    };

    it.each([
      ["its own variants", read(CREAM), read(MILK), [CREAM]],
      ["a duplicate's when it was read without variants", read(), read(MILK), [MILK]],
      ["a duplicate's when its answer is unavailable", UNAVAILABLE, read(MILK), [MILK]],
      ["that one copy was read without variants", UNAVAILABLE, read(), []],
    ])("among fetched Offers, the survivor keeps %s", async (_, survivor, duplicate, expected) => {
      const { sync, stored } = setUp({
        ...duplicates,
        answers: { survivor, duplicate },
      });

      const result = await sync();

      expect(result.totalOffersIngested).toBe(1);
      expect(stored()).toEqual({ survivor: expected });
    });

    it.each([
      ["keeps its own variants", read(CREAM), [CREAM]],
      ["takes the duplicate's when it has none", read(), [MILK]],
      [
        "upgrades from the duplicate when its stored variants lack imageUrl",
        read(CREAM),
        [MILK_WITH_IMAGE],
        read(MILK_WITH_IMAGE),
      ],
      [
        "keeps its own variants when both have imageUrl",
        read(CREAM_WITH_IMAGE),
        [CREAM_WITH_IMAGE],
        read(MILK_WITH_IMAGE),
      ],
    ])("a stored Offer %s when only a duplicate is fetched later", async (_, survivor, expected, duplicateAnswer = read(MILK)) => {
      const upstream: Upstream = {
        circulars: [duplicates.circulars[0]!],
        offers: [duplicates.offers[0]!],
        answers: { survivor, duplicate: duplicateAnswer },
      };
      const { sync, stored } = setUp(upstream);
      await sync();
      upstream.circulars = [duplicates.circulars[1]!];
      upstream.offers = [duplicates.offers[1]!];
      await sync();

      expect(stored()).toEqual({ survivor: expected });
    });

    it.each([
      ["keeps its own variants", read(CREAM), read(MILK), [CREAM]],
      ["takes the duplicate's when it has none", read(), read(MILK), [MILK]],
      [
        "upgrades from the duplicate when its stored variants lack imageUrl",
        read(CREAM),
        read(MILK_WITH_IMAGE),
        [MILK_WITH_IMAGE],
      ],
    ].flatMap(([outcome, survivor, duplicate, expected]) => [
      { outcome, survivor, duplicate, expected, via: "sync" },
      { outcome, survivor, duplicate, expected, via: "backfill" },
    ] as Array<{
      outcome: string;
      survivor: OfferVariantsAnswer;
      duplicate: OfferVariantsAnswer;
      expected: OfferVariant[];
      via: string;
    }>))("among stored rows merged by $via, the survivor $outcome", async ({ survivor, duplicate, expected, via }) => {
      const upstream: Upstream = {
        circulars: duplicates.circulars,
        offers: [
          duplicates.offers[0]!,
          { ...duplicates.offers[1]!, totalPrice: 20 },
        ],
        answers: { survivor, duplicate },
      };
      const { db, sync, stored } = setUp(upstream);
      await sync();
      expect(Object.keys(stored())).toHaveLength(2);
      // Stored rows that only now are duplicates, as after a rule change.
      db.sqlite.exec(`
        UPDATE offers SET (total_price, unit_price_min, unit_price_max) =
          (SELECT total_price, unit_price_min, unit_price_max FROM offers
           WHERE external_id = 'survivor')
      `);
      if (via === "sync") {
        upstream.circulars = [];
        await sync();
      } else {
        await new BackfillService({ db, clock: () => NOW }).run({ dryRun: false });
      }

      expect(stored()).toEqual({ survivor: expected });
    });

    it("a stored Offer without variants takes those of a stored row its new price makes a duplicate", async () => {
      const upstream: Upstream = {
        circulars: duplicates.circulars,
        offers: [
          duplicates.offers[0]!,
          { ...duplicates.offers[1]!, totalPrice: 20 },
        ],
        answers: { duplicate: read(MILK) },
      };
      const { sync, stored } = setUp(upstream);
      await sync();
      upstream.offers = [duplicates.offers[0]!, duplicates.offers[1]!];
      upstream.answers = {};
      await sync();

      expect(stored()).toEqual({ survivor: [MILK] });
    });
  });

  const twoChains = {
    circulars: [circular("rema-uge"), circular("netto-uge", "netto")],
    offers: [
      offer("rema-smoer", "rema-uge"),
      offer("rema-kaffe", "rema-uge", {
        title: "Merrild Kaffe 400 g",
        description: "400 g",
      }),
      offer("netto-smoer", "netto-uge", { chainExternalId: "netto" }),
    ],
  };

  it("gives the same result as without a source when the source throws, and logs the Chain and the cause", async () => {
    const without = setUp({ ...twoChains, answers: {} }, null);
    const failing = setUp(
      { ...twoChains, answers: {} },
      {
        async fetchVariants(ids) {
          if (ids.includes("netto-smoer")) {
            throw new Error("forbindelsen blev afbrudt");
          }
          return new Map(ids.map((id) => [id, read(CREAM)] as const));
        },
      },
    );

    const expected = await without.sync();
    logged = [];
    const result = await failing.sync();

    expect(result).toEqual(expected);
    expect(result.status).toBe("completed");
    expect(failing.stored()).toEqual({
      "rema-smoer": [CREAM],
      "rema-kaffe": [CREAM],
      "netto-smoer": null,
    });
    const failures = logged.filter((line) => line.includes("forbindelsen blev afbrudt"));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("Netto");
  });

  it("asks the source once per Chain and logs how many Offers got variants and why others have no answer", async () => {
    const calls: string[][] = [];
    const answers: Record<string, OfferVariantsAnswer> = {
      "rema-smoer": read(CREAM),
      "rema-kaffe": read(),
      "netto-smoer": UNAVAILABLE,
    };
    const { sync } = setUp(
      { ...twoChains, answers },
      {
        async fetchVariants(ids) {
          calls.push([...ids]);
          return new Map(ids.map((id) => [id, answers[id]!] as const));
        },
      },
    );

    await sync();

    expect(calls).toEqual([["rema-smoer", "rema-kaffe"], ["netto-smoer"]]);
    expect(logged.filter((line) => /rema/i.test(line))).toEqual([
      expect.stringContaining("1 af 2 tilbud"),
    ]);
    const netto = logged.filter((line) => /netto/i.test(line));
    expect(netto).toHaveLength(2);
    expect(netto[0]).toContain("HTTP 403");
    expect(netto[1]).toContain("0 af 1 tilbud");
  });

  it("skips the enrichment with one log line without a source", async () => {
    const { sync, stored } = setUp({ ...twoChains, answers: {} }, null);

    const result = await sync();

    expect(result.status).toBe("completed");
    expect(result.totalOffersIngested).toBe(3);
    expect(Object.values(stored())).toEqual([null, null, null]);
    expect(logged).toEqual([expect.stringContaining("ingen variantkilde")]);
    // The service cannot know why; only the callers read the environment.
    expect(logged[0]).not.toContain("ETILBUDSAVIS_APP_API_KEY");
  });

  describe("the local sync CLI", () => {
    function runCli({ silent = true } = {}) {
      const db = createDatabase(":memory:");
      openDbs.push(db);
      const requestedKeys: Array<string | null> = [];
      vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
        requestedKeys.push(new Headers(init.headers).get("x-api-key"));
        const { data } = JSON.parse(String(init.body)) as { data: string[] };
        return new Response(
          data
            .map((key) =>
              JSON.stringify({
                key,
                status: "success",
                value: [{ name: "LURPAK SMØR", unitSize: 200, unitSymbol: "gram" }],
              }),
            )
            .join("\n"),
        );
      });
      const run = runCliSync({
        db,
        dataSource: dataSourceOf({ ...twoChains, answers: {} }),
        clock: () => NOW,
        silent,
      });
      return { db, requestedKeys, run };
    }

    it("reads variants from the app API when the key is set", async () => {
      vi.stubEnv("ETILBUDSAVIS_APP_API_KEY", " test-key-not-real\n");
      const { db, requestedKeys, run } = runCli();

      expect((await run).status).toBe("completed");

      expect(requestedKeys).toEqual(["test-key-not-real", "test-key-not-real"]);
      expect(
        db.sqlite.prepare("SELECT DISTINCT variants_json AS v FROM offers").all(),
      ).toEqual([
        { v: '[{"name":"LURPAK SMØR","size":200,"unit":"gram","imageUrl":null}]' },
      ]);
      expect(logged).toEqual([]);
    });

    it("does not call the app API when the key is empty, as an unset repository secret is", async () => {
      vi.stubEnv("ETILBUDSAVIS_APP_API_KEY", "");
      const { requestedKeys, run } = runCli();

      expect((await run).status).toBe("completed");
      expect(requestedKeys).toEqual([]);
    });

    it("names the missing key in the one log line about variants", async () => {
      vi.stubEnv("ETILBUDSAVIS_APP_API_KEY", "");
      await runCli({ silent: false }).run;

      expect(
        logged.filter((line) => /variant|ETILBUDSAVIS_APP_API_KEY/i.test(line)),
      ).toEqual([expect.stringContaining("ETILBUDSAVIS_APP_API_KEY er ikke sat")]);
    });
  });

  it("returns stored variants inline on GET /api/offers with imageUrl defaulting to null", async () => {
    const { db, app, sync } = setUp({
      circulars: [circular("uge")],
      offers: [
        offer("is", "uge", { title: "REMA 1000 Bologna Italiensk is" }),
        offer("tom", "uge", { title: "Lurpak Smør 200 g" }),
        offer("ukendt", "uge", { title: "Merrild Kaffe 400 g" }),
        offer("billede", "uge", { title: "Magnum is 4 stk" }),
        offer("korrupt", "uge", { title: "Arla Mælk 1 l" }),
      ],
      answers: {
        is: read(CREAM, MILK),
        tom: read(),
        ukendt: UNAVAILABLE,
        billede: read(),
        korrupt: read(),
      },
    });

    await sync();

    // Simulate a row that already carries imageUrl (#186) and a malformed row.
    db.sqlite
      .prepare("UPDATE offers SET variants_json = ? WHERE external_id = ?")
      .run(
        JSON.stringify([
          {
            name: "Magnum Classic",
            size: 4,
            unit: "piece",
            imageUrl: "  https://example.test/magnum-classic.webp  ",
          },
          {
            name: "Magnum Almond",
            size: 4,
            unit: "piece",
          },
          {
            name: "Magnum HTTP",
            size: 0,
            unit: "piece",
            imageUrl: "http://example.test/insecure.webp",
          },
          {
            name: "   ",
            size: 4,
            unit: "piece",
            imageUrl: "https://example.test/empty-name.webp",
          },
        ]),
        "billede",
      );
    db.sqlite
      .prepare("UPDATE offers SET variants_json = ? WHERE external_id = ?")
      .run("{invalid json", "korrupt");

    const res = await app.request("/api/offers?window=current");
    expect(res.status).toBe(200);
    const body = (await res.json()) as OffersResponse;
    const byExternalId = new Map(
      body.groups.flatMap((group) =>
        [group.bestOffer, ...group.alternativeOffers].map((o) => [o.externalId, o]),
      ),
    );

    expect(byExternalId.get("is")?.variants).toEqual([
      { ...CREAM, imageUrl: null },
      { ...MILK, imageUrl: null },
    ]);
    expect(byExternalId.get("tom")?.variants).toEqual([]);
    expect(byExternalId.get("ukendt")?.variants).toEqual([]);
    expect(byExternalId.get("billede")?.variants).toEqual([
      {
        name: "Magnum Classic",
        size: 4,
        unit: "piece",
        imageUrl: "https://example.test/magnum-classic.webp",
      },
      {
        name: "Magnum Almond",
        size: 4,
        unit: "piece",
        imageUrl: null,
      },
      {
        name: "Magnum HTTP",
        size: null,
        unit: null,
        imageUrl: null,
      },
    ]);
    expect(byExternalId.get("korrupt")?.variants).toEqual([]);
  });
});
