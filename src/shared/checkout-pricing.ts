export interface CheckoutCostBreakdown {
  bundleCount: number;
  effectiveUnits: number;
  checkoutTotal: number;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeOfferCheckoutCost(
  totalPrice: number,
  requestedQuantity: number,
  minBuyQuantity: number,
): CheckoutCostBreakdown {
  const safeQuantity = Math.max(1, Math.floor(requestedQuantity));
  const safeMinBuy = Math.max(1, Math.floor(minBuyQuantity));
  const bundleCount = Math.ceil(safeQuantity / safeMinBuy);
  const effectiveUnits = bundleCount * safeMinBuy;
  const checkoutTotal = round2(bundleCount * totalPrice);

  return {
    bundleCount,
    effectiveUnits,
    checkoutTotal,
  };
}
