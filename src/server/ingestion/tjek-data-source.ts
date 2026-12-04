import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
  ExternalQuantity,
} from "./circular-data-source.js";

const TJEK_BASE_URL = "https://api.etilbudsavis.dk/v2";
const DEFAULT_USER_AGENT = "NemTilbud/0.1 (+local-personal-grocery-app)";
const MAX_WEEKLY_CIRCULAR_DAYS = 16;
const OFFERS_PAGE_LIMIT = 100;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Vendor-specific Tjek v2 dealer_id mapping isolated inside the Tjek adapter (ADR-0003).
 * Direct dealer IDs remain accepted as a pass-through for adapter/fixture tests.
 */
export const TJEK_DEALER_ID_BY_CHAIN_ID: Readonly<Record<string, string>> = {
  "rema-1000": "11deC",
  netto: "9ba51",
  lidl: "71c90",
  meny: "267e1m",
  "365discount": "DWZE1w",
};

interface TjekCatalogPayload {
  id: string;
  dealer_id: string;
  label?: string | null;
  run_from: string;
  run_till: string;
  publish?: string | null;
  offer_count?: number;
  [key: string]: unknown;
}

interface TjekOfferPayload {
  id: string;
  heading?: string | null;
  description?: string | null;
  catalog_page?: number | null;
  catalog_id?: string | null;
  dealer_id?: string | null;
  pricing?: {
    price?: number | null;
    pre_price?: number | null;
    currency?: string | null;
  } | null;
  quantity?: {
    unit?: {
      symbol?: string | null;
      si?: {
        symbol?: string | null;
        factor?: number | null;
      } | null;
    } | null;
    size?: {
      from?: number | null;
      to?: number | null;
    } | null;
    pieces?: {
      from?: number | null;
      to?: number | null;
      min?: number | null;
      max?: number | null;
    } | null;
  } | null;
  images?: {
    thumb?: string | null;
    view?: string | null;
    zoom?: string | null;
  } | null;
  run_from: string;
  run_till: string;
  publish?: string | null;
  [key: string]: unknown;
}

function mapRawQuantity(
  quantity: TjekOfferPayload["quantity"],
): ExternalQuantity | null {
  if (!quantity) {
    return null;
  }
  return {
    unitSymbol: quantity.unit?.symbol ?? null,
    siUnitSymbol: quantity.unit?.si?.symbol ?? null,
    siFactor: quantity.unit?.si?.factor ?? null,
    sizeFrom: quantity.size?.from ?? null,
    sizeTo: quantity.size?.to ?? null,
    piecesFrom: quantity.pieces?.from ?? null,
    piecesTo: quantity.pieces?.to ?? null,
    piecesMin: quantity.pieces?.min ?? null,
    piecesMax: quantity.pieces?.max ?? null,
  };
}

export interface TjekDataSourceOptions {
  fetch?: typeof fetch;
  baseUrl?: string;
  userAgent?: string;
  dealerIdByChainId?: Readonly<Record<string, string>>;
}

function normalizeIsoTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid timestamp received from Tjek: ${value}`);
  }
  return date.toISOString();
}

function isNonFoodLabel(label: string): boolean {
  return /\bnon[\s-]?food\b/i.test(label);
}

export class TjekDataSource implements CircularDataSource {
  readonly sourceName = "tjek";
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly userAgent: string;
  private readonly dealerIdByChainId: Readonly<Record<string, string>>;

  constructor(options: TjekDataSourceOptions = {}) {
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.baseUrl = options.baseUrl ?? TJEK_BASE_URL;
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.dealerIdByChainId =
      options.dealerIdByChainId ?? TJEK_DEALER_ID_BY_CHAIN_ID;
  }

  private resolveDealerId(chainIdOrDealerId: string): string {
    return this.dealerIdByChainId[chainIdOrDealerId] ?? chainIdOrDealerId;
  }

  async fetchCirculars(chainExternalIds: string[]): Promise<ExternalCircular[]> {
    const results: ExternalCircular[] = [];

    for (const chainRef of chainExternalIds) {
      const dealerId = this.resolveDealerId(chainRef);
      const url = new URL(`${this.baseUrl}/catalogs`);
      url.searchParams.set("dealer_ids", dealerId);
      url.searchParams.set("r_lat", "55.6761");
      url.searchParams.set("r_lng", "12.5683");
      url.searchParams.set("r_radius", "50000");
      url.searchParams.set("r_locale", "da_DK");
      url.searchParams.set("limit", "100");

      const response = await this.fetchImpl(url.toString(), {
        headers: {
          "User-Agent": this.userAgent,
          Accept: "application/json",
        },
      });

      if (!response.ok) {
        throw new Error(
          `Tjek catalogs request failed for dealer ${dealerId}: HTTP ${response.status}`,
        );
      }

      const catalogs = (await response.json()) as TjekCatalogPayload[];

      for (const catalog of catalogs) {
        const offerCount = catalog.offer_count ?? 0;
        if (offerCount <= 0) {
          continue;
        }

        const validFrom = normalizeIsoTimestamp(catalog.run_from);
        const validTo = normalizeIsoTimestamp(catalog.run_till);
        const durationDays =
          (Date.parse(validTo) - Date.parse(validFrom)) / MS_PER_DAY;

        if (durationDays > MAX_WEEKLY_CIRCULAR_DAYS || durationDays < 0) {
          continue;
        }

        const label = (catalog.label ?? "").trim();
        results.push({
          source: this.sourceName,
          externalId: catalog.id,
          chainExternalId: catalog.dealer_id ?? dealerId,
          label,
          validFrom,
          validTo,
          publishedAt: catalog.publish
            ? normalizeIsoTimestamp(catalog.publish)
            : null,
          isNonFood: isNonFoodLabel(label),
          offerCount,
          rawSnapshot: catalog,
        });
      }
    }

    return results;
  }

  async fetchOffers(circularExternalId: string): Promise<ExternalOffer[]> {
    const offers: ExternalOffer[] = [];
    let offset = 0;

    while (true) {
      const url = new URL(`${this.baseUrl}/offers`);
      url.searchParams.set("catalog_ids", circularExternalId);
      url.searchParams.set("limit", String(OFFERS_PAGE_LIMIT));
      url.searchParams.set("offset", String(offset));
      url.searchParams.set("r_lat", "55.6761");
      url.searchParams.set("r_lng", "12.5683");
      url.searchParams.set("r_radius", "50000");
      url.searchParams.set("r_locale", "da_DK");

      const response = await this.fetchImpl(url.toString(), {
        headers: {
          "User-Agent": this.userAgent,
          Accept: "application/json",
        },
      });

      if (!response.ok) {
        throw new Error(
          `Tjek offers request failed for circular ${circularExternalId} at offset ${offset}: HTTP ${response.status}`,
        );
      }

      const page = (await response.json()) as TjekOfferPayload[];
      if (page.length === 0) {
        break;
      }

      for (const tjekOffer of page) {
        const price = tjekOffer.pricing?.price;
        if (typeof price !== "number" || Number.isNaN(price)) {
          continue;
        }

        offers.push({
          source: this.sourceName,
          externalId: tjekOffer.id,
          circularExternalId: tjekOffer.catalog_id ?? circularExternalId,
          chainExternalId: tjekOffer.dealer_id ?? "",
          title: (tjekOffer.heading ?? "").trim() || "Ukendt tilbud",
          description: tjekOffer.description?.trim()
            ? tjekOffer.description.trim()
            : null,
          totalPrice: price,
          prePrice:
            typeof tjekOffer.pricing?.pre_price === "number"
              ? tjekOffer.pricing.pre_price
              : null,
          currency: tjekOffer.pricing?.currency ?? "DKK",
          imageUrl:
            tjekOffer.images?.view ??
            tjekOffer.images?.thumb ??
            tjekOffer.images?.zoom ??
            null,
          validFrom: normalizeIsoTimestamp(tjekOffer.run_from),
          validTo: normalizeIsoTimestamp(tjekOffer.run_till),
          publishedAt: tjekOffer.publish
            ? normalizeIsoTimestamp(tjekOffer.publish)
            : null,
          circularPage:
            typeof tjekOffer.catalog_page === "number"
              ? tjekOffer.catalog_page
              : null,
          rawQuantity: mapRawQuantity(tjekOffer.quantity),
          rawSnapshot: tjekOffer,
        });
      }

      if (page.length < OFFERS_PAGE_LIMIT) {
        break;
      }

      offset += OFFERS_PAGE_LIMIT;
    }

    return offers;
  }
}
