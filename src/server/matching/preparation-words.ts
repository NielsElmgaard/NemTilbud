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

export function isPreparationWord(word: string): boolean {
  const lower = word.toLowerCase();
  return PREPARATION_WORDS.some((preparation) => lower.endsWith(preparation));
}
