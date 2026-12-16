import { asc, desc, eq, inArray } from "drizzle-orm";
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
import {
  AliasRuleOfferClassifier,
  hasCategoryReassignmentRule,
} from "../alias-rules/alias-rule-offer-classifier.js";
import {
  AliasRulesService,
  type PersistedAliasRuleRecord,
} from "../alias-rules/alias-rules-service.js";
import {
  type AppDatabase,
  batchInChunks,
  chunkArray,
  D1_IN_CLAUSE_CHUNK_SIZE,
  queryInChunks,
} from "../db/database.js";
import {
  categories,
  chains,
  circulars,
  offers,
  products,
  shoppingListEntries,
  syncChainResults,
  syncRuns,
  watchMatches,
} from "../db/schema.js";
import {
  DeterministicOfferClassifier,
  NONFOOD_CATEGORY_ID,
  isNonFoodCategory,
  shouldRepairNonFoodCategory,
  type ExistingProductCandidate,
  type OfferClassifier,
} from "../matching/offer-classifier.js";
import {
  parseMemberPricing,
  toMemberPricingColumns,
} from "../normalization/member-pricing.js";
import { normalizeUnitPrice } from "../normalization/unit-price.js";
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
  maxValidityTimestamp,
  minNullableTimestamp,
  minValidityTimestamp,
  offersOverlap,
  pushToBucket,
  sortCircularsForIngestion,
  summarizeOfferCluster,
  type DeduplicationOfferCandidate,
  type OfferClusterSummary,
} from "./offer-deduplication.js";
import type { SyncDispatcher } from "./sync-dispatcher.js";

export interface ConfiguredSyncServiceOptions {
  db: AppDatabase;
  dataSource: CircularDataSource;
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

export interface RunSyncOptions {
  existingRunId?: number;
  adoptActiveRunningRun?: boolean;
}

export type CloudSyncDispatchResult =
  | { httpStatus: 202; body: SyncRunResponse }
  | { httpStatus: 502; error: string; syncRunId: number };

type ExistingOfferRow = typeof offers.$inferSelect;

interface OfferMergeBounds {
  validFrom: string;
  validTo: string;
  isNonFood: boolean;
}

interface CoalescedOfferUpdate {
  existingRow: ExistingOfferRow;
  metadataSource: DeduplicationOfferCandidate | ExistingOfferRow;
  fallbackSource: DeduplicationOfferCandidate | ExistingOfferRow;
  validFrom: string;
  validTo: string;
  isNonFood: boolean;
}

interface CanonicalOfferCluster {
  canonicalOffer: DeduplicationOfferCandidate;
  dedupKey: string;
  externalTupleKeys: string[];
}

interface ChainSyncContext {
  classifier: OfferClassifier;
  persistedAliasRules: readonly PersistedAliasRuleRecord[];
  allCategories: ReadonlyArray<{ id: string; name: string }>;
  validCategoryIds: ReadonlySet<string>;
  existingProducts: ExistingProductCandidate[];
  productsByNormalizedKey: Map<string, ExistingProductCandidate>;
}

interface CollectedChainIngestionData {
  fetchedCircularsCount: number;
  circularStatements: BatchItem<"sqlite">[];
  productStatements: BatchItem<"sqlite">[];
  candidateOffers: DeduplicationOfferCandidate[];
  newlyCreatedProducts: ExistingProductCandidate[];
  repairedCategoryByProductId: Map<string, string>;
}

function externalTupleKey(circularId: string, externalId: string): string {
  return `${circularId}\0${externalId}`;
}

function shouldUseIncomingOfferMetadata(
  currentMetadataSource: DeduplicationOfferCandidate | ExistingOfferRow,
  incomingOffer: DeduplicationOfferCandidate,
  sameExternalTuple: boolean,
): boolean {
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
  bounds: OfferMergeBounds,
  lastSyncedAt: string,
) {
  return {
    title: source.title,
    description: source.description ?? fallback.description,
    totalPrice: source.totalPrice,
    prePrice: source.prePrice ?? fallback.prePrice,
    currency: source.currency,
    imageUrl: source.imageUrl ?? fallback.imageUrl,
    validFrom: bounds.validFrom,
    validTo: bounds.validTo,
    publishedAt: source.publishedAt ?? fallback.publishedAt,
    circularPage: source.circularPage ?? fallback.circularPage,
    isNonFood: bounds.isNonFood,
    productId: source.productId,
    categoryId: source.categoryId,
    brand: source.brand,
    unitPriceMin: source.unitPriceMin,
    unitPriceMax: source.unitPriceMax,
    standardUnit: source.standardUnit,
    minBuyQuantity: source.minBuyQuantity,
    packSizeDisplay: source.packSizeDisplay,
    nonMemberPrice: source.nonMemberPrice,
    memberRequirementLabel: source.memberRequirementLabel,
    memberMinBasketSpend: source.memberMinBasketSpend,
    memberPriceUnparsed: source.memberPriceUnparsed,
    rawQuantityJson: source.rawQuantityJson,
    rawSnapshot: source.rawSnapshot,
    lastSyncedAt,
  };
}

export class SyncService {
  private readonly db: AppDatabase;
  private readonly dataSource: CircularDataSource;
  private readonly clock: Clock;
  private readonly baseClassifier: OfferClassifier;
  private readonly aliasRulesService: AliasRulesService;
  private readonly watchEvaluator: WatchEvaluator;
  private readonly syncDispatcher?: SyncDispatcher;

  constructor(options: {
    db: AppDatabase;
    dataSource: CircularDataSource;
    clock: Clock;
    classifier?: OfferClassifier;
    watchEvaluator?: WatchEvaluator;
    syncDispatcher?: SyncDispatcher;
  }) {
    this.db = options.db;
    this.dataSource = options.dataSource;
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

  /** Repoints shopping list entries referencing redundant Offers onto their canonical winner. */
  private async reconcileShoppingListEntries(
    allRedundantOfferIds: readonly string[],
    winnerByOfferId: ReadonlyMap<string, string>,
    prepareStatements: BatchItem<"sqlite">[],
  ): Promise<void> {
    if (allRedundantOfferIds.length === 0) {
      return;
    }

    const referencedRedundantRows = await queryInChunks(
      allRedundantOfferIds,
      (chunk) =>
        this.db.db
          .select({ selectedOfferId: shoppingListEntries.selectedOfferId })
          .from(shoppingListEntries)
          .where(inArray(shoppingListEntries.selectedOfferId, chunk))
          .all(),
    );

    const redundantIdsByWinner = new Map<string, string[]>();
    for (const row of referencedRedundantRows) {
      if (!row.selectedOfferId) {
        continue;
      }
      const winnerId = winnerByOfferId.get(row.selectedOfferId);
      if (winnerId) {
        pushToBucket(redundantIdsByWinner, winnerId, row.selectedOfferId);
      }
    }

    for (const [winnerId, redundantIds] of redundantIdsByWinner) {
      for (const chunk of chunkArray(
        [...new Set(redundantIds)],
        D1_IN_CLAUSE_CHUNK_SIZE,
      )) {
        prepareStatements.push(
          this.db.db
            .update(shoppingListEntries)
            .set({ selectedOfferId: winnerId })
            .where(inArray(shoppingListEntries.selectedOfferId, chunk)),
        );
      }
    }
  }

  /** Merges Watch Matches for redundant Offers onto the canonical winner, preserving seen state and earliest timestamps. */
  private async mergeWatchMatchesForCluster(
    allClusterOfferIds: readonly string[],
    winnerByOfferId: ReadonlyMap<string, string>,
    prepareStatements: BatchItem<"sqlite">[],
  ): Promise<void> {
    if (allClusterOfferIds.length === 0) {
      return;
    }

    const existingWatchMatches = await queryInChunks(
      allClusterOfferIds,
      (chunk) =>
        this.db.db
          .select()
          .from(watchMatches)
          .where(inArray(watchMatches.offerId, chunk))
          .all(),
    );

    const matchesByClusterWatch = new Map<
      string,
      (typeof existingWatchMatches)[number][]
    >();
    for (const match of existingWatchMatches) {
      const winnerId = winnerByOfferId.get(match.offerId);
      if (winnerId) {
        pushToBucket(
          matchesByClusterWatch,
          `${winnerId}\0${match.watchId}`,
          match,
        );
      }
    }

    const watchMatchIdsToDelete: number[] = [];
    for (const rows of matchesByClusterWatch.values()) {
      const winnerId = winnerByOfferId.get(rows[0]!.offerId)!;
      this.appendWatchMatchMergeStatements(
        winnerId,
        rows,
        prepareStatements,
        watchMatchIdsToDelete,
      );
    }

    for (const chunk of chunkArray(
      watchMatchIdsToDelete,
      D1_IN_CLAUSE_CHUNK_SIZE,
    )) {
      prepareStatements.push(
        this.db.db
          .delete(watchMatches)
          .where(inArray(watchMatches.id, chunk)),
      );
    }
  }

  /** Computes the merged Watch Match state for one `(winnerId, watchId)` group. */
  private appendWatchMatchMergeStatements(
    winnerId: string,
    rows: ReadonlyArray<typeof watchMatches.$inferSelect>,
    prepareStatements: BatchItem<"sqlite">[],
    watchMatchIdsToDelete: number[],
  ): void {
    const existingWinnerMatch = rows.find((r) => r.offerId === winnerId);
    const redundantMatches = rows.filter((r) => r.offerId !== winnerId);
    if (redundantMatches.length === 0) {
      return;
    }

    const mergedIsSeen = rows.some((r) => r.isSeen);
    let mergedSeenAt: string | null = null;
    if (mergedIsSeen) {
      for (const r of rows) {
        if (r.isSeen) {
          mergedSeenAt = minNullableTimestamp(mergedSeenAt, r.seenAt);
        }
      }
    }

    let mergedMatchedAt = rows[0]!.matchedAt;
    for (let i = 1; i < rows.length; i += 1) {
      mergedMatchedAt = minValidityTimestamp(
        mergedMatchedAt,
        rows[i]!.matchedAt,
      );
    }

    if (existingWinnerMatch) {
      if (
        existingWinnerMatch.isSeen !== mergedIsSeen ||
        existingWinnerMatch.seenAt !== mergedSeenAt ||
        existingWinnerMatch.matchedAt !== mergedMatchedAt
      ) {
        prepareStatements.push(
          this.db.db
            .update(watchMatches)
            .set({
              isSeen: mergedIsSeen,
              seenAt: mergedSeenAt,
              matchedAt: mergedMatchedAt,
            })
            .where(eq(watchMatches.id, existingWinnerMatch.id)),
        );
      }
      for (const redundantMatch of redundantMatches) {
        watchMatchIdsToDelete.push(redundantMatch.id);
      }
      return;
    }

    const keeper = [...redundantMatches].sort((a, b) => a.id - b.id)[0]!;
    prepareStatements.push(
      this.db.db
        .update(watchMatches)
        .set({
          offerId: winnerId,
          isSeen: mergedIsSeen,
          seenAt: mergedSeenAt,
          matchedAt: mergedMatchedAt,
        })
        .where(eq(watchMatches.id, keeper.id)),
    );
    for (const redundantMatch of redundantMatches) {
      if (redundantMatch.id !== keeper.id) {
        watchMatchIdsToDelete.push(redundantMatch.id);
      }
    }
  }

  /**
   * Reconciles redundant Offer rows onto their canonical winners: updates winner
   * bounds if requested, repoints shopping list entries, merges watch matches,
   * and deletes redundant Offer rows only after references have moved.
   */
  private async applyOfferDuplicateMerges(
    summaries: readonly OfferClusterSummary<ExistingOfferRow>[],
    options: { updateWinnerBounds: boolean },
  ): Promise<Set<string>> {
    const winnerByOfferId = new Map<string, string>();
    const allClusterOfferIds: string[] = [];
    const allRedundantOfferIds: string[] = [];
    const redundantOfferIdSet = new Set<string>();
    const prepareStatements: BatchItem<"sqlite">[] = [];

    for (const summary of summaries) {
      winnerByOfferId.set(summary.winner.id, summary.winner.id);
      allClusterOfferIds.push(summary.winner.id);
      for (const redundant of summary.redundant) {
        winnerByOfferId.set(redundant.id, summary.winner.id);
        allClusterOfferIds.push(redundant.id);
        allRedundantOfferIds.push(redundant.id);
        redundantOfferIdSet.add(redundant.id);
      }

      if (
        options.updateWinnerBounds &&
        (summary.winner.validFrom !== summary.validFrom ||
          summary.winner.validTo !== summary.validTo ||
          Boolean(summary.winner.isNonFood) !== summary.isNonFood)
      ) {
        summary.winner.validFrom = summary.validFrom;
        summary.winner.validTo = summary.validTo;
        summary.winner.isNonFood = summary.isNonFood;
        prepareStatements.push(
          this.db.db
            .update(offers)
            .set({
              validFrom: summary.validFrom,
              validTo: summary.validTo,
              isNonFood: summary.isNonFood,
            })
            .where(eq(offers.id, summary.winner.id)),
        );
      }
    }

    await this.reconcileShoppingListEntries(
      allRedundantOfferIds,
      winnerByOfferId,
      prepareStatements,
    );
    await this.mergeWatchMatchesForCluster(
      allClusterOfferIds,
      winnerByOfferId,
      prepareStatements,
    );

    if (prepareStatements.length > 0) {
      await batchInChunks(this.db.db, prepareStatements);
    }

    const deleteOfferStatements = chunkArray(
      allRedundantOfferIds,
      D1_IN_CLAUSE_CHUNK_SIZE,
    ).map((chunk) => this.db.db.delete(offers).where(inArray(offers.id, chunk)));
    if (deleteOfferStatements.length > 0) {
      await batchInChunks(this.db.db, deleteOfferStatements);
    }

    return redundantOfferIdSet;
  }

  /** Reconciles pre-existing duplicate overlapping Offers for one Chain before ingesting new Circulars. */
  private async reconcilePreExistingChainOffers(
    chainId: string,
  ): Promise<ExistingOfferRow[]> {
    const existingChainOffers = await this.db.db
      .select()
      .from(offers)
      .where(eq(offers.chainId, chainId))
      .all();

    if (existingChainOffers.length <= 1) {
      return existingChainOffers;
    }

    const duplicateSummaries = clusterOverlappingOffers(existingChainOffers)
      .filter((cluster) => cluster.length > 1)
      .map(summarizeOfferCluster);

    if (duplicateSummaries.length === 0) {
      return existingChainOffers;
    }

    const redundantOfferIdSet = await this.applyOfferDuplicateMerges(
      duplicateSummaries,
      { updateWinnerBounds: true },
    );

    return existingChainOffers.filter(
      (offerRow) => !redundantOfferIdSet.has(offerRow.id),
    );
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
  private classifyAndBuildCandidateOffer(params: {
    chainId: string;
    circularId: string;
    circular: ExternalCircular;
    offer: Awaited<ReturnType<CircularDataSource["fetchOffers"]>>[number];
    chainSyncTime: string;
    context: ChainSyncContext;
    txProducts: ExistingProductCandidate[];
    txProductsByNormalizedKey: Map<string, ExistingProductCandidate>;
    newlyCreatedProducts: ExistingProductCandidate[];
    repairedCategoryByProductId: Map<string, string>;
    productStatements: BatchItem<"sqlite">[];
  }): DeduplicationOfferCandidate {
    const {
      chainId,
      circularId,
      circular,
      offer,
      chainSyncTime,
      context,
      txProducts,
      txProductsByNormalizedKey,
      newlyCreatedProducts,
      repairedCategoryByProductId,
      productStatements,
    } = params;

    const classification = context.classifier.classify({
      title: offer.title,
      description: offer.description,
      isNonFood: circular.isNonFood,
      chainId,
      existingProducts: txProducts,
      categories: context.allCategories,
    });

    const hasCategoryOverride = hasCategoryReassignmentRule(
      context.persistedAliasRules,
      offer.title,
      classification.normalizedKey,
      context.validCategoryIds,
    );
    const resolvedCategoryId =
      circular.isNonFood && !hasCategoryOverride
        ? NONFOOD_CATEGORY_ID
        : classification.categoryId;
    const resolvedIsNonFood =
      (circular.isNonFood && !hasCategoryOverride) ||
      isNonFoodCategory(resolvedCategoryId);

    const memberPricing = parseMemberPricing({
      chainId,
      description: offer.description,
      upstreamPrice: offer.totalPrice,
      rawQuantity: offer.rawQuantity,
    });

    const unitPrice = normalizeUnitPrice({
      title: offer.title,
      description: offer.description,
      totalPrice: memberPricing.totalPrice,
      rawQuantity: offer.rawQuantity,
      isNonFood: resolvedIsNonFood,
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

    if (
      existingProductToRepair &&
      shouldRepairNonFoodCategory(
        circular.isNonFood,
        existingProductToRepair.categoryId,
        resolvedCategoryId,
      )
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
            updatedAt: chainSyncTime,
          })
          .where(eq(products.id, existingProductToRepair.id)),
      );
    }

    return {
      id: `${chainId}:${circularId}:${offer.externalId}`,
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
      isNonFood: resolvedIsNonFood,
      productId: resolvedProductId,
      categoryId: resolvedCategoryId,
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
      rawSnapshot: JSON.stringify(offer.rawSnapshot),
    };
  }

  /**
   * Fetches Circulars and Offers for one Chain, classifies Offers against a
   * shallow-copied Product list, and queues Circular/Product DB statements.
   */
  private async collectChainIngestionData(
    chainId: string,
    chainSyncTime: string,
    context: ChainSyncContext,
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
        candidateOffers.push(
          this.classifyAndBuildCandidateOffer({
            chainId,
            circularId,
            circular,
            offer,
            chainSyncTime,
            context,
            txProducts,
            txProductsByNormalizedKey,
            newlyCreatedProducts,
            repairedCategoryByProductId,
            productStatements,
          }),
        );
      }
    }

    return {
      fetchedCircularsCount: fetchedCirculars.length,
      circularStatements,
      productStatements,
      candidateOffers,
      newlyCreatedProducts,
      repairedCategoryByProductId,
    };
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
          validFrom: incomingOffer.validFrom,
          validTo: incomingOffer.validTo,
          isNonFood: incomingOffer.isNonFood,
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
        validFrom: minValidityTimestamp(
          existingRow.validFrom,
          incomingOffer.validFrom,
        ),
        validTo: maxValidityTimestamp(
          existingRow.validTo,
          incomingOffer.validTo,
        ),
        isNonFood:
          Boolean(existingRow.isNonFood) && Boolean(incomingOffer.isNonFood),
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
    existingUpdate.validFrom = minValidityTimestamp(
      existingUpdate.validFrom,
      incomingOffer.validFrom,
    );
    existingUpdate.validTo = maxValidityTimestamp(
      existingUpdate.validTo,
      incomingOffer.validTo,
    );
    existingUpdate.isNonFood =
      existingUpdate.isNonFood && Boolean(incomingOffer.isNonFood);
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

      for (const tupleKey of cluster.externalTupleKeys) {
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

  /** Builds Drizzle UPDATE/INSERT statements from coalesced updates and new Offers. */
  private buildOfferPersistStatements(
    coalescedUpdates: ReadonlyMap<string, CoalescedOfferUpdate>,
    insertedOffers: readonly DeduplicationOfferCandidate[],
    chainSyncTime: string,
  ): BatchItem<"sqlite">[] {
    const offerStatements: BatchItem<"sqlite">[] = [];
    for (const [offerId, update] of coalescedUpdates) {
      offerStatements.push(
        this.db.db
          .update(offers)
          .set(
            buildOfferUpdateSet(
              update.metadataSource,
              update.fallbackSource,
              {
                validFrom: update.validFrom,
                validTo: update.validTo,
                isNonFood: update.isNonFood,
              },
              chainSyncTime,
            ),
          )
          .where(eq(offers.id, offerId)),
      );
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
            set: buildOfferUpdateSet(
              offer,
              offer,
              {
                validFrom: offer.validFrom,
                validTo: offer.validTo,
                isNonFood: offer.isNonFood,
              },
              chainSyncTime,
            ),
          }),
      );
    }

    return offerStatements;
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
  ): Promise<string[]> {
    const canonicalClusters: CanonicalOfferCluster[] = clusterOverlappingOffers(
      collected.candidateOffers,
    ).map((cluster) => {
      const summary = summarizeOfferCluster(cluster);
      const canonicalOffer: DeduplicationOfferCandidate = {
        ...summary.winner,
        validFrom: summary.validFrom,
        validTo: summary.validTo,
        isNonFood: summary.isNonFood,
      };
      return {
        canonicalOffer,
        dedupKey: buildOfferDeduplicationKey(canonicalOffer),
        externalTupleKeys: cluster.map((member) =>
          externalTupleKey(member.circularId, member.externalId),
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
          validFrom: winnerExisting.validFrom,
          validTo: winnerExisting.validTo,
          isNonFood: Boolean(winnerExisting.isNonFood),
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
    }

    if (collisionMerges.length > 0) {
      await this.applyOfferDuplicateMerges(collisionMerges, {
        updateWinnerBounds: false,
      });
    }

    const offerStatements = this.buildOfferPersistStatements(
      coalescedUpdates,
      insertedOffers,
      chainSyncTime,
    );

    const batchStatements = [
      ...collected.circularStatements,
      ...collected.productStatements,
      ...offerStatements,
    ];
    if (batchStatements.length > 0) {
      await batchInChunks(this.db.db, batchStatements);
    }

    return [
      ...new Set([
        ...coalescedUpdates.keys(),
        ...insertedOffers.map((offer) => offer.id),
      ]),
    ];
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
  ): Promise<SyncChainResultDto> {
    const chainSyncTime = this.clock().toISOString();
    try {
      const existingChainOffers =
        await this.reconcilePreExistingChainOffers(chain.id);
      const collected = await this.collectChainIngestionData(
        chain.id,
        chainSyncTime,
        context,
      );
      const persistedOfferIds = await this.persistCanonicalChainOffers(
        existingChainOffers,
        collected,
        chainSyncTime,
      );

      this.commitChainProductsToContext(
        context,
        collected.newlyCreatedProducts,
        collected.repairedCategoryByProductId,
      );
      for (const offerId of persistedOfferIds) {
        ingestedOfferIds.add(offerId);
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

      let totalCircularsIngested = 0;
      let totalOffersIngested = 0;
      let successCount = 0;
      let failureCount = 0;
      const chainResults: SyncChainResultDto[] = [];
      const ingestedOfferIds = new Set<string>();

      for (const chain of allChains) {
        const result = await this.syncSingleChain(
          runRecord.id,
          chain,
          context,
          ingestedOfferIds,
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
