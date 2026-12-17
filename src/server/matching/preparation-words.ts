/**
 * Words that say how an item is prepared ("røget", "gravad"), not what it
 * is. A word is a preparation word when it ends with one of these, so
 * "koldrøget" and "hårdkogt" count. Adjectives are not recognised by their
 * ending (-et, -ede, -ad): that would also match nouns such as "filet".
 */
export const PREPARATION_WORDS: readonly string[] = [
  "røget",
  "gravad",
  "marineret",
  "marinerede",
  "udbenet",
  "udbenede",
  "kogt",
  "stegt",
  "grillet",
  "bagt",
  "hakket",
];

/** The listed preparation word a word ends with, if any. */
function preparationWordEnding(word: string): string | undefined {
  const lower = word.toLowerCase();
  return PREPARATION_WORDS.find((preparation) => lower.endsWith(preparation));
}

export function isPreparationWord(word: string): boolean {
  return preparationWordEnding(word) !== undefined;
}

const ELLIPTICAL_BEFORE_ELLER = /(\p{L}+)-\s+eller\s+(\p{L}+)/giu;

/**
 * Expands an elliptical compound whose head is a preparation word, in an
 * "eller" list only: "kold- eller varmrøget" → "koldrøget eller varmrøget".
 * Kept out of Offer keys, so a title's key does not change (#98).
 */
export function expandEllipticalPreparationWords(text: string): string {
  return text.replace(
    ELLIPTICAL_BEFORE_ELLER,
    (phrase, left: string, right: string) => {
      const ending = preparationWordEnding(right);
      const isCompound =
        ending !== undefined &&
        right.length >= ending.length + 2 &&
        !left.toLowerCase().endsWith(ending);
      return isCompound ? `${left}${ending} eller ${right}` : phrase;
    },
  );
}
