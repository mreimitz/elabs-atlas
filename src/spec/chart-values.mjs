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
 *   DG-563: `largest` and `smallest` are single drawn values, `latest`, `change` and `gap` the last
 *   value of one series (the emphasised one, else the first), `contributor` what adds most to the
 *   sum. `change.text` and `gap.text` are whole phrases, so they stay true when a value turns.
 *   DG-565: `driver` the largest driver of a driver tree (chart-tree.mjs, `largestDriver`): its
 *   name, how far its own change moved the top item (signed) and the top item's name.
 * - `headlineSuggestions(chart, { step? })` DG-563: at most four headlines the data supports now,
 *   `[{ text, reads }]`: the text with placeholders, so it stays true when the data changes, and
 *   how it reads now. Each is offered only when every value in it has one.
 * - `decimalsOf(number)` the decimals a number has of its own, three at most.
 * - `formatChartNumber(number, values)` a number written with the chart's decimals, and in its
 *   format and language when `values` has them.
 */
import {
  CHART_PLACEHOLDERS,
  PANEL_PLACEHOLDERS,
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
import { isCardChart } from "./chart-card-source.mjs";
import { sharesChart } from "./chart-shares.mjs";
import { TREE_FORM, largestDriver, treeOfChart } from "./chart-tree.mjs";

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
 * and (DG-566) on a filled map, at the region its `at.x` names; a target (DG-563) on lines and
 * bars; every form not named here draws no mark.
 */
const MARK_KINDS = {
  line: ["reference-line", "range", "note", "target"],
  area: ["reference-line", "range"],
  bar: ["reference-line", "range", "target"],
  stream: ["range"],
  scale: ["reference-line", "range"],
  choropleth: ["note"],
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
 * of its own shows the chart's `window` (DG-556). `open` names the driver tree's items whose
 * children show; null for the whole tree (DG-565).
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
    open: state?.open ?? null,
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

/** A share or a rate in percent: whole numbers, one decimal under 10. */
function writePercent(number, language) {
  const rounded = Number(number.toFixed(number < 10 ? 1 : 0));
  return writeChartNumber(rounded, {
    ...(language ? { language } : {}),
    decimals: decimalsOf(rounded),
  });
}

const sumOf = (points) => points.reduce((sum, point) => sum + point.y, 0);

/**
 * DG-563: what adds most to the sum of the chart: the series with the largest total or, with one
 * series, the x value (a step of a waterfall) with the largest amount in either direction.
 * Percents add up only where the form shows a whole; a sum with negative parts has no shares.
 */
function largestContributor(whole, atText) {
  // The shares of different periods do not add up; their amounts do.
  const chart = whole.amounts ?? whole;
  const series = chartSeries(chart).filter((item) => item.points.length > 0);
  const unit = sharedUnit(chart);
  if (
    unit === undefined ||
    (unit?.trim() === "%" &&
      !chartForm(chart.form)?.questions.includes("whole"))
  )
    return null;
  const parts =
    chartSeries(chart).length > 1
      ? series.map((item) => ({
          key: item.key,
          name: item.name,
          value: sumOf(item.points),
        }))
      : (series[0]?.points ?? []).map((point) => ({
          key: series[0].key,
          name: atText(point.x),
          value: point.y,
        }));
  const largest = extreme(parts, (part) => Math.abs(part.value), -1);
  if (!largest) return null;
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  return {
    ...largest,
    share:
      total > 0 && parts.every((part) => part.value >= 0)
        ? (largest.value / total) * 100
        : null,
    ...seriesFormat(chart, largest.key),
  };
}

/** The unit all value columns share, null without one; undefined when they have different ones. */
function sharedUnit(chart) {
  const units = chart.encoding.y.map(
    (key) =>
      chart.data.columns.find((column) => column.key === key)?.unit ?? null,
  );
  return units.every((unit) => unit === units[0]) ? units[0] : undefined;
}

/**
 * DG-563: what the text values say beside the series' last values: the largest and the smallest
 * single value drawn, the last value, change and gap to the reference line of one series (the
 * emphasised one, else the first), and the largest contributor. X values are kept as written.
 */
function textValues(
  chart,
  series,
  { line, subjectKey, subjectPoint, decimals },
) {
  const { language } = chart;
  const words = chartWords(language);
  const type = xColumnOf(chart)?.type;
  const atText = (x) => formatChartX(x, type, xWriting(chart));
  const drawn = series.filter((item) => item.points.length > 0);
  const single = series.length === 1;
  const point = (item, at) => ({
    key: item.key,
    name: single ? atText(at.x) : item.name,
    value: at.y,
    at: atText(at.x),
    ...seriesFormat(chart, item.key),
  });
  // Values of different units have no largest one among them.
  const all =
    sharedUnit(chart) === undefined
      ? []
      : drawn.flatMap((item) => item.points.map((at) => ({ item, at })));
  const pointAt = (found) => (found ? point(found.item, found.at) : null);
  const subject = drawn.find((item) => item.key === subjectKey) ?? drawn[0];
  const first = subject?.points[0];
  const last = subject?.points.at(-1);
  const unit = subject ? seriesUnit(chart, subject.key) : null;
  const format = subject ? seriesFormat(chart, subject.key) : {};
  const writing = { decimals, ...(language ? { language } : {}), ...format };
  const size = (number) =>
    withUnit(formatChartNumber(Math.abs(number), writing), {
      unit: differenceUnit(unit, language),
    });
  const changed =
    subject && subject.points.length > 1 ? last.y - first.y : null;
  // DG-563: with one point set apart, the gap is that point's.
  const distance =
    subject && line ? (subjectPoint?.value ?? last.y) - line.value : null;
  return {
    largest: pointAt(extreme(all, (item) => item.at.y, -1)),
    smallest: pointAt(extreme(all, (item) => item.at.y)),
    latest: subject ? { ...point(subject, last), name: subject.name } : null,
    change:
      changed === null
        ? null
        : {
            key: subject.key,
            value: changed,
            // The change of a percent is counted in points, not in percent of a percent.
            percent:
              first.y === 0 || unit?.trim() === "%"
                ? null
                : (Math.abs(changed) / Math.abs(first.y)) * 100,
            from: atText(first.x),
            text: readsAsZero(changed, writing)
              ? words.unchanged
              : sayChart(changed > 0 ? words.rose : words.fell, {
                  size: size(changed),
                }),
            ...format,
          },
    gap:
      distance === null
        ? null
        : {
            key: subject.key,
            value: distance,
            text: sayChart(
              readsAsZero(distance, writing)
                ? words.atLine
                : distance > 0
                  ? words.aboveLine
                  : words.belowLine,
              {
                distance: size(distance),
                line: line.label || words.referenceLine,
              },
            ),
            ...format,
          },
    contributor: largestContributor(chart, atText),
    // One series: its values are the things a reader counts.
    points:
      single && drawn.length > 0
        ? {
            count: drawn[0].points.length,
            below: line
              ? drawn[0].points.filter((at) => at.y < line.value).length
              : null,
          }
        : null,
  };
}

/**
 * DG-563: what the emphasis sets apart. `keys` the series drawn in colour (data order), `marks`
 * the single points `{ series, x, value }` (`series` null: every point at that x of a chart with
 * more series), `point` the one point when exactly one is set apart, `at` its x as written.
 */
function emphasisMarks(
  chart,
  series,
  emphasis,
  { below, highest, measured, driver },
) {
  const type = xColumnOf(chart)?.type;
  const atText = (x) => formatChartX(x, type, xWriting(chart));
  const single = series.length === 1;
  const byKey = new Map(series.map((item) => [item.key, item]));
  const valueAt = (item, x) =>
    item?.points.find((at) => at.y !== null && at.x === x)?.y ?? null;
  const whole = new Set();
  const marks = [];
  const add = (key, x) => {
    if (key === null && single) key = series[0].key;
    const value = key === null ? null : valueAt(byKey.get(key), x);
    if (key === null) {
      if (!series.some((item) => valueAt(item, x) !== null)) return;
    } else if (value === null) return;
    if (!marks.some((mark) => mark.series === key && mark.x === x))
      marks.push({ series: key, x, value });
  };
  if (emphasis.mode === "pick" && emphasis.picks) {
    for (const pick of emphasis.picks)
      if (pick.x === null) {
        if (byKey.has(pick.series)) whole.add(pick.series);
      } else add(pick.series, pick.x);
  } else if (emphasis.mode === "pick") {
    if (byKey.has(emphasis.pick)) whole.add(emphasis.pick);
  } else if (emphasis.mode === "rule") {
    const rule = emphasis.rule;
    const all =
      sharedUnit(chart) === undefined
        ? []
        : series.flatMap((item) =>
            item.points
              .filter((at) => at.y !== null)
              .map((at) => ({ key: item.key, at })),
          );
    if (rule === "largest-driver") {
      // DG-565: the item of a driver tree whose own change moves the top item most.
      if (driver) add(null, driver.name);
    } else if (rule === "largest" || rule === "smallest") {
      const found = extreme(
        all,
        (item) => item.at.y,
        rule === "largest" ? -1 : 1,
      );
      if (found) add(found.key, found.at.x);
    } else if (rule === "latest") {
      const order = new Map();
      const xIndex = chart.data.columns.findIndex(
        (column) => column.key === chart.encoding.x,
      );
      for (const [index, row] of chart.data.rows.entries())
        order.set(row[xIndex], index);
      const last = extreme(
        series.flatMap((item) =>
          item.points.filter((at) => at.y !== null).map((at) => at.x),
        ),
        (x) => order.get(x) ?? -1,
        -1,
      );
      if (last !== null) add(null, last);
    } else {
      const item =
        rule === "furthest-below-reference"
          ? below
            ? extreme(below, (entry) => entry.last)
            : null
          : rule === "highest-last"
            ? highest
            : extreme(
                measured,
                (entry) => Math.abs(entry.last - entry.first),
                -1,
              );
      if (item) whole.add(item.key);
    }
  }
  const held = new Set([
    ...whole,
    ...marks.map((mark) => mark.series).filter((key) => key !== null),
  ]);
  const keys = series.map((item) => item.key).filter((key) => held.has(key));
  const one = whole.size === 0 && marks.length === 1 ? marks[0] : null;
  const point =
    one && one.series !== null
      ? {
          key: one.series,
          name: single ? atText(one.x) : byKey.get(one.series).name,
          value: one.value,
          at: atText(one.x),
          ...seriesFormat(chart, one.series),
        }
      : null;
  const name = point
    ? point.name
    : one
      ? atText(one.x)
      : keys.length > 0
        ? byKey.get(keys[0]).name
        : marks.length > 0
          ? atText(marks[0].x)
          : null;
  return { keys, marks, name, point, at: one ? atText(one.x) : null };
}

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
  const driven =
    chart.form === TREE_FORM ? largestDriver(treeOfChart(chart)) : null;
  const driver = driven
    ? {
        key: driven.name,
        name: driven.name,
        value: driven.effect,
        top: driven.top,
        ...seriesFormat(chart, chart.encoding.y[0]),
      }
    : null;

  const marked = emphasisMarks(chart, series, state.emphasis, {
    below,
    highest,
    measured,
    driver,
  });
  const emphasised = series.find((item) => item.key === marked.keys[0]) ?? null;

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
    driver,
    emphasis: {
      mode: state.emphasis.mode,
      key: emphasised?.key ?? null,
      keys: marked.keys,
      marks: marked.marks,
      name: marked.name,
      point: marked.point,
      at: marked.at,
    },
    ...textValues(chart, series, {
      line,
      subjectKey: emphasised?.key,
      subjectPoint: marked.point,
      decimals,
    }),
  };
}

/** The panel names in drawing order; empty when the chart is not split. */
export function chartPanels(chart, options = {}) {
  const { rows } = windowChart(chart).data;
  const { panels } = resolveChartState(chart, options.step);
  if (!panels) return [];
  // DG-563: without `by`, one panel per series; the baseline is drawn in all, a panel of none.
  const by = chart.data.columns.findIndex((column) => column.key === panels.by);
  const names = (
    by < 0
      ? chartSeries(chart).map((item) => item.key)
      : [...new Set(chart.data.rows.map((row) => row[by]))]
  ).filter((name) => name !== panels.baseline);
  if (panels.order === "data") return names;
  const shown = by < 0 ? chartSeries(chart, rows) : [];
  // A panel's last value: the mean of the last values of the series drawn in it.
  const last = new Map(
    names.map((name) => {
      const lasts = (
        by < 0
          ? shown.filter((item) => item.key === name)
          : chartSeries(
              chart,
              rows.filter((row) => row[by] === name),
            )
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

/**
 * DG-563: the values of one panel, for its title: computed from that panel's data alone (its rows
 * of the `by` column, or its one series), with `panel.name` the panel's name as its title writes it.
 * The baseline drawn behind it is not part of them.
 */
export function panelChartValues(chart, panel, options = {}) {
  const { panels } = resolveChartState(chart, options.step);
  const index = (key) =>
    chart.data.columns.findIndex((column) => column.key === key);
  const by = panels ? index(panels.by) : -1;
  const series = index(chart.encoding.series);
  const at = by >= 0 ? by : series;
  const own = {
    ...chart,
    data:
      at >= 0
        ? {
            ...chart.data,
            rows: chart.data.rows.filter((row) => row[at] === panel),
          }
        : chart.data,
    // Wide data: the panel is one value column.
    encoding:
      at < 0 && chart.encoding.y.includes(panel)
        ? { ...chart.encoding, y: [panel] }
        : chart.encoding,
  };
  return {
    ...computeChartValues(own, options),
    panel: { name: options.name ?? String(panel) },
  };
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

/** A figure about one series (`SERIES_FIGURE_VALUES`). */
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
  if (name === "gap") {
    const line = values.reference;
    const from = pointed
      ? points.findLast((point) => point.x === at)
      : series.points.at(-1);
    return line
      ? {
          value: from
            ? withUnit(
                formatChartNumber(from.y - line.value, written, {
                  signed: true,
                }),
                { unit: differenceUnit(unit, chart.language) },
              )
            : null,
          label: sayChart(words.gap, {
            name: called,
            line: line.label || words.referenceLine,
            value: number(line.value),
          }),
        }
      : { value: null, label: words.noReferenceLine };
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
  const low = name === "low";
  const found = extreme(points, (point) => point.y, low ? 1 : -1);
  const template = low
    ? pointed
      ? words.lowUntil
      : words.low
    : pointed
      ? words.peakUntil
      : words.peak;
  return {
    value: number(found.y),
    label: sayChart(template, { name: called, at: x(at), x: x(found.x) }),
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
  if (name === "contributor") {
    // What made up most of the sum is a fact of all of the data, also while the reader points.
    const { contributor } = resting;
    return {
      value: !contributor
        ? null
        : contributor.share === null
          ? withUnit(writeNamed(contributor, resting, { signed: true }), {
              unit: sharedUnit(chart.amounts ?? chart),
            })
          : `${writePercent(contributor.share, chart.language)} %`,
      label: contributor
        ? `${words.largestPart}: ${contributor.name}`
        : words.noData,
    };
  }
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
  const percent = (value) =>
    value === undefined || value === null
      ? null
      : writePercent(value, values.language);
  // The member of `values` the placeholder reads: `largest` of `largest.name`.
  const of = name.slice(0, name.indexOf("."));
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
    case "emphasis.value":
      return named(values.emphasis.point);
    case "emphasis.at":
      return values.emphasis.at;
    case "largest.name":
    case "smallest.name":
    case "latest.name":
    case "contributor.name":
      return values[of]?.name || null;
    case "largest.value":
    case "smallest.value":
    case "latest.value":
    case "contributor.value":
      return named(values[of]);
    case "largest.at":
    case "smallest.at":
    case "latest.at":
      return values[of]?.at || null;
    case "change.value":
    case "gap.value":
      return named(values[of], { signed: true });
    case "change.text":
    case "gap.text":
      return values[of]?.text ?? null;
    case "change.percent":
      return percent(values.change?.percent);
    case "change.from":
      return values.change?.from || null;
    case "contributor.share":
      return percent(values.contributor?.share);
    case "values.count":
      return values.points?.count.toString() ?? null;
    case "values.below":
      return values.points?.below?.toString() ?? null;
    case "driver.name":
      return values.driver?.name ?? null;
    case "driver.effect":
      return named(values.driver, { signed: true });
    case "driver.top":
      return values.driver?.top ?? null;
    case "panel.name":
      return values.panel?.name ?? null;
    default:
      return null;
  }
}

/**
 * DG-563: headlines made by rule from the data and the emphasis, in the chart's language; no
 * model is called. Each names its numbers by placeholder and says a change or a gap with the
 * phrase that turns with the data ("rose by", "fell by"), so it is true for the data it is
 * offered for and stays true when that changes. What the emphasis sets apart comes first; a
 * change, a last value and the gap to the line only where the x values have an order (dates or
 * numbers), since the last of a list of names is no result. Only forms whose values are amounts
 * of series get them: a rank, a delta, a range, a distribution or a map says something else.
 * DG-565: a driver tree gets one, naming its largest driver.
 */
export function headlineSuggestions(chart, options = {}) {
  const tree = chart.form === TREE_FORM;
  if (isCardChart(chart) || !(tree || SUGGESTING_FORMS.has(chart.form)))
    return [];
  const values = computeChartValues(chart, options);
  const words = chartWords(chart.language);
  // DG-565: a driver tree says what moved its top item most.
  if (tree) return offerHeadlines([words.suggestDriver], values);
  const x = chart.data.columns.find(
    (column) => column.key === chart.encoding.x,
  );
  const ordered = x?.type === "date" || x?.type === "number";
  const many = values.series.count > 1;
  const reference = values.reference !== null;
  const candidates = [
    values.emphasis.point &&
      (many ? words.suggestPoint : words.suggestPointOne),
    ordered && words.suggestChange,
    ordered && reference && words.suggestGap,
    reference &&
      (many
        ? ordered && (values.below?.count ?? 0) > 0 && words.suggestBelow
        : (values.points?.below ?? 0) > 0 && words.suggestBelowOne),
    many ? words.suggestLargest : words.suggestLargestOne,
    // A share of the total says something only where the form shows a whole.
    chartForm(chart.form)?.questions.includes("whole") &&
      values.contributor?.share != null &&
      words.suggestContributor,
  ];
  return offerHeadlines(candidates, values);
}

/** The candidate headlines whose every value has one now, as `{ text, reads }`. */
function offerHeadlines(candidates, values) {
  const offered = [];
  for (const text of candidates) {
    if (!text || offered.length === SUGGESTIONS_MAX) continue;
    const { text: reads, unresolved } = fillChartText(text, values);
    if (unresolved.length === 0) offered.push({ text, reads });
  }
  return offered;
}
const SUGGESTING_FORMS = new Set([
  "line",
  "area",
  "stacked-area",
  "stream",
  "area-against-threshold",
  "columns",
  "bars",
  "ranked-bars",
  "grouped-bars",
  "stacked-bars",
  "bars-against-reference",
  "pie",
  "donut",
  "treemap",
  "unit-chart",
]);
/** The most headlines `headlineSuggestions` offers. */
export const SUGGESTIONS_MAX = 4;

/**
 * Fills the value placeholders of a text. A placeholder with no value now (no reference line
 * shown, nothing emphasised, no data) or with an unknown name stays as written and is listed
 * once in `unresolved`.
 */
export function fillChartText(text, values) {
  const unresolved = [];
  // DG-563: the values of one panel also name it.
  const known = values.panel ? PANEL_PLACEHOLDERS : CHART_PLACEHOLDERS;
  const filled = String(text ?? "").replace(
    PLACEHOLDER_PATTERN,
    (whole, name) => {
      const value = known.includes(name) ? placeholderText(name, values) : null;
      if (value !== null) return value;
      if (!unresolved.includes(name)) unresolved.push(name);
      return whole;
    },
  );
  return { text: filled, unresolved };
}
