import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCliSync } from "../../src/server/cli/sync.js";
import { type LocalAppDatabase, createDatabase } from "../../src/server/db/client.js";
import type { CircularDataSource } from "../../src/server/ingestion/circular-data-source.js";

const WEEK = {
  validFrom: "2026-11-30T00:00:00.000Z",
  validTo: "2026-12-06T23:59:59.000Z",
  publishedAt: "2026-11-25T10:00:00.000Z",
};
const HEADING = "Nye titler uden kategoriregel";

function dataSource(
  titles: readonly string[],
  isNonFood = false,
  circularId = "uge-49",
): CircularDataSource {
  return {
    sourceName: "fake",
    async fetchCirculars(chainIds: string[]) {
      if (!chainIds.includes("netto")) return [];
      return [
        {
          source: "fake",
          externalId: circularId,
          chainExternalId: "netto",
          label: circularId,
          ...WEEK,
          isNonFood,
          offerCount: titles.length,
          rawSnapshot: {},
        },
      ];
    },
    async fetchOffers(circularExternalId: string) {
      return titles.map((title, i) => ({
        source: "fake",
        externalId: `${circularId}-${i}`,
        circularExternalId,
        chainExternalId: "netto",
        title,
        description: "200 g",
        totalPrice: 14 + i,
        prePrice: null,
        currency: "DKK",
        imageUrl: null,
        ...WEEK,
        circularPage: 1,
        rawQuantity: null,
        rawSnapshot: {},
      }));
    },
  };
}

describe("Titles no Category rule matched, listed by each sync (#172)", () => {
  let db: LocalAppDatabase;
  let dir: string;
  let summaryPath: string;
  let logged: string[];

  beforeEach(() => {
    db = createDatabase(":memory:");
    dir = mkdtempSync(path.join(tmpdir(), "nemtilbud-summary-"));
    summaryPath = path.join(dir, "summary.md");
    vi.stubEnv("GITHUB_STEP_SUMMARY", summaryPath);
    vi.stubEnv("ETILBUDSAVIS_APP_API_KEY", "");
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
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function sync(source: CircularDataSource): Promise<string> {
    logged = [];
    const result = await runCliSync({
      db,
      dataSource: source,
      clock: () => new Date("2026-12-02T12:00:00.000Z"),
    });
    expect(result.status).toBe("completed");
    return logged.find((line) => line.startsWith(HEADING)) ?? "";
  }

  it("lists a new unknown title and alternative with the Chain once, in the log and the summary", async () => {
    const titles = ["Zyxko", "Lurpak smør eller Qwopla"];

    expect(await sync(dataSource(titles))).toBe(
      `${HEADING}: 2\n  Netto: Zyxko\n  Netto: Qwopla`,
    );
    expect(readFileSync(summaryPath, "utf8")).toBe(
      `### ${HEADING}: 2\n\n\`\`\`text\nNetto: Zyxko\nNetto: Qwopla\n\`\`\`\n`,
    );

    expect(await sync(dataSource(titles))).toBe(`${HEADING}: 0`);
    // The same Offers in a Circular republished under a new id.
    expect(await sync(dataSource(titles, false, "uge-49-ny"))).toBe(`${HEADING}: 0`);
  });

  it("lists an alternative that inherits its Offer's Category, but not a wine (#176)", async () => {
    expect(
      await sync(dataSource(["Havarti ost eller Qwopla", "Riesling hvidvin eller Vupti"])),
    ).toBe(`${HEADING}: 1\n  Netto: Qwopla`);
  });

  it("lists no title from a non-food Circular", async () => {
    expect(await sync(dataSource(["Zyxko"], true))).toBe(`${HEADING}: 0`);
  });

  it("lists no title an Alias Rule places", async () => {
    db.sqlite
      .prepare(
        `INSERT INTO alias_rules (rule_type, match_scope, match_key, source_label, target_category_id, created_at, updated_at)
         VALUES ('category_reassignment', 'product_key', 'zyxko', 'Zyxko', 'kolonial-og-konserves', '2026-12-01', '2026-12-01')`,
      )
      .run();

    expect(await sync(dataSource(["Zyxko", "Qwopla"]))).toBe(
      `${HEADING}: 1\n  Netto: Qwopla`,
    );
  });

  it("completes the sync when the summary cannot be written", async () => {
    vi.stubEnv("GITHUB_STEP_SUMMARY", dir);

    expect(await sync(dataSource(["Zyxko"]))).toContain("Zyxko");
    expect(logged.some((line) => line.includes("Kunne ikke skrive"))).toBe(true);
  });
});
