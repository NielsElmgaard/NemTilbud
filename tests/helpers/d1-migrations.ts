import fs from "node:fs";
import path from "node:path";

/**
 * `migrations/d1/*.sql` files concatenated in apply order, as wrangler applies
 * them. `include` picks files by name, e.g. to stop before a given migration.
 */
export function readAllD1MigrationsSql(
  include: (fileName: string) => boolean = () => true,
): string {
  const dir = path.resolve(process.cwd(), "migrations/d1");
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".sql") && include(name))
    .sort()
    .map((name) => fs.readFileSync(path.join(dir, name), "utf8"))
    .join("\n");
}
