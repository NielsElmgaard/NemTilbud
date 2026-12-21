import path from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { createDatabase } from "./db/client.js";
import { createVariantSourceFromEnv } from "./ingestion/etilbudsavis-variant-source.js";
import { TjekDataSource } from "./ingestion/tjek-data-source.js";
import { registerNodeStaticAssets } from "./node-static.js";

const port = Number(process.env.PORT ?? "3001");
const databasePath =
  process.env.DATABASE_PATH ?? path.resolve(process.cwd(), "data/nemtilbud.db");
const staticDir =
  process.env.STATIC_DIR ?? path.resolve(process.cwd(), "dist/client");
const appPassword = process.env.APP_PASSWORD;
const sessionSecret = process.env.SESSION_SECRET;

const db = createDatabase(databasePath);
const dataSource = new TjekDataSource();
const app = createApp({
  db,
  dataSource,
  variantSource: createVariantSourceFromEnv(),
  appPassword,
  sessionSecret,
});
registerNodeStaticAssets(app, staticDir);

const server = serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(
      `NemTilbud server listening on http://localhost:${info.port} (db: ${databasePath})`,
    );
  },
);

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
