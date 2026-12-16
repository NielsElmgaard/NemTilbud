import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type {
  CircularDataSource,
  ExternalCircular,
  ExternalOffer,
} from "../../src/server/ingestion/circular-data-source.js";
import type {
  AliasRuleMutationResponse,
  AliasRulesResponse,
  OffersResponse,
  OptimizeTripPlanResponse,
  ShoppingListEntryDto,
  ShoppingListResponse,
  WatchDto,
  WatchesResponse,
  WatchMatchesResponse,
} from "../../src/shared/types.js";

function createFakeDataSource(
  getCirculars: (chainExternalId: string) => ExternalCircular[],
  getOffers: (circularExternalId: string) => ExternalOffer[],
): CircularDataSource {
  return {
    sourceName: "fake",
    async fetchCirculars(chainExternalIds: string[]) {
      const result: ExternalCircular[] = [];
      for (const chainExternalId of chainExternalIds) {
        result.push(...getCirculars(chainExternalId));
      }
      return result;
    },
    async fetchOffers(circularExternalId: string) {
      return getOffers(circularExternalId);
    },
  };
}

function makeOffer(
  overrides: Partial<ExternalOffer> &
    Pick<
      ExternalOffer,
      "externalId" | "circularExternalId" | "chainExternalId" | "title" | "totalPrice"
    >,
): ExternalOffer {
  return {
    source: "fake",
    description: null,
    prePrice: null,
    currency: "DKK",
    imageUrl: null,
    validFrom: "2026-11-28T23:00:00.000Z",
    validTo: "2026-12-05T22:59:59.000Z",
    publishedAt: "2026-11-25T10:00:00.000Z",
    circularPage: 1,
    rawQuantity: null,
    rawSnapshot: { id: overrides.externalId },
    ...overrides,
  };
}

function createMultiItemFixture() {
  const clock = { now: new Date("2026-11-30T10:00:00.000Z") };
  const db = createDatabase(":memory:");
  const w49Window = {
    validFrom: "2026-11-28T23:00:00.000Z",
    validTo: "2026-12-05T22:59:59.000Z",
    publishedAt: "2026-11-25T10:00:00.000Z",
  };
  const w50Window = {
    validFrom: "2026-12-05T23:00:00.000Z",
    validTo: "2026-12-12T22:59:59.000Z",
    publishedAt: "2026-12-02T10:00:00.000Z",
  };
  let week: "w49" | "w50" = "w49";
  const circular = (chainExternalId: string): ExternalCircular => ({
    source: "fake",
    externalId: `${chainExternalId}-${week}`,
    chainExternalId,
    label: week,
    ...(week === "w49" ? w49Window : w50Window),
    isNonFood: false,
    offerCount: 2,
    rawSnapshot: { id: `${chainExternalId}-${week}` },
  });
  const offersFor = (circularId: string): ExternalOffer[] => {
    const window = week === "w49" ? w49Window : w50Window;
    if (circularId.startsWith("lidl-")) {
      return [
        makeOffer({
          externalId: `livarno-towels-${week}`,
          circularExternalId: circularId,
          chainExternalId: "lidl",
          title: "LIVARNO",
          description:
            week === "w49"
              ? "[ 1 ] Håndklæde: 50 x 100 cm.\n[ 2 ] Badehåndklæde: 70 x 140 cm."
              : "[ 1 ] Badehåndklæde: 70 x 140 cm.\n[ 2 ] Håndklæde: 50 x 100 cm.",
          totalPrice: 79,
          ...window,
        }),
        makeOffer({
          externalId: `livarno-bath-${week}`,
          circularExternalId: circularId,
          chainExternalId: "lidl",
          title: "LIVARNO",
          description: "[ 1 ] Badekåbe: S-XL.\n[ 2 ] Bademåtte: 50 x 80 cm.",
          totalPrice: 149,
          ...window,
        }),
      ];
    }
    if (circularId.startsWith("netto-")) {
      return [
        makeOffer({
          externalId: `netto-towels-${week}`,
          circularExternalId: circularId,
          chainExternalId: "netto",
          title: "Frottéhåndklæder",
          totalPrice: 59,
          ...window,
        }),
      ];
    }
    return [];
  };
  const app = createApp({
    db,
    dataSource: createFakeDataSource(
      (chainId) => (chainId === "lidl" || chainId === "netto" ? [circular(chainId)] : []),
      offersFor,
    ),
    clock: () => clock.now,
  });
  return {
    app,
    db,
    nextWeek() {
      week = "w50";
      clock.now = new Date("2026-12-07T10:00:00.000Z");
    },
  };
}

async function syncAndListOffers(app: ReturnType<typeof createApp>) {
  expect((await app.request("/api/sync", { method: "POST" })).status).toBe(200);
  const body = (await (
    await app.request("/api/offers?window=current&includeNonFood=true")
  ).json()) as OffersResponse;
  return body.groups.flatMap((g) =>
    [g.bestOffer, ...g.alternativeOffers].map((o) => ({
      id: o.id,
      externalId: o.externalId,
      productId: g.productId,
    })),
  );
}

describe("Alias Rules HTTP API + SQLite seam (Ticket #6)", () => {
  it("merges two Products transactionally, persists an Alias Rule, collapses cards immediately, and unifies historical Offers", async () => {
    const now = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");

    const circularsByChain: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        {
          source: "fake",
          externalId: "rema-w48",
          chainExternalId: "rema-1000",
          label: "Uge 48",
          validFrom: "2026-11-21T23:00:00.000Z",
          validTo: "2026-11-28T22:59:59.000Z",
          publishedAt: "2026-11-18T10:00:00.000Z",
          isNonFood: false,
          offerCount: 1,
          rawSnapshot: { id: "rema-w48" },
        },
        {
          source: "fake",
          externalId: "rema-w49",
          chainExternalId: "rema-1000",
          label: "Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          isNonFood: false,
          offerCount: 1,
          rawSnapshot: { id: "rema-w49" },
        },
      ],
      "netto": [
        {
          source: "fake",
          externalId: "netto-w49",
          chainExternalId: "netto",
          label: "Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          isNonFood: false,
          offerCount: 1,
          rawSnapshot: { id: "netto-w49" },
        },
      ],
    };

    const offersByCircular: Record<string, ExternalOffer[]> = {
      // Historical expired offer on the source product
      "rema-w48": [
        makeOffer({
          externalId: "rema-hist-1",
          circularExternalId: "rema-w48",
          chainExternalId: "rema-1000",
          title: "Økologisk Havredrik Barista",
          description: "1 l",
          totalPrice: 14,
          validFrom: "2026-11-21T23:00:00.000Z",
          validTo: "2026-11-28T22:59:59.000Z",
        }),
      ],
      // Current offer on source product (cheaper unit price: 12 kr/l)
      "rema-w49": [
        makeOffer({
          externalId: "rema-curr-1",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Økologisk Havredrik Barista",
          description: "1 l",
          totalPrice: 12,
        }),
      ],
      // Current offer on target product with different naming (15 kr/l)
      "netto-w49": [
        makeOffer({
          externalId: "netto-curr-1",
          circularExternalId: "netto-w49",
          chainExternalId: "netto",
          title: "Oatly iKaffe",
          description: "1 l",
          totalPrice: 15,
        }),
      ],
    };

    const app = createApp({
      db,
      dataSource: createFakeDataSource(
        (chainId) => circularsByChain[chainId] ?? [],
        (circularId) => offersByCircular[circularId] ?? [],
      ),
      clock: () => now,
    });

    const syncRes = await app.request("/api/sync", { method: "POST" });
    expect(syncRes.status).toBe(200);

    // Before merge: 2 separate Product cards
    const beforeRes = await app.request("/api/offers?window=current");
    const beforeBody = (await beforeRes.json()) as OffersResponse;
    expect(beforeBody.groups).toHaveLength(2);

    const sourceGroup = beforeBody.groups.find((g) =>
      g.productName.toLowerCase().includes("havredrik"),
    );
    const targetGroup = beforeBody.groups.find((g) =>
      g.productName.toLowerCase().includes("oatly"),
    );
    expect(sourceGroup).toBeDefined();
    expect(targetGroup).toBeDefined();

    // Rejects self-merge
    const selfMergeRes = await app.request("/api/alias-rules/merge-products", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceProductId: sourceGroup!.productId,
        targetProductId: sourceGroup!.productId,
      }),
    });
    expect(selfMergeRes.status).toBe(400);

    // Rejects unknown product ID
    const missingRes = await app.request("/api/alias-rules/merge-products", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceProductId: "prod:does-not-exist",
        targetProductId: targetGroup!.productId,
      }),
    });
    expect(missingRes.status).toBe(404);

    // Perform 1-click Product merge
    const mergeRes = await app.request("/api/alias-rules/merge-products", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceProductId: sourceGroup!.productId,
        targetProductId: targetGroup!.productId,
      }),
    });
    expect(mergeRes.status).toBe(201);
    const mergeBody = (await mergeRes.json()) as AliasRuleMutationResponse;
    expect(mergeBody.rule.ruleType).toBe("product_merge");
    expect(mergeBody.rule.targetProductId).toBe(targetGroup!.productId);
    expect(mergeBody.rule.targetProductName).toBe(targetGroup!.productName);
    // Both current + expired historical offer were re-linked
    expect(mergeBody.affectedOfferCount).toBe(2);

    // Immediately collapsed into 1 single cross-Chain card with lowest Unit Price first
    const afterRes = await app.request("/api/offers?window=current");
    const afterBody = (await afterRes.json()) as OffersResponse;
    expect(afterBody.groups).toHaveLength(1);
    expect(afterBody.groups[0]?.productId).toBe(targetGroup!.productId);
    expect(afterBody.groups[0]?.offerCount).toBe(2);
    expect(afterBody.groups[0]?.chainCount).toBe(2);
    expect(afterBody.groups[0]?.bestOffer.chainId).toBe("rema-1000");
    expect(afterBody.groups[0]?.bestOffer.unitPriceMin).toBe(12);
    expect(afterBody.groups[0]?.alternativeOffers).toHaveLength(1);
    expect(afterBody.groups[0]?.alternativeOffers[0]?.chainId).toBe("netto");

    // Historical expired offer is also unified under the target Product
    const allRes = await app.request("/api/offers?window=all");
    const allBody = (await allRes.json()) as OffersResponse;
    expect(allBody.groups).toHaveLength(1);
    expect(allBody.groups[0]?.productId).toBe(targetGroup!.productId);
    expect(allBody.groups[0]?.offerCount).toBe(3);

    // GET /api/alias-rules returns the persisted merge rule
    const rulesRes = await app.request("/api/alias-rules");
    expect(rulesRes.status).toBe(200);
    const rulesBody = (await rulesRes.json()) as AliasRulesResponse;
    expect(rulesBody.rules).toHaveLength(1);
    expect(rulesBody.rules[0]).toMatchObject({
      id: mergeBody.rule.id,
      ruleType: "product_merge",
      targetProductId: targetGroup!.productId,
      targetProductName: targetGroup!.productName,
    });

    db.close();
  });

  it("reassigns a Product to a different Category and an individual Offer to another canonical Product or Category immediately", async () => {
    const now = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");

    const circularsByChain: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        {
          source: "fake",
          externalId: "rema-w49",
          chainExternalId: "rema-1000",
          label: "Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          isNonFood: false,
          offerCount: 2,
          rawSnapshot: { id: "rema-w49" },
        },
      ],
      "netto": [
        {
          source: "fake",
          externalId: "netto-w49",
          chainExternalId: "netto",
          label: "Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          isNonFood: false,
          offerCount: 1,
          rawSnapshot: { id: "netto-w49" },
        },
      ],
    };

    const offersByCircular: Record<string, ExternalOffer[]> = {
      "rema-w49": [
        makeOffer({
          externalId: "rema-mystery",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Gårdens Specialitet",
          description: "250 g",
          totalPrice: 22,
        }),
        makeOffer({
          externalId: "rema-lurpak",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Lurpak Smør 200 g",
          description: "200 g",
          totalPrice: 12,
        }),
      ],
      "netto-w49": [
        makeOffer({
          externalId: "netto-gold-butter",
          circularExternalId: "netto-w49",
          chainExternalId: "netto",
          title: "Mejeriet Guldblok",
          description: "250 g",
          totalPrice: 11,
        }),
      ],
    };

    const app = createApp({
      db,
      dataSource: createFakeDataSource(
        (chainId) => circularsByChain[chainId] ?? [],
        (circularId) => offersByCircular[circularId] ?? [],
      ),
      clock: () => now,
    });

    await app.request("/api/sync", { method: "POST" });

    const beforeRes = await app.request("/api/offers?window=current");
    const beforeBody = (await beforeRes.json()) as OffersResponse;
    expect(beforeBody.groups).toHaveLength(3);

    const mysteryGroup = beforeBody.groups.find((g) =>
      g.productName.toLowerCase().includes("gårdens"),
    );
    const lurpakGroup = beforeBody.groups.find((g) =>
      g.productName.toLowerCase().includes("lurpak"),
    );
    const beforeOffers = beforeBody.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    const goldOffer = beforeOffers.find((o) =>
      o.title.toLowerCase().includes("guldblok"),
    );
    expect(mysteryGroup).toBeDefined();
    expect(lurpakGroup).toBeDefined();
    expect(goldOffer).toBeDefined();

    // Validation: missing source or target returns 400
    const badRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ productId: mysteryGroup!.productId }),
    });
    expect(badRes.status).toBe(400);

    // 1. Reassign Product to Category "ost"
    const recatRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        productId: mysteryGroup!.productId,
        targetCategoryId: "ost",
      }),
    });
    expect(recatRes.status).toBe(201);
    const recatBody = (await recatRes.json()) as AliasRuleMutationResponse;
    expect(recatBody.rule.ruleType).toBe("category_reassignment");
    expect(recatBody.rule.targetCategoryId).toBe("ost");
    expect(recatBody.rule.targetCategoryName).toBe("Ost");
    expect(recatBody.affectedOfferCount).toBe(1);

    // Immediately appears under Category "ost"
    const ostRes = await app.request("/api/offers?window=current&categoryId=ost");
    const ostBody = (await ostRes.json()) as OffersResponse;
    expect(ostBody.groups).toHaveLength(1);
    expect(ostBody.groups[0]?.productId).toBe(mysteryGroup!.productId);
    expect(ostBody.groups[0]?.categoryId).toBe("ost");

    // 2. Reassign an individual Offer ("Mejeriet Guldblok") to canonical Product "Lurpak Smør"
    const reassignOfferRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        offerId: goldOffer!.id,
        targetProductId: lurpakGroup!.productId,
      }),
    });
    expect(reassignOfferRes.status).toBe(201);
    const reassignOfferBody =
      (await reassignOfferRes.json()) as AliasRuleMutationResponse;
    expect(reassignOfferBody.rule.ruleType).toBe("offer_product_reassignment");
    expect(reassignOfferBody.rule.matchScope).toBe("title");
    expect(reassignOfferBody.rule.targetProductId).toBe(lurpakGroup!.productId);
    expect(reassignOfferBody.affectedOfferCount).toBe(1);

    // Immediately collapsed under Lurpak Smør (44 kr/kg Netto beats 60 kr/kg REMA)
    const afterRes = await app.request("/api/offers?window=current");
    const afterBody = (await afterRes.json()) as OffersResponse;
    expect(afterBody.groups).toHaveLength(2);
    const updatedLurpak = afterBody.groups.find(
      (g) => g.productId === lurpakGroup!.productId,
    );
    expect(updatedLurpak?.offerCount).toBe(2);
    expect(updatedLurpak?.bestOffer.chainId).toBe("netto");
    expect(updatedLurpak?.alternativeOffers[0]?.chainId).toBe("rema-1000");

    // 3. Reassign an individual Offer directly to a Category ("paalaeg-og-koel")
    const remaLurpakOffer = beforeOffers.find(
      (o) => o.externalId === "rema-mystery",
    );
    const offerCatRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        offerId: remaLurpakOffer!.id,
        targetCategoryId: "paalaeg-og-koel",
      }),
    });
    expect(offerCatRes.status).toBe(201);
    const paalaegRes = await app.request(
      "/api/offers?window=current&categoryId=paalaeg-og-koel",
    );
    const paalaegBody = (await paalaegRes.json()) as OffersResponse;
    expect(paalaegBody.groups).toHaveLength(1);
    expect(paalaegBody.groups[0]?.bestOffer.id).toBe(remaLurpakOffer!.id);

    // GET /api/alias-rules lists all 3 persisted rules
    const rulesRes = await app.request("/api/alias-rules");
    const rulesBody = (await rulesRes.json()) as AliasRulesResponse;
    expect(rulesBody.rules).toHaveLength(3);

    db.close();
  });

  it("evaluates persisted Alias Rules ahead of deterministic matching on subsequent Circular syncs so merges and recategorizations never regress", async () => {
    let currentTime = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");

    const circularsByChain: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        {
          source: "fake",
          externalId: "rema-w49",
          chainExternalId: "rema-1000",
          label: "Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          isNonFood: false,
          offerCount: 2,
          rawSnapshot: { id: "rema-w49" },
        },
      ],
      "netto": [
        {
          source: "fake",
          externalId: "netto-w49",
          chainExternalId: "netto",
          label: "Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          isNonFood: false,
          offerCount: 2,
          rawSnapshot: { id: "netto-w49" },
        },
      ],
    };

    const offersByCircular: Record<string, ExternalOffer[]> = {
      "rema-w49": [
        makeOffer({
          externalId: "rema-oat-w49",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Økologisk Havredrik Barista 1 l",
          description: "1 l",
          totalPrice: 13,
        }),
        makeOffer({
          externalId: "rema-special-w49",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Gårdens Specialitet 250 g",
          description: "250 g",
          totalPrice: 20,
        }),
      ],
      "netto-w49": [
        makeOffer({
          externalId: "netto-oatly-w49",
          circularExternalId: "netto-w49",
          chainExternalId: "netto",
          title: "Oatly iKaffe 1 l",
          description: "1 l",
          totalPrice: 15,
        }),
        makeOffer({
          externalId: "netto-gold-w49",
          circularExternalId: "netto-w49",
          chainExternalId: "netto",
          title: "Mejeriet Guldblok",
          description: "250 g",
          totalPrice: 12,
        }),
      ],
    };

    const app = createApp({
      db,
      dataSource: createFakeDataSource(
        (chainId) => circularsByChain[chainId] ?? [],
        (circularId) => offersByCircular[circularId] ?? [],
      ),
      clock: () => currentTime,
    });

    await app.request("/api/sync", { method: "POST" });

    const w49Res = await app.request("/api/offers?window=current");
    const w49Body = (await w49Res.json()) as OffersResponse;
    const havredrikGroup = w49Body.groups.find((g) =>
      g.productName.toLowerCase().includes("havredrik"),
    )!;
    const oatlyGroup = w49Body.groups.find((g) =>
      g.productName.toLowerCase().includes("oatly"),
    )!;
    const specialGroup = w49Body.groups.find((g) =>
      g.productName.toLowerCase().includes("gårdens"),
    )!;
    const w49Offers = w49Body.groups.flatMap((g) => [
      g.bestOffer,
      ...g.alternativeOffers,
    ]);
    const goldOffer = w49Offers.find((o) =>
      o.title.toLowerCase().includes("guldblok"),
    )!;

    // Persist 3 Alias Rules:
    // 1. Merge Økologisk Havredrik Barista -> Oatly iKaffe
    expect(
      (
        await app.request("/api/alias-rules/merge-products", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sourceProductId: havredrikGroup.productId,
            targetProductId: oatlyGroup.productId,
          }),
        })
      ).status,
    ).toBe(201);

    // 2. Recategorize Gårdens Specialitet -> Ost
    expect(
      (
        await app.request("/api/alias-rules/reassign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            productId: specialGroup.productId,
            targetCategoryId: "ost",
          }),
        })
      ).status,
    ).toBe(201);

    // 3. Reassign raw Offer title "Mejeriet Guldblok" -> Oatly iKaffe (test title-level rule precedence)
    expect(
      (
        await app.request("/api/alias-rules/reassign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            offerId: goldOffer.id,
            targetProductId: oatlyGroup.productId,
          }),
        })
      ).status,
    ).toBe(201);

    // Advance to Week 50 and publish brand-new Circulars with new pack sizes & casing variations
    currentTime = new Date("2026-12-07T10:00:00.000Z");
    const w50Window = {
      validFrom: "2026-12-05T23:00:00.000Z",
      validTo: "2026-12-12T22:59:59.000Z",
      publishedAt: "2026-12-02T10:00:00.000Z",
    };

    circularsByChain["rema-1000"] = [
      {
        source: "fake",
        externalId: "rema-w50",
        chainExternalId: "rema-1000",
        label: "Uge 50",
        ...w50Window,
        isNonFood: false,
        offerCount: 2,
        rawSnapshot: { id: "rema-w50" },
      },
    ];
    circularsByChain["netto"] = [
      {
        source: "fake",
        externalId: "netto-w50",
        chainExternalId: "netto",
        label: "Uge 50",
        ...w50Window,
        isNonFood: false,
        offerCount: 2,
        rawSnapshot: { id: "netto-w50" },
      },
    ];

    offersByCircular["rema-w50"] = [
      // Different pack size (1,5 l instead of 1 l) -> still matched by product_merge rule to Oatly iKaffe!
      makeOffer({
        externalId: "rema-oat-w50",
        circularExternalId: "rema-w50",
        chainExternalId: "rema-1000",
        title: "ØKOLOGISK HAVREDRIK BARISTA 1,5 l",
        description: "1,5 l",
        totalPrice: 18,
        ...w50Window,
      }),
      // Different pack size -> still gets Category "ost" from category_reassignment rule!
      makeOffer({
        externalId: "rema-special-w50",
        circularExternalId: "rema-w50",
        chainExternalId: "rema-1000",
        title: "Gårdens Specialitet 300 g",
        description: "300 g",
        totalPrice: 24,
        ...w50Window,
      }),
    ];
    offersByCircular["netto-w50"] = [
      makeOffer({
        externalId: "netto-oatly-w50",
        circularExternalId: "netto-w50",
        chainExternalId: "netto",
        title: "Oatly iKaffe",
        description: "1 l",
        totalPrice: 16,
        ...w50Window,
      }),
      // Different casing for title-level offer reassignment rule
      makeOffer({
        externalId: "netto-gold-w50",
        circularExternalId: "netto-w50",
        chainExternalId: "netto",
        title: "MEJERIET   GULDBLOK",
        description: "250 g",
        totalPrice: 11,
        ...w50Window,
      }),
    ];

    const w50SyncRes = await app.request("/api/sync", { method: "POST" });
    expect(w50SyncRes.status).toBe(200);

    const w50Res = await app.request("/api/offers?window=current");
    const w50Body = (await w50Res.json()) as OffersResponse;

    // Only 2 Product cards in Week 50: Oatly iKaffe (3 offers collapsed!) and Gårdens Specialitet (Category "ost")
    expect(w50Body.groups).toHaveLength(2);

    const w50Oatly = w50Body.groups.find(
      (g) => g.productId === oatlyGroup.productId,
    );
    expect(w50Oatly).toBeDefined();
    expect(w50Oatly?.offerCount).toBe(3);
    expect(w50Oatly?.chainCount).toBe(2);

    const w50Special = w50Body.groups.find(
      (g) => g.productId === specialGroup.productId,
    );
    expect(w50Special).toBeDefined();
    expect(w50Special?.categoryId).toBe("ost");

    db.close();
  });

  it("keeps applying a Product merge Alias Rule to a Multi-item Offer on the next sync (#83)", async () => {
    const { app, db, nextWeek } = createMultiItemFixture();
    const w49 = await syncAndListOffers(app);
    const towels = w49.find((o) => o.externalId === "livarno-towels-w49")!;
    const target = w49.find((o) => o.externalId === "netto-towels-w49")!;
    expect(
      (
        await app.request("/api/alias-rules/merge-products", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sourceProductId: towels.productId,
            targetProductId: target.productId,
          }),
        })
      ).status,
    ).toBe(201);

    nextWeek();
    const w50 = await syncAndListOffers(app);
    expect(w50.find((o) => o.externalId === "livarno-towels-w50")?.productId).toBe(target.productId);
    expect(w50.find((o) => o.externalId === "livarno-bath-w50")?.productId).not.toBe(target.productId);

    db.close();
  });

  it("reassigns one Multi-item Offer without moving other Offers that share its Brand-only title (#83)", async () => {
    const { app, db, nextWeek } = createMultiItemFixture();
    const w49 = await syncAndListOffers(app);
    const towels = w49.find((o) => o.externalId === "livarno-towels-w49")!;
    const bath = w49.find((o) => o.externalId === "livarno-bath-w49")!;
    const target = w49.find((o) => o.externalId === "netto-towels-w49")!;
    expect(
      (
        await app.request("/api/alias-rules/reassign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ offerId: towels.id, targetProductId: target.productId }),
        })
      ).status,
    ).toBe(201);

    const afterRule = await syncAndListOffers(app);
    expect(afterRule.find((o) => o.externalId === "livarno-towels-w49")?.productId).toBe(target.productId);
    expect(afterRule.find((o) => o.externalId === "livarno-bath-w49")?.productId).toBe(bath.productId);

    nextWeek();
    const w50 = await syncAndListOffers(app);
    expect(w50.find((o) => o.externalId === "livarno-towels-w50")?.productId).toBe(target.productId);
    expect(w50.find((o) => o.externalId === "livarno-bath-w50")?.productId).not.toBe(target.productId);

    db.close();
  });

  it("deletes a saved Alias Rule via DELETE /api/alias-rules/:id so future syncs stop applying it, and preserves transitive Product merges", async () => {
    let currentTime = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");

    const circularsByChain: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        {
          source: "fake",
          externalId: "rema-w49",
          chainExternalId: "rema-1000",
          label: "Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          isNonFood: false,
          offerCount: 3,
          rawSnapshot: { id: "rema-w49" },
        },
      ],
    };

    const offersByCircular: Record<string, ExternalOffer[]> = {
      "rema-w49": [
        makeOffer({
          externalId: "offer-a",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Alpro Barista Havredrik",
          description: "1 l",
          totalPrice: 14,
        }),
        makeOffer({
          externalId: "offer-b",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Naturli Havredrik Barista",
          description: "1 l",
          totalPrice: 15,
        }),
        makeOffer({
          externalId: "offer-c",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Oatly iKaffe",
          description: "1 l",
          totalPrice: 16,
        }),
      ],
    };

    const app = createApp({
      db,
      dataSource: createFakeDataSource(
        (chainId) => circularsByChain[chainId] ?? [],
        (circularId) => offersByCircular[circularId] ?? [],
      ),
      clock: () => currentTime,
    });

    await app.request("/api/sync", { method: "POST" });
    const w49Body = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;
    expect(w49Body.groups).toHaveLength(3);

    const groupA = w49Body.groups.find((g) =>
      g.productName.toLowerCase().includes("alpro"),
    )!;
    const groupB = w49Body.groups.find((g) =>
      g.productName.toLowerCase().includes("naturli"),
    )!;
    const groupC = w49Body.groups.find((g) =>
      g.productName.toLowerCase().includes("oatly"),
    )!;

    // Transitive merge: A -> B, then B -> C
    const mergeAB = (await (
      await app.request("/api/alias-rules/merge-products", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceProductId: groupA.productId,
          targetProductId: groupB.productId,
        }),
      })
    ).json()) as AliasRuleMutationResponse;

    const mergeBC = (await (
      await app.request("/api/alias-rules/merge-products", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceProductId: groupB.productId,
          targetProductId: groupC.productId,
        }),
      })
    ).json()) as AliasRuleMutationResponse;

    // Both rules now point to C
    const rulesBeforeDelete = (await (
      await app.request("/api/alias-rules")
    ).json()) as AliasRulesResponse;
    expect(rulesBeforeDelete.rules).toHaveLength(2);
    expect(
      rulesBeforeDelete.rules.every((r) => r.targetProductId === groupC.productId),
    ).toBe(true);

    // Invalid ID returns 400, non-existent ID returns 404
    expect((await app.request("/api/alias-rules/not-a-number", { method: "DELETE" })).status).toBe(400);
    expect((await app.request("/api/alias-rules/999999", { method: "DELETE" })).status).toBe(404);

    // Delete mergeBC rule (keep mergeAB rule pointing to C)
    const deleteRes = await app.request(`/api/alias-rules/${mergeBC.rule.id}`, {
      method: "DELETE",
    });
    expect(deleteRes.status).toBe(200);
    expect(await deleteRes.json()).toEqual({
      deleted: true,
      id: mergeBC.rule.id,
    });

    const rulesAfterDelete = (await (
      await app.request("/api/alias-rules")
    ).json()) as AliasRulesResponse;
    expect(rulesAfterDelete.rules).toHaveLength(1);
    expect(rulesAfterDelete.rules[0]?.id).toBe(mergeAB.rule.id);

    // Next week: A still merges into C (rule kept), while B becomes its own Product again (rule deleted!)
    currentTime = new Date("2026-12-07T10:00:00.000Z");
    const w50Window = {
      validFrom: "2026-12-05T23:00:00.000Z",
      validTo: "2026-12-12T22:59:59.000Z",
      publishedAt: "2026-12-02T10:00:00.000Z",
    };
    circularsByChain["rema-1000"] = [
      {
        source: "fake",
        externalId: "rema-w50",
        chainExternalId: "rema-1000",
        label: "Uge 50",
        ...w50Window,
        isNonFood: false,
        offerCount: 3,
        rawSnapshot: { id: "rema-w50" },
      },
    ];
    offersByCircular["rema-w50"] = [
      makeOffer({
        externalId: "offer-a-w50",
        circularExternalId: "rema-w50",
        chainExternalId: "rema-1000",
        title: "Alpro Barista Havredrik 1 l",
        description: "1 l",
        totalPrice: 13,
        ...w50Window,
      }),
      makeOffer({
        externalId: "offer-b-w50",
        circularExternalId: "rema-w50",
        chainExternalId: "rema-1000",
        title: "Naturli Havredrik Barista 1 l",
        description: "1 l",
        totalPrice: 14,
        ...w50Window,
      }),
      makeOffer({
        externalId: "offer-c-w50",
        circularExternalId: "rema-w50",
        chainExternalId: "rema-1000",
        title: "Oatly iKaffe 1 l",
        description: "1 l",
        totalPrice: 16,
        ...w50Window,
      }),
    ];

    await app.request("/api/sync", { method: "POST" });

    const w50Body = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;
    expect(w50Body.groups).toHaveLength(2);
    const w50Oatly = w50Body.groups.find((g) => g.productId === groupC.productId);
    expect(w50Oatly?.offerCount).toBe(2);
    const w50Naturli = w50Body.groups.find((g) =>
      g.productName.toLowerCase().includes("naturli"),
    );
    expect(w50Naturli?.offerCount).toBe(1);

    db.close();
  });

  it("preserves and re-points Product Watches and Shopping List entries when merging Products or reassigning Offers/Categories", async () => {
    let currentTime = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");

    const circularsByChain: Record<string, ExternalCircular[]> = {
      "rema-1000": [
        {
          source: "fake",
          externalId: "rema-w49",
          chainExternalId: "rema-1000",
          label: "Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          isNonFood: false,
          offerCount: 2,
          rawSnapshot: { id: "rema-w49" },
        },
      ],
      "netto": [
        {
          source: "fake",
          externalId: "netto-w49",
          chainExternalId: "netto",
          label: "Uge 49",
          validFrom: "2026-11-28T23:00:00.000Z",
          validTo: "2026-12-05T22:59:59.000Z",
          publishedAt: "2026-11-25T10:00:00.000Z",
          isNonFood: false,
          offerCount: 2,
          rawSnapshot: { id: "netto-w49" },
        },
      ],
    };

    const offersByCircular: Record<string, ExternalOffer[]> = {
      "rema-w49": [
        makeOffer({
          externalId: "rema-oat",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Økologisk Havredrik Barista",
          description: "1 l",
          totalPrice: 15,
        }),
        makeOffer({
          externalId: "rema-gold",
          circularExternalId: "rema-w49",
          chainExternalId: "rema-1000",
          title: "Mejeriet Guldblok",
          description: "250 g",
          totalPrice: 12,
        }),
      ],
      "netto-w49": [
        makeOffer({
          externalId: "netto-oatly",
          circularExternalId: "netto-w49",
          chainExternalId: "netto",
          title: "Oatly iKaffe",
          description: "1 l",
          totalPrice: 12,
        }),
        makeOffer({
          externalId: "netto-lurpak",
          circularExternalId: "netto-w49",
          chainExternalId: "netto",
          title: "Lurpak Smør",
          description: "200 g",
          totalPrice: 11,
        }),
      ],
    };

    const app = createApp({
      db,
      dataSource: createFakeDataSource(
        (chainId) => circularsByChain[chainId] ?? [],
        (circularId) => offersByCircular[circularId] ?? [],
      ),
      clock: () => currentTime,
    });

    await app.request("/api/sync", { method: "POST" });

    const beforeOffers = (await (
      await app.request("/api/offers?window=current")
    ).json()) as OffersResponse;

    const havredrikGroup = beforeOffers.groups.find((g) =>
      g.productName.toLowerCase().includes("havredrik"),
    )!;
    const oatlyGroup = beforeOffers.groups.find((g) =>
      g.productName.toLowerCase().includes("oatly"),
    )!;
    const guldblokGroup = beforeOffers.groups.find((g) =>
      g.productName.toLowerCase().includes("guldblok"),
    )!;
    const lurpakGroup = beforeOffers.groups.find((g) =>
      g.productName.toLowerCase().includes("lurpak"),
    )!;

    // 1. Create a Product Watch on source Product ("Økologisk Havredrik Barista")
    const watchRes = await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Billig havredrik",
        targetType: "product",
        targetProductId: havredrikGroup.productId,
        conditionType: "max_unit_price",
        thresholdValue: 13,
        thresholdUnit: "l",
      }),
    });
    expect(watchRes.status).toBe(201);
    const createdWatch = (await watchRes.json()) as WatchDto;

    // Also create a Product Watch on Mejeriet Guldblok (which will be orphaned by offer reassignment)
    const orphanWatchRes = await app.request("/api/watches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Guldblok watch",
        targetType: "product",
        targetProductId: guldblokGroup.productId,
        conditionType: "any",
      }),
    });
    expect(orphanWatchRes.status).toBe(201);
    const orphanWatch = (await orphanWatchRes.json()) as WatchDto;

    // 2. Add source offers to Shopping List
    const addHavreRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "offer",
        selectedOfferId: havredrikGroup.bestOffer.id,
      }),
    });
    expect(addHavreRes.status).toBe(201);
    const havreEntry = (await addHavreRes.json()) as ShoppingListEntryDto;

    const addGuldRes = await app.request("/api/shopping-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "offer",
        selectedOfferId: guldblokGroup.bestOffer.id,
      }),
    });
    expect(addGuldRes.status).toBe(201);
    const guldEntry = (await addGuldRes.json()) as ShoppingListEntryDto;

    // 3. Merge Havredrik -> Oatly iKaffe
    const mergeRes = await app.request("/api/alias-rules/merge-products", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceProductId: havredrikGroup.productId,
        targetProductId: oatlyGroup.productId,
      }),
    });
    expect(mergeRes.status).toBe(201);

    // Watch must be re-pointed to oatlyGroup.productId (NOT null!) and remain patchable
    const watchesAfterMerge = (await (
      await app.request("/api/watches")
    ).json()) as WatchesResponse;
    const mergedWatch = watchesAfterMerge.watches.find(
      (w) => w.id === createdWatch.id,
    );
    expect(mergedWatch?.targetProductId).toBe(oatlyGroup.productId);
    expect(mergedWatch?.targetProductName).toBe(oatlyGroup.productName);

    const patchAfterMerge = await app.request(
      `/api/watches/${createdWatch.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Billig havredrik opdateret" }),
      },
    );
    expect(patchAfterMerge.status).toBe(200);

    // Shopping List entry must have persisted product_id re-pointed to oatlyGroup.productId
    const rawListRow = db.sqlite
      .prepare("SELECT product_id, category_id FROM shopping_list_entries WHERE id = ?")
      .get(havreEntry.id) as { product_id: string | null; category_id: string | null };
    expect(rawListRow.product_id).toBe(oatlyGroup.productId);
    expect(rawListRow.category_id).toBe(oatlyGroup.categoryId);

    // Trip Plan sees cheaper competing Netto Oatly offer (12 kr) for the Shopping List entry
    const tripRes = await app.request("/api/trip-plan/optimize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        eligibleChainIds: ["netto"],
        maxChains: 1,
      }),
    });
    expect(tripRes.status).toBe(200);
    const tripBody = (await tripRes.json()) as OptimizeTripPlanResponse;
    expect(
      tripBody.recommendedPlan?.chainGroups[0]?.entries.some(
        (e) => e.shoppingListEntryId === havreEntry.id && e.assignedOffer.totalPrice === 12,
      ),
    ).toBe(true);

    // Reassign Product Oatly iKaffe to Category "drikkevarer" -> updates shopping_list_entries.category_id
    const recatRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        productId: oatlyGroup.productId,
        targetCategoryId: "drikkevarer",
      }),
    });
    expect(recatRes.status).toBe(201);
    const rawListAfterRecat = db.sqlite
      .prepare("SELECT category_id FROM shopping_list_entries WHERE id = ?")
      .get(havreEntry.id) as { category_id: string | null };
    expect(rawListAfterRecat.category_id).toBe("drikkevarer");

    // Reassign Offer "Mejeriet Guldblok" -> Lurpak Smør (orphans Mejeriet Guldblok Product)
    const offerReassignRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        offerId: guldblokGroup.bestOffer.id,
        targetProductId: lurpakGroup.productId,
      }),
    });
    expect(offerReassignRes.status).toBe(201);

    // Watch on orphaned Product must be re-pointed to lurpakGroup.productId, NOT nulled
    const watchesAfterOrphan = (await (
      await app.request("/api/watches")
    ).json()) as WatchesResponse;
    const repointedOrphanWatch = watchesAfterOrphan.watches.find(
      (w) => w.id === orphanWatch.id,
    );
    expect(repointedOrphanWatch?.targetProductId).toBe(lurpakGroup.productId);

    // Shopping List entry for guldblok must have updated product_id and category_id
    const listAfterOrphan = (await (
      await app.request("/api/shopping-list")
    ).json()) as ShoppingListResponse;
    const updatedGuldEntry = listAfterOrphan.entries.find(
      (e) => e.id === guldEntry.id,
    );
    expect(updatedGuldEntry?.productId).toBe(lurpakGroup.productId);
    const rawGuldRow = db.sqlite
      .prepare("SELECT product_id, category_id FROM shopping_list_entries WHERE id = ?")
      .get(guldEntry.id) as { product_id: string | null; category_id: string | null };
    expect(rawGuldRow.product_id).toBe(lurpakGroup.productId);
    expect(rawGuldRow.category_id).toBe(lurpakGroup.categoryId);

    // Next sync: merged Product Watch continues matching target Product offers (Netto Oatly 12 kr/l <= 13 kr/l)
    await app.request("/api/sync", { method: "POST" });
    const matchesAfterSync = (await (
      await app.request("/api/watch-matches")
    ).json()) as WatchMatchesResponse;
    expect(
      matchesAfterSync.matches.some(
        (m) =>
          m.watchId === createdWatch.id &&
          m.offer.productId === oatlyGroup.productId,
      ),
    ).toBe(true);
    expect(
      matchesAfterSync.matches.some(
        (m) =>
          m.watchId === orphanWatch.id &&
          m.offer.productId === lurpakGroup.productId,
      ),
    ).toBe(true);

    db.close();
  });

  it("updates offers.is_non_food immediately when reassigning Category via Alias Rule and preserves the Alias Rule across sync (#12)", async () => {
    const now = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");
    const app = createApp({
      db,
      clock: () => now,
      dataSource: createFakeDataSource(
        (chainExternalId) =>
          chainExternalId === "lidl"
            ? [
                {
                  source: "fake",
                  externalId: "lidl-w50",
                  chainExternalId: "lidl",
                  label: "Lidl avis (uge 50)",
                  validFrom: "2026-11-28T23:00:00.000Z",
                  validTo: "2026-12-05T22:59:59.000Z",
                  publishedAt: "2026-11-25T10:00:00.000Z",
                  isNonFood: false,
                  offerCount: 1,
                  rawSnapshot: { id: "lidl-w50" },
                },
              ]
            : [],
        (circularExternalId) =>
          circularExternalId === "lidl-w50"
            ? [
                makeOffer({
                  externalId: "lidl-rice-cooker",
                  circularExternalId: "lidl-w50",
                  chainExternalId: "lidl",
                  title: "SILVERCREST Riskoger",
                  totalPrice: 149,
                }),
              ]
            : [],
      ),
    });

    await app.request("/api/sync", { method: "POST" });

    const initialHidden = (await (
      await app.request("/api/offers?window=current&includeNonFood=false")
    ).json()) as OffersResponse;
    expect(initialHidden.groups).toHaveLength(0);

    const initialWithNonFood = (await (
      await app.request("/api/offers?window=current&includeNonFood=true")
    ).json()) as OffersResponse;
    const targetOffer = initialWithNonFood.groups[0]?.bestOffer;
    expect(targetOffer).toBeDefined();
    if (!targetOffer) {
      throw new Error("Expected nonfood offer to be returned");
    }
    expect(targetOffer.categoryId).toBe("nonfood-og-diverse");
    expect(targetOffer.isNonFood).toBe(true);

    // Reassign to visible grocery Category -> immediately sets is_non_food = 0
    const reassignRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        offerId: targetOffer.id,
        targetCategoryId: "husholdning",
      }),
    });
    expect(reassignRes.status).toBe(201);

    const visibleAfterReassign = (await (
      await app.request("/api/offers?window=current&includeNonFood=false")
    ).json()) as OffersResponse;
    expect(visibleAfterReassign.groups).toHaveLength(1);
    expect(visibleAfterReassign.groups[0]?.bestOffer.categoryId).toBe("husholdning");
    expect(visibleAfterReassign.groups[0]?.bestOffer.isNonFood).toBe(false);

    // Subsequent sync preserves the Alias Rule category reassignment
    await app.request("/api/sync", { method: "POST" });
    const visibleAfterSync = (await (
      await app.request("/api/offers?window=current&includeNonFood=false")
    ).json()) as OffersResponse;
    expect(visibleAfterSync.groups).toHaveLength(1);
    expect(visibleAfterSync.groups[0]?.bestOffer.categoryId).toBe("husholdning");
    expect(visibleAfterSync.groups[0]?.bestOffer.isNonFood).toBe(false);

    // Reassign back to nonfood-og-diverse -> immediately sets is_non_food = 1
    const reassignBackRes = await app.request("/api/alias-rules/reassign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        offerId: targetOffer.id,
        targetCategoryId: "nonfood-og-diverse",
      }),
    });
    expect(reassignBackRes.status).toBe(201);

    const hiddenAgain = (await (
      await app.request("/api/offers?window=current&includeNonFood=false")
    ).json()) as OffersResponse;
    expect(hiddenAgain.groups).toHaveLength(0);

    db.close();
  });

  it("rejects null, array, and non-object JSON payloads with 400 instead of 500 across mutation endpoints", async () => {
    const now = new Date("2026-11-30T10:00:00.000Z");
    const db = createDatabase(":memory:");
    const app = createApp({
      db,
      dataSource: createFakeDataSource(
        () => [],
        () => [],
      ),
      clock: () => now,
    });

    const endpoints: Array<{ method: string; path: string }> = [
      { method: "PATCH", path: "/api/settings" },
      { method: "POST", path: "/api/alias-rules/merge-products" },
      { method: "POST", path: "/api/alias-rules/reassign" },
      { method: "POST", path: "/api/shopping-list" },
      { method: "POST", path: "/api/watches" },
      { method: "POST", path: "/api/trip-plan/optimize" },
    ];

    for (const endpoint of endpoints) {
      for (const rawBody of ["null", "[]", "\"string\"", "123"]) {
        const res = await app.request(endpoint.path, {
          method: endpoint.method,
          headers: { "content-type": "application/json" },
          body: rawBody,
        });
        expect(res.status, `${endpoint.method} ${endpoint.path} ${rawBody}`).toBe(400);
      }
    }

    db.close();
  });
});
