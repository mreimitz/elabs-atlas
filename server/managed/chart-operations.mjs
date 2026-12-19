import {
  NEW_PART_WIDTHS,
  heightParts,
  landPart,
  partRows,
} from "../../src/chart/chart-arrange.mjs";
import {
  addColumn,
  addMark,
  addPart,
  addStep,
  editFailed,
  movePart,
  moveSizeRow,
  moveStep,
  newPart,
  partWidths,
  removeColumn,
  removeMark,
  removePart,
  removeRow,
  removeStep,
  renameColumn,
  renameStep,
  replaceDataKept,
  resetSize,
  setCell,
  setColumnFormat,
  setColumnFormula,
  setColumnRole,
  setColumnType,
  setEmphasis,
  setLanguage,
  setMark,
  setPanels,
  setPart,
  setParts,
  setSizeRow,
  setStepNarration,
  setStepState,
  setMap,
  setTable,
  setTextShown,
  setTree,
  setTextSlot,
  setWindow,
} from "../../src/chart/chart-edit.mjs";
import { columnRoles } from "../../src/chart/chart-encoding.mjs";
import { editChartText } from "../../src/chart/chart-text.mjs";
import {
  filledRows,
  isComputed,
  oldFormulaSuggestion,
  storedRows,
} from "../../src/spec/chart-formula.mjs";
import {
  CHART_LANGUAGES,
  CHART_LIMITS,
  CHART_SIZES,
  COLUMN_TYPES,
  PART_HEIGHTS,
} from "../../src/spec/chart-schema.mjs";
import { MAP_FIELDS } from "../../src/spec/chart-map.mjs";
import { TREE_FIELDS } from "../../src/spec/chart-tree.mjs";
import { isCardChart, loadChart } from "../../src/spec/chart-source.mjs";
import { markKinds } from "../../src/spec/chart-values.mjs";

/**
 * DG-562 (MCP slice): structured changes to one chart text, applied in order to the text of the
 * revision the caller read. Pure: no store, no actor. Every operation calls the edit the chart
 * editor makes (src/chart/chart-edit.mjs, and chart-arrange.mjs for a place among the parts), so
 * a client and a person get the same result and the same refusals, and the result is written
 * into the text as the editor writes it (comments and untouched lines stay).
 *
 * The chart is valid after every operation; the first that cannot be applied refuses the whole
 * list and nothing changes. Operations (at most CHART_OPERATIONS_MAX; numbers count from 0):
 *
 * - `{op: "setText", slot, text?, show?}`: a frame text (headline, subheader, note, source,
 *   byline, description) and whether it shows; `download` and `logo` take `show` only.
 * - `{op: "addPart", part, row?, at?, index?}`: a new part, `part` as the format writes it
 *   (`kind` required, `text` for a text part, `id` optional). In a drawn chart `row` puts it in a
 *   row of its own above that row (below the last when `row` is the number of rows), `row` with
 *   `at` into that row before its part number `at`; without a row it goes where the editor adds
 *   it. In a card chart `index` is its place in the list (last when absent).
 * - `{op: "setPart", id, set}`: fields of a part; null takes back `form` or `series`, and
 *   `height` is the height of its whole row.
 * - `{op: "movePart", id, row, at?}` (drawn) or `{op: "movePart", id, index}` (cards).
 * - `{op: "removePart", id}`.
 * - `{op: "setSizeRow", size, id, fit}`: at the size `column` or `phone`, the row of the part
 *   `beside`, `stacked` or `auto`. `{op: "moveSizeRow", size, id, by}`: that row one place up
 *   (-1) or down (1). `{op: "resetSize", size}`: the automatic arrangement again.
 * - `{op: "addStep", step, index?}`, `{op: "setStep", id, set}`: `title`, `narration`, `marks`,
 *   `emphasis`, `panels`, `focus`, `series` and `period` of a step (null: as the chart has it, for
 *   `period` the chart's window; no focus; all series). A step of a card chart has `title`,
 *   `narration` and `focus`.
 * - `{op: "moveStep", id, index}`, `{op: "removeStep", id}`.
 *
 * DG-556, what a person sets on the drawing itself; a card chart has none of it:
 *
 * - `{op: "addMark", mark}`: a reference line, a range or a note, `mark` as the format writes it
 *   (`kind` required and one the form draws, `id` optional); what it leaves out starts as in the
 *   editor. `{op: "setMark", id, set}`: fields of a mark; `textAt` null gives a note's text back
 *   its automatic place. `{op: "removeMark", id}`.
 * - `{op: "setEmphasis", emphasis}`: `mode` and the fields it uses; what is left out stays. With
 *   mode `pick`, `pick` names one series and `picks` lists series, x values or single points
 *   (DG-563); the one given replaces the other.
 * - `{op: "setWindow", window}`: the part of the data the chart shows, `from`, `to` or both; null
 *   for all of it.
 * - `{op: "setPanels", panels}` (DG-563): small multiples, any of `by` (a column, null: by
 *   series), `order`, `sharedScale`, `columns`, `baseline` and `title`; what is left out stays, or
 *   starts as the format's default. null draws one chart again.
 * - `{op: "setTable", table}` (DG-564): the table as the format writes it, `columns`, `sort` and
 *   `narrow`, replacing the one the chart has; null for none (the table form then shows one number
 *   column per `y` column). The format checks it whole.
 * - `{op: "setMap", map}` (DG-566): a filled map's settings as the format writes them (`layer`,
 *   `edition`, `scale`, `steps`, `breaks`, `symbols`, `labels`, `inset`, `fit`), replacing the
 *   ones the chart has; null for the defaults. Refused on another form.
 * - `{op: "setTree", tree}` (DG-565): a driver tree's columns as the format writes them
 *   (`parent`, `operator`, `unit`, `direction`), replacing the ones the chart has; checked whole.
 *   Refused on another form.
 *
 * DG-559, the data table; a column is named by its key, and a row holds one cell per column
 * without a formula, as in the text. A card chart has no roles, language or column formats: its
 * measures name the columns and say how their values are written.
 *
 * - `{op: "setData", rows, columns?}`: new rows for the columns the chart has, or a new table.
 *   `columns` are written as the format writes them; one whose key and type the chart has keeps the
 *   label, unit and format it leaves out (null takes them away), never a formula. What the chart
 *   draws stays where its columns remain.
 * - `{op: "addRows", rows, row?}` (before row `row`, last when absent), `{op: "removeRow", row}`,
 *   `{op: "setCell", row, column, value}`.
 * - `{op: "addColumn", column, set}`: a number column, last, `column` its new key; `set` as below
 *   without `type`. `{op: "setColumn", column, set}`: `label`, `type`, `unit`, `format`, `formula`
 *   (null takes the last three away). `{op: "removeColumn", column}`.
 * - `{op: "setRole", column, role, on?}`: a use of the column (`columnRoles`: `x`, `y`, `series` or
 *   a drawing option such as `size-by`), `on` false takes it away.
 * - `{op: "setLanguage", language}`: null for none.
 */

/** The most operations one write or validate applies. */
export const CHART_OPERATIONS_MAX = 32;
/** What each operation takes besides `op`; the keys are the operation names. */
export const CHART_OPERATION_ARGUMENTS = Object.freeze({
  setText: ["slot", "text", "show"],
  addPart: ["part", "row", "at", "index"],
  setPart: ["id", "set"],
  movePart: ["id", "row", "at", "index"],
  removePart: ["id"],
  setSizeRow: ["size", "id", "fit"],
  moveSizeRow: ["size", "id", "by"],
  resetSize: ["size"],
  addStep: ["step", "index"],
  setStep: ["id", "set"],
  moveStep: ["id", "index"],
  removeStep: ["id"],
  addMark: ["mark"],
  setMark: ["id", "set"],
  removeMark: ["id"],
  setEmphasis: ["emphasis"],
  setWindow: ["window"],
  setPanels: ["panels"],
  setTable: ["table"],
  setMap: ["map"],
  setTree: ["tree"],
  setData: ["rows", "columns"],
  addRows: ["rows", "row"],
  removeRow: ["row"],
  setCell: ["row", "column", "value"],
  addColumn: ["column", "set"],
  setColumn: ["column", "set"],
  removeColumn: ["column"],
  setRole: ["column", "role", "on"],
  setLanguage: ["language"],
});
/** The operation names, in the order the contract lists them. */
export const CHART_OPERATION_NAMES = Object.freeze(
  Object.keys(CHART_OPERATION_ARGUMENTS),
);
/** What a row can be set to at a narrow size. */
export const CHART_ROW_FITS = Object.freeze(["auto", "beside", "stacked"]);
/** Diagnostics listed with an operation the format refuses. */
const DIAGNOSTICS_MAX = 10;

const STEP_STATE = Object.freeze([
  "marks",
  "emphasis",
  "panels",
  "focus",
  "series",
  "period",
  // DG-565 part C: the driver tree's items whose children the step shows.
  "open",
]);
const STEP_FIELDS = Object.freeze(["title", "narration", ...STEP_STATE]);
const CARD_STEP_FIELDS = Object.freeze(["title", "narration", "focus"]);
const COLUMN_FIELDS = Object.freeze([
  "label",
  "type",
  "unit",
  "format",
  "formula",
]);

const isPlainObject = (value) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

class OperationRefusal extends Error {
  constructor(reason, message, diagnostics, suggestion) {
    super(message);
    this.reason = reason;
    this.diagnostics = diagnostics;
    this.suggestion = suggestion;
  }
}

const refuse = (reason, message) => {
  throw new OperationRefusal(reason, message);
};

/** The edited chart, or the refusal with what the format says about it. */
function done(result) {
  if (!editFailed(result)) return result.chart;
  throw new OperationRefusal(
    "invalid",
    result.diagnostics[0].message,
    result.diagnostics.slice(0, DIAGNOSTICS_MAX),
  );
}

const quoted = (value) => JSON.stringify(String(value).slice(0, 64));

const ITEM_NAMES = Object.freeze({
  parts: "part",
  steps: "step",
  marks: "mark",
});

/** The place of the part, step or mark `id` in its list. */
function find(chart, list, id) {
  const index = chart[list].findIndex((item) => item.id === id);
  if (typeof id !== "string" || index < 0)
    refuse("not-found", `the chart has no ${ITEM_NAMES[list]} ${quoted(id)}.`);
  return index;
}

function oneOf(name, value, allowed) {
  if (!allowed.includes(value))
    refuse("bad-argument", `${name} must be one of ${allowed.join(", ")}.`);
  return value;
}

function wholeNumber(name, value, max) {
  if (!Number.isInteger(value) || value < 0 || value > max)
    refuse("bad-argument", `${name} must be a whole number from 0 to ${max}.`);
  return value;
}

/** A mapping with at least one field, every one of them in `allowed` (when given). */
function fields(name, value, allowed) {
  if (!isPlainObject(value) || Object.keys(value).length === 0)
    refuse("bad-argument", `${name} must be a mapping with the fields to set.`);
  const stray = allowed && Object.keys(value).find((k) => !allowed.includes(k));
  if (stray !== undefined)
    refuse(
      "bad-argument",
      `${name} has no field ${quoted(stray)}; it takes ${allowed.join(", ")}.`,
    );
  return value;
}

/** A new ID the caller chose: not in use yet (its shape is the format's to check). */
function newId(chart, id) {
  if (typeof id !== "string") refuse("bad-argument", "id must be a text.");
  const taken = [...chart.marks, ...chart.parts, ...chart.steps];
  if (taken.some((item) => item.id === id))
    refuse("duplicate-id", `the chart already uses the ID ${quoted(id)}.`);
  return id;
}

// ---------------------------------------------------------------- parts

/** The place `row` and `at` name in a drawn chart; null when neither is given. */
function placeOf(chart, op) {
  if (op.index !== undefined)
    refuse("bad-argument", "a drawn chart takes row (and at), not index.");
  if (op.row === undefined) {
    if (op.at !== undefined) refuse("bad-argument", "at needs row.");
    return null;
  }
  const rows = partRows(chart.parts);
  if (op.at === undefined)
    return { kind: "row", row: wholeNumber("row", op.row, rows.length) };
  const row = wholeNumber("row", op.row, rows.length - 1);
  return {
    kind: "beside",
    row,
    at: wholeNumber("at", op.at, rows[row].length),
  };
}

function cardIndex(op, max) {
  if (op.row !== undefined || op.at !== undefined)
    refuse("bad-argument", "a card chart takes index, not row and at.");
  return op.index === undefined
    ? undefined
    : wholeNumber("index", op.index, max);
}

/** The parts with `part` at `place`, as the editor lands it. */
function landed(chart, place, part) {
  const parts = landPart(chart.parts, place, part);
  if (!parts)
    refuse(
      "no-room",
      "the part cannot stand there: it is there already, or the row or the chart has no room (six parts in three rows).",
    );
  return done(setParts(chart, parts));
}

/** Fields of a part, as setPart and a new part take them; `height` goes to the whole row. */
function withFields(chart, id, set) {
  const { height, ...patch } = set;
  let next = chart;
  if (Object.keys(patch).length > 0) next = done(setPart(next, id, patch));
  if (height === undefined) return next;
  if (next.parts.find((part) => part.id === id).kind !== "chart")
    refuse("bad-argument", "only a chart part has a height.");
  oneOf("height", height, PART_HEIGHTS);
  return done(setParts(next, heightParts(next.parts, id, height)));
}

/** A new part of a drawn chart, before its fields besides the width are set. */
function drawnPart(chart, op, kind, width) {
  const place = placeOf(chart, op);
  if (place) {
    const start =
      width ?? NEW_PART_WIDTHS[kind][place.kind === "row" ? "row" : "beside"];
    const part = newPart(chart, kind, start);
    return { next: landed(chart, place, part), id: part.id };
  }
  const before = new Set(chart.parts.map((part) => part.id));
  if (width === undefined || kind === "chart") {
    const next = done(addPart(chart, kind, { width }));
    return { next, id: next.parts.find((part) => !before.has(part.id)).id };
  }
  // A width of its own: the part goes to the editor's place and nothing makes room for it.
  const first = chart.parts.findIndex((part) => part.kind === "chart");
  const part = newPart(chart, kind, width);
  const next = done(
    setParts(
      chart,
      chart.parts.toSpliced(kind === "figure" ? first : first + 1, 0, part),
    ),
  );
  return { next, id: part.id };
}

function cardPart(chart, op, kind, measure) {
  const index = cardIndex(op, chart.parts.length);
  const next = done(
    addPart(chart, kind, measure === undefined ? {} : { measure }),
  );
  const part = next.parts.at(-1);
  if (index === undefined) return { next, id: part.id };
  return {
    next: done(movePart(next, part.id, index - (next.parts.length - 1))),
    id: part.id,
  };
}

// ---------------------------------------------------------------- steps

/** The fields of a step, checked as far as the edits need; the format checks the rest. */
function stepFields(chart, name, value, extra = []) {
  const set = fields(name, value, [
    ...extra,
    ...(isCardChart(chart) ? CARD_STEP_FIELDS : STEP_FIELDS),
  ]);
  for (const key of ["title", "narration", "focus"])
    if (
      set[key] !== undefined &&
      set[key] !== null &&
      typeof set[key] !== "string"
    )
      refuse("bad-argument", `${key} must be a text.`);
  const { marks, emphasis, panels, series, period, open } = set;
  if (
    (marks ?? null) !== null &&
    !(Array.isArray(marks) && marks.every((id) => typeof id === "string"))
  )
    refuse("bad-argument", "marks must be a list of mark IDs.");
  if ((emphasis ?? null) !== null && !isPlainObject(emphasis))
    refuse("bad-argument", "emphasis must be a mapping with a mode.");
  if ((panels ?? null) !== null && panels !== "off" && !isPlainObject(panels))
    refuse("bad-argument", 'panels must be a mapping or "off".');
  if (
    (series ?? null) !== null &&
    !(Array.isArray(series) && series.every((key) => typeof key === "string"))
  )
    refuse("bad-argument", "series must be a list of series names.");
  if ((period ?? null) !== null && !isPlainObject(period))
    refuse("bad-argument", "period must be a mapping with from, to or both.");
  if (
    (open ?? null) !== null &&
    !(Array.isArray(open) && open.every((name) => typeof name === "string"))
  )
    refuse("bad-argument", "open must be a list of item names.");
  const state = Object.fromEntries(
    STEP_STATE.filter((key) => set[key] !== undefined).map((key) => [
      key,
      set[key],
    ]),
  );
  return { set, state };
}

// ---------------------------------------------------------------- marks

/** The fields of a mark, checked as far as the edits need; the format checks the rest. */
function markFields(name, value) {
  const set = fields(name, value);
  if (set.at !== undefined && !isPlainObject(set.at))
    refuse("bad-argument", `${name}.at must be a mapping with x and series.`);
  return set;
}

// ---------------------------------------------------------------- data

const counted = (value) => value.toLocaleString("en-US");

function drawnOnly(chart, message) {
  if (isCardChart(chart)) refuse("bad-argument", `a card chart ${message}`);
}

/** The place of the column `key`. */
function findColumn(chart, key) {
  const index = chart.data.columns.findIndex((item) => item.key === key);
  if (index < 0)
    refuse(
      "not-found",
      `the data has no column ${quoted(key)}; it has ${chart.data.columns.map((item) => item.key).join(", ")}.`,
    );
  return index;
}

function withinLimit(length, limit) {
  if (length > CHART_LIMITS[limit])
    refuse(
      "too-large",
      `the data would have ${counted(length)} ${limit}; a chart holds at most ${counted(CHART_LIMITS[limit])}.`,
    );
}

/** The fields of a column, checked as far as the edits need; the format checks the rest. */
function columnFields(name, value, allowed) {
  const set = fields(name, value, allowed);
  if (set.type !== undefined) oneOf(`${name}.type`, set.type, COLUMN_TYPES);
  if (set.label !== undefined && typeof set.label !== "string")
    refuse("bad-argument", `${name}.label must be a text.`);
  for (const key of ["unit", "formula"])
    if ((set[key] ?? null) !== null && typeof set[key] !== "string")
      refuse("bad-argument", `${name}.${key} must be a text or null.`);
  if ((set.format ?? null) !== null && !isPlainObject(set.format))
    refuse("bad-argument", `${name}.format must be a mapping with a style.`);
  return set;
}

/** The rows a caller sent, one cell per column without a formula, checked in shape only. */
function givenRows(columns, rows) {
  if (!Array.isArray(rows) || rows.length === 0)
    refuse("bad-argument", "rows must be a list of at least one row.");
  withinLimit(rows.length, "rows");
  const cells = columns.filter((item) => !isComputed(item)).length;
  const without = cells < columns.length ? " without a formula" : "";
  for (const [at, row] of rows.entries()) {
    if (!Array.isArray(row) || row.length !== cells)
      refuse(
        "bad-argument",
        `rows[${at}] must be a list with one cell per column${without} (${cells})${Array.isArray(row) ? `; it has ${row.length}` : ""}.`,
      );
    const stray = row.findIndex(
      (cell) => cell !== null && !["string", "number"].includes(typeof cell),
    );
    if (stray >= 0)
      refuse(
        "bad-argument",
        `rows[${at}][${stray}] must be a number, a text or null.`,
      );
  }
  return rows;
}

/** The columns of a new table; a known key of the same type keeps the writing it leaves out. */
function givenColumns(chart, columns) {
  if (!Array.isArray(columns) || columns.length === 0)
    refuse("bad-argument", "columns must be a list of at least one column.");
  withinLimit(columns.length, "columns");
  return columns.map((item, at) => {
    const name = `columns[${at}]`;
    const given = columnFields(name, item, ["key", ...COLUMN_FIELDS]);
    if (typeof given.key !== "string" || given.type === undefined)
      refuse("bad-argument", `${name} needs a key and a type.`);
    const was = chart.data.columns.find(
      (old) => old.key === given.key && old.type === given.type,
    );
    const kept = (field) =>
      given[field] === undefined ? was?.[field] : given[field];
    const format = kept("format") ?? null;
    return {
      key: given.key,
      label: kept("label") ?? given.key,
      type: given.type,
      unit: kept("unit") ?? null,
      ...(format === null ? {} : { format }),
      ...((given.formula ?? null) === null ? {} : { formula: given.formula }),
    };
  });
}

/** The chart on `rows` as the text holds them, without the computed cells. */
const onRows = (chart, columns, rows) =>
  done(replaceDataKept(chart, { columns, rows: filledRows(columns, rows) }));

/** The fields of the column at `index`, set by the edits of the data view. */
function withColumnFields(chart, index, set) {
  if ((set.format ?? null) !== null)
    drawnOnly(
      chart,
      "does not read a column's format; its measures say how their values are written.",
    );
  const now = chart.data.columns[index];
  const type = set.type ?? now.type;
  if ((set.formula ?? null) !== null && set.type && set.type !== "number")
    refuse("bad-argument", "only a number column has a formula.");
  // DG-596 (M7): a new formula is written in the formula language; one in the DG-559 language
  // is refused with its conversion to send instead (a stored one still draws until converted),
  // when the conversion reads the chart's columns; one that does not meets the language's own refusal.
  const suggestion = oldFormulaSuggestion(
    set.formula,
    chart.data.columns,
    index,
  );
  if (suggestion !== null)
    throw new OperationRefusal(
      "old-formula-syntax",
      `the formula is written in the old chart language; formulas now use the Atlas formula language (Excel syntax, columns in braces): send ${JSON.stringify(suggestion)} (suggestion).`,
      undefined,
      suggestion,
    );
  let next = chart;
  // The same type again is no change: as an edit it would take the formula away.
  if (type !== now.type) next = done(setColumnType(next, index, type));
  if (set.formula === null) {
    if (isComputed(next.data.columns[index]))
      next = done(setColumnFormula(next, index, null));
  } else if (set.formula !== undefined)
    next = done(setColumnFormula(next, index, set.formula));
  if (set.unit !== undefined || set.format !== undefined)
    next = done(
      setColumnFormat(next, index, { unit: set.unit, format: set.format }),
    );
  if (set.label !== undefined)
    next = done(renameColumn(next, index, set.label));
  return next;
}

const OPERATIONS = {
  setText(chart, op) {
    oneOf("slot", op.slot, Object.keys(chart.text));
    if (op.text === undefined && op.show === undefined)
      refuse("bad-argument", "give text, show or both.");
    if (op.text !== undefined && typeof op.text !== "string")
      refuse("bad-argument", "text must be a text.");
    if (op.show !== undefined && typeof op.show !== "boolean")
      refuse("bad-argument", "show must be true or false.");
    let next = chart;
    if (op.text !== undefined) next = done(setTextSlot(next, op.slot, op.text));
    if (op.show !== undefined)
      next = done(setTextShown(next, op.slot, op.show));
    return next;
  },

  addPart(chart, op) {
    const { kind, id, ...set } = fields("part", op.part);
    const cards = isCardChart(chart);
    oneOf(
      "part.kind",
      kind,
      cards ? ["card", "text"] : ["figure", "chart", "text"],
    );
    if (set.width !== undefined)
      oneOf("part.width", set.width, partWidths(kind));
    if (kind === "text" && typeof set.text !== "string")
      refuse("bad-argument", "a text part needs its text.");
    const wanted = id === undefined ? undefined : newId(chart, id);
    const { width, ...rest } = set;
    const made = cards
      ? cardPart(chart, op, kind, set.measure)
      : drawnPart(chart, op, kind, width);
    // A figure the caller chose is about the first series unless it names one.
    if (kind === "figure" && rest.value !== undefined) rest.series ??= null;
    const next = withFields(made.next, made.id, cards ? set : rest);
    return wanted === undefined
      ? next
      : done(
          setParts(
            next,
            next.parts.map((part) =>
              part.id === made.id ? { ...part, id: wanted } : part,
            ),
          ),
        );
  },

  setPart(chart, op) {
    find(chart, "parts", op.id);
    return withFields(chart, op.id, fields("set", op.set));
  },

  movePart(chart, op) {
    const from = find(chart, "parts", op.id);
    if (isCardChart(chart)) {
      const index = cardIndex(op, chart.parts.length - 1);
      if (index === undefined) refuse("bad-argument", "give index.");
      return done(movePart(chart, op.id, index - from));
    }
    const place = placeOf(chart, op);
    if (!place) refuse("bad-argument", "give row, and at for a place in it.");
    return landed(chart, place, chart.parts[from]);
  },

  removePart(chart, op) {
    find(chart, "parts", op.id);
    return done(removePart(chart, op.id));
  },

  setSizeRow(chart, op) {
    oneOf("size", op.size, CHART_SIZES);
    find(chart, "parts", op.id);
    oneOf("fit", op.fit, CHART_ROW_FITS);
    return done(
      setSizeRow(chart, op.size, op.id, op.fit === "auto" ? null : op.fit),
    );
  },

  moveSizeRow(chart, op) {
    oneOf("size", op.size, CHART_SIZES);
    find(chart, "parts", op.id);
    oneOf("by", op.by, [-1, 1]);
    const next = done(moveSizeRow(chart, op.size, op.id, op.by));
    if (JSON.stringify(next.sizes) === JSON.stringify(chart.sizes))
      refuse("no-room", "the row is already first or last at that size.");
    return next;
  },

  resetSize(chart, op) {
    oneOf("size", op.size, CHART_SIZES);
    return done(resetSize(chart, op.size));
  },

  addStep(chart, op) {
    const { set, state } = stepFields(chart, "step", op.step, ["id"]);
    const last = chart.steps.length;
    const index =
      op.index === undefined ? last : wholeNumber("index", op.index, last);
    const next = done(
      addStep(chart, state, {
        title: set.title ?? undefined,
        narration: set.narration ?? undefined,
        id: set.id === undefined ? undefined : newId(chart, set.id),
      }),
    );
    return index === last
      ? next
      : done(moveStep(next, next.steps.at(-1).id, index - last));
  },

  setStep(chart, op) {
    find(chart, "steps", op.id);
    const { set, state } = stepFields(chart, "set", op.set);
    let next = chart;
    if (set.title !== undefined)
      next = done(renameStep(next, op.id, set.title ?? ""));
    if (set.narration !== undefined)
      next = done(setStepNarration(next, op.id, set.narration ?? ""));
    if (Object.keys(state).length > 0)
      next = done(setStepState(next, op.id, state));
    return next;
  },

  moveStep(chart, op) {
    const from = find(chart, "steps", op.id);
    const to = wholeNumber("index", op.index, chart.steps.length - 1);
    return done(moveStep(chart, op.id, to - from));
  },

  removeStep(chart, op) {
    find(chart, "steps", op.id);
    return done(removeStep(chart, op.id));
  },

  addMark(chart, op) {
    drawnOnly(chart, "has no marks.");
    const { kind, id, ...set } = markFields("mark", op.mark);
    const kinds = markKinds(chart.form);
    if (kinds.length === 0)
      refuse("bad-argument", `the form ${chart.form} draws no marks.`);
    oneOf("mark.kind", kind, kinds);
    const wanted = id === undefined ? {} : { id: newId(chart, id) };
    const made = done(addMark(chart, kind, wanted));
    const added = made.marks.at(-1).id;
    return Object.keys(set).length > 0 ? done(setMark(made, added, set)) : made;
  },

  setMark(chart, op) {
    find(chart, "marks", op.id);
    return done(setMark(chart, op.id, markFields("set", op.set)));
  },

  removeMark(chart, op) {
    find(chart, "marks", op.id);
    return done(removeMark(chart, op.id));
  },

  setEmphasis(chart, op) {
    drawnOnly(chart, "has no emphasis.");
    return done(
      setEmphasis(
        chart,
        fields("emphasis", op.emphasis, ["mode", "rule", "pick", "picks"]),
      ),
    );
  },

  setWindow(chart, op) {
    drawnOnly(chart, "has no window.");
    if (op.window === null) return done(setWindow(chart, null));
    const { from = null, to = null } = fields("window", op.window, [
      "from",
      "to",
    ]);
    return done(setWindow(chart, { from, to }));
  },

  setPanels(chart, op) {
    drawnOnly(chart, "has no panels.");
    if (op.panels === null) return done(setPanels(chart, null));
    return done(
      setPanels(
        chart,
        fields("panels", op.panels, [
          "by",
          "order",
          "sharedScale",
          "columns",
          "baseline",
          "title",
        ]),
      ),
    );
  },

  setTable(chart, op) {
    drawnOnly(chart, "has no table.");
    if (op.table === null) return done(setTable(chart, null));
    return done(
      setTable(chart, fields("table", op.table, ["columns", "sort", "narrow"])),
    );
  },

  setMap(chart, op) {
    drawnOnly(chart, "has no map.");
    if (op.map === null) return done(setMap(chart, null));
    return done(setMap(chart, fields("map", op.map, MAP_FIELDS)));
  },

  setTree(chart, op) {
    drawnOnly(chart, "has no tree.");
    return done(setTree(chart, fields("tree", op.tree, TREE_FIELDS)));
  },

  setData(chart, op) {
    const columns =
      op.columns === undefined
        ? chart.data.columns
        : givenColumns(chart, op.columns);
    return onRows(chart, columns, givenRows(columns, op.rows));
  },

  addRows(chart, op) {
    const { columns } = chart.data;
    const rows = givenRows(columns, op.rows);
    const last = chart.data.rows.length;
    const at = op.row === undefined ? last : wholeNumber("row", op.row, last);
    withinLimit(last + rows.length, "rows");
    return onRows(
      chart,
      columns,
      storedRows(columns, chart.data.rows).toSpliced(at, 0, ...rows),
    );
  },

  removeRow(chart, op) {
    wholeNumber("row", op.row, chart.data.rows.length - 1);
    return done(removeRow(chart, op.row));
  },

  setCell(chart, op) {
    const index = findColumn(chart, op.column);
    wholeNumber("row", op.row, chart.data.rows.length - 1);
    const { value } = op;
    const number = chart.data.columns[index].type === "number";
    if (
      value !== null &&
      typeof value !== "number" &&
      (number || typeof value !== "string")
    )
      refuse(
        "bad-argument",
        `value must be a number${number ? "" : ", a text"} or null.`,
      );
    return done(setCell(chart, op.row, index, value));
  },

  addColumn(chart, op) {
    if (typeof op.column !== "string")
      refuse("bad-argument", "column must be the new column's key.");
    const set = columnFields(
      "set",
      op.set,
      COLUMN_FIELDS.filter((field) => field !== "type"),
    );
    if (chart.data.columns.some((item) => item.key === op.column))
      refuse(
        "duplicate-id",
        `the data already has a column ${quoted(op.column)}.`,
      );
    withinLimit(chart.data.columns.length + 1, "columns");
    const made = done(addColumn(chart, set.label ?? op.column));
    const index = made.data.columns.length - 1;
    const columns = made.data.columns.with(index, {
      ...made.data.columns[index],
      key: op.column,
    });
    return withColumnFields(
      done(replaceDataKept(made, { columns, rows: made.data.rows })),
      index,
      set,
    );
  },

  setColumn(chart, op) {
    const index = findColumn(chart, op.column);
    return withColumnFields(
      chart,
      index,
      columnFields("set", op.set, COLUMN_FIELDS),
    );
  },

  removeColumn(chart, op) {
    return done(removeColumn(chart, findColumn(chart, op.column)));
  },

  setRole(chart, op) {
    drawnOnly(
      chart,
      "has no roles for its columns; its measures name the columns they read.",
    );
    const index = findColumn(chart, op.column);
    const on = op.on ?? true;
    if (typeof on !== "boolean")
      refuse("bad-argument", "on must be true or false.");
    const roles = columnRoles(chart)?.[index].roles.map((item) => item.id);
    if (roles && !roles.includes(op.role))
      refuse(
        "bad-argument",
        `${quoted(op.column)} can be ${roles.join(", ") || "nothing"} in this chart, not ${quoted(op.role)}.`,
      );
    return done(setColumnRole(chart, index, op.role, on));
  },

  setLanguage(chart, op) {
    drawnOnly(chart, "has no language.");
    if (op.language !== null) oneOf("language", op.language, CHART_LANGUAGES);
    return done(setLanguage(chart, op.language));
  },
};

const refused = (reason, message) => ({
  ok: false,
  index: null,
  op: null,
  reason,
  message,
});

/**
 * `operations` applied in order to the chart `text`: `{ok: true, text}`, or `{ok: false, index,
 * op, reason, message, diagnostics?, suggestion?}` for the first that cannot be applied. Reasons:
 * `unknown-op`, `bad-argument`, `not-found`, `duplicate-id`, `no-room`, `too-large`, `invalid` (the
 * format refuses the chart it would leave, with its `diagnostics`), `old-formula-syntax` (DG-596 M7:
 * an `addColumn` or `setColumn` formula in the DG-559 language, with its conversion in
 * `suggestion`) and `unreadable` (the text is no valid chart). Never throws on user input.
 */
export function applyChartOperations(text, operations) {
  if (!Array.isArray(operations) || operations.length === 0)
    return refused(
      "bad-argument",
      "operations must be a list of at least one operation.",
    );
  if (operations.length > CHART_OPERATIONS_MAX)
    return refused(
      "bad-argument",
      `At most ${CHART_OPERATIONS_MAX} operations per call.`,
    );
  const { chart: before } = loadChart(text);
  if (!before)
    return refused(
      "unreadable",
      "The revision's text is not a valid chart: send the whole text instead.",
    );
  let chart = before;
  for (const [index, op] of operations.entries()) {
    const name = isPlainObject(op) ? op.op : undefined;
    try {
      if (typeof name !== "string" || !Object.hasOwn(OPERATIONS, name))
        refuse(
          "unknown-op",
          `op must be one of ${CHART_OPERATION_NAMES.join(", ")}.`,
        );
      const { op: _op, ...given } = op;
      const takes = CHART_OPERATION_ARGUMENTS[name];
      const stray = Object.keys(given).find((key) => !takes.includes(key));
      if (stray !== undefined)
        refuse(
          "bad-argument",
          `${name} has no argument ${quoted(stray)}; it takes ${takes.join(", ")}.`,
        );
      chart = OPERATIONS[name](chart, op);
    } catch (error) {
      if (!(error instanceof OperationRefusal)) throw error;
      return {
        ok: false,
        index,
        op: typeof name === "string" ? name.slice(0, 64) : null,
        reason: error.reason,
        message: `Operation ${index}: ${error.message}`,
        ...(error.diagnostics ? { diagnostics: error.diagnostics } : {}),
        ...(error.suggestion === undefined
          ? {}
          : { suggestion: error.suggestion }),
      };
    }
  }
  const edited = editChartText(text, before, chart, { loaded: true });
  const bytes = Buffer.byteLength(edited, "utf8");
  if (bytes > CHART_LIMITS.bytes)
    return refused(
      "too-large",
      `After these operations the chart would be ${counted(bytes)} bytes; a chart holds at most ${counted(CHART_LIMITS.bytes)}. Send fewer rows or columns, or shorter texts.`,
    );
  return { ok: true, text: edited };
}
