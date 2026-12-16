import { offers } from "../db/schema.js";
import type { MemberPricingFields } from "../../shared/types.js";
import type { MemberPricingColumns } from "../normalization/member-pricing.js";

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

export function toMemberPricingDto(row: MemberPricingColumns): MemberPricingFields {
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
