import { useQuery } from "@tanstack/react-query";
import type {
  OffersResponse,
  OfferWindow,
  ProductOfferGroupDto,
  ProductPriceHistoryResponse,
  ProductsResponse,
  ProductSummaryDto,
} from "../../shared/types.js";
import {
  offersQueryKey,
  productHistoryQueryKey,
  productsQueryKey,
} from "../query-client.js";
import { fetchJson, fetchJsonOrNotFound } from "./api-client.js";

const EMPTY_GROUPS: ProductOfferGroupDto[] = [];
const EMPTY_PRODUCTS: ProductSummaryDto[] = [];

function buildOffersQueryUrl(params: {
  window: OfferWindow;
  chainIds: string[] | null;
  includeNonFood: boolean;
}): string {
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

/** Query grouped Offers for the given validity window, active Chains, and non-food setting. */
export function useOffersQuery(
  fetcher: typeof fetch,
  params: {
    window: OfferWindow;
    chainIds: string[] | null;
    includeNonFood: boolean;
  },
  enabled: boolean,
) {
  return useQuery({
    queryKey: offersQueryKey(params),
    queryFn: async ({ signal }) => {
      const data = await fetchJson<Partial<OffersResponse>>(
        fetcher,
        buildOffersQueryUrl(params),
        { signal },
        "Kunne ikke hente tilbud",
      );
      return Array.isArray(data.groups) ? data.groups : EMPTY_GROUPS;
    },
    enabled,
  });
}

/** Lazily query the canonical Product catalog when correction controls or Watches need it. */
export function useProductsQuery(fetcher: typeof fetch, enabled: boolean) {
  return useQuery({
    queryKey: productsQueryKey(),
    queryFn: async ({ signal }) => {
      const data = await fetchJsonOrNotFound<Partial<ProductsResponse>>(
        fetcher,
        "/api/products",
        { signal },
        { products: EMPTY_PRODUCTS },
        "Kunne ikke hente produkter",
      );
      return data.products ?? EMPTY_PRODUCTS;
    },
    enabled,
  });
}

/** Query and cache 12-month price history for a specific Product. */
export function useProductHistoryQuery(
  fetcher: typeof fetch,
  productId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: productHistoryQueryKey(productId),
    queryFn: async ({ signal }) => {
      return fetchJson<ProductPriceHistoryResponse>(
        fetcher,
        `/api/products/${encodeURIComponent(productId)}/history`,
        { signal },
        "Kunne ikke hente prishistorik",
      );
    },
    enabled: enabled && Boolean(productId),
  });
}
