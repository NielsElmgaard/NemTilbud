/** Typed error thrown for non-OK HTTP responses from the NemTilbud API. */
export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** Return true when `error` is an `ApiError` with HTTP 401 Unauthorized. */
export function isUnauthorizedError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

async function readApiErrorMessage(
  res: Response,
  fallbackErrorMessage: string,
): Promise<string> {
  const errBody = (await res.json().catch(() => ({}))) as {
    error?: string;
  } | null;
  return errBody?.error ?? `${fallbackErrorMessage} (${res.status})`;
}

/** Fetch a JSON endpoint, throwing an informative Danish error on non-OK responses. */
export async function fetchJson<T>(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit | undefined,
  fallbackErrorMessage: string,
): Promise<T> {
  const res = await fetcher(url, init);
  if (!res.ok) {
    throw new ApiError(
      await readApiErrorMessage(res, fallbackErrorMessage),
      res.status,
    );
  }
  return (await res.json()) as T;
}

/** Fetch a JSON endpoint, returning `fallbackValue` when the server responds 404. */
export async function fetchJsonOrNotFound<T>(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit | undefined,
  fallbackValue: T,
  fallbackErrorMessage: string,
): Promise<T> {
  const res = await fetcher(url, init);
  if (res.status === 404) {
    return fallbackValue;
  }
  if (!res.ok) {
    throw new ApiError(
      await readApiErrorMessage(res, fallbackErrorMessage),
      res.status,
    );
  }
  return (await res.json()) as T;
}
