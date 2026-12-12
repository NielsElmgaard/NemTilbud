import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CreateWatchRequest,
  MarkAllWatchMatchesSeenResponse,
  UpdateWatchRequest,
  WatchDto,
  WatchesResponse,
  WatchMatchDto,
  WatchMatchesResponse,
  WatchMatchToShoppingListResponse,
} from "../../shared/types.js";
import {
  shoppingListQueryPrefix,
  tripPlanQueryPrefix,
  watchesQueryKey,
  watchMatchesQueryKey,
} from "../query-client.js";
import { fetchJson, fetchJsonOrNotFound } from "./api-client.js";
import { buildShoppingListQueryString } from "./use-shopping-list-queries.js";

const EMPTY_WATCHES: WatchDto[] = [];

export const EMPTY_WATCH_MATCHES: WatchMatchesResponse = {
  matches: [],
  unreadCount: 0,
  totalCount: 0,
};

/** Query all configured Watches. */
export function useWatchesQuery(fetcher: typeof fetch, enabled: boolean) {
  return useQuery({
    queryKey: watchesQueryKey(),
    queryFn: async ({ signal }) => {
      const data = await fetchJsonOrNotFound<Partial<WatchesResponse>>(
        fetcher,
        "/api/watches",
        { signal },
        { watches: EMPTY_WATCHES },
        "Kunne ikke hente overvågninger",
      );
      return data.watches ?? EMPTY_WATCHES;
    },
    enabled,
  });
}

/** Query Watch Matches and unread badge count. */
export function useWatchMatchesQuery(fetcher: typeof fetch, enabled: boolean) {
  return useQuery({
    queryKey: watchMatchesQueryKey(),
    queryFn: async ({ signal }) => {
      const data = await fetchJsonOrNotFound<Partial<WatchMatchesResponse>>(
        fetcher,
        "/api/watch-matches",
        { signal },
        EMPTY_WATCH_MATCHES,
        "Kunne ikke hente nye fund",
      );
      return {
        matches: data.matches ?? [],
        unreadCount: data.unreadCount ?? 0,
        totalCount: data.totalCount ?? 0,
      } satisfies WatchMatchesResponse;
    },
    enabled,
  });
}

/** Create a new Watch and invalidate the Watches list. */
export function useCreateWatchMutation(fetcher: typeof fetch) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateWatchRequest) =>
      fetchJson<WatchDto>(
        fetcher,
        "/api/watches",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
        "Kunne ikke oprette overvågning",
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: watchesQueryKey() }),
  });
}

/** Update or pause/resume an existing Watch and invalidate the Watches list. */
export function useUpdateWatchMutation(fetcher: typeof fetch) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: number;
      payload: UpdateWatchRequest;
    }) =>
      fetchJson<WatchDto>(
        fetcher,
        `/api/watches/${id}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
        "Kunne ikke opdatere overvågning",
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: watchesQueryKey() }),
  });
}

/** Delete a Watch and invalidate both Watches and Watch Matches. */
export function useDeleteWatchMutation(fetcher: typeof fetch) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      fetchJson<{ deleted: boolean; id: number }>(
        fetcher,
        `/api/watches/${id}`,
        { method: "DELETE" },
        "Kunne ikke slette overvågning",
      ),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: watchesQueryKey() }),
        queryClient.invalidateQueries({ queryKey: watchMatchesQueryKey() }),
      ]);
    },
  });
}

/** Mark a single Watch Match as seen and invalidate Watch Matches. */
export function useMarkWatchMatchSeenMutation(fetcher: typeof fetch) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (matchId: number) =>
      fetchJson<WatchMatchDto>(
        fetcher,
        `/api/watch-matches/${matchId}/seen`,
        { method: "PATCH" },
        "Kunne ikke markere fund som set",
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: watchMatchesQueryKey() }),
  });
}

/** Mark all Watch Matches as seen and invalidate Watch Matches. */
export function useMarkAllWatchMatchesSeenMutation(fetcher: typeof fetch) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      fetchJson<MarkAllWatchMatchesSeenResponse>(
        fetcher,
        "/api/watch-matches/mark-all-seen",
        { method: "POST" },
        "Kunne ikke markere alle som set",
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: watchMatchesQueryKey() }),
  });
}

/** Convert a Watch Match into a Shopping List entry and invalidate Shopping List & Trip Plan. */
export function useConvertWatchMatchToShoppingListMutation(
  fetcher: typeof fetch,
  params: { chainIds: string[] | null; includeNonFood: boolean },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (matchId: number) => {
      const query = buildShoppingListQueryString(params);
      return fetchJson<WatchMatchToShoppingListResponse>(
        fetcher,
        `/api/watch-matches/${matchId}/to-shopping-list${query}`,
        { method: "POST" },
        "Kunne ikke tilføje fund til indkøbsliste",
      );
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: shoppingListQueryPrefix() }),
        queryClient.invalidateQueries({ queryKey: tripPlanQueryPrefix() }),
      ]);
    },
  });
}
