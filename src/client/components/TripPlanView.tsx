import { useEffect, useState } from "react";
import type {
  ChainDto,
  OptimizeTripPlanResponse,
  TripPlanOptionDto,
  TripPlanPriorityMode,
} from "../../shared/types.js";
import {
  formatDanishPrice,
  formatUnitPrice,
  getChainBadgeStyle,
} from "../format.js";
import { useIsDesktopFilters } from "./FilterToolbar.js";
import { MemberRequirementMarker } from "./MemberRequirementMarker.js";
import { SheetModal } from "./SheetModal.js";

export const TRIP_PLAN_PRIORITY_LABELS: Record<TripPlanPriorityMode, string> = {
  max_coverage_then_lowest_total:
    "Flest varer dækket, derefter laveste totalpris",
  lowest_total_then_max_coverage:
    "Laveste totalpris først, derefter flest varer",
  full_coverage_only: "Kræv 100 % dækning (hvis muligt)",
};

const TRIP_PLAN_SHORT_PRIORITY_LABELS: Record<TripPlanPriorityMode, string> = {
  max_coverage_then_lowest_total: "Flest varer",
  lowest_total_then_max_coverage: "Laveste totalpris",
  full_coverage_only: "100 % dækning",
};

export interface TripPlanViewProps {
  chains: readonly ChainDto[];
  eligibleChainIds: readonly string[];
  maxChains: number;
  priorityMode: TripPlanPriorityMode;
  plan: OptimizeTripPlanResponse | null;
  isLoading: boolean;
  isSavingDefaults: boolean;
  isApplyingPlan?: boolean;
  onToggleEligibleChain: (chainId: string) => void;
  onMaxChainsChange: (maxChains: number) => void;
  onPriorityModeChange: (mode: TripPlanPriorityMode) => void;
  onRefreshPlan: () => void;
  onSaveDefaults: () => Promise<void>;
  onApplyPlan?: (option: TripPlanOptionDto) => Promise<void>;
}

function formatSavingsLabel(savings: number): string {
  if (savings > 0.005) {
    return `Spar ${formatDanishPrice(savings)}`;
  }
  if (savings < -0.005) {
    return `+${formatDanishPrice(Math.abs(savings))} ift. valgte`;
  }
  return "Samme pris som valgte";
}

function TripPlanChainGroups({ option }: { option: TripPlanOptionDto }) {
  return (
    <div className="trip-plan-chain-groups">
      {option.chainGroups.map((group) => (
        <section
          key={group.chainId}
          className="trip-plan-chain-card"
          aria-label={`Kædeplan for ${group.chainName}`}
        >
          <header className="trip-plan-chain-header">
            <div className="trip-plan-chain-title">
              <span
                className="chain-badge"
                style={getChainBadgeStyle(group.chainColor)}
              >
                {group.chainName}
              </span>
              <span className="trip-plan-chain-count">
                {group.entryCount} {group.entryCount === 1 ? "vare" : "varer"}
              </span>
            </div>
            <div className="trip-plan-chain-totals">
              <strong className="trip-plan-subtotal">
                {formatDanishPrice(group.subtotal)}
              </strong>
              {group.savingsVsSelected > 0.005 ? (
                <span className="trip-plan-savings-pill is-positive">
                  Spar {formatDanishPrice(group.savingsVsSelected)}
                </span>
              ) : null}
            </div>
          </header>

          <ul className="trip-plan-entries">
            {group.entries.map((entry) => {
              const unitPrice = formatUnitPrice(
                entry.assignedOffer.unitPriceMin,
                entry.assignedOffer.unitPriceMax,
                entry.assignedOffer.standardUnit,
              );
              return (
                <li key={entry.shoppingListEntryId} className="trip-plan-entry">
                  <div className="trip-plan-entry-main">
                    <div className="trip-plan-entry-title-row">
                      <span className="trip-plan-entry-title">
                        {entry.label}
                      </span>
                      <span className="trip-plan-qty-badge">
                        {entry.quantity} stk.
                      </span>
                      {entry.assignedOffer.minBuyQuantity > 1 ? (
                        <span className="multibuy-badge multibuy-badge-sm">
                          Min. {entry.assignedOffer.minBuyQuantity} stk.
                        </span>
                      ) : null}
                      {entry.switchedChain && entry.selectedChainName ? (
                        <span className="trip-plan-switched-badge">
                          Skiftet fra {entry.selectedChainName}
                        </span>
                      ) : null}
                    </div>

                    <div className="trip-plan-entry-meta">
                      {entry.assignedOffer.packSizeDisplay ? (
                        <span>{entry.assignedOffer.packSizeDisplay}</span>
                      ) : null}
                      {unitPrice ? (
                        <span className="unit-price-pill">{unitPrice}</span>
                      ) : null}
                      <MemberRequirementMarker
                        requirement={entry.assignedOffer.memberRequirement}
                      />
                      {entry.assignedOffer.minBuyQuantity > 1 ? (
                        <span className="trip-plan-bundle-detail">
                          {entry.bundleCount}{" "}
                          {entry.bundleCount === 1 ? "tilbudspakke" : "tilbudspakker"}{" "}
                          ({entry.effectiveUnits} stk. ved kassen)
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="trip-plan-entry-cost">
                    <strong className="trip-plan-line-price">
                      {formatDanishPrice(entry.checkoutTotal)}
                    </strong>
                    {entry.savingsVsSelected > 0.005 ? (
                      <span className="trip-plan-entry-savings is-positive">
                        −{formatDanishPrice(entry.savingsVsSelected)}
                      </span>
                    ) : entry.savingsVsSelected < -0.005 ? (
                      <span className="trip-plan-entry-savings is-negative">
                        +{formatDanishPrice(Math.abs(entry.savingsVsSelected))}
                      </span>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

interface TripPlanConfigFieldsProps {
  chains: readonly ChainDto[];
  eligibleChainIds: readonly string[];
  maxChains: number;
  maxChainChoices: readonly number[];
  priorityMode: TripPlanPriorityMode;
  variant: "inline" | "sheet";
  onToggleEligibleChain: (chainId: string) => void;
  onMaxChainsChange: (maxChains: number) => void;
  onPriorityModeChange: (mode: TripPlanPriorityMode) => void;
}

function TripPlanConfigFields({
  chains,
  eligibleChainIds,
  maxChains,
  maxChainChoices,
  priorityMode,
  variant,
  onToggleEligibleChain,
  onMaxChainsChange,
  onPriorityModeChange,
}: TripPlanConfigFieldsProps) {
  const isSheet = variant === "sheet";
  return (
    <div className={isSheet ? "trip-plan-sheet-fields" : "trip-plan-controls"}>
      <div className="trip-plan-control-row">
        <label className="trip-plan-field">
          <span className="trip-plan-field-label">Maks. antal kæder (N)</span>
          <select
            aria-label="Maks. antal kæder (N)"
            className="filter-select"
            value={maxChains}
            onChange={(event) => onMaxChainsChange(Number(event.target.value))}
          >
            {maxChainChoices.map((count) => (
              <option key={count} value={count}>
                Højst {count} {count === 1 ? "kæde" : "kæder"}
              </option>
            ))}
          </select>
        </label>

        <label className="trip-plan-field trip-plan-field-wide">
          <span className="trip-plan-field-label">Optimeringsprioritet</span>
          <select
            aria-label="Optimeringsprioritet"
            className="filter-select"
            value={priorityMode}
            onChange={(event) =>
              onPriorityModeChange(event.target.value as TripPlanPriorityMode)
            }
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
      </div>

      <div className="trip-plan-chains-picker">
        <span className="trip-plan-field-label">
          Mulige kæder ({eligibleChainIds.length} af {chains.length})
        </span>
        <div
          className={`chain-chips${isSheet ? " trip-plan-sheet-chains" : ""}`}
          role="group"
          aria-label="Vælg mulige kæder til indkøbsplan"
        >
          {chains.map((chain) => {
            const isSelected = eligibleChainIds.includes(chain.id);
            const isLastSelected = isSelected && eligibleChainIds.length === 1;
            return (
              <button
                key={chain.id}
                type="button"
                className={`chain-chip ${isSelected ? "is-active" : ""}`}
                aria-pressed={isSelected}
                disabled={isLastSelected}
                onClick={() => onToggleEligibleChain(chain.id)}
              >
                <span
                  className="chain-dot"
                  style={{ backgroundColor: chain.color }}
                  aria-hidden="true"
                />
                {chain.name}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function TripPlanView({
  chains,
  eligibleChainIds,
  maxChains,
  priorityMode,
  plan,
  isLoading,
  isSavingDefaults,
  isApplyingPlan = false,
  onToggleEligibleChain,
  onMaxChainsChange,
  onPriorityModeChange,
  onRefreshPlan,
  onSaveDefaults,
  onApplyPlan,
}: TripPlanViewProps) {
  const [selectedAlternativeIndex, setSelectedAlternativeIndex] = useState<
    number | null
  >(null);
  const [isCustomizeOpen, setIsCustomizeOpen] = useState(false);
  const isDesktop = useIsDesktopFilters();

  useEffect(() => {
    setSelectedAlternativeIndex(null);
  }, [plan]);

  useEffect(() => {
    if (isDesktop && isCustomizeOpen) {
      setIsCustomizeOpen(false);
    }
  }, [isDesktop, isCustomizeOpen]);

  const maxChainChoices = Array.from(
    { length: Math.max(1, chains.length) },
    (_, i) => i + 1,
  );

  const displayedOption: TripPlanOptionDto | null =
    selectedAlternativeIndex !== null && plan?.alternatives[selectedAlternativeIndex]
      ? plan.alternatives[selectedAlternativeIndex] ?? null
      : plan?.recommendedPlan ?? null;

  const hasChangesToApply = displayedOption
    ? displayedOption.chainGroups.some((group) =>
        group.entries.some(
          (entry) => entry.assignedOffer.offerId !== entry.selectedOfferId,
        ),
      )
    : false;

  const displayedUncovered =
    displayedOption?.uncoveredEntries ?? plan?.uncoveredEntries ?? [];

  const priorityLabel =
    TRIP_PLAN_SHORT_PRIORITY_LABELS[priorityMode] ??
    TRIP_PLAN_PRIORITY_LABELS[priorityMode] ??
    priorityMode;
  const summaryText = `Højst ${maxChains} ${maxChains === 1 ? "kæde" : "kæder"} · ${priorityLabel} · ${eligibleChainIds.length} ${eligibleChainIds.length === 1 ? "kæde" : "kæder"}`;

  const actionButtons = (
    <>
      <button
        type="button"
        className="secondary-button trip-plan-action-button"
        onClick={() => void onSaveDefaults()}
        disabled={isSavingDefaults}
      >
        {isSavingDefaults ? "Gemmer..." : "Gem som standard"}
      </button>
      <button
        type="button"
        className="refresh-button trip-plan-action-button"
        onClick={onRefreshPlan}
        disabled={isLoading || eligibleChainIds.length === 0}
      >
        {isLoading ? "Beregner..." : "Genberegn"}
      </button>
    </>
  );

  return (
    <section className="trip-plan-view" aria-labelledby="trip-plan-heading">
      {isDesktop ? (
        <>
          <div className="trip-plan-header">
            <div>
              <h2 id="trip-plan-heading" className="section-heading">
                Indkøbsplan
              </h2>
              <p className="trip-plan-subtitle">
                Find den optimale kombination af højst {maxChains}{" "}
                {maxChains === 1 ? "kæde" : "kæder"} til din indkøbsliste
              </p>
            </div>
            <div className="trip-plan-header-actions">{actionButtons}</div>
          </div>

          <TripPlanConfigFields
            chains={chains}
            eligibleChainIds={eligibleChainIds}
            maxChains={maxChains}
            maxChainChoices={maxChainChoices}
            priorityMode={priorityMode}
            variant="inline"
            onToggleEligibleChain={onToggleEligibleChain}
            onMaxChainsChange={onMaxChainsChange}
            onPriorityModeChange={onPriorityModeChange}
          />
        </>
      ) : (
        <div className="trip-plan-mobile-bar">
          <div className="trip-plan-mobile-summary-copy">
            <h2 id="trip-plan-heading" className="trip-plan-mobile-heading">
              Indkøbsplan
            </h2>
            <p className="trip-plan-mobile-summary">{summaryText}</p>
          </div>
          <button
            type="button"
            className="filter-trigger-button trip-plan-customize-button"
            aria-haspopup="dialog"
            aria-expanded={isCustomizeOpen}
            onClick={() => setIsCustomizeOpen(true)}
          >
            Tilpas
          </button>
        </div>
      )}

      {!isDesktop && isCustomizeOpen ? (
        <SheetModal
          title="Tilpas indkøbsplan"
          className="trip-plan-customize-sheet"
          footer={
            <button
              type="button"
              className="filter-sheet-apply-button"
              onClick={() => setIsCustomizeOpen(false)}
            >
              Vis indkøbsplan
            </button>
          }
          onClose={() => setIsCustomizeOpen(false)}
        >
          <div className="trip-plan-sheet-body">
            <TripPlanConfigFields
              chains={chains}
              eligibleChainIds={eligibleChainIds}
              maxChains={maxChains}
              maxChainChoices={maxChainChoices}
              priorityMode={priorityMode}
              variant="sheet"
              onToggleEligibleChain={onToggleEligibleChain}
              onMaxChainsChange={onMaxChainsChange}
              onPriorityModeChange={onPriorityModeChange}
            />
            <div className="trip-plan-sheet-actions">{actionButtons}</div>
          </div>
        </SheetModal>
      ) : null}

      {isLoading && !plan ? (
        <div className="empty-state">Beregner optimal indkøbsplan...</div>
      ) : !plan || plan.status === "empty" ? (
        <div className="empty-state">
          Ingen åbne tilbudsvarer på indkøbslisten endnu. Tilføj tilbud fra
          tilbudsoversigten for at beregne en indkøbsplan.
        </div>
      ) : (
        <div className="trip-plan-results">
          {plan.status === "full_coverage_infeasible" ? (
            <div className="trip-plan-notice is-warning" role="status">
              <strong>
                100 % dækning er ikke mulig med højst {plan.effectiveMaxChains}{" "}
                {plan.effectiveMaxChains === 1 ? "kæde" : "kæder"}.
              </strong>{" "}
              {plan.minChainsForFullCoverage !== null
                ? `Fuldt dækket indkøbsplan kræver mindst ${plan.minChainsForFullCoverage} kæder. `
                : "En eller flere varer mangler et aktuelt tilbud i de valgte kæder. "}
              Viser bedste alternativ nedenfor.
            </div>
          ) : null}

          {plan.status === "no_matching_offers" ? (
            <div className="trip-plan-notice is-warning" role="status">
              Ingen af dine åbne tilbudsvarer har et aktuelt tilbud i de valgte
              kæder.
            </div>
          ) : null}

          {displayedOption ? (
            <>
              <div className="trip-plan-summary-grid">
                <div className="trip-plan-stat-card is-primary">
                  <span className="trip-plan-stat-label">
                    {selectedAlternativeIndex !== null
                      ? `Alternativ #${selectedAlternativeIndex + 1} · Totalpris`
                      : "Anbefalet totalpris"}
                  </span>
                  <strong className="trip-plan-stat-value">
                    {formatDanishPrice(displayedOption.grandTotal)}
                  </strong>
                  <span className="trip-plan-stat-meta">
                    {displayedOption.chains.map((c) => c.chainName).join(" + ")}
                  </span>
                </div>

                <div className="trip-plan-stat-card">
                  <span className="trip-plan-stat-label">Dækning</span>
                  <strong className="trip-plan-stat-value">
                    {displayedOption.coveredEntryCount} af{" "}
                    {displayedOption.totalOfferEntryCount} varer
                  </strong>
                  <span className="trip-plan-stat-meta">
                    {displayedOption.chains.length}{" "}
                    {displayedOption.chains.length === 1 ? "kæde" : "kæder"} ·{" "}
                    {plan.evaluatedSubsetCount} kombinationer vurderet
                  </span>
                </div>

                <div className="trip-plan-stat-card">
                  <span className="trip-plan-stat-label">
                    Besparelse ift. valgte tilbud
                  </span>
                  <strong
                    className={`trip-plan-stat-value ${
                      displayedOption.savingsVsSelected > 0.005
                        ? "is-positive"
                        : ""
                    }`}
                  >
                    {formatSavingsLabel(displayedOption.savingsVsSelected)}
                  </strong>
                  <span className="trip-plan-stat-meta">
                    Valgte tilbud:{" "}
                    {formatDanishPrice(displayedOption.selectedBaselineTotal)}
                  </span>
                </div>
              </div>

              {displayedOption.chainGroups.length > 0 ? (
                <div className="trip-plan-apply-bar">
                  <button
                    type="button"
                    className="refresh-button trip-plan-apply-button"
                    disabled={!hasChangesToApply || isApplyingPlan || !onApplyPlan}
                    onClick={() => {
                      if (displayedOption && onApplyPlan) {
                        void onApplyPlan(displayedOption);
                      }
                    }}
                  >
                    {!hasChangesToApply
                      ? "Allerede på indkøbslisten"
                      : isApplyingPlan
                        ? "Anvender..."
                        : "Brug denne plan"}
                  </button>
                </div>
              ) : null}

              {selectedAlternativeIndex !== null ? (
                <div className="trip-plan-alt-banner" role="status">
                  <span>
                    Viser alternativ #{selectedAlternativeIndex + 1}:{" "}
                    <strong>
                      {displayedOption.chains
                        .map((c) => c.chainName)
                        .join(" + ")}
                    </strong>
                  </span>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setSelectedAlternativeIndex(null)}
                  >
                    Tilbage til anbefalet
                  </button>
                </div>
              ) : null}

              <TripPlanChainGroups option={displayedOption} />
            </>
          ) : null}

          {plan.alternatives.length > 0 ? (
            <section
              className="trip-plan-section"
              aria-label="Alternative kædekombinationer"
            >
              <h3 className="trip-plan-section-heading">
                Alternative kædekombinationer ({plan.alternatives.length})
              </h3>
              <ul className="trip-plan-alternatives">
                {plan.alternatives.map((alt, index) => {
                  const isActive = selectedAlternativeIndex === index;
                  return (
                    <li
                      key={alt.chainIds.join(",")}
                      className={`trip-plan-alt-item ${isActive ? "is-selected" : ""}`}
                    >
                      <div className="trip-plan-alt-main">
                        <div className="trip-plan-alt-chains">
                          {alt.chains.map((chain) => (
                            <span
                              key={chain.chainId}
                              className="chain-badge chain-badge-sm"
                              style={getChainBadgeStyle(chain.chainColor)}
                            >
                              {chain.chainName}
                            </span>
                          ))}
                        </div>
                        <div className="trip-plan-alt-meta">
                          <span>
                            {alt.coveredEntryCount} af{" "}
                            {alt.totalOfferEntryCount} varer dækket
                          </span>
                          <span>·</span>
                          <span>{formatSavingsLabel(alt.savingsVsSelected)}</span>
                        </div>
                      </div>

                      <div className="trip-plan-alt-actions">
                        <strong className="trip-plan-alt-total">
                          {formatDanishPrice(alt.grandTotal)}
                        </strong>
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() =>
                            setSelectedAlternativeIndex(isActive ? null : index)
                          }
                        >
                          {isActive ? "Valgt" : "Vis plan"}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {displayedUncovered.length > 0 ? (
            <section
              className="trip-plan-section"
              aria-label="Ikke dækkede tilbudsvarer"
            >
              <h3 className="trip-plan-section-heading">
                Ikke dækkede tilbudsvarer ({displayedUncovered.length})
              </h3>
              <ul className="trip-plan-extra-list">
                {displayedUncovered.map((entry) => (
                  <li
                    key={entry.shoppingListEntryId}
                    className="trip-plan-extra-item is-uncovered"
                  >
                    <div>
                      <div className="trip-plan-entry-title-row">
                        <span className="trip-plan-entry-title">
                          {entry.label}
                        </span>
                        <span className="trip-plan-qty-badge">
                          {entry.quantity} stk.
                        </span>
                      </div>
                      <div className="trip-plan-entry-meta">
                        {entry.reason === "not_in_selected_chains"
                          ? "Ikke på tilbud i denne kædekombination"
                          : "Intet aktuelt tilbud i de valgte kæder"}
                        {entry.selectedChainName &&
                        entry.selectedOfferCheckoutTotal !== null
                          ? ` · Oprindeligt valgt hos ${entry.selectedChainName} (${formatDanishPrice(entry.selectedOfferCheckoutTotal)})`
                          : ""}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}

      {plan && plan.freeTextEntries.length > 0 ? (
        <section className="trip-plan-section" aria-label="Fritekstvarer">
          <h3 className="trip-plan-section-heading">
            Fritekstvarer ({plan.freeTextEntries.length})
          </h3>
          <p className="trip-plan-section-hint">
            Købes til normalpris og indgår ikke i tilbudsoptimeringen.
          </p>
          <ul className="trip-plan-extra-list">
            {plan.freeTextEntries.map((entry) => (
              <li
                key={entry.shoppingListEntryId}
                className="trip-plan-extra-item"
              >
                <div className="trip-plan-entry-title-row">
                  <span className="freetext-badge">Fritekst</span>
                  <span className="trip-plan-entry-title">{entry.label}</span>
                  <span className="trip-plan-qty-badge">
                    {entry.quantity} stk.
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );
}
