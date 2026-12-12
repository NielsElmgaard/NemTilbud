import { and, asc, eq } from "drizzle-orm";
import type {
  ClearShoppingListResponse,
  ClearShoppingListScope,
  CreateShoppingListEntryRequest,
  ShoppingListEntryDto,
  ShoppingListEntryKind,
  ShoppingListEntryOfferDto,
  ShoppingListResponse,
  StandardUnit,
  UpdateShoppingListEntryRequest,
} from "../../shared/types.js";
import type { AppDatabase } from "../db/client.js";
import { hydrateProductsAndCategories } from "../db/hydration.js";
import {
  chains,
  offers,
  shoppingListEntries,
} from "../db/schema.js";
import type { Clock } from "../ingestion/circular-data-source.js";
import type { SettingsService } from "../settings/settings-service.js";
import {
  NextWeekWarningService,
  type WarningTargetOffer,
} from "../warnings/next-week-warning-service.js";

export class ShoppingListValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShoppingListValidationError";
  }
}

export class ShoppingListNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShoppingListNotFoundError";
  }
}

export interface ShoppingListWarningContext {
  activeChainIds?: readonly string[];
  includeNonFood?: boolean;
}

export interface AddOfferEntryInput {
  selectedOfferId: string;
  quantity?: number;
}

export interface AddFreeTextEntryInput {
  label: string;
  quantity?: number;
}

const MAX_LABEL_LENGTH = 200;

function parseQuantity(raw: unknown, defaultValue?: number): number {
  if (raw === undefined) {
    if (defaultValue !== undefined) {
      return defaultValue;
    }
    throw new ShoppingListValidationError("quantity skal være et heltal >= 1");
  }
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1) {
    throw new ShoppingListValidationError("quantity skal være et heltal >= 1");
  }
  return raw;
}

function parseLabel(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ShoppingListValidationError("label skal være en tekststreng");
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new ShoppingListValidationError("label må ikke være tom");
  }
  if (trimmed.length > MAX_LABEL_LENGTH) {
    throw new ShoppingListValidationError(
      `label må højst være ${MAX_LABEL_LENGTH} tegn`,
    );
  }
  return trimmed;
}

export class ShoppingListService {
  private readonly db: AppDatabase;
  private readonly clock: Clock;
  private readonly settingsService: SettingsService;
  private readonly nextWeekWarningService: NextWeekWarningService;

  constructor(options: {
    db: AppDatabase;
    clock: Clock;
    settingsService: SettingsService;
    nextWeekWarningService?: NextWeekWarningService;
  }) {
    this.db = options.db;
    this.clock = options.clock;
    this.settingsService = options.settingsService;
    this.nextWeekWarningService =
      options.nextWeekWarningService ??
      new NextWeekWarningService({ db: options.db, clock: options.clock });
  }

  listEntries(context?: ShoppingListWarningContext): ShoppingListResponse {
    const entries = this.hydrateEntries(undefined, context);

    let uncheckedEntries = 0;
    let checkedEntries = 0;
    let offerEntries = 0;
    let freeTextEntries = 0;
    let warningCount = 0;

    for (const entry of entries) {
      if (entry.checked) {
        checkedEntries += 1;
      } else {
        uncheckedEntries += 1;
      }
      if (entry.kind === "offer") {
        offerEntries += 1;
      } else {
        freeTextEntries += 1;
      }
      if (entry.nextWeekWarning !== null) {
        warningCount += 1;
      }
    }

    return {
      entries,
      summary: {
        totalEntries: entries.length,
        uncheckedEntries,
        checkedEntries,
        offerEntries,
        freeTextEntries,
        warningCount,
      },
    };
  }

  listUncheckedEntries(
    context?: ShoppingListWarningContext,
  ): ShoppingListEntryDto[] {
    return this.listEntries(context).entries.filter((entry) => !entry.checked);
  }

  addOfferEntry(
    input: AddOfferEntryInput,
    context?: ShoppingListWarningContext,
  ): { entry: ShoppingListEntryDto; created: boolean } {
    if (
      typeof input.selectedOfferId !== "string" ||
      input.selectedOfferId.trim().length === 0
    ) {
      throw new ShoppingListValidationError(
        "selectedOfferId skal være angivet",
      );
    }
    const selectedOfferId = input.selectedOfferId.trim();
    const quantity = parseQuantity(input.quantity, 1);

    const offerRow = this.db.db
      .select({
        id: offers.id,
        title: offers.title,
        productId: offers.productId,
        categoryId: offers.categoryId,
      })
      .from(offers)
      .where(eq(offers.id, selectedOfferId))
      .get();

    if (!offerRow) {
      throw new ShoppingListNotFoundError(
        `Tilbud ikke fundet: ${selectedOfferId}`,
      );
    }

    const nowIso = this.clock().toISOString();

    const existing = this.db.db
      .select()
      .from(shoppingListEntries)
      .where(
        and(
          eq(shoppingListEntries.kind, "offer"),
          eq(shoppingListEntries.selectedOfferId, selectedOfferId),
          eq(shoppingListEntries.checked, false),
        ),
      )
      .get();

    if (existing) {
      this.db.db
        .update(shoppingListEntries)
        .set({
          quantity: existing.quantity + quantity,
          productId: offerRow.productId,
          categoryId: offerRow.categoryId,
          updatedAt: nowIso,
        })
        .where(eq(shoppingListEntries.id, existing.id))
        .run();

      const updated = this.hydrateSingleEntry(existing.id, context);
      return { entry: updated, created: false };
    }

    const inserted = this.db.db
      .insert(shoppingListEntries)
      .values({
        kind: "offer",
        label: offerRow.title,
        quantity,
        checked: false,
        selectedOfferId: offerRow.id,
        productId: offerRow.productId,
        categoryId: offerRow.categoryId,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning({ id: shoppingListEntries.id })
      .get();

    const entry = this.hydrateSingleEntry(inserted.id, context);
    return { entry, created: true };
  }

  addFreeTextEntry(
    input: AddFreeTextEntryInput,
    context?: ShoppingListWarningContext,
  ): ShoppingListEntryDto {
    const label = parseLabel(input.label);
    const quantity = parseQuantity(input.quantity, 1);
    const nowIso = this.clock().toISOString();

    const inserted = this.db.db
      .insert(shoppingListEntries)
      .values({
        kind: "free_text",
        label,
        quantity,
        checked: false,
        selectedOfferId: null,
        productId: null,
        categoryId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning({ id: shoppingListEntries.id })
      .get();

    return this.hydrateSingleEntry(inserted.id, context);
  }

  createEntry(
    body: CreateShoppingListEntryRequest,
    context?: ShoppingListWarningContext,
  ): { entry: ShoppingListEntryDto; created: boolean } {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ShoppingListValidationError("Ugyldig forespørgsel");
    }

    if (body.kind === "offer") {
      return this.addOfferEntry(
        {
          selectedOfferId: body.selectedOfferId,
          quantity: body.quantity,
        },
        context,
      );
    }

    if (body.kind === "free_text") {
      const entry = this.addFreeTextEntry(
        {
          label: body.label,
          quantity: body.quantity,
        },
        context,
      );
      return { entry, created: true };
    }

    throw new ShoppingListValidationError(
      "kind skal være 'offer' eller 'free_text'",
    );
  }

  updateEntry(
    id: number,
    patch: UpdateShoppingListEntryRequest,
    context?: ShoppingListWarningContext,
  ): ShoppingListEntryDto {
    const existing = this.db.db
      .select()
      .from(shoppingListEntries)
      .where(eq(shoppingListEntries.id, id))
      .get();

    if (!existing) {
      throw new ShoppingListNotFoundError(
        `Indkøbsliste-post ikke fundet: ${id}`,
      );
    }

    if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
      throw new ShoppingListValidationError("Ugyldig opdatering");
    }

    const nextQuantity =
      patch.quantity !== undefined
        ? parseQuantity(patch.quantity)
        : existing.quantity;

    let nextChecked = existing.checked;
    if (patch.checked !== undefined) {
      if (typeof patch.checked !== "boolean") {
        throw new ShoppingListValidationError("checked skal være en boolean");
      }
      nextChecked = patch.checked;
    }

    const nextLabel =
      patch.label !== undefined ? parseLabel(patch.label) : existing.label;

    const nowIso = this.clock().toISOString();

    this.db.db
      .update(shoppingListEntries)
      .set({
        quantity: nextQuantity,
        checked: nextChecked,
        label: nextLabel,
        updatedAt: nowIso,
      })
      .where(eq(shoppingListEntries.id, id))
      .run();

    return this.hydrateSingleEntry(id, context);
  }

  deleteEntry(id: number): void {
    const result = this.db.db
      .delete(shoppingListEntries)
      .where(eq(shoppingListEntries.id, id))
      .run();

    if (result.changes === 0) {
      throw new ShoppingListNotFoundError(
        `Indkøbsliste-post ikke fundet: ${id}`,
      );
    }
  }

  clearEntries(scope: ClearShoppingListScope): ClearShoppingListResponse {
    if (scope !== "checked" && scope !== "all") {
      throw new ShoppingListValidationError(
        "scope skal være 'checked' eller 'all'",
      );
    }

    const result =
      scope === "checked"
        ? this.db.db
            .delete(shoppingListEntries)
            .where(eq(shoppingListEntries.checked, true))
            .run()
        : this.db.db.delete(shoppingListEntries).run();

    return {
      deletedCount: result.changes,
      scope,
    };
  }

  private resolveWarningContext(
    context?: ShoppingListWarningContext,
  ): { activeChainIds: readonly string[]; includeNonFood: boolean } {
    const needsSettings =
      context?.activeChainIds === undefined ||
      context?.includeNonFood === undefined;
    const settings = needsSettings ? this.settingsService.getSettings() : null;

    return {
      activeChainIds:
        context?.activeChainIds ?? settings?.defaultChainIds ?? [],
      includeNonFood:
        context?.includeNonFood ?? settings?.includeNonFood ?? false,
    };
  }

  private hydrateSingleEntry(
    id: number,
    context?: ShoppingListWarningContext,
  ): ShoppingListEntryDto {
    const hydrated = this.hydrateEntries(id, context);
    const entry = hydrated[0];
    if (!entry) {
      throw new ShoppingListNotFoundError(
        `Indkøbsliste-post ikke fundet: ${id}`,
      );
    }
    return entry;
  }

  private hydrateEntries(
    onlyEntryId?: number,
    context?: ShoppingListWarningContext,
  ): ShoppingListEntryDto[] {
    const now = this.clock();
    const nowIso = now.toISOString();

    const baseQuery = this.db.db
      .select({
        entry: shoppingListEntries,
        offer: {
          id: offers.id,
          productId: offers.productId,
          categoryId: offers.categoryId,
          brand: offers.brand,
          title: offers.title,
          description: offers.description,
          totalPrice: offers.totalPrice,
          currency: offers.currency,
          validFrom: offers.validFrom,
          validTo: offers.validTo,
          isNonFood: offers.isNonFood,
          unitPriceMin: offers.unitPriceMin,
          unitPriceMax: offers.unitPriceMax,
          standardUnit: offers.standardUnit,
          minBuyQuantity: offers.minBuyQuantity,
          packSizeDisplay: offers.packSizeDisplay,
        },
        chain: {
          id: chains.id,
          name: chains.name,
          color: chains.color,
        },
      })
      .from(shoppingListEntries)
      .leftJoin(offers, eq(shoppingListEntries.selectedOfferId, offers.id))
      .leftJoin(chains, eq(offers.chainId, chains.id));

    const rows =
      onlyEntryId !== undefined
        ? baseQuery.where(eq(shoppingListEntries.id, onlyEntryId)).all()
        : baseQuery
            .orderBy(
              asc(shoppingListEntries.checked),
              asc(shoppingListEntries.id),
            )
            .all();

    if (rows.length === 0) {
      return [];
    }

    const productIds = new Set<string>();
    const rawCategoryIds = new Set<string>();
    for (const row of rows) {
      const resolvedProductId = row.offer?.productId ?? row.entry.productId;
      if (resolvedProductId) {
        productIds.add(resolvedProductId);
      }
      const rawCategoryId = row.offer?.categoryId ?? row.entry.categoryId;
      if (rawCategoryId) {
        rawCategoryIds.add(rawCategoryId);
      }
    }

    const { productsById, categoriesById } = hydrateProductsAndCategories(
      this.db,
      productIds,
      rawCategoryIds,
    );

    const warningTargetsByOfferId = new Map<string, WarningTargetOffer>();

    for (const row of rows) {
      if (row.entry.kind !== "offer" || !row.offer) {
        continue;
      }
      const offer = row.offer;
      if (!warningTargetsByOfferId.has(offer.id)) {
        const resolvedProductId = offer.productId ?? row.entry.productId;
        const product = resolvedProductId
          ? productsById.get(resolvedProductId)
          : undefined;
        const resolvedCategoryId =
          offer.categoryId ?? product?.categoryId ?? row.entry.categoryId;

        warningTargetsByOfferId.set(offer.id, {
          id: offer.id,
          productId: resolvedProductId,
          categoryId: resolvedCategoryId,
          unitPriceMin: offer.unitPriceMin,
          standardUnit: (offer.standardUnit as StandardUnit | null) ?? null,
          isUpcoming: offer.validFrom > nowIso,
          isExpired: offer.validTo < nowIso,
        });
      }
    }

    const warningsByOfferId =
      warningTargetsByOfferId.size > 0
        ? (() => {
            const resolved = this.resolveWarningContext(context);
            return this.nextWeekWarningService.computeWarningsForOffers(
              [...warningTargetsByOfferId.values()],
              {
                activeChainIds: resolved.activeChainIds,
                includeNonFood: resolved.includeNonFood,
                now,
              },
            );
          })()
        : new Map();

    return rows.map((row) => {
      const { entry, offer, chain } = row;
      const selectedOffer: ShoppingListEntryOfferDto | null =
        offer && chain
          ? {
              id: offer.id,
              chainId: chain.id,
              chainName: chain.name,
              chainColor: chain.color,
              title: offer.title,
              description: offer.description,
              totalPrice: offer.totalPrice,
              currency: offer.currency,
              validFrom: offer.validFrom,
              validTo: offer.validTo,
              isNonFood: offer.isNonFood,
              isUpcoming: offer.validFrom > nowIso,
              isExpired: offer.validTo < nowIso,
              unitPriceMin: offer.unitPriceMin,
              unitPriceMax: offer.unitPriceMax,
              standardUnit: (offer.standardUnit as StandardUnit | null) ?? null,
              minBuyQuantity: offer.minBuyQuantity,
              packSizeDisplay: offer.packSizeDisplay,
            }
          : null;

      const resolvedProductId = offer?.productId ?? entry.productId;
      const product = resolvedProductId
        ? productsById.get(resolvedProductId)
        : undefined;
      const resolvedCategoryId =
        offer?.categoryId ?? product?.categoryId ?? entry.categoryId;
      const category = resolvedCategoryId
        ? categoriesById.get(resolvedCategoryId)
        : undefined;

      return {
        id: entry.id,
        kind: entry.kind as ShoppingListEntryKind,
        label: entry.label,
        quantity: entry.quantity,
        checked: entry.checked,
        selectedOfferId: entry.selectedOfferId,
        productId: resolvedProductId,
        productName: product?.name ?? null,
        brand: offer?.brand ?? product?.brand ?? null,
        categoryId: resolvedCategoryId,
        categoryName: category?.name ?? null,
        selectedOffer,
        nextWeekWarning: offer ? (warningsByOfferId.get(offer.id) ?? null) : null,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      };
    });
  }
}
