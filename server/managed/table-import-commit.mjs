import { randomUUID } from "node:crypto";
import { stringify } from "yaml";
import { importValue, isBlank } from "../../src/spec/table-import/columns.mjs";
import { analyseCsv, openCsv } from "../../src/spec/table-import/csv.mjs";
import {
  circlesOf,
  translatePlan,
} from "../../src/spec/table-import/formulas.mjs";
import { analyseWorkbook } from "../../src/spec/table-import/index.mjs";
import { KEY_PATTERN } from "../../src/spec/table-schema.mjs";
import { validateTable } from "../../src/spec/table-source.mjs";
import { openWorkbook } from "../../src/spec/xlsx/read-workbook.mjs";
import {
  limitsReached,
  safeTranslation,
  watcher,
} from "./table-import-plan.mjs";

/**
 * DG-592 slice D2: the tables of an Excel or CSV file and their rows, as one person chose them.
 * `readTables` runs in the import's worker thread (table-import-worker.mjs); it reads the file
 * again with the readers the plan came from, so nothing of the kept plan is trusted. No
 * database here: it hands over, one after another and each only after the one before has been
 * answered,
 *
 * - `made({ tables: [{ key, yaml }] })`: the definitions, before any row; it answers the store
 *   of each table, `{ [key]: storeId }`;
 * - `page({ storeId, count, rows, links })`: some rows of one table in the file's order, `rows`
 *   as the JSON of `[{ id, cells }]` and `links` as that of `[{ r, c, t, i }]` (row, column,
 *   store of the table it points to, row there).
 *
 * The worker gives the rows their ids: the same beginning for a table and the row's number at
 * the end. So a cell that names a row further on, or in a table that is not written yet, holds
 * the right id at once, and no row is written twice.
 *
 * A value that does not fit its column never stops anything: it is kept as typed, marked, and
 * counted. So is a name no row has, or more than one: it stays text. Names are looked up as the
 * comparison of the plan did (src/spec/table-import/compare.mjs), and what a cell shows is the
 * text of the file, to the letter.
 */

/** Rows a page; a page ends earlier when it holds this much text. */
export const COMMIT_PAGE = Object.freeze({
  rows: 1000,
  bytes: 4 * 1024 * 1024,
});
/** The longest a request with choices may list of each kind. */
export const CHOICES_MAX = Object.freeze({
  name: 200,
  leftOut: 1000,
  suggestions: 1000,
  dates: 1000,
  savedValues: 10_000,
});

/** The column that names a table's rows (`NAME_TYPES` in table-links.mjs). */
const NAME_TYPES = new Set(["text", "choice", "number", "date"]);
const WORKED_OUT = new Set(["formula", "lookup", "rollup"]);

/** What ends the work with a sentence for the person; it may name a sheet, never a value. */
export class ImportRefused extends Error {
  constructor(message) {
    super(message);
    this.name = "ImportRefused";
  }
}

const closed = (value, names) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).every((name) => names.includes(name));
const listed = (value, most, one) =>
  Array.isArray(value) && value.length <= most && value.every(one);
const isKey = (value) => typeof value === "string" && KEY_PATTERN.test(value);

/**
 * The person's choices as they are kept and compared, or null when they have another shape:
 * `{ name, leftOut, suggestions, dates, savedValues }`, the lists optional and sorted, each
 * entry once.
 */
export function readChoices(given) {
  if (
    !closed(given, ["name", "leftOut", "suggestions", "dates", "savedValues"])
  )
    return null;
  const {
    name,
    leftOut = [],
    suggestions = [],
    dates = [],
    savedValues = [],
  } = given;
  if (
    typeof name !== "string" ||
    !name.isWellFormed() ||
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f-\u009f]/.test(name) ||
    !name.trim() ||
    name.trim().length > CHOICES_MAX.name ||
    !listed(leftOut, CHOICES_MAX.leftOut, isKey) ||
    !listed(
      suggestions,
      CHOICES_MAX.suggestions,
      (one) =>
        closed(one, ["from", "column", "to"]) &&
        isKey(one.from) &&
        isKey(one.column) &&
        isKey(one.to),
    ) ||
    !listed(
      dates,
      CHOICES_MAX.dates,
      (one) =>
        closed(one, ["column", "order"]) &&
        Number.isSafeInteger(one.column) &&
        one.column >= 0 &&
        ["day-first", "month-first"].includes(one.order),
    ) ||
    !listed(
      savedValues,
      CHOICES_MAX.savedValues,
      (one) =>
        closed(one, ["table", "column"]) &&
        isKey(one.table) &&
        isKey(one.column),
    )
  )
    return null;
  const once = (list, tell) => [
    ...new Map(
      list.map((one) => [tell(one), one]).sort(([a], [b]) => (a < b ? -1 : 1)),
    ).values(),
  ];
  const choices = {
    name: name.trim(),
    leftOut: [...new Set(leftOut)].sort(),
    suggestions: once(
      suggestions.map(({ from, column, to }) => ({ from, column, to })),
      (s) => JSON.stringify([s.from, s.column, s.to]),
    ),
    dates: once(
      dates.map(({ column, order }) => ({ column, order })),
      (d) => JSON.stringify([d.column, d.order]),
    ),
    savedValues: once(
      savedValues.map(({ table, column }) => ({ table, column })),
      (s) => JSON.stringify([s.table, s.column]),
    ),
  };
  const columnsOnce = (list, tell) =>
    new Set(list.map(tell)).size === list.length;
  return columnsOnce(choices.dates, (d) => d.column) &&
    columnsOnce(choices.suggestions, (s) => `${s.from}.${s.column}`)
    ? choices
    : null;
}

/** The first column whose cells name the rows. */
const nameColumn = (columns) =>
  columns.find((column) => NAME_TYPES.has(column.type));
/**
 * A column that becomes a connection names its rows no longer. When another table points to
 * those rows by that name, the two cannot both be.
 */
function namesTaken(tables, links, suggestions) {
  for (const { from, column } of suggestions) {
    const table = tables.get(from);
    if (nameColumn(table.columns)?.key !== column) continue;
    if ([...links, ...suggestions].some((one) => one.to === from))
      return `${table.title} is named by its column ${table.columns.find((one) => one.key === column).label}, and another table points to it. So this column cannot be a connection itself.`;
  }
  return null;
}

/**
 * Whether the choices go with the kept plan (`viewOf`): null, or the sentence that says what
 * does not. Asked before anything is written, so the person can choose again. A kept list may
 * be cut; what it cannot answer, `readTables` refuses later.
 */
export function choicesRefused(view, choices) {
  const tables = new Map(
    view.tables.items.map((table) => [
      table.key,
      { ...table, columns: table.columns.items },
    ]),
  );
  const whole = (list) => list.count === list.items.length;
  const gone =
    "The choices do not go with this plan. Look at the plan again and repeat your choices.";
  const out = new Set(choices.leftOut);
  if (whole(view.tables) && [...out].some((key) => !tables.has(key)))
    return gone;
  const kept = [...tables.values()].filter((table) => !out.has(table.key));
  if (whole(view.tables) && !kept.length)
    return "Every table is left out. Choose at least one.";
  if (
    whole(view.suggestions) &&
    choices.suggestions.some(
      (one) =>
        out.has(one.from) ||
        out.has(one.to) ||
        !view.suggestions.items.some(
          (s) =>
            s.from === one.from && s.column === one.column && s.to === one.to,
        ),
    )
  )
    return gone;
  const undecided = view.csv?.columns;
  if (choices.dates.length) {
    if (!undecided) return gone;
    if (
      whole(undecided) &&
      choices.dates.some(
        ({ column }) =>
          !undecided.items.some(
            (one) => one.column === column && one.unclear === "dates",
          ),
      )
    )
      return gone;
  }
  for (const { table, column } of choices.savedValues) {
    const home = tables.get(table);
    if (!home || out.has(table)) {
      if (whole(view.tables)) return gone;
      continue;
    }
    const found = home.columns.find((one) => one.key === column);
    if (
      found
        ? !found.letter
        : whole(view.tables.items.find((t) => t.key === table).columns)
    )
      return gone;
  }
  if (choices.suggestions.every(({ from }) => tables.has(from))) {
    const taken = namesTaken(
      tables,
      view.connections.items.filter((one) => !out.has(one.from)),
      choices.suggestions,
    );
    if (taken) return taken;
  }
  const rows = kept.reduce((sum, table) => sum + table.rows, 0);
  for (const limit of view.limits.items) {
    if (limit.table !== null && out.has(limit.table)) continue;
    if (limit.code === "tables" && kept.length <= limit.most) continue;
    if (limit.code === "workspace-rows" && rows <= limit.most) continue;
    // Saved values in place of a formula may lift these; the file is asked again.
    if (
      ["links", "link-depth", "chain", "columns"].includes(limit.code) &&
      (choices.savedValues.length || out.size)
    )
      continue;
    return limit.words;
  }
  return null;
}

/** `definition` with `column` pointing to the table `to`. */
function pointing(definition, column, to) {
  return {
    ...definition,
    columns: definition.columns.map((one) =>
      one.key === column
        ? { key: one.key, label: one.label, type: "link", table: `ws/${to}` }
        : one,
    ),
  };
}

/** The table format takes `ws/<some words>` while a table has no id yet. */
const withPlaceholders = (definition) => ({
  ...definition,
  columns: definition.columns.map((column) =>
    column.table
      ? { ...column, table: column.table.replace(/^ws\/([a-z]+)$/, "ws/<$1>") }
      : column,
  ),
});

/** `definition` without the colours that broke; anything else the format refuses ends the import. */
function checked(definition) {
  let now = definition;
  for (;;) {
    const problems = validateTable(withPlaceholders(now));
    if (!problems.length) return now;
    const colours = new Set(
      problems.flatMap(({ path }) => {
        const at = /^colours\[(\d+)\]/.exec(path ?? "");
        return at ? [Number(at[1])] : [];
      }),
    );
    if (!colours.size)
      throw new ImportRefused(
        `Atlas does not take the table ${now.title}: ${problems[0].message}`,
      );
    const left = now.colours.filter((_, at) => !colours.has(at));
    const { colours: _gone, ...rest } = now;
    now = left.length ? { ...rest, colours: left } : rest;
  }
}

/** The plan with saved values in place of the chosen formulas, and the definitions chosen. */
export function chosenTables(plan, choices, translate = translatePlan) {
  const tables = new Map(plan.tables.map((table) => [table.key, table]));
  const gone = () =>
    new ImportRefused("The choices do not go with what the file holds.");
  const out = new Set(choices.leftOut);
  for (const key of out) if (!tables.has(key)) throw gone();
  const saved = new Set();
  for (const { table, column } of choices.savedValues) {
    const found = tables.get(table)?.columns.find((one) => one.key === column);
    if (!found || out.has(table)) throw gone();
    saved.add(found);
  }
  const own = {
    ...plan,
    tables: plan.tables.map((table) => ({
      ...table,
      columns: table.columns.map((column) =>
        saved.has(column) ? { ...column, formula: null } : column,
      ),
    })),
  };
  const translation = safeTranslation(own, (given) =>
    translate(given, { leave: out }),
  );
  let definitions = translation.tables.filter(({ key }) => !out.has(key));
  if (!definitions.length)
    throw new ImportRefused("Every table is left out. Choose at least one.");
  const made = new Map(
    definitions.map(({ key, definition }) => [key, definition]),
  );
  for (const { from, column, to } of choices.suggestions) {
    const at = made.get(from)?.columns.find((one) => one.key === column);
    if (!at || !made.has(to) || from === to) throw gone();
    // A formula uses it already.
    if (at.type === "link" && at.table === `ws/${to}`) continue;
    if (!["text", "choice"].includes(at.type)) throw gone();
  }
  const links = definitions.flatMap(({ key, definition }) =>
    definition.columns
      .filter((one) => one.type === "link")
      .map((one) => ({ from: key, to: one.table.slice(3) })),
  );
  const taken = namesTaken(made, links, choices.suggestions);
  if (taken) throw new ImportRefused(taken);
  for (const { from, column, to } of choices.suggestions)
    made.set(from, pointing(made.get(from), column, to));
  definitions = definitions.map(({ key }) => ({
    key,
    definition: checked(made.get(key)),
  }));
  if (circlesOf(definitions).size)
    throw new ImportRefused(
      "With these connections a calculated column would read itself. Leave one connection out.",
    );
  return { plan: own, translation: { ...translation, tables: definitions } };
}

// `textKey` and `rowKey` of src/spec/table-import/compare.mjs.
const askedKey = (text) => text.trim().toLowerCase();
const ownKey = (name) => name.replace(/^ +| +$/g, "").toLowerCase();

/** PostgreSQL's jsonb takes neither NUL nor half a surrogate pair. */
const safe = (value) =>
  typeof value === "string"
    ? value.toWellFormed().replaceAll("\u0000", "\ufffd")
    : value;

/** `cell` of `column` as `{ value, fits }`, its text safe to store; null when it is empty. */
function valueOf(cell, column) {
  const { value, fits } = importValue(cell, column);
  return value === null || value === "" ? null : { value: safe(value), fits };
}

const TWICE = -1;

/** Ids that share their beginning and count up; still of the version and variant of any other. */
function rowIds() {
  const start = randomUUID().slice(0, 28);
  return (ordinal) => `${start}${ordinal.toString(16).padStart(8, "0")}`;
}

/** What is written of each table: its columns by place on the sheet, and its counter. */
function layout(plan, definitions) {
  const planned = new Map(plan.tables.map((table) => [table.key, table]));
  return new Map(
    definitions.map(({ key, definition }) => {
      const own = planned.get(key);
      const made = new Map(definition.columns.map((one) => [one.key, one]));
      const columns = new Map(
        own.columns.map((column) => {
          const into = made.get(column.key);
          return [
            column.column,
            {
              key: column.key,
              facts: column,
              written: Boolean(into) && !WORKED_OUT.has(into.type),
              to: into?.type === "link" ? into.table.slice(3) : null,
            },
          ];
        }),
      );
      const name = nameColumn(definition.columns);
      return [
        key,
        {
          key,
          own,
          columns,
          name: name ? name.key : null,
          names: null,
          id: rowIds(),
          count: 0,
        },
      ];
    }),
  );
}

/** Calls `each(table, row, ordinal)` for every row of `tables`, in the file's order. */
async function eachRow(book, tables, each) {
  const sheets = Map.groupBy(tables, (table) => table.own.sheetIndex);
  for (const [index, here] of sheets) {
    const open = here.filter((table) => table.own.rows.first !== null);
    if (!open.length) continue;
    const counts = new Map(open.map((table) => [table, 0]));
    const read = await book.readSheet(index, {
      batchRows: 1000,
      async onRows(rows) {
        for (const row of rows)
          for (const table of open) {
            const { first, last } = table.own.rows;
            if (row.row < first || row.row > last) continue;
            // An empty row is no row of the table.
            if (
              !row.cells.some(
                (cell) => table.columns.has(cell.column) && !isBlank(cell),
              )
            )
              continue;
            const ordinal = counts.get(table) + 1;
            counts.set(table, ordinal);
            const wait = each(table, row, ordinal);
            if (wait) await wait;
          }
      },
    });
    if (read.error) throw new ImportRefused(read.error);
  }
}

/** The names of the tables others point to: name to the row's number, or `TWICE`. */
async function collectNames(book, tables) {
  const wanted = new Set();
  for (const table of tables.values())
    for (const { to } of table.columns.values()) if (to) wanted.add(to);
  const targets = [...wanted].map((key) => tables.get(key));
  for (const table of targets) table.names = new Map();
  await eachRow(book, targets, (table, row, ordinal) => {
    for (const cell of row.cells) {
      const column = table.columns.get(cell.column);
      if (!column || column.key !== table.name) continue;
      const found = valueOf(cell, column.facts);
      const key = found ? ownKey(String(found.value)) : "";
      if (key) table.names.set(key, table.names.has(key) ? TWICE : ordinal);
    }
  });
}

/**
 * The bytes PostgreSQL counts for a row's cells: their JSON, with a space after each colon and
 * each comma between entries.
 */
const textBytes = (cells, entries, inner) =>
  Buffer.byteLength(JSON.stringify(cells)) +
  Math.max(0, 2 * entries - 1) +
  inner;

/**
 * Reads the file as chosen and hands it over (see the module comment). Returns
 * `{ error }`, a plain sentence, or `{ counts: { tables, rows, kept, missing, twice } }`:
 * `kept`, the cells whose value does not fit their column; `missing` and `twice`, the cells
 * that name no row, or several.
 */
export async function readTables({
  bytes,
  kind,
  fileName,
  choices,
  limits = {},
  tableLimits,
  pageSize = COMMIT_PAGE,
  made,
  page,
  translate = translatePlan,
}) {
  const csv = kind === "csv";
  const { watch, long } = watcher(tableLimits, () => {});
  const dateOrders = choices.dates;
  const { plan: found } = csv
    ? await analyseCsv(bytes, { fileName, limits, dateOrders, watch })
    : {
        plan: await analyseWorkbook(bytes, {
          fileName,
          limits,
          open: async (given, options) =>
            watch(await openWorkbook(given, options)),
        }),
      };
  if (found.error) return { error: found.error };
  try {
    const { plan, translation } = chosenTables(found, choices, translate);
    const [over] = limitsReached(plan, translation, tableLimits, long);
    if (over) return { error: over.words };
    const stores = await made({
      tables: translation.tables.map(({ key, definition }) => ({
        key,
        yaml: stringify(definition, { lineWidth: 0 }),
      })),
    });
    const book = csv
      ? await openCsv(bytes, {
          ...limits,
          sheetName: found.sheets[0]?.name,
          dateOrders,
        })
      : await openWorkbook(bytes, limits);
    if (book.error) return { error: book.error };
    const tables = layout(plan, translation.tables);
    await collectNames(book, tables);
    const counts = {
      tables: tables.size,
      rows: 0,
      kept: 0,
      missing: 0,
      twice: 0,
    };
    let held = null;
    const send = async () => {
      const { table, rows, links } = held;
      held = null;
      counts.rows += rows.length;
      await page({
        storeId: stores[table.key],
        count: rows.length,
        rows: `[${rows.join(",")}]`,
        links: `[${links.join(",")}]`,
      });
    };
    await eachRow(book, [...tables.values()], (table, row, ordinal) => {
      const cells = {};
      const links = [];
      const id = table.id(ordinal);
      let entries = 0;
      let inner = 0;
      for (const cell of row.cells) {
        const column = table.columns.get(cell.column);
        if (!column?.written) continue;
        const value = valueOf(cell, column.facts);
        if (!value) continue;
        if (column.to) {
          const text = String(value.value);
          const asked = askedKey(text);
          // Nothing but spaces: no name, and no text a connection can hold.
          if (!asked) continue;
          const to = tables.get(column.to);
          const at = to.names.get(asked);
          if (at === undefined) counts.missing += 1;
          else if (at === TWICE) counts.twice += 1;
          if (at > 0) {
            const target = to.id(at);
            cells[column.key] = [{ id: target, t: text }];
            links.push(
              JSON.stringify({
                r: id,
                c: column.key,
                t: stores[column.to],
                i: target,
              }),
            );
            inner += 3;
          } else {
            cells[column.key] = [{ t: text }];
            inner += 1;
          }
        } else if (value.fits) cells[column.key] = value.value;
        else {
          cells[column.key] = { v: value.value, bad: true };
          counts.kept += 1;
          inner += 3;
        }
        entries += 1;
      }
      const size = textBytes(cells, entries, inner);
      if (size > tableLimits.bytesPerRow)
        throw new ImportRefused(
          `Row ${row.row + 1} on ${table.own.sheet} holds more text than one row here can hold.`,
        );
      const add = () => {
        held ??= { table, rows: [], links: [], bytes: 0 };
        held.rows.push(JSON.stringify({ id, cells }));
        held.links.push(...links);
        held.bytes += size;
        if (held.rows.length >= pageSize.rows || held.bytes >= pageSize.bytes)
          return send();
      };
      // Tables beside each other on a sheet take turns; a page is of one of them.
      return held && held.table !== table ? send().then(add) : add();
    });
    if (held) await send();
    return { counts };
  } catch (failure) {
    if (failure instanceof ImportRefused) return { error: failure.message };
    throw failure;
  }
}
