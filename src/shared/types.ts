export type StandardUnit = "kg" | "l" | "stk";

/** The size units a Variant can have; a Variant in any other unit has no size. */
export const VARIANT_UNITS = [
  "gram",
  "kilogram",
  "milliliter",
  "centiliter",
  "liter",
  "piece",
] as const;

export type VariantUnit = (typeof VARIANT_UNITS)[number];

/** Display-only Variant metadata returned inline on an Offer (ADR-0012). */
export interface OfferVariantDto {
  name: string;
  size: number | null;
  unit: VariantUnit | null;
  imageUrl: string | null;
}

export const OFFER_SORT_MODES = [
  "relevance",
  "category",
  "price_verdict",
  "unit_price",
  "total_price",
] as const;

export type OfferSortMode = (typeof OFFER_SORT_MODES)[number];

export type OfferWindow = "current" | "upcoming" | "all";

export type PriceVerdictStatus =
  | "insufficient_history"
  | "great"
  | "good"
  | "average"
  | "high";

export interface PriceVerdictDto {
  status: PriceVerdictStatus;
  standardUnit: StandardUnit | null;
  currentUnitPrice: number | null;
  medianUnitPrice: number | null;
  minUnitPrice: number | null;
  maxUnitPrice: number | null;
  deltaAbsolute: number | null;
  deltaPercent: number | null;
  dataPointCount: number;
  minimumDataPoints: number;
}

export interface ProductPriceHistoryPointDto {
  offerId: string;
  chainId: string;
  chainName: string;
  chainColor: string;
  circularId: string;
  circularLabel: string;
  title: string;
  totalPrice: number;
  unitPrice: number;
  unitPriceMin: number;
  unitPriceMax: number | null;
  standardUnit: StandardUnit;
  packSizeDisplay: string | null;
  minBuyQuantity: number;
  validFrom: string;
  validTo: string;
  isUpcoming: boolean;
  isExpired: boolean;
  withinRolling12Months: boolean;
}

export interface ProductPriceHistorySummaryDto {
  standardUnit: StandardUnit | null;
  medianUnitPrice: number | null;
  minUnitPrice: number | null;
  maxUnitPrice: number | null;
  dataPointCount: number;
  minimumDataPoints: number;
  hasSufficientHistory: boolean;
  windowStart: string;
  windowEnd: string;
}

export interface ProductPriceHistoryResponse {
  productId: string;
  productName: string;
  brand: string | null;
  categoryId: string;
  categoryName: string;
  summary: ProductPriceHistorySummaryDto;
  points: ProductPriceHistoryPointDto[];
}

export type NextWeekWarningKind = "product" | "category";

export interface NextWeekWarningDto {
  kind: NextWeekWarningKind;
  upcomingOfferId: string;
  upcomingTitle: string;
  upcomingProductId: string | null;
  upcomingProductName: string | null;
  upcomingBrand: string | null;
  upcomingChainId: string;
  upcomingChainName: string;
  upcomingChainColor: string;
  upcomingValidFrom: string;
  upcomingValidTo: string;
  upcomingTotalPrice: number;
  upcomingUnitPriceMin: number;
  upcomingUnitPriceMax: number | null;
  upcomingStandardUnit: StandardUnit;
  upcomingPackSizeDisplay: string | null;
  upcomingMinBuyQuantity: number;
  savingsPerUnit: number;
  savingsPercent: number;
}

export type TripPlanPriorityMode =
  | "max_coverage_then_lowest_total"
  | "lowest_total_then_max_coverage"
  | "full_coverage_only";

export interface ChainDto {
  id: string;
  name: string;
  externalId: string;
  color: string;
  logoUrl: string | null;
  isActiveByDefault: boolean;
}

export interface CategoryDto {
  id: string;
  name: string;
  sortOrder: number;
}

/** An Item Type (ADR-0011), as a Watch picks it. */
export interface ItemTypeDto {
  id: string;
  name: string;
  categoryId: string;
  sortOrder: number;
}

export interface ItemTypesResponse {
  itemTypes: ItemTypeDto[];
}

export interface ProductSummaryDto {
  id: string;
  name: string;
  brand: string | null;
  categoryId: string;
  categoryName: string;
  standardUnit: StandardUnit | null;
  /** The Product's Item Type (ADR-0011), or null when it has none. */
  itemTypeId: string | null;
  itemTypeName: string | null;
}

export interface ProductsResponse {
  products: ProductSummaryDto[];
}

/**
 * A Chain loyalty condition required to obtain an Offer's primary price
 * (ADR-0009), e.g. `Lidl Plus` or `Netto+`.
 */
export interface MemberRequirementDto {
  /** Short display label, e.g. `Lidl Plus`, `Netto+`. */
  label: string;
  /** Minimum basket spend in kr. required to unlock the price, if any. */
  minBasketSpend: number | null;
  /** True when a requirement was detected but no lower member price could be parsed. */
  memberPriceUnparsed: boolean;
}

/** Member pricing fields shared by every DTO that renders an Offer (ADR-0009). */
export interface MemberPricingFields {
  /** Non-member promotional price when the Offer is dual-priced. */
  nonMemberPrice: number | null;
  memberRequirement: MemberRequirementDto | null;
}

/** A Product an Offer links to (ADR-0010). */
export interface OfferProductDto {
  id: string;
  name: string;
  brand: string | null;
  /** The Product's Item Type (ADR-0011), or null when it has none. */
  itemTypeId?: string | null;
  itemTypeName?: string | null;
  /**
   * The Product's Unit Price and pack size in this Offer, in the Offer's
   * standard unit: its own when known, otherwise the Offer's (ADR-0012).
   */
  unitPriceMin?: number | null;
  unitPriceMax?: number | null;
  packSizeDisplay?: string | null;
  /** The Offer's Price Verdict against this Product's own history. */
  priceVerdict?: PriceVerdictDto | null;
}

export interface OfferDto extends MemberPricingFields {
  id: string;
  chainId: string;
  chainName: string;
  chainColor: string;
  circularId: string;
  circularLabel: string;
  externalId: string;
  title: string;
  description: string | null;
  totalPrice: number;
  prePrice: number | null;
  currency: string;
  imageUrl: string | null;
  validFrom: string;
  validTo: string;
  isNonFood: boolean;
  isUpcoming: boolean;
  isExpired: boolean;
  /**
   * The Products the Offer links to, sorted by id: one per alternative of an
   * Alternative Offer, none when unmatched.
   */
  products: OfferProductDto[];
  brand: string | null;
  categoryId: string | null;
  categoryName: string | null;
  unitPriceMin: number | null;
  unitPriceMax: number | null;
  standardUnit: StandardUnit | null;
  minBuyQuantity: number;
  packSizeDisplay: string | null;
  /** Stored display-only Variants for this Offer (ADR-0012). */
  variants?: OfferVariantDto[];
  mergedOfferIds?: string[];
  priceVerdict?: PriceVerdictDto | null;
  nextWeekWarning?: NextWeekWarningDto | null;
}

export interface ProductOfferGroupDto {
  productId: string;
  productName: string;
  brand: string | null;
  categoryId: string;
  categoryName: string;
  categorySortOrder: number;
  bestOffer: OfferDto;
  alternativeOffers: OfferDto[];
  offerCount: number;
  chainCount: number;
  priceVerdict?: PriceVerdictDto | null;
  nextWeekWarning?: NextWeekWarningDto | null;
}

export interface OffersResponse {
  groups: ProductOfferGroupDto[];
  meta: {
    window: OfferWindow;
    sort: OfferSortMode;
    goodOffersOnly?: boolean;
    totalGroups: number;
    totalOffers: number;
  };
}

export interface AppSettingsDto {
  defaultChainIds: string[];
  includeNonFood: boolean;
  tripPlanPriorityMode: TripPlanPriorityMode;
  tripPlanMaxChains: number;
  updatedAt: string;
}

export interface UpdateAppSettingsRequest {
  defaultChainIds?: string[];
  includeNonFood?: boolean;
  tripPlanPriorityMode?: TripPlanPriorityMode;
  tripPlanMaxChains?: number;
}

export interface ChainSyncStatusDto {
  chainId: string;
  chainName: string;
  chainColor: string;
  lastSyncAt: string | null;
  lastSuccessfulSyncAt: string | null;
  lastStatus: "success" | "error" | "never";
  lastError: string | null;
  circularsCount: number;
  offersCount: number;
}

export type SyncTrigger = "manual" | "auto" | "cli" | "scheduled";

export type SyncRunStatus =
  | "running"
  | "completed"
  | "partial_failure"
  | "failed";

export interface SyncRunSummaryDto {
  id: number;
  status: SyncRunStatus;
  trigger: SyncTrigger;
  startedAt: string;
  finishedAt: string | null;
  errorMessage: string | null;
}

export interface SyncStatusResponse {
  lastSuccessfulSyncAt: string | null;
  isStale: boolean;
  staleThresholdHours: number;
  chains: ChainSyncStatusDto[];
  isRunning?: boolean;
  latestRun?: SyncRunSummaryDto | null;
  autoSyncOnStale?: boolean;
}

export interface SyncChainResultDto {
  chainId: string;
  chainName: string;
  status: "success" | "error";
  circularsCount: number;
  offersCount: number;
  errorMessage: string | null;
  syncedAt: string;
}

export interface SyncRunResponse {
  syncRunId: number;
  status: SyncRunStatus;
  trigger: SyncTrigger;
  startedAt: string;
  finishedAt: string | null;
  totalCircularsIngested: number;
  totalOffersIngested: number;
  chains: SyncChainResultDto[];
}

export type AliasRuleType =
  | "product_merge"
  | "offer_product_reassignment"
  | "category_reassignment"
  | "item_type_assignment";

/**
 * What an Alias Rule's match key holds. `item_type_product_key` is a Product
 * key, like `product_key`, kept apart so that an Item Type rule and a
 * Category rule on the same Product coexist under the unique
 * (match_scope, match_key) index.
 */
export type AliasRuleMatchScope =
  | "product_key"
  | "title"
  | "item_type_product_key";

export interface AliasRuleDto {
  id: number;
  ruleType: AliasRuleType;
  matchScope: AliasRuleMatchScope;
  matchKey: string;
  sourceLabel: string;
  sourceProductId: string | null;
  targetProductId: string | null;
  targetProductName: string | null;
  targetCategoryId: string | null;
  targetCategoryName: string | null;
  /** An `item_type_assignment` rule's Item Type; null clears it (ADR-0011). */
  targetItemTypeId?: string | null;
  targetItemTypeName?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AliasRulesResponse {
  rules: AliasRuleDto[];
}

export interface MergeProductsRequest {
  sourceProductId: string;
  targetProductId: string;
}

export interface ReassignAliasRuleRequest {
  offerId?: string;
  productId?: string;
  targetProductId?: string;
  targetCategoryId?: string;
}

/** Assigns a Product an Item Type, or none with `itemTypeId: null` (ADR-0011). */
export interface AssignItemTypeRequest {
  productId: string;
  itemTypeId: string | null;
}

export interface AliasRuleMutationResponse {
  rule: AliasRuleDto;
  affectedOfferCount: number;
  targetProductId: string | null;
  targetCategoryId: string | null;
}

export interface DeleteAliasRuleResponse {
  deleted: boolean;
  id: number;
}

export type ShoppingListEntryKind = "offer" | "free_text";

export type ClearShoppingListScope = "checked" | "all";

export interface ShoppingListEntryOfferDto extends MemberPricingFields {
  id: string;
  chainId: string;
  chainName: string;
  chainColor: string;
  title: string;
  description: string | null;
  totalPrice: number;
  currency: string;
  validFrom: string;
  validTo: string;
  isNonFood: boolean;
  isUpcoming: boolean;
  isExpired: boolean;
  unitPriceMin: number | null;
  unitPriceMax: number | null;
  standardUnit: StandardUnit | null;
  minBuyQuantity: number;
  packSizeDisplay: string | null;
}

export interface ShoppingListEntryDto {
  id: number;
  kind: ShoppingListEntryKind;
  label: string;
  quantity: number;
  checked: boolean;
  selectedOfferId: string | null;
  productId: string | null;
  productName: string | null;
  brand: string | null;
  categoryId: string | null;
  categoryName: string | null;
  selectedOffer: ShoppingListEntryOfferDto | null;
  nextWeekWarning: NextWeekWarningDto | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShoppingListSummaryDto {
  totalEntries: number;
  uncheckedEntries: number;
  checkedEntries: number;
  offerEntries: number;
  freeTextEntries: number;
  warningCount: number;
}

export interface ShoppingListResponse {
  entries: ShoppingListEntryDto[];
  summary: ShoppingListSummaryDto;
}

export interface AddOfferShoppingListEntryRequest {
  kind: "offer";
  selectedOfferId: string;
  quantity?: number;
  /**
   * The Product to link the entry to, when added from one Product's section
   * of an Alternative Offer (ADR-0010). Omit to link the Offer's one Product,
   * or for an Alternative Offer its Offer and Category only.
   */
  productId?: string | null;
}

export interface AddFreeTextShoppingListEntryRequest {
  kind: "free_text";
  label: string;
  quantity?: number;
}

export type CreateShoppingListEntryRequest =
  | AddOfferShoppingListEntryRequest
  | AddFreeTextShoppingListEntryRequest;

export interface UpdateShoppingListEntryRequest {
  quantity?: number;
  checked?: boolean;
  label?: string;
  selectedOfferId?: string;
  productId?: string | null;
}

export interface ClearShoppingListResponse {
  deletedCount: number;
  scope: ClearShoppingListScope;
}

export interface TripPlanEntryAssignment {
  shoppingListEntryId: number;
  offerId: string;
}

export interface ApplyTripPlanRequest {
  assignments: TripPlanEntryAssignment[];
}

export interface ShoppingListEntrySnapshot {
  id: number;
  kind: ShoppingListEntryKind;
  label: string;
  quantity: number;
  checked: boolean;
  selectedOfferId: string | null;
  productId: string | null;
  categoryId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShoppingListUndoSnapshot {
  updatedEntries: ShoppingListEntrySnapshot[];
  deletedEntries: ShoppingListEntrySnapshot[];
}

export interface ApplyTripPlanResponse extends ShoppingListResponse {
  updatedCount: number;
  mergedCount: number;
  skippedCount: number;
  undoSnapshot: ShoppingListUndoSnapshot;
}

export interface RestoreShoppingListSnapshotRequest {
  undoSnapshot: ShoppingListUndoSnapshot;
}

export type WatchTargetType =
  | "product"
  | "brand"
  | "category"
  | "item_type"
  | "keyword";

export type WatchConditionType = "any" | "max_total_price" | "max_unit_price";

export interface WatchDto {
  id: number;
  name: string;
  targetType: WatchTargetType;
  targetProductId: string | null;
  targetProductName: string | null;
  targetCategoryId: string | null;
  targetCategoryName: string | null;
  /** An `item_type` Watch's Item Type (ADR-0011); its name is null once it is gone. */
  targetItemTypeId: string | null;
  targetItemTypeName: string | null;
  targetQuery: string | null;
  conditionType: WatchConditionType;
  thresholdValue: number | null;
  thresholdUnit: StandardUnit | null;
  chainIds: string[] | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WatchesResponse {
  watches: WatchDto[];
}

export interface CreateWatchRequest {
  name?: string;
  targetType: WatchTargetType;
  targetProductId?: string | null;
  targetCategoryId?: string | null;
  targetItemTypeId?: string | null;
  targetQuery?: string | null;
  conditionType: WatchConditionType;
  thresholdValue?: number | null;
  thresholdUnit?: StandardUnit | null;
  chainIds?: string[] | null;
  isActive?: boolean;
}

export interface UpdateWatchRequest {
  name?: string;
  targetType?: WatchTargetType;
  targetProductId?: string | null;
  targetCategoryId?: string | null;
  targetItemTypeId?: string | null;
  targetQuery?: string | null;
  conditionType?: WatchConditionType;
  thresholdValue?: number | null;
  thresholdUnit?: StandardUnit | null;
  chainIds?: string[] | null;
  isActive?: boolean;
}

export interface DeleteWatchResponse {
  deleted: boolean;
  id: number;
}

export interface WatchMatchOfferDto extends MemberPricingFields {
  id: string;
  chainId: string;
  chainName: string;
  chainColor: string;
  title: string;
  description: string | null;
  totalPrice: number;
  currency: string;
  validFrom: string;
  validTo: string;
  isNonFood: boolean;
  isUpcoming: boolean;
  isExpired: boolean;
  productId: string | null;
  productName: string | null;
  brand: string | null;
  categoryId: string | null;
  categoryName: string | null;
  unitPriceMin: number | null;
  unitPriceMax: number | null;
  standardUnit: StandardUnit | null;
  minBuyQuantity: number;
  packSizeDisplay: string | null;
}

export interface WatchMatchDto {
  id: number;
  watchId: number;
  watchName: string;
  watchTargetType: WatchTargetType;
  /** An `item_type` Watch's Item Type name (ADR-0011), else null. */
  watchItemTypeName: string | null;
  watchConditionType: WatchConditionType;
  watchThresholdValue: number | null;
  watchThresholdUnit: StandardUnit | null;
  offerId: string;
  offer: WatchMatchOfferDto;
  isSeen: boolean;
  seenAt: string | null;
  matchedAt: string;
}

export interface WatchMatchesResponse {
  matches: WatchMatchDto[];
  unreadCount: number;
  totalCount: number;
}

export interface MarkAllWatchMatchesSeenResponse {
  updatedCount: number;
  unreadCount: number;
}

export interface WatchMatchToShoppingListResponse {
  entry: ShoppingListEntryDto;
  created: boolean;
  match: WatchMatchDto;
}

export type TripPlanStatus =
  | "optimal"
  | "full_coverage_infeasible"
  | "no_matching_offers"
  | "empty";

export interface OptimizeTripPlanRequest {
  eligibleChainIds?: string[];
  maxChains?: number;
  priorityMode?: TripPlanPriorityMode;
  includeNonFood?: boolean;
}

export interface TripPlanChainRefDto {
  chainId: string;
  chainName: string;
  chainColor: string;
}

export interface TripPlanAssignedOfferDto extends MemberPricingFields {
  offerId: string;
  chainId: string;
  chainName: string;
  chainColor: string;
  title: string;
  totalPrice: number;
  unitPriceMin: number | null;
  unitPriceMax: number | null;
  standardUnit: StandardUnit | null;
  minBuyQuantity: number;
  packSizeDisplay: string | null;
  validFrom: string;
  validTo: string;
}

export interface TripPlanAssignedEntryDto {
  shoppingListEntryId: number;
  label: string;
  quantity: number;
  productId: string | null;
  productName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  selectedOfferId: string | null;
  selectedChainId: string | null;
  selectedChainName: string | null;
  selectedOfferTotalPrice: number | null;
  selectedOfferMinBuyQuantity: number | null;
  selectedOfferCheckoutTotal: number | null;
  assignedOffer: TripPlanAssignedOfferDto;
  switchedChain: boolean;
  bundleCount: number;
  effectiveUnits: number;
  checkoutTotal: number;
  savingsVsSelected: number;
}

export interface TripPlanChainGroupDto {
  chainId: string;
  chainName: string;
  chainColor: string;
  entries: TripPlanAssignedEntryDto[];
  entryCount: number;
  subtotal: number;
  selectedBaselineSubtotal: number;
  savingsVsSelected: number;
}

export interface TripPlanUncoveredEntryDto {
  shoppingListEntryId: number;
  label: string;
  quantity: number;
  productId: string | null;
  productName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  selectedOfferId: string | null;
  selectedChainId: string | null;
  selectedChainName: string | null;
  selectedOfferTotalPrice: number | null;
  selectedOfferMinBuyQuantity: number | null;
  selectedOfferCheckoutTotal: number | null;
  reason: "not_in_selected_chains" | "no_valid_offer";
}

export interface TripPlanFreeTextEntryDto {
  shoppingListEntryId: number;
  label: string;
  quantity: number;
}

export interface TripPlanOptionDto {
  chainIds: string[];
  chains: TripPlanChainRefDto[];
  chainGroups: TripPlanChainGroupDto[];
  coveredEntryCount: number;
  totalOfferEntryCount: number;
  uncoveredEntryCount: number;
  coverageRatio: number;
  isFullCoverage: boolean;
  grandTotal: number;
  selectedBaselineTotal: number;
  savingsVsSelected: number;
  uncoveredEntries: TripPlanUncoveredEntryDto[];
}

export interface AuthSessionResponse {
  authenticated: boolean;
  authEnabled: boolean;
}

export interface OptimizeTripPlanResponse {
  status: TripPlanStatus;
  priorityMode: TripPlanPriorityMode;
  maxChains: number;
  effectiveMaxChains: number;
  eligibleChainIds: string[];
  includeNonFood: boolean;
  evaluatedSubsetCount: number;
  totalOfferEntryCount: number;
  freeTextEntryCount: number;
  fullCoverageFeasible: boolean;
  minChainsForFullCoverage: number | null;
  recommendedPlan: TripPlanOptionDto | null;
  alternatives: TripPlanOptionDto[];
  uncoveredEntries: TripPlanUncoveredEntryDto[];
  freeTextEntries: TripPlanFreeTextEntryDto[];
}
