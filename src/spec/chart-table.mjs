/**
 * DG-564: the table of a chart, rows of numbers each with its own small drawing. The form
 * `table-with-small-charts` draws it as the whole chart; any other drawn form shows it in a chart
 * part of `form: table-with-small-charts`. Pure and React free, like chart-source.mjs, which reaches the checks,
 * the defaults and the writer here through `checkChart`, `normalizeChart` and `chartSource`. What
 * a table draws from a normalized chart is src/chart/chart-table-model.mjs.
 *
 * The shape (`table` on a chart; every key not listed is refused):
 *
 *   table:
 *     columns:                    # optional; in reading order, at most 12. Without it: one
 *                                 # number column per `y` column
 *       - { kind: text, key }                 # any column, as written
 *       - { kind: number, key }               # a number column, in its format and unit
 *       - { kind: change, key, good?: up|down }  # the value with an arrow; `good` tones it
 *       - { kind: bar, key }                  # a bar from zero, one scale for every row
 *       - { kind: line, values: [<key>, …], compare?: [<key>, …] }
 *           # a small line through the cells in order, 2 to 24 number columns; `compare` a
 *           # grey line of as many columns behind it (last year, a plan)
 *       - { kind: target, key, target: <key>|<number> }  # a bar with a tick at its target
 *       - { kind: status, key, target: <key>|<number>, good?: up|down, near?: <number> }
 *           # met, near (missed by at most `near`) or missed, in words and a tone
 *       # each also takes: label?, width?: narrow|medium|wide, phone?: show|hide,
 *       # column?: show|hide
 *     sort: { key, order?: highest-first|lowest-first }  # a number column; default: data order
 *     narrow: drop|cards          # at phone width: leave out the columns with `phone: hide`
 *                                 # (default), or draw each row as a card
 *
 * The row name, the `x` column, always stands first and is not listed. With a `series` column the
 * table has one column per series and takes `narrow` only, on the table form as in a part.
 *
 * Exports
 * - `TABLE_COLUMN_KINDS`, `TABLE_WIDTHS`, `TABLE_SORT_ORDERS`, `TABLE_NARROW`, `TABLE_GOOD`,
 *   `TABLE_LIMITS`, `TABLE_FORM`, `TABLE_COLUMN_FIELDS`, `SHARED_TABLE_FIELDS`.
 * - `checkTable(report, table, segments, context, tools)` the diagnostics of `table`.
 * - `normalTable(table)` the table with its defaults; `plainTable(table)` as written back.
 * - `tableColumnKeys(column)` the data columns a table column shows.
 * - `defaultTableWidth(kind)` the width of a column that names none.
 * - `keptTable(table, columns, bySeries)` a normalized table without what the data no longer
 *   holds, for the edits that change the data.
 */

import { CHART_LIMITS } from "./chart-schema.mjs";

/** The form that draws a table as the whole chart. */
export const TABLE_FORM = "table-with-small-charts";
export const TABLE_COLUMN_KINDS = Object.freeze([
  "text",
  "number",
  "change",
  "bar",
  "line",
  "target",
  "status",
]);
export const TABLE_WIDTHS = Object.freeze(["narrow", "medium", "wide"]);
export const TABLE_SORT_ORDERS = Object.freeze([
  "highest-first",
  "lowest-first",
]);
export const TABLE_NARROW = Object.freeze(["drop", "cards"]);
export const TABLE_GOOD = Object.freeze(["up", "down"]);
/** The table's limits, in CHART_LIMITS: columns besides the row name, cells of one small line. */
export const TABLE_LIMITS = Object.freeze({
  columns: CHART_LIMITS.tableColumns,
  lineValues: CHART_LIMITS.lineValues,
});

/** The fields every kind of table column takes besides its own. */
export const SHARED_TABLE_FIELDS = Object.freeze([
  "label",
  "width",
  "phone",
  "column",
]);
const SHARED = SHARED_TABLE_FIELDS;
/** [required, optional] fields of each kind of table column. */
export const TABLE_COLUMN_FIELDS = Object.freeze({
  text: [["kind", "key"], SHARED],
  number: [["kind", "key"], SHARED],
  change: [
    ["kind", "key"],
    ["good", ...SHARED],
  ],
  bar: [["kind", "key"], SHARED],
  line: [
    ["kind", "values"],
    ["compare", ...SHARED],
  ],
  target: [["kind", "key", "target"], SHARED],
  status: [
    ["kind", "key", "target"],
    ["good", "near", ...SHARED],
  ],
});

const WIDTHS = Object.freeze({
  text: "medium",
  number: "narrow",
  change: "narrow",
  bar: "medium",
  line: "medium",
  target: "medium",
  status: "narrow",
});

/** The width of a column that names none. */
export const defaultTableWidth = (kind) => WIDTHS[kind] ?? "medium";

const isMissing = (value) => value === undefined || value === null;

/** The data columns a table column shows (a target given as a number is none). */
export function tableColumnKeys(column) {
  if (column.kind === "line")
    return [...column.values, ...(column.compare ?? [])];
  return [
    column.key,
    ...(typeof column.target === "string" ? [column.target] : []),
  ];
}

/**
 * `context`: `{ table, encoding }`, the data as checkData read it (null when unsound) and the
 * encoding as written. `tools` are chart-source.mjs's checks, shared so the messages agree.
 */
export function checkTable(report, value, segments, context, tools) {
  const { checkRecord, checkKeys, checkList, checkEnum } = tools;
  if (!checkRecord(report, value, segments, "`table`")) return;
  checkKeys(report, value, segments, ["columns", "sort", "narrow"]);
  if (!isMissing(value.narrow))
    checkEnum(report, value.narrow, [...segments, "narrow"], TABLE_NARROW);
  const bySeries = !isMissing(context.encoding?.series);
  for (const field of ["columns", "sort"])
    if (bySeries && !isMissing(value[field]))
      report.add(
        "bad-encoding",
        [...segments, field],
        `With a \`series\` column the table has one column per series and takes \`narrow\` only; \`${field}\` names data columns.`,
      );
  if (bySeries) return;
  if (!isMissing(value.sort))
    checkSort(report, value.sort, segments, context, tools);
  if (isMissing(value.columns)) return;
  const at = [...segments, "columns"];
  if (!checkList(report, value.columns, at, "`columns`")) return;
  if (value.columns.length === 0)
    report.add(
      "missing-prop",
      at,
      "`columns` lists at least one column; leave it out for one number column per `y` column.",
    );
  if (value.columns.length > TABLE_LIMITS.columns)
    report.add(
      "capacity-exceeded",
      at,
      `\`columns\` lists ${value.columns.length} columns; the limit is ${TABLE_LIMITS.columns}.`,
      { limit: "tableColumns" },
    );
  for (const [index, column] of value.columns.entries())
    checkTableColumn(report, column, [...at, index], context, tools);
}

function checkSort(report, sort, segments, context, tools) {
  const at = [...segments, "sort"];
  if (!tools.checkRecord(report, sort, at, "`sort`")) return;
  tools.checkKeys(report, sort, at, ["key", "order"]);
  if (!tools.requireKeys(report, sort, at, ["key"])) return;
  tools.checkColumn(
    report,
    context.table,
    sort.key,
    [...at, "key"],
    ["number"],
    "`sort`",
  );
  if (!isMissing(sort.order))
    tools.checkEnum(report, sort.order, [...at, "order"], TABLE_SORT_ORDERS);
}

function checkTableColumn(report, column, at, context, tools) {
  const { checkRecord, checkKeys, requireKeys, checkEnum, checkText } = tools;
  if (!checkRecord(report, column, at, "A table column")) return;
  if (isMissing(column.kind)) {
    requireKeys(report, column, at, ["kind"]);
    return;
  }
  if (!TABLE_COLUMN_KINDS.includes(column.kind)) {
    report.add(
      typeof column.kind === "string" ? "unknown-column-kind" : "wrong-type",
      [...at, "kind"],
      `${tools.describe(column.kind)} is no kind of table column. Use one of: ${tools.list(TABLE_COLUMN_KINDS)}.`,
    );
    return;
  }
  const [required, optional] = TABLE_COLUMN_FIELDS[column.kind];
  checkKeys(report, column, at, [...required, ...optional]);
  requireKeys(report, column, at, required);
  if (!isMissing(column.label))
    checkText(report, column.label, [...at, "label"], {
      limit: "label",
      empty: true,
    });
  if (!isMissing(column.width))
    checkEnum(report, column.width, [...at, "width"], TABLE_WIDTHS);
  for (const size of ["phone", "column"])
    if (!isMissing(column[size]))
      checkEnum(report, column[size], [...at, size], ["show", "hide"]);
  if (!isMissing(column.good))
    checkEnum(report, column.good, [...at, "good"], TABLE_GOOD);
  const role = `A table column of kind \`${column.kind}\``;
  const keyOf = (value, segments, types) =>
    tools.checkColumn(report, context.table, value, segments, types, role);
  if (column.kind === "line") {
    checkLineValues(report, column.values, [...at, "values"], keyOf, tools);
    if (!isMissing(column.compare)) {
      checkLineValues(report, column.compare, [...at, "compare"], keyOf, tools);
      if (
        Array.isArray(column.values) &&
        Array.isArray(column.compare) &&
        column.compare.length !== column.values.length
      )
        report.add(
          "out-of-range",
          [...at, "compare"],
          `\`compare\` runs through as many columns as \`values\` (${column.values.length}); found ${column.compare.length}.`,
        );
    }
    return;
  }
  if (!isMissing(column.key))
    keyOf(
      column.key,
      [...at, "key"],
      column.kind === "text" ? null : ["number"],
    );
  if (!isMissing(column.target)) {
    if (typeof column.target === "number")
      tools.checkFinite(report, column.target, [...at, "target"]);
    else keyOf(column.target, [...at, "target"], ["number"]);
  }
  if (!isMissing(column.near)) {
    if (
      tools.checkFinite(report, column.near, [...at, "near"]) &&
      column.near < 0
    )
      report.add(
        "out-of-range",
        [...at, "near"],
        `\`near\` is how far a value may miss its target and still be near: zero or more; found ${column.near}.`,
      );
  }
}

function checkLineValues(report, values, at, keyOf, tools) {
  if (!tools.checkList(report, values, at, "A list of number columns")) return;
  if (values.length < 2 || values.length > TABLE_LIMITS.lineValues)
    report.add(
      values.length > TABLE_LIMITS.lineValues
        ? "capacity-exceeded"
        : "out-of-range",
      at,
      `A small line runs through 2 to ${TABLE_LIMITS.lineValues} number columns; found ${values.length}.`,
      values.length > TABLE_LIMITS.lineValues ? { limit: "lineValues" } : {},
    );
  for (const [index, key] of values.entries()) {
    if (!keyOf(key, [...at, index], ["number"])) continue;
    if (values.indexOf(key) !== index)
      report.add("bad-encoding", [...at, index], `\`${key}\` is named twice.`);
  }
}

/** One table column with its defaults. */
function normalColumn(column) {
  const out = { kind: column.kind };
  if (column.kind === "line") {
    out.values = [...column.values];
    out.compare = isMissing(column.compare) ? null : [...column.compare];
  } else out.key = column.key;
  if (column.kind === "target" || column.kind === "status")
    out.target = column.target;
  if (column.kind === "change") out.good = column.good ?? null;
  if (column.kind === "status") {
    out.good = column.good ?? "up";
    out.near = column.near ?? 0;
  }
  out.label = column.label ?? null;
  out.width = column.width ?? defaultTableWidth(column.kind);
  out.phone = column.phone ?? "show";
  out.column = column.column ?? "show";
  return out;
}

/** The table with its defaults; `columns` null when the source lists none. */
export function normalTable(table) {
  return {
    columns: isMissing(table.columns) ? null : table.columns.map(normalColumn),
    sort: isMissing(table.sort)
      ? null
      : { key: table.sort.key, order: table.sort.order ?? "highest-first" },
    narrow: table.narrow ?? "drop",
  };
}

/** A normalized table as the source writes it: no setting left at its default. */
export function plainTable(table) {
  const out = {};
  if (table.columns)
    out.columns = table.columns.map((column) => {
      const plain = { kind: column.kind };
      if (column.kind === "line") {
        plain.values = column.values;
        if (column.compare) plain.compare = column.compare;
      } else plain.key = column.key;
      if (column.target !== undefined) plain.target = column.target;
      if (column.kind === "change" && column.good) plain.good = column.good;
      if (column.kind === "status") {
        if (column.good !== "up") plain.good = column.good;
        if (column.near !== 0) plain.near = column.near;
      }
      if (column.label !== null) plain.label = column.label;
      if (column.width !== defaultTableWidth(column.kind))
        plain.width = column.width;
      if (column.phone === "hide") plain.phone = "hide";
      if (column.column === "hide") plain.column = "hide";
      return plain;
    });
  if (table.sort)
    out.sort =
      table.sort.order === "highest-first"
        ? { key: table.sort.key }
        : { key: table.sort.key, order: table.sort.order };
  if (table.narrow !== "drop") out.narrow = table.narrow;
  return out;
}

/**
 * A normalized table without what the data `columns` (key to `{ type }`) no longer hold: a table
 * column whose data column is gone or holds no numbers, and a sort by such a column. With a
 * `series` column (`bySeries`) only `narrow` stays. No column left: the default columns.
 */
export function keptTable(table, columns, bySeries) {
  const isNumber = (key) => columns.get(key)?.type === "number";
  // A small line loses only the points whose column is gone, and goes below two of them.
  const keptLine = (column) => {
    const stays = column.values.map(
      (key, index) =>
        isNumber(key) && (!column.compare || isNumber(column.compare[index])),
    );
    const values = column.values.filter((_, index) => stays[index]);
    if (values.length < 2) return null;
    return {
      ...column,
      values,
      ...(column.compare
        ? { compare: column.compare.filter((_, index) => stays[index]) }
        : {}),
    };
  };
  const keptColumn = (column) => {
    if (column.kind === "line") return keptLine(column);
    if (column.kind === "text") return columns.has(column.key) ? column : null;
    if (!isNumber(column.key)) return null;
    return typeof column.target !== "string" || isNumber(column.target)
      ? column
      : null;
  };
  const kept = bySeries
    ? null
    : (table.columns?.map(keptColumn).filter((column) => column !== null) ??
      null);
  return {
    columns: kept && kept.length > 0 ? kept : null,
    sort:
      !bySeries && table.sort && isNumber(table.sort.key) ? table.sort : null,
    narrow: table.narrow,
  };
}
