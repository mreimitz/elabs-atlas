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
 * - `resolveChartState(chart, stepId?)` `{ marks, emphasis, panels, focus, series, period }` as shown
 *   at one step of the walkthrough (no step, or an unknown one: the chart as authored).
 * - `stepShowsData(form)` whether a step can show some series or one period of the form (DG-558).
 * - `markKinds(form)` the kinds of mark the form draws (DG-556).
 * - `chartXValues(chart)` the x values in data order; `xRank(type, values)` what orders them.
 * - `distinctNames(chart)` the chart with two rows of one name told apart, for drawing;
 *   `drawsNamesAgain(form)` whether the form draws both (DG-557).
 * - `periodXValues(chart, period)` the x values inside a step's period, in data order.
 * - `windowChart(chart)` the chart with only the rows its `window` shows (DG-556), a chart of
 *   shares in percent (DG-557, chart-shares.mjs): what figures, placeholders and rules read; `coveredXValues(chart)` the x values the chart or a step shows.
 * - `computeChartValues(chart, { step? })` the computed values (see `ChartValues`).
 * - `chartPanels(chart, { step? })` the panel names in the order the panels are drawn.
 * - `chartFigure(chart, name, { step?, series?, at? })` `{ value, label }` of one figure, `value`
 *   null when it cannot be computed. `series` is the series of a `latest`, `change`, `peak` or
 *   `total`; `at` an x value the reader points at: the figure as if the data ended there.
 * - `figureSeriesKey(chart, name, { values, series?, at? })` the series the figure is about, or null.
 * - `formatChartX(x, type, writing?)` an x value as a reader reads it.
 * - `seriesUnit(chart, key)` the unit of a series, or null; `differenceUnit(unit, language)`
 *   the unit of the difference of two such values.
 * - `xWriting(chart)` how the chart's x values are written; `seriesFormat(chart, key)` the number
 *   format of a series (DG-559, chart-language.mjs).
 * - `fillChartText(text, values)` `{ text, unresolved }`: every placeholder replaced by its
 *   value; one that has no value now stays as written and is listed in `unresolved`.
 * - `decimalsOf(number)` the decimals a number has of its own, three at most.
 * - `formatChartNumber(number, values)` a number written with the chart's decimals, and in its
 *   format and language when `values` has them.
 */
import {
  CHART_PLACEHOLDERS,
  PLACEHOLDER_PATTERN,
  SERIES_FIGURE_VALUES,
  chartForm,
} from "./chart-schema.mjs";
import {
  chartWords,
  hasWriting,
  sayChart,
  writeChartDate,
  writeChartNumber,
  writtenDecimals,
} from "./chart-language.mjs";
import { sharesChart } from "./chart-shares.mjs";

const MAX_DECIMALS = 3;

/** The decimals a number is written with on its own, three at most. */
export function decimalsOf(number) {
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

/**
 * DG-558: the chart types with a value axis that stays still while a step leaves series or x
 * values out. Any other form draws all of its data at every step.
 */
const STEP_DATA_DRAWS = ["line", "area", "bar", "scatter"];
export const stepShowsData = (form) =>
  STEP_DATA_DRAWS.includes(chartForm(form)?.draws ?? "");

/**
 * DG-556: the kinds of mark the form draws. A stream has no value axis; a note is drawn on lines
 * only; every form not named here draws no mark.
 */
const MARK_KINDS = {
  line: ["reference-line", "range", "note"],
  area: ["reference-line", "range"],
  bar: ["reference-line", "range"],
  stream: ["range"],
  scale: ["reference-line", "range"],
};
export const markKinds = (form) =>
  MARK_KINDS[chartForm(form)?.draws ?? ""] ?? [];

/** The x values of the chart, each once, in the order of the data; gaps left out. */
export function chartXValues(chart) {
  const at = chart.data.columns.findIndex(
    (column) => column.key === chart.encoding.x,
  );
  return [
    ...new Set(chart.data.rows.map((row) => row[at]).filter((x) => x !== null)),
  ];
}

/** The chart types that draw one thing per name; the others read every row as it is. */
const NAMED_ROWS = [
  "line",
  "area",
  "bar",
  "stream",
  "pie",
  "treemap",
  "waterfall",
  "funnel",
  "dumbbell",
  "radar",
  "scale",
];
/** What keeps a name met again apart: how often it was met, in two signs that draw nothing. */
const again = (times) =>
  times === 0
    ? ""
    : times.toString(2).replace(/0/g, "\u2060").replace(/1/g, "\u2063");
/** A name as it is written, without what tells it from another row's. */
export const plainName = (name) => name.replace(/[\u2060\u2063]+$/, "");

/** Whether the form draws two rows of one name (text) as two things (`distinctNames`). */
export const drawsNamesAgain = (form) =>
  NAMED_ROWS.includes(chartForm(form)?.draws ?? "");

/**
 * DG-557: the chart with every row under a name of its own, for drawing only. Two rows named
 * "Q1" (of two years, say) are two columns, two slices or two points, each written "Q1": a name
 * met again in the same series and panel gets an invisible mark, which `formatChartX` takes off.
 * Two values for one date or number stay one place on the axis. The chart itself when no name
 * comes twice.
 */
export function distinctNames(chart) {
  const columns = chart.data.columns;
  const at = (key) => columns.findIndex((column) => column.key === key);
  const x = at(chart.encoding.x);
  if (columns[x]?.type !== "text" || !drawsNamesAgain(chart.form)) return chart;
  const beside = [chart.encoding.series, chart.panels?.by].flatMap((key) =>
    key ? [at(key)] : [],
  );
  const met = new Map();
  let repeated = false;
  const rows = chart.data.rows.map((row) => {
    if (row[x] === null) return row;
    const place = JSON.stringify([row[x], ...beside.map((at) => row[at])]);
    const times = met.get(place) ?? 0;
    met.set(place, times + 1);
    if (times === 0) return row;
    repeated = true;
    return row.map((cell, index) =>
      index === x ? `${cell}${again(times)}` : cell,
    );
  });
  return repeated ? { ...chart, data: { ...chart.data, rows } } : chart;
}

/** What an x value is ordered by: a date or a number itself, text its place in `values`. */
export function xRank(type, values) {
  if (type !== "text") return (x) => x;
  const places = new Map([...values].map((x, index) => [x, index]));
  return (x) => places.get(x);
}

/** The x values inside `period` (`{ from, to }`, an open end null), in the order of the data. */
export function periodXValues(chart, period) {
  const values = chartXValues(chart);
  const type = chart.data.columns.find(
    (column) => column.key === chart.encoding.x,
  ).type;
  const rank = xRank(type, values);
  return values.filter(
    (x) =>
      (period.from === null || rank(x) >= rank(period.from)) &&
      (period.to === null || rank(x) <= rank(period.to)),
  );
}

const hasWindow = (chart) => Boolean(chart.window) && stepShowsData(chart.form);

/**
 * DG-556: the chart with only the rows its window shows, and no window; the chart itself when it
 * has none, or its form shows all of its data. DG-557: a chart of shares is read in percent.
 */
export function windowChart(whole) {
  const chart = sharesChart(whole);
  if (!hasWindow(chart)) return chart;
  const shown = new Set(periodXValues(chart, chart.window));
  const at = chart.data.columns.findIndex(
    (column) => column.key === chart.encoding.x,
  );
  const { window: _window, ...rest } = chart;
  return {
    ...rest,
    ...(chart.amounts ? { amounts: windowChart(chart.amounts) } : {}),
    data: {
      ...chart.data,
      rows: chart.data.rows.filter((row) => shown.has(row[at])),
    },
  };
}

/**
 * DG-556: the x values that the chart or one of its steps shows, null for all of them: what the
 * value axis covers, so a window fits the axis to it and the axis stays still from step to step.
 */
export const coveredXValues = (chart) =>
  chart.window
    ? new Set(
        [chart.window, ...chart.steps.map((step) => step.state.period)].flatMap(
          (period) => (period ? periodXValues(chart, period) : []),
        ),
      )
    : null;

/** What a figure reads while the reader points at `at`: a step may show more than the window. */
function readAt(chart, at) {
  if (
    at === undefined ||
    !hasWindow(chart) ||
    periodXValues(chart, chart.window).includes(at)
  )
    return windowChart(chart);
  const { window: _window, ...all } = sharesChart(chart);
  return all;
}

/**
 * The marks, emphasis, panels, part in focus, series and period at a step; without a step, as
 * authored. `series` and `period` are null when all of the data shows; a step without a period
 * of its own shows the chart's `window` (DG-556).
 */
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
    focus: state?.focus ?? null,
    series: state?.series ?? null,
    period: state?.period ?? chart.window ?? null,
  };
}

/** The first of `items` with the lowest (`sign` 1) or highest (`sign` -1) `score`. */
function extreme(items, score, sign = 1) {
  let best = null;
  for (const item of items)
    if (best === null || sign * score(item) < sign * score(best)) best = item;
  return best;
}

/**
 * DG-559: the number format of a series, as a field to spread: its own column's, else the first
 * value column's. Nothing when neither has one.
 */
export function seriesFormat(chart, key) {
  const formatOf = (name) =>
    chart.data.columns.find((column) => column.key === name)?.format;
  const format =
    (chart.encoding.series === null ? formatOf(key) : undefined) ??
    formatOf(chart.encoding.y[0]);
  return format ? { format } : {};
}

/** DG-559: the unit of a series: its own column's, where each value column is a series. */
export function seriesUnit(chart, key) {
  const name = chart.encoding.series === null ? key : chart.encoding.y[0];
  return chart.data.columns.find((column) => column.key === name)?.unit ?? null;
}

/** The unit of the difference of two values: two percents differ by percentage points. */
export const differenceUnit = (unit, language) =>
  unit?.trim() === "%" ? chartWords(language).percentagePoints : unit;

/** The values computed from the data of the chart's window and the marks shown. */
export function computeChartValues(whole, options = {}) {
  const chart = windowChart(whole);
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
    item
      ? {
          key: item.key,
          name: item.name,
          value,
          ...seriesFormat(chart, item.key),
        }
      : null;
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
    // Value columns with different units have no unit in common; each series has its own.
    unit: yColumns.every((column) => column?.unit === yColumns[0]?.unit)
      ? (yColumns[0]?.unit ?? null)
      : null,
    ...(yColumns[0]?.format ? { format: yColumns[0].format } : {}),
    ...(chart.language ? { language: chart.language } : {}),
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
  const { rows } = windowChart(chart).data;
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
        rows.filter((row) => row[by] === name),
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

/** Whether a number reads as zero with the decimals it is written with. */
export const readsAsZero = (number, values) =>
  Number(Math.abs(number).toFixed(writtenDecimals(values))) === 0;

/** A number written with the chart's decimals (`{ signed: true }` puts a + before a gain). */
export function formatChartNumber(number, values, { signed = false } = {}) {
  const text = writeChartNumber(Math.abs(number), values);
  const zero = readsAsZero(number, values);
  const sign = number < 0 && !zero ? "−" : signed && !zero ? "+" : "";
  return `${sign}${text}`;
}

const withUnit = (text, values) =>
  values.unit ? `${text} ${values.unit}` : text;

/** An x value as a reader reads it: `2026-06` is "Jun 2026", `2026-06-12` is "12 Jun 2026". */
export function formatChartX(x, type, writing) {
  if (x === null || x === undefined) return "";
  if (type === "date") return writeChartDate(String(x), writing);
  return type === "number" && typeof x === "number" && hasWriting(writing)
    ? formatChartNumber(x, { ...writing, decimals: decimalsOf(x) })
    : plainName(String(x));
}

/** From one x value to another: in one year the year stands once, as in "Jan–Jun 2026". */
function formatChartSpan(from, to, type, writing) {
  const start = formatChartX(from, type, writing);
  const end = formatChartX(to, type, writing);
  // Two dates of one quarter or year, written by quarter or year, read the same.
  if (from === to || start === end) return start;
  const year = / \d{4}$/.exec(end)?.[0];
  return type === "date" && year && start.endsWith(year)
    ? `${start.slice(0, -year.length)}–${end}`
    : `${start}–${end}`;
}

const xColumnOf = (chart) =>
  chart.data.columns.find((column) => column.key === chart.encoding.x);

/** DG-559: how the chart's x values are written. */
export function xWriting(chart) {
  const format = xColumnOf(chart)?.format;
  return {
    ...(format ? { format } : {}),
    ...(chart.language ? { language: chart.language } : {}),
  };
}

/** The series a figure of one series is about: the named one, else the first. */
const namedSeries = (chart, key) => {
  const all = chartSeries(chart);
  return key === undefined || key === null
    ? all[0]
    : all.find((item) => item.key === key);
};

/**
 * The series the figure is about, when it is about one. With `at`, the one it is about while
 * the reader points at that x value: the lowest there may be another series.
 */
export function figureSeriesKey(whole, name, options = {}) {
  const chart = readAt(whole, options.at);
  if (SERIES_FIGURE_VALUES.includes(name))
    return namedSeries(chart, options.series)?.key ?? null;
  const values =
    options.at === undefined
      ? (options.values ?? computeChartValues(chart))
      : computeChartValues(chartAt(chart, options.at, name === "largest-gain"));
  if (name === "lowest-last") return values.lowest?.key ?? null;
  if (name === "highest-last") return values.highest?.key ?? null;
  if (name === "largest-gain") return values.gain?.key ?? null;
  return null;
}

/**
 * The chart with only the rows a figure reads while the reader points at `at`: the rows there,
 * or (`running`) every row up to there of the series that have a value there. On a text axis
 * the order of the categories says nothing, so a running figure keeps every row.
 */
function chartAt(chart, at, running) {
  const type = xColumnOf(chart)?.type;
  if (running && type === "text") return chart;
  const index = chart.data.columns.findIndex(
    (column) => column.key === chart.encoding.x,
  );
  const order = new Map();
  for (const row of chart.data.rows)
    if (row[index] !== null && !order.has(row[index]))
      order.set(row[index], order.size);
  const end = order.get(at);
  const rows = chart.data.rows.filter((row) => {
    const place = order.get(row[index]);
    return running ? place !== undefined && place <= end : place === end;
  });
  return { ...chart, data: { ...chart.data, rows } };
}

/** `latest`, `change`, `peak` or `total` of one series. */
function seriesFigure(chart, name, values, key, at) {
  const series = namedSeries(chart, key);
  const words = chartWords(chart.language);
  if (!series || series.points.length === 0)
    return { value: null, label: words.noData };
  const { name: called } = series;
  const column = xColumnOf(chart);
  const writing = xWriting(chart);
  const x = (value) => formatChartX(value, column?.type, writing);
  const pointed =
    at !== undefined && !(name !== "latest" && column?.type === "text");
  const points = pointed
    ? (chartSeries(chartAt(chart, at, true)).find(
        (item) => item.key === series.key,
      )?.points ?? [])
    : series.points;
  const unit = seriesUnit(chart, series.key);
  const written = { ...values, ...seriesFormat(chart, series.key) };
  const number = (value) =>
    withUnit(formatChartNumber(value, written), { unit });
  const first = points[0];
  if (name === "latest") {
    const last =
      at === undefined
        ? series.points.at(-1)
        : series.points.findLast((point) => point.x === at);
    return {
      value: last ? number(last.y) : null,
      label: `${series.name}, ${x(last ? last.x : at)}`,
    };
  }
  const last = points.at(-1);
  // The reader points before the series' first value.
  if (!first) return { value: null, label: `${series.name}, ${x(at)}` };
  const span = (to) => formatChartSpan(first.x, to, column?.type, writing);
  if (name === "change") {
    // A change to a point without a value is not known.
    const known = !pointed || last.x === at;
    return {
      value: known
        ? withUnit(
            formatChartNumber(last.y - first.y, written, { signed: true }),
            { unit: differenceUnit(unit, chart.language) },
          )
        : null,
      label: sayChart(words.change, {
        name: called,
        span: span(known ? last.x : at),
      }),
    };
  }
  if (name === "total")
    return {
      value: number(points.reduce((sum, point) => sum + point.y, 0)),
      label: sayChart(words.total, { name: called, span: span(last.x) }),
    };
  const peak = extreme(points, (point) => point.y, -1);
  return {
    value: number(peak.y),
    label: sayChart(pointed ? words.peakUntil : words.peak, {
      name: called,
      at: x(at),
      x: x(peak.x),
    }),
  };
}

/** The value of a named series (`lowest`, `highest`, `gain`), in that series' own format. */
const writeNamed = (item, values, options) =>
  formatChartNumber(
    item.value,
    item.format ? { ...values, format: item.format } : values,
    options,
  );

/**
 * One figure: the value as text and the line under it; `value` null when not computable. With
 * `at`, an x value of the data, the figure as it stood there (DG-562, the shared hover).
 */
export function chartFigure(whole, name, options = {}) {
  const chart = readAt(whole, options.at);
  // DG-557: shares of different periods do not add up; the total is the one of the amounts.
  if (name === "total" && chart.amounts)
    return chartFigure(chart.amounts, name, { ...options, values: undefined });
  const resting = options.values ?? computeChartValues(chart, options);
  const { at } = options;
  if (SERIES_FIGURE_VALUES.includes(name))
    return seriesFigure(chart, name, resting, options.series, at);
  const running = name === "largest-gain";
  const pointed =
    at !== undefined && !(running && xColumnOf(chart)?.type === "text");
  // The decimals stay the whole chart's, so a figure does not change its format on the way.
  const values = pointed
    ? {
        ...computeChartValues(chartAt(chart, at, running), options),
        decimals: resting.decimals,
      }
    : resting;
  const when = pointed
    ? formatChartX(at, xColumnOf(chart)?.type, xWriting(chart))
    : "";
  const words = chartWords(chart.language);
  const word = (text) => (pointed ? `${text}, ${when}` : text);
  const number = (value, options) =>
    withUnit(formatChartNumber(value, values, options), values);
  const named = (item) =>
    withUnit(writeNamed(item, values), { unit: seriesUnit(chart, item.key) });
  if (name === "below-count") {
    const known = values.below && (!pointed || values.average);
    return {
      value: known ? String(values.below.count) : null,
      label: values.reference
        ? word(
            sayChart(words.belowCount, {
              count: pointed ? resting.series.count : values.series.count,
              line: values.reference.label || words.referenceLine,
              value: number(values.reference.value),
            }),
          )
        : words.noReferenceLine,
    };
  }
  if (name === "lowest-last")
    return {
      value: values.lowest ? named(values.lowest) : null,
      label: values.lowest
        ? `${word(words.lowest)}: ${values.lowest.name}`
        : words.noData,
    };
  if (name === "highest-last")
    return {
      value: values.highest ? named(values.highest) : null,
      label: values.highest
        ? `${word(words.highest)}: ${values.highest.name}`
        : words.noData,
    };
  if (name === "average-last")
    return {
      value: values.average ? number(values.average.last) : null,
      label: !values.average
        ? words.noData
        : pointed
          ? word(words.average)
          : words.averageLast,
    };
  if (name === "largest-gain")
    return {
      value: values.gain
        ? withUnit(writeNamed(values.gain, values, { signed: true }), {
            unit: differenceUnit(
              seriesUnit(chart, values.gain.key),
              chart.language,
            ),
          })
        : null,
      label: values.gain
        ? `${pointed ? sayChart(words.largestGainUntil, { at: when }) : words.largestGain}: ${values.gain.name}`
        : words.noData,
    };
  return { value: null, label: "" };
}

/** The text a placeholder stands for now, or null when it has no value. */
function placeholderText(name, values) {
  const number = (value) =>
    value === undefined || value === null
      ? null
      : formatChartNumber(value, values);
  const named = (item, options) =>
    item ? writeNamed(item, values, options) : null;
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
      return named(values.lowest);
    case "highest.name":
      return values.highest?.name ?? null;
    case "highest.value":
      return named(values.highest);
    case "average.last":
      return number(values.average?.last);
    case "gain.name":
      return values.gain?.name ?? null;
    case "gain.value":
      return named(values.gain, { signed: true });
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
