import { asc, eq } from "drizzle-orm";
import type {
  AppSettingsDto,
  TripPlanPriorityMode,
  UpdateAppSettingsRequest,
} from "../../shared/types.js";
import type { AppDatabase } from "../db/database.js";
import { appSettings, chains } from "../db/schema.js";
import {
  VALID_TRIP_PLAN_PRIORITY_MODES,
  validateChainIdList,
} from "../db/validation.js";
import type { Clock } from "../ingestion/circular-data-source.js";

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

  async getSettings(): Promise<AppSettingsDto> {
    const allChains = await this.db.db
      .select()
      .from(chains)
      .orderBy(asc(chains.sortOrder))
      .all();

    const row = await this.db.db
      .select()
      .from(appSettings)
      .where(eq(appSettings.id, 1))
      .get();

    if (!row) {
      const nowIso = this.clock().toISOString();
      const defaultChainIds = allChains
        .filter((c) => c.isActiveByDefault)
        .map((c) => c.id);
      await this.db.db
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

    const priorityMode: TripPlanPriorityMode = VALID_TRIP_PLAN_PRIORITY_MODES.has(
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

  async updateSettings(patch: UpdateAppSettingsRequest): Promise<AppSettingsDto> {
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
      throw new SettingsValidationError("Ugyldig forespørgsel");
    }
    const current = await this.getSettings();
    const allChains = await this.db.db
      .select()
      .from(chains)
      .orderBy(asc(chains.sortOrder))
      .all();
    const validChainIds = new Set(allChains.map((c) => c.id));

    let nextChainIds = current.defaultChainIds;
    if (patch.defaultChainIds !== undefined) {
      nextChainIds = validateChainIdList(patch.defaultChainIds, validChainIds, {
        fieldName: "defaultChainIds",
        emptyMessage: "Vælg mindst én aktiv kæde",
        createError: (message) => new SettingsValidationError(message),
      });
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
      if (!VALID_TRIP_PLAN_PRIORITY_MODES.has(patch.tripPlanPriorityMode)) {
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

    await this.db.db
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
