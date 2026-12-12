import { QueryClient } from "@tanstack/react-query";
import type {
  OffersResponse,
  OfferWindow,
  ProductOfferGroupDto,
} from "../shared/types.js";

export const EMPTY_OFFER_GROUPS: ProductOfferGroupDto[] = [];

/** Create an isolated in-memory TanStack Query client for NemTilbud. */
export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        retry: false,
      },
    },
  });
}

export interface OffersQueryKeyParams {
  window: OfferWindow;
  chainIds: string[] | null;
  includeNonFood: boolean;
}

/** Build the cache key for GET /api/offers scoped to window, active Chains, and non-food visibility. */
export function offersQueryKey(params: OffersQueryKeyParams) {
  return [
    "offers",
    {
      window: params.window,
      chainIds: params.chainIds,
      includeNonFood: params.includeNonFood,
    },
  ] as const;
}

function buildOffersQueryUrl(params: OffersQueryKeyParams): string {
  const searchParams = new URLSearchParams();
  searchParams.set("window", params.window);
  searchParams.set(
    "includeNonFood",
    params.includeNonFood ? "true" : "false",
  );
  if (params.chainIds !== null) {
    searchParams.set("chainIds", params.chainIds.join(","));
  }
  return `/api/offers?${searchParams.toString()}`;
}

/** Fetch grouped Offers from GET /api/offers for a given window, active Chains, and non-food flag. */
export async function fetchOffersGroups(
  fetcher: typeof fetch,
  params: OffersQueryKeyParams & { signal?: AbortSignal },
): Promise<ProductOfferGroupDto[]> {
  const url = buildOffersQueryUrl(params);
  const offersRes = await fetcher(url, { signal: params.signal });
  if (!offersRes.ok) {
    throw new Error(`Kunne ikke hente tilbud (${offersRes.status})`);
  }
  const data = (await offersRes.json()) as Partial<OffersResponse>;
  return Array.isArray(data.groups) ? data.groups : EMPTY_OFFER_GROUPS;
}
