import { useEffect, useState } from "react";
import type { SyncStatusResponse } from "../../shared/types.js";
import { formatSyncTimestamp } from "../format.js";

export interface SyncStatusPanelProps {
  syncStatus: SyncStatusResponse;
}

export function SyncStatusPanel({ syncStatus }: SyncStatusPanelProps) {
  const hasError = syncStatus.chains.some(
    (chain) => chain.lastStatus === "error",
  );
  const [isExpanded, setIsExpanded] = useState<boolean>(hasError);

  useEffect(() => {
    if (hasError) {
      setIsExpanded(true);
    }
  }, [hasError]);

  if (syncStatus.chains.length === 0) {
    return null;
  }

  const okCount = syncStatus.chains.filter(
    (chain) => chain.lastStatus === "success",
  ).length;
  const errorCount = syncStatus.chains.filter(
    (chain) => chain.lastStatus === "error",
  ).length;
  const totalOffers = syncStatus.chains.reduce(
    (sum, chain) => sum + chain.offersCount,
    0,
  );

  return (
    <section
      className={`sync-panel${isExpanded ? " is-expanded" : " is-collapsed"}`}
      aria-label="Synkroniseringsstatus pr. kæde"
    >
      <div className="sync-panel-header">
        <div className="sync-panel-summary">
          <h2 className="sync-panel-title">Kædestatus</h2>
          <span
            className={`status-pill ${errorCount > 0 ? "error" : okCount > 0 ? "success" : "never"}`}
          >
            {errorCount > 0
              ? `${errorCount} fejl`
              : `${okCount}/${syncStatus.chains.length} OK`}
          </span>
          {!isExpanded ? (
            <span className="sync-panel-dots" aria-hidden="true">
              {syncStatus.chains.map((chain) => (
                <span
                  key={chain.chainId}
                  className="chain-dot"
                  style={{ backgroundColor: chain.chainColor }}
                  title={chain.chainName}
                />
              ))}
            </span>
          ) : null}
          <span className="sync-panel-meta-inline">
            {totalOffers} tilbud
          </span>
        </div>
        <button
          type="button"
          className="sync-panel-toggle"
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((prev) => !prev)}
        >
          {isExpanded ? "Skjul detaljer ▲" : "Vis detaljer ▼"}
        </button>
      </div>
      {isExpanded ? (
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
      ) : null}
    </section>
  );
}
