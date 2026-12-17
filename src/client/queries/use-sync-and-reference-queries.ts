import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  AppSettingsDto,
  CategoryDto,
  ChainDto,
  ItemTypeDto,
  ItemTypesResponse,
  SyncRunResponse,
  SyncStatusResponse,
  UpdateAppSettingsRequest,
} from "../../shared/types.js";
import {
  categoriesQueryKey,
  chainsQueryKey,
  itemTypesQueryKey,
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
const EMPTY_ITEM_TYPES: ItemTypeDto[] = [];
export const DEFAULT_SYNC_POLL_INTERVAL_MS = 2000;

/** Invalidate all domain caches affected by a completed Circular sync. */
export async function invalidateSyncDependentQueries(
  queryClient: QueryClient,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: offersQueryPrefix() }),
    queryClient.invalidateQueries({ queryKey: productsQueryKey() }),
    queryClient.invalidateQueries({
      queryKey: productHistoryQueryPrefix(),
    }),
    queryClient.invalidateQueries({ queryKey: shoppingListQueryPrefix() }),
    queryClient.invalidateQueries({ queryKey: watchMatchesQueryKey() }),
    queryClient.invalidateQueries({ queryKey: tripPlanQueryPrefix() }),
  ]);
}

/** Query sync status across all configured Chains, polling while a cloud sync is running. */
export function useSyncStatusQuery(
  fetcher: typeof fetch,
  enabled = true,
  pollIntervalMs = DEFAULT_SYNC_POLL_INTERVAL_MS,
) {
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
    refetchInterval: (query) =>
      query.state.data?.isRunning ? pollIntervalMs : false,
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

/** Query the Item Types (ADR-0011) a Watch can target. */
export function useItemTypesQuery(fetcher: typeof fetch, enabled: boolean) {
  return useQuery({
    queryKey: itemTypesQueryKey(),
    queryFn: async ({ signal }) => {
      const body = await fetchJsonOrNotFound<Partial<ItemTypesResponse>>(
        fetcher,
        "/api/item-types",
        { signal },
        { itemTypes: EMPTY_ITEM_TYPES },
        "Kunne ikke hente varearter",
      );
      return body.itemTypes ?? EMPTY_ITEM_TYPES;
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

/** Run manual or automatic Circular sync and invalidate dependent caches on completion. */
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
    onSuccess: async (data) => {
      if (data?.status === "running") {
        queryClient.setQueryData<SyncStatusResponse>(
          syncStatusQueryKey(),
          (prev) => ({
            lastSuccessfulSyncAt: prev?.lastSuccessfulSyncAt ?? null,
            isStale: prev?.isStale ?? false,
            staleThresholdHours: prev?.staleThresholdHours ?? 12,
            chains: prev?.chains ?? [],
            isRunning: true,
            autoSyncOnStale: prev?.autoSyncOnStale,
            latestRun: {
              id: data.syncRunId,
              status: "running",
              trigger: data.trigger,
              startedAt: data.startedAt,
              finishedAt: null,
              errorMessage: null,
            },
          }),
        );
        return;
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: syncStatusQueryKey() }),
        invalidateSyncDependentQueries(queryClient),
      ]);
    },
    onError: async () => {
      await queryClient.invalidateQueries({ queryKey: syncStatusQueryKey() });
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
