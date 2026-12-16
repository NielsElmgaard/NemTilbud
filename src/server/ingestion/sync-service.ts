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
import { AliasRuleOfferClassifier } from "../alias-rules/alias-rule-offer-classifier.js";
import { AliasRulesService } from "../alias-rules/alias-rules-service.js";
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
  isNonFoodCategory,
  type ExistingProductCandidate,
  type OfferClassifier,
} from "../matching/offer-classifier.js";
import { normalizeUnitPrice } from "../normalization/unit-price.js";
import { SettingsService } from "../settings/settings-service.js";
import { WatchEvaluator } from "../watches/watch-evaluator.js";
import {
  WatchEventBus,
  type WatchMatchedListener,
} from "../watches/watch-events.js";
import type { CircularDataSource, Clock } from "./circular-data-source.js";
import {
  buildOfferDeduplicationKey,
  clusterOverlappingOffers,
  compareOfferPriority,
  compareTimestampAsc,
  deduplicateChainOffers,
  maxValidityTimestamp,
  minValidityTimestamp,
  offersOverlap,
  sortCircularsForIngestion,
  summarizeOfferCluster,
  type DeduplicationOfferCandidate,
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

function buildOfferUpdateSet(
  source: DeduplicationOfferCandidate | ExistingOfferRow,
  fallback: DeduplicationOfferCandidate | ExistingOfferRow,
  validFrom: string,
  validTo: string,
  isNonFood: boolean,
  lastSyncedAt: string,
) {
  return {
    title: source.title,
    description: source.description ?? fallback.description,
    totalPrice: source.totalPrice,
    prePrice: source.prePrice ?? fallback.prePrice,
    currency: source.currency,
    imageUrl: source.imageUrl ?? fallback.imageUrl,
    validFrom,
    validTo,
    publishedAt: source.publishedAt ?? fallback.publishedAt,
    circularPage: source.circularPage ?? fallback.circularPage,
    isNonFood,
    productId: source.productId,
    categoryId: source.categoryId,
    brand: source.brand,
    unitPriceMin: source.unitPriceMin,
    unitPriceMax: source.unitPriceMax,
    standardUnit: source.standardUnit,
    minBuyQuantity: source.minBuyQuantity,
    packSizeDisplay: source.packSizeDisplay,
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

    const duplicateClusters = clusterOverlappingOffers(
      existingChainOffers,
    ).filter((cluster) => cluster.length > 1);

    if (duplicateClusters.length === 0) {
      return existingChainOffers;
    }

    const winnerByOfferId = new Map<string, string>();
    const allClusterOfferIds: string[] = [];
    const allRedundantOfferIds: string[] = [];
    const redundantOfferIdSet = new Set<string>();
    const prepareStatements: BatchItem<"sqlite">[] = [];

    for (const cluster of duplicateClusters) {
      const summary = summarizeOfferCluster(cluster);
      for (const item of cluster) {
        winnerByOfferId.set(item.id, summary.winner.id);
        allClusterOfferIds.push(item.id);
      }
      for (const redundant of summary.redundant) {
        allRedundantOfferIds.push(redundant.id);
        redundantOfferIdSet.add(redundant.id);
      }

      if (
        summary.winner.validFrom !== summary.validFrom ||
        summary.winner.validTo !== summary.validTo ||
        Boolean(summary.winner.isNonFood) !== summary.isNonFood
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

    // 1. Repoint any shopping_list_entries referencing redundant Offers BEFORE deleting offers.
    const referencedRedundantRows = await queryInChunks(
      allRedundantOfferIds,
      (chunk) =>
        this.db.db
          .select({ selectedOfferId: shoppingListEntries.selectedOfferId })
          .from(shoppingListEntries)
          .where(inArray(shoppingListEntries.selectedOfferId, chunk))
          .all(),
    );

    const redundantIdsByWinner = new Map<string, Set<string>>();
    for (const row of referencedRedundantRows) {
      if (!row.selectedOfferId) {
        continue;
      }
      const winnerId = winnerByOfferId.get(row.selectedOfferId);
      if (!winnerId) {
        continue;
      }
      let set = redundantIdsByWinner.get(winnerId);
      if (!set) {
        set = new Set<string>();
        redundantIdsByWinner.set(winnerId, set);
      }
      set.add(row.selectedOfferId);
    }

    for (const [winnerId, redundantIds] of redundantIdsByWinner) {
      for (const chunk of chunkArray([...redundantIds], D1_IN_CLAUSE_CHUNK_SIZE)) {
        prepareStatements.push(
          this.db.db
            .update(shoppingListEntries)
            .set({ selectedOfferId: winnerId })
            .where(inArray(shoppingListEntries.selectedOfferId, chunk)),
        );
      }
    }

    // 2. Merge watch_matches per (winnerId, watchId), preserving isSeen/seenAt and earliest matchedAt.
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
      { winnerId: string; rows: (typeof existingWatchMatches)[number][] }
    >();
    for (const match of existingWatchMatches) {
      const winnerId = winnerByOfferId.get(match.offerId);
      if (!winnerId) {
        continue;
      }
      const groupKey = `${winnerId}\0${match.watchId}`;
      const existing = matchesByClusterWatch.get(groupKey);
      if (existing) {
        existing.rows.push(match);
      } else {
        matchesByClusterWatch.set(groupKey, { winnerId, rows: [match] });
      }
    }

    const watchMatchIdsToDelete: number[] = [];
    for (const { winnerId, rows } of matchesByClusterWatch.values()) {
      const existingWinnerMatch = rows.find((r) => r.offerId === winnerId);
      const redundantMatches = rows.filter((r) => r.offerId !== winnerId);
      if (redundantMatches.length === 0) {
        continue;
      }

      const mergedIsSeen = rows.some((r) => r.isSeen);
      let mergedSeenAt: string | null = null;
      if (mergedIsSeen) {
        for (const r of rows) {
          if (r.isSeen && r.seenAt !== null) {
            if (
              mergedSeenAt === null ||
              compareTimestampAsc(r.seenAt, mergedSeenAt) < 0
            ) {
              mergedSeenAt = r.seenAt;
            }
          }
        }
      }
      let mergedMatchedAt = rows[0]!.matchedAt;
      for (let i = 1; i < rows.length; i += 1) {
        if (compareTimestampAsc(rows[i]!.matchedAt, mergedMatchedAt) < 0) {
          mergedMatchedAt = rows[i]!.matchedAt;
        }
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
      } else {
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

    if (prepareStatements.length > 0) {
      await batchInChunks(this.db.db, prepareStatements);
    }

    // 3. Delete redundant offers only after all repoints & watch_matches merges have committed.
    const deleteOfferStatements = chunkArray(
      allRedundantOfferIds,
      D1_IN_CLAUSE_CHUNK_SIZE,
    ).map((chunk) => this.db.db.delete(offers).where(inArray(offers.id, chunk)));
    if (deleteOfferStatements.length > 0) {
      await batchInChunks(this.db.db, deleteOfferStatements);
    }

    return existingChainOffers.filter(
      (offerRow) => !redundantOfferIdSet.has(offerRow.id),
    );
  }

  async runSync(
    trigger: SyncTrigger = "manual",
    options?: RunSyncOptions,
  ): Promise<SyncRunResponse> {
    const runRecord = await this.resolveOrCreateRunRecord(trigger, options);
    const startedAt = runRecord.startedAt;
    const effectiveTrigger = runRecord.trigger as SyncTrigger;

    try {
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

      let totalCircularsIngested = 0;
      let totalOffersIngested = 0;
      let successCount = 0;
      let failureCount = 0;
      const chainResults: SyncChainResultDto[] = [];
      const ingestedOfferIds = new Set<string>();

      for (const chain of allChains) {
        const chainSyncTime = this.clock().toISOString();
        try {
          const existingChainOffers =
            await this.reconcilePreExistingChainOffers(chain.id);

          const fetchedCirculars = sortCircularsForIngestion(
            await this.dataSource.fetchCirculars([chain.id]),
          );

          const circularStatements: BatchItem<"sqlite">[] = [];
          const productStatements: BatchItem<"sqlite">[] = [];
          const newlyCreatedProducts: ExistingProductCandidate[] = [];
          const txProducts = [...existingProducts];
          const candidateOffers: DeduplicationOfferCandidate[] = [];

          for (const circular of fetchedCirculars) {
            const circularId = `${circular.source}:${circular.externalId}`;
            const fetchedOffers = await this.dataSource.fetchOffers(
              circular.externalId,
            );

            circularStatements.push(
              this.db.db
                .insert(circulars)
                .values({
                  id: circularId,
                  chainId: chain.id,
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
                }),
            );

            for (const offer of fetchedOffers) {
              const offerId = `${chain.id}:${circularId}:${offer.externalId}`;
              const unitPrice = normalizeUnitPrice({
                title: offer.title,
                description: offer.description,
                totalPrice: offer.totalPrice,
                rawQuantity: offer.rawQuantity,
              });

              const classification = classifier.classify({
                title: offer.title,
                description: offer.description,
                isNonFood: circular.isNonFood,
                chainId: chain.id,
                existingProducts: txProducts,
                categories: allCategories,
              });

              let resolvedProductId = classification.productId;
              let existingProductToRepair:
                | ExistingProductCandidate
                | undefined;

              if (classification.matchedExistingProduct) {
                existingProductToRepair = txProducts.find(
                  (p) => p.id === classification.productId,
                );
              } else {
                const byKey = productsByNormalizedKey.get(
                  classification.normalizedKey,
                );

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
                        categoryId: classification.categoryId,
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
                    categoryId: classification.categoryId,
                  };
                  productsByNormalizedKey.set(created.normalizedKey, created);
                  txProducts.push(created);
                  newlyCreatedProducts.push(created);
                }
              }

              if (
                existingProductToRepair &&
                !circular.isNonFood &&
                isNonFoodCategory(existingProductToRepair.categoryId) &&
                !isNonFoodCategory(classification.categoryId)
              ) {
                existingProductToRepair.categoryId = classification.categoryId;
                productStatements.push(
                  this.db.db
                    .update(products)
                    .set({
                      categoryId: classification.categoryId,
                      updatedAt: chainSyncTime,
                    })
                    .where(eq(products.id, existingProductToRepair.id)),
                );
              }

              candidateOffers.push({
                id: offerId,
                chainId: chain.id,
                circularId,
                source: offer.source,
                externalId: offer.externalId,
                title: offer.title,
                description: offer.description,
                totalPrice: offer.totalPrice,
                prePrice: offer.prePrice,
                currency: offer.currency,
                imageUrl: offer.imageUrl,
                validFrom: offer.validFrom,
                validTo: offer.validTo,
                publishedAt: offer.publishedAt,
                circularPage: offer.circularPage,
                isNonFood:
                  circular.isNonFood ||
                  isNonFoodCategory(classification.categoryId),
                productId: resolvedProductId,
                categoryId: classification.categoryId,
                brand: classification.brand,
                unitPriceMin: unitPrice.unitPriceMin,
                unitPriceMax: unitPrice.unitPriceMax,
                standardUnit: unitPrice.standardUnit,
                minBuyQuantity: unitPrice.minBuyQuantity,
                packSizeDisplay: unitPrice.packSizeDisplay,
                rawQuantityJson: offer.rawQuantity
                  ? JSON.stringify(offer.rawQuantity)
                  : null,
                rawSnapshot: JSON.stringify(offer.rawSnapshot),
              });
            }
          }

          const existingOffersByKey = new Map<string, ExistingOfferRow[]>();
          const existingByExternalTuple = new Map<string, ExistingOfferRow>();
          for (const existingRow of existingChainOffers) {
            const dedupKey = buildOfferDeduplicationKey(existingRow);
            const bucket = existingOffersByKey.get(dedupKey);
            if (bucket) {
              bucket.push(existingRow);
            } else {
              existingOffersByKey.set(dedupKey, [existingRow]);
            }
            existingByExternalTuple.set(
              `${existingRow.circularId}\0${existingRow.externalId}`,
              existingRow,
            );
          }

          const canonicalOffers = deduplicateChainOffers(candidateOffers);
          const persistedOfferIds: string[] = [];
          const offerStatements: BatchItem<"sqlite">[] = [];

          for (const offer of canonicalOffers) {
            const dedupKey = buildOfferDeduplicationKey(offer);
            const keyMatches = (existingOffersByKey.get(dedupKey) ?? []).filter(
              (existingRow) => offersOverlap(existingRow, offer),
            );

            let matchedExisting: (typeof existingChainOffers)[number] | undefined;
            if (keyMatches.length > 0) {
              matchedExisting = [...keyMatches].sort(compareOfferPriority)[0];
            } else {
              matchedExisting = existingByExternalTuple.get(
                `${offer.circularId}\0${offer.externalId}`,
              );
            }

            if (matchedExisting) {
              const sameExternalTuple =
                matchedExisting.circularId === offer.circularId &&
                matchedExisting.externalId === offer.externalId;
              const isOverlappingMatch = keyMatches.length > 0;
              const mergedValidFrom = isOverlappingMatch
                ? minValidityTimestamp(matchedExisting.validFrom, offer.validFrom)
                : offer.validFrom;
              const mergedValidTo = isOverlappingMatch
                ? maxValidityTimestamp(matchedExisting.validTo, offer.validTo)
                : offer.validTo;
              const mergedIsNonFood = isOverlappingMatch
                ? Boolean(matchedExisting.isNonFood) && Boolean(offer.isNonFood)
                : offer.isNonFood;
              const useIncomingMetadata =
                sameExternalTuple ||
                compareOfferPriority(offer, matchedExisting) < 0;
              const metadataSource = useIncomingMetadata
                ? offer
                : matchedExisting;
              const fallbackSource = sameExternalTuple
                ? offer
                : useIncomingMetadata
                  ? matchedExisting
                  : offer;

              // Update in-memory copy so multiple non-overlapping incoming offers matching a single wide row accumulate the full union.
              matchedExisting.validFrom = mergedValidFrom;
              matchedExisting.validTo = mergedValidTo;
              matchedExisting.isNonFood = mergedIsNonFood;

              offerStatements.push(
                this.db.db
                  .update(offers)
                  .set(
                    buildOfferUpdateSet(
                      metadataSource,
                      fallbackSource,
                      mergedValidFrom,
                      mergedValidTo,
                      mergedIsNonFood,
                      chainSyncTime,
                    ),
                  )
                  .where(eq(offers.id, matchedExisting.id)),
              );
              persistedOfferIds.push(matchedExisting.id);
            } else {
              offerStatements.push(
                this.db.db
                  .insert(offers)
                  .values({
                    ...offer,
                    firstSyncedAt: chainSyncTime,
                    lastSyncedAt: chainSyncTime,
                  })
                  .onConflictDoUpdate({
                    target: [
                      offers.chainId,
                      offers.circularId,
                      offers.externalId,
                    ],
                    set: buildOfferUpdateSet(
                      offer,
                      offer,
                      offer.validFrom,
                      offer.validTo,
                      offer.isNonFood,
                      chainSyncTime,
                    ),
                  }),
              );
              persistedOfferIds.push(offer.id);
            }
          }

          const batchStatements = [
            ...circularStatements,
            ...productStatements,
            ...offerStatements,
          ];
          if (batchStatements.length > 0) {
            await batchInChunks(
              this.db.db,
              batchStatements as [
                BatchItem<"sqlite">,
                ...BatchItem<"sqlite">[],
              ],
            );
          }

          existingProducts.push(...newlyCreatedProducts);
          for (const offerId of persistedOfferIds) {
            ingestedOfferIds.add(offerId);
          }

          const chainOffersCount = canonicalOffers.length;

          totalCircularsIngested += fetchedCirculars.length;
          totalOffersIngested += chainOffersCount;
          successCount += 1;

          await this.db.db
            .insert(syncChainResults)
            .values({
              syncRunId: runRecord.id,
              chainId: chain.id,
              status: "success",
              circularsCount: fetchedCirculars.length,
              offersCount: chainOffersCount,
              errorMessage: null,
              syncedAt: chainSyncTime,
            })
            .run();

          chainResults.push({
            chainId: chain.id,
            chainName: chain.name,
            status: "success",
            circularsCount: fetchedCirculars.length,
            offersCount: chainOffersCount,
            errorMessage: null,
            syncedAt: chainSyncTime,
          });
        } catch (error) {
          failureCount += 1;
          const message =
            error instanceof Error
              ? error.message
              : "Ukendt fejl under synkronisering";

          await this.db.db
            .insert(syncChainResults)
            .values({
              syncRunId: runRecord.id,
              chainId: chain.id,
              status: "error",
              circularsCount: 0,
              offersCount: 0,
              errorMessage: message,
              syncedAt: chainSyncTime,
            })
            .run();

          chainResults.push({
            chainId: chain.id,
            chainName: chain.name,
            status: "error",
            circularsCount: 0,
            offersCount: 0,
            errorMessage: message,
            syncedAt: chainSyncTime,
          });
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
