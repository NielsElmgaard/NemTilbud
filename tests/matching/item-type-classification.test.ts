import { describe, expect, it } from "vitest";
import { AliasRuleOfferClassifier } from "../../src/server/alias-rules/alias-rule-offer-classifier.js";
import type { PersistedAliasRuleRecord } from "../../src/server/alias-rules/alias-rules-service.js";
import { INITIAL_CATEGORIES } from "../../src/server/db/seed.js";
import { classifyAlternatives } from "../../src/server/matching/alternative-offers.js";
import {
  computeOfferNormalizedKey,
  DeterministicOfferClassifier,
  type OfferClassificationInput,
  productItemType,
} from "../../src/server/matching/offer-classifier.js";

function input(
  title: string,
  overrides: Partial<OfferClassificationInput> = {},
): OfferClassificationInput {
  return {
    title,
    description: null,
    isNonFood: false,
    chainId: "netto",
    existingProducts: [],
    categories: INITIAL_CATEGORIES.map((category) => ({
      id: category.id,
      name: category.name,
    })),
    ...overrides,
  };
}

function classify(title: string, overrides: Partial<OfferClassificationInput> = {}) {
  return new DeterministicOfferClassifier().classify(input(title, overrides));
}

describe("Item Type classification (ADR-0011, #125)", () => {
  it("gives Flæskesteg to an unbranded item, a chain private label and MADVÆRKET while they stay three Products", () => {
    const results = [
      classify("Flæskesteg Af Dansk Gris"),
      classify("Coop ovnklar flæskesteg", { chainId: "365discount" }),
      classify("MADVÆRKET Flæskesteg", { chainId: "lidl" }),
    ];

    expect(results.map((r) => r.itemTypeId)).toEqual([
      "flaeskesteg",
      "flaeskesteg",
      "flaeskesteg",
    ]);
    expect(new Set(results.map((r) => r.productId)).size).toBe(3);
  });

  it("gives Hel kylling to Netto's Hel dansk kylling and REMA 1000 Hel dansk kylling while they stay two Products", () => {
    const netto = classify("Hel dansk kylling");
    const rema = classify("REMA 1000 Hel dansk kylling", {
      chainId: "rema-1000",
    });

    expect(netto.itemTypeId).toBe("hel-kylling");
    expect(rema.itemTypeId).toBe("hel-kylling");
    expect(netto.productId).not.toBe(rema.productId);
  });

  it("gives no Item Type to a broad range or a Multi-item Offer", () => {
    expect(classify("PÅLÆKKER Pålæg").itemTypeId).toBeNull();
    expect(
      classify("GESTUS", {
        description: "1. Røget laks 2. Gravad laks",
      }).itemTypeId,
    ).toBeNull();
  });

  it("does not take a compound or a processed item for the fresh item", () => {
    const cases = [
      "Jensens Køkken flæskestegssauce",
      "Appelsinjuice",
      "Coop flødekartofler",
      "Gestus Kartofler På Glas",
      "KiMs Franske Kartofler",
      "Peka brunede kartofler",
      "Danske brune kartofler",
      "Løgismose æble & ribsgele",
      "Stryhns røget medister",
      "REMA 1000 Hakket dansk oksekød med grønt",
      "purløg",
    ];
    for (const title of cases) {
      expect(classify(title).itemTypeId, title).toBeNull();
    }
  });

  it("finds the Item Type in the main clause and in compound variety names", () => {
    expect(classify("Gestus Danske Æbler Fra Ørskov").itemTypeId).toBe("aebler");
    expect(classify("Coop lammefjordskartofler fra Storøhage").itemTypeId).toBe(
      "kartofler",
    );
    expect(classify("Brystfilet Af Dansk Kylling").itemTypeId).toBe(
      "kyllingebrystfilet",
    );
    expect(classify("Rødløg").itemTypeId).toBe("roedloeg");
    expect(classify("Løg").itemTypeId).toBe("loeg");
    expect(classify("Salling Princip varmrøget laks").itemTypeId).toBe(
      "varmroeget-laks",
    );
    expect(classify("Salling røget laks").itemTypeId).toBe("roeget-laks");
  });

  it("reads a hyphenated compound like Kyllinge-brystfilet as the compound for Category and Item Type", () => {
    const result = classify("Gestus Dansk Kyllinge-brystfilet", { chainId: "meny" });
    expect(result.categoryId).toBe("koed-og-fjerkrae");
    expect(result.itemTypeId).toBe("kyllingebrystfilet");
  });

  it("splits hakket okse-, grise- and grise- og kalvekød by the fat band in the name", () => {
    const cases: Array<[string, string | null]> = [
      ["Netto hakket oksekød 4-7%", "hakket-oksekoed-4-7"],
      ["Netto hakket oksekød 8-12%", "hakket-oksekoed-8-12"],
      ["REMA 1000 hakket oksekød 15-18%", "hakket-oksekoed-14-18"],
      ["Hakket Oksekød 14-18 % Af Dansk Kødkvæg", "hakket-oksekoed-14-18"],
      ["Hakket dansk grisekød 8 - 12 %", "hakket-grisekoed-8-12"],
      ["Hakket Dansk Grisekød 14-18 %", "hakket-grisekoed-14-18"],
      ["Hakket Dansk Grise- Og Kalvekød 8-12 %", "hakket-grise-og-kalvekoed-8-12"],
      ["Hakket gris & kalv 4-7%", "hakket-grise-og-kalvekoed-4-7"],
      ["MADVÆRKET Hakket oksekød", null],
      ["MADVÆRKET Hakket grise- og kalvekød", null],
      ["hakket grisekød", null],
      ["REMA 1000 skinkekød 4-7%", null],
      ["Dansk hakket kyllingekød 7-10%", "hakket-kyllingekoed"],
    ];
    for (const [title, itemTypeId] of cases) {
      expect(classify(title).itemTypeId, title).toBe(itemTypeId);
    }
  });

  it("gives no Item Type to a Product named for several alternatives", () => {
    expect(
      classify("Xtra kyllingebryst eller -inderfilet", {
        existingProducts: [
          {
            id: "prod:xtra-kyllingebryst-eller-inderfilet",
            name: "Xtra kyllingebryst eller -inderfilet",
            normalizedKey: computeOfferNormalizedKey(
              "Xtra kyllingebryst eller -inderfilet",
              null,
            ).normalizedKey,
            brand: null,
            categoryId: "koed-og-fjerkrae",
          },
        ],
      }).itemTypeId,
    ).toBeNull();
  });

  it("gives no Item Type to a non-food Product", () => {
    expect(classify("Løg", { isNonFood: true }).itemTypeId).toBeNull();
  });

  it("gives each Product of an Alternative Offer its own Item Type", () => {
    const classifier = new DeterministicOfferClassifier();
    const alternatives = classifyAlternatives(
      classifier,
      input("Gravad eller røget laks"),
      ["Gravad laks", "røget laks"],
    );

    expect(alternatives.map((a) => a.classification.itemTypeId)).toEqual([
      "gravad-laks",
      "roeget-laks",
    ]);
  });

  it("an Item Type Alias Rule on the Product key wins over the keywords", () => {
    const rule = (
      matchKey: string,
      targetItemTypeId: string | null,
    ): PersistedAliasRuleRecord => ({
      id: 1,
      ruleType: "item_type_assignment",
      matchScope: "item_type_product_key",
      matchKey,
      extraMatchKeys: [],
      sourceLabel: matchKey,
      sourceProductId: null,
      targetProductId: null,
      targetCategoryId: null,
      targetItemTypeId,
      createdAt: "2026-12-17T00:00:00.000Z",
      updatedAt: "2026-12-17T00:00:00.000Z",
    });
    const coopKey = computeOfferNormalizedKey("Coop ovnklar flæskesteg", null)
      .normalizedKey;
    const pålægKey = computeOfferNormalizedKey("PÅLÆKKER Pålæg", null)
      .normalizedKey;
    const classifier = new AliasRuleOfferClassifier({
      loadRules: () => [rule(coopKey, null), { ...rule(pålægKey, "medister"), id: 2 }],
    });

    expect(classifier.classify(input("Coop ovnklar flæskesteg")).itemTypeId).toBeNull();
    expect(classifier.classify(input("PÅLÆKKER Pålæg")).itemTypeId).toBe("medister");
    expect(classifier.classify(input("Flæskesteg Af Dansk Gris")).itemTypeId).toBe(
      "flaeskesteg",
    );
  });

  describe("each Item Type belongs to one Category", () => {
    it("gives fresh Rødkål in Frugt & grønt and Rødkål på glas in Kolonial & konserves", () => {
      expect(productItemType("Rødkål", "frugt-og-groent", false)).toBe("roedkaal");
      expect(productItemType("Rødkål", "kolonial-og-konserves", false)).toBe(
        "roedkaal-paa-glas",
      );
      expect(
        productItemType("Beauvais herregårds rødkål", "kolonial-og-konserves", false),
      ).toBe("roedkaal-paa-glas");
      expect(
        productItemType("Herregårdsrødkål", "kolonial-og-konserves", false),
      ).toBe("roedkaal-paa-glas");
    });

    it("gives Rødkål på glas to Løgismose rødkål and REMA 1000 Rødkål whatever their Category", () => {
      expect(productItemType("Løgismose rødkål", "frugt-og-groent", false)).toBe(
        "roedkaal-paa-glas",
      );
      expect(productItemType("REMA 1000 Rødkål", "frugt-og-groent", false)).toBe(
        "roedkaal-paa-glas",
      );
    });

    it("gives no Item Type when the Product's Category is not the Item Type's", () => {
      expect(
        productItemType("Flæskesteg Af Dansk Gris", "koed-og-fjerkrae", false),
      ).toBe("flaeskesteg");
      expect(
        productItemType("Flæskesteg Af Dansk Gris", "kolonial-og-konserves", false),
      ).toBeNull();
    });
  });
});

describe("Alternatives sharing a first part (ADR-0010, #130)", () => {
  it("recognises Xtra and Xtra! as the X-tra private label", () => {
    expect(classify("Xtra! kyllingebryst", { chainId: "365discount" }).brand).toBe("X-tra");
    expect(classify("Xtra pasta", { chainId: "365discount" }).brand).toBe("X-tra");
  });

  it("gives Kyllingebrystfilet to the breast alternative and no Item Type to the other", () => {
    const itemTypes = [
      "Rose kyllingebrystfilet",
      "Rose hele kyllingelår",
      "Xtra! kyllingebryst",
      "Xtra! kyllingeinderfilet",
    ].map((title) => classify(title, { chainId: "365discount" }).itemTypeId);

    expect(itemTypes).toEqual(["kyllingebrystfilet", null, "kyllingebrystfilet", null]);
  });
});
