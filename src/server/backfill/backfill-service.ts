import { asc, eq, getTableColumns } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { StandardUnit } from "../../shared/types.js";
import {
  AliasRuleOfferClassifier,
  hasCategoryReassignmentRule,
} from "../alias-rules/alias-rule-offer-classifier.js";
import {
  AliasRulesService,
  offerAliasTitleKey,
  type PersistedAliasRuleRecord,
} from "../alias-rules/alias-rules-service.js";
import { type AppDatabase, batchInChunks } from "../db/database.js";
import {
  linkedProductIdsColumn,
  mirrorOfferProductLinks,
  parseLinkedProductIds,
  primaryLinkedProduct,
} from "../db/offer-product-links.js";
import {
  aliasRules,
  categories,
  circulars,
  offers,
  products,
  shoppingListEntries,
  watches,
} from "../db/schema.js";
import type { Clock, ExternalQuantity } from "../ingestion/circular-data-source.js";
import {
  clusterOverlappingOffers,
  findOffersListedThroughDuplicates,
  type OfferClusterSummary,
  summarizeOfferCluster,
} from "../ingestion/offer-deduplication.js";
import {
  type ExistingOfferRow,
  OfferDuplicateReconciler,
} from "../ingestion/offer-duplicate-reconciler.js";
import {
  makesProductNonFood,
  resolveOfferNonFood,
} from "../matching/non-food-resolution.js";
import {
  DeterministicOfferClassifier,
  type ExistingProductCandidate,
  FALLBACK_FOOD_CATEGORY_ID,
  isConcreteFoodCategory,
  isNonFoodCategory,
  jaccardSimilarity,
  NONFOOD_CATEGORY_ID,
  type OfferClassificationResult,
  type OfferClassifier,
  promoteProductCandidateToNonFood,
  shouldUpgradeFallbackCategory,
  slugifyDanish,
  splitNormalizedKey,
} from "../matching/offer-classifier.js";
import {
  type MemberPricingColumns,
  pickMemberPricingColumns,
  toMemberPricingColumns,
} from "../normalization/member-pricing.js";
import { normalizeOfferPricing } from "../normalization/offer-pricing.js";
import { WatchEvaluator } from "../watches/watch-evaluator.js";

const DEFAULT_MAX_EXAMPLES = 25;
const WIDE_UNIT_PRICE_RATIO_THRESHOLD = 2.5;
const NEAR_DUPLICATE_JACCARD_THRESHOLD = 0.5;

export interface BackfillRunOptions {
  dryRun?: boolean;
  maxExamples?: number;
}

export interface BackfillUnitPriceSnapshot {
  unitPriceMin: number | null;
  unitPriceMax: number | null;
  standardUnit: StandardUnit | null;
  minBuyQuantity: number;
  packSizeDisplay: string | null;
}

export interface BackfillUnitPriceChangeExample {
  offerId: string;
  title: string;
  chainId: string;
  totalPrice: number;
  before: BackfillUnitPriceSnapshot;
  after: BackfillUnitPriceSnapshot;
}

export interface BackfillCategoryChangeExample {
  offerId: string;
  title: string;
  chainId: string;
  beforeCategoryId: string | null;
  afterCategoryId: string;
}

export interface BackfillProductMergeExample {
  survivingProductId: string;
  survivingProductName: string;
  survivingNormalizedKey: string;
  absorbedProducts: Array<{
    productId: string;
    productName: string;
    movedOfferCount: number;
  }>;
}

export interface BackfillProductSplitExample {
  sourceProductId: string;
  sourceProductName: string;
  resultingProducts: Array<{
    productId: string;
    productName: string;
    normalizedKey: string;
    offerCount: number;
    sampleOfferTitles: string[];
  }>;
}

export interface BackfillWideUnitPriceAnomaly {
  offerId: string;
  title: string;
  chainId: string;
  unitPriceMin: number;
  unitPriceMax: number;
  ratio: number;
  standardUnit: StandardUnit;
  packSizeDisplay: string | null;
}

export interface BackfillMissingUnitPriceAnomaly {
  offerId: string;
  title: string;
  chainId: string;
  totalPrice: number;
  description: string | null;
}

export interface BackfillFallbackCategoryAnomaly {
  offerId: string;
  title: string;
  chainId: string;
}

export interface BackfillNearDuplicateAnomaly {
  categoryId: string;
  similarity: number;
  productA: { id: string; name: string; brand: string | null; normalizedKey: string };
  productB: { id: string; name: string; brand: string | null; normalizedKey: string };
}

export interface BackfillAuditSummary {
  dryRun: boolean;
  executedAt: string;
  totalOffersScanned: number;
  totalProductsBefore: number;
  totalProductsAfter: number;
  offersUpdatedCount: number;
  unitPriceChangesCount: number;
  /** Offers whose primary price or Member Requirement changed on re-normalization (ADR-0009). */
  memberPricingChangesCount: number;
  /** Redundant overlapping Offers merged onto their canonical winner (ADR-0008). */
  duplicateOffersMergedCount: number;
  categoryChangesCount: number;
  productReassignmentsCount: number;
  productsCreatedCount: number;
  productsUpdatedCount: number;
  productsMergedCount: number;
  productsSplitCount: number;
  orphanedProductsDeletedCount: number;
  shoppingListEntriesUpdatedCount: number;
  watchesUpdatedCount: number;
  aliasRulesUpdatedCount: number;
  hasChanges: boolean;
}

export interface BackfillAuditReport {
  summary: BackfillAuditSummary;
  unitPriceChanges: BackfillUnitPriceChangeExample[];
  categoryChanges: BackfillCategoryChangeExample[];
  productMerges: BackfillProductMergeExample[];
  productSplits: BackfillProductSplitExample[];
  anomalies: {
    wideUnitPriceRangesCount: number;
    wideUnitPriceRanges: BackfillWideUnitPriceAnomaly[];
    missingUnitPricesCount: number;
    missingUnitPrices: BackfillMissingUnitPriceAnomaly[];
    fallbackCategoryOffersCount: number;
    fallbackCategoryOffers: BackfillFallbackCategoryAnomaly[];
    potentialNearDuplicateProductsCount: number;
    potentialNearDuplicateProducts: BackfillNearDuplicateAnomaly[];
  };
}

interface ExistingProductRow {
  id: string;
  name: string;
  normalizedKey: string;
  brand: string | null;
  categoryId: string;
  createdAt: string;
  updatedAt: string;
}

type OfferRow = typeof offers.$inferSelect;

/** Primary price and Member Requirement columns re-derived from stored raw data. */
interface OfferPricingPlan extends MemberPricingColumns {
  totalPrice: number;
}

interface ComputedOfferPlan {
  offer: OfferRow;
  /** Listed in a Non-food Circular, directly or through a merged duplicate (#75). */
  listedInNonFoodCircular: boolean;
  rawQuantity: ExternalQuantity | null;
  pricing: OfferPricingPlan;
  unitPrice: BackfillUnitPriceSnapshot;
  classification: OfferClassificationResult;
  resolvedCategoryId: string;
  resolvedIsNonFood: boolean;
  resolvedBrand: string | null;
  aliasTargetProductId: string | null;
}

interface ProductCluster {
  normalizedKey: string;
  offers: ComputedOfferPlan[];
  survivingProductId: string;
  isNewProduct: boolean;
  targetName: string;
  targetBrand: string | null;
  targetCategoryId: string;
}

function parseRawQuantity(raw: string | null): ExternalQuantity | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    return parsed as ExternalQuantity;
  } catch {
    return null;
  }
}

/**
 * Upstream price the Offer was ingested with. Read from the stored Tjek
 * payload's `pricing.price` rather than `total_price`, which already holds the
 * member price after re-normalization; re-parsing from it would subtract a
 * Coop `Medlemsrabat` twice. Without a usable snapshot price, `total_price` is
 * the upstream price only while no Member Requirement is stored; otherwise the
 * stored columns cannot tell a dual-priced Offer (non-member = upstream) from
 * an app-only one (non-member above upstream), so returns null and the Offer
 * keeps its stored pricing.
 */
function resolveUpstreamPrice(offer: OfferRow): number | null {
  try {
    const snapshot = JSON.parse(offer.rawSnapshot) as unknown;
    if (snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)) {
      const pricing = (snapshot as { pricing?: unknown }).pricing;
      if (pricing && typeof pricing === "object") {
        const price = (pricing as { price?: unknown }).price;
        if (typeof price === "number" && Number.isFinite(price) && price > 0) {
          return price;
        }
      }
    }
  } catch {
    // Fall through to stored columns for malformed snapshots.
  }
  return offer.memberRequirementLabel === null ? offer.totalPrice : null;
}

function storedUnitPrice(offer: OfferRow): BackfillUnitPriceSnapshot {
  return {
    unitPriceMin: offer.unitPriceMin,
    unitPriceMax: offer.unitPriceMax,
    standardUnit: (offer.standardUnit as StandardUnit | null) ?? null,
    minBuyQuantity: offer.minBuyQuantity,
    packSizeDisplay: offer.packSizeDisplay,
  };
}

function memberPricingEqual(offer: OfferRow, pricing: OfferPricingPlan): boolean {
  return (
    numbersEqual(offer.totalPrice, pricing.totalPrice) &&
    numbersEqual(offer.nonMemberPrice, pricing.nonMemberPrice) &&
    offer.memberRequirementLabel === pricing.memberRequirementLabel &&
    numbersEqual(offer.memberMinBasketSpend, pricing.memberMinBasketSpend) &&
    Boolean(offer.memberPriceUnparsed) === pricing.memberPriceUnparsed
  );
}

function numbersEqual(a: number | null, b: number | null): boolean {
  if (a === null && b === null) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  return Math.abs(a - b) < 1e-9;
}

function unitPricesEqual(
  a: BackfillUnitPriceSnapshot,
  b: BackfillUnitPriceSnapshot,
): boolean {
  return (
    numbersEqual(a.unitPriceMin, b.unitPriceMin) &&
    numbersEqual(a.unitPriceMax, b.unitPriceMax) &&
    a.standardUnit === b.standardUnit &&
    a.minBuyQuantity === b.minBuyQuantity &&
    a.packSizeDisplay === b.packSizeDisplay
  );
}

/**
 * Two same-Brand Products whose item tokens (everything beyond the Brand) are
 * disjoint are different items, not near-duplicates. A Brand-only Product has
 * no item tokens and is never excluded here.
 */
function haveDisjointItemTokens(
  a: { tokens: readonly string[]; brand: string | null },
  b: { tokens: readonly string[]; brand: string | null },
): boolean {
  const brandTokens = new Set(
    [a.brand, b.brand].flatMap((brand) =>
      brand ? splitNormalizedKey(slugifyDanish(brand)) : [],
    ),
  );
  const itemTokensA = a.tokens.filter((t) => !brandTokens.has(t));
  const itemTokensB = new Set(b.tokens.filter((t) => !brandTokens.has(t)));
  if (itemTokensA.length === 0 || itemTokensB.size === 0) {
    return false;
  }
  return !itemTokensA.some((t) => itemTokensB.has(t));
}

function trackFreshClassification(
  pool: ExistingProductCandidate[],
  result: OfferClassificationResult,
  listedInNonFoodCircular: boolean,
): void {
  if (!result.matchedExistingProduct) {
    pool.push({
      id: result.productId,
      name: result.productName,
      normalizedKey: result.normalizedKey,
      brand: result.brand,
      categoryId: listedInNonFoodCircular ? NONFOOD_CATEGORY_ID : result.categoryId,
    });
    return;
  }
  if (listedInNonFoodCircular) {
    promoteProductCandidateToNonFood(
      pool.find((p) => p.id === result.productId),
    );
  }
}

/** Tracks unique (matchScope, matchKey) pairs without string-delimited keys. */
class ScopeKeyIndex {
  private readonly keysByScope = new Map<string, Set<string>>();

  constructor(entries: ReadonlyArray<{ matchScope: string; matchKey: string }>) {
    for (const entry of entries) {
      this.add(entry.matchScope, entry.matchKey);
    }
  }

  has(scope: string, key: string): boolean {
    return this.keysByScope.get(scope)?.has(key) ?? false;
  }

  add(scope: string, key: string): void {
    let keys = this.keysByScope.get(scope);
    if (!keys) {
      keys = new Set<string>();
      this.keysByScope.set(scope, keys);
    }
    keys.add(key);
  }

  delete(scope: string, key: string): void {
    this.keysByScope.get(scope)?.delete(key);
  }
}

/**
 * Merges are planned on projected rows, whose Non-food Circular listing already
 * holds the planned value. The reconciler writes the winner only when its
 * listing differs from the cluster's, so it must see the stored listing, or a
 * merge that keeps the bounds never persists the listing (#77).
 */
function withStoredNonFoodCircularListing(
  summaries: readonly OfferClusterSummary<ExistingOfferRow>[],
  storedRows: readonly OfferRow[],
): OfferClusterSummary<ExistingOfferRow>[] {
  const storedById = new Map(storedRows.map((row) => [row.id, row]));
  return summaries.map((summary) => ({
    ...summary,
    winner: {
      ...summary.winner,
      listedInNonFoodCircular:
        storedById.get(summary.winner.id)?.listedInNonFoodCircular ?? false,
    },
  }));
}

function pickMajority<T extends string>(values: readonly T[], fallback: T): T {
  if (values.length === 0) {
    return fallback;
  }
  const counts = new Map<T, number>();
  for (const val of values) {
    counts.set(val, (counts.get(val) ?? 0) + 1);
  }
  let best = values[0]!;
  let bestCount = counts.get(best) ?? 0;
  for (const [val, count] of counts.entries()) {
    if (count > bestCount || (count === bestCount && val < best)) {
      best = val;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Picks a Product's food Category by majority over its Offers' Categories.
 * Offers in the fallback food Category do not vote when any Offer has a
 * concrete food Category, so one concrete copy is enough to lift the Product
 * (#78). A non-food copy does not silence them: only a Non-food Circular
 * listing makes a Product non-food.
 */
function pickProductFoodCategory(categoryIds: readonly string[]): string {
  const hasConcreteFood = categoryIds.some(isConcreteFoodCategory);
  const voters = hasConcreteFood
    ? categoryIds.filter((id) => id !== FALLBACK_FOOD_CATEGORY_ID)
    : categoryIds;
  return pickMajority(voters, voters[0]!);
}

/**
 * Re-normalizes and re-classifies all persisted Offers and Products offline
 * using stored raw snapshots and Alias Rules, reconciling merges/splits and
 * foreign keys cleanly on both local SQLite and Cloudflare D1.
 */
export class BackfillService {
  private readonly db: AppDatabase;
  private readonly clock: Clock;
  private readonly baseClassifier: OfferClassifier;
  private readonly aliasRulesService: AliasRulesService;
  private readonly duplicateReconciler: OfferDuplicateReconciler;
  private readonly watchEvaluator: WatchEvaluator;

  constructor(options: {
    db: AppDatabase;
    clock?: Clock;
    classifier?: OfferClassifier;
    watchEvaluator?: WatchEvaluator;
  }) {
    this.db = options.db;
    this.clock = options.clock ?? (() => new Date());
    this.duplicateReconciler = new OfferDuplicateReconciler(options.db);
    this.watchEvaluator =
      options.watchEvaluator ??
      new WatchEvaluator({ db: options.db, clock: this.clock });
    this.baseClassifier =
      options.classifier ?? new DeterministicOfferClassifier();
    this.aliasRulesService = new AliasRulesService({
      db: options.db,
      clock: this.clock,
    });
  }

  async run(options: BackfillRunOptions = {}): Promise<BackfillAuditReport> {
    const dryRun = options.dryRun ?? true;
    const maxExamples = options.maxExamples ?? DEFAULT_MAX_EXAMPLES;
    const nowIso = this.clock().toISOString();

    const inputs = await this.loadInputs();
    const { offerPlans, mutations, duplicateMerges } = this.planRun(
      inputs,
      maxExamples,
    );
    const mergedAwayOfferIds = new Set(
      duplicateMerges.flatMap((summary) => summary.redundant.map((r) => r.id)),
    );
    const duplicateOffersMergedCount = mergedAwayOfferIds.size;
    // Offers merged away are reported as merges only, never also as updates.
    const updatedOfferIds = mutations.offerUpdates
      .map((update) => update.offerId)
      .filter((offerId) => !mergedAwayOfferIds.has(offerId));

    if (!dryRun) {
      await this.applyBackfillWrites(inputs, mutations, nowIso);
      if (duplicateMerges.length > 0) {
        await this.duplicateReconciler.applyOfferDuplicateMerges(
          duplicateMerges,
          { updateWinnerBounds: true },
        );
      }
      // Re-priced Offers can newly satisfy a Watch, exactly as on sync.
      if (updatedOfferIds.length > 0) {
        await this.watchEvaluator.evaluateOffers(updatedOfferIds);
      }
    }

    const anomalies = this.computeRemainingAnomalies(
      offerPlans,
      [...mutations.finalProductById.values()],
      maxExamples,
    );

    const hasChanges =
      mutations.offerUpdates.length > 0 ||
      duplicateOffersMergedCount > 0 ||
      mutations.productsToInsert.length > 0 ||
      mutations.productsToUpdate.length > 0 ||
      mutations.productsToDelete.length > 0 ||
      mutations.shoppingListUpdates.length > 0 ||
      mutations.watchUpdates.length > 0 ||
      mutations.aliasRuleUpdates.length > 0;

    return {
      summary: {
        dryRun,
        executedAt: nowIso,
        totalOffersScanned: inputs.allOfferRows.length,
        totalProductsBefore: inputs.existingProductRows.length,
        totalProductsAfter: mutations.finalProductById.size,
        offersUpdatedCount: updatedOfferIds.length,
        unitPriceChangesCount: mutations.unitPriceChangesCount,
        memberPricingChangesCount: mutations.memberPricingChangesCount,
        duplicateOffersMergedCount,
        categoryChangesCount: mutations.categoryChangesCount,
        productReassignmentsCount: mutations.productReassignmentsCount,
        productsCreatedCount: mutations.productsToInsert.length,
        productsUpdatedCount: mutations.productsToUpdate.length,
        productsMergedCount: mutations.productsMergedCount,
        productsSplitCount: mutations.productsSplitCount,
        orphanedProductsDeletedCount: mutations.productsToDelete.length,
        shoppingListEntriesUpdatedCount: mutations.shoppingListUpdates.length,
        watchesUpdatedCount: mutations.watchUpdates.length,
        aliasRulesUpdatedCount: mutations.aliasRuleUpdates.length,
        hasChanges,
      },
      unitPriceChanges: mutations.unitPriceChanges,
      categoryChanges: mutations.categoryChanges,
      productMerges: mutations.productMerges,
      productSplits: mutations.productSplits,
      anomalies,
    };
  }

  /**
   * Replays classification and plans every mutation. An Offer whose planned
   * duplicate merge includes a copy listed in a Non-food Circular is replayed
   * again with that signal, so the merged Offer resolves exactly as Sync does
   * and a second run finds nothing to change (#75).
   */
  private planRun(
    inputs: Awaited<ReturnType<BackfillService["loadInputs"]>>,
    maxExamples: number,
  ) {
    const listedOfferIds = new Set(
      inputs.allOfferRows
        .filter(
          (offer) =>
            offer.listedInNonFoodCircular ||
            inputs.circularIsNonFoodById.get(offer.circularId) === true,
        )
        .map((offer) => offer.id),
    );

    // Terminates: each pass either finds nothing new or grows the finite set.
    for (;;) {
      const replay = this.replayClassification(inputs, listedOfferIds);
      const { offerPlans, clusters, claimedExistingIds } =
        this.reconcileClustersAndUnitPrices(inputs, replay);
      const mutations = this.planDatabaseMutations(
        inputs,
        offerPlans,
        clusters,
        claimedExistingIds,
        maxExamples,
      );
      const projectedRows = this.projectOfferRows(
        inputs.allOfferRows,
        mutations.offerUpdates,
        listedOfferIds,
      );

      const listedThroughDuplicates =
        findOffersListedThroughDuplicates(projectedRows);
      if (listedThroughDuplicates.size === 0) {
        return {
          offerPlans,
          mutations,
          duplicateMerges: withStoredNonFoodCircularListing(
            this.planDuplicateOfferMerges(projectedRows),
            inputs.allOfferRows,
          ),
        };
      }
      for (const offerId of listedThroughDuplicates) {
        listedOfferIds.add(offerId);
      }
    }
  }

  private async loadInputs() {
    const [
      allCategories,
      allCircularRows,
      existingProductRows,
      allOfferRows,
      persistedAliasRules,
      existingShoppingListRows,
      existingWatchRows,
      existingAliasRuleRows,
    ] = await Promise.all([
      this.db.db
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .orderBy(asc(categories.sortOrder))
        .all(),
      this.db.db
        .select({ id: circulars.id, isNonFood: circulars.isNonFood })
        .from(circulars)
        .all(),
      this.db.db
        .select()
        .from(products)
        .orderBy(asc(products.createdAt), asc(products.id))
        .all(),
      this.loadOfferRows(),
      this.aliasRulesService.getPersistedRules(),
      this.db.db
        .select({
          id: shoppingListEntries.id,
          selectedOfferId: shoppingListEntries.selectedOfferId,
          productId: shoppingListEntries.productId,
          categoryId: shoppingListEntries.categoryId,
        })
        .from(shoppingListEntries)
        .orderBy(asc(shoppingListEntries.id))
        .all(),
      this.db.db
        .select({
          id: watches.id,
          targetProductId: watches.targetProductId,
        })
        .from(watches)
        .orderBy(asc(watches.id))
        .all(),
      this.db.db
        .select({
          id: aliasRules.id,
          ruleType: aliasRules.ruleType,
          matchScope: aliasRules.matchScope,
          matchKey: aliasRules.matchKey,
          targetProductId: aliasRules.targetProductId,
          targetCategoryId: aliasRules.targetCategoryId,
        })
        .from(aliasRules)
        .orderBy(asc(aliasRules.id))
        .all(),
    ]);

    return {
      allCategories,
      existingProductRows,
      allOfferRows,
      persistedAliasRules,
      existingShoppingListRows,
      existingWatchRows,
      existingAliasRuleRows,
      circularIsNonFoodById: new Map(
        allCircularRows.map((c) => [c.id, c.isNonFood]),
      ),
      existingProductsById: new Map<string, ExistingProductRow>(
        existingProductRows.map((p) => [p.id, p]),
      ),
      existingProductsByNormalizedKey: new Map<string, ExistingProductRow>(
        existingProductRows.map((p) => [p.normalizedKey, p]),
      ),
    };
  }

  /**
   * Every Offer, with the Product it is linked to now read from
   * `offer_products` (ADR-0010). The backfill still plans one Product per
   * Offer, so an Offer stands for its first linked Product.
   */
  private async loadOfferRows(): Promise<(typeof offers.$inferSelect)[]> {
    const { productId: _legacyProductId, ...offerColumns } =
      getTableColumns(offers);
    const rows = await this.db.db
      .select({ ...offerColumns, linkedProductIdsJson: linkedProductIdsColumn })
      .from(offers)
      .orderBy(asc(offers.firstSyncedAt), asc(offers.id))
      .all();
    return rows.map(({ linkedProductIdsJson, ...row }) => ({
      ...row,
      productId:
        primaryLinkedProduct(parseLinkedProductIds(linkedProductIdsJson)) ??
        null,
    }));
  }

  private replayClassification(
    inputs: Awaited<ReturnType<BackfillService["loadInputs"]>>,
    listedOfferIds: ReadonlySet<string>,
  ) {
    const {
      allCategories,
      allOfferRows,
      persistedAliasRules,
      existingProductsById,
    } = inputs;
    const validCategoryIdSet = new Set(allCategories.map((c) => c.id));

    // Pass 1: Run deterministic base classifier fresh (isolated from stale DB products)
    // so we know each offer's uncorrupted deterministic normalizedKey/category/brand
    // and can supply up-to-date metadata for AliasRule target products.
    const pass1Products: ExistingProductCandidate[] = [];
    const pass1ByOldProductId = new Map<string, OfferClassificationResult[]>();

    for (const offer of allOfferRows) {
      const listedInNonFoodCircular = listedOfferIds.has(offer.id);
      const result = this.baseClassifier.classify({
        title: offer.title,
        description: offer.description,
        isNonFood: listedInNonFoodCircular,
        chainId: offer.chainId,
        existingProducts: pass1Products,
        categories: allCategories,
      });

      const { categoryId: resolvedCategoryId } = resolveOfferNonFood({
        title: offer.title,
        description: offer.description,
        listedInNonFoodCircular,
        classifiedCategoryId: result.categoryId,
        hasCategoryOverride: false,
        validCategoryIds: validCategoryIdSet,
      });

      trackFreshClassification(pass1Products, result, listedInNonFoodCircular);

      if (offer.productId) {
        const list = pass1ByOldProductId.get(offer.productId) ?? [];
        list.push({ ...result, categoryId: resolvedCategoryId });
        pass1ByOldProductId.set(offer.productId, list);
      }
    }

    const aliasTargetIds = new Set<string>(
      persistedAliasRules
        .map((r) => r.targetProductId)
        .filter((id): id is string => id !== null),
    );
    const aliasTargetCandidates = this.buildAliasTargetCandidates(
      aliasTargetIds,
      existingProductsById,
      pass1ByOldProductId,
    );

    // Pass 2: Classify using AliasRuleOfferClassifier backed by an isolated
    // fresh-products-only base classifier, so Alias Rules execute with full
    // precedence without stale DB products polluting deterministic matching.
    const pass2FreshProducts: ExistingProductCandidate[] = [];
    const freshOnlyBaseClassifier: OfferClassifier = {
      classify: (input) => {
        const res = this.baseClassifier.classify({
          ...input,
          existingProducts: pass2FreshProducts,
        });
        trackFreshClassification(pass2FreshProducts, res, input.isNonFood);
        return res;
      },
    };
    const effectiveClassifier = new AliasRuleOfferClassifier({
      loadRules: () => persistedAliasRules,
      baseClassifier: freshOnlyBaseClassifier,
    });

    const titleRuleKeys = new Set(
      persistedAliasRules
        .filter((r) => r.matchScope === "title")
        .map((r) => r.matchKey),
    );
    const productKeyCategoryRuleByTargetId = new Map<
      string,
      PersistedAliasRuleRecord
    >();
    for (const rule of persistedAliasRules) {
      if (
        rule.ruleType === "category_reassignment" &&
        rule.matchScope === "product_key" &&
        rule.targetProductId &&
        rule.targetCategoryId &&
        validCategoryIdSet.has(rule.targetCategoryId)
      ) {
        productKeyCategoryRuleByTargetId.set(rule.targetProductId, rule);
      }
    }

    const offerPlans: ComputedOfferPlan[] = [];
    const clustersByNormalizedKey = new Map<string, ProductCluster>();

    for (const offer of allOfferRows) {
      const listedInNonFoodCircular = listedOfferIds.has(offer.id);
      const rawQuantity = parseRawQuantity(offer.rawQuantityJson);

      const classification = effectiveClassifier.classify({
        title: offer.title,
        description: offer.description,
        isNonFood: listedInNonFoodCircular,
        chainId: offer.chainId,
        existingProducts: aliasTargetCandidates,
        categories: allCategories,
      });

      const hasCategoryOverride = hasCategoryReassignmentRule(
        persistedAliasRules,
        offer.title,
        offer.description,
        classification.normalizedKey,
        validCategoryIdSet,
      );
      let { categoryId: resolvedCategoryId } = resolveOfferNonFood({
        title: offer.title,
        description: offer.description,
        listedInNonFoodCircular,
        classifiedCategoryId: classification.categoryId,
        hasCategoryOverride,
        validCategoryIds: validCategoryIdSet,
      });

      // Preserve user-confirmed product_key Category reassignment even when
      // deterministic normalizedKey normalization updated a Product's key.
      const normalizedTitle = offerAliasTitleKey(offer.title, offer.description);
      if (
        (!listedInNonFoodCircular || hasCategoryOverride) &&
        offer.productId &&
        !titleRuleKeys.has(normalizedTitle)
      ) {
        const legacyKeyCategoryRule = productKeyCategoryRuleByTargetId.get(
          offer.productId,
        );
        if (legacyKeyCategoryRule?.targetCategoryId) {
          resolvedCategoryId = legacyKeyCategoryRule.targetCategoryId;
        }
      }
      const resolvedIsNonFood = isNonFoodCategory(resolvedCategoryId);
      const aliasTargetProductId =
        classification.matchedExistingProduct &&
        aliasTargetIds.has(classification.productId)
          ? classification.productId
          : null;

      const plan: ComputedOfferPlan = {
        offer,
        listedInNonFoodCircular,
        rawQuantity,
        // Stored values until reconcileClustersAndUnitPrices re-derives them.
        pricing: {
          totalPrice: offer.totalPrice,
          ...pickMemberPricingColumns(offer),
        },
        unitPrice: {
          unitPriceMin: null,
          unitPriceMax: null,
          standardUnit: null,
          minBuyQuantity: 1,
          packSizeDisplay: null,
        },
        classification,
        resolvedCategoryId,
        resolvedIsNonFood,
        resolvedBrand: classification.brand,
        aliasTargetProductId,
      };
      offerPlans.push(plan);

      let cluster = clustersByNormalizedKey.get(classification.normalizedKey);
      if (!cluster) {
        cluster = {
          normalizedKey: classification.normalizedKey,
          offers: [],
          survivingProductId: "",
          isNewProduct: false,
          targetName: classification.productName,
          targetBrand: classification.brand,
          targetCategoryId: resolvedCategoryId,
        };
        clustersByNormalizedKey.set(classification.normalizedKey, cluster);
      }
      cluster.offers.push(plan);
    }

    return {
      offerPlans,
      clusters: [...clustersByNormalizedKey.values()],
      titleRuleKeys,
      productKeyCategoryRuleByTargetId,
    };
  }

  private buildAliasTargetCandidates(
    aliasTargetIds: ReadonlySet<string>,
    existingProductsById: ReadonlyMap<string, ExistingProductRow>,
    pass1ByOldProductId: ReadonlyMap<string, OfferClassificationResult[]>,
  ): ExistingProductCandidate[] {
    const candidates: ExistingProductCandidate[] = [];
    for (const targetId of aliasTargetIds) {
      const existing = existingProductsById.get(targetId);
      if (!existing) {
        continue;
      }
      const pass1Results = pass1ByOldProductId.get(targetId) ?? [];
      if (pass1Results.length === 0) {
        candidates.push({
          id: existing.id,
          name: existing.name,
          normalizedKey: existing.normalizedKey,
          brand: existing.brand,
          categoryId: existing.categoryId,
        });
        continue;
      }

      const chosenKey =
        pass1Results.find((r) => r.normalizedKey === existing.normalizedKey)
          ?.normalizedKey ??
        pickMajority(
          pass1Results.map((r) => r.normalizedKey),
          pass1Results[0]!.normalizedKey,
        );
      const matchingResults = pass1Results.filter(
        (r) => r.normalizedKey === chosenKey,
      );
      const anyNonFood = matchingResults.some((r) =>
        isNonFoodCategory(r.categoryId),
      );
      const chosenCategory = anyNonFood
        ? NONFOOD_CATEGORY_ID
        : pickProductFoodCategory(matchingResults.map((r) => r.categoryId));
      const chosenBrand =
        matchingResults.find((r) => r.brand !== null)?.brand ?? null;
      candidates.push({
        id: existing.id,
        name: existing.name,
        normalizedKey: chosenKey,
        brand: chosenBrand,
        categoryId: chosenCategory,
      });
    }
    return candidates;
  }

  private reconcileClustersAndUnitPrices(
    inputs: Awaited<ReturnType<BackfillService["loadInputs"]>>,
    replay: ReturnType<BackfillService["replayClassification"]>,
  ) {
    const { existingProductsById, existingProductsByNormalizedKey } = inputs;
    const {
      offerPlans,
      clusters,
      titleRuleKeys,
      productKeyCategoryRuleByTargetId,
    } = replay;

    // Resolve final cluster metadata. Each Offer keeps its own non-food status
    // (resolveOfferNonFood); the Product becomes non-food when a Non-food
    // Circular listing made one of its Offers non-food, as on sync.
    for (const cluster of clusters) {
      const madeNonFoodByListing = cluster.offers.some((p) =>
        makesProductNonFood({
          listedInNonFoodCircular: p.listedInNonFoodCircular,
          isNonFood: p.resolvedIsNonFood,
        }),
      );
      if (madeNonFoodByListing) {
        cluster.targetCategoryId = NONFOOD_CATEGORY_ID;
      } else {
        cluster.targetCategoryId = pickProductFoodCategory(
          cluster.offers.map((p) => p.resolvedCategoryId),
        );
        // As on sync, Offers whose text gives no Category inherit the
        // Product's concrete food Category (#78).
        for (const p of cluster.offers) {
          if (
            !titleRuleKeys.has(offerAliasTitleKey(p.offer.title, p.offer.description)) &&
            shouldUpgradeFallbackCategory(
              p.resolvedCategoryId,
              cluster.targetCategoryId,
            )
          ) {
            p.resolvedCategoryId = cluster.targetCategoryId;
          }
        }
      }
      cluster.targetBrand =
        cluster.offers.find((p) => p.resolvedBrand !== null)?.resolvedBrand ??
        null;
    }

    // Assign surviving DB Product IDs deterministically
    const claimedExistingIds = new Set<string>();

    // Pass S1: Exact canonical ID ("prod:" + normalizedKey) or exact existing normalizedKey
    for (const cluster of clusters) {
      const canonicalId = `prod:${cluster.normalizedKey}`;
      if (
        existingProductsById.has(canonicalId) &&
        !claimedExistingIds.has(canonicalId)
      ) {
        cluster.survivingProductId = canonicalId;
        claimedExistingIds.add(canonicalId);
        continue;
      }
      const byKey = existingProductsByNormalizedKey.get(cluster.normalizedKey);
      if (byKey && !claimedExistingIds.has(byKey.id)) {
        cluster.survivingProductId = byKey.id;
        claimedExistingIds.add(byKey.id);
      }
    }

    // Pass S2: Claim an unclaimed existing Product from offer provenance or Alias Rule targets
    for (const cluster of clusters) {
      if (cluster.survivingProductId) {
        continue;
      }

      const candidateCounts = new Map<string, number>();
      for (const p of cluster.offers) {
        if (
          p.offer.productId &&
          existingProductsById.has(p.offer.productId) &&
          !claimedExistingIds.has(p.offer.productId)
        ) {
          candidateCounts.set(
            p.offer.productId,
            (candidateCounts.get(p.offer.productId) ?? 0) + 1,
          );
        }
        if (
          p.aliasTargetProductId &&
          existingProductsById.has(p.aliasTargetProductId) &&
          !claimedExistingIds.has(p.aliasTargetProductId)
        ) {
          candidateCounts.set(
            p.aliasTargetProductId,
            (candidateCounts.get(p.aliasTargetProductId) ?? 0) + 1,
          );
        }
      }

      if (candidateCounts.size > 0) {
        const ranked = [...candidateCounts.entries()].sort((a, b) => {
          if (b[1] !== a[1]) {
            return b[1] - a[1];
          }
          const prodA = existingProductsById.get(a[0])!;
          const prodB = existingProductsById.get(b[0])!;
          if (prodA.createdAt !== prodB.createdAt) {
            return prodA.createdAt.localeCompare(prodB.createdAt);
          }
          return prodA.id.localeCompare(prodB.id);
        });
        const chosenId = ranked[0]![0];
        cluster.survivingProductId = chosenId;
        claimedExistingIds.add(chosenId);
      } else {
        let newId = `prod:${cluster.normalizedKey}`;
        let suffix = 2;
        while (
          existingProductsById.has(newId) ||
          clusters.some((c) => c.survivingProductId === newId)
        ) {
          newId = `prod:${cluster.normalizedKey}-${suffix}`;
          suffix += 1;
        }
        cluster.survivingProductId = newId;
        cluster.isNewProduct = true;
      }
    }

    // Ensure any product_key category_reassignment rule targeting a cluster's
    // surviving product applies uniformly across all offers without a title Alias Rule
    // in that cluster so Run 1 matches Run 2 idempotently.
    for (const cluster of clusters) {
      const rule = productKeyCategoryRuleByTargetId.get(
        cluster.survivingProductId,
      );
      if (!rule?.targetCategoryId) {
        continue;
      }
      cluster.targetCategoryId = rule.targetCategoryId;
      for (const p of cluster.offers) {
        if (!titleRuleKeys.has(offerAliasTitleKey(p.offer.title, p.offer.description))) {
          p.resolvedCategoryId = rule.targetCategoryId;
          p.resolvedIsNonFood = isNonFoodCategory(rule.targetCategoryId);
        }
      }
    }

    // Re-derive the primary (member) price from stored raw data (ADR-0009), then
    // compute Unit Price after non-food resolution & category_reassignment
    // reconciliation so promoted non-food Offers run in non-food mode.
    for (const plan of offerPlans) {
      const upstreamPrice = resolveUpstreamPrice(plan.offer);
      if (upstreamPrice === null) {
        // Keep the stored pricing and Unit Price rather than guess (see resolveUpstreamPrice).
        plan.unitPrice = storedUnitPrice(plan.offer);
        continue;
      }
      const { memberPricing, unitPrice: normalized } = normalizeOfferPricing({
        chainId: plan.offer.chainId,
        title: plan.offer.title,
        description: plan.offer.description,
        upstreamPrice,
        rawQuantity: plan.rawQuantity,
        isNonFood: plan.resolvedIsNonFood,
      });
      plan.pricing = {
        totalPrice: memberPricing.totalPrice,
        ...toMemberPricingColumns(memberPricing),
      };
      plan.unitPrice = {
        unitPriceMin: normalized.unitPriceMin,
        unitPriceMax: normalized.unitPriceMax,
        standardUnit: normalized.standardUnit,
        minBuyQuantity: normalized.minBuyQuantity,
        packSizeDisplay: normalized.packSizeDisplay,
      };
    }

    return { offerPlans, clusters, claimedExistingIds };
  }

  private planDatabaseMutations(
    inputs: Awaited<ReturnType<BackfillService["loadInputs"]>>,
    offerPlans: readonly ComputedOfferPlan[],
    clusters: readonly ProductCluster[],
    claimedExistingIds: ReadonlySet<string>,
    maxExamples: number,
  ) {
    const {
      existingProductRows,
      existingProductsById,
      existingShoppingListRows,
      existingWatchRows,
      existingAliasRuleRows,
    } = inputs;

    // Build product provenance maps for merge/split tracking & FK remapping
    const oldProductOffersCount = new Map<string, number>();
    const oldToNewOfferCounts = new Map<string, Map<string, number>>();
    const newToOldOfferCounts = new Map<string, Map<string, number>>();
    const offerPlanByOfferId = new Map<string, ComputedOfferPlan>();
    const newProductIdByOfferId = new Map<string, string>();

    for (const cluster of clusters) {
      for (const plan of cluster.offers) {
        offerPlanByOfferId.set(plan.offer.id, plan);
        newProductIdByOfferId.set(plan.offer.id, cluster.survivingProductId);
        const oldProdId = plan.offer.productId;
        if (oldProdId) {
          oldProductOffersCount.set(
            oldProdId,
            (oldProductOffersCount.get(oldProdId) ?? 0) + 1,
          );
          const toNew =
            oldToNewOfferCounts.get(oldProdId) ?? new Map<string, number>();
          toNew.set(
            cluster.survivingProductId,
            (toNew.get(cluster.survivingProductId) ?? 0) + 1,
          );
          oldToNewOfferCounts.set(oldProdId, toNew);

          const fromOld =
            newToOldOfferCounts.get(cluster.survivingProductId) ??
            new Map<string, number>();
          fromOld.set(oldProdId, (fromOld.get(oldProdId) ?? 0) + 1);
          newToOldOfferCounts.set(cluster.survivingProductId, fromOld);
        }
      }
    }

    // Determine which unclaimed existing products are deleted vs kept
    const referencedZeroOfferProductIds = new Set<string>();
    for (const row of existingWatchRows) {
      if (row.targetProductId) {
        referencedZeroOfferProductIds.add(row.targetProductId);
      }
    }
    for (const row of existingShoppingListRows) {
      if (row.productId && !row.selectedOfferId) {
        referencedZeroOfferProductIds.add(row.productId);
      }
    }
    for (const row of existingAliasRuleRows) {
      if (row.targetProductId) {
        referencedZeroOfferProductIds.add(row.targetProductId);
      }
    }

    const remapDeletedProductId = new Map<string, string>();
    const productsToDelete: ExistingProductRow[] = [];

    for (const oldProd of existingProductRows) {
      if (claimedExistingIds.has(oldProd.id)) {
        continue;
      }
      const hadOffers = (oldProductOffersCount.get(oldProd.id) ?? 0) > 0;
      if (hadOffers) {
        const targets = oldToNewOfferCounts.get(oldProd.id)!;
        const rankedTargets = [...targets.entries()].sort((a, b) => {
          if (b[1] !== a[1]) {
            return b[1] - a[1];
          }
          return a[0].localeCompare(b[0]);
        });
        remapDeletedProductId.set(oldProd.id, rankedTargets[0]![0]);
        productsToDelete.push(oldProd);
      } else if (!referencedZeroOfferProductIds.has(oldProd.id)) {
        productsToDelete.push(oldProd);
      }
    }

    // Build final product metadata lookup
    const finalProductById = new Map<
      string,
      { id: string; name: string; normalizedKey: string; brand: string | null; categoryId: string }
    >();
    const deletedIdSet = new Set(productsToDelete.map((d) => d.id));
    for (const oldProd of existingProductRows) {
      if (!deletedIdSet.has(oldProd.id)) {
        finalProductById.set(oldProd.id, {
          id: oldProd.id,
          name: oldProd.name,
          normalizedKey: oldProd.normalizedKey,
          brand: oldProd.brand,
          categoryId: oldProd.categoryId,
        });
      }
    }

    const productsToInsert: ProductCluster[] = [];
    const productsToUpdate: Array<{
      cluster: ProductCluster;
      existing: ExistingProductRow;
    }> = [];

    for (const cluster of clusters) {
      if (cluster.isNewProduct) {
        productsToInsert.push(cluster);
        finalProductById.set(cluster.survivingProductId, {
          id: cluster.survivingProductId,
          name: cluster.targetName,
          normalizedKey: cluster.normalizedKey,
          brand: cluster.targetBrand,
          categoryId: cluster.targetCategoryId,
        });
      } else {
        const existing = existingProductsById.get(cluster.survivingProductId)!;
        const metadataChanged =
          existing.normalizedKey !== cluster.normalizedKey ||
          existing.brand !== cluster.targetBrand ||
          existing.categoryId !== cluster.targetCategoryId;
        if (metadataChanged) {
          productsToUpdate.push({ cluster, existing });
        }
        finalProductById.set(cluster.survivingProductId, {
          id: existing.id,
          name: existing.name,
          normalizedKey: cluster.normalizedKey,
          brand: cluster.targetBrand,
          categoryId: cluster.targetCategoryId,
        });
      }
    }

    // Compute Offer updates & audit diffs
    const unitPriceChanges: BackfillUnitPriceChangeExample[] = [];
    let unitPriceChangesCount = 0;
    let memberPricingChangesCount = 0;
    const categoryChanges: BackfillCategoryChangeExample[] = [];
    let categoryChangesCount = 0;
    let productReassignmentsCount = 0;
    const offerUpdates: Array<{
      offerId: string;
      set: MemberPricingColumns & {
        productId: string;
        categoryId: string;
        isNonFood: boolean;
        brand: string | null;
        totalPrice: number;
        unitPriceMin: number | null;
        unitPriceMax: number | null;
        standardUnit: StandardUnit | null;
        minBuyQuantity: number;
        packSizeDisplay: string | null;
      };
    }> = [];

    for (const plan of offerPlans) {
      const newProductId = newProductIdByOfferId.get(plan.offer.id)!;
      const beforeUnitPrice = storedUnitPrice(plan.offer);

      const unitChanged = !unitPricesEqual(beforeUnitPrice, plan.unitPrice);
      const categoryChanged = plan.offer.categoryId !== plan.resolvedCategoryId;
      const productChanged = plan.offer.productId !== newProductId;
      const brandChanged = plan.offer.brand !== plan.resolvedBrand;
      const nonFoodChanged = plan.offer.isNonFood !== plan.resolvedIsNonFood;
      const pricingChanged = !memberPricingEqual(plan.offer, plan.pricing);

      if (pricingChanged) {
        memberPricingChangesCount += 1;
      }

      if (unitChanged) {
        unitPriceChangesCount += 1;
        if (unitPriceChanges.length < maxExamples) {
          unitPriceChanges.push({
            offerId: plan.offer.id,
            title: plan.offer.title,
            chainId: plan.offer.chainId,
            totalPrice: plan.pricing.totalPrice,
            before: beforeUnitPrice,
            after: plan.unitPrice,
          });
        }
      }

      if (categoryChanged) {
        categoryChangesCount += 1;
        if (categoryChanges.length < maxExamples) {
          categoryChanges.push({
            offerId: plan.offer.id,
            title: plan.offer.title,
            chainId: plan.offer.chainId,
            beforeCategoryId: plan.offer.categoryId,
            afterCategoryId: plan.resolvedCategoryId,
          });
        }
      }

      if (productChanged) {
        productReassignmentsCount += 1;
      }

      if (
        unitChanged ||
        categoryChanged ||
        productChanged ||
        brandChanged ||
        nonFoodChanged ||
        pricingChanged
      ) {
        offerUpdates.push({
          offerId: plan.offer.id,
          set: {
            productId: newProductId,
            categoryId: plan.resolvedCategoryId,
            isNonFood: plan.resolvedIsNonFood,
            brand: plan.resolvedBrand,
            ...plan.pricing,
            unitPriceMin: plan.unitPrice.unitPriceMin,
            unitPriceMax: plan.unitPrice.unitPriceMax,
            standardUnit: plan.unitPrice.standardUnit,
            minBuyQuantity: plan.unitPrice.minBuyQuantity,
            packSizeDisplay: plan.unitPrice.packSizeDisplay,
          },
        });
      }
    }

    // Compute Merge & Split audit entries
    const productMerges: BackfillProductMergeExample[] = [];
    let productsMergedCount = 0;
    for (const cluster of clusters) {
      const sourceCounts = newToOldOfferCounts.get(cluster.survivingProductId);
      if (!sourceCounts) {
        continue;
      }
      const absorbed = [...sourceCounts.entries()]
        .filter(([oldId]) => oldId !== cluster.survivingProductId)
        .filter(
          ([oldId]) =>
            remapDeletedProductId.get(oldId) === cluster.survivingProductId,
        );

      if (absorbed.length > 0) {
        productsMergedCount += absorbed.length;
        if (productMerges.length < maxExamples) {
          const surviving = finalProductById.get(cluster.survivingProductId)!;
          productMerges.push({
            survivingProductId: surviving.id,
            survivingProductName: surviving.name,
            survivingNormalizedKey: surviving.normalizedKey,
            absorbedProducts: absorbed.map(([oldId, movedOfferCount]) => ({
              productId: oldId,
              productName: existingProductsById.get(oldId)?.name ?? oldId,
              movedOfferCount,
            })),
          });
        }
      }
    }

    const productSplits: BackfillProductSplitExample[] = [];
    let productsSplitCount = 0;
    for (const [oldProdId, targetCounts] of oldToNewOfferCounts.entries()) {
      if (targetCounts.size >= 2) {
        productsSplitCount += 1;
        if (productSplits.length < maxExamples) {
          const oldProd = existingProductsById.get(oldProdId);
          productSplits.push({
            sourceProductId: oldProdId,
            sourceProductName: oldProd?.name ?? oldProdId,
            resultingProducts: [...targetCounts.entries()].map(
              ([newProdId, offerCount]) => {
                const surviving = finalProductById.get(newProdId)!;
                const sampleOfferTitles = offerPlans
                  .filter(
                    (p) =>
                      p.offer.productId === oldProdId &&
                      newProductIdByOfferId.get(p.offer.id) === newProdId,
                  )
                  .slice(0, 3)
                  .map((p) => p.offer.title);
                return {
                  productId: newProdId,
                  productName: surviving.name,
                  normalizedKey: surviving.normalizedKey,
                  offerCount,
                  sampleOfferTitles,
                };
              },
            ),
          });
        }
      }
    }

    // Compute FK updates for shopping_list_entries, watches, alias_rules
    const shoppingListUpdates: Array<{
      id: number;
      productId: string | null;
      categoryId: string | null;
    }> = [];
    for (const entry of existingShoppingListRows) {
      let nextProductId = entry.productId;
      let nextCategoryId = entry.categoryId;

      if (
        entry.selectedOfferId &&
        offerPlanByOfferId.has(entry.selectedOfferId)
      ) {
        const plan = offerPlanByOfferId.get(entry.selectedOfferId)!;
        nextProductId = newProductIdByOfferId.get(entry.selectedOfferId)!;
        nextCategoryId = plan.resolvedCategoryId;
      } else if (entry.productId) {
        const mapped =
          remapDeletedProductId.get(entry.productId) ?? entry.productId;
        nextProductId = mapped;
        nextCategoryId =
          finalProductById.get(mapped)?.categoryId ?? entry.categoryId;
      }

      if (
        nextProductId !== entry.productId ||
        nextCategoryId !== entry.categoryId
      ) {
        shoppingListUpdates.push({
          id: entry.id,
          productId: nextProductId,
          categoryId: nextCategoryId,
        });
      }
    }

    const watchUpdates: Array<{ id: number; targetProductId: string }> = [];
    for (const watch of existingWatchRows) {
      if (watch.targetProductId) {
        const remapped = remapDeletedProductId.get(watch.targetProductId);
        if (remapped && remapped !== watch.targetProductId) {
          watchUpdates.push({ id: watch.id, targetProductId: remapped });
        }
      }
    }

    const aliasRuleUpdates: Array<{
      id: number;
      targetProductId: string | null;
      matchKey: string;
    }> = [];
    const claimedRuleScopeKeys = new ScopeKeyIndex(existingAliasRuleRows);
    for (const rule of existingAliasRuleRows) {
      const nextTargetProductId = rule.targetProductId
        ? (remapDeletedProductId.get(rule.targetProductId) ??
          rule.targetProductId)
        : null;
      let nextMatchKey = rule.matchKey;

      if (
        rule.ruleType === "category_reassignment" &&
        rule.matchScope === "product_key" &&
        nextTargetProductId
      ) {
        const finalProd = finalProductById.get(nextTargetProductId);
        if (
          finalProd &&
          finalProd.normalizedKey !== rule.matchKey &&
          !claimedRuleScopeKeys.has(rule.matchScope, finalProd.normalizedKey)
        ) {
          claimedRuleScopeKeys.delete(rule.matchScope, rule.matchKey);
          claimedRuleScopeKeys.add(rule.matchScope, finalProd.normalizedKey);
          nextMatchKey = finalProd.normalizedKey;
        }
      }

      if (
        nextTargetProductId !== rule.targetProductId ||
        nextMatchKey !== rule.matchKey
      ) {
        aliasRuleUpdates.push({
          id: rule.id,
          targetProductId: nextTargetProductId,
          matchKey: nextMatchKey,
        });
      }
    }

    return {
      finalProductById,
      productsToDelete,
      productsToInsert,
      productsToUpdate,
      offerUpdates,
      shoppingListUpdates,
      watchUpdates,
      aliasRuleUpdates,
      unitPriceChanges,
      unitPriceChangesCount,
      memberPricingChangesCount,
      categoryChanges,
      categoryChangesCount,
      productReassignmentsCount,
      productMerges,
      productsMergedCount,
      productSplits,
      productsSplitCount,
    };
  }

  /** Stored Offer rows as they will read after the planned Offer updates. */
  private projectOfferRows(
    allOfferRows: readonly OfferRow[],
    offerUpdates: ReturnType<
      BackfillService["planDatabaseMutations"]
    >["offerUpdates"],
    listedOfferIds: ReadonlySet<string>,
  ): ExistingOfferRow[] {
    const setByOfferId = new Map(offerUpdates.map((u) => [u.offerId, u.set]));
    return allOfferRows.map((row) => {
      const projected = { ...row, ...setByOfferId.get(row.id) };
      return {
        ...projected,
        // The backfill links each Offer to the one Product it writes.
        productIds: projected.productId ? [projected.productId] : [],
        listedInNonFoodCircular: listedOfferIds.has(row.id),
      };
    });
  }

  /**
   * Re-normalized primary prices can make overlapping Offers of one Chain
   * identical (e.g. a dual-priced listing and an app-only listing both at the
   * Lidl Plus price). Plans the ADR-0008 merges on the post-update rows so
   * backfill never leaves canonical duplicates behind.
   */
  private planDuplicateOfferMerges(
    projectedRows: readonly ExistingOfferRow[],
  ): OfferClusterSummary<ExistingOfferRow>[] {
    const rowsByChain = new Map<string, ExistingOfferRow[]>();
    for (const row of projectedRows) {
      const bucket = rowsByChain.get(row.chainId) ?? [];
      bucket.push(row);
      rowsByChain.set(row.chainId, bucket);
    }

    return [...rowsByChain.values()].flatMap((rows) =>
      clusterOverlappingOffers(rows)
        .filter((cluster) => cluster.length > 1)
        .map(summarizeOfferCluster),
    );
  }

  private async applyBackfillWrites(
    inputs: Awaited<ReturnType<BackfillService["loadInputs"]>>,
    mutations: ReturnType<BackfillService["planDatabaseMutations"]>,
    nowIso: string,
  ): Promise<void> {
    const statements: BatchItem<"sqlite">[] = [];
    const deletedIdSet = new Set(mutations.productsToDelete.map((p) => p.id));
    const desiredKeys = new Set<string>([
      ...mutations.productsToInsert.map((c) => c.normalizedKey),
      ...mutations.productsToUpdate.map((u) => u.cluster.normalizedKey),
    ]);

    // W1: Park any existing product row whose old normalizedKey collides with a
    // new/updated normalizedKey so UNIQUE(normalized_key) never trips mid-batch.
    for (const existing of inputs.existingProductRows) {
      if (!desiredKeys.has(existing.normalizedKey)) {
        continue;
      }
      const isBeingDeleted = deletedIdSet.has(existing.id);
      const isBeingUpdatedToDifferentKey = mutations.productsToUpdate.some(
        (u) =>
          u.existing.id === existing.id &&
          u.cluster.normalizedKey !== existing.normalizedKey,
      );
      if (isBeingDeleted || isBeingUpdatedToDifferentKey) {
        statements.push(
          this.db.db
            .update(products)
            .set({
              normalizedKey: `__backfill_tmp__${existing.id}`,
              updatedAt: nowIso,
            })
            .where(eq(products.id, existing.id)),
        );
      }
    }

    // W2: Insert newly split/created Products
    for (const cluster of mutations.productsToInsert) {
      statements.push(
        this.db.db.insert(products).values({
          id: cluster.survivingProductId,
          name: cluster.targetName,
          normalizedKey: cluster.normalizedKey,
          brand: cluster.targetBrand,
          categoryId: cluster.targetCategoryId,
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
      );
    }

    // W3: Update Offers & FK references (shopping_list_entries, watches, alias_rules)
    for (const update of mutations.offerUpdates) {
      statements.push(
        this.db.db
          .update(offers)
          .set(update.set)
          .where(eq(offers.id, update.offerId)),
      );
    }
    statements.push(
      ...mirrorOfferProductLinks(
        this.db.db,
        mutations.offerUpdates.map((update) => update.offerId),
      ),
    );
    for (const update of mutations.shoppingListUpdates) {
      statements.push(
        this.db.db
          .update(shoppingListEntries)
          .set({
            productId: update.productId,
            categoryId: update.categoryId,
            updatedAt: nowIso,
          })
          .where(eq(shoppingListEntries.id, update.id)),
      );
    }
    for (const update of mutations.watchUpdates) {
      statements.push(
        this.db.db
          .update(watches)
          .set({
            targetProductId: update.targetProductId,
            updatedAt: nowIso,
          })
          .where(eq(watches.id, update.id)),
      );
    }
    for (const update of mutations.aliasRuleUpdates) {
      statements.push(
        this.db.db
          .update(aliasRules)
          .set({
            targetProductId: update.targetProductId,
            matchKey: update.matchKey,
            updatedAt: nowIso,
          })
          .where(eq(aliasRules.id, update.id)),
      );
    }

    // W4: Delete orphaned/absorbed Products (all FKs now moved away)
    for (const oldProd of mutations.productsToDelete) {
      statements.push(
        this.db.db.delete(products).where(eq(products.id, oldProd.id)),
      );
    }

    // W5: Update surviving Products metadata
    for (const { cluster, existing } of mutations.productsToUpdate) {
      statements.push(
        this.db.db
          .update(products)
          .set({
            normalizedKey: cluster.normalizedKey,
            brand: cluster.targetBrand,
            categoryId: cluster.targetCategoryId,
            updatedAt: nowIso,
          })
          .where(eq(products.id, existing.id)),
      );
    }

    await batchInChunks(this.db.db, statements);
  }

  private computeRemainingAnomalies(
    offerPlans: readonly ComputedOfferPlan[],
    finalProducts: ReadonlyArray<{
      id: string;
      name: string;
      normalizedKey: string;
      brand: string | null;
      categoryId: string;
    }>,
    maxExamples: number,
  ): BackfillAuditReport["anomalies"] {
    const wideUnitPriceRangesAll: BackfillWideUnitPriceAnomaly[] = [];
    const missingUnitPricesAll: BackfillMissingUnitPriceAnomaly[] = [];
    const fallbackCategoryOffersAll: BackfillFallbackCategoryAnomaly[] = [];

    for (const plan of offerPlans) {
      const { unitPriceMin, unitPriceMax, standardUnit, packSizeDisplay } =
        plan.unitPrice;
      if (
        unitPriceMin !== null &&
        unitPriceMax !== null &&
        unitPriceMin > 0 &&
        standardUnit !== null
      ) {
        const ratio = Math.round((unitPriceMax / unitPriceMin) * 100) / 100;
        if (ratio >= WIDE_UNIT_PRICE_RATIO_THRESHOLD) {
          wideUnitPriceRangesAll.push({
            offerId: plan.offer.id,
            title: plan.offer.title,
            chainId: plan.offer.chainId,
            unitPriceMin,
            unitPriceMax,
            ratio,
            standardUnit,
            packSizeDisplay,
          });
        }
      }

      if (unitPriceMin === null || standardUnit === null) {
        missingUnitPricesAll.push({
          offerId: plan.offer.id,
          title: plan.offer.title,
          chainId: plan.offer.chainId,
          totalPrice: plan.offer.totalPrice,
          description: plan.offer.description,
        });
      }

      if (
        !plan.listedInNonFoodCircular &&
        plan.resolvedCategoryId === FALLBACK_FOOD_CATEGORY_ID
      ) {
        fallbackCategoryOffersAll.push({
          offerId: plan.offer.id,
          title: plan.offer.title,
          chainId: plan.offer.chainId,
        });
      }
    }

    const nearDuplicatesAll: BackfillNearDuplicateAnomaly[] = [];
    const productsByCategory = new Map<
      string,
      Array<{
        id: string;
        name: string;
        normalizedKey: string;
        brand: string | null;
        categoryId: string;
        tokens: string[];
      }>
    >();

    for (const prod of finalProducts) {
      const list = productsByCategory.get(prod.categoryId) ?? [];
      list.push({
        ...prod,
        tokens: splitNormalizedKey(prod.normalizedKey),
      });
      productsByCategory.set(prod.categoryId, list);
    }

    for (const [categoryId, categoryProducts] of productsByCategory.entries()) {
      for (let i = 0; i < categoryProducts.length; i += 1) {
        const a = categoryProducts[i]!;
        for (let j = i + 1; j < categoryProducts.length; j += 1) {
          const b = categoryProducts[j]!;
          if (
            a.brand &&
            b.brand &&
            a.brand.toLowerCase() !== b.brand.toLowerCase()
          ) {
            continue;
          }
          if (haveDisjointItemTokens(a, b)) {
            continue;
          }
          const similarity = jaccardSimilarity(a.tokens, b.tokens);
          if (similarity >= NEAR_DUPLICATE_JACCARD_THRESHOLD) {
            nearDuplicatesAll.push({
              categoryId,
              similarity: Math.round(similarity * 100) / 100,
              productA: {
                id: a.id,
                name: a.name,
                brand: a.brand,
                normalizedKey: a.normalizedKey,
              },
              productB: {
                id: b.id,
                name: b.name,
                brand: b.brand,
                normalizedKey: b.normalizedKey,
              },
            });
          }
        }
      }
    }

    nearDuplicatesAll.sort((a, b) => b.similarity - a.similarity);

    return {
      wideUnitPriceRangesCount: wideUnitPriceRangesAll.length,
      wideUnitPriceRanges: wideUnitPriceRangesAll.slice(0, maxExamples),
      missingUnitPricesCount: missingUnitPricesAll.length,
      missingUnitPrices: missingUnitPricesAll.slice(0, maxExamples),
      fallbackCategoryOffersCount: fallbackCategoryOffersAll.length,
      fallbackCategoryOffers: fallbackCategoryOffersAll.slice(0, maxExamples),
      potentialNearDuplicateProductsCount: nearDuplicatesAll.length,
      potentialNearDuplicateProducts: nearDuplicatesAll.slice(0, maxExamples),
    };
  }
}

function formatPriceRange(snap: BackfillUnitPriceSnapshot): string {
  if (snap.unitPriceMin === null || snap.standardUnit === null) {
    return "ingen";
  }
  const range =
    snap.unitPriceMax !== null && snap.unitPriceMax !== snap.unitPriceMin
      ? `${snap.unitPriceMin.toFixed(2)}-${snap.unitPriceMax.toFixed(2)}`
      : snap.unitPriceMin.toFixed(2);
  return `${range} kr/${snap.standardUnit} (minBuy=${snap.minBuyQuantity})`;
}

/** Formats a BackfillAuditReport into a concise human-readable before/after report. */
export function formatBackfillReportText(report: BackfillAuditReport): string {
  const { summary } = report;
  const modeLabel = summary.dryRun ? "DRY-RUN (ingen ændringer skrevet)" : "APPLY (ændringer gemt)";
  const lines: string[] = [
    `=== NemTilbud Backfill Audit [${modeLabel}] ===`,
    `Tidspunkt: ${summary.executedAt}`,
    `Tilbud scannet: ${summary.totalOffersScanned}`,
    `Produkter før -> efter: ${summary.totalProductsBefore} -> ${summary.totalProductsAfter}`,
    `Opdaterede tilbud: ${summary.offersUpdatedCount} (priser: ${summary.unitPriceChangesCount}, medlemspriser: ${summary.memberPricingChangesCount}, kategorier: ${summary.categoryChangesCount}, produkt-flyt: ${summary.productReassignmentsCount})`,
    `Flettede dublet-tilbud: ${summary.duplicateOffersMergedCount}`,
    `Produkter: +${summary.productsCreatedCount} oprettet, ${summary.productsUpdatedCount} opdateret, ${summary.productsMergedCount} flettet, ${summary.productsSplitCount} splittet, -${summary.orphanedProductsDeletedCount} forældreløse slettet`,
    `FK-opdateringer: indkøbsliste=${summary.shoppingListEntriesUpdatedCount}, watches=${summary.watchesUpdatedCount}, aliasregler=${summary.aliasRulesUpdatedCount}`,
  ];

  if (report.unitPriceChanges.length > 0) {
    lines.push("", `Ændrede enhedspriser (${report.unitPriceChanges.length} af ${summary.unitPriceChangesCount}):`);
    for (const item of report.unitPriceChanges) {
      lines.push(
        `  - [${item.chainId}] ${item.title} (${item.totalPrice} kr): ${formatPriceRange(item.before)} -> ${formatPriceRange(item.after)}`,
      );
    }
  }

  if (report.categoryChanges.length > 0) {
    lines.push("", `Ændrede kategorier (${report.categoryChanges.length} af ${summary.categoryChangesCount}):`);
    for (const item of report.categoryChanges) {
      lines.push(
        `  - [${item.chainId}] ${item.title}: ${item.beforeCategoryId ?? "null"} -> ${item.afterCategoryId}`,
      );
    }
  }

  if (report.productMerges.length > 0) {
    lines.push("", `Flettede produkter (${report.productMerges.length} grupper):`);
    for (const merge of report.productMerges) {
      const absorbedText = merge.absorbedProducts
        .map((a) => `${a.productName} (${a.movedOfferCount})`)
        .join(", ");
      lines.push(
        `  - ${merge.survivingProductName} [${merge.survivingNormalizedKey}] <- ${absorbedText}`,
      );
    }
  }

  if (report.productSplits.length > 0) {
    lines.push("", `Splittede produkter (${report.productSplits.length}):`);
    for (const split of report.productSplits) {
      const parts = split.resultingProducts
        .map((r) => `${r.normalizedKey} (${r.offerCount})`)
        .join(" | ");
      lines.push(`  - ${split.sourceProductName} [${split.sourceProductId}] -> ${parts}`);
    }
  }

  lines.push(
    "",
    `Resterende anomalier:`,
    `  - Brede prisintervaller (>=${WIDE_UNIT_PRICE_RATIO_THRESHOLD}x): ${report.anomalies.wideUnitPriceRangesCount}`,
    `  - Manglende enhedspris: ${report.anomalies.missingUnitPricesCount}`,
    `  - Fallback (kolonial-og-konserves): ${report.anomalies.fallbackCategoryOffersCount}`,
    `  - Mulige dublet-produkter: ${report.anomalies.potentialNearDuplicateProductsCount}`,
  );

  return `${lines.join("\n")}\n`;
}
