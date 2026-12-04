import type { TripPlanPriorityMode } from "../../shared/types.js";

export const VALID_TRIP_PLAN_PRIORITY_MODES: ReadonlySet<TripPlanPriorityMode> =
  new Set<TripPlanPriorityMode>([
    "max_coverage_then_lowest_total",
    "lowest_total_then_max_coverage",
    "full_coverage_only",
  ]);

export function validateChainIdList(
  rawChainIds: unknown,
  validChainIds: ReadonlySet<string>,
  options: {
    fieldName: string;
    emptyMessage: string;
    createError: (message: string) => Error;
  },
): string[] {
  if (!Array.isArray(rawChainIds)) {
    throw options.createError(`${options.fieldName} skal være en liste`);
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const id of rawChainIds) {
    if (typeof id !== "string" || !validChainIds.has(id)) {
      throw options.createError(`Ukendt kæde-id: ${String(id)}`);
    }
    if (!seen.has(id)) {
      seen.add(id);
      deduped.push(id);
    }
  }

  if (deduped.length === 0) {
    throw options.createError(options.emptyMessage);
  }

  return deduped;
}
