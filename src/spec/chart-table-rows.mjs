/**
 * DG-593: a chart that reads its rows from a table asset (`data.table` of the chart format): the
 * rows of a table as chart rows, and an inline chart as a table with a chart that reads it. Pure:
 * no storage, no network, and no rights. What a person may not see has to be absent from what is
 * handed in. The contract: docs/chart-format.md, "A chart that reads a table". The module of the
 * form `table` is another one, chart-table.mjs.
 *
 * - `chartRowsFromTable({ chart, table, rows, people?, personOrigins?, linkedColumns?, hidden?,
 *   closedLinks?, leftOut?, leavesForReaders? })`
 *   `{ rows, worked, diagnostics, gaps, omittedColumns, state }`
 * - `resolveChart(text, { table, rows, ...the same })`
 *   `{ chart, diagnostics, gaps, omittedColumns, state }`
 * - `tableFormOf(chart, { ref, view?, title?, one?, viewName? })`
 *   `{ chart, table, rows, diagnostics }`
 * - `cellTexts(cell, column, { people?, linked? })` what a cell says, as texts a chart could write
 * - `holdsHiddenSource(cell)` whether a cell carries the mark of a closed source
 */
import {
  computeRows,
  formulaReads,
  isComputed,
  readsAcrossRows,
  storedRows,
} from "./chart-formula.mjs";
import { MAP_FORM } from "./chart-map.mjs";
import {
  CHART_LIMITS,
  TABLE_REF_PATTERN,
  chartForm,
  drawsPanels,
  placeholdersIn,
} from "./chart-schema.mjs";
import {
  dateText,
  loadChartDefinition,
  loadWorkedChart,
} from "./chart-source.mjs";
import { TABLE_FORM } from "./chart-table.mjs";
import { TREE_FORM, isTreeForm } from "./chart-tree.mjs";
import { chartSeries } from "./chart-values.mjs";
import { TABLE_LIMITS } from "./table-schema.mjs";
import { validateTable } from "./table-source.mjs";

/** A value that is an ID and nothing else. */
const WHOLE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const HIDDEN_SOURCE = "hidden-source";
const JOINED = "; ";

/** The chart types a table column of each type can be read as; the worked-out ones by value. */
const READABLE = Object.freeze({
  text: ["date", "text"],
  number: ["number", "date", "text"],
  date: ["date", "text"],
  check: ["text"],
  choice: ["text"],
  person: ["text"],
  link: ["text"],
  lookup: ["number", "date", "text"],
  rollup: ["number", "date", "text"],
  formula: ["number", "date", "text"],
});

/** The table columns whose type does not say what their cells hold. */
const WORKED_OUT = Object.freeze(["lookup", "rollup", "formula"]);
/** The types whose cells come from elsewhere: only an origin says what of a person they can show. */
const FROM_ELSEWHERE = Object.freeze([...WORKED_OUT, "link"]);

/** The drawings that never read `x`: they show the spread of the values. */
const WITHOUT_X = Object.freeze(["histogram", "box", "strip"]);
/** The forms that read all their value columns together. */
const TOGETHER = [
  "stacked-area",
  "stacked-bars",
  "stream",
  "treemap",
  "rank-over-time",
  "candlestick",
];
/**
 * The forms that show a value that is missing as a gap or as nothing, in the picture and in the box
 * a reader gets by pointing at it. Every other form may make the number 0 of it, or a wrong share,
 * sum or place, and so does a form added later until it is judged and named here. Form by form:
 * docs/chart-format.md, "A value that is missing".
 */
export const MISSING_IS_A_GAP = Object.freeze([
  "line",
  "calendar",
  "histogram",
  "box",
  "strip",
  "heat-grid",
  "tree",
  "filled-map",
  "key-figure",
  TABLE_FORM,
]);
/** The form that draws one series alone, the first of a series column (`libraryInput`). */
const CALENDAR_FORM = "calendar";
/**
 * Forms that draw one value column alone, the first of several: a value in another one shows only in
 * a chart part that names it as its `series`, with colours of its own.
 */
const FIRST_VALUE_ONLY = Object.freeze([CALENDAR_FORM, MAP_FORM]);
/** The options of `design` that name a column which colours, shapes or groups marks, by drawing. */
const DESIGN_PLACES = Object.freeze([
  [["bar", "scatter"], (design) => design.colorBy?.key],
  [["bar", "dumbbell", "waterfall"], (design) => design.groupBy],
  [["scatter"], (design) => design.shapeBy?.key],
  [["scale"], (design) => design.tone?.key],
  [["scale"], (design) => design.stripes?.key],
]);

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isEmpty = (value) =>
  value === undefined || value === null || value === "";
const own = (record, key) =>
  isRecord(record) && Object.hasOwn(record, key) ? record[key] : undefined;
const count = (n) => n.toLocaleString("en-US");

/** The most diagnostics one answer holds, as chart-source.mjs caps its own. */
const MAX_DIAGNOSTICS = 200;
const capped = (diagnostics) => diagnostics.slice(0, MAX_DIAGNOSTICS);

const problem = (code, path, message, extra) => ({
  code,
  severity: "error",
  path,
  message,
  ...extra,
});

/**
 * What is wrong with single rows, told once for each `reason` (a column and what is wrong there):
 * a table has up to 5,000 rows. `note` takes the path of the row and its sentence, a function of how
 * many more rows have the same; the first row noted is the one named. `tell` hands all to `add`.
 */
function perReason(add) {
  const found = new Map();
  return {
    note(reason, code, path, sentence) {
      const known = found.get(reason);
      if (known) known.more += 1;
      else found.set(reason, { code, path, sentence, more: 0 });
    },
    tell() {
      for (const { code, path, sentence, more } of found.values())
        add(code, path, sentence(more));
    },
  };
}
const alsoRows = (more) =>
  more === 0 ? "" : ` and ${count(more)} more ${more === 1 ? "row" : "rows"}`;
const cellWord = (more) => (more === 0 ? "the cell" : "the cells");

// ── A table's rows as chart rows ───────────────────────────────────────────

const EMPTY = Object.freeze({ is: "empty" });
const GAP = Object.freeze({ is: "gap" });
const HIDDEN = Object.freeze({ is: "hidden" });

const isHidden = (cell) => isRecord(cell) && cell.error === HIDDEN_SOURCE;

/**
 * What a cell holds: `{ values }` (plain values), or EMPTY, GAP or HIDDEN. `origin` is what of a
 * person's ID the column can show (table-person-origin.mjs): only where it says "person" is a whole
 * ID taken for a person; nothing is ever looked for inside a longer text.
 */
function contentOf(cell, column, { people, linked, origin }) {
  if (isEmpty(cell)) return EMPTY;
  if (isHidden(cell)) return HIDDEN;
  if (isRecord(cell)) return GAP;
  const entries = (Array.isArray(cell) ? cell : [cell]).filter(
    (entry) => !isEmpty(entry),
  );
  if (entries.length === 0) return EMPTY;
  if (entries.some(isHidden)) return HIDDEN;
  if (origin === "derived") return GAP;
  const nameOf = (id) =>
    own(people, id) ?? own(people, String(id).toLowerCase());
  const named = (value) =>
    origin === "person" && typeof value === "string" && WHOLE_ID.test(value)
      ? nameOf(value)
      : value;
  const isPerson = (linked ?? column).type === "person";
  const values = entries.map((entry) => {
    // A link as answered. Its stored form (`t`) may hold a name this reader may not see: a gap.
    if (isRecord(entry))
      return typeof entry.text === "string" ? named(entry.text) : null;
    return isPerson ? nameOf(entry) : named(entry);
  });
  const usable = values.filter((value) => !isEmpty(value));
  // One name of several missing would read as a complete list: the whole cell is the gap.
  return usable.length < values.length ? GAP : { values: usable };
}

const asText = (value) =>
  typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);

/** Whether a cell carries the mark of a closed source, which closes its whole column. */
export function holdsHiddenSource(cell) {
  return Array.isArray(cell) ? cell.some(isHidden) : isHidden(cell);
}

/**
 * Every text a cell can put into a chart, also the text of a cell that cannot be used and every
 * person's name: for asking whether a chart's text repeats a value of a column. Yes and no say
 * nothing about a row and are left out, as is a closed cell.
 */
export function cellTexts(cell, column, { people = {}, linked } = {}) {
  const context = { people, linked, origin: "person" };
  const texts = [];
  const take = (values) => {
    for (const value of values)
      if (typeof value !== "boolean") texts.push(asText(value));
  };
  for (const entry of [cell].flat(Infinity)) {
    if (isHidden(entry)) continue;
    // A value that does not fit its column is kept as somebody typed it.
    const typed = isRecord(entry) && !("text" in entry);
    const held = typed ? entry.v : entry;
    // A link is read as an entry of a list: alone, a record holds nothing.
    const { values } = contentOf([held], column, context);
    if (values) take(values);
    // A typed name that is no person's ID is still a name somebody wrote.
    else if (typed && !isEmpty(held) && !isRecord(held)) take([held]);
  }
  // Several values of one cell are also written joined, as a chart shows them.
  const { values } = contentOf(cell, column, context);
  if (values?.length > 1) texts.push(values.map(asText).join(JOINED));
  return texts;
}

/**
 * What one cell gives a chart column: `{ value }`, or `{ gap }` when it cannot, with `misfit` for a
 * value of another type and `several` for more values than the one the column takes. A text or
 * number that is no date is a misfit only where the table works the column out: a plain column's
 * type says that its cells may be anything.
 */
function readCell(content, type, workedOut) {
  if (!content.values) return { value: null, gap: content === GAP };
  const [first] = content.values;
  if (type === "text") {
    const value = content.values.map(asText).join(JOINED);
    return value.length > CHART_LIMITS.cell
      ? { value: null, gap: true }
      : { value };
  }
  const misfit = { value: null, gap: true, misfit: true };
  if (content.values.length > 1) return { ...misfit, several: true };
  if (typeof first === "boolean") return misfit;
  if (type === "number")
    return typeof first === "number" ? { value: first } : misfit;
  const value = dateText(first);
  if (value !== null) return { value };
  return workedOut ? misfit : { value, gap: true };
}

const trimmed = (cell) => (typeof cell === "string" ? cell.trim() : "");

/**
 * The rows a tree cannot place: without a name, or under an item that is not there (its row was
 * deleted, renamed or left out itself). A row that cannot stay never costs its namesake the place.
 * `lost` are the rows whose parent cell holds something unusable: they are no top items. A loop and
 * a second top item stay: they are the author's to repair.
 *
 * Two rows that stay with one name: with `firstWins` (the plain tree) the first keeps it. Nobody can
 * say which of the two a row below meant, so such a row is under neither. Without it both stay, for
 * the caller to refuse.
 */
function unplacedRows(rows, { x, parent, lost, firstWins }) {
  const left = new Map();
  // How many of the rows that stay carry each name.
  const names = new Map();
  for (const [row, cells] of rows.entries()) {
    const name = trimmed(cells[x]);
    if (name === "") left.set(row, "no-name");
    else names.set(name, (names.get(name) ?? 0) + 1);
  }
  const drop = (row) => {
    left.set(row, "no-parent");
    const name = trimmed(rows[row][x]);
    names.set(name, names.get(name) - 1);
  };
  const settle = () => {
    for (let again = true; again;) {
      again = false;
      for (const [row, cells] of rows.entries()) {
        const above = trimmed(cells[parent]);
        const placed = above === "" ? !lost.has(row) : names.get(above) > 0;
        if (left.has(row) || placed) continue;
        drop(row);
        again = true;
      }
    }
  };
  settle();
  if (!firstWins) return left;
  // All rows of one round are judged before any is dropped, so their order does not count.
  for (;;) {
    const unclear = [...rows.keys()].filter(
      (row) => !left.has(row) && names.get(trimmed(rows[row][parent])) > 1,
    );
    if (unclear.length === 0) break;
    unclear.forEach(drop);
    settle();
  }
  const seen = new Set();
  for (const [row, cells] of rows.entries()) {
    if (left.has(row)) continue;
    const name = trimmed(cells[x]);
    if (seen.has(name)) left.set(row, "name-twice");
    seen.add(name);
  }
  return left;
}

/** The table columns behind some columns of a chart: itself, or what its formula reads. */
function columnsBehind(chart, keys) {
  return readBehind(chart, keys).behind;
}

/** The same, and the formulas met on the way. */
function readBehind(chart, keys) {
  const byKey = new Map(chart.data.columns.map((item) => [item.key, item]));
  const behind = new Set();
  const formulas = [];
  const seen = new Set();
  for (const next = [...keys]; next.length > 0;) {
    const key = next.pop();
    if (seen.has(key)) continue;
    seen.add(key);
    const column = byKey.get(key);
    if (isComputed(column)) {
      formulas.push(column.formula);
      next.push(...formulaReads(column.formula).map((read) => read.key));
    } else behind.add(key);
  }
  return { behind, formulas };
}

/**
 * The table columns that name, group or place the marks of a chart: without one of them the picture
 * would mislead. A value or a label that is missing only leaves a gap. The list, key by key:
 * docs/chart-format.md, "A column left out whole".
 */
function placingColumns(chart) {
  const { encoding, tree } = chart;
  // A chart part may have a form of its own.
  const forms = [chart.form, ...chart.parts.map((part) => part.form)].filter(
    Boolean,
  );
  const draws = forms.map((form) => chartForm(form)?.draws);
  const keys = [];
  // A card has no encoding: it names its rows by the labels of a measure.
  if (chartForm(chart.form)?.card)
    keys.push(...(chart.measures ?? []).map((measure) => measure.labels));
  else {
    if (draws.some((draw) => !WITHOUT_X.includes(draw))) keys.push(encoding.x);
    keys.push(encoding.series);
    // The two ends of a segment.
    if (draws.includes("scale")) keys.push(...encoding.y.slice(0, 2));
  }
  if (forms.some(drawsPanels))
    keys.push(
      chart.panels?.by,
      ...chart.steps.map((step) => step.state?.panels?.by),
    );
  if (isTreeForm(chart.form)) {
    keys.push(tree.parent, tree.operator);
    // An item without a unit of its own takes that of the value column: a wrong one, if it has one.
    const value = chart.data.columns.find(({ key }) => key === encoding.y[0]);
    if (value?.unit) keys.push(tree.unit);
  }
  for (const [drawings, keyOf] of DESIGN_PLACES)
    if (chart.design && drawings.some((draw) => draws.includes(draw)))
      keys.push(keyOf(chart.design));
  // `design` is passed through unchecked: it may name no column at all.
  const known = new Set(chart.data.columns.map(({ key }) => key));
  return columnsBehind(
    chart,
    keys.filter((key) => known.has(key)),
  );
}

/**
 * The table columns whose values the drawing reads together: with one of them gone the others would
 * say something else. A stack, a stream and a treemap make one whole of them, a ranking gives each
 * its place among the others, a candle has four prices and a pair of points two ends. Nothing
 * when one value column is drawn: without it there is only a gap. The form of the chart decides: a
 * chart part can have none of these forms as its own.
 */
function togetherColumns(chart) {
  const { form, encoding, design } = chart;
  // A card's measures each stand alone. Beside a series column the format takes one value column.
  if (chartForm(form)?.card || encoding.y.length < 2) return new Set();
  if (TOGETHER.includes(form)) return columnsBehind(chart, encoding.y);
  // The first two are the ends; drawn as dots every value stands alone.
  if (form === "two-point-rows" && design?.variant !== "dots")
    return columnsBehind(chart, encoding.y.slice(0, 2));
  return new Set();
}

/**
 * The formulas of the computed columns, and the table columns they read (`behind`). A formula
 * counts an empty cell as 0, so where a cell is missing it makes a false number, not a gap. Every
 * computed column counts, also one the picture does not use: the data download and the reader's
 * table (src/chart/chart-frame.mjs) write all of them.
 */
const formulasOf = (chart) =>
  readBehind(
    chart,
    chart.data.columns.filter(isComputed).map((column) => column.key),
  );

/**
 * The placeholders that say nothing worked out from the values: how many series the chart names, the
 * label of its line, the name of a panel. Every other one counts as worked out, also one added
 * later. `reference.value` too: the line is rounded to the decimals the values have.
 */
const PLAIN_PLACEHOLDERS = Object.freeze([
  "series.count",
  "reference.label",
  "panel.name",
]);

/**
 * The figures whose number comes from the one series they name (`seriesFigure`, chart-values.mjs).
 * Not `gap`: it is rounded to the decimals of all values, and the line may have more.
 */
const FIGURES_OF_ONE = Object.freeze([
  "latest",
  "change",
  "peak",
  "total",
  "low",
]);

/**
 * Whether the chart or one of its steps says anything worked out from its values: in a text, a key
 * figure, an emphasis by rule, a panel title or the order of the panels. Without one of its value
 * columns that may be false ("the highest", a share), so the chart is refused. Read from the
 * definition alone: a true sentence is refused too, a false one never drawn. Only a figure about a
 * series that is `open` stays true. A card has rules of its own.
 */
function saysWorkedOut(chart, open) {
  const { encoding, form, parts, steps, text } = chart;
  if (chartForm(form)?.card) return false;
  const states = [chart, ...steps.map((step) => step.state)];
  const texts = [
    ...[...Object.values(text), ...parts]
      .filter((item) => item.show !== false)
      .map((item) => item.text),
    ...states.map((state) => state.panels?.title),
  ];
  const stays = ({ value, series }) =>
    FIGURES_OF_ONE.includes(value) &&
    encoding.series === null &&
    encoding.y.includes(series) &&
    open(series);
  return (
    texts
      .flatMap(placeholdersIn)
      .some((name) => !PLAIN_PLACEHOLDERS.includes(name)) ||
    parts.some((part) => part.kind === "figure" && !stays(part)) ||
    states.some(
      ({ emphasis, panels }) =>
        emphasis?.mode === "rule" || (panels?.order ?? "data") !== "data",
    )
  );
}

/**
 * The value columns the chart would show a false number for where a value is missing: every one on
 * `y` when the chart or one of its chart parts has a form that is not known to leave a gap, or
 * `design.nulls` draws gaps as zero; and the values of a small line in a table, which writes its
 * first and last value. Not its `compare`, which only loses the grey line. Cards and the driver tree
 * have rules of their own.
 */
function misdrawnColumns(chart) {
  const { design, encoding, form, parts, table } = chart;
  if (chartForm(form)?.card || form === TREE_FORM) return new Set();
  const forms = [form, ...parts.map((part) => part.form)].filter(Boolean);
  const gaps =
    design?.nulls !== "zero" &&
    forms.every((id) => MISSING_IS_A_GAP.includes(id));
  const lines = forms.includes(TABLE_FORM)
    ? (table?.columns ?? []).filter((column) => column.kind === "line")
    : [];
  return new Set([
    ...(gaps ? [] : encoding.y),
    ...lines.flatMap((column) => column.values),
  ]);
}

/**
 * What a chart draws on a scale of its own, each `{ keys, series }`: the value columns it takes the
 * scale from, and the one series its rows are narrowed to (null: every row). The chart itself, and
 * every chart part of a calendar or map that draws one series, which has its own colours. A part
 * with a form of its own is drawn as something else: none can be given these two
 * (`PART_CHART_FORMS`). Cards and trees have rules of their own.
 */
function scalesOf({ encoding, form, parts }) {
  if (chartForm(form)?.card || isTreeForm(form)) return [];
  if (!FIRST_VALUE_ONLY.includes(form))
    return [{ keys: encoding.y, series: null }];
  const first = encoding.y.slice(0, 1);
  return [
    { keys: first, series: null },
    ...parts
      .filter((part) => part.kind === "chart" && part.series && !part.form)
      .map(({ series }) =>
        encoding.series === null
          ? { keys: [series], series: null }
          : { keys: first, series },
      ),
  ];
}

/**
 * The value columns a scale would be made up for, colours or an axis from 0 to 1: nothing drawn on
 * it holds a number, and a cell of the column there is missing, not empty. `kept` are the rows that
 * stay, by their number, with their computed cells. `missingIn(key)` holds the rows
 * without a usable cell in a column. Of a series column a calendar draws the first series alone: the
 * first of `chartSeries`, as the drawing takes it, with the rows in the order they stay in.
 */
function scalelessColumns(chart, kept, missingIn) {
  const scales = scalesOf(chart);
  const keys = scales.flatMap((scale) => scale.keys);
  if (!keys.some((key) => missingIn(key).some((row) => kept.has(row))))
    return [];
  const { columns } = chart.data;
  const place = (key) => columns.findIndex((column) => column.key === key);
  const by = place(chart.encoding.series);
  return scales.flatMap((scale) => {
    let drawn = new Map(
      [...kept].filter(
        ([, row]) => scale.series === null || String(row[by]) === scale.series,
      ),
    );
    if (chart.form === CALENDAR_FORM && by >= 0) {
      const first = chartSeries(chart, [...drawn.values()])[0]?.key;
      drawn = new Map([...drawn].filter(([, row]) => row[by] === first));
    }
    const places = scale.keys.map(place);
    for (const row of drawn.values())
      if (places.some((at) => typeof row[at] === "number")) return [];
    return scale.keys.filter((key) =>
      missingIn(key).some((row) => drawn.has(row)),
    );
  });
}

/**
 * What a driver tree is refused for (`bad-tree`). It adds its rows up, so no total may leave out, or
 * move, a number the rows still hold. Every row is judged; `left` are those left out, and why.
 * An item under a name no row has is the exception and stays left out: whoever deletes an item takes
 * what is below it along, and the chart has to survive that. Only where an item's name cannot be read
 * may that item be the one missing. `inFormulas` are the columns a formula reads, without those left
 * out whole: such a column is one refusal, not one wrong cell for every row.
 */
function refuseWrongTotals(
  add,
  { chart, made, reads, unusable, left, inFormulas },
) {
  const { note, tell } = perReason(add);
  const { parent, operator } = chart.tree;
  const itemKey = chart.encoding.x;
  // A key on `y` that is a computed column of the chart is read from no table column.
  const place = (key) => reads.findIndex((read) => read.column.key === key);
  const gapsOf = (key) => new Set(unusable[place(key)]);
  const name = (row) => trimmed(made[row][place(itemKey)]);
  const above = (row) => trimmed(made[row][place(parent)]);
  const cellsOf = (key) => ({ key, index: place(key), gaps: gapsOf(key) });
  const values = chart.encoding.y.filter((key) => place(key) >= 0).map(cellsOf);
  const all = [...made.keys()];
  const kept = all.filter((row) => !left.has(row));

  // The rows with something a period uses, and the names with such a row somewhere below.
  const used = [...columnsBehind(chart, chart.encoding.y)].map(cellsOf);
  const holds = new Set(
    all.filter((row) =>
      used.some(
        ({ index, gaps }) => !isEmpty(made[row][index]) || gaps.has(row),
      ),
    ),
  );
  const parentsOf = new Map();
  for (const row of all) {
    if (!parentsOf.has(name(row))) parentsOf.set(name(row), new Set());
    parentsOf.get(name(row)).add(above(row));
  }
  const heavy = new Set();
  for (const next = [...holds].map(above); next.length > 0;) {
    const item = next.pop();
    if (item === "" || heavy.has(item)) continue;
    heavy.add(item);
    next.push(...(parentsOf.get(item) ?? []));
  }

  const weighs = (row) => holds.has(row) || heavy.has(name(row));

  const lost = gapsOf(parent);
  const signs = operator ? gapsOf(operator) : new Set();
  const holding = all.filter(
    (row) => name(row) === "" && holds.has(row),
  ).length;
  // An item whose name cannot be read may be the parent another one names in vain.
  const unread = gapsOf(itemKey).size;
  const orphan = all.find(
    (row) =>
      name(row) !== "" &&
      above(row) !== "" &&
      !parentsOf.has(above(row)) &&
      weighs(row),
  );
  if (holding > 0)
    add(
      "bad-tree",
      reads[place(itemKey)].at,
      `${count(holding)} ${holding === 1 ? "row holds" : "rows hold"} a value but no usable name in the table column \`${itemKey}\`. Left out, the tree would show a wrong total: name every item, or empty its values.`,
    );
  else if (unread > 0 && orphan !== undefined)
    add(
      "bad-tree",
      reads[place(itemKey)].at,
      `“${name(orphan)}” belongs under “${above(orphan)}”, which no row is named, and ${count(unread)} ${unread === 1 ? "name" : "names"} in the table column \`${itemKey}\` cannot be read: one may be that item. Left out, the tree would show a wrong total: correct the name, or remove its row.`,
    );
  // Left out for a cell of its own, with a value in it or below it.
  for (const row of all) {
    const undated = left.get(row)?.reason === "no-date";
    if (name(row) === "" || !(undated || lost.has(row)) || !weighs(row))
      continue;
    const key = undated ? left.get(row).column : parent;
    note(
      `no place ${key}`,
      "bad-tree",
      reads[place(key)].at,
      (more) =>
        `The table column \`${key}\` gives no usable ${undated ? "date" : "parent"} for “${name(row)}”${alsoRows(more)}. Left out with what is below ${more === 0 ? "it" : "them"}, the tree would show a wrong total: correct ${cellWord(more)}.`,
    );
  }

  // An empty operator means "as its siblings", an empty value "what the items below make". A gap
  // read so, or left out, would show a wrong number.
  const withItems = new Set(
    kept.filter((row) => above(row) !== name(row)).map(above),
  );
  // Rows of one name, staying or not: an item below names them all, and nobody knows which it means.
  const carried = new Map();
  for (const row of all)
    carried.set(name(row), (carried.get(name(row)) ?? 0) + 1);
  const named = new Set(all.filter((row) => name(row) !== "").map(above));
  const stays = new Map();
  for (const row of kept) stays.set(name(row), (stays.get(name(row)) ?? 0) + 1);
  const times = new Map();
  const counted = [...inFormulas].map(cellsOf);
  for (const [at, row] of kept.entries()) {
    const path = `data.rows[${at}]`;
    for (const { key, gaps } of counted)
      if (gaps.has(row))
        note(
          `counted ${key}`,
          "bad-tree",
          path,
          (more) =>
            `The value of “${name(row)}”${alsoRows(more)} cannot be read from the table column \`${key}\`. A formula of the chart counts it as 0, so the chart would show a wrong number: correct ${cellWord(more)}.`,
        );
    times.set(name(row), (times.get(name(row)) ?? 0) + 1);
    const only = stays.get(name(row)) === 1;
    if (
      only
        ? carried.get(name(row)) > 1 && named.has(name(row))
        : times.get(name(row)) === 2
    )
      note(
        "named twice",
        "bad-tree",
        path,
        (more) =>
          `The item “${name(row)}” is named twice in the table column \`${itemKey}\`, so nobody can say which of the two an item below belongs to. ${more === 0 ? "" : `The same is true of ${count(more)} more ${more === 1 ? "name" : "names"}. `}Give every item its own name.`,
      );
    if (signs.has(row))
      note(
        "operator",
        "bad-tree",
        path,
        (more) =>
          `The operator of “${name(row)}”${alsoRows(more)} cannot be read from the table column \`${operator}\`; it has to give +, −, × or ÷ (or -, *, /), or nothing.`,
      );
    if (!withItems.has(name(row))) continue;
    for (const { key, gaps } of values)
      if (gaps.has(row) && !inFormulas.has(key))
        note(`worked out ${key}`, "bad-tree", path, (more) =>
          more === 0
            ? `The value of “${name(row)}” cannot be read from the table column \`${key}\`. It has items below it, and what they make may be another number: correct the cell, or empty it to have it worked out from them.`
            : `The value of “${name(row)}”${alsoRows(more)} cannot be read from the table column \`${key}\`. They have items below them, and what those make may be another number: correct the cells, or empty them to have them worked out.`,
        );
  }
  tell();
}

/**
 * The column a card's last row is left out for, or null. A card states the last point of a series,
 * in the order of the rows: it would show the one before it as the latest. Rows that hold nothing
 * (a new one) are passed over. Every other form shows which rows it draws.
 */
function lastRowLost(chart, made, left) {
  if (!chart.measures?.some((measure) => measure.series)) return null;
  const last = made.findLastIndex((cells) => !cells.every(isEmpty));
  return left.size < made.length ? (left.get(last)?.column ?? null) : null;
}

/**
 * The rows of a table as the rows of the chart that names it: one cell per chart column without a
 * formula, in column order. `chart` is loaded (`loadChartDefinition`), `rows` are the table's as
 * the rows API answers them (`{ cells }`), already kept and ordered by the view: nothing is
 * filtered or sorted here. `rows` of the answer is null when a diagnostic is an error: the types say
 * no, or nothing true can be drawn. Values alone are a warning at most, with four exceptions: a driver
 * tree is refused when a total would leave out, or move, a number its rows still hold; a chart is
 * when a formula reads a cell that is not usable and one of them reads other rows too; a chart is
 * when such a cell is a value its form would show a false number for (`misdrawnColumns`), or when
 * such cells leave it, or a part with its own colours, no value at all (`scalelessColumns`); and
 * every chart when a column that names,
 * groups or places its marks, a value read together with others, one a formula reads, one its form
 * would show a false number for, the last that held a value, or any value of a chart that says
 * something worked out is left out whole.
 * What is wrong with many rows is one diagnostic for each column and reason, and an answer holds
 * 200 at most.
 * `gaps` counts, per column and reason, the cells not used (`not-usable`; left empty, or their row
 * left out where a formula reads them) and the rows left out (every other reason; a row counts
 * once).
 *
 * The formulas of the chart are worked out over every row handed in, and only then are the rows
 * that cannot be placed left out: a running total, the row before and a share of all rows stay
 * true. What is drawn may then not add up to them; `gaps` says how many rows are missing. `worked`
 * are the rows of `rows` with those computed cells, for `loadWorkedChart`.
 * `omittedColumns` are the keys of the columns left out whole (closed, or derived): they are no
 * gap, and a place that shows no warning says from it that the drawing is not whole.
 *
 * `state` says what became of the chart, for a caller that words it or retries:
 * - `ready`: there are rows to draw.
 * - `empty`: nothing is wrong, but no row is left: the table or the view holds none, or `gaps`
 *   says why none of them can be placed.
 * - `data`: refused for what the cells hold now. The chart is not broken: it is back when the cells
 *   are corrected.
 * - `closed`: refused because this person may not see a column it needs.
 * - `chart`: the chart does not fit the table: a column or view is gone, has another type, or is
 *   never answered. Its author has to change it.
 * Of several reasons the last named here counts.
 *
 * A column can be missing in three ways, each handed in by itself:
 * - `leftOut`: taken out of the rows for everyone. A chart that reads it is refused.
 * - `leavesForReaders`: still in these rows, but readers of the published version will not get it.
 *   The chart is drawn, with a warning.
 * - closed for this person: named in `hidden` or `closedLinks`, or a cell holds the mark of a hidden
 *   source. The whole column is left out, with a warning; the chart is refused when the column
 *   names, groups or places its marks, is read as a date, is one of several values the form reads
 *   together (a stack, a ranking), is a value the form would show a false number for, is any value
 *   of a chart that says something worked out from its values (in a text, figure, rule or panel
 *   order), or is read by a formula, and has a filled or closed cell.
 * `personOrigins` says per column what of a person's ID it can show; "derived" leaves the whole
 * column out in the same way. A formula, rollup, lookup or link it does not name counts as
 * "derived": a caller that forgets one loses a column and never prints an ID. Every other type
 * counts as "none".
 */
export function chartRowsFromTable({
  chart,
  table,
  rows,
  people = {},
  personOrigins = {},
  linkedColumns = {},
  hidden = [],
  closedLinks = [],
  leftOut = [],
  leavesForReaders = [],
}) {
  if (!chart?.rowsFrom)
    throw new TypeError("This chart does not read a table.");
  const errors = [];
  const warnings = [];
  const add = (...args) => errors.push(problem(...args));
  // Why the chart is refused (`state`).
  const reasons = new Set();
  const refused = () => ({
    rows: null,
    worked: null,
    diagnostics: capped([...errors, ...warnings]),
    gaps: [],
    omittedColumns: [],
    state: ["chart", "closed"].find((state) => reasons.has(state)) ?? "data",
  });
  const warn = (code, path, message) =>
    warnings.push(problem(code, path, message, { severity: "warning" }));
  const { view } = chart.rowsFrom;
  if (view !== null && !table.views?.some((item) => item.id === view))
    add(
      "unknown-reference",
      "data.table.view",
      `The table has no view \`${view}\`.`,
    );
  const byKey = new Map(table.columns.map((column) => [column.key, column]));
  const reads = [];
  for (const [index, column] of chart.data.columns.entries()) {
    if (isComputed(column)) continue;
    const at = `data.table.columns[${index}]`;
    const from = byKey.get(column.key);
    const linked =
      from?.type === "lookup" ? own(linkedColumns, column.key) : undefined;
    if (!from)
      add(
        "unknown-column",
        `${at}.key`,
        `The table has no column \`${column.key}\`.`,
      );
    else if (!own(READABLE, from.type)?.includes(column.type))
      add(
        "bad-column-type",
        `${at}.type`,
        `The table column \`${column.key}\` is of type ${from.type} and cannot be read as ${column.type}.`,
      );
    else if (linked && !own(READABLE, linked.type)?.includes(column.type))
      add(
        "bad-column-type",
        `${at}.type`,
        `The table column \`${column.key}\` shows values of type ${linked.type} and cannot be read as ${column.type}.`,
      );
    // Its cells are taken out of every row: the chart would be drawn as if they were empty.
    else if (leftOut.includes(column.key))
      add(
        "column-not-readable",
        `${at}.key`,
        `The table column \`${column.key}\` is left out of the published table, because it takes its values from another table.`,
      );
    else {
      const origin =
        own(personOrigins, column.key) ??
        (FROM_ELSEWHERE.includes(from.type) ? "derived" : "none");
      reads.push({
        column,
        from,
        linked,
        at,
        // What is not known cannot be told.
        origin: ["none", "person"].includes(origin) ? origin : "derived",
        // Names taken from a closed table are missing without a mark: the rest would read as all.
        closed: hidden.includes(column.key) || closedLinks.includes(column.key),
      });
    }
  }
  if (errors.length > 0) reasons.add("chart");
  if (rows.length > CHART_LIMITS.rows)
    add(
      "capacity-exceeded",
      "data.table",
      `The chart reads more than ${count(CHART_LIMITS.rows)} rows; that is the limit. Name a view that keeps fewer rows.`,
      { limit: "rows" },
    );
  if (errors.length > 0) return refused();

  const made = rows.map(() => []);
  const unusable = reads.map(() => []);
  // The columns left out whole, and the sentence for each.
  const outs = new Map();
  const closedKeys = new Set();
  for (const [index, read] of reads.entries()) {
    const { column, from, linked, at, origin } = read;
    const { key, label } = column;
    const contents = rows.map((item) =>
      contentOf(own(item.cells, key), from, { people, linked, origin }),
    );
    // One mark is enough: what the other cells hold may be a part of what is closed.
    const closed = read.closed || contents.includes(HIDDEN);
    if (closed) closedKeys.add(key);
    if (closed)
      outs.set(
        key,
        `The values of ${label} are closed to you, so ${label} is left out of the chart.`,
      );
    else if (origin === "derived")
      outs.set(
        key,
        `${label} is worked out from people's names and is left out of the chart.`,
      );
    const workedOut = WORKED_OUT.includes(from.type);
    let misfits = 0;
    let lists = 0;
    let fits = 0;
    for (const [row, content] of contents.entries()) {
      const { value, gap, misfit, several } = readCell(
        closed ? GAP : content,
        column.type,
        workedOut,
      );
      if (misfit) misfits += 1;
      if (several) lists += 1;
      if (value !== null) fits += 1;
      if (gap) unusable[index].push(row);
      made[row].push(value ?? (column.type === "text" ? "" : null));
    }
    if (outs.has(key)) warn("column-not-readable", `${at}.key`, outs.get(key));
    else if (leavesForReaders.includes(key))
      warn(
        "column-not-readable",
        `${at}.key`,
        `Readers of the published version will not get ${label}.`,
      );
    // One odd cell is a gap; a column with nothing but them is worth a word, never the chart.
    if (misfits > 0 && fits === 0)
      warn(
        "bad-column-type",
        `${at}.type`,
        lists > 0
          ? `The table column \`${key}\` holds several values in one cell and a single ${column.type} in no row; those cells are not used.`
          : `The table column \`${key}\` holds no ${column.type} in any row; its cells are not used.`,
      );
  }

  // One sentence for a column left out whole the chart cannot do without, instead of its warning.
  const refuse = ({ column, at }, code, ending) => {
    const path = `${at}.key`;
    warnings.splice(
      warnings.findIndex((item) => item.path === path),
      1,
    );
    add(code, path, `${outs.get(column.key)} ${ending}`);
    reasons.add(closedKeys.has(column.key) ? "closed" : "chart");
  };

  // The rows left out, each with the first reason met, counted per column.
  const left = new Map();
  const leave = (row, column, reason) => {
    if (!left.has(row)) left.set(row, { column, reason });
  };
  const place = (key) => reads.findIndex((read) => read.column.key === key);
  for (const [index, { column }] of reads.entries())
    if (column.type === "date")
      for (const [row, cells] of made.entries())
        if (cells[index] === null) leave(row, column.key, "no-date");
  const x = place(chart.encoding.x);
  if (chart.form === MAP_FORM && reads[x]?.column.type === "text")
    for (const [row, cells] of made.entries())
      if (trimmed(cells[x]) === "") leave(row, chart.encoding.x, "no-name");
  const { behind: inFormulas, formulas } = formulasOf(chart);
  const acrossRows = formulas.some(readsAcrossRows);
  // A formula would count the cell as 0. A driver tree has its own rule: no total may lose a row.
  if (chart.form !== TREE_FORM && !acrossRows)
    for (const [index, { column }] of reads.entries())
      if (inFormulas.has(column.key) && !outs.has(column.key))
        for (const row of unusable[index]) leave(row, column.key, "not-usable");
  if (isTreeForm(chart.form)) {
    const { parent } = chart.tree;
    const staying = [...made.keys()].filter((row) => !left.has(row));
    const lost = new Set(unusable[place(parent)]);
    const unplaced = unplacedRows(
      staying.map((row) => made[row]),
      {
        x,
        parent: place(parent),
        lost: new Set(
          [...staying.keys()].filter((at) => lost.has(staying[at])),
        ),
        firstWins: chart.form !== TREE_FORM,
      },
    );
    for (const [at, reason] of unplaced)
      leave(
        staying[at],
        reason === "no-parent" ? parent : chart.encoding.x,
        reason,
      );
    if (chart.form === TREE_FORM) {
      const used = columnsBehind(chart, chart.encoding.y);
      const placing = [chart.encoding.x, parent, chart.tree.operator];
      const missing = reads.filter(
        ({ column }, index) =>
          outs.has(column.key) &&
          unusable[index].length > 0 &&
          (used.has(column.key) ||
            placing.includes(column.key) ||
            column.type === "date"),
      );
      // Without the numbers themselves there are no totals to judge.
      const noValues = missing.some(({ column }) => used.has(column.key));
      const wrong = [];
      if (!noValues)
        refuseWrongTotals((...args) => wrong.push(args), {
          chart,
          made,
          reads,
          unusable,
          left,
          inFormulas: new Set([...inFormulas].filter((key) => !outs.has(key))),
        });
      if (missing.length === 0) wrong.forEach((args) => add(...args));
      // One sentence for the column left out, instead of one for every row it costs.
      else if (noValues || wrong.length > 0)
        for (const read of missing)
          refuse(
            read,
            "bad-tree",
            "Without it a driver tree would show a wrong total.",
          );
    }
  }
  if (errors.length > 0) return refused();
  const needed = placingColumns(chart);
  const together = togetherColumns(chart);
  const worked = new Set(
    saysWorkedOut(chart, (key) => !outs.has(key)) ? chart.encoding.y : [],
  );
  const misdrawn = misdrawnColumns(chart);
  const staying = (row) => !left.has(row);
  // Over every row: one left out still counts in what the formulas read from other rows.
  const whole = computeRows(chart.data.columns, made).rows;
  const kept = new Map([...whole.entries()].filter(([row]) => staying(row)));
  const missingIn = (key) => unusable[place(key)] ?? [];
  for (const key of scalelessColumns(chart, kept, missingIn)) misdrawn.add(key);
  for (const [index, read] of reads.entries()) {
    const { key, type } = read.column;
    // An empty column takes nothing away; every cell of a closed one counts, also one that looks
    // empty. Without its dates a chart has no row left.
    if (unusable[index].length === 0) continue;
    if (!outs.has(key)) {
      // Without the row, what the formulas read from the other rows would be wrong too. Where the
      // row stays, the form would show a number for the cell, or has no value left to show.
      if (
        (acrossRows && inFormulas.has(key)) ||
        (misdrawn.has(key) && unusable[index].some(staying))
      )
        add(
          "bad-cell",
          `${read.at}.key`,
          `The table column \`${key}\` has a cell that cannot be used. Without it the chart would show a wrong picture.`,
        );
      continue;
    }
    if (needed.has(key) || type === "date")
      refuse(
        read,
        "column-not-readable",
        "Without it the chart cannot tell its marks apart.",
      );
    else if (
      [together, inFormulas, worked, misdrawn].some((keys) => keys.has(key))
    )
      refuse(
        read,
        "column-not-readable",
        "Without it the chart would show a wrong picture.",
      );
  }
  if (errors.length > 0) return refused();
  const last = lastRowLost(chart, made, left);
  if (last !== null)
    warn(
      "bad-cell",
      `${reads[place(last)].at}.key`,
      `The last row of the table is left out, because its cell in the table column \`${last}\` cannot be used. The latest value shown is the one before it.`,
    );
  const inOrder = [...left].sort(([a], [b]) => a - b).map(([, item]) => item);
  const gaps = [];
  for (const [index, { column }] of reads.entries()) {
    // A row left out for this cell counts here too. A column left out whole has its warning, and
    // none of its cells is a gap.
    const cells = outs.has(column.key)
      ? 0
      : unusable[index].filter((row) => {
          const gone = left.get(row);
          return (
            !gone ||
            (gone.reason === "not-usable" && gone.column === column.key)
          );
        }).length;
    if (cells > 0)
      gaps.push({ column: column.key, reason: "not-usable", count: cells });
    const reasons = new Map();
    for (const item of inOrder)
      if (item.column === column.key && item.reason !== "not-usable")
        reasons.set(item.reason, (reasons.get(item.reason) ?? 0) + 1);
    for (const [reason, count] of reasons)
      gaps.push({ column: column.key, reason, count });
  }
  return {
    rows: [...kept.keys()].map((row) => made[row]),
    worked: [...kept.values()],
    diagnostics: capped(warnings),
    gaps,
    omittedColumns: [...outs.keys()],
    state: kept.size === 0 ? "empty" : "ready",
  };
}

/**
 * A chart source with the rows of its table: `loadChart` for a chart that reads one, and the `state`
 * of `chartRowsFromTable`. What only the loaded rows show to be wrong is a `data` state. A chart
 * with its own rows is loaded as always, without a `state`.
 */
export function resolveChart(text, { maxBytes, ...source } = {}) {
  const options = maxBytes === undefined ? {} : { maxBytes };
  const read = loadChartDefinition(text, options);
  if (!read.chart?.rowsFrom) return { ...read, gaps: [], omittedColumns: [] };
  const { rows, worked, diagnostics, gaps, omittedColumns, state } =
    chartRowsFromTable({ ...source, chart: read.chart });
  if (!rows) return { chart: null, diagnostics, gaps, omittedColumns, state };
  const loaded = loadWorkedChart(text, { ...options, rows, worked });
  const isError = (item) => item.severity === "error";
  return {
    ...loaded,
    diagnostics: capped([
      ...loaded.diagnostics.filter(isError),
      ...diagnostics,
      ...loaded.diagnostics.filter((item) => !isError(item)),
    ]),
    gaps,
    omittedColumns,
    state: loaded.chart || state === "empty" ? state : "data",
  };
}

// ── An inline chart as a table ─────────────────────────────────────────────

/** Whether a date cell is a day a table's date column holds: whole, real, from the year 1. */
function isWholeDay(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    year >= 1 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** `text` in at most `length` UTF-16 units, never ending in half a character. */
const cut = (text, length) =>
  text.slice(0, length).replace(/[\uD800-\uDBFF]$/, "");

/** Labels as a table takes them: no two alike without regard to case, each within the limit. */
function tableLabels(labels) {
  const same = (label) => label.toLowerCase();
  const wanted = labels.map((label) => cut(label, TABLE_LIMITS.label));
  const taken = new Set(wanted.map(same));
  const seen = new Set();
  return wanted.map((label) => {
    let out = label;
    for (let n = 2; seen.has(same(out)); n += 1) {
      const suffix = ` ${n}`;
      const next = cut(label, TABLE_LIMITS.label - suffix.length) + suffix;
      if (!taken.has(same(next))) out = next;
    }
    seen.add(same(out));
    taken.add(same(out));
    return out;
  });
}

const UTF8 = new TextEncoder();

/** The most bytes the row store counts for a row: its JSON with a space after `:` and `,`, and
 * every number written out in digits. */
function rowBytes(cells) {
  let bytes = UTF8.encode(JSON.stringify(cells)).length;
  for (const value of Object.values(cells)) {
    bytes += 2;
    const exponent =
      typeof value === "number" ? /e[+-](\d+)$/.exec(String(value)) : null;
    if (exponent) bytes += Number(exponent[1]);
  }
  return bytes;
}

/**
 * A chart with its own rows as a chart that reads the table `ref`, the definition of that table
 * and its rows (`{ <column key>: <value> }`, an empty cell left out), in the chart's order.
 * Reading those rows back gives the same chart. When that is not possible everything is null and
 * `diagnostics` say why.
 */
export function tableFormOf(
  chart,
  { ref, view = null, title, one = "row", viewName = "All rows" },
) {
  if (chart.rowsFrom || !Array.isArray(chart.data.rows))
    throw new TypeError("Only a chart with its own rows has a table form.");
  const diagnostics = [];
  const refuse = (path, message) =>
    diagnostics.push(problem("table-not-possible", path, message));
  if (typeof ref !== "string" || !TABLE_REF_PATTERN.test(ref))
    diagnostics.push(
      problem(
        "bad-id",
        "data.table.ref",
        "`ref` names one table as `ws/<table id>`.",
      ),
    );
  const { note, tell } = perReason((code, path, message) =>
    diagnostics.push(problem(code, path, message)),
  );
  // One reason for each column, with how many more rows have it.
  const refuseRow = (reason, path, message) =>
    note(reason, "table-not-possible", path, (more) =>
      more === 0
        ? message
        : `${message} The same is true of ${count(more)} more ${more === 1 ? "row" : "rows"}.`,
    );
  const stored = chart.data.columns.filter((column) => !isComputed(column));
  const cells = storedRows(chart.data.columns, chart.data.rows);
  if (stored.length === 0)
    refuse(
      "data.columns",
      "Every column of this chart is worked out, so there is nothing a table could hold.",
    );
  // A map that reads a table leaves such a row out, which would change the values worked out.
  const place = stored.findIndex((column) => column.key === chart.encoding.x);
  if (chart.form === MAP_FORM && stored[place]?.type === "text")
    for (const [at, row] of cells.entries())
      if (row[place].trim() === "")
        refuseRow(
          "no place",
          `data.rows[${at}][${place}]`,
          "This row names no place, and a map that reads a table leaves such a row out. Name the place or remove the row.",
        );

  const labels = tableLabels(stored.map((column) => column.label));
  const columns = stored.map((column, index) => ({
    key: column.key,
    label: labels[index],
    type:
      column.type === "date" && !cells.every((row) => isWholeDay(row[index]))
        ? "text"
        : column.type,
    ...(column.unit && column.unit.length <= TABLE_LIMITS.unit
      ? { unit: column.unit }
      : {}),
  }));
  const rows = cells.map((row, at) => {
    const out = {};
    for (const [index, value] of row.entries()) {
      if (isEmpty(value)) continue;
      const path = `data.rows[${at}][${index}]`;
      if (Object.is(value, -0))
        refuseRow(`-0 ${index}`, path, "A table would store this -0 as 0.");
      else if (
        typeof value === "string" &&
        (value.includes("\u0000") || /\p{Surrogate}/u.test(value))
      )
        refuseRow(
          `character ${index}`,
          path,
          "This text holds a character a table cannot store.",
        );
      out[stored[index].key] = value;
    }
    const bytes = rowBytes(out);
    if (bytes > TABLE_LIMITS.rowBytes)
      refuseRow(
        "bytes",
        `data.rows[${at}]`,
        `This row takes ${count(bytes)} bytes in a table; the limit is ${count(TABLE_LIMITS.rowBytes)}.`,
      );
    return out;
  });
  tell();
  const table = {
    table: 1,
    title: title ?? chart.title,
    one,
    columns,
    views: [{ id: "all", name: viewName, kind: "grid" }],
  };
  // Whatever else the table format refuses is a reason too, never a table that cannot be saved.
  if (stored.length > 0)
    for (const { path, message } of validateTable(table))
      refuse("data", `The table would be refused at \`${path}\`: ${message}`);
  if (diagnostics.length > 0)
    return {
      chart: null,
      table: null,
      rows: null,
      diagnostics: capped(diagnostics),
    };
  return {
    chart: { ...chart, rowsFrom: { ref, view } },
    table,
    rows,
    diagnostics,
  };
}
