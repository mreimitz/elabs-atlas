import { analyseCsv } from "../../src/spec/table-import/csv.mjs";
import { compareWorkbook } from "../../src/spec/table-import/compare.mjs";
import {
  readsOf,
  translatePlan,
} from "../../src/spec/table-import/formulas.mjs";
import { analyseWorkbook } from "../../src/spec/table-import/index.mjs";
import { importValue } from "../../src/spec/table-import/columns.mjs";
import { TABLE_LIMITS } from "../../src/spec/table-schema.mjs";
import { cellName } from "../../src/spec/xlsx/ranges.mjs";
import { openWorkbook } from "../../src/spec/xlsx/read-workbook.mjs";

/**
 * DG-592: what an Excel or CSV file would become, worked out on the server. Runs in the import's
 * worker thread (table-import-worker.mjs) and nowhere else, for a file may take minutes and a
 * gigabyte. No database, no network; the day is `today`, and the only other clock is the one that
 * ends the search for a formula that fails.
 *
 * `planImport({ bytes, kind, fileName, ... })` reads the file (592-B), translates its formulas
 * and compares the results with Excel's (592-C), and adds what only the server knows: the limits
 * tables have here, and `suggestions`, the connections nobody wrote a formula for. It returns
 * `{ error }`, a plain sentence, or `{ view, plan, translation }`: `view` is what the import
 * keeps and the routes answer (`viewOf` lists its parts); `plan` and `translation` are complete.
 * The import that makes the tables (table-import-commit.mjs) reads the file again with the same
 * readers and never works from the kept view.
 *
 * One formula that fails in an unforeseen way never stops the file: its column keeps the values
 * Excel saved and the list of formulas says so. Every text of the file is data.
 */

/** Of the connections offered without a formula. */
export const SUGGESTION_RULES = Object.freeze({
  /** Different names a column must hold, and a table must have, for a match to mean anything. */
  names: 2,
  /** Of them, the share the other table must know. */
  matched: 0.8,
  /** Columns with more different values than this are not looked at. */
  distinct: 50_000,
  /** Nor is a column with which all columns together would hold more names than this. */
  together: 400_000,
});
/** The longest lists of a kept plan; each list says how many there are in all. */
export const VIEW_LIMITS = Object.freeze({
  items: 500,
  text: 2_000,
  /** Of the whole kept plan as JSON. The lists are shortened until it fits. */
  bytes: 2 * 1024 * 1024,
});
/** Of `allTables`, which is never shortened with the other lists. */
export const ALL_TABLES_LIMITS = Object.freeze({
  items: TABLE_LIMITS.tablesPerWorkbook,
  /** Characters of a title and of a sheet's name. */
  text: 200,
});
/** Rows and cells named of those a table here cannot hold; the rest are counted. */
const TOO_LONG_NAMED = 20;
/** How long the formulas that fail in an unforeseen way are looked for. */
const SEARCH_MS = 20_000;
const NOT_READ = "Atlas could not read this formula. The saved values stay.";

const lower = (text) => String(text).trim().toLowerCase();
const plural = (n, one, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** Counts the rows that go by, and notes the cells and rows a table here cannot hold. */
export function watcher(tableLimits, tell) {
  const furthest = new Map();
  let read = 0;
  const long = { cells: [], rows: [], moreCells: 0, moreRows: 0 };
  const note = (sheet, row) => {
    let characters = 0;
    for (const cell of row.cells) {
      if (typeof cell.value !== "string") continue;
      characters += cell.value.length;
      if (cell.value.length <= tableLimits.charactersPerCell) continue;
      if (long.cells.length < TOO_LONG_NAMED)
        long.cells.push({ sheet, row: row.row, column: cell.column });
      else long.moreCells += 1;
    }
    // A row is stored as UTF-8: a character takes one byte or up to three.
    if (characters * 3 <= tableLimits.bytesPerRow) return;
    const bytes = row.cells.reduce(
      (sum, { value }) =>
        typeof value === "string" ? sum + Buffer.byteLength(value) : sum,
      0,
    );
    if (bytes <= tableLimits.bytesPerRow) return;
    if (long.rows.length < TOO_LONG_NAMED)
      long.rows.push({ sheet, row: row.row });
    else long.moreRows += 1;
  };
  return {
    long,
    watch(book) {
      if (book.error) return book;
      return {
        ...book,
        readSheet(index, options = {}) {
          if (!options.onRows) return book.readSheet(index, options);
          let count = 0;
          return book.readSheet(index, {
            ...options,
            onRows(rows) {
              const before = furthest.get(index) ?? 0;
              // The same rows come by more than once; only new ones count.
              for (const row of count >= before
                ? rows
                : rows.slice(before - count))
                note(index, row);
              count += rows.length;
              if (count > before) {
                furthest.set(index, count);
                read += count - before;
                tell(read);
              }
              return options.onRows(rows);
            },
          });
        },
      };
    },
  };
}

/**
 * `translatePlan`, but a formula that breaks it is listed and keeps its saved values. The
 * formulas are added in halves, so one among hundreds is found in a few tries; what has not been
 * tried after `searchMs` keeps its saved values too.
 */
export function safeTranslation(
  plan,
  translate = translatePlan,
  { clock = () => performance.now(), searchMs = SEARCH_MS } = {},
) {
  try {
    return translate(plan);
  } catch {
    // Found below.
  }
  const bad = new Set();
  const homes = [...plan.tables, ...plan.summaries];
  const keeping = (keep) => {
    const clean = (home) => ({
      ...home,
      columns: home.columns.map((column) =>
        column.formula && !keep(column) ? { ...column, formula: null } : column,
      ),
      totals: home.totals && {
        ...home.totals,
        columns: home.totals.columns.filter(() => keep(home.totals)),
      },
    });
    return {
      ...plan,
      tables: plan.tables.map(clean),
      summaries: plan.summaries.map(clean),
    };
  };
  const works = (keep) => {
    try {
      return translate(keeping(keep));
    } catch {
      return null;
    }
  };
  const parts = homes.flatMap((home) => [
    ...home.columns.filter((column) => column.formula),
    ...(home.totals ? [home.totals] : []),
  ]);
  const end = clock() + searchMs;
  let good = new Set();
  let result = null;
  const add = (group) => {
    if (!group.length) return;
    const next = new Set([...good, ...group]);
    const made = clock() < end ? works((one) => next.has(one)) : null;
    if (made) {
      good = next;
      result = made;
    } else if (group.length === 1 || clock() >= end)
      for (const part of group) bad.add(part);
    else halves(group);
  };
  const halves = (group) => {
    const middle = group.length >> 1;
    add(group.slice(0, middle));
    add(group.slice(middle));
  };
  // All of them together have failed above.
  halves(parts);
  result ??= translate(keeping(() => false));
  const lost = homes.flatMap((home) => {
    const table = plan.tables.includes(home) ? home.key : null;
    const entry = (part, more) => ({
      table,
      sheet: home.sheet,
      ok: false,
      becomes: null,
      into: null,
      reason: NOT_READ,
      ...more,
    });
    return [
      ...home.columns
        .filter((column) => bad.has(column))
        .map((column) =>
          entry(column, {
            id: `unread:${home.id}.${column.key}`,
            kind: table ? "column" : "summary",
            column: column.key,
            ref: column.formula.at,
            formula: `=${column.formula.text}`,
            words: `${column.label} stays as values. ${NOT_READ}`,
          }),
        ),
      ...(home.totals && bad.has(home.totals)
        ? [
            entry(home.totals, {
              id: `unread:${home.id}.totals`,
              kind: "total",
              column: null,
              ref: cellName(home.totals.row, home.columns[0]?.column ?? 0),
              formula: null,
              words: `The totals row of ${home.title} is left out. Atlas could not read it.`,
            }),
          ]
        : []),
    ];
  });
  return { ...result, entries: [...result.entries, ...lost] };
}

/**
 * The connections the values of the file suggest and no formula uses: a column whose names are
 * nearly all names of another table. Never made by themselves; a person decides.
 */
export async function suggestConnections(
  book,
  plan,
  translation,
  rules = SUGGESTION_RULES,
) {
  const known = new Map(translation.tables.map((t) => [t.key, t.definition]));
  const taken = new Set(
    translation.connections.map((c) => `${c.from}.${c.column}`),
  );
  const collectors = [];
  for (const table of plan.tables) {
    const made = known.get(table.key);
    if (!made || table.rows.first === null) continue;
    const names = table.columns.find(
      (column) =>
        !column.formula &&
        ["text", "choice", "number", "date"].includes(column.type),
    );
    for (const column of table.columns) {
      if (column.formula || !["text", "choice"].includes(column.type)) continue;
      if (!made.columns.some((one) => one.key === column.key)) continue;
      collectors.push({
        table,
        column,
        names: column === names,
        open: !taken.has(`${table.key}.${column.key}`),
        values: new Map(),
        twice: false,
        over: false,
      });
    }
  }
  const targets = collectors.filter((one) => one.names);
  const wanted = collectors.filter(
    (one) =>
      one.names || (one.open && targets.some((to) => to.table !== one.table)),
  );
  if (!targets.length || new Set(wanted.map((one) => one.table)).size < 2)
    return [];
  let together = 0;
  /** A column with too many names is left out and takes no more room. */
  const leaveOut = (one) => {
    one.over = true;
    together -= one.values.size;
    one.values.clear();
  };
  const sheets = new Map();
  for (const one of wanted) {
    const { sheetIndex } = one.table;
    if (!sheets.has(sheetIndex)) sheets.set(sheetIndex, new Map());
    const byColumn = sheets.get(sheetIndex);
    const here = byColumn.get(one.column.column) ?? [];
    byColumn.set(one.column.column, [...here, one]);
  }
  for (const [index, byColumn] of sheets) {
    const read = await book.readSheet(index, {
      batchRows: 1000,
      onRows(rows) {
        for (const row of rows)
          for (const cell of row.cells)
            for (const one of byColumn.get(cell.column) ?? []) {
              const { first, last } = one.table.rows;
              if (one.over || row.row < first || row.row > last) continue;
              const { value } = importValue(cell, one.column);
              const name = value === null ? "" : lower(value);
              if (!name) continue;
              if (one.values.has(name)) one.twice = true;
              else if (
                one.values.size >= rules.distinct ||
                together >= rules.together
              )
                leaveOut(one);
              else {
                one.values.set(name, String(value).trim());
                together += 1;
              }
            }
      },
    });
    if (read.error) return [];
  }
  const enough = (one) => one.values.size >= rules.names;
  const found = [];
  for (const from of wanted.filter((one) => one.open && enough(one))) {
    let best = null;
    for (const to of targets) {
      if (to.table === from.table || to.twice || !enough(to)) continue;
      let matched = 0;
      const missing = [];
      for (const [name, shown] of from.values)
        if (to.values.has(name)) matched += 1;
        else if (missing.length < 5) missing.push(shown);
      if (matched < rules.matched * from.values.size) continue;
      if (!best || matched > best.matched) best = { to, matched, missing };
    }
    if (!best) continue;
    // Two lists of the same names: one direction is enough.
    if (
      found.some(
        (one) =>
          from.names &&
          one.namesRows &&
          one.from === best.to.table.key &&
          one.to === from.table.key,
      )
    )
      continue;
    const names = from.values.size;
    found.push({
      from: from.table.key,
      column: from.column.key,
      label: from.column.label,
      to: best.to.table.key,
      sheet: from.table.sheet,
      names,
      matched: best.matched,
      missing: { count: names - best.matched, items: best.missing },
      /** The column names the rows of its own table: as a connection it no longer does. */
      namesRows: from.names,
      words:
        `${from.column.label} of ${from.table.title} (sheet ${from.table.sheet}) could point to ${best.to.table.title}: ` +
        `${best.matched === names ? `all ${names}` : `${best.matched} of its ${names}`} names are there. The file has no formula that says so.`,
    });
  }
  return found;
}

/** What the tables would break here, in plain words, with the sheet and the column. */
export function limitsReached(plan, translation, tableLimits, long = null) {
  const out = [];
  const planned = new Map(plan.tables.map((table) => [table.key, table]));
  const made = new Map(translation.tables.map((t) => [t.key, t.definition]));
  const places = new Map();
  for (const table of plan.tables)
    for (const column of table.columns)
      places.set(`${table.key}.${column.key}`, column.letter);
  const entry = (code, table, words, column = null, letter = null, size) =>
    out.push({
      code,
      table: table?.key ?? null,
      sheet: table?.sheet ?? null,
      column,
      letter:
        letter ??
        (column ? (places.get(`${table?.key}.${column}`) ?? null) : null),
      words,
      // What a window needs to lift a limit of no single table as tables are left out.
      ...size,
    });
  if (made.size > TABLE_LIMITS.tablesPerWorkbook)
    entry(
      "tables",
      null,
      `The file has ${made.size} tables. A workbook here has at most ${TABLE_LIMITS.tablesPerWorkbook}. Leave some out.`,
      null,
      null,
      { count: made.size, most: TABLE_LIMITS.tablesPerWorkbook },
    );
  const rows = tableLimits.rowsPerTable;
  for (const table of plan.tables)
    if (made.has(table.key) && table.rows.count > rows)
      entry(
        "rows",
        table,
        `${table.title} has ${plural(table.rows.count, "row")}. A table here has at most ${rows.toLocaleString("en-US")}.`,
      );
  // How many rows the workspace has already is known only when the tables are made.
  const all = plan.tables
    .filter((table) => made.has(table.key))
    .reduce((sum, table) => sum + table.rows.count, 0);
  if (all > tableLimits.rowsPerWorkspace)
    entry(
      "workspace-rows",
      null,
      `The tables of the file have ${plural(all, "row")} together. All tables of a workspace have at most ${tableLimits.rowsPerWorkspace.toLocaleString("en-US")}. Leave some out.`,
      null,
      null,
      { count: all, most: tableLimits.rowsPerWorkspace },
    );
  const columns = new Map();
  for (const [key, definition] of made)
    for (const column of definition.columns)
      columns.set(`${key}.${column.key}`, { key, definition, column });
  const known = new Map();
  const going = new Set();
  /** How many links a column goes through and which tables it reads (as table-links.mjs). */
  const chain = (id) => {
    if (known.has(id)) return known.get(id);
    const at = columns.get(id);
    if (!at || going.has(id)) return { depth: 0, reach: new Set() };
    going.add(id);
    const { key, definition, column } = at;
    const target =
      column.type === "rollup"
        ? column.table
        : column.type === "lookup"
          ? definition.columns.find((one) => one.key === column.via)?.table
          : null;
    const own =
      column.type === "lookup" ? new Set([`${key}.${column.via}`]) : new Set();
    const reads = readsOf(key, definition, column)
      .filter((one) => !own.has(one))
      .map(chain);
    const result = {
      depth: Math.max(0, ...reads.map((one) => one.depth)) + (target ? 1 : 0),
      reach: new Set([
        ...(target ? [target.replace(/^ws\//, "")] : []),
        ...reads.flatMap((one) => [...one.reach]),
      ]),
    };
    going.delete(id);
    known.set(id, result);
    return result;
  };
  for (const [key, definition] of made) {
    const table = planned.get(key);
    if (definition.columns.length > TABLE_LIMITS.columns)
      entry(
        "columns",
        table,
        `${table.title} would have ${definition.columns.length} columns. A table here has at most ${TABLE_LIMITS.columns}.`,
      );
    const links = definition.columns.filter((one) => one.type === "link");
    if (links.length > tableLimits.linkColumnsPerTable)
      entry(
        "links",
        table,
        `${table.title} would have ${links.length} columns that point to another table. A table here has at most ${tableLimits.linkColumnsPerTable}.`,
        links[tableLimits.linkColumnsPerTable].key,
      );
    for (const column of definition.columns) {
      const { depth, reach } = chain(`${key}.${column.key}`);
      const name = `The column ${column.label} of ${table.title}`;
      if (depth > tableLimits.linkDepth)
        entry(
          "link-depth",
          table,
          `${name} goes through ${depth} connections, one after another. Here at most ${tableLimits.linkDepth} are possible.`,
          column.key,
        );
      else if (reach.size > tableLimits.tablesPerChain)
        entry(
          "chain",
          table,
          `${name} reads ${reach.size} tables. Here at most ${tableLimits.tablesPerChain} are possible.`,
          column.key,
        );
    }
  }
  if (long) {
    const tableAt = ({ sheet, row, column }) =>
      plan.tables.find(
        (table) =>
          table.sheetIndex === sheet &&
          table.rows.first !== null &&
          row >= table.rows.first &&
          row <= table.rows.last &&
          (column === undefined ||
            table.columns.some((one) => one.column === column)),
      );
    for (const cell of long.cells) {
      const table = tableAt(cell);
      if (!table || !made.has(table.key)) continue;
      const column = table.columns.find((one) => one.column === cell.column);
      entry(
        "long-cell",
        table,
        `The cell ${cellName(cell.row, cell.column)} on ${table.sheet} holds more than ${tableLimits.charactersPerCell.toLocaleString("en-US")} characters, the most a cell here can hold.`,
        column.key,
      );
    }
    for (const row of long.rows) {
      const table = tableAt(row);
      if (table && made.has(table.key))
        entry(
          "long-row",
          table,
          `Row ${row.row + 1} on ${table.sheet} holds more text than one row here can hold.`,
        );
    }
    const more = long.moreCells + long.moreRows;
    if (more)
      entry(
        "long-more",
        null,
        `${plural(more, "more cell or row", "more cells and rows")} of the file ${more === 1 ? "holds" : "hold"} too much text.`,
      );
  }
  return out;
}

/** Every list as `{ count, items }` and every text cut, whatever its depth. */
function bounded(value, items, text) {
  if (typeof value === "string") {
    // PostgreSQL's jsonb takes neither NUL nor half a surrogate pair.
    const safe = value.toWellFormed().replaceAll("\u0000", "\ufffd");
    if (safe.length <= text) return safe;
    const cut = safe.slice(0, text - 1);
    return `${cut.isWellFormed() ? cut : cut.slice(0, -1)}…`;
  }
  if (Array.isArray(value))
    return {
      count: value.length,
      items: value.slice(0, items).map((one) => bounded(one, items, text)),
    };
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, one]) => one !== undefined)
      .map(([key, one]) => [key, bounded(one, items, text)]),
  );
}

/** A list of the analyser that was cut already, as `{ count, items }` with its real count. */
const counted = (count, items) => ({ count, items });
/** `bounded` turned `items` into a list of its own; one level is enough. */
const flat = (value) => {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(flat);
  if (
    value.items &&
    !Array.isArray(value.items) &&
    Array.isArray(value.items.items)
  )
    return {
      count: Math.max(value.count ?? 0, value.items.count),
      items: value.items.items.map(flat),
    };
  return Object.fromEntries(
    Object.entries(value).map(([key, one]) => [key, flat(one)]),
  );
};

function tableView(table, definition) {
  const facts = new Map(table.columns.map((column) => [column.key, column]));
  return {
    key: table.key,
    sheet: table.sheet,
    range: table.range,
    hidden: table.hidden,
    declared: table.declared,
    title: definition.title,
    one: definition.one ?? null,
    about: definition.about ?? null,
    rows: table.rows.count,
    hiddenRows: table.rows.hidden,
    columns: definition.columns.map((column) => {
      const from = facts.get(column.key);
      return {
        ...column,
        ...(column.table ? { table: column.table.replace(/^ws\//, "") } : {}),
        /** Null: a column the file does not have, added for a formula. */
        letter: from?.letter ?? null,
        hidden: from?.hidden ?? false,
        filled: from?.filled ?? null,
        unfit: from ? counted(from.unfit.count, from.unfit.cells) : null,
      };
    }),
    colours: table.colours.map(({ range, words }) => ({ range, words })),
  };
}

/**
 * The kept plan; `limits.items` at most of each list, fewer until it fits `limits.bytes`. Only
 * `allTables` stays whole, so that a person can leave out a table that `tables` no longer names.
 */
export function viewOf(
  {
    kind,
    fileName,
    plan,
    translation,
    comparison,
    suggestions,
    limits,
    reading,
  },
  { items, text, bytes } = VIEW_LIMITS,
) {
  const planned = new Map(plan.tables.map((table) => [table.key, table]));
  const whole = {
    file: { kind, name: fileName },
    sheets: plan.sheets.map(({ regions, ...sheet }) => ({ ...sheet, regions })),
    tables: translation.tables.map(({ key, definition }) =>
      tableView(planned.get(key), definition),
    ),
    connections: translation.connections,
    suggestions,
    formulas: counted(
      translation.entries.length + translation.moreEntries,
      translation.entries.map(({ odd, ...entry }) => ({
        ...entry,
        odd: odd ? { cells: odd.cells, more: odd.more } : null,
      })),
    ),
    summaries: plan.summaries.map(({ id, sheet, range, title }) => ({
      id,
      sheet,
      range,
      title,
    })),
    lists: plan.lists.map(({ prefix: _prefix, ...list }) => list),
    notes: plan.notes,
    comments: plan.comments,
    charts: plan.charts.map(({ sheet, name, title, types }) => ({
      sheet,
      name,
      title,
      types,
    })),
    notBroughtIn: plan.notBroughtIn,
    limits,
    problems: translation.problems,
    coloursLeft: translation.coloursLeft,
    comparison: comparison && {
      ...comparison,
      causes: counted(
        comparison.causes.length + comparison.moreCauses.causes,
        comparison.causes.map(({ places, morePlaces, ...cause }) => ({
          ...cause,
          places: counted(places.length + morePlaces, places),
        })),
      ),
    },
    csv: reading,
  };
  const allTables = bounded(
    whole.tables.map(({ key, sheet, range, title, rows }) => ({
      key,
      sheet,
      range,
      title,
      rows,
    })),
    ALL_TABLES_LIMITS.items,
    ALL_TABLES_LIMITS.text,
  );
  for (let most = items; most >= 1; most = Math.floor(most / 2)) {
    const view = {
      version: 1,
      ...flat(bounded(whole, most, text)),
      allTables,
    };
    if (Buffer.byteLength(JSON.stringify(view)) <= bytes) return view;
  }
  return null;
}

/**
 * `onProgress({ stage, rowsRead, rowsCompared })` is called after each batch of rows. `limits`:
 * the readers' (`XLSX_LIMITS`); `compareLimits`: the comparison's; `tableLimits`: the server's.
 * `translate` and `compare` stand in for the real ones in tests.
 */
export async function planImport({
  bytes,
  kind,
  fileName,
  limits = {},
  compareLimits = {},
  tableLimits,
  today,
  onProgress = () => {},
  translate = translatePlan,
  compare = compareWorkbook,
  view: viewLimits = VIEW_LIMITS,
}) {
  let rowsRead = 0;
  const { watch, long } = watcher(tableLimits, (rows) => {
    rowsRead = rows;
    onProgress({ stage: "reading", rowsRead, rowsCompared: 0 });
  });
  const csv = kind === "csv";
  const open = async (given, options) =>
    watch(await openWorkbook(given, options));
  const { plan, reading } = csv
    ? await analyseCsv(bytes, { fileName, limits, watch })
    : {
        plan: await analyseWorkbook(bytes, { fileName, limits, open }),
        reading: null,
      };
  if (plan.error) return { error: plan.error };
  const translation = safeTranslation(plan, translate);
  let suggestions = [];
  if (!csv && translation.tables.length > 1) {
    const book = await openWorkbook(bytes, limits);
    if (!book.error)
      suggestions = await suggestConnections(book, plan, translation);
  }
  let comparison = null;
  // A CSV file has no formulas, so nothing is worked out that could differ.
  if (!csv) {
    const counter = watcher(tableLimits, (rowsCompared) =>
      onProgress({ stage: "comparing", rowsRead, rowsCompared }),
    );
    onProgress({ stage: "comparing", rowsRead, rowsCompared: 0 });
    try {
      comparison = await compare(bytes, plan, translation, {
        ...compareLimits,
        ...(today === undefined ? {} : { today }),
        limits,
        open: async (given, options) =>
          counter.watch(await openWorkbook(given, options)),
      });
    } catch (failure) {
      // Out of memory ends the thread and never comes here.
      if (
        failure instanceof RangeError &&
        /memory|length/i.test(failure.message)
      )
        throw failure;
      comparison = null;
    }
  }
  const view = viewOf(
    {
      kind: csv ? "csv" : "workbook",
      fileName,
      plan,
      translation,
      comparison,
      suggestions,
      limits: limitsReached(plan, translation, tableLimits, long),
      reading,
    },
    viewLimits,
  );
  if (!view)
    return {
      error:
        "The file has more tables and columns than Atlas can plan at once. Split it into smaller files.",
    };
  /** Why there is no comparison of a file that has formulas; null when there is one. */
  view.comparisonError =
    !csv && !comparison
      ? "Atlas could not compare its results with the values Excel saved."
      : null;
  return { view, plan, translation };
}
