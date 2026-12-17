import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

export const D1_EXPORT_TABLE_ORDER = [
  "chains",
  "categories",
  "item_types",
  "app_settings",
  "products",
  "circulars",
  "offers",
  "offer_products",
  "sync_runs",
  "sync_chain_results",
  "alias_rules",
  "shopping_list_entries",
  "watches",
  "watch_matches",
] as const;

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function formatSqlString(value: string): string {
  if (!/[\0\r\n]/.test(value)) {
    return `'${value.replace(/'/g, "''")}'`;
  }

  const parts: string[] = [];
  let buffer = "";

  const flushBuffer = () => {
    if (buffer.length > 0) {
      parts.push(`'${buffer.replace(/'/g, "''")}'`);
      buffer = "";
    }
  };

  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0 || code === 10 || code === 13) {
      flushBuffer();
      parts.push(`char(${code})`);
    } else {
      buffer += value[i]!;
    }
  }
  flushBuffer();

  return parts.length > 0 ? parts.join(" || ") : "''";
}

function formatSqlValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "NULL";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return "NULL";
    }
    return Object.is(value, -0) ? "0" : String(value);
  }
  if (typeof value === "bigint") {
    return String(value);
  }
  if (typeof value === "boolean") {
    return value ? "1" : "0";
  }
  if (value instanceof Uint8Array) {
    return `X'${Buffer.from(value).toString("hex")}'`;
  }
  if (typeof value === "string") {
    return formatSqlString(value);
  }
  throw new Error(`Unsupported SQLite value type: ${typeof value}`);
}

function getTableColumns(sqlite: Database.Database, tableName: string): string[] {
  const rows = sqlite
    .prepare(`PRAGMA table_info(${quoteIdentifier(tableName)})`)
    .all() as Array<{ name: string }>;

  if (rows.length === 0) {
    throw new Error(`Expected table "${tableName}" was not found in source database.`);
  }

  return rows.map((row) => row.name);
}

/**
 * Exports all domain tables from a local SQLite database as D1-compatible SQL.
 * Avoids PRAGMAs, transaction statements, and sqlite_sequence writes rejected by D1.
 */
export function exportSqliteToD1Sql(sqlite: Database.Database): string {
  const lines: string[] = ["-- NemTilbud D1 data export"];

  for (const tableName of [...D1_EXPORT_TABLE_ORDER].reverse()) {
    lines.push(`DELETE FROM ${quoteIdentifier(tableName)};`);
  }

  for (const tableName of D1_EXPORT_TABLE_ORDER) {
    const columns = getTableColumns(sqlite, tableName);
    const quotedTable = quoteIdentifier(tableName);
    const quotedCols = columns.map(quoteIdentifier).join(", ");
    const rows = sqlite
      .prepare(`SELECT ${quotedCols} FROM ${quotedTable} ORDER BY rowid ASC`)
      .raw(true)
      .all() as unknown[][];

    for (const row of rows) {
      const formattedValues = row.map(formatSqlValue).join(", ");
      lines.push(
        `INSERT INTO ${quotedTable} (${quotedCols}) VALUES (${formattedValues});`,
      );
    }
  }

  return `${lines.join("\n")}\n`;
}

export interface ExportD1CliArgs {
  databasePath?: string;
  outPath?: string;
}

export interface RunCliExportD1Options {
  databasePath?: string;
  outPath?: string;
  sqlite?: Database.Database;
  silent?: boolean;
}

/**
 * Parses CLI flags (`--db <path>`, `--out <path>`) for the D1 export command.
 */
export function parseExportD1Args(
  argv: readonly string[],
): ExportD1CliArgs {
  const parsed: ExportD1CliArgs = {};

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--") {
      continue;
    }
    if (arg.startsWith("--db=")) {
      const value = arg.slice("--db=".length);
      if (!value) {
        throw new Error("--db requires a file path.");
      }
      parsed.databasePath = value;
      continue;
    }
    if (arg === "--db") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--db requires a file path.");
      }
      parsed.databasePath = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("--out=")) {
      const value = arg.slice("--out=".length);
      if (!value) {
        throw new Error("--out requires a file path.");
      }
      parsed.outPath = value;
      continue;
    }
    if (arg === "--out") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("--out requires a file path.");
      }
      parsed.outPath = next;
      i += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  return parsed;
}

/**
 * Reads a local SQLite database and exports D1-compatible SQL to a file or string.
 */
export function runCliExportD1(options: RunCliExportD1Options = {}): string {
  const databasePath =
    options.databasePath ??
    process.env.DATABASE_PATH ??
    path.resolve(process.cwd(), "data/nemtilbud.db");

  const ownsSqlite = options.sqlite === undefined;
  let sqlite: Database.Database;

  if (options.sqlite) {
    sqlite = options.sqlite;
  } else {
    if (!fs.existsSync(databasePath)) {
      throw new Error(`Source SQLite database not found: ${databasePath}`);
    }
    sqlite = new Database(databasePath, { fileMustExist: true });
  }

  try {
    const sql = exportSqliteToD1Sql(sqlite);
    if (options.outPath) {
      const resolvedOutPath = path.resolve(process.cwd(), options.outPath);
      fs.mkdirSync(path.dirname(resolvedOutPath), { recursive: true });
      fs.writeFileSync(resolvedOutPath, sql, "utf8");
      if (!options.silent) {
        console.error(`Eksporterede D1 SQL til ${resolvedOutPath}`);
      }
    }
    return sql;
  } finally {
    if (ownsSqlite) {
      sqlite.close();
    }
  }
}

function main(): void {
  const args = parseExportD1Args(process.argv.slice(2));
  const sql = runCliExportD1(args);
  if (!args.outPath) {
    process.stdout.write(sql);
  }
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  try {
    main();
  } catch (error) {
    console.error(
      "D1-eksport fejlede:",
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  }
}
