import {
  BEER_WINE_SPIRITS_CATEGORY_ID,
  classifyInputCategory,
  expandEllipticalCompounds,
  type OfferClassificationInput,
  type OfferClassificationResult,
  type OfferClassifier,
  extractBrand,
  isClausePreposition,
  isMultiItemOffer,
  standsAlone,
  stripTitlePackSizes,
  tokenizeNormalized,
} from "./offer-classifier.js";
import {
  expandEllipticalPreparationWords,
  isPreparationWord,
} from "./preparation-words.js";

const ELLER_SEPARATOR = /\s+eller\s+/i;
/** Captures the separator, so a part can tell a comma from "eller". */
const ALTERNATIVE_SEPARATOR = /(\s*,\s*|\s+eller\s+)/i;
/** "med eller uden" qualifies one item; it does not list alternatives. */
const MED_ELLER_UDEN = /\bmed\s+eller\s+uden\b/gi;
const KEPT_SPACE = "\u0001";
/**
 * First parts of a compound that an alternative starting with a hyphen
 * shares with an alternative before it ("kyllingebryst eller -lår", #130).
 * None is the start of another, so at most one matches a word.
 */
const SHARED_FIRST_PARTS: readonly string[] = [
  "kyllinge",
  "kalkun",
  "svine",
  "gris",
  "okse",
  "kalve",
  "lamme",
  "ande",
  "gåse",
];
/** A word ending in a hyphen right before "," or "eller". */
const HYPHENATED_BEFORE_SEPARATOR = /(\p{L}+)-(?=\s*,|\s+eller\s)/giu;

function hasItemText(text: string): boolean {
  return tokenizeNormalized(text).length > 0;
}

/**
 * The parts a title lists, split on "," and "eller". A part after a comma
 * with no letter in it ("8-12%") belongs to the part before it.
 */
function listedParts(text: string): string[] {
  const pieces = text.split(ALTERNATIVE_SEPARATOR);
  const parts: string[] = [];
  for (let i = 0; i < pieces.length; i += 2) {
    const part = pieces[i]!.replaceAll(KEPT_SPACE, " ").trim();
    const separator = pieces[i - 1];
    if (separator?.trim() === "," && !/\p{L}/u.test(part) && parts.length > 0) {
      parts[parts.length - 1] = `${parts[parts.length - 1]}, ${part}`;
    } else {
      parts.push(part);
    }
  }
  return parts;
}

/** An alternative and the Brand it has, of its own or inherited. */
interface BrandedAlternative {
  text: string;
  brand: string | null;
  isBrandOnly: boolean;
}

/**
 * The titles of the alternatives an Alternative Offer's Circular title lists
 * (ADR-0010, GLOSSARY.md), each to be classified as an Offer with that title
 * would be. A title that lists no alternatives, and the "eller" composite of
 * a Multi-item Offer, give the title alone.
 *
 * The title is split on "," and "eller" once elliptical compounds are
 * expanded; a title with an elliptical compound left unexpanded
 * ("Skinke- eller hamburgerryg", "Laksefilet eller -steg") is not split.
 * An alternative that starts with a hyphen takes a listed first part from
 * an alternative before it, and the text before that compound: "Rose
 * kyllingebrystfilet eller -hele lår" lists "Rose hele kyllingelår" (#130).
 * An alternative that starts with a preposition takes the text before the
 * same preposition in the alternative before it: "Tulip bacon i skiver eller
 * i tern" lists "Tulip bacon i tern" (#159). An alternative without a known
 * Brand inherits the Brand of the alternative before it, unless it
 * starts with a capital letter in a title that is not all capitals: there
 * the capital marks a Brand we do not know. An alternative that is only a
 * known Brand takes the item type of the last alternative, when that has a
 * Brand to tell its item type apart. A Brand that stands alone shares neither
 * its name in an all-capitals title nor its item type (#165).
 *
 * An alternative that is only a preparation word ("Varmrøget") takes the
 * head of a last alternative that starts with preparation words ("gravad
 * laks" → "laks"); an alternative that is only a capitalised preparation
 * word is not taken for an unknown Brand, and a preparation word ending in a
 * hyphen ("Varmrøget-,") loses it (#98).
 */
export function alternativeTitles(
  title: string,
  description: string | null,
): string[] {
  if (isMultiItemOffer(title, description)) {
    return [title];
  }
  const text = expandEllipticalPreparationWords(
    expandEllipticalCompounds(stripTitlePackSizes(title)),
  )
    .replace(HYPHENATED_BEFORE_SEPARATOR, (hyphenated, word: string) =>
      isPreparationWord(word) ? word : hyphenated,
    )
    .replace(MED_ELLER_UDEN, (phrase) => phrase.replace(/\s+/g, KEPT_SPACE));
  if (!ELLER_SEPARATOR.test(text)) {
    return [title];
  }
  const isAllCapitals = !/\p{Ll}/u.test(title);
  const parts = expandSharedPrepositions(
    expandSharedFirstParts(
      listedParts(text).filter(
        (part) => extractBrand(part).brand !== null || hasItemText(part),
      ),
      isAllCapitals,
    ),
  );
  const hasUnexpandedCompound = parts.some(
    (part) => part.startsWith("-") || part.endsWith("-"),
  );
  if (parts.length < 2 || hasUnexpandedCompound) {
    return [title];
  }

  const alternatives: BrandedAlternative[] = [];
  for (const part of parts) {
    const own = extractBrand(part);
    const previousBrand = alternatives.at(-1)?.brand ?? null;
    const marksUnknownBrand =
      !isAllCapitals && /^\p{Lu}/u.test(part) && !isOnePreparationWord(part);
    if (own.brand !== null) {
      alternatives.push({
        text: part,
        brand: own.brand,
        isBrandOnly: !hasItemText(own.remainder),
      });
    } else if (
      previousBrand !== null &&
      !marksUnknownBrand &&
      !(isAllCapitals && standsAlone(previousBrand))
    ) {
      alternatives.push({
        text: `${previousBrand} ${part}`,
        brand: previousBrand,
        isBrandOnly: false,
      });
    } else {
      alternatives.push({ text: part, brand: null, isBrandOnly: false });
    }
  }

  const last = alternatives.at(-1)!;
  const lastItemType =
    last.brand !== null && !last.isBrandOnly && !standsAlone(last.brand)
      ? itemText(last)
      : null;
  const head = sharedHead(last);
  return alternatives.map((alternative, index) => {
    if (index === alternatives.length - 1) {
      return alternative.text;
    }
    if (alternative.isBrandOnly && lastItemType) {
      return `${alternative.text} ${lastItemType}`;
    }
    if (head && isOnePreparationWord(itemText(alternative))) {
      return `${alternative.text} ${head}`;
    }
    return alternative.text;
  });
}

/**
 * Where an alternative shares a listed first part (ADR-0010, #130): the
 * text before the word that starts with it, and the first part.
 */
interface SharedFirstPart {
  leadingText: string;
  firstPart: string;
}

/**
 * The first part the last word in `part` that starts with a listed first
 * part shares, and the text before that word. The word must have more after
 * the first part than a hyphen: "Kyllinge-brystfilet" shares "kyllinge",
 * "Kyllinge-" and "Kalkun" share nothing.
 */
function sharedFirstPart(part: string): SharedFirstPart | null {
  const partWords = words(part);
  for (let index = partWords.length - 1; index >= 0; index -= 1) {
    const word = partWords[index]!.toLowerCase();
    const firstPart = SHARED_FIRST_PARTS.find(
      (candidate) =>
        word.startsWith(candidate) &&
        word.slice(candidate.length).replace(/^-/, "") !== "",
    );
    if (firstPart) {
      return { leadingText: partWords.slice(0, index).join(" "), firstPart };
    }
  }
  return null;
}

/** The shared first part of the nearest of `parts` that has one. */
function nearestSharedFirstPart(
  parts: readonly string[],
): SharedFirstPart | null {
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const shared = sharedFirstPart(parts[index]!);
    if (shared) {
      return shared;
    }
  }
  return null;
}

/**
 * Gives each alternative that starts with a hyphen ("-hele lår") the first
 * part of a compound in the nearest alternative before it that has one, on
 * its last word before a preposition ("-lår i marinade" → "kyllingelår i
 * marinade"), and the text before that compound: "Rose kyllingebrystfilet
 * eller -hele lår" lists "Rose hele kyllingelår" (ADR-0010, #130). An
 * alternative with no such alternative before it keeps its hyphen.
 */
function expandSharedFirstParts(
  parts: readonly string[],
  isAllCapitals: boolean,
): string[] {
  const expanded: string[] = [];
  for (const part of parts) {
    const shared = part.startsWith("-") ? nearestSharedFirstPart(expanded) : null;
    if (!shared) {
      expanded.push(part);
      continue;
    }
    const partWords = words(part.slice(1));
    const prepositionAt = partWords.findIndex(
      (word, index) => index > 0 && isClausePreposition(word),
    );
    const headAt = (prepositionAt > 0 ? prepositionAt : partWords.length) - 1;
    const firstPart = isAllCapitals
      ? shared.firstPart.toUpperCase()
      : shared.firstPart;
    partWords[headAt] = `${firstPart}${partWords[headAt]}`;
    expanded.push(
      [shared.leadingText, ...partWords]
        .filter((text) => text !== "")
        .join(" "),
    );
  }
  return expanded;
}

/**
 * Gives each alternative that starts with a preposition ("i tern") the text
 * before the first such preposition in the alternative directly before it,
 * itself expanded: "Tulip bacon i skiver, i tern eller i strimler" lists
 * "Tulip bacon i tern" and "Tulip bacon i strimler" (ADR-0010, #159). An
 * alternative with no such preposition before it keeps its own text.
 */
function expandSharedPrepositions(parts: readonly string[]): string[] {
  const expanded: string[] = [];
  for (const part of parts) {
    const preposition = words(part)[0]!.toLowerCase();
    const previousWords = words(expanded.at(-1) ?? "");
    const prepositionAt = isClausePreposition(preposition)
      ? previousWords.findIndex(
          (word, index) => index > 0 && word.toLowerCase() === preposition,
        )
      : -1;
    expanded.push(
      prepositionAt > 0
        ? [...previousWords.slice(0, prepositionAt), part].join(" ")
        : part,
    );
  }
  return expanded;
}

/** The text of an alternative after its Brand, if it has one. */
function itemText(alternative: BrandedAlternative): string {
  return alternative.brand === null
    ? alternative.text
    : extractBrand(alternative.text).remainder;
}

function words(text: string): string[] {
  return text.trim().split(/\s+/);
}

function isOnePreparationWord(text: string): boolean {
  const [word, ...rest] = words(text);
  return rest.length === 0 && isPreparationWord(word!);
}

/**
 * The head the last alternative shares with alternatives that are only a
 * preparation word: its text after the leading preparation words
 * ("gravad laks" → "laks"). None when it does not start with one.
 */
function sharedHead(last: BrandedAlternative): string | null {
  const lastWords = words(itemText(last));
  let count = 0;
  while (count < lastWords.length && isPreparationWord(lastWords[count]!)) {
    count += 1;
  }
  return count > 0 && count < lastWords.length
    ? lastWords.slice(count).join(" ")
    : null;
}

/** One alternative of an Offer and the Product it was classified to. */
export interface ClassifiedAlternative {
  title: string;
  /** What it was classified as, its inherited Category included. */
  input: OfferClassificationInput;
  classification: OfferClassificationResult;
}

/**
 * Classifies each of an Offer's alternative titles (see
 * {@link alternativeTitles}) as an Offer with that title would be: same key,
 * Category and fuzzy matching, except that an alternative whose own text gives
 * only the fallback food Category takes the Category of beer, wine and
 * spirits when the whole Offer is in it; no other Category is inherited
 * (#137). A later alternative can match the Product an earlier one creates.
 */
export function classifyAlternatives(
  classifier: OfferClassifier,
  input: OfferClassificationInput,
  titles: readonly string[],
): ClassifiedAlternative[] {
  const existingProducts = [...input.existingProducts];
  const inheritedCategoryId =
    classifyInputCategory(input) === BEER_WINE_SPIRITS_CATEGORY_ID
      ? BEER_WINE_SPIRITS_CATEGORY_ID
      : undefined;
  return titles.map((title) => {
    const alternativeInput = {
      ...input,
      title,
      existingProducts,
      inheritedCategoryId,
    };
    const classification = classifier.classify(alternativeInput);
    if (!existingProducts.some((p) => p.id === classification.productId)) {
      existingProducts.push({
        id: classification.productId,
        name: classification.productName,
        normalizedKey: classification.normalizedKey,
        brand: classification.brand,
        categoryId: classification.categoryId,
      });
    }
    return { title, input: alternativeInput, classification };
  });
}
