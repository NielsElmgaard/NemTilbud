import { describe, expect, it } from "vitest";
import { INITIAL_CATEGORIES } from "../../src/server/db/seed.js";
import {
  computeOfferNormalizedKey,
  DeterministicOfferClassifier,
  extractBrand,
  slugifyDanish,
  type OfferClassificationInput,
} from "../../src/server/matching/offer-classifier.js";

function classifyTitle(
  title: string,
  overrides: Partial<OfferClassificationInput> = {},
) {
  const classifier = new DeterministicOfferClassifier();
  return classifier.classify({
    title,
    description: null,
    isNonFood: false,
    chainId: "lidl",
    existingProducts: [],
    categories: INITIAL_CATEGORIES.map((category) => ({
      id: category.id,
      name: category.name,
    })),
    ...overrides,
  });
}

describe("DeterministicOfferClassifier (#12)", () => {
  it("classifies nonfood brands and nonfood keywords in mixed circulars as nonfood-og-diverse", () => {
    const nonfoodCases = [
      { title: "PARKSIDE Våd- og tørsuger", expectedBrand: "PARKSIDE" },
      { title: "SILVERCREST Airfyrer", expectedBrand: "SILVERCREST" },
      { title: "SILVERCREST Stavblendersæt", expectedBrand: "SILVERCREST" },
      { title: "SILVERCREST Riskoger", expectedBrand: "SILVERCREST" },
      {
        title: "CRIVIT Skiundertøj til børn og voksne",
        expectedBrand: "CRIVIT",
      },
      {
        title: "CRIVIT Handsker, hue eller halstørklæde",
        expectedBrand: "CRIVIT",
      },
      { title: "LIVARNO HOME Skohylde", expectedBrand: "LIVARNO HOME" },
      { title: "Saunatæppe", expectedBrand: null },
      { title: "Lavalampe", expectedBrand: null },
      { title: "UV neglelampe", expectedBrand: null },
      { title: "Julestjerne", expectedBrand: null },
      { title: "Julerose", expectedBrand: null },
    ];

    for (const testCase of nonfoodCases) {
      const result = classifyTitle(testCase.title);
      expect(result.categoryId, testCase.title).toBe("nonfood-og-diverse");
      if (testCase.expectedBrand !== null) {
        expect(result.brand, testCase.title).toBe(testCase.expectedBrand);
      }
    }
  });

  it("preserves food precedence over generic nonfood keywords and guards LUPILU baby vs apparel", () => {
    const sausage = classifyTitle("Lampe kålpølse", { chainId: "netto" });
    expect(["koed-og-fjerkrae", "paalaeg-og-koel"]).toContain(
      sausage.categoryId,
    );

    const lupiluApparel = classifyTitle("LUPILU Regntøj til børn");
    expect(lupiluApparel.categoryId).toBe("nonfood-og-diverse");
    expect(lupiluApparel.brand).toBe("LUPILU");

    const lupiluFood = classifyTitle("LUPILU Babymos med æble");
    expect(lupiluFood.categoryId).toBe("baby-og-smaaboern");
    expect(lupiluFood.brand).toBe("LUPILU");

    const lupiluDiapers = classifyTitle("LUPILU Bleer str. 4");
    expect(lupiluDiapers.categoryId).toBe("baby-og-smaaboern");
    expect(lupiluDiapers.brand).toBe("LUPILU");
  });

  it("classifies spirits such as Fernet-Branca into oel-vin-og-spiritus", () => {
    for (const title of [
      "Fernet-Branca",
      "Gammel Dansk",
      "Jägermeister",
      "Baileys Original",
    ]) {
      const result = classifyTitle(title, { chainId: "rema-1000" });
      expect(result.categoryId, title).toBe("oel-vin-og-spiritus");
    }
  });
});

function toExistingProduct(result: ReturnType<typeof classifyTitle>) {
  return {
    id: result.productId,
    name: result.productName,
    normalizedKey: result.normalizedKey,
    brand: result.brand,
    categoryId: result.categoryId,
  };
}

describe("DeterministicOfferClassifier (#14)", () => {
  it("keeps 'Tulip bacon' and 'Tulip bacon postej' in separate Products and classifies postej under paalaeg-og-koel", () => {
    const bacon = classifyTitle("Tulip bacon");
    expect(bacon.categoryId).toBe("koed-og-fjerkrae");

    const postej = classifyTitle("Tulip bacon postej", {
      chainId: "netto",
      existingProducts: [toExistingProduct(bacon)],
    });

    expect(postej.categoryId).toBe("paalaeg-og-koel");
    expect(postej.matchedExistingProduct).toBe(false);
    expect(postej.productId).not.toBe(bacon.productId);
  });

  it("does not fuzzy-merge generic 'MERRILD Kaffe' into 'Merrild original formalet kaffe 3-pak'", () => {
    const ground = classifyTitle("Merrild original formalet kaffe 3-pak");
    const generic = classifyTitle("MERRILD Kaffe", {
      chainId: "netto",
      existingProducts: [toExistingProduct(ground)],
    });

    expect(generic.matchedExistingProduct).toBe(false);
    expect(generic.productId).not.toBe(ground.productId);
  });

  it("blocks fuzzy merging when product-type discriminator tokens mismatch", () => {
    const ground = classifyTitle("Merrild original formalet kaffe 3-pak");
    const groundCandidate = toExistingProduct(ground);

    const mismatchTitles = [
      "Merrild instant eller formalet kaffe",
      "Merrild frysetørret formalet kaffe",
      "Merrild hele bønner formalet kaffe",
      "Merrild kapsler formalet kaffe",
      "Merrild koffeinfri formalet kaffe",
    ];

    for (const title of mismatchTitles) {
      const result = classifyTitle(title, {
        chainId: "netto",
        existingProducts: [groundCandidate],
      });
      expect(result.matchedExistingProduct, title).toBe(false);
      expect(result.productId, title).not.toBe(ground.productId);
    }
  });

  it("still merges genuine cross-chain Product matches", () => {
    const pairs: Array<[string, string]> = [
      ["Wasa Knækbrød 275 g", "Wasa Knækbrød 200-275 g"],
      ["Arla Kærgården Original 200 g", "Kærgården 200 g"],
      ["Heinz Ketchup 570 g", "Heinz Ketchup 1 kg"],
      ["Heinz Tomat Ketchup 570 g", "Heinz Tomat Ketchup Mild 570 g"],
    ];

    for (const [firstTitle, secondTitle] of pairs) {
      const first = classifyTitle(firstTitle, { chainId: "rema-1000" });
      const second = classifyTitle(secondTitle, {
        chainId: "netto",
        existingProducts: [toExistingProduct(first)],
      });
      expect(second.matchedExistingProduct, `${firstTitle} vs ${secondTitle}`).toBe(true);
      expect(second.productId, `${firstTitle} vs ${secondTitle}`).toBe(first.productId);
    }
  });
});

describe("computeOfferNormalizedKey keeps one-character tokens (#85)", () => {
  const keyOf = (title: string) =>
    computeOfferNormalizedKey(title, null, "koed-og-fjerkrae").normalizedKey;

  it.each([
    ["Netto hakket oksekød 4-7%", "Netto hakket oksekød"],
    ["Hakket oksekød 8-12%", "Hakket oksekød 10-12%"],
    ["Vitamin C", "Vitamin D"],
    ["Skrabeæg M/L", "Skrabeæg S/M"],
  ])("gives %s and %s distinct keys", (a, b) => {
    expect(keyOf(a)).not.toBe(keyOf(b));
  });

  it("keeps the whole fat-percentage range in the key", () => {
    expect(keyOf("Hakket oksekød 8-12%")).toBe("hakket-oksekoed-8-12");
  });

  it("still drops one-character noise words", () => {
    expect(keyOf("Flæsk i skiver")).toBe("flaesk-skiver");
  });
});

describe("X-tra private label (#130)", () => {
  it("recognises Xtra and Xtra! as X-tra", () => {
    expect(classifyTitle("Xtra! kyllingebryst", { chainId: "365discount" }).brand).toBe("X-tra");
    expect(classifyTitle("Xtra pasta", { chainId: "365discount" }).brand).toBe("X-tra");
  });
});

describe("A Brand repeated across a slash is read once (#89)", () => {
  it.each([
    ["ESMARA/ ESMARA MEN Hjemmesko", "[1] 36/37-40/41\n[2] 41/42-45/46", "esmara-men-hjemmesko", "ESMARA MEN Hjemmesko"],
    ["ESMARA/ESMARA MEN [ 1 ] Pyjamas", null, "esmara-men-pyjamas", "ESMARA MEN Pyjamas"],
  ])("keys and names %s like its sibling Products", (title, description, key, name) => {
    expect(computeOfferNormalizedKey(title, description, "nonfood-og-diverse").normalizedKey).toBe(key);
    expect(classifyTitle(title, { description }).productName).toBe(name);
  });

  it("keys a slash between two different Brands as before", () => {
    expect(computeOfferNormalizedKey("TUBORG/CARLSBERG Øl", null, "oel-vin-og-spiritus").normalizedKey).toBe(
      "tuborg-carlsberg-oel",
    );
  });
});

describe("MADVÆRKET private label (#122)", () => {
  it.each([
    ["MADVÆRKET Flæskesteg", "madvaerket-flaeskesteg"],
    ["Madvaerket Medister", "madvaerket-medister"],
    ["Madværket Ribbenssteg", "madvaerket-ribbenssteg"],
  ])("gives %s the Brand MADVÆRKET and keeps its key", (title, key) => {
    const result = classifyTitle(title);
    expect(result.brand).toBe("MADVÆRKET");
    expect(result.normalizedKey).toBe(key);
    expect(computeOfferNormalizedKey(title, null, "koed-og-fjerkrae").normalizedKey).toBe(key);
  });
});

describe("A different set of meats is a different Product (#135)", () => {
  it.each([
    ["lidl", "MADVÆRKET Hakket grise- og kalvekød", "MADVÆRKET hakket grisekød"],
    ["lidl", "MADVÆRKET hakket grisekød", "MADVÆRKET Hakket grise- og kalvekød"],
    ["lidl", "MADVÆRKET Hakket grise- og kalvekød", "MADVÆRKET hakket kalvekød"],
    ["lidl", "MADVÆRKET hakket kalvekød", "MADVÆRKET Hakket grise- og kalvekød"],
    [
      "rema-1000",
      "REMA 1000 Hakket dansk grise- og kalvekød 8-12%",
      "REMA 1000 Hakket dansk grisekød 8-12%",
    ],
    [
      "rema-1000",
      "REMA 1000 Hakket dansk grisekød 8-12%",
      "REMA 1000 Hakket dansk grise- og kalvekød 8-12%",
    ],
  ])("(%s) does not put %s and %s on one Product", (chainId, existingTitle, title) => {
    const existing = classifyTitle(existingTitle, { chainId });
    const result = classifyTitle(title, {
      chainId,
      existingProducts: [toExistingProduct(existing)],
    });

    expect(result.matchedExistingProduct).toBe(false);
    expect(result.productId).not.toBe(existing.productId);
  });

  it("still matches Offers with the same meats", () => {
    const existing = classifyTitle("REMA 1000 Hakket dansk grise- og kalvekød 8-12%", {
      chainId: "rema-1000",
    });
    const result = classifyTitle("REMA 1000 Hakket grise- og kalvekød 8-12%", {
      chainId: "rema-1000",
      existingProducts: [toExistingProduct(existing)],
    });

    expect(result.matchedExistingProduct).toBe(true);
    expect(result.productId).toBe(existing.productId);
  });
});

describe("A vintage year does not make a different Product (#92)", () => {
  it("keys and names a wine without its vintage", () => {
    const result = classifyTitle("Riva Leone Barolo 2021");
    expect(result.categoryId).toBe("oel-vin-og-spiritus");
    expect(result.normalizedKey).toBe("riva-leone-barolo");
    expect(result.productName).toBe("Riva Leone Barolo");
  });

  it("matches the next vintage of a wine to the same Product", () => {
    const first = classifyTitle("Riva Leone Barolo 2021");
    const second = classifyTitle("Riva Leone Barolo 2022", {
      existingProducts: [
        {
          id: first.productId,
          name: first.productName,
          normalizedKey: first.normalizedKey,
          brand: first.brand,
          categoryId: first.categoryId,
        },
      ],
    });
    expect(second.matchedExistingProduct).toBe(true);
    expect(second.productId).toBe(first.productId);
  });

  const keyOf = (title: string, categoryId: string) =>
    computeOfferNormalizedKey(title, null, categoryId).normalizedKey;

  it.each([
    ["Riva Leone Barolo 2022", "riva-leone-barolo"],
    ["Tuborg Julebryg 2025", "tuborg-julebryg"],
    ["Tuborg Julebryg 2026", "tuborg-julebryg"],
    [
      "Montegoli 2012 Amarone della Valpolicella Classico DOCG",
      "montegoli-amarone-della-valpolicella-classico-docg",
    ],
  ])("keys %s in the wine Category without its vintage", (title, key) => {
    expect(keyOf(title, "oel-vin-og-spiritus")).toBe(key);
  });

  it("keeps a year before 1950, such as a founding year", () => {
    expect(keyOf("Carlsberg 1883", "oel-vin-og-spiritus")).toBe("carlsberg-1883");
  });

  it("keeps a year outside the wine Category", () => {
    expect(keyOf("Årskalendere 2027", "nonfood-og-diverse")).toBe(
      "aarskalendere-2027",
    );
  });
});

describe("The drink Shaker is the Product Cult Shaker (#177)", () => {
  const classify = (title: string, inheritedCategoryId?: string) =>
    classifyTitle(title, { inheritedCategoryId });

  it.each(["Shaker", "SHAKER", "Shaker 27,5 cl"])(
    "names %s in beer, wine and spirits Cult Shaker",
    (title) => {
      expect(classify(title, "oel-vin-og-spiritus")).toMatchObject({
        productId: "prod:cult-shaker",
        productName: "Cult Shaker",
        normalizedKey: "cult-shaker",
        categoryId: "oel-vin-og-spiritus",
      });
    },
  );

  it("gives a drink titled Cult Shaker the same Product and Category", () => {
    expect(classify("Cult Shaker")).toEqual(
      classify("Shaker", "oel-vin-og-spiritus"),
    );
  });

  it.each([
    ["Shaker", "nonfood-og-diverse", "shaker"],
    ["Shaker", "kolonial-og-konserves", "shaker"],
    ["Shaker med låg", "oel-vin-og-spiritus", "shaker-laag"],
  ])("keys %s in %s as %s", (title, categoryId, key) => {
    expect(computeOfferNormalizedKey(title, null, categoryId).normalizedKey).toBe(key);
  });
});

describe("slugifyDanish folds accented letters to their base letter (#138)", () => {
  it.each([
    ["Château La Fleur", "chateau-la-fleur"],
    ["Chateau La Fleur", "chateau-la-fleur"],
    ["CÔTES DU RHÔNE", "cotes-du-rhone"],
    ["Crème fraîche", "creme-fraiche"],
    ["Barão De Vilar", "barao-de-vilar"],
    ["Martín", "martin"],
    ["Señorita", "senorita"],
    ["Façon", "facon"],
    ["Müller", "muller"],
    ["Straße", "strasse"],
    ["Bœuf", "boeuf"],
  ])("slugifies %s as %s", (value, slug) => {
    expect(slugifyDanish(value)).toBe(slug);
  });

  it.each([
    ["Rødgrød med fløde", "roedgroed-med-floede"],
    ["Ålborg Æble", "aalborg-aeble"],
    ["Ramlösa", "ramloesa"],
    ["Bähncke", "baehncke"],
  ])("keeps æ, ø, å, ö and ä in %s spelled as %s", (value, slug) => {
    expect(slugifyDanish(value)).toBe(slug);
  });

  it("slugifies a decomposed letter as its composed form", () => {
    expect(slugifyDanish("Ålborg Château".normalize("NFD"))).toBe("aalborg-chateau");
  });

  it("gives a decomposed title the same Product key as its composed form", () => {
    const composed = classifyTitle("Château X 2024");
    const decomposed = classifyTitle("Château X 2024".normalize("NFD"));
    expect(decomposed.normalizedKey).toBe(composed.normalizedKey);
  });

  it("gives two Offers that differ only in an accent the same Product key", () => {
    const accented = classifyTitle("Château X 2024");
    const plain = classifyTitle("Chateau X 2024");
    expect(accented.normalizedKey).toBe(plain.normalizedKey);
  });
});

describe("Brands found in several Offers (#165)", () => {
  // prettier-ignore
  const brands = [
    "Irma", "ØGO", "DELUXE", "ESMARA", "TRONIC", "ULTIMATE SPEED", "BELBAKE",
    "BUTCHER'S", "CRELANDO", "PÅLÆKKER", "Omhu", "Bistronne", "Premieur", "CIEN",
    "DENTALUX", "FIN CARRÉ", "SAVOURY", "CULINEA", "ALESTO", "GELATELLI", "J. D. GROSS",
    "MAX'S WORLD", "MILA'S WORLD", "Harvest Best", "Navito", "Super Kræs",
    "Salatmesteren", "Rose", "Aarstiderne", "Den Gamle Fabrik", "Glyngøre", "Mou",
    "Royal Greenland", "Odense", "Spangsberg", "Ama", "Bornholmergrisen", "Gustav",
    "Julius", "Højer", "Katjes", "Matilde", "Nordthy", "Nutella", "Peka", "Them",
    "Becel", "Canard Martín", "Dan Cake", "Dansukker", "Dava", "Dolmio", "Fazer",
    "Frijsenborg", "Fynbo", "Galle & Jessen", "Himmerland", "Häagen-Dazs", "LU",
    "Mammen", "Nørmark", "Paradiso", "Sæby", "Søndergaard", "Urtekram", "Yoggi",
    "Café Noir", "L'Or", "Cocio", "Cirkel Kaffe", "Starbucks", "Ribena", "Valsølille",
    "God Morgen", "Leffe", "Grimbergen", "Hoegaarden", "Jacobsen", "Svaneke", "To Øl",
    "1664", "Corona", "Aalborg", "Linie", "Gammel Dansk", "Fernet-Branca", "Baileys",
    "Malfy", "Talisker", "De Luze", "Faustino", "Le Preare", "Pasqua",
    "Olivier & Lafont", "Barão de Vilar", "Casalforte", "Collosorbo", "Frescobaldi",
    "Penfolds", "Cockburn's", "Guigal", "Le Arche", "M. Chapoutier", "Røsnæs",
    "Vignobles Lacheteau", "3 Generazioni", "Cà dei Nani", "Gran Appasso", "In Me",
    "Le Ragose", "Cesari", "Terre di Verona", "Vileda", "Asp-Holmblad", "Neophos",
    "Vanish", "Kleenex", "Palmolive", "Elvital", "Sheba", "Perfect Fit",
  ];

  it("recognises every approved Brand, also in capitals", () => {
    expect(new Set(brands).size).toBe(121);
    for (const brand of brands) {
      expect(classifyTitle(`${brand} vare`).brand).toBe(brand);
      expect(classifyTitle(`${brand.toUpperCase()} VARE`).brand).toBe(brand);
    }
  });

  it.each([
    ["Rose kyllingebrystfilet", "Rose"],
    ["Rose rosévin", null],
    ["Rose med glimmer", null],
    ["Julius Fersk andebryst", "Julius"],
    ["De 5 Gaarde Julius julebryg", null],
    ["Cirkel", "Cirkel Kaffe"],
    ["Cirkel Kaffe hele bønner", "Cirkel Kaffe"],
    ["FERSK FRITGÅENDE JULIANE AND", null],
  ])("gives %s the Brand %s", (title, brand) => {
    expect(classifyTitle(title).brand).toBe(brand);
  });

  it("reads a curly apostrophe as a straight one", () => {
    expect(extractBrand("STRYHN’S Julesylte")).toEqual({
      brand: "Stryhns",
      remainder: "Julesylte",
    });
  });
});

describe("A Brand's generic word does not make a different Product (#168)", () => {
  it.each([
    ["Tuborg", "øl", "tuborg"],
    ["Carlsberg", "øl", "carlsberg"],
    ["Leffe", "øl", "leffe"],
    ["Hoegaarden", "øl", "hoegaarden"],
    ["Grimbergen", "øl", "grimbergen"],
    ["Jacobsen", "øl", "jacobsen"],
    ["Coca-Cola", "sodavand", "coca-cola"],
    ["Fanta", "sodavand", "fanta"],
    ["Faxe Kondi", "sodavand", "faxe-kondi"],
    ["Pepsi Max", "sodavand", "pepsi-max"],
    ["Häagen-Dazs", "is", "haeagen-dazs"],
    ["Gammel Dansk", "bitter", "gammel-dansk"],
    ["Fernet-Branca", "bitter", "fernet-branca"],
    ["Red Bull", "energy", "red-bull"],
  ])("puts %s with and without '%s' on one Product", (brand, word, key) => {
    const titles = [brand, `${brand} ${word}`];
    for (const [firstTitle, secondTitle] of [titles, [...titles].reverse()]) {
      const first = classifyTitle(firstTitle!);
      expect(first.normalizedKey).toBe(key);
      expect(first.productName).toBe(brand);
      const second = classifyTitle(secondTitle!, {
        existingProducts: [toExistingProduct(first)],
      });
      expect(second.matchedExistingProduct).toBe(true);
      expect(second.productId).toBe(first.productId);
    }
  });

  it.each(["TUBORG Øl", "Tuborg øl*", "Tuborg øl 24 x 33 cl", "Tuborg øl, flere varianter"])(
    "keys and names %s as Tuborg",
    (title) => {
      const result = classifyTitle(title);
      expect(result.normalizedKey).toBe("tuborg");
      expect(result.productName).toBe("Tuborg");
    },
  );

  it("keeps the Category the whole title gives", () => {
    expect(classifyTitle("Tuborg øl").categoryId).toBe("oel-vin-og-spiritus");
    expect(classifyTitle("Coca-Cola sodavand").categoryId).toBe("drikkevarer");
  });

  it.each([
    ["Carlsberg Alkoholfri Øl", "Carlsberg øl"],
    ["Tuborg Grøn", "Tuborg øl"],
    ["Tuborg Classic", "Tuborg øl"],
    ["Tuborg Squash", "Tuborg øl"],
    ["Tuborg Grøn", "Tuborg Classic"],
    ["Tuborg Classic", "Tuborg Squash"],
    ["Tuborg Grøn", "Tuborg Squash"],
    ["Faxe Kondi Booster", "Faxe Kondi"],
    ["Harboe øl", "Harboe sodavand"],
    ["Øl", "Tuborg øl"],
    ["Sodavand", "Coca-Cola sodavand"],
  ])("keeps %s and %s on separate Products", (a, b) => {
    for (const [firstTitle, secondTitle] of [[a, b], [b, a]]) {
      const first = classifyTitle(firstTitle!);
      const second = classifyTitle(secondTitle!, {
        existingProducts: [toExistingProduct(first)],
      });
      expect(second.productId).not.toBe(first.productId);
    }
  });

  it.each([
    ["Harboe øl", "harboe-oel"],
    ["Harboe sodavand", "harboe-sodavand"],
    ["Øl", "oel"],
    ["Sodavand", "sodavand"],
    ["Tuborg sodavand", "tuborg-sodavand"],
    ["Carlsberg Alkoholfri Øl", "carlsberg-alkoholfri-oel"],
  ])("leaves the key of %s unchanged", (title, key) => {
    expect(classifyTitle(title).normalizedKey).toBe(key);
  });
});
