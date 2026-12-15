import type Database from "better-sqlite3";
import type { BatchItem, BatchResponse } from "drizzle-orm/batch";
import { type AnyD1Database, drizzle as drizzleD1 } from "drizzle-orm/d1";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import * as schema from "./schema.js";

export type DrizzleDb = BaseSQLiteDatabase<"async", any, typeof schema> & {
  batch<U extends BatchItem<"sqlite">, T extends Readonly<[U, ...U[]]>>(
    batch: T,
  ): Promise<BatchResponse<T>>;
};

export interface AppDatabase {
  db: DrizzleDb;
  sqlite?: Database.Database;
  close(): void;
}

export interface D1MetaLike {
  changes?: number;
  duration?: number;
  last_row_id?: number;
  changed_db?: boolean;
  size_after?: number;
  rows_read?: number;
  rows_written?: number;
}

export interface D1ResultLike<T = unknown> {
  success: boolean;
  results: T[];
  meta: D1MetaLike;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = unknown>(colName?: string): Promise<T | null>;
  run(): Promise<D1ResultLike>;
  all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
  raw<T = unknown[]>(): Promise<T[]>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = unknown>(
    statements: readonly D1PreparedStatementLike[],
  ): Promise<D1ResultLike<T>[]>;
  exec?(query: string): Promise<{ count: number; duration: number }>;
}

/**
 * Normalizes affected row counts across local `better-sqlite3` (`result.changes`)
 * and Cloudflare D1 (`result.meta.changes`).
 */
export function getAffectedRows(result: unknown): number {
  if (!result || typeof result !== "object") {
    return 0;
  }
  const record = result as {
    changes?: unknown;
    meta?: { changes?: unknown };
  };
  if (typeof record.meta?.changes === "number") {
    return record.meta.changes;
  }
  if (typeof record.changes === "number") {
    return record.changes;
  }
  return 0;
}

export function createD1Database(d1: D1DatabaseLike): AppDatabase {
  const db: DrizzleDb = drizzleD1(d1 as unknown as AnyD1Database, { schema });
  return {
    db,
    close() {
      // Cloudflare D1 bindings are managed by the Workers runtime.
    },
  };
}
