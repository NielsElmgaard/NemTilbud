import { QueryClient } from "@tanstack/react-query";
import type { OfferWindow, TripPlanPriorityMode } from "../shared/types.js";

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

export const authSessionQueryKey = () => ["auth-session"] as const;
export const syncStatusQueryKey = () => ["sync-status"] as const;
export const chainsQueryKey = () => ["chains"] as const;
export const categoriesQueryKey = () => ["categories"] as const;
export const itemTypesQueryKey = () => ["item-types"] as const;
export const settingsQueryKey = () => ["settings"] as const;

export const offersQueryPrefix = () => ["offers"] as const;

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

export const productsQueryKey = () => ["products"] as const;

export const productHistoryQueryPrefix = () => ["product-history"] as const;
export const productHistoryQueryKey = (productId: string) =>
  ["product-history", productId] as const;

export const shoppingListQueryPrefix = () => ["shopping-list"] as const;

export interface ShoppingListQueryKeyParams {
  chainIds: string[] | null;
  includeNonFood: boolean;
}

export function shoppingListQueryKey(params: ShoppingListQueryKeyParams) {
  return [
    "shopping-list",
    {
      chainIds: params.chainIds,
      includeNonFood: params.includeNonFood,
    },
  ] as const;
}

export const watchesQueryKey = () => ["watches"] as const;
export const watchMatchesQueryKey = () => ["watch-matches"] as const;
export const aliasRulesQueryKey = () => ["alias-rules"] as const;

export const tripPlanQueryPrefix = () => ["trip-plan"] as const;

export interface TripPlanQueryKeyParams {
  eligibleChainIds: string[] | null;
  maxChains: number;
  priorityMode: TripPlanPriorityMode;
  includeNonFood: boolean;
}

export function tripPlanQueryKey(params: TripPlanQueryKeyParams) {
  return [
    "trip-plan",
    {
      eligibleChainIds: params.eligibleChainIds,
      maxChains: params.maxChains,
      priorityMode: params.priorityMode,
      includeNonFood: params.includeNonFood,
    },
  ] as const;
}
