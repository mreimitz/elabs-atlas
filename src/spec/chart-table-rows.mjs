/**
 * DG-593: a chart that reads its rows from a table asset (`data.table` of the chart format): the
 * rows of a table as chart rows, and an inline chart as a table with a chart that reads it. Pure:
 * no storage, no network, and no rights. What a person may not see has to be absent from what is
 * handed in. The contract: docs/chart-format.md, "A chart that reads a table". The module of the
 * form `table` is another one, chart-table.mjs.
 *
 * - `chartRowsFromTable({ chart, table, rows, people?, linkedColumns?, closedLinks?, leftOut? })`
 *   `{ rows, diagnostics, gaps }`
 * - `resolveChart(text, { table, rows, people?, linkedColumns?, closedLinks?, leftOut? })`
 *   `{ chart, diagnostics, gaps }`
 * - `tableFormOf(chart, { ref, view?, title?, one?, viewName? })`
 *   `{ chart, table, rows, diagnostics }`
 */
import { formulaReads, isComputed, storedRows } from "./chart-formula.mjs";
import { MAP_FORM } from "./chart-map.mjs";
import { CHART_LIMITS, TABLE_REF_PATTERN } from "./chart-schema.mjs";
import { dateText, loadChart, loadChartDefinition } from "./chart-source.mjs";
import { TREE_FORM, isTreeForm } from "./chart-tree.mjs";
import { TABLE_LIMITS } from "./table-schema.mjs";
import { validateTable } from "./table-source.mjs";

/** An ID, also in the middle of a text: `{owner} & " team"` gives one. */
const IDS = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;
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

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isEmpty = (value) =>
  value === undefined || value === null || value === "";
const own = (record, key) =>
  isRecord(record) && Object.hasOwn(record, key) ? record[key] : undefined;
const count = (n) => n.toLocaleString("en-US");

const problem = (code, path, message, extra) => ({
  code,
  severity: "error",
  path,
  message,
  ...extra,
});

// ── A table's rows as chart rows ───────────────────────────────────────────

const EMPTY = Object.freeze({ is: "empty" });
const GAP = Object.freeze({ is: "gap" });
const HIDDEN = Object.freeze({ is: "hidden" });

/** What a cell holds: `{ values }` (plain values), or EMPTY, GAP or HIDDEN. */
function contentOf(cell, column, { people, linked }) {
  if (isEmpty(cell)) return EMPTY;
  if (isRecord(cell)) return cell.error === HIDDEN_SOURCE ? HIDDEN : GAP;
  const entries = (Array.isArray(cell) ? cell : [cell]).filter(
    (entry) => !isEmpty(entry),
  );
  if (entries.length === 0) return EMPTY;
  const kind = column.type === "lookup" ? linked?.type : column.type;
  // Worked out by a formula, or by a lookup nobody described: a value may be a person's ID.
  const mayBePerson =
    ["formula", "rollup"].includes(kind) ||
    (column.type === "lookup" && !linked);
  // Every ID in the text becomes its name. One without a name is never written out, nor is the rest.
  const named = (value) => {
    if (typeof value !== "string") return value;
    let nameless = false;
    const text = value.replace(IDS, (id) => {
      const name = own(people, id) ?? own(people, id.toLowerCase());
      if (isEmpty(name)) nameless = true;
      return name;
    });
    return nameless ? null : text;
  };
  const values = entries.map((entry) => {
    // A link as answered. Its stored form (`t`) may hold a name this reader may not see: a gap.
    if (isRecord(entry))
      return typeof entry.text === "string" ? named(entry.text) : null;
    if (kind === "person") return own(people, entry);
    return mayBePerson ? named(entry) : entry;
  });
  const usable = values.filter((value) => !isEmpty(value));
  // One name of several missing would read as a complete list: the whole cell is the gap.
  return usable.length < values.length ? GAP : { values: usable };
}

const asText = (value) =>
  typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);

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

/** The table columns the periods of a chart use, directly or through its computed columns. */
function columnsBehind(chart) {
  const byKey = new Map(chart.data.columns.map((item) => [item.key, item]));
  const behind = new Set();
  const seen = new Set();
  for (const next = [...chart.encoding.y]; next.length > 0;) {
    const key = next.pop();
    if (seen.has(key)) continue;
    seen.add(key);
    const column = byKey.get(key);
    if (isComputed(column))
      next.push(...formulaReads(column.formula).map((read) => read.key));
    else behind.add(key);
  }
  return behind;
}

/**
 * What a driver tree is refused for (`bad-tree`). It adds its rows up, so no total may leave out, or
 * move, a number the rows still hold. Every row is judged; `left` are those left out, and why.
 * An item under a name no row has is the exception and stays left out: whoever deletes an item takes
 * what is below it along, and the chart has to survive that. Only where an item's name cannot be read
 * may that item be the one missing.
 */
function refuseWrongTotals(add, { chart, made, reads, unusable, left }) {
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
  const used = [...columnsBehind(chart)].map(cellsOf);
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
    add(
      "bad-tree",
      reads[place(key)].at,
      `The table column \`${key}\` gives no usable ${undated ? "date" : "parent"} for “${name(row)}”. Left out with what is below it, the tree would show a wrong total: correct the cell.`,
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
  for (const [at, row] of kept.entries()) {
    const path = `data.rows[${at}]`;
    times.set(name(row), (times.get(name(row)) ?? 0) + 1);
    const only = stays.get(name(row)) === 1;
    if (
      only
        ? carried.get(name(row)) > 1 && named.has(name(row))
        : times.get(name(row)) === 2
    )
      add(
        "bad-tree",
        path,
        `The item “${name(row)}” is named twice in the table column \`${itemKey}\`, so nobody can say which of the two an item below belongs to. Give every item its own name.`,
      );
    if (signs.has(row))
      add(
        "bad-tree",
        path,
        `The operator of “${name(row)}” cannot be read from the table column \`${operator}\`; it has to give +, −, × or ÷ (or -, *, /), or nothing.`,
      );
    if (!withItems.has(name(row))) continue;
    for (const { key, gaps } of values)
      if (gaps.has(row))
        add(
          "bad-tree",
          path,
          `The value of “${name(row)}” cannot be read from the table column \`${key}\`. It has items below it, and what they make may be another number: correct the cell, or empty it to have it worked out from them.`,
        );
  }
}

/**
 * The rows of a table as the rows of the chart that names it: one cell per chart column without a
 * formula, in column order. `chart` is loaded (`loadChartDefinition`), `rows` are the table's as
 * the rows API answers them (`{ cells }`), already kept and ordered by the view: nothing is
 * filtered or sorted here. `rows` of the answer is null when a diagnostic is an error: the types say
 * no, or nothing true can be drawn. Values alone are a warning at most, except in a driver tree: it is
 * refused when a total would leave out, or move, a number its rows still hold. `gaps` counts, per
 * column and reason, the cells left empty (`not-usable`) and the rows left out (every other reason;
 * a row counts once).
 */
export function chartRowsFromTable({
  chart,
  table,
  rows,
  people = {},
  linkedColumns = {},
  closedLinks = [],
  leftOut = [],
}) {
  if (!chart?.rowsFrom)
    throw new TypeError("This chart does not read a table.");
  const errors = [];
  const warnings = [];
  const add = (...args) => errors.push(problem(...args));
  const answer = (made, gaps = []) => ({
    rows: errors.length > 0 ? null : made,
    diagnostics: [...errors, ...warnings],
    gaps,
  });
  const refuseClosed = (key, at) =>
    add(
      "column-not-readable",
      `${at}.key`,
      `The table column \`${key}\` takes its values from a table that cannot be opened here.`,
    );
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
    // The names taken from the closed table are missing without a mark: the rest reads as all.
    else if (closedLinks.includes(column.key)) refuseClosed(column.key, at);
    // Its cells are taken out of every row: the chart would be drawn as if they were empty.
    else if (leftOut.includes(column.key))
      add(
        "column-not-readable",
        `${at}.key`,
        `The table column \`${column.key}\` is left out of the published table, because it takes its values from another table.`,
      );
    else reads.push({ column, from, linked, at });
  }
  if (rows.length > CHART_LIMITS.rows)
    add(
      "capacity-exceeded",
      "data.table",
      `The chart reads more than ${count(CHART_LIMITS.rows)} rows; that is the limit. Name a view that keeps fewer rows.`,
      { limit: "rows" },
    );
  if (errors.length > 0) return answer(null);

  const made = rows.map(() => []);
  const unusable = reads.map(() => []);
  for (const [index, { column, from, linked, at }] of reads.entries()) {
    const context = { people, linked };
    const workedOut = WORKED_OUT.includes(from.type);
    let misfits = 0;
    let lists = 0;
    let fits = 0;
    for (const [row, item] of rows.entries()) {
      const content = contentOf(own(item.cells, column.key), from, context);
      if (content === HIDDEN) {
        refuseClosed(column.key, at);
        break;
      }
      const { value, gap, misfit, several } = readCell(
        content,
        column.type,
        workedOut,
      );
      if (misfit) misfits += 1;
      if (several) lists += 1;
      if (value !== null) fits += 1;
      if (gap) unusable[index].push(row);
      made[row].push(value ?? (column.type === "text" ? "" : null));
    }
    // One odd cell is a gap; a column with nothing but them is worth a word, never the chart.
    if (misfits > 0 && fits === 0)
      warnings.push(
        problem(
          "bad-column-type",
          `${at}.type`,
          lists > 0
            ? `The table column \`${column.key}\` holds several values in one cell and a single ${column.type} in no row; those cells are not used.`
            : `The table column \`${column.key}\` holds no ${column.type} in any row; its cells are not used.`,
          { severity: "warning" },
        ),
      );
  }
  if (errors.length > 0) return answer(null);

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
    if (chart.form === TREE_FORM)
      refuseWrongTotals(add, { chart, made, reads, unusable, left });
  }
  if (errors.length > 0) return answer(null);
  const inOrder = [...left].sort(([a], [b]) => a - b).map(([, item]) => item);
  const gaps = [];
  for (const [index, { column }] of reads.entries()) {
    const cells = unusable[index].filter((row) => !left.has(row)).length;
    if (cells > 0)
      gaps.push({ column: column.key, reason: "not-usable", count: cells });
    const reasons = new Map();
    for (const item of inOrder)
      if (item.column === column.key)
        reasons.set(item.reason, (reasons.get(item.reason) ?? 0) + 1);
    for (const [reason, count] of reasons)
      gaps.push({ column: column.key, reason, count });
  }
  return answer(
    made.filter((_, row) => !left.has(row)),
    gaps,
  );
}

/**
 * A chart source with the rows of its table: `loadChart` for a chart that reads one. A chart with
 * its own rows is loaded as always.
 */
export function resolveChart(text, { maxBytes, ...source } = {}) {
  const options = maxBytes === undefined ? {} : { maxBytes };
  const read = loadChartDefinition(text, options);
  if (!read.chart?.rowsFrom) return { ...read, gaps: [] };
  const { rows, diagnostics, gaps } = chartRowsFromTable({
    ...source,
    chart: read.chart,
  });
  if (!rows) return { chart: null, diagnostics, gaps };
  const loaded = loadChart(text, { ...options, rows });
  const isError = (item) => item.severity === "error";
  return {
    ...loaded,
    diagnostics: [
      ...loaded.diagnostics.filter(isError),
      ...diagnostics,
      ...loaded.diagnostics.filter((item) => !isError(item)),
    ],
    gaps,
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
        refuse(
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
        refuse(path, "A table would store this -0 as 0.");
      else if (
        typeof value === "string" &&
        (value.includes("\u0000") || /\p{Surrogate}/u.test(value))
      )
        refuse(path, "This text holds a character a table cannot store.");
      out[stored[index].key] = value;
    }
    const bytes = rowBytes(out);
    if (bytes > TABLE_LIMITS.rowBytes)
      refuse(
        `data.rows[${at}]`,
        `This row takes ${count(bytes)} bytes in a table; the limit is ${count(TABLE_LIMITS.rowBytes)}.`,
      );
    return out;
  });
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
    return { chart: null, table: null, rows: null, diagnostics };
  return {
    chart: { ...chart, rowsFrom: { ref, view } },
    table,
    rows,
    diagnostics,
  };
}
