/**
 * DG-561 (milestone 3, product call of the chart track 2026-12-19): publishing refuses a chart
 * with a blocking check. A blocking check says the chart draws something untrue about its numbers
 * (a pie of negative values, shares of 100 % or bars from a middle line with negative amounts;
 * docs/chart-checks.md), so no folder setting may let it through: the rule holds for every
 * publication of a chart, through the UI and MCP alike. It applies only when a version is
 * published: a draft still saves, Export and preview still draw it, and a version published
 * before stays as it is.
 *
 * DG-593: a chart that reads its rows from a table (`data.table`) is refused here too, whatever else
 * its text holds: readers would get a chart without rows. Every new publication is written through this
 * one check (`insertPublication`), so no path to Public can miss it. Restoring history has an insert of
 * its own (repositories/restore-history.mjs) without this check: it replays publications that were
 * made before, and decides none. Only a caller that hands in the fixed copy of the rows can pass it:
 * `insertPublication` does, with the copy it finds under the approved request (no request takes one yet).
 *
 * The checks are the editor's own module (src/chart/chart-checks.mjs), run without a palette:
 * the colour checks are warnings and never decide a publication.
 */
import { isAlias, isMap, isScalar } from "yaml";
import { checkChart } from "../../src/chart/chart-checks.mjs";
import { DESIGN_OPTIONS } from "../../src/chart/chart-design-options.mjs";
import { formulaReads } from "../../src/spec/chart-formula.mjs";
import {
  drawableChart,
  loadChartDefinition,
  parseChart,
  readChart,
} from "../../src/spec/chart-source.mjs";
import {
  cellTexts,
  holdsHiddenSource,
  resolveChart,
} from "../../src/spec/chart-table-rows.mjs";
import { tokenize } from "../../src/spec/formula/index.mjs";
import { StoreError } from "./store-errors.mjs";

const READS_TABLE = Object.freeze({
  id: "reads-table",
  severity: "blocking",
  message:
    "This chart reads its rows from a table and cannot be published yet.",
  route: Object.freeze({ view: "data" }),
});

/**
 * Whether a chart's text names a table as its data. Asked of the parsed YAML, not of the chart: a
 * text that is no valid chart (an unknown key, a key given twice, an anchor, too large) still does.
 */
function readsTable(text) {
  const { document } = parseChart(text, { maxBytes: Infinity });
  if (!document) return false;
  const resolved = (node) => (isAlias(node) ? node.resolve(document) : node);
  const valuesOf = (node, name) => {
    const map = resolved(node);
    if (!isMap(map)) return [];
    return map.items
      .filter(({ key }) => {
        const at = resolved(key);
        return isScalar(at) && at.value === name;
      })
      .map((pair) => pair.value);
  };
  return valuesOf(document.contents, "data").some(
    (data) => valuesOf(data, "table").length > 0,
  );
}

// ── Where a chart's text names a column or a value (DG-593) ────────────────

/**
 * Every place of the chart format (schema/chart.v1.json) that names a column or a value, outside
 * `data` (its declared columns and their formulas are read apart), by what stands there: `column` a column key; `series` a series name, which is a column key while no
 * column gives the series, and else a value; `x` a value of the x column (`xRange` only when the
 * range is along x); `value` a value; `prose` a sentence that may repeat one. A test holds these
 * against the format: a new property has to be judged there.
 */
export const CHART_PLACES = Object.freeze(
  [
    ["encoding.x", "column", "the category axis"],
    ["encoding.y", "column", "the value axis"],
    ["encoding.series", "column", "the series"],
    ["panels.by", "column", "the panels"],
    ["panels.baseline", "series", "the panels"],
    ["table.columns[].key", "column", "a table column"],
    ["table.columns[].values", "column", "a small line"],
    ["table.columns[].compare", "column", "a small line"],
    ["table.columns[].target", "column", "a target"],
    ["table.sort.key", "column", "the order of the table"],
    ["map.symbols", "column", "the map"],
    ["tree.parent", "column", "the tree"],
    ["tree.operator", "column", "the tree"],
    ["tree.unit", "column", "the tree"],
    ["marks[].column", "column", "a target"],
    ["marks[].at.x", "x", "a note"],
    ["marks[].at.series", "series", "a note"],
    ["marks[].textAt.x", "x", "a note"],
    ["marks[].from", "xRange", "a range"],
    ["marks[].to", "xRange", "a range"],
    ["window.from", "x", "the part of the data shown"],
    ["window.to", "x", "the part of the data shown"],
    ["emphasis.pick", "series", "the emphasis"],
    ["emphasis.picks[].series", "series", "the emphasis"],
    ["emphasis.picks[].x", "x", "the emphasis"],
    ["parts[].series", "series", "a part of the chart"],
    ["measures[].series", "column", "a measure"],
    ["measures[].records", "column", "a measure"],
    ["measures[].labels", "column", "a measure"],
    ["measures[].baselines[].series", "column", "a comparison of a measure"],
    ["steps[].title", "prose", "its title"],
    ["steps[].narration", "prose", "its text"],
    ["steps[].state.panels.by", "column", "its panels"],
    ["steps[].state.panels.baseline", "series", "its panels"],
    ["steps[].state.emphasis.pick", "series", "its emphasis"],
    ["steps[].state.emphasis.picks[].series", "series", "its emphasis"],
    ["steps[].state.emphasis.picks[].x", "x", "its emphasis"],
    ["steps[].state.series", "series", "its series"],
    ["steps[].state.period.from", "x", "its period"],
    ["steps[].state.period.to", "x", "its period"],
    ["steps[].state.open", "value", "its open items"],
    // The options of `design` that name a column, as the editor defines them.
    ...DESIGN_OPTIONS.filter((option) => option.kind === "column").map(
      (option) => [
        `design.${option.path.join(".")}`,
        "column",
        `the setting “${option.label}”`,
      ],
    ),
  ].map(([path, kind, place]) => Object.freeze({ path, kind, place })),
);

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const own = (record, key) =>
  isRecord(record) && Object.hasOwn(record, key) ? record[key] : undefined;

/** What stands at a path of the source, every list walked; `step` is the number of the step. */
function standing(value, names, step = null) {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value))
    return value.flatMap((item) => standing(item, names, step));
  if (names.length === 0) return [{ value, step }];
  if (!isRecord(value)) return [];
  const [head, ...rest] = names;
  const name = head.replace("[]", "");
  if (!Object.hasOwn(value, name)) return [];
  if (name === "steps" && Array.isArray(value.steps))
    return value.steps.flatMap((item, index) =>
      standing(item, rest, index + 1),
    );
  return standing(value[name], rest, step);
}

/** A range's ends are values of x only along x: numbers without `axis` stand on the value axis. */
const alongX = (mark) =>
  isRecord(mark) &&
  (mark.axis ??
    (typeof mark.from === "number" && typeof mark.to === "number"
      ? "y"
      : "x")) === "x";

const declaredColumns = (source) =>
  (source?.data?.table?.columns ?? []).filter(isRecord);

/** The texts a formula writes out, each without its quotes. */
const literalsOf = (formula) =>
  tokenize(formula)
    .filter((token) => token.type === "text")
    .map((token) =>
      token.text.slice(1, token.closed ? -1 : undefined).replaceAll('""', '"'),
    );

/**
 * The names a chart's source holds: `columns`, every use of a column (`{ column, place, step }`),
 * and `values`, every value written in a setting or a sentence (`{ value, prose, place, step }`).
 * `known` are column keys beside the declared ones.
 */
export function chartNames(source, known = new Set()) {
  const columns = [];
  const values = [];
  const keys = new Set(known);
  for (const column of declaredColumns(source)) {
    keys.add(column.key);
    columns.push({ column: column.key, place: "the data", step: null });
    if (typeof column.formula !== "string") continue;
    for (const { key } of formulaReads(column.formula))
      columns.push({ column: key, place: "a formula", step: null });
    for (const value of literalsOf(column.formula))
      values.push({ value, prose: false, place: "a formula", step: null });
  }
  const bySeriesColumn = (source.encoding?.series ?? null) !== null;
  for (const { path, kind, place } of CHART_PLACES) {
    const names = path.split(".");
    const found =
      kind === "xRange"
        ? (source.marks ?? [])
            .filter(alongX)
            .flatMap((mark) => standing(mark, names.slice(1)))
        : standing(source, names);
    for (const { value, step } of found) {
      if (typeof value !== "string" && typeof value !== "number") continue;
      if (
        kind === "column" ||
        (kind === "series" && !bySeriesColumn && keys.has(value))
      )
        columns.push({ column: value, place, step });
      else values.push({ value, prose: kind === "prose", place, step });
    }
  }
  return { columns, values };
}

/** The source of a chart as plain values; null when its definition is not sound. */
function soundSource(text) {
  if (!loadChartDefinition(text).chart) return null;
  return parseChart(text).document.toJS();
}

/**
 * Every column the chart in `text` uses, once for each place: `{ column, place }`, a step by its
 * number. Null when the text is no sound chart.
 */
export function chartColumnUses(text) {
  const source = soundSource(text);
  if (!source) return null;
  const found = new Map();
  for (const { column, place, step } of chartNames(source).columns) {
    const where = step === null ? place : `step ${step} (${place})`;
    found.set(JSON.stringify([column, where]), { column, place: where });
  }
  return [...found.values()];
}

// ── A chart that reads a table ─────────────────────────────────────────────

const refused = (id, message) => ({
  id,
  severity: "blocking",
  message,
  route: { view: "data" },
});

/** What somebody who may not open the table is told, by the kind of refusal. */
const UNNAMED = Object.freeze({
  "internal-column":
    "This chart uses an internal column and cannot be published.",
  "column-not-readable":
    "This chart uses a column that readers would not get, so it cannot be published.",
  "table-rows":
    "This chart cannot be drawn from the rows of its table, so it cannot be published.",
});
const UNNAMED_CHECK =
  "A check of the chart on the rows of its table failed, so it cannot be published.";
const NOTHING_TO_DRAW =
  "The table gives this chart nothing to draw, so it cannot be published.";

const strings = (value) =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
const rowList = (value) =>
  Array.isArray(value) &&
  value.every((row) => isRecord(row) && isRecord(row.cells));

/** The lists of the columns readers would not get, empty when there are none. */
const CLOSED = Object.freeze([
  "hidden",
  "closedLinks",
  "leftOut",
  "leavesForReaders",
]);

/** Whether `copy` is the argument of a table chart in full. Anything left out counts against it. */
function wellFormed(copy) {
  if (!isRecord(copy) || !rowList(copy.rows)) return false;
  const columns = copy.table?.columns;
  if (!Array.isArray(columns)) return false;
  // The rows API's own name: taken here it would close nothing.
  if (copy.hiddenColumns !== undefined) return false;
  if (![...CLOSED, "internal"].every((name) => strings(copy[name])))
    return false;
  const keys = new Set(columns.map((column) => column?.key));
  const internal = new Set(copy.internal);
  if (!copy.internal.every((key) => keys.has(key))) return false;
  if (columns.some((one) => one?.internal === true && !internal.has(one.key)))
    return false;
  // Every row of the table can be no fewer than the rows of the copy.
  return (
    internal.size === 0 ||
    (rowList(copy.everyRow) && copy.everyRow.length >= copy.rows.length)
  );
}

const norm = (value) =>
  String(value).normalize("NFC").replace(/\s+/gu, " ").trim().toLowerCase();

/** The name a person reads for a column: the chart's own, else the table's. */
const labelOf = (copy, declared, key) =>
  declared.find((column) => column.key === key)?.label ??
  copy.table.columns.find((column) => column.key === key)?.label ??
  key;

/**
 * The values that stand in internal columns of the table and in no other one, each with its
 * column's key.
 */
function internalValues(copy) {
  const internal = new Set(copy.internal);
  const found = new Map();
  if (internal.size === 0) return found;
  const open = new Set();
  // What the table calls its other columns is no secret. The chart's own labels are the
  // author's words and clear nothing.
  for (const column of copy.table.columns)
    if (!internal.has(column.key))
      for (const name of [column.key, column.label])
        if (typeof name === "string") open.add(norm(name));
  for (const column of copy.table.columns) {
    const context = {
      people: copy.people,
      linked: own(copy.linkedColumns, column.key),
    };
    for (const row of copy.everyRow)
      for (const text of cellTexts(
        own(row.cells, column.key),
        column,
        context,
      )) {
        const value = norm(text);
        if (!internal.has(column.key)) open.add(value);
        else if (value && !found.has(value)) found.set(value, column.key);
      }
  }
  for (const value of open) found.delete(value);
  return found;
}

const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whether `text` stands in `sentence` as a word or number of its own. */
const saidIn = (sentence, text) =>
  sentence.includes(text) &&
  new RegExp(`(?<![\\p{L}\\p{N}])${literal(text)}(?![\\p{L}\\p{N}])`, "u").test(
    sentence,
  );

/** The values of `secret` that one place of a chart's text holds, as `[column key, value]`. */
function secretsIn({ value, prose }, secret) {
  const text = norm(value);
  if (!prose) {
    const key = secret.get(text);
    return key === undefined ? [] : [[key, text]];
  }
  // A shorter value stands in any sentence by chance.
  return [...secret]
    .filter(([word]) => word.length >= 3 && saidIn(text, word))
    .map(([word, key]) => [key, word]);
}

const listed = (places) =>
  [...places].slice(0, 8).join(", ") + (places.size > 8 ? " and more" : "");

/** A column worked out from an internal one is internal, through any number of formulas. */
function withWorkedOut(keys, declared) {
  const internal = new Set(keys);
  for (let grew = true; grew;) {
    grew = false;
    for (const { key, formula } of declared)
      if (
        !internal.has(key) &&
        typeof formula === "string" &&
        formulaReads(formula).some((read) => internal.has(read.key))
      ) {
        internal.add(key);
        grew = true;
      }
  }
  return internal;
}

/**
 * Any use of an internal column, and any value written that stands only in one. `secrets` are the
 * values found, which no answer may repeat.
 */
function internalUses(copy, source) {
  const declared = declaredColumns(source);
  const internal = withWorkedOut(copy.internal, declared);
  const { columns, values } = chartNames(source, internal);
  const secret = internalValues(copy);
  const secrets = new Set();
  const written = new Map();
  const uses = new Map();
  const add = (map, key, item) =>
    map.set(key, (map.get(key) ?? new Set()).add(item));
  for (const one of values)
    for (const [key, text] of secretsIn(one, secret)) {
      secrets.add(text);
      add(written, key, one);
    }
  // A step by its title, unless the title itself says one of the values.
  const where = ({ place, step }) => {
    if (step === null) return place;
    const title = String(source.steps[step - 1]?.title ?? "").trim();
    const named =
      title !== "" &&
      ![...secrets].some((value) => norm(title).includes(value));
    return `${named ? `the step “${title}”` : `step ${step}`} (${place})`;
  };
  for (const use of columns)
    if (internal.has(use.column)) add(uses, use.column, where(use));
  const name = (key) => labelOf(copy, declared, key);
  const checks = [
    ...[...uses].map(([key, places]) =>
      refused(
        "internal-column",
        `The column “${name(key)}” is for your organization only, so this chart cannot be published. It is used in: ${listed(places)}.`,
      ),
    ),
    ...[...written].map(([key, found]) =>
      refused(
        "internal-column",
        `A value of the column “${name(key)}”, which is for your organization only, is written in: ${listed(new Set([...found].map(where)))}. Take it out to publish.`,
      ),
    ),
  ];
  return { checks, secrets };
}

/** Why readers would not get a column, for every reason but people's names. */
const UNREADABLE = Object.freeze([
  ["hidden", "is closed to you"],
  ["closedLinks", "comes from a table that is closed to you"],
  ["leftOut", "takes its values from a table that is not published"],
  ["leavesForReaders", "would not reach readers of the published chart"],
]);

function unreadableColumns(copy, declared) {
  return declared
    .filter((column) => typeof column.formula !== "string")
    .flatMap(({ key }) => {
      const marked = copy.rows.some((row) => holdsHiddenSource(row.cells[key]));
      const reason =
        UNREADABLE.find(([list]) => copy[list]?.includes(key))?.[1] ??
        (marked ? "is closed to you" : null);
      return reason
        ? [
            refused(
              "column-not-readable",
              `The column “${labelOf(copy, declared, key)}” ${reason}, so this chart cannot be published.`,
            ),
          ]
        : [];
    });
}

/** Whether the chart has value columns and none of them holds a value. */
function nothingDrawn(chart) {
  const measures = chart.measures ?? [];
  if (measures.some((measure) => typeof measure.value === "number"))
    return false;
  const keys = chart.measures
    ? measures.flatMap((measure) => [measure.series, measure.records])
    : chart.encoding.y;
  const at = keys
    .map((key) => chart.data.columns.findIndex((column) => column.key === key))
    .filter((index) => index >= 0);
  return (
    at.length > 0 &&
    chart.data.rows.every((row) => at.every((index) => row[index] === null))
  );
}

/** The blocking checks of a chart that reads a table, on the fixed copy of its rows. */
function tableChartChecks(text, copy) {
  if (!wellFormed(copy)) return [READS_TABLE];
  // Names go only to who may open the table: without that word, nothing is named.
  const named = copy.mayOpenTable === true;
  const answer = (id, checks) => (named ? checks : [refused(id, UNNAMED[id])]);
  const broken = (detail) =>
    answer("table-rows", [
      refused(
        "table-rows",
        [UNNAMED["table-rows"], detail].filter(Boolean).join(" "),
      ),
    ]);
  const source = soundSource(text);
  // No detail: it would quote the chart's text, which is not yet searched.
  if (!source) return broken();
  const internal = internalUses(copy, source);
  if (internal.checks.length > 0) {
    // A last look: a column's name may itself repeat one of the values.
    const said = norm(internal.checks.map(({ message }) => message).join(" "));
    const repeats = [...internal.secrets].some((value) => saidIn(said, value));
    return repeats
      ? [refused("internal-column", UNNAMED["internal-column"])]
      : answer("internal-column", internal.checks);
  }
  const unreadable = unreadableColumns(copy, declaredColumns(source));
  if (unreadable.length > 0) return answer("column-not-readable", unreadable);
  const { table, rows, people, personOrigins, linkedColumns } = copy;
  const resolved = resolveChart(text, {
    table,
    rows,
    people,
    personOrigins,
    linkedColumns,
  });
  const empty = [refused("table-empty", NOTHING_TO_DRAW)];
  if (resolved.state === "empty") return empty;
  if (resolved.state !== "ready" || !resolved.chart)
    return broken(
      resolved.diagnostics.find((item) => item.severity === "error")?.message,
    );
  if (nothingDrawn(resolved.chart)) return empty;
  const checks = checkChart(drawableChart(resolved.chart)).results.filter(
    (result) => result.severity === "blocking",
  );
  return named ? checks : checks.map(({ id }) => refused(id, UNNAMED_CHECK));
}

/**
 * The blocking results of a stored chart's text; none when it is no chart a reader can draw and
 * names no table.
 *
 * DG-593: for a chart that reads a table, `copy` is the fixed copy of its rows with what is known
 * of them. Without it, or with one that is not complete, the chart is refused. A chart with its own
 * rows never looks at it. This is asked when publishing, never when reading.
 */
export function blockingChartChecks(text, copy) {
  if (readsTable(text)) {
    if (copy === undefined) return [READS_TABLE];
    try {
      return tableChartChecks(text, copy);
    } catch {
      // What fails here must not publish, and the failure's words may name a column.
      return [READS_TABLE];
    }
  }
  const { chart } = readChart(text);
  if (!chart) return [];
  return checkChart(chart).results.filter(
    (result) => result.severity === "blocking",
  );
}

/**
 * The refusal of a chart's publication (`chart-checks-refused`, 422 `validation-failed`,
 * "This chart cannot be published. “Sales by region”: A pie cannot show ..."), or null when no
 * blocking check fails. `title` is the title the chart is published under; `copy` as above.
 */
export function chartPublishRefusal(text, title, copy) {
  const checks = blockingChartChecks(text, copy);
  if (!checks.length) return null;
  return Object.assign(new StoreError("chart-checks-refused"), {
    title: typeof title === "string" ? title : "",
    checks: checks.map(({ id, message, route }) => ({ id, message, route })),
  });
}

/** A stored revision's text, as `tx.revisions.get` returns it. */
export const revisionText = (revision) =>
  Buffer.from(revision?.sourceBytes ?? []).toString("utf8");
