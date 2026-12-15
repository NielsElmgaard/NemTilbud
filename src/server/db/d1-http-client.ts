import type {
  D1DatabaseLike,
  D1MetaLike,
  D1PreparedStatementLike,
  D1ResultLike,
} from "./database.js";

export interface D1HttpClientOptions {
  accountId: string;
  databaseId: string;
  apiToken: string;
  fetchImpl?: typeof fetch;
}

interface CloudflareD1ApiEnvelope<T> {
  success: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: T[];
}

interface CloudflareD1RawResult {
  success: boolean;
  meta?: D1MetaLike;
  results:
    | {
        columns?: string[];
        rows?: unknown[][];
      }
    | Array<Record<string, unknown>>;
}

interface InternalD1Statement extends D1PreparedStatementLike {
  _sql: string;
  _params: unknown[];
}

function normalizeParams(values: readonly unknown[]): unknown[] {
  return values.map((value) => (value === undefined ? null : value));
}

function normalizeResult<T>(
  entry: D1ResultLike<T> | undefined,
): D1ResultLike<T> {
  if (!entry) {
    return {
      success: true,
      results: [],
      meta: {},
    };
  }
  return {
    success: entry.success !== false,
    results: Array.isArray(entry.results) ? entry.results : [],
    meta: entry.meta ?? {},
  };
}

/**
 * Implements `D1DatabaseLike` over Cloudflare's D1 REST API (`/query` & `/raw`)
 * so Node CLI scripts (like `npm run sync:d1`) can reuse `createD1Database`.
 */
export function createD1HttpClient(
  options: D1HttpClientOptions,
): D1DatabaseLike {
  const accountId = options.accountId.trim();
  const databaseId = options.databaseId.trim();
  const apiToken = options.apiToken.trim();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  if (!accountId) {
    throw new Error("CLOUDFLARE_ACCOUNT_ID må ikke være tom.");
  }
  if (!databaseId) {
    throw new Error("CLOUDFLARE_D1_DATABASE_ID må ikke være tom.");
  }
  if (!apiToken) {
    throw new Error("CLOUDFLARE_API_TOKEN må ikke være tom.");
  }

  const baseUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}`;

  async function postD1<T>(
    endpoint: "/query" | "/raw",
    payload: unknown,
  ): Promise<T[]> {
    const response = await fetchImpl(`${baseUrl}${endpoint}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    const parsed = (await response
      .json()
      .catch(() => null)) as CloudflareD1ApiEnvelope<T> | null;

    if (!response.ok || !parsed || !parsed.success) {
      const apiMessages = (parsed?.errors ?? [])
        .map((err) =>
          err.code !== undefined
            ? `[${err.code}] ${err.message ?? "Ukendt D1-fejl"}`
            : (err.message ?? "Ukendt D1-fejl"),
        )
        .filter((msg) => msg.length > 0)
        .join("; ");
      const detail = apiMessages ? `: ${apiMessages}` : "";
      throw new Error(
        `Cloudflare D1 API fejl (${response.status})${detail}`,
      );
    }

    return Array.isArray(parsed.result) ? parsed.result : [];
  }

  function makePreparedStatement(
    sqlText: string,
    boundParams: unknown[] = [],
  ): InternalD1Statement {
    return {
      _sql: sqlText,
      _params: boundParams,
      bind(...values: unknown[]): D1PreparedStatementLike {
        return makePreparedStatement(sqlText, normalizeParams(values));
      },
      async first<T = unknown>(colName?: string): Promise<T | null> {
        const res = await this.all<Record<string, unknown>>();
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
        const results = await postD1<D1ResultLike>("/query", {
          sql: sqlText,
          params: boundParams,
        });
        return normalizeResult(results[0]);
      },
      async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        const results = await postD1<D1ResultLike<T>>("/query", {
          sql: sqlText,
          params: boundParams,
        });
        return normalizeResult(results[0]);
      },
      async raw<T = unknown[]>(): Promise<T[]> {
        const results = await postD1<CloudflareD1RawResult>("/raw", {
          sql: sqlText,
          params: boundParams,
        });
        const entry = results[0];
        if (!entry) {
          return [];
        }
        if (Array.isArray(entry.results)) {
          return entry.results.map((row) => Object.values(row)) as T[];
        }
        return (entry.results?.rows ?? []) as T[];
      },
    };
  }

  return {
    prepare(query: string): D1PreparedStatementLike {
      return makePreparedStatement(query);
    },
    async batch<T = unknown>(
      statements: readonly D1PreparedStatementLike[],
    ): Promise<D1ResultLike<T>[]> {
      if (statements.length === 0) {
        return [];
      }
      const batchPayload = statements.map((statement) => {
        const internal = statement as Partial<InternalD1Statement>;
        if (typeof internal._sql !== "string") {
          throw new Error("Ugyldig D1 statement i batch.");
        }
        return {
          sql: internal._sql,
          params: internal._params ?? [],
        };
      });

      const results = await postD1<D1ResultLike<T>>("/query", {
        batch: batchPayload,
      });
      return results.map((entry) => normalizeResult(entry));
    },
    async exec(query: string): Promise<{ count: number; duration: number }> {
      const results = await postD1<D1ResultLike>("/query", { sql: query });
      const duration = results.reduce(
        (sum, entry) => sum + (entry.meta?.duration ?? 0),
        0,
      );
      return {
        count: results.length,
        duration,
      };
    },
  };
}
