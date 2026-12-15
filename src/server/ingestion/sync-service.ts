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
import {
  AliasRuleOfferClassifier,
  hasCategoryReassignmentRule,
} from "../alias-rules/alias-rule-offer-classifier.js";
import { AliasRulesService } from "../alias-rules/alias-rules-service.js";
import { type AppDatabase, batchInChunks } from "../db/database.js";
import {
  categories,
  chains,
  circulars,
  offers,
  products,
  syncChainResults,
  syncRuns,
} from "../db/schema.js";
import {
  DeterministicOfferClassifier,
  NONFOOD_CATEGORY_ID,
  isNonFoodCategory,
  promoteProductCandidateToNonFood,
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

      let totalCircularsIngested = 0;
      let totalOffersIngested = 0;
      let successCount = 0;
      let failureCount = 0;
      const chainResults: SyncChainResultDto[] = [];
      const ingestedOfferIds = new Set<string>();

      for (const chain of allChains) {
        const chainSyncTime = this.clock().toISOString();
        try {
          const fetchedCirculars = await this.dataSource.fetchCirculars([
            chain.id,
          ]);

          let chainOffersCount = 0;

          for (const circular of fetchedCirculars) {
            const circularId = `${circular.source}:${circular.externalId}`;
            const fetchedOffers = await this.dataSource.fetchOffers(
              circular.externalId,
            );

            const newlyCreatedProducts: ExistingProductCandidate[] = [];
            const circularOfferIds: string[] = [];
            const nonFoodProductIdsToUpgrade = new Set<string>();
            const txProducts = [...existingProducts];
            const batchStatements: [
              BatchItem<"sqlite">,
              ...BatchItem<"sqlite">[],
            ] = [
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
            ];

            for (const offer of fetchedOffers) {
              const offerId = `${chain.id}:${circularId}:${offer.externalId}`;

              const classification = classifier.classify({
                title: offer.title,
                description: offer.description,
                isNonFood: circular.isNonFood,
                chainId: chain.id,
                existingProducts: txProducts,
                categories: allCategories,
              });

              let resolvedProductId = classification.productId;
              const hasCategoryOverride = hasCategoryReassignmentRule(
                persistedAliasRules,
                offer.title,
                classification.normalizedKey,
                validCategoryIds,
              );
              const resolvedCategoryId =
                circular.isNonFood && !hasCategoryOverride
                  ? NONFOOD_CATEGORY_ID
                  : classification.categoryId;
              const resolvedIsNonFood =
                (circular.isNonFood && !hasCategoryOverride) ||
                isNonFoodCategory(resolvedCategoryId);

              const unitPrice = normalizeUnitPrice({
                title: offer.title,
                description: offer.description,
                totalPrice: offer.totalPrice,
                rawQuantity: offer.rawQuantity,
                isNonFood: resolvedIsNonFood,
              });

              if (!classification.matchedExistingProduct) {
                const byKey = productsByNormalizedKey.get(
                  classification.normalizedKey,
                );

                if (byKey) {
                  resolvedProductId = byKey.id;
                } else {
                  batchStatements.push(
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
                  productsByNormalizedKey.set(created.normalizedKey, created);
                  txProducts.push(created);
                  newlyCreatedProducts.push(created);
                }
              }

              if (circular.isNonFood && !hasCategoryOverride) {
                const existingProduct = txProducts.find(
                  (p) => p.id === resolvedProductId,
                );
                if (promoteProductCandidateToNonFood(existingProduct)) {
                  promoteProductCandidateToNonFood(
                    productsByNormalizedKey.get(existingProduct!.normalizedKey),
                  );
                  nonFoodProductIdsToUpgrade.add(resolvedProductId);
                }
              }

              batchStatements.push(
                this.db.db
                  .insert(offers)
                  .values({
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
                    isNonFood: resolvedIsNonFood,
                    productId: resolvedProductId,
                    categoryId: resolvedCategoryId,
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
                    firstSyncedAt: chainSyncTime,
                    lastSyncedAt: chainSyncTime,
                  })
                  .onConflictDoUpdate({
                    target: [
                      offers.chainId,
                      offers.circularId,
                      offers.externalId,
                    ],
                    set: {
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
                      isNonFood: resolvedIsNonFood,
                      productId: resolvedProductId,
                      categoryId: resolvedCategoryId,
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
                      lastSyncedAt: chainSyncTime,
                    },
                  }),
              );

              circularOfferIds.push(offerId);
            }

            for (const productId of nonFoodProductIdsToUpgrade) {
              batchStatements.push(
                this.db.db
                  .update(products)
                  .set({
                    categoryId: NONFOOD_CATEGORY_ID,
                    updatedAt: chainSyncTime,
                  })
                  .where(eq(products.id, productId)),
                this.db.db
                  .update(offers)
                  .set({
                    categoryId: NONFOOD_CATEGORY_ID,
                    isNonFood: true,
                  })
                  .where(eq(offers.productId, productId)),
              );
            }

            await batchInChunks(this.db.db, batchStatements);

            existingProducts.push(...newlyCreatedProducts);
            for (const id of circularOfferIds) {
              ingestedOfferIds.add(id);
            }

            chainOffersCount += fetchedOffers.length;
          }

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
