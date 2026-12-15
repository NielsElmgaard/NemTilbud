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
export const FALLBACK_FOOD_CATEGORY_ID = "kolonial-og-konserves";

export function isNonFoodCategory(categoryId: string): boolean {
  return categoryId === NONFOOD_CATEGORY_ID;
}

interface BrandEntry {
  canonical: string;
  aliases: readonly string[];
  excludePatterns?: readonly RegExp[];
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
  { canonical: "Coca-Cola", aliases: ["coca-cola", "coca cola"] },
  { canonical: "Pepsi Max", aliases: ["pepsi max"] },
  { canonical: "Pepsi", aliases: ["pepsi"] },
  { canonical: "Faxe Kondi", aliases: ["faxe kondi"] },
  { canonical: "Fanta", aliases: ["fanta"] },
  { canonical: "Sprite", aliases: ["sprite"] },
  { canonical: "Tuborg", aliases: ["tuborg"] },
  { canonical: "Carlsberg", aliases: ["carlsberg"] },
  {
    canonical: "Royal",
    aliases: ["royal export", "royal classic", "royal pilsner", "royal"],
    excludePatterns: [/\broyal\s+(?:greenland|canin|copenhagen|dansk|oak)\b/i],
  },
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
  compoundHeads?: readonly string[];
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
      "oste",
      "ost",
    ],
    compoundHeads: ["ost"],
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
      "risengrød",
      "karolines køkken",
    ],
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
      "baguette",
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
    ],
    compoundHeads: ["brød", "boller", "kage", "kager"],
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
      "citron",
      "citroner",
      "lime",
      "vindruer",
      "jordbær",
      "blåbær",
      "hindbær",
      "brombær",
      "solbær",
      "avocado",
      "avocadoer",
      "mango",
      "ananas",
      "melon",
      "kiwi",
      "tomat",
      "tomater",
      "agurk",
      "agurker",
      "peberfrugt",
      "peberfrugter",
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
      "salat",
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
    ],
    compoundHeads: ["løg"],
  },
  {
    categoryId: "koed-og-fjerkrae",
    keywords: [
      "flæskesteg",
      "kamsteg",
      "ribbensteg",
      "svinemørbrad",
      "svinekotelet",
      "svinekoteletter",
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
      "bøffer",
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
      "frikadeller",
      "kødboller",
      "kødbolle",
      "bacon",
      "pølser",
      "pølse",
      "kålpølse",
      "grillpølser",
      "wienerpølser",
      "spaghetti bolognese",
      "kød",
    ],
    compoundHeads: ["pølse", "pølser", "bøf", "bøffer", "kotelet", "mørbrad", "steg", "kylling", "kød"],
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
      "royal greenland",
      "krebsehaler",
      "muslinger",
      "fiskefilet",
      "fiskefrikadeller",
      "rogn",
      "kaviar",
      "fisk",
    ],
    compoundHeads: ["laks", "sild", "torsk", "rejer", "makrel", "fisk"],
  },
  {
    categoryId: "paalaeg-og-koel",
    keywords: [
      "leverpostej",
      "postej",
      "stryhn's",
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
      "smørrebrød",
      "smørrebrødssandwich",
      "sandwich",
    ],
    compoundHeads: ["postej", "sandwich", "smørrebrød", "pålæg"],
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
      "classic",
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
      "royal",
      "harboe",
      "cider",
      "somersby",
      "rødvin",
      "hvidvin",
      "rosévin",
      "rosevin",
      "rosé",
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
      "rioja",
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
      "châteauneuf-du-pape",
      "chateauneuf-du-pape",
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
      "marcipan",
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
      "børnegrød",
      "modermælkserstatning",
      "sutteflaske",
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
    ],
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
      "julepynt",
      "nisser",
      "lyskæde",
      "stegepande",
      "stegepander",
      "gryde",
      "gryder",
      "knivsæt",
      "strømper",
      "sokker",
      "ankelsokker",
      "uldstrømper",
      "jakke",
      "trøje",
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
      "dækkeserviet",
      "dækkeservietter",
      "forklæde",
      "legetøj",
      "lego",
      "duplo",
      "playmobil",
      "puslespil",
      "brætspil",
      "bamse",
      "dukke",
      "legetøjsbil",
      "børnebog",
      "malebog",
      "farveblyanter",
      "tuscher",
      "spillekort",
      "værktøj",
      "skruetrækker",
      "boremaskine",
      "blomst",
      "blomster",
      "blomsterløg",
      "buket",
      "tulipaner",
      "roser",
      "orkidé",
      "orkide",
      "hyacint",
      "amaryllis",
      "krysantemum",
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
      "kaffemaskine",
      "elkedel",
      "vaffeljern",
      "blender",
      "foodprocessor",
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
      "lampe",
      "julestjerne",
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
    ],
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

function normalizeApostrophes(value: string): string {
  return value.replace(/[’‘ʼ´`]/g, "'");
}

function cleanTitleText(rawTitle: string): string {
  let text = normalizeApostrophes(rawTitle).trim();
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

function tokenizeNormalized(text: string): string[] {
  const preserveFreshForPasta = /\bfrisk\s+pasta\b/i.test(text);
  return normalizeApostrophes(text)
    .toLowerCase()
    .replace(/'/g, "")
    .replace(/[^a-z0-9æøåéöäß\s-]+/g, " ")
    .split(/[\s-]+/)
    .map((tok) => tok.trim())
    .filter((tok) => {
      if (tok.length < 2) {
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
}

const COMPILED_CATEGORY_RULES: readonly CompiledCategoryRule[] = CATEGORY_RULES.map(
  (rule) => {
    const singleWordKeywords = new Set<string>();
    const phrasePatterns: Array<{ keyword: string; pattern: RegExp }> = [];
    for (const kw of rule.keywords) {
      if (/[\s-]/.test(kw)) {
        phrasePatterns.push({ keyword: kw, pattern: buildWordBoundaryPattern(kw) });
      } else {
        singleWordKeywords.add(kw);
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
    };
  },
);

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
  lowerText: string,
): boolean {
  return patterns.some((pattern) => pattern.test(lowerText));
}

function stripPackSizesForScoring(lowerText: string): string {
  return lowerText
    .replace(
      /\b\d{1,3}\s*[x×]\s*\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*(?:kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml|stk\.?|pcs|pak)\b/gi,
      " ",
    )
    .replace(
      /\b\d+(?:[.,]\d+)?\s*[-–]\s*\d+(?:[.,]\d+)?\s*(?:kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml|stk\.?|pcs|pak)\b/gi,
      " ",
    )
    .replace(
      /\b(?:½|1\/2|\d+(?:[.,]\d+)?)\s*(?:kg|kilo|g|gr|gram|l|ltr|liter|dl|cl|ml|stk\.?|pcs|pak)\b/gi,
      " ",
    )
    .replace(/\b\d{1,3}\s*-\s*pak\b/gi, " ");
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
}

function analyzeScoringText(lowerText: string): AnalyzedScoringText {
  const cleaned = stripPackSizesForScoring(lowerText);
  const clauseTokens = extractClauseTokens(cleaned);
  const prepIndex = clauseTokens.findIndex((tok) => CLAUSE_PREPOSITIONS.has(tok));
  const mainClauseTokens = prepIndex >= 0 ? clauseTokens.slice(0, prepIndex) : clauseTokens;
  const postClauseTokens = prepIndex >= 0 ? clauseTokens.slice(prepIndex + 1) : [];
  const mainWords = mainClauseTokens.flatMap(extractWordTokens);
  const postWords = postClauseTokens.flatMap(extractWordTokens);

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

  return {
    lowerText,
    mainClauseText,
    mainWords,
    postWords,
    headWord,
  };
}

const NON_OST_COMPOUNDS = new Set([
  "frost",
  "kompost",
  "frokost",
  "kost",
  "post",
  "rost",
  "host",
  "most",
]);

function isCompoundHeadMatch(word: string, head: string): boolean {
  if (word.length < head.length + 2 || !word.endsWith(head)) {
    return false;
  }
  if (head === "ost") {
    return !word.endsWith("most") && !NON_OST_COMPOUNDS.has(word);
  }
  if (head === "løg") {
    return word !== "blomsterløg";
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
      word === analyzed.headWord,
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
  validCategoryIds: Set<string>,
  nonFoodCategory: string,
): string | null {
  if (!lowerText) {
    return null;
  }

  if (matchesAnyPattern(STRICT_NONFOOD_BRAND_PATTERNS, lowerText)) {
    return nonFoodCategory;
  }

  const analyzed = analyzeScoringText(lowerText);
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

function classifyCategory(
  title: string,
  description: string | null,
  isNonFood: boolean,
  validCategoryIds: Set<string>,
): string {
  const fallbackFood = validCategoryIds.has(FALLBACK_FOOD_CATEGORY_ID)
    ? FALLBACK_FOOD_CATEGORY_ID
    : [...validCategoryIds][0] ?? FALLBACK_FOOD_CATEGORY_ID;
  const nonFoodCategory = validCategoryIds.has(NONFOOD_CATEGORY_ID)
    ? NONFOOD_CATEGORY_ID
    : fallbackFood;

  if (isNonFood) {
    return nonFoodCategory;
  }

  const fromTitle = classifyCategoryFromText(
    normalizeApostrophes(title).toLowerCase().trim(),
    validCategoryIds,
    nonFoodCategory,
  );
  if (fromTitle !== null) {
    return fromTitle;
  }

  if (description) {
    const fromDescription = classifyCategoryFromText(
      normalizeApostrophes(description).toLowerCase().trim(),
      validCategoryIds,
      nonFoodCategory,
    );
    if (fromDescription !== null) {
      return fromDescription;
    }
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

function expandEllipticalCompounds(text: string): string {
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

export function computeOfferNormalizedKey(rawTitle: string): ComputedOfferKey {
  const cleanedTitle = cleanTitleText(rawTitle);
  const { brand, remainder } = extractBrand(cleanedTitle);
  const expandedRemainder = stripRedundantOriginClauses(
    expandEllipticalCompounds(remainder),
  );
  const itemTokens = tokenizeNormalized(expandedRemainder);
  const sluggedItemTokens = itemTokens.map(slugifyDanish).filter(Boolean);
  if (hasAlternativeConjunction(remainder, rawTitle)) {
    sluggedItemTokens.sort();
  }

  const keyTokens = brand
    ? [slugifyDanish(brand), ...sluggedItemTokens].filter(Boolean)
    : sluggedItemTokens;

  const normalizedKey =
    keyTokens.length > 0
      ? keyTokens.join("-")
      : slugifyDanish(cleanedTitle || rawTitle) || "ukendt-produkt";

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
      const resolvedCategoryId =
        input.isNonFood || isNonFoodCategory(categoryId)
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

      if (
        inputTokens.length > 0 &&
        candidateTokens.length > 0 &&
        inputTokens.join("") === candidateTokens.join("")
      ) {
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
