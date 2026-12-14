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
  getChainBadgeStyle,
} from "../format.js";

export interface PriceHistoryChartProps {
  points: readonly ProductPriceHistoryPointDto[];
  summary: ProductPriceHistorySummaryDto;
}

const CHART_WIDTH = 400;
const CHART_HEIGHT = 205;
const PAD_LEFT = 58;
const PAD_RIGHT = 20;
const PAD_TOP = 28;
const PAD_BOTTOM = 38;
const PLOT_WIDTH = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_HEIGHT = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
const HIT_TOP = PAD_TOP - 8;
const HIT_HEIGHT = PLOT_HEIGHT + 16;
const HIT_EDGE_PAD = 14;
const MIN_X_TICK_GAP = 108;
const MIN_END_TICK_GAP = 80;
const MAX_HIT_CIRCLE_RADIUS = 28;
const MIN_HIT_CIRCLE_RADIUS = 10;

interface SanitizedHistoryData {
  chartPoints: readonly ProductPriceHistoryPointDto[];
  parsedTimestamps: number[];
  allTimestampsFinite: boolean;
  minTs: number;
  tsSpan: number;
  finiteMedian: number | null;
  yMin: number;
  ySpan: number;
}

interface RawPlottedPoint {
  point: ProductPriceHistoryPointDto;
  x: number;
  y: number;
}

interface PlottedHistoryPoint extends RawPlottedPoint {
  hitRect: { x: number; y: number; width: number; height: number };
  hitCircleRadius: number;
}

/**
 * Filters points to the summary's standard unit (when available) and derives
 * finite timestamp and price bounds for chart coordinate mapping.
 */
function sanitizeHistoryPoints(
  points: readonly ProductPriceHistoryPointDto[],
  summary: ProductPriceHistorySummaryDto,
): SanitizedHistoryData | null {
  const unit = summary.standardUnit;
  const chartPoints = unit
    ? (() => {
        const matching = points.filter((p) => p.standardUnit === unit);
        return matching.length > 0 ? matching : points;
      })()
    : points;

  if (chartPoints.length === 0) {
    return null;
  }

  const parsedTimestamps = chartPoints.map((p) => Date.parse(p.validFrom));
  const allTimestampsFinite = parsedTimestamps.every((ts) =>
    Number.isFinite(ts),
  );
  const minTs = allTimestampsFinite ? Math.min(...parsedTimestamps) : 0;
  const maxTs = allTimestampsFinite ? Math.max(...parsedTimestamps) : 0;
  const tsSpan = maxTs - minTs;

  const finiteMedian =
    summary.medianUnitPrice !== null &&
    Number.isFinite(summary.medianUnitPrice)
      ? summary.medianUnitPrice
      : null;

  const prices = chartPoints.map((p) =>
    Number.isFinite(p.unitPrice) ? p.unitPrice : 0,
  );
  if (finiteMedian !== null) {
    prices.push(finiteMedian);
  }
  const rawMinPrice = Math.min(...prices);
  const rawMaxPrice = Math.max(...prices);
  const priceSpread = rawMaxPrice - rawMinPrice;
  const pad =
    priceSpread > 0 ? priceSpread * 0.15 : Math.max(rawMaxPrice * 0.15, 1);
  const yMin = Math.max(0, rawMinPrice - pad);
  const yMax = rawMaxPrice + pad;
  const ySpan = Math.max(yMax - yMin, 0.01);

  return {
    chartPoints,
    parsedTimestamps,
    allTimestampsFinite,
    minTs,
    tsSpan,
    finiteMedian,
    yMin,
    ySpan,
  };
}

/**
 * Builds non-overlapping Voronoi vertical hit bands (`HIT_HEIGHT = 155`) and
 * touch-friendly hit circle radii (up to 28 SVG units when spacing allows).
 */
function computeChartHitTargets(
  rawPlotted: readonly RawPlottedPoint[],
): PlottedHistoryPoint[] {
  const hitRects: Array<{ x: number; y: number; width: number; height: number }> =
    new Array(rawPlotted.length);
  const sortedIndices = rawPlotted
    .map((item, index) => ({ index, x: item.x, y: item.y }))
    .sort((a, b) => a.x - b.x || a.index - b.index);

  let cursor = 0;
  while (cursor < sortedIndices.length) {
    let groupEnd = cursor;
    const baseX = sortedIndices[cursor]!.x;
    while (
      groupEnd + 1 < sortedIndices.length &&
      Math.abs(sortedIndices[groupEnd + 1]!.x - baseX) < 1
    ) {
      groupEnd += 1;
    }

    const groupLeft =
      cursor === 0
        ? Math.max(0, PAD_LEFT - HIT_EDGE_PAD)
        : (sortedIndices[cursor - 1]!.x + baseX) / 2;
    const groupRight =
      groupEnd === sortedIndices.length - 1
        ? Math.min(CHART_WIDTH, CHART_WIDTH - PAD_RIGHT + HIT_EDGE_PAD)
        : (baseX + sortedIndices[groupEnd + 1]!.x) / 2;
    const groupWidth = Math.max(1, groupRight - groupLeft);

    if (cursor === groupEnd) {
      hitRects[sortedIndices[cursor]!.index] = {
        x: groupLeft,
        y: HIT_TOP,
        width: groupWidth,
        height: HIT_HEIGHT,
      };
    } else {
      const groupByY = sortedIndices
        .slice(cursor, groupEnd + 1)
        .sort((a, b) => a.y - b.y || a.index - b.index);
      for (let m = 0; m < groupByY.length; m += 1) {
        const top =
          m === 0 ? HIT_TOP : (groupByY[m - 1]!.y + groupByY[m]!.y) / 2;
        const bottom =
          m === groupByY.length - 1
            ? HIT_TOP + HIT_HEIGHT
            : (groupByY[m]!.y + groupByY[m + 1]!.y) / 2;
        hitRects[groupByY[m]!.index] = {
          x: groupLeft,
          y: top,
          width: groupWidth,
          height: Math.max(1, bottom - top),
        };
      }
    }

    cursor = groupEnd + 1;
  }

  return rawPlotted.map((item, idx) => {
    let minNeighborDist = Infinity;
    for (let j = 0; j < rawPlotted.length; j += 1) {
      if (j === idx) continue;
      const other = rawPlotted[j]!;
      const dist = Math.hypot(other.x - item.x, other.y - item.y);
      if (dist < minNeighborDist) {
        minNeighborDist = dist;
      }
    }
    const hitCircleRadius =
      rawPlotted.length === 1
        ? MAX_HIT_CIRCLE_RADIUS
        : Math.min(
            MAX_HIT_CIRCLE_RADIUS,
            Math.max(MIN_HIT_CIRCLE_RADIUS, minNeighborDist / 2),
          );

    return {
      ...item,
      hitRect: hitRects[idx] ?? {
        x: Math.max(0, item.x - MAX_HIT_CIRCLE_RADIUS),
        y: HIT_TOP,
        width: MAX_HIT_CIRCLE_RADIUS * 2,
        height: HIT_HEIGHT,
      },
      hitCircleRadius,
    };
  });
}

/**
 * Computes Y-axis ticks, well-spaced X-axis date ticks, and the median line Y coordinate.
 */
function computeChartAxesAndTicks(
  plotted: readonly PlottedHistoryPoint[],
  yMin: number,
  ySpan: number,
  finiteMedian: number | null,
  yFor: (price: number) => number,
) {
  const yTicks = [0, 0.5, 1].map((ratio) => {
    const value = yMin + ratio * ySpan;
    return {
      value,
      y: yFor(value),
    };
  });

  const xTicks: Array<{ x: number; label: string }> = [];
  if (plotted.length === 1) {
    const only = plotted[0]!;
    xTicks.push({ x: only.x, label: formatShortDate(only.point.validFrom) });
  } else if (plotted.length >= 2) {
    const first = plotted[0]!;
    const last = plotted[plotted.length - 1]!;
    xTicks.push({ x: first.x, label: formatShortDate(first.point.validFrom) });

    if (plotted.length >= 3) {
      const midX = (first.x + last.x) / 2;
      let bestMid = plotted[Math.floor((plotted.length - 1) / 2)]!;
      let bestDist = Math.abs(bestMid.x - midX);
      for (let i = 1; i < plotted.length - 1; i += 1) {
        const candidate = plotted[i]!;
        const dist = Math.abs(candidate.x - midX);
        if (dist < bestDist) {
          bestMid = candidate;
          bestDist = dist;
        }
      }
      if (
        bestMid.x - first.x >= MIN_X_TICK_GAP &&
        last.x - bestMid.x >= MIN_X_TICK_GAP
      ) {
        xTicks.push({
          x: bestMid.x,
          label: formatShortDate(bestMid.point.validFrom),
        });
      }
    }

    if (last.x - first.x >= MIN_END_TICK_GAP) {
      xTicks.push({ x: last.x, label: formatShortDate(last.point.validFrom) });
    }
  }

  const medianY = finiteMedian !== null ? yFor(finiteMedian) : null;
  return { yTicks, xTicks, medianY };
}

export function PriceHistoryChart({
  points,
  summary,
}: PriceHistoryChartProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const layout = useMemo(() => {
    const sanitized = sanitizeHistoryPoints(points, summary);
    if (!sanitized) {
      return null;
    }

    const {
      chartPoints,
      parsedTimestamps,
      allTimestampsFinite,
      minTs,
      tsSpan,
      finiteMedian,
      yMin,
      ySpan,
    } = sanitized;

    const xFor = (ts: number, index: number): number => {
      if (chartPoints.length === 1) {
        return PAD_LEFT + PLOT_WIDTH / 2;
      }
      if (!allTimestampsFinite || !Number.isFinite(ts) || tsSpan <= 0) {
        return PAD_LEFT + (index / (chartPoints.length - 1)) * PLOT_WIDTH;
      }
      return PAD_LEFT + ((ts - minTs) / tsSpan) * PLOT_WIDTH;
    };

    const yFor = (price: number): number => {
      const safePrice = Number.isFinite(price) ? price : yMin;
      return PAD_TOP + (1 - (safePrice - yMin) / ySpan) * PLOT_HEIGHT;
    };

    const rawPlotted: RawPlottedPoint[] = chartPoints.map((point, index) => ({
      point,
      x: xFor(parsedTimestamps[index] ?? minTs, index),
      y: yFor(point.unitPrice),
    }));

    const plotted = computeChartHitTargets(rawPlotted);
    const { yTicks, xTicks, medianY } = computeChartAxesAndTicks(
      plotted,
      yMin,
      ySpan,
      finiteMedian,
      yFor,
    );

    return {
      plotted,
      yTicks,
      xTicks,
      medianY,
    };
  }, [points, summary]);

  if (!layout || layout.plotted.length === 0) {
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
          <text x={PAD_LEFT - 8} y={14} textAnchor="end" className="chart-unit-label">
            {unitSuffix}
          </text>
        ) : null}

        {/* Rolling 12-month median dashed reference line */}
        {layout.medianY !== null && summary.medianUnitPrice !== null ? (
          <line
            x1={PAD_LEFT}
            x2={CHART_WIDTH - PAD_RIGHT}
            y1={layout.medianY}
            y2={layout.medianY}
            className="chart-median-line"
          />
        ) : null}

        {/* X axis date ticks */}
        {layout.xTicks.map((tick, idx) => {
          const anchor =
            layout.xTicks.length === 1
              ? "middle"
              : idx === 0
                ? "start"
                : idx === layout.xTicks.length - 1
                  ? "end"
                  : "middle";
          return (
            <text
              key={idx}
              x={tick.x}
              y={CHART_HEIGHT - 10}
              textAnchor={anchor}
              className="chart-axis-label"
            >
              {tick.label}
            </text>
          );
        })}

        {/* Connected trend line */}
        {layout.plotted.length > 1 ? (
          <polyline
            fill="none"
            points={polylinePoints}
            className="chart-trend-line"
          />
        ) : null}

        {/* Median label rendered above trend line with white stroke halo for contrast */}
        {layout.medianY !== null && summary.medianUnitPrice !== null ? (
          <text
            x={CHART_WIDTH - PAD_RIGHT}
            y={Math.max(PAD_TOP - 4, layout.medianY - 6)}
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
              aria-pressed={isActive}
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
              <rect
                x={item.hitRect.x}
                y={item.hitRect.y}
                width={item.hitRect.width}
                height={item.hitRect.height}
                fill="transparent"
                pointerEvents="all"
                className="chart-point-hit-band"
              />
              <circle
                cx={item.x}
                cy={item.y}
                r={item.hitCircleRadius}
                fill="transparent"
                pointerEvents="all"
                className="chart-point-hit-circle"
              />
              <circle
                cx={item.x}
                cy={item.y}
                r={11}
                fill="none"
                className="chart-point-focus-ring"
              />
              <circle
                cx={item.x}
                cy={item.y}
                r={isActive ? 7 : 5}
                fill={item.point.chainColor}
                stroke="#ffffff"
                strokeWidth={2}
                opacity={item.point.withinRolling12Months ? 1 : 0.45}
                className="chart-point-dot"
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
              style={getChainBadgeStyle(activeItem.point.chainColor)}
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
