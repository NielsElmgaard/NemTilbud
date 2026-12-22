import { describe, expect, it } from "vitest";
import {
  isCorrectBrand,
  scoreBrands,
} from "../../scripts/research/ai-extraction/brand-score.js";
import {
  answerKey,
  type AnswerKeyEntry,
  parseBatch,
  PROMPT_EXAMPLES,
} from "../../scripts/research/ai-extraction/extraction.js";
import {
  AiFieldsClassifier,
  fieldsKey,
  proposedBrands,
  withBrands,
} from "../../scripts/research/ai-extraction/variants.js";
import { extractBrand } from "../../src/server/matching/offer-classifier.js";
import { categories, goldenSet } from "../helpers/golden-offer-pairs.js";

const offer = {
  description: null,
  isNonFood: false,
  chainId: "lidl",
  existingProducts: [],
  categories,
};

describe("AI extraction prototype (#90)", () => {
  it("uses no answer key or golden set title as a prompt example", () => {
    const judged = [
      ...answerKey.entries.map((entry) => entry.text),
      ...goldenSet.flatMap(({ a, b }) => [a.title, b.title]),
    ].map((text) => text.toLowerCase());
    for (const { text } of PROMPT_EXAMPLES) {
      expect(judged).not.toContain(text.toLowerCase());
    }
  });

  it("gives an error for each item without one valid answer", () => {
    const fields = { brand: null, itemText: "smør", variant: null };
    const answers = parseBatch(
      JSON.stringify([
        { id: 4, ...fields },
        { id: 1, ...fields },
        { id: 2, itemText: "ost" },
        { id: 4, ...fields },
      ]),
      4,
    );
    expect(answers[0]).toEqual(fields);
    for (const answer of answers.slice(1)) expect(answer).toBeInstanceOf(Error);
    expect(() => parseBatch("not json", 1)).toThrow();
  });

  it("scores a missing answer as wrong, not as no Brand", () => {
    const entry: AnswerKeyEntry = {
      id: "x",
      text: "Kartofler",
      description: null,
      chain: "lidl",
      categoryId: "frugt-og-groent",
      brand: null,
    };
    expect(scoreBrands([entry], () => undefined)).toMatchObject({
      failed: 1,
      correct: 0,
    });
    expect(scoreBrands([entry], () => null)).toMatchObject({
      failed: 0,
      correct: 1,
      returned: 0,
    });
  });

  it("accepts another listed spelling of a Brand", () => {
    const entry = { brand: "Branca", accepted: ["Fernet-Branca"] };
    expect(isCorrectBrand(entry, "FERNET BRANCA")).toBe(true);
    expect(isCorrectBrand(entry, null)).toBe(false);
  });

  it("adds proposed Brands to the fixed list only while it runs", () => {
    const brands = proposedBrands(["Testmærket", "TESTMÆRKET", "Arla", null]);
    expect(brands).toEqual([{ name: "Testmærket", count: 2 }]);
    const brandOf = () => extractBrand("TESTMÆRKET Hel and").brand;
    expect(withBrands(brands, brandOf)).toBe("Testmærket");
    expect(brandOf()).toBeNull();
  });

  it("builds one key whatever the word order and field split", () => {
    expect(
      fieldsKey({ brand: "Tuborg", itemText: "øl", variant: "grøn" }),
    ).toBe(fieldsKey({ brand: "TUBORG", itemText: "grøn øl", variant: null }));
  });

  it("never merges Offers whose extraction failed", () => {
    const classifier = new AiFieldsClassifier(() => null);
    const [first, second] = ["Smør", "Ost"].map((title) =>
      classifier.classify({ ...offer, title }),
    );
    expect(first!.productId).not.toBe(second!.productId);
  });
});
