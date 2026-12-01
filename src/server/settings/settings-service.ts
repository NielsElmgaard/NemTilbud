import { asc, eq } from "drizzle-orm";
import type {
  AppSettingsDto,
  TripPlanPriorityMode,
  UpdateAppSettingsRequest,
} from "../../shared/types.js";
import type { AppDatabase } from "../db/client.js";
import { appSettings, chains } from "../db/schema.js";
import type { Clock } from "../ingestion/circular-data-source.js";

const VALID_PRIORITY_MODES = new Set<TripPlanPriorityMode>([
  "max_coverage_then_lowest_total",
  "lowest_total_then_max_coverage",
  "full_coverage_only",
]);

export class SettingsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingsValidationError";
  }
}

export class SettingsService {
  private readonly db: AppDatabase;
  private readonly clock: Clock;

  constructor(options: { db: AppDatabase; clock: Clock }) {
    this.db = options.db;
    this.clock = options.clock;
  }

  getSettings(): AppSettingsDto {
    const allChains = this.db.db
      .select()
      .from(chains)
      .orderBy(asc(chains.sortOrder))
      .all();

    const row = this.db.db
      .select()
      .from(appSettings)
      .where(eq(appSettings.id, 1))
      .get();

    if (!row) {
      const nowIso = this.clock().toISOString();
      const defaultChainIds = allChains
        .filter((c) => c.isActiveByDefault)
        .map((c) => c.id);
      this.db.db
        .insert(appSettings)
        .values({
          id: 1,
          defaultChainIdsJson: JSON.stringify(defaultChainIds),
          includeNonFood: false,
          tripPlanPriorityMode: "max_coverage_then_lowest_total",
          tripPlanMaxChains: 2,
          updatedAt: nowIso,
        })
        .onConflictDoNothing()
        .run();

      return {
        defaultChainIds,
        includeNonFood: false,
        tripPlanPriorityMode: "max_coverage_then_lowest_total",
        tripPlanMaxChains: 2,
        updatedAt: nowIso,
      };
    }

    const validChainIds = new Set(allChains.map((c) => c.id));
    let parsedChainIds: string[] = [];
    try {
      const raw = JSON.parse(row.defaultChainIdsJson) as unknown;
      if (Array.isArray(raw)) {
        parsedChainIds = raw.filter(
          (id): id is string => typeof id === "string" && validChainIds.has(id),
        );
      }
    } catch {
      parsedChainIds = allChains.map((c) => c.id);
    }

    const priorityMode: TripPlanPriorityMode = VALID_PRIORITY_MODES.has(
      row.tripPlanPriorityMode as TripPlanPriorityMode,
    )
      ? (row.tripPlanPriorityMode as TripPlanPriorityMode)
      : "max_coverage_then_lowest_total";

    return {
      defaultChainIds: parsedChainIds,
      includeNonFood: row.includeNonFood,
      tripPlanPriorityMode: priorityMode,
      tripPlanMaxChains: row.tripPlanMaxChains,
      updatedAt: row.updatedAt,
    };
  }

  updateSettings(patch: UpdateAppSettingsRequest): AppSettingsDto {
    const current = this.getSettings();
    const allChains = this.db.db
      .select()
      .from(chains)
      .orderBy(asc(chains.sortOrder))
      .all();
    const validChainIds = new Set(allChains.map((c) => c.id));

    let nextChainIds = current.defaultChainIds;
    if (patch.defaultChainIds !== undefined) {
      if (!Array.isArray(patch.defaultChainIds)) {
        throw new SettingsValidationError("defaultChainIds skal være en liste");
      }
      const deduped: string[] = [];
      for (const id of patch.defaultChainIds) {
        if (typeof id !== "string" || !validChainIds.has(id)) {
          throw new SettingsValidationError(`Ukendt kæde-id: ${String(id)}`);
        }
        if (!deduped.includes(id)) {
          deduped.push(id);
        }
      }
      if (deduped.length === 0) {
        throw new SettingsValidationError("Vælg mindst én aktiv kæde");
      }
      nextChainIds = deduped;
    }

    let nextIncludeNonFood = current.includeNonFood;
    if (patch.includeNonFood !== undefined) {
      if (typeof patch.includeNonFood !== "boolean") {
        throw new SettingsValidationError("includeNonFood skal være boolean");
      }
      nextIncludeNonFood = patch.includeNonFood;
    }

    let nextPriorityMode = current.tripPlanPriorityMode;
    if (patch.tripPlanPriorityMode !== undefined) {
      if (!VALID_PRIORITY_MODES.has(patch.tripPlanPriorityMode)) {
        throw new SettingsValidationError(
          `Ugyldig tripPlanPriorityMode: ${String(patch.tripPlanPriorityMode)}`,
        );
      }
      nextPriorityMode = patch.tripPlanPriorityMode;
    }

    let nextMaxChains = current.tripPlanMaxChains;
    if (patch.tripPlanMaxChains !== undefined) {
      if (
        typeof patch.tripPlanMaxChains !== "number" ||
        !Number.isInteger(patch.tripPlanMaxChains) ||
        patch.tripPlanMaxChains < 1 ||
        patch.tripPlanMaxChains > Math.max(1, allChains.length)
      ) {
        throw new SettingsValidationError(
          "tripPlanMaxChains skal være et gyldigt heltal",
        );
      }
      nextMaxChains = patch.tripPlanMaxChains;
    }

    const updatedAt = this.clock().toISOString();

    this.db.db
      .insert(appSettings)
      .values({
        id: 1,
        defaultChainIdsJson: JSON.stringify(nextChainIds),
        includeNonFood: nextIncludeNonFood,
        tripPlanPriorityMode: nextPriorityMode,
        tripPlanMaxChains: nextMaxChains,
        updatedAt,
      })
      .onConflictDoUpdate({
        target: appSettings.id,
        set: {
          defaultChainIdsJson: JSON.stringify(nextChainIds),
          includeNonFood: nextIncludeNonFood,
          tripPlanPriorityMode: nextPriorityMode,
          tripPlanMaxChains: nextMaxChains,
          updatedAt,
        },
      })
      .run();

    return {
      defaultChainIds: nextChainIds,
      includeNonFood: nextIncludeNonFood,
      tripPlanPriorityMode: nextPriorityMode,
      tripPlanMaxChains: nextMaxChains,
      updatedAt,
    };
  }
}
