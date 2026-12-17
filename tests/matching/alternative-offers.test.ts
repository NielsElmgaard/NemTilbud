import { describe, expect, it } from "vitest";
import { alternativeTitles } from "../../src/server/matching/alternative-offers.js";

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
    expect(alternativeTitles("Kyllingebryst eller -lår", null)).toEqual([
      "Kyllingebryst eller -lår",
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
