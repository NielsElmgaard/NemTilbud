import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ApplyTripPlanResponse,
  ClearShoppingListScope,
  OfferDto,
  ShoppingListEntryDto,
  ShoppingListResponse,
  ShoppingListUndoSnapshot,
  TripPlanEntryAssignment,
  UpdateShoppingListEntryRequest,
} from "../../shared/types.js";
import {
  shoppingListQueryKey,
  shoppingListQueryPrefix,
  tripPlanQueryPrefix,
} from "../query-client.js";
import { fetchJson, fetchJsonOrNotFound } from "./api-client.js";

export const EMPTY_SHOPPING_LIST: ShoppingListResponse = {
  entries: [],
  summary: {
    totalEntries: 0,
    uncheckedEntries: 0,
    checkedEntries: 0,
    offerEntries: 0,
    freeTextEntries: 0,
    warningCount: 0,
  },
};

export function buildShoppingListQueryString(params: {
  chainIds: string[] | null;
  includeNonFood: boolean;
}): string {
  const searchParams = new URLSearchParams();
  if (params.chainIds !== null) {
    searchParams.set("chainIds", params.chainIds.join(","));
  }
  searchParams.set(
    "includeNonFood",
    params.includeNonFood ? "true" : "false",
  );
  return `?${searchParams.toString()}`;
}

/** Query the unified Shopping List with Next-Week Warning context. */
export function useShoppingListQuery(
  fetcher: typeof fetch,
  params: { chainIds: string[] | null; includeNonFood: boolean },
  enabled: boolean,
) {
  return useQuery({
    queryKey: shoppingListQueryKey(params),
    queryFn: ({ signal }) => {
      const query = buildShoppingListQueryString(params);
      return fetchJsonOrNotFound<ShoppingListResponse>(
        fetcher,
        `/api/shopping-list${query}`,
        { signal },
        EMPTY_SHOPPING_LIST,
        "Kunne ikke hente indkøbsliste",
      );
    },
    enabled,
  });
}

function useInvalidateShoppingListAndTripPlan() {
  const queryClient = useQueryClient();
  return async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: shoppingListQueryPrefix() }),
      queryClient.invalidateQueries({ queryKey: tripPlanQueryPrefix() }),
    ]);
  };
}

/**
 * Add an Offer to the Shopping List: for one Product of an Alternative Offer
 * when `productId` is given, else for the Offer (ADR-0010).
 */
export function useAddOfferToShoppingListMutation(
  fetcher: typeof fetch,
  params: { chainIds: string[] | null; includeNonFood: boolean },
) {
  const invalidate = useInvalidateShoppingListAndTripPlan();
  return useMutation({
    mutationFn: ({ offer, productId }: { offer: OfferDto; productId?: string }) => {
      const query = buildShoppingListQueryString(params);
      return fetchJson<ShoppingListEntryDto>(
        fetcher,
        `/api/shopping-list${query}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            kind: "offer",
            selectedOfferId: offer.id,
            ...(productId ? { productId } : {}),
          }),
        },
        "Kunne ikke tilføje tilbud til indkøbsliste",
      );
    },
    onSuccess: invalidate,
  });
}

/** Add a free-text entry to the Shopping List. */
export function useAddFreeTextEntryMutation(fetcher: typeof fetch) {
  const invalidate = useInvalidateShoppingListAndTripPlan();
  return useMutation({
    mutationFn: (label: string) =>
      fetchJson<ShoppingListEntryDto>(
        fetcher,
        "/api/shopping-list",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "free_text", label }),
        },
        "Kunne ikke tilføje vare",
      ),
    onSuccess: invalidate,
  });
}

/** Update quantity, checked status, label, or linked Offer on a Shopping List entry. */
export function useUpdateShoppingListEntryMutation(
  fetcher: typeof fetch,
  params: { chainIds: string[] | null; includeNonFood: boolean },
) {
  const invalidate = useInvalidateShoppingListAndTripPlan();
  return useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: number;
      patch: UpdateShoppingListEntryRequest;
    }) => {
      const query = buildShoppingListQueryString(params);
      const fallbackError =
        patch.selectedOfferId !== undefined
          ? "Kunne ikke opdatere tilbud"
          : patch.label !== undefined
            ? "Kunne ikke opdatere varenavn"
            : patch.quantity !== undefined
              ? "Kunne ikke opdatere antal"
              : "Kunne ikke opdatere status";
      return fetchJson<ShoppingListEntryDto>(
        fetcher,
        `/api/shopping-list/${id}${query}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(patch),
        },
        fallbackError,
      );
    },
    onSuccess: invalidate,
  });
}

/** Remove a single entry from the Shopping List. */
export function useDeleteShoppingListEntryMutation(fetcher: typeof fetch) {
  const invalidate = useInvalidateShoppingListAndTripPlan();
  return useMutation({
    mutationFn: (id: number) =>
      fetchJson<{ deleted: boolean; id: number }>(
        fetcher,
        `/api/shopping-list/${id}`,
        { method: "DELETE" },
        "Kunne ikke fjerne vare",
      ),
    onSuccess: invalidate,
  });
}

/** Clear checked or all entries from the Shopping List. */
export function useClearShoppingListMutation(fetcher: typeof fetch) {
  const invalidate = useInvalidateShoppingListAndTripPlan();
  return useMutation({
    mutationFn: (scope: ClearShoppingListScope) =>
      fetchJson<{ deletedCount: number }>(
        fetcher,
        `/api/shopping-list?scope=${scope}`,
        { method: "DELETE" },
        "Kunne ikke rydde indkøbsliste",
      ),
    onSuccess: invalidate,
  });
}

/** Apply a Trip Plan option's Offer assignments to the Shopping List (#193). */
export function useApplyTripPlanMutation(
  fetcher: typeof fetch,
  params: { chainIds: string[] | null; includeNonFood: boolean },
) {
  const invalidate = useInvalidateShoppingListAndTripPlan();
  return useMutation({
    mutationFn: (assignments: TripPlanEntryAssignment[]) => {
      const query = buildShoppingListQueryString(params);
      return fetchJson<ApplyTripPlanResponse>(
        fetcher,
        `/api/shopping-list/apply-trip-plan${query}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ assignments }),
        },
        "Kunne ikke anvende indkøbsplanen",
      );
    },
    onSuccess: invalidate,
  });
}

/** Restore a Shopping List undo snapshot produced by applying a Trip Plan (#193). */
export function useRestoreShoppingListSnapshotMutation(
  fetcher: typeof fetch,
  params: { chainIds: string[] | null; includeNonFood: boolean },
) {
  const invalidate = useInvalidateShoppingListAndTripPlan();
  return useMutation({
    mutationFn: (undoSnapshot: ShoppingListUndoSnapshot) => {
      const query = buildShoppingListQueryString(params);
      return fetchJson<ShoppingListResponse>(
        fetcher,
        `/api/shopping-list/restore-snapshot${query}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ undoSnapshot }),
        },
        "Kunne ikke fortryde anvendelsen af indkøbsplanen",
      );
    },
    onSuccess: invalidate,
  });
}
