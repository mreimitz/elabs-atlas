/**
 * DG-557: a stacked chart drawn as shares of 100 % (`design.shares: true`).
 *
 * The chart keeps its amounts. What draws, reads out and checks it works on a chart derived here
 * once, whose values are percent: the axis, the marks, the figures and the hover then agree
 * without each of them working shares out again. Pure and React free.
 *
 * Exports
 * - `stackShares(amounts)` the shares of one stack and its cumulative edges, from 0 to 1.
 * - `asksForShares(chart)` whether the chart is a stacked form that asks for shares.
 * - `sharesChart(chart)` the chart in percent, with the chart of the amounts as `amounts`; the
 *   chart itself when it asks for no shares, is already in percent, or holds a negative amount
 *   (which has no share of a whole: the amounts are drawn, and a check says so).
 * - `asksForMiddle(chart)` whether stacked bars ask to grow from a middle line
 *   (`design.diverging: true`), and `standsFromMiddle(chart)` whether they do: a negative amount
 *   has no side of its own there, and one series has nothing on the other side.
 */

import { distinctNames } from "./chart-values.mjs";

/** The forms whose values stand on each other, so that they can fill 100 %. */
const STACKED_FORMS = ["stacked-area", "stacked-bars"];

/** Shares of one period and their cumulative boundaries, all on a 0–1 scale. */
export function stackShares(amounts) {
  if (amounts.some((amount) => amount < 0)) return { kind: "negative" };
  const largest = Math.max(0, ...amounts);
  if (largest === 0) return null;
  // Scale before summing so even a total above Number.MAX_VALUE has shares.
  const scaled = amounts.map((amount) => amount / largest);
  const total = scaled.reduce((sum, amount) => sum + amount, 0);
  const shares = scaled.map((amount) => amount / total);
  let cumulative = 0;
  const edges = [0, ...scaled.map((amount) => (cumulative += amount) / total)];
  return { kind: "shares", shares, edges };
}

export const asksForShares = (chart) =>
  STACKED_FORMS.includes(chart.form) && chart.design?.shares === true;

/** A number freed of the binary noise a division leaves. */
const clean = (number) => Number(number.toPrecision(12));

/** The cells that hold the amounts of each x value: one per series, the last row written counts. */
function stacksOf(chart) {
  const at = (key) =>
    chart.data.columns.findIndex((column) => column.key === key);
  const { encoding } = chart;
  const x = at(encoding.x);
  const by = encoding.series === null ? -1 : at(encoding.series);
  const values = (by < 0 ? encoding.y : encoding.y.slice(0, 1)).map(at);
  const stacks = new Map();
  chart.data.rows.forEach((cells, row) => {
    const stack = stacks.get(cells[x]) ?? new Map();
    stacks.set(cells[x], stack);
    for (const column of values)
      if (cells[column] !== null)
        stack.set(by < 0 ? column : cells[by], { row, column });
  });
  return { stacks, values };
}

/** Whether one of the columns holds a negative amount, anywhere in the data. */
const negativeIn = (chart, columns) =>
  chart.data.rows.some((row) => columns.some((column) => row[column] < 0));

export const asksForMiddle = (chart) =>
  chart.form === "stacked-bars" &&
  chart.design?.diverging === true &&
  !chart.amounts &&
  !asksForShares(chart);

export function standsFromMiddle(chart) {
  if (!asksForMiddle(chart)) return false;
  const { stacks, values } = stacksOf(chart);
  const series = new Set(
    [...stacks.values()].flatMap((stack) => [...stack.keys()]),
  );
  return series.size > 1 && !negativeIn(chart, values);
}

export function sharesChart(chart) {
  if (chart.amounts || !asksForShares(chart)) return chart;
  // Two rows of one name are drawn as two stacks, so each has its own whole.
  const { stacks, values } = stacksOf(distinctNames(chart));
  const { rows } = chart.data;
  if (negativeIn(chart, values)) return chart;
  const shared = rows.map((row) =>
    row.map((cell, column) => (values.includes(column) ? null : cell)),
  );
  let whole = true;
  for (const stack of stacks.values()) {
    const cells = [...stack.values()];
    const result = stackShares(
      cells.map(({ row, column }) => rows[row][column]),
    );
    // Nothing to divide: the period is a gap.
    if (result?.kind !== "shares") continue;
    cells.forEach(({ row, column }, index) => {
      const percent = clean(result.shares[index] * 100);
      whole &&= Number.isInteger(percent);
      shared[row][column] = percent;
    });
  }
  const { shares: _shares, ...design } = chart.design;
  return {
    ...chart,
    data: {
      ...chart.data,
      columns: chart.data.columns.map((column, index) =>
        values.includes(index)
          ? {
              ...column,
              unit: "%",
              format: { style: "plain", decimals: whole ? 0 : 1 },
            }
          : column,
      ),
      rows: shared,
    },
    amounts: { ...chart, design },
  };
}
