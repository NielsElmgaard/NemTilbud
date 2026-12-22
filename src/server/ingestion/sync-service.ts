import { asc, desc, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type {
  ChainSyncStatusDto,
  SyncChainResultDto,
  SyncRunResponse,
  SyncRunStatus,
  SyncRunSummaryDto,
  SyncStatusResponse,
  SyncTrigger,
} from "../../shared/types.js";
import type { PersistedAliasRuleRecord } from "../alias-rules/alias-rule-keys.js";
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
  type OfferProductSet,
  replaceOfferProductLinks,
} from "../db/offer-product-links.js";
import {
  categories,
  chains,
  circulars,
  offers,
  products,
  syncChainResults,
  syncRuns,
} from "../db/schema.js";
import { classifyAlternatives } from "../matching/alternative-offers.js";
import {
  makesProductNonFood,
  resolveOfferNonFood,
} from "../matching/non-food-resolution.js";
import {
  classifyCategoryFromOfferText,
  DeterministicOfferClassifier,
  BEER_WINE_SPIRITS_CATEGORY_ID,
  FALLBACK_FOOD_CATEGORY_ID,
  isMultiItemOffer,
  isNonFoodCategory,
  shouldRepairNonFoodCategory,
  shouldUpgradeFallbackCategory,
  type ExistingProductCandidate,
  type OfferClassificationResult,
  type OfferClassifier,
} from "../matching/offer-classifier.js";
import {
  pickMemberPricingColumns,
  toMemberPricingColumns,
} from "../normalization/member-pricing.js";
import { normalizeOfferPricing } from "../normalization/offer-pricing.js";
import { SettingsService } from "../settings/settings-service.js";
import { WatchEvaluator } from "../watches/watch-evaluator.js";
import {
  WatchEventBus,
  type WatchMatchedListener,
} from "../watches/watch-events.js";
import type {
  CircularDataSource,
  Clock,
  ExternalCircular,
} from "./circular-data-source.js";
import {
  buildOfferDeduplicationKey,
  clusterOverlappingOffers,
  compareOfferPriority,
  findOffersListedThroughDuplicates,
  maxValidityTimestamp,
  minValidityTimestamp,
  offersOverlap,
  pushToBucket,
  sortCircularsForIngestion,
  summarizeOfferCluster,
  type DeduplicationOfferCandidate,
  type MergedOfferFields,
  type OfferClusterSummary,
} from "./offer-deduplication.js";
import {
  type ExistingOfferRow,
  OfferDuplicateReconciler,
} from "./offer-duplicate-reconciler.js";
import { deriveLinkUnitPrices, type LinkUnitPriceContext } from "./link-unit-price.js";
import type { OfferVariantSource, VariantSourceOptions } from "./offer-variant-source.js";
import {
  hasStoredVariants,
  preferStoredVariants,
  type StoredVariantsJson,
  summarizeUnavailable,
  toStoredVariants,
} from "./offer-variants.js";
import type { SyncDispatcher } from "./sync-dispatcher.js";

/** Where a sync reports the variant enrichment to the operator. */
export type SyncLogger = Pick<Console, "log" | "warn">;

export const SILENT_SYNC_LOGGER: SyncLogger = { log() {}, warn() {} };

export interface ConfiguredSyncServiceOptions extends VariantSourceOptions {
  db: AppDatabase;
  dataSource: CircularDataSource;
  logger?: SyncLogger;
  clock?: Clock;
  classifier?: OfferClassifier;
  settingsService?: SettingsService;
  watchEventBus?: WatchEventBus;
  onWatchMatched?: WatchMatchedListener;
  syncDispatcher?: SyncDispatcher;
}

/**
 * Single ingestion wiring used by both POST /api/sync and `npm run sync` CLI
 * so Alias Rules classification and Watch evaluation always run identically.
 */
export function createConfiguredSyncService(
  options: ConfiguredSyncServiceOptions,
): SyncService {
  const clock: Clock = options.clock ?? (() => new Date());
  const settingsService =
    options.settingsService ??
    new SettingsService({ db: options.db, clock });
  const watchEventBus = options.watchEventBus ?? new WatchEventBus();
  if (options.onWatchMatched) {
    watchEventBus.subscribe(options.onWatchMatched);
  }
  const watchEvaluator = new WatchEvaluator({
    db: options.db,
    clock,
    settingsService,
    eventBus: watchEventBus,
  });

  return new SyncService({
    db: options.db,
    dataSource: options.dataSource,
    variantSource: options.variantSource,
    noVariantSourceReason: options.noVariantSourceReason,
    logger: options.logger,
    clock,
    classifier: options.classifier,
    watchEvaluator,
    syncDispatcher: options.syncDispatcher,
  });
}

export const STALE_THRESHOLD_HOURS = 12;
const STALE_THRESHOLD_MS = STALE_THRESHOLD_HOURS * 60 * 60 * 1000;

/** Max age before a `running` sync_runs row is treated as stale/timed out. */
export const RUNNING_SYNC_STALE_MS = 15 * 60 * 1000;

export type { SyncTrigger };

/** A title of a new Offer that no Category rule matched (#172). */
export interface UncategorizedTitle {
  chainName: string;
  title: string;
}

export interface RunSyncOptions {
  /** Called once with a run's {@link UncategorizedTitle}s, also when empty. */
  onUncategorizedTitles?: (titles: readonly UncategorizedTitle[]) => void;
  existingRunId?: number;
  adoptActiveRunningRun?: boolean;
}

export type CloudSyncDispatchResult =
  | { httpStatus: 202; body: SyncRunResponse }
  | { httpStatus: 502; error: string; syncRunId: number };


interface CoalescedOfferUpdate {
  existingRow: ExistingOfferRow;
  metadataSource: DeduplicationOfferCandidate | ExistingOfferRow;
  fallbackSource: DeduplicationOfferCandidate | ExistingOfferRow;
  merged: MergedOfferFields;
}

interface CanonicalOfferCluster {
  canonicalOffer: DeduplicationOfferCandidate;
  dedupKey: string;
  /** The variants just read for each fetched copy, by its external tuple. */
  variantsByExternalTuple: ReadonlyMap<string, StoredVariantsJson>;
}

interface PersistedChainOffers {
  offerIds: string[];
  /** The ones that were not stored before. */
  insertedOfferIds: string[];
  /** How many of them this sync read variants for. */
  withReadVariantsCount: number;
  /** How many of their links have a Unit Price of their own. */
  linksWithUnitPriceCount: number;
}

interface ChainSyncContext {
  classifier: OfferClassifier;
  persistedAliasRules: readonly PersistedAliasRuleRecord[];
  allCategories: ReadonlyArray<{ id: string; name: string }>;
  validCategoryIds: ReadonlySet<string>;
  existingProducts: ExistingProductCandidate[];
  productsByNormalizedKey: Map<string, ExistingProductCandidate>;
}

/** The Products one Chain's sync sees and the statements it queues for them. */
interface ChainProductState {
  chainSyncTime: string;
  txProducts: ExistingProductCandidate[];
  txProductsByNormalizedKey: Map<string, ExistingProductCandidate>;
  newlyCreatedProducts: ExistingProductCandidate[];
  repairedCategoryByProductId: Map<string, string>;
  productStatements: BatchItem<"sqlite">[];
}

/** The Category an Offer's text resolves to, and whether that makes it non-food. */
interface ResolvedCategory {
  categoryId: string;
  isNonFood: boolean;
  /** A user Category reassignment Alias Rule targets the text or its Product. */
  hasCategoryOverride: boolean;
}

interface CollectedChainIngestionData {
  fetchedCircularsCount: number;
  circularStatements: BatchItem<"sqlite">[];
  productStatements: BatchItem<"sqlite">[];
  candidateOffers: DeduplicationOfferCandidate[];
  /** By candidate Offer id: its titles that no Category rule matched. */
  uncategorizedTitlesByOfferId: ReadonlyMap<string, readonly string[]>;
  /** Every Product, as this Chain's Offers leave them. */
  products: readonly ExistingProductCandidate[];
  newlyCreatedProducts: ExistingProductCandidate[];
  repairedCategoryByProductId: Map<string, string>;
}

function toLinkUnitPriceContext(
  context: ChainSyncContext,
  products: readonly ExistingProductCandidate[],
): LinkUnitPriceContext {
  return {
    classifier: context.classifier,
    aliasRules: context.persistedAliasRules,
    categories: context.allCategories,
    products,
  };
}

type FetchedOffer = Awaited<ReturnType<CircularDataSource["fetchOffers"]>>[number];

function externalTupleKey(circularId: string, externalId: string): string {
  return `${circularId}\0${externalId}`;
}

function shouldUseIncomingOfferMetadata(
  currentMetadataSource: DeduplicationOfferCandidate | ExistingOfferRow,
  incomingOffer: DeduplicationOfferCandidate,
  sameExternalTuple: boolean,
): boolean {
  // The incoming Offer was resolved with the merged Non-food Circular signal;
  // a stored copy that never saw it cannot supply Category or Unit Price (#75).
  if (
    incomingOffer.listedInNonFoodCircular &&
    !currentMetadataSource.listedInNonFoodCircular
  ) {
    return true;
  }
  const sameNonFoodClass =
    Boolean(currentMetadataSource.isNonFood) === Boolean(incomingOffer.isNonFood);
  return (
    (sameExternalTuple && sameNonFoodClass) ||
    compareOfferPriority(incomingOffer, currentMetadataSource) < 0
  );
}

function buildOfferUpdateSet(
  source: DeduplicationOfferCandidate | ExistingOfferRow,
  fallback: DeduplicationOfferCandidate | ExistingOfferRow,
  merged: MergedOfferFields,
  lastSyncedAt: string,
) {
  return {
    title: source.title,
    description: source.description ?? fallback.description,
    totalPrice: source.totalPrice,
    prePrice: source.prePrice ?? fallback.prePrice,
    currency: source.currency,
    imageUrl: source.imageUrl ?? fallback.imageUrl,
    validFrom: merged.validFrom,
    validTo: merged.validTo,
    publishedAt: source.publishedAt ?? fallback.publishedAt,
    circularPage: source.circularPage ?? fallback.circularPage,
    isNonFood: source.isNonFood,
    listedInNonFoodCircular: merged.listedInNonFoodCircular,
    variantsJson: merged.variantsJson,
    categoryId: source.categoryId,
    brand: source.brand,
    unitPriceMin: source.unitPriceMin,
    unitPriceMax: source.unitPriceMax,
    standardUnit: source.standardUnit,
    minBuyQuantity: source.minBuyQuantity,
    packSizeDisplay: source.packSizeDisplay,
    ...pickMemberPricingColumns(source),
    rawQuantityJson: source.rawQuantityJson,
    rawSnapshot: source.rawSnapshot,
    lastSyncedAt,
  };
}

export class SyncService {
  private readonly db: AppDatabase;
  private readonly dataSource: CircularDataSource;
  private readonly variantSource?: OfferVariantSource;
  private readonly noVariantSourceReason?: string;
  private readonly logger: SyncLogger;
  private readonly clock: Clock;
  private readonly baseClassifier: OfferClassifier;
  private readonly aliasRulesService: AliasRulesService;
  private readonly watchEvaluator: WatchEvaluator;
  private readonly syncDispatcher?: SyncDispatcher;
  private readonly duplicateReconciler: OfferDuplicateReconciler;

  constructor(options: {
    db: AppDatabase;
    dataSource: CircularDataSource;
    logger?: SyncLogger;
    clock: Clock;
    classifier?: OfferClassifier;
    watchEvaluator?: WatchEvaluator;
    syncDispatcher?: SyncDispatcher;
  } & VariantSourceOptions) {
    this.db = options.db;
    this.duplicateReconciler = new OfferDuplicateReconciler(options.db);
    this.dataSource = options.dataSource;
    this.variantSource = options.variantSource;
    this.noVariantSourceReason = options.noVariantSourceReason;
    this.logger = options.logger ?? console;
    this.clock = options.clock;
    this.aliasRulesService = new AliasRulesService({
      db: options.db,
      clock: options.clock,
    });
    this.baseClassifier =
      options.classifier ?? new DeterministicOfferClassifier();
    this.watchEvaluator =
      options.watchEvaluator ??
      new WatchEvaluator({
        db: options.db,
        clock: options.clock,
      });
    this.syncDispatcher = options.syncDispatcher;
  }

  private isRunningRowStale(startedAt: string, nowMs: number): boolean {
    const startedMs = Date.parse(startedAt);
    if (!Number.isFinite(startedMs)) {
      return true;
    }
    return nowMs - startedMs > RUNNING_SYNC_STALE_MS;
  }

  private async findLatestRunningRow() {
    return this.db.db
      .select()
      .from(syncRuns)
      .where(eq(syncRuns.status, "running"))
      .orderBy(desc(syncRuns.id))
      .limit(1)
      .get();
  }

  private async markRunFailed(
    runId: number,
    errorMessage: string,
    finishedAt = this.clock().toISOString(),
  ): Promise<void> {
    await this.db.db
      .update(syncRuns)
      .set({
        status: "failed",
        finishedAt,
        errorMessage,
      })
      .where(eq(syncRuns.id, runId))
      .run();
  }

  /**
   * Queues a `running` sync row and triggers the external cloud dispatcher.
   * If a non-stale `running` row already exists, returns it without dispatching again.
   */
  async dispatchCloudSync(
    trigger: SyncTrigger,
    dispatcher: SyncDispatcher,
  ): Promise<CloudSyncDispatchResult> {
    const nowDate = this.clock();
    const nowIso = nowDate.toISOString();
    const nowMs = nowDate.getTime();

    const activeRow = await this.findLatestRunningRow();
    if (activeRow) {
      if (!this.isRunningRowStale(activeRow.startedAt, nowMs)) {
        return {
          httpStatus: 202,
          body: {
            syncRunId: activeRow.id,
            status: "running",
            trigger: activeRow.trigger as SyncTrigger,
            startedAt: activeRow.startedAt,
            finishedAt: null,
            totalCircularsIngested: 0,
            totalOffersIngested: 0,
            chains: [],
          },
        };
      }
      await this.markRunFailed(
        activeRow.id,
        "Synkronisering udløb (timeout)",
        nowIso,
      );
    }

    const runRecord = await this.db.db
      .insert(syncRuns)
      .values({
        startedAt: nowIso,
        finishedAt: null,
        status: "running",
        trigger,
        totalCircularsIngested: 0,
        totalOffersIngested: 0,
        errorMessage: null,
      })
      .returning()
      .get();

    if (!runRecord) {
      throw new Error("Kunne ikke oprette synkroniseringskørsel.");
    }

    try {
      await dispatcher.dispatchSync({
        runId: runRecord.id,
        trigger,
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Kunne ikke starte baggrundssynkronisering.";
      await this.markRunFailed(runRecord.id, message);
      return {
        httpStatus: 502,
        error: message,
        syncRunId: runRecord.id,
      };
    }

    return {
      httpStatus: 202,
      body: {
        syncRunId: runRecord.id,
        status: "running",
        trigger,
        startedAt: nowIso,
        finishedAt: null,
        totalCircularsIngested: 0,
        totalOffersIngested: 0,
        chains: [],
      },
    };
  }

  private async resolveOrCreateRunRecord(
    trigger: SyncTrigger,
    options?: RunSyncOptions,
  ) {
    const nowDate = this.clock();
    const nowIso = nowDate.toISOString();
    const nowMs = nowDate.getTime();

    if (options?.existingRunId !== undefined) {
      const byId = await this.db.db
        .select()
        .from(syncRuns)
        .where(eq(syncRuns.id, options.existingRunId))
        .get();
      if (byId && byId.status === "running") {
        return byId;
      }
    }

    if (options?.adoptActiveRunningRun) {
      const activeRow = await this.findLatestRunningRow();
      if (activeRow) {
        if (!this.isRunningRowStale(activeRow.startedAt, nowMs)) {
          return activeRow;
        }
        await this.markRunFailed(
          activeRow.id,
          "Synkronisering udløb (timeout)",
          nowIso,
        );
      }
    }

    const created = await this.db.db
      .insert(syncRuns)
      .values({
        startedAt: nowIso,
        finishedAt: null,
        status: "running",
        trigger,
        totalCircularsIngested: 0,
        totalOffersIngested: 0,
        errorMessage: null,
      })
      .returning()
      .get();

    if (!created) {
      throw new Error("Kunne ikke oprette synkroniseringskørsel.");
    }

    return created;
  }

  /** Loads alias rules, categories, and existing Products once for a sync run. */
  private async loadChainSyncContext(): Promise<{
    allChains: Array<typeof chains.$inferSelect>;
    context: ChainSyncContext;
  }> {
    const persistedAliasRules =
      await this.aliasRulesService.getPersistedRules();
    const classifier = new AliasRuleOfferClassifier({
      loadRules: () => persistedAliasRules,
      baseClassifier: this.baseClassifier,
    });

    const allChains = await this.db.db
      .select()
      .from(chains)
      .orderBy(asc(chains.sortOrder))
      .all();

    const allCategories = await this.db.db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .orderBy(asc(categories.sortOrder))
      .all();
    const validCategoryIds = new Set(allCategories.map((c) => c.id));

    const existingProducts: ExistingProductCandidate[] = await this.db.db
      .select({
        id: products.id,
        name: products.name,
        normalizedKey: products.normalizedKey,
        brand: products.brand,
        categoryId: products.categoryId,
      })
      .from(products)
      .all();

    const productsByNormalizedKey = new Map<string, ExistingProductCandidate>();
    for (const product of existingProducts) {
      productsByNormalizedKey.set(product.normalizedKey, product);
    }

    return {
      allChains,
      context: {
        classifier,
        persistedAliasRules,
        allCategories,
        validCategoryIds,
        existingProducts,
        productsByNormalizedKey,
      },
    };
  }

  private buildCircularUpsertStatement(
    chainId: string,
    circularId: string,
    circular: ExternalCircular,
    chainSyncTime: string,
  ): BatchItem<"sqlite"> {
    return this.db.db
      .insert(circulars)
      .values({
        id: circularId,
        chainId,
        source: circular.source,
        externalId: circular.externalId,
        label: circular.label,
        validFrom: circular.validFrom,
        validTo: circular.validTo,
        publishedAt: circular.publishedAt,
        isNonFood: circular.isNonFood,
        offerCount: circular.offerCount,
        rawSnapshot: JSON.stringify(circular.rawSnapshot),
        firstSyncedAt: chainSyncTime,
        lastSyncedAt: chainSyncTime,
      })
      .onConflictDoUpdate({
        target: [circulars.source, circulars.externalId],
        set: {
          label: circular.label,
          validFrom: circular.validFrom,
          validTo: circular.validTo,
          publishedAt: circular.publishedAt,
          isNonFood: circular.isNonFood,
          offerCount: circular.offerCount,
          rawSnapshot: JSON.stringify(circular.rawSnapshot),
          lastSyncedAt: chainSyncTime,
        },
      });
  }

  /** Classifies one fetched Offer, queues Product creation/repair statements, and returns its candidate record. */
  private classifyAndBuildCandidateOffer(
    params: ChainProductState & {
      chainId: string;
      circularId: string;
      offer: FetchedOffer;
      context: ChainSyncContext;
      listedInNonFoodCircular: boolean;
      uncategorizedTitlesByOfferId: Map<string, readonly string[]>;
    },
  ): DeduplicationOfferCandidate {
    const {
      chainId,
      circularId,
      offer,
      context,
      txProducts,
      listedInNonFoodCircular,
    } = params;

    const offerInput = {
      title: offer.title,
      description: offer.description,
      isNonFood: listedInNonFoodCircular,
      chainId,
      existingProducts: txProducts,
      categories: context.allCategories,
    };
    const classification = context.classifier.classify(offerInput);

    const resolvedCategory = this.resolveCategory({
      context,
      title: offer.title,
      description: offer.description,
      listedInNonFoodCircular,
      classification,
    });
    const { memberPricing, unitPrice } = normalizeOfferPricing({
      chainId,
      title: offer.title,
      description: offer.description,
      upstreamPrice: offer.totalPrice,
      rawQuantity: offer.rawQuantity,
      isNonFood: resolvedCategory.isNonFood,
    });

    const titles = offerProductTitles(
      context.persistedAliasRules,
      offer.title,
      offer.description,
      txProducts,
    );
    const uncategorizedTitles: string[] = [];
    // An alternative that inherits its Offer's Category is listed too: the
    // Category is a guess. Wines, often only a name, are not (#137, #176).
    const noteIfUncategorized = (
      title: string,
      resolved: ResolvedCategory,
      inheritedCategoryId?: string,
    ) => {
      if (
        (resolved.categoryId === FALLBACK_FOOD_CATEGORY_ID ||
          (resolved.categoryId === inheritedCategoryId &&
            inheritedCategoryId !== BEER_WINE_SPIRITS_CATEGORY_ID)) &&
        !resolved.hasCategoryOverride &&
        !isMovedByAliasRule(context.persistedAliasRules, {
          ...offerInput,
          title,
        }) &&
        classifyCategoryFromOfferText(
          title,
          offer.description,
          context.validCategoryIds,
        ) === null
      ) {
        uncategorizedTitles.push(title);
      }
    };
    if (titles.length === 1) {
      noteIfUncategorized(offer.title, resolvedCategory);
    }

    const productIds =
      titles.length > 1
        ? classifyAlternatives(context.classifier, offerInput, titles).map(
            ({ title, input, classification: alternativeClassification }) => {
              const alternativeCategory = this.resolveCategory({
                context,
                title,
                description: offer.description,
                listedInNonFoodCircular,
                classification: alternativeClassification,
              });
              noteIfUncategorized(
                title,
                alternativeCategory,
                input.inheritedCategoryId,
              );
              return this.resolveClassifiedProduct({
                ...params,
                fromMultiItemOffer: false,
                classification: alternativeClassification,
                resolvedCategory: alternativeCategory,
              });
            },
          )
        : [
            this.resolveClassifiedProduct({
              ...params,
              fromMultiItemOffer: isMultiItemOffer(
                offer.title,
                offer.description,
              ),
              classification,
              resolvedCategory,
            }),
          ];
    const linkedProductIds = [...new Set(productIds)].sort();
    const offerId = `${chainId}:${circularId}:${offer.externalId}`;
    // Set even when empty: an Offer classified again replaces its first answer.
    params.uncategorizedTitlesByOfferId.set(offerId, uncategorizedTitles);

    return {
      id: offerId,
      chainId,
      circularId,
      source: offer.source,
      externalId: offer.externalId,
      title: offer.title,
      description: offer.description,
      totalPrice: memberPricing.totalPrice,
      prePrice: offer.prePrice,
      currency: offer.currency,
      imageUrl: offer.imageUrl,
      validFrom: offer.validFrom,
      validTo: offer.validTo,
      publishedAt: offer.publishedAt,
      circularPage: offer.circularPage,
      isNonFood: resolvedCategory.isNonFood,
      listedInNonFoodCircular,
      productIds: linkedProductIds,
      categoryId: resolvedCategory.categoryId,
      brand: classification.brand,
      unitPriceMin: unitPrice.unitPriceMin,
      unitPriceMax: unitPrice.unitPriceMax,
      standardUnit: unitPrice.standardUnit,
      minBuyQuantity: unitPrice.minBuyQuantity,
      packSizeDisplay: unitPrice.packSizeDisplay,
      ...toMemberPricingColumns(memberPricing),
      rawQuantityJson: offer.rawQuantity
        ? JSON.stringify(offer.rawQuantity)
        : null,
      variantsJson: null,
      rawSnapshot: JSON.stringify(offer.rawSnapshot),
    };
  }

  /**
   * The Category an Offer's text resolves to: for an Alternative Offer, each
   * alternative's own text, as for an Offer with that title.
   */
  private resolveCategory(params: {
    context: ChainSyncContext;
    title: string;
    description: string | null;
    listedInNonFoodCircular: boolean;
    classification: OfferClassificationResult;
  }): ResolvedCategory {
    const {
      context,
      title,
      description,
      listedInNonFoodCircular,
      classification,
    } = params;
    const hasCategoryOverride = hasCategoryReassignmentRule(
      context.persistedAliasRules,
      title,
      description,
      classification.normalizedKey,
      listedInNonFoodCircular,
      context.validCategoryIds,
    );
    const { categoryId, isNonFood } = resolveOfferNonFood({
      title,
      description,
      listedInNonFoodCircular,
      classifiedCategoryId: classification.categoryId,
      hasCategoryOverride,
      validCategoryIds: context.validCategoryIds,
    });
    return { categoryId, isNonFood, hasCategoryOverride };
  }

  /**
   * The Product a classification names: an existing one, whose Category is
   * repaired when the Offer's resolved Category calls for it, or a new one,
   * queued for creation. Either way its Item Type follows the resolved
   * Category, unless an Alias Rule sets it (ADR-0011). Returns its id.
   */
  private resolveClassifiedProduct(
    params: ChainProductState & {
      context: ChainSyncContext;
      fromMultiItemOffer: boolean;
      listedInNonFoodCircular: boolean;
      classification: OfferClassificationResult;
      resolvedCategory: ResolvedCategory;
    },
  ): string {
    const {
      chainSyncTime,
      txProducts,
      txProductsByNormalizedKey,
      newlyCreatedProducts,
      repairedCategoryByProductId,
      productStatements,
      context,
      fromMultiItemOffer,
      listedInNonFoodCircular,
      classification,
      resolvedCategory: {
        categoryId: resolvedCategoryId,
        isNonFood: resolvedIsNonFood,
        hasCategoryOverride,
      },
    } = params;
    const itemTypeOf = (product: { name: string; normalizedKey: string }) =>
      resolveProductItemType({
        itemTypeRule: findItemTypeAliasRule(
          context.persistedAliasRules,
          product.normalizedKey,
        ),
        productName: product.name,
        categoryId: resolvedCategoryId,
        fromMultiItemOffer,
      });

    let resolvedProductId = classification.productId;
    let existingProductToRepair: ExistingProductCandidate | undefined;

    if (classification.matchedExistingProduct) {
      existingProductToRepair = txProducts.find(
        (p) => p.id === classification.productId,
      );
    } else {
      const byKey = txProductsByNormalizedKey.get(classification.normalizedKey);
      if (byKey) {
        resolvedProductId = byKey.id;
        existingProductToRepair = byKey;
      } else {
        productStatements.push(
          this.db.db
            .insert(products)
            .values({
              id: classification.productId,
              name: classification.productName,
              normalizedKey: classification.normalizedKey,
              brand: classification.brand,
              categoryId: resolvedCategoryId,
              itemTypeId: itemTypeOf({
                name: classification.productName,
                normalizedKey: classification.normalizedKey,
              }),
              createdAt: chainSyncTime,
              updatedAt: chainSyncTime,
            })
            .onConflictDoNothing(),
        );

        const created: ExistingProductCandidate = {
          id: classification.productId,
          name: classification.productName,
          normalizedKey: classification.normalizedKey,
          brand: classification.brand,
          categoryId: resolvedCategoryId,
        };
        txProductsByNormalizedKey.set(created.normalizedKey, created);
        txProducts.push(created);
        newlyCreatedProducts.push(created);
      }
    }

    // The Product follows the non-food status this Offer resolved to: back to
    // a food Category, or up to non-food when a Non-food Circular listing made
    // the Offer non-food (matching backfill's Product Category). A Product in
    // the fallback food Category also takes a concrete food Category from the
    // Offer's own text (#78).
    if (
      existingProductToRepair &&
      existingProductToRepair.categoryId !== resolvedCategoryId &&
      ((!hasCategoryOverride &&
        !resolvedIsNonFood &&
        shouldUpgradeFallbackCategory(
          existingProductToRepair.categoryId,
          resolvedCategoryId,
        )) ||
        shouldRepairNonFoodCategory(
          resolvedIsNonFood,
          existingProductToRepair.categoryId,
          resolvedCategoryId,
        ) ||
        (makesProductNonFood({
          listedInNonFoodCircular,
          isNonFood: resolvedIsNonFood,
        }) &&
          !isNonFoodCategory(existingProductToRepair.categoryId)))
    ) {
      existingProductToRepair.categoryId = resolvedCategoryId;
      repairedCategoryByProductId.set(
        existingProductToRepair.id,
        resolvedCategoryId,
      );
      productStatements.push(
        this.db.db
          .update(products)
          .set({
            categoryId: resolvedCategoryId,
            itemTypeId: itemTypeOf(existingProductToRepair),
            updatedAt: chainSyncTime,
          })
          .where(eq(products.id, existingProductToRepair.id)),
      );
    }

    return resolvedProductId;
  }

  /**
   * Fetches Circulars and Offers for one Chain, classifies Offers against a
   * shallow-copied Product list, and queues Circular/Product DB statements.
   * Offers whose duplicate (fetched now, or a stored Offer of the Chain) is
   * listed in a Non-food Circular are classified again with that signal, so
   * every copy of a duplicate cluster resolves its non-food status alike (#75).
   */
  private async collectChainIngestionData(
    { id: chainId, name: chainName }: typeof chains.$inferSelect,
    chainSyncTime: string,
    context: ChainSyncContext,
    existingChainOffers: readonly ExistingOfferRow[],
  ): Promise<CollectedChainIngestionData> {
    const fetchedCirculars = sortCircularsForIngestion(
      await this.dataSource.fetchCirculars([chainId]),
    );

    const circularStatements: BatchItem<"sqlite">[] = [];
    const productStatements: BatchItem<"sqlite">[] = [];
    const newlyCreatedProducts: ExistingProductCandidate[] = [];
    const repairedCategoryByProductId = new Map<string, string>();
    const txProducts = context.existingProducts.map((p) => ({ ...p }));
    const txProductsByNormalizedKey = new Map<string, ExistingProductCandidate>(
      txProducts.map((p) => [p.normalizedKey, p]),
    );
    const candidateOffers: DeduplicationOfferCandidate[] = [];
    const uncategorizedTitlesByOfferId = new Map<string, readonly string[]>();
    const fetchedOffersByCandidateId = new Map<
      string,
      { circularId: string; offer: FetchedOffer }
    >();

    const classifyFetchedOffer = (
      circularId: string,
      offer: FetchedOffer,
      listedInNonFoodCircular: boolean,
    ) =>
      this.classifyAndBuildCandidateOffer({
        chainId,
        circularId,
        offer,
        chainSyncTime,
        context,
        txProducts,
        txProductsByNormalizedKey,
        newlyCreatedProducts,
        repairedCategoryByProductId,
        productStatements,
        listedInNonFoodCircular,
        uncategorizedTitlesByOfferId,
      });

    for (const circular of fetchedCirculars) {
      const circularId = `${circular.source}:${circular.externalId}`;
      const fetchedOffers = await this.dataSource.fetchOffers(
        circular.externalId,
      );

      circularStatements.push(
        this.buildCircularUpsertStatement(
          chainId,
          circularId,
          circular,
          chainSyncTime,
        ),
      );

      for (const offer of fetchedOffers) {
        const candidate = classifyFetchedOffer(
          circularId,
          offer,
          circular.isNonFood,
        );
        candidateOffers.push(candidate);
        fetchedOffersByCandidateId.set(candidate.id, { circularId, offer });
      }
    }

    const listedThroughDuplicates = findOffersListedThroughDuplicates([
      ...candidateOffers,
      ...existingChainOffers.filter((row) => row.listedInNonFoodCircular),
    ]);
    for (let i = 0; i < candidateOffers.length; i += 1) {
      const fetched = fetchedOffersByCandidateId.get(candidateOffers[i]!.id);
      if (fetched && listedThroughDuplicates.has(candidateOffers[i]!.id)) {
        candidateOffers[i] = classifyFetchedOffer(
          fetched.circularId,
          fetched.offer,
          true,
        );
      }
    }

    await this.readVariants(chainName, candidateOffers);

    return {
      fetchedCircularsCount: fetchedCirculars.length,
      circularStatements,
      productStatements,
      candidateOffers,
      uncategorizedTitlesByOfferId,
      products: txProducts,
      newlyCreatedProducts,
      repairedCategoryByProductId,
    };
  }

  /**
   * Fills in the variants the optional source has for one Chain's fetched
   * Offers. A failure is only logged: it never affects the Chain's sync
   * (ADR-0012).
   */
  private async readVariants(
    chainName: string,
    fetchedOffers: readonly DeduplicationOfferCandidate[],
  ): Promise<void> {
    if (!this.variantSource || fetchedOffers.length === 0) {
      return;
    }
    const externalIds = fetchedOffers.map((offer) => offer.externalId);
    try {
      const answers = await this.variantSource.fetchVariants(externalIds);
      for (const offer of fetchedOffers) {
        offer.variantsJson = toStoredVariants(answers.get(offer.externalId));
      }
      for (const [cause, count] of summarizeUnavailable(answers, externalIds)) {
        this.logger.warn(
          `  Varianter, ${chainName}: intet svar for ${count} tilbud (${cause})`,
        );
      }
    } catch (error) {
      const cause = error instanceof Error ? error.message : "ukendt fejl";
      this.logger.warn(`  Varianter, ${chainName}: kunne ikke hentes (${cause})`);
    }
  }

  /** Accumulates one canonical Offer match into the coalesced UPDATE map for an existing DB row. */
  private applyClusterMatchToCoalescedUpdate(
    coalescedUpdates: Map<string, CoalescedOfferUpdate>,
    existingRow: ExistingOfferRow,
    incomingOffer: DeduplicationOfferCandidate,
    sameExternalTuple: boolean,
    isSameKeyOverlap: boolean,
  ): void {
    const existingUpdate = coalescedUpdates.get(existingRow.id);
    if (!existingUpdate) {
      if (!isSameKeyOverlap) {
        coalescedUpdates.set(existingRow.id, {
          existingRow,
          metadataSource: incomingOffer,
          fallbackSource: incomingOffer,
          merged: {
            validFrom: incomingOffer.validFrom,
            validTo: incomingOffer.validTo,
            listedInNonFoodCircular: incomingOffer.listedInNonFoodCircular,
            variantsJson: existingRow.variantsJson,
          },
        });
        return;
      }

      const useIncoming = shouldUseIncomingOfferMetadata(
        existingRow,
        incomingOffer,
        sameExternalTuple,
      );
      coalescedUpdates.set(existingRow.id, {
        existingRow,
        metadataSource: useIncoming ? incomingOffer : existingRow,
        fallbackSource: useIncoming
          ? sameExternalTuple
            ? incomingOffer
            : existingRow
          : incomingOffer,
        merged: {
          validFrom: minValidityTimestamp(
            existingRow.validFrom,
            incomingOffer.validFrom,
          ),
          validTo: maxValidityTimestamp(
            existingRow.validTo,
            incomingOffer.validTo,
          ),
          listedInNonFoodCircular:
            Boolean(existingRow.listedInNonFoodCircular) ||
            incomingOffer.listedInNonFoodCircular,
          variantsJson: existingRow.variantsJson,
        },
      });
      return;
    }

    const useIncoming = shouldUseIncomingOfferMetadata(
      existingUpdate.metadataSource,
      incomingOffer,
      sameExternalTuple,
    );
    if (useIncoming) {
      existingUpdate.metadataSource = incomingOffer;
      existingUpdate.fallbackSource = sameExternalTuple
        ? incomingOffer
        : existingUpdate.existingRow;
    }
    const { merged } = existingUpdate;
    merged.validFrom = minValidityTimestamp(
      merged.validFrom,
      incomingOffer.validFrom,
    );
    merged.validTo = maxValidityTimestamp(merged.validTo, incomingOffer.validTo);
    merged.listedInNonFoodCircular ||=
      incomingOffer.listedInNonFoodCircular;
  }

  /**
   * Claims exact `(circularId, externalId)` matches per canonical cluster and
   * removes key-shifted rows from stale key buckets before Phase 2 matching.
   */
  private claimExternalTupleMatches(
    canonicalClusters: readonly CanonicalOfferCluster[],
    existingOffersByKey: Map<string, ExistingOfferRow[]>,
    existingByExternalTuple: ReadonlyMap<string, ExistingOfferRow>,
  ): {
    tupleMatchedRowsByCluster: Map<number, ExistingOfferRow[]>;
    claimedShiftedOfferIds: Set<string>;
  } {
    const tupleMatchedRowsByCluster = new Map<number, ExistingOfferRow[]>();
    const claimedShiftedOfferIds = new Set<string>();

    for (let i = 0; i < canonicalClusters.length; i += 1) {
      const cluster = canonicalClusters[i]!;
      const tupleMatches: ExistingOfferRow[] = [];

      for (const tupleKey of cluster.variantsByExternalTuple.keys()) {
        const existingRow = existingByExternalTuple.get(tupleKey);
        if (!existingRow) {
          continue;
        }
        tupleMatches.push(existingRow);
        const oldKey = buildOfferDeduplicationKey(existingRow);
        if (oldKey === cluster.dedupKey) {
          continue;
        }
        claimedShiftedOfferIds.add(existingRow.id);
        const oldBucket = existingOffersByKey.get(oldKey);
        if (!oldBucket) {
          continue;
        }
        const remaining = oldBucket.filter((r) => r.id !== existingRow.id);
        if (remaining.length > 0) {
          existingOffersByKey.set(oldKey, remaining);
        } else {
          existingOffersByKey.delete(oldKey);
        }
      }

      if (tupleMatches.length > 0) {
        tupleMatchedRowsByCluster.set(i, tupleMatches);
      }
    }

    return { tupleMatchedRowsByCluster, claimedShiftedOfferIds };
  }

  /**
   * Builds Drizzle UPDATE/INSERT statements from coalesced updates and new
   * Offers. Link Unit Prices are derived here, from the values each Offer is
   * stored with, so they follow its current price and final variants.
   */
  private buildOfferPersistStatements(
    coalescedUpdates: ReadonlyMap<string, CoalescedOfferUpdate>,
    insertedOffers: readonly DeduplicationOfferCandidate[],
    chainSyncTime: string,
    linkUnitPriceContext: LinkUnitPriceContext,
  ): { statements: BatchItem<"sqlite">[]; linksWithUnitPriceCount: number } {
    const offerStatements: BatchItem<"sqlite">[] = [];
    const productSets: OfferProductSet[] = [];
    for (const [offerId, update] of coalescedUpdates) {
      const updateSet = buildOfferUpdateSet(
        update.metadataSource,
        update.fallbackSource,
        update.merged,
        chainSyncTime,
      );
      offerStatements.push(
        this.db.db.update(offers).set(updateSet).where(eq(offers.id, offerId)),
      );
      const { productIds, chainId } = update.metadataSource;
      productSets.push({
        offerId,
        productIds,
        unitPrices: deriveLinkUnitPrices(
          { ...updateSet, chainId, productIds },
          linkUnitPriceContext,
        ),
      });
    }

    for (const offer of insertedOffers) {
      offerStatements.push(
        this.db.db
          .insert(offers)
          .values({
            ...offer,
            firstSyncedAt: chainSyncTime,
            lastSyncedAt: chainSyncTime,
          })
          .onConflictDoUpdate({
            target: [offers.chainId, offers.circularId, offers.externalId],
            set: buildOfferUpdateSet(offer, offer, offer, chainSyncTime),
          }),
      );
      productSets.push({
        offerId: offer.id,
        productIds: offer.productIds,
        unitPrices: deriveLinkUnitPrices(offer, linkUnitPriceContext),
      });
    }

    offerStatements.push(...replaceOfferProductLinks(this.db.db, productSets));

    return {
      statements: offerStatements,
      linksWithUnitPriceCount: productSets.reduce(
        (sum, { unitPrices }) => sum + (unitPrices?.size ?? 0),
        0,
      ),
    };
  }

  /**
   * Deduplicates candidate Offers into canonical clusters, matches them cleanly
   * against existing Chain Offers (resolving key shifts and coalescing multiple
   * matches onto a single UPDATE), and persists all statements in D1-safe batches.
   */
  private async persistCanonicalChainOffers(
    existingChainOffers: readonly ExistingOfferRow[],
    collected: CollectedChainIngestionData,
    chainSyncTime: string,
    context: ChainSyncContext,
  ): Promise<PersistedChainOffers> {
    const canonicalClusters: CanonicalOfferCluster[] = clusterOverlappingOffers(
      collected.candidateOffers,
    ).map((cluster) => {
      const { winner, merged } = summarizeOfferCluster(cluster);
      const canonicalOffer: DeduplicationOfferCandidate = {
        ...winner,
        ...merged,
      };
      return {
        canonicalOffer,
        dedupKey: buildOfferDeduplicationKey(canonicalOffer),
        variantsByExternalTuple: new Map(
          cluster.map((member) => [
            externalTupleKey(member.circularId, member.externalId),
            member.variantsJson,
          ]),
        ),
      };
    });

    const existingOffersByKey = new Map<string, ExistingOfferRow[]>();
    const existingByExternalTuple = new Map<string, ExistingOfferRow>();
    for (const existingRow of existingChainOffers) {
      pushToBucket(
        existingOffersByKey,
        buildOfferDeduplicationKey(existingRow),
        existingRow,
      );
      existingByExternalTuple.set(
        externalTupleKey(existingRow.circularId, existingRow.externalId),
        existingRow,
      );
    }

    const { tupleMatchedRowsByCluster, claimedShiftedOfferIds } =
      this.claimExternalTupleMatches(
        canonicalClusters,
        existingOffersByKey,
        existingByExternalTuple,
      );

    const coalescedUpdates = new Map<string, CoalescedOfferUpdate>();
    const insertedOffers: DeduplicationOfferCandidate[] = [];
    const collisionMerges: OfferClusterSummary<ExistingOfferRow>[] = [];
    const deletedDuplicateIds = new Set<string>();
    const offerIdsWithReadVariants = new Set<string>();

    for (let i = 0; i < canonicalClusters.length; i += 1) {
      const cluster = canonicalClusters[i]!;
      const { canonicalOffer, dedupKey } = cluster;

      const tupleMatches = (tupleMatchedRowsByCluster.get(i) ?? []).filter(
        (row) => !deletedDuplicateIds.has(row.id),
      );
      const keyMatches = (existingOffersByKey.get(dedupKey) ?? []).filter(
        (row) =>
          !deletedDuplicateIds.has(row.id) &&
          !claimedShiftedOfferIds.has(row.id) &&
          offersOverlap(row, canonicalOffer),
      );

      const matchedById = new Map<string, ExistingOfferRow>();
      for (const row of [...keyMatches, ...tupleMatches]) {
        matchedById.set(row.id, row);
      }
      if (matchedById.size === 0) {
        insertedOffers.push(canonicalOffer);
        if (hasStoredVariants(canonicalOffer.variantsJson)) {
          offerIdsWithReadVariants.add(canonicalOffer.id);
        }
        continue;
      }

      const sameKeyOverlapIds = new Set(keyMatches.map((r) => r.id));
      const sortedMatches = [...matchedById.values()].sort((a, b) => {
        const aSameKey = sameKeyOverlapIds.has(a.id) ? 0 : 1;
        const bSameKey = sameKeyOverlapIds.has(b.id) ? 0 : 1;
        if (aSameKey !== bSameKey) {
          return aSameKey - bSameKey;
        }
        return compareOfferPriority(a, b);
      });

      const winnerExisting = sortedMatches[0]!;
      if (sortedMatches.length > 1) {
        const redundant = sortedMatches.slice(1);
        for (const red of redundant) {
          deletedDuplicateIds.add(red.id);
        }
        collisionMerges.push({
          winner: winnerExisting,
          // Not written here: the coalesced update below has the final values.
          merged: winnerExisting,
          redundant,
        });
      }

      const sameExternalTuple =
        winnerExisting.circularId === canonicalOffer.circularId &&
        winnerExisting.externalId === canonicalOffer.externalId;
      const isSameKeyOverlap =
        buildOfferDeduplicationKey(winnerExisting) === dedupKey &&
        offersOverlap(winnerExisting, canonicalOffer);

      this.applyClusterMatchToCoalescedUpdate(
        coalescedUpdates,
        winnerExisting,
        canonicalOffer,
        sameExternalTuple,
        isSameKeyOverlap,
      );
      const { merged } = coalescedUpdates.get(winnerExisting.id)!;
      if (
        sortedMatches.some((row) => row.listedInNonFoodCircular)
      ) {
        merged.listedInNonFoodCircular = true;
      }
      // The stored Offer's own variants, just read or stored, before a copy's.
      merged.variantsJson = preferStoredVariants(
        cluster.variantsByExternalTuple.get(
          externalTupleKey(winnerExisting.circularId, winnerExisting.externalId),
        ) ?? null,
        merged.variantsJson,
        canonicalOffer.variantsJson,
        ...sortedMatches.map((row) => row.variantsJson),
      );
      if (hasStoredVariants(canonicalOffer.variantsJson)) {
        offerIdsWithReadVariants.add(winnerExisting.id);
      }
    }

    if (collisionMerges.length > 0) {
      await this.duplicateReconciler.applyOfferDuplicateMerges(collisionMerges, {
        updateWinnerBounds: false,
      });
    }

    const { statements: offerStatements, linksWithUnitPriceCount } =
      this.buildOfferPersistStatements(
        coalescedUpdates,
        insertedOffers,
        chainSyncTime,
        toLinkUnitPriceContext(context, collected.products),
      );

    const batchStatements = [
      ...collected.circularStatements,
      ...collected.productStatements,
      ...offerStatements,
    ];
    if (batchStatements.length > 0) {
      await batchInChunks(this.db.db, batchStatements);
    }

    return {
      offerIds: [
        ...new Set([
          ...coalescedUpdates.keys(),
          ...insertedOffers.map((offer) => offer.id),
        ]),
      ],
      insertedOfferIds: insertedOffers.map((offer) => offer.id),
      withReadVariantsCount: offerIdsWithReadVariants.size,
      linksWithUnitPriceCount,
    };
  }

  /** Commits newly created Products and category repairs to shared context after DB batch success. */
  private commitChainProductsToContext(
    context: ChainSyncContext,
    newlyCreatedProducts: readonly ExistingProductCandidate[],
    repairedCategoryByProductId: ReadonlyMap<string, string>,
  ): void {
    if (repairedCategoryByProductId.size > 0) {
      for (const product of context.existingProducts) {
        const repairedCategoryId = repairedCategoryByProductId.get(product.id);
        if (repairedCategoryId) {
          product.categoryId = repairedCategoryId;
        }
      }
    }
    for (const created of newlyCreatedProducts) {
      context.existingProducts.push(created);
      context.productsByNormalizedKey.set(created.normalizedKey, created);
    }
  }

  /** Persists a `sync_chain_results` row and returns its DTO representation. */
  private async recordChainSyncResult(
    runId: number,
    chain: typeof chains.$inferSelect,
    result: {
      status: "success" | "error";
      circularsCount: number;
      offersCount: number;
      errorMessage: string | null;
      syncedAt: string;
    },
  ): Promise<SyncChainResultDto> {
    await this.db.db
      .insert(syncChainResults)
      .values({
        syncRunId: runId,
        chainId: chain.id,
        status: result.status,
        circularsCount: result.circularsCount,
        offersCount: result.offersCount,
        errorMessage: result.errorMessage,
        syncedAt: result.syncedAt,
      })
      .run();

    return {
      chainId: chain.id,
      chainName: chain.name,
      status: result.status,
      circularsCount: result.circularsCount,
      offersCount: result.offersCount,
      errorMessage: result.errorMessage,
      syncedAt: result.syncedAt,
    };
  }

  /** Runs reconciliation, ingestion, and result recording for a single Chain. */
  private async syncSingleChain(
    runId: number,
    chain: typeof chains.$inferSelect,
    context: ChainSyncContext,
    ingestedOfferIds: Set<string>,
    uncategorizedTitles: UncategorizedTitle[],
  ): Promise<SyncChainResultDto> {
    const chainSyncTime = this.clock().toISOString();
    try {
      const existingChainOffers =
        await this.duplicateReconciler.reconcileChainOffers(
          chain.id,
          toLinkUnitPriceContext(context, context.existingProducts),
        );
      const collected = await this.collectChainIngestionData(
        chain,
        chainSyncTime,
        context,
        existingChainOffers,
      );
      const {
        offerIds: persistedOfferIds,
        insertedOfferIds,
        withReadVariantsCount,
        linksWithUnitPriceCount,
      } = await this.persistCanonicalChainOffers(
        existingChainOffers,
        collected,
        chainSyncTime,
        context,
      );
      if (this.variantSource && persistedOfferIds.length > 0) {
        this.logger.log(
          `  Varianter, ${chain.name}: ${withReadVariantsCount} af ${persistedOfferIds.length} tilbud fik varianter, ${linksWithUnitPriceCount} produktlinks har egen enhedspris`,
        );
      }

      this.commitChainProductsToContext(
        context,
        collected.newlyCreatedProducts,
        collected.repairedCategoryByProductId,
      );
      for (const offerId of persistedOfferIds) {
        ingestedOfferIds.add(offerId);
      }
      const newTitles = new Set(
        insertedOfferIds.flatMap(
          (id) => collected.uncategorizedTitlesByOfferId.get(id) ?? [],
        ),
      );
      for (const title of newTitles) {
        uncategorizedTitles.push({ chainName: chain.name, title });
      }

      return await this.recordChainSyncResult(runId, chain, {
        status: "success",
        circularsCount: collected.fetchedCircularsCount,
        offersCount: persistedOfferIds.length,
        errorMessage: null,
        syncedAt: chainSyncTime,
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Ukendt fejl under synkronisering";
      return await this.recordChainSyncResult(runId, chain, {
        status: "error",
        circularsCount: 0,
        offersCount: 0,
        errorMessage: message,
        syncedAt: chainSyncTime,
      });
    }
  }

  async runSync(
    trigger: SyncTrigger = "manual",
    options?: RunSyncOptions,
  ): Promise<SyncRunResponse> {
    const runRecord = await this.resolveOrCreateRunRecord(trigger, options);
    const startedAt = runRecord.startedAt;
    const effectiveTrigger = runRecord.trigger as SyncTrigger;

    try {
      const { allChains, context } = await this.loadChainSyncContext();
      if (!this.variantSource) {
        const reason = this.noVariantSourceReason
          ? ` (${this.noVariantSourceReason})`
          : "";
        this.logger.log(`Varianter springes over: ingen variantkilde${reason}.`);
      }

      let totalCircularsIngested = 0;
      let totalOffersIngested = 0;
      let successCount = 0;
      let failureCount = 0;
      const chainResults: SyncChainResultDto[] = [];
      const ingestedOfferIds = new Set<string>();
      const uncategorizedTitles: UncategorizedTitle[] = [];

      for (const chain of allChains) {
        const result = await this.syncSingleChain(
          runRecord.id,
          chain,
          context,
          ingestedOfferIds,
          uncategorizedTitles,
        );
        chainResults.push(result);
        if (result.status === "success") {
          successCount += 1;
          totalCircularsIngested += result.circularsCount;
          totalOffersIngested += result.offersCount;
        } else {
          failureCount += 1;
        }
      }

      if (ingestedOfferIds.size > 0) {
        await this.watchEvaluator.evaluateOffers([...ingestedOfferIds]);
      }

      const finishedAt = this.clock().toISOString();
      const overallStatus: "completed" | "partial_failure" | "failed" =
        failureCount === 0
          ? "completed"
          : successCount > 0
            ? "partial_failure"
            : "failed";

      const runErrorMessage =
        overallStatus === "failed"
          ? (chainResults.find((r) => r.errorMessage)?.errorMessage ??
            "Alle kæder fejlede under synkronisering.")
          : null;

      await this.db.db
        .update(syncRuns)
        .set({
          finishedAt,
          status: overallStatus,
          totalCircularsIngested,
          totalOffersIngested,
          errorMessage: runErrorMessage,
        })
        .where(eq(syncRuns.id, runRecord.id))
        .run();

      options?.onUncategorizedTitles?.(uncategorizedTitles);

      return {
        syncRunId: runRecord.id,
        status: overallStatus,
        trigger: effectiveTrigger,
        startedAt,
        finishedAt,
        totalCircularsIngested,
        totalOffersIngested,
        chains: chainResults,
      };
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Ukendt fejl under synkronisering";
      await this.markRunFailed(runRecord.id, message).catch(() => {});
      throw error;
    }
  }

  async getSyncStatus(): Promise<SyncStatusResponse> {
    const nowMs = this.clock().getTime();
    const allChains = await this.db.db
      .select()
      .from(chains)
      .orderBy(asc(chains.sortOrder))
      .all();

    const allResults = await this.db.db
      .select()
      .from(syncChainResults)
      .orderBy(desc(syncChainResults.id))
      .all();

    const chainStatuses: ChainSyncStatusDto[] = [];
    let latestSuccessfulOverallMs: number | null = null;
    let latestSuccessfulOverallIso: string | null = null;

    for (const chain of allChains) {
      const latestResult = allResults.find((r) => r.chainId === chain.id);
      const latestSuccess = allResults.find(
        (r) => r.chainId === chain.id && r.status === "success",
      );

      if (latestSuccess) {
        const ts = Date.parse(latestSuccess.syncedAt);
        if (
          latestSuccessfulOverallMs === null ||
          ts > latestSuccessfulOverallMs
        ) {
          latestSuccessfulOverallMs = ts;
          latestSuccessfulOverallIso = latestSuccess.syncedAt;
        }
      }

      chainStatuses.push({
        chainId: chain.id,
        chainName: chain.name,
        chainColor: chain.color,
        lastSyncAt: latestResult?.syncedAt ?? null,
        lastSuccessfulSyncAt: latestSuccess?.syncedAt ?? null,
        lastStatus: latestResult
          ? (latestResult.status as "success" | "error")
          : "never",
        lastError: latestResult?.errorMessage ?? null,
        circularsCount: latestResult?.circularsCount ?? 0,
        offersCount: latestResult?.offersCount ?? 0,
      });
    }

    const latestRunRow = await this.db.db
      .select()
      .from(syncRuns)
      .orderBy(desc(syncRuns.id))
      .limit(1)
      .get();

    const latestRun: SyncRunSummaryDto | null = latestRunRow
      ? {
          id: latestRunRow.id,
          status: latestRunRow.status as SyncRunStatus,
          trigger: latestRunRow.trigger as SyncTrigger,
          startedAt: latestRunRow.startedAt,
          finishedAt: latestRunRow.finishedAt ?? null,
          errorMessage: latestRunRow.errorMessage ?? null,
        }
      : null;

    const isRunning =
      latestRun !== null &&
      latestRun.status === "running" &&
      !this.isRunningRowStale(latestRun.startedAt, nowMs);

    const isStale =
      latestSuccessfulOverallMs === null ||
      nowMs - latestSuccessfulOverallMs > STALE_THRESHOLD_MS;

    return {
      lastSuccessfulSyncAt: latestSuccessfulOverallIso,
      isStale,
      staleThresholdHours: STALE_THRESHOLD_HOURS,
      chains: chainStatuses,
      isRunning,
      latestRun,
      autoSyncOnStale: !this.syncDispatcher,
    };
  }
}
