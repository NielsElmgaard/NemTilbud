import type { MemberRequirementDto } from "../../shared/types.js";
import { formatMemberRequirement } from "../format.js";

/**
 * Calm metadata-row marker for an Offer's Member Requirement (ADR-0009).
 * Never rendered in the card's prioritized signal slot (ADR-0006).
 */
export function MemberRequirementMarker({
  requirement,
}: {
  requirement: MemberRequirementDto | null | undefined;
}) {
  if (!requirement) {
    return null;
  }
  return (
    <span className="member-requirement-marker">
      {formatMemberRequirement(requirement)}
    </span>
  );
}
