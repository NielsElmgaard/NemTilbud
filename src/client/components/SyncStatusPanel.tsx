import type { SyncStatusResponse } from "../../shared/types.js";
import { formatSyncTimestamp } from "../format.js";

export interface SyncStatusPanelProps {
  syncStatus: SyncStatusResponse;
}

export function SyncStatusPanel({ syncStatus }: SyncStatusPanelProps) {
  if (syncStatus.chains.length === 0) {
    return null;
  }

  return (
    <section
      className="sync-panel"
      aria-label="Synkroniseringsstatus pr. kæde"
    >
      <div className="sync-panel-header">
        <h2 className="sync-panel-title">Kædestatus</h2>
      </div>
      <ul className="chain-status-list">
        {syncStatus.chains.map((chain) => (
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
    </section>
  );
}
