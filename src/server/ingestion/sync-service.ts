import { asc, desc, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type {
  ChainSyncStatusDto,
  SyncChainResultDto,
  SyncRunResponse,
  SyncStatusResponse,
} from "../../shared/types.js";
import { AliasRuleOfferClassifier } from "../alias-rules/alias-rule-offer-classifier.js";
import { AliasRulesService } from "../alias-rules/alias-rules-service.js";
import type { AppDatabase } from "../db/database.js";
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

export interface ConfiguredSyncServiceOptions {
  db: AppDatabase;
  dataSource: CircularDataSource;
  clock?: Clock;
  classifier?: OfferClassifier;
  settingsService?: SettingsService;
  watchEventBus?: WatchEventBus;
  onWatchMatched?: WatchMatchedListener;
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
  });
}

export const STALE_THRESHOLD_HOURS = 12;
const STALE_THRESHOLD_MS = STALE_THRESHOLD_HOURS * 60 * 60 * 1000;

export type SyncTrigger = "manual" | "auto" | "cli";

export class SyncService {
  private readonly db: AppDatabase;
  private readonly dataSource: CircularDataSource;
  private readonly clock: Clock;
  private readonly baseClassifier: OfferClassifier;
  private readonly aliasRulesService: AliasRulesService;
  private readonly watchEvaluator: WatchEvaluator;

  constructor(options: {
    db: AppDatabase;
    dataSource: CircularDataSource;
    clock: Clock;
    classifier?: OfferClassifier;
    watchEvaluator?: WatchEvaluator;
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
  }

  async runSync(trigger: SyncTrigger = "manual"): Promise<SyncRunResponse> {
    const startedAt = this.clock().toISOString();

    const runRecord = await this.db.db
      .insert(syncRuns)
      .values({
        startedAt,
        finishedAt: null,
        status: "running",
        trigger,
        totalCircularsIngested: 0,
        totalOffersIngested: 0,
      })
      .returning()
      .get();

    if (!runRecord) {
      throw new Error("Kunne ikke oprette synkroniseringskørsel.");
    }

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
                  firstSyncedAt: chainSyncTime,
                  lastSyncedAt: chainSyncTime,
                })
                .onConflictDoUpdate({
                  target: [offers.chainId, offers.circularId, offers.externalId],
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
                    lastSyncedAt: chainSyncTime,
                  },
                }),
            );

            circularOfferIds.push(offerId);
          }

          await this.db.db.batch(batchStatements);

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
          error instanceof Error ? error.message : "Ukendt fejl under synkronisering";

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
    const overallStatus: SyncRunResponse["status"] =
      failureCount === 0
        ? "completed"
        : successCount > 0
          ? "partial_failure"
          : "failed";

    await this.db.db
      .update(syncRuns)
      .set({
        finishedAt,
        status: overallStatus,
        totalCircularsIngested,
        totalOffersIngested,
      })
      .where(eq(syncRuns.id, runRecord.id))
      .run();

    return {
      syncRunId: runRecord.id,
      status: overallStatus,
      trigger,
      startedAt,
      finishedAt,
      totalCircularsIngested,
      totalOffersIngested,
      chains: chainResults,
    };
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

    const isStale =
      latestSuccessfulOverallMs === null ||
      nowMs - latestSuccessfulOverallMs > STALE_THRESHOLD_MS;

    return {
      lastSuccessfulSyncAt: latestSuccessfulOverallIso,
      isStale,
      staleThresholdHours: STALE_THRESHOLD_HOURS,
      chains: chainStatuses,
    };
  }
}
