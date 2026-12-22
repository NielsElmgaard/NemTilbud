import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SyncRunResponse, SyncTrigger } from "../../shared/types.js";
import { createD1Database } from "../db/database.js";
import { createD1HttpClient } from "../db/d1-http-client.js";
import type {
  CircularDataSource,
  Clock,
} from "../ingestion/circular-data-source.js";
import { variantSourceOptionsFromEnv } from "../ingestion/etilbudsavis-variant-source.js";
import {
  createConfiguredSyncService,
  SILENT_SYNC_LOGGER,
} from "../ingestion/sync-service.js";
import { TjekDataSource } from "../ingestion/tjek-data-source.js";
import { reportUncategorizedTitles } from "./uncategorized-titles-report.js";

export interface RunD1CliSyncOptions {
  accountId?: string;
  databaseId?: string;
  apiToken?: string;
  fetchImpl?: typeof fetch;
  dataSource?: CircularDataSource;
  clock?: Clock;
  runId?: number;
  trigger?: SyncTrigger;
  silent?: boolean;
}

function parseOptionalRunId(raw: string | undefined): number | undefined {
  if (!raw) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function parseTrigger(raw: string | undefined): SyncTrigger {
  const trimmed = raw?.trim();
  if (
    trimmed === "manual" ||
    trimmed === "auto" ||
    trimmed === "cli" ||
    trimmed === "scheduled"
  ) {
    return trimmed;
  }
  return "cli";
}

export async function runD1CliSync(
  options: RunD1CliSyncOptions = {},
): Promise<SyncRunResponse> {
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
  const dataSource = options.dataSource ?? new TjekDataSource();
  const clock: Clock = options.clock ?? (() => new Date());
  const trigger = options.trigger ?? parseTrigger(process.env.SYNC_TRIGGER);
  const existingRunId =
    options.runId ?? parseOptionalRunId(process.env.SYNC_RUN_ID);

  const syncService = createConfiguredSyncService({
    db,
    dataSource,
    ...variantSourceOptionsFromEnv(),
    logger: options.silent ? SILENT_SYNC_LOGGER : undefined,
    clock,
  });

  try {
    if (!options.silent) {
      console.log(
        `Starter D1-synkronisering af tilbudsaviser (trigger=${trigger}${existingRunId ? `, runId=${existingRunId}` : ""})...`,
      );
    }

    const result = await syncService.runSync(trigger, {
      existingRunId,
      adoptActiveRunningRun: true,
      onUncategorizedTitles: options.silent
        ? undefined
        : reportUncategorizedTitles,
    });

    if (!options.silent) {
      for (const chain of result.chains) {
        if (chain.status === "success") {
          console.log(
            `  [OK]   ${chain.chainName}: ${chain.circularsCount} tilbudsaviser, ${chain.offersCount} tilbud`,
          );
        } else {
          console.error(
            `  [FEJL] ${chain.chainName}: ${chain.errorMessage ?? "Ukendt fejl"}`,
          );
        }
      }

      console.log(
        `Færdig (${result.status}): ${result.totalCircularsIngested} tilbudsaviser, ${result.totalOffersIngested} tilbud indlæst.`,
      );
    }

    return result;
  } finally {
    db.close();
  }
}

async function main() {
  const result = await runD1CliSync();
  if (result.status === "failed") {
    process.exitCode = 1;
  }
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  main().catch((error) => {
    console.error("D1-synkronisering fejlede:", error);
    process.exit(1);
  });
}
