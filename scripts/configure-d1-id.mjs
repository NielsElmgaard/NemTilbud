import fs from "node:fs";

const configPath = process.argv[2] || "wrangler.jsonc";
const databaseId = (process.env.CLOUDFLARE_D1_DATABASE_ID || "").trim();

if (!databaseId) {
  process.exit(0);
}

const raw = fs.readFileSync(configPath, "utf8");
fs.writeFileSync(
  configPath,
  raw.replace("REPLACE_WITH_D1_DATABASE_ID", databaseId),
);
