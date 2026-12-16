import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BackfillAuditReport,
  BackfillService,
  formatBackfillReportText,
} from "../backfill/backfill-service.js";
import { type AppDatabase, createDatabase } from "../db/client.js";
import type { Clock } from "../ingestion/circular-data-source.js";

export interface BackfillCliArgs {
  dryRun: boolean;
  json: boolean;
  databasePath?: string;
  maxExamples?: number;
}

export interface RunCliBackfillOptions {
  db?: AppDatabase;
  databasePath?: string;
  dryRun?: boolean;
  json?: boolean;
  maxExamples?: number;
  clock?: Clock;
  silent?: boolean;
}

/**
 * Parses CLI flags (`--dry-run`, `--apply`, `--json`, `--db <path>`, `--max-examples <n>`)
 * for local SQLite and Cloudflare D1 backfill commands.
 */
export function parseBackfillArgs(
  argv: readonly string[],
  options: { allowDatabasePath?: boolean } = {},
): BackfillCliArgs {
  const allowDatabasePath = options.allowDatabasePath ?? true;
  let explicitDryRun = false;
  let explicitApply = false;
  const parsed: BackfillCliArgs = {
    dryRun: true,
    json: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--") {
      continue;
    }
    if (arg === "--dry-run") {
      if (explicitApply) {
        throw new Error("--dry-run og --apply kan ikke kombineres.");
      }
      explicitDryRun = true;
      parsed.dryRun = true;
      continue;
    }
    if (arg === "--apply") {
      if (explicitDryRun) {
        throw new Error("--dry-run og --apply kan ikke kombineres.");
      }
      explicitApply = true;
      parsed.dryRun = false;
      continue;
    }
    if (arg === "--json") {
      parsed.json = true;
      continue;
    }
    if (allowDatabasePath && arg.startsWith("--db=")) {
      const value = arg.slice("--db=".length);
      if (!value) {
        throw new Error("--db kræver en filsti.");
      }
      parsed.databasePath = value;
      continue;
    }
    if (allowDatabasePath && arg === "--db") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--db kræver en filsti.");
      }
      parsed.databasePath = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("--max-examples=")) {
      const value = Number(arg.slice("--max-examples=".length));
      if (!Number.isInteger(value) || value < 0) {
        throw new Error("--max-examples kræver et ikke-negativt heltal.");
      }
      parsed.maxExamples = value;
      continue;
    }
    if (arg === "--max-examples") {
      const next = argv[i + 1];
      const value = Number(next);
      if (!next || !Number.isInteger(value) || value < 0) {
        throw new Error("--max-examples kræver et ikke-negativt heltal.");
      }
      parsed.maxExamples = value;
      i += 1;
      continue;
    }
    throw new Error(`Ukendt argument: ${arg}`);
  }

  return parsed;
}

export function printBackfillReport(
  report: BackfillAuditReport,
  json: boolean,
): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(formatBackfillReportText(report));
  }
}

/**
 * Executes the idempotent backfill and audit report against a local SQLite database.
 */
export async function runCliBackfill(
  options: RunCliBackfillOptions = {},
): Promise<BackfillAuditReport> {
  const databasePath =
    options.databasePath ??
    process.env.DATABASE_PATH ??
    path.resolve(process.cwd(), "data/nemtilbud.db");

  const ownsDb = options.db === undefined;
  let db: AppDatabase;

  if (options.db) {
    db = options.db;
  } else {
    if (!fs.existsSync(databasePath)) {
      throw new Error(`SQLite-database blev ikke fundet: ${databasePath}`);
    }
    db = createDatabase(databasePath);
  }

  const service = new BackfillService({
    db,
    clock: options.clock ?? (() => new Date()),
  });

  try {
    const report = await service.run({
      dryRun: options.dryRun ?? true,
      maxExamples: options.maxExamples,
    });

    if (!options.silent) {
      printBackfillReport(report, options.json ?? false);
    }

    return report;
  } finally {
    if (ownsDb) {
      db.close();
    }
  }
}

async function main(): Promise<void> {
  const args = parseBackfillArgs(process.argv.slice(2));
  await runCliBackfill(args);
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  main().catch((error) => {
    console.error(
      "Backfill fejlede:",
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  });
}
