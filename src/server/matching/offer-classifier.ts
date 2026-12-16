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
}

export interface OfferClassificationResult {
  productId: string;
  productName: string;
  normalizedKey: string;
  brand: string | null;
  categoryId: string;
  matchedExistingProduct: boolean;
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

export function isNonFoodCategory(categoryId: string): boolean {
  return categoryId === NONFOOD_CATEGORY_ID;
}

/**
 * Returns true when an existing non-food Product category should be repaired
 * using a grocery Category classified from a non-non-food Circular.
 */
export function shouldRepairNonFoodCategory(
  isNonFoodCircular: boolean,
  existingCategoryId: string,
  classifiedCategoryId: string,
): boolean {
  return (
    !isNonFoodCircular &&
    isNonFoodCategory(existingCategoryId) &&
    !isNonFoodCategory(classifiedCategoryId)
  );
}

interface BrandEntry {
  canonical: string;
  aliases: readonly string[];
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
  { canonical: "Stryhns", aliases: ["stryhns"] },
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
  { canonical: "Coca-Cola", aliases: ["coca-cola", "coca cola"] },
  { canonical: "Pepsi Max", aliases: ["pepsi max"] },
  { canonical: "Pepsi", aliases: ["pepsi"] },
  { canonical: "Faxe Kondi", aliases: ["faxe kondi"] },
  { canonical: "Fanta", aliases: ["fanta"] },
  { canonical: "Sprite", aliases: ["sprite"] },
  { canonical: "Tuborg", aliases: ["tuborg"] },
  { canonical: "Carlsberg", aliases: ["carlsberg"] },
  { canonical: "Royal", aliases: ["royal export", "royal classic", "royal pilsner", "royal"] },
  { canonical: "Heineken", aliases: ["heineken"] },
  { canonical: "Harboe", aliases: ["harboe"] },
  { canonical: "Rynkeby", aliases: ["rynkeby"] },
  { canonical: "Innocent", aliases: ["innocent"] },
  { canonical: "Sun Lolly", aliases: ["sun lolly"] },
  { canonical: "Monster", aliases: ["monster energy", "monster"] },
  { canonical: "Red Bull", aliases: ["red bull"] },
  { canonical: "Ramlösa", aliases: ["ramlösa", "ramløsa"] },
  { canonical: "Egekilde", aliases: ["egekilde"] },
  { canonical: "Aqua d'Or", aliases: ["aqua d'or", "aqua dor"] },
  { canonical: "Somersby", aliases: ["somersby"] },
  { canonical: "KiMs", aliases: ["kims"] },
  { canonical: "Taffel", aliases: ["taffel"] },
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
  { canonical: "X-tra", aliases: ["x-tra"] },
  { canonical: "Milbona", aliases: ["milbona"] },
  // Mixed-circular nonfood brands
  { canonical: "PARKSIDE", aliases: ["parkside"] },
  { canonical: "SILVERCREST", aliases: ["silvercrest"] },
  { canonical: "CRIVIT", aliases: ["crivit"] },
  { canonical: "LIVARNO HOME", aliases: ["livarno home", "livarno"] },
  { canonical: "LUPILU", aliases: ["lupilu"] },
];

interface CategoryRule {
  categoryId: string;
  keywords: readonly string[];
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
      "ost",
    ],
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
      "ymer",
      "tykmælk",
      "a38",
      "creme fraiche",
      "piskefløde",
      "madlavningsfløde",
      "fløde",
      "koldskål",
      "kakaomælk",
      "cocio",
      "matilde",
      "risalamande",
      "karolines køkken",
    ],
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
      "baguette",
      "ciabatta",
      "pitabrød",
      "tortilla",
      "knækbrød",
      "wasa",
      "kohberg",
      "schulstad",
      "pågen",
      "croissant",
      "wienerbrød",
      "kage",
      "æbleskiver",
      "pebernødder",
      "klejner",
      "brød",
    ],
  },
  {
    categoryId: "frugt-og-groent",
    keywords: [
      "banan",
      "æble",
      "pære",
      "appelsin",
      "klementin",
      "clementin",
      "mandarin",
      "citron",
      "lime",
      "vindruer",
      "jordbær",
      "blåbær",
      "hindbær",
      "avocado",
      "mango",
      "ananas",
      "melon",
      "kiwi",
      "tomat",
      "agurk",
      "peberfrugt",
      "gulerod",
      "gulerødder",
      "kartof",
      "løg",
      "hvidløg",
      "porre",
      "broccoli",
      "blomkål",
      "spidskål",
      "rødkål",
      "hvidkål",
      "grønkål",
      "salat",
      "spinat",
      "champignon",
      "svampe",
      "squash",
      "aubergine",
      "selleri",
      "ingefær",
      "krydderurt",
      "frugt",
      "grønt",
    ],
  },
  {
    categoryId: "koed-og-fjerkrae",
    keywords: [
      "flæskesteg",
      "kamsteg",
      "ribbensteg",
      "svinemørbrad",
      "svinekotelet",
      "svinekød",
      "gris",
      "hakket oksekød",
      "hakket kalv",
      "oksekød",
      "oksemørbrad",
      "entrecote",
      "ribeye",
      "culotte",
      "bøf",
      "kalvekød",
      "lammekød",
      "kyllingebryst",
      "kyllingefilet",
      "kyllingelår",
      "kylling",
      "andebryst",
      "andesteg",
      "kalkun",
      "medister",
      "frikadelle",
      "bacon",
      "pølser",
      "pølse",
      "kålpølse",
      "grillpølser",
      "wienerpølser",
      "spaghetti bolognese",
      "kød",
    ],
  },
  {
    categoryId: "fisk-og-skaldyr",
    keywords: [
      "laks",
      "røget laks",
      "torsk",
      "rødspætte",
      "sild",
      "marinerede sild",
      "makrel",
      "tun",
      "rejer",
      "krebsehaler",
      "muslinger",
      "fiskefilet",
      "fiskefrikadeller",
      "rogn",
      "kaviar",
      "fisk",
    ],
  },
  {
    categoryId: "paalaeg-og-koel",
    keywords: [
      "leverpostej",
      "postej",
      "stryhns",
      "spegepølse",
      "3-stjernet",
      "rullepølse",
      "skinke",
      "hamburgerryg",
      "roastbeef",
      "kødpølse",
      "pålæg",
      "pålægssalat",
      "k-salat",
      "graasten",
      "remoulade",
      "mayonnaise",
      "hummus",
      "pesto",
      "frisk pasta",
      "færdigret",
      "tapas",
      "pate",
      "paté",
      "sylte",
      "den grønne slagter",
    ],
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
      "pindis",
      "magnum",
      "premier is",
      "frisko",
      "ben & jerry",
      "sun lolly",
      "findus",
      "forårsruller",
    ],
  },
  {
    categoryId: "kaffe-og-te",
    keywords: [
      "kaffe",
      "kaffebønner",
      "kaffekapsler",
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
      "pickwick",
      "lipton",
      "twinings",
      "kakao",
    ],
  },
  {
    categoryId: "morgenmad",
    keywords: [
      "havregryn",
      "ota solgryn",
      "müsli",
      "musli",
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
    ],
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
      "hvedemel",
      "rugmel",
      "mel",
      "gryn",
      "linser",
      "kikærter",
    ],
  },
  {
    categoryId: "oel-vin-og-spiritus",
    keywords: [
      "øl",
      "pilsner",
      "classic",
      "ipa",
      "julebryg",
      "tuborg",
      "carlsberg",
      "heineken",
      "royal",
      "harboe",
      "cider",
      "somersby",
      "rødvin",
      "hvidvin",
      "rosévin",
      "rosevin",
      "mousserende",
      "prosecco",
      "champagne",
      "portvin",
      "gløgg",
      "snaps",
      "akvavit",
      "gin",
      "vodka",
      "rom",
      "whisky",
      "likør",
      "vin",
      "fernet",
      "branca",
      "gammel dansk",
      "jägermeister",
      "jagermeister",
      "baileys",
      "cognac",
      "tequila",
      "bitter",
      "spiritus",
      "aperol",
      "campari",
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
      "smoothie",
      "saftevand",
      "saft",
      "iste",
      "energidrik",
      "monster",
      "red bull",
      "cult",
      "læskedrik",
    ],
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
      "mandler",
      "peanuts",
      "cashew",
      "slik",
      "vingummi",
      "lakrids",
      "haribo",
      "malaco",
      "chokolade",
      "marabou",
      "ritter sport",
      "toms",
      "anthon berg",
      "kinder",
      "lindt",
      "marcipa",
      "nougat",
      "konfekt",
      "kiks",
      "småkager",
      "oreo",
      "tyggegummi",
      "pastiller",
      "snacks",
    ],
  },
  {
    categoryId: "personlig-pleje",
    keywords: [
      "tandpasta",
      "zendium",
      "colgate",
      "tandbørste",
      "oral-b",
      "shampoo",
      "balsam",
      "bodywash",
      "showergel",
      "sæbe",
      "håndsæbe",
      "deodorant",
      "deo",
      "creme",
      "lotion",
      "nivea",
      "dove",
      "barberskraber",
      "bind",
      "tampon",
      "vatpinde",
      "plaster",
      "vitamin",
    ],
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
      "modermælkserstatning",
      "sutteflaske",
      "grød",
      "klemmepose",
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
      "finish",
      "fairy",
      "rengøring",
      "ajax",
      "affaldsposer",
      "fryseposer",
      "bagepapir",
      "stanniol",
      "sølvpapir",
      "servietter",
      "batteri",
      "hundemad",
      "kattemad",
      "kattegrus",
    ],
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
      "sojasauce",
      "kokosmælk",
      "bønner",
      "majs",
      "ærter",
      "oliven",
      "rødbeder",
      "asier",
      "agurkesalat",
      "krydderi",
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
    ],
  },
  {
    categoryId: "nonfood-og-diverse",
    keywords: [
      "kronelys",
      "stearinlys",
      "fyrfadslys",
      "bloklys",
      "julepynt",
      "nisser",
      "lyskæde",
      "stegepande",
      "gryde",
      "knivsæt",
      "strømper",
      "jakke",
      "trøje",
      "tæppe",
      "pude",
      "dyne",
      "sengetøj",
      "håndklæde",
      "legetøj",
      "værktøj",
      "blomster",
      "buket",
      "potteplante",
      "våd- og tørsuger",
      "støvsuger",
      "airfryer",
      "airfyrer",
      "stavblender",
      "riskoger",
      "skiundertøj",
      "handsker",
      "hue",
      "halstørklæde",
      "skohylde",
      "saunatæppe",
      "lavalampe",
      "neglelampe",
      "lampe",
      "julestjerne",
      "julerose",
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
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function slugifyDanish(value: string): string {
  return value
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ø/g, "oe")
    .replace(/å/g, "aa")
    .replace(/é|è|ê/g, "e")
    .replace(/ö/g, "oe")
    .replace(/ä/g, "ae")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function cleanTitleText(rawTitle: string): string {
  let text = rawTitle.trim();
  // Remove multipacks and pack sizes ("24 x 33 cl", "380-600 g", "250 g", "1,5 l", "10 stk.", "6-pak", "½ kg")
  text = text.replace(
    /\b\d{1,3}\s*[x×]\s*\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*(?:kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml|stk\.?|pcs)\b/gi,
    " ",
  );
  text = text.replace(
    /\b\d+(?:[.,]\d+)?\s*[-–]\s*\d+(?:[.,]\d+)?\s*(?:kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml|stk\.?|pcs)\b/gi,
    " ",
  );
  text = text.replace(
    /\b(?:½|1\/2|\d+(?:[.,]\d+)?)\s*(?:kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml|stk\.?|pcs)\b/gi,
    " ",
  );
  text = text.replace(/\b\d{1,3}\s*-\s*pak\b/gi, " ");
  text = text.replace(/\b\d{1,2}\s+for\s+\d+(?:[.,]\d{1,2})?\s*(?:kr\.?|,–|,-)?\b/gi, " ");
  text = text.replace(/[()[\],;:!?/\\]+/g, " ");
  return text.replace(/\s+/g, " ").trim();
}

function extractBrand(title: string): { brand: string | null; remainder: string } {
  const lowerTitle = title.toLowerCase();
  for (const entry of KNOWN_BRANDS) {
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

function tokenizeNormalized(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9æøåéöäß\s-]+/g, " ")
    .split(/[\s-]+/)
    .map((tok) => tok.trim())
    .filter((tok) => tok.length >= 2 && !PROMO_NOISE_WORDS.has(tok));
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
    `(^|[^a-zæøå])${escapeRegExp(keyword)}(?=$|[^a-zæøå])`,
    "i",
  );
}

const STRICT_NONFOOD_BRAND_PATTERNS = [
  "parkside",
  "silvercrest",
  "crivit",
  "livarno home",
  "livarno",
].map(buildWordBoundaryPattern);

const LUPILU_BRAND_PATTERN = buildWordBoundaryPattern("lupilu");

function matchesAnyPattern(
  patterns: readonly RegExp[],
  lowerTitle: string,
  lowerDesc: string,
): boolean {
  return patterns.some(
    (pattern) =>
      pattern.test(lowerTitle) || (lowerDesc.length > 0 && pattern.test(lowerDesc)),
  );
}

function scoreCategoryRule(
  rule: CategoryRule,
  lowerTitle: string,
  lowerDesc: string,
): number {
  let score = 0;
  for (const kw of rule.keywords) {
    const pattern =
      kw.length <= 3
        ? buildWordBoundaryPattern(kw)
        : new RegExp(escapeRegExp(kw), "i");

    if (pattern.test(lowerTitle)) {
      score += 10 + Math.min(kw.length, 10);
    } else if (lowerDesc && pattern.test(lowerDesc)) {
      score += 3 + Math.min(kw.length, 5) * 0.5;
    }
  }
  return score;
}

function classifyCategory(
  title: string,
  description: string | null,
  isNonFood: boolean,
  validCategoryIds: Set<string>,
): string {
  const fallbackFood = validCategoryIds.has("kolonial-og-konserves")
    ? "kolonial-og-konserves"
    : [...validCategoryIds][0] ?? "kolonial-og-konserves";
  const nonFoodCategory = validCategoryIds.has("nonfood-og-diverse")
    ? "nonfood-og-diverse"
    : fallbackFood;

  if (isNonFood) {
    return nonFoodCategory;
  }

  const lowerTitle = title.toLowerCase();
  const lowerDesc = (description ?? "").toLowerCase();

  if (matchesAnyPattern(STRICT_NONFOOD_BRAND_PATTERNS, lowerTitle, lowerDesc)) {
    return nonFoodCategory;
  }

  let bestGroceryCategory: string | null = null;
  let bestGroceryScore = 0;
  let nonFoodRule: CategoryRule | undefined;

  for (const rule of CATEGORY_RULES) {
    if (!validCategoryIds.has(rule.categoryId)) {
      continue;
    }
    if (rule.categoryId === "nonfood-og-diverse") {
      nonFoodRule = rule;
      continue;
    }

    const score = scoreCategoryRule(rule, lowerTitle, lowerDesc);
    if (score > bestGroceryScore) {
      bestGroceryScore = score;
      bestGroceryCategory = rule.categoryId;
    }
  }

  if (bestGroceryCategory !== null) {
    return bestGroceryCategory;
  }

  if (
    matchesAnyPattern([LUPILU_BRAND_PATTERN], lowerTitle, lowerDesc) ||
    (nonFoodRule && scoreCategoryRule(nonFoodRule, lowerTitle, lowerDesc) > 0)
  ) {
    return nonFoodCategory;
  }

  return fallbackFood;
}

function jaccardSimilarity(a: readonly string[], b: readonly string[]): number {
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

export function computeOfferNormalizedKey(rawTitle: string): ComputedOfferKey {
  const cleanedTitle = cleanTitleText(rawTitle);
  const { brand, remainder } = extractBrand(cleanedTitle);
  const itemTokens = tokenizeNormalized(remainder);

  const keyTokens = brand
    ? [slugifyDanish(brand), ...itemTokens.map(slugifyDanish)].filter(Boolean)
    : itemTokens.map(slugifyDanish).filter(Boolean);

  const normalizedKey =
    keyTokens.length > 0
      ? keyTokens.join("-")
      : slugifyDanish(cleanedTitle || rawTitle) || "ukendt-produkt";

  return { cleanedTitle, brand, remainder, normalizedKey };
}

const PRODUCT_TYPE_DISCRIMINATOR_TOKENS = new Set([
  "postej",
  "leverpostej",
  "instant",
  "frysetoerret",
  "boenner",
  "kaffeboenner",
  "kapsler",
  "kaffekapsler",
  "koffeinfri",
]);

function hasDiscriminatorMismatch(
  tokensA: readonly string[],
  tokensB: readonly string[],
): boolean {
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  for (const token of PRODUCT_TYPE_DISCRIMINATOR_TOKENS) {
    if (setA.has(token) !== setB.has(token)) {
      return true;
    }
  }
  return false;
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
  return strippedKey.split("-").filter((t) => t.length >= 2);
}

export class DeterministicOfferClassifier implements OfferClassifier {
  classify(input: OfferClassificationInput): OfferClassificationResult {
    const validCategoryIds = new Set(input.categories.map((c) => c.id));
    const categoryId = classifyCategory(
      input.title,
      input.description,
      input.isNonFood,
      validCategoryIds,
    );

    const { cleanedTitle, brand, remainder, normalizedKey } =
      computeOfferNormalizedKey(input.title);

    // 1. Exact normalizedKey match against existing Products
    const exactMatch = input.existingProducts.find(
      (p) => p.normalizedKey === normalizedKey,
    );
    if (exactMatch) {
      const resolvedCategoryId = shouldRepairNonFoodCategory(
        input.isNonFood,
        exactMatch.categoryId,
        categoryId,
      )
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
      if (candidate.categoryId !== categoryId) {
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

      if (hasDiscriminatorMismatch(inputTokens, candidateTokens)) {
        continue;
      }

      const score = jaccardSimilarity(inputTokens, candidateTokens);
      const threshold = inputBrand ? 0.65 : 0.85;

      if (score >= threshold && (!bestFuzzy || score > bestFuzzy.score)) {
        bestFuzzy = { product: candidate, score };
      }
    }

    if (bestFuzzy) {
      return {
        productId: bestFuzzy.product.id,
        productName: bestFuzzy.product.name,
        normalizedKey: bestFuzzy.product.normalizedKey,
        brand: bestFuzzy.product.brand,
        categoryId: bestFuzzy.product.categoryId,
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
