import { alternativeTitles } from "../matching/alternative-offers.js";
import type {
  ExistingProductCandidate,
  OfferClassificationInput,
  OfferClassificationResult,
  OfferClassifier,
} from "../matching/offer-classifier.js";
import {
  classifyOfferCategory,
  computeOfferNormalizedKey,
  DeterministicOfferClassifier,
  productItemType,
} from "../matching/offer-classifier.js";
import {
  offerAliasTitleKey,
  type PersistedAliasRuleRecord,
} from "./alias-rules-service.js";

function findExistingProduct(
  existingProducts: readonly ExistingProductCandidate[],
  productId: string | null,
): ExistingProductCandidate | undefined {
  if (!productId) {
    return undefined;
  }
  return existingProducts.find((p) => p.id === productId);
}

function resolveCategoryAliasRule(
  rules: readonly PersistedAliasRuleRecord[],
  normalizedTitle: string,
  productNormalizedKey: string,
  explicitCategoryId: string | null,
  fallbackCategoryId: string,
  validCategoryIds: Set<string>,
): string {
  if (explicitCategoryId && validCategoryIds.has(explicitCategoryId)) {
    return explicitCategoryId;
  }

  const titleCatRule = rules.find(
    (r) =>
      r.ruleType === "category_reassignment" &&
      r.matchScope === "title" &&
      r.matchKey === normalizedTitle &&
      r.targetCategoryId !== null &&
      validCategoryIds.has(r.targetCategoryId),
  );
  if (titleCatRule?.targetCategoryId) {
    return titleCatRule.targetCategoryId;
  }

  const keyCatRule = rules.find(
    (r) =>
      r.ruleType === "category_reassignment" &&
      r.matchScope === "product_key" &&
      r.matchKey === productNormalizedKey &&
      r.targetCategoryId !== null &&
      validCategoryIds.has(r.targetCategoryId),
  );
  if (keyCatRule?.targetCategoryId) {
    return keyCatRule.targetCategoryId;
  }

  return fallbackCategoryId;
}

/**
 * The `item_type_assignment` Alias Rule on a Product key, if any: its Item
 * Type, or none, wins over the Item Type keywords (ADR-0011).
 */
export function findItemTypeAliasRule(
  rules: readonly PersistedAliasRuleRecord[],
  productNormalizedKey: string,
): PersistedAliasRuleRecord | undefined {
  return rules.find(
    (r) =>
      r.ruleType === "item_type_assignment" &&
      r.matchScope === "item_type_product_key" &&
      r.matchKey === productNormalizedKey,
  );
}

/**
 * The Item Type a Product gets (ADR-0011): its `item_type_assignment` Alias
 * Rule's, which wins over the keywords even for a non-food Product, else the
 * keywords' (none for non-food or the Product of a Multi-item Offer). Sync
 * and backfill both decide here, so they agree.
 */
export function resolveProductItemType(params: {
  itemTypeRule: PersistedAliasRuleRecord | undefined;
  productName: string;
  categoryId: string;
  fromMultiItemOffer: boolean;
}): string | null {
  if (params.itemTypeRule) {
    return params.itemTypeRule.targetItemTypeId;
  }
  return productItemType(
    params.productName,
    params.categoryId,
    params.fromMultiItemOffer,
  );
}

/**
 * Checks whether an explicit user `category_reassignment` Alias Rule targets
 * the given Offer title or canonical Product normalizedKey. `isNonFood` is
 * what the classifier was told: whether the Offer is listed in a non-food
 * Circular.
 */
export function hasCategoryReassignmentRule(
  rules: readonly PersistedAliasRuleRecord[],
  title: string,
  description: string | null,
  resolvedNormalizedKey: string,
  isNonFood: boolean,
  validCategoryIds: ReadonlySet<string>,
): boolean {
  if (rules.length === 0) {
    return false;
  }
  const normalizedTitle = offerAliasTitleKey(title, description);
  const { normalizedKey: computedKey } = computeOfferNormalizedKey(
    title,
    description,
    classifyOfferCategory(title, description, isNonFood, validCategoryIds),
  );
  return rules.some(
    (r) =>
      r.ruleType === "category_reassignment" &&
      r.targetCategoryId !== null &&
      validCategoryIds.has(r.targetCategoryId) &&
      ((r.matchScope === "title" && r.matchKey === normalizedTitle) ||
        (r.matchScope === "product_key" &&
          (r.matchKey === computedKey || r.matchKey === resolvedNormalizedKey))),
  );
}

/**
 * The Product a title-scoped Alias Rule assigns the Offer's whole title to,
 * if that Product exists. Such a rule wins over splitting an Alternative
 * Offer into its alternatives (ADR-0010).
 */
function titleReassignmentTarget(
  rules: readonly PersistedAliasRuleRecord[],
  normalizedTitle: string,
  existingProducts: readonly ExistingProductCandidate[],
): { rule: PersistedAliasRuleRecord; target: ExistingProductCandidate } | null {
  const rule = rules.find(
    (r) =>
      r.ruleType === "offer_product_reassignment" &&
      r.matchScope === "title" &&
      r.matchKey === normalizedTitle &&
      r.targetProductId !== null,
  );
  const target = rule
    ? findExistingProduct(existingProducts, rule.targetProductId)
    : undefined;
  return rule && target ? { rule, target } : null;
}

/** A title-scoped Alias Rule assigns the Offer's whole title to one Product. */
function hasTitleReassignmentRule(
  rules: readonly PersistedAliasRuleRecord[],
  title: string,
  description: string | null,
  existingProducts: readonly ExistingProductCandidate[],
): boolean {
  return (
    titleReassignmentTarget(
      rules,
      offerAliasTitleKey(title, description),
      existingProducts,
    ) !== null
  );
}

/**
 * The titles an Offer is linked to one Product each for: an Alternative
 * Offer's alternatives (see {@link alternativeTitles}), unless a title-scoped
 * Alias Rule assigns its whole title to one Product (ADR-0010).
 */
export function offerProductTitles(
  rules: readonly PersistedAliasRuleRecord[],
  title: string,
  description: string | null,
  existingProducts: readonly ExistingProductCandidate[],
): string[] {
  return hasTitleReassignmentRule(rules, title, description, existingProducts)
    ? [title]
    : alternativeTitles(title, description);
}

/**
 * Decorator around OfferClassifier (ADR-0001) ensuring persisted Alias Rules
 * always execute with highest precedence before deterministic/fuzzy matching.
 */
export class AliasRuleOfferClassifier implements OfferClassifier {
  private readonly loadRules: () => PersistedAliasRuleRecord[];
  private readonly baseClassifier: OfferClassifier;

  constructor(options: {
    loadRules: () => PersistedAliasRuleRecord[];
    baseClassifier?: OfferClassifier;
  }) {
    this.loadRules = options.loadRules;
    this.baseClassifier =
      options.baseClassifier ?? new DeterministicOfferClassifier();
  }

  classify(input: OfferClassificationInput): OfferClassificationResult {
    const rules = this.loadRules();
    if (rules.length === 0) {
      return this.baseClassifier.classify(input);
    }
    const result = this.classifyWithRules(input, rules);
    const itemTypeRule = findItemTypeAliasRule(rules, result.normalizedKey);
    return itemTypeRule
      ? { ...result, itemTypeId: itemTypeRule.targetItemTypeId }
      : result;
  }

  private classifyWithRules(
    input: OfferClassificationInput,
    rules: readonly PersistedAliasRuleRecord[],
  ): OfferClassificationResult {

    const validCategoryIds = new Set(input.categories.map((c) => c.id));
    const normalizedTitle = offerAliasTitleKey(input.title, input.description);
    const { normalizedKey: computedKey } = computeOfferNormalizedKey(
      input.title,
      input.description,
      classifyOfferCategory(
        input.title,
        input.description,
        input.isNonFood,
        validCategoryIds,
      ),
    );

    // 1. Exact raw-title reassignment to a canonical Product (highest specificity)
    const titleReassignment = titleReassignmentTarget(
      rules,
      normalizedTitle,
      input.existingProducts,
    );
    if (titleReassignment) {
      const { rule: titleProductRule, target } = titleReassignment;
      const categoryId = resolveCategoryAliasRule(
        rules,
        normalizedTitle,
        target.normalizedKey,
        titleProductRule.targetCategoryId,
        target.categoryId,
        validCategoryIds,
      );
      return {
        productId: target.id,
        productName: target.name,
        normalizedKey: target.normalizedKey,
        brand: target.brand,
        categoryId,
        matchedExistingProduct: true,
      };
    }

    // 2. Persisted Product merge rule (by normalized product key or captured source offer keys/titles)
    const mergeRule = rules.find(
      (r) =>
        r.ruleType === "product_merge" &&
        r.targetProductId !== null &&
        (r.matchKey === computedKey ||
          r.matchKey === normalizedTitle ||
          r.extraMatchKeys.includes(computedKey) ||
          r.extraMatchKeys.includes(normalizedTitle)),
    );
    if (mergeRule) {
      const target = findExistingProduct(
        input.existingProducts,
        mergeRule.targetProductId,
      );
      if (target) {
        const categoryId = resolveCategoryAliasRule(
          rules,
          normalizedTitle,
          target.normalizedKey,
          mergeRule.targetCategoryId,
          target.categoryId,
          validCategoryIds,
        );
        return {
          productId: target.id,
          productName: target.name,
          normalizedKey: target.normalizedKey,
          brand: target.brand,
          categoryId,
          matchedExistingProduct: true,
        };
      }
    }

    // 3. Title-scoped or product-key-scoped Category reassignment rule
    const titleCategoryRule = rules.find(
      (r) =>
        r.ruleType === "category_reassignment" &&
        r.matchScope === "title" &&
        r.matchKey === normalizedTitle &&
        r.targetCategoryId !== null &&
        validCategoryIds.has(r.targetCategoryId),
    );
    if (titleCategoryRule?.targetCategoryId) {
      const base = this.baseClassifier.classify(input);
      return {
        ...base,
        categoryId: titleCategoryRule.targetCategoryId,
      };
    }

    const keyCategoryRule = rules.find(
      (r) =>
        r.ruleType === "category_reassignment" &&
        r.matchScope === "product_key" &&
        r.matchKey === computedKey &&
        r.targetCategoryId !== null &&
        validCategoryIds.has(r.targetCategoryId),
    );
    if (keyCategoryRule?.targetCategoryId) {
      const target = findExistingProduct(
        input.existingProducts,
        keyCategoryRule.targetProductId,
      );
      if (target) {
        return {
          productId: target.id,
          productName: target.name,
          normalizedKey: target.normalizedKey,
          brand: target.brand,
          categoryId: keyCategoryRule.targetCategoryId,
          matchedExistingProduct: true,
        };
      }
      const base = this.baseClassifier.classify(input);
      return {
        ...base,
        categoryId: keyCategoryRule.targetCategoryId,
      };
    }

    // 4. Fall back to deterministic / custom base classifier, then verify base normalizedKey against rules
    const baseResult = this.baseClassifier.classify(input);

    const postMergeRule = rules.find(
      (r) =>
        r.ruleType === "product_merge" &&
        r.targetProductId !== null &&
        (r.matchKey === baseResult.normalizedKey ||
          r.extraMatchKeys.includes(baseResult.normalizedKey)),
    );
    if (postMergeRule) {
      const target = findExistingProduct(
        input.existingProducts,
        postMergeRule.targetProductId,
      );
      if (target) {
        return {
          productId: target.id,
          productName: target.name,
          normalizedKey: target.normalizedKey,
          brand: target.brand,
          categoryId: resolveCategoryAliasRule(
            rules,
            normalizedTitle,
            target.normalizedKey,
            postMergeRule.targetCategoryId,
            target.categoryId,
            validCategoryIds,
          ),
          matchedExistingProduct: true,
        };
      }
    }

    const postCategoryId = resolveCategoryAliasRule(
      rules,
      normalizedTitle,
      baseResult.normalizedKey,
      null,
      baseResult.categoryId,
      validCategoryIds,
    );
    if (postCategoryId !== baseResult.categoryId) {
      return {
        ...baseResult,
        categoryId: postCategoryId,
      };
    }

    return baseResult;
  }
}
