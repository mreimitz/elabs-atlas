/**
 * The values a chart computes from its own data and marks (DG-554; RS-42 Chart Studio concept):
 * what a figure part shows, what a headline placeholder is replaced by, and which series a rule
 * emphasises. Pure, rule based and React free: the same input always gives the same output, and
 * no model is called. Every function takes a normalized chart (what `loadChart` of
 * chart-source.mjs returns).
 *
 * A series is a value of the `encoding.series` column, or (with no series column) one
 * `encoding.y` column; its points are in row order, a gap (empty cell) left out. The "last"
 * value of a series is its last point, the "first" its first.
 *
 * Exports
 * - `chartSeries(chart)` `[{ key, name, points: [{ x, y }] }]` in data order.
 * - `resolveChartState(chart, stepId?)` `{ marks, emphasis, panels }` as shown at one step of the
 *   walkthrough (no step, or an unknown one: the chart as authored).
 * - `computeChartValues(chart, { step? })` the computed values (see `ChartValues`).
 * - `chartPanels(chart, { step? })` the panel names in the order the panels are drawn.
 * - `chartFigure(chart, name, { step? })` `{ value, label }` of one figure, `value` null when it
 *   cannot be computed.
 * - `fillChartText(text, values)` `{ text, unresolved }`: every placeholder replaced by its
 *   value; one that has no value now stays as written and is listed in `unresolved`.
 * - `formatChartNumber(number, values)` a number written with the chart's decimals.
 */
import { CHART_PLACEHOLDERS, PLACEHOLDER_PATTERN } from "./chart-schema.mjs";

const MAX_DECIMALS = 3;

function decimalsOf(number) {
  const text = String(number);
  if (text.includes("e")) return MAX_DECIMALS;
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : Math.min(MAX_DECIMALS, text.length - dot - 1);
}

/** The series of the chart, each with its points in row order. */
export function chartSeries(chart, rows = chart.data.rows) {
  const columns = chart.data.columns;
  const index = (key) => columns.findIndex((column) => column.key === key);
  const x = index(chart.encoding.x);
  if (chart.encoding.series === null)
    return chart.encoding.y.map((key) => {
      const y = index(key);
      return {
        key,
        name: columns[y].label,
        points: rows
          .filter((row) => row[y] !== null)
          .map((row) => ({ x: row[x], y: row[y] })),
      };
    });
  const by = index(chart.encoding.series);
  const y = index(chart.encoding.y[0]);
  const series = new Map();
  for (const row of rows) {
    const key = row[by];
    if (!series.has(key)) series.set(key, { key, name: key, points: [] });
    if (row[y] !== null) series.get(key).points.push({ x: row[x], y: row[y] });
  }
  return [...series.values()];
}

/** The marks, emphasis and panels shown at a step; without a step, as authored. */
export function resolveChartState(chart, stepId) {
  const step = chart.steps.find((item) => item.id === stepId);
  const state = step?.state;
  return {
    marks:
      state?.marks === null || state?.marks === undefined
        ? chart.marks
        : chart.marks.filter((mark) => state.marks.includes(mark.id)),
    emphasis: state?.emphasis ?? chart.emphasis,
    panels:
      state?.panels === null || state?.panels === undefined
        ? chart.panels
        : state.panels === "off"
          ? null
          : state.panels,
  };
}

/** The first of `items` with the lowest (`sign` 1) or highest (`sign` -1) `score`. */
function extreme(items, score, sign = 1) {
  let best = null;
  for (const item of items)
    if (best === null || sign * score(item) < sign * score(best)) best = item;
  return best;
}

/** The values computed from the data and the marks shown. */
export function computeChartValues(chart, options = {}) {
  const state = resolveChartState(chart, options.step);
  const series = chartSeries(chart);
  const measured = series
    .filter((item) => item.points.length > 0)
    .map((item) => ({
      key: item.key,
      name: item.name,
      first: item.points[0].y,
      last: item.points.at(-1).y,
    }));
  const yColumns = chart.encoding.y.map((key) =>
    chart.data.columns.find((column) => column.key === key),
  );
  let decimals = 0;
  for (const item of series)
    for (const point of item.points)
      decimals = Math.max(decimals, decimalsOf(point.y));
  const line = state.marks.find((mark) => mark.kind === "reference-line");
  const named = (item, value) =>
    item ? { key: item.key, name: item.name, value } : null;
  const lowest = extreme(measured, (item) => item.last);
  const highest = extreme(measured, (item) => item.last, -1);
  const gain = extreme(measured, (item) => item.last - item.first, -1);
  const below = line ? measured.filter((item) => item.last < line.value) : null;

  let emphasised = null;
  if (state.emphasis.mode === "pick")
    emphasised =
      series.find((item) => item.key === state.emphasis.pick) ?? null;
  else if (state.emphasis.mode === "rule") {
    if (state.emphasis.rule === "furthest-below-reference")
      emphasised = below ? extreme(below, (item) => item.last) : null;
    else if (state.emphasis.rule === "highest-last") emphasised = highest;
    else
      emphasised = extreme(
        measured,
        (item) => Math.abs(item.last - item.first),
        -1,
      );
  }

  return {
    decimals,
    unit: yColumns[0]?.unit ?? null,
    series: {
      count: series.length,
      keys: series.map((item) => item.key),
    },
    reference: line
      ? { id: line.id, value: line.value, label: line.label }
      : null,
    below: below
      ? { count: below.length, keys: below.map((item) => item.key) }
      : null,
    lowest: named(lowest, lowest?.last),
    highest: named(highest, highest?.last),
    average:
      measured.length > 0
        ? {
            last:
              measured.reduce((sum, item) => sum + item.last, 0) /
              measured.length,
          }
        : null,
    gain: named(gain, gain ? gain.last - gain.first : undefined),
    emphasis: {
      mode: state.emphasis.mode,
      key: emphasised?.key ?? null,
      name: emphasised?.name ?? null,
    },
  };
}

/** The panel names in drawing order; empty when the chart is not split. */
export function chartPanels(chart, options = {}) {
  const { panels } = resolveChartState(chart, options.step);
  if (!panels) return [];
  const by = chart.data.columns.findIndex((column) => column.key === panels.by);
  const names = [...new Set(chart.data.rows.map((row) => row[by]))];
  if (panels.order === "data") return names;
  // A panel's last value: the mean of the last values of the series drawn in it.
  const last = new Map(
    names.map((name) => {
      const lasts = chartSeries(
        chart,
        chart.data.rows.filter((row) => row[by] === name),
      )
        .filter((item) => item.points.length > 0)
        .map((item) => item.points.at(-1).y);
      return [
        name,
        lasts.length > 0
          ? lasts.reduce((sum, value) => sum + value, 0) / lasts.length
          : null,
      ];
    }),
  );
  const sign = panels.order === "lowest-last-first" ? 1 : -1;
  // Stable: equal panels keep data order; a panel with no value goes last.
  return names
    .map((name, index) => ({ name, index, value: last.get(name) }))
    .sort((a, b) =>
      a.value === null || b.value === null
        ? (a.value === null) - (b.value === null) || a.index - b.index
        : sign * (a.value - b.value) || a.index - b.index,
    )
    .map((item) => item.name);
}

/** A number written with the chart's decimals (`{ signed: true }` puts a + before a gain). */
export function formatChartNumber(number, values, { signed = false } = {}) {
  const text = Math.abs(number).toFixed(values.decimals);
  const zero = Number(text) === 0;
  const sign = number < 0 && !zero ? "−" : signed && !zero ? "+" : "";
  return `${sign}${text}`;
}

const withUnit = (text, values) =>
  values.unit ? `${text} ${values.unit}` : text;

/** One figure: the value as text and the line under it; `value` null when not computable. */
export function chartFigure(chart, name, options = {}) {
  const values = options.values ?? computeChartValues(chart, options);
  const number = (value, format) =>
    withUnit(formatChartNumber(value, values, format), values);
  if (name === "below-count")
    return {
      value: values.below ? String(values.below.count) : null,
      label: values.reference
        ? `of ${values.series.count} below ${values.reference.label || "the reference line"} (${number(values.reference.value)})`
        : "No reference line is shown",
    };
  if (name === "lowest-last")
    return {
      value: values.lowest ? number(values.lowest.value) : null,
      label: values.lowest ? `Lowest: ${values.lowest.name}` : "No data",
    };
  if (name === "highest-last")
    return {
      value: values.highest ? number(values.highest.value) : null,
      label: values.highest ? `Highest: ${values.highest.name}` : "No data",
    };
  if (name === "average-last")
    return {
      value: values.average ? number(values.average.last) : null,
      label: values.average ? "Average at the last point" : "No data",
    };
  if (name === "largest-gain")
    return {
      value: values.gain ? number(values.gain.value, { signed: true }) : null,
      label: values.gain ? `Largest gain: ${values.gain.name}` : "No data",
    };
  return { value: null, label: "" };
}

/** The text a placeholder stands for now, or null when it has no value. */
function placeholderText(name, values) {
  const number = (value, format) =>
    value === undefined || value === null
      ? null
      : formatChartNumber(value, values, format);
  switch (name) {
    case "series.count":
      return String(values.series.count);
    case "reference.value":
      return number(values.reference?.value);
    case "reference.label":
      return values.reference?.label || null;
    case "below.count":
      return values.below ? String(values.below.count) : null;
    case "lowest.name":
      return values.lowest?.name ?? null;
    case "lowest.value":
      return number(values.lowest?.value);
    case "highest.name":
      return values.highest?.name ?? null;
    case "highest.value":
      return number(values.highest?.value);
    case "average.last":
      return number(values.average?.last);
    case "gain.name":
      return values.gain?.name ?? null;
    case "gain.value":
      return number(values.gain?.value, { signed: true });
    case "emphasis.name":
      return values.emphasis.name;
    default:
      return null;
  }
}

/**
 * Fills the value placeholders of a text. A placeholder with no value now (no reference line
 * shown, nothing emphasised, no data) or with an unknown name stays as written and is listed
 * once in `unresolved`.
 */
export function fillChartText(text, values) {
  const unresolved = [];
  const filled = String(text ?? "").replace(
    PLACEHOLDER_PATTERN,
    (whole, name) => {
      const value = CHART_PLACEHOLDERS.includes(name)
        ? placeholderText(name, values)
        : null;
      if (value !== null) return value;
      if (!unresolved.includes(name)) unresolved.push(name);
      return whole;
    },
  );
  return { text: filled, unresolved };
}
