import { memo } from "react";
import type { ChainDto } from "../../shared/types.js";

export interface ChainFilterBarProps {
  chains: readonly ChainDto[];
  activeChainIds: readonly string[];
  defaultChainIds: readonly string[];
  onToggleChain: (chainId: string) => void;
  onResetToDefaults: () => void;
}

function sameChainSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const setA = new Set(a);
  return b.every((id) => setA.has(id));
}

export const ChainFilterBar = memo(function ChainFilterBar({
  chains,
  activeChainIds,
  defaultChainIds,
  onToggleChain,
  onResetToDefaults,
}: ChainFilterBarProps) {
  if (chains.length === 0) {
    return null;
  }

  const activeSet = new Set(activeChainIds);
  const differsFromDefault =
    defaultChainIds.length > 0 && !sameChainSet(activeChainIds, defaultChainIds);

  return (
    <div className="chain-filter-bar" role="group" aria-label="Vælg aktive kæder">
      <span className="chain-filter-label">Kæder:</span>
      <div className="chain-chips">
        {chains.map((chain) => {
          const isActive = activeSet.has(chain.id);
          return (
            <button
              key={chain.id}
              type="button"
              className={`chain-chip${isActive ? " is-active" : ""}`}
              aria-pressed={isActive}
              onClick={() => onToggleChain(chain.id)}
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
      {differsFromDefault ? (
        <button
          type="button"
          className="link-button"
          onClick={onResetToDefaults}
        >
          Nulstil til standard
        </button>
      ) : null}
    </div>
  );
});
