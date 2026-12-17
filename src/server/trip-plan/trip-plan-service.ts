import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import type {
  OptimizeTripPlanRequest,
  OptimizeTripPlanResponse,
  StandardUnit,
  TripPlanFreeTextEntryDto,
  TripPlanPriorityMode,
} from "../../shared/types.js";
import { type AppDatabase, queryInChunks } from "../db/database.js";
import { chains, offerProducts, offers } from "../db/schema.js";
import {
  VALID_TRIP_PLAN_PRIORITY_MODES,
  validateChainIdList,
} from "../db/validation.js";
import type { Clock } from "../ingestion/circular-data-source.js";
import { toMemberPricingDto } from "../offers/member-pricing-dto.js";
import type { SettingsService } from "../settings/settings-service.js";
import type { ShoppingListService } from "../shopping-list/shopping-list-service.js";
import {
  type OptimizerCandidateOffer,
  type OptimizerChainInfo,
  type OptimizerOfferEntry,
  optimizeTripPlan,
} from "./trip-plan-optimizer.js";

export class TripPlanValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TripPlanValidationError";
  }
}

export class TripPlanService {
  private readonly db: AppDatabase;
  private readonly clock: Clock;
  private readonly settingsService: SettingsService;
  private readonly shoppingListService: ShoppingListService;

  constructor(options: {
    db: AppDatabase;
    clock: Clock;
    settingsService: SettingsService;
    shoppingListService: ShoppingListService;
  }) {
    this.db = options.db;
    this.clock = options.clock;
    this.settingsService = options.settingsService;
    this.shoppingListService = options.shoppingListService;
  }

  async optimize(
    request: OptimizeTripPlanRequest = {},
  ): Promise<OptimizeTripPlanResponse> {
    if (
      request !== undefined &&
      (typeof request !== "object" || request === null || Array.isArray(request))
    ) {
      throw new TripPlanValidationError("Ugyldig forespørgsel");
    }

    const settings = await this.settingsService.getSettings();
    const allChainRows = await this.db.db
      .select()
      .from(chains)
      .orderBy(asc(chains.sortOrder))
      .all();

    const chainById = new Map<string, OptimizerChainInfo>();
    for (const row of allChainRows) {
      chainById.set(row.id, {
        id: row.id,
        name: row.name,
        color: row.color,
        sortOrder: row.sortOrder,
      });
    }

    // Resolve eligible Chains
    const validChainIds = new Set(chainById.keys());
    let eligibleChainIds: string[];
    if (request.eligibleChainIds !== undefined) {
      eligibleChainIds = validateChainIdList(
        request.eligibleChainIds,
        validChainIds,
        {
          fieldName: "eligibleChainIds",
          emptyMessage: "Vælg mindst én kæde til indkøbsplanen",
          createError: (message) => new TripPlanValidationError(message),
        },
      );
    } else {
      eligibleChainIds =
        settings.defaultChainIds.length > 0
          ? settings.defaultChainIds.filter((id) => chainById.has(id))
          : allChainRows.map((c) => c.id);
    }

    // Sort eligible chains deterministically by sortOrder
    const eligibleChains: OptimizerChainInfo[] = eligibleChainIds
      .map((id) => chainById.get(id))
      .filter((c): c is OptimizerChainInfo => c !== undefined)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    if (eligibleChains.length === 0) {
      throw new TripPlanValidationError("Vælg mindst én kæde til indkøbsplanen");
    }

    // Resolve maxChains (N >= 1)
    let maxChains = settings.tripPlanMaxChains;
    if (request.maxChains !== undefined) {
      if (
        typeof request.maxChains !== "number" ||
        !Number.isInteger(request.maxChains) ||
        request.maxChains < 1
      ) {
        throw new TripPlanValidationError(
          "maxChains skal være et heltal større end eller lig med 1",
        );
      }
      maxChains = request.maxChains;
    }

    // Resolve priorityMode
    let priorityMode: TripPlanPriorityMode = settings.tripPlanPriorityMode;
    if (request.priorityMode !== undefined) {
      if (!VALID_TRIP_PLAN_PRIORITY_MODES.has(request.priorityMode)) {
        throw new TripPlanValidationError(
          `Ugyldig priorityMode: ${String(request.priorityMode)}`,
        );
      }
      priorityMode = request.priorityMode;
    }

    // Resolve includeNonFood
    let includeNonFood = settings.includeNonFood;
    if (request.includeNonFood !== undefined) {
      if (typeof request.includeNonFood !== "boolean") {
        throw new TripPlanValidationError("includeNonFood skal være boolean");
      }
      includeNonFood = request.includeNonFood;
    }

    const uncheckedEntries =
      await this.shoppingListService.listUncheckedEntries({
        activeChainIds: eligibleChains.map((c) => c.id),
        includeNonFood,
      });

    const freeTextEntries: TripPlanFreeTextEntryDto[] = [];
    const rawOfferEntries = [];

    for (const entry of uncheckedEntries) {
      if (entry.kind === "free_text") {
        freeTextEntries.push({
          shoppingListEntryId: entry.id,
          label: entry.label,
          quantity: entry.quantity,
        });
      } else {
        rawOfferEntries.push(entry);
      }
    }

    if (rawOfferEntries.length === 0) {
      return optimizeTripPlan({
        eligibleChains,
        maxChains,
        priorityMode,
        includeNonFood,
        offerEntries: [],
        freeTextEntries,
      });
    }

    // Query currently valid competing Offers across eligible Chains
    const nowIso = this.clock().toISOString();
    const productIds = new Set<string>();
    const selectedOfferIds = new Set<string>();

    for (const entry of rawOfferEntries) {
      if (entry.productId) {
        productIds.add(entry.productId);
      }
      if (entry.selectedOfferId) {
        selectedOfferIds.add(entry.selectedOfferId);
      }
    }

    const baseConditions = [
      inArray(
        offers.chainId,
        eligibleChains.map((c) => c.id),
      ),
      lte(offers.validFrom, nowIso),
      gte(offers.validTo, nowIso),
    ];

    if (!includeNonFood) {
      baseConditions.push(eq(offers.isNonFood, false));
    }

    const matchingOffersById = new Map<string, typeof offers.$inferSelect>();
    // Offer id -> the wanted Products it links to (ADR-0010).
    const wantedProductIdsByOfferId = new Map<string, string[]>();

    if (productIds.size > 0) {
      const byProduct = await queryInChunks([...productIds], (chunk) =>
        this.db.db
          .select({ offer: offers, productId: offerProducts.productId })
          .from(offerProducts)
          .innerJoin(offers, eq(offerProducts.offerId, offers.id))
          .where(and(...baseConditions, inArray(offerProducts.productId, chunk)))
          .all(),
      );
      for (const { offer, productId } of byProduct) {
        matchingOffersById.set(offer.id, offer);
        const wanted = wantedProductIdsByOfferId.get(offer.id);
        if (wanted) {
          wanted.push(productId);
        } else {
          wantedProductIdsByOfferId.set(offer.id, [productId]);
        }
      }
    }

    if (selectedOfferIds.size > 0) {
      const uncollectedOfferIds = [...selectedOfferIds].filter(
        (id) => !matchingOffersById.has(id),
      );
      const byOfferId = await queryInChunks(uncollectedOfferIds, (chunk) =>
        this.db.db
          .select()
          .from(offers)
          .where(and(...baseConditions, inArray(offers.id, chunk)))
          .all(),
      );
      for (const row of byOfferId) {
        matchingOffersById.set(row.id, row);
      }
    }

    const matchingOfferRows = [...matchingOffersById.values()];

    const offersByProductId = new Map<string, OptimizerCandidateOffer[]>();
    const offerById = new Map<string, OptimizerCandidateOffer>();

    for (const row of matchingOfferRows) {
      const chain = chainById.get(row.chainId);
      if (!chain) {
        continue;
      }

      const candidate: OptimizerCandidateOffer = {
        offerId: row.id,
        chainId: chain.id,
        chainName: chain.name,
        chainColor: chain.color,
        chainSortOrder: chain.sortOrder,
        title: row.title,
        totalPrice: row.totalPrice,
        unitPriceMin: row.unitPriceMin,
        unitPriceMax: row.unitPriceMax,
        standardUnit: (row.standardUnit as StandardUnit | null) ?? null,
        minBuyQuantity: row.minBuyQuantity,
        packSizeDisplay: row.packSizeDisplay,
        validFrom: row.validFrom,
        validTo: row.validTo,
        ...toMemberPricingDto(row),
      };

      offerById.set(candidate.offerId, candidate);

      for (const productId of wantedProductIdsByOfferId.get(row.id) ?? []) {
        const list = offersByProductId.get(productId);
        if (list) {
          list.push(candidate);
        } else {
          offersByProductId.set(productId, [candidate]);
        }
      }
    }

    const offerEntries: OptimizerOfferEntry[] = rawOfferEntries.map((entry) => {
      const candidatesByOfferId = new Map<string, OptimizerCandidateOffer>();

      if (entry.productId) {
        const productCandidates = offersByProductId.get(entry.productId) ?? [];
        for (const candidate of productCandidates) {
          candidatesByOfferId.set(candidate.offerId, candidate);
        }
      }

      if (entry.selectedOfferId) {
        const directCandidate = offerById.get(entry.selectedOfferId);
        if (directCandidate) {
          candidatesByOfferId.set(directCandidate.offerId, directCandidate);
        }
      }

      return {
        shoppingListEntryId: entry.id,
        label: entry.label,
        quantity: entry.quantity,
        productId: entry.productId,
        productName: entry.productName,
        categoryId: entry.categoryId,
        categoryName: entry.categoryName,
        selectedOfferId: entry.selectedOfferId,
        selectedChainId: entry.selectedOffer?.chainId ?? null,
        selectedChainName: entry.selectedOffer?.chainName ?? null,
        selectedOfferTotalPrice: entry.selectedOffer?.totalPrice ?? null,
        selectedOfferMinBuyQuantity: entry.selectedOffer?.minBuyQuantity ?? null,
        candidateOffers: [...candidatesByOfferId.values()],
      };
    });

    return optimizeTripPlan({
      eligibleChains,
      maxChains,
      priorityMode,
      includeNonFood,
      offerEntries,
      freeTextEntries,
    });
  }
}
