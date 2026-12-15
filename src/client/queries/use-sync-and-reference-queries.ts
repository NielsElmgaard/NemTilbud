import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AppSettingsDto,
  CategoryDto,
  ChainDto,
  SyncRunResponse,
  SyncStatusResponse,
  UpdateAppSettingsRequest,
} from "../../shared/types.js";
import {
  categoriesQueryKey,
  chainsQueryKey,
  offersQueryPrefix,
  productHistoryQueryPrefix,
  productsQueryKey,
  settingsQueryKey,
  shoppingListQueryPrefix,
  syncStatusQueryKey,
  tripPlanQueryPrefix,
  watchMatchesQueryKey,
} from "../query-client.js";
import { fetchJson, fetchJsonOrNotFound } from "./api-client.js";

const EMPTY_CHAINS: ChainDto[] = [];
const EMPTY_CATEGORIES: CategoryDto[] = [];

/** Query sync status across all configured Chains. */
export function useSyncStatusQuery(fetcher: typeof fetch, enabled = true) {
  return useQuery({
    queryKey: syncStatusQueryKey(),
    queryFn: ({ signal }) =>
      fetchJson<SyncStatusResponse>(
        fetcher,
        "/api/sync/status",
        { signal },
        "Kunne ikke hente synkroniseringsstatus",
      ),
    enabled,
  });
}

/** Query all available grocery Chains. */
export function useChainsQuery(fetcher: typeof fetch, enabled = true) {
  return useQuery({
    queryKey: chainsQueryKey(),
    queryFn: async ({ signal }) => {
      const body = await fetchJsonOrNotFound<{ chains?: ChainDto[] }>(
        fetcher,
        "/api/chains",
        { signal },
        { chains: EMPTY_CHAINS },
        "Kunne ikke hente kæder",
      );
      return body.chains ?? EMPTY_CHAINS;
    },
    enabled,
  });
}

/** Query all normalized grocery Categories. */
export function useCategoriesQuery(fetcher: typeof fetch, enabled = true) {
  return useQuery({
    queryKey: categoriesQueryKey(),
    queryFn: async ({ signal }) => {
      const body = await fetchJsonOrNotFound<{ categories?: CategoryDto[] }>(
        fetcher,
        "/api/categories",
        { signal },
        { categories: EMPTY_CATEGORIES },
        "Kunne ikke hente kategorier",
      );
      return body.categories ?? EMPTY_CATEGORIES;
    },
    enabled,
  });
}

/** Query persisted user settings. */
export function useSettingsQuery(fetcher: typeof fetch, enabled = true) {
  return useQuery({
    queryKey: settingsQueryKey(),
    queryFn: ({ signal }) =>
      fetchJsonOrNotFound<AppSettingsDto | null>(
        fetcher,
        "/api/settings",
        { signal },
        null,
        "Kunne ikke hente indstillinger",
      ),
    enabled,
  });
}

/** Run manual or automatic Circular sync and invalidate all dependent caches. */
export function useSyncMutation(fetcher: typeof fetch) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (trigger: "manual" | "auto") =>
      fetchJson<SyncRunResponse>(
        fetcher,
        "/api/sync",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ trigger }),
        },
        "Opdatering af tilbud fejlede",
      ),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: syncStatusQueryKey() }),
        queryClient.invalidateQueries({ queryKey: offersQueryPrefix() }),
        queryClient.invalidateQueries({ queryKey: productsQueryKey() }),
        queryClient.invalidateQueries({
          queryKey: productHistoryQueryPrefix(),
        }),
        queryClient.invalidateQueries({ queryKey: shoppingListQueryPrefix() }),
        queryClient.invalidateQueries({ queryKey: watchMatchesQueryKey() }),
        queryClient.invalidateQueries({ queryKey: tripPlanQueryPrefix() }),
      ]);
    },
  });
}

/** Persist App settings and update cached settings & active Trip Plan. */
export function useUpdateSettingsMutation(fetcher: typeof fetch) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: UpdateAppSettingsRequest) =>
      fetchJson<AppSettingsDto>(
        fetcher,
        "/api/settings",
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(patch),
        },
        "Kunne ikke gemme indstillinger",
      ),
    onSuccess: async (saved) => {
      queryClient.setQueryData(settingsQueryKey(), saved);
      await queryClient.invalidateQueries({
        queryKey: tripPlanQueryPrefix(),
        refetchType: "none",
      });
    },
  });
}
