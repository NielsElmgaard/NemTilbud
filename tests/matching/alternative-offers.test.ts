import { describe, expect, it } from "vitest";
import { INITIAL_CATEGORIES } from "../../src/server/db/seed.js";
import {
  alternativeTitles,
  classifyAlternatives,
} from "../../src/server/matching/alternative-offers.js";
import {
  computeOfferNormalizedKey,
  DeterministicOfferClassifier,
} from "../../src/server/matching/offer-classifier.js";

/**
 * Splitting an Alternative Offer's Circular title into one title per
 * alternative (ADR-0010, #105). A title that lists no alternatives gives
 * itself alone.
 */
describe("alternativeTitles (#105)", () => {
  it("splits a title on 'eller'", () => {
    expect(alternativeTitles("Coca-Cola eller Fanta", null)).toEqual([
      "Coca-Cola",
      "Fanta",
    ]);
  });

  it("splits on commas and lets a Brand-less alternative inherit the Brand before it", () => {
    expect(
      alternativeTitles("Arla Mælk, piskefløde eller madlavningsfløde", null),
    ).toEqual(["Arla Mælk", "Arla piskefløde", "Arla madlavningsfløde"]);
  });

  it("does not give a capitalised alternative the Brand before it", () => {
    expect(
      alternativeTitles(
        "Anthon Berg chokoladeæske eller Spangsberg New Originals",
        null,
      ),
    ).toEqual(["Anthon Berg chokoladeæske", "Spangsberg New Originals"]);
  });

  it("inherits the Brand in an all-capitals title", () => {
    expect(
      alternativeTitles("ARLA MÆLK ELLER PISKEFLØDE", null),
    ).toEqual(["ARLA MÆLK", "Arla PISKEFLØDE"]);
  });

  it("gives a Brand-only alternative the item type of the last alternative", () => {
    expect(alternativeTitles("Tuborg eller Carlsberg øl", null)).toEqual([
      "Tuborg øl",
      "Carlsberg øl",
    ]);
  });

  it("keeps short alternatives without a known Brand as they are", () => {
    expect(
      alternativeTitles("Grimbergen, Jacobsen eller 1664 Blanc", null),
    ).toEqual(["Grimbergen", "Jacobsen", "1664 Blanc"]);
  });

  it("gives a Brand-only alternative the item type of a last alternative whose Brand is inherited", () => {
    expect(alternativeTitles("Thise eller økologisk smør", null)).toEqual([
      "Thise økologisk smør",
      "Thise økologisk smør",
    ]);
  });

  it("keeps a part after a comma that has no letters with the alternative before it", () => {
    expect(
      alternativeTitles("Hakket oksekød, 8-12% eller kyllingefars", null),
    ).toEqual(["Hakket oksekød, 8-12%", "kyllingefars"]);
  });

  it("does not split a title with an elliptical compound it cannot expand", () => {
    expect(alternativeTitles("Skinke- eller hamburgerryg", null)).toEqual([
      "Skinke- eller hamburgerryg",
    ]);
  });

  it("gives an alternative that starts with a hyphen the first part of the compound before it (#130)", () => {
    expect(alternativeTitles("Kyllingebryst eller -lår", null)).toEqual([
      "Kyllingebryst",
      "kyllingelår",
    ]);
  });

  it("puts the first part on the last word and keeps the text before the compound (#130)", () => {
    expect(
      alternativeTitles("Rose kyllingebrystfilet eller -hele lår", null),
    ).toEqual(["Rose kyllingebrystfilet", "Rose hele kyllingelår"]);
    expect(
      alternativeTitles("Xtra! kyllingebryst eller -inderfilet", null),
    ).toEqual(["Xtra! kyllingebryst", "Xtra! kyllingeinderfilet"]);
  });

  it("puts the first part on the last word before a preposition (#130)", () => {
    expect(
      alternativeTitles("Kyllingebryst eller -lår i marinade", null),
    ).toEqual(["Kyllingebryst", "kyllingelår i marinade"]);
  });

  it("gives each of several hyphen-led alternatives the first part (#130)", () => {
    expect(
      alternativeTitles("Kyllingebryst, -lår eller -vinger", null),
    ).toEqual(["Kyllingebryst", "kyllingelår", "kyllingevinger"]);
  });

  it("takes a first part followed by a hyphen (#130)", () => {
    expect(
      alternativeTitles("Kyllinge-brystfilet eller -lår", null),
    ).toEqual(["Kyllinge-brystfilet", "kyllingelår"]);
  });

  it("takes the first part of the compound nearest the hyphen (#130)", () => {
    expect(
      alternativeTitles("Grillede kalkunbryst og kyllingebryst eller -lår", null),
    ).toEqual([
      "Grillede kalkunbryst og kyllingebryst",
      "Grillede kalkunbryst og kyllingelår",
    ]);
  });

  it("writes the first part in capitals in an all-capitals title (#130)", () => {
    expect(alternativeTitles("KYLLINGEBRYST ELLER -LÅR", null)).toEqual([
      "KYLLINGEBRYST",
      "KYLLINGELÅR",
    ]);
  });

  it("does not split a hyphen-led alternative with no listed first part before it (#130)", () => {
    expect(alternativeTitles("Laksefilet eller -steg", null)).toEqual([
      "Laksefilet eller -steg",
    ]);
  });

  it("drops a multi-buy price before splitting", () => {
    expect(
      alternativeTitles("2 for 30 kr. Coca-Cola eller Fanta", null),
    ).toEqual(["Coca-Cola", "Fanta"]);
  });

  // The existing elliptical-compound rule shares only a known head ("suppe");
  // #98 tracks expanding compounds more fully ("Oksekødssuppe").
  it("expands elliptical compounds before splitting", () => {
    expect(alternativeTitles("Okse- eller hønsekødssuppe", null)).toEqual([
      "Oksesuppe",
      "hønsekødssuppe",
    ]);
  });

  it("drops pack sizes and alternatives made only of promotional words", () => {
    expect(
      alternativeTitles("Coca-Cola eller Fanta 1,5 l, flere varianter", null),
    ).toEqual(["Coca-Cola", "Fanta"]);
  });

  it("does not split 'med eller uden'", () => {
    expect(
      alternativeTitles("Nornir Vand med eller uden brus", null),
    ).toEqual(["Nornir Vand med eller uden brus"]);
  });

  it("does not split a title without 'eller' on its commas", () => {
    expect(alternativeTitles("Hakket oksekød, 8-12%", null)).toEqual([
      "Hakket oksekød, 8-12%",
    ]);
  });

  it("keeps a Multi-item Offer whole", () => {
    expect(
      alternativeTitles(
        "COOP ELLER ARLA",
        "[1] Mælk: 1 l [2] Piskefløde: 250 ml",
      ),
    ).toEqual(["COOP ELLER ARLA"]);
  });
});

/**
 * An alternative that is only a preparation word takes the shared head of
 * the last alternative (#98, ADR-0010).
 */
describe("alternativeTitles: preparation words (#98)", () => {
  it("gives an alternative that is only a preparation word the head of the last alternative", () => {
    expect(
      alternativeTitles("Varmrøget, koldrøget eller gravad laks", null),
    ).toEqual(["Varmrøget laks", "koldrøget laks", "gravad laks"]);
  });

  it("expands 'kold- eller varmrøget' and gives each the shared head", () => {
    expect(
      alternativeTitles("Gravad, kold- eller varmrøget laks", null),
    ).toEqual(["Gravad laks", "koldrøget laks", "varmrøget laks"]);
  });

  it("drops a trailing hyphen on a preparation word", () => {
    expect(
      alternativeTitles("Varmrøget-, røget- eller gravad laks", null),
    ).toEqual(["Varmrøget laks", "røget laks", "gravad laks"]);
  });

  it("gives a lone preparation word the head of a last alternative that starts with one", () => {
    expect(alternativeTitles("Røget eller gravad laks", null)).toEqual([
      "Røget laks",
      "gravad laks",
    ]);
  });

  it("gives the head only to alternatives that are a preparation word, not to nouns", () => {
    expect(
      alternativeTitles("Fiskemandens Karry, krydder eller marinerede sild", null),
    ).toEqual(["Fiskemandens Karry", "krydder", "marinerede sild"]);
  });

  it("lets a capitalised preparation word inherit the Brand before it", () => {
    expect(alternativeTitles("Tulip Kogt, Røget eller stegt skinke", null)).toEqual([
      "Tulip Kogt skinke",
      "Tulip Røget skinke",
      "Tulip stegt skinke",
    ]);
  });

  it.each([
    ["Røget eller frisk laks", ["Røget", "frisk laks"]],
    ["Glyngøre Tun i vand, olie eller tomat", ["Glyngøre Tun i vand", "Glyngøre olie", "Glyngøre tomat"]],
    ["Dame eller herre fleecejakke", ["Dame", "herre fleecejakke"]],
    ["Skinke- eller hamburgerryg", ["Skinke- eller hamburgerryg"]],
    [
      "Røget medister eller hakket grise- og kalvekød",
      ["Røget medister", "hakket grisekød og kalvekød"],
    ],
  ])("distributes no head in %s", (title, expected) => {
    expect(alternativeTitles(title, null)).toEqual(expected);
  });

  it("leaves the key of a title that lists no alternatives unchanged", () => {
    expect(
      computeOfferNormalizedKey("Kold- og varmrøget laks", null, "fisk-og-skaldyr").normalizedKey,
    ).toBe("kold-varmroeget-laks");
  });
});

/**
 * An alternative that starts with a preposition takes the text before the
 * same preposition in the alternative before it (#159, ADR-0010).
 */
describe("alternativeTitles: text before a shared preposition (#159)", () => {
  it("gives 'i tern' the text before 'i' in the alternative before it", () => {
    expect(alternativeTitles("Tulip bacon i skiver eller i tern", null)).toEqual([
      "Tulip bacon i skiver",
      "Tulip bacon i tern",
    ]);
  });

  it.each([
    [
      "a chain of alternatives",
      "Tulip bacon i skiver, i tern eller i strimler",
      ["Tulip bacon i skiver", "Tulip bacon i tern", "Tulip bacon i strimler"],
    ],
    [
      "a title in all capitals",
      "TULIP BACON I SKIVER ELLER I TERN",
      ["TULIP BACON I SKIVER", "TULIP BACON I TERN"],
    ],
    [
      "text that starts with an unknown Brand",
      "Gårdlykke bacon i skiver eller i tern",
      ["Gårdlykke bacon i skiver", "Gårdlykke bacon i tern"],
    ],
    [
      "an alternative before it that inherits its Brand",
      "Tulip medister, bacon i skiver eller i tern",
      ["Tulip medister", "Tulip bacon i skiver", "Tulip bacon i tern"],
    ],
    [
      "a preposition that occurs twice in the alternative before it",
      "Tulip bacon i skiver i bakke eller i tern",
      ["Tulip bacon i skiver i bakke", "Tulip bacon i tern"],
    ],
  ])("handles %s", (_case, title, expected) => {
    expect(alternativeTitles(title, null)).toEqual(expected);
  });

  it.each([
    [
      "Tulip bacon i skiver eller med røg",
      ["Tulip bacon i skiver", "Tulip med røg"],
    ],
    ["TULIP Bacon i tern eller skiver", ["TULIP Bacon i tern", "Tulip skiver"]],
    ["Nornir Vand med eller uden brus", ["Nornir Vand med eller uden brus"]],
  ])("shares no text in %s", (title, expected) => {
    expect(alternativeTitles(title, null)).toEqual(expected);
  });

  it.each([
    "Tulip bacon i skiver eller i tern",
    "Coop bacon i skiver eller i tern*",
  ])("puts both alternatives of %s in the meat Category", (title) => {
    const alternatives = classifyAlternatives(
      new DeterministicOfferClassifier(),
      {
        title,
        description: null,
        isNonFood: false,
        chainId: "365discount",
        existingProducts: [],
        categories: INITIAL_CATEGORIES.map(({ id, name }) => ({ id, name })),
      },
      alternativeTitles(title, null),
    );
    expect(alternatives).toHaveLength(2);
    expect(alternatives[1]!.title).toContain("bacon");
    expect(alternatives.map((a) => a.classification.categoryId)).toEqual([
      "koed-og-fjerkrae",
      "koed-og-fjerkrae",
    ]);
  });
});

/**
 * An alternative whose own text matches no Category rule takes the concrete
 * food Category of its whole Offer (#176). In an Offer of beer, wine and
 * spirits, one whose text gives the fallback food Category does too (#137).
 */
describe("classifyAlternatives: Category inheritance (#137, #176)", () => {
  const categories = INITIAL_CATEGORIES.map(({ id, name }) => ({ id, name }));

  function classify(title: string, description: string | null) {
    return classifyAlternatives(
      new DeterministicOfferClassifier(),
      {
        title,
        description,
        isNonFood: false,
        chainId: "meny",
        existingProducts: [],
        categories,
      },
      alternativeTitles(title, description),
    ).map(({ title: alternative, classification }) => ({
      title: alternative,
      categoryId: classification.categoryId,
      normalizedKey: classification.normalizedKey,
      productName: classification.productName,
    }));
  }

  it("puts a wine named only by its name in the wine Category, without its vintage", () => {
    const crudo = classify(
      "THOR APPASSIMENTO, PETER WEINBACH RIESLING MEDIUM DRY ELLER CRUDO 2025",
      "Italien/Tyskland. 75 cl. Literpris 73,33.",
    ).find((alternative) => /crudo/i.test(alternative.title));
    expect(crudo).toEqual({
      title: expect.stringMatching(/crudo/i),
      categoryId: "oel-vin-og-spiritus",
      normalizedKey: "crudo",
      productName: "Crudo",
    });
  });

  it("puts every alternative of a wine Offer in the wine Category", () => {
    const alternatives = classify(
      "DOMAINE LEYRE-LOUP MORGON 2022, PORTO VALDOURO 10 YEARS OLD PORT ELLER MONT FERRUTX PLÀ I LLEVANT MALLORCA",
      null,
    );
    expect(alternatives).toHaveLength(3);
    expect(alternatives.map((a) => a.categoryId)).toEqual([
      "oel-vin-og-spiritus",
      "oel-vin-og-spiritus",
      "oel-vin-og-spiritus",
    ]);
  });

  it("keeps a concrete Category the alternative's own text gives", () => {
    const alternatives = classify("Irma Manchego ost eller rødvin", null);
    expect(alternatives.map((a) => a.categoryId)).toEqual([
      "ost",
      "oel-vin-og-spiritus",
    ]);
  });

  it.each([
    ["TULIP Bacon i tern eller skiver", "Tulip skiver", "koed-og-fjerkrae"],
    ["Hakket gris & kalv 4-7% eller 8-12%", "8-12%", "koed-og-fjerkrae"],
    ["THEM Havarti, Guld eller Fætter Kras", "Guld", "ost"],
    ["Fiskemandens Karry, krydder eller marinerede sild", "Fiskemandens Karry", "fisk-og-skaldyr"],
    ["Fiskemandens Karry, krydder eller marinerede sild", "krydder", "fisk-og-skaldyr"],
    ["Murph kreatinpulver eller gummies", "gummies", "personlig-pleje"],
  ])("in %s, gives %s, which matches no rule, the Offer's Category", (offer, title, categoryId) => {
    expect(
      classify(offer, null).find((alternative) => alternative.title === title)?.categoryId,
    ).toBe(categoryId);
  });

  it.each([
    ["Super Kræs dressing eller kebabbrød", /dressing/i],
    ["REMA 1000 kondenseret mælk eller Fynbo ribsgelé", /ribsgelé/i],
    ["Risengrød, gule ærter, grønlangkål, risalamande eller tarteletfyld", /tarteletfyld/i],
  ])("in %s, keeps an alternative in the fallback Category its own text gives", (offer, title) => {
    expect(
      classify(offer, null).find((alternative) => title.test(alternative.title))?.categoryId,
    ).toBe("kolonial-og-konserves");
  });

  it("leaves alternatives of a fallback-Category Offer in the fallback Category", () => {
    const alternatives = classify("Crudo 2025 eller Ornello 2023", null);
    expect(alternatives.map((a) => a.categoryId)).toEqual([
      "kolonial-og-konserves",
      "kolonial-og-konserves",
    ]);
  });
});

describe("alternativeTitles: Brands that stand alone (#165)", () => {
  it.each([
    [
      "ROYAL GREENLAND STORE REJER ELLER RAHBEK RØDSPÆTTEFILETER",
      ["ROYAL GREENLAND STORE REJER", "RAHBEK RØDSPÆTTEFILETER"],
    ],
    [
      "VALPOLICELLA CÀ DEI NANI, LA MASSERIETTA BAROLO ELLER CESARI PINOT GRIGIO",
      ["VALPOLICELLA CÀ DEI NANI", "LA MASSERIETTA BAROLO", "CESARI PINOT GRIGIO"],
    ],
    ["Kleenex eller Palmolive deodorant", ["Kleenex", "Palmolive deodorant"]],
  ])("shares nothing between the alternatives of %s", (title, expected) => {
    expect(alternativeTitles(title, null)).toEqual(expected);
  });

  it("still gives its Brand to a lower-case alternative", () => {
    expect(alternativeTitles("Palmolive håndsæbe eller shower gel", null)).toEqual([
      "Palmolive håndsæbe",
      "Palmolive shower gel",
    ]);
  });
});

describe("classifyAlternatives: a Brand's generic word (#168)", () => {
  it("links 'Tuborg eller Carlsberg' with and without 'øl' to the same two Products", () => {
    const productIds = (title: string) =>
      classifyAlternatives(
        new DeterministicOfferClassifier(),
        {
          title,
          description: null,
          isNonFood: false,
          chainId: "netto",
          existingProducts: [],
          categories: INITIAL_CATEGORIES,
        },
        alternativeTitles(title, null),
      ).map((alternative) => alternative.classification.productId);

    expect(productIds("Tuborg eller Carlsberg")).toEqual(["prod:tuborg", "prod:carlsberg"]);
    expect(productIds("Tuborg eller Carlsberg øl")).toEqual(["prod:tuborg", "prod:carlsberg"]);
  });
});
