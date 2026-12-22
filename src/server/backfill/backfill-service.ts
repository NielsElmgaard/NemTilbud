import { asc, eq, getTableColumns, isNotNull } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { UnitPriceValues } from "../../shared/product-unit-price.js";
import type { StandardUnit } from "../../shared/types.js";
import {
  offerAliasTitleKey,
  type PersistedAliasRuleRecord,
} from "../alias-rules/alias-rule-keys.js";
import {
  AliasRuleOfferClassifier,
  findItemTypeAliasRule,
  hasCategoryReassignmentRule,
  isMovedByAliasRule,
  offerProductTitles,
  resolveProductItemType,
} from "../alias-rules/alias-rule-offer-classifier.js";
import { AliasRulesService } from "../alias-rules/alias-rules-service.js";
import { type AppDatabase, batchInChunks } from "../db/database.js";
import {
  linkedProductIdsColumn,
  type OfferProductSet,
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
import type { Clock, ExternalQuantity } from "../ingestion/circular-data-source.js";
import {
  clusterOverlappingOffers,
  findOffersListedThroughDuplicates,
  parseRawQuantity,
  type OfferClusterSummary,
  summarizeOfferCluster,
} from "../ingestion/offer-deduplication.js";
import { deriveLinkUnitPrices } from "../ingestion/link-unit-price.js";
import {
  type ExistingOfferRow,
  OfferDuplicateReconciler,
} from "../ingestion/offer-duplicate-reconciler.js";
import { classifyAlternatives } from "../matching/alternative-offers.js";
import {
  makesProductNonFood,
  resolveOfferNonFood,
} from "../matching/non-food-resolution.js";
import {
  DeterministicOfferClassifier,
  type ExistingProductCandidate,
  FALLBACK_FOOD_CATEGORY_ID,
  isConcreteFoodCategory,
  isMultiItemOffer,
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

/** The own Unit Price of one of an Offer's Products (ADR-0012), null for none. */
export interface BackfillLinkUnitPriceChangeExample {
  offerId: string;
  title: string;
  chainId: string;
  productId: string;
  productName: string;
  standardUnit: StandardUnit | null;
  before: UnitPriceValues | null;
  after: UnitPriceValues | null;
}

export interface BackfillCategoryChangeExample {
  offerId: string;
  title: string;
  chainId: string;
  beforeCategoryId: string | null;
  afterCategoryId: string;
}

/** An existing Product whose Category changes, its Offers' own or not (#159). */
export interface BackfillProductCategoryChangeExample {
  productId: string;
  productName: string;
  beforeCategoryId: string;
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
  /** Products in Offers whose own Unit Price or pack size changed (ADR-0012). */
  linkUnitPriceChangesCount: number;
  /** Offers whose primary price or Member Requirement changed on re-normalization (ADR-0009). */
  memberPricingChangesCount: number;
  /** Redundant overlapping Offers merged onto their canonical winner (ADR-0008). */
  duplicateOffersMergedCount: number;
  /** Offers whose Category changes. */
  categoryChangesCount: number;
  /** Existing Products whose Category changes. */
  productCategoryChangesCount: number;
  /** Products whose Item Type the backfill sets, changes or clears (ADR-0011). */
  itemTypeChangesCount: number;
  productReassignmentsCount: number;
  productsCreatedCount: number;
  productsUpdatedCount: number;
  productsMergedCount: number;
  productsSplitCount: number;
  orphanedProductsDeletedCount: number;
  shoppingListEntriesUpdatedCount: number;
  watchesUpdatedCount: number;
  aliasRulesUpdatedCount: number;
  /** Alternative Offers newly linked to one Product per alternative (ADR-0010). */
  alternativeOffersSplitCount: number;
  /**
   * Combined Products deleted because nothing points at them any more; also
   * counted in `orphanedProductsDeletedCount`.
   */
  combinedProductsDeletedCount: number;
  hasChanges: boolean;
}

/**
 * A Watch, Shopping List entry or Alias Rule that points at a combined
 * Product: one made for an Alternative Offer's whole title. The backfill does
 * not move it to one of the alternatives, so it keeps that Product, without
 * Offers (ADR-0010).
 */
export interface BackfillCombinedProductReferences {
  watches: Array<{ watchId: number; name: string; productId: string }>;
  shoppingListEntries: Array<{
    entryId: number;
    label: string;
    productId: string;
  }>;
  /** Rules keyed on a combined Product's key or targeting a combined Product. */
  aliasRules: Array<{
    ruleId: number;
    ruleType: string;
    matchScope: string;
    matchKey: string;
    targetProductId: string | null;
  }>;
}

/** Item Types of the Products after the backfill (ADR-0011). */
export interface BackfillItemTypeReport {
  /** Products per Item Type, in list order; Item Types without Products left out. */
  counts: Array<{ itemTypeId: string; name: string; productCount: number }>;
  productsWithoutItemTypeCount: number;
  /**
   * Every Product without an Item Type, by name: the whole list, not capped
   * by maxExamples, so the dry-run can be reviewed in full (#93).
   */
  productsWithoutItemType: Array<{ productId: string; name: string }>;
}

export interface BackfillAuditReport {
  summary: BackfillAuditSummary;
  itemTypes: BackfillItemTypeReport;
  unitPriceChanges: BackfillUnitPriceChangeExample[];
  linkUnitPriceChanges: BackfillLinkUnitPriceChangeExample[];
  categoryChanges: BackfillCategoryChangeExample[];
  productCategoryChanges: BackfillProductCategoryChangeExample[];
  productMerges: BackfillProductMergeExample[];
  productSplits: BackfillProductSplitExample[];
  combinedProductReferences: BackfillCombinedProductReferences;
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
  itemTypeId: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * A stored Offer. `primaryProductId` is its primary linked Product and
 * `storedProductIds` every Product `offer_products` links it to (ADR-0010).
 * `storedLinkUnitPrices` holds the Products with their own Unit Price in it.
 */
type OfferRow = typeof offers.$inferSelect & {
  primaryProductId: string | null;
  storedProductIds: readonly string[];
  storedLinkUnitPrices: ReadonlyMap<string, UnitPriceValues>;
};

/** Primary price and Member Requirement columns re-derived from stored raw data. */
interface OfferPricingPlan extends MemberPricingColumns {
  totalPrice: number;
}

/**
 * What a Product cluster is planned from: an Offer, or one alternative of an
 * Alternative Offer the backfill splits (ADR-0010).
 */
interface ClusterMember {
  offer: OfferRow;
  /** Listed in a Non-food Circular, directly or through a merged duplicate (#75). */
  listedInNonFoodCircular: boolean;
  classification: OfferClassificationResult;
  resolvedCategoryId: string;
  resolvedIsNonFood: boolean;
  resolvedBrand: string | null;
  aliasTargetProductId: string | null;
  /** An alternative of an Offer linked to one Product per alternative. */
  isAlternative: boolean;
}

interface ComputedOfferPlan extends ClusterMember {
  rawQuantity: ExternalQuantity | null;
  pricing: OfferPricingPlan;
  unitPrice: BackfillUnitPriceSnapshot;
  /** One per alternative of an Alternative Offer; empty for any other Offer. */
  alternatives: ClusterMember[];
}

interface ProductCluster {
  normalizedKey: string;
  offers: ClusterMember[];
  survivingProductId: string;
  isNewProduct: boolean;
  targetName: string;
  targetBrand: string | null;
  targetCategoryId: string;
  targetItemTypeId: string | null;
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

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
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

function linkUnitPricesEqual(
  a: UnitPriceValues | null,
  b: UnitPriceValues | null,
): boolean {
  return (
    numbersEqual(a?.unitPriceMin ?? null, b?.unitPriceMin ?? null) &&
    numbersEqual(a?.unitPriceMax ?? null, b?.unitPriceMax ?? null) &&
    (a?.packSizeDisplay ?? null) === (b?.packSizeDisplay ?? null)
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
    const linkPlan = this.planLinkUpdates(
      inputs,
      offerPlans,
      mutations,
      duplicateMerges,
      mergedAwayOfferIds,
      maxExamples,
    );
    const duplicateOffersMergedCount = mergedAwayOfferIds.size;
    // Offers merged away are reported as merges only, never also as updates.
    const updatedOfferIds = [
      ...new Set(
        [...mutations.offerUpdates, ...linkPlan.linkUpdates].map(
          (update) => update.offerId,
        ),
      ),
    ].filter((offerId) => !mergedAwayOfferIds.has(offerId));

    if (!dryRun) {
      await this.applyBackfillWrites(
        inputs,
        mutations,
        linkPlan.linkUpdates,
        nowIso,
      );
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
      linkPlan.linkUpdates.length > 0 ||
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
        linkUnitPriceChangesCount: linkPlan.linkUnitPriceChangesCount,
        memberPricingChangesCount: mutations.memberPricingChangesCount,
        duplicateOffersMergedCount,
        categoryChangesCount: mutations.categoryChangesCount,
        productCategoryChangesCount: mutations.productCategoryChangesCount,
        itemTypeChangesCount: mutations.itemTypeChangesCount,
        productReassignmentsCount: mutations.productReassignmentsCount,
        productsCreatedCount: mutations.productsToInsert.length,
        productsUpdatedCount: mutations.productsToUpdate.length,
        productsMergedCount: mutations.productsMergedCount,
        productsSplitCount: mutations.productsSplitCount,
        orphanedProductsDeletedCount: mutations.productsToDelete.length,
        shoppingListEntriesUpdatedCount: mutations.shoppingListUpdates.length,
        watchesUpdatedCount: mutations.watchUpdates.length,
        aliasRulesUpdatedCount: mutations.aliasRuleUpdates.length,
        alternativeOffersSplitCount: mutations.alternativeOffersSplitCount,
        combinedProductsDeletedCount: mutations.combinedProductsDeletedCount,
        hasChanges,
      },
      itemTypes: summarizeItemTypes(
        inputs.allItemTypes,
        [...mutations.finalProductById.values()],
      ),
      unitPriceChanges: mutations.unitPriceChanges,
      linkUnitPriceChanges: linkPlan.linkUnitPriceChanges,
      categoryChanges: mutations.categoryChanges,
      productCategoryChanges: mutations.productCategoryChanges,
      productMerges: mutations.productMerges,
      productSplits: mutations.productSplits,
      combinedProductReferences: mutations.combinedProductReferences,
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

  /**
   * Plans the rows of `offer_products` to rewrite: those of Offers whose
   * Products or own Unit Prices change. The Unit Prices are derived as a sync
   * after this run would, from the final Products, Alias Rules and prices,
   * and from the variants an Offer keeps when duplicates are merged onto it,
   * so a second run finds nothing to change (ADR-0012).
   */
  private planLinkUpdates(
    inputs: Awaited<ReturnType<BackfillService["loadInputs"]>>,
    offerPlans: readonly ComputedOfferPlan[],
    mutations: ReturnType<BackfillService["planDatabaseMutations"]>,
    duplicateMerges: readonly OfferClusterSummary<ExistingOfferRow>[],
    mergedAwayOfferIds: ReadonlySet<string>,
    maxExamples: number,
  ) {
    const ruleUpdateById = new Map(
      mutations.aliasRuleUpdates.map((update) => [update.id, update]),
    );
    const finalAliasRules = inputs.persistedAliasRules.map((rule) => ({
      ...rule,
      ...ruleUpdateById.get(rule.id),
    }));
    const context = {
      classifier: new AliasRuleOfferClassifier({
        loadRules: () => finalAliasRules,
        baseClassifier: this.baseClassifier,
      }),
      aliasRules: finalAliasRules,
      categories: inputs.allCategories,
      // In a fixed order, which decides between equally similar Products.
      products: [...mutations.finalProductById.values()].sort((a, b) =>
        a.id < b.id ? -1 : 1,
      ),
    };
    const variantsByWinnerId = new Map(
      duplicateMerges.map((merge) => [merge.winner.id, merge.merged.variantsJson]),
    );

    const linkUpdates: OfferProductSet[] = [];
    const linkUnitPriceChanges: BackfillLinkUnitPriceChangeExample[] = [];
    let linkUnitPriceChangesCount = 0;
    for (const { offer, pricing, unitPrice, ...plan } of offerPlans) {
      const productIds = mutations.newProductIdsByOfferId.get(offer.id)!;
      const productsChanged = !sameIds(offer.storedProductIds, productIds);
      if (mergedAwayOfferIds.has(offer.id)) {
        // Deleted by the merge; until then it keeps a link to live Products.
        if (productsChanged) {
          linkUpdates.push({ offerId: offer.id, productIds });
        }
        continue;
      }

      const unitPrices = deriveLinkUnitPrices(
        {
          ...offer,
          ...unitPrice,
          totalPrice: pricing.totalPrice,
          isNonFood: plan.resolvedIsNonFood,
          listedInNonFoodCircular: plan.listedInNonFoodCircular,
          productIds,
          variantsJson: variantsByWinnerId.get(offer.id) ?? offer.variantsJson,
        },
        context,
      );
      const changedProductIds = productIds.filter(
        (productId) =>
          !linkUnitPricesEqual(
            offer.storedLinkUnitPrices.get(productId) ?? null,
            unitPrices.get(productId) ?? null,
          ),
      );
      if (productsChanged || changedProductIds.length > 0) {
        linkUpdates.push({ offerId: offer.id, productIds, unitPrices });
      }
      linkUnitPriceChangesCount += changedProductIds.length;
      for (const productId of changedProductIds) {
        if (linkUnitPriceChanges.length < maxExamples) {
          linkUnitPriceChanges.push({
            offerId: offer.id,
            title: offer.title,
            chainId: offer.chainId,
            productId,
            productName:
              mutations.finalProductById.get(productId)?.name ?? productId,
            standardUnit: unitPrice.standardUnit,
            before: offer.storedLinkUnitPrices.get(productId) ?? null,
            after: unitPrices.get(productId) ?? null,
          });
        }
      }
    }
    return { linkUpdates, linkUnitPriceChanges, linkUnitPriceChangesCount };
  }

  private async loadInputs() {
    const [
      allCategories,
      allItemTypes,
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
        .select({ id: itemTypes.id, name: itemTypes.name })
        .from(itemTypes)
        .orderBy(asc(itemTypes.sortOrder))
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
          label: shoppingListEntries.label,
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
          name: watches.name,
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
      allItemTypes,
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

  /** Every Offer, with the Products `offer_products` links it to (ADR-0010). */
  private async loadOfferRows(): Promise<OfferRow[]> {
    const rows = await this.db.db
      .select({
        ...getTableColumns(offers),
        linkedProductIdsJson: linkedProductIdsColumn,
      })
      .from(offers)
      .orderBy(asc(offers.firstSyncedAt), asc(offers.id))
      .all();
    const ownUnitPriceLinks = await this.db.db
      .select()
      .from(offerProducts)
      .where(isNotNull(offerProducts.unitPriceMin))
      .all();
    const linkUnitPricesByOfferId = new Map<string, Map<string, UnitPriceValues>>();
    for (const { offerId, productId, ...values } of ownUnitPriceLinks) {
      const byProductId = linkUnitPricesByOfferId.get(offerId) ?? new Map();
      byProductId.set(productId, values);
      linkUnitPricesByOfferId.set(offerId, byProductId);
    }
    return rows.map(({ linkedProductIdsJson, ...row }) => {
      const storedProductIds = parseLinkedProductIds(linkedProductIdsJson);
      return {
        ...row,
        primaryProductId: primaryLinkedProduct(storedProductIds) ?? null,
        storedProductIds,
        storedLinkUnitPrices: linkUnitPricesByOfferId.get(row.id) ?? new Map(),
      };
    });
  }

  private replayClassification(
    inputs: Awaited<ReturnType<BackfillService["loadInputs"]>>,
    listedOfferIds: ReadonlySet<string>,
  ) {
    const {
      allCategories,
      allOfferRows,
      existingProductRows,
      persistedAliasRules,
      existingProductsById,
    } = inputs;
    const validCategoryIdSet = new Set(allCategories.map((c) => c.id));

    /** An Offer as both passes classify it, and the titles it is split into. */
    const classificationInputOf = (
      offer: OfferRow,
      existingProducts: readonly ExistingProductCandidate[],
    ) => ({
      classificationInput: {
        title: offer.title,
        description: offer.description,
        isNonFood: listedOfferIds.has(offer.id),
        chainId: offer.chainId,
        existingProducts,
        categories: allCategories,
      },
      titles: offerProductTitles(
        persistedAliasRules,
        offer.title,
        offer.description,
        existingProducts,
      ),
    });

    // Alias Rules, then deterministic matching against `freshProducts` alone,
    // to which a tracking classifier adds the Products it creates.
    const freshOnlyClassifier = (
      freshProducts: ExistingProductCandidate[],
      track: boolean,
    ) =>
      new AliasRuleOfferClassifier({
        loadRules: () => persistedAliasRules,
        baseClassifier: {
          classify: (input) => {
            const res = this.baseClassifier.classify({
              ...input,
              existingProducts: freshProducts,
            });
            if (track) {
              trackFreshClassification(freshProducts, res, input.isNonFood);
            }
            return res;
          },
        },
      });

    // Pass 1: Run deterministic base classifier fresh (isolated from stale DB products)
    // so we know each offer's uncorrupted deterministic normalizedKey/category/brand
    // and can supply up-to-date metadata for AliasRule target products. Only a
    // Product's own Offers describe it: an Alternative Offer's whole title gives
    // no Product's key, and an Offer an Alias Rule moved gives the key of the
    // Product it came from. As in pass 2, only the alternatives of an
    // Alternative Offer become fresh Products, which later Offers can match.
    const pass1Products: ExistingProductCandidate[] = [];
    const pass1AlternativeClassifier = freshOnlyClassifier(pass1Products, true);
    const pass1ByOldProductId = new Map<string, OfferClassificationResult[]>();

    for (const offer of allOfferRows) {
      const listedInNonFoodCircular = listedOfferIds.has(offer.id);
      const { classificationInput, titles } = classificationInputOf(
        offer,
        existingProductRows,
      );
      if (titles.length > 1) {
        classifyAlternatives(
          pass1AlternativeClassifier,
          classificationInput,
          titles,
        );
        continue;
      }
      if (isMovedByAliasRule(persistedAliasRules, classificationInput)) {
        continue;
      }
      const result = this.baseClassifier.classify({
        ...classificationInput,
        existingProducts: pass1Products,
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

      if (offer.primaryProductId) {
        const list = pass1ByOldProductId.get(offer.primaryProductId) ?? [];
        list.push({ ...result, categoryId: resolvedCategoryId });
        pass1ByOldProductId.set(offer.primaryProductId, list);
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
    // An Alternative Offer's whole title is classified without becoming a
    // fresh Product, as on sync: only its alternatives become Products.
    const pass2FreshProducts: ExistingProductCandidate[] = [];
    // Every classification but an Alternative Offer's whole title tracks.
    const effectiveClassifier = freshOnlyClassifier(pass2FreshProducts, true);
    const untrackedClassifier = freshOnlyClassifier(pass2FreshProducts, false);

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

      // As on sync, an Alternative Offer links to one Product per
      // alternative, unless a title-scoped Alias Rule assigns its whole
      // title to one Product (ADR-0010).
      const { classificationInput, titles } = classificationInputOf(
        offer,
        aliasTargetCandidates,
      );
      const classification = (
        titles.length > 1 ? untrackedClassifier : effectiveClassifier
      ).classify(classificationInput);
      const alternatives: ClusterMember[] =
        titles.length > 1
          ? classifyAlternatives(
              effectiveClassifier,
              classificationInput,
              titles,
            ).map(({ title, classification: alternative }) => {
              const { categoryId } = resolveOfferNonFood({
                title,
                description: offer.description,
                listedInNonFoodCircular,
                classifiedCategoryId: alternative.categoryId,
                hasCategoryOverride: hasCategoryReassignmentRule(
                  persistedAliasRules,
                  title,
                  offer.description,
                  alternative.normalizedKey,
                  listedInNonFoodCircular,
                  validCategoryIdSet,
                ),
                validCategoryIds: validCategoryIdSet,
              });
              return {
                offer,
                listedInNonFoodCircular,
                classification: alternative,
                resolvedCategoryId: categoryId,
                resolvedIsNonFood: isNonFoodCategory(categoryId),
                resolvedBrand: alternative.brand,
                aliasTargetProductId:
                  alternative.matchedExistingProduct &&
                  aliasTargetIds.has(alternative.productId)
                    ? alternative.productId
                    : null,
                isAlternative: true,
              };
            })
          : [];

      const hasCategoryOverride = hasCategoryReassignmentRule(
        persistedAliasRules,
        offer.title,
        offer.description,
        classification.normalizedKey,
        listedInNonFoodCircular,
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
        offer.primaryProductId &&
        !titleRuleKeys.has(normalizedTitle)
      ) {
        const legacyKeyCategoryRule = productKeyCategoryRuleByTargetId.get(
          offer.primaryProductId,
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
        isAlternative: false,
        alternatives,
      };
      offerPlans.push(plan);

      for (const member of alternatives.length > 0 ? alternatives : [plan]) {
        const { normalizedKey, productName, brand } = member.classification;
        let cluster = clustersByNormalizedKey.get(normalizedKey);
        if (!cluster) {
          cluster = {
            normalizedKey,
            offers: [],
            survivingProductId: "",
            isNewProduct: false,
            targetName: productName,
            targetBrand: brand,
            targetCategoryId: member.resolvedCategoryId,
            targetItemTypeId: null,
          };
          clustersByNormalizedKey.set(normalizedKey, cluster);
        }
        cluster.offers.push(member);
      }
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
        // An alternative does not claim its Offer's combined Product: a Watch
        // on that Product would then silently watch this one alternative.
        if (
          !p.isAlternative &&
          p.offer.primaryProductId &&
          existingProductsById.has(p.offer.primaryProductId) &&
          !claimedExistingIds.has(p.offer.primaryProductId)
        ) {
          candidateCounts.set(
            p.offer.primaryProductId,
            (candidateCounts.get(p.offer.primaryProductId) ?? 0) + 1,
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
    const offerPlanByOfferId = new Map(
      offerPlans.map((plan) => [plan.offer.id, plan]),
    );
    const newProductIdsByOfferId = new Map<string, string[]>();

    for (const cluster of clusters) {
      for (const plan of cluster.offers) {
        const productIds = newProductIdsByOfferId.get(plan.offer.id) ?? [];
        if (!productIds.includes(cluster.survivingProductId)) {
          productIds.push(cluster.survivingProductId);
          productIds.sort();
        }
        newProductIdsByOfferId.set(plan.offer.id, productIds);
        // An alternative's Product is not its combined Product's successor:
        // provenance never moves a reference from one to the other.
        const oldProdId = plan.isAlternative ? null : plan.offer.primaryProductId;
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
      // An entry for an Alternative Offer keeps its own Product (see below).
      if (
        row.productId &&
        (!row.selectedOfferId ||
          (newProductIdsByOfferId.get(row.selectedOfferId)?.length ?? 0) > 1)
      ) {
        referencedZeroOfferProductIds.add(row.productId);
      }
    }
    for (const row of existingAliasRuleRows) {
      if (row.targetProductId) {
        referencedZeroOfferProductIds.add(row.targetProductId);
      }
    }

    // A combined Product is one an Alternative Offer the backfill splits was
    // linked to and that none of its alternatives keeps (ADR-0010).
    const combinedProductIds = new Set<string>();
    for (const plan of offerPlans) {
      if ((newProductIdsByOfferId.get(plan.offer.id)?.length ?? 0) < 2) {
        continue;
      }
      for (const productId of plan.offer.storedProductIds) {
        if (!claimedExistingIds.has(productId)) {
          combinedProductIds.add(productId);
        }
      }
    }
    const referencedProductIds = new Set<string>(
      [
        ...existingWatchRows.map((row) => row.targetProductId),
        ...existingShoppingListRows.map((row) => row.productId),
        ...existingAliasRuleRows.map((row) => row.targetProductId),
      ].filter((id): id is string => id !== null),
    );

    const remapDeletedProductId = new Map<string, string>();
    const productsToDelete: ExistingProductRow[] = [];
    let combinedProductsDeletedCount = 0;

    for (const oldProd of existingProductRows) {
      if (claimedExistingIds.has(oldProd.id)) {
        continue;
      }
      // A combined Product keeps whatever points at it, without Offers; it
      // never passes a reference on to the Product with most of its Offers.
      if (combinedProductIds.has(oldProd.id)) {
        if (!referencedProductIds.has(oldProd.id)) {
          productsToDelete.push(oldProd);
          combinedProductsDeletedCount += 1;
        }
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
      {
        id: string;
        name: string;
        normalizedKey: string;
        brand: string | null;
        categoryId: string;
        itemTypeId: string | null;
      }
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
          itemTypeId: oldProd.itemTypeId,
        });
      }
    }

    // The Item Type an Alias Rule gives a Product wins over the keywords; a
    // rule follows its Product as the Product key does (ADR-0011).
    const itemTypeRuleByProductId = new Map<string, PersistedAliasRuleRecord>();
    for (const rule of inputs.persistedAliasRules) {
      if (rule.ruleType === "item_type_assignment" && rule.targetProductId) {
        const productId =
          remapDeletedProductId.get(rule.targetProductId) ??
          rule.targetProductId;
        if (!itemTypeRuleByProductId.has(productId)) {
          itemTypeRuleByProductId.set(productId, rule);
        }
      }
    }
    const clusterItemType = (cluster: ProductCluster, name: string) =>
      resolveProductItemType({
        itemTypeRule:
          itemTypeRuleByProductId.get(cluster.survivingProductId) ??
          findItemTypeAliasRule(
            inputs.persistedAliasRules,
            cluster.normalizedKey,
          ),
        productName: name,
        categoryId: cluster.targetCategoryId,
        fromMultiItemOffer: cluster.offers.some(
          (member) =>
            !member.isAlternative &&
            isMultiItemOffer(member.offer.title, member.offer.description),
        ),
      });
    let itemTypeChangesCount = 0;

    const productsToInsert: ProductCluster[] = [];
    const productsToUpdate: Array<{
      cluster: ProductCluster;
      existing: ExistingProductRow;
    }> = [];
    const productCategoryChanges: BackfillProductCategoryChangeExample[] = [];
    let productCategoryChangesCount = 0;

    for (const cluster of clusters) {
      if (cluster.isNewProduct) {
        cluster.targetItemTypeId = clusterItemType(cluster, cluster.targetName);
        if (cluster.targetItemTypeId !== null) {
          itemTypeChangesCount += 1;
        }
        productsToInsert.push(cluster);
        finalProductById.set(cluster.survivingProductId, {
          id: cluster.survivingProductId,
          name: cluster.targetName,
          normalizedKey: cluster.normalizedKey,
          brand: cluster.targetBrand,
          categoryId: cluster.targetCategoryId,
          itemTypeId: cluster.targetItemTypeId,
        });
      } else {
        const existing = existingProductsById.get(cluster.survivingProductId)!;
        cluster.targetItemTypeId = clusterItemType(cluster, existing.name);
        const itemTypeChanged = existing.itemTypeId !== cluster.targetItemTypeId;
        if (itemTypeChanged) {
          itemTypeChangesCount += 1;
        }
        const categoryChanged =
          existing.categoryId !== cluster.targetCategoryId;
        if (categoryChanged) {
          productCategoryChangesCount += 1;
          if (productCategoryChanges.length < maxExamples) {
            productCategoryChanges.push({
              productId: existing.id,
              productName: existing.name,
              beforeCategoryId: existing.categoryId,
              afterCategoryId: cluster.targetCategoryId,
            });
          }
        }
        const metadataChanged =
          existing.normalizedKey !== cluster.normalizedKey ||
          existing.brand !== cluster.targetBrand ||
          categoryChanged ||
          itemTypeChanged;
        if (metadataChanged) {
          productsToUpdate.push({ cluster, existing });
        }
        finalProductById.set(cluster.survivingProductId, {
          id: existing.id,
          name: existing.name,
          normalizedKey: cluster.normalizedKey,
          brand: cluster.targetBrand,
          categoryId: cluster.targetCategoryId,
          itemTypeId: cluster.targetItemTypeId,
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
    let alternativeOffersSplitCount = 0;
    const offerUpdates: Array<{
      offerId: string;
      /** The Products the Offer links to, sorted; planLinkUpdates writes them. */
      productIds: string[];
      set: MemberPricingColumns & {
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
      const newProductIds = newProductIdsByOfferId.get(plan.offer.id)!;
      const beforeUnitPrice = storedUnitPrice(plan.offer);

      const unitChanged = !unitPricesEqual(beforeUnitPrice, plan.unitPrice);
      const categoryChanged = plan.offer.categoryId !== plan.resolvedCategoryId;
      const productChanged = !sameIds(
        plan.offer.storedProductIds,
        newProductIds,
      );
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
        if (newProductIds.length > 1) {
          alternativeOffersSplitCount += 1;
        }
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
          productIds: newProductIds,
          set: {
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
                      p.offer.primaryProductId === oldProdId &&
                      newProductIdsByOfferId.get(p.offer.id)?.includes(newProdId),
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
        const offerProductIds = newProductIdsByOfferId.get(
          entry.selectedOfferId,
        )!;
        // An entry for an Alternative Offer keeps its own Product, or none:
        // the Offer is not for any one of its Products (ADR-0010).
        nextProductId =
          offerProductIds.length === 1
            ? offerProductIds[0]!
            : entry.productId &&
              (remapDeletedProductId.get(entry.productId) ?? entry.productId);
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
        ((rule.ruleType === "category_reassignment" &&
          rule.matchScope === "product_key") ||
          (rule.ruleType === "item_type_assignment" &&
            rule.matchScope === "item_type_product_key")) &&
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

    const combinedProductKeys = new Set(
      existingProductRows
        .filter((p) => combinedProductIds.has(p.id))
        .map((p) => p.normalizedKey),
    );
    const combinedProductReferences: BackfillCombinedProductReferences = {
      watches: existingWatchRows.flatMap((watch) =>
        watch.targetProductId && combinedProductIds.has(watch.targetProductId)
          ? [
              {
                watchId: watch.id,
                name: watch.name,
                productId: watch.targetProductId,
              },
            ]
          : [],
      ),
      shoppingListEntries: existingShoppingListRows.flatMap((entry) =>
        entry.productId && combinedProductIds.has(entry.productId)
          ? [
              {
                entryId: entry.id,
                label: entry.label,
                productId: entry.productId,
              },
            ]
          : [],
      ),
      aliasRules: existingAliasRuleRows
        .filter(
          (rule) =>
            ((rule.matchScope === "product_key" ||
              rule.matchScope === "item_type_product_key") &&
              combinedProductKeys.has(rule.matchKey)) ||
            (rule.targetProductId !== null &&
              combinedProductIds.has(rule.targetProductId)),
        )
        .map((rule) => ({
          ruleId: rule.id,
          ruleType: rule.ruleType,
          matchScope: rule.matchScope,
          matchKey: rule.matchKey,
          targetProductId: rule.targetProductId,
        })),
    };

    return {
      itemTypeChangesCount,
      combinedProductReferences,
      combinedProductsDeletedCount,
      alternativeOffersSplitCount,
      finalProductById,
      newProductIdsByOfferId,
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
      productCategoryChanges,
      productCategoryChangesCount,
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
    const updateByOfferId = new Map(offerUpdates.map((u) => [u.offerId, u]));
    return allOfferRows.map(({ storedProductIds, storedLinkUnitPrices: _, ...row }) => {
      const update = updateByOfferId.get(row.id);
      return {
        ...row,
        ...update?.set,
        productIds: update?.productIds ?? [...storedProductIds],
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
    linkUpdates: readonly OfferProductSet[],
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
          itemTypeId: cluster.targetItemTypeId,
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
    statements.push(...replaceOfferProductLinks(this.db.db, linkUpdates));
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
            itemTypeId: cluster.targetItemTypeId,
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

function formatAmountRange(min: number, max: number | null): string {
  return max !== null && max !== min
    ? `${min.toFixed(2)}-${max.toFixed(2)}`
    : min.toFixed(2);
}

function formatPriceRange(snap: BackfillUnitPriceSnapshot): string {
  if (snap.unitPriceMin === null || snap.standardUnit === null) {
    return "ingen";
  }
  const range = formatAmountRange(snap.unitPriceMin, snap.unitPriceMax);
  return `${range} kr/${snap.standardUnit} (minBuy=${snap.minBuyQuantity})`;
}

function formatLinkUnitPrice(
  values: UnitPriceValues | null,
  standardUnit: StandardUnit | null,
): string {
  if (values === null || values.unitPriceMin === null) {
    return "ingen";
  }
  const range = formatAmountRange(values.unitPriceMin, values.unitPriceMax);
  return `${range} kr/${standardUnit ?? "?"} (${values.packSizeDisplay ?? "ukendt størrelse"})`;
}

/** Counts the final Products per Item Type and lists those without one. */
function summarizeItemTypes(
  allItemTypes: ReadonlyArray<{ id: string; name: string }>,
  finalProducts: ReadonlyArray<{
    id: string;
    name: string;
    itemTypeId: string | null;
  }>,
): BackfillItemTypeReport {
  const productCountByItemType = new Map<string, number>();
  const withoutItemType: Array<{ productId: string; name: string }> = [];
  for (const product of finalProducts) {
    if (product.itemTypeId === null) {
      withoutItemType.push({ productId: product.id, name: product.name });
    } else {
      productCountByItemType.set(
        product.itemTypeId,
        (productCountByItemType.get(product.itemTypeId) ?? 0) + 1,
      );
    }
  }
  withoutItemType.sort(
    (a, b) => a.name.localeCompare(b.name, "da") || a.productId.localeCompare(b.productId),
  );
  return {
    counts: allItemTypes.flatMap((itemType) => {
      const productCount = productCountByItemType.get(itemType.id) ?? 0;
      return productCount > 0
        ? [{ itemTypeId: itemType.id, name: itemType.name, productCount }]
        : [];
    }),
    productsWithoutItemTypeCount: withoutItemType.length,
    productsWithoutItemType: withoutItemType,
  };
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
    `Opdaterede tilbud: ${summary.offersUpdatedCount} (priser: ${summary.unitPriceChangesCount}, priser pr. produkt: ${summary.linkUnitPriceChangesCount}, medlemspriser: ${summary.memberPricingChangesCount}, kategorier: ${summary.categoryChangesCount}, produkt-flyt: ${summary.productReassignmentsCount})`,
    `Flettede dublet-tilbud: ${summary.duplicateOffersMergedCount}`,
    `Produkter: +${summary.productsCreatedCount} oprettet, ${summary.productsUpdatedCount} opdateret, ${summary.productsMergedCount} flettet, ${summary.productsSplitCount} splittet, -${summary.orphanedProductsDeletedCount} forældreløse slettet`,
    `FK-opdateringer: indkøbsliste=${summary.shoppingListEntriesUpdatedCount}, watches=${summary.watchesUpdatedCount}, aliasregler=${summary.aliasRulesUpdatedCount}`,
    `Alternative tilbud: ${summary.alternativeOffersSplitCount} splittet, -${summary.combinedProductsDeletedCount} kombinerede produkter slettet (tæller med i forældreløse)`,
  ];

  const references = report.combinedProductReferences;
  const referenceLines = [
    ...references.watches.map(
      (watch) => `  - Watch "${watch.name}" -> ${watch.productId}`,
    ),
    ...references.shoppingListEntries.map(
      (entry) => `  - Indkøbsliste "${entry.label}" -> ${entry.productId}`,
    ),
    ...references.aliasRules.map(
      (rule) =>
        `  - Aliasregel ${rule.ruleType} ${rule.matchScope}:${rule.matchKey} -> ${rule.targetProductId ?? "ingen"}`,
    ),
  ];
  if (referenceLines.length > 0) {
    lines.push(
      "",
      "Peger på kombinerede produkter (beholdes uden tilbud):",
      ...referenceLines,
    );
  }

  lines.push(
    "",
    `Vareart (ADR-0011), ${summary.itemTypeChangesCount} produkter ændres:`,
    ...report.itemTypes.counts.map(
      (count) => `  - ${count.name}: ${count.productCount}`,
    ),
    `  - Uden vareart: ${report.itemTypes.productsWithoutItemTypeCount}`,
    ...report.itemTypes.productsWithoutItemType.map(
      (product) => `      ${product.name} [${product.productId}]`,
    ),
  );

  if (report.unitPriceChanges.length > 0) {
    lines.push("", `Ændrede enhedspriser (${report.unitPriceChanges.length} af ${summary.unitPriceChangesCount}):`);
    for (const item of report.unitPriceChanges) {
      lines.push(
        `  - [${item.chainId}] ${item.title} (${item.totalPrice} kr): ${formatPriceRange(item.before)} -> ${formatPriceRange(item.after)}`,
      );
    }
  }

  if (report.linkUnitPriceChanges.length > 0) {
    lines.push("", `Ændrede enhedspriser pr. produkt (${report.linkUnitPriceChanges.length} af ${summary.linkUnitPriceChangesCount}):`);
    for (const item of report.linkUnitPriceChanges) {
      lines.push(
        `  - [${item.chainId}] ${item.title} / ${item.productName}: ${formatLinkUnitPrice(item.before, item.standardUnit)} -> ${formatLinkUnitPrice(item.after, item.standardUnit)}`,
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

  if (report.productCategoryChanges.length > 0) {
    lines.push("", `Produkter med ændret kategori (${report.productCategoryChanges.length} af ${summary.productCategoryChangesCount}):`);
    for (const item of report.productCategoryChanges) {
      lines.push(
        `  - ${item.productName} [${item.productId}]: ${item.beforeCategoryId} -> ${item.afterCategoryId}`,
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
