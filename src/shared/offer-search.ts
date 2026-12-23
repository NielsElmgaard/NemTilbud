export interface SearchableProductFields {
  name: string;
  brand?: string | null;
  itemTypeName?: string | null;
}

export interface SearchableOfferFields {
  title: string;
  description?: string | null;
  brand?: string | null;
  categoryName?: string | null;
  /** Chain name for Offer search; omit or pass null for keyword Watches. */
  chainName?: string | null;
  products?: readonly SearchableProductFields[];
}

export type OfferSearchMatchTier =
  | "primary_exact"
  | "primary_prefix"
  | "primary_compound_suffix"
  | "context"
  | "description";

const WORD_PATTERN = /[a-z0-9æøå]+/g;
const MIN_COMPOUND_SUFFIX_LENGTH = 4;
const DANISH_AA_SENTINEL = "\uE000";

/**
 * Normalize text for Danish-aware search: lowercase and fold foreign diacritics
 * (é → e, è → e, à → a, ä → a, ö → o, ü → u) while keeping Danish æ, ø, and å
 * distinct. NFC runs first so decomposed a + ring stays å, and å is shielded
 * across NFD stripping because U+00E5 decomposes while æ and ø do not.
 */
export function normalizeDanishSearchText(value: string): string {
  return value
    .normalize("NFC")
    .toLowerCase()
    .replace(/å/g, DANISH_AA_SENTINEL)
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replaceAll(DANISH_AA_SENTINEL, "å");
}

function extractWords(value: string | null | undefined): string[] {
  if (!value) {
    return [];
  }
  return normalizeDanishSearchText(value).match(WORD_PATTERN) ?? [];
}

/**
 * Tokenize a free-text search query into normalized Danish-aware alphanumeric
 * word tokens (punctuation, hyphens, and slashes act as word boundaries).
 */
export function tokenizeSearchQuery(q?: string | null): string[] {
  return extractWords(q);
}

function matchPrimaryToken(
  token: string,
  words: readonly string[],
): "primary_exact" | "primary_prefix" | "primary_compound_suffix" | null {
  let hasPrefix = false;
  let hasCompoundSuffix = false;
  const allowCompoundSuffix = token.length >= MIN_COMPOUND_SUFFIX_LENGTH;

  for (const word of words) {
    if (word === token) {
      return "primary_exact";
    }
    if (word.startsWith(token)) {
      hasPrefix = true;
    } else if (
      allowCompoundSuffix &&
      word.length > token.length &&
      word.endsWith(token)
    ) {
      hasCompoundSuffix = true;
    }
  }

  if (hasPrefix) {
    return "primary_prefix";
  }
  if (hasCompoundSuffix) {
    return "primary_compound_suffix";
  }
  return null;
}

function matchPrefixToken(token: string, words: readonly string[]): boolean {
  for (const word of words) {
    if (word.startsWith(token)) {
      return true;
    }
  }
  return false;
}

function bestTokenTier(
  token: string,
  primaryWords: readonly string[],
  contextWords: readonly string[],
  descriptionWords: readonly string[],
): OfferSearchMatchTier | null {
  const primaryMatch = matchPrimaryToken(token, primaryWords);
  if (primaryMatch !== null) {
    return primaryMatch;
  }
  if (matchPrefixToken(token, contextWords)) {
    return "context";
  }
  if (matchPrefixToken(token, descriptionWords)) {
    return "description";
  }
  return null;
}

/**
 * Evaluate each candidate (each linked Product paired with Offer-level fields,
 * or Offer-level fields alone when unmatched) against the tokenized query.
 *
 * Returns one `OfferSearchMatchTier[]` (best tier per query token) for each
 * candidate that satisfies every token. Returns `[]` when `tokens` is empty or
 * no candidate matches all tokens.
 */
export function evaluateOfferSearchCandidates(
  offer: SearchableOfferFields,
  tokens: readonly string[],
): OfferSearchMatchTier[][] {
  if (tokens.length === 0) {
    return [];
  }

  const offerPrimaryWords = [
    ...extractWords(offer.title),
    ...extractWords(offer.brand),
  ];
  const contextWords = [
    ...extractWords(offer.categoryName),
    ...extractWords(offer.chainName),
  ];
  const descriptionWords = extractWords(offer.description);

  const candidates: ReadonlyArray<SearchableProductFields | null> =
    offer.products && offer.products.length > 0 ? offer.products : [null];

  const matchingCandidates: OfferSearchMatchTier[][] = [];

  for (const product of candidates) {
    const primaryWords =
      product === null
        ? offerPrimaryWords
        : [
            ...offerPrimaryWords,
            ...extractWords(product.name),
            ...extractWords(product.brand),
            ...extractWords(product.itemTypeName),
          ];

    const tiers: OfferSearchMatchTier[] = [];
    let matchedAll = true;
    for (const token of tokens) {
      const tier = bestTokenTier(
        token,
        primaryWords,
        contextWords,
        descriptionWords,
      );
      if (tier === null) {
        matchedAll = false;
        break;
      }
      tiers.push(tier);
    }

    if (matchedAll) {
      matchingCandidates.push(tiers);
    }
  }

  return matchingCandidates;
}

/**
 * Return true when every token in `tokens` matches an Offer (returns true when
 * `tokens` is empty, matching Offer-list semantics for an empty query).
 */
export function matchesOfferSearchTokens(
  offer: SearchableOfferFields,
  tokens: readonly string[],
): boolean {
  if (tokens.length === 0) {
    return true;
  }
  return evaluateOfferSearchCandidates(offer, tokens).length > 0;
}

/**
 * Return true when a non-empty free-text query matches an Offer (returns false
 * when the query contains no searchable word tokens, matching keyword Watch
 * semantics).
 */
export function matchesSearchQuery(
  offer: SearchableOfferFields,
  query: string | null | undefined,
): boolean {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) {
    return false;
  }
  return evaluateOfferSearchCandidates(offer, tokens).length > 0;
}
