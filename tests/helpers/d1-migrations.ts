import fs from "node:fs";
import path from "node:path";

/** All `migrations/d1/*.sql` files concatenated in apply order, as wrangler applies them. */
export function readAllD1MigrationsSql(): string {
  const dir = path.resolve(process.cwd(), "migrations/d1");
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => fs.readFileSync(path.join(dir, name), "utf8"))
    .join("\n");
}
