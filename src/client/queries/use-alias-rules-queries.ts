import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AliasRuleDto,
  AliasRuleMutationResponse,
  AliasRulesResponse,
  MergeProductsRequest,
  ReassignAliasRuleRequest,
} from "../../shared/types.js";
import {
  aliasRulesQueryKey,
  offersQueryPrefix,
  productHistoryQueryPrefix,
  productsQueryKey,
  shoppingListQueryPrefix,
  tripPlanQueryPrefix,
} from "../query-client.js";
import { fetchJson } from "./api-client.js";

const EMPTY_ALIAS_RULES: AliasRuleDto[] = [];

/** Query saved Alias Rules when the Alias Rules modal is open. */
export function useAliasRulesQuery(fetcher: typeof fetch, enabled: boolean) {
  return useQuery({
    queryKey: aliasRulesQueryKey(),
    queryFn: async ({ signal }) => {
      const body = await fetchJson<AliasRulesResponse>(
        fetcher,
        "/api/alias-rules",
        { signal },
        "Kunne ikke hente aliasregler",
      );
      return body.rules ?? EMPTY_ALIAS_RULES;
    },
    enabled,
  });
}

function useInvalidateAfterAliasRuleChange() {
  const queryClient = useQueryClient();
  return async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: offersQueryPrefix() }),
      queryClient.invalidateQueries({ queryKey: productsQueryKey() }),
      queryClient.invalidateQueries({
        queryKey: productHistoryQueryPrefix(),
      }),
      queryClient.invalidateQueries({ queryKey: shoppingListQueryPrefix() }),
      queryClient.invalidateQueries({ queryKey: aliasRulesQueryKey() }),
      queryClient.invalidateQueries({ queryKey: tripPlanQueryPrefix() }),
    ]);
  };
}

/** Merge two Products and invalidate Offers, Products, history, Shopping List, Alias Rules, and Trip Plan. */
export function useMergeProductsMutation(fetcher: typeof fetch) {
  const invalidate = useInvalidateAfterAliasRuleChange();
  return useMutation({
    mutationFn: (payload: MergeProductsRequest) =>
      fetchJson<AliasRuleMutationResponse>(
        fetcher,
        "/api/alias-rules/merge-products",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
        "Kunne ikke sammensmelte produkter",
      ),
    onSuccess: invalidate,
  });
}

/** Reassign a Product Category, Offer Category, or Offer-to-Product mapping and invalidate dependent caches. */
export function useReassignAliasRuleMutation(fetcher: typeof fetch) {
  const invalidate = useInvalidateAfterAliasRuleChange();
  return useMutation({
    mutationFn: (payload: ReassignAliasRuleRequest) =>
      fetchJson<AliasRuleMutationResponse>(
        fetcher,
        "/api/alias-rules/reassign",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
        "Kunne ikke gemme rettelse",
      ),
    onSuccess: invalidate,
  });
}

/** Delete an Alias Rule and invalidate only the Alias Rules cache. */
export function useDeleteAliasRuleMutation(fetcher: typeof fetch) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ruleId: number) =>
      fetchJson<{ deleted: boolean; id: number }>(
        fetcher,
        `/api/alias-rules/${ruleId}`,
        { method: "DELETE" },
        "Kunne ikke slette aliasregel",
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: aliasRulesQueryKey() }),
  });
}
