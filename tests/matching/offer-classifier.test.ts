import { describe, expect, it } from "vitest";
import { INITIAL_CATEGORIES } from "../../src/server/db/seed.js";
import {
  DeterministicOfferClassifier,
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
