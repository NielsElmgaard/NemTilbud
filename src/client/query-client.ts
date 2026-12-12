import { QueryClient } from "@tanstack/react-query";
import type { OfferWindow } from "../shared/types.js";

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
