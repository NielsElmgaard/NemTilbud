import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SyncRunResponse } from "../../shared/types.js";
import { type AppDatabase, createDatabase } from "../db/client.js";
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

export interface RunCliSyncOptions {
  db?: AppDatabase;
  databasePath?: string;
  dataSource?: CircularDataSource;
  clock?: Clock;
  silent?: boolean;
}

export async function runCliSync(
  options: RunCliSyncOptions = {},
): Promise<SyncRunResponse> {
  const databasePath =
    options.databasePath ??
    process.env.DATABASE_PATH ??
    path.resolve(process.cwd(), "data/nemtilbud.db");

  const ownsDb = options.db === undefined;
  const db = options.db ?? createDatabase(databasePath);
  const dataSource = options.dataSource ?? new TjekDataSource();
  const clock: Clock = options.clock ?? (() => new Date());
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
        `Starter synkronisering af tilbudsaviser (${databasePath})...`,
      );
    }
    const result = await syncService.runSync("cli", {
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
    if (ownsDb) {
      db.close();
    }
  }
}

async function main() {
  const result = await runCliSync();
  if (result.status === "failed") {
    process.exitCode = 1;
  }
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  main().catch((error) => {
    console.error("Synkronisering fejlede:", error);
    process.exit(1);
  });
}
