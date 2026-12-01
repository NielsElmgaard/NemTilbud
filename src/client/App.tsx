import { useCallback, useEffect, useRef, useState } from "react";
import type { OfferDto, SyncStatusResponse } from "../shared/types.js";
import {
  formatDanishPrice,
  formatSyncTimestamp,
  formatValidityWindow,
} from "./format.js";

export interface AppProps {
  fetchImpl?: typeof fetch;
}

const defaultFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, init);

export function App({ fetchImpl }: AppProps) {
  const fetcher = fetchImpl ?? defaultFetch;

  const [offers, setOffers] = useState<OfferDto[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatusResponse | null>(null);
  const [includeNonFood, setIncludeNonFood] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const hasAutoCheckedRef = useRef(false);

  const loadData = useCallback(
    async (withNonFood: boolean): Promise<SyncStatusResponse | null> => {
      const [statusRes, offersRes] = await Promise.all([
        fetcher("/api/sync/status"),
        fetcher(
          `/api/offers?window=current&includeNonFood=${withNonFood ? "true" : "false"}`,
        ),
      ]);

      if (!statusRes.ok) {
        throw new Error(`Kunne ikke hente synkroniseringsstatus (${statusRes.status})`);
      }
      if (!offersRes.ok) {
        throw new Error(`Kunne ikke hente tilbud (${offersRes.status})`);
      }

      const statusData = (await statusRes.json()) as SyncStatusResponse;
      const offersData = (await offersRes.json()) as { offers: OfferDto[] };

      setSyncStatus(statusData);
      setOffers(offersData.offers);
      return statusData;
    },
    [fetcher],
  );

  const triggerSync = useCallback(
    async (trigger: "manual" | "auto", withNonFood: boolean) => {
      setIsSyncing(true);
      setErrorMessage(null);
      try {
        const res = await fetcher("/api/sync", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ trigger }),
        });

        if (!res.ok) {
          throw new Error(`Opdatering af tilbud fejlede (${res.status})`);
        }

        await loadData(withNonFood);
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Der opstod en fejl under opdatering af tilbud.",
        );
      } finally {
        setIsSyncing(false);
      }
    },
    [fetcher, loadData],
  );

  useEffect(() => {
    let cancelled = false;

    async function initialize() {
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const statusData = await loadData(includeNonFood);
        if (
          !cancelled &&
          !hasAutoCheckedRef.current &&
          statusData?.isStale
        ) {
          hasAutoCheckedRef.current = true;
          await triggerSync("auto", includeNonFood);
        } else {
          hasAutoCheckedRef.current = true;
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : "Kunne ikke indlæse tilbud.",
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void initialize();

    return () => {
      cancelled = true;
    };
  }, [includeNonFood, loadData, triggerSync]);

  const handleManualRefresh = () => {
    void triggerSync("manual", includeNonFood);
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1 className="brand-title">NemTilbud</h1>
          <p className="brand-subtitle">
            Samlet oversigt over ugens dagligvaretilbud
          </p>
        </div>

        <div className="header-actions">
          <span className="sync-meta">
            Senest opdateret:{" "}
            <strong>
              {formatSyncTimestamp(syncStatus?.lastSuccessfulSyncAt ?? null)}
            </strong>
          </span>
          <button
            type="button"
            className="refresh-button"
            onClick={handleManualRefresh}
            disabled={isSyncing}
          >
            {isSyncing ? "Opdaterer..." : "Opdater tilbud"}
          </button>
        </div>
      </header>

      {errorMessage ? (
        <div role="alert" className="alert-banner">
          {errorMessage}
        </div>
      ) : null}

      {syncStatus && syncStatus.chains.length > 0 ? (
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
      ) : null}

      <main>
        <div className="toolbar">
          <h2 className="section-heading">
            Aktuelle tilbud ({offers.length})
          </h2>
          <label className="toggle-label">
            <input
              type="checkbox"
              checked={includeNonFood}
              onChange={(event) => setIncludeNonFood(event.target.checked)}
            />
            Vis nonfood-tilbud
          </label>
        </div>

        {isLoading && offers.length === 0 ? (
          <div className="empty-state">Henter aktuelle tilbud...</div>
        ) : offers.length === 0 ? (
          <div className="empty-state">
            Ingen aktuelle tilbud endnu. Klik på &ldquo;Opdater tilbud&rdquo;
            for at hente ugens tilbudsaviser.
          </div>
        ) : (
          <div className="offers-grid">
            {offers.map((offer) => (
              <article key={offer.id} className="offer-card">
                <div className="offer-image-wrap">
                  <div className="offer-badges">
                    <span
                      className="chain-badge"
                      style={{ backgroundColor: offer.chainColor }}
                    >
                      {offer.chainName}
                    </span>
                    {offer.isNonFood ? (
                      <span className="nonfood-badge">Nonfood</span>
                    ) : null}
                  </div>
                  {offer.imageUrl ? (
                    <img
                      className="offer-image"
                      src={offer.imageUrl}
                      alt={offer.title}
                      loading="lazy"
                    />
                  ) : (
                    <span className="offer-image-placeholder">Intet billede</span>
                  )}
                </div>
                <div className="offer-body">
                  <h3 className="offer-title">{offer.title}</h3>
                  {offer.description ? (
                    <p className="offer-description">{offer.description}</p>
                  ) : null}
                  <div className="offer-footer">
                    <span className="offer-price">
                      {formatDanishPrice(offer.totalPrice)}
                    </span>
                    <span className="offer-validity">
                      {formatValidityWindow(offer.validFrom, offer.validTo)}
                    </span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
