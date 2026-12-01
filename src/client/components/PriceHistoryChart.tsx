import { useMemo, useState } from "react";
import type {
  ProductPriceHistoryPointDto,
  ProductPriceHistorySummaryDto,
} from "../../shared/types.js";
import {
  formatDanishPrice,
  formatShortDate,
  formatUnitPrice,
  formatValidityWindow,
} from "../format.js";

export interface PriceHistoryChartProps {
  points: readonly ProductPriceHistoryPointDto[];
  summary: ProductPriceHistorySummaryDto;
}

const CHART_WIDTH = 640;
const CHART_HEIGHT = 240;
const PAD_LEFT = 64;
const PAD_RIGHT = 24;
const PAD_TOP = 24;
const PAD_BOTTOM = 40;
const PLOT_WIDTH = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_HEIGHT = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

export function PriceHistoryChart({
  points,
  summary,
}: PriceHistoryChartProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const chartPoints = useMemo(() => {
    const unit = summary.standardUnit;
    if (!unit) {
      return points;
    }
    const matching = points.filter((p) => p.standardUnit === unit);
    return matching.length > 0 ? matching : points;
  }, [points, summary.standardUnit]);

  const layout = useMemo(() => {
    if (chartPoints.length === 0) {
      return null;
    }

    const timestamps = chartPoints.map((p) => Date.parse(p.validFrom));
    const minTs = Math.min(...timestamps);
    const maxTs = Math.max(...timestamps);
    const tsSpan = maxTs - minTs;

    const prices = chartPoints.map((p) => p.unitPrice);
    if (summary.medianUnitPrice !== null) {
      prices.push(summary.medianUnitPrice);
    }
    const rawMinPrice = Math.min(...prices);
    const rawMaxPrice = Math.max(...prices);
    const priceSpread = rawMaxPrice - rawMinPrice;
    const pad = priceSpread > 0 ? priceSpread * 0.15 : Math.max(rawMaxPrice * 0.15, 1);
    const yMin = Math.max(0, rawMinPrice - pad);
    const yMax = rawMaxPrice + pad;
    const ySpan = Math.max(yMax - yMin, 0.01);

    const xFor = (ts: number, index: number): number => {
      if (chartPoints.length === 1) {
        return PAD_LEFT + PLOT_WIDTH / 2;
      }
      if (tsSpan <= 0) {
        return PAD_LEFT + (index / (chartPoints.length - 1)) * PLOT_WIDTH;
      }
      return PAD_LEFT + ((ts - minTs) / tsSpan) * PLOT_WIDTH;
    };

    const yFor = (price: number): number => {
      return PAD_TOP + (1 - (price - yMin) / ySpan) * PLOT_HEIGHT;
    };

    const plotted = chartPoints.map((point, index) => {
      const ts = timestamps[index] ?? minTs;
      return {
        point,
        x: xFor(ts, index),
        y: yFor(point.unitPrice),
      };
    });

    const yTicks = [0, 0.5, 1].map((ratio) => {
      const value = yMin + ratio * ySpan;
      return {
        value,
        y: yFor(value),
      };
    });

    const xTickIndices =
      chartPoints.length === 1
        ? [0]
        : chartPoints.length === 2
          ? [0, 1]
          : [0, Math.floor((chartPoints.length - 1) / 2), chartPoints.length - 1];

    const xTicks = Array.from(new Set(xTickIndices)).map((idx) => {
      const item = plotted[idx]!;
      return {
        x: item.x,
        label: formatShortDate(item.point.validFrom),
      };
    });

    const medianY =
      summary.medianUnitPrice !== null ? yFor(summary.medianUnitPrice) : null;

    return {
      plotted,
      yTicks,
      xTicks,
      medianY,
    };
  }, [chartPoints, summary.medianUnitPrice]);

  if (!layout || chartPoints.length === 0) {
    return (
      <div className="history-empty-chart">
        Ingen gyldige enhedspriser registreret for dette produkt endnu.
      </div>
    );
  }

  const effectiveActiveIndex =
    activeIndex !== null && activeIndex < layout.plotted.length
      ? activeIndex
      : layout.plotted.length - 1;
  const activeItem = layout.plotted[effectiveActiveIndex] ?? null;
  const unitSuffix = summary.standardUnit ? `kr/${summary.standardUnit}` : "";

  const polylinePoints = layout.plotted
    .map((item) => `${item.x.toFixed(1)},${item.y.toFixed(1)}`)
    .join(" ");

  return (
    <div className="price-history-chart-wrap">
      <svg
        className="price-history-svg"
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        role="img"
        aria-label={`Prishistorik graf i ${unitSuffix || "enhedspris"} over tid`}
      >
        {/* Horizontal gridlines and Y axis labels */}
        {layout.yTicks.map((tick, idx) => (
          <g key={idx}>
            <line
              x1={PAD_LEFT}
              x2={CHART_WIDTH - PAD_RIGHT}
              y1={tick.y}
              y2={tick.y}
              className="chart-grid-line"
            />
            <text
              x={PAD_LEFT - 8}
              y={tick.y + 4}
              textAnchor="end"
              className="chart-axis-label"
            >
              {tick.value.toLocaleString("da-DK", {
                minimumFractionDigits: 0,
                maximumFractionDigits: 1,
              })}
            </text>
          </g>
        ))}

        {/* Y axis unit label */}
        {unitSuffix ? (
          <text x={PAD_LEFT - 8} y={13} textAnchor="end" className="chart-unit-label">
            {unitSuffix}
          </text>
        ) : null}

        {/* Rolling 12-month median dashed reference line */}
        {layout.medianY !== null && summary.medianUnitPrice !== null ? (
          <g>
            <line
              x1={PAD_LEFT}
              x2={CHART_WIDTH - PAD_RIGHT}
              y1={layout.medianY}
              y2={layout.medianY}
              className="chart-median-line"
            />
            <text
              x={CHART_WIDTH - PAD_RIGHT}
              y={Math.max(PAD_TOP - 4, layout.medianY - 5)}
              textAnchor="end"
              className="chart-median-label"
            >
              Median:{" "}
              {formatUnitPrice(
                summary.medianUnitPrice,
                summary.medianUnitPrice,
                summary.standardUnit,
              )}
            </text>
          </g>
        ) : null}

        {/* X axis date ticks */}
        {layout.xTicks.map((tick, idx) => (
          <text
            key={idx}
            x={tick.x}
            y={CHART_HEIGHT - 12}
            textAnchor="middle"
            className="chart-axis-label"
          >
            {tick.label}
          </text>
        ))}

        {/* Connected trend line */}
        {layout.plotted.length > 1 ? (
          <polyline
            fill="none"
            points={polylinePoints}
            className="chart-trend-line"
          />
        ) : null}

        {/* Interactive point markers */}
        {layout.plotted.map((item, idx) => {
          const isActive = idx === effectiveActiveIndex;
          const unitPriceLabel =
            formatUnitPrice(
              item.point.unitPrice,
              item.point.unitPrice,
              item.point.standardUnit,
            ) ?? `${item.point.unitPrice}`;
          const pointAriaLabel = `${item.point.chainName}, ${formatShortDate(item.point.validFrom)}, ${unitPriceLabel}, total ${formatDanishPrice(item.point.totalPrice)}`;

          return (
            <g
              key={item.point.offerId}
              role="button"
              tabIndex={0}
              aria-label={pointAriaLabel}
              className={`chart-point-group${isActive ? " is-active" : ""}${!item.point.withinRolling12Months ? " is-expired-window" : ""}`}
              onMouseEnter={() => setActiveIndex(idx)}
              onFocus={() => setActiveIndex(idx)}
              onClick={() => setActiveIndex(idx)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setActiveIndex(idx);
                }
              }}
            >
              <circle cx={item.x} cy={item.y} r={14} fill="transparent" />
              <circle
                cx={item.x}
                cy={item.y}
                r={isActive ? 7 : 5}
                fill={item.point.chainColor}
                stroke="#ffffff"
                strokeWidth={2}
                opacity={item.point.withinRolling12Months ? 1 : 0.45}
              />
            </g>
          );
        })}
      </svg>

      {activeItem ? (
        <div
          className="price-history-tooltip"
          data-testid="price-history-tooltip"
        >
          <div className="tooltip-top">
            <span
              className="chain-badge chain-badge-sm"
              style={{ backgroundColor: activeItem.point.chainColor }}
            >
              {activeItem.point.chainName}
            </span>
            <span className="tooltip-date">
              {formatValidityWindow(
                activeItem.point.validFrom,
                activeItem.point.validTo,
              )}{" "}
              ({formatShortDate(activeItem.point.validFrom)})
            </span>
            {!activeItem.point.withinRolling12Months ? (
              <span className="tooltip-old-tag">Ældre end 12 mdr.</span>
            ) : null}
          </div>
          <div className="tooltip-metrics">
            <strong className="tooltip-unit-price">
              {formatUnitPrice(
                activeItem.point.unitPriceMin,
                activeItem.point.unitPriceMax,
                activeItem.point.standardUnit,
              )}
            </strong>
            <span className="tooltip-total">
              Total: {formatDanishPrice(activeItem.point.totalPrice)}
            </span>
            {activeItem.point.packSizeDisplay ? (
              <span className="tooltip-pack">
                {activeItem.point.packSizeDisplay}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
