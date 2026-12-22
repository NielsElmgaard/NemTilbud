import { desc, eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type {
  AliasRuleDto,
  AliasRuleMatchScope,
  AliasRuleMutationResponse,
  AliasRuleType,
  AssignItemTypeRequest,
  DeleteAliasRuleResponse,
  MergeProductsRequest,
  ReassignAliasRuleRequest,
} from "../../shared/types.js";
import {
  type AppDatabase,
  batchInChunks,
  chunkArray,
  getAffectedRows,
} from "../db/database.js";
import {
  linkedProductIdsColumn,
  linkOffersOfProductTo,
  offersLinkedOnlyTo,
  parseLinkedProductIds,
  primaryLinkedProduct,
  replaceOfferProductLinks,
} from "../db/offer-product-links.js";
import {
  aliasRules,
  categories,
  circulars,
  itemTypes,
  offerProducts,
  offers,
  products,
  shoppingListEntries,
  watches,
} from "../db/schema.js";
import type { Clock } from "../ingestion/circular-data-source.js";
import {
  alternativeTitles,
  classifyAlternatives,
} from "../matching/alternative-offers.js";
import {
  classifyOfferCategory,
  computeOfferNormalizedKey,
  isNonFoodCategory,
  type OfferClassifier,
} from "../matching/offer-classifier.js";
import {
  offerAliasKeys,
  offerAliasTitleKey,
  type PersistedAliasRuleRecord,
} from "./alias-rule-keys.js";
import {
  AliasRuleOfferClassifier,
  offerProductTitles,
} from "./alias-rule-offer-classifier.js";

export class AliasRuleValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AliasRuleValidationError";
  }
}

export class AliasRuleNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AliasRuleNotFoundError";
  }
}

function parseExtraKeys(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export class AliasRulesService {
  private readonly db: AppDatabase;
  private readonly clock: Clock;
  private readonly baseClassifier: OfferClassifier | undefined;

  constructor(options: {
    db: AppDatabase;
    clock: Clock;
    /** The classifier sync uses under the Alias Rules, if not the default. */
    classifier?: OfferClassifier;
  }) {
    this.db = options.db;
    this.clock = options.clock;
    this.baseClassifier = options.classifier;
  }

  async listRules(): Promise<AliasRuleDto[]> {
    const rows = await this.db.db
      .select({
        rule: aliasRules,
        targetProduct: products,
        targetCategory: categories,
        targetItemType: itemTypes,
      })
      .from(aliasRules)
      .leftJoin(products, eq(aliasRules.targetProductId, products.id))
      .leftJoin(categories, eq(aliasRules.targetCategoryId, categories.id))
      .leftJoin(itemTypes, eq(aliasRules.targetItemTypeId, itemTypes.id))
      .orderBy(desc(aliasRules.updatedAt), desc(aliasRules.id))
      .all();

    return rows.map((row) => ({
      id: row.rule.id,
      ruleType: row.rule.ruleType as AliasRuleType,
      matchScope: row.rule.matchScope as AliasRuleMatchScope,
      matchKey: row.rule.matchKey,
      sourceLabel: row.rule.sourceLabel,
      sourceProductId: row.rule.sourceProductId,
      targetProductId: row.rule.targetProductId,
      targetProductName: row.targetProduct?.name ?? null,
      targetCategoryId: row.rule.targetCategoryId,
      targetCategoryName: row.targetCategory?.name ?? null,
      targetItemTypeId: row.rule.targetItemTypeId,
      targetItemTypeName: row.targetItemType?.name ?? null,
      createdAt: row.rule.createdAt,
      updatedAt: row.rule.updatedAt,
    }));
  }

  async getRuleById(id: number): Promise<AliasRuleDto | null> {
    const row = await this.db.db
      .select({
        rule: aliasRules,
        targetProduct: products,
        targetCategory: categories,
        targetItemType: itemTypes,
      })
      .from(aliasRules)
      .leftJoin(products, eq(aliasRules.targetProductId, products.id))
      .leftJoin(categories, eq(aliasRules.targetCategoryId, categories.id))
      .leftJoin(itemTypes, eq(aliasRules.targetItemTypeId, itemTypes.id))
      .where(eq(aliasRules.id, id))
      .get();

    if (!row) {
      return null;
    }

    return {
      id: row.rule.id,
      ruleType: row.rule.ruleType as AliasRuleType,
      matchScope: row.rule.matchScope as AliasRuleMatchScope,
      matchKey: row.rule.matchKey,
      sourceLabel: row.rule.sourceLabel,
      sourceProductId: row.rule.sourceProductId,
      targetProductId: row.rule.targetProductId,
      targetProductName: row.targetProduct?.name ?? null,
      targetCategoryId: row.rule.targetCategoryId,
      targetCategoryName: row.targetCategory?.name ?? null,
      targetItemTypeId: row.rule.targetItemTypeId,
      targetItemTypeName: row.targetItemType?.name ?? null,
      createdAt: row.rule.createdAt,
      updatedAt: row.rule.updatedAt,
    };
  }

  async getPersistedRules(): Promise<PersistedAliasRuleRecord[]> {
    const rows = await this.db.db
      .select()
      .from(aliasRules)
      .orderBy(desc(aliasRules.updatedAt), desc(aliasRules.id))
      .all();

    return rows.map((row) => ({
      id: row.id,
      ruleType: row.ruleType as AliasRuleType,
      matchScope: row.matchScope as AliasRuleMatchScope,
      matchKey: row.matchKey,
      extraMatchKeys: parseExtraKeys(row.extraMatchKeysJson),
      sourceLabel: row.sourceLabel,
      sourceProductId: row.sourceProductId,
      targetProductId: row.targetProductId,
      targetCategoryId: row.targetCategoryId,
      targetItemTypeId: row.targetItemTypeId,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }

  async mergeProducts(
    req: MergeProductsRequest,
  ): Promise<AliasRuleMutationResponse> {
    if (!req || typeof req !== "object" || Array.isArray(req)) {
      throw new AliasRuleValidationError("Ugyldig forespørgsel.");
    }
    const sourceProductId =
      typeof req.sourceProductId === "string" ? req.sourceProductId.trim() : "";
    const targetProductId =
      typeof req.targetProductId === "string" ? req.targetProductId.trim() : "";

    if (!sourceProductId || !targetProductId) {
      throw new AliasRuleValidationError(
        "Både sourceProductId og targetProductId skal angives.",
      );
    }

    if (sourceProductId === targetProductId) {
      throw new AliasRuleValidationError(
        "Et produkt kan ikke sammensmeltes med sig selv.",
      );
    }

    const nowIso = this.clock().toISOString();

    const sourceProduct = await this.db.db
      .select()
      .from(products)
      .where(eq(products.id, sourceProductId))
      .get();

    if (!sourceProduct) {
      throw new AliasRuleNotFoundError(
        `Produktet '${sourceProductId}' blev ikke fundet.`,
      );
    }

    const targetProduct = await this.db.db
      .select()
      .from(products)
      .where(eq(products.id, targetProductId))
      .get();

    if (!targetProduct) {
      throw new AliasRuleNotFoundError(
        `Målproduktet '${targetProductId}' blev ikke fundet.`,
      );
    }

    const sourceOffers = await this.db.db
      .select({
        id: offers.id,
        title: offers.title,
        description: offers.description,
        isNonFood: offers.isNonFood,
      })
      .from(offers)
      // An Alternative Offer is not moved, only relinked below (ADR-0010)
      .where(
        inArray(offers.id, offersLinkedOnlyTo(this.db.db, sourceProduct.id)),
      )
      .all();

    const validCategoryIds = new Set(
      (
        await this.db.db.select({ id: categories.id }).from(categories).all()
      ).map((c) => c.id),
    );
    const extraKeysSet = new Set<string>();
    const addExtraKey = (key: string) => {
      if (key && key !== sourceProduct.normalizedKey) {
        extraKeysSet.add(key);
      }
    };
    for (const offer of sourceOffers) {
      addExtraKey(offerAliasTitleKey(offer.title, offer.description));
      addExtraKey(
        computeOfferNormalizedKey(
          offer.title,
          offer.description,
          classifyOfferCategory(
            offer.title,
            offer.description,
            offer.isNonFood,
            validCategoryIds,
          ),
        ).normalizedKey,
      );
    }

    for (const key of await this.alternativeKeysOf(sourceProduct.id)) {
      addExtraKey(key);
    }

    const sourceOfferIds = sourceOffers.map((o) => o.id);
    const extraMatchKeysJson = JSON.stringify([...extraKeysSet]);

    const selectedOfferUpdates = chunkArray(sourceOfferIds).map((chunk) =>
      this.db.db
        .update(shoppingListEntries)
        .set({
          productId: targetProduct.id,
          categoryId: targetProduct.categoryId,
          updatedAt: nowIso,
        })
        .where(inArray(shoppingListEntries.selectedOfferId, chunk)),
    );

    const upsertRuleStatement = this.buildUpsertRuleStatement({
      ruleType: "product_merge",
      matchScope: "product_key",
      matchKey: sourceProduct.normalizedKey,
      extraMatchKeysJson,
      sourceLabel: sourceProduct.name,
      sourceProductId: sourceProduct.id,
      targetProductId: targetProduct.id,
      targetCategoryId: null,
      targetItemTypeId: null,
      nowIso,
    });

    const statements: BatchItem<"sqlite">[] = [
      // Re-link all existing Offers (active, upcoming, and expired historical) to target Product
      this.db.db
        .update(offers)
        .set({
          categoryId: targetProduct.categoryId,
          isNonFood: isNonFoodCategory(targetProduct.categoryId),
          brand: targetProduct.brand,
        })
        .where(
          inArray(offers.id, offersLinkedOnlyTo(this.db.db, sourceProduct.id)),
        ),
      // Re-point any existing Alias Rules that targeted sourceProduct so transitive merges stay valid
      this.db.db
        .update(aliasRules)
        .set({
          targetProductId: targetProduct.id,
          updatedAt: nowIso,
        })
        .where(eq(aliasRules.targetProductId, sourceProduct.id)),
      // Re-point Product Watches targeting sourceProduct before deleting sourceProduct
      this.db.db
        .update(watches)
        .set({
          targetProductId: targetProduct.id,
          updatedAt: nowIso,
        })
        .where(eq(watches.targetProductId, sourceProduct.id)),
      // Re-point Shopping List entries linked to sourceProduct or any of its Offers
      this.db.db
        .update(shoppingListEntries)
        .set({
          productId: targetProduct.id,
          categoryId: targetProduct.categoryId,
          updatedAt: nowIso,
        })
        .where(eq(shoppingListEntries.productId, sourceProduct.id)),
      ...selectedOfferUpdates,
      upsertRuleStatement,
      // Link the Offers to the target Product, keeping an Alternative Offer's
      // other Products; deleting sourceProduct then drops their old link
      ...(await linkOffersOfProductTo(
        this.db.db,
        sourceProduct.id,
        targetProduct.id,
      )),
      // Remove merged source Product row now that all Offers & rules have been moved
      this.db.db
        .delete(products)
        .where(eq(products.id, sourceProduct.id)),
      // Bump target Product updatedAt
      this.db.db
        .update(products)
        .set({ updatedAt: nowIso })
        .where(eq(products.id, targetProduct.id)),
    ];

    return this.executeRuleMutationBatch({
      statements,
      offerUpdateIndices: [0],
      upsertRuleIndex: 4 + selectedOfferUpdates.length,
      targetProductId: targetProduct.id,
      targetCategoryId: targetProduct.categoryId,
    });
  }

  /**
   * The Alias Rule keys of the alternatives linked to a Product, also those
   * that only resemble it. A link does not say which alternative it comes
   * from, so the alternatives of every Alternative Offer linked to the
   * Product are classified again, as the next sync would (#156).
   */
  private async alternativeKeysOf(productId: string): Promise<string[]> {
    const linkedOffers = await this.db.db
      .select({
        title: offers.title,
        description: offers.description,
        chainId: offers.chainId,
        listedInNonFoodCircular: offers.listedInNonFoodCircular,
        circularIsNonFood: circulars.isNonFood,
      })
      .from(offerProducts)
      .innerJoin(offers, eq(offers.id, offerProducts.offerId))
      .innerJoin(circulars, eq(circulars.id, offers.circularId))
      .where(eq(offerProducts.productId, productId))
      .all();
    const alternativeOffers = linkedOffers.filter(
      (offer) => alternativeTitles(offer.title, offer.description).length > 1,
    );
    if (alternativeOffers.length === 0) {
      return [];
    }
    const rules = await this.getPersistedRules();
    const existingProducts = await this.db.db
      .select({
        id: products.id,
        name: products.name,
        normalizedKey: products.normalizedKey,
        brand: products.brand,
        categoryId: products.categoryId,
      })
      .from(products)
      .all();
    const allCategories = await this.db.db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .all();
    const classifier = new AliasRuleOfferClassifier({
      loadRules: () => rules,
      baseClassifier: this.baseClassifier,
    });

    return alternativeOffers.flatMap((offer) => {
      const titles = offerProductTitles(
        rules,
        offer.title,
        offer.description,
        existingProducts,
      );
      if (titles.length < 2) {
        return [];
      }
      return classifyAlternatives(
        classifier,
        {
          title: offer.title,
          description: offer.description,
          isNonFood: offer.listedInNonFoodCircular || offer.circularIsNonFood,
          chainId: offer.chainId,
          existingProducts,
          categories: allCategories,
        },
        titles,
      )
        .filter(({ classification }) => classification.productId === productId)
        .flatMap(({ input }) => {
          const { titleKey, productKey } = offerAliasKeys(input);
          return [titleKey, productKey];
        });
    });
  }

  async reassign(
    req: ReassignAliasRuleRequest,
  ): Promise<AliasRuleMutationResponse> {
    if (!req || typeof req !== "object" || Array.isArray(req)) {
      throw new AliasRuleValidationError("Ugyldig forespørgsel.");
    }
    const offerId =
      typeof req.offerId === "string" ? req.offerId.trim() : "";
    const productId =
      typeof req.productId === "string" ? req.productId.trim() : "";
    const targetProductId =
      typeof req.targetProductId === "string" ? req.targetProductId.trim() : "";
    const targetCategoryId =
      typeof req.targetCategoryId === "string"
        ? req.targetCategoryId.trim()
        : "";

    if (!offerId && !productId) {
      throw new AliasRuleValidationError(
        "Enten offerId eller productId skal angives.",
      );
    }

    if (!targetProductId && !targetCategoryId) {
      throw new AliasRuleValidationError(
        "Enten targetProductId eller targetCategoryId skal angives.",
      );
    }

    // Reassigning a Product to another canonical Product delegates to mergeProducts
    if (!offerId && productId && targetProductId) {
      if (productId === targetProductId && !targetCategoryId) {
        throw new AliasRuleValidationError(
          "Et produkt kan ikke flyttes til sig selv.",
        );
      }
      if (productId !== targetProductId) {
        const merged = await this.mergeProducts({
          sourceProductId: productId,
          targetProductId,
        });
        if (targetCategoryId) {
          return this.reassign({
            productId: targetProductId,
            targetCategoryId,
          });
        }
        return merged;
      }
    }

    const nowIso = this.clock().toISOString();

    if (targetCategoryId) {
      const categoryRow = await this.db.db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.id, targetCategoryId))
        .get();
      if (!categoryRow) {
        throw new AliasRuleNotFoundError(
          `Kategorien '${targetCategoryId}' blev ikke fundet.`,
        );
      }
    }

    const targetProduct = targetProductId
      ? await this.db.db
          .select()
          .from(products)
          .where(eq(products.id, targetProductId))
          .get()
      : undefined;

    if (targetProductId && !targetProduct) {
      throw new AliasRuleNotFoundError(
        `Målproduktet '${targetProductId}' blev ikke fundet.`,
      );
    }

    // Branch A: Product-level Category reassignment
    if (!offerId && productId) {
      const sourceProduct = await this.db.db
        .select()
        .from(products)
        .where(eq(products.id, productId))
        .get();

      if (!sourceProduct) {
        throw new AliasRuleNotFoundError(
          `Produktet '${productId}' blev ikke fundet.`,
        );
      }

      const statements: BatchItem<"sqlite">[] = [
        this.db.db
          .update(products)
          .set({
            categoryId: targetCategoryId,
            updatedAt: nowIso,
          })
          .where(eq(products.id, sourceProduct.id)),
        this.db.db
          .update(offers)
          .set({
            categoryId: targetCategoryId,
            isNonFood: isNonFoodCategory(targetCategoryId),
          })
          .where(
            inArray(offers.id, offersLinkedOnlyTo(this.db.db, sourceProduct.id)),
          ),
        this.db.db
          .update(shoppingListEntries)
          .set({
            categoryId: targetCategoryId,
            updatedAt: nowIso,
          })
          .where(eq(shoppingListEntries.productId, sourceProduct.id)),
        this.buildUpsertRuleStatement({
          ruleType: "category_reassignment",
          matchScope: "product_key",
          matchKey: sourceProduct.normalizedKey,
          sourceLabel: sourceProduct.name,
          sourceProductId: sourceProduct.id,
          targetProductId: sourceProduct.id,
          targetCategoryId,
          targetItemTypeId: null,
          nowIso,
        }),
      ];

      return this.executeRuleMutationBatch({
        statements,
        offerUpdateIndices: [1],
        upsertRuleIndex: 3,
        targetProductId: sourceProduct.id,
        targetCategoryId,
      });
    }

    // Branch B: Offer-level reassignment (to canonical Product and/or Category)
    const sourceOffer = await this.db.db
      .select({
        id: offers.id,
        title: offers.title,
        description: offers.description,
      })
      .from(offers)
      .where(eq(offers.id, offerId))
      .get();

    if (!sourceOffer) {
      throw new AliasRuleNotFoundError(
        `Tilbuddet '${offerId}' blev ikke fundet.`,
      );
    }

    const normalizedTitle = offerAliasTitleKey(
      sourceOffer.title,
      sourceOffer.description,
    );
    const allOffers = (
      await this.db.db
        .select({
          id: offers.id,
          title: offers.title,
          description: offers.description,
          productIdsJson: linkedProductIdsColumn,
          categoryId: offers.categoryId,
        })
        .from(offers)
        .all()
    ).map(({ productIdsJson, ...row }) => ({
      ...row,
      productIds: parseLinkedProductIds(productIdsJson),
    }));
    const sourceProductId =
      primaryLinkedProduct(
        allOffers.find((row) => row.id === sourceOffer.id)?.productIds ?? [],
      ) ?? null;

    const matchingOffers = allOffers.filter(
      (row) =>
        row.id === sourceOffer.id ||
        offerAliasTitleKey(row.title, row.description) === normalizedTitle,
    );
    const matchingOfferIds = matchingOffers.map((row) => row.id);
    const matchingOfferIdSet = new Set(matchingOfferIds);
    const previousProductIds = new Set(
      matchingOffers.flatMap((row) => row.productIds),
    );

    if (targetProduct) {
      const resolvedCategoryId = targetCategoryId || targetProduct.categoryId;
      const orphanCleanupStatements: BatchItem<"sqlite">[] = [];

      for (const oldProductId of previousProductIds) {
        if (oldProductId === targetProduct.id) {
          continue;
        }
        const hasRemainingOffer = allOffers.some(
          (o) =>
            o.productIds.includes(oldProductId) && !matchingOfferIdSet.has(o.id),
        );
        if (hasRemainingOffer) {
          continue;
        }
        const targetingRules = await this.db.db
          .select({
            id: aliasRules.id,
            matchScope: aliasRules.matchScope,
            matchKey: aliasRules.matchKey,
          })
          .from(aliasRules)
          .where(eq(aliasRules.targetProductId, oldProductId))
          .all();
        const hasOtherTargetingRule = targetingRules.some(
          (r) => !(r.matchScope === "title" && r.matchKey === normalizedTitle),
        );
        if (!hasOtherTargetingRule) {
          orphanCleanupStatements.push(
            this.db.db
              .update(watches)
              .set({
                targetProductId: targetProduct.id,
                updatedAt: nowIso,
              })
              .where(eq(watches.targetProductId, oldProductId)),
            this.db.db
              .update(shoppingListEntries)
              .set({
                productId: targetProduct.id,
                categoryId: resolvedCategoryId,
                updatedAt: nowIso,
              })
              .where(eq(shoppingListEntries.productId, oldProductId)),
            this.db.db
              .delete(products)
              .where(eq(products.id, oldProductId)),
          );
        }
      }

      const { offerUpdateStatements, shoppingListUpdateStatements } =
        this.buildChunkedOfferAndShoppingListUpdates({
          offerIds: matchingOfferIds,
          offerSet: {
            categoryId: resolvedCategoryId,
            isNonFood: isNonFoodCategory(resolvedCategoryId),
            brand: targetProduct.brand,
          },
          shoppingListSet: {
            productId: targetProduct.id,
            categoryId: resolvedCategoryId,
            updatedAt: nowIso,
          },
        });

      const statements: BatchItem<"sqlite">[] = [
        ...offerUpdateStatements,
        ...shoppingListUpdateStatements,
        this.buildUpsertRuleStatement({
          ruleType: "offer_product_reassignment",
          matchScope: "title",
          matchKey: normalizedTitle,
          sourceLabel: sourceOffer.title,
          sourceProductId,
          targetProductId: targetProduct.id,
          targetCategoryId: targetCategoryId || null,
          targetItemTypeId: null,
          nowIso,
        }),
        ...orphanCleanupStatements,
        ...replaceOfferProductLinks(
          this.db.db,
          matchingOfferIds.map((offerId) => ({
            offerId,
            productIds: [targetProduct.id],
          })),
        ),
      ];

      return this.executeRuleMutationBatch({
        statements,
        offerUpdateIndices: offerUpdateStatements.map((_, idx) => idx),
        upsertRuleIndex:
          offerUpdateStatements.length + shoppingListUpdateStatements.length,
        targetProductId: targetProduct.id,
        targetCategoryId: resolvedCategoryId,
      });
    }

    // Offer-level Category reassignment only
    const productCategoryUpdates: BatchItem<"sqlite">[] = [];
    for (const prevProductId of previousProductIds) {
      const productOffers = allOffers.filter((o) =>
        o.productIds.includes(prevProductId),
      );
      if (
        productOffers.length > 0 &&
        productOffers.every(
          (o) =>
            matchingOfferIdSet.has(o.id) || o.categoryId === targetCategoryId,
        )
      ) {
        productCategoryUpdates.push(
          this.db.db
            .update(products)
            .set({ categoryId: targetCategoryId, updatedAt: nowIso })
            .where(eq(products.id, prevProductId)),
        );
      }
    }

    const { offerUpdateStatements, shoppingListUpdateStatements } =
      this.buildChunkedOfferAndShoppingListUpdates({
        offerIds: matchingOfferIds,
        offerSet: {
          categoryId: targetCategoryId,
          isNonFood: isNonFoodCategory(targetCategoryId),
        },
        shoppingListSet: {
          categoryId: targetCategoryId,
          updatedAt: nowIso,
        },
      });

    const statements: BatchItem<"sqlite">[] = [
      ...offerUpdateStatements,
      ...shoppingListUpdateStatements,
      this.buildUpsertRuleStatement({
        ruleType: "category_reassignment",
        matchScope: "title",
        matchKey: normalizedTitle,
        sourceLabel: sourceOffer.title,
        sourceProductId,
        targetProductId: null,
        targetCategoryId,
        targetItemTypeId: null,
        nowIso,
      }),
      ...productCategoryUpdates,
    ];

    return this.executeRuleMutationBatch({
      statements,
      offerUpdateIndices: offerUpdateStatements.map((_, idx) => idx),
      upsertRuleIndex:
        offerUpdateStatements.length + shoppingListUpdateStatements.length,
      targetProductId: sourceProductId,
      targetCategoryId,
    });
  }

  /**
   * Assigns a Product an Item Type, or none, with an Alias Rule on its
   * Product key that wins over the Item Type keywords (ADR-0011).
   */
  async assignItemType(
    req: AssignItemTypeRequest,
  ): Promise<AliasRuleMutationResponse> {
    if (!req || typeof req !== "object" || Array.isArray(req)) {
      throw new AliasRuleValidationError("Ugyldig forespørgsel.");
    }
    const productId =
      typeof req.productId === "string" ? req.productId.trim() : "";
    if (!productId) {
      throw new AliasRuleValidationError("productId skal angives.");
    }
    if (req.itemTypeId !== null && typeof req.itemTypeId !== "string") {
      throw new AliasRuleValidationError(
        "itemTypeId skal være et vareart-id eller null.",
      );
    }
    const itemTypeId = req.itemTypeId === null ? null : req.itemTypeId.trim();

    const product = await this.db.db
      .select()
      .from(products)
      .where(eq(products.id, productId))
      .get();
    if (!product) {
      throw new AliasRuleNotFoundError(
        `Produktet '${productId}' blev ikke fundet.`,
      );
    }
    if (itemTypeId !== null) {
      const itemType = await this.db.db
        .select({ id: itemTypes.id })
        .from(itemTypes)
        .where(eq(itemTypes.id, itemTypeId))
        .get();
      if (!itemType) {
        throw new AliasRuleNotFoundError(
          `Vareart '${itemTypeId}' blev ikke fundet.`,
        );
      }
    }

    const nowIso = this.clock().toISOString();
    return this.executeRuleMutationBatch({
      statements: [
        this.db.db
          .update(products)
          .set({ itemTypeId, updatedAt: nowIso })
          .where(eq(products.id, product.id)),
        this.buildUpsertRuleStatement({
          ruleType: "item_type_assignment",
          matchScope: "item_type_product_key",
          matchKey: product.normalizedKey,
          sourceLabel: product.name,
          sourceProductId: product.id,
          targetProductId: product.id,
          targetCategoryId: null,
          targetItemTypeId: itemTypeId,
          nowIso,
        }),
      ],
      offerUpdateIndices: [],
      upsertRuleIndex: 1,
      targetProductId: product.id,
      targetCategoryId: product.categoryId,
    });
  }

  private buildUpsertRuleStatement(params: {
    ruleType: AliasRuleType;
    matchScope: AliasRuleMatchScope;
    matchKey: string;
    extraMatchKeysJson?: string;
    sourceLabel: string;
    sourceProductId: string | null;
    targetProductId: string | null;
    targetCategoryId: string | null;
    targetItemTypeId: string | null;
    nowIso: string;
  }): BatchItem<"sqlite"> {
    const extraMatchKeysJson = params.extraMatchKeysJson ?? "[]";
    const targetItemTypeId = params.targetItemTypeId ?? null;
    return this.db.db
      .insert(aliasRules)
      .values({
        ruleType: params.ruleType,
        matchScope: params.matchScope,
        matchKey: params.matchKey,
        extraMatchKeysJson,
        sourceLabel: params.sourceLabel,
        sourceProductId: params.sourceProductId,
        targetProductId: params.targetProductId,
        targetCategoryId: params.targetCategoryId,
        targetItemTypeId,
        createdAt: params.nowIso,
        updatedAt: params.nowIso,
      })
      .onConflictDoUpdate({
        target: [aliasRules.matchScope, aliasRules.matchKey],
        set: {
          ruleType: params.ruleType,
          extraMatchKeysJson,
          sourceLabel: params.sourceLabel,
          sourceProductId: params.sourceProductId,
          targetProductId: params.targetProductId,
          targetCategoryId: params.targetCategoryId,
          targetItemTypeId,
          updatedAt: params.nowIso,
        },
      })
      .returning({ id: aliasRules.id });
  }

  private buildChunkedOfferAndShoppingListUpdates(params: {
    offerIds: readonly string[];
    offerSet: Partial<typeof offers.$inferInsert>;
    shoppingListSet: Partial<typeof shoppingListEntries.$inferInsert>;
  }): {
    offerUpdateStatements: BatchItem<"sqlite">[];
    shoppingListUpdateStatements: BatchItem<"sqlite">[];
  } {
    const idChunks = chunkArray(params.offerIds);
    const offerUpdateStatements = idChunks.map((chunk) =>
      this.db.db
        .update(offers)
        .set(params.offerSet)
        .where(inArray(offers.id, chunk)),
    );
    const shoppingListUpdateStatements = idChunks.map((chunk) =>
      this.db.db
        .update(shoppingListEntries)
        .set(params.shoppingListSet)
        .where(inArray(shoppingListEntries.selectedOfferId, chunk)),
    );
    return { offerUpdateStatements, shoppingListUpdateStatements };
  }

  private async executeRuleMutationBatch(params: {
    statements: readonly BatchItem<"sqlite">[];
    offerUpdateIndices: readonly number[];
    upsertRuleIndex: number;
    targetProductId: string | null;
    targetCategoryId: string | null;
  }): Promise<AliasRuleMutationResponse> {
    const results = await batchInChunks(this.db.db, params.statements);
    const insertedRows = results[params.upsertRuleIndex] as
      | Array<{ id: number }>
      | undefined;
    const insertedId = insertedRows?.[0]?.id;
    if (insertedId === undefined) {
      throw new Error("Kunne ikke indlæse den gemte aliasregel.");
    }

    const rule = await this.getRuleById(insertedId);
    if (!rule) {
      throw new Error("Kunne ikke indlæse den gemte aliasregel.");
    }

    const affectedOfferCount = params.offerUpdateIndices.reduce(
      (sum, idx) => sum + getAffectedRows(results[idx]),
      0,
    );

    return {
      rule,
      affectedOfferCount,
      targetProductId: params.targetProductId,
      targetCategoryId: params.targetCategoryId,
    };
  }

  async deleteRule(id: number): Promise<DeleteAliasRuleResponse> {
    if (!Number.isInteger(id) || id <= 0) {
      throw new AliasRuleValidationError("Ugyldigt regel-id.");
    }

    const result = await this.db.db
      .delete(aliasRules)
      .where(eq(aliasRules.id, id))
      .run();

    if (getAffectedRows(result) === 0) {
      throw new AliasRuleNotFoundError(
        `Aliasreglen #${id} blev ikke fundet.`,
      );
    }

    return { deleted: true, id };
  }
}
