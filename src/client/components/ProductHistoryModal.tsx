import { useEffect, useState } from "react";
import type { ProductPriceHistoryResponse } from "../../shared/types.js";
import {
  formatDanishPrice,
  formatShortDate,
  formatUnitPrice,
  getChainBadgeStyle,
} from "../format.js";
import { PriceHistoryChart } from "./PriceHistoryChart.js";

export interface ProductHistoryModalProps {
  productId: string;
  productName: string;
  fetcher: typeof fetch;
  onClose: () => void;
}

export function ProductHistoryModal({
  productId,
  productName,
  fetcher,
  onClose,
}: ProductHistoryModalProps) {
  const [history, setHistory] = useState<ProductPriceHistoryResponse | null>(
    null,
  );
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetcher(
          `/api/products/${encodeURIComponent(productId)}/history`,
        );
        if (!res.ok) {
          throw new Error(`Kunne ikke hente prishistorik (${res.status})`);
        }
        const data = (await res.json()) as ProductPriceHistoryResponse;
        if (!cancelled) {
          setHistory(data);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Kunne ikke indlæse prishistorik.",
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [fetcher, productId]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const titleId = "product-history-modal-title";
  const displayName = history?.productName ?? productName;

  const medianText = history?.summary
    ? (formatUnitPrice(
        history.summary.medianUnitPrice,
        history.summary.medianUnitPrice,
        history.summary.standardUnit,
      ) ?? "—")
    : "—";
  const minText = history?.summary
    ? (formatUnitPrice(
        history.summary.minUnitPrice,
        history.summary.minUnitPrice,
        history.summary.standardUnit,
      ) ?? "—")
    : "—";
  const maxText = history?.summary
    ? (formatUnitPrice(
        history.summary.maxUnitPrice,
        history.summary.maxUnitPrice,
        history.summary.standardUnit,
      ) ?? "—")
    : "—";

  return (
    <div
      className="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="history-modal"
      >
        <div className="history-modal-header">
          <div>
            <h2 id={titleId} className="history-modal-title">
              {displayName}
            </h2>
            {history ? (
              <div className="history-modal-meta">
                <span className="category-pill">{history.categoryName}</span>
                {history.brand ? (
                  <span className="history-brand">{history.brand}</span>
                ) : null}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            className="secondary-button"
            onClick={onClose}
          >
            Luk
          </button>
        </div>

        {isLoading ? (
          <div className="history-loading">Henter prishistorik...</div>
        ) : error ? (
          <div role="alert" className="alert-banner">
            {error}
          </div>
        ) : history ? (
          <div className="history-modal-body">
            {!history.summary.hasSufficientHistory ? (
              <div className="history-neutral-notice">
                Neutral prisvurdering: Kun {history.summary.dataPointCount}{" "}
                {history.summary.dataPointCount === 1 ? "måling" : "målinger"}{" "}
                de seneste 12 mdr. — kræver mindst{" "}
                {history.summary.minimumDataPoints} målinger for en fuld
                prisvurdering.
              </div>
            ) : null}

            <div className="history-stats-grid">
              <div className="history-stat-card">
                <span className="history-stat-label">12 mdr. median</span>
                <strong className="history-stat-value">{medianText}</strong>
              </div>
              <div className="history-stat-card is-low">
                <span className="history-stat-label">Laveste (12 mdr.)</span>
                <strong className="history-stat-value">{minText}</strong>
              </div>
              <div className="history-stat-card is-high">
                <span className="history-stat-label">Højeste (12 mdr.)</span>
                <strong className="history-stat-value">{maxText}</strong>
              </div>
            </div>

            <PriceHistoryChart
              points={history.points}
              summary={history.summary}
            />

            {history.points.length > 0 ? (
              <div className="history-points-section">
                <h3 className="history-points-heading">
                  Historiske tilbud ({history.points.length})
                </h3>
                <ul className="history-points-list">
                  {[...history.points].reverse().map((point) => (
                    <li
                      key={point.offerId}
                      className={`history-point-row${!point.withinRolling12Months ? " is-outside-12m" : ""}`}
                    >
                      <span
                        className="chain-badge chain-badge-sm"
                        style={getChainBadgeStyle(point.chainColor)}
                      >
                        {point.chainName}
                      </span>
                      <span className="history-point-date">
                        {formatShortDate(point.validFrom)}
                      </span>
                      <span className="history-point-pack">
                        {point.packSizeDisplay ?? ""}
                      </span>
                      <span className="history-point-total">
                        {formatDanishPrice(point.totalPrice)}
                      </span>
                      <strong className="history-point-unit">
                        {formatUnitPrice(
                          point.unitPriceMin,
                          point.unitPriceMax,
                          point.standardUnit,
                        )}
                      </strong>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
