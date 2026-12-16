import type Database from "better-sqlite3";
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1ResultLike,
} from "../../src/server/db/client.js";

const FORBIDDEN_D1_SQL = /^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|PRAGMA)\b/i;
const D1_MAX_BOUND_PARAMS = 100;

/**
 * In-process D1 binding over better-sqlite3 that rejects SQL and parameter
 * counts Cloudflare D1 would reject.
 */
export function createStrictFakeD1(sqlite: Database.Database): D1DatabaseLike {
  function assertAllowedSql(sqlText: string, params: unknown[] = []): void {
    if (FORBIDDEN_D1_SQL.test(sqlText)) {
      throw new Error(
        `D1 rejected forbidden SQL statement: ${sqlText}`,
      );
    }
    if (params.length > D1_MAX_BOUND_PARAMS) {
      throw new Error(
        `too many SQL variables (${params.length} > ${D1_MAX_BOUND_PARAMS})`,
      );
    }
  }

  function executeStatement(
    sqlText: string,
    params: unknown[],
  ): D1ResultLike<Record<string, unknown>> {
    assertAllowedSql(sqlText, params);
    const stmt = sqlite.prepare(sqlText);
    if (stmt.reader) {
      const results = stmt.all(...params) as Record<string, unknown>[];
      return {
        success: true,
        results,
        meta: {
          changes: 0,
          duration: 0,
          last_row_id: 0,
          changed_db: false,
          size_after: 0,
          rows_read: results.length,
          rows_written: 0,
        },
      };
    }

    const info = stmt.run(...params);
    return {
      success: true,
      results: [],
      meta: {
        changes: info.changes,
        duration: 0,
        last_row_id: Number(info.lastInsertRowid),
        changed_db: info.changes > 0,
        size_after: 0,
        rows_read: 0,
        rows_written: info.changes,
      },
    };
  }

  function makePreparedStatement(
    sqlText: string,
    boundParams: unknown[] = [],
  ): D1PreparedStatementLike & {
    _sqlText: string;
    _boundParams: unknown[];
  } {
    assertAllowedSql(sqlText);
    return {
      _sqlText: sqlText,
      _boundParams: boundParams,
      bind(...values: unknown[]) {
        return makePreparedStatement(sqlText, values);
      },
      async first<T = unknown>(colName?: string): Promise<T | null> {
        const res = executeStatement(sqlText, boundParams);
        const firstRow = res.results[0];
        if (!firstRow) {
          return null;
        }
        if (colName !== undefined) {
          return (firstRow[colName] as T | undefined) ?? null;
        }
        return firstRow as T;
      },
      async run(): Promise<D1ResultLike> {
        return executeStatement(sqlText, boundParams);
      },
      async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        return executeStatement(sqlText, boundParams) as D1ResultLike<T>;
      },
      async raw<T = unknown[]>(): Promise<T[]> {
        assertAllowedSql(sqlText, boundParams);
        const stmt = sqlite.prepare(sqlText);
        return stmt.raw(true).all(...boundParams) as T[];
      },
    };
  }

  return {
    prepare(query: string) {
      return makePreparedStatement(query);
    },
    async batch<T = unknown>(
      statements: readonly D1PreparedStatementLike[],
    ): Promise<D1ResultLike<T>[]> {
      const runBatch = sqlite.transaction(() =>
        statements.map((statement) => {
          const internal = statement as unknown as {
            _sqlText: string;
            _boundParams: unknown[];
          };
          return executeStatement(
            internal._sqlText,
            internal._boundParams,
          ) as D1ResultLike<T>;
        }),
      );
      return runBatch();
    },
    async exec(query: string) {
      assertAllowedSql(query);
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
  };
}
