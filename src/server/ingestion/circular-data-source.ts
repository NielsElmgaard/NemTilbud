export type Clock = () => Date;

export interface ExternalQuantity {
  unitSymbol: string | null;
  siUnitSymbol: string | null;
  siFactor: number | null;
  sizeFrom: number | null;
  sizeTo: number | null;
  piecesFrom: number | null;
  piecesTo: number | null;
  piecesMin: number | null;
  piecesMax: number | null;
}

export interface ExternalCircular {
  source: string;
  externalId: string;
  chainExternalId: string;
  label: string;
  validFrom: string;
  validTo: string;
  publishedAt: string | null;
  isNonFood: boolean;
  offerCount: number;
  rawSnapshot: Record<string, unknown>;
}

export interface ExternalOffer {
  source: string;
  externalId: string;
  circularExternalId: string;
  chainExternalId: string;
  title: string;
  description: string | null;
  totalPrice: number;
  prePrice: number | null;
  currency: string;
  imageUrl: string | null;
  validFrom: string;
  validTo: string;
  publishedAt: string | null;
  circularPage: number | null;
  rawQuantity: ExternalQuantity | null;
  rawSnapshot: Record<string, unknown>;
}

export interface CircularDataSource {
  readonly sourceName: string;
  fetchCirculars(chainExternalIds: string[]): Promise<ExternalCircular[]>;
  fetchOffers(circularExternalId: string): Promise<ExternalOffer[]>;
}
