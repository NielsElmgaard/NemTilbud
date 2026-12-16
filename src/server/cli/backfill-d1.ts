import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BackfillAuditReport,
  BackfillService,
} from "../backfill/backfill-service.js";
import { createD1Database } from "../db/database.js";
import { createD1HttpClient } from "../db/d1-http-client.js";
import type { Clock } from "../ingestion/circular-data-source.js";
import { parseBackfillArgs, printBackfillReport } from "./backfill.js";

export interface RunD1CliBackfillOptions {
  accountId?: string;
  databaseId?: string;
  apiToken?: string;
  fetchImpl?: typeof fetch;
  dryRun?: boolean;
  json?: boolean;
  maxExamples?: number;
  clock?: Clock;
  silent?: boolean;
}

/**
 * Executes the idempotent backfill and audit report against Cloudflare D1 via REST API.
 */
export async function runD1CliBackfill(
  options: RunD1CliBackfillOptions = {},
): Promise<BackfillAuditReport> {
  const accountId = (
    options.accountId ??
    process.env.CLOUDFLARE_ACCOUNT_ID ??
    ""
  ).trim();
  const databaseId = (
    options.databaseId ??
    process.env.CLOUDFLARE_D1_DATABASE_ID ??
    ""
  ).trim();
  const apiToken = (
    options.apiToken ??
    process.env.CLOUDFLARE_API_TOKEN ??
    ""
  ).trim();

  if (!accountId || !databaseId || !apiToken) {
    throw new Error(
      "Manglende D1-miljøvariabler: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID og CLOUDFLARE_API_TOKEN er påkrævede.",
    );
  }

  const d1 = createD1HttpClient({
    accountId,
    databaseId,
    apiToken,
    fetchImpl: options.fetchImpl,
  });
  const db = createD1Database(d1);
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
    db.close();
  }
}

async function main(): Promise<void> {
  const args = parseBackfillArgs(process.argv.slice(2), {
    allowDatabasePath: false,
  });
  await runD1CliBackfill(args);
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  main().catch((error) => {
    console.error(
      "D1-backfill fejlede:",
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  });
}
