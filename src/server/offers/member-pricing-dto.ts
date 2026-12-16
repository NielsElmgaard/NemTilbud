import { offers } from "../db/schema.js";
import type { MemberRequirementDto } from "../../shared/types.js";

/**
 * Drizzle column selection for an Offer's Member Requirement metadata. Spread
 * into any `select({...})` whose rows are mapped with {@link toMemberPricingDto}.
 */
export const memberPricingSelection = {
  nonMemberPrice: offers.nonMemberPrice,
  memberRequirementLabel: offers.memberRequirementLabel,
  memberMinBasketSpend: offers.memberMinBasketSpend,
  memberPriceUnparsed: offers.memberPriceUnparsed,
};

export interface MemberPricingRow {
  nonMemberPrice: number | null;
  memberRequirementLabel: string | null;
  memberMinBasketSpend: number | null;
  memberPriceUnparsed: boolean;
}

export function toMemberPricingDto(row: MemberPricingRow): {
  nonMemberPrice: number | null;
  memberRequirement: MemberRequirementDto | null;
} {
  return {
    nonMemberPrice: row.nonMemberPrice,
    memberRequirement: row.memberRequirementLabel
      ? {
          label: row.memberRequirementLabel,
          minBasketSpend: row.memberMinBasketSpend,
          memberPriceUnparsed: row.memberPriceUnparsed,
        }
      : null,
  };
}
