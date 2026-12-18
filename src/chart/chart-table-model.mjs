/**
 * DG-564: the table form, one row per x value, its columns numbers, changes, bars, small lines,
 * target bars and states. Pure and React free: the same chart, step and size always give the
 * same table, so every cell is tested without a browser (scripts/tests/chart-table.test.mjs).
 * `chart-table-view.tsx` draws the result.
 *
 * Exports
 * - `tableColumns(chart)` the columns the table draws, the row name not counted: the authored
 *   ones, else one number column per value column; with a series column one per series.
 * - `tableColumnLabel(chart, column)` the name a column is headed with.
 * - `tableDrawing(chart, options)` what is drawn at `options.size` (`full`, `column`, `phone`)
 *   and `options.step`: `{ columns, rows, cards, description }`, every text written.
 *
 * Rules (docs/chart-format.md, "table")
 * - The row name stands first. The rows keep the order of the data unless the table is sorted;
 *   a row without a value in the sorted column goes last.
 * - Bars and target bars of one column share one scale from zero; a small line is scaled per
 *   row, so it shows the shape of that row's course, and its last value is written beside it.
 * - The emphasis sets apart a row (`{ x }`), a column (`{ series }`) or one cell (both). What is
 *   set apart is tinted; nothing else is greyed.
 * - `phone: hide` leaves a column out on a phone, `column: hide` in a text column. With
 *   `narrow: cards` a phone shows each row as a card of all its columns.
 */
import { chartWords, sayChart } from "../spec/chart-language.mjs";
import { defaultTableWidth } from "../spec/chart-table.mjs";
import {
  computeChartValues,
  decimalsOf,
  formatChartNumber,
  formatChartX,
  readsAsZero,
  resolveChartState,
  windowChart,
  xWriting,
} from "../spec/chart-values.mjs";

/** The least width of a column of each width, and of the row names, in pixels. */
export const TABLE_COLUMN_PX = Object.freeze({
  narrow: 72,
  medium: 120,
  wide: 200,
});
export const TABLE_NAME_PX = 96;

/** The tones a cell is drawn in. */
export const TABLE_TONES = Object.freeze([
  "positive",
  "warning",
  "negative",
  "neutral",
]);

const indexOf = (chart, key) =>
  chart.data.columns.findIndex((column) => column.key === key);
const columnOf = (chart, key) =>
  chart.data.columns.find((column) => column.key === key) ?? null;

/** The number a cell holds, or null. */
const numberIn = (value) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/** The columns the table draws, the row name not counted. */
export function tableColumns(chart) {
  if (chart.encoding.series !== null)
    return seriesNames(chart).map((name) => ({
      kind: "number",
      key: name,
      label: name,
      width: defaultTableWidth("number"),
      phone: "show",
      column: "show",
      series: true,
    }));
  const authored = chart.table?.columns;
  if (authored) return authored.map((column) => ({ ...column, series: false }));
  return chart.encoding.y.map((key) => ({
    kind: "number",
    key,
    target: null,
    good: null,
    near: 0,
    label: null,
    width: defaultTableWidth("number"),
    phone: "show",
    column: "show",
    series: false,
  }));
}

/** The values of the series column, each once, in the order of the data. */
function seriesNames(chart) {
  const at = indexOf(chart, chart.encoding.series);
  const names = [];
  for (const row of chart.data.rows)
    if (row[at] !== null && !names.includes(String(row[at])))
      names.push(String(row[at]));
  return names;
}

/** The rows of the table: one per x value, its cells by column key. */
function tableRows(chart) {
  const x = indexOf(chart, chart.encoding.x);
  const rows = new Map();
  const rowOf = (name) => {
    if (!rows.has(name)) rows.set(name, { x: name, values: new Map() });
    return rows.get(name);
  };
  if (chart.encoding.series === null) {
    for (const row of chart.data.rows) {
      if (row[x] === null || rows.has(row[x])) continue;
      const entry = rowOf(row[x]);
      chart.data.columns.forEach((column, index) =>
        entry.values.set(column.key, row[index]),
      );
    }
    return [...rows.values()];
  }
  const by = indexOf(chart, chart.encoding.series);
  const y = indexOf(chart, chart.encoding.y[0]);
  for (const row of chart.data.rows) {
    if (row[x] === null || row[by] === null) continue;
    const entry = rowOf(row[x]);
    if (!entry.values.has(String(row[by])))
      entry.values.set(String(row[by]), row[y]);
  }
  return [...rows.values()];
}

/** The keys of the data a column draws. */
function keysOf(column) {
  if (column.kind === "line")
    return [...column.values, ...(column.compare ?? [])];
  return typeof column.target === "string"
    ? [column.key, column.target]
    : [column.key];
}

/** How a column's numbers are written: its own column's decimals, format, unit and language. */
function writingOf(chart, column, rows) {
  const key = column.kind === "line" ? column.values[0] : column.key;
  const source = column.series
    ? columnOf(chart, chart.encoding.y[0])
    : columnOf(chart, key);
  const keys = column.kind === "line" ? column.values : [key];
  let decimals = 0;
  for (const row of rows)
    for (const name of keys) {
      const value = numberIn(row.values.get(name));
      if (value !== null) decimals = Math.max(decimals, decimalsOf(value));
    }
  return {
    decimals,
    unit: source?.unit ?? null,
    ...(source?.format ? { format: source.format } : {}),
    ...(chart.language ? { language: chart.language } : {}),
  };
}

const withUnit = (text, unit) => (unit ? `${text} ${unit}` : text);

/** The label of a column: its own, else its data column's. */
function labelOf(chart, column, words) {
  if (column.label) return column.label;
  if (column.series) return column.key;
  if (column.kind === "line") return words.tableTrend;
  if (column.kind === "status") return words.tableStatus;
  return columnOf(chart, column.key)?.label ?? column.key;
}

/** The name of a table column as the table heads it, in the chart's language. */
export const tableColumnLabel = (chart, column) =>
  labelOf(chart, column, chartWords(chart.language));

/** Where `value` stands on a scale from `low` to `high`, from 0 to 1. */
const fraction = (value, low, high) =>
  high === low ? 0.5 : (value - low) / (high - low);

/** The scale every bar of one column shares: from zero to the furthest value. */
function barScale(column, rows) {
  let low = 0;
  let high = 0;
  for (const row of rows) {
    const values = [numberIn(row.values.get(column.key))];
    if (column.kind === "target")
      values.push(
        typeof column.target === "number"
          ? column.target
          : numberIn(row.values.get(column.target)),
      );
    for (const value of values)
      if (value !== null) {
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
  }
  return { low, high };
}

/** The target of a row, a number or the value of the target column. */
const targetOf = (column, row) =>
  typeof column.target === "number"
    ? column.target
    : numberIn(row.values.get(column.target));

/** The state of a value against its target: met, near (missed by `near` at most) or missed. */
function stateOf(value, target, good, near) {
  if (value === null || target === null) return null;
  const short = good === "down" ? value - target : target - value;
  if (short <= 0) return "met";
  return short <= near ? "near" : "missed";
}

const STATE_TONES = { met: "positive", near: "warning", missed: "negative" };

/** One cell of a row. */
function cellOf(chart, column, row, context) {
  const { writing, scale, words } = context;
  const write = (value, options) =>
    withUnit(formatChartNumber(value, writing, options), writing.unit);
  if (column.kind === "text") {
    const value = row.values.get(column.key);
    return {
      kind: "text",
      text: value === null || value === undefined ? "" : String(value),
    };
  }
  const value =
    column.kind === "line" ? null : numberIn(row.values.get(column.key));
  if (column.kind === "number")
    return { kind: "number", value, text: value === null ? "" : write(value) };
  if (column.kind === "change") {
    // A change that reads as zero at the column's decimals has no arrow.
    const direction =
      value === null || readsAsZero(value, writing)
        ? "flat"
        : value > 0
          ? "up"
          : "down";
    const tone =
      column.good === null || direction === "flat"
        ? "neutral"
        : direction === column.good
          ? "positive"
          : "negative";
    return {
      kind: "change",
      value,
      text: value === null ? "" : write(value, { signed: true }),
      direction: value === null ? null : direction,
      tone,
    };
  }
  if (column.kind === "bar")
    return {
      kind: "bar",
      value,
      text: value === null ? "" : write(value),
      zero: fraction(0, scale.low, scale.high),
      at: value === null ? null : fraction(value, scale.low, scale.high),
    };
  if (column.kind === "target") {
    const target = targetOf(column, row);
    const state = stateOf(value, target, "up", 0);
    return {
      kind: "target",
      value,
      target,
      text:
        value === null
          ? ""
          : target === null
            ? write(value)
            : sayChart(words.ofTarget, {
                value: write(value),
                target: write(target),
              }),
      zero: fraction(0, scale.low, scale.high),
      at: value === null ? null : fraction(value, scale.low, scale.high),
      targetAt:
        target === null ? null : fraction(target, scale.low, scale.high),
      met: state === null ? null : state === "met",
    };
  }
  if (column.kind === "status") {
    const target = targetOf(column, row);
    const state = stateOf(value, target, column.good ?? "up", column.near ?? 0);
    const said = {
      met: words.onTarget,
      near: words.nearTarget,
      missed: words.offTarget,
    };
    return {
      kind: "status",
      value,
      state,
      tone: state === null ? "neutral" : STATE_TONES[state],
      text: state === null ? "" : said[state],
    };
  }
  return lineCell(column, row, write, words);
}

/** A small line: its points, scaled per row, the comparison line on the same scale. */
function lineCell(column, row, write, words) {
  const read = (keys) => keys.map((key) => numberIn(row.values.get(key)));
  const values = read(column.values);
  const compare = column.compare ? read(column.compare) : null;
  const known = [...values, ...(compare ?? [])].filter(
    (value) => value !== null,
  );
  const low = Math.min(...known);
  const high = Math.max(...known);
  const points = (list) =>
    list.map((value, index) =>
      value === null
        ? null
        : [
            index / (list.length - 1),
            known.length ? fraction(value, low, high) : 0.5,
          ],
    );
  const present = values.filter((value) => value !== null);
  const first = present[0] ?? null;
  const last = present.at(-1) ?? null;
  return {
    kind: "line",
    value: last,
    points: points(values),
    compare: compare ? points(compare) : null,
    text: last === null ? "" : write(last),
    said:
      first === null
        ? ""
        : sayChart(words.lineFromTo, { from: write(first), to: write(last) }),
  };
}

/** What the emphasis sets apart: rows by x, columns by series key, cells by both. */
function setApart(chart, step) {
  const state = resolveChartState(windowChart(chart), step);
  const emphasis = state.emphasis;
  const rows = new Set();
  const series = new Set();
  const cells = new Set();
  const cell = (key, x) => `${key}\u0000${x}`;
  if (emphasis.mode === "pick" && emphasis.picks) {
    for (const pick of emphasis.picks)
      if (pick.x === null || pick.x === undefined) series.add(pick.series);
      else if (pick.series === null || pick.series === undefined)
        rows.add(pick.x);
      else cells.add(cell(pick.series, pick.x));
  } else if (emphasis.mode === "pick") {
    series.add(emphasis.pick);
  } else if (emphasis.mode === "rule") {
    const found = computeChartValues(chart, { step }).emphasis;
    for (const mark of found.marks)
      if (mark.series === null) rows.add(mark.x);
      else cells.add(cell(mark.series, mark.x));
    for (const key of found.keys)
      if (!found.marks.some((mark) => mark.series === key)) series.add(key);
  }
  return { rows, series, cells, cell };
}

/** Whether a column is shown at a size. */
const shownAt = (column, size) =>
  size === "phone"
    ? column.phone !== "hide"
    : size === "column"
      ? column.column !== "hide"
      : true;

/** The table drawn at `options.size` and `options.step`, every text written. */
export function tableDrawing(whole, options = {}) {
  const chart = windowChart(whole);
  const size = options.size ?? "full";
  const words = chartWords(chart.language);
  const table = chart.table ?? null;
  const narrow = table?.narrow ?? "drop";
  const all = tableColumns(chart);
  const rows = tableRows(chart);
  const xType = columnOf(chart, chart.encoding.x)?.type;
  const nameWriting = xWriting(chart);

  const sort = chart.encoding.series === null ? (table?.sort ?? null) : null;
  if (sort) {
    const sign = sort.order === "lowest-first" ? 1 : -1;
    const at = new Map(rows.map((row, index) => [row, index]));
    rows.sort((a, b) => {
      const left = numberIn(a.values.get(sort.key));
      const right = numberIn(b.values.get(sort.key));
      if (left === null || right === null)
        return left === right ? at.get(a) - at.get(b) : left === null ? 1 : -1;
      return left === right ? at.get(a) - at.get(b) : sign * (left - right);
    });
  }

  const apart = setApart(chart, options.step);
  const cards = size === "phone" && narrow === "cards";
  const contexts = all.map((column) => ({
    writing: writingOf(chart, column, rows),
    scale: barScale(column, rows),
    words,
  }));
  const shown = all
    .map((column, index) => ({ column, index }))
    .filter(({ column }) => cards || shownAt(column, size));

  const columns = shown.map(({ column, index }) => ({
    index,
    kind: column.kind,
    label: labelOf(chart, column, words),
    width: column.width,
    keys: keysOf(column),
    sorted: sort !== null && column.key === sort.key ? sort.order : null,
    setApart: keysOf(column).some((key) => apart.series.has(key)),
  }));

  const drawn = rows.map((row) => {
    const name = formatChartX(row.x, xType, nameWriting);
    const rowApart = apart.rows.has(row.x);
    return {
      x: row.x,
      name,
      setApart: rowApart,
      cells: shown.map(({ column, index }) => ({
        ...cellOf(chart, column, row, contexts[index]),
        setApart:
          rowApart ||
          keysOf(column).some(
            (key) =>
              apart.series.has(key) || apart.cells.has(apart.cell(key, row.x)),
          ),
      })),
    };
  });

  return {
    size,
    cards,
    hidden: all.length - shown.length,
    nameLabel: columnOf(chart, chart.encoding.x)?.label ?? chart.encoding.x,
    columns,
    rows: drawn,
    description: describeTable(columns, drawn, words),
  };
}

/** The text alternative: how many rows, then each row's name and its cells as read. */
function describeTable(columns, rows, words) {
  const lines = [sayChart(words.tableRows, { count: rows.length })];
  for (const row of rows) {
    const cells = row.cells
      .map((cell, index) => {
        const text = cell.kind === "line" ? cell.said : cell.text;
        return text ? `${columns[index].label}: ${text}` : "";
      })
      .filter(Boolean);
    lines.push(cells.length ? `${row.name}: ${cells.join(", ")}` : row.name);
  }
  return lines.join(". ");
}
