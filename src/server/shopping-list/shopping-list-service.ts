import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type {
  ApplyTripPlanRequest,
  ApplyTripPlanResponse,
  ClearShoppingListResponse,
  ClearShoppingListScope,
  CreateShoppingListEntryRequest,
  RestoreShoppingListSnapshotRequest,
  ShoppingListEntryDto,
  ShoppingListEntryKind,
  ShoppingListEntryOfferDto,
  ShoppingListEntrySnapshot,
  ShoppingListResponse,
  ShoppingListUndoSnapshot,
  StandardUnit,
  UpdateShoppingListEntryRequest,
} from "../../shared/types.js";
import { productUnitPrice } from "../../shared/product-unit-price.js";
import {
  type AppDatabase,
  batchInChunks,
  getAffectedRows,
  queryInChunks,
} from "../db/database.js";
import { hydrateProductsAndCategories } from "../db/hydration.js";
import {
  linkedProductIdsColumn,
  linkedProductsColumn,
  parseLinkedProductIds,
  parseLinkedProducts,
  soleLinkedProduct,
} from "../db/offer-product-links.js";
import {
  chains,
  offers,
  shoppingListEntries,
} from "../db/schema.js";
import type { Clock } from "../ingestion/circular-data-source.js";
import {
  memberPricingSelection,
  toMemberPricingDto,
} from "../offers/member-pricing-dto.js";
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
  /**
   * The Product the entry is for, when added from one Product's section of an
   * Alternative Offer (ADR-0010). Must be one the Offer links to.
   */
  productId?: string | null;
}

/**
 * The Product a new Offer entry links to: the Offer's one Product, or for an
 * Alternative Offer the requested alternative's Product, or none when added
 * from the Offer card (ADR-0010).
 */
function resolveEntryProductId(
  linkedProductIds: readonly string[],
  requestedProductId: unknown,
): string | null {
  const sole = soleLinkedProduct(linkedProductIds);
  if (requestedProductId === undefined || requestedProductId === null) {
    return sole ?? null;
  }
  if (
    typeof requestedProductId !== "string" ||
    !linkedProductIds.includes(requestedProductId)
  ) {
    throw new ShoppingListValidationError(
      "productId skal være et af tilbuddets produkter",
    );
  }
  return requestedProductId;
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

function snapshotToRowValues(snap: ShoppingListEntrySnapshot) {
  return {
    kind: snap.kind,
    label: snap.label,
    quantity: snap.quantity,
    checked: snap.checked,
    selectedOfferId: snap.selectedOfferId,
    productId: snap.productId,
    categoryId: snap.categoryId,
    createdAt: snap.createdAt,
    updatedAt: snap.updatedAt,
  };
}

function toEntrySnapshot(
  row: typeof shoppingListEntries.$inferSelect,
): ShoppingListEntrySnapshot {
  return {
    id: row.id,
    ...snapshotToRowValues({
      id: row.id,
      kind: row.kind as ShoppingListEntryKind,
      label: row.label,
      quantity: row.quantity,
      checked: row.checked,
      selectedOfferId: row.selectedOfferId,
      productId: row.productId,
      categoryId: row.categoryId,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }),
  };
}

function parseEntrySnapshot(raw: unknown): ShoppingListEntrySnapshot {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ShoppingListValidationError("Ugyldigt snapshot-element");
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== "number" || !Number.isInteger(obj.id) || obj.id < 1) {
    throw new ShoppingListValidationError("Snapshot id skal være et heltal >= 1");
  }
  if (obj.kind !== "offer" && obj.kind !== "free_text") {
    throw new ShoppingListValidationError(
      "Snapshot kind skal være 'offer' eller 'free_text'",
    );
  }
  const label = parseLabel(obj.label);
  const quantity = parseQuantity(obj.quantity);
  if (typeof obj.checked !== "boolean") {
    throw new ShoppingListValidationError("Snapshot checked skal være en boolean");
  }
  const parseNullableString = (val: unknown, field: string): string | null => {
    if (val === null || val === undefined) {
      return null;
    }
    if (typeof val !== "string") {
      throw new ShoppingListValidationError(
        `Snapshot ${field} skal være en tekststreng eller null`,
      );
    }
    return val;
  };
  if (typeof obj.createdAt !== "string" || typeof obj.updatedAt !== "string") {
    throw new ShoppingListValidationError(
      "Snapshot tidsstempler skal være tekststrenge",
    );
  }
  return {
    id: obj.id,
    kind: obj.kind,
    label,
    quantity,
    checked: obj.checked,
    selectedOfferId: parseNullableString(obj.selectedOfferId, "selectedOfferId"),
    productId: parseNullableString(obj.productId, "productId"),
    categoryId: parseNullableString(obj.categoryId, "categoryId"),
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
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

  async listEntries(
    context?: ShoppingListWarningContext,
  ): Promise<ShoppingListResponse> {
    const entries = await this.hydrateEntries(undefined, context);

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

  async listUncheckedEntries(
    context?: ShoppingListWarningContext,
  ): Promise<ShoppingListEntryDto[]> {
    const { entries } = await this.listEntries(context);
    return entries.filter((entry) => !entry.checked);
  }

  async addOfferEntry(
    input: AddOfferEntryInput,
    context?: ShoppingListWarningContext,
  ): Promise<{ entry: ShoppingListEntryDto; created: boolean }> {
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

    const offerRow = await this.db.db
      .select({
        id: offers.id,
        title: offers.title,
        linkedProductIdsJson: linkedProductIdsColumn,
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

    const linkedProductIds = parseLinkedProductIds(
      offerRow.linkedProductIdsJson,
    );
    const productId = resolveEntryProductId(linkedProductIds, input.productId);
    const nowIso = this.clock().toISOString();

    const existing = await this.db.db
      .select()
      .from(shoppingListEntries)
      .where(
        and(
          eq(shoppingListEntries.kind, "offer"),
          eq(shoppingListEntries.selectedOfferId, selectedOfferId),
          productId === null
            ? isNull(shoppingListEntries.productId)
            : eq(shoppingListEntries.productId, productId),
          eq(shoppingListEntries.checked, false),
        ),
      )
      .get();

    if (existing) {
      await this.db.db
        .update(shoppingListEntries)
        .set({
          quantity: existing.quantity + quantity,
          productId,
          categoryId: offerRow.categoryId,
          updatedAt: nowIso,
        })
        .where(eq(shoppingListEntries.id, existing.id))
        .run();

      const updated = await this.hydrateSingleEntry(existing.id, context);
      return { entry: updated, created: false };
    }

    const inserted = await this.db.db
      .insert(shoppingListEntries)
      .values({
        kind: "offer",
        label: offerRow.title,
        quantity,
        checked: false,
        selectedOfferId: offerRow.id,
        productId,
        categoryId: offerRow.categoryId,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning({ id: shoppingListEntries.id })
      .get();

    if (!inserted) {
      throw new Error("Kunne ikke oprette indkøbsliste-post.");
    }

    const entry = await this.hydrateSingleEntry(inserted.id, context);
    return { entry, created: true };
  }

  async addFreeTextEntry(
    input: AddFreeTextEntryInput,
    context?: ShoppingListWarningContext,
  ): Promise<ShoppingListEntryDto> {
    const label = parseLabel(input.label);
    const quantity = parseQuantity(input.quantity, 1);
    const nowIso = this.clock().toISOString();

    const inserted = await this.db.db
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

    if (!inserted) {
      throw new Error("Kunne ikke oprette indkøbsliste-post.");
    }

    return this.hydrateSingleEntry(inserted.id, context);
  }

  async createEntry(
    body: CreateShoppingListEntryRequest,
    context?: ShoppingListWarningContext,
  ): Promise<{ entry: ShoppingListEntryDto; created: boolean }> {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ShoppingListValidationError("Ugyldig forespørgsel");
    }

    if (body.kind === "offer") {
      return this.addOfferEntry(
        {
          selectedOfferId: body.selectedOfferId,
          quantity: body.quantity,
          productId: body.productId,
        },
        context,
      );
    }

    if (body.kind === "free_text") {
      const entry = await this.addFreeTextEntry(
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

  async updateEntry(
    id: number,
    patch: UpdateShoppingListEntryRequest,
    context?: ShoppingListWarningContext,
  ): Promise<ShoppingListEntryDto> {
    const existing = await this.db.db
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

    const nowIso = this.clock().toISOString();

    if (patch.selectedOfferId !== undefined) {
      if (
        typeof patch.selectedOfferId !== "string" ||
        patch.selectedOfferId.trim().length === 0
      ) {
        throw new ShoppingListValidationError(
          "selectedOfferId skal være angivet",
        );
      }
      const selectedOfferId = patch.selectedOfferId.trim();

      const offerRow = await this.db.db
        .select({
          id: offers.id,
          title: offers.title,
          linkedProductIdsJson: linkedProductIdsColumn,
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

      const linkedProductIds = parseLinkedProductIds(
        offerRow.linkedProductIdsJson,
      );
      const nextProductId = resolveEntryProductId(
        linkedProductIds,
        patch.productId,
      );

      if (!nextChecked) {
        const duplicate = await this.db.db
          .select()
          .from(shoppingListEntries)
          .where(
            and(
              ne(shoppingListEntries.id, id),
              eq(shoppingListEntries.kind, "offer"),
              eq(shoppingListEntries.selectedOfferId, offerRow.id),
              nextProductId === null
                ? isNull(shoppingListEntries.productId)
                : eq(shoppingListEntries.productId, nextProductId),
              eq(shoppingListEntries.checked, false),
            ),
          )
          .get();

        if (duplicate) {
          await batchInChunks(this.db.db, [
            this.db.db
              .update(shoppingListEntries)
              .set({
                label: offerRow.title,
                quantity: duplicate.quantity + nextQuantity,
                categoryId: offerRow.categoryId,
                updatedAt: nowIso,
              })
              .where(eq(shoppingListEntries.id, duplicate.id)),
            this.db.db
              .delete(shoppingListEntries)
              .where(eq(shoppingListEntries.id, id)),
          ]);

          return this.hydrateSingleEntry(duplicate.id, context);
        }
      }

      await this.db.db
        .update(shoppingListEntries)
        .set({
          kind: "offer",
          label: offerRow.title,
          quantity: nextQuantity,
          checked: nextChecked,
          selectedOfferId: offerRow.id,
          productId: nextProductId,
          categoryId: offerRow.categoryId,
          updatedAt: nowIso,
        })
        .where(eq(shoppingListEntries.id, id))
        .run();

      return this.hydrateSingleEntry(id, context);
    }

    if (patch.productId !== undefined) {
      throw new ShoppingListValidationError(
        "selectedOfferId skal være angivet når productId opdateres",
      );
    }

    const nextLabel =
      patch.label !== undefined ? parseLabel(patch.label) : existing.label;

    await this.db.db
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

  async deleteEntry(id: number): Promise<void> {
    const result = await this.db.db
      .delete(shoppingListEntries)
      .where(eq(shoppingListEntries.id, id))
      .run();

    if (getAffectedRows(result) === 0) {
      throw new ShoppingListNotFoundError(
        `Indkøbsliste-post ikke fundet: ${id}`,
      );
    }
  }

  async clearEntries(
    scope: ClearShoppingListScope,
  ): Promise<ClearShoppingListResponse> {
    if (scope !== "checked" && scope !== "all") {
      throw new ShoppingListValidationError(
        "scope skal være 'checked' eller 'all'",
      );
    }

    const result =
      scope === "checked"
        ? await this.db.db
            .delete(shoppingListEntries)
            .where(eq(shoppingListEntries.checked, true))
            .run()
        : await this.db.db.delete(shoppingListEntries).run();

    return {
      deletedCount: getAffectedRows(result),
      scope,
    };
  }

  async applyTripPlan(
    body: ApplyTripPlanRequest,
    context?: ShoppingListWarningContext,
  ): Promise<ApplyTripPlanResponse> {
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      !Array.isArray(body.assignments)
    ) {
      throw new ShoppingListValidationError(
        "assignments skal være en liste af { shoppingListEntryId, offerId }",
      );
    }

    const parsedAssignments: Array<{
      shoppingListEntryId: number;
      offerId: string;
    }> = [];
    for (const item of body.assignments) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new ShoppingListValidationError("Ugyldig tildeling i assignments");
      }
      const { shoppingListEntryId, offerId } = item as {
        shoppingListEntryId: unknown;
        offerId: unknown;
      };
      if (
        typeof shoppingListEntryId !== "number" ||
        !Number.isInteger(shoppingListEntryId) ||
        shoppingListEntryId < 1
      ) {
        throw new ShoppingListValidationError(
          "shoppingListEntryId skal være et heltal >= 1",
        );
      }
      if (typeof offerId !== "string" || offerId.trim().length === 0) {
        throw new ShoppingListValidationError(
          "offerId skal være en ikke-tom tekststreng",
        );
      }
      parsedAssignments.push({
        shoppingListEntryId,
        offerId: offerId.trim(),
      });
    }

    // Deduplicate assignments by shoppingListEntryId (last entry wins).
    const deduplicatedByEntryId = new Map<number, string>();
    for (const assignment of parsedAssignments) {
      deduplicatedByEntryId.set(
        assignment.shoppingListEntryId,
        assignment.offerId,
      );
    }
    const effectiveAssignments = [...deduplicatedByEntryId.entries()].map(
      ([shoppingListEntryId, offerId]) => ({ shoppingListEntryId, offerId }),
    );

    const nowIso = this.clock().toISOString();
    const allRows = await this.db.db
      .select()
      .from(shoppingListEntries)
      .orderBy(asc(shoppingListEntries.id))
      .all();

    const uniqueOfferIds = [
      ...new Set(effectiveAssignments.map((a) => a.offerId)),
    ];
    const offerRows = await queryInChunks(uniqueOfferIds, (chunk) =>
      this.db.db
        .select({
          id: offers.id,
          title: offers.title,
          validFrom: offers.validFrom,
          validTo: offers.validTo,
        })
        .from(offers)
        .where(inArray(offers.id, chunk))
        .all(),
    );
    const offersById = new Map(offerRows.map((o) => [o.id, o]));

    const originalById = new Map(allRows.map((row) => [row.id, row]));
    const stateById = new Map(allRows.map((row) => [row.id, { ...row }]));
    const changedIds = new Set<number>();
    let updatedCount = 0;
    let skippedCount = 0;

    for (const assignment of effectiveAssignments) {
      const entry = stateById.get(assignment.shoppingListEntryId);
      if (!entry || entry.checked || entry.kind !== "offer") {
        skippedCount += 1;
        continue;
      }

      const offer = offersById.get(assignment.offerId);
      if (!offer || offer.validFrom > nowIso || offer.validTo < nowIso) {
        skippedCount += 1;
        continue;
      }

      if (entry.selectedOfferId === offer.id) {
        continue;
      }

      // Preserve quantity (no multibuy inflation) and productId/categoryId
      // (preserves category-fallback productId = null for Alternative Offers).
      entry.selectedOfferId = offer.id;
      entry.label = offer.title;
      entry.updatedAt = nowIso;
      if (!changedIds.has(entry.id)) {
        changedIds.add(entry.id);
        updatedCount += 1;
      }
    }

    // Merge unchecked offer entries that now share identical (selectedOfferId, productId)
    // whenever at least one entry in the group was touched by this apply.
    const groupsByKey = new Map<string, Array<typeof allRows[number]>>();
    for (const row of allRows) {
      const current = stateById.get(row.id);
      if (
        !current ||
        current.checked ||
        current.kind !== "offer" ||
        current.selectedOfferId === null
      ) {
        continue;
      }
      const key = JSON.stringify([current.selectedOfferId, current.productId]);
      const group = groupsByKey.get(key);
      if (group) {
        group.push(current);
      } else {
        groupsByKey.set(key, [current]);
      }
    }

    const deletedIds = new Set<number>();
    const modifiedIds = new Set<number>(changedIds);
    let mergedCount = 0;

    for (const group of groupsByKey.values()) {
      if (group.length < 2) {
        continue;
      }
      if (!group.some((item) => changedIds.has(item.id))) {
        continue;
      }
      const survivor = group[0]!;
      for (const duplicate of group.slice(1)) {
        survivor.quantity += duplicate.quantity;
        survivor.updatedAt = nowIso;
        deletedIds.add(duplicate.id);
        mergedCount += 1;
      }
      modifiedIds.add(survivor.id);
    }

    const statements: BatchItem<"sqlite">[] = [];
    const updatedSnapshots: ShoppingListEntrySnapshot[] = [];
    const deletedSnapshots: ShoppingListEntrySnapshot[] = [];

    for (const row of allRows) {
      if (deletedIds.has(row.id)) {
        deletedSnapshots.push(toEntrySnapshot(originalById.get(row.id)!));
        statements.push(
          this.db.db
            .delete(shoppingListEntries)
            .where(eq(shoppingListEntries.id, row.id)),
        );
      } else if (modifiedIds.has(row.id)) {
        const next = stateById.get(row.id)!;
        updatedSnapshots.push(toEntrySnapshot(originalById.get(row.id)!));
        statements.push(
          this.db.db
            .update(shoppingListEntries)
            .set({
              selectedOfferId: next.selectedOfferId,
              label: next.label,
              quantity: next.quantity,
              updatedAt: next.updatedAt,
            })
            .where(eq(shoppingListEntries.id, row.id)),
        );
      }
    }

    if (statements.length > 0) {
      await batchInChunks(this.db.db, statements);
    }

    const list = await this.listEntries(context);
    return {
      ...list,
      updatedCount,
      mergedCount,
      skippedCount,
      undoSnapshot: {
        updatedEntries: updatedSnapshots,
        deletedEntries: deletedSnapshots,
      },
    };
  }

  async restoreSnapshot(
    body: RestoreShoppingListSnapshotRequest,
    context?: ShoppingListWarningContext,
  ): Promise<ShoppingListResponse> {
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      !body.undoSnapshot ||
      typeof body.undoSnapshot !== "object" ||
      Array.isArray(body.undoSnapshot)
    ) {
      throw new ShoppingListValidationError("undoSnapshot skal være angivet");
    }

    const rawSnapshot = body.undoSnapshot as Partial<ShoppingListUndoSnapshot>;
    if (
      !Array.isArray(rawSnapshot.updatedEntries) ||
      !Array.isArray(rawSnapshot.deletedEntries)
    ) {
      throw new ShoppingListValidationError(
        "undoSnapshot skal indeholde updatedEntries og deletedEntries lister",
      );
    }

    const updatedEntries = rawSnapshot.updatedEntries.map(parseEntrySnapshot);
    const deletedEntries = rawSnapshot.deletedEntries.map(parseEntrySnapshot);

    const statements: BatchItem<"sqlite">[] = [];
    for (const snap of updatedEntries) {
      const values = snapshotToRowValues(snap);
      statements.push(
        this.db.db
          .update(shoppingListEntries)
          .set(values)
          .where(eq(shoppingListEntries.id, snap.id)),
      );
    }
    for (const snap of deletedEntries) {
      const values = snapshotToRowValues(snap);
      statements.push(
        this.db.db
          .insert(shoppingListEntries)
          .values({ id: snap.id, ...values })
          .onConflictDoUpdate({
            target: shoppingListEntries.id,
            set: values,
          }),
      );
    }

    if (statements.length > 0) {
      await batchInChunks(this.db.db, statements);
    }

    return this.listEntries(context);
  }

  private async resolveWarningContext(
    context?: ShoppingListWarningContext,
  ): Promise<{ activeChainIds: readonly string[]; includeNonFood: boolean }> {
    const needsSettings =
      context?.activeChainIds === undefined ||
      context?.includeNonFood === undefined;
    const settings = needsSettings
      ? await this.settingsService.getSettings()
      : null;

    return {
      activeChainIds:
        context?.activeChainIds ?? settings?.defaultChainIds ?? [],
      includeNonFood:
        context?.includeNonFood ?? settings?.includeNonFood ?? false,
    };
  }

  private async hydrateSingleEntry(
    id: number,
    context?: ShoppingListWarningContext,
  ): Promise<ShoppingListEntryDto> {
    const hydrated = await this.hydrateEntries(id, context);
    const entry = hydrated[0];
    if (!entry) {
      throw new ShoppingListNotFoundError(
        `Indkøbsliste-post ikke fundet: ${id}`,
      );
    }
    return entry;
  }

  private async hydrateEntries(
    onlyEntryId?: number,
    context?: ShoppingListWarningContext,
  ): Promise<ShoppingListEntryDto[]> {
    const now = this.clock();
    const nowIso = now.toISOString();

    const baseQuery = this.db.db
      .select({
        entry: shoppingListEntries,
        offer: {
          id: offers.id,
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
          ...memberPricingSelection,
        },
        offerProductsJson: linkedProductsColumn,
        chain: {
          id: chains.id,
          name: chains.name,
          color: chains.color,
        },
      })
      .from(shoppingListEntries)
      .leftJoin(offers, eq(shoppingListEntries.selectedOfferId, offers.id))
      .leftJoin(chains, eq(offers.chainId, chains.id));

    const queriedRows =
      onlyEntryId !== undefined
        ? await baseQuery.where(eq(shoppingListEntries.id, onlyEntryId)).all()
        : await baseQuery
            .orderBy(
              asc(shoppingListEntries.checked),
              asc(shoppingListEntries.id),
            )
            .all();

    if (queriedRows.length === 0) {
      return [];
    }

    // An entry keeps its own Product/Category link (including productId = null
    // for category-fallback Alternative Offers preserved across Trip Plan apply).
    const rows = queriedRows.map(({ offerProductsJson, ...row }) => ({
      ...row,
      offerProducts: parseLinkedProducts(offerProductsJson),
    }));
    const entryProductId = (row: (typeof rows)[number]): string | null =>
      row.entry.productId;

    const productIds = new Set<string>();
    const rawCategoryIds = new Set<string>();
    for (const row of rows) {
      const resolvedProductId = entryProductId(row);
      if (resolvedProductId) {
        productIds.add(resolvedProductId);
      }
      const rawCategoryId =
        resolvedProductId === null
          ? (row.entry.categoryId ?? row.offer?.categoryId)
          : (row.offer?.categoryId ?? row.entry.categoryId);
      if (rawCategoryId) {
        rawCategoryIds.add(rawCategoryId);
      }
    }

    const { productsById, categoriesById } = await hydrateProductsAndCategories(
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
        const resolvedProductId = entryProductId(row);
        const product = resolvedProductId
          ? productsById.get(resolvedProductId)
          : undefined;
        const resolvedCategoryId =
          resolvedProductId === null
            ? (row.entry.categoryId ?? offer.categoryId ?? product?.categoryId ?? null)
            : (offer.categoryId ?? product?.categoryId ?? row.entry.categoryId ?? null);

        warningTargetsByOfferId.set(offer.id, {
          id: offer.id,
          products:
            row.offerProducts.length > 0
              ? row.offerProducts.map((link) => ({
                  id: link.id,
                  unitPriceMin: productUnitPrice(offer, link).unitPriceMin,
                }))
              : resolvedProductId
                ? [{ id: resolvedProductId, unitPriceMin: offer.unitPriceMin }]
                : [],
          categoryId: resolvedCategoryId,
          unitPriceMin: offer.unitPriceMin,
          standardUnit: (offer.standardUnit as StandardUnit | null) ?? null,
          isUpcoming: offer.validFrom > nowIso,
          isExpired: offer.validTo < nowIso,
        });
      }
    }

    let warningsByOfferId: Map<string, Awaited<ReturnType<NextWeekWarningService["computeWarningForOffer"]>>>;
    if (warningTargetsByOfferId.size > 0) {
      const resolved = await this.resolveWarningContext(context);
      warningsByOfferId =
        await this.nextWeekWarningService.computeWarningsForOffers(
          [...warningTargetsByOfferId.values()],
          {
            activeChainIds: resolved.activeChainIds,
            includeNonFood: resolved.includeNonFood,
            now,
          },
        );
    } else {
      warningsByOfferId = new Map();
    }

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
              ...toMemberPricingDto(offer),
            }
          : null;

      const resolvedProductId = entryProductId(row);
      const product = resolvedProductId
        ? productsById.get(resolvedProductId)
        : undefined;
      const resolvedCategoryId =
        resolvedProductId === null
          ? (entry.categoryId ?? offer?.categoryId ?? product?.categoryId ?? null)
          : (offer?.categoryId ?? product?.categoryId ?? entry.categoryId ?? null);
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
