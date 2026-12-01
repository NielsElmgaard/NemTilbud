export type StandardUnit = "kg" | "l" | "stk";

export type OfferSortMode = "category" | "unit_price" | "total_price";

export type OfferWindow = "current" | "upcoming" | "all";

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
  nextWeekWarning?: NextWeekWarningDto | null;
}

export interface OffersResponse {
  groups: ProductOfferGroupDto[];
  offers: OfferDto[];
  meta: {
    window: OfferWindow;
    sort: OfferSortMode;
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

export type ShoppingListEntryKind = "offer" | "free_text";

export type ClearShoppingListScope = "checked" | "all";

export interface ShoppingListEntryOfferDto {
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
}

export interface ClearShoppingListResponse {
  deletedCount: number;
  scope: ClearShoppingListScope;
}
