import { classifyItemType } from "./item-types.js";

export interface ExistingProductCandidate {
  id: string;
  name: string;
  normalizedKey: string;
  brand: string | null;
  categoryId: string;
}

export interface CategoryReference {
  id: string;
  name: string;
}

export interface OfferClassificationInput {
  title: string;
  description: string | null;
  isNonFood: boolean;
  chainId: string;
  existingProducts: readonly ExistingProductCandidate[];
  categories: readonly CategoryReference[];
  /**
   * The Category to use when the Offer's own text matches no Category rule:
   * an Alternative Offer's alternative passes the concrete food Category its
   * whole Offer is in (#176). Left out otherwise. See classifyInputCategory.
   */
  inheritedCategoryId?: string;
}

export interface OfferClassificationResult {
  productId: string;
  productName: string;
  normalizedKey: string;
  brand: string | null;
  categoryId: string;
  matchedExistingProduct: boolean;
  /**
   * The Product's Item Type (ADR-0011), or null when it fits none. Left out
   * by a classifier that does not assign Item Types.
   */
  itemTypeId?: string | null;
}

/**
 * Clean seam for Offer -> canonical Product & Category classification (ADR-0001).
 * Downstream Alias Rules (#6) or future cached enrichers can wrap or precede
 * DeterministicOfferClassifier without rewriting ingestion.
 */
export interface OfferClassifier {
  classify(input: OfferClassificationInput): OfferClassificationResult;
}

export const NONFOOD_CATEGORY_ID = "nonfood-og-diverse";
export const FALLBACK_FOOD_CATEGORY_ID = "kolonial-og-konserves";
/** The Category of beer, wine and spirits (Øl, vin & spiritus). */
export const BEER_WINE_SPIRITS_CATEGORY_ID = "oel-vin-og-spiritus";

export function isNonFoodCategory(categoryId: string): boolean {
  return categoryId === NONFOOD_CATEGORY_ID;
}

/** True for a food Category other than the fallback food Category. */
export function isConcreteFoodCategory(categoryId: string): boolean {
  return (
    categoryId !== FALLBACK_FOOD_CATEGORY_ID && !isNonFoodCategory(categoryId)
  );
}

/**
 * Returns true when an existing non-food Product category should be repaired
 * using a grocery Category classified for a food Offer.
 */
export function shouldRepairNonFoodCategory(
  offerIsNonFood: boolean,
  existingCategoryId: string,
  classifiedCategoryId: string,
): boolean {
  return (
    !offerIsNonFood &&
    isNonFoodCategory(existingCategoryId) &&
    !isNonFoodCategory(classifiedCategoryId)
  );
}

/**
 * Returns true when something in the fallback food Category should move to a
 * concrete food Category: a fallback Product to the Category its Offer's text
 * gives, or a fallback Offer to its Product's concrete Category (#78).
 */
export function shouldUpgradeFallbackCategory(
  currentCategoryId: string,
  candidateCategoryId: string,
): boolean {
  return (
    currentCategoryId === FALLBACK_FOOD_CATEGORY_ID &&
    isConcreteFoodCategory(candidateCategoryId)
  );
}

/**
 * Upgrades an existing food Product candidate in place to NONFOOD_CATEGORY_ID.
 * Returns true if the candidate's category changed.
 */
export function promoteProductCandidateToNonFood(
  candidate: ExistingProductCandidate | undefined,
): boolean {
  if (!candidate || isNonFoodCategory(candidate.categoryId)) {
    return false;
  }
  candidate.categoryId = NONFOOD_CATEGORY_ID;
  return true;
}

interface BrandEntry {
  canonical: string;
  aliases: readonly string[];
  excludePatterns?: readonly RegExp[];
  /**
   * Set for a Brand that Circulars list next to Brands we do not know, such
   * as a wine producer. In an Alternative Offer it never shares its item type
   * with the other alternatives, nor its name in an all-capitals title, where
   * nothing marks an unknown Brand (ADR-0010, #165).
   */
  standsAlone?: true;
  /**
   * What the Brand sells, for a Brand whose name alone means the same: when
   * this word is the only item text after the Brand, it is left out of the
   * Product key and name, so "Tuborg øl" is the Product "Tuborg" (#168). It is
   * listed per Brand because another Brand may sell several such items
   * ("Harboe øl" and "Harboe sodavand").
   */
  genericWord?: string;
}

const KNOWN_BRANDS: readonly BrandEntry[] = [
  // Sub-brands / specific lines listed before parent brands (e.g. Arla Kærgården -> Kærgården)
  { canonical: "Kærgården", aliases: ["arla kærgården", "kærgården", "kaergaarden"] },
  { canonical: "Lurpak", aliases: ["arla lurpak", "lurpak"] },
  { canonical: "Karolines Køkken", aliases: ["karolines køkken", "karoline"] },
  { canonical: "Cheasy", aliases: ["arla cheasy", "cheasy"] },
  { canonical: "Castello", aliases: ["arla castello", "castello"] },
  { canonical: "Buko", aliases: ["arla buko", "buko", "bukó"] },
  { canonical: "Arla Unika", aliases: ["arla unika"] },
  { canonical: "Arla", aliases: ["arla øko", "arla"] },
  { canonical: "Bakkedal", aliases: ["bakkedal"] },
  { canonical: "Riberhus", aliases: ["riberhus"] },
  { canonical: "Klovborg", aliases: ["klovborg"] },
  { canonical: "Thise", aliases: ["thise"] },
  { canonical: "Naturli", aliases: ["naturli'", "naturli"] },
  { canonical: "Oatly", aliases: ["oatly"] },
  { canonical: "Actimel", aliases: ["danone actimel", "actimel"] },
  { canonical: "Danone", aliases: ["danone"] },
  { canonical: "Philadelphia", aliases: ["philadelphia"] },
  { canonical: "Président", aliases: ["président", "president"] },
  { canonical: "Galbani", aliases: ["galbani"] },
  { canonical: "Henriettelund", aliases: ["henriettelund"] },
  { canonical: "Danæg", aliases: ["danæg", "danaeg"] },
  { canonical: "Hedegaard", aliases: ["hedegaard"] },
  { canonical: "Tulip", aliases: ["tulip"] },
  { canonical: "Gøl", aliases: ["gøl"] },
  { canonical: "Steff Houlberg", aliases: ["steff houlberg"] },
  { canonical: "Stryhns", aliases: ["stryhn's", "stryhns"] },
  { canonical: "K-Salat", aliases: ["k-salat"] },
  { canonical: "Graasten", aliases: ["graasten"] },
  { canonical: "Den Grønne Slagter", aliases: ["den grønne slagter"] },
  { canonical: "3-Stjernet", aliases: ["3-stjernet"] },
  { canonical: "Rose", aliases: ["rose poultry", "rose kylling"] },
  { canonical: "Danpo", aliases: ["danpo"] },
  { canonical: "Løgismose", aliases: ["løgismose"] },
  { canonical: "Hanegal", aliases: ["hanegal"] },
  { canonical: "Kohberg", aliases: ["kohberg"] },
  { canonical: "Schulstad", aliases: ["schulstad"] },
  { canonical: "Pågen", aliases: ["pågen"] },
  { canonical: "Wasa", aliases: ["wasa"] },
  { canonical: "Valsemøllen", aliases: ["valsemøllen"] },
  { canonical: "Amo", aliases: ["amo"] },
  { canonical: "OTA", aliases: ["ota solgryn", "ota"] },
  { canonical: "Kellogg's", aliases: ["kellogg's", "kelloggs"] },
  { canonical: "Nestlé", aliases: ["nestlé", "nestle"] },
  { canonical: "Axa", aliases: ["axa"] },
  { canonical: "Dr. Oetker", aliases: ["dr. oetker", "dr oetker"] },
  { canonical: "Merrild", aliases: ["merrild"] },
  { canonical: "Gevalia", aliases: ["gevalia"] },
  { canonical: "Lavazza", aliases: ["lavazza"] },
  { canonical: "BKI", aliases: ["bki"] },
  { canonical: "Peter Larsen", aliases: ["peter larsen"] },
  { canonical: "Nescafé", aliases: ["nescafé", "nescafe"] },
  { canonical: "Pickwick", aliases: ["pickwick"] },
  { canonical: "Lipton", aliases: ["lipton"] },
  { canonical: "Twinings", aliases: ["twinings"] },
  { canonical: "Coca-Cola", aliases: ["coca-cola", "coca cola"], genericWord: "sodavand" },
  { canonical: "Pepsi Max", aliases: ["pepsi max"], genericWord: "sodavand" },
  { canonical: "Pepsi", aliases: ["pepsi"] },
  { canonical: "Faxe Kondi", aliases: ["faxe kondi"], genericWord: "sodavand" },
  { canonical: "Fanta", aliases: ["fanta"], genericWord: "sodavand" },
  { canonical: "Sprite", aliases: ["sprite"] },
  { canonical: "Tuborg", aliases: ["tuborg"], genericWord: "øl" },
  { canonical: "Carlsberg", aliases: ["carlsberg"], genericWord: "øl" },
  {
    canonical: "Royal",
    aliases: ["royal export", "royal classic", "royal pilsner", "royal"],
    excludePatterns: [
      /\broyal\s+(?:greenland|canin|copenhagen|dansk|oak|skagenfood)\b/i,
      /\broyal\b.*\b(?:laks|rejer|sild|torsk|fisk)\b/i,
    ],
  },
  { canonical: "Heineken", aliases: ["heineken"] },
  { canonical: "Harboe", aliases: ["harboe"] },
  { canonical: "Rynkeby", aliases: ["rynkeby"] },
  { canonical: "Innocent", aliases: ["innocent"] },
  { canonical: "Sun Lolly", aliases: ["sun lolly"] },
  { canonical: "Monster", aliases: ["monster energy", "monster"] },
  { canonical: "Red Bull", aliases: ["red bull"], genericWord: "energy" },
  { canonical: "Ramlösa", aliases: ["ramlösa", "ramløsa"] },
  { canonical: "Egekilde", aliases: ["egekilde"] },
  { canonical: "Aqua d'Or", aliases: ["aqua d'or", "aqua dor"] },
  { canonical: "Somersby", aliases: ["somersby"] },
  { canonical: "KiMs", aliases: ["kims"] },
  {
    canonical: "Taffel",
    aliases: ["taffel"],
    excludePatterns: [
      /\baalborg\s+taffel\b/i,
      /\btaffel\s+(?:akvavit|aquavit|vand|vin|salt)\b/i,
    ],
  },
  { canonical: "Lay's", aliases: ["lay's", "lays"] },
  { canonical: "Pringles", aliases: ["pringles"] },
  { canonical: "Haribo", aliases: ["haribo"] },
  { canonical: "Toms", aliases: ["toms"] },
  { canonical: "Anthon Berg", aliases: ["anthon berg"] },
  { canonical: "Marabou", aliases: ["marabou"] },
  { canonical: "Ritter Sport", aliases: ["ritter sport"] },
  { canonical: "Kinder", aliases: ["kinder"] },
  { canonical: "Lindt", aliases: ["lindt"] },
  { canonical: "Malaco", aliases: ["malaco"] },
  { canonical: "Carletti", aliases: ["carletti"] },
  { canonical: "Oreo", aliases: ["oreo"] },
  { canonical: "Karen Volf", aliases: ["karen volf"] },
  { canonical: "Barilla", aliases: ["barilla"] },
  { canonical: "De Cecco", aliases: ["de cecco"] },
  { canonical: "Knorr", aliases: ["knorr"] },
  {
    canonical: "Jensens Køkken",
    aliases: ["jensens køkken", "jensen's køkken", "jensens", "jensen's"],
  },
  { canonical: "Heinz", aliases: ["heinz"] },
  { canonical: "Beauvais", aliases: ["beauvais"] },
  { canonical: "Bähncke", aliases: ["bähncke", "bahncke"] },
  { canonical: "Santa Maria", aliases: ["santa maria"] },
  { canonical: "Old El Paso", aliases: ["old el paso"] },
  { canonical: "Mutti", aliases: ["mutti"] },
  { canonical: "Ben's Original", aliases: ["ben's original", "uncle ben's"] },
  { canonical: "Findus", aliases: ["findus"] },
  { canonical: "Grandiosa", aliases: ["grandiosa"] },
  { canonical: "Ben & Jerry's", aliases: ["ben & jerry's", "ben & jerrys"] },
  { canonical: "Magnum", aliases: ["magnum"] },
  { canonical: "Premier Is", aliases: ["premier is"] },
  { canonical: "Frisko", aliases: ["frisko"] },
  { canonical: "Zendium", aliases: ["zendium"] },
  { canonical: "Colgate", aliases: ["colgate"] },
  { canonical: "Oral-B", aliases: ["oral-b"] },
  { canonical: "Neutral", aliases: ["neutral"] },
  { canonical: "Ariel", aliases: ["ariel"] },
  { canonical: "Omo", aliases: ["omo"] },
  { canonical: "Biotex", aliases: ["biotex"] },
  { canonical: "Fairy", aliases: ["fairy"] },
  { canonical: "Finish", aliases: ["finish"] },
  { canonical: "Ajax", aliases: ["ajax"] },
  { canonical: "Lambi", aliases: ["lambi"] },
  { canonical: "Lotus", aliases: ["lotus"] },
  { canonical: "Libero", aliases: ["libero"] },
  { canonical: "Pampers", aliases: ["pampers"] },
  { canonical: "Nivea", aliases: ["nivea"] },
  { canonical: "Dove", aliases: ["dove"] },
  { canonical: "Änglamark", aliases: ["änglamark", "anglamark"] },
  { canonical: "Grøn Balance", aliases: ["grøn balance"] },
  // Chain private labels
  { canonical: "REMA 1000", aliases: ["rema 1000"] },
  { canonical: "Netto", aliases: ["netto"] },
  { canonical: "Lidl", aliases: ["lidl"] },
  { canonical: "MENY", aliases: ["meny"] },
  { canonical: "365discount", aliases: ["365discount", "coop 365"] },
  { canonical: "Coop", aliases: ["coop"] },
  { canonical: "Salling", aliases: ["salling"] },
  { canonical: "Gestus", aliases: ["gestus"] },
  { canonical: "First Price", aliases: ["first price"] },
  { canonical: "X-tra", aliases: ["x-tra", "xtra!", "xtra"] },
  { canonical: "Milbona", aliases: ["milbona"] },
  { canonical: "Chef Select", aliases: ["chef select"] },
  { canonical: "MADVÆRKET", aliases: ["madværket", "madvaerket"] },
  // Mixed-circular nonfood brands
  { canonical: "PARKSIDE", aliases: ["parkside"] },
  { canonical: "SILVERCREST", aliases: ["silvercrest"] },
  { canonical: "CRIVIT", aliases: ["crivit"] },
  { canonical: "LIVARNO HOME", aliases: ["livarno home", "livarno"] },
  { canonical: "LUPILU", aliases: ["lupilu"] },
  // Brands found in several Offers (#165)
  // Chain private labels and house brands
  { canonical: "Irma", aliases: ["irma"] },
  { canonical: "ØGO", aliases: ["øgo"] },
  { canonical: "DELUXE", aliases: ["deluxe"] },
  { canonical: "ESMARA", aliases: ["esmara"] },
  { canonical: "TRONIC", aliases: ["tronic"] },
  { canonical: "ULTIMATE SPEED", aliases: ["ultimate speed"] },
  { canonical: "BELBAKE", aliases: ["belbake"] },
  { canonical: "BUTCHER'S", aliases: ["butcher's"] },
  { canonical: "CRELANDO", aliases: ["crelando"] },
  { canonical: "PÅLÆKKER", aliases: ["pålækker"] },
  { canonical: "Omhu", aliases: ["omhu"] },
  { canonical: "Bistronne", aliases: ["bistronne"] },
  { canonical: "Premieur", aliases: ["premieur"] },
  { canonical: "CIEN", aliases: ["cien"] },
  { canonical: "DENTALUX", aliases: ["dentalux"] },
  { canonical: "FIN CARRÉ", aliases: ["fin carré"] },
  { canonical: "SAVOURY", aliases: ["savoury"] },
  { canonical: "CULINEA", aliases: ["culinea"] },
  { canonical: "ALESTO", aliases: ["alesto"] },
  { canonical: "GELATELLI", aliases: ["gelatelli"] },
  { canonical: "J. D. GROSS", aliases: ["j. d. gross"] },
  { canonical: "MAX'S WORLD", aliases: ["max's world"] },
  { canonical: "MILA'S WORLD", aliases: ["mila's world"] },
  { canonical: "Harvest Best", aliases: ["harvest best"] },
  { canonical: "Navito", aliases: ["navito"] },
  { canonical: "Super Kræs", aliases: ["super kræs"] },
  { canonical: "Salatmesteren", aliases: ["salatmesteren"] },
  // Food
  {
    // The poultry Brand, not a rosé wine or the flower
    canonical: "Rose",
    aliases: ["rose"],
    excludePatterns: [/vin\b/i, /\bglimmer\b/i],
  },
  { canonical: "Aarstiderne", aliases: ["aarstiderne"] },
  { canonical: "Den Gamle Fabrik", aliases: ["den gamle fabrik"] },
  { canonical: "Glyngøre", aliases: ["glyngøre"] },
  { canonical: "Mou", aliases: ["mou"] },
  { canonical: "Royal Greenland", aliases: ["royal greenland"], standsAlone: true },
  { canonical: "Odense", aliases: ["odense"] },
  { canonical: "Spangsberg", aliases: ["spangsberg"] },
  { canonical: "Ama", aliases: ["ama"] },
  { canonical: "Bornholmergrisen", aliases: ["bornholmergrisen"] },
  { canonical: "Gustav", aliases: ["gustav"] },
  {
    // "De 5 Gaarde Julius julebryg" is a beer
    canonical: "Julius",
    aliases: ["julius"],
    excludePatterns: [/\bde 5 gaarde\b/i],
  },
  { canonical: "Højer", aliases: ["højer"] },
  { canonical: "Katjes", aliases: ["katjes"] },
  { canonical: "Matilde", aliases: ["matilde"] },
  { canonical: "Nordthy", aliases: ["nordthy"] },
  { canonical: "Nutella", aliases: ["nutella"] },
  { canonical: "Peka", aliases: ["peka"] },
  { canonical: "Them", aliases: ["them"] },
  { canonical: "Becel", aliases: ["becel"], standsAlone: true },
  { canonical: "Canard Martín", aliases: ["canard martín"] },
  { canonical: "Dan Cake", aliases: ["dan cake"] },
  { canonical: "Dansukker", aliases: ["dansukker"] },
  { canonical: "Dava", aliases: ["dava"] },
  { canonical: "Dolmio", aliases: ["dolmio"] },
  { canonical: "Fazer", aliases: ["fazer"] },
  { canonical: "Frijsenborg", aliases: ["frijsenborg"] },
  { canonical: "Fynbo", aliases: ["fynbo"] },
  { canonical: "Galle & Jessen", aliases: ["galle & jessen"] },
  { canonical: "Himmerland", aliases: ["himmerland"] },
  { canonical: "Häagen-Dazs", aliases: ["häagen-dazs"], genericWord: "is" },
  { canonical: "LU", aliases: ["lu"] },
  { canonical: "Mammen", aliases: ["mammen"] },
  { canonical: "Nørmark", aliases: ["nørmark"] },
  { canonical: "Paradiso", aliases: ["paradiso"] },
  { canonical: "Sæby", aliases: ["sæby"] },
  { canonical: "Søndergaard", aliases: ["søndergaard"] },
  { canonical: "Urtekram", aliases: ["urtekram"] },
  { canonical: "Yoggi", aliases: ["yoggi"] },
  // Drinks without alcohol
  { canonical: "Café Noir", aliases: ["café noir"] },
  { canonical: "L'Or", aliases: ["l'or"] },
  { canonical: "Cocio", aliases: ["cocio"] },
  { canonical: "Cirkel Kaffe", aliases: ["cirkel kaffe", "cirkel"], standsAlone: true },
  { canonical: "Starbucks", aliases: ["starbucks"] },
  { canonical: "Ribena", aliases: ["ribena"] },
  { canonical: "Valsølille", aliases: ["valsølille"] },
  { canonical: "God Morgen", aliases: ["god morgen"] },
  // Beer
  { canonical: "Leffe", aliases: ["leffe"], genericWord: "øl" },
  { canonical: "Grimbergen", aliases: ["grimbergen"], genericWord: "øl" },
  { canonical: "Hoegaarden", aliases: ["hoegaarden"], genericWord: "øl" },
  { canonical: "Jacobsen", aliases: ["jacobsen"], genericWord: "øl" },
  { canonical: "Svaneke", aliases: ["svaneke"] },
  { canonical: "To Øl", aliases: ["to øl"] },
  { canonical: "1664", aliases: ["1664"], standsAlone: true },
  { canonical: "Corona", aliases: ["corona"] },
  // Wine and spirits
  { canonical: "Aalborg", aliases: ["aalborg"], standsAlone: true },
  { canonical: "Linie", aliases: ["linie"], standsAlone: true },
  { canonical: "Gammel Dansk", aliases: ["gammel dansk"], standsAlone: true, genericWord: "bitter" },
  { canonical: "Fernet-Branca", aliases: ["fernet-branca"], standsAlone: true, genericWord: "bitter" },
  { canonical: "Baileys", aliases: ["baileys"], standsAlone: true },
  { canonical: "Malfy", aliases: ["malfy"], standsAlone: true },
  { canonical: "Talisker", aliases: ["talisker"], standsAlone: true },
  { canonical: "De Luze", aliases: ["de luze"], standsAlone: true },
  { canonical: "Faustino", aliases: ["faustino"], standsAlone: true },
  { canonical: "Le Preare", aliases: ["le preare"], standsAlone: true },
  { canonical: "Pasqua", aliases: ["pasqua"], standsAlone: true },
  { canonical: "Olivier & Lafont", aliases: ["olivier & lafont"], standsAlone: true },
  { canonical: "Barão de Vilar", aliases: ["barão de vilar"], standsAlone: true },
  { canonical: "Casalforte", aliases: ["casalforte"], standsAlone: true },
  { canonical: "Collosorbo", aliases: ["collosorbo"], standsAlone: true },
  { canonical: "Frescobaldi", aliases: ["frescobaldi"], standsAlone: true },
  { canonical: "Penfolds", aliases: ["penfolds"], standsAlone: true },
  { canonical: "Cockburn's", aliases: ["cockburn's"], standsAlone: true },
  { canonical: "Guigal", aliases: ["guigal"], standsAlone: true },
  { canonical: "Le Arche", aliases: ["le arche"], standsAlone: true },
  { canonical: "M. Chapoutier", aliases: ["m. chapoutier"], standsAlone: true },
  { canonical: "Røsnæs", aliases: ["røsnæs"], standsAlone: true },
  { canonical: "Vignobles Lacheteau", aliases: ["vignobles lacheteau"], standsAlone: true },
  { canonical: "3 Generazioni", aliases: ["3 generazioni"], standsAlone: true },
  { canonical: "Cà dei Nani", aliases: ["cà dei nani"], standsAlone: true },
  { canonical: "Gran Appasso", aliases: ["gran appasso"], standsAlone: true },
  { canonical: "In Me", aliases: ["in me"], standsAlone: true },
  { canonical: "Le Ragose", aliases: ["le ragose"], standsAlone: true },
  { canonical: "Cesari", aliases: ["cesari"], standsAlone: true },
  { canonical: "Terre di Verona", aliases: ["terre di verona"], standsAlone: true },
  // Household, care and pets
  { canonical: "Vileda", aliases: ["vileda"] },
  { canonical: "Asp-Holmblad", aliases: ["asp-holmblad"] },
  { canonical: "Neophos", aliases: ["neophos"] },
  { canonical: "Vanish", aliases: ["vanish"] },
  { canonical: "Kleenex", aliases: ["kleenex"] },
  { canonical: "Palmolive", aliases: ["palmolive"], standsAlone: true },
  { canonical: "Elvital", aliases: ["elvital"] },
  { canonical: "Sheba", aliases: ["sheba"], standsAlone: true },
  { canonical: "Perfect Fit", aliases: ["perfect fit"], standsAlone: true },
];

interface CategoryRule {
  categoryId: string;
  keywords: readonly string[];
  compoundHeads?: readonly string[];
  /**
   * Names too ambiguous to be keywords: they count only when they are all the
   * text says, so "Royal" is beer and "Royal long sliced" is not (#171).
   */
  wholeTitles?: readonly string[];
}

const CATEGORY_RULES: readonly CategoryRule[] = [
  {
    categoryId: "skrabeaeg-og-aeg",
    keywords: [
      "skrabeæg",
      "frilandsæg",
      "økologiske æg",
      "øko æg",
      "buræg",
      "bakke æg",
      "danæg",
      "henriettelund",
      "hedegaard",
      "æg",
    ],
  },
  {
    categoryId: "smoer-og-blandingsprodukter",
    keywords: [
      "lurpak",
      "kærgården",
      "bakkedal",
      "smørbar",
      "smør",
      "blandingsprodukt",
      "margarine",
      "becel",
      "plantemargarine",
      "steger",
      "bagemargarine",
      "ama",
      "oma",
      "naturli block",
    ],
  },
  {
    categoryId: "ost",
    keywords: [
      "riberhus",
      "klovborg",
      "castello",
      "buko",
      "philadelphia",
      "galbani",
      "mozzarella",
      "parmesan",
      "cheddar",
      "danbo",
      "havarti",
      "brie",
      "camembert",
      "feta",
      "salatost",
      "flødeost",
      "smøreost",
      "revet ost",
      "skæreost",
      "skiveost",
      "ostehaps",
      "hytteost",
      "smelteost",
      "rygeost",
      "gedeost",
      "fåreost",
      "skimmelost",
      "blåskimmelost",
      "burgerost",
      "grillost",
      "port salut",
      "burrata",
      "parmigiano",
      "grana padano",
      "gouda",
      "emmentaler",
      "mozzarellakugler",
      "pizzatopping",
      "roquefort",
      "osteanretning",
      "eventyroste",
      "dessertoste",
      "oste",
      "ost",
      "friskost",
      "manchego",
      "comté",
      "prima donna",
      "fætter kras",
    ],
    compoundHeads: ["ost", "oste"],
  },
  {
    categoryId: "maelk-og-mejeri",
    keywords: [
      "letmælk",
      "minimælk",
      "sødmælk",
      "skummetmælk",
      "kærnemælk",
      "laktosefri mælk",
      "mælk",
      "havredrik",
      "oatly",
      "mandeldrik",
      "sojadrik",
      "drikkeyoghurt",
      "actimel",
      "yoghurt",
      "skyr",
      "skyrdrik",
      "proteindrik",
      "ymer",
      "tykmælk",
      "kefir",
      "a38",
      "creme fraiche",
      "cremefine",
      "piskefløde",
      "madlavningsfløde",
      "fløde",
      "koldskål",
      "kakaomælk",
      "cocio",
      "matilde",
      "risalamande",
      "risengrød",
      "risifrutti",
      "yoggi",
      "minibavarois",
      "milksnack",
      "tiramisu",
      "profiteroles",
      "dessertspecialitet",
      "budding",
      "vaniljebudding",
      "karolines køkken",
      "fraiche",
      "acido",
      "havrekakaodrik",
      "ama madlavning",
      "protein drik",
      "proteinshake",
      "milkshake",
    ],
    wholeTitles: ["naturli", "piskning"],
    compoundHeads: ["mælk", "yoghurt", "fløde", "skyr"],
  },
  {
    categoryId: "broed-og-bagvaerk",
    keywords: [
      "rugbrød",
      "kernebrød",
      "franskbrød",
      "toastbrød",
      "sandwichbrød",
      "surdejsbrød",
      "boller",
      "rundstykker",
      "morgenstykker",
      "sandwichstykke",
      "baguette",
      "surdejsbaguette",
      "ciabatta",
      "pitabrød",
      "tortilla",
      "tortillas",
      "knækbrød",
      "wasa",
      "kohberg",
      "schulstad",
      "pågen",
      "croissant",
      "croissanter",
      "wienerbrød",
      "snurre",
      "snurrer",
      "kanelsnurrer",
      "kardemommesnurrer",
      "kanelsnegl",
      "wienerjulebolle",
      "tarteletter",
      "citronmåne",
      "romkugler",
      "træstammer",
      "mazarintærte",
      "færdig dej",
      "fersk dej",
      "donutjulestjerner",
      "kagemarked",
      "kage",
      "kager",
      "æbleskiver",
      "pebernødder",
      "klejner",
      "brød",
      "grahamsmel",
      "hvedemel",
      "rugmel",
      "speltmel",
      "durummel",
      "fuldkornsmel",
      "sigtemel",
      "majsmel",
      "rismel",
      "mandelmel",
      "kartoffelmel",
      "kokosmel",
      "havremel",
      "boghvedemel",
      "ølandshvedemel",
      "manitobamel",
      "mel",
      "pizzamel",
      "melblanding",
      "brødblanding",
      "kageblanding",
      "pizzabund",
      "pizzabunde",
      "vaniljekranse",
      "spandauer",
      "wienerpekan",
      "pain au chocolat",
      "hvedestykke",
      "luksusstykke",
      "ølandsstykker",
      "roulade",
      "roulader",
      "mazarin",
      "dan cake",
      "sigdal",
    ],
    wholeTitles: ["gluten"],
    compoundHeads: ["brød", "boller", "kage", "kager", "baguette", "snurre", "snurrer", "tarteletter", "hvedemel"],
  },
  {
    categoryId: "frugt-og-groent",
    keywords: [
      "banan",
      "bananer",
      "æble",
      "æbler",
      "pære",
      "pærer",
      "appelsin",
      "appelsiner",
      "klementin",
      "klementiner",
      "clementin",
      "clementiner",
      "mandarin",
      "mandariner",
      "pomelo",
      "citron",
      "citroner",
      "lime",
      "vindruer",
      "druer",
      "granatæble",
      "granatæbler",
      "jordbær",
      "blåbær",
      "hindbær",
      "brombær",
      "solbær",
      "tranebær",
      "bær",
      "dadler",
      "svesker",
      "abrikoser",
      "figner",
      "avocado",
      "avocadoer",
      "mango",
      "ananas",
      "melon",
      "kiwi",
      "kiwier",
      "tomat",
      "tomater",
      "snacktomatmix",
      "græskar",
      "agurk",
      "agurker",
      "peberfrugt",
      "peberfrugter",
      "snackpeber",
      "snackpebre",
      "rød peber",
      "gulerod",
      "gulerødder",
      "kartoffel",
      "kartofler",
      "løg",
      "rødløg",
      "forårsløg",
      "skalotteløg",
      "salatløg",
      "perleløg",
      "hvidløg",
      "porre",
      "porrer",
      "broccoli",
      "blomkål",
      "spidskål",
      "rødkål",
      "hvidkål",
      "grønkål",
      "artiskok",
      "bladselleri",
      "persillerod",
      "rodfrugter",
      "rodfrugt",
      "persille",
      "salat",
      "salater",
      "hjertesalat",
      "icebergsalat",
      "rucola",
      "kålsalat",
      "spidskålssalat",
      "salatbowl",
      "poké bowl",
      "spinat",
      "champignon",
      "champignoner",
      "svampe",
      "squash",
      "aubergine",
      "selleri",
      "ingefær",
      "krydderurt",
      "krydderurter",
      "frugt",
      "grønt",
      "grøntsager",
      "dild",
      "granatæblekerner",
      "pebre",
      "vinterkålsalat",
      "vinterslaw",
    ],
    compoundHeads: [
      "løg",
      "kartofler",
      "kartoffel",
      "tomater",
      "tomat",
      "agurker",
      "agurk",
      "gulerødder",
      "æbler",
      "pærer",
      "druer",
      "banan",
    ],
  },
  {
    categoryId: "koed-og-fjerkrae",
    keywords: [
      "flæskesteg",
      "frilandsgris",
      "stegeflæsk",
      "flæsk",
      "kamsteg",
      "ribbensteg",
      "svinemørbrad",
      "svinekotelet",
      "svinekoteletter",
      "koteletter",
      "nakkekoteletter",
      "kamkoteletter",
      "svinekød",
      "gris",
      "hakket oksekød",
      "hakket kalv",
      "oksekød",
      "oksemørbrad",
      "entrecote",
      "ribeye",
      "rib eye",
      "rib eyes",
      "culotte",
      "kalveculotte",
      "skinkeculotte",
      "cuvette",
      "kalvecuvette",
      "flanksteak",
      "steak",
      "oksesteak",
      "spareribs",
      "kalvespareribs",
      "osso buco",
      "gullasch",
      "tykkam",
      "spidsbryst",
      "grydesteg",
      "tykstegsmedaljoner",
      "kalv",
      "filet a la mørbrad",
      "kebab",
      "pulled pork",
      "nakkefilet",
      "bøf",
      "bøffer",
      "kalvekød",
      "lammekød",
      "kyllingebryst",
      "kyllingebrystfilet",
      "kyllingefilet",
      "kyllingeinderfilet",
      "kyllingelår",
      "kyllingeunderlår",
      "kyllingeoverlår",
      "kyllingemarked",
      "kyllingesteak",
      "kyllingetoppings",
      "kylling",
      "and",
      "berberiand",
      "berberieand",
      "frilandsberberiand",
      "frilandsberberieand",
      "andebryst",
      "andebryststeg",
      "andelår",
      "andesteg",
      "confit de canard",
      "confiteret andelår",
      "confiterede andelår",
      "kalkun",
      "medister",
      "julemedister",
      "frikadelle",
      "frikadeller",
      "kødboller",
      "kødbolle",
      "bacon",
      "baconstrimler",
      "koteletbacon",
      "grevefedt",
      "pølser",
      "pølse",
      "kålpølse",
      "grillpølser",
      "wienerpølser",
      "spaghetti bolognese",
      "kød",
      "mørbrad",
      "landand",
      "frilandsand",
      "pekingand",
      "andebrystfilet",
      "fasan",
      "fasanbryst",
      "inderfilet",
      "lårmix",
      "kyllingelårmix",
      "sirloin",
      "cevapcici",
    ],
    compoundHeads: [
      "pølse",
      "pølser",
      "bøf",
      "bøffer",
      "kotelet",
      "koteletter",
      "mørbrad",
      "steg",
      "kylling",
      "kød",
      "culotte",
      "cuvette",
      "steak",
      "medister",
      "lår",
      "andebryst",
      "bacon",
      "gris",
    ],
  },
  {
    categoryId: "fisk-og-skaldyr",
    keywords: [
      "laks",
      "røget laks",
      "laksefilet",
      "laksefileter",
      "laksestykke",
      "lakseside",
      "lakseportioner",
      "torsk",
      "torskefilet",
      "rødspætte",
      "rødspættefilet",
      "rødspættefileter",
      "kullerloins",
      "mørksejfilet",
      "sild",
      "sildefilet",
      "sildefileter",
      "marinerede sild",
      "makrel",
      "ørred",
      "tun",
      "tunfilet",
      "rejer",
      "royal greenland",
      "krebsehaler",
      "muslinger",
      "kippers",
      "skagensalat",
      "fiskefilet",
      "fiskefileter",
      "fiskefars",
      "fiskefrikadeller",
      "laksefrikadeller",
      "rogn",
      "kaviar",
      "fisk",
      "røget",
      "varmrøget",
      "koldrøget",
      "gravad",
      "luksusrogn",
      "sockeye",
      "skagenfood",
      "long sliced",
    ],
    compoundHeads: [
      "laks",
      "laksefilet",
      "laksefileter",
      "lakseside",
      "laksestykke",
      "sild",
      "torsk",
      "torskefilet",
      "rødspættefilet",
      "rødspættefileter",
      "ørred",
      "rejer",
      "makrel",
      "fisk",
      "fiskefilet",
      "fiskefileter",
      "fiskefrikadeller",
      "laksefrikadeller",
    ],
  },
  {
    categoryId: "paalaeg-og-koel",
    keywords: [
      "leverpostej",
      "postej",
      "stryhn's",
      "stryhns",
      "spegepølse",
      "røget mørbrad",
      // Outweighs the meat named after it, as in "Røget mørbrad af gris".
      "røget mørbrad af",
      "røget grisemørbrad",
      "røget svinemørbrad",
      "3-stjernet",
      "rullepølse",
      "skinke",
      "juleskinke",
      "skinkestrimler",
      "hamburgerryg",
      "roastbeef",
      "kødpølse",
      "salami",
      "vildtsalami",
      "chorizo",
      "fuet",
      "mortadella",
      "salsiccia",
      "pepperoni",
      "charcuteri",
      "antipasti",
      "pålæg",
      "pålægssalat",
      "pålægssalater",
      "pålægsspecialiteter",
      "hytteostsalat",
      "italiensk salat",
      "karrysalat",
      "k-salat",
      "graasten",
      "remoulade",
      "mayonnaise",
      "hummus",
      "pesto",
      "frisk pasta",
      "pappardelle",
      "tagliolini",
      "færdigret",
      "middagsretter",
      "flødekartofler",
      "tapas",
      "pate",
      "paté",
      "sylte",
      "den grønne slagter",
      "smørrebrød",
      "smørrebrødssandwich",
      "sandwich",
      "julefrokost",
      "frokostplatte",
      "frikadelleplatte",
      "roastbeefplatte",
      "stjerneskud",
      "serrano",
      "børnemenu",
      "nytårsmenu",
      "luksusstjerneskud",
      "hverdagssalat",
      "frugtsalat",
      "couscoussalat",
      "pastasalat",
      "pastaret",
      "risret",
      "lasagne",
      "lasagnette",
      "carbonara",
      "udenlandske specialiteter",
    ],
    compoundHeads: ["postej", "sandwich", "smørrebrød", "pålæg", "skinke", "salami", "platte", "sylte"],
  },
  {
    categoryId: "frost",
    keywords: [
      "frost",
      "frossen",
      "frosne",
      "dybfrost",
      "pizza",
      "ristorante",
      "grandiosa",
      "pommes frites",
      "flødeis",
      "iscreme",
      "flødebolle is",
      "pindis",
      "magnum",
      "premier is",
      "frisko",
      "gelatelli",
      "mochi-is",
      "pistacieis",
      "vaniljeis",
      "isbæger",
      "iskasse",
      "ispinde",
      "isvafler",
      "islagkage",
      "chili-cheese-nuggets",
      "mozzarellasticks",
      "gyoza",
      "ben & jerry",
      "sun lolly",
      "daim-tærte",
      "mou",
      "chef de pomme",
      "findus",
      "forårsruller",
    ],
    wholeTitles: ["rema 1000 is"],
  },
  {
    categoryId: "kaffe-og-te",
    keywords: [
      "kaffe",
      "kaffebønner",
      "helbønner",
      "hele bønner",
      "instantkaffe",
      "kaffekapsler",
      "l'or kapsler",
      "starbucks kapsler",
      "espresso",
      "instant",
      "merrild",
      "gevalia",
      "lavazza",
      "bki",
      "peter larsen",
      "nescafé",
      "nescafe",
      "tebreve",
      "grøn te",
      "sort te",
      "urtete",
      "chai latte",
      "te",
      "pukka",
      "pickwick",
      "lipton",
      "twinings",
      "kakao",
      "espressokapsler",
      "black coffee",
      "karat original",
      "irma formalet",
      "original refill",
    ],
    wholeTitles: ["cirkel", "amora"],
  },
  {
    categoryId: "morgenmad",
    keywords: [
      "havregryn",
      "ota solgryn",
      "müsli",
      "musli",
      "mysli",
      "müslibar",
      "myslibar",
      "myslibarer",
      "corny",
      "granola",
      "cornflakes",
      "kellogg",
      "morgenmad",
      "marmelade",
      "syltetøj",
      "honning",
      "nutella",
      "pålægschokolade",
      "galle & jessen",
      "peanutbutter",
      "branflakes",
      "guldkorn",
      "fras",
      "sorthavregryn",
    ],
    compoundHeads: ["honning"],
  },
  {
    categoryId: "pasta-ris-og-korn",
    keywords: [
      "pasta",
      "spaghetti",
      "penne",
      "fusilli",
      "lasagneplader",
      "nudler",
      "barilla",
      "de cecco",
      "jasminris",
      "basmatiris",
      "grødris",
      "ris",
      "bulgur",
      "couscous",
      "quinoa",
      "gryn",
      "linser",
      "kikærter",
    ],
    compoundHeads: ["pasta", "nudler", "spaghetti"],
  },
  {
    categoryId: "oel-vin-og-spiritus",
    keywords: [
      "øl",
      "pilsner",
      "ipa",
      "india pale ale",
      "stout",
      "porter",
      "pale ale",
      "ale",
      "lager",
      "weissbier",
      "hvedeøl",
      "bock",
      "saison",
      "julebryg",
      "påskebryg",
      "specialøl",
      "hvedeøl",
      "juleøl",
      "påskeøl",
      "tuborg",
      "carlsberg",
      "heineken",
      "harboe",
      "corona",
      "to øl",
      "grimbergen",
      "1664",
      "leffe",
      "hoegaarden",
      "jacobsen",
      "skovlyst",
      "bryghus",
      "peroni",
      "tripel",
      "dubbel",
      "trappist",
      "cider",
      "somersby",
      "rødvin",
      "hvidvin",
      "rosévin",
      "rosevin",
      "rosé",
      "rosso",
      "bianco",
      "mousserende",
      "prosecco",
      "champagne",
      "cava",
      "crémant",
      "cremant",
      "spumante",
      "asti",
      "lambrusco",
      "portvin",
      "porto",
      "tawny",
      "ruby reserve",
      "years old port",
      "sherry",
      "madeira",
      "vermouth",
      "gløgg",
      "snaps",
      "akvavit",
      "aquavit",
      "aalborg taffel",
      "gin",
      "vodka",
      "rom",
      "whisky",
      "whiskey",
      "bourbon",
      "scotch",
      "likør",
      "liqueur",
      "vin",
      "zinfandel",
      "zin i boks",
      "chardonnay",
      "primitivo",
      "ripasso",
      "barbera",
      "reserva",
      "gran reserva",
      "crianza",
      "riserva",
      "appassimento",
      "shiraz",
      "syrah",
      "cabernet",
      "cabernet sauvignon",
      "merlot",
      "pinot noir",
      "pinot grigio",
      "pinot gris",
      "sauvignon blanc",
      "riesling",
      "malbec",
      "tempranillo",
      "sangiovese",
      "nebbiolo",
      "grenache",
      "garnacha",
      "gewürztraminer",
      "gewurztraminer",
      "viognier",
      "verdejo",
      "albariño",
      "albarino",
      "moscato",
      "chenin blanc",
      "carmenère",
      "carmenere",
      "pinotage",
      "montepulciano",
      "dolcetto",
      "nero d'avola",
      "grüner veltliner",
      "gruner veltliner",
      "lugana",
      "vacqueyras",
      "rioja",
      "ribera",
      "ribera del duero",
      "chianti",
      "barolo",
      "barbaresco",
      "amarone",
      "valpolicella",
      "brunello",
      "bordeaux",
      "bourgogne",
      "chablis",
      "sancerre",
      "beaujolais",
      "côtes du rhône",
      "cotes du rhone",
      "rhône",
      "châteauneuf-du-pape",
      "chateauneuf-du-pape",
      "chateauneuf du pape",
      "châteauneuf du pape",
      "cuvée",
      "cuvee",
      "spier signature",
      "yellow tail",
      "hans baer",
      "penfolds",
      "wineproxie",
      "alsace",
      "mosel",
      "brut",
      "grand cru",
      "premier cru",
      "fernet",
      "branca",
      "gammel dansk",
      "jägermeister",
      "jagermeister",
      "baileys",
      "smirnoff",
      "smirnoff ice",
      "cognac",
      "armagnac",
      "calvados",
      "grappa",
      "tequila",
      "mezcal",
      "bitter",
      "spiritus",
      "aperol",
      "campari",
      "royal club",
      "cult shaker",
      "royal classic",
      "royal pilsner",
      "royal export",
      "ølmarked",
      "albani",
      "ceres",
      "thisted",
      "anarkist",
      "bavaria",
      "kaiserdom",
      "oranjeboom",
      "delirium tremens",
      "abbey",
      "breezer",
      "bacardi",
      "kahlua",
      "captain morgan",
      "havana club",
      "spätburgunder",
      "demi-sec",
    ],
    wholeTitles: ["royal", "sol", "gb jul"],
    compoundHeads: [
      "porter",
      "stout",
      "pilsner",
      "øl",
      "bryg",
      "gløgg",
      "aquavit",
      "akvavit",
      "snaps",
      "likør",
    ],
  },
  {
    categoryId: "drikkevarer",
    keywords: [
      "sodavand",
      "cola",
      "coca-cola",
      "pepsi",
      "faxe kondi",
      "fanta",
      "sprite",
      "danskvand",
      "kildevand",
      "mineralvand",
      "ramlösa",
      "egekilde",
      "aqua d'or",
      "juice",
      "æblemost",
      "appelsinjuice",
      "rynkeby",
      "san pellegrino",
      "smoothie",
      "smoothies",
      "ribena",
      "capri-sun",
      "fever-tree",
      "shake-it mixer",
      "tonic",
      "blue keld",
      "nornir",
      "state",
      "powerade",
      "x-ray",
      "solevita",
      "vitamindrik",
      "drikkevaremarked",
      "belillo sparkling",
      "saftevand",
      "saft",
      "iste",
      "energidrik",
      "monster",
      "red bull",
      "cult",
      "læskedrik",
      "god morgen",
      "godmorgen",
      "schweppes",
      "lemonade",
      "ice tea",
      "innocent shot",
      "valsølille",
    ],
    wholeTitles: ["starbucks", "fun"],
    compoundHeads: ["smoothie", "juice"],
  },
  {
    categoryId: "slik-og-snacks",
    keywords: [
      "chips",
      "kims",
      "taffel",
      "lay's",
      "pringles",
      "popcorn",
      "nødder",
      "nøddemix",
      "mandler",
      "mandel økologisk",
      "peanuts",
      "cashew",
      "cashewnødder",
      "pistacinødder",
      "macadamianødder",
      "slik",
      "slikpose",
      "juleslik",
      "juleskum",
      "vingummi",
      "lakrids",
      "lakridspiber",
      "chokolade",
      "chokoladebar",
      "chokoladeplade",
      "chokoladestænger",
      "chokoladejulemand",
      "chokoladeknas",
      "chokoladekugler",
      "chokoladelinser",
      "chokobær",
      "nøddebrud",
      "praliner",
      "nødde-nougatcreme",
      "marshmallows",
      "mentos",
      "twix",
      "snickers",
      "dumle",
      "fazer",
      "katjes",
      "cloetta",
      "ferrero",
      "quality street",
      "after eight",
      "twist",
      "pretzels",
      "krokantbar",
      "snebolde",
      "juletræstamme",
      "haribo",
      "malaco",
      "marabou",
      "ritter sport",
      "toms",
      "anthon berg",
      "kinder",
      "lindt",
      "marcipan",
      "nougat",
      "konfekt",
      "kiks",
      "kiksemarked",
      "carletti",
      "cookies",
      "cantuccini",
      "softcakes",
      "macarons",
      "småkager",
      "oreo",
      "tyggegummi",
      "pastiller",
      "snacks",
      "lays",
      "doritos",
      "bugles",
      "daim",
      "mars",
      "maltesers",
      "m&m's",
      "toffifee",
      "werthers",
      "riesen",
      "maoam",
      "kvikk lunsj",
      "nestlé bars",
      "nestle poser",
      "bridgeblanding",
      "center rulle",
      "kex",
      "fudge",
      "trøfler",
      "lakridskonfekt",
      "julevingummi",
      "mandelsplitter",
      "hjerteæske",
      "spangsberg hello lovely",
      "spangsberg new originals",
      "earth control",
      "flæskesvær",
      "go'e stænger",
      "hülten",
      "frugtstænger",
      "proteinbar",
      "bornholmerkiksen",
      "tuc",
      "biscuits",
      "rugbrødssnacks",
    ],
    wholeTitles: ["spangsberg"],
    compoundHeads: ["kiks", "cookies", "chokolade", "nødder", "slik", "lakrids"],
  },
  {
    categoryId: "personlig-pleje",
    keywords: [
      "tandpasta",
      "zendium",
      "colgate",
      "tandbørste",
      "oral-b",
      "aquafresh",
      "parodontax",
      "mundpleje",
      "shampoo",
      "balsam",
      "hårpleje",
      "head & shoulders",
      "taft",
      "bodywash",
      "showergel",
      "shower gel",
      "kropspleje",
      "sæbe",
      "håndsæbe",
      "deodorant",
      "deo",
      "creme",
      "ansigtscreme",
      "lotion",
      "micellar",
      "nivea",
      "dove",
      "sanex",
      "palmolive",
      "barberskraber",
      "bind",
      "hygiejnebind",
      "trusseindlæg",
      "libresse",
      "tena",
      "tampon",
      "vatpinde",
      "lommeletter",
      "kleenex",
      "plaster",
      "salvequick",
      "vitamin",
      "vitaminer",
      "livol",
      "longo vital",
      "kreatinpulver",
      "fitness pharma",
      "always",
      "tampax",
      "hemojern",
      "gerimax",
      "poly swing",
      "creatine",
      "whey milkshake",
      "elektrolyt",
      "børstehoveder",
      "mundskyl",
      "mundskyller",
    ],
    wholeTitles: ["jordan", "respons", "futura"],
  },
  {
    categoryId: "baby-og-smaaboern",
    keywords: [
      "bleer",
      "libero",
      "pampers",
      "vådservietter",
      "babymad",
      "babymos",
      "børnemad",
      "babygrød",
      "børnegrød",
      "modermælkserstatning",
      "sutteflaske",
      "klemmepose",
      "semper",
      "baby",
    ],
  },
  {
    categoryId: "husholdning",
    keywords: [
      "toiletpapir",
      "toiletruller",
      "lambi",
      "lotus",
      "køkkenrulle",
      "vaskemiddel",
      "vaskepulver",
      "skyllemiddel",
      "ariel",
      "omo",
      "biotex",
      "neutral",
      "opvaskemiddel",
      "opvasketabs",
      "maskinopvask",
      "mikrotabs",
      "opvask",
      "finish",
      "fairy",
      "neophos",
      "rengøring",
      "rengøringsmiddel",
      "rengøringsservietter",
      "ajax",
      "klorin",
      "cillit bang",
      "bref",
      "rodalon",
      "vanish",
      "affaldsposer",
      "skraldeposer",
      "fryseposer",
      "bagepapir",
      "aluminiumsfolie",
      "stanniol",
      "sølvpapir",
      "servietter",
      "batteri",
      "batterier",
      "hundemad",
      "hundefoder",
      "hundefuldfoder",
      "hundepate",
      "hundepaté",
      "hundesticks",
      "hundesnacks",
      "hundekiks",
      "hundeposer",
      "kattemad",
      "til kat",
      "til katte",
      "til hund",
      "til hunde",
      // Outweighs the soup it is named after
      "kyllingesuppe til katte",
      "kattefoder",
      "kattepaté",
      "kattepate",
      "kattesnacks",
      "kattetørfoder",
      "killingefoder",
      "tørfoder",
      "vådfoder",
      "kattegrus",
      "husholdningsfilm",
      "stegeposer",
      "støvsugerposer",
      "skuresvampe",
      "universalklude",
      "microfiberklude",
      "mikrofiberklude",
      "frosch",
      "minirisk",
      "a+ vask",
      "a+ limited edition",
      "grøn balance vask",
      "excellent pet",
      "best friend",
      "sheba",
      "perfect fit",
      "dreamies",
      "frolic",
      "chewy chomps",
      "gourmet gold",
      "vitakraft",
    ],
    compoundHeads: ["servietter", "foder"],
  },
  {
    categoryId: "kolonial-og-konserves",
    keywords: [
      "hakkede tomater",
      "tomatpuré",
      "mutti",
      "ketchup",
      "heinz",
      "sennep",
      "beauvais",
      "bähncke",
      "dressing",
      "olivenolie",
      "rapsolie",
      "madolie",
      "eddike",
      "balsamico",
      "glace",
      "krydderimix",
      "sojasauce",
      "sauce",
      "sovs",
      "pastasauce",
      "flæskestegssauce",
      "kokosmælk",
      "bønner",
      "majs",
      "ærter",
      "oliven",
      "rødbeder",
      "herregårdsrødkål",
      "herregårds rødkål",
      "asier",
      "agurkesalat",
      "krydderi",
      "krydderier",
      "santa maria",
      "taco",
      "knorr",
      "bouillon",
      "suppe",
      "sukker",
      "salt",
      "bagepulver",
      "vanilje",
      "gær",
      "rosiner",
      "konserves",
      "dijonsennep",
      "vinaigrette",
      "jævner",
      "sirup",
      "fond",
      "survarer",
      "aspargessnitter",
      "paradiso",
      "grønlangkål",
      "ribsgelé",
      "tyttebær",
      "dessert kirsebær",
      "ajvar",
      "patak",
      "go-tan",
      "tex mex",
      "gløggmix",
      "flormelis",
      "erythritol",
      "natron",
      "krymmel",
      "sprinkles",
      "konditorfarve",
      "oetker aroma",
      "vaniljestang",
      "vaniljestænger",
      "vaniljeekstrakt",
      "palmin",
    ],
    // With another name it can be frozen, which only the description says
    wholeTitles: ["tarteletfyld", "jensens tarteletfyld"],
    compoundHeads: ["sauce", "sovs", "olie", "eddike", "dressing", "suppe", "bouillon"],
  },
  {
    categoryId: "nonfood-og-diverse",
    keywords: [
      "kronelys",
      "stearinlys",
      "fyrfadslys",
      "bloklys",
      "duftlys",
      "gravlys",
      "olielys",
      "stagelys",
      "juletræslys",
      "julelys",
      "laklys",
      "lysestage",
      "lysestager",
      "keramikstage",
      "vase",
      "borddekoration",
      "julepynt",
      "nisser",
      "lyskæde",
      "gavepapir",
      "gavebånd",
      "gavemærker",
      "til- og fra- mærke",
      "kalender",
      "årskalendere",
      "stegepande",
      "stegepander",
      "gryde",
      "gryder",
      "grydesæt",
      "frituregryde",
      "trykkoger",
      "røreskåle",
      "opbevaringsbøtte",
      "opbevaringsbøtter",
      "knivsæt",
      "strømper",
      "sokker",
      "ankelsokker",
      "uldstrømper",
      "jakke",
      "trøje",
      "cardigan",
      "strikkjole",
      "strikbluse",
      "pullover",
      "rullekravebluse",
      "strikhue",
      "benvarmere",
      "jeans",
      "joggers",
      "hårtilbehør",
      "tæppe",
      "tæpper",
      "pude",
      "puder",
      "dyne",
      "dyner",
      "sengetøj",
      "håndklæde",
      "håndklæder",
      "badehåndklæde",
      "viskestykke",
      "viskestykker",
      "karklud",
      "karklude",
      "grydelap",
      "grydelapper",
      "dug",
      "bordløber",
      "dækkeserviet",
      "dækkeservietter",
      "servietringe",
      "forklæde",
      "legetøj",
      "lego",
      "duplo",
      "playmobil",
      "puslespil",
      "brætspil",
      "spil",
      "musikquiz",
      "bamse",
      "dukke",
      "dukker",
      "traktor",
      "parkeringshus",
      "legetøjsbil",
      "børnebog",
      "malebog",
      "aktivitetsbog",
      "aktivitetsboks",
      "skabelonbog",
      "lydbog",
      "bog",
      "tegneplade",
      "farveblyanter",
      "tuscher",
      "spillekort",
      "værktøj",
      "skruetrækker",
      "boremaskine",
      "gaffatape",
      "tape",
      "dyvler",
      "bøjler",
      "rustfanger",
      "blomst",
      "blomster",
      "blomsterløg",
      "buket",
      "tulipaner",
      "roser",
      "glitterrose",
      "orkidé",
      "orkide",
      "hyacint",
      "hyacinter",
      "amaryllis",
      "krysantemum",
      "julekaktus",
      "flamingoblomst",
      "kalanchoe",
      "sukkertopgran",
      "nobilisgran",
      "nordmann",
      "pottestr",
      "potteplante",
      "stueplante",
      "urtepotte",
      "blomsterkrukke",
      "våd- og tørsuger",
      "støvsuger",
      "airfryer",
      "airfyrer",
      "stavblender",
      "riskoger",
      "brødrister",
      "toaster",
      "håndmikser",
      "multikværn",
      "kaffemaskine",
      "espressomaskine",
      "elkedel",
      "vaffeljern",
      "blender",
      "foodprocessor",
      "massagepistol",
      "handsketørrer",
      "skiundertøj",
      "undertøj",
      "nattøj",
      "regntøj",
      "flyverdragt",
      "handsker",
      "vanter",
      "hue",
      "halstørklæde",
      "hjemmesko",
      "sutsko",
      "tøfler",
      "gummistøvler",
      "vinterstøvler",
      "støvler",
      "sandaler",
      "bukser",
      "joggingbukser",
      "leggings",
      "sweatshirt",
      "hoodie",
      "skohylde",
      "saunatæppe",
      "lavalampe",
      "neglelampe",
      "kosmetiksæt",
      "kosmetikspejl",
      "kropsanalysevægt",
      "multistyler",
      "manicure",
      "pedicuresæt",
      "smykkeskrin",
      "wd-40",
      "funko",
      "pokémon",
      "minecraft plys",
      "musikinstrumenter",
      "irma net",
      "hårtørrer",
      "lampe",
      "julestjerne",
      "minijulestjerne",
      "julerose",
      "isterningeform",
      "isterningebakke",
      "kageform",
      "bageform",
      "tærteform",
      "silikoneform",
      "termokande",
      "madkasse",
      "drikkedunk",
      "skærebræt",
      "piskeris",
      "grydeske",
      "ostehøvl",
      "pizzaskærer",
      "vinglas",
      "ølglas",
      "drikkeglas",
      "krus",
      "tallerken",
      "tallerkener",
      "bestik",
      "stegetermometer",
      "køkkenvægt",
      "garn",
      "garnmarked",
      "strikkegarn",
      "bomuldsgarn",
      "uldgarn",
      "akrylgarn",
      "strikkepinde",
      "hæklenål",
      "forlængerledning",
      "stikdåse",
      "lommelygte",
      "cykellygte",
      "cykelhjelm",
      "rygsæk",
      "kuffert",
      "paraply",
      "solbriller",
      "julebuket",
      "hyacintdekoration",
      "pulverslukker",
      "hårbørster",
      "kosmetikpensler",
      "skægtrimmer",
      "blodtryksmåler",
      "multimarkers",
      "kontorartikler",
      "forsendelsestilbehør",
      "opbevaring med låg",
      "lim",
      "limstift",
      "superlim",
      "squishy",
      "sengesæt",
      "sengehimmel",
      "boxershorts",
      "halsedisse",
      "balaclava",
      "varmedunk",
      "massageapparat",
      "massagemadras",
      "fodstøtte",
      "fleeceplaid",
      "fotoalbum",
      "imiteret skind",
      "bilbane",
      "galakseprojektor",
      "basketkurv",
    ],
    wholeTitles: ["billede"],
    compoundHeads: [
      "lampe",
      "form",
      "tæppe",
      "pude",
      "dyne",
      "håndklæde",
      "håndklæder",
      "viskestykke",
      "viskestykker",
      "karklud",
      "karklude",
      "garn",
      "glas",
      "støvler",
      "sko",
      "tøj",
      "strømper",
      "sokker",
      "handsker",
      "jakke",
      "trøje",
      "bukser",
      "legetøj",
      "spil",
      "pande",
      "gryde",
      "kande",
      "kniv",
      "krus",
      "dug",
      "stage",
      "stager",
      "rygsæk",
      "julestjerne",
      "julekaktus",
      "julelys",
      "massageapparat",
      "kalender",
      "bog",
    ],
  },
];

const PROMO_NOISE_WORDS = new Set([
  "tilbud",
  "partivare",
  "spotvare",
  "flere",
  "varianter",
  "ass",
  "assorteret",
  "assorterede",
  "nyhed",
  "kun",
  "ugens",
  "frit",
  "valg",
  "vælg",
  "mellem",
  "pakke",
  "pakker",
  "stk",
  "pk",
  "pr",
  "kr",
  "for",
  "eller",
  "med",
  "uden",
  "fra",
  "til",
  "i",
  "af",
  "og",
  "original",
  "dansk",
  "danske",
  "frisk",
  "friske",
  "ovnklar",
  "ovnklare",
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * æ, ø, å, ö and ä keep the Danish spelling they always had (ae, oe, aa, oe,
 * ae); every other accented Latin letter folds to its base letter, so
 * "Château" and "Chateau" slug alike (#138). The text is composed (NFC) first
 * so a decomposed å is still an å, and the Danish mappings run before NFD,
 * which would split å into a + ring.
 */
export function slugifyDanish(value: string): string {
  return value
    .normalize("NFC")
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ø/g, "oe")
    .replace(/å/g, "aa")
    .replace(/ö/g, "oe")
    .replace(/ä/g, "ae")
    .replace(/ß/g, "ss")
    .replace(/œ/g, "oe")
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeApostrophes(value: string): string {
  return value.replace(/[’‘ʼ´`]/g, "'");
}

function createPackSizePatterns(unitAlternatives: string): readonly RegExp[] {
  return [
    new RegExp(
      `\\b\\d{1,3}\\s*[x×]\\s*\\d+(?:[.,]\\d+)?(?:\\s*[-–]\\s*\\d+(?:[.,]\\d+)?)?\\s*(?:${unitAlternatives})\\b`,
      "gi",
    ),
    new RegExp(
      `\\b\\d+(?:[.,]\\d+)?\\s*[-–]\\s*\\d+(?:[.,]\\d+)?\\s*(?:${unitAlternatives})\\b`,
      "gi",
    ),
    new RegExp(
      `\\b(?:½|1\\/2|\\d+(?:[.,]\\d+)?)\\s*(?:${unitAlternatives})\\b`,
      "gi",
    ),
    /\b\d{1,3}\s*-\s*pak\b/gi,
  ];
}

const CLEAN_TITLE_PACK_PATTERNS = createPackSizePatterns(
  "kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml|stk\\.?|pcs",
);
const SCORING_PACK_PATTERNS = createPackSizePatterns(
  "kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml|stk\\.?|pcs|pak",
);

function stripPackSizes(text: string, patterns: readonly RegExp[]): string {
  let result = text;
  for (const pattern of patterns) {
    result = result.replace(pattern, " ");
  }
  return result;
}

/** A multi-buy price such as "2 for 30 kr.", with its trailing dot. */
const MULTI_BUY_PRICE_PATTERN =
  /\b\d{1,2}\s+for\s+\d+(?:[.,]\d{1,2})?\s*(?:kr\.|kr\b|,–|,-)?/gi;

/** A title without its pack sizes and multi-buy prices ("1,5 l", "2 for 30 kr."). */
export function stripTitlePackSizes(rawTitle: string): string {
  const withoutPackSizes = stripPackSizes(
    normalizeApostrophes(rawTitle),
    CLEAN_TITLE_PACK_PATTERNS,
  );
  return withoutPackSizes
    .replace(MULTI_BUY_PRICE_PATTERN, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanTitleText(rawTitle: string): string {
  let text = normalizeApostrophes(rawTitle).trim();
  // Remove multipacks and pack sizes ("24 x 33 cl", "380-600 g", "250 g", "1,5 l", "10 stk.", "6-pak", "½ kg")
  text = stripPackSizes(text, CLEAN_TITLE_PACK_PATTERNS);
  text = text.replace(/\b\d{1,2}\s+for\s+\d+(?:[.,]\d{1,2})?\s*(?:kr\.?|,–|,-)?\b/gi, " ");
  text = text.replace(/\[\s*(?:\d{1,2}|[a-z])\s*\]/gi, " ");
  text = text.replace(/[()[\],;:!?/\\]+/g, " ");
  return text.replace(/\s+/g, " ").trim();
}

export function extractBrand(title: string): { brand: string | null; remainder: string } {
  const lowerTitle = normalizeApostrophes(title.toLowerCase());
  for (const entry of KNOWN_BRANDS) {
    if (entry.excludePatterns?.some((pattern) => pattern.test(lowerTitle))) {
      continue;
    }
    for (const alias of entry.aliases) {
      const re = new RegExp(`(^|[\\s-])${escapeRegExp(alias)}(?=$|[\\s.,;:-])`, "i");
      const match = re.exec(lowerTitle);
      if (match) {
        const startIdx = match.index + (match[1]?.length ?? 0);
        const endIdx = startIdx + alias.length;
        const remainder = `${title.slice(0, startIdx)} ${title.slice(endIdx)}`
          .replace(/\s+/g, " ")
          .trim();
        return { brand: entry.canonical, remainder };
      }
    }
  }
  return { brand: null, remainder: title };
}

/** Whether a known Brand keeps to its own alternative; see {@link BrandEntry}. */
export function standsAlone(brand: string): boolean {
  return KNOWN_BRANDS.some(
    (entry) => entry.canonical === brand && entry.standsAlone === true,
  );
}

/** Whether `itemTokens` is only the Brand's generic word; see {@link BrandEntry}. */
function isOnlyGenericWord(
  brand: string,
  itemTokens: readonly string[],
): boolean {
  return (
    itemTokens.length === 1 &&
    KNOWN_BRANDS.some(
      (entry) => entry.canonical === brand && entry.genericWord === itemTokens[0],
    )
  );
}

export function tokenizeNormalized(text: string): string[] {
  const preserveFreshForPasta = /\bfrisk\s+pasta\b/i.test(text);
  // Every letter stays in its word, so "Château" reaches slugifyDanish whole
  // rather than as "ch" and "teau" (#138).
  return normalizeApostrophes(text.normalize("NFC"))
    .toLowerCase()
    .replace(/'/g, "")
    .replace(/[^\p{L}\p{N}\s-]+/gu, " ")
    .split(/[\s-]+/)
    .map((tok) => tok.trim())
    .filter((tok) => {
      if (!tok) {
        return false;
      }
      if (preserveFreshForPasta && tok === "frisk") {
        return true;
      }
      return !PROMO_NOISE_WORDS.has(tok);
    });
}

function toDisplayCase(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) {
    return trimmed;
  }
  // If mostly uppercase (e.g. "LURPAK SMØR"), normalize casing gently
  const letters = trimmed.replace(/[^a-zA-ZæøåÆØÅ]/g, "");
  const upperLetters = trimmed.replace(/[^A-ZÆØÅ]/g, "");
  const isAllCaps = letters.length >= 3 && upperLetters.length / letters.length > 0.7;
  if (!isAllCaps) {
    return trimmed;
  }
  return trimmed
    .toLowerCase()
    .replace(/(^|\s)([a-zæøå])/g, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

function buildCanonicalName(brand: string | null, remainder: string, fallbackTitle: string): string {
  const cleanRem = toDisplayCase(remainder);
  if (brand && cleanRem) {
    return `${brand} ${cleanRem}`;
  }
  if (brand) {
    return brand;
  }
  return toDisplayCase(cleanRem || fallbackTitle) || "Ukendt produkt";
}

function buildWordBoundaryPattern(keyword: string): RegExp {
  return new RegExp(
    `(^|[^a-zæøåéöäß0-9])${escapeRegExp(keyword)}(?=$|[^a-zæøåéöäß0-9])`,
    "i",
  );
}

const CLAUSE_PREPOSITIONS = new Set([
  "med",
  "i",
  "af",
  "til",
  "på",
  "uden",
  "fra",
  "over",
  "under",
]);

/** Whether `word` starts a clause after the main one ("lår i marinade"). */
export function isClausePreposition(word: string): boolean {
  return CLAUSE_PREPOSITIONS.has(word.toLowerCase());
}

const TRAILING_DESCRIPTOR_WORDS = new Set([
  "økologisk",
  "øko",
  "alkoholfri",
  "laktosefri",
  "glutenfri",
  "sukkerfri",
  "vegansk",
  "original",
  "klassisk",
  "dansk",
  "danske",
  "frisk",
  "friske",
  "ekstra",
  "mild",
  "stærk",
  "mørk",
  "lys",
  "hel",
  "hele",
  "hakket",
  "skåret",
  "revet",
  "assorteret",
  "assorterede",
  "ass",
  "varianter",
  "flere",
]);

interface CompiledCategoryRule {
  categoryId: string;
  singleWordKeywords: Set<string>;
  phrasePatterns: Array<{ keyword: string; pattern: RegExp }>;
  compoundHeads: string[];
  wholeTitles: ReadonlySet<string>;
}

/** A keyword {@link extractWordTokens} can return; "lay's" and "albariño" are not. */
const SINGLE_WORD_KEYWORD = /^[a-zæøåéöäß0-9]+$/;

const COMPILED_CATEGORY_RULES: readonly CompiledCategoryRule[] = CATEGORY_RULES.map(
  (rule) => {
    const singleWordKeywords = new Set<string>();
    const phrasePatterns: Array<{ keyword: string; pattern: RegExp }> = [];
    for (const kw of rule.keywords) {
      if (SINGLE_WORD_KEYWORD.test(kw)) {
        singleWordKeywords.add(kw);
      } else {
        phrasePatterns.push({ keyword: kw, pattern: buildWordBoundaryPattern(kw) });
      }
    }
    const compoundHeads = [...(rule.compoundHeads ?? [])].sort(
      (a, b) => b.length - a.length,
    );
    return {
      categoryId: rule.categoryId,
      singleWordKeywords,
      phrasePatterns,
      compoundHeads,
      wholeTitles: new Set(rule.wholeTitles),
    };
  },
);

const STRICT_NONFOOD_BRAND_PATTERNS = [
  "parkside",
  "silvercrest",
  "crivit",
  "livarno home",
  "livarno",
  "crelando",
  "esmara",
  "sanitas",
  "sensiplast",
  "tronic",
  "vileda",
  "russell hobbs",
  "easymaxx",
  "vitalmaxx",
  "rokitta",
  "ultimate speed",
].map(buildWordBoundaryPattern);

const LUPILU_BRAND_PATTERN = buildWordBoundaryPattern("lupilu");

function matchesAnyPattern(
  patterns: readonly RegExp[],
  lowerText: string,
): boolean {
  return patterns.some((pattern) => pattern.test(lowerText));
}

function stripPackSizesForScoring(lowerText: string): string {
  return stripPackSizes(lowerText, SCORING_PACK_PATTERNS);
}

function extractWordTokens(text: string): string[] {
  return text.match(/[a-zæøåéöäß0-9]+/g) ?? [];
}

function extractClauseTokens(text: string): string[] {
  return text.match(/[a-zæøåéöäß0-9]+(?:-[a-zæøåéöäß0-9]+)*/g) ?? [];
}

interface AnalyzedScoringText {
  lowerText: string;
  mainClauseText: string;
  mainWords: string[];
  postWords: string[];
  headWord: string | null;
  /** The joined hyphenated compound that ends in the head word, if any. */
  headCompound: string | null;
}

function analyzeScoringText(lowerText: string): AnalyzedScoringText {
  const cleaned = stripPackSizesForScoring(lowerText);
  const clauseTokens = extractClauseTokens(cleaned);
  const prepIndex = clauseTokens.findIndex((tok) => CLAUSE_PREPOSITIONS.has(tok));
  const mainClauseTokens = prepIndex >= 0 ? clauseTokens.slice(0, prepIndex) : clauseTokens;
  const postClauseTokens = prepIndex >= 0 ? clauseTokens.slice(prepIndex + 1) : [];
  const mainWords = mainClauseTokens.flatMap(extractWordTokens);
  const postWords = postClauseTokens.flatMap(extractWordTokens);
  const mainCompounds = mainClauseTokens.flatMap(joinHyphenatedCompound);
  const postCompounds = postClauseTokens.flatMap(joinHyphenatedCompound);

  let mainClauseText = lowerText;
  if (prepIndex >= 0) {
    const prepWord = clauseTokens[prepIndex]!;
    const prepMatch = buildWordBoundaryPattern(prepWord).exec(lowerText);
    if (prepMatch) {
      mainClauseText = lowerText.slice(0, prepMatch.index + (prepMatch[1]?.length ?? 0)).trim();
    }
  }

  let headWord: string | null = null;
  for (let i = mainWords.length - 1; i >= 0; i -= 1) {
    const tok = mainWords[i]!;
    if (!/^\d+$/.test(tok) && !TRAILING_DESCRIPTOR_WORDS.has(tok)) {
      headWord = tok;
      break;
    }
  }
  if (headWord === null) {
    for (let i = mainWords.length - 1; i >= 0; i -= 1) {
      const tok = mainWords[i]!;
      if (!/^\d+$/.test(tok)) {
        headWord = tok;
        break;
      }
    }
  }

  const headToken = [...mainClauseTokens]
    .reverse()
    .find((tok) => headWord !== null && tok.split("-").at(-1) === headWord);
  const headCompound = headToken ? joinHyphenatedCompound(headToken)[0] ?? null : null;

  return {
    lowerText,
    mainClauseText,
    mainWords: [...mainWords, ...mainCompounds],
    postWords: [...postWords, ...postCompounds],
    headWord,
    headCompound,
  };
}

/**
 * A hyphenated compound ("kyllinge-brystfilet") written as one word
 * ("kyllingebrystfilet"), so it can hit the compound's keyword. Only letter
 * parts are joined, so ranges like "4-7" stay apart.
 */
function joinHyphenatedCompound(clauseToken: string): string[] {
  const parts = clauseToken.split("-");
  if (parts.length < 2 || !parts.every((part) => /^[a-zæøåéöäß]+$/.test(part))) {
    return [];
  }
  return [parts.join("")];
}

const NON_OST_SUFFIXES = [
  "frost",
  "kompost",
  "frokost",
  "kost",
  "post",
  "rost",
  "host",
  "most",
];

function isCompoundHeadMatch(word: string, head: string): boolean {
  if (word.length < head.length + 2 || !word.endsWith(head)) {
    return false;
  }
  if (head === "ost") {
    return !NON_OST_SUFFIXES.some((suffix) => word.endsWith(suffix));
  }
  if (head === "løg") {
    return word !== "blomsterløg";
  }
  if (head === "kartofler" || head === "kartoffel") {
    return !word.endsWith("flødekartofler");
  }
  return true;
}

function scoreWordAgainstRule(
  word: string,
  rule: CompiledCategoryRule,
  inMainClause: boolean,
  isHeadWord: boolean,
): number {
  if (rule.singleWordKeywords.has(word)) {
    if (!inMainClause) {
      return 10 + Math.min(word.length, 10);
    }
    return 25 + Math.min(word.length, 15) + (isHeadWord ? 15 : 0);
  }

  for (const head of rule.compoundHeads) {
    if (isCompoundHeadMatch(word, head)) {
      if (!inMainClause) {
        return 6 + Math.min(head.length, 8);
      }
      return 14 + Math.min(head.length, 12) + (isHeadWord ? 15 : 0);
    }
  }

  return 0;
}

function scoreCategoryRule(
  rule: CompiledCategoryRule,
  analyzed: AnalyzedScoringText,
): number {
  let score = 0;

  const wholeText = extractWordTokens(analyzed.lowerText).join(" ");
  if (rule.wholeTitles.has(wholeText)) {
    score += 40 + Math.min(wholeText.length, 15);
  }

  for (const { keyword, pattern } of rule.phrasePatterns) {
    if (pattern.test(analyzed.mainClauseText)) {
      const phraseLastWord = extractWordTokens(keyword).at(-1);
      const hitsHead = phraseLastWord !== undefined && phraseLastWord === analyzed.headWord;
      score += 25 + Math.min(keyword.length, 15) + (hitsHead ? 15 : 0);
    } else if (pattern.test(analyzed.lowerText)) {
      score += 10 + Math.min(keyword.length, 10);
    }
  }

  const matchedWords = new Set<string>();
  for (const word of analyzed.mainWords) {
    if (matchedWords.has(word)) {
      continue;
    }
    const wordScore = scoreWordAgainstRule(
      word,
      rule,
      true,
      word === analyzed.headWord || word === analyzed.headCompound,
    );
    if (wordScore > 0) {
      matchedWords.add(word);
      score += wordScore;
    }
  }

  for (const word of analyzed.postWords) {
    if (matchedWords.has(word)) {
      continue;
    }
    const wordScore = scoreWordAgainstRule(word, rule, false, false);
    if (wordScore > 0) {
      matchedWords.add(word);
      score += wordScore;
    }
  }

  return score;
}

function classifyCategoryFromText(
  lowerText: string,
  validCategoryIds: ReadonlySet<string>,
  nonFoodCategory: string,
): string | null {
  if (!lowerText) {
    return null;
  }

  if (matchesAnyPattern(STRICT_NONFOOD_BRAND_PATTERNS, lowerText)) {
    return nonFoodCategory;
  }

  // Strip "Nemt & Grønt" brand prefix so "Grønt" does not misclassify glazes/dressings/spices as produce
  const scoringText = lowerText.replace(/\bnemt\s*&\s*grønt\b/g, " ").trim();
  const analyzed = analyzeScoringText(scoringText || lowerText);
  let bestGroceryCategory: string | null = null;
  let bestGroceryScore = 0;
  let nonFoodScore = 0;

  for (const rule of COMPILED_CATEGORY_RULES) {
    if (!validCategoryIds.has(rule.categoryId)) {
      continue;
    }
    const score = scoreCategoryRule(rule, analyzed);
    if (rule.categoryId === "nonfood-og-diverse") {
      nonFoodScore = score;
      continue;
    }
    if (score > bestGroceryScore) {
      bestGroceryScore = score;
      bestGroceryCategory = rule.categoryId;
    }
  }

  if (nonFoodScore > bestGroceryScore && nonFoodScore > 0) {
    return nonFoodCategory;
  }

  if (bestGroceryCategory !== null) {
    return bestGroceryCategory;
  }

  if (matchesAnyPattern([LUPILU_BRAND_PATTERN], lowerText)) {
    return nonFoodCategory;
  }

  return null;
}

function fallbackFoodCategory(validCategoryIds: ReadonlySet<string>): string {
  return validCategoryIds.has(FALLBACK_FOOD_CATEGORY_ID)
    ? FALLBACK_FOOD_CATEGORY_ID
    : [...validCategoryIds][0] ?? FALLBACK_FOOD_CATEGORY_ID;
}

function nonFoodCategoryOrFallback(validCategoryIds: ReadonlySet<string>): string {
  return validCategoryIds.has(NONFOOD_CATEGORY_ID)
    ? NONFOOD_CATEGORY_ID
    : fallbackFoodCategory(validCategoryIds);
}

/**
 * How Circulars describe a wine whose title is only its name: the country and
 * a bottle or box size ("Italien. 75 cl. Literpris 73,33.") (#171).
 */
const WINE_COUNTRY_PATTERN =
  /(?:^|[^a-zæøå])(?:frankrig|italien|spanien|portugal|tyskland|østrig|chile|argentina|australien|new zealand|sydafrika|usa|californien)(?![a-zæøå])/;
const WINE_VOLUME_PATTERN = /(?:^|[^\d.,])(?:75\s*cl|(?:2,25|3)\s*liter)(?![a-zæøå])/;

/**
 * Returns the Category an Offer's own title/description text places it in, or
 * null when nothing matches (the classifier would fall back to the fallback
 * food Category).
 */
export function classifyCategoryFromOfferText(
  title: string,
  description: string | null,
  validCategoryIds: ReadonlySet<string>,
): string | null {
  const nonFoodCategory = nonFoodCategoryOrFallback(validCategoryIds);
  const fromTitle = classifyCategoryFromText(
    normalizeApostrophes(title).toLowerCase().trim(),
    validCategoryIds,
    nonFoodCategory,
  );
  if (fromTitle !== null) {
    return fromTitle;
  }

  if (description) {
    const lowerDesc = normalizeApostrophes(description).toLowerCase().trim();
    const fromDescription = classifyCategoryFromText(
      lowerDesc,
      validCategoryIds,
      nonFoodCategory,
    );
    if (fromDescription !== null) {
      return fromDescription;
    }
    if (
      validCategoryIds.has(BEER_WINE_SPIRITS_CATEGORY_ID) &&
      (/\b\d+(?:[.,]\d+)?\s*%\s*alc\b/i.test(lowerDesc) ||
        (WINE_COUNTRY_PATTERN.test(lowerDesc) &&
          WINE_VOLUME_PATTERN.test(lowerDesc)))
    ) {
      return BEER_WINE_SPIRITS_CATEGORY_ID;
    }
  }

  return null;
}

/**
 * The Category an Offer's text classifies it into, before any Product is
 * matched: the Category its Product key is computed in (#92).
 */
export function classifyOfferCategory(
  title: string,
  description: string | null,
  isNonFood: boolean,
  validCategoryIds: ReadonlySet<string>,
): string {
  if (isNonFood) {
    return nonFoodCategoryOrFallback(validCategoryIds);
  }
  return (
    classifyCategoryFromOfferText(title, description, validCategoryIds) ??
    fallbackFoodCategory(validCategoryIds)
  );
}

/**
 * The Category a classification input is classified into, before any Product
 * is matched: the one its text gives (see {@link classifyOfferCategory}), or
 * its inherited Category when the text matches no Category rule (#176). Beer,
 * wine and spirits is also inherited when a rule gives the fallback food
 * Category (#137).
 */
export function classifyInputCategory(
  input: Pick<
    OfferClassificationInput,
    "title" | "description" | "isNonFood" | "categories" | "inheritedCategoryId"
  >,
): string {
  const validCategoryIds = new Set(input.categories.map((c) => c.id));
  if (input.isNonFood) {
    return nonFoodCategoryOrFallback(validCategoryIds);
  }
  const fromText = classifyCategoryFromOfferText(
    input.title,
    input.description,
    validCategoryIds,
  );
  const inherited = input.inheritedCategoryId;
  if (
    inherited !== undefined &&
    validCategoryIds.has(inherited) &&
    (fromText === null ||
      (fromText === FALLBACK_FOOD_CATEGORY_ID &&
        inherited === BEER_WINE_SPIRITS_CATEGORY_ID))
  ) {
    return inherited;
  }
  return fromText ?? fallbackFoodCategory(validCategoryIds);
}

/** Computes Jaccard token similarity between two normalized token arrays. */
export function jaccardSimilarity(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) {
    return 0;
  }
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) {
      intersection += 1;
    }
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export interface ComputedOfferKey {
  cleanedTitle: string;
  brand: string | null;
  remainder: string;
  normalizedKey: string;
}

const ELLIPTICAL_COMPOUND_HEADS: readonly string[] = Array.from(
  new Set([
    ...CATEGORY_RULES.flatMap((rule) => rule.compoundHeads ?? []),
    "marmelade",
    "syltetøj",
    "juice",
    "most",
    "saft",
    "sodavand",
    "vand",
    "vin",
    "øl",
    "kaffe",
    "te",
    "kakao",
    "chokolade",
    "smør",
    "grød",
    "gryn",
    "mel",
    "kål",
    "salat",
    "chips",
    "nødder",
    "kiks",
    "skinke",
    "filet",
    "bryst",
    "lår",
    "frikadeller",
    "deller",
    "bær",
    "sæbe",
    "creme",
    "shampoo",
    "papir",
    "poser",
    "ruller",
    "lys",
    "suger",
    "krydderi",
    "peber",
    "salt",
    "sukker",
    "sennep",
    "ketchup",
    "mayonnaise",
    "remoulade",
    "pesto",
  ]),
).sort((a, b) => b.length - a.length);

export function expandEllipticalCompounds(text: string): string {
  const pattern =
    /([a-zæøåéöäß0-9]+)-\s+(eller|og)\s+([a-zæøåéöäß0-9]+)/gi;
  let result = text;
  // Repeat so multi-part phrases like "A- eller B- eller C-sauce" resolve cleanly
  for (let pass = 0; pass < 3; pass += 1) {
    let changed = false;
    result = result.replace(
      pattern,
      (fullMatch, left: string, conj: string, right: string) => {
        const lowerLeft = left.toLowerCase();
        const lowerRight = right.toLowerCase();
        const matchedHead = ELLIPTICAL_COMPOUND_HEADS.find(
          (head) =>
            lowerRight.length >= head.length + 2 &&
            lowerRight.endsWith(head) &&
            !lowerLeft.endsWith(head),
        );
        if (!matchedHead) {
          return fullMatch;
        }
        changed = true;
        return `${left}${matchedHead} ${conj} ${right}`;
      },
    );
    if (!changed) {
      break;
    }
  }
  return result;
}

function hasAlternativeConjunction(remainder: string, rawTitle: string): boolean {
  return (
    /\beller\b/i.test(remainder) ||
    /[a-zæøåéöäß]\s*\/\s*[a-zæøåéöäß]/i.test(rawTitle)
  );
}

function stripRedundantOriginClauses(text: string): string {
  return text.replace(
    /\b(flæskesteg|kamsteg|ribbensteg|nakkefilet)\s+af\s+(?:dansk\s+)?(?:gris|svin)\b/gi,
    "$1",
  );
}

const NUMBERED_ITEM_PATTERN = /\[\s*\d+\s*\]\s*(\p{L}[^:\r\n[]*)/gu;

/**
 * The text that identifies an Offer for keying, naming and title-scoped Alias
 * Rules. A Multi-item Offer (see GLOSSARY.md) is identified by its title
 * followed by its numbered items as an "eller" composite, sorted so the same
 * items in any order give the same text; any other Offer by its title alone.
 * A repeated slash prefix is first read once (see collapseRepeatedSlashPrefix).
 */
export function offerIdentityText(
  title: string,
  description: string | null,
): string {
  const identityTitle = collapseRepeatedSlashPrefix(title);
  const items = multiItemNames(identityTitle, description);
  return items.length > 0
    ? `${identityTitle} ${items.join(" eller ")}`
    : identityTitle;
}

/**
 * A Circular title whose part before a slash also opens the part after it
 * names that text once, not two alternatives: `ESMARA/ ESMARA MEN Hjemmesko`
 * is `ESMARA MEN Hjemmesko` (#89).
 */
function collapseRepeatedSlashPrefix(title: string): string {
  return title.replace(/^\s*([^/]+?)\s*\/\s*(?=\1(?![\p{L}\p{N}]))/iu, "");
}

/** A Multi-item Offer (see GLOSSARY.md): a Brand-only title with numbered items. */
export function isMultiItemOffer(
  title: string,
  description: string | null,
): boolean {
  return multiItemNames(title, description).length > 0;
}

/** Numbered item names of a Multi-item Offer, or none for any other Offer. */
function multiItemNames(title: string, description: string | null): string[] {
  if (!description || hasLowercaseLetter(title)) {
    return [];
  }
  return Array.from(
    description.matchAll(NUMBERED_ITEM_PATTERN),
    (match) => (match[1] ?? "").trim(),
  )
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, "da"));
}

/** A Circular title with no lowercase letter names only a Brand. */
function hasLowercaseLetter(title: string): boolean {
  return /\p{Ll}/u.test(title);
}

/**
 * Splits a normalized key into its tokens. One-character tokens such as the
 * `4` and `7` of `4-7%` or the `c` of `Vitamin C` are kept: they tell Products
 * apart (#85).
 */
export function splitNormalizedKey(normalizedKey: string): string[] {
  return normalizedKey.split("-").filter((t) => t.length > 0);
}

/**
 * The Category whose Products leave a vintage out of their key and name: a
 * year on a wine, beer or spirit does not make a different Product (#92).
 */

/**
 * A vintage: a standalone four-digit year from 1950 to 2099, not part of a
 * larger number or followed by a unit. An earlier year, such as the founding
 * year of `Carlsberg 1883`, is not a vintage.
 */
const VINTAGE_PATTERN =
  /(?<![\p{L}\p{N}]|\d[.,])(?:19[5-9]\d|20\d\d)(?![\p{L}\p{N}]|[.,]\d|\s*(?:%|ml|cl|dl|l|g|kg|stk)(?![\p{L}\p{N}]))/giu;

/**
 * Two vintages of a wine are one Product (see GLOSSARY.md), so an Offer in
 * the Category of beer, wine and spirits is keyed and named without its
 * vintage. The Offer's own
 * title keeps it.
 */
function stripVintages(text: string, categoryId: string): string {
  if (categoryId !== BEER_WINE_SPIRITS_CATEGORY_ID) {
    return text;
  }
  return text.replace(VINTAGE_PATTERN, " ").replace(/\s+/g, " ").trim();
}

/**
 * The drink Circulars title only "Shaker". It is named in full so that it is
 * not the same Product as a non-food shaker (#177).
 */
const DRINK_SHAKER_NAME = "Cult Shaker";

/** Whether an Offer's only item text is "Shaker", in beer, wine and spirits. */
function isDrinkShaker(
  brand: string | null,
  itemTokens: readonly string[],
  categoryId: string,
): boolean {
  return (
    categoryId === BEER_WINE_SPIRITS_CATEGORY_ID &&
    brand === null &&
    itemTokens.length === 1 &&
    itemTokens[0] === "shaker"
  );
}

/**
 * The Product key of an Offer. `categoryId` is the Category the Offer's text
 * classifies it into (see {@link classifyOfferCategory}); in the Category of
 * beer, wine and spirits a vintage is left out (#92). A Brand's generic word
 * is left out of the key and `remainder` when it is the only item text (#168).
 * A drink titled only "Shaker" is keyed and named as Cult Shaker (#177).
 */
export function computeOfferNormalizedKey(
  title: string,
  description: string | null,
  categoryId: string,
): ComputedOfferKey {
  const keyText = offerIdentityText(title, description);
  const cleanedTitle = stripVintages(cleanTitleText(keyText), categoryId);
  const { brand, remainder: fullRemainder } = extractBrand(cleanedTitle);
  const expandedRemainder = stripRedundantOriginClauses(
    expandEllipticalCompounds(fullRemainder),
  );
  const allItemTokens = tokenizeNormalized(expandedRemainder);
  if (isDrinkShaker(brand, allItemTokens, categoryId)) {
    return {
      cleanedTitle: DRINK_SHAKER_NAME,
      brand,
      remainder: DRINK_SHAKER_NAME,
      normalizedKey: slugifyDanish(DRINK_SHAKER_NAME),
    };
  }
  const onlyGenericWord =
    brand !== null && isOnlyGenericWord(brand, allItemTokens);
  const remainder = onlyGenericWord ? "" : fullRemainder;
  const itemTokens = onlyGenericWord ? [] : allItemTokens;
  const sluggedItemTokens = itemTokens.map(slugifyDanish).filter(Boolean);
  if (hasAlternativeConjunction(remainder, keyText)) {
    sluggedItemTokens.sort();
  }

  const keyTokens = brand
    ? [slugifyDanish(brand), ...sluggedItemTokens].filter(Boolean)
    : sluggedItemTokens;

  const normalizedKey =
    keyTokens.length > 0
      ? keyTokens.join("-")
      : slugifyDanish(cleanedTitle || keyText) || "ukendt-produkt";

  return { cleanedTitle, brand, remainder, normalizedKey };
}

const PRODUCT_TYPE_DISCRIMINATOR_GROUPS: readonly (readonly string[])[] = [
  ["postej"],
  ["leverpostej"],
  ["instant"],
  ["frysetoerret"],
  ["boenner"],
  ["kaffeboenner"],
  ["kapsler"],
  ["kaffekapsler"],
  ["koffeinfri", "decaf"],
  ["alkoholfri", "alkoholfrie"],
  ["laktosefri", "laktosefrie"],
  ["glutenfri", "glutenfrie"],
  ["sukkerfri", "sukkerfrie"],
  ["vegansk", "veganske", "vegan"],
  ["oekologisk", "oekologiske", "oeko"],
  // Each meat is its own group, so hakket grisekød and hakket grise- og
  // kalvekød stay different Products (#135).
  ["grisekoed"],
  ["kalvekoed"],
  ["oksekoed"],
  ["kyllingekoed"],
  ["lammekoed"],
  ["kalkunkoed"],
];

function hasDiscriminatorMismatch(
  tokensA: readonly string[],
  tokensB: readonly string[],
): boolean {
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  for (const group of PRODUCT_TYPE_DISCRIMINATOR_GROUPS) {
    const hasA = group.some((token) => setA.has(token));
    const hasB = group.some((token) => setB.has(token));
    if (hasA !== hasB) {
      return true;
    }
  }
  return false;
}

/**
 * Offers whose numbers differ (`75%` vs `60%`, `Faustino 1` vs `Faustino 7`)
 * are different Products, however many other tokens they share (#85).
 */
function hasNumberMismatch(
  tokensA: readonly string[],
  tokensB: readonly string[],
): boolean {
  const numbersA = numberTokens(tokensA);
  const numbersB = numberTokens(tokensB);
  return (
    numbersA.size !== numbersB.size ||
    [...numbersA].some((n) => !numbersB.has(n))
  );
}

function numberTokens(tokens: readonly string[]): Set<string> {
  return new Set(tokens.filter((t) => /^\d+$/.test(t)));
}

function extractNonBrandTokens(
  normalizedKey: string,
  brand: string | null,
): string[] {
  const brandSlug = brand ? slugifyDanish(brand) : "";
  const strippedKey =
    brandSlug && normalizedKey.startsWith(`${brandSlug}-`)
      ? normalizedKey.slice(brandSlug.length + 1)
      : brandSlug && normalizedKey === brandSlug
        ? ""
        : normalizedKey;
  return splitNormalizedKey(strippedKey);
}

function hasCompoundSplitEquivalence(
  tokensA: readonly string[],
  tokensB: readonly string[],
): boolean {
  if (tokensA.length === 0 || tokensB.length === 0) {
    return false;
  }
  if (tokensA.join("") === tokensB.join("")) {
    return true;
  }
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  const onlyA = tokensA.filter((t) => !setB.has(t));
  const onlyB = tokensB.filter((t) => !setA.has(t));
  if (onlyA.length === 0 || onlyB.length === 0 || onlyA.length + onlyB.length > 4) {
    return false;
  }
  const joinedA = onlyA.join("");
  const joinedB = onlyB.join("");
  return (
    joinedA === joinedB ||
    onlyA.slice().reverse().join("") === joinedB
  );
}

/**
 * The Item Type the keywords give a Product (ADR-0011): none for a non-food
 * Product or the Product of a Multi-item Offer.
 */
export function productItemType(
  productName: string,
  categoryId: string,
  fromMultiItemOffer: boolean,
): string | null {
  if (isNonFoodCategory(categoryId) || fromMultiItemOffer) {
    return null;
  }
  return classifyItemType(productName, categoryId);
}

export class DeterministicOfferClassifier implements OfferClassifier {
  classify(input: OfferClassificationInput): OfferClassificationResult {
    const result = this.classifyProduct(input);
    return {
      ...result,
      itemTypeId: productItemType(
        result.productName,
        result.categoryId,
        isMultiItemOffer(input.title, input.description),
      ),
    };
  }

  private classifyProduct(
    input: OfferClassificationInput,
  ): OfferClassificationResult {
    const categoryId = classifyInputCategory(input);

    const { cleanedTitle, brand, remainder, normalizedKey } =
      computeOfferNormalizedKey(input.title, input.description, categoryId);

    // 1. Exact normalizedKey match against existing Products
    const exactMatch = input.existingProducts.find(
      (p) => p.normalizedKey === normalizedKey,
    );
    if (exactMatch) {
      const resolvedCategoryId =
        shouldRepairNonFoodCategory(
          input.isNonFood,
          exactMatch.categoryId,
          categoryId,
        ) ||
        input.isNonFood ||
        isNonFoodCategory(categoryId) ||
        shouldUpgradeFallbackCategory(exactMatch.categoryId, categoryId)
          ? categoryId
          : exactMatch.categoryId;
      return {
        productId: exactMatch.id,
        productName: exactMatch.name,
        normalizedKey: exactMatch.normalizedKey,
        brand: exactMatch.brand,
        categoryId: resolvedCategoryId,
        matchedExistingProduct: true,
      };
    }

    // 2. Deterministic fuzzy token similarity within same Category (and Brand when present)
    let bestFuzzy: { product: ExistingProductCandidate; score: number } | null =
      null;

    for (const candidate of input.existingProducts) {
      const allowNonFoodCrossCategory =
        input.isNonFood && !isNonFoodCategory(candidate.categoryId);
      if (candidate.categoryId !== categoryId && !allowNonFoodCrossCategory) {
        continue;
      }

      const candidateBrand = candidate.brand?.toLowerCase() ?? null;
      const inputBrand = brand?.toLowerCase() ?? null;

      if (inputBrand !== candidateBrand) {
        continue;
      }

      const candidateTokens = extractNonBrandTokens(
        candidate.normalizedKey,
        candidate.brand,
      );
      const inputTokens = extractNonBrandTokens(normalizedKey, brand);

      if (
        hasDiscriminatorMismatch(inputTokens, candidateTokens) ||
        hasNumberMismatch(inputTokens, candidateTokens)
      ) {
        continue;
      }

      if (hasCompoundSplitEquivalence(inputTokens, candidateTokens)) {
        bestFuzzy = { product: candidate, score: 1 };
        break;
      }

      const score = jaccardSimilarity(inputTokens, candidateTokens);
      const threshold = inputBrand ? 0.65 : 0.85;

      if (score >= threshold && (!bestFuzzy || score > bestFuzzy.score)) {
        bestFuzzy = { product: candidate, score };
      }
    }

    if (bestFuzzy) {
      const resolvedCategoryId =
        input.isNonFood || isNonFoodCategory(categoryId)
          ? categoryId
          : bestFuzzy.product.categoryId;
      return {
        productId: bestFuzzy.product.id,
        productName: bestFuzzy.product.name,
        normalizedKey: bestFuzzy.product.normalizedKey,
        brand: bestFuzzy.product.brand,
        categoryId: resolvedCategoryId,
        matchedExistingProduct: true,
      };
    }

    // 3. Create new canonical Product
    const productName = buildCanonicalName(brand, remainder, cleanedTitle || input.title);
    const productId = `prod:${normalizedKey}`;

    return {
      productId,
      productName,
      normalizedKey,
      brand,
      categoryId,
      matchedExistingProduct: false,
    };
  }
}
