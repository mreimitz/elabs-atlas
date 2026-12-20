/**
 * The table format, version 1 (DG-584; RS-45 user tables, contract section 3): constants and
 * limits shared by the validator (table-source.mjs) and the published JSON Schema
 * (table-json-schema.mjs), so the two cannot name different values. Pure data, no imports.
 *
 * One format family: a table (`table: 1`), a workbook (`workbook: 1`) and a form (`form: 1`).
 * Rows are never part of any of them; they live in the row store.
 */
export const TABLE_VERSION = 1;

/** Limits of the definition (contract section 4.5; operator settings may lower or raise the
 * count limits of the store, these are the defaults the format itself states). */
export const TABLE_LIMITS = Object.freeze({
  columns: 200,
  views: 50,
  colours: 5,
  formulas: 50,
  formulaLength: 500,
  options: 200,
  examples: 50,
  filters: 20,
  questions: 100,
  people: 200,
  label: 200,
  about: 600,
  intro: 2000,
  unit: 40,
  keyLength: 64,
  widthMin: 40,
  widthMax: 1200,
  tablesPerWorkbook: 20,
  /** A cell, in characters; a row, in bytes. The row store enforces them. */
  cellCharacters: 10000,
  rowBytes: 32768,
});

export const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
/** A reference to a stored table: `ws/<id>`; a template names it as `ws/<words>`. */
export const REF_PATTERN = /^ws\/[0-9a-f-]{36}$|^ws\/<[a-z ]+>$/;
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const COLUMN_TYPES = Object.freeze([
  "text",
  "number",
  "date",
  "check",
  "choice",
  "person",
  "link",
  "lookup",
  "rollup",
  "formula",
]);
/**
 * DG-583: a formula column holds `formula` (the Atlas formula language of DG-596, stored with
 * column keys: `{days} * {rate}`) and no cells of its own. Its kind is derived from the formula
 * and the kinds of the columns it reads (table-formula.mjs), never from its results and never
 * written: one of these (`boolean` is "yes or no").
 */
export const FORMULA_KINDS = Object.freeze([
  "number",
  "text",
  "date",
  "boolean",
  "list",
]);
export const TOTALS = Object.freeze(["sum", "average"]);
export const ROLLUP_AGGREGATES = Object.freeze([
  "sum",
  "count",
  "average",
  "largest",
  "smallest",
]);
export const ROW_RIGHTS = Object.freeze([
  "owners",
  "contributors",
  "readers",
  "chosen",
]);
export const VIEW_KINDS = Object.freeze(["grid", "board"]);
export const FILTER_OPS = Object.freeze([
  "is",
  "isNot",
  "has",
  "above",
  "below",
  "before",
  "after",
  "empty",
]);
export const COLOUR_TONES = Object.freeze([
  "attention",
  "watch",
  "good",
  "note",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "chart-6",
  "chart-7",
  "chart-8",
]);
export const COLOUR_SCOPES = Object.freeze(["row", "cell"]);
export const FORM_NAMES = Object.freeze(["fixed", "typed"]);
export const FORM_AFTER = Object.freeze(["own", "totals"]);

/** Column keys the definition allows, whatever the type (a type-specific rule is a diagnostic). */
export const COLUMN_KEYS = Object.freeze([
  "key",
  "label",
  "type",
  "about",
  "unit",
  "total",
  "internal",
  "width",
  "options",
  "list",
  "table",
  "many",
  "via",
  "column",
  "link",
  "agg",
  "where",
  "formula",
]);

/**
 * The marker of a value that does not fit its column. It belongs to a row's cell, not to the
 * definition: the row store keeps the text as typed and flags it. Documented here so the
 * format has one name for it.
 */
export const BAD_VALUE_FLAG = "bad";
