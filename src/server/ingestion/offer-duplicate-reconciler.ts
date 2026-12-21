import { and, eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import {
  type AppDatabase,
  batchInChunks,
  chunkArray,
  D1_IN_CLAUSE_CHUNK_SIZE,
  queryInChunks,
} from "../db/database.js";
import {
  linkedProductIdsColumn,
  type OfferProductSet,
  parseLinkedProductIds,
  replaceOfferProductLinks,
} from "../db/offer-product-links.js";
import {
  circulars,
  offers,
  shoppingListEntries,
  watchMatches,
} from "../db/schema.js";
import { deriveLinkUnitPrices, type LinkUnitPriceContext } from "./link-unit-price.js";
import {
  clusterOverlappingOffers,
  minNullableTimestamp,
  minValidityTimestamp,
  pushToBucket,
  summarizeOfferCluster,
  type OfferClusterSummary,
} from "./offer-deduplication.js";

/** A stored Offer with its linked Products (ADR-0010). */
export type ExistingOfferRow = typeof offers.$inferSelect & {
  productIds: readonly string[];
};

/**
 * Applies canonical Offer deduplication (ADR-0008) to stored rows: keeps the
 * canonical winner's ID, repoints Shopping List entries, merges Watch Matches
 * and only then deletes redundant Offer rows. Shared by sync and backfill.
 */
export class OfferDuplicateReconciler {
  constructor(private readonly db: AppDatabase) {}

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
   * bounds, Non-food Circular provenance and variants if requested, repoints shopping list entries, merges watch matches,
   * and deletes redundant Offer rows only after references have moved.
   * With a `linkUnitPriceContext`, a winner that takes over variants also gets
   * the link Unit Prices they give (ADR-0012); leave it out when the caller
   * writes the winners' links itself.
   */
  async applyOfferDuplicateMerges(
    summaries: readonly OfferClusterSummary<ExistingOfferRow>[],
    options: {
      updateWinnerBounds: boolean;
      linkUnitPriceContext?: LinkUnitPriceContext;
    },
  ): Promise<Set<string>> {
    const winnerByOfferId = new Map<string, string>();
    const allClusterOfferIds: string[] = [];
    const allRedundantOfferIds: string[] = [];
    const redundantOfferIdSet = new Set<string>();
    const prepareStatements: BatchItem<"sqlite">[] = [];
    const winnerLinks: OfferProductSet[] = [];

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
          Boolean(summary.winner.listedInNonFoodCircular) !==
            summary.listedInNonFoodCircular ||
          summary.winner.variantsJson !== summary.variantsJson)
      ) {
        const takesOverVariants =
          summary.winner.variantsJson !== summary.variantsJson;
        summary.winner.validFrom = summary.validFrom;
        summary.winner.validTo = summary.validTo;
        summary.winner.listedInNonFoodCircular =
          summary.listedInNonFoodCircular;
        summary.winner.variantsJson = summary.variantsJson;
        prepareStatements.push(
          this.db.db
            .update(offers)
            .set({
              validFrom: summary.validFrom,
              validTo: summary.validTo,
              listedInNonFoodCircular: summary.listedInNonFoodCircular,
              variantsJson: summary.variantsJson,
            })
            .where(eq(offers.id, summary.winner.id)),
        );
        if (takesOverVariants && options.linkUnitPriceContext) {
          winnerLinks.push({
            offerId: summary.winner.id,
            productIds: summary.winner.productIds,
            unitPrices: deriveLinkUnitPrices(
              summary.winner,
              options.linkUnitPriceContext,
            ),
          });
        }
      }
    }
    prepareStatements.push(...replaceOfferProductLinks(this.db.db, winnerLinks));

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

  /**
   * Merges pre-existing duplicate overlapping Offers for one Chain and returns
   * the surviving rows. A row stored in a Non-food Circular counts as listed in
   * one even when stored before `listed_in_non_food_circular` existed, so the
   * signal survives the merge for Sync and backfill to resolve (#75). The
   * survivors keep correct link Unit Prices, also when they have expired and
   * the sync itself will not write them again.
   */
  async reconcileChainOffers(
    chainId: string,
    linkUnitPriceContext: LinkUnitPriceContext,
  ): Promise<ExistingOfferRow[]> {
    const nonFoodCircularIds = new Set(
      (
        await this.db.db
          .select({ id: circulars.id })
          .from(circulars)
          .where(and(eq(circulars.chainId, chainId), eq(circulars.isNonFood, true)))
          .all()
      ).map((c) => c.id),
    );
    const storedRows = await this.db.db
      .select({ offer: offers, productIdsJson: linkedProductIdsColumn })
      .from(offers)
      .where(eq(offers.chainId, chainId))
      .all();
    const existingChainOffers: ExistingOfferRow[] = storedRows.map(
      ({ offer: row, productIdsJson }) => ({
      ...row,
      productIds: parseLinkedProductIds(productIdsJson),
      listedInNonFoodCircular:
        row.listedInNonFoodCircular || nonFoodCircularIds.has(row.circularId),
    }),
    );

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
      { updateWinnerBounds: true, linkUnitPriceContext },
    );

    return existingChainOffers.filter(
      (offerRow) => !redundantOfferIdSet.has(offerRow.id),
    );
  }
}
