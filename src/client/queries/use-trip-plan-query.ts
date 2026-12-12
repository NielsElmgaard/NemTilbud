import { useQuery } from "@tanstack/react-query";
import type {
  OptimizeTripPlanResponse,
  TripPlanPriorityMode,
} from "../../shared/types.js";
import { tripPlanQueryKey } from "../query-client.js";
import { fetchJson } from "./api-client.js";

/** Query optimized Trip Plan when the Indkøbsplan tab is active. */
export function useTripPlanQuery(
  fetcher: typeof fetch,
  params: {
    eligibleChainIds: string[] | null;
    maxChains: number;
    priorityMode: TripPlanPriorityMode;
    includeNonFood: boolean;
  },
  enabled: boolean,
) {
  return useQuery({
    queryKey: tripPlanQueryKey(params),
    queryFn: ({ signal }) =>
      fetchJson<OptimizeTripPlanResponse>(
        fetcher,
        "/api/trip-plan/optimize",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...(params.eligibleChainIds && params.eligibleChainIds.length > 0
              ? { eligibleChainIds: params.eligibleChainIds }
              : {}),
            maxChains: params.maxChains,
            priorityMode: params.priorityMode,
            includeNonFood: params.includeNonFood,
          }),
          signal,
        },
        "Kunne ikke beregne indkøbsplan",
      ),
    enabled,
  });
}
