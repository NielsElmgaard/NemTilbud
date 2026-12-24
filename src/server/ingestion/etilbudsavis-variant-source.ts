import {
  VARIANT_UNITS,
  type OfferVariant,
  type OfferVariantsAnswer,
  type OfferVariantSource,
  type VariantSourceOptions,
  type VariantUnit,
} from "./offer-variant-source.js";

const APP_API_URL = "https://etilbudsavis.tjek.com/";
const API_KEY_ENV = "ETILBUDSAVIS_APP_API_KEY";
/** The API rejects a request with more keys. */
const MAX_KEYS_PER_REQUEST = 50;
const DEFAULT_TIMEOUT_MS = 10_000;
/** Copenhagen, as the Tjek v2 adapter's search circle. */
const LOCATION_HEADER = encodeURIComponent(
  JSON.stringify({ country: "DK", geohash: "u3buv", source: "manual" }),
);

export interface EtilbudsavisVariantSourceOptions {
  apiKey: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

interface BatchResult {
  answers: Map<string, OfferVariantsAnswer>;
  /** Why the request failed; the Offers without an answer are then unknown. */
  failure: string | null;
}

function encodeDataKey(offerId: string): string {
  return Buffer.from(
    JSON.stringify(["offerProducts", { publicId: offerId }]),
    "utf8",
  ).toString("base64");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isVariantUnit(value: unknown): value is VariantUnit {
  return (VARIANT_UNITS as readonly unknown[]).includes(value);
}

function toVariantImageUrl(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  try {
    return new URL(trimmed).protocol === "https:" ? trimmed : null;
  } catch {
    return null;
  }
}

/** Returns null for a catalogue product in an unknown format. */
function toVariant(product: unknown): OfferVariant | null {
  if (!isRecord(product) || typeof product.name !== "string") {
    return null;
  }
  const { name, unitSize, unitSymbol, image } = product;
  const imageUrl = toVariantImageUrl(image);
  return typeof unitSize === "number" && unitSize > 0 && isVariantUnit(unitSymbol)
    ? { name, size: unitSize, unit: unitSymbol, imageUrl }
    : { name, size: null, unit: null, imageUrl };
}

function toAnswer(record: Record<string, unknown>): OfferVariantsAnswer {
  if (record.status !== "success") {
    return { status: "unavailable", cause: "API'et afviste tilbuddets nøgle" };
  }
  const variants = Array.isArray(record.value)
    ? record.value.map(toVariant)
    : [null];
  return variants.every((variant) => variant !== null)
    ? { status: "read", variants }
    : { status: "unavailable", cause: "ukendt svarformat" };
}

/**
 * Reads variants from the eTilbudsavis app's backend (ADR-0012), which shares
 * Offer ids with Tjek v2. It never retries: the next sync is the retry.
 */
export class EtilbudsavisVariantSource implements OfferVariantSource {
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: EtilbudsavisVariantSourceOptions) {
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /** Stops at the first failed request and reports the rest as unavailable. */
  async fetchVariants(
    offerExternalIds: readonly string[],
  ): Promise<ReadonlyMap<string, OfferVariantsAnswer>> {
    const ids = [...new Set(offerExternalIds)];
    const answers = new Map<string, OfferVariantsAnswer>();
    let failure: string | null = null;

    for (
      let start = 0;
      start < ids.length && failure === null;
      start += MAX_KEYS_PER_REQUEST
    ) {
      const batch = ids.slice(start, start + MAX_KEYS_PER_REQUEST);
      const result = await this.fetchBatch(batch);
      failure = result.failure;
      for (const id of batch) {
        const answer = result.answers.get(id);
        if (answer) {
          answers.set(id, answer);
        } else if (failure === null) {
          answers.set(id, {
            status: "unavailable",
            cause: "tilbuddet mangler i svaret",
          });
        }
      }
    }

    if (failure !== null) {
      for (const id of ids) {
        if (!answers.has(id)) {
          answers.set(id, { status: "unavailable", cause: failure });
        }
      }
    }
    return answers;
  }

  private async fetchBatch(offerIds: readonly string[]): Promise<BatchResult> {
    const offerIdByKey = new Map(offerIds.map((id) => [encodeDataKey(id), id]));
    const answers: BatchResult["answers"] = new Map();

    let body: string;
    try {
      const response = await this.fetchImpl(APP_API_URL, {
        method: "POST",
        headers: {
          "x-api-key": this.apiKey,
          "x-location": LOCATION_HEADER,
          "content-type": "application/json",
        },
        body: JSON.stringify({ data: [...offerIdByKey.keys()] }),
        // Also covers reading the body.
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) {
        return { answers, failure: `HTTP ${response.status}` };
      }
      body = await response.text();
    } catch (error) {
      return { answers, failure: this.describeRequestError(error) };
    }

    let failure: string | null = null;
    for (const line of body.split("\n")) {
      if (!line.trim()) {
        continue;
      }
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch {
        failure = "ugyldig NDJSON i svaret";
        continue;
      }
      const offerId =
        isRecord(record) && typeof record.key === "string"
          ? offerIdByKey.get(record.key)
          : undefined;
      if (offerId !== undefined) {
        answers.set(offerId, toAnswer(record as Record<string, unknown>));
      }
    }
    return { answers, failure };
  }

  /** The error in loggable text: `fetch` can quote a header value it rejects. */
  private describeRequestError(error: unknown): string {
    if (!(error instanceof Error)) {
      return "ukendt netværksfejl";
    }
    if (error.name === "TimeoutError") {
      return `timeout efter ${this.timeoutMs} ms`;
    }
    const inner = error.cause instanceof Error ? `: ${error.cause.message}` : "";
    return `${error.message}${inner}`.replaceAll(this.apiKey, "[skjult]");
  }
}

/** The app API adapter when its key is configured, otherwise why there is none. */
export function variantSourceOptionsFromEnv(
  env: Record<string, string | undefined> = process.env,
): VariantSourceOptions {
  const apiKey = env[API_KEY_ENV]?.trim();
  return apiKey
    ? { variantSource: new EtilbudsavisVariantSource({ apiKey }) }
    : { noVariantSourceReason: `${API_KEY_ENV} er ikke sat` };
}
