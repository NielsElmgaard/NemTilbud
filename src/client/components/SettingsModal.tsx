import { useState } from "react";
import type { ChainDto, TripPlanPriorityMode } from "../../shared/types.js";
import { TRIP_PLAN_PRIORITY_LABELS } from "./TripPlanView.js";

export interface SettingsModalProps {
  chains: readonly ChainDto[];
  defaultChainIds: readonly string[];
  defaultIncludeNonFood: boolean;
  defaultTripPlanPriorityMode: TripPlanPriorityMode;
  defaultTripPlanMaxChains: number;
  isSaving: boolean;
  onSave: (next: {
    defaultChainIds: string[];
    includeNonFood: boolean;
    tripPlanPriorityMode: TripPlanPriorityMode;
    tripPlanMaxChains: number;
  }) => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({
  chains,
  defaultChainIds,
  defaultIncludeNonFood,
  defaultTripPlanPriorityMode,
  defaultTripPlanMaxChains,
  isSaving,
  onSave,
  onClose,
}: SettingsModalProps) {
  const [draftChainIds, setDraftChainIds] = useState<string[]>([
    ...defaultChainIds,
  ]);
  const [draftIncludeNonFood, setDraftIncludeNonFood] = useState<boolean>(
    defaultIncludeNonFood,
  );
  const [draftPriorityMode, setDraftPriorityMode] =
    useState<TripPlanPriorityMode>(defaultTripPlanPriorityMode);
  const [draftMaxChains, setDraftMaxChains] = useState<number>(
    defaultTripPlanMaxChains,
  );
  const [validationError, setValidationError] = useState<string | null>(null);

  const maxChainChoices = Array.from(
    { length: Math.max(1, chains.length) },
    (_, i) => i + 1,
  );

  const toggleChain = (chainId: string) => {
    setValidationError(null);
    setDraftChainIds((prev) =>
      prev.includes(chainId)
        ? prev.filter((id) => id !== chainId)
        : [...prev, chainId],
    );
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (draftChainIds.length === 0) {
      setValidationError("Vælg mindst én kæde som standard.");
      return;
    }
    await onSave({
      defaultChainIds: draftChainIds,
      includeNonFood: draftIncludeNonFood,
      tripPlanPriorityMode: draftPriorityMode,
      tripPlanMaxChains: draftMaxChains,
    });
  };

  return (
    <section
      className="settings-panel"
      role="dialog"
      aria-label="Indstillinger"
    >
      <div className="settings-panel-header">
        <h2 className="settings-panel-title">Standardindstillinger</h2>
        <button
          type="button"
          className="secondary-button"
          onClick={onClose}
        >
          Luk
        </button>
      </div>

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
                  checked={draftChainIds.includes(chain.id)}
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
              checked={draftIncludeNonFood}
              onChange={(event) =>
                setDraftIncludeNonFood(event.target.checked)
              }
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
                value={draftPriorityMode}
                onChange={(event) =>
                  setDraftPriorityMode(
                    event.target.value as TripPlanPriorityMode,
                  )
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

            <label className="settings-select-field">
              <span className="settings-field-label">
                Standard maks. antal kæder
              </span>
              <select
                aria-label="Standard maks. antal kæder"
                className="filter-select"
                value={draftMaxChains}
                onChange={(event) =>
                  setDraftMaxChains(Number(event.target.value))
                }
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
          <button
            type="submit"
            className="refresh-button"
            disabled={isSaving}
          >
            {isSaving ? "Gemmer..." : "Gem indstillinger"}
          </button>
        </div>
      </form>
    </section>
  );
}
