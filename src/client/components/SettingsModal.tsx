import { useState } from "react";
import type {
  AliasRuleDto,
  AliasRuleType,
  ChainDto,
  SyncStatusResponse,
  TripPlanPriorityMode,
} from "../../shared/types.js";
import { formatSyncTimestamp } from "../format.js";
import { SheetModal } from "./SheetModal.js";
import { TRIP_PLAN_PRIORITY_LABELS } from "./TripPlanView.js";

export type SettingsTab = "defaults" | "sync-status" | "alias-rules";

export interface SettingsModalProps {
  activeTab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  chains: readonly ChainDto[];
  defaultChainIds: readonly string[];
  defaultIncludeNonFood: boolean;
  defaultTripPlanPriorityMode: TripPlanPriorityMode;
  defaultTripPlanMaxChains: number;
  isSaving: boolean;
  syncStatus: SyncStatusResponse | null;
  isSyncing: boolean;
  onManualRefresh: () => Promise<void>;
  aliasRules: readonly AliasRuleDto[];
  isLoadingAliasRules: boolean;
  deletingRuleId: number | null;
  onDeleteAliasRule: (ruleId: number) => Promise<void>;
  onSave: (next: {
    defaultChainIds: string[];
    includeNonFood: boolean;
    tripPlanPriorityMode: TripPlanPriorityMode;
    tripPlanMaxChains: number;
  }) => Promise<void>;
  authEnabled?: boolean;
  isLoggingOut?: boolean;
  onLogout?: () => Promise<void>;
  onClose: () => void;
}

function formatRuleTypeLabel(ruleType: AliasRuleType): string {
  switch (ruleType) {
    case "product_merge":
      return "Produktsammensmeltning";
    case "category_reassignment":
      return "Kategoriskift";
    case "offer_product_reassignment":
      return "Tilbudsflytning";
    case "item_type_assignment":
      return "Vareartskift";
  }
}

interface SettingsDraft {
  defaultChainIds: string[];
  includeNonFood: boolean;
  tripPlanPriorityMode: TripPlanPriorityMode;
  tripPlanMaxChains: number;
}

interface SettingsDefaultsTabProps {
  chains: readonly ChainDto[];
  draft: SettingsDraft;
  onDraftChange: (updater: (prev: SettingsDraft) => SettingsDraft) => void;
  isSaving: boolean;
  onSave: (next: SettingsDraft) => Promise<void>;
}

function SettingsDefaultsTab({
  chains,
  draft,
  onDraftChange,
  isSaving,
  onSave,
}: SettingsDefaultsTabProps) {
  const [validationError, setValidationError] = useState<string | null>(null);

  const maxChainChoices = Array.from(
    { length: Math.max(1, chains.length) },
    (_, i) => i + 1,
  );

  const toggleChain = (chainId: string) => {
    setValidationError(null);
    onDraftChange((prev) => ({
      ...prev,
      defaultChainIds: prev.defaultChainIds.includes(chainId)
        ? prev.defaultChainIds.filter((id) => id !== chainId)
        : [...prev.defaultChainIds, chainId],
    }));
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (draft.defaultChainIds.length === 0) {
      setValidationError("Vælg mindst én kæde som standard.");
      return;
    }
    await onSave(draft);
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)}>
      <fieldset className="settings-fieldset">
        <legend className="settings-legend">Standard aktive kæder</legend>
        <p className="settings-hint">
          Disse kæder er valgt som standard, når du åbner NemTilbud. Du kan
          stadig slå kæder til og fra midlertidigt i hovedvisningen.
        </p>
        <div className="settings-chain-list">
          {chains.map((chain) => (
            <label key={chain.id} className="settings-checkbox">
              <input
                type="checkbox"
                checked={draft.defaultChainIds.includes(chain.id)}
                onChange={() => toggleChain(chain.id)}
              />
              <span
                className="chain-dot"
                style={{ backgroundColor: chain.color }}
                aria-hidden="true"
              />
              {chain.name}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="settings-option">
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={draft.includeNonFood}
            onChange={(event) => {
              const checked = event.target.checked;
              onDraftChange((prev) => ({ ...prev, includeNonFood: checked }));
            }}
          />
          Vis nonfood-tilbud som standard
        </label>
      </div>

      <fieldset className="settings-fieldset">
        <legend className="settings-legend">Indkøbsplan</legend>
        <div className="settings-trip-plan-grid">
          <label className="settings-select-field">
            <span className="settings-field-label">
              Prioritet for indkøbsplan
            </span>
            <select
              aria-label="Prioritet for indkøbsplan"
              className="filter-select"
              value={draft.tripPlanPriorityMode}
              onChange={(event) => {
                const mode = event.target.value as TripPlanPriorityMode;
                onDraftChange((prev) => ({
                  ...prev,
                  tripPlanPriorityMode: mode,
                }));
              }}
            >
              {(
                Object.keys(
                  TRIP_PLAN_PRIORITY_LABELS,
                ) as TripPlanPriorityMode[]
              ).map((mode) => (
                <option key={mode} value={mode}>
                  {TRIP_PLAN_PRIORITY_LABELS[mode]}
                </option>
              ))}
            </select>
          </label>

          <label className="settings-select-field">
            <span className="settings-field-label">
              Standard maks. antal kæder
            </span>
            <select
              aria-label="Standard maks. antal kæder"
              className="filter-select"
              value={draft.tripPlanMaxChains}
              onChange={(event) => {
                const maxChains = Number(event.target.value);
                onDraftChange((prev) => ({
                  ...prev,
                  tripPlanMaxChains: maxChains,
                }));
              }}
            >
              {maxChainChoices.map((count) => (
                <option key={count} value={count}>
                  Højst {count} {count === 1 ? "kæde" : "kæder"}
                </option>
              ))}
            </select>
          </label>
        </div>
      </fieldset>

      {validationError ? (
        <div role="alert" className="alert-banner">
          {validationError}
        </div>
      ) : null}

      <div className="settings-actions">
        <button type="submit" className="refresh-button" disabled={isSaving}>
          {isSaving ? "Gemmer..." : "Gem indstillinger"}
        </button>
      </div>
    </form>
  );
}

interface SettingsSyncStatusTabProps {
  syncStatus: SyncStatusResponse | null;
  isSyncing: boolean;
  onManualRefresh: () => Promise<void>;
}

function SettingsSyncStatusTab({
  syncStatus,
  isSyncing,
  onManualRefresh,
}: SettingsSyncStatusTabProps) {
  const syncChains = syncStatus?.chains ?? [];
  const okCount = syncChains.filter((c) => c.lastStatus === "success").length;
  const errorCount = syncChains.filter((c) => c.lastStatus === "error").length;
  const totalOffers = syncChains.reduce((sum, c) => sum + c.offersCount, 0);

  return (
    <div className="settings-sync-tab">
      <div className="settings-sync-summary">
        <div className="settings-sync-meta">
          <div className="sync-meta">
            Senest opdateret:{" "}
            <strong>
              {formatSyncTimestamp(syncStatus?.lastSuccessfulSyncAt ?? null)}
            </strong>
          </div>
          {syncChains.length > 0 ? (
            <div className="settings-sync-pills">
              <span
                className={`status-pill ${errorCount > 0 ? "error" : okCount > 0 ? "success" : "never"}`}
              >
                {errorCount > 0
                  ? `${errorCount} fejl`
                  : `${okCount}/${syncChains.length} OK`}
              </span>
              <span className="sync-panel-meta-inline">
                {totalOffers} tilbud
              </span>
            </div>
          ) : null}
        </div>
        <button
          type="button"
          className="refresh-button"
          onClick={() => void onManualRefresh()}
          disabled={isSyncing}
        >
          {isSyncing ? "Opdaterer..." : "Opdater tilbud nu"}
        </button>
      </div>

      {isSyncing ? (
        <div className="settings-sync-running">
          <span className="sync-spinner" aria-hidden="true" />
          <span>Opdaterer tilbud i baggrunden...</span>
        </div>
      ) : syncStatus?.latestRun?.status === "failed" ? (
        <div className="settings-sync-error">
          Seneste opdatering fejlede
          {syncStatus.latestRun.errorMessage
            ? `: ${syncStatus.latestRun.errorMessage}`
            : "."}
        </div>
      ) : null}

      {syncChains.length === 0 ? (
        <div className="alias-rules-empty">
          Ingen kædestatus tilgængelig endnu.
        </div>
      ) : (
        <ul className="chain-status-list">
          {syncChains.map((chain) => (
            <li
              key={chain.chainId}
              className={`chain-status-item${chain.lastStatus === "error" ? " is-error" : ""}`}
            >
              <div className="chain-status-top">
                <span>
                  <span
                    className="chain-dot"
                    style={{ backgroundColor: chain.chainColor }}
                    aria-hidden="true"
                  />
                  {chain.chainName}
                </span>
                <span className={`status-pill ${chain.lastStatus}`}>
                  {chain.lastStatus === "success"
                    ? "OK"
                    : chain.lastStatus === "error"
                      ? "Fejl"
                      : "Ikke hentet"}
                </span>
              </div>
              <div className="chain-status-meta">
                {chain.lastSyncAt
                  ? `${formatSyncTimestamp(chain.lastSyncAt)} · ${chain.offersCount} tilbud`
                  : "Aldrig opdateret"}
              </div>
              {chain.lastError ? (
                <div className="chain-status-error">{chain.lastError}</div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface SettingsAliasRulesTabProps {
  aliasRules: readonly AliasRuleDto[];
  isLoadingAliasRules: boolean;
  deletingRuleId: number | null;
  onDeleteAliasRule: (ruleId: number) => Promise<void>;
}

function SettingsAliasRulesTab({
  aliasRules,
  isLoadingAliasRules,
  deletingRuleId,
  onDeleteAliasRule,
}: SettingsAliasRulesTabProps) {
  return (
    <div className="settings-alias-rules-tab">
      <p className="settings-hint">
        Dine rettelser gemmes permanent og anvendes automatisk før
        standardmatchning ved alle fremtidige opdateringer af tilbudsaviser.
      </p>

      {isLoadingAliasRules ? (
        <div className="alias-rules-empty">Henter aliasregler...</div>
      ) : aliasRules.length === 0 ? (
        <div className="alias-rules-empty">
          Ingen gemte aliasregler endnu. Åbn et tilbud og vælg
          &quot;Sammensmelt&quot; eller &quot;Ret match&quot; i menuen (⋯) for
          at oprette en regel.
        </div>
      ) : (
        <ul className="alias-rules-list">
          {aliasRules.map((rule) => {
            const targetSummary =
              rule.ruleType === "category_reassignment"
                ? (rule.targetCategoryName ??
                  rule.targetCategoryId ??
                  "Ukendt kategori")
                : rule.targetProductName
                  ? rule.targetCategoryName
                    ? `${rule.targetProductName} (${rule.targetCategoryName})`
                    : rule.targetProductName
                  : (rule.targetProductId ?? "Ukendt produkt");

            return (
              <li key={rule.id} className="alias-rule-item">
                <div className="alias-rule-info">
                  <div className="alias-rule-top">
                    <span className={`rule-type-pill ${rule.ruleType}`}>
                      {formatRuleTypeLabel(rule.ruleType)}
                    </span>
                    <span className="alias-rule-date">
                      Opdateret: {formatSyncTimestamp(rule.updatedAt)}
                    </span>
                  </div>
                  <div className="alias-rule-mapping">
                    <strong className="alias-rule-source">
                      {rule.sourceLabel}
                    </strong>
                    <span className="alias-rule-arrow" aria-hidden="true">
                      →
                    </span>
                    <span className="alias-rule-target">{targetSummary}</span>
                  </div>
                </div>

                <button
                  type="button"
                  className="danger-button"
                  disabled={deletingRuleId === rule.id}
                  onClick={() => void onDeleteAliasRule(rule.id)}
                >
                  {deletingRuleId === rule.id ? "Sletter..." : "Slet"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Unified Settings SheetModal with Standarder, Kædestatus, and lazy Aliasregler tabs. */
export function SettingsModal({
  activeTab,
  onTabChange,
  chains,
  defaultChainIds,
  defaultIncludeNonFood,
  defaultTripPlanPriorityMode,
  defaultTripPlanMaxChains,
  isSaving,
  syncStatus,
  isSyncing,
  onManualRefresh,
  aliasRules,
  isLoadingAliasRules,
  deletingRuleId,
  onDeleteAliasRule,
  onSave,
  authEnabled = false,
  isLoggingOut = false,
  onLogout,
  onClose,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<SettingsDraft>(() => ({
    defaultChainIds: [...defaultChainIds],
    includeNonFood: defaultIncludeNonFood,
    tripPlanPriorityMode: defaultTripPlanPriorityMode,
    tripPlanMaxChains: defaultTripPlanMaxChains,
  }));

  const errorCount = (syncStatus?.chains ?? []).filter(
    (c) => c.lastStatus === "error",
  ).length;

  const logoutFooter =
    authEnabled && onLogout ? (
      <button
        type="button"
        className="settings-logout-button"
        disabled={isLoggingOut}
        onClick={() => void onLogout()}
      >
        {isLoggingOut ? "Logger ud..." : "Log ud"}
      </button>
    ) : undefined;

  return (
    <SheetModal
      title="Indstillinger"
      className="settings-sheet"
      footer={logoutFooter}
      onClose={onClose}
    >
      <div className="sheet-tabs" role="tablist" aria-label="Indstillingsfaner">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "defaults"}
          className={`sheet-tab ${activeTab === "defaults" ? "is-active" : ""}`}
          onClick={() => onTabChange("defaults")}
        >
          Standarder
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "sync-status"}
          className={`sheet-tab ${activeTab === "sync-status" ? "is-active" : ""}`}
          onClick={() => onTabChange("sync-status")}
        >
          <span>Kædestatus</span>
          {errorCount > 0 ? (
            <span className="sheet-tab-dot" aria-hidden="true" />
          ) : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "alias-rules"}
          className={`sheet-tab ${activeTab === "alias-rules" ? "is-active" : ""}`}
          onClick={() => onTabChange("alias-rules")}
        >
          Aliasregler
        </button>
      </div>

      {activeTab === "defaults" ? (
        <SettingsDefaultsTab
          chains={chains}
          draft={draft}
          onDraftChange={setDraft}
          isSaving={isSaving}
          onSave={onSave}
        />
      ) : activeTab === "sync-status" ? (
        <SettingsSyncStatusTab
          syncStatus={syncStatus}
          isSyncing={isSyncing}
          onManualRefresh={onManualRefresh}
        />
      ) : (
        <SettingsAliasRulesTab
          aliasRules={aliasRules}
          isLoadingAliasRules={isLoadingAliasRules}
          deletingRuleId={deletingRuleId}
          onDeleteAliasRule={onDeleteAliasRule}
        />
      )}
    </SheetModal>
  );
}
