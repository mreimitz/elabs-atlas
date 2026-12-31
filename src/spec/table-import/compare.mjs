/**
 * DG-592: the tables of a translated workbook worked out from the file's typed values, and every
 * calculated cell held against the number Excel saved. Formulas run in the table engine; names,
 * shown and added-up columns follow server/managed/table-links.mjs (each repeated rule names its
 * source; scripts/tests/table-import-compare.test.mjs holds them against the real ones). The
 * comparison hides nothing: an error against an empty cell is a difference. Each difference goes
 * back to its first cause, so one misspelt name is one cause with all the cells it moved. A cell
 * that cannot be worked out is a result like any other and stops nothing. Pure.
 */
import {
  tableFormulaKinds,
  cellValue,
  evaluateTableFormulas,
  ALLROWS_ROWS_MAX,
  formulaReads,
} from "../table-formula.mjs";
import {
  dateToSerial,
  isFormulaError,
  parse,
  serialToIso,
  todaySerial,
} from "../formula/index.mjs";
import { compileFormula, renderFormula } from "../xlsx/formula-text.mjs";
import { cellName } from "../xlsx/ranges.mjs";
import { openWorkbook } from "../xlsx/read-workbook.mjs";
import { importValue, isBlank } from "./columns.mjs";
import { readsOf, ruleOf } from "./formulas.mjs";

export const COMPARE_LIMITS = Object.freeze({
  /** Cells held in memory for one comparison. */
  cells: 2_000_000,
  /** Causes listed, and cells listed for one cause; the counts are always whole. */
  causes: 200,
  places: 100,
  /**
   * Rows worked out again, in all, to find the one cell whose spelling accounts for a difference.
   * One go for each formula with every name as typed comes on top.
   */
  tries: 1_000_000,
});
/** Numbers are equal when they differ by no more than this part of the larger, or of 1. */
export const TOLERANCE = 1e-9;

const BATCH = 1000;
const CAUSES_HELD = 10_000;
/** Cells with another spelling tried one by one for one difference, and named for it. */
const SPELLINGS_MAX = 8;
/** What one more working-out costs at least, in rows. */
const TRY_COST_MIN = 200;
const TEXT_MAX = 500;
/** `NOT_NUMBERS` in server/managed/table-links.mjs. */
const NOT_NUMBERS = Object.freeze({
  error: "#VALUE!",
  message: "These values cannot be added up",
});
/** `NAME_TYPES` in server/managed/table-links.mjs. */
const NAME_TYPES = new Set(["text", "choice", "number", "date"]);
/** `textKey` in server/managed/table-links.mjs: the name a cell asks for. */
const textKey = (text) => text.trim().toLowerCase();
/**
 * `lower(btrim(name))` of `rowsByName` in server/managed/table-rows.mjs: the name a row answers to.
 * Only ordinary spaces go, so a row named with a no-break space at its end is never found.
 */
const rowKey = (name) => {
  let from = 0;
  let to = name.length;
  while (name[from] === " ") from += 1;
  while (to > from && name[to - 1] === " ") to -= 1;
  return name.slice(from, to).toLowerCase();
};
/** `nameText` there: a cell that does not fit its column reads as it was typed. */
const nameText = (stored) => {
  if (stored === undefined || stored === null) return "";
  return String(typeof stored === "object" ? (stored.v ?? "") : stored);
};

const EMPTY = -1;
const MISSING = -2;
const TWICE = -3;

/** What the file holds where a calculated cell stands. */
const NOTHING = 0;
const RULE = 1;
const OTHER = 2;
const TYPED = 3;
/** The outcome of one cell. */
const SAME = 1;
const DIFFERENT = 2;
const UNSAVED = 3;
const CHANGING = 4;

const short = (value) => {
  const text = String(value);
  return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text;
};

/** Two numbers within the tolerance; a difference below a billionth is none either. */
export const closeEnough = (a, b) =>
  Math.abs(a - b) <= TOLERANCE * Math.max(Math.abs(a), Math.abs(b), 1);

/** A saved cell as `{ value, day }`; `value` is null, a number, a text, a yes or no, an error. */
function savedValue(cell, column) {
  if (!cell || cell.type === "empty") return { value: null };
  if (cell.type === "error")
    return { value: { error: String(cell.value ?? cell.shown) } };
  if (cell.type === "date" && typeof cell.value === "string")
    return { value: dateToSerial(cell.value.slice(0, 10)), day: true };
  if (cell.type === "number")
    return {
      value: Number((cell.value * (column.scale ?? 1)).toPrecision(15)),
    };
  if (cell.type === "text" && cell.value === "") return { value: null };
  return { value: cell.value ?? null };
}

function equal(saved, day, atlas, shownFrom) {
  if (saved === null || atlas === null) return saved === atlas;
  if (isFormulaError(saved) || isFormulaError(atlas))
    return (
      isFormulaError(saved) &&
      isFormulaError(atlas) &&
      saved.error === atlas.error
    );
  if (typeof saved === "number" && typeof atlas === "number")
    return day
      ? Math.floor(saved) === Math.floor(atlas)
      : closeEnough(saved, atlas);
  // A column of words holds its numbers as words, and the shown value is that same cell.
  if (shownFrom && typeof saved === "number" && typeof atlas === "string")
    return String(saved) === atlas;
  return saved === atlas;
}

/** One typed cell as the table keeps it: a value that does not fit is kept as typed. */
function storedCell(cell, column, isLink) {
  const { value, fits } = importValue(cell, column);
  if (value === null || value === "") return undefined;
  if (isLink) return String(value);
  return fits ? value : { v: value, bad: true };
}

/** The tables and which of their columns are worked out, in an order that can be followed. */
function layout(plan, translation, max) {
  const planned = new Map(plan.tables.map((table) => [table.key, table]));
  const tables = new Map();
  const nodes = new Map();
  for (const { key, definition } of translation.tables) {
    const own = planned.get(key);
    const facts = new Map(own.columns.map((column) => [column.key, column]));
    const name = definition.columns.find((c) => NAME_TYPES.has(c.type)) ?? null;
    tables.set(key, {
      key,
      definition,
      plan: own,
      facts,
      name,
      needed: new Set(),
      rows: [],
      at: [],
      byKey: new Map(definition.columns.map((c) => [c.key, c])),
    });
    for (const column of definition.columns)
      nodes.set(`${key}.${column.key}`, {
        id: `${key}.${column.key}`,
        table: tables.get(key),
        column,
        facts: facts.get(column.key) ?? null,
        worked: ["formula", "lookup", "rollup"].includes(column.type),
        reads: [],
      });
  }
  for (const node of nodes.values()) {
    node.reads = readsOf(node.table.key, node.table.definition, node.column);
    // A connection is found by the names of the table it goes to.
    if (node.column.type === "link") {
      const to = tables.get(node.column.table.replace(/^ws\//, ""));
      node.to = to;
      if (to?.name) node.reads = [`${to.key}.${to.name.key}`];
    }
    node.reads = node.reads.filter((id) => nodes.has(id));
  }
  /** Everything a column needs, itself included. */
  const closure = (id) => {
    const found = new Set([id]);
    for (const at of found) for (const to of nodes.get(at).reads) found.add(to);
    return found;
  };
  const chosen = new Set();
  const left = [];
  let cells = 0;
  const cost = (id) => nodes.get(id).table.plan.rows.count;
  for (const node of nodes.values()) {
    // A column that came from an added-up block has no saved values here (`notCompared`).
    if (!node.worked || !node.facts) continue;
    const needs = [...closure(node.id)].filter((id) => !chosen.has(id));
    const more = needs.reduce((sum, id) => sum + cost(id), 0);
    if (cells + more > max) {
      left.push({
        table: node.table.key,
        column: node.column.key,
        label: node.column.label,
        cells: cost(node.id),
        words: `${node.column.label} was not compared, because the file is too large to compare at once.`,
      });
      continue;
    }
    cells += more;
    needs.forEach((id) => chosen.add(id));
    node.compared = true;
  }
  const order = [];
  const seen = new Set();
  for (const id of chosen) {
    const open = [id];
    while (open.length) {
      const at = open.at(-1);
      const next = seen.has(at)
        ? undefined
        : nodes.get(at).reads.find((to) => !seen.has(to) && !open.includes(to));
      if (next) open.push(next);
      else {
        open.pop();
        if (!seen.has(at)) order.push(nodes.get(at));
        seen.add(at);
      }
    }
  }
  for (const node of order) {
    node.table.needed.add(node.column.key);
    if (node.worked) {
      node.saved = [];
      node.days = new Set();
      node.held = [];
      node.others = new Map();
      node.unsaved = new Set();
      if (node.facts?.formula) {
        const { text, row } = ruleOf(node.facts.formula);
        node.rule = { parts: compileFormula(text), row };
      }
    }
  }
  return { tables, nodes, order, left };
}

/** Added-up blocks and totals rows: Atlas works them out, their saved values are not compared. */
function notCompared({ entries }, tables) {
  const out = [];
  for (const entry of entries) {
    const into = entry.ok && entry.into && tables.get(entry.into.table);
    const label = into && into.byKey.get(entry.into.column)?.label;
    if (!label || !["summary", "total"].includes(entry.kind)) continue;
    const at = `${entry.sheet} ${entry.ref}`;
    const { cells = [], more = "no" } = entry.odd ?? {};
    const others = cells.length - 1;
    const maybe = more === "maybe";
    const odd = cells.length
      ? ` ${entry.sheet} ${cells[0]}${others ? ` and ${more === "yes" ? "at least " : ""}${moreCells(others)}` : ""} there ${others ? "do" : "does"} not follow its formula${maybe ? "; there may be more" : ""}.`
      : maybe
        ? " Some cells there may not follow its formula."
        : "";
    out.push({
      ...entry.into,
      label,
      cells: cells.map((ref) => `${entry.sheet}!${ref}`),
      words:
        entry.kind === "total"
          ? `${entry.words} (${at}) was not compared.`
          : `${label} (from ${at}) was not compared: Atlas works it out in ${into.definition.title}.${odd}`,
    });
  }
  return out;
}

/**
 * Columns whose result on the server depends on which rows are read together, because it reads no
 * more than ALLROWS_ROWS_MAX rows at once: `rolledUp` counts the connected rows of a whole page
 * before the further condition, `formulaCells` the rows of the table (both in
 * server/managed/table-links.mjs). What reads such a column is as open as the column itself. A sum
 * over a plain column has no such limit: the database adds it up (`viaOf` there). A shown column is
 * not plain for `viaOf`, also when what it shows is, so a sum over it has the limit.
 */
function openEnded(order, max) {
  const most = max.toLocaleString("en-US");
  for (const node of order) {
    const { label, type } = node.column;
    const source = node.inputs.find((input) => input.open);
    if (type === "rollup" && node.source?.worked) {
      let linked = 0;
      for (const to of node.link.links) if (to >= 0) linked += 1;
      if (linked > max)
        node.open = `${label} was not compared: it adds up more than ${most} rows, and Atlas may show an error instead.`;
    } else if (node.wholeTable && node.table.rows.length > max)
      node.open = `${label} was not compared: it reads all rows of a table with more than ${most}, and Atlas may show an error instead.`;
    if (source)
      node.open ??= `${label} was not compared, because it reads ${source.column.label}, which was not compared.`;
  }
}

/** Reads each sheet once, keeping the needed columns of the tables on it. */
async function readRows(book, tables) {
  const sheets = new Map();
  for (const table of tables.values()) {
    if (!table.needed.size || table.plan.rows.first === null) continue;
    const { sheetIndex } = table.plan;
    if (!sheets.has(sheetIndex)) sheets.set(sheetIndex, []);
    sheets.get(sheetIndex).push(table);
    table.byIndex = new Map(table.plan.columns.map((c) => [c.column, c]));
  }
  for (const [index, here] of sheets) {
    const read = await book.readSheet(index, {
      batchRows: BATCH,
      onRows(rows) {
        for (const row of rows)
          for (const table of here) {
            const { first, last } = table.plan.rows;
            if (row.row >= first && row.row <= last) addRow(table, row);
          }
      },
    });
    if (read.error) return read.error;
  }
  return null;
}

function addRow(table, row) {
  const cells = [];
  let filled = false;
  for (const cell of row.cells) {
    const facts = table.byIndex.get(cell.column);
    if (!facts) continue;
    if (!isBlank(cell)) filled = true;
    if (table.needed.has(facts.key)) cells.push([facts, cell]);
  }
  // An empty row is no row of the table.
  if (!filled) return;
  const at = table.rows.length;
  const values = {};
  for (const [facts, cell] of cells) {
    const node = table.nodes.get(facts.key);
    if (!node.worked) {
      const stored = storedCell(cell, facts, node.column.type === "link");
      if (stored !== undefined) values[facts.key] = stored;
      continue;
    }
    const { value, day } = savedValue(cell, facts);
    if (value !== null) node.saved[at] = value;
    if (day) node.days.add(at);
    if (cell.formula) {
      const follows =
        renderFormula(node.rule.parts, cell.row - node.rule.row, 0) ===
        cell.formula.text;
      node.held[at] = follows ? RULE : OTHER;
      if (!follows && node.others.size < BATCH)
        node.others.set(at, {
          formula: `=${short(cell.formula.text)}`,
          otherFile: Boolean(
            cell.formula.externals?.length ?? cell.formula.externals,
          ),
        });
      if (cell.type === "empty") node.unsaved.add(at);
    } else if (!isBlank(cell)) node.held[at] = TYPED;
  }
  table.rows.push({ cells: values });
  table.at.push(row.row);
}

/** The largest or smallest of a column: of dates too, as `describe` in server/managed/table-links.mjs. */
const isEnd = ({ agg }) => agg === "largest" || agg === "smallest";

/** Works out every needed column; `node.values` holds one value a row as a formula reads it. */
function workOut(order, today) {
  const done = new Set();
  const kinds = new Map();
  /** What a shown or added-up column holds, for the formulas that read it. */
  const kindOf = (node) => {
    if (kinds.has(node.id)) return kinds.get(node.id);
    const { type } = node.column;
    let kind =
      { check: "boolean", number: "number", date: "date" }[type] ?? "text";
    if (type === "rollup")
      kind =
        isEnd(node.column) && kindOf(node.source) === "date"
          ? "date"
          : "number";
    if (type === "lookup") kind = kindOf(node.source);
    if (type === "formula")
      kind =
        tableFormulaKinds(node.table.definition.columns, {
          lookupKind: kindIn(node.table),
        })[node.column.key] ?? "text";
    kinds.set(node.id, kind);
    return kind;
  };
  /** As `lookupKindIn` in server/managed/table-links.mjs. */
  const kindIn = (table) => (column) => {
    const node = table.nodes.get(column.key);
    return node.source ? kindOf(node) : undefined;
  };
  const fill = (node, make) => {
    node.values = node.table.rows.map((_, at) => make(at) ?? null);
    done.add(node.id);
  };
  /** The formula columns `nodes` of one table, a list of values for each. */
  const evaluate = (table, nodes, inputs) => {
    const out = evaluateTableFormulas({
      columns: table.definition.columns,
      rows: table.rows,
      inputs,
      only: nodes.map((node) => node.column.key),
      today,
      lookupKind: kindIn(table),
    });
    return nodes.map((node) => {
      const date = kindOf(node) === "date";
      return out.map((row) => {
        const value = row[node.column.key] ?? null;
        return date && typeof value === "string" ? dateToSerial(value) : value;
      });
    });
  };
  const inputsOf = (table) => {
    const inputs = {};
    for (const node of table.nodes.values())
      if (node.values && node.column.type !== "formula")
        inputs[node.column.key] = node.values;
    return inputs;
  };
  /** A formula's values if the connected cells `picks(via, row)` showed what is typed, as in Excel. */
  const asTyped = (node, picks) => {
    const { table } = node;
    const inputs = inputsOf(table);
    for (const via of table.nodes.values()) {
      const { column, values } = via;
      if (column.type === "link" && values)
        inputs[column.key] = table.rows.map((row, at) =>
          picks(via, at) ? nameText(row.cells[column.key]) || null : values[at],
        );
    }
    return evaluate(table, [node], inputs)[0];
  };
  const formulas = (first) => {
    const { table } = first;
    // Every formula of the table that can be worked out now, in one go.
    const batch = new Set(
      order.filter(
        (node) =>
          node.table === table &&
          node.column.type === "formula" &&
          !done.has(node.id),
      ),
    );
    for (let size = -1; size !== batch.size;) {
      size = batch.size;
      const ids = new Set([...batch].map((node) => node.id));
      for (const node of batch)
        if (!node.reads.every((id) => done.has(id) || ids.has(id)))
          batch.delete(node);
    }
    const now = [...batch];
    const made = evaluate(table, now, inputsOf(table));
    now.forEach((node, i) => fill(node, (at) => made[i][at]));
  };
  for (const node of order) {
    if (done.has(node.id)) continue;
    const { column, table } = node;
    if (column.type === "link") link(node, fill);
    else if (column.type === "lookup") {
      // A connected row's value; nothing when the name found no row.
      fill(node, (at) => {
        const to = node.via.links[at];
        return to >= 0 ? node.source.values[to] : null;
      });
    } else if (column.type === "rollup") addUp(node, fill, kindOf);
    else if (column.type === "formula") formulas(node);
    else
      fill(node, (at) => cellValue(column, table.rows[at].cells[column.key]));
  }
  return { kindOf, asTyped };
}

/**
 * The row each name goes to. As `resolve` in server/managed/table-links.mjs: small and capital
 * letters and ordinary spaces at the ends do not count, and a name two rows have finds neither.
 * A connection shows the name of its row (`linkCells` there), or its own text when it found none.
 */
function link(node, fill) {
  const { to, table, column } = node;
  if (to.name && !to.names) {
    to.names = new Map();
    // Rows whose name looks right and is never found, by that name.
    to.hidden = new Map();
    to.rows.forEach((row, at) => {
      const name = nameText(row.cells[to.name.key]);
      const key = rowKey(name);
      if (key) to.names.set(key, to.names.has(key) ? TWICE : at);
      const asked = textKey(name);
      if (asked && asked !== key && !to.hidden.has(asked))
        to.hidden.set(asked, at);
    });
  }
  node.links = Int32Array.from(table.rows, (row) => {
    const key = textKey(nameText(row.cells[column.key]));
    return key ? (to.names?.get(key) ?? MISSING) : EMPTY;
  });
  fill(node, (at) => {
    const row = node.links[at];
    return (
      nameText(
        row >= 0
          ? to.rows[row].cells[to.name.key]
          : table.rows[at].cells[column.key],
      ) || null
    );
  });
}

/**
 * As `rolledUp` in server/managed/table-links.mjs: empty values are passed over, the first error
 * is the answer, a sum over no number is empty and a count over no row is 0. A column of words or a
 * connection cannot be added up at all, and of dates only the largest and smallest are worked out
 * (`describe` there).
 */
function addUp(node, fill, kindOf) {
  const { agg } = node.column;
  const kind = agg === "count" ? "number" : kindOf(node.source);
  if (kind !== "number" && !(kind === "date" && isEnd(node.column)))
    return fill(node, () => NOT_NUMBERS);
  const { links } = node.link;
  const n = node.table.rows.length;
  const sums = new Float64Array(n);
  const numbers = new Int32Array(n);
  const rows = new Int32Array(n);
  const failed = new Map();
  for (let at = 0; at < links.length; at += 1) {
    const to = links[at];
    if (to < 0 || !takes(node, at)) continue;
    const value = node.source ? node.source.values[at] : true;
    if (value !== null) rows[to] += 1;
    if (agg === "count") continue;
    if (isFormulaError(value)) {
      if (!failed.has(to)) failed.set(to, value);
    } else if (typeof value === "number") {
      if (isEnd(node.column))
        sums[to] = numbers[to]
          ? Math[agg === "largest" ? "max" : "min"](sums[to], value)
          : value;
      else sums[to] += value;
      numbers[to] += 1;
    }
  }
  fill(node, (at) => {
    if (agg === "count") return rows[at];
    if (failed.has(at)) return failed.get(at);
    if (!numbers[at]) return null;
    return agg === "average" ? sums[at] / numbers[at] : sums[at];
  });
}

/** A row the further condition takes: exactly the chosen word, in a cell that fits. */
function takes(node, at) {
  const { where } = node.column;
  if (!where) return true;
  return node.link.table.rows[at].cells[where.key] === where.value;
}

/** Follows a difference back to where it starts; null when nothing accounts for it. */
function causes(asTyped, tries) {
  let left = tries;
  const titleOf = (table) => table.definition.title;
  const place = (node, at) => ({
    sheet: node.table.plan.sheet,
    ref: cellName(node.table.at[at], node.facts.column),
  });
  const cell = (kind, key, node, at, more) => ({
    kind,
    key,
    ...place(node, at),
    ...more,
  });
  const group = (kind, node, at, more = {}) => ({
    ...cell(kind, `${kind}:${node.id}`, node, at, more),
    table: node.table.key,
    column: node.column.key,
    label: node.column.label,
  });

  function nameCause(via, at) {
    const to = via.links[at];
    const holds = nameText(via.table.rows[at].cells[via.column.key]);
    if (to !== MISSING && to !== TWICE) return null;
    const hidden = to === MISSING && via.to.hidden?.get(textKey(holds));
    if (typeof hidden === "number") return hiddenName(via.to, hidden);
    const kind = to === MISSING ? "name-missing" : "name-twice";
    return cell(kind, `${kind}:${via.to.key}:${holds}`, via, at, {
      table: via.table.key,
      column: via.column.key,
      label: via.column.label,
      holds: short(holds),
      target: { table: via.to.key, title: titleOf(via.to) },
    });
  }
  /** The cell that names a row, as the start of a cause. */
  const nameCell = (kind, table, at, more = {}) => {
    const { name } = table;
    const holds = nameText(table.rows[at].cells[name.key]);
    return cell(
      kind,
      `${kind}:${table.key}:${holds}`,
      table.nodes.get(name.key),
      at,
      {
        table: table.key,
        column: name.key,
        label: name.label,
        holds: short(holds),
        ...more,
      },
    );
  };
  const hiddenName = (table, at) => nameCell("name-hidden", table, at);

  /** The row's cell spells a connected name in another way than its table does. */
  const typedName = (via, at) =>
    nameText(via.table.rows[at].cells[via.column.key]);
  const respelt = (via, at) =>
    via.links[at] >= 0 && typedName(via, at) !== via.values[at];
  /** A cause of the cells `[{ via, at }]`, the first of `count`; `set` tells sets of cells apart. */
  const written = (cells, count = 1, set = null) => {
    const [first, ...also] = cells.map(({ via, at }) => ({
      ...place(via, at),
      table: via.table.key,
      column: via.column.key,
      label: via.column.label,
      holds: short(typedName(via, at)),
      written: short(via.values[at]),
      target: { table: via.to.key, title: titleOf(via.to) },
    }));
    const [{ via, at }] = cells;
    return {
      kind: "name-written",
      key: set
        ? `names-written:${set}`
        : `name-written:${via.to.key}:${typedName(via, at)}`,
      ...first,
      ...(set ? { also, count } : {}),
    };
  };
  /** The connections a formula reads, also through other formulas, and whether it reads them in other rows. */
  function connectionsOf(node) {
    if (node.connections) return node.connections;
    const own = (first) => {
      const read = new Set([first]);
      for (const one of read)
        if (one.column.type === "formula")
          for (const input of one.inputs) read.add(input);
      return [...read];
    };
    const links = (list) => list.filter((one) => one.column.type === "link");
    const across = own(node)
      .filter((one) => one.wholeTable)
      .flatMap((one) => [...allRowsReads(one.column.formula)])
      .flatMap((key) => links(own(node.table.nodes.get(key))));
    return (node.connections = {
      all: links(own(node)),
      across: [...new Set(across)],
    });
  }
  /**
   * The respelt cells a formula reads for row `at`: the first of them, how many there are, and a
   * key that is the same for the same cells.
   */
  function respeltFor(node, at) {
    const { all, across } = connectionsOf(node);
    const cells = all
      .filter((via) => !across.includes(via) && respelt(via, at))
      .map((via) => ({ via, at }));
    const id = (one) => `${one.via.id}:${one.at}`;
    const sets = cells.map(id);
    let count = cells.length;
    for (const via of across) {
      if (!via.respelt) {
        via.respelt = { first: [], count: 0 };
        via.table.rows.forEach((_, row) => {
          if (!respelt(via, row)) return;
          via.respelt.count += 1;
          if (via.respelt.first.length < SPELLINGS_MAX)
            via.respelt.first.push({ via, at: row });
        });
      }
      cells.push(...via.respelt.first);
      count += via.respelt.count;
      if (via.respelt.count) sets.push(via.id);
    }
    return {
      cells: cells.slice(0, SPELLINGS_MAX),
      count,
      set: (count > SPELLINGS_MAX ? sets : cells.map(id)).sort().join("|"),
    };
  }
  /**
   * A formula's value in row `at` with only the cell `one` as it is typed, or (`only` false) all
   * but that one; undefined past the limit.
   */
  function tried(node, at, one, only) {
    // Where no other row is read, one go with the whole column serves every row.
    const inRow = !connectionsOf(node).across.length;
    const key = `${only}:${one.via.id}:${inRow ? "" : one.at}`;
    node.tried ??= new Map();
    if (!node.tried.has(key)) {
      const cost = Math.max(node.table.rows.length, TRY_COST_MIN);
      if (cost > left) return undefined;
      left -= cost;
      node.tried.set(
        key,
        asTyped(
          node,
          (via, row) => (via === one.via && (inRow || row === one.at)) === only,
        ),
      );
    }
    return node.tried.get(key)[at];
  }
  /** The one cell that makes Excel and Atlas agree when it alone is corrected; null when none or several do. */
  function soleCell(node, at, cells) {
    const day = node.days.has(at);
    let sole = null;
    for (const one of cells) {
      const only = tried(node, at, one, true);
      if (only === undefined) return null;
      if (!equal(node.saved[at] ?? null, day, only)) continue;
      const others = tried(node, at, one, false);
      if (others === undefined) return null;
      if (!equal(node.values[at], day, others)) continue;
      if (sole) return null;
      sole = one;
    }
    return sole;
  }
  /**
   * With every connected name as it is typed, the formula gives what Excel saved. One cell is named
   * when it alone accounts for that, otherwise all the formula reads, without saying which matter.
   */
  function writtenCause(node, at) {
    const { cells, count, set } = respeltFor(node, at);
    if (!count) return null;
    node.typed ??= asTyped(node, () => true);
    if (!equal(node.saved[at] ?? null, node.days.has(at), node.typed[at]))
      return null;
    if (count === 1) return written(cells);
    const sole = count > SPELLINGS_MAX ? null : soleCell(node, at, cells);
    return sole ? written([sole]) : written(cells, count, set);
  }

  /** Excel compares the spaces at the ends of a name, Atlas does not. */
  const spaced = (via, at) => {
    const to = via.links[at];
    if (to < 0) return null;
    const holds = nameText(via.table.rows[at].cells[via.column.key]);
    const name = nameText(via.to.rows[to].cells[via.to.name.key]);
    if (holds.toLowerCase() === name.toLowerCase()) return null;
    // The longer of the two has the space the other lacks.
    return name.length > holds.length
      ? nameCell("name-spaces", via.to, to, {
          target: { table: via.table.key, title: titleOf(via.table) },
        })
      : cell(
          "name-spaces",
          `name-spaces:${via.to.key}:${holds}:typed`,
          via,
          at,
          {
            table: via.table.key,
            column: via.column.key,
            label: via.column.label,
            holds: short(holds),
            target: { table: via.to.key, title: titleOf(via.to) },
          },
        );
  };
  /** The cell never held the column's rule. */
  function exception(node, at) {
    const held = node.held[at] ?? NOTHING;
    if (held === OTHER)
      return group("own-formula", node, at, node.others.get(at) ?? {});
    if (held === TYPED) return group("typed-value", node, at);
    return held === NOTHING ? group("no-formula", node, at) : null;
  }
  const emptyForZero = (node, at) =>
    node.values[at] === null && node.saved[at] === 0
      ? group("empty-for-zero", node, at)
      : null;

  function find(node, at) {
    if (node.column.type === "formula") return formulaCause(node, at);
    if (node.column.type === "lookup") return shownCause(node, at);
    return addedCause(node, at);
  }
  function cause(node, at) {
    node.known ??= new Map();
    if (!node.known.has(at)) {
      node.known.set(at, null);
      node.known.set(at, find(node, at));
    }
    return node.known.get(at);
  }
  const different = (node, at) =>
    node.worked && node.compared && node.outcome[at] === DIFFERENT;

  /** The first cause in one row of what a formula reads. */
  function rowCause(reads, row, value) {
    for (const read of reads)
      if (different(read, row)) {
        const found = cause(read, row);
        if (found) return found;
      }
    if (!isFormulaError(value)) return null;
    for (const read of reads) {
      if (read.worked) continue;
      const stored = read.table.rows[row].cells[read.column.key];
      const holds = nameText(stored);
      // Atlas names the text it could not work with; any other cell is not to blame.
      if (!holds || !value.message?.includes(quoted(holds))) continue;
      return notANumber(read, row, value.error);
    }
    return null;
  }
  const notANumber = (read, row, error) =>
    cell("not-a-number", `not-a-number:${read.id}:${row}`, read, row, {
      table: read.table.key,
      column: read.column.key,
      label: read.column.label,
      holds: short(nameText(read.table.rows[row].cells[read.column.key])),
      error,
    });
  /** For a formula over the whole table: the first cause in any row, looked for once. */
  function tableCause(node, value) {
    const which = isFormulaError(value) ? "failedCause" : "wholeCause";
    if (node[which] === undefined) {
      node[which] = null;
      for (let row = 0; row < node.table.rows.length && !node[which]; row += 1)
        node[which] = rowCause(node.inputs, row, value);
    }
    return node[which];
  }
  function formulaCause(node, at) {
    const value = node.values[at];
    return (
      writtenCause(node, at) ??
      rowCause(node.inputs, at, value) ??
      (node.wholeTable ? tableCause(node, value) : null) ??
      exception(node, at) ??
      emptyForZero(node, at)
    );
  }

  function shownCause(node, at) {
    const { via, source } = node;
    const missing = nameCause(via, at);
    if (missing) return missing;
    const to = via.links[at];
    if (to >= 0 && different(source, to)) {
      const found = cause(source, to);
      if (found) return found;
    }
    if (
      source.column.type === "link" &&
      to >= 0 &&
      respelt(source, to) &&
      equal(node.saved[at] ?? null, false, typedName(source, to), true)
    )
      return written([{ via: source, at: to }]);
    const other = exception(node, at) ?? spaced(via, at);
    if (other) return other;
    if (to === EMPTY && isFormulaError(node.saved[at]))
      return group("no-name", node, at, { excel: node.saved[at].error });
    return emptyForZero(node, at);
  }

  /** Per added-up row, the first row it adds that is an error, differs or is spelt with spaces. */
  function contributions(node) {
    if (node.traced) return node.traced;
    const found = {
      failed: new Map(),
      different: new Map(),
      spaced: new Map(),
      typed: new Map(),
    };
    const { links } = node.link;
    const first = (map, to, at) => map.has(to) || map.set(to, at);
    for (let at = 0; at < links.length; at += 1) {
      const to = links[at];
      if (to < 0 || !takes(node, at)) continue;
      if (node.source) {
        if (isFormulaError(node.source.values[at])) first(found.failed, to, at);
        if (different(node.source, at)) first(found.different, to, at);
        const stored = node.source.worked
          ? null
          : node.link.table.rows[at].cells[node.source.column.key];
        if (stored?.bad && String(stored.v).startsWith("#"))
          first(found.typed, to, at);
      }
      if (spaced(node.link, at)) first(found.spaced, to, at);
    }
    return (node.traced = found);
  }
  function addedCause(node, at) {
    if (node.values[at] === NOT_NUMBERS) return null;
    const found = contributions(node);
    for (const map of isFormulaError(node.values[at])
      ? [found.failed, found.different]
      : [found.different]) {
      const row = map.get(at);
      const first = row === undefined ? null : cause(node.source, row);
      if (first) return first;
    }
    if (isFormulaError(node.saved[at]) && found.typed.has(at)) {
      const row = found.typed.get(at);
      return notANumber(node.source, row, node.saved[at].error);
    }
    const { name, names, rows } = node.table;
    const own = nameText(rows[at].cells[name.key]);
    if (names?.get(rowKey(own)) === TWICE)
      return nameCell("name-twice", node.table, at, {
        target: { table: node.table.key, title: titleOf(node.table) },
      });
    if (rowKey(own) !== textKey(own)) {
      const { link } = node;
      link.missed ??= new Set(
        link.table.rows
          .filter((_, row) => link.links[row] === MISSING)
          .map((row) => textKey(nameText(row.cells[link.column.key]))),
      );
      if (link.missed.has(textKey(own))) return hiddenName(node.table, at);
    }
    const other = exception(node, at);
    if (other) return other;
    if (found.spaced.has(at)) return spaced(node.link, found.spaced.get(at));
    // Excel reads these signs in a name as "any letters" or "larger than".
    if (/[*?~]|^[<>=]/.test(own)) return nameCell("name-signs", node.table, at);
    const { saved } = node;
    const empty =
      node.values[at] === null &&
      (saved[at] === 0 || saved[at]?.error === "#DIV/0!");
    if (!empty) return null;
    const excel = saved[at] === 0 ? "0" : saved[at].error;
    const made = group("nothing-to-add", node, at, {
      excel,
      target: { table: node.link.table.key, title: titleOf(node.link.table) },
    });
    return { ...made, key: `${made.key}:${excel}` };
  }
  return cause;
}

const inWords = (list) =>
  list.length > 1
    ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`
    : list[0];

const moreCells = (n) => `${n} more ${n > 1 ? "cells" : "cell"}`;
/** `list`, and how many of the cause's cells it does not name. */
const andMore = (item, list) => {
  const more = item.count - 1 - (item.also?.length ?? 0);
  return inWords(more ? [...list, moreCells(more)] : list);
};

/** What a cause says, in sentences a person who knows the workbook understands. */
function sentence(item, tables) {
  const first = `${item.sheet} ${item.ref}`;
  const at = andMore(item, [first]);
  const title = item.table ? tables.get(item.table).definition.title : "";
  switch (item.kind) {
    case "name-missing": {
      const file = item.places.find((place) => place.otherFile);
      return `“${item.holds}” (${at}) is not in ${item.target.title}, so Atlas finds nothing for it there.${file ? ` In Excel, ${file.sheet} ${file.ref} came from another file.` : ""}`;
    }
    case "name-twice": {
      const types = new Set(
        item.places.map(
          (place) => tables.get(place.table).byKey.get(place.column).type,
        ),
      );
      const excel = [
        ...(types.has("lookup") ? ["shows the first of them"] : []),
        ...(types.has("rollup") ? ["adds up the same rows for each"] : []),
      ];
      return `“${item.holds}” (${at}) is the name of more than one row in ${item.target.title}. Excel ${excel.join(" and ") || "takes the first"}, Atlas connects none until the names differ.`;
    }
    case "name-spaces":
      return `“${item.holds}” (${at}) has a space at the start or end that the same name in ${item.target.title} does not have. Excel does not find it, Atlas does.`;
    case "name-hidden":
      return `“${item.holds.trim()}” (${at}) has a sign at the start or end that looks like a space and is none, such as a no-break space. Atlas does not find the row by its name until the sign is gone.`;
    case "name-written": {
      if (!item.also)
        return `“${item.holds}” (${at}) is written “${item.written}” in ${item.target.title}. Atlas shows the name as it stands there, Excel as it stands in the cell.`;
      const each = [item, ...item.also].map(
        (one) =>
          `“${one.holds}” (${one.sheet} ${one.ref}, “${one.written}” in ${one.target.title})`,
      );
      return `These names are written differently in the cells than in the tables they come from: ${andMore(item, each)}. Atlas shows them as the tables write them, Excel as they stand in the cells. Together that accounts for the difference.`;
    }
    case "name-signs":
      return `“${item.holds}” (${at}) holds a sign Excel reads as a pattern. Atlas takes the name as it is written.`;
    case "not-a-number": {
      const without = item.places.filter((place) => place.noFormula);
      const gap = without.length
        ? ` The file has no formula in ${without[0].sheet} ${without[0].ref}; in Atlas the formula of ${without[0].label} applies to every row.`
        : "";
      return `${at} holds “${item.holds}”, which is not a number, so Atlas shows an error where it works with ${item.label}.${gap}`;
    }
    case "own-formula":
      return `${item.label} in ${title} has cells with a formula of their own, the first in ${first}. Atlas works every row out the same way.`;
    case "typed-value":
      return `${item.label} in ${title} has cells with a typed value, the first in ${first}. Atlas works every row out the same way.`;
    case "no-formula":
      return `${item.label} in ${title} has cells without a formula, the first in ${first}. In Atlas the formula applies to every row.`;
    case "no-name":
      return `Excel shows ${item.excel}, Atlas leaves it empty: there is no name to search for. Nothing is lost.`;
    case "nothing-to-add":
      return `Excel shows ${item.excel}, Atlas leaves it empty: no row in ${item.target.title} has a number to add up here. Nothing is lost.`;
    default:
      return "Excel shows 0, Atlas leaves it empty: the cell it reads is empty. Nothing is lost.";
  }
}
/** What a person can do about a cause that starts in a cell. */
function waysOut(item) {
  if (item.kind === "name-twice")
    return `Give the rows named “${item.holds}” in ${item.target.title} different names, in Excel or in Atlas afterwards, and choose the right one in the cells that name them.`;
  const cells = andMore(
    item,
    [item, ...(item.also ?? [])].map((one) => `${one.sheet} ${one.ref}`),
  );
  const correct = `Correct ${cells} in Excel and import again`;
  // Atlas finds the row and shows its name as the table writes it.
  if (item.kind === "name-written" || item.kind === "name-spaces")
    return `${correct}.${item.also ? " Not every one of them need matter." : ""} In Atlas nothing needs correcting.`;
  return `${correct}, or correct the ${item.count > 1 ? "values" : "value"} in Atlas afterwards.`;
}
/** Causes a person can put right in one cell. */
const IN_A_CELL = new Set([
  "name-missing",
  "name-twice",
  "name-spaces",
  "name-hidden",
  "name-written",
  "not-a-number",
]);

/** `quote` in ../formula/evaluate.mjs: a cell's text as an error message names it. */
const quoted = (text) =>
  `“${text.length > 24 ? `${text.slice(0, 23)}…` : text}”`;

const shownValue = (value, day) => {
  if (value === undefined || value === null) return null;
  if (isFormulaError(value)) return { error: value.error };
  if (day && typeof value === "number") return serialToIso(value) || value;
  return typeof value === "string" ? short(value) : value;
};

/** The columns a formula reads in every row: what stands in its ALLROWS. */
const allRowsReads = (formula) => {
  const keys = new Set();
  const walk = (ast, inside) => {
    if (!ast) return;
    if (inside) formulaReads(ast).forEach((key) => keys.add(key));
    else {
      const all = ast.type === "call" && ast.name === "ALLROWS";
      for (const one of [ast.left, ast.right, ast.operand, ...(ast.args ?? [])])
        walk(one, all);
    }
  };
  walk(parse(formula).ast, false);
  return keys;
};

const changes = (node, seen = new Set()) => {
  if (seen.has(node)) return false;
  seen.add(node);
  const today = (ast) =>
    Boolean(ast) &&
    ((ast.type === "call" && ast.name === "TODAY") ||
      [ast.left, ast.right, ast.operand, ...(ast.args ?? [])].some(today));
  return (
    (node.column.type === "formula" && today(parse(node.column.formula).ast)) ||
    node.inputs.some((input) => changes(input, seen))
  );
};

const refused = (error) => ({
  error,
  complete: false,
  agrees: false,
  calculated: {
    total: 0,
    compared: 0,
    same: 0,
    different: 0,
    unsaved: 0,
    changing: 0,
  },
  shown: {
    total: 0,
    compared: 0,
    same: 0,
    different: 0,
    unsaved: 0,
    changing: 0,
  },
  columns: [],
  causes: [],
  moreCauses: { causes: 0, calculated: 0, shown: 0 },
  unexplained: { calculated: 0, shown: 0, places: [] },
  left: [],
  unchecked: [],
});

/**
 * Compares the workbook in `bytes` with what `translation` (`translatePlan(plan)`) works out from
 * its typed values. See `compare.d.mts`.
 */
export async function compareWorkbook(bytes, plan, translation, options = {}) {
  if (plan.error) return refused(plan.error);
  const { tables, nodes, order, left } = layout(
    plan,
    translation,
    options.cells ?? COMPARE_LIMITS.cells,
  );
  for (const table of tables.values()) table.nodes = new Map();
  for (const node of nodes.values())
    node.table.nodes.set(node.column.key, node);
  for (const node of nodes.values()) {
    const { column, table } = node;
    node.inputs = node.reads.map((id) => nodes.get(id));
    if (column.type === "lookup") {
      node.via = table.nodes.get(column.via);
      node.source = node.via.to.nodes.get(column.column);
    }
    if (column.type === "rollup") {
      const from = tables.get(column.table.replace(/^ws\//, ""));
      node.link = from.nodes.get(column.link);
      node.source = column.column ? from.nodes.get(column.column) : null;
    }
    if (column.type === "formula")
      node.wholeTable = /\bALLROWS\(/.test(column.formula);
  }
  if (order.length) {
    const book = await (options.open ?? openWorkbook)(bytes, options.limits);
    if (book.error) return refused(book.error);
    const error = await readRows(book, tables);
    if (error) return refused(error);
  }
  const { kindOf, asTyped } = workOut(order, options.today ?? todaySerial());
  openEnded(order, Math.min(options.together ?? Infinity, ALLROWS_ROWS_MAX));
  for (const node of order)
    if (node.open && node.compared) {
      node.compared = false;
      left.push({
        table: node.table.key,
        column: node.column.key,
        label: node.column.label,
        cells: node.table.rows.length,
        words: node.open,
      });
    }
  const compared = order.filter((node) => node.compared);

  const result = refused(null);
  result.complete = left.length === 0;
  result.left = left;
  result.unchecked = notCompared(translation, tables);
  for (const node of compared) {
    const { table, column } = node;
    const count = { same: 0, different: 0, unsaved: 0, changing: 0 };
    const isShown = column.type === "lookup";
    const moves = changes(node);
    node.outcome = Uint8Array.from(table.rows, (_, at) => {
      if (node.unsaved.has(at)) return ((count.unsaved += 1), UNSAVED);
      if (moves) return ((count.changing += 1), CHANGING);
      const good = equal(
        node.saved[at] ?? null,
        node.days.has(at),
        node.values[at],
        isShown,
      );
      count[good ? "same" : "different"] += 1;
      return good ? SAME : DIFFERENT;
    });
    const all = {
      total: table.rows.length,
      compared: count.same + count.different,
      ...count,
    };
    result.columns.push({
      table: table.key,
      column: column.key,
      label: column.label,
      kind:
        column.type === "rollup"
          ? "added-up"
          : isShown
            ? "shown-from"
            : "formula",
      ...all,
    });
    const sum = isShown ? result.shown : result.calculated;
    for (const key of Object.keys(sum)) sum[key] += all[key];
  }
  for (const item of left) {
    const node = nodes.get(`${item.table}.${item.column}`);
    result[node.column.type === "lookup" ? "shown" : "calculated"].total +=
      item.cells;
  }
  const inFile = (node) =>
    [...node.table.plan.columns].findIndex((c) => c.key === node.column.key);
  result.columns.sort((a, b) => {
    const [x, y] = [a, b].map((item) =>
      nodes.get(`${item.table}.${item.column}`),
    );
    return (
      [...tables.keys()].indexOf(a.table) -
        [...tables.keys()].indexOf(b.table) || inFile(x) - inFile(y)
    );
  });
  explain(result, { tables, compared, kindOf, asTyped, options });
  const counts = [result.calculated, result.shown];
  // `unexplained` is part of `different`.
  result.agrees =
    result.complete &&
    !result.unchecked.length &&
    counts.some((count) => count.same) &&
    counts.every(({ total, same }) => total === same);
  return result;
}

/** Groups the differences by their first cause, in the order of the file. */
function explain(result, { tables, compared, kindOf, asTyped, options }) {
  const causeOf = causes(asTyped, options.tries ?? COMPARE_LIMITS.tries);
  const maxPlaces = options.places ?? COMPARE_LIMITS.places;
  const maxCauses = options.causes ?? COMPARE_LIMITS.causes;
  const found = new Map();
  const beyond = { causes: new Set(), calculated: 0, shown: 0 };
  for (const table of tables.values()) {
    const here = compared
      .filter((node) => node.table === table)
      .sort((a, b) => a.facts.column - b.facts.column);
    for (let at = 0; at < table.rows.length; at += 1)
      for (const node of here) {
        if (node.outcome[at] !== DIFFERENT) continue;
        const which = node.column.type === "lookup" ? "shown" : "calculated";
        const day = node.days.has(at) || kindOf(node) === "date";
        const held = node.held[at] ?? NOTHING;
        const place = () => ({
          sheet: table.plan.sheet,
          ref: cellName(table.at[at], node.facts.column),
          table: table.key,
          column: node.column.key,
          label: node.column.label,
          name: table.name
            ? short(nameText(table.rows[at].cells[table.name.key])) || null
            : null,
          kind: which,
          saved: shownValue(node.saved[at], day),
          atlas: shownValue(node.values[at], day),
          message: isFormulaError(node.values[at])
            ? (node.values[at].message ?? null)
            : null,
          noFormula: held === NOTHING,
          formula: node.others.get(at)?.formula ?? null,
          otherFile: node.others.get(at)?.otherFile ?? false,
        });
        const cause = causeOf(node, at);
        if (!cause) {
          result.unexplained[which] += 1;
          if (result.unexplained.places.length < maxPlaces)
            result.unexplained.places.push(place());
          continue;
        }
        let item = found.get(cause.key);
        if (!item) {
          if (found.size >= CAUSES_HELD) {
            beyond.causes.add(cause.key);
            beyond[which] += 1;
            continue;
          }
          found.set(
            cause.key,
            (item = {
              ...cause,
              calculated: 0,
              shown: 0,
              places: [],
              cells: [],
              seen: new Set(),
            }),
          );
        }
        item[which] += 1;
        for (const { sheet, ref } of [cause, ...(cause.also ?? [])]) {
          const cell = `${sheet}!${ref}`;
          if (item.seen.has(cell)) continue;
          item.seen.add(cell);
          if (item.cells.length < maxPlaces) item.cells.push(cell);
        }
        if (item.places.length < maxPlaces) item.places.push(place());
      }
  }
  const sheetOf = new Map(
    [...tables.values()].map((t) => [t.plan.sheet, t.plan.sheetIndex]),
  );
  const sorted = [...found.values()]
    .map((item, at) => ({ item, at }))
    .sort(
      (a, b) =>
        b.item.calculated + b.item.shown - a.item.calculated - a.item.shown ||
        sheetOf.get(a.item.sheet) - sheetOf.get(b.item.sheet) ||
        Number(/\d+$/.exec(a.item.ref)[0]) -
          Number(/\d+$/.exec(b.item.ref)[0]) ||
        a.at - b.at,
    )
    .map(({ item }) => item);
  result.causes = sorted.slice(0, maxCauses).map((item, at) => {
    const { key, seen, ...facts } = item;
    facts.count ??= seen.size;
    return {
      id: `${item.kind}:${at + 1}`,
      ...facts,
      morePlaces: item.calculated + item.shown - item.places.length,
      words: sentence(facts, tables),
      ways: IN_A_CELL.has(item.kind) ? waysOut(facts) : null,
    };
  });
  const rest = sorted.slice(maxCauses);
  result.moreCauses = {
    causes: rest.length + beyond.causes.size,
    calculated: rest.reduce(
      (sum, item) => sum + item.calculated,
      beyond.calculated,
    ),
    shown: rest.reduce((sum, item) => sum + item.shown, beyond.shown),
  };
}
