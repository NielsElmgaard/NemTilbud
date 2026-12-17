/**
 * The fixed Item Type list with keywords (ADR-0011). It is kept apart from
 * the Category keyword list so that no change here can change a Product key
 * or a Category: the Item Type is assigned from the Product name only.
 *
 * A keyword is a whole word or phrase found in the name's main clause, the
 * text before its first preposition ("Flæskesteg Af Dansk Gris"). A keyword
 * that itself holds a preposition ("brystfilet af kylling") is found in the
 * whole name. A compound head matches a word that ends with it
 * ("lammefjordskartofler"). An exclude, a whole word or phrase anywhere in
 * the name, means the Product is not this Item Type ("kartofler på glas").
 * When several Item Types match, the one whose keyword ends last in the
 * main clause wins, as a Danish head noun comes last. A name that lists
 * alternatives ("kyllingebryst eller -inderfilet") is no one Item Type.
 * A rule with fat bands also needs one of them in the name ("8-12 %",
 * "8-12%", "8 - 12 %"): minced meat with no band gets no Item Type.
 *
 * Each Item Type belongs to one Category (Category › Item Type › Product):
 * the keywords give a Product an Item Type only when the Product's Category
 * is the Item Type's. A pinned name, a whole Product name, gives its Item
 * Type whatever the Product's Category.
 */
export interface ItemTypeRule {
  id: string;
  name: string;
  categoryId: string;
  keywords: readonly string[];
  compoundHeads?: readonly string[];
  excludes?: readonly string[];
  fatBands?: readonly string[];
  pinnedNames?: readonly string[];
}

/** The fat bands minced meat is split by; REMA 1000 sells 15-18 % as 14-18 %. */
const MINCED_MEAT_FAT_BANDS: ReadonlyArray<{
  id: string;
  name: string;
  bands: readonly string[];
}> = [
  { id: "4-7", name: "4-7 %", bands: ["4-7"] },
  { id: "8-12", name: "8-12 %", bands: ["8-12"] },
  { id: "14-18", name: "14-18 %", bands: ["14-18", "15-18"] },
];

function mincedMeatByFatBand(
  id: string,
  name: string,
  keywords: readonly string[],
  excludes?: readonly string[],
): ItemTypeRule[] {
  return MINCED_MEAT_FAT_BANDS.map((band) => ({
    id: `${id}-${band.id}`,
    name: `${name} ${band.name}`,
    categoryId: "koed-og-fjerkrae",
    keywords,
    ...(excludes ? { excludes } : {}),
    fatBands: band.bands,
  }));
}

export const ITEM_TYPE_RULES: readonly ItemTypeRule[] = [
  {
    id: "flaeskesteg",
    name: "Flæskesteg",
    categoryId: "koed-og-fjerkrae",
    keywords: ["flæskesteg"],
  },
  {
    id: "hel-kylling",
    name: "Hel kylling",
    categoryId: "koed-og-fjerkrae",
    keywords: ["hel kylling", "hel dansk kylling", "hele kyllinger"],
  },
  {
    id: "kyllingebrystfilet",
    name: "Kyllingebrystfilet",
    categoryId: "koed-og-fjerkrae",
    keywords: [
      "kyllingebrystfilet",
      "kyllingebrystfileter",
      "kyllinge-brystfilet",
      "kyllingebryst",
      "kyllingefilet",
      "brystfilet af kylling",
      "brystfilet af dansk kylling",
    ],
  },
  ...mincedMeatByFatBand(
    "hakket-grise-og-kalvekoed",
    "Hakket grise- og kalvekød",
    ["grise- og kalvekød", "grisekød og kalvekød", "gris & kalv", "gris og kalv"],
  ),
  ...mincedMeatByFatBand(
    "hakket-grisekoed",
    "Hakket grisekød",
    ["hakket grisekød", "hakket dansk grisekød"],
  ),
  ...mincedMeatByFatBand(
    "hakket-oksekoed",
    "Hakket oksekød",
    ["hakket oksekød", "hakket dansk oksekød"],
    ["med grønt"],
  ),
  {
    id: "hakket-kyllingekoed",
    name: "Hakket kyllingekød",
    categoryId: "koed-og-fjerkrae",
    keywords: ["hakket kylling", "kyllingekød"],
  },
  {
    id: "medister",
    name: "Medister",
    categoryId: "koed-og-fjerkrae",
    keywords: ["medister", "julemedister"],
    excludes: ["røget"],
  },
  {
    id: "gravad-laks",
    name: "Gravad laks",
    categoryId: "fisk-og-skaldyr",
    keywords: ["gravad laks", "gravadlaks", "gravet laks"],
  },
  {
    id: "roeget-laks",
    name: "Røget laks",
    categoryId: "fisk-og-skaldyr",
    keywords: ["røget laks", "koldrøget laks", "halehængt laks"],
  },
  {
    id: "varmroeget-laks",
    name: "Varmrøget laks",
    categoryId: "fisk-og-skaldyr",
    keywords: ["varmrøget laks"],
  },
  {
    id: "laksefilet",
    name: "Laksefilet",
    categoryId: "fisk-og-skaldyr",
    keywords: [
      "laksefilet",
      "laksefileter",
      "laksestykke",
      "laksestykker",
      "lakseportion",
      "lakseportioner",
    ],
  },
  {
    id: "skrabeaeg",
    name: "Skrabeæg",
    categoryId: "skrabeaeg-og-aeg",
    keywords: ["skrabeæg"],
  },
  {
    id: "appelsiner",
    name: "Appelsiner",
    categoryId: "frugt-og-groent",
    keywords: ["appelsiner", "appelsin"],
  },
  {
    id: "clementiner",
    name: "Clementiner",
    categoryId: "frugt-og-groent",
    keywords: ["clementiner", "klementiner", "clementin"],
  },
  {
    id: "aebler",
    name: "Æbler",
    categoryId: "frugt-og-groent",
    keywords: ["æbler"],
  },
  {
    id: "kartofler",
    name: "Kartofler",
    categoryId: "frugt-og-groent",
    keywords: ["kartofler"],
    compoundHeads: ["kartofler"],
    excludes: ["flødekartofler", "glas", "brunede", "brune", "franske"],
  },
  {
    id: "loeg",
    name: "Løg",
    categoryId: "frugt-og-groent",
    keywords: ["løg"],
  },
  {
    id: "roedloeg",
    name: "Rødløg",
    categoryId: "frugt-og-groent",
    keywords: ["rødløg"],
  },
  {
    id: "guleroedder",
    name: "Gulerødder",
    categoryId: "frugt-og-groent",
    keywords: ["gulerødder", "gulerod"],
  },
  {
    id: "roedkaal",
    name: "Rødkål",
    categoryId: "frugt-og-groent",
    keywords: ["rødkål"],
  },
  {
    id: "roedkaal-paa-glas",
    name: "Rødkål på glas",
    categoryId: "kolonial-og-konserves",
    keywords: ["rødkål", "herregårdsrødkål", "herregårds rødkål"],
    // Løgismose and REMA 1000 sell only red cabbage on glass; the chains'
    // fresh red cabbage is unbranded. Their Products sit in Frugt & grønt,
    // so these names are pinned rather than left to the Category check.
    pinnedNames: ["løgismose rødkål", "rema 1000 rødkål"],
  },
];

/** The Item Types as stored in the `item_types` table, in list order. */
export const ITEM_TYPES: ReadonlyArray<{
  id: string;
  name: string;
  categoryId: string;
  sortOrder: number;
}> = ITEM_TYPE_RULES.map((rule, index) => ({
  id: rule.id,
  name: rule.name,
  categoryId: rule.categoryId,
  sortOrder: index + 1,
}));

const WORD_CHAR = "a-zæøåéöäß0-9";
const CLAUSE_PREPOSITIONS = [
  "med",
  "i",
  "af",
  "til",
  "på",
  "uden",
  "fra",
  "over",
  "under",
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function wholeWordPattern(phrase: string): RegExp {
  return new RegExp(
    `(?<![${WORD_CHAR}])${escapeRegExp(phrase)}(?![${WORD_CHAR}])`,
    "g",
  );
}

const PREPOSITION_PATTERN = new RegExp(
  `(?<![${WORD_CHAR}])(?:${CLAUSE_PREPOSITIONS.join("|")})(?![${WORD_CHAR}])`,
);

const ALTERNATIVES_PATTERN = new RegExp(
  `(?<![${WORD_CHAR}])eller(?![${WORD_CHAR}])`,
);

function holdsPreposition(phrase: string): boolean {
  return PREPOSITION_PATTERN.test(phrase);
}

interface CompiledItemTypeRule {
  id: string;
  categoryId: string;
  keywords: Array<{ keyword: string; pattern: RegExp; wholeName: boolean }>;
  compoundHeads: readonly string[];
  excludes: RegExp[];
  fatBands: readonly string[] | null;
}

const COMPILED_ITEM_TYPE_RULES: readonly CompiledItemTypeRule[] =
  ITEM_TYPE_RULES.map((rule) => ({
    id: rule.id,
    categoryId: rule.categoryId,
    keywords: rule.keywords.map((keyword) => ({
      keyword,
      pattern: wholeWordPattern(keyword),
      wholeName: holdsPreposition(keyword),
    })),
    compoundHeads: rule.compoundHeads ?? [],
    excludes: (rule.excludes ?? []).map(wholeWordPattern),
    fatBands: rule.fatBands ?? null,
  }));

const FAT_BAND_PATTERN = /(?<![0-9])(\d{1,2})\s*-\s*(\d{1,2})\s*%/g;

/** The fat bands a name states, as "8-12". */
function fatBandsIn(name: string): string[] {
  return [...name.matchAll(FAT_BAND_PATTERN)].map(
    (match) => `${match[1]}-${match[2]}`,
  );
}

/** The end of the last match of a pattern in text, or -1. */
function lastMatchEnd(pattern: RegExp, text: string): number {
  let end = -1;
  for (const match of text.matchAll(pattern)) {
    end = match.index + match[0].length;
  }
  return end;
}

function compoundHeadEnd(heads: readonly string[], text: string): number {
  let end = -1;
  for (const match of text.matchAll(new RegExp(`[${WORD_CHAR}]+`, "g"))) {
    const word = match[0];
    if (heads.some((head) => word.length >= head.length + 2 && word.endsWith(head))) {
      end = match.index + word.length;
    }
  }
  return end;
}

const PINNED_ITEM_TYPES: ReadonlyMap<string, string> = new Map(
  ITEM_TYPE_RULES.flatMap((rule) =>
    (rule.pinnedNames ?? []).map((pinned) => [pinned, rule.id] as const),
  ),
);

/**
 * The Item Type a Product name gives in the Product's Category, or null when
 * it fits none (ADR-0011).
 */
export function classifyItemType(
  productName: string,
  categoryId: string,
): string | null {
  const name = productName
    .toLowerCase()
    .replace(/[’`´]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  const pinned = PINNED_ITEM_TYPES.get(name);
  if (pinned !== undefined) {
    return pinned;
  }
  if (ALTERNATIVES_PATTERN.test(name)) {
    return null;
  }
  const prepositionAt = name.search(PREPOSITION_PATTERN);
  const mainClause = prepositionAt >= 0 ? name.slice(0, prepositionAt) : name;
  const fatBands = fatBandsIn(name);

  let best: { id: string; end: number; length: number } | null = null;
  for (const rule of COMPILED_ITEM_TYPE_RULES) {
    if (rule.categoryId !== categoryId) {
      continue;
    }
    if (rule.excludes.some((pattern) => name.search(pattern) >= 0)) {
      continue;
    }
    if (
      rule.fatBands !== null &&
      !rule.fatBands.some((band) => fatBands.includes(band))
    ) {
      continue;
    }
    let end = -1;
    let length = 0;
    for (const { keyword, pattern, wholeName } of rule.keywords) {
      const keywordEnd = lastMatchEnd(pattern, wholeName ? name : mainClause);
      if (keywordEnd > end || (keywordEnd === end && keyword.length > length)) {
        end = keywordEnd;
        length = keyword.length;
      }
    }
    const headEnd = compoundHeadEnd(rule.compoundHeads, mainClause);
    if (headEnd > end) {
      end = headEnd;
      length = 0;
    }
    if (end < 0) {
      continue;
    }
    if (
      best === null ||
      end > best.end ||
      (end === best.end && length > best.length)
    ) {
      best = { id: rule.id, end, length };
    }
  }
  return best?.id ?? null;
}
