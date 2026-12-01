export type StandardUnit = "kg" | "l" | "stk";

export type OfferSortMode =
  | "category"
  | "price_verdict"
  | "unit_price"
  | "total_price";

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

export interface OfferDto {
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
  offers: OfferDto[];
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

export interface SyncStatusResponse {
  lastSuccessfulSyncAt: string | null;
  isStale: boolean;
  staleThresholdHours: number;
  chains: ChainSyncStatusDto[];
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
  status: "completed" | "partial_failure" | "failed";
  trigger: "manual" | "auto" | "cli";
  startedAt: string;
  finishedAt: string;
  totalCircularsIngested: number;
  totalOffersIngested: number;
  chains: SyncChainResultDto[];
}

export type AliasRuleType =
  | "product_merge"
  | "offer_product_reassignment"
  | "category_reassignment";

export type AliasRuleMatchScope = "product_key" | "title";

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
