import { desc, eq, inArray, or } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type {
  AliasRuleDto,
  AliasRuleMatchScope,
  AliasRuleMutationResponse,
  AliasRuleType,
  DeleteAliasRuleResponse,
  MergeProductsRequest,
  ReassignAliasRuleRequest,
} from "../../shared/types.js";
import { type AppDatabase, getAffectedRows } from "../db/database.js";
import {
  aliasRules,
  categories,
  offers,
  products,
  shoppingListEntries,
  watches,
} from "../db/schema.js";
import type { Clock } from "../ingestion/circular-data-source.js";
import {
  computeOfferNormalizedKey,
  isNonFoodCategory,
} from "../matching/offer-classifier.js";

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

export function normalizeAliasTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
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

export interface PersistedAliasRuleRecord {
  id: number;
  ruleType: AliasRuleType;
  matchScope: AliasRuleMatchScope;
  matchKey: string;
  extraMatchKeys: string[];
  sourceLabel: string;
  sourceProductId: string | null;
  targetProductId: string | null;
  targetCategoryId: string | null;
  createdAt: string;
  updatedAt: string;
}

export class AliasRulesService {
  private readonly db: AppDatabase;
  private readonly clock: Clock;

  constructor(options: { db: AppDatabase; clock: Clock }) {
    this.db = options.db;
    this.clock = options.clock;
  }

  async listRules(): Promise<AliasRuleDto[]> {
    const rows = await this.db.db
      .select({
        rule: aliasRules,
        targetProduct: products,
        targetCategory: categories,
      })
      .from(aliasRules)
      .leftJoin(products, eq(aliasRules.targetProductId, products.id))
      .leftJoin(categories, eq(aliasRules.targetCategoryId, categories.id))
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
      })
      .from(aliasRules)
      .leftJoin(products, eq(aliasRules.targetProductId, products.id))
      .leftJoin(categories, eq(aliasRules.targetCategoryId, categories.id))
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
      .select({ id: offers.id, title: offers.title })
      .from(offers)
      .where(eq(offers.productId, sourceProduct.id))
      .all();

    const extraKeysSet = new Set<string>();
    for (const offer of sourceOffers) {
      const normalizedTitle = normalizeAliasTitle(offer.title);
      if (normalizedTitle && normalizedTitle !== sourceProduct.normalizedKey) {
        extraKeysSet.add(normalizedTitle);
      }
      const computedKey = computeOfferNormalizedKey(offer.title).normalizedKey;
      if (computedKey && computedKey !== sourceProduct.normalizedKey) {
        extraKeysSet.add(computedKey);
      }
    }

    const sourceOfferIds = sourceOffers.map((o) => o.id);
    const listWhere =
      sourceOfferIds.length > 0
        ? or(
            eq(shoppingListEntries.productId, sourceProduct.id),
            inArray(shoppingListEntries.selectedOfferId, sourceOfferIds),
          )
        : eq(shoppingListEntries.productId, sourceProduct.id);

    const extraMatchKeysJson = JSON.stringify([...extraKeysSet]);

    const [offersUpdateResult, , , , insertedRows] = await this.db.db.batch([
      // Re-link all existing Offers (active, upcoming, and expired historical) to target Product
      this.db.db
        .update(offers)
        .set({
          productId: targetProduct.id,
          categoryId: targetProduct.categoryId,
          isNonFood: isNonFoodCategory(targetProduct.categoryId),
          brand: targetProduct.brand,
        })
        .where(eq(offers.productId, sourceProduct.id)),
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
        .where(listWhere),
      // Upsert permanent Alias Rule for sourceProduct.normalizedKey -> targetProduct.id
      this.db.db
        .insert(aliasRules)
        .values({
          ruleType: "product_merge",
          matchScope: "product_key",
          matchKey: sourceProduct.normalizedKey,
          extraMatchKeysJson,
          sourceLabel: sourceProduct.name,
          sourceProductId: sourceProduct.id,
          targetProductId: targetProduct.id,
          targetCategoryId: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .onConflictDoUpdate({
          target: [aliasRules.matchScope, aliasRules.matchKey],
          set: {
            ruleType: "product_merge",
            extraMatchKeysJson,
            sourceLabel: sourceProduct.name,
            sourceProductId: sourceProduct.id,
            targetProductId: targetProduct.id,
            targetCategoryId: null,
            updatedAt: nowIso,
          },
        })
        .returning({ id: aliasRules.id }),
      // Remove merged source Product row now that all Offers & rules have been moved
      this.db.db
        .delete(products)
        .where(eq(products.id, sourceProduct.id)),
      // Bump target Product updatedAt
      this.db.db
        .update(products)
        .set({ updatedAt: nowIso })
        .where(eq(products.id, targetProduct.id)),
    ]);

    const insertedId = insertedRows[0]?.id;
    if (insertedId === undefined) {
      throw new Error("Kunne ikke indlæse den gemte aliasregel.");
    }

    const rule = await this.getRuleById(insertedId);
    if (!rule) {
      throw new Error("Kunne ikke indlæse den gemte aliasregel.");
    }

    return {
      rule,
      affectedOfferCount: getAffectedRows(offersUpdateResult),
      targetProductId: targetProduct.id,
      targetCategoryId: targetProduct.categoryId,
    };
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

    let txResult: {
      ruleId: number;
      affectedOfferCount: number;
      targetProductId: string | null;
      targetCategoryId: string | null;
    };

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

      const [, updatedOffersResult, , insertedRows] = await this.db.db.batch([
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
          .where(eq(offers.productId, sourceProduct.id)),
        this.db.db
          .update(shoppingListEntries)
          .set({
            categoryId: targetCategoryId,
            updatedAt: nowIso,
          })
          .where(eq(shoppingListEntries.productId, sourceProduct.id)),
        this.db.db
          .insert(aliasRules)
          .values({
            ruleType: "category_reassignment",
            matchScope: "product_key",
            matchKey: sourceProduct.normalizedKey,
            extraMatchKeysJson: "[]",
            sourceLabel: sourceProduct.name,
            sourceProductId: sourceProduct.id,
            targetProductId: sourceProduct.id,
            targetCategoryId,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .onConflictDoUpdate({
            target: [aliasRules.matchScope, aliasRules.matchKey],
            set: {
              ruleType: "category_reassignment",
              extraMatchKeysJson: "[]",
              sourceLabel: sourceProduct.name,
              sourceProductId: sourceProduct.id,
              targetProductId: sourceProduct.id,
              targetCategoryId,
              updatedAt: nowIso,
            },
          })
          .returning({ id: aliasRules.id }),
      ]);

      const insertedId = insertedRows[0]?.id;
      if (insertedId === undefined) {
        throw new Error("Kunne ikke indlæse den gemte aliasregel.");
      }

      txResult = {
        ruleId: insertedId,
        affectedOfferCount: getAffectedRows(updatedOffersResult),
        targetProductId: sourceProduct.id,
        targetCategoryId,
      };
    } else {
      // Branch B: Offer-level reassignment (to canonical Product and/or Category)
      const sourceOffer = await this.db.db
        .select()
        .from(offers)
        .where(eq(offers.id, offerId))
        .get();

      if (!sourceOffer) {
        throw new AliasRuleNotFoundError(
          `Tilbuddet '${offerId}' blev ikke fundet.`,
        );
      }

      const normalizedTitle = normalizeAliasTitle(sourceOffer.title);
      const allOffers = await this.db.db
        .select({
          id: offers.id,
          title: offers.title,
          productId: offers.productId,
          categoryId: offers.categoryId,
        })
        .from(offers)
        .all();

      const matchingOffers = allOffers.filter(
        (row) =>
          row.id === sourceOffer.id ||
          normalizeAliasTitle(row.title) === normalizedTitle,
      );
      const matchingOfferIds = matchingOffers.map((row) => row.id);
      const matchingOfferIdSet = new Set(matchingOfferIds);
      const previousProductIds = new Set(
        matchingOffers
          .map((row) => row.productId)
          .filter((id): id is string => id !== null),
      );

      if (targetProduct) {
        const resolvedCategoryId = targetCategoryId || targetProduct.categoryId;
        const orphanCleanupStatements: BatchItem<"sqlite">[] = [];

        for (const oldProductId of previousProductIds) {
          if (oldProductId === targetProduct.id) {
            continue;
          }
          const hasRemainingOffer = allOffers.some(
            (o) => o.productId === oldProductId && !matchingOfferIdSet.has(o.id),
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

        const batchResults = await this.db.db.batch([
          this.db.db
            .update(offers)
            .set({
              productId: targetProduct.id,
              categoryId: resolvedCategoryId,
              isNonFood: isNonFoodCategory(resolvedCategoryId),
              brand: targetProduct.brand,
            })
            .where(inArray(offers.id, matchingOfferIds)),
          this.db.db
            .update(shoppingListEntries)
            .set({
              productId: targetProduct.id,
              categoryId: resolvedCategoryId,
              updatedAt: nowIso,
            })
            .where(inArray(shoppingListEntries.selectedOfferId, matchingOfferIds)),
          this.db.db
            .insert(aliasRules)
            .values({
              ruleType: "offer_product_reassignment",
              matchScope: "title",
              matchKey: normalizedTitle,
              extraMatchKeysJson: "[]",
              sourceLabel: sourceOffer.title,
              sourceProductId: sourceOffer.productId,
              targetProductId: targetProduct.id,
              targetCategoryId: targetCategoryId || null,
              createdAt: nowIso,
              updatedAt: nowIso,
            })
            .onConflictDoUpdate({
              target: [aliasRules.matchScope, aliasRules.matchKey],
              set: {
                ruleType: "offer_product_reassignment",
                extraMatchKeysJson: "[]",
                sourceLabel: sourceOffer.title,
                sourceProductId: sourceOffer.productId,
                targetProductId: targetProduct.id,
                targetCategoryId: targetCategoryId || null,
                updatedAt: nowIso,
              },
            })
            .returning({ id: aliasRules.id }),
          ...orphanCleanupStatements,
        ]);

        const insertedId = (batchResults[2] as Array<{ id: number }>)[0]?.id;
        if (insertedId === undefined) {
          throw new Error("Kunne ikke indlæse den gemte aliasregel.");
        }

        txResult = {
          ruleId: insertedId,
          affectedOfferCount: getAffectedRows(batchResults[0]),
          targetProductId: targetProduct.id,
          targetCategoryId: resolvedCategoryId,
        };
      } else {
        // Offer-level Category reassignment only
        const productCategoryUpdates: BatchItem<"sqlite">[] = [];
        for (const prevProductId of previousProductIds) {
          const productOffers = allOffers.filter(
            (o) => o.productId === prevProductId,
          );
          if (
            productOffers.length > 0 &&
            productOffers.every(
              (o) =>
                matchingOfferIdSet.has(o.id) ||
                o.categoryId === targetCategoryId,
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

        const [updateResult, , insertedRows] = await this.db.db.batch([
          this.db.db
            .update(offers)
            .set({
              categoryId: targetCategoryId,
              isNonFood: isNonFoodCategory(targetCategoryId),
            })
            .where(inArray(offers.id, matchingOfferIds)),
          this.db.db
            .update(shoppingListEntries)
            .set({
              categoryId: targetCategoryId,
              updatedAt: nowIso,
            })
            .where(inArray(shoppingListEntries.selectedOfferId, matchingOfferIds)),
          this.db.db
            .insert(aliasRules)
            .values({
              ruleType: "category_reassignment",
              matchScope: "title",
              matchKey: normalizedTitle,
              extraMatchKeysJson: "[]",
              sourceLabel: sourceOffer.title,
              sourceProductId: sourceOffer.productId,
              targetProductId: null,
              targetCategoryId,
              createdAt: nowIso,
              updatedAt: nowIso,
            })
            .onConflictDoUpdate({
              target: [aliasRules.matchScope, aliasRules.matchKey],
              set: {
                ruleType: "category_reassignment",
                extraMatchKeysJson: "[]",
                sourceLabel: sourceOffer.title,
                sourceProductId: sourceOffer.productId,
                targetProductId: null,
                targetCategoryId,
                updatedAt: nowIso,
              },
            })
            .returning({ id: aliasRules.id }),
          ...productCategoryUpdates,
        ]);

        const insertedId = insertedRows[0]?.id;
        if (insertedId === undefined) {
          throw new Error("Kunne ikke indlæse den gemte aliasregel.");
        }

        txResult = {
          ruleId: insertedId,
          affectedOfferCount: getAffectedRows(updateResult),
          targetProductId: sourceOffer.productId,
          targetCategoryId,
        };
      }
    }

    const rule = await this.getRuleById(txResult.ruleId);
    if (!rule) {
      throw new Error("Kunne ikke indlæse den gemte aliasregel.");
    }

    return {
      rule,
      affectedOfferCount: txResult.affectedOfferCount,
      targetProductId: txResult.targetProductId,
      targetCategoryId: txResult.targetCategoryId,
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
