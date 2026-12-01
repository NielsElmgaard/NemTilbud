import { useState } from "react";
import type { ChainDto } from "../../shared/types.js";

export interface SettingsModalProps {
  chains: readonly ChainDto[];
  defaultChainIds: readonly string[];
  defaultIncludeNonFood: boolean;
  isSaving: boolean;
  onSave: (next: {
    defaultChainIds: string[];
    includeNonFood: boolean;
  }) => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({
  chains,
  defaultChainIds,
  defaultIncludeNonFood,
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
  const [validationError, setValidationError] = useState<string | null>(null);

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
