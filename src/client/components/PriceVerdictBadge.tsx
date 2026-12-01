import type { PriceVerdictDto } from "../../shared/types.js";
import { formatSignedPercent, formatUnitPrice } from "../format.js";

export interface PriceVerdictBadgeProps {
  verdict: PriceVerdictDto | null | undefined;
  compact?: boolean;
}

const STATUS_LABELS: Record<PriceVerdictDto["status"], string> = {
  great: "Skarpt tilbud",
  good: "Godt tilbud",
  average: "Normal pris",
  high: "Over median",
  insufficient_history: "For få prisdata",
};

export function PriceVerdictBadge({
  verdict,
  compact = false,
}: PriceVerdictBadgeProps) {
  if (!verdict) {
    return null;
  }

  if (verdict.status === "insufficient_history") {
    const title = `Kun ${verdict.dataPointCount} af ${verdict.minimumDataPoints} historiske målinger de seneste 12 mdr.`;
    return (
      <div
        className={`price-verdict-badge is-neutral${compact ? " is-compact" : ""}`}
        title={title}
      >
        <span className="price-verdict-label">
          {STATUS_LABELS.insufficient_history}
        </span>
        {!compact ? (
          <span className="price-verdict-detail">
            ({verdict.dataPointCount}/{verdict.minimumDataPoints} mdr.-data)
          </span>
        ) : null}
      </div>
    );
  }

  const percentText =
    verdict.deltaPercent !== null
      ? formatSignedPercent(verdict.deltaPercent)
      : "";
  const medianFormatted = formatUnitPrice(
    verdict.medianUnitPrice,
    verdict.medianUnitPrice,
    verdict.standardUnit,
  );
  const title = medianFormatted
    ? `12 mdr. median: ${medianFormatted} (${verdict.dataPointCount} målinger)`
    : undefined;

  return (
    <div
      className={`price-verdict-badge is-${verdict.status}${compact ? " is-compact" : ""}`}
      title={title}
    >
      <span className="price-verdict-label">
        {STATUS_LABELS[verdict.status]}
      </span>
      <span className="price-verdict-delta">{percentText} vs. median</span>
    </div>
  );
}
