/**
 * DG-556: what an arrow key does to the selected mark of a chart. React free, no DOM.
 *
 * - A reference line moves along the value axis: Up and Right add one step, Down and Left take
 *   one away. A step is 1, or a tenth, ten and so on when the values are much smaller or larger.
 * - A note's pointing end moves along the x values of its series (Left, Right) and to the next
 *   series above or below it at the same x value (Up, Down). Its text is moved on the drawing
 *   (`chart-plot-overlay.tsx`): where it stands by itself is known only there.
 * - A range moves its end, with Shift its start: along the x values, or along the value axis.
 *   The two never pass each other.
 * - A place outside the period the chart shows moves to the next value shown in that direction,
 *   or stays when there is none.
 *
 * Export: `markKeyPatch(chart, mark, key, shift)`, the fields to change, or null when the key
 * does nothing to this mark.
 */
import {
  chartSeries,
  chartXValues,
  windowChart,
  xRank,
} from "../spec/chart-values.mjs";

const FORWARD = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 };

/** How far one key press moves a value: 1 for values that span 15 to 150. */
export function valueStep(chart) {
  const values = chartSeries(windowChart(chart)).flatMap((item) =>
    item.points.map((point) => point.y),
  );
  const span = Math.max(...values) - Math.min(...values);
  return Number.isFinite(span) && span > 0
    ? 10 ** Math.round(Math.log10(span / 50))
    : 1;
}

/** The value one step on, on a whole number of steps. */
function stepped(value, by, step) {
  const decimals = Math.max(0, Math.round(-Math.log10(step)));
  // Never a negative zero: it would be written as such.
  return Number(((Math.round(value / step) + by) * step).toFixed(decimals)) + 0;
}

/** The place of an x value on the axis, also of one outside the period shown. */
function axisRank(chart) {
  const type = chart.data.columns.find(
    (column) => column.key === chart.encoding.x,
  )?.type;
  return xRank(type ?? "text", chartXValues(chart));
}

/** The next of `values` after (`by` 1) or before (`by` -1) `x` on the axis, if any. */
function nextX(chart, values, x, by) {
  const rank = axisRank(chart);
  const sorted = [...values].sort((a, b) => (rank(a) < rank(b) ? -1 : 1));
  return by > 0
    ? sorted.find((value) => rank(value) > rank(x))
    : sorted.findLast((value) => rank(value) < rank(x));
}

function notePatch(chart, mark, key) {
  const by = FORWARD[key];
  const series = chartSeries(windowChart(chart));
  // A note without a series stands on the first one that has a value at its x value.
  const own =
    series.find((item) => item.key === mark.at.series) ??
    series.find((item) => item.points.some((point) => point.x === mark.at.x));
  if (!own) return null;
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const values = own.points.map((point) => point.x);
    const next = nextX(chart, values, mark.at.x, by);
    return next === undefined ? null : { at: { x: next } };
  }
  const here = series
    .flatMap((item) => {
      const point = item.points.find((one) => one.x === mark.at.x);
      return point ? [{ key: item.key, y: point.y }] : [];
    })
    .sort((a, b) => a.y - b.y);
  const next = here[here.findIndex((item) => item.key === own.key) + by];
  return next ? { at: { series: next.key } } : null;
}

function rangePatch(chart, mark, key, shift) {
  const along = key === "ArrowLeft" || key === "ArrowRight";
  const end = shift ? "from" : "to";
  const other = mark[shift ? "to" : "from"];
  if (mark.axis === "y") {
    const next = stepped(mark[end], FORWARD[key], valueStep(chart));
    return (shift ? next < other : next > other) ? { [end]: next } : null;
  }
  if (!along) return null;
  const shown = chartXValues(windowChart(chart));
  const next = nextX(chart, shown, mark[end], FORWARD[key]);
  if (next === undefined) return null;
  const rank = axisRank(chart);
  if (shift ? rank(next) > rank(other) : rank(next) < rank(other)) return null;
  return { [end]: next };
}

export function markKeyPatch(chart, mark, key, shift = false) {
  if (!(key in FORWARD)) return null;
  if (mark.kind === "reference-line")
    return { value: stepped(mark.value, FORWARD[key], valueStep(chart)) };
  if (mark.kind === "range") return rangePatch(chart, mark, key, shift);
  // DG-563: a target's ticks are cells of its column; the keys do not move them.
  if (mark.kind === "target") return null;
  return shift ? null : notePatch(chart, mark, key);
}
