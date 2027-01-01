/**
 * The chart source format, version 1 (DG-554; RS-42 Chart Studio concept). Parse, validate and
 * normalize a chart's YAML, and write a chart back as YAML. Pure and React free: no Node APIs,
 * no I/O, so a server, MCP and the browser can share it. It never throws on user input, and it
 * treats the source as data: nothing in it is run. Constants, the form catalogue and the limits
 * are in chart-schema.mjs; the values computed from the data are in chart-values.mjs.
 *
 * A chart whose form is a key-figure card form (DG-562) has `measures`, `period` and `options`
 * instead of an encoding; its checks, defaults and writer are in chart-card-source.mjs, reached
 * through the same four functions here. Its shape is in docs/chart-format.md.
 *
 * The shape (every key not listed is refused):
 *
 *   chart: 1                      # format version (required)
 *   title: On-time delivery 2026  # required
 *   form: line                    # required; a buildable form of the catalogue (`CHART_FORMS`)
 *   data:                         # required
 *     columns:                    # at least one; `key` unique
 *       - { key: month, label: Month, type: date }
 *       - { key: region, label: Region, type: text }
 *       - { key: on_time, label: On-time delivery, type: number, unit: "%" }
 *         # a number column may have `formula: "{revenue} - {cost}"` (chart-formula.mjs): its values
 *         # are worked out, and the rows have no cell for it
 *     rows:                       # one list per row, one cell per column, in column order
 *       - [2026-01, North, 91]
 *   encoding:                     # required
 *     x: month                    # any column
 *     y: on_time                  # one number column, or a list of them
 *     series: region              # optional text column; then `y` is one column
 *   panels: { by: region, order: data|lowest-last-first|highest-last-first, sharedScale: true,
 *             columns: 1-6, baseline: <series>, title: "{panel.name}: {latest.value}" }
 *             # all optional; without `by`, one per series; a title's values are the panel's own
 *   table: { columns?: [{ kind, key, … }], sort?: { key, order? }, narrow?: drop|cards }
 *             # DG-564: what a table shows; its shape is in chart-table.mjs
 *   map: { layer?, edition?, scale?, steps?, breaks?, symbols?, labels?, inset?, fit? }
 *             # DG-566: what a filled map shows; its shape is in chart-map.mjs
 *   marks:
 *     - { id, kind: reference-line, value: 90, label?,
 *         shade?: off|below|above|good-above|good-below }
 *         # good-above, good-below: the line chart fills between its line and this one, in
 *         # the story colour where the values are good and in red where they are not; it
 *         # follows the one line a panel draws, or the emphasised one
 *     - { id, kind: range, from, to, axis?: x|y, label? }  # y: a band of values, two numbers,
 *         # `from` below `to`; x: a period, two values of the x column. Default: y for two
 *         # numbers, otherwise x
 *     - { id, kind: note, at: { x: <x value>, series?: <series> }, text }
 *     - { id, kind: target, column: <number column>, label? }  # DG-563: a target per row,
 *         # each row's value in the column drawn as a tick at its x value; the column is not
 *         # drawn otherwise. With a series column the ticks follow one series: the one a panel
 *         # draws, else the emphasised one
 *   emphasis: { mode: rule|pick|off, rule?: furthest-below-reference|highest-last|
 *               largest-change, pick?: <series> }
 *   text:                         # the frame texts (DG-562 adds note, byline, download, logo)
 *     headline: { text, show?: true|false }     # also subheader, note, source and byline
 *     download: { show?: true|false }           # a link to the data; also logo; off by default
 *     description: { text }                     # read out by a screen reader, never drawn
 *   parts:                        # required; in reading order; at least one `chart`; at most 6,
 *                                 # filling at most 3 rows of 12 columns (`partRows`)
 *     - { id, kind: figure, value: <FIGURE_VALUES>, series?: <series>,
 *         width?: quarter|third|half, phone?: show|hide, column?: show|hide }
 *         # `series` only with a value about one series (SERIES_FIGURE_VALUES)
 *     - { id, kind: chart, width?: quarter|third|half|two-thirds|three-quarters|full,
 *         form?: line|columns|bars, series?: <series>, height?: short|medium|tall,
 *         phone?: show|hide, column?: show|hide }
 *         # a quarter or a third wide: a small chart; a row is as tall as its tallest chart
 *     - { id, kind: text, text, width?: third|half|full, phone?: show|hide,
 *         column?: show|hide }
 *         # `hide` leaves a part out on a phone or in a text column; each shows one chart or more
 *   sizes:                        # optional (DG-562): what differs from the automatic
 *                                 # arrangement in a text column (`column`) and on a `phone`
 *     phone: { order?: [<part id>, …], beside?: [<part id>, …], stacked?: [<part id>, …] }
 *         # a part stands for its whole row: the order of the rows, the rows kept side by side,
 *         # the stacked ones
 *   steps:                        # the walkthrough; each step is a state of this chart
 *     - { id, title?, narration?, state?: { marks?: [<mark id>, …], emphasis?: <emphasis>,
 *         panels?: <panels> | off, focus?: <part id>, series?: [<series>, …],
 *         period?: { from?: <x>, to?: <x> }, open?: [<item name>, …] } }
 *   design: { … }                 # plain data handed to the drawing library; see below
 *
 * Cells: a number cell is a finite number or empty (null, a gap); a text cell is text; a date
 * cell is `YYYY`, `YYYY-MM` or `YYYY-MM-DD` (a bare year may be written as a number). A series is
 * a value of the `series` column, or (with no `series` column) a `y` column; `emphasis.pick` and
 * a note's `at.series` name it by that value or that column key. Marks, parts and steps share
 * one ID space (`ID_PATTERN`). A headline, a subheader, a note, the description and a text part
 * may hold value placeholders (`CHART_PLACEHOLDERS`, written `{below.count}`); an unknown one is
 * refused.
 * `state.marks` lists the marks a step shows (absent: all of them); `state.focus` names the one
 * part that stands out while the others are dimmed (absent: none); `state.series` lists the
 * series drawn and `state.period` the x values, both ends included (absent: all of them; read by
 * forms drawn as lines, areas, bars or points). `state.open` names the items of a driver tree
 * whose children the step shows, each with every item above it (absent: the whole tree; DG-565).
 * `design` is passed through
 * as written and never interpreted here: mappings, lists, text, numbers and booleans only, at
 * most `CHART_LIMITS.designDepth` deep and `CHART_LIMITS.design` bytes as JSON, no markup, no
 * script text and no prototype keys. Anchors, aliases, explicit tags and several documents are
 * refused, as in the whiteboard source.
 *
 * Exports
 * - `parseChart(text, { maxBytes? })` `{ value, document, diagnostics }`: the YAML read. `value`
 *   is the plain value (null when the text is unreadable or over the byte limit).
 * - `validateChart(value, { rows? })` the diagnostics of a plain value.
 * - `normalizeChart(value, { rows? })` the chart with every default filled in (for a valid value).
 * - `readChart(text, options)`: `loadChart` for a reader's drawing, which also draws a stored
 *   chart past a drawable limit (DG-562: more than three rows of parts) and names it.
 * - `loadChart(text, options)` `{ chart, diagnostics }`: all three, `chart` null when any
 *   diagnostic is reported; each diagnostic carries the 1-based `line` of its place when found.
 * - `loadChartDefinition(text, options)`: `loadChart` that needs no rows for a chart that reads a
 *   table: its `data.rows` is null ("not loaded"), and only what needs no value is checked.
 * - `loadWorkedChart(text, { rows, worked, maxBytes? })`: `loadChart` for a chart whose formulas
 *   were worked out over more rows than it draws (chart-table-rows.mjs, `resolveChart`).
 * - `inlineChart(chart)` a loaded chart that reads a table, with those rows as its own.
 * - `serializeChart(chart)` a normalized chart as YAML text; loading it gives the same chart.
 *
 * DG-593: `data` holds `columns` and `rows`, or `table: { ref, view?, columns }`: the rows come
 * from a table asset. `options.rows` gives them (chart-shaped, chart-table-rows.mjs makes them);
 * without it such a chart is refused with `rows-not-loaded`, so that no caller draws it as an
 * empty chart. `rows: null` asks for the definition alone. A chart with its own rows ignores it.
 *
 * Diagnostic: `{ code, severity: "error", path, message, limit?, line? }`; `path` is the place
 * (`marks[2].value`, "" for the whole source), `limit` names the limit of a `capacity-exceeded`
 * (a key of `CHART_LIMITS`). Every diagnostic is an error: a valid chart has none. At most 200
 * are reported.
 */
import {
  Document,
  LineCounter,
  isAlias,
  isMap,
  isPair,
  isScalar,
  isSeq,
  parseDocument,
  visit,
} from "yaml";
import {
  computeRows,
  formulaProblems,
  isComputed,
  storedRows,
} from "./chart-formula.mjs";
import {
  CHART_LANGUAGES,
  CHART_LIMITS,
  CHART_SIZES,
  CHART_PLACEHOLDERS,
  PANEL_PLACEHOLDERS,
  CHART_VERSION,
  COLUMN_KEY_PATTERN,
  COLUMN_TYPES,
  DATE_FORMATS,
  EMPHASIS_MODES,
  EMPHASIS_RULES,
  TREE_RULES,
  FIGURE_VALUES,
  SERIES_FIGURE_VALUES,
  FORMAT_DECIMALS,
  FRAME_TEXTS,
  ID_PATTERN,
  MARK_KINDS,
  MARK_SHADES,
  NUMBER_FORMATS,
  PANEL_COLUMNS_MAX,
  PANEL_ORDERS,
  PART_CHART_FORMS,
  PART_DEFAULT_WIDTH,
  PART_HEIGHTS,
  PART_KINDS,
  PART_WIDTHS,
  PHONE_MODES,
  TABLE_REF_PATTERN,
  SIZE_LISTS,
  RANGE_AXES,
  TEXT_SLOTS,
  chartForm,
  frameTextSource,
  normalFrameText,
  partRows,
  placeholdersIn,
} from "./chart-schema.mjs";
import { xRank } from "./chart-values.mjs";
import { checkTable, normalTable, plainTable } from "./chart-table.mjs";
import { checkMap, normalMap, plainMap } from "./chart-map.mjs";
import {
  TREE_FORM,
  isTreeForm,
  checkTree,
  checkTreeOpen,
  normalTree,
  plainTree,
} from "./chart-tree.mjs";
import { checkLinks } from "./chart-links.mjs";
import {
  cardChartSource,
  checkCardChart,
  normalizeCardChart,
} from "./chart-card-source.mjs";

export { isCardChart } from "./chart-card-source.mjs";

const MAX_DIAGNOSTICS = 200;
const UTF8 = new TextEncoder();

const ROOT_KEYS = [
  "chart",
  "title",
  "language",
  "form",
  "data",
  "encoding",
  "window",
  "panels",
  "table",
  "map",
  "tree",
  "marks",
  "emphasis",
  "text",
  "parts",
  "sizes",
  "steps",
  "design",
];
const MARK_FIELDS = {
  "reference-line": [
    ["id", "kind", "value"],
    ["label", "shade"],
  ],
  range: [
    ["id", "kind", "from", "to"],
    ["axis", "label"],
  ],
  note: [["id", "kind", "at", "text"], ["textAt"]],
  target: [["id", "kind", "column"], ["label"]],
};
const PART_FIELDS = {
  figure: [
    ["id", "kind", "value"],
    ["series", "width", "phone", "column"],
  ],
  chart: [
    ["id", "kind"],
    ["width", "form", "series", "height", "phone", "column"],
  ],
  text: [
    ["id", "kind", "text"],
    ["width", "phone", "column"],
  ],
};
/** An ID of a table's view, as the table format writes it. */
const VIEW_ID_PATTERN = COLUMN_KEY_PATTERN;
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// ── Paths and diagnostics ──────────────────────────────────────────────────

/** `["marks", 2, "value"]` → `marks[2].value`. */
function pathText(segments) {
  let out = "";
  for (const segment of segments)
    out +=
      typeof segment === "number"
        ? `[${segment}]`
        : out
          ? `.${segment}`
          : segment;
  return out;
}

/** `marks[2].value` → `["marks", 2, "value"]`. */
function pathSegments(path) {
  return (path.match(/[^.[\]]+|\[\d+\]/g) ?? []).map((part) =>
    part.startsWith("[") ? Number(part.slice(1, -1)) : part,
  );
}

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isMissing = (value) => value === undefined || value === null;

const describe = (value) =>
  value === null || value === undefined
    ? "nothing"
    : Array.isArray(value)
      ? "a list"
      : typeof value === "object"
        ? "a mapping"
        : typeof value === "string"
          ? JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value)
          : String(value);

const count = (n) => n.toLocaleString("en-US");
const list = (values) => values.map((value) => `\`${value}\``).join(", ");

/**
 * The problems found. DG-593: the rows of a table change without anybody saving the chart, so what
 * they cause (`rowsChanged`) is a warning for a chart that reads one (`reads`) and an error, as
 * ever, for a chart with its own rows. Warnings are kept apart: `items` holds the errors alone.
 */
class Report {
  constructor(reads = false) {
    this.items = [];
    this.warnings = [];
    this.reads = reads;
  }
  add(code, segments, message, extra) {
    this.put(this.items, "error", code, segments, message, extra);
  }
  rowsChanged(code, segments, message, extra) {
    if (this.reads)
      this.put(this.warnings, "warning", code, segments, message, extra);
    else this.add(code, segments, message, extra);
  }
  put(to, severity, code, segments, message, extra) {
    if (to.length >= MAX_DIAGNOSTICS) return;
    to.push({ code, severity, path: pathText(segments), message, ...extra });
  }
  get all() {
    return [...this.items, ...this.warnings].slice(0, MAX_DIAGNOSTICS);
  }
}

// ── Parse ──────────────────────────────────────────────────────────────────

const firstLine = (message) => String(message).split("\n")[0];

/** Reads the text as YAML. Over the byte limit nothing is parsed. */
export function parseChart(text, options = {}) {
  const report = new Report();
  if (typeof text !== "string") {
    report.add("not-a-chart", [], "The source is not text.");
    return { value: null, document: null, diagnostics: report.items };
  }
  const maxBytes = options.maxBytes ?? CHART_LIMITS.bytes;
  const bytes = UTF8.encode(text).length;
  if (bytes > maxBytes) {
    report.add(
      "capacity-exceeded",
      [],
      `The source is ${count(bytes)} bytes; the limit is ${count(maxBytes)} bytes.`,
      { limit: "bytes" },
    );
    return { value: null, document: null, diagnostics: report.items };
  }
  const lineCounter = new LineCounter();
  let document;
  try {
    document = parseDocument(text, { lineCounter, prettyErrors: false });
  } catch {
    report.add("yaml-syntax", [], "The source is not readable YAML.");
    return { value: null, document: null, diagnostics: report.items };
  }
  document.lineCounter = lineCounter;
  for (const error of document.errors) {
    const line = lineCounter.linePos(error.pos?.[0] ?? 0).line;
    if (error.code === "DUPLICATE_KEY")
      report.add(
        "yaml-duplicate-key",
        [],
        "A key appears twice in one mapping.",
        { line },
      );
    else if (error.code === "MULTIPLE_DOCS")
      report.add(
        "yaml-unsupported",
        [],
        "The source holds more than one YAML document.",
        { line },
      );
    else
      report.add(
        "yaml-syntax",
        [],
        `The YAML cannot be read: ${firstLine(error.message)}`,
        { line },
      );
  }
  if (report.items.length > 0)
    return { value: null, document, diagnostics: report.items };
  visit(document, (_key, node) => {
    if (report.items.length > 0) return visit.BREAK;
    let problem = null;
    if (isAlias(node)) problem = "an alias";
    else if (node && typeof node === "object" && !isPair(node) && node.anchor)
      problem = "an anchor";
    // The parser sets `tag` only for a tag written in the source (`!!str 1`, `!thing x`).
    else if (node && typeof node === "object" && !isPair(node) && node.tag)
      problem = "an explicit tag";
    if (problem === null) return undefined;
    const line = lineCounter.linePos(node.range?.[0] ?? 0).line;
    report.add(
      "yaml-unsupported",
      [],
      `The source uses ${problem}; a chart is plain YAML.`,
      { line },
    );
    return visit.BREAK;
  });
  if (report.items.length > 0)
    return { value: null, document, diagnostics: report.items };
  let value;
  try {
    value = document.toJS({ maxAliasCount: 0 });
  } catch {
    report.add("yaml-syntax", [], "The YAML cannot be read.");
    return { value: null, document, diagnostics: report.items };
  }
  return { value: value ?? null, document, diagnostics: [] };
}

// ── Validate: small checks ─────────────────────────────────────────────────

function checkKeys(report, value, segments, allowed) {
  for (const key of Object.keys(value))
    if (!allowed.includes(key))
      report.add(
        "unknown-prop",
        [...segments, key],
        `\`${key}\` is not a property here. Allowed: ${list(allowed)}.`,
      );
}

function requireKeys(report, value, segments, keys) {
  let ok = true;
  for (const key of keys) {
    if (!isMissing(value[key])) continue;
    ok = false;
    report.add("missing-prop", [...segments, key], `\`${key}\` is required.`);
  }
  return ok;
}

/** A mapping at `segments`, or a `wrong-type` diagnostic. */
function checkRecord(report, value, segments, what) {
  if (isRecord(value)) return true;
  report.add(
    "wrong-type",
    segments,
    `${what} is a mapping; found ${describe(value)}.`,
  );
  return false;
}

function checkList(report, value, segments, what) {
  if (Array.isArray(value)) return true;
  report.add(
    "wrong-type",
    segments,
    `${what} is a list; found ${describe(value)}.`,
  );
  return false;
}

/** Text of at most `CHART_LIMITS[limit]` characters; not empty unless `empty` is allowed. */
function checkText(
  report,
  value,
  segments,
  { limit = "text", empty = false } = {},
) {
  if (typeof value !== "string") {
    report.add(
      "wrong-type",
      segments,
      `Text is expected here; found ${describe(value)}.`,
    );
    return false;
  }
  if (!empty && value.trim() === "") {
    report.add("out-of-range", segments, "This text must not be empty.");
    return false;
  }
  if (value.length > CHART_LIMITS[limit]) {
    report.add(
      "capacity-exceeded",
      segments,
      `This text has ${count(value.length)} characters; the limit is ${count(CHART_LIMITS[limit])}.`,
      { limit },
    );
    return false;
  }
  return true;
}

/**
 * Text that may hold value placeholders: every `{name.part}` in it must be a known one. A panel
 * title also knows `{panel.name}` (DG-563).
 */
function checkPlaceholders(
  report,
  value,
  segments,
  known = CHART_PLACEHOLDERS,
) {
  for (const name of new Set(placeholdersIn(value)))
    if (!known.includes(name))
      report.add(
        "unknown-placeholder",
        segments,
        `\`{${name}}\` is not a value this chart can fill in. Known: ${list(known.map((each) => `{${each}}`))}.`,
      );
}

function checkEnum(report, value, segments, choices) {
  if (choices.includes(value)) return true;
  report.add(
    typeof value === "string" ? "not-in-enum" : "wrong-type",
    segments,
    `${describe(value)} is not allowed here. Use one of: ${list(choices)}.`,
  );
  return false;
}

function checkBoolean(report, value, segments) {
  if (typeof value === "boolean") return true;
  report.add(
    "wrong-type",
    segments,
    `\`true\` or \`false\` is expected here; found ${describe(value)}.`,
  );
  return false;
}

function checkFinite(report, value, segments) {
  if (typeof value === "number" && Number.isFinite(value)) return true;
  report.add(
    typeof value === "number" ? "out-of-range" : "wrong-type",
    segments,
    `A finite number is expected here; found ${describe(value)}.`,
  );
  return false;
}

function claimId(report, ids, value, segments, what) {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    report.add(
      "bad-id",
      segments,
      `${describe(value)} is no ID: start with a letter, then letters, digits, \`_\` or \`-\`, at most 64 characters.`,
    );
    return false;
  }
  if (ids.has(value)) {
    report.add(
      "duplicate-id",
      segments,
      `The ID \`${value}\` is already used by ${ids.get(value)}; marks, parts and steps share one set of IDs.`,
    );
    return false;
  }
  ids.set(value, what);
  return true;
}

function overLimit(report, length, segments, limit, what, more = "") {
  if (length <= CHART_LIMITS[limit]) return false;
  report.add(
    "capacity-exceeded",
    segments,
    `The chart has ${count(length)} ${what}; the limit is ${count(CHART_LIMITS[limit])}.${more}`,
    { limit },
  );
  return true;
}

// ── Validate: data ─────────────────────────────────────────────────────────

const DATE_PATTERN = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

/** A date cell as text (`2026`, `2026-01`, `2026-01-31`), or null when it is no date. */
export function dateText(value) {
  const text =
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1000 &&
    value <= 9999
      ? String(value)
      : value;
  if (typeof text !== "string") return null;
  const match = DATE_PATTERN.exec(text);
  if (!match) return null;
  const month = match[2] === undefined ? 1 : Number(match[2]);
  const day = match[3] === undefined ? 1 : Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const days = new Date(Date.UTC(Number(match[1]), month, 0)).getUTCDate();
  return day <= days ? text : null;
}

/** The value an x cell is compared by: a date or text as text, a number as itself. */
const xKey = (type, cell) => (type === "date" ? dateText(cell) : cell);

/** DG-559: how a column is written: a number `{ style, decimals? }`, a date `{ style }`. */
function checkFormat(report, format, at, type) {
  if (!checkRecord(report, format, at, "`format`")) return;
  if (type === "text") {
    report.add(
      "bad-column-type",
      at,
      "Only a number or a date column has a format; text is written as it is.",
    );
    return;
  }
  if (type !== "number" && type !== "date") return;
  checkKeys(
    report,
    format,
    at,
    type === "number" ? ["style", "decimals"] : ["style"],
  );
  if (requireKeys(report, format, at, ["style"]))
    checkEnum(
      report,
      format.style,
      [...at, "style"],
      type === "number" ? NUMBER_FORMATS : DATE_FORMATS,
    );
  if (type !== "number" || isMissing(format.decimals)) return;
  if (
    !Number.isInteger(format.decimals) ||
    format.decimals < 0 ||
    format.decimals > FORMAT_DECIMALS
  )
    report.add(
      "out-of-range",
      [...at, "decimals"],
      `The decimals of a format are a whole number from 0 to ${FORMAT_DECIMALS}; found ${describe(format.decimals)}.`,
    );
}

/**
 * DG-559: the formulas of the computed columns, each checked against the other columns. A chart
 * has at most `CHART_LIMITS.computed` of them.
 */
function checkFormulas(report, columns, columnsAt) {
  const computed = columns.filter(isComputed);
  if (computed.length === 0) return;
  overLimit(
    report,
    computed.length,
    columnsAt,
    "computed",
    "columns with a formula",
  );
  for (const { index, code, message } of formulaProblems(columns))
    report.add(code, [...columnsAt, index, "formula"], message);
}

/**
 * DG-593: checks `data.table` itself (its columns are read like inline ones). `rows` undefined:
 * nobody gave the table's rows, which is a problem of its own.
 */
function checkTableSource(report, data, rows) {
  const at = ["data", "table"];
  for (const key of ["columns", "rows"])
    if (data[key] !== undefined)
      report.add(
        "unknown-prop",
        ["data", key],
        `A chart that reads a table has no \`${key}\` of its own: \`data\` holds either \`table\`, or \`columns\` and \`rows\`.`,
      );
  const table = data.table;
  if (!checkRecord(report, table, at, "`table`")) return false;
  if (rows === undefined)
    report.add(
      "rows-not-loaded",
      at,
      "This chart reads its rows from a table, and they are not loaded here.",
    );
  checkKeys(report, table, at, ["ref", "view", "columns"]);
  if (!isMissing(table.ref)) {
    if (typeof table.ref !== "string" || !TABLE_REF_PATTERN.test(table.ref))
      report.add(
        "bad-id",
        [...at, "ref"],
        `\`ref\` names one table as \`ws/<table id>\`; found ${describe(table.ref)}.`,
      );
  }
  if (
    !isMissing(table.view) &&
    (typeof table.view !== "string" || !VIEW_ID_PATTERN.test(table.view))
  )
    report.add(
      "bad-id",
      [...at, "view"],
      `\`view\` is the ID of one of the table's views; found ${describe(table.view)}.`,
    );
  return requireKeys(report, table, at, ["ref", "columns"]);
}

/**
 * Checks `data`. Returns `{ columns: Map<key, { type, index }>, rows }` when the table is sound
 * enough to check references against, otherwise null. `rows` has the computed cells too; it is
 * null for a chart that reads a table whose rows are not given (`options.rows`, DG-593).
 */
function checkData(report, data, options) {
  if (!checkRecord(report, data, ["data"], "`data`")) return null;
  const linked = data.table !== undefined;
  const given = options.rows;
  const columnsAt = linked ? ["data", "table", "columns"] : ["data", "columns"];
  checkKeys(report, data, ["data"], ["columns", "rows", "table"]);
  if (linked) {
    if (!checkTableSource(report, data, given)) return null;
  } else if (!requireKeys(report, data, ["data"], ["columns", "rows"]))
    return null;
  const source = linked
    ? { columns: data.table.columns, rows: given ?? null }
    : data;
  const before = report.items.length;
  const columns = new Map();
  const types = [];
  if (checkList(report, source.columns, columnsAt, "`columns`")) {
    if (source.columns.length === 0)
      report.add(
        "out-of-range",
        columnsAt,
        "A chart needs at least one column.",
      );
    overLimit(report, source.columns.length, columnsAt, "columns", "columns");
    for (const [index, column] of source.columns
      .slice(0, CHART_LIMITS.columns)
      .entries()) {
      const at = [...columnsAt, index];
      types.push(null);
      if (!checkRecord(report, column, at, "A column")) continue;
      checkKeys(report, column, at, [
        "key",
        "label",
        "type",
        "unit",
        "format",
        "formula",
      ]);
      if (!requireKeys(report, column, at, ["key", "type"])) continue;
      if (
        typeof column.key !== "string" ||
        !COLUMN_KEY_PATTERN.test(column.key)
      )
        report.add(
          "bad-id",
          [...at, "key"],
          `${describe(column.key)} is no column key: start with a letter, then letters, digits or \`_\`, at most 64 characters.`,
        );
      else if (columns.has(column.key))
        report.add(
          "duplicate-column",
          [...at, "key"],
          `The column key \`${column.key}\` is used twice.`,
        );
      else if (checkEnum(report, column.type, [...at, "type"], COLUMN_TYPES)) {
        columns.set(column.key, { type: column.type, index });
        types[index] = column.type;
      }
      if (!isMissing(column.label))
        checkText(report, column.label, [...at, "label"], { limit: "label" });
      if (!isMissing(column.unit)) {
        if (
          checkText(report, column.unit, [...at, "unit"], { limit: "label" }) &&
          column.type !== "number"
        )
          report.add(
            "bad-column-type",
            [...at, "unit"],
            "Only a number column has a unit.",
          );
      }
      if (!isMissing(column.format))
        checkFormat(report, column.format, [...at, "format"], column.type);
      if (
        isComputed(column) &&
        checkText(report, column.formula, [...at, "formula"], {
          limit: "formula",
        }) &&
        column.type !== "number"
      )
        report.add(
          "bad-column-type",
          [...at, "formula"],
          "Only a number column has a formula.",
        );
    }
    if (report.items.length === before)
      checkFormulas(report, source.columns, columnsAt);
  }
  if (linked && source.rows === null)
    return report.items.length > before ? null : { columns, rows: null };
  if (!checkList(report, source.rows, ["data", "rows"], "`rows`")) return null;
  if (overLimit(report, source.rows.length, ["data", "rows"], "rows", "rows"))
    return null;
  if (report.items.length > before) return null;
  const stored = types.filter((_, index) => !isComputed(source.columns[index]));
  const without = stored.length < types.length ? " without a formula" : "";
  for (const [index, row] of source.rows.entries()) {
    const at = ["data", "rows", index];
    if (!Array.isArray(row) || row.length !== stored.length) {
      report.add(
        "bad-row",
        at,
        `A row is a list with one cell per column${without} (${stored.length}); found ${Array.isArray(row) ? `${row.length} cells` : describe(row)}.`,
      );
      continue;
    }
    for (const [cellIndex, cell] of row.entries()) {
      const type = stored[cellIndex];
      // Named only for a cell that is refused: a chart may have a hundred thousand.
      const cellAt = () => [...at, cellIndex];
      if (typeof cell === "string" && cell.length > CHART_LIMITS.cell) {
        report.add(
          "capacity-exceeded",
          cellAt(),
          `This cell has ${count(cell.length)} characters; the limit is ${count(CHART_LIMITS.cell)}.`,
          { limit: "cell" },
        );
        continue;
      }
      if (type === "number") {
        if (
          cell === null ||
          (typeof cell === "number" && Number.isFinite(cell))
        )
          continue;
        report.add(
          "bad-cell",
          cellAt(),
          `A cell of a number column is a finite number or empty; found ${describe(cell)}.`,
        );
      } else if (type === "date") {
        if (dateText(cell) !== null) continue;
        report.add(
          "bad-cell",
          cellAt(),
          `A cell of a date column is a date written YYYY, YYYY-MM or YYYY-MM-DD; found ${describe(cell)}.`,
        );
      } else if (typeof cell !== "string")
        report.add(
          "bad-cell",
          cellAt(),
          `A cell of a text column is text (quote a number or a date); found ${describe(cell)}.`,
        );
    }
  }
  return report.items.length > before
    ? null
    : {
        columns,
        rows:
          (linked && options[WORKED]) ||
          computeRows(source.columns, source.rows).rows,
      };
}

/** A column key at `segments` that names a column of one of `types`. */
function checkColumn(report, table, value, segments, types, role) {
  if (typeof value !== "string") {
    report.add(
      "wrong-type",
      segments,
      `A column key is expected here; found ${describe(value)}.`,
    );
    return false;
  }
  if (!table) return false;
  const column = table.columns.get(value);
  if (!column) {
    report.add(
      "unknown-column",
      segments,
      `The data has no column \`${value}\`. Columns: ${list([...table.columns.keys()])}.`,
    );
    return false;
  }
  if (types && !types.includes(column.type)) {
    report.add(
      "bad-column-type",
      segments,
      `${role} needs a ${types.join(" or ")} column; \`${value}\` is a ${column.type} column.`,
    );
    return false;
  }
  return true;
}

/**
 * Checks `encoding`. Returns `{ x, xType, xValues: Set, series: string[] }` (what marks,
 * emphasis and steps refer to) when the encoding and the table are sound, otherwise null.
 * DG-593: without rows `xValues` is null, and so is `series` when a column names them.
 */
function checkEncoding(report, encoding, table) {
  const at = ["encoding"];
  if (!checkRecord(report, encoding, at, "`encoding`")) return null;
  checkKeys(report, encoding, at, ["x", "y", "series"]);
  if (!requireKeys(report, encoding, at, ["x", "y"])) return null;
  const before = report.items.length;
  checkColumn(report, table, encoding.x, [...at, "x"], null, "`x`");
  const many = Array.isArray(encoding.y);
  const y = many ? encoding.y : [encoding.y];
  if (y.length === 0)
    report.add("out-of-range", [...at, "y"], "`y` names at least one column.");
  for (const [index, key] of y.entries()) {
    const yAt = many ? [...at, "y", index] : [...at, "y"];
    if (!checkColumn(report, table, key, yAt, ["number"], "`y`")) continue;
    if (y.indexOf(key) !== index)
      report.add("bad-encoding", yAt, `\`y\` names \`${key}\` twice.`);
    else if (key === encoding.x)
      report.add(
        "bad-encoding",
        yAt,
        `\`${key}\` is already on \`x\`; a column is on one axis only.`,
      );
  }
  const hasSeries = !isMissing(encoding.series);
  if (hasSeries) {
    const ok = checkColumn(
      report,
      table,
      encoding.series,
      [...at, "series"],
      ["text"],
      "`series`",
    );
    if (ok && encoding.series === encoding.x)
      report.add(
        "bad-encoding",
        [...at, "series"],
        `\`${encoding.series}\` is already on \`x\`; the series column is another column.`,
      );
    if (y.length > 1)
      report.add(
        "bad-encoding",
        [...at, "y"],
        "With a `series` column, `y` is one column: the series come from the column's values.",
      );
  }
  if (!table || report.items.length > before) return null;
  const xColumn = table.columns.get(encoding.x);
  const xValues =
    table.rows &&
    new Set(table.rows.map((row) => xKey(xColumn.type, row[xColumn.index])));
  let series = y;
  if (hasSeries && !table.rows) series = null;
  else if (hasSeries) {
    const index = table.columns.get(encoding.series).index;
    series = [...new Set(table.rows.map((row) => row[index]))];
  }
  if (series && series.length > CHART_LIMITS.series) {
    // The columns on `y` are the definition's; the values of a series column are the rows'.
    const add = hasSeries ? "rowsChanged" : "add";
    report[add](
      "capacity-exceeded",
      at,
      `The chart has ${count(series.length)} series; the limit is ${count(CHART_LIMITS.series)}.`,
      { limit: "series" },
    );
    if (!hasSeries || !report.reads) return null;
  }
  return {
    x: encoding.x,
    xType: xColumn.type,
    xValues,
    series,
    seriesOfRows: hasSeries,
  };
}

// ── Validate: devices ──────────────────────────────────────────────────────

/**
 * DG-563: `by` is optional (without it, one panel per series); `columns` is how many panels stand
 * side by side at most; `baseline` names a series drawn behind every panel, and needs panels
 * split by series, so that it is one series across them.
 */
function checkPanels(report, panels, segments, table, encoding, drawn) {
  if (!checkRecord(report, panels, segments, "`panels`")) return;
  checkKeys(report, panels, segments, [
    "by",
    "order",
    "sharedScale",
    "columns",
    "baseline",
    "title",
  ]);
  if (
    !isMissing(panels.title) &&
    checkText(report, panels.title, [...segments, "title"], { limit: "label" })
  )
    checkPlaceholders(
      report,
      panels.title,
      [...segments, "title"],
      PANEL_PLACEHOLDERS,
    );
  if (!isMissing(panels.by))
    checkColumn(
      report,
      table,
      panels.by,
      [...segments, "by"],
      ["text"],
      "`panels.by`",
    );
  if (!isMissing(panels.order))
    checkEnum(report, panels.order, [...segments, "order"], PANEL_ORDERS);
  if (!isMissing(panels.sharedScale))
    checkBoolean(report, panels.sharedScale, [...segments, "sharedScale"]);
  if (
    !isMissing(panels.columns) &&
    !(
      Number.isInteger(panels.columns) &&
      panels.columns >= 1 &&
      panels.columns <= PANEL_COLUMNS_MAX
    )
  )
    report.add(
      typeof panels.columns === "number" ? "out-of-range" : "wrong-type",
      [...segments, "columns"],
      `\`panels.columns\` is a whole number from 1 to ${PANEL_COLUMNS_MAX}; found ${describe(panels.columns)}.`,
    );
  if (isMissing(panels.baseline)) return;
  checkSeriesName(report, panels.baseline, [...segments, "baseline"], drawn);
  const series = isRecord(encoding) ? encoding.series : undefined;
  if (!isMissing(panels.by) && panels.by !== series)
    report.add(
      "bad-encoding",
      [...segments, "baseline"],
      "A baseline is one series drawn behind every panel: split the panels by series (leave out `panels.by`, or name the series column there).",
    );
}

/** A series named at `segments`: text, and one of the chart's series when they are known. */
function checkSeriesName(report, value, segments, drawn) {
  if (!checkText(report, value, segments, { limit: "label" })) return;
  if (drawn?.series && !drawn.series.includes(value))
    report[drawn.seriesOfRows ? "rowsChanged" : "add"](
      "unknown-reference",
      segments,
      `The chart has no series ${describe(value)}. Series: ${list(drawn.series.slice(0, 12))}${drawn.series.length > 12 ? ", …" : ""}.`,
    );
}

/** An x value at `segments`: one that occurs in the x column. */
function checkXValue(report, value, segments, drawn) {
  if (typeof value !== "string" && typeof value !== "number") {
    report.add(
      "wrong-type",
      segments,
      `A value of the x column is expected here; found ${describe(value)}.`,
    );
    return;
  }
  if (!drawn) return;
  const key = xKey(drawn.xType, value);
  // What the column could never hold is wrong whatever the rows are.
  const possible =
    drawn.xType === "date"
      ? key !== null
      : typeof key === (drawn.xType === "number" ? "number" : "string");
  if (key === null || !(drawn.xValues ? drawn.xValues.has(key) : possible))
    report[possible ? "rowsChanged" : "add"](
      "unknown-reference",
      segments,
      `${describe(value)} is no value of the x column \`${drawn.x}\`.`,
    );
}

/** DG-558: the series a step shows: at least one of the chart's. */
function checkStepSeries(report, series, at, drawn) {
  if (isMissing(series)) return;
  if (!checkList(report, series, at, "`series`")) return;
  if (series.length === 0)
    report.add(
      "missing-prop",
      at,
      "`series` lists at least one series; leave it out to show all of them.",
    );
  for (const [index, name] of series.entries())
    checkSeriesName(report, name, [...at, index], drawn);
}

/** DG-556: where a note's text stands: any place on the axes, not only a point of the data. */
function checkTextPlace(report, place, at, drawn) {
  if (!checkRecord(report, place, at, "`textAt`")) return;
  checkKeys(report, place, at, ["x", "y"]);
  requireKeys(report, place, at, ["x", "y"]);
  if (!isMissing(place.y)) checkFinite(report, place.y, [...at, "y"]);
  if (isMissing(place.x)) return;
  if (!drawn || drawn.xType === "text")
    checkXValue(report, place.x, [...at, "x"], drawn);
  else if (drawn.xType === "number") checkFinite(report, place.x, [...at, "x"]);
  else if (dateText(place.x) === null)
    report.add(
      "wrong-type",
      [...at, "x"],
      `A date is expected here (\`2026\`, \`2026-01\` or \`2026-01-31\`); found ${describe(place.x)}.`,
    );
}

/**
 * The x values shown, by a step (`period`, DG-558) or by the chart (`window`, DG-556): one or
 * both ends, in order.
 */
function checkPeriod(report, period, at, drawn) {
  if (isMissing(period)) return;
  const name = at.at(-1);
  if (!checkRecord(report, period, at, `\`${name}\``)) return;
  const before = report.items.length;
  checkKeys(report, period, at, ["from", "to"]);
  const ends = ["from", "to"].filter((key) => !isMissing(period[key]));
  if (ends.length === 0)
    report.add(
      "missing-prop",
      at,
      `\`${name}\` names \`from\`, \`to\` or both; leave it out to show every value.`,
    );
  for (const key of ends) checkXValue(report, period[key], [...at, key], drawn);
  // DG-593: names are ordered by the rows; dates and numbers order themselves, rows or not.
  const byRows = drawn?.xType === "text";
  if (!drawn || ends.length < 2 || report.items.length > before) return;
  if (byRows && !drawn.xValues) return;
  const rank = xRank(drawn.xType, drawn.xValues ?? []);
  const [from, to] = ends.map((key) => rank(xKey(drawn.xType, period[key])));
  if (from > to)
    report[byRows ? "rowsChanged" : "add"](
      "out-of-range",
      [...at, "to"],
      `\`to\` is not before \`from\`; found ${describe(period.from)} to ${describe(period.to)}.`,
    );
}

/** The axis a range lies on: as written, else y for two numbers and x for anything else. */
const rangeAxis = (mark) =>
  mark.axis ??
  (typeof mark.from === "number" && typeof mark.to === "number" ? "y" : "x");

/**
 * DG-563: the column of a target: a number column of the data that the encoding does not draw,
 * since its values are drawn as the ticks.
 */
function checkTargetColumn(report, table, encoding, column, segments) {
  if (!checkColumn(report, table, column, segments, ["number"], "A target"))
    return;
  if (!isRecord(encoding)) return;
  const ys = Array.isArray(encoding.y) ? encoding.y : [encoding.y];
  if ([encoding.x, encoding.series, ...ys].includes(column))
    report.add(
      "bad-encoding",
      segments,
      `\`${column}\` is drawn by the encoding; a target needs a column of its own, whose values are drawn as the ticks.`,
    );
}

function checkMarks(report, marks, ids, drawn, table, encoding) {
  const kinds = new Map();
  if (!checkList(report, marks, ["marks"], "`marks`")) return kinds;
  overLimit(report, marks.length, ["marks"], "marks", "marks");
  for (const [index, mark] of marks.slice(0, CHART_LIMITS.marks).entries()) {
    const at = ["marks", index];
    if (!checkRecord(report, mark, at, "A mark")) continue;
    if (!isMissing(mark.id))
      if (claimId(report, ids, mark.id, [...at, "id"], "a mark"))
        kinds.set(mark.id, mark.kind);
    if (isMissing(mark.kind)) {
      requireKeys(report, mark, at, ["id", "kind"]);
      continue;
    }
    if (!checkEnum(report, mark.kind, [...at, "kind"], MARK_KINDS)) continue;
    const [required, optional] = MARK_FIELDS[mark.kind];
    checkKeys(report, mark, at, [...required, ...optional]);
    requireKeys(report, mark, at, required);
    if (!isMissing(mark.label))
      checkText(report, mark.label, [...at, "label"], { limit: "label" });
    if (mark.kind === "reference-line") {
      if (!isMissing(mark.value))
        checkFinite(report, mark.value, [...at, "value"]);
      if (!isMissing(mark.shade))
        checkEnum(report, mark.shade, [...at, "shade"], MARK_SHADES);
    } else if (mark.kind === "range") {
      if (
        !isMissing(mark.axis) &&
        !checkEnum(report, mark.axis, [...at, "axis"], RANGE_AXES)
      )
        continue;
      if (isMissing(mark.from) || isMissing(mark.to)) continue;
      if (rangeAxis(mark) === "x") {
        checkXValue(report, mark.from, [...at, "from"], drawn);
        checkXValue(report, mark.to, [...at, "to"], drawn);
      } else if (
        checkFinite(report, mark.from, [...at, "from"]) &&
        checkFinite(report, mark.to, [...at, "to"]) &&
        mark.from >= mark.to
      )
        report.add(
          "out-of-range",
          [...at, "to"],
          "`to` is above `from` in a band of values.",
        );
    } else if (mark.kind === "target") {
      if (!isMissing(mark.column))
        checkTargetColumn(report, table, encoding, mark.column, [
          ...at,
          "column",
        ]);
    } else {
      if (!isMissing(mark.text)) checkText(report, mark.text, [...at, "text"]);
      if (!isMissing(mark.textAt))
        checkTextPlace(report, mark.textAt, [...at, "textAt"], drawn);
      if (isMissing(mark.at)) continue;
      if (!checkRecord(report, mark.at, [...at, "at"], "`at`")) continue;
      checkKeys(report, mark.at, [...at, "at"], ["x", "series"]);
      if (requireKeys(report, mark.at, [...at, "at"], ["x"]))
        checkXValue(report, mark.at.x, [...at, "at", "x"], drawn);
      if (!isMissing(mark.at.series))
        checkSeriesName(report, mark.at.series, [...at, "at", "series"], drawn);
    }
  }
  return kinds;
}

/**
 * Checks an emphasis mapping. `hasReference` is whether the chart has a reference line: the
 * rule that reads one needs it. `form` is the chart's form: a rule that reads a tree needs the
 * driver tree (DG-565).
 */
function checkEmphasis(
  report,
  emphasis,
  segments,
  drawn,
  { hasReference, form },
) {
  if (!checkRecord(report, emphasis, segments, "`emphasis`")) return;
  checkKeys(report, emphasis, segments, ["mode", "rule", "pick", "picks"]);
  if (!requireKeys(report, emphasis, segments, ["mode"])) return;
  if (!checkEnum(report, emphasis.mode, [...segments, "mode"], EMPHASIS_MODES))
    return;
  if (!isMissing(emphasis.rule))
    checkEnum(report, emphasis.rule, [...segments, "rule"], EMPHASIS_RULES);
  if (!isMissing(emphasis.pick))
    checkSeriesName(report, emphasis.pick, [...segments, "pick"], drawn);
  if (!isMissing(emphasis.picks)) {
    checkPicks(report, emphasis.picks, [...segments, "picks"], drawn);
    if (!isMissing(emphasis.pick))
      report.add(
        "unknown-prop",
        [...segments, "picks"],
        "Emphasis names one series in `pick` or several things in `picks`, not both.",
      );
  }
  if (emphasis.mode === "rule") {
    if (isMissing(emphasis.rule))
      report.add(
        "missing-prop",
        [...segments, "rule"],
        `Emphasis by rule names its \`rule\`: ${list(EMPHASIS_RULES)}.`,
      );
    else if (emphasis.rule === "furthest-below-reference" && !hasReference)
      report.add(
        "rule-needs-reference",
        [...segments, "rule"],
        "This rule reads a reference line, and the chart has none. Add a mark of kind `reference-line`, or choose another rule.",
      );
    else if (TREE_RULES.includes(emphasis.rule) && form !== TREE_FORM)
      report.add(
        "rule-needs-tree",
        [...segments, "rule"],
        `This rule reads a tree, and only the form \`${TREE_FORM}\` has one. Choose another rule.`,
      );
  } else if (
    emphasis.mode === "pick" &&
    isMissing(emphasis.pick) &&
    isMissing(emphasis.picks)
  )
    report.add(
      "missing-prop",
      [...segments, "pick"],
      "Emphasis by pick names the series in `pick`, or what it sets apart in `picks`.",
    );
}

/**
 * DG-563: what an emphasis by pick sets apart: each a whole series (`series`), every point at one
 * x value (`x`) or one point (both).
 */
function checkPicks(report, picks, segments, drawn) {
  if (!checkList(report, picks, segments, "`picks`")) return;
  if (picks.length === 0)
    report.add(
      "missing-prop",
      segments,
      "`picks` lists at least one series, x value or point.",
    );
  if (picks.length > CHART_LIMITS.picks)
    report.add(
      "capacity-exceeded",
      segments,
      `\`picks\` lists ${count(picks.length)} things; the limit is ${count(CHART_LIMITS.picks)}.`,
      { limit: "picks" },
    );
  for (const [index, pick] of picks.entries()) {
    const at = [...segments, index];
    if (!checkRecord(report, pick, at, "A pick")) continue;
    checkKeys(report, pick, at, ["series", "x"]);
    if (isMissing(pick.series) && isMissing(pick.x)) {
      report.add(
        "missing-prop",
        at,
        "A pick names a `series`, an `x` value or both (one point).",
      );
      continue;
    }
    if (!isMissing(pick.series))
      checkSeriesName(report, pick.series, [...at, "series"], drawn);
    if (!isMissing(pick.x)) checkXValue(report, pick.x, [...at, "x"], drawn);
  }
}

/** The written frame texts that hold value placeholders; a source line and a byline do not. */
const FILLED_SLOTS = new Set(["headline", "subheader", "note"]);

function checkTextSlots(report, text) {
  if (!checkRecord(report, text, ["text"], "`text`")) return;
  checkKeys(report, text, ["text"], [...FRAME_TEXTS, "description"]);
  for (const slot of FRAME_TEXTS) {
    const value = text[slot];
    if (isMissing(value)) continue;
    const at = ["text", slot];
    if (!checkRecord(report, value, at, `\`${slot}\``)) continue;
    const written = TEXT_SLOTS.includes(slot);
    checkKeys(report, value, at, written ? ["text", "show"] : ["show"]);
    if (written && !isMissing(value.text)) {
      const ok = checkText(report, value.text, [...at, "text"], {
        empty: true,
      });
      if (ok && FILLED_SLOTS.has(slot))
        checkPlaceholders(report, value.text, [...at, "text"]);
    }
    if (!isMissing(value.show))
      checkBoolean(report, value.show, [...at, "show"]);
  }
  // DG-561: never drawn, so there is nothing to switch off.
  const { description } = text;
  const at = ["text", "description"];
  if (isMissing(description)) return;
  if (!checkRecord(report, description, at, "`description`")) return;
  checkKeys(report, description, at, ["text"]);
  if (isMissing(description.text)) return;
  if (checkText(report, description.text, [...at, "text"], { empty: true }))
    checkPlaceholders(report, description.text, [...at, "text"]);
}

/** Why a chart stops at six parts in three rows (RS-42, "Combined charts"). */
const BEYOND =
  " Beyond that the work is a document: place the charts in a document instead.";

function checkParts(report, parts, ids, drawn) {
  if (!checkList(report, parts, ["parts"], "`parts`")) return;
  overLimit(report, parts.length, ["parts"], "parts", "parts", BEYOND);
  let charts = 0;
  for (const [index, part] of parts.slice(0, CHART_LIMITS.parts).entries()) {
    const at = ["parts", index];
    if (!checkRecord(report, part, at, "A part")) continue;
    if (!isMissing(part.id))
      claimId(report, ids, part.id, [...at, "id"], "a part");
    if (isMissing(part.kind)) {
      requireKeys(report, part, at, ["id", "kind"]);
      continue;
    }
    if (!checkEnum(report, part.kind, [...at, "kind"], PART_KINDS)) continue;
    if (part.kind === "chart") charts += 1;
    const [required, optional] = PART_FIELDS[part.kind];
    checkKeys(report, part, at, [...required, ...optional]);
    requireKeys(report, part, at, required);
    if (!isMissing(part.width))
      checkEnum(report, part.width, [...at, "width"], PART_WIDTHS[part.kind]);
    for (const size of CHART_SIZES)
      if (!isMissing(part[size]))
        checkEnum(report, part[size], [...at, size], PHONE_MODES);
    if (part.kind === "figure" && !isMissing(part.value))
      checkEnum(report, part.value, [...at, "value"], FIGURE_VALUES);
    if (part.kind === "figure" && !isMissing(part.series)) {
      if (SERIES_FIGURE_VALUES.includes(part.value))
        checkSeriesName(report, part.series, [...at, "series"], drawn);
      else if (FIGURE_VALUES.includes(part.value))
        report.add(
          "unknown-prop",
          [...at, "series"],
          `A figure of \`${part.value}\` finds its own series; \`series\` goes with ${list(SERIES_FIGURE_VALUES)}.`,
        );
    }
    if (part.kind === "text" && !isMissing(part.text))
      if (checkText(report, part.text, [...at, "text"]))
        checkPlaceholders(report, part.text, [...at, "text"]);
    if (part.kind === "chart" && !isMissing(part.form))
      checkEnum(report, part.form, [...at, "form"], PART_CHART_FORMS);
    if (part.kind === "chart" && !isMissing(part.series))
      checkSeriesName(report, part.series, [...at, "series"], drawn);
    if (part.kind === "chart" && !isMissing(part.height))
      checkEnum(report, part.height, [...at, "height"], PART_HEIGHTS);
  }
  if (charts === 0)
    report.add(
      "bad-parts",
      ["parts"],
      "A chart has at least one part of kind `chart`; found none.",
    );
  else {
    for (const size of CHART_SIZES)
      if (
        parts.every((part) => part?.kind !== "chart" || part[size] === "hide")
      )
        report.add(
          "bad-parts",
          ["parts"],
          `\`${size}: hide\` leaves no part of kind \`chart\`; at least one is shown at every size.`,
        );
    if (parts.length <= CHART_LIMITS.parts)
      overLimit(
        report,
        partRows(parts).length,
        ["parts"],
        "partRows",
        "rows of parts",
        BEYOND,
      );
  }
}

/** DG-562: lists of part IDs per narrow size. A part is in a list once, and in one of two fits. */
function checkSizes(report, sizes, parts) {
  if (!checkRecord(report, sizes, ["sizes"], "`sizes`")) return;
  checkKeys(report, sizes, ["sizes"], CHART_SIZES);
  const known = new Set(
    (Array.isArray(parts) ? parts : []).map((part) => part?.id),
  );
  for (const size of CHART_SIZES) {
    const own = sizes[size];
    const at = ["sizes", size];
    if (isMissing(own) || !checkRecord(report, own, at, `\`${size}\``))
      continue;
    checkKeys(report, own, at, SIZE_LISTS);
    const fits = new Set();
    for (const name of SIZE_LISTS) {
      const ids = own[name];
      if (isMissing(ids)) continue;
      if (!checkList(report, ids, [...at, name], `\`${name}\``)) continue;
      const seen = name === "order" ? new Set() : fits;
      for (const [index, id] of ids.entries()) {
        const idAt = [...at, name, index];
        if (typeof id !== "string")
          report.add(
            "wrong-type",
            idAt,
            `A part ID is expected here; found ${describe(id)}.`,
          );
        else if (!known.has(id))
          report.add(
            "unknown-reference",
            idAt,
            `The chart has no part \`${id}\`.`,
          );
        else if (seen.has(id))
          report.add(
            "duplicate-id",
            idAt,
            name === "order"
              ? `The part \`${id}\` is in this list already.`
              : `The part \`${id}\` is named already; a part is once in \`beside\` or in \`stacked\`.`,
          );
        else seen.add(id);
      }
    }
  }
}

/** DG-562: the part a step puts in focus, in a drawn and in a card chart. */
function checkFocus(report, focus, at, parts) {
  if (isMissing(focus)) return;
  if (typeof focus !== "string")
    report.add(
      "wrong-type",
      at,
      `A part ID is expected here; found ${describe(focus)}.`,
    );
  else if (
    !(Array.isArray(parts) ? parts : []).some((part) => part?.id === focus)
  )
    report.add("unknown-reference", at, `The chart has no part \`${focus}\`.`);
}

function checkSteps(
  report,
  steps,
  ids,
  table,
  drawn,
  markKinds,
  parts,
  encoding,
  form,
) {
  if (!checkList(report, steps, ["steps"], "`steps`")) return;
  overLimit(report, steps.length, ["steps"], "steps", "steps");
  for (const [index, step] of steps.slice(0, CHART_LIMITS.steps).entries()) {
    const at = ["steps", index];
    if (!checkRecord(report, step, at, "A step")) continue;
    checkKeys(report, step, at, ["id", "title", "narration", "state"]);
    if (requireKeys(report, step, at, ["id"]))
      claimId(report, ids, step.id, [...at, "id"], "a step");
    if (!isMissing(step.title))
      checkText(report, step.title, [...at, "title"], { limit: "label" });
    if (!isMissing(step.narration))
      checkText(report, step.narration, [...at, "narration"], {
        limit: "narration",
      });
    if (isMissing(step.state)) continue;
    const stateAt = [...at, "state"];
    if (!checkRecord(report, step.state, stateAt, "`state`")) continue;
    const state = step.state;
    checkKeys(report, state, stateAt, [
      "marks",
      "emphasis",
      "panels",
      "focus",
      "series",
      "period",
      "open",
    ]);
    checkFocus(report, state.focus, [...stateAt, "focus"], parts);
    // DG-565 part C: the branches of a driver tree the step opens.
    checkTreeOpen(
      report,
      state.open,
      [...stateAt, "open"],
      { table, form, encoding },
      TABLE_TOOLS,
    );
    checkStepSeries(report, state.series, [...stateAt, "series"], drawn);
    checkPeriod(report, state.period, [...stateAt, "period"], drawn);
    if (
      !isMissing(state.marks) &&
      checkList(report, state.marks, [...stateAt, "marks"], "`marks`")
    )
      for (const [markIndex, id] of state.marks.entries()) {
        const markAt = [...stateAt, "marks", markIndex];
        if (typeof id !== "string")
          report.add(
            "wrong-type",
            markAt,
            `A mark ID is expected here; found ${describe(id)}.`,
          );
        else if (!markKinds.has(id))
          report.add(
            "unknown-reference",
            markAt,
            `The chart has no mark \`${id}\`.`,
          );
      }
    // A step that hides the reference line may keep the rule: nothing is emphasised then.
    if (!isMissing(state.emphasis))
      checkEmphasis(report, state.emphasis, [...stateAt, "emphasis"], drawn, {
        hasReference: [...markKinds.values()].includes("reference-line"),
        form,
      });
    if (!isMissing(state.panels) && state.panels !== "off")
      checkPanels(
        report,
        state.panels,
        [...stateAt, "panels"],
        table,
        encoding,
        drawn,
      );
  }
}

// ── Validate: design ───────────────────────────────────────────────────────

const MARKUP = /<[A-Za-z!/?]/;
const SCRIPT =
  /^\s*(?:async\s+)?function\b|=>|\bjavascript\s*:|\b(?:eval|Function)\s*\(/;

function checkDesignValue(report, value, segments, depth) {
  if (report.items.length >= MAX_DIAGNOSTICS) return;
  if (value === null || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      report.add(
        "out-of-range",
        segments,
        `A number in \`design\` is finite; found ${describe(value)}.`,
      );
    return;
  }
  if (typeof value === "string") {
    if (MARKUP.test(value) || SCRIPT.test(value))
      report.add(
        "unsafe-design",
        segments,
        "`design` holds plain option values only: no markup and no script text.",
      );
    return;
  }
  if (typeof value !== "object") {
    report.add(
      "wrong-type",
      segments,
      `\`design\` holds mappings, lists, text, numbers and booleans; found ${describe(value)}.`,
    );
    return;
  }
  if (depth > CHART_LIMITS.designDepth) {
    report.add(
      "capacity-exceeded",
      segments,
      `\`design\` is nested more than ${CHART_LIMITS.designDepth} levels deep.`,
      { limit: "designDepth" },
    );
    return;
  }
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries())
      checkDesignValue(report, item, [...segments, index], depth + 1);
    return;
  }
  for (const key of Object.keys(value)) {
    if (UNSAFE_KEYS.has(key) || MARKUP.test(key))
      report.add(
        "unsafe-design",
        [...segments, key],
        `\`${key}\` is not allowed as a key in \`design\`.`,
      );
    else checkDesignValue(report, value[key], [...segments, key], depth + 1);
  }
}

function checkDesign(report, design) {
  if (!checkRecord(report, design, ["design"], "`design`")) return;
  const before = report.items.length;
  checkDesignValue(report, design, ["design"], 1);
  if (report.items.length > before) return;
  const bytes = UTF8.encode(JSON.stringify(design)).length;
  if (bytes > CHART_LIMITS.design)
    report.add(
      "capacity-exceeded",
      ["design"],
      `\`design\` is ${count(bytes)} bytes as JSON; the limit is ${count(CHART_LIMITS.design)}.`,
      { limit: "design" },
    );
}

// ── Validate ───────────────────────────────────────────────────────────────

/** The checks a card chart shares with every chart (chart-card-source.mjs). */
const CARD_TOOLS = {
  checkKeys,
  requireKeys,
  checkRecord,
  checkFocus,
  checkList,
  checkText,
  checkEnum,
  checkBoolean,
  checkFinite,
  checkColumn,
  checkData,
  checkDesign,
  claimId,
  dateText,
  describe,
  list,
};

/** The option of `loadWorkedChart`: a key of this module alone. */
const WORKED = Symbol("worked-out rows");

/** The checks a chart's table uses (chart-table.mjs, DG-564). */
const TABLE_TOOLS = { ...CARD_TOOLS };

/**
 * The diagnostics of a plain value (what `parseChart` returns as `value`). `options.rows`: the
 * rows of a chart that reads a table, or null to check its definition alone (DG-593).
 */
export function validateChart(value, options = {}) {
  const report = new Report(
    Array.isArray(options.rows) &&
      isRecord(value) &&
      isRecord(value.data) &&
      value.data.table !== undefined,
  );
  checkChart(report, value, options);
  return report.all;
}

function checkChart(report, value, options) {
  if (!isRecord(value) || isMissing(value.chart)) {
    report.add(
      "not-a-chart",
      [],
      "A chart source is a mapping that starts with `chart: 1`.",
    );
    return;
  }
  if (value.chart !== CHART_VERSION) {
    report.add(
      "unsupported-version",
      ["chart"],
      `This is chart format ${describe(value.chart)}; only version ${CHART_VERSION} is read.`,
    );
    return;
  }
  // A key-figure card form (DG-562) has measures and cards instead of an encoding.
  if (typeof value.form === "string" && chartForm(value.form)?.card) {
    checkCardChart(report, value, {
      ...CARD_TOOLS,
      checkData: (to, data) => checkData(to, data, options),
    });
    return;
  }
  checkKeys(report, value, [], ROOT_KEYS);
  requireKeys(
    report,
    value,
    [],
    ["title", "form", "data", "encoding", "parts"],
  );
  if (!isMissing(value.title))
    checkText(report, value.title, ["title"], { limit: "label" });
  if (!isMissing(value.language))
    checkEnum(report, value.language, ["language"], CHART_LANGUAGES);
  if (!isMissing(value.form)) {
    const form = chartForm(value.form);
    if (typeof value.form !== "string")
      report.add(
        "wrong-type",
        ["form"],
        `A form name is expected here; found ${describe(value.form)}.`,
      );
    else if (!form)
      report.add(
        "unknown-form",
        ["form"],
        `${describe(value.form)} is no chart form of the catalogue.`,
      );
    else if (!form.buildable)
      report.add(
        "form-not-buildable",
        ["form"],
        `The form \`${form.id}\` (${form.label}) cannot be drawn yet.`,
      );
  }
  const table = isMissing(value.data)
    ? null
    : checkData(report, value.data, options);
  const drawn = isMissing(value.encoding)
    ? null
    : checkEncoding(report, value.encoding, table);
  checkPeriod(report, value.window, ["window"], drawn);
  if (!isMissing(value.panels))
    checkPanels(report, value.panels, ["panels"], table, value.encoding, drawn);
  // DG-564: the table a table chart draws, or a chart part of `form: table`.
  if (!isMissing(value.table))
    checkTable(
      report,
      value.table,
      ["table"],
      { table, encoding: value.encoding },
      TABLE_TOOLS,
    );
  // DG-566: the map a filled map draws.
  if (!isMissing(value.map))
    checkMap(
      report,
      value.map,
      ["map"],
      { table, form: value.form },
      TABLE_TOOLS,
    );
  // DG-565 part D: a flow and a network read one row per link, from x to series.
  checkLinks(report, { table, form: value.form, encoding: value.encoding });
  // DG-565: the tree a driver tree (or, part D, a plain tree) draws; the form needs one.
  if (!isMissing(value.tree) || isTreeForm(value.form))
    checkTree(
      report,
      value.tree,
      ["tree"],
      { table, form: value.form, encoding: value.encoding },
      TABLE_TOOLS,
    );
  const ids = new Map();
  const markKinds = isMissing(value.marks)
    ? new Map()
    : checkMarks(report, value.marks, ids, drawn, table, value.encoding);
  if (!isMissing(value.emphasis))
    checkEmphasis(report, value.emphasis, ["emphasis"], drawn, {
      hasReference: [...markKinds.values()].includes("reference-line"),
      form: value.form,
    });
  if (!isMissing(value.text)) checkTextSlots(report, value.text);
  if (!isMissing(value.parts)) checkParts(report, value.parts, ids, drawn);
  if (!isMissing(value.sizes)) checkSizes(report, value.sizes, value.parts);
  if (!isMissing(value.steps))
    checkSteps(
      report,
      value.steps,
      ids,
      table,
      drawn,
      markKinds,
      value.parts,
      value.encoding,
      value.form,
    );
  if (!isMissing(value.design)) checkDesign(report, value.design);
}

// ── Normalize ──────────────────────────────────────────────────────────────

const clone = (value) => JSON.parse(JSON.stringify(value));

/** Panels as written: the settings left at nothing are left out (DG-563). */
const plainPanels = (panels) =>
  panels === "off"
    ? panels
    : Object.fromEntries(
        Object.entries(panels).filter(([, value]) => value !== null),
      );

function normalPanels(panels) {
  return {
    by: panels.by ?? null,
    order: panels.order ?? "data",
    sharedScale: panels.sharedScale ?? true,
    columns: panels.columns ?? null,
    baseline: panels.baseline ?? null,
    title: panels.title ?? null,
  };
}

/**
 * `x` writes an x value as the data holds it. DG-563: `picks` only when it says more than one
 * series (`pick`), each listed once.
 */
function normalEmphasis(emphasis, x = (cell) => cell) {
  const mode = emphasis?.mode ?? "off";
  const out = {
    mode,
    rule: mode === "rule" ? emphasis.rule : null,
    pick: mode === "pick" ? (emphasis.pick ?? null) : null,
  };
  if (mode !== "pick" || isMissing(emphasis.picks)) return out;
  const seen = new Set();
  const picks = [];
  for (const pick of emphasis.picks) {
    const one = {
      series: pick.series ?? null,
      x: isMissing(pick.x) ? null : x(pick.x),
    };
    const key = JSON.stringify([one.series, one.x]);
    if (seen.has(key)) continue;
    seen.add(key);
    picks.push(one);
  }
  if (picks.length === 1 && picks[0].x === null) out.pick = picks[0].series;
  else out.picks = picks;
  return out;
}

const normalText = (value) => normalFrameText(value.text);

/** The settings per narrow size that say something; null when none does (DG-562). */
function normalSizes(sizes) {
  const out = {};
  for (const size of CHART_SIZES) {
    const lists = SIZE_LISTS.flatMap((name) =>
      sizes?.[size]?.[name]?.length > 0 ? [[name, [...sizes[size][name]]]] : [],
    );
    if (lists.length > 0) out[size] = Object.fromEntries(lists);
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** DG-559: a column's format, only when it has one. */
const normalFormat = (format) =>
  isMissing(format)
    ? {}
    : {
        format: {
          style: format.style,
          ...(isMissing(format.decimals) ? {} : { decimals: format.decimals }),
        },
      };

/**
 * The chart with defaults filled in. Expects a value `validateChart` accepts with the same
 * `options`. DG-593: a chart that reads a table names it in `rowsFrom`, beside `data`, which is
 * then exactly the `data` of an inline chart; `data.rows` is null while its rows are not given.
 */
export function normalizeChart(value, options = {}) {
  const linked = value.data.table;
  const given = linked ? (options.rows ?? null) : value.data.rows;
  const rowsFrom = linked
    ? { rowsFrom: { ref: linked.ref, view: linked.view ?? null } }
    : {};
  const columns = (linked ?? value.data).columns.map((column) => ({
    key: column.key,
    label: column.label ?? column.key,
    type: column.type,
    unit: column.unit ?? null,
    ...normalFormat(column.format),
    ...(isComputed(column) ? { formula: column.formula.trim() } : {}),
  }));
  const stored = columns.filter((column) => !isComputed(column));
  const rows =
    (linked && given && options[WORKED]) ||
    (given &&
      computeRows(
        columns,
        given.map((row) =>
          row.map((cell, index) =>
            stored[index].type === "date" ? dateText(cell) : cell,
          ),
        ),
      ).rows);
  if (chartForm(value.form)?.card)
    return {
      ...normalizeCardChart(value, {
        data: { columns, rows },
        text: normalText(value),
        design: isMissing(value.design) ? null : clone(value.design),
      }),
      ...rowsFrom,
    };
  const xType = columns.find((column) => column.key === value.encoding.x).type;
  const x = (cell) => (xType === "date" ? dateText(cell) : cell);
  const ends = (period) => ({
    from: isMissing(period.from) ? null : x(period.from),
    to: isMissing(period.to) ? null : x(period.to),
  });
  const marks = (value.marks ?? []).map((mark) => {
    if (mark.kind === "reference-line")
      return {
        id: mark.id,
        kind: mark.kind,
        value: mark.value,
        label: mark.label ?? "",
        shade: mark.shade ?? "off",
      };
    if (mark.kind === "range") {
      const period = rangeAxis(mark) === "x";
      return {
        id: mark.id,
        kind: mark.kind,
        axis: period ? "x" : "y",
        from: period ? x(mark.from) : mark.from,
        to: period ? x(mark.to) : mark.to,
        label: mark.label ?? "",
      };
    }
    if (mark.kind === "target")
      return {
        id: mark.id,
        kind: mark.kind,
        column: mark.column,
        label: mark.label ?? "",
      };
    return {
      id: mark.id,
      kind: mark.kind,
      at: { x: x(mark.at.x), series: mark.at.series ?? null },
      text: mark.text,
      // DG-556: only when the text was put somewhere; else the drawing finds its place.
      ...(isMissing(mark.textAt)
        ? {}
        : { textAt: { x: x(mark.textAt.x), y: mark.textAt.y } }),
    };
  });
  const text = normalText(value);
  const parts = value.parts.map((part) => {
    const out = { id: part.id, kind: part.kind };
    if (part.kind === "figure") out.value = part.value;
    // DG-562: the series a figure is about, only when it names one.
    if (part.kind === "figure" && !isMissing(part.series))
      out.series = part.series;
    if (part.kind === "text") out.text = part.text;
    out.width = part.width ?? PART_DEFAULT_WIDTH[part.kind];
    if (part.kind !== "chart") out.phone = part.phone ?? "show";
    // DG-562: a chart part's own form and series, only when it has them.
    if (part.kind === "chart" && !isMissing(part.form)) out.form = part.form;
    if (part.kind === "chart" && !isMissing(part.series))
      out.series = part.series;
    if (part.kind === "chart" && !isMissing(part.height))
      out.height = part.height;
    if (part.kind === "chart" && part.phone === "hide") out.phone = "hide";
    if (part.column === "hide") out.column = "hide";
    return out;
  });
  const sizes = normalSizes(value.sizes);
  const steps = (value.steps ?? []).map((step) => {
    const state = step.state ?? {};
    return {
      id: step.id,
      title: step.title ?? "",
      narration: step.narration ?? "",
      state: {
        marks: isMissing(state.marks) ? null : [...state.marks],
        emphasis: isMissing(state.emphasis)
          ? null
          : normalEmphasis(state.emphasis, x),
        panels: isMissing(state.panels)
          ? null
          : state.panels === "off"
            ? "off"
            : normalPanels(state.panels),
        focus: state.focus ?? null,
        series: isMissing(state.series) ? null : [...state.series],
        period: isMissing(state.period) ? null : ends(state.period),
        open: !Array.isArray(state.open)
          ? null
          : state.open.map((name) => String(name).trim()),
      },
    };
  });
  return {
    chart: CHART_VERSION,
    title: value.title,
    ...(isMissing(value.language) ? {} : { language: value.language }),
    form: value.form,
    data: { columns, rows },
    encoding: {
      x: value.encoding.x,
      y: Array.isArray(value.encoding.y)
        ? [...value.encoding.y]
        : [value.encoding.y],
      series: value.encoding.series ?? null,
    },
    // DG-556: the part of the data the chart shows, only when it is not all of it.
    ...(isMissing(value.window) ? {} : { window: ends(value.window) }),
    panels: isMissing(value.panels) ? null : normalPanels(value.panels),
    // DG-564: the table's settings, only when the source has them.
    ...(isMissing(value.table) ? {} : { table: normalTable(value.table) }),
    // DG-566: the map's settings, only when the source has them.
    ...(isMissing(value.map) ? {} : { map: normalMap(value.map) }),
    // DG-565: the tree's columns, only when the source has them.
    ...(isMissing(value.tree) ? {} : { tree: normalTree(value.tree) }),
    marks,
    emphasis: normalEmphasis(value.emphasis, x),
    text,
    parts,
    ...(sizes ? { sizes } : {}),
    steps,
    design: isMissing(value.design) ? null : clone(value.design),
    ...rowsFrom,
  };
}

// ── Load ───────────────────────────────────────────────────────────────────

/** The 1-based line of the place a diagnostic names (its key for a key problem). */
function lineOf(document, path) {
  if (!document?.lineCounter || !document.contents) return undefined;
  let node = document.contents;
  let keyNode = null;
  for (const segment of pathSegments(path)) {
    if (typeof segment === "number") {
      if (!isSeq(node) || !node.items[segment]) break;
      node = node.items[segment];
      keyNode = null;
    } else {
      if (!isMap(node)) break;
      const pair = node.items.find(
        (item) => isScalar(item.key) && String(item.key.value) === segment,
      );
      if (!pair) break;
      keyNode = pair.key;
      node = pair.value ?? pair.key;
    }
  }
  const start = (keyNode ?? node)?.range?.[0];
  return typeof start === "number"
    ? document.lineCounter.linePos(start).line
    : undefined;
}

/**
 * Parse, validate and normalize one source. `options.rows`: the rows of a chart that reads a
 * table, as an inline chart holds them; without them it is refused with `rows-not-loaded`. The
 * chart is null when a diagnostic is an error; a warning (DG-593) names what the rows of a table no
 * longer hold, and only a chart that reads one can have it.
 */
export function loadChart(text, options = {}) {
  return load(text, options, () => false);
}

/**
 * `loadChart` for a chart that reads a table and leaves some of its rows out (DG-593): `rows` are
 * the rows that stay, as `loadChart` takes them, `worked` the same rows with their computed cells,
 * worked out over every row of the table, so that a running total or a share stays true. Only the
 * caller that read the table can hand them in: no source text, and no other option, sets them.
 */
export function loadWorkedChart(text, { rows, worked, ...options }) {
  if (worked.length !== rows.length)
    throw new TypeError("Every row that stays has its worked-out row.");
  return loadChart(text, { ...options, rows, [WORKED]: worked });
}

/**
 * `loadChart` that asks for no rows: a chart that reads a table comes back with `data.rows` null
 * (not loaded), checked in everything that needs no value (DG-593). Any other chart is loaded as
 * always.
 */
export function loadChartDefinition(text, options = {}) {
  return loadChart(text, { ...options, rows: null });
}

/**
 * The limits a reader's drawing still shows when a stored chart is past them (DG-562): more
 * rows of parts than three. The format tightened after charts could be saved; a chart saved
 * before stays readable, while its editor names the problem and a save refuses it.
 */
const DRAWABLE_LIMITS = new Set(["partRows"]);

/**
 * A stored chart as a reader draws it: `loadChart`, except that a chart whose only problems are
 * drawable limits (`DRAWABLE_LIMITS`) is returned too, with those problems as its diagnostics.
 */
export function readChart(text, options = {}) {
  return load(
    text,
    options,
    (item) =>
      item.code === "capacity-exceeded" && DRAWABLE_LIMITS.has(item.limit),
  );
}

function load(text, options, drawable) {
  const parsed = parseChart(text, options);
  if (parsed.diagnostics.length > 0)
    return { chart: null, diagnostics: parsed.diagnostics };
  const diagnostics = validateChart(parsed.value, options).map((item) => {
    const line = lineOf(parsed.document, item.path);
    return line === undefined ? item : { ...item, line };
  });
  const stops = (item) => item.severity === "error" && !drawable(item);
  if (diagnostics.some(stops)) return { chart: null, diagnostics };
  return { chart: normalizeChart(parsed.value, options), diagnostics };
}

// ── Serialize ──────────────────────────────────────────────────────────────

function plainEmphasis(emphasis) {
  const out = { mode: emphasis.mode };
  if (emphasis.mode === "rule") out.rule = emphasis.rule;
  if (emphasis.mode === "pick" && emphasis.picks)
    out.picks = emphasis.picks.map((pick) => ({
      ...(pick.series === null ? {} : { series: pick.series }),
      ...(pick.x === null ? {} : { x: pick.x }),
    }));
  else if (emphasis.mode === "pick") out.pick = emphasis.pick;
  return out;
}

/** A period as the source holds it: without its open end. */
const namedEnds = (period) =>
  Object.fromEntries(Object.entries(period).filter(([, end]) => end !== null));

/**
 * A normalized chart (what `loadChart` returns) as YAML text. Defaults that say nothing are left
 * out; loading the text gives the same chart. Rows and columns are written one per line.
 */
export function serializeChart(chart) {
  return writeChart(chartSource(chart));
}

const columnsSource = (columns) =>
  columns.map((column) => ({
    key: column.key,
    label: column.label,
    type: column.type,
    ...(isMissing(column.unit) ? {} : { unit: column.unit }),
    ...(column.format ? { format: column.format } : {}),
    ...(isComputed(column) ? { formula: column.formula } : {}),
  }));

/** A normalized chart's table as the source holds it: without the computed cells (DG-559). */
export function dataSource(data) {
  return {
    columns: columnsSource(data.columns),
    rows: storedRows(data.columns, data.rows),
  };
}

/** DG-593: the `data` of a chart's source: the table it reads, never its rows, or its own rows. */
function dataOf(chart) {
  if (!chart.rowsFrom) return dataSource(chart.data);
  const { ref, view } = chart.rowsFrom;
  return {
    table: {
      ref,
      ...(isMissing(view) ? {} : { view }),
      columns: columnsSource(chart.data.columns),
    },
  };
}

/**
 * DG-593: a loaded chart with its rows as its own: the same chart without the table it read them
 * from. A chart that has its own rows is answered as it is.
 */
export function inlineChart(chart) {
  if (!Array.isArray(chart.data.rows))
    throw new TypeError("The rows of this chart are not loaded.");
  if (!chart.rowsFrom) return chart;
  const { rowsFrom: _drop, ...own } = chart;
  return own;
}

const NO_EMPHASIS = Object.freeze({ mode: "off", rule: null, pick: null });

/**
 * DG-593: the chart to draw. A loaded chart that reads a table keeps every name its author wrote;
 * here what the rows no longer hold is left out or falls back to its default (the list is in
 * docs/chart-format.md, "The chart to draw"). Nothing missing: an equal chart. For drawing only:
 * never write it back over the source. A chart with its own rows is answered as it is.
 */
export function drawableChart(chart) {
  if (!Array.isArray(chart.data.rows))
    throw new TypeError("The rows of this chart are not loaded.");
  if (!chart.rowsFrom || chartForm(chart.form)?.card) return chart;
  const { encoding } = chart;
  const cells = (key) => {
    const at = chart.data.columns.findIndex((column) => column.key === key);
    return new Set(chart.data.rows.map((row) => row[at]));
  };
  const xs = cells(encoding.x);
  const names = encoding.series === null ? null : cells(encoding.series);
  const isSeries = (name) => isMissing(name) || !names || names.has(name);
  const isX = (x) => isMissing(x) || xs.has(x);
  const text =
    chart.data.columns.find((column) => column.key === encoding.x).type ===
    "text";

  // An end on a date or number axis moves to the next value inside the period: the same rows show.
  const period = (own) => {
    if (!own) return own;
    let { from, to } = own;
    if (text) {
      if (!isX(from)) from = null;
      if (!isX(to)) to = null;
      const places = xRank("text", xs);
      if (from !== null && to !== null && places(from) > places(to))
        return null;
    } else if (!isX(from) || !isX(to)) {
      const inside = [...xs].filter(
        (x) =>
          x !== null &&
          (from === null || x >= from) &&
          (to === null || x <= to),
      );
      if (inside.length === 0) return null;
      const least = (sign) =>
        inside.reduce((a, b) => ((sign > 0 ? b < a : b > a) ? b : a));
      if (!isX(from)) from = least(1);
      if (!isX(to)) to = least(-1);
    }
    return from === null && to === null ? null : { from, to };
  };
  const emphasis = (own) => {
    if (!own || own.mode !== "pick") return own;
    if (!own.picks) return isSeries(own.pick) ? own : { ...NO_EMPHASIS };
    const picks = own.picks.filter(
      (pick) => isSeries(pick.series) && isX(pick.x),
    );
    if (picks.length === own.picks.length) return own;
    if (picks.length === 0) return { ...NO_EMPHASIS };
    return picks.length === 1 && picks[0].x === null
      ? { mode: own.mode, rule: null, pick: picks[0].series }
      : { ...own, picks };
  };
  const panels = (own) =>
    own && own !== "off" && !isSeries(own.baseline)
      ? { ...own, baseline: null }
      : own;

  const marks = chart.marks.flatMap((mark) => {
    if (mark.kind === "range" && mark.axis === "x")
      return isX(mark.from) && isX(mark.to) ? [mark] : [];
    if (mark.kind !== "note") return [mark];
    if (!isX(mark.at.x) || !isSeries(mark.at.series)) return [];
    if (!mark.textAt || !text || isX(mark.textAt.x)) return [mark];
    const { textAt: _gone, ...note } = mark;
    return [note];
  });
  const shows = (parts) =>
    CHART_SIZES.every((size) =>
      parts.some((part) => part.kind === "chart" && part[size] !== "hide"),
    );
  let parts = chart.parts.filter((part) => isSeries(part.series));
  // A chart is never without a chart part: then the parts stay and draw every series.
  if (!shows(parts))
    parts = chart.parts.flatMap((part) => {
      if (isSeries(part.series)) return [part];
      if (part.kind !== "chart") return [];
      const { series: _gone, ...whole } = part;
      return [whole];
    });
  const kept = (items) => {
    const ids = new Set(items.map((item) => item.id));
    return (id) => ids.has(id);
  };
  const isMark = kept(marks);
  const isPart = kept(parts);
  const sizes = Object.fromEntries(
    Object.entries(chart.sizes ?? {}).flatMap(([size, lists]) => {
      const own = Object.entries(lists)
        .map(([name, ids]) => [name, ids.filter(isPart)])
        .filter(([, ids]) => ids.length > 0);
      return own.length > 0 ? [[size, Object.fromEntries(own)]] : [];
    }),
  );
  const items = isTreeForm(chart.form)
    ? new Set([...xs].map((name) => String(name ?? "").trim()))
    : null;
  const steps = chart.steps.map((step) => {
    const { state } = step;
    const series = state.series?.filter(isSeries) ?? null;
    return {
      ...step,
      state: {
        ...state,
        marks: state.marks?.filter(isMark) ?? null,
        emphasis: emphasis(state.emphasis),
        panels: panels(state.panels),
        focus: isPart(state.focus) ? state.focus : null,
        series: series?.length > 0 ? series : null,
        period: period(state.period),
        open: items
          ? (state.open?.filter((name) => items.has(name)) ?? null)
          : state.open,
      },
    };
  });
  const window = period(chart.window);
  const { window: _window, sizes: _sizes, ...rest } = chart;
  return {
    ...rest,
    ...(window ? { window } : {}),
    ...(Object.keys(sizes).length > 0 ? { sizes } : {}),
    panels: panels(chart.panels),
    marks,
    emphasis: emphasis(chart.emphasis),
    parts,
    steps,
  };
}

/** The plain value `serializeChart` writes: what the YAML of a normalized chart holds. */
export function chartSource(chart) {
  const data = dataOf(chart);
  if (chartForm(chart.form)?.card) return cardChartSource(chart, data);
  const out = {
    chart: CHART_VERSION,
    title: chart.title,
    ...(chart.language ? { language: chart.language } : {}),
    form: chart.form,
    data,
    encoding: {
      x: chart.encoding.x,
      y: chart.encoding.y.length === 1 ? chart.encoding.y[0] : chart.encoding.y,
      ...(chart.encoding.series === null
        ? {}
        : { series: chart.encoding.series }),
    },
  };
  if (chart.window) out.window = namedEnds(chart.window);
  if (chart.panels) out.panels = plainPanels(chart.panels);
  if (chart.table) out.table = plainTable(chart.table);
  if (chart.map) out.map = plainMap(chart.map);
  if (chart.tree) out.tree = plainTree(chart.tree);
  if (chart.marks.length > 0)
    out.marks = chart.marks.map((mark) => {
      const label = mark.label ? { label: mark.label } : {};
      if (mark.kind === "reference-line")
        return {
          id: mark.id,
          kind: mark.kind,
          value: mark.value,
          ...label,
          shade: mark.shade,
        };
      if (mark.kind === "range")
        return {
          id: mark.id,
          kind: mark.kind,
          axis: mark.axis,
          from: mark.from,
          to: mark.to,
          ...label,
        };
      if (mark.kind === "target")
        return { id: mark.id, kind: mark.kind, column: mark.column, ...label };
      return {
        id: mark.id,
        kind: mark.kind,
        at: {
          x: mark.at.x,
          ...(mark.at.series === null ? {} : { series: mark.at.series }),
        },
        text: mark.text,
        ...(mark.textAt ? { textAt: mark.textAt } : {}),
      };
    });
  out.emphasis = plainEmphasis(chart.emphasis);
  out.text = frameTextSource(chart.text);
  out.parts = chart.parts;
  if (chart.sizes) out.sizes = chart.sizes;
  if (chart.steps.length > 0)
    out.steps = chart.steps.map((step) => {
      const state = {};
      if (step.state.marks !== null) state.marks = step.state.marks;
      if (step.state.emphasis !== null)
        state.emphasis = plainEmphasis(step.state.emphasis);
      if (step.state.panels !== null)
        state.panels = plainPanels(step.state.panels);
      if (step.state.focus !== null) state.focus = step.state.focus;
      if (step.state.series !== null) state.series = step.state.series;
      if (step.state.period !== null)
        state.period = namedEnds(step.state.period);
      if (step.state.open) state.open = step.state.open;
      return {
        id: step.id,
        ...(step.title ? { title: step.title } : {}),
        ...(step.narration ? { narration: step.narration } : {}),
        ...(Object.keys(state).length > 0 ? { state } : {}),
      };
    });
  if (chart.design !== null) out.design = chart.design;
  return out;
}

function writeChart(out) {
  const document = new Document(out, { aliasDuplicateObjects: false });
  for (const path of [
    ["data", "columns"],
    ["data", "rows"],
    ["data", "table", "columns"],
    // DG-564: one line per table column.
    ["table", "columns"],
  ]) {
    const node = document.getIn(path);
    if (isSeq(node)) for (const item of node.items) item.flow = true;
  }
  // DG-566: the bounds of a stepped map scale on one line.
  const breaks = document.getIn(["map", "breaks"]);
  if (isSeq(breaks)) breaks.flow = true;
  return document.toString({ lineWidth: 0, flowCollectionPadding: false });
}
