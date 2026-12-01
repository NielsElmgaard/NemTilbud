import path from "node:path";
import { createDatabase } from "../db/client.js";
import { SyncService } from "../ingestion/sync-service.js";
import { TjekDataSource } from "../ingestion/tjek-data-source.js";

async function main() {
  const databasePath =
    process.env.DATABASE_PATH ??
    path.resolve(process.cwd(), "data/nemtilbud.db");

  const db = createDatabase(databasePath);
  const dataSource = new TjekDataSource();
  const syncService = new SyncService({
    db,
    dataSource,
    clock: () => new Date(),
  });

  try {
    console.log(`Starter synkronisering af tilbudsaviser (${databasePath})...`);
    const result = await syncService.runSync("cli");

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

    if (result.status === "failed") {
      process.exitCode = 1;
    }
  } finally {
    db.close();
  }
}

main().catch((error) => {
  console.error("Synkronisering fejlede:", error);
  process.exit(1);
});
