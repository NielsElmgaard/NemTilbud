import { describe, expect, it } from "vitest";
import { INITIAL_CATEGORIES } from "../../src/server/db/seed.js";
import { alternativeTitles } from "../../src/server/matching/alternative-offers.js";
import {
  classifyCategoryFromOfferText,
  classifyOfferCategory,
} from "../../src/server/matching/offer-classifier.js";
import offerTitles from "../fixtures/offer-titles-weeks-49-50.json" with { type: "json" };

const categoryIds = new Set(INITIAL_CATEGORIES.map((category) => category.id));

function categoryOf(title: string, description: string | null = null) {
  return classifyCategoryFromOfferText(title, description, categoryIds);
}

/**
 * Ratchet: how many titles of regular Offers in the fixture match no Category
 * rule. Only lower it. The fixture holds the Offers of weeks 49-50 2026 whose
 * titles were not in production on 2026-12-22 (#172). The rules of #171 were
 * written with these titles in view, so the count guards against regressions;
 * how well the rules fit new Circulars shows in each sync's list.
 */
const MAX_UNMATCHED_TITLES = 16;

describe("Category rule coverage (#172)", () => {
  it("matches no fewer titles from weeks 49-50 than before", () => {
    const unmatched = offerTitles
      .filter((offer) => !offer.isNonFood)
      .flatMap((offer) =>
        alternativeTitles(offer.title, offer.description).filter(
          (title) => categoryOf(title, offer.description) === null,
        ),
      );
    expect(
      unmatched.length,
      `No Category rule matches: ${unmatched.join(" | ")}`,
    ).toBeLessThanOrEqual(MAX_UNMATCHED_TITLES);
  });
});

describe("Category rules for items that fell back or were misread (#171)", () => {
  it.each([
    ["Bacardi", "oel-vin-og-spiritus"],
    ["Always", "personlig-pleje"],
    ["Mars", "slik-og-snacks"],
    ["Doritos", "slik-og-snacks"],
    ["HEL FASAN", "koed-og-fjerkrae"],
    ["Fersk hel landand", "koed-og-fjerkrae"],
    ["REMA 1000 Mørbrad", "koed-og-fjerkrae"],
    ["Coop varmrøget", "fisk-og-skaldyr"],
    ["ULTIMATE SPEED Isskraber", "nonfood-og-diverse"],
    ["DANSUKKER Flormelis", "kolonial-og-konserves"],
    ["Schweppes", "drikkevarer"],
    ["REMA 1000 Is", "frost"],
  ])("puts %s in %s", (title, categoryId) => {
    expect(categoryOf(title)).toBe(categoryId);
  });

  it.each([
    ["Højer Røget Mørbrad", "paalaeg-og-koel"],
    ["HØJER SPEGEPØLSE ELLER RØGET MØRBRAD", "paalaeg-og-koel"],
    ["Røget mørbrad af dansk frilandsgris", "paalaeg-og-koel"],
    ["Røget grisemørbrad", "paalaeg-og-koel"],
    ["Røget svinemørbrad", "paalaeg-og-koel"],
    ["Mørbrad af dansk gris", "koed-og-fjerkrae"],
    ["MADVÆRKET 3 x grisemørbrad", "koed-og-fjerkrae"],
    ["MØRBRAD AF DANSK KALV", "koed-og-fjerkrae"],
    ["REMA 1000 Frilandsgris Mørbrad", "koed-og-fjerkrae"],
    ["Coop mørbrad af gris", "koed-og-fjerkrae"],
    ["DELUXE Røget andebryst", "koed-og-fjerkrae"],
  ])("tells smoked tenderloin from fresh meat (#174): %s", (title, categoryId) => {
    expect(categoryOf(title)).toBe(categoryId);
  });

  it.each([
    ["Lay's", "slik-og-snacks"],
    ["M&M's", "slik-og-snacks"],
    ["Axa Gold Müsli", "morgenmad"],
    ["MARZAL ALBARIÑO", "oel-vin-og-spiritus"],
  ])("reads a keyword with other characters than Danish letters: %s", (title, categoryId) => {
    expect(categoryOf(title)).toBe(categoryId);
  });

  it.each([
    ["God Morgen classic", "drikkevarer"],
    ["Royal long sliced", "fisk-og-skaldyr"],
    ["Skagenfood filet royal", "fisk-og-skaldyr"],
    ["Royal", "oel-vin-og-spiritus"],
    ["Royal øl*", "oel-vin-og-spiritus"],
    ["Royal Classic", "oel-vin-og-spiritus"],
    ["ROYAL CLUB", "oel-vin-og-spiritus"],
    ["TUBORG CLASSIC", "oel-vin-og-spiritus"],
  ])("reads 'classic' and 'royal' as beer only where they are: %s", (title, categoryId) => {
    expect(categoryOf(title)).toBe(categoryId);
  });

  it.each([
    ["Røget Bacon", "koed-og-fjerkrae"],
    ["Røget hamburgerryg", "paalaeg-og-koel"],
    ["Coop solsikkeolie", "kolonial-og-konserves"],
    ["Spangsberg", "slik-og-snacks"],
  ])("keeps %s in %s", (title, categoryId) => {
    expect(categoryOf(title)).toBe(categoryId);
  });

  it("keeps Spangsberg ice cream in frost", () => {
    expect(categoryOf("Spangsberg is", "Dybfrost. 450 ml.")).toBe("frost");
  });

  it("reads a wine that is only named from its country and bottle size", () => {
    expect(categoryOf("CRUDO 2025", "Italien/Tyskland. 75 cl. Literpris 73,33.")).toBe(
      "oel-vin-og-spiritus",
    );
    expect(categoryOf("Ukendt navn", "Italien. 500 g. Kg-pris 40,00.")).toBeNull();
    expect(categoryOf("Ukendt navn", "PR. FLASKE 75 cl. Literpris 46,67.")).toBeNull();
    expect(categoryOf("Olivenolie", "Italien. 75 cl.")).toBe("kolonial-og-konserves");
  });

  it("leaves a windscreen cover against 'sne, is og sol' non-food", () => {
    expect(
      classifyOfferCategory("Forrudedækken", "Beskytter mod sne, is og sol.", true, categoryIds),
    ).toBe("nonfood-og-diverse");
    expect(categoryOf("Forrudedækken", "Beskytter mod sne, is og sol.")).toBeNull();
  });
});

describe("Category rules for titles found by checking every stored Offer (#176)", () => {
  it.each([
    ["Jensens tarteletfyld", "kolonial-og-konserves"],
    ["Irma MANDEL ØKOLOGISK", "slik-og-snacks"],
    ["MILA'S WORLD Kyllingesuppe til katte", "husholdning"],
    ["Godbidder til hunde", "husholdning"],
    ["Excellent Pet Snacks til hund", "husholdning"],
  ])("puts %s in %s", (title, categoryId) => {
    expect(categoryOf(title)).toBe(categoryId);
  });

  it("keeps frozen tartlet filling in frost", () => {
    expect(categoryOf("Coop tarteletfyld", "Dybfrost. 800 g.")).toBe("frost");
  });

  it.each([
    ["Mou hønsekødsuppe", "kolonial-og-konserves"],
    ["REMA 1000 tarteletter", "broed-og-bagvaerk"],
    ["Økologisk mandeldrik", "maelk-og-mejeri"],
    ["Legetøj til katte", "nonfood-og-diverse"],
  ])("keeps %s in %s", (title, categoryId) => {
    expect(categoryOf(title)).toBe(categoryId);
  });
});
