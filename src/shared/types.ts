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
