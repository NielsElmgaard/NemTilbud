import { computeOfferCheckoutCost, round2 } from "../shared/checkout-pricing.js";
import type { ChainDto, ShoppingListEntryDto } from "../shared/types.js";
import { formatDanishPrice, formatMemberRequirement } from "./format.js";

export interface ShoppingListChainGroup {
  key: string;
  chainId: string | null;
  name: string;
  color: string | null;
  entries: ShoppingListEntryDto[];
  subtotal: number;
  pricedCount: number;
}

export interface ShoppingListEstimate {
  total: number;
  pricedCount: number;
  omittedCount: number;
}

/**
 * Computes the estimated checkout total over unchecked, non-expired offer
 * entries using the shared Trip Plan checkout calculation (primary price incl.
 * Member Requirement and whole multibuy bundles). Upcoming offers are included.
 */
export function computeShoppingListEstimate(
  entries: readonly ShoppingListEntryDto[],
): ShoppingListEstimate {
  let total = 0;
  let pricedCount = 0;
  let omittedCount = 0;

  for (const entry of entries) {
    if (entry.checked) {
      continue;
    }
    const offer = entry.selectedOffer;
    if (!offer || offer.isExpired) {
      omittedCount += 1;
      continue;
    }
    const cost = computeOfferCheckoutCost(
      offer.totalPrice,
      entry.quantity,
      offer.minBuyQuantity,
    );
    total += cost.checkoutTotal;
    pricedCount += 1;
  }

  return {
    total: round2(total),
    pricedCount,
    omittedCount,
  };
}

export function formatOmittedEntriesNote(omittedCount: number): string {
  return omittedCount === 1
    ? "1 post uden gyldig pris"
    : `${omittedCount} poster uden gyldig pris`;
}

/**
 * Groups unchecked Shopping List entries by Chain in the order provided by
 * `chains` (already sorted by `chains.sort_order` from GET /api/chains), with
 * unknown chains sorted alphabetically and free-text / offerless entries placed
 * in a trailing "Uden kæde" group. Empty groups are omitted.
 */
export function groupShoppingListEntries(
  entries: readonly ShoppingListEntryDto[],
  chains: readonly ChainDto[],
): ShoppingListChainGroup[] {
  const chainOrder = new Map<string, number>();
  chains.forEach((chain, index) => {
    chainOrder.set(chain.id, index);
  });

  const byChain = new Map<string, ShoppingListChainGroup>();
  const noChainEntries: ShoppingListEntryDto[] = [];

  for (const entry of entries) {
    if (entry.checked) {
      continue;
    }
    const offer = entry.selectedOffer;
    if (!offer) {
      noChainEntries.push(entry);
      continue;
    }
    const entryTotal = offer.isExpired
      ? 0
      : computeOfferCheckoutCost(
          offer.totalPrice,
          entry.quantity,
          offer.minBuyQuantity,
        ).checkoutTotal;
    const existing = byChain.get(offer.chainId);
    if (existing) {
      existing.entries.push(entry);
      if (!offer.isExpired) {
        existing.subtotal = round2(existing.subtotal + entryTotal);
        existing.pricedCount += 1;
      }
    } else {
      byChain.set(offer.chainId, {
        key: `chain:${offer.chainId}`,
        chainId: offer.chainId,
        name: offer.chainName,
        color: offer.chainColor,
        entries: [entry],
        subtotal: entryTotal,
        pricedCount: offer.isExpired ? 0 : 1,
      });
    }
  }

  const orderedChainGroups = [...byChain.values()].sort((a, b) => {
    const aIndex = a.chainId !== null ? chainOrder.get(a.chainId) : undefined;
    const bIndex = b.chainId !== null ? chainOrder.get(b.chainId) : undefined;
    if (aIndex !== undefined && bIndex !== undefined) {
      return aIndex - bIndex;
    }
    if (aIndex !== undefined) {
      return -1;
    }
    if (bIndex !== undefined) {
      return 1;
    }
    return a.name.localeCompare(b.name, "da");
  });

  if (noChainEntries.length > 0) {
    orderedChainGroups.push({
      key: "no-chain",
      chainId: null,
      name: "Uden kæde",
      color: null,
      entries: noChainEntries,
      subtotal: 0,
      pricedCount: 0,
    });
  }

  return orderedChainGroups;
}

function formatEntryExportLine(entry: ShoppingListEntryDto): string {
  const qtyPrefix = entry.quantity > 1 ? `${entry.quantity}x ` : "";
  const offer = entry.selectedOffer;
  if (!offer) {
    return `- ${qtyPrefix}${entry.label}`;
  }

  const lineTotal = computeOfferCheckoutCost(
    offer.totalPrice,
    entry.quantity,
    offer.minBuyQuantity,
  ).checkoutTotal;

  const terms: string[] = [];
  if (offer.isExpired) {
    terms.push("udløbet");
  } else if (offer.isUpcoming) {
    terms.push("næste uge");
  }
  if (offer.minBuyQuantity > 1) {
    terms.push(`min. ${offer.minBuyQuantity} stk.`);
  }
  if (offer.memberRequirement) {
    terms.push(formatMemberRequirement(offer.memberRequirement));
  }

  const termsSuffix = terms.length > 0 ? ` (${terms.join(", ")})` : "";
  return `- ${qtyPrefix}${entry.label} — ${formatDanishPrice(lineTotal)}${termsSuffix}`;
}

/**
 * Formats unchecked Shopping List entries as clean plain text grouped by Chain
 * in `chains` order with "Uden kæde" last, line prices, short terms, chain
 * subtotals, and the estimated grand total at the bottom.
 */
export function formatShoppingListAsText(
  entries: readonly ShoppingListEntryDto[],
  chains: readonly ChainDto[],
): string {
  const groups = groupShoppingListEntries(entries, chains);
  const estimate = computeShoppingListEstimate(entries);
  const blocks: string[] = [];

  for (const group of groups) {
    const lines = [
      group.name,
      ...group.entries.map((entry) => formatEntryExportLine(entry)),
    ];
    if (group.pricedCount > 0) {
      lines.push(`Subtotal: ${formatDanishPrice(group.subtotal)}`);
    }
    blocks.push(lines.join("\n"));
  }

  if (estimate.pricedCount > 0) {
    const omittedSuffix =
      estimate.omittedCount > 0
        ? ` (ekskl. ${formatOmittedEntriesNote(estimate.omittedCount)})`
        : "";
    blocks.push(
      `Estimeret total: ${formatDanishPrice(estimate.total)}${omittedSuffix}`,
    );
  }

  return blocks.join("\n\n");
}
