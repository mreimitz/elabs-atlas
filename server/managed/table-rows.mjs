import { prepared } from "./statement-names.mjs";
import { movedSql, shownSql } from "./table-answer-scope.mjs";
import { randomUUID } from "node:crypto";
import { serialToDateSql, toSql } from "../../src/spec/formula/to-sql.mjs";
import { dateToSerial } from "../../src/spec/formula/values.mjs";

/**
 * DG-584: the row store of user tables (migration 149; draft contract of
 * RS-45, section 4.2). A table's rows live in `table_rows`, beside its
 * definition in revisions; every change is appended to `table_row_changes`
 * under the store's gapless `change_seq`.
 *
 * Every function takes `db`, anything with `query(text, values)` answering
 * `{ rows }`: a store transaction (`tx`) or a pg client or pool.
 *
 * Writes (`addRows`, `setRows`, `deleteRows`, `removeColumnCells`) are each
 * ONE guarded statement: in one round trip it takes the policy queue lock
 * shared and the policy row FOR SHARE (as every store transaction has since
 * DG-582, `policyLockStatement` in postgres.mjs), rechecks the policy epoch
 * the caller decided at, the caller's session or API key, the person and the
 * table's document (not in the Trash), locks the store and then the rows,
 * compares row versions, checks the limits of the contract, section 4.5, and
 * writes the rows and their changes. Lock order is always policy row, store,
 * rows (by id), so two writers never wait for each other in a cycle. Run on a
 * pool it is its own transaction; run inside a store transaction it rechecks
 * what that transaction already holds.
 *
 * Reads never fail on a value that does not fit its column: sums and filters
 * skip it and count it (`marked`). Whole-table reads (a filter, a sort, a
 * sum) switch off nested-loop joins and JIT (contract, section 4.2). Those
 * are planner settings, so they must be in force before the statement is
 * planned: given a pool, the read takes a connection and runs in a read-only
 * transaction of its own; given a transaction, it sets them for the rest of
 * that transaction. A whole-table read on a bare connection outside a
 * transaction (where the settings would end with their own statement) is
 * refused with `invalid-input`, never run with the settings off.
 *
 * Errors are `TableRowsError` with a `code`: `cell-changed` (409; `details`
 * names each row's current value and its author), `capacity-exceeded` (429;
 * `details.limit` names the limit), `policy-changed` (decide again with the
 * current epoch and retry; `details.epoch` is a hint only, see `refused`),
 * `credential-revoked`, `table-gone`, `unknown-column`, `invalid-input`,
 * `already-answered` (DG-590: this person has answered this form),
 * `own-hidden-answer` (DG-590: the rows hold the actor's own answer of a form
 * that hides names; `details.rows` counts them, and only the actor is told),
 * `position-exhausted` (no position fits between two neighbours any more;
 * renumber the table's positions), `transaction-retry-required` (a lock
 * wait or statement timed out, or a serialization failure; `cause` holds
 * the database error; retry the whole call).
 *
 * The workspace row limit (`rowsPerWorkspace`) is approximate: each write
 * sums the workspace's stores without locking them, so two writers adding
 * to different tables at the same moment can pass it together by up to one
 * call's rows each. The per-table limits are exact (the store row is
 * locked).
 */

/**
 * The limits of the contract, section 4.5, as operator settings, and (DG-594)
 * how much one restore (table-history.mjs) may read and write: the changes it
 * reads, the bytes it reads (the JSON text of their cells, both sides, and of
 * the current cells of the rows they touch) and the rows it writes. DG-586:
 * the links one cell holds, the link columns of a table, how many links deep
 * a value is looked up, and the tables one chain of links reaches.
 */
export const TABLE_LIMIT_DEFAULTS = Object.freeze({
  rowsPerTable: 1_000_000,
  bytesPerTable: 1_000_000_000,
  bytesPerRow: 32 * 1024,
  charactersPerCell: 10_000,
  rowsPerWorkspace: 10_000_000,
  changesPerRestore: 50_000,
  rowsPerRestore: 5_000,
  bytesPerRestore: 100_000_000,
  linksPerCell: 200,
  linkColumnsPerTable: 20,
  linkDepth: 3,
  tablesPerChain: 20,
});
/** The environment variable that overrides each limit. */
export const TABLE_LIMIT_SETTINGS = Object.freeze({
  rowsPerTable: "ATLAS_TABLE_ROWS_PER_TABLE",
  bytesPerTable: "ATLAS_TABLE_BYTES_PER_TABLE",
  bytesPerRow: "ATLAS_TABLE_BYTES_PER_ROW",
  charactersPerCell: "ATLAS_TABLE_CHARACTERS_PER_CELL",
  rowsPerWorkspace: "ATLAS_TABLE_ROWS_PER_WORKSPACE",
  changesPerRestore: "ATLAS_TABLE_CHANGES_PER_RESTORE",
  rowsPerRestore: "ATLAS_TABLE_ROWS_PER_RESTORE",
  bytesPerRestore: "ATLAS_TABLE_BYTES_PER_RESTORE",
  linksPerCell: "ATLAS_TABLE_LINKS_PER_CELL",
  linkColumnsPerTable: "ATLAS_TABLE_LINK_COLUMNS_PER_TABLE",
  linkDepth: "ATLAS_TABLE_LINK_DEPTH",
  tablesPerChain: "ATLAS_TABLE_TABLES_PER_CHAIN",
});
/**
 * Characters of a text that decide its sort order (readPage), and the
 * longest sort value a keyset cursor holds: a cut text, or a number or date
 * as text. Bounds a sealed cursor under its 4,096 characters at any text.
 */
export const SORT_TEXT_CHARS = 256;
const SORT_VALUE_CHARS = 512;
/** Rows one write call takes (contract, section 6.2). */
export const ROWS_PER_CALL = 500;
/** Rows one page holds at most, and by default. */
export const PAGE_MAX = 200;
export const PAGE_DEFAULT = 100;
/**
 * DG-585 (gap G1): rows one read by id names at most. Below PAGE_MAX because
 * the ids ride in the request target, which the server caps at 4096
 * characters (http.mjs `requestPath`): 100 ids with encoded commas fit.
 */
export const ROWS_BY_ID_MAX = 100;
/** The column types whose cells the row store keeps as typed. */
export const PLAIN_COLUMN_TYPES = Object.freeze([
  "text",
  "number",
  "date",
  "check",
  "choice",
  "person",
]);
/**
 * DG-586: the column types the row store writes: the plain ones and `link`.
 * A link cell is kept as `[{ id?, t }]` (`fitLink`); `table_links` is its
 * index for the other direction, written in the same statement as the
 * cells and rebuildable from them (`rebuildLinks`). Lookups and rollups are
 * never stored: they are worked out when read.
 */
export const STORED_COLUMN_TYPES = Object.freeze([
  ...PLAIN_COLUMN_TYPES,
  "link",
]);
export const VIA = Object.freeze(["browser", "mcp", "form", "import"]);
/** The key under which a change records a row's position. */
export const POSITION_KEY = "@position";
/**
 * The key under which a private form answer's change says it is one
 * (DG-594, DG-615): a deleted row's privacy lives nowhere else, so every
 * change written for a private answer carries `"@private": true`, and a
 * table restore never adds such a row back (table-history.mjs).
 */
export const PRIVATE_KEY = "@private";
/** SQL: the mark for a change of the row `alias` (`.private`), or `{}`. */
const privateMark = (alias) =>
  `CASE WHEN ${alias}.private THEN jsonb_build_object('${PRIVATE_KEY}', true) ELSE '{}'::jsonb END`;
/**
 * The key under which a delete's change records who added the row (its
 * `created_by`, DG-585): an undelete gives the row back to them even when
 * the log no longer holds the row's add (pruned after 90 days). Never a
 * cell: history lists only column keys, and an undelete takes only those.
 */
export const CREATOR_KEY = "@by";
/** SQL: the creator mark for a delete of the row `alias` (`.created_by`), or `{}`. */
const creatorMark = (alias) =>
  `CASE WHEN ${alias}.created_by IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('${CREATOR_KEY}', ${alias}.created_by::text) END`;
/**
 * The key under which each side of a change says which of its columns were
 * Person columns when it was written (DG-593). A cell holds only a person's
 * id, and a text may look like one, so nothing but this tells later whether a
 * logged value is a person:
 * - `{ who: true }`: `who` was a Person column, every column not named was
 *   none; `{ who: null }`: nobody knows, the cell was left from a column the
 *   definition no longer had;
 * - `null` in place of the object: not known for any column;
 * - no such key: a change written before the mark existed.
 * "Not known" is never read as "no person" (table-person-history.mjs). Never
 * a cell, and never sent to anyone: every reader takes column keys only.
 */
export const PERSON_KEY = "@person";
/**
 * DG-593: whether the store `alias` is a copy of plain values: what a table in
 * Public shows of tables its readers may not open (`source`, with a
 * `source_document_id` the fixed copy of a chart) and its totals (`numbers`).
 * An entry of `table_links` under one is never a link. It is an origin: the row
 * of another table that a cell was worked out with, for `emptyCopiedCells`.
 * Only a table's own store, the fixed copy of a whole table and the rows of an
 * import that wait to be a table hold links. Migration 187 makes the same test.
 */
export const holdsOrigins = (alias) => `${alias}.kind IN ('source', 'numbers')`;

/** The keys of the Person columns among `columns`. */
const personKeys = (columns) =>
  columns.filter(({ type }) => type === "person").map((column) => column.key);
/** SQL: the mark's entries for the columns `keys` (a text[]) for which `has` holds of `pk.k`. */
const peopleIn = (keys, has) =>
  `COALESCE((SELECT jsonb_object_agg(pk.k, true) FROM unnest(${keys}) AS pk(k) WHERE ${has}), '{}'::jsonb)`;
const personMark = (entries) =>
  `jsonb_build_object('${PERSON_KEY}', ${entries})`;
/** SQL: the mark of a change nobody can tell the types of. */
const NO_TYPES = personMark("NULL::jsonb");
/**
 * SQL: the mark of a whole row's `cells`, which may hold what a removed column
 * left: known for the definition's `columns`, and for none without them.
 */
function rowMark(bind, columns, cells) {
  if (columns == null) return NO_TYPES;
  const known = `${bind(columns.map((column) => key(column?.key)))}::text[]`;
  const people = `${bind(personKeys(columns))}::text[]`;
  const left = `COALESCE((SELECT jsonb_object_agg(ck.k, NULL::text) FROM jsonb_object_keys(${cells}) AS ck(k) WHERE ck.k <> ALL(${known})), '{}'::jsonb)`;
  return personMark(`${peopleIn(people, `${cells} ? pk.k`)} || ${left}`);
}

export class TableRowsError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.name = "TableRowsError";
    this.code = code;
    this.details = details;
  }
}

const invalid = (reason) => new TableRowsError("invalid-input", { reason });

/**
 * DG-593: what ends a try of a write whose ground moved while it waited, with
 * nothing written. `repeatOnTypeChange` (table-type-check.mjs) knows it by
 * `typesChanged` and does the whole write again; a caller sees it only when
 * every try met another change. `people` and `texts` are for `asSent`.
 */
export function startAgain() {
  return Object.assign(new TableRowsError("transaction-retry-required"), {
    typesChanged: true,
    people: [],
    texts: [],
  });
}
/** PostgreSQL errors a caller retries: serialization, deadlock, lock and statement timeouts. */
const RETRY_CODES = ["40001", "40P01", "55P03", "57014"];

/**
 * Runs one statement; a retryable database error becomes
 * `transaction-retry-required` with the database error as `cause` (the
 * shape postgres.mjs gives its own, `storeError`), so a caller on a pool
 * never sees a raw SQLSTATE.
 */
export async function runStatement(db, text, values) {
  try {
    return await db.query(text, values);
  } catch (error) {
    if (RETRY_CODES.includes(error?.code)) {
      const mapped = new TableRowsError("transaction-retry-required", {
        sqlstate: error.code,
      });
      mapped.cause = error;
      throw mapped;
    }
    throw error;
  }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const DECIMAL = /^-?\d{1,500}(?:\.\d{1,500})?$/;
/** The most fraction digits a position has (DECIMAL above). */
const POSITION_SCALE_MAX = 500;
const NUMBER_TEXT = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * The limits from the environment (`TABLE_LIMIT_SETTINGS`), each a positive
 * whole number, else the default. A malformed setting throws, so a typo never
 * lifts a limit.
 */
export function tableLimits(env = {}) {
  const limits = { ...TABLE_LIMIT_DEFAULTS };
  for (const [name, variable] of Object.entries(TABLE_LIMIT_SETTINGS)) {
    const raw = env[variable];
    if (raw === undefined || raw === "") continue;
    if (!/^[1-9]\d{0,15}$/.test(raw) || !Number.isSafeInteger(Number(raw)))
      throw new TypeError(`${variable} is a positive whole number.`);
    limits[name] = Number(raw);
  }
  return Object.freeze(limits);
}

function checkLimits(limits) {
  for (const name of Object.keys(TABLE_LIMIT_DEFAULTS))
    if (!Number.isSafeInteger(limits?.[name]) || limits[name] < 1)
      throw invalid(`limit ${name}`);
  return limits;
}

const uuid = (value, what) => {
  if (typeof value !== "string" || !UUID.test(value)) throw invalid(what);
  return value.toLowerCase();
};
const key = (value) => {
  if (typeof value !== "string" || !KEY.test(value)) throw invalid("key");
  return value;
};
/** A validated column key as an SQL literal (it holds no quote). */
const lit = (k) => `'${key(k)}'`;

/**
 * The columns by key. A link column (DG-586) is written only with
 * `targetStoreId`, the store of the table it points to (null while that
 * table has no rows): a write keeps `table_links` in step with its cells.
 */
function columnMap(columns) {
  if (!Array.isArray(columns)) throw invalid("columns");
  const map = new Map();
  for (const column of columns) {
    key(column?.key);
    if (!STORED_COLUMN_TYPES.includes(column.type)) throw invalid("type");
    if (column.type === "link" && column.targetStoreId !== null)
      uuid(column.targetStoreId, "link store");
    if (map.has(column.key)) throw invalid("duplicate column");
    map.set(column.key, column);
  }
  return map;
}

/** DG-586: the link columns of `map`, `[{ key, target }]` (target: a store id or null). */
const linkColumns = (map) =>
  [...map.values()]
    .filter((column) => column.type === "link")
    .map((column) => ({
      key: column.key,
      target:
        column.targetStoreId == null
          ? null
          : column.targetStoreId.toLowerCase(),
    }));

/**
 * DG-586: the value a link cell stores for `value`: `undefined` for an
 * empty cell, else `[{ id?, t }]` in the order given, each a linked row's id
 * with the text it is linked by, or the text alone for a name not linked to
 * a row (kept, counted as marked). `value` is one entry or (any column) a
 * list of them; an entry is `{ id, text? }` (or the stored `{ id, t }`), or
 * a text. `p: true` marks a text Atlas took from the linked table, which only
 * someone who can open that table is answered; the `deleted` mark of an
 * answered entry is accepted and never stored. A column without `many: true` takes at most one entry
 * (`invalid-input`, reason `many`); a row named twice in one cell is
 * `invalid-input` (`duplicate link`); more than `linksPerCell` entries, or
 * a text longer than `charactersPerCell`, is `capacity-exceeded`. Whether
 * each id names a row of the linked table is checked by the write
 * (`linkSql`), never here.
 */
export function fitLink(column, value, limits = TABLE_LIMIT_DEFAULTS) {
  if (value === null || value === undefined || value === "") return undefined;
  const list = Array.isArray(value) ? value : [value];
  if (!list.length) return undefined;
  if (list.length > limits.linksPerCell)
    throw new TableRowsError("capacity-exceeded", {
      limit: "linksPerCell",
      max: limits.linksPerCell,
    });
  if (column.many !== true && list.length > 1) throw invalid("many");
  const seen = new Set();
  const out = list.map((entry) => {
    let id = null;
    let text;
    if (typeof entry === "string") text = entry;
    else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      for (const k of Object.keys(entry))
        if (!["id", "text", "t", "p", "deleted"].includes(k))
          throw invalid("link");
      if (entry.id != null) id = uuid(entry.id, "link");
      text = entry.text ?? entry.t ?? "";
    } else throw invalid("link");
    if (typeof text !== "string") throw invalid("link");
    if (text.length > limits.charactersPerCell)
      throw new TableRowsError("capacity-exceeded", {
        limit: "charactersPerCell",
        max: limits.charactersPerCell,
      });
    if (id === null) {
      if (!text.trim()) throw invalid("link");
      return { t: text, ...(entry?.p === true ? { p: true } : {}) };
    }
    if (seen.has(id)) throw invalid("duplicate link");
    seen.add(id);
    return { id, t: text, ...(entry.p === true ? { p: true } : {}) };
  });
  return out;
}

function validDate(text) {
  const m = DATE.exec(text);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return (
    y >= 1 &&
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d
  );
}

/**
 * The value a cell stores for `value` in `column`: `undefined` for an empty
 * cell (the key leaves `cells`), the typed value when it fits, else
 * `{ v: <as typed>, bad: true }` (kept, never refused, counted as marked). A
 * cell longer than `charactersPerCell` is refused with `capacity-exceeded`.
 */
export function fitCell(column, value, limits = TABLE_LIMIT_DEFAULTS) {
  if (column?.type === "link") return fitLink(column, value, limits);
  let typed = false;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    if (value.bad !== true || !("v" in value)) throw invalid("cell value");
    value = value.v;
    typed = true;
  }
  if (value === null || value === undefined || value === "") return undefined;
  if (!["string", "number", "boolean"].includes(typeof value))
    throw invalid("cell value");
  if (typeof value === "number" && !Number.isFinite(value))
    throw invalid("cell value");
  if (String(value).length > limits.charactersPerCell)
    throw new TableRowsError("capacity-exceeded", {
      limit: "charactersPerCell",
      max: limits.charactersPerCell,
    });
  const bad = { v: value, bad: true };
  // Kept as a text that fits no person: it stays one, whatever it looks like.
  if (column.type === "person" && typed) return bad;
  switch (column.type) {
    case "text":
      return String(value);
    case "number":
      if (typeof value === "number") return value;
      if (typeof value === "string" && NUMBER_TEXT.test(value.trim())) {
        const n = Number(value.trim());
        if (Number.isFinite(n)) return n;
      }
      return bad;
    case "date":
      return typeof value === "string" && validDate(value) ? value : bad;
    case "check":
      return typeof value === "boolean" ? value : bad;
    case "choice":
      return typeof value === "string" &&
        Array.isArray(column.options) &&
        column.options.includes(value)
        ? value
        : bad;
    case "person":
      return typeof value === "string" && UUID.test(value)
        ? value.toLowerCase()
        : bad;
    default:
      throw invalid("type");
  }
}

/**
 * `cells` (key to value as given) checked against `columns`: `set` holds the
 * stored values, `clear` the keys made empty, `marked` how many values were
 * kept as typed because they do not fit (DG-586: a link cell holding a name
 * not linked to a row counts once).
 */
export function prepareCells(columns, cells, limits = TABLE_LIMIT_DEFAULTS) {
  if (!cells || typeof cells !== "object" || Array.isArray(cells))
    throw invalid("cells");
  const map = columns instanceof Map ? columns : columnMap(columns);
  const set = {};
  const clear = [];
  let marked = 0;
  for (const [k, value] of Object.entries(cells)) {
    const column = map.get(k);
    if (!column) throw new TableRowsError("unknown-column", { key: k });
    const stored = fitCell(column, value, limits);
    if (stored === undefined) clear.push(k);
    else {
      set[k] = stored;
      if (Array.isArray(stored)) {
        if (stored.some((entry) => !entry.id)) marked++;
      } else if (stored && typeof stored === "object") marked++;
    }
  }
  return { set, clear, marked };
}

// --- positions --------------------------------------------------------------

function parseDecimal(text) {
  if (typeof text !== "string" || !DECIMAL.test(text))
    throw invalid("position");
  const negative = text.startsWith("-");
  const [whole, fraction = ""] = text.replace("-", "").split(".");
  const value = BigInt(whole + fraction) * (negative ? -1n : 1n);
  return { value, scale: fraction.length };
}
const scaled = ({ value, scale }, to) => value * 10n ** BigInt(to - scale);
function formatDecimal(value, scale) {
  const negative = value < 0n;
  let digits = (negative ? -value : value).toString().padStart(scale + 1, "0");
  let whole = digits.slice(0, digits.length - scale);
  let fraction = digits.slice(digits.length - scale).replace(/0+$/, "");
  const text = fraction ? `${whole}.${fraction}` : whole;
  return negative && text !== "0" ? `-${text}` : text;
}

/**
 * A position strictly between `before` and `after` (decimal strings, either
 * null for an end), exact: a row moves with one write of its position.
 */
export function positionBetween(before, after) {
  if (before == null && after == null) return "1";
  if (before == null) {
    const b = parseDecimal(after);
    return formatDecimal(b.value - 10n ** BigInt(b.scale), b.scale);
  }
  const a = parseDecimal(before);
  if (after == null)
    return formatDecimal(a.value + 10n ** BigInt(a.scale), a.scale);
  const b = parseDecimal(after);
  const scale = Math.max(a.scale, b.scale);
  const low = scaled(a, scale),
    high = scaled(b, scale);
  if (low >= high) throw invalid("position order");
  const sum = low + high;
  if (sum % 2n === 0n) return formatDecimal(sum / 2n, scale);
  // Each insert into one gap adds at most one digit; after about 500 in the
  // same gap no position is left between the two neighbours.
  if (scale + 1 > POSITION_SCALE_MAX)
    throw new TableRowsError("position-exhausted");
  return formatDecimal(sum * 5n, scale + 1);
}

// --- SQL pieces -----------------------------------------------------------------

function binder() {
  const values = [];
  const bind = (value) => {
    values.push(value);
    return `$${values.length}`;
  };
  return { values, bind };
}

/**
 * How a cell of `type` reads in SQL, given the cell expression `c`: `fit`
 * (the value has the column's type), `value` (the typed value, null when it
 * does not fit or is empty), `notFit` (present and not of the type), `cast`
 * and `floor` (the type's lowest value, for keyset comparisons).
 */
export function typedCell(c, type) {
  let fit, value, cast, floor;
  switch (type) {
    case "number":
      fit = `jsonb_typeof(${c})='number'`;
      value = `(${c}#>>'{}')::numeric`;
      cast = "numeric";
      floor = "'-Infinity'::numeric";
      break;
    case "date":
      fit = `(jsonb_typeof(${c})='string' AND (${c}#>>'{}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND pg_input_is_valid(${c}#>>'{}','date'))`;
      value = `(${c}#>>'{}')::date`;
      cast = "date";
      floor = "'-infinity'::date";
      break;
    case "check":
      fit = `jsonb_typeof(${c})='boolean'`;
      value = `(${c}='true'::jsonb)`;
      cast = "boolean";
      floor = "false";
      break;
    case "text":
    case "choice":
    case "person":
      fit = `jsonb_typeof(${c})='string'`;
      value = `(${c}#>>'{}')`;
      cast = "text";
      floor = "''";
      break;
    default:
      throw invalid("type");
  }
  return {
    fit,
    value: `(CASE WHEN ${fit} THEN ${value} END)`,
    notFit: `(${c} IS NOT NULL AND NOT ${fit})`,
    cast,
    floor,
  };
}

const FILTER_OPS = {
  text: ["is", "is-not", "contains", "empty", "not-empty"],
  choice: ["is", "is-not", "empty", "not-empty"],
  person: ["is", "is-not", "empty", "not-empty"],
  check: ["is", "empty", "not-empty"],
  number: ["is", "is-not", "lt", "lte", "gt", "gte", "empty", "not-empty"],
  date: ["is", "is-not", "lt", "lte", "gt", "gte", "empty", "not-empty"],
};
/** Whether `filterSql` takes the condition `item` on a stored `column`; a link is filtered as text. */
export function filterFits(item, column) {
  const as =
    column.type === "link" ? { key: column.key, type: "text" } : column;
  if (!FILTER_OPS[as.type].includes(item.op)) return false;
  if (item.op === "empty" || item.op === "not-empty") return true;
  const stored = fitCell(as, item.value);
  return stored !== undefined && typeof stored !== "object";
}
const COMPARE = { lt: "<", lte: "<=", gt: ">", gte: ">=" };

/**
 * DG-585 "is me": the filter value that names the person reading. On a person
 * column with `is` or `is-not` it stands for the caller's person, resolved on
 * every read, so a view saved for everyone with it shows each reader their
 * own rows. On any other column it is the plain text "@me".
 */
export const FILTER_ME = "@me";

/**
 * `filter` with `@me` on person columns (`is`, `is-not`) replaced by
 * `personId`, the caller's subject id. Null when a condition names `@me` and
 * the caller has no person: the read then answers no rows, never the rows
 * without that condition.
 */
export function resolveFilterMe(filter, columns, personId) {
  if (!Array.isArray(filter)) return filter;
  const people = new Set(
    columns.filter((column) => column.type === "person").map((c) => c.key),
  );
  const me =
    typeof personId === "string" && UUID.test(personId)
      ? personId.toLowerCase()
      : null;
  let nobody = false;
  const resolved = filter.map((item) => {
    if (
      item?.value !== FILTER_ME ||
      !people.has(item.key) ||
      (item.op !== "is" && item.op !== "is-not")
    )
      return item;
    if (me === null) nobody = true;
    return { ...item, value: me };
  });
  return nobody ? null : resolved;
}

/**
 * The WHERE conditions of `filter` ([{ key, op, value }], all must hold) and
 * the condition "a filtered cell does not fit" (null without filter). A cell
 * that does not fit matches no comparison: it is skipped, and counted
 * through `notFit`.
 */
function filterSql(filter, columns, bind, fx = null) {
  if (filter == null) return { where: [], notFit: null };
  if (!Array.isArray(filter) || filter.length > 20) throw invalid("filter");
  const where = [];
  const notFits = [];
  for (const item of filter) {
    if (fx?.has(item?.key)) {
      const f = formulaFilter(item, fx.cell(item.key), bind);
      where.push(f.where);
      if (f.notFit) notFits.push(f.notFit);
      continue;
    }
    const column = columns.get(item?.key);
    if (!column) throw new TableRowsError("unknown-column", { key: item?.key });
    if (!FILTER_OPS[column.type].includes(item.op)) throw invalid("filter op");
    const c = `r.cells->${lit(column.key)}`;
    const t = typedCell(c, column.type);
    if (item.op === "empty") {
      where.push(`${c} IS NULL`);
      continue;
    }
    if (item.op === "not-empty") {
      where.push(`${c} IS NOT NULL`);
      continue;
    }
    notFits.push(t.notFit);
    const stored = fitCell(column, item.value);
    if (stored === undefined || typeof stored === "object")
      throw invalid("filter value");
    const v = `${bind(String(stored))}::${t.cast}`;
    if (item.op === "is") where.push(`${t.value} = ${v}`);
    else if (item.op === "is-not")
      where.push(`(${t.value} IS DISTINCT FROM ${v} AND NOT ${t.notFit})`);
    else if (item.op === "contains")
      where.push(`strpos(lower(${t.value}), lower(${v})) > 0`);
    else where.push(`${t.value} ${COMPARE[item.op]} ${v}`);
  }
  return {
    where,
    notFit: notFits.length ? `(${notFits.join(" OR ")})` : null,
  };
}

// --- DG-583: formula columns in a read -------------------------------------------

/**
 * DG-583: the rows a formula without a SQL form is sorted, filtered or grouped
 * by, worked out in JavaScript (item: "offered only up to 100,000 rows").
 */
export const FORMULA_SORT_ROWS_MAX = 100_000;
/**
 * The words of a sort, filter or group by such a formula on a table past
 * FORMULA_SORT_ROWS_MAX rows (the column menu's words, item DG-583), answered
 * with `too-large-to-sort`.
 */
export const TOO_LARGE_TO_SORT_WORDS =
  "Atlas can't sort a table this large by this column";
const FORMULA_KIND_TYPE = Object.freeze({
  number: "float8",
  date: "float8",
  text: "text",
  boolean: "boolean",
});
/** The SQL type `toSql` answers for each kind's value. */
const FORMULA_SQL_TYPE = Object.freeze({
  number: "number",
  date: "number",
  text: "text",
  boolean: "boolean",
});
const FORMULA_FILTER_OPS = Object.freeze({
  number: FILTER_OPS.number,
  date: FILTER_OPS.date,
  text: FILTER_OPS.text,
  boolean: FILTER_OPS.check,
});
const ERROR_CODE = /^#[A-Z0-9/!?]{1,8}$/;

/**
 * DG-583: the PostgreSQL form of the formula `ast` over the plain `columns`
 * (`toSql`, src/spec/formula/to-sql.mjs): a reference reads the typed cell
 * (a value that does not fit is NULL there; the read marks the row, see
 * `formulaReads`). `today` (a serial) is bound as a parameter, so TODAY is the
 * day the JavaScript evaluation of the same request uses. ALLROWS sums in
 * position order. Answers toSql's answer: `{ sql, error, params, type,
 * windowed }` or `{ reason, message }`. `cell(key)` gives the SQL of a
 * column's raw cell (default `r.cells->'key'`); `formulaSqlOf` passes the
 * cells it read once per row.
 */
export function formulaSql(
  ast,
  columns,
  { today, firstParam = 1, cell = null } = {},
) {
  const map = columnMap(columns);
  return toSql(ast, {
    column(k) {
      const column = map.get(k);
      if (!column) return undefined;
      return {
        sql: typedCell(
          cell?.(column.key) ?? `r.cells->${lit(column.key)}`,
          column.type,
        ).value,
        type: column.type,
      };
    },
    today,
    firstParam,
    order: "r.position, r.id",
  });
}

/**
 * The formula columns a read sorts, filters, sums or groups by, as SQL.
 * `formulas`: Map of key to a source the caller decided (the caller checks
 * rights first; a hidden formula never gets here):
 *   `{ key, kind, reads, ast, today }` worked out by the database (`ast` has a
 *   SQL form over `columns`), or
 *   `{ key, kind, reads, values: { ids, v, e } }` worked out in JavaScript, one
 *   entry a row (`v` the value, a date kind's as its serial; `e` the error
 *   code or null), with `vs` (one list a row) when a cell holds several, or
 *   `{ key, kind, many, via }` read from linked rows (DG-586, `viaSql`).
 * `kind` is the column's derived kind (number, date, text, boolean); `reads`
 * the plain columns it reads, whose cell that does not fit marks the row: its
 * formula sorts with the errors, matches no comparison and is counted in
 * `marked`, as a stored cell that does not fit is.
 *
 * Answers `{ ctes, joins, has(key), cell(key) }`; `cell(key)` is `{ v, e,
 * notFit, kind, cast }`, `v` NULL for an empty value (an empty text too: the
 * rows API leaves it out as empty) and for an error, `e` the error code or
 * NULL. Text values carry the database's default collation, as a stored text
 * column's do, so a sort by a formula orders as a sort by stored text.
 *
 * Each row's formula is worked out once: the cells the formulas read are
 * taken out of `r.cells` once a row (the lateral `fxr`), and a formula worked
 * out by the database is a lateral of its own (`fx0`, …) answering the value
 * and the error code, the read cells that do not fit already folded in. Both
 * end in `OFFSET 0`, so PostgreSQL keeps them as one evaluation a row instead
 * of pasting the expression into every sort key, filter and select that
 * names `v` or `e` (DG-583 bench: a sort by `{rate} * {days}` read each cell
 * about 28 times a row). `notFit` stays over `r.cells`: the count of marked
 * rows reads it in a scan without these joins.
 */
function formulaSqlOf(db, formulas, columns, { values, bind, scope, s }) {
  const ctes = [];
  const joins = [];
  const cells = new Map();
  if (!formulas || !formulas.size) return { ctes, joins, has: () => false };
  const map = columnMap(columns);
  // The cells the formulas read, taken out of r.cells once a row.
  const readKeys = [];
  for (const source of formulas.values())
    for (const read of source?.reads ?? [])
      if (map.has(read) && !readKeys.includes(read)) readKeys.push(read);
  const readRef = new Map(readKeys.map((read, n) => [read, `fxr.c${n}`]));
  if (readKeys.length)
    joins.push(
      `CROSS JOIN LATERAL (SELECT ${readKeys.map((read, n) => `r.cells->${lit(read)} AS c${n}`).join(", ")} OFFSET 0) fxr`,
    );
  const cellOf = (read) => readRef.get(read);
  let i = 0;
  for (const [k, source] of formulas) {
    key(k);
    const cast = FORMULA_KIND_TYPE[source?.kind];
    if (!cast) throw invalid("formula kind");
    if (map.has(k)) throw invalid("duplicate column");
    const alias = `fx${i++}`;
    if (source.via) {
      const each = viaSql(db, alias, source, { bind, scope, s });
      ctes.push(each.cte);
      joins.push(`LEFT JOIN ${alias} ON ${alias}.id=r.id`);
      cells.set(k, {
        v: each.v,
        e: "NULL::text",
        notFit: null,
        kind: source.kind,
        cast,
        each: source.many ? `unnest(${alias}.vs) AS u(v)` : null,
      });
      continue;
    }
    const reads = (source.reads ?? []).filter((read) => map.has(read));
    // Over r.cells for the caller (a scan without these joins reads it);
    // over the cells read once for this query's own error code.
    const notFit = reads.length
      ? `(${reads.map((read) => typedCell(`r.cells->${lit(read)}`, map.get(read).type).notFit).join(" OR ")})`
      : null;
    const notFitRead = reads.length
      ? `(${reads.map((read) => typedCell(cellOf(read), map.get(read).type).notFit).join(" OR ")})`
      : null;
    let once = false;
    if (source.values) {
      const { ids, v, e, vs = null } = source.values;
      if (
        !Array.isArray(ids) ||
        !Array.isArray(v) ||
        !Array.isArray(e) ||
        ids.length !== v.length ||
        ids.length !== e.length ||
        (vs !== null && (!Array.isArray(vs) || vs.length !== ids.length))
      )
        throw invalid("formula values");
      ids.forEach((id) => uuid(id, "row"));
      e.forEach((code) => {
        if (code !== null && !ERROR_CODE.test(code))
          throw invalid("formula error");
      });
      ctes.push(
        `${alias} AS (SELECT * FROM unnest(${bind(ids)}::uuid[], ${bind(v)}::${cast}[], ${bind(e)}::text[]${vs ? `, ${bind(vs.map((list) => JSON.stringify(list)))}::text[]` : ""}) AS t(id, v, e${vs ? ", vs" : ""}))`,
      );
      joins.push(`LEFT JOIN ${alias} ON ${alias}.id=r.id`);
    } else {
      let r = formulaSql(source.ast, columns, {
        today: source.today,
        firstParam: values.length + 1,
        cell: cellOf,
      });
      // ALLROWS reads every row in a scan of its own, without fxr.
      if (r.windowed)
        r = formulaSql(source.ast, columns, {
          today: source.today,
          firstParam: values.length + 1,
        });
      if (r.reason) throw invalid("formula without a SQL form");
      if (r.type !== FORMULA_SQL_TYPE[source.kind])
        throw invalid("formula type");
      for (const p of r.params) bind(p);
      const v =
        cast === "text"
          ? `(NULLIF(${r.sql}, '') COLLATE "default")`
          : `(${r.sql})`;
      if (r.windowed) {
        // ALLROWS: worked out once for the whole table (or its groups)
        // before any filter, as the JavaScript evaluation reads every row.
        ctes.push(
          `${alias} AS MATERIALIZED (SELECT r.id, ${v} AS v, ${r.error} AS e FROM table_rows r WHERE ${scope})`,
        );
        joins.push(`LEFT JOIN ${alias} ON ${alias}.id=r.id`);
      } else {
        // Worked out once a row: OFFSET 0 keeps PostgreSQL from pasting
        // the expression into every place that names v or e.
        const error = notFitRead
          ? `(CASE WHEN ${notFitRead} THEN '#VALUE!'::text ELSE ${r.error} END)`
          : r.error;
        joins.push(
          `CROSS JOIN LATERAL (SELECT ${v} AS v, ${error} AS e OFFSET 0) ${alias}`,
        );
        once = true;
      }
    }
    const e =
      notFitRead && !once
        ? `(CASE WHEN ${notFitRead} THEN '#VALUE!'::text ELSE ${alias}.e END)`
        : `${alias}.e`;
    cells.set(k, {
      v: `(CASE WHEN ${e} IS NULL THEN ${alias}.v END)`,
      e,
      notFit,
      kind: source.kind,
      cast,
      each: source.values?.vs
        ? `(SELECT j.t::${cast} AS v FROM jsonb_array_elements_text(${alias}.vs::jsonb) AS j(t)) AS u`
        : null,
    });
  }
  return {
    ctes,
    joins,
    has: (k) => cells.has(k),
    cell: (k) => cells.get(k),
  };
}

/**
 * DG-593: an id anywhere in a text, as a name made from a Person column would
 * hold it: the one pattern for JavaScript (`ID_IN_TEXT` in table-links.mjs,
 * flag `i`) and PostgreSQL (`~*`).
 */
export const ID_PATTERN = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
/** SQL: whether Atlas took the text of the link entry `e` from the linked table. */
const takenSql = (e) => `((${e}->'p') = 'true'::jsonb) IS TRUE`;
/** SQL: the text the link entry `e` keeps without its row, as `keptText` in table-links.mjs. */
const keptTextSql = (e) =>
  `CASE WHEN ${takenSql(e)} AND ${e}->>'t' ~* '${ID_PATTERN}' THEN NULL ELSE ${e}->>'t' END`;

/** The white space JavaScript's `trim` takes off; `btrim` alone takes only spaces. */
export const BLANKS =
  "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
/** SQL: the word `w` as words are compared, '' for a blank one. */
const wordSql = (w) => `lower(btrim(${w}, '${BLANKS}'))`;

/** The text a stored cell reads as; one that does not fit reads as it was typed. */
const cellTextSql = (c) =>
  `(CASE WHEN jsonb_typeof(${c})='object' THEN ${c}->>'v' ELSE ${c}#>>'{}' END)`;

/**
 * A typed cell as the value a formula kind has: a number as float8, a date as
 * its serial (`dateToSerial`: none before 1 March 1900, so none here).
 */
function kindSql(c, type) {
  const t = typedCell(c, type);
  if (type === "number") return `${t.value}::float8`;
  if (type === "date")
    return `(CASE WHEN ${t.value} BETWEEN DATE '1900-03-01' AND DATE '9999-12-31' THEN (${t.value} - DATE '1899-12-30')::float8 END)`;
  return t.value;
}

const ROLLUP_SQL = Object.freeze({
  sum: (v) => `sum(${v})`,
  average: (v) => `avg(${v})`,
  largest: (v) => `max(${v})`,
  smallest: (v) => `min(${v})`,
});

/** The condition "the cell `c` of `column` is `value`" of a rollup's `where`. */
function whereIs(c, column, value, bind) {
  // A choice is compared by its word: the column's list of choices is not known here.
  const stored =
    column.type === "choice" && typeof value === "string"
      ? value
      : fitCell(column, value);
  // A value the column cannot hold is held by no row.
  if (stored === undefined || typeof stored === "object") return "false";
  const t = typedCell(c, column.type);
  return `${t.value} = ${bind(String(stored))}::${t.cast}`;
}

/**
 * DG-586: a value that comes from linked rows, worked out by the database for
 * the whole table (or the rows `ids`), one row of `alias` a table row: `v`
 * (the smallest, with several links) and, for a source with `many`, `vs` (all
 * of them). `source.via` is one of
 *   `{ type: "name", linkKey, targetStoreId, column }`: the link cell's
 *   entries, each by the text `linkCells` (table-links.mjs) answers for it: the
 *   linked row's current name and nothing else when that cell is empty; in a
 *   table without a name column (`column` null) the words somebody typed; for a
 *   deleted row or an unlinked entry the text as written, without a name Atlas
 *   took that holds an id. A name not shown is no value: a filter, a group or a
 *   sort never tells that the cell holds one (DG-593);
 *   `{ type: "lookup", linkKey, targetStoreId, column }`;
 *   `{ type: "rollup", sourceStoreId, linkKey, agg, column, where }`, `where`
 *   `{ column, value }` or null, `column` null for a plain count.
 * Every `column` is `{ key, type }` of a plain type. Values that do not fit
 * their column are skipped; private form answers of the other table are read
 * only with `via.answers`, its scope (table-answer-scope.mjs). A rollup no
 * row points to is empty, a count is 0. The caller decided the rights.
 */
function viaSql(db, alias, source, { bind, scope, s, ids = null }) {
  const { via } = source;
  // DG-590: the scope of the OTHER table, as its own opening made it.
  const answers = via.answers ?? null;
  const link = lit(via.linkKey);
  const only = (id) => (ids ? ` AND ${id} = ANY(${bind(ids)}::uuid[])` : "");
  const least = (v) =>
    source.kind === "boolean" ? `bool_and(${v})` : `min(${v})`;
  const all = source.many
    ? (v) => `, array_agg(${v}) FILTER (WHERE ${v} IS NOT NULL) AS vs`
    : () => "";
  if (via.type === "rollup") {
    const from = `${bind(uuid(via.sourceStoreId, "source store"))}::uuid`;
    const cell = via.column ? `x.cells->${lit(via.column.key)}` : null;
    let v;
    if (via.agg === "count")
      v = cell ? `count(${cell})::float8` : "count(*)::float8";
    else {
      if (!cell || !ROLLUP_SQL[via.agg]) throw invalid("rollup");
      v = ROLLUP_SQL[via.agg](kindSql(cell, via.column.type));
    }
    const where = via.where
      ? ` AND ${whereIs(`x.cells->${lit(via.where.column.key)}`, via.where.column, via.where.value, bind)}`
      : "";
    return {
      cte: `${alias} AS MATERIALIZED (SELECT k.target_row_id AS id, ${v} AS v FROM table_links k JOIN table_rows x ON x.store_id=k.store_id AND x.id=k.row_id WHERE k.target_store_id=${s} AND k.store_id=${from} AND k.column_key=${link} AND ${shownSql(db, via.sourceStoreId, answers, "x")}${where}${only("k.target_row_id")} GROUP BY k.target_row_id)`,
      v: via.agg === "count" ? `COALESCE(${alias}.v, 0::float8)` : `${alias}.v`,
    };
  }
  const target =
    via.targetStoreId == null
      ? null
      : `${bind(uuid(via.targetStoreId, "target store"))}::uuid`;
  if (via.type === "lookup") {
    const v = kindSql(`t.cells->${lit(via.column.key)}`, via.column.type);
    return {
      cte: `${alias} AS MATERIALIZED (SELECT k.row_id AS id, ${least(v)} AS v${all(v)} FROM table_links k JOIN table_rows t ON t.store_id=k.target_store_id AND t.id=k.target_row_id WHERE k.store_id=${s} AND k.column_key=${link} AND k.target_store_id=${target ?? "NULL::uuid"} AND ${shownSql(db, via.targetStoreId, answers, "t")}${only("k.row_id")} GROUP BY k.row_id)`,
      v: `${alias}.v`,
    };
  }
  if (via.type !== "name") throw invalid("via");
  // A list in the name's cell was left by another type: no name (`nameText`).
  const nameCell = via.column ? `t.cells->${lit(via.column.key)}` : null;
  const name = nameCell
    ? `CASE WHEN jsonb_typeof(${nameCell})='array' THEN NULL ELSE ${cellTextSql(nameCell)} END`
    : `CASE WHEN ${takenSql("n")} THEN NULL ELSE n->>'t' END`;
  const v = `NULLIF(${target ? `CASE WHEN t.id IS NOT NULL THEN ${name} ELSE ${keptTextSql("n")} END` : keptTextSql("n")}, '')`;
  return {
    cte: `${alias} AS MATERIALIZED (SELECT r.id, ${least(v)} AS v${all(v)} FROM table_rows r CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.cells->${link})='array' THEN r.cells->${link} ELSE '[]'::jsonb END) n${target ? ` LEFT JOIN table_rows t ON t.store_id=${target} AND t.id=(n->>'id')::uuid AND ${shownSql(db, via.targetStoreId, answers, "t")}` : ""} WHERE ${scope}${only("r.id")} GROUP BY r.id)`,
    v: `(${alias}.v COLLATE "default")`,
  };
}

/**
 * DG-586: the values of the sources `formulas` with `via` for the rows
 * `rowIds` alone: `Map<rowId, { [key]: value }>`, a value left out when empty
 * (a list for a source with `many`), a date as its serial.
 */
export async function viaRows(
  db,
  { storeId, formulas, rowIds, answers = null },
) {
  const store = uuid(storeId, "store");
  const ids = rowIds.map((id) => uuid(id, "row"));
  const out = new Map();
  if (!ids.length || !formulas?.size) return out;
  const { values, bind } = binder();
  const s = `${bind(store)}::uuid`;
  const scope = `r.store_id=${s} AND ${shownSql(db, store, answers)}`;
  const keys = [...formulas.keys()];
  const parts = [...formulas.values()].map((source, i) =>
    viaSql(db, `fx${i}`, source, { bind, scope, s, ids }),
  );
  const { rows } = await runStatement(
    db,
    `WITH ${parts.map((part) => part.cte).join(", ")} SELECT r.id, ${keys
      .map((k, i) =>
        formulas.get(k).many ? `fx${i}.vs AS v${i}` : `${parts[i].v} AS v${i}`,
      )
      .join(
        ", ",
      )} FROM table_rows r ${keys.map((_, i) => `LEFT JOIN fx${i} ON fx${i}.id=r.id`).join(" ")} WHERE ${scope} AND r.id = ANY(${bind(ids)}::uuid[])`,
    values,
  );
  for (const row of rows)
    out.set(
      row.id,
      Object.fromEntries(
        keys.flatMap((k, i) =>
          row[`v${i}`] == null ? [] : [[k, row[`v${i}`]]],
        ),
      ),
    );
  return out;
}

/**
 * A filter on a formula column: the condition, and the condition "the row is
 * marked" (a read cell that does not fit) for a comparison. An error matches
 * no comparison; `empty` is no value and no error.
 */
function formulaFilter(item, f, bind) {
  if (!FORMULA_FILTER_OPS[f.kind].includes(item.op)) throw invalid("filter op");
  if (item.op === "empty")
    return { where: `(${f.e} IS NULL AND ${f.v} IS NULL)` };
  if (item.op === "not-empty")
    return { where: `(${f.e} IS NOT NULL OR ${f.v} IS NOT NULL)` };
  const type = {
    number: "number",
    date: "date",
    text: "text",
    boolean: "check",
  }[f.kind];
  const stored = fitCell({ key: item.key, type }, item.value);
  if (stored === undefined || typeof stored === "object")
    throw invalid("filter value");
  const given =
    f.kind === "date"
      ? dateToSerial(stored)
      : f.kind === "text"
        ? String(stored)
        : stored;
  if (f.kind === "date" && !Number.isFinite(given))
    throw invalid("filter value");
  const v = `${bind(f.kind === "boolean" ? String(given) : given)}::${f.cast}`;
  // DG-586: a cell with several linked values is kept when any of them matches;
  // "is not" keeps the rows where none is the value.
  if (f.each) {
    const any = (test) => `EXISTS (SELECT 1 FROM ${f.each} WHERE ${test})`;
    if (item.op === "is") return { where: any(`u.v = ${v}`) };
    if (item.op === "is-not")
      return { where: `(${f.e} IS NULL AND NOT ${any(`u.v = ${v}`)})` };
    if (item.op === "contains")
      return { where: any(`strpos(lower(u.v), lower(${v})) > 0`) };
    return { where: any(`u.v ${COMPARE[item.op]} ${v}`) };
  }
  let where;
  if (item.op === "is") where = `${f.v} = ${v}`;
  else if (item.op === "is-not")
    where = `(${f.e} IS NULL AND ${f.v} IS DISTINCT FROM ${v})`;
  else if (item.op === "contains")
    where = `strpos(lower(${f.v}), lower(${v})) > 0`;
  else where = `${f.v} ${COMPARE[item.op]} ${v}`;
  return { where, notFit: f.notFit };
}

/**
 * DG-583: whether the table holds more than `max` rows (private form answers
 * left out without `answers`, as every formula read does). The store's row counter,
 * which counts private answers too, settles it for a table within `max`; only
 * past it are the rows counted, at most `max + 1` of them.
 */
export async function rowsOver(db, { storeId, max, answers = null }) {
  const store = uuid(storeId, "store");
  if (!Number.isSafeInteger(max) || max < 0) throw invalid("max");
  const { rows } = await runStatement(
    db,
    `SELECT CASE WHEN (SELECT st.row_count FROM table_stores st WHERE st.id=$1::uuid) < $2::bigint THEN 0 ELSE (SELECT count(*) FROM (SELECT 1 FROM table_rows r WHERE r.store_id=$1::uuid AND ${shownSql(db, store, answers)} LIMIT $2::bigint) x) END::int AS n`,
    [store, max + 1],
  );
  return rows[0].n > max;
}

/**
 * DG-583: the formulas `formulas` (sources as `formulaSqlOf` takes them, each
 * with a SQL form) for the rows `rowIds`, worked out by the database over the
 * whole table (ALLROWS over every row of a table past what JavaScript works
 * out on a read). Answers `Map<rowId, { [key]: { v, e } }>`, a date kind's
 * value as its serial.
 */
export async function formulaRows(
  db,
  { storeId, columns, formulas, rowIds, answers = null },
) {
  const store = uuid(storeId, "store");
  if (!Array.isArray(rowIds)) throw invalid("rowIds");
  const ids = rowIds.map((id) => uuid(id, "row"));
  const out = new Map();
  if (!ids.length || !formulas?.size) return out;
  const { values, bind } = binder();
  const s = `${bind(store)}::uuid`;
  const scope = `r.store_id=${s} AND ${shownSql(db, store, answers)}`;
  const fx = formulaSqlOf(db, formulas, columns, { values, bind, scope, s });
  const keys = [...formulas.keys()];
  const selects = keys.map((k, i) => {
    const c = fx.cell(k);
    return `${c.v} AS v${i}, ${c.e} AS e${i}`;
  });
  const sql = `WITH ${[
    ...fx.ctes,
    `w AS (SELECT r.id, ${selects.join(", ")} FROM table_rows r ${fx.joins.join(" ")} WHERE ${scope})`,
  ].join(
    ", ",
  )} SELECT w.*, ${SETTINGS_IN_FORCE} AS settings_on FROM w WHERE w.id = ANY(${bind(ids)}::uuid[])`;
  const { rows } = await wholeTableRead(db, sql, values);
  for (const row of rows)
    out.set(
      row.id,
      Object.fromEntries(
        keys.map((k, i) => [k, { v: row[`v${i}`], e: row[`e${i}`] }]),
      ),
    );
  return out;
}

const WHOLE_TABLE_SETTINGS =
  "SELECT set_config('enable_nestloop','off',true), set_config('jit','off',true)";
/** The head column a whole-table read checks: were its settings in force? */
const SETTINGS_IN_FORCE =
  "(current_setting('enable_nestloop')='off' AND current_setting('jit')='off')";

/** Whether `db` is a pg pool (each query may run on another connection). */
const isPool = (db) =>
  typeof db?.connect === "function" && typeof db?.totalCount === "number";

/**
 * Runs the whole-table read `text` with nested-loop joins and JIT off
 * (contract, section 4.2), set before the statement is planned: on a pool in
 * a read-only transaction of its own, else in the caller's transaction (for
 * its remaining statements). The statement must answer the column
 * `settings_on`; a read that ran without the settings (a bare connection
 * outside a transaction) is refused.
 */
export async function wholeTableRead(db, text, values) {
  let result;
  if (isPool(db)) {
    const client = await db.connect();
    let failed = false;
    try {
      await runStatement(client, "BEGIN READ ONLY");
      await runStatement(client, WHOLE_TABLE_SETTINGS);
      result = await runStatement(client, text, values);
      await runStatement(client, "COMMIT");
    } catch (error) {
      failed = true;
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release(failed || undefined);
    }
  } else {
    await runStatement(db, WHOLE_TABLE_SETTINGS);
    result = await runStatement(db, text, values);
  }
  if (result.rows.length && result.rows[0].settings_on !== true)
    throw invalid("whole-table read outside a transaction");
  return result;
}

/**
 * DG-590: what a row read says of an answer. A form that hides who answered has its own id where
 * the row names people (`addRows`), so the person is not in the row at all; `by` says it with null.
 */
const ANSWER_SQL = "r.via_form, r.created_by, r.created_at";
const answerPart = (row) =>
  row.via_form
    ? {
        answer: {
          formId: row.via_form,
          by: row.created_by === row.via_form ? null : row.created_by,
          at: row.created_at,
        },
      }
    : {};

// --- reads --------------------------------------------------------------------------

function cursorOf(after, sorted, ranked = false) {
  if (after == null) return null;
  if (typeof after !== "object") throw invalid("cursor");
  const position = parseDecimal(after.p) && after.p;
  const id = uuid(after.i, "cursor");
  if (!sorted) return { position, id };
  if (
    !Array.isArray(after.s) ||
    after.s.length !== 2 ||
    (ranked
      ? ![0, 1, 2].includes(after.s[0])
      : typeof after.s[0] !== "boolean") ||
    typeof after.s[1] !== "string" ||
    after.s[1].length > SORT_VALUE_CHARS
  )
    throw invalid("cursor");
  return { position, id, s: after.s };
}

/**
 * One page of a table's rows: at most `limit` (1 to 200), ordered by position
 * or by `sort` ({ key, dir: "asc"|"desc" }), after the keyset cursor
 * `after` (never an offset), filtered by `filter`. A sort value that does
 * not fit sorts last, as an empty one; equal values keep their order by
 * position, in either direction. `omitKeys` leaves cells out (hidden columns);
 * private answers are left out without `answers`, the scope of this store
 * (table-answer-scope.mjs, DG-590). With it each row that came through a form
 * carries `answer`: `{ formId, by, at }`, `by` null when its form hides who
 * answered. DG-585 (gap G1):
 * `ids` (1 to ROWS_BY_ID_MAX row ids) keeps only those rows, in position
 * order; an id the table does not hold (or a private answer) is left out
 * without saying so. The caller gives it alone, never with a filter, sort
 * or cursor.
 *
 * Answers `{ rows, next, changeSeq, marked }`: `next` is the cursor of the
 * next page or null, `marked` how many rows of the table (all pages) hold a
 * value that does not fit in a filtered column (the filter kept them out) or
 * in the sort column (sorted last). Each returned cell that does not
 * fit carries its own `bad: true`.
 *
 * DG-583, DG-586: `formulas` (a Map, see `formulaSqlOf`) are the formula,
 * link, lookup and rollup columns the filter and the sort may name; one with
 * several values sorts by its smallest. A sort by a formula puts values first (in
 * the direction asked), then errors, then empty values, in either direction,
 * as Excel does; equal values keep their order by position. Its cursor holds
 * that rank (0, 1, 2) in place of "is empty".
 *
 * Authorization is the caller's: it decides document.read on this table
 * and on every table `formulas` reads (table-links.mjs), before calling; this function reads whatever store ids it is given.
 */
export async function readPage(
  db,
  {
    storeId,
    columns,
    filter = null,
    sort = null,
    after = null,
    limit = PAGE_DEFAULT,
    omitKeys = [],
    answers = null,
    formulas = null,
    ids = null,
  },
) {
  const store = uuid(storeId, "store");
  const map = columnMap(columns);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > PAGE_MAX)
    throw invalid("limit");
  if (
    ids !== null &&
    (!Array.isArray(ids) ||
      ids.length < 1 ||
      ids.length > ROWS_BY_ID_MAX ||
      filter?.length ||
      sort != null ||
      after != null)
  )
    throw invalid("ids");
  const only =
    ids === null ? null : [...new Set(ids.map((id) => uuid(id, "ids")))];
  if (!Array.isArray(omitKeys)) throw invalid("omitKeys");
  omitKeys.forEach(key);
  const { values, bind } = binder();
  const s = `${bind(store)}::uuid`;
  const scope = [`r.store_id=${s}`, shownSql(db, store, answers)];
  const fx = formulaSqlOf(db, formulas, columns, {
    values,
    bind,
    scope: scope.join(" AND "),
    s,
  });
  const f = filterSql(filter, map, bind, fx);
  const where = [...scope, ...f.where];
  // DG-585 (gap G1): the rows named, in `where` and never in `scope`, so a
  // formula over the whole table still reads every row.
  if (only) where.push(`r.id = ANY(${bind(only)}::uuid[])`);
  const ctes = [...fx.ctes];
  const join = fx.joins.join(" ");
  let ranked = false;
  let order;
  let keys;
  let sortNotFit = null;
  const dir = sort?.dir === "desc" ? "DESC" : "ASC";
  if (sort != null && !["asc", "desc", undefined].includes(sort.dir))
    throw invalid("sort dir");
  if (sort) {
    let t;
    let sv;
    if (fx.has(sort.key)) {
      // DG-583: values, then errors, then empty values (Excel's order).
      const c = fx.cell(sort.key);
      ranked = true;
      sortNotFit = c.notFit;
      const floor = {
        float8: "'-Infinity'::float8",
        text: "''::text",
        boolean: "false",
      }[c.cast];
      const value =
        c.cast === "text" ? `left(${c.v}, ${SORT_TEXT_CHARS})` : c.v;
      keys = [
        {
          expr: `(CASE WHEN ${c.e} IS NOT NULL THEN 1 WHEN ${c.v} IS NULL THEN 2 ELSE 0 END)`,
          dir: "ASC",
          cast: "int",
        },
        { expr: `COALESCE(${value}, ${floor})`, dir, cast: c.cast },
        { expr: "r.position", dir: "ASC", cast: "numeric" },
        { expr: "r.id", dir: "ASC", cast: "uuid" },
      ];
    } else {
      const column = map.get(sort.key);
      if (!column)
        throw new TableRowsError("unknown-column", { key: sort.key });
      t = typedCell(`r.cells->${lit(column.key)}`, column.type);
      sv = t.value;
      sortNotFit = t.notFit;
    }
    // A text sorts by its first SORT_TEXT_CHARS characters (rows equal there
    // keep their order by position): the keyset cursor carries the sort
    // value, and a cut value keeps every cursor inside its size bound while
    // the order stays exact for the value the cursor holds.
    if (!ranked) {
      if (t.cast === "text") sv = `left(${sv}, ${SORT_TEXT_CHARS})`;
      keys = [
        { expr: `(${sv} IS NULL)`, dir: "ASC", cast: "boolean" },
        { expr: `COALESCE(${sv}, ${t.floor})`, dir, cast: t.cast },
        { expr: "r.position", dir: "ASC", cast: "numeric" },
        { expr: "r.id", dir: "ASC", cast: "uuid" },
      ];
    }
    order = ["k0 ASC", `k1 ${dir}`, "position ASC", "id ASC"];
  } else {
    order = ["position ASC", "id ASC"];
  }
  const cursor = cursorOf(after, Boolean(sort), ranked);
  if (cursor && !sort)
    where.push(
      `(r.position, r.id) > (${bind(cursor.position)}::numeric, ${bind(cursor.id)}::uuid)`,
    );
  if (cursor && sort) {
    const given = [
      String(cursor.s[0]),
      cursor.s[1],
      cursor.position,
      cursor.id,
    ];
    const params = keys.map((k, i) => `${bind(given[i])}::${k.cast}`);
    const ors = keys.map((k, i) => {
      const eq = keys.slice(0, i).map((e, j) => `${e.expr} = ${params[j]}`);
      const op = k.dir === "DESC" ? "<" : ">";
      return `(${[...eq, `${k.expr} ${op} ${params[i]}`].join(" AND ")})`;
    });
    where.push(`(${ors.join(" OR ")})`);
  }
  const inner = keys
    ? `${keys[0].expr} AS k0, ${keys[1].expr} AS k1, (${keys[1].expr})::text AS k1t,`
    : "";
  const innerOrder = keys
    ? keys.map((k) => `${k.expr} ${k.dir}`).join(", ")
    : "r.position, r.id";
  const omit = `${bind(omitKeys)}::text[]`;
  const notFit = [f.notFit, sortNotFit].filter(Boolean);
  const markedSql = notFit.length
    ? `(SELECT count(*) FROM table_rows r WHERE ${scope.join(" AND ")} AND (${notFit.join(" OR ")}))::int`
    : "0";
  const whole = Boolean(filter?.length || sort);
  const sql = `WITH ${[
    ...ctes,
    `p AS (SELECT ${inner} r.id, r.position, r.version, r.cells - ${omit} AS cells, CASE WHEN r.updated_by=r.via_form THEN NULL ELSE r.updated_by END AS updated_by, r.updated_at${answers ? `, ${ANSWER_SQL}` : ""} FROM table_rows r ${join} WHERE ${where.join(" AND ")} ORDER BY ${innerOrder} LIMIT ${bind(limit + 1)})`,
  ].join(", ")}
SELECT x.change_seq, x.marked, ${SETTINGS_IN_FORCE} AS settings_on, p.* FROM (SELECT (SELECT change_seq FROM table_stores WHERE id=${s}) AS change_seq, ${markedSql} AS marked) x LEFT JOIN LATERAL (SELECT * FROM p) p ON true ORDER BY ${order.map((o) => `p.${o}`).join(", ")}`;
  const result = whole
    ? await wholeTableRead(db, sql, values)
    : await runStatement(db, sql, values);
  const head = result.rows[0];
  if (!head || head.change_seq == null) throw new TableRowsError("table-gone");
  const found = result.rows.filter((row) => row.id != null);
  const page = found.slice(0, limit);
  const last = page.at(-1);
  const next =
    found.length > limit
      ? {
          p: String(last.position),
          i: last.id,
          ...(keys ? { s: [last.k0, last.k1t] } : {}),
        }
      : null;
  return {
    changeSeq: Number(head.change_seq),
    marked: Number(head.marked),
    next,
    rows: page.map((row) => ({
      id: row.id,
      position: String(row.position),
      version: row.version,
      cells: row.cells,
      updatedBy: row.updated_by,
      updatedAt: row.updated_at,
      ...(answers ? answerPart(row) : {}),
    })),
  };
}

/**
 * DG-583: every row of the table with only the cells `keys`, in position
 * order (a formula with ALLROWS is worked out over the whole table once per
 * read), private form answers left out without `answers`. At most `max` rows: `{ rows, more }`,
 * `more` true when the table holds more than `max` (no rows are answered
 * then, the caller answers the formula as too large to work out here).
 */
export async function columnRows(db, { storeId, keys, max, answers = null }) {
  const store = uuid(storeId, "store");
  if (!Array.isArray(keys)) throw invalid("keys");
  keys.forEach(key);
  if (!Number.isSafeInteger(max) || max < 1) throw invalid("max");
  const { rows } = await runStatement(
    db,
    `SELECT r.id,
            (SELECT jsonb_object_agg(k, r.cells->k) FROM unnest($2::text[]) AS k
              WHERE r.cells ? k) AS cells
       FROM table_rows r
      WHERE r.store_id=$1::uuid AND ${shownSql(db, store, answers)}
      ORDER BY r.position, r.id
      LIMIT $3`,
    [store, keys, max + 1],
  );
  if (rows.length > max) return { rows: [], more: true };
  return {
    rows: rows.map((row) => ({ id: row.id, cells: row.cells ?? {} })),
    more: false,
  };
}

/** DG-586: one condition on a group's result, as SQL for HAVING. */
function havingSql({ of, op, value } = {}, bind, kept, summed, match) {
  const compare = { is: "=", "is-not": "<>", ...COMPARE };
  if (
    !["total", "count"].includes(of) ||
    !Object.hasOwn(compare, op) ||
    !Number.isFinite(value)
  )
    throw invalid("having");
  const result =
    of === "count"
      ? kept
      : `COALESCE(sum(${summed}) FILTER (WHERE ${match}), 0)`;
  return `${result} ${compare[op]} ${bind(value)}::numeric`;
}

/**
 * DG-586: the names typed into each link column of `keys` that name no row
 * (stored without an id), counted in the database: `{ [key]: { count, names:
 * [{ name, count }] } }`, `count` every such name, `names` the `max` most
 * frequent; a column without one is left out. A name Atlas took that holds an
 * id is none (`keptTextSql`).
 */
export async function unmatchedNames(
  db,
  { storeId, keys, max, answers = null },
) {
  const store = uuid(storeId, "store");
  const out = {};
  for (const k of keys) {
    const cell = `r.cells->${lit(key(k))}`;
    const { rows } = await runStatement(
      db,
      `SELECT ${keptTextSql("e")} AS name, count(*)::int AS n, (sum(count(*)) OVER ())::int AS total FROM table_rows r CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(${cell})='array' THEN ${cell} ELSE '[]'::jsonb END) e WHERE r.store_id=$1::uuid AND ${shownSql(db, store, answers)} AND jsonb_typeof(e)='object' AND NOT e ? 'id' AND ${keptTextSql("e")} IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT $2`,
      [store, max],
    );
    if (rows.length)
      out[k] = {
        count: rows[0].total,
        names: rows.map((row) => ({ name: row.name, count: row.n })),
      };
  }
  return out;
}

/**
 * The sum of a number column over the rows `filter` keeps, type-checked: a
 * cell that does not fit is skipped and counted in `marked` (as is a row a
 * filtered cell that does not fit kept out); it never fails the query.
 * `groupBy` (a column key) answers one entry a value. Answers `{ total, n,
 * marked }` (`n`: the values added), or `{ groups: [{ value, total, n,
 * marked }] }`.
 *
 * DG-583: `formulas` (a Map, see `formulaSqlOf`) are formula columns the
 * filter, the sum (a number kind) and the group may name. A formula's error
 * is skipped and counted in `marked`, as a cell that does not fit; a group
 * of errors is named by the error code, a date kind's group `YYYY-MM-DD`.
 *
 * DG-586: `having` (groupBy only) keeps the groups all its conditions hold
 * for: `[{ of: "total"|"count", op, value }]`, `count` the rows of the group.
 * With no `column` (groupBy only) it answers `{ groups: [{ value, count }] }`.
 */
export async function sumColumn(
  db,
  {
    storeId,
    columns,
    column,
    filter = null,
    groupBy = null,
    having = [],
    answers = null,
    formulas = null,
  },
) {
  const counts = column == null;
  if (
    groupBy == null
      ? counts || having.length
      : counts && having.some((h) => h.of === "total")
  )
    throw invalid("having");
  const store = uuid(storeId, "store");
  const map = columnMap(columns);
  const { values, bind } = binder();
  const s = `${bind(store)}::uuid`;
  const where = [`r.store_id=${s}`, shownSql(db, store, answers)];
  const fx = formulaSqlOf(db, formulas, columns, {
    values,
    bind,
    scope: where.join(" AND "),
    s,
  });
  let t;
  if (counts) t = { value: "NULL::numeric", fit: "false", notFit: "false" };
  else if (fx.has(column)) {
    const c = fx.cell(column);
    if (c.kind !== "number") throw invalid("sum of a column that is no number");
    t = {
      value: c.v,
      fit: `(${c.e} IS NULL AND ${c.v} IS NOT NULL)`,
      notFit: `(${c.e} IS NOT NULL)`,
    };
  } else {
    const target = map.get(column);
    if (!target) throw new TableRowsError("unknown-column", { key: column });
    if (target.type !== "number")
      throw invalid("sum of a column that is no number");
    t = typedCell(`r.cells->${lit(target.key)}`, "number");
  }
  const f = filterSql(filter, map, bind, fx);
  const match = f.where.length ? `(${f.where.join(" AND ")})` : "true";
  const skipped = `((${match} AND ${t.notFit})${f.notFit ? ` OR ${f.notFit}` : ""})`;
  let group = "";
  let keptSelect = "";
  let groupSelect = "";
  if (groupBy != null) {
    if (fx.has(groupBy)) {
      const c = fx.cell(groupBy);
      const shown =
        c.kind === "date"
          ? `to_char(${serialToDateSql(c.v)}, 'YYYY-MM-DD')`
          : `${c.v}::text`;
      groupSelect = `COALESCE(${c.e}, ${shown}) AS value, `;
    } else {
      const g = map.get(groupBy);
      if (!g) throw new TableRowsError("unknown-column", { key: groupBy });
      groupSelect = `${typedCell(`r.cells->${lit(g.key)}`, g.type).value}::text AS value, `;
    }
    const kept = `count(*) FILTER (WHERE ${match})`;
    const tests = having.map((h) => havingSql(h, bind, kept, t.value, match));
    if (counts) tests.push(`${kept} > 0`);
    group = ` GROUP BY 1${tests.length ? ` HAVING ${tests.join(" AND ")}` : ""} ORDER BY 1 NULLS LAST`;
    keptSelect = `, ${kept}::int AS kept`;
  }
  const sql = `${fx.ctes.length ? `WITH ${fx.ctes.join(", ")} ` : ""}SELECT ${groupSelect}sum(${t.value}) FILTER (WHERE ${match}) AS total, count(*) FILTER (WHERE ${match} AND ${t.fit})::int AS n, count(*) FILTER (WHERE ${skipped})::int AS marked${keptSelect}, ${SETTINGS_IN_FORCE} AS settings_on FROM table_rows r ${fx.joins.join(" ")} WHERE ${where.join(" AND ")}${group}`;
  const { rows } = await wholeTableRead(db, sql, values);
  const shape = (row) => ({
    total: row.total == null ? 0 : Number(row.total),
    n: row.n,
    marked: row.marked,
  });
  if (counts)
    return {
      groups: rows.map((row) => ({ value: row.value, count: row.kept })),
    };
  if (groupBy != null)
    return {
      groups: rows
        .filter((row) => row.n > 0 || row.marked > 0)
        .map((row) => ({ value: row.value, ...shape(row) })),
    };
  return shape(rows[0]);
}

/**
 * DG-584: the lowest and highest value of every number and date column of
 * `columns`, over the rows `filter` keeps, computed in the database (no row
 * reaches Node). Only values that fit their column count: a marked value
 * (one that does not fit) and an empty cell are left out. A column with no
 * such value is left out of the answer. Answers `{ [key]: { min, max } }`,
 * a number as a number and a date as `YYYY-MM-DD`.
 */
export async function columnRanges(
  db,
  { storeId, columns, filter = null, answers = null, formulas = null },
) {
  const store = uuid(storeId, "store");
  const map = columnMap(columns);
  const ranged = [...map.values()].filter((column) =>
    ["number", "date"].includes(column.type),
  );
  if (!ranged.length) return {};
  const { values, bind } = binder();
  const s = `${bind(store)}::uuid`;
  const where = [`r.store_id=${s}`, shownSql(db, store, answers)];
  const fx = formulaSqlOf(db, formulas, columns, {
    values,
    bind,
    scope: where.join(" AND "),
    s,
  });
  const f = filterSql(filter, map, bind, fx);
  const match = f.where.length ? `(${f.where.join(" AND ")})` : "true";
  const text = (column, fn) => {
    const t = typedCell(`r.cells->${lit(column.key)}`, column.type);
    return column.type === "date"
      ? `to_char(${fn}(${t.value}) FILTER (WHERE ${match}),'YYYY-MM-DD')`
      : `${fn}(${t.value}) FILTER (WHERE ${match})::text`;
  };
  const selects = ranged.flatMap((column, i) => [
    `${text(column, "min")} AS min_${i}`,
    `${text(column, "max")} AS max_${i}`,
  ]);
  const sql = `${fx.ctes.length ? `WITH ${fx.ctes.join(", ")} ` : ""}SELECT ${selects.join(", ")}, ${SETTINGS_IN_FORCE} AS settings_on FROM table_rows r ${fx.joins.join(" ")} WHERE ${where.join(" AND ")}`;
  const { rows } = await wholeTableRead(db, sql, values);
  const out = {};
  ranged.forEach((column, i) => {
    const min = rows[0]?.[`min_${i}`];
    const max = rows[0]?.[`max_${i}`];
    if (min == null || max == null) return;
    out[column.key] =
      column.type === "number"
        ? { min: Number(min), max: Number(max) }
        : { min, max };
  });
  return out;
}

/**
 * DG-584: the rows of one store whose cell text in one of `keys` contains
 * `text`, case-insensitively (ILIKE with `%`, `_` and `\` escaped), in
 * position order: `[{ rowId, key, text }]`, at most `limit`, each with its
 * first matching column in `keys` order. A marked value matches on the text
 * it was typed as. Private form answers match only with `answers`. One statement; the
 * caller bounds its time.
 */
export async function findInRows(
  db,
  { storeId, keys, text, limit, answers = null },
) {
  const store = uuid(storeId, "store");
  if (!Array.isArray(keys) || !keys.length) return [];
  for (const k of keys) key(k);
  if (typeof text !== "string" || !text.length) throw invalid("text");
  if (!Number.isSafeInteger(limit) || limit < 1) throw invalid("limit");
  const pattern = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const { rows } = await runStatement(
    db,
    `SELECT r.id AS row_id, m.key, m.txt
       FROM table_rows r
       CROSS JOIN LATERAL (
         SELECT u.k AS key,
                CASE WHEN jsonb_typeof(r.cells->u.k)='object' THEN r.cells->u.k->>'v'
                     ELSE r.cells->>u.k END AS txt
           FROM unnest($2::text[]) WITH ORDINALITY AS u(k, o)
          WHERE (CASE WHEN jsonb_typeof(r.cells->u.k)='object' THEN r.cells->u.k->>'v'
                      ELSE r.cells->>u.k END) ILIKE $3 ESCAPE '\\'
          ORDER BY u.o
          LIMIT 1
       ) m
      WHERE r.store_id=$1::uuid AND ${shownSql(db, store, answers)}
      ORDER BY r.position, r.id
      LIMIT $4`,
    [store, keys, pattern, limit],
  );
  return rows.map((row) => ({
    rowId: row.row_id,
    key: row.key,
    text: row.txt,
  }));
}

/**
 * How many rows `filter` keeps, counted in the database: `{ n, marked }`,
 * `marked` the rows a filtered cell that does not fit kept out (skipped and
 * counted, never a failure).
 */
export async function countRows(
  db,
  { storeId, columns, filter = null, answers = null, formulas = null },
) {
  const store = uuid(storeId, "store");
  const map = columnMap(columns);
  const { values, bind } = binder();
  const s = `${bind(store)}::uuid`;
  const where = [`r.store_id=${s}`, shownSql(db, store, answers)];
  const fx = formulaSqlOf(db, formulas, columns, {
    values,
    bind,
    scope: where.join(" AND "),
    s,
  });
  const f = filterSql(filter, map, bind, fx);
  const match = f.where.length ? `(${f.where.join(" AND ")})` : "true";
  const sql = `${fx.ctes.length ? `WITH ${fx.ctes.join(", ")} ` : ""}SELECT count(*) FILTER (WHERE ${match})::int AS n, count(*) FILTER (WHERE ${f.notFit ?? "false"})::int AS marked, ${SETTINGS_IN_FORCE} AS settings_on FROM table_rows r ${fx.joins.join(" ")} WHERE ${where.join(" AND ")}`;
  const { rows } = await wholeTableRead(db, sql, values);
  return { n: rows[0].n, marked: rows[0].marked };
}

/**
 * Who wrote the current value of each of `keys` in one row: the last change
 * of the row naming the key, else the row's last writer. Answers
 * `{ [key]: { actor, at } }`.
 */
export async function cellAuthors(db, { storeId, rowId, keys }) {
  const row = uuid(rowId, "row");
  return (await authorsOf(db, storeId, [{ id: row, keys }])).get(row) ?? {};
}

/**
 * `cellAuthors` for several rows in one query over (row, key) pairs:
 * `wanted` [{ id, keys }]. Answers a Map of row id to `{ [key]: { actor, at } }`.
 */
async function authorsOf(db, storeId, wanted) {
  const store = uuid(storeId, "store");
  const pairs = [];
  for (const { id, keys } of wanted) {
    const row = uuid(id, "row");
    if (!Array.isArray(keys)) throw invalid("keys");
    for (const k of keys) pairs.push({ row_id: row, k: key(k) });
  }
  const authors = new Map(wanted.map(({ id }) => [id.toLowerCase(), {}]));
  if (!pairs.length) return authors;
  const { rows } = await runStatement(
    db,
    "SELECT x.row_id, x.k, c.actor, c.at, r.updated_by, r.updated_at FROM jsonb_to_recordset($2::jsonb) AS x(row_id uuid, k text) JOIN table_rows r ON r.store_id=$1::uuid AND r.id=x.row_id LEFT JOIN LATERAL (SELECT c.actor, c.at FROM table_row_changes c WHERE c.store_id=$1::uuid AND c.row_id=x.row_id AND c.after ? x.k ORDER BY c.seq DESC LIMIT 1) c ON true",
    [store, JSON.stringify(pairs)],
  );
  for (const r of rows)
    authors.get(r.row_id)[r.k] = r.actor
      ? { actor: r.actor, at: r.at }
      : { actor: r.updated_by, at: r.updated_at };
  return authors;
}

// --- writes -------------------------------------------------------------------

/**
 * `guard`: what the caller's decision was made on, rechecked by every write:
 * `{ actorId, epoch, credential: { kind: "session"|"api-key", id, version } }`.
 */
function guardOf(guard) {
  const credential = guard?.credential;
  if (!["session", "api-key"].includes(credential?.kind))
    throw invalid("credential");
  const epoch = guard.epoch;
  if (!(Number.isSafeInteger(epoch) || /^\d{1,18}$/.test(String(epoch))))
    throw invalid("epoch");
  if (!Number.isSafeInteger(Number(credential.version)))
    throw invalid("credential version");
  return {
    actor: uuid(guard.actorId, "actor"),
    epoch: String(epoch),
    kind: credential.kind,
    id: uuid(credential.id, "credential"),
    version: String(credential.version),
  };
}

/**
 * DG-584: the guarded statements of `addRows`, `setRows` and `deleteRows`
 * are named prepared statements (`prepared`): every value is bound, so
 * their text takes only a few shapes (`foreignRows`, the options a write
 * names), never a value. `removeColumnCells`
 * embeds the column key and is sent unnamed.
 *
 * The CTEs every write starts with: `g` (the rechecked decision, with the
 * policy queue lock shared and the policy row FOR SHARE, in the one statement
 * that reads the epoch) and `s` (the store, locked after `g`), plus the
 * scalar checks the answer reports when `g` is empty.
 */
function guardSql(bind, store, guard, { trashed = false } = {}) {
  const s = `${bind(store)}::uuid`;
  const actor = `${bind(guard.actor)}::uuid`;
  const kind = `${bind(guard.kind)}::text`;
  const cred = `${bind(guard.id)}::uuid`;
  const version = `${bind(guard.version)}::bigint`;
  // A recorded loss of eligibility at or after the credential's last
  // eligibility check ends it, as repositories/subject-eligibility.mjs reads
  // it. The comparison is per credential: the one this write names, against
  // its own eligibility_checked_at. That is stricter than the request path's
  // rule (the latest check over a person's sessions) and fails closed; it
  // matches repositories/api-keys.mjs, which reads one key's own check. Do not
  // "align" it to the max-over-sessions rule: a newer check on another
  // session must not revive this one.
  const eligible = (c) =>
    `NOT EXISTS(SELECT 1 FROM subjects ue WHERE ue.id=${actor} AND ue.eligibility_revoked_at IS NOT NULL AND (${c}.eligibility_checked_at IS NULL OR ue.eligibility_revoked_at>=${c}.eligibility_checked_at))`;
  const credential = `CASE ${kind} WHEN 'session' THEN EXISTS(SELECT 1 FROM sessions se WHERE se.id=${cred} AND se.subject_id=${actor} AND se.version=${version} AND se.revoked_at IS NULL AND se.absolute_expires_at>now() AND se.idle_expires_at>now() AND ${eligible("se")}) WHEN 'api-key' THEN EXISTS(SELECT 1 FROM api_keys ak WHERE ak.id=${cred} AND ak.subject_id=${actor} AND ak.version=${version} AND ak.revoked_at IS NULL AND (ak.expires_at IS NULL OR ak.expires_at>now()) AND ${eligible("ak")}) ELSE false END`;
  const person = `EXISTS(SELECT 1 FROM subjects u JOIN table_stores ts ON ts.id=${s} WHERE u.id=${actor} AND u.tenant_id=ts.tenant_id AND u.suspended_at IS NULL)`;
  // DG-615 (milestone 4): an administrator's erase of one person's answers
  // reaches tables in the Trash too (`trashed`, only with `answersOf`).
  // DG-588: a table taken back from Public lies in the Trash there, and its
  // rows are its author's again, through the draft it came from.
  const live = `(d.deleted_at IS NULL OR EXISTS(SELECT 1 FROM documents b WHERE b.published_as=d.id AND b.deleted_at IS NULL))`;
  const table = `EXISTS(SELECT 1 FROM table_stores ts JOIN documents d ON d.id=ts.document_id WHERE ts.id=${s} AND ts.kind='table'${trashed ? "" : ` AND ${live}`})`;
  return {
    s,
    actor,
    ctes: [
      `g AS (SELECT ps.epoch FROM policy_state ps WHERE ps.singleton AND pg_advisory_xact_lock_shared(hashtextextended('atlas.policy-queue',0)) IS NOT NULL AND ps.epoch=${bind(guard.epoch)}::bigint AND ${credential} AND ${person} AND ${table} FOR SHARE OF ps)`,
      `s AS MATERIALIZED (SELECT st.id, st.tenant_id, st.change_seq, st.row_count, st.bytes, st.tail FROM table_stores st WHERE st.id=${s} AND EXISTS (SELECT 1 FROM g) FOR NO KEY UPDATE OF st)`,
    ],
    checks: `(SELECT count(*) FROM g)::int AS admitted, (${credential}) AS credential_ok, (${person}) AS person_ok, (${table}) AS table_ok, (SELECT epoch FROM policy_state WHERE singleton) AS epoch`,
  };
}

/** The columns the rows of a write touch. */
const touchedKeys = (input) => [
  ...new Set(
    input.flatMap((row) => [...Object.keys(row.cells), ...(row.clear ?? [])]),
  ),
];

/**
 * DG-593: asks in the write's own statement whether the definition is still
 * the one the write was prepared from (`check.prepared`, `typeCheck`), so an
 * unchanged table costs no statement of its own. Null when `check` does not
 * say. Asked also when no cell is touched (an empty new row, a row that only
 * moves): its answer is how a write learns that the rows went to Public.
 *
 * It must see what was committed while the statement waited for the store. The
 * function takes a new snapshot for its query (migration 183), and it is
 * called on the row of `s`, a materialized step that answers a row only once
 * it holds the lock. So also when the other side only locked the store and
 * changed nothing in it, where PostgreSQL does not look at the row again: a
 * call in the WHERE of `s` could have run before the wait. Without a row of
 * `s` (a refused write) nothing is called and `unchanged` is null.
 */
function unchangedSql(bind, check) {
  const from = check?.prepared;
  if (!from) return null;
  const id = (value) => `${bind(value)}::uuid`;
  return {
    cte: `fits AS MATERIALIZED (SELECT public.table_definition_unchanged(s.id, ${id(from.document)}, ${id(from.head)}, ${id(from.shown)}) AS unchanged FROM s)`,
    answer: ", (SELECT unchanged FROM fits) AS unchanged",
  };
}

/**
 * Throws the error a write's answer row names, if any. `policy-changed`
 * carries `details.epoch`, the epoch the statement's snapshot saw: a hint
 * only. When the change committed while the write waited for the policy
 * lock, it can be the old epoch; the caller always decides again on the
 * epoch it reads itself.
 */
function refused(row) {
  if (row.admitted) return;
  if (!row.table_ok) throw new TableRowsError("table-gone");
  if (!row.credential_ok || !row.person_ok)
    throw new TableRowsError("credential-revoked");
  throw new TableRowsError("policy-changed", { epoch: Number(row.epoch) });
}

function capacity(row, limits, added) {
  const c = row.chk;
  if (!c) return;
  const over = (limit, max) => {
    throw new TableRowsError("capacity-exceeded", { limit, max });
  };
  if (Number(c.widest) > limits.bytesPerRow)
    over("bytesPerRow", limits.bytesPerRow);
  if (Number(c.row_count) + added > limits.rowsPerTable)
    over("rowsPerTable", limits.rowsPerTable);
  if (Number(c.bytes_after) > limits.bytesPerTable)
    over("bytesPerTable", limits.bytesPerTable);
  if (added > 0 && Number(c.workspace_rows) + added > limits.rowsPerWorkspace)
    over("rowsPerWorkspace", limits.rowsPerWorkspace);
}

function viaOf(via) {
  if (!VIA.includes(via)) throw invalid("via");
  return via;
}

function batch(rows) {
  if (!Array.isArray(rows) || rows.length < 1) throw invalid("rows");
  if (rows.length > ROWS_PER_CALL)
    throw new TableRowsError("invalid-input", {
      reason: "rows",
      max: ROWS_PER_CALL,
    });
  return rows;
}

/**
 * DG-590: what makes a write one of a form's answers (form-answers.mjs is the
 * only caller): `{ formId, padding }` and, for a new answer, `once`, `private`
 * and `hidden`. `padding` counts bytes toward the row's limit that the row
 * does not hold. Every value is exact: a missing one is refused, never read
 * as "not private". Null for every other write, whose statement stays as is.
 */
function answerOf(answer, rows, via, flags) {
  if (answer === null) return null;
  if (rows.length !== 1 || via !== "form") throw invalid("answer");
  for (const flag of flags)
    if (typeof answer[flag] !== "boolean") throw invalid(`answer ${flag}`);
  if (!Number.isSafeInteger(answer.padding) || answer.padding < 0)
    throw invalid("answer padding");
  return { ...answer, formId: uuid(answer.formId, "form") };
}

/**
 * DG-590: that `form_answers` names `person` as the one whose answer the row
 * `id` of the store `store` is (SQL expressions). An answer of a form that
 * hides names has the form's id where a row names people (`created_by`,
 * `updated_by`, a change's `actor`), so this is the only place that knows. The
 * entry of a deleted answer (`gone_at` set) counts too: an erase reaches the
 * text its changes still keep.
 */
const answeredBy = (store, id, person) =>
  `EXISTS (SELECT 1 FROM form_answers fe WHERE fe.store_id=${store} AND fe.row_id=${id} AND fe.respondent=${person})`;

/**
 * DG-590: whose name a write leaves on the locked row `r` when only its own
 * person can be the writer (a form's own answer, `ownOnly`): the form's id
 * where the row hides who answered, else the writer. The writer's name there
 * would say whose answer it is.
 */
const ownAuthor = (G) =>
  `CASE WHEN r.via_form IS NOT NULL AND r.created_by=r.via_form THEN r.via_form ELSE ${G.actor} END AS author`;

/**
 * With `ownOnly` (the table's `rows.own`, for a person below owner level),
 * the count of locked rows this actor neither created nor sent as an answer
 * (`answeredBy`); the write applies nothing unless it is 0. Without it,
 * always 0.
 */
function foreignRows(bind, G, ownOnly) {
  if (typeof ownOnly !== "boolean") throw invalid("ownOnly");
  return ownOnly
    ? `(SELECT count(*) FROM l WHERE l.created_by IS DISTINCT FROM ${G.actor} AND NOT ${answeredBy(G.s, "l.id", G.actor)})::int`
    : "0";
}

/**
 * DG-590: the count of locked rows (`l`, with `via_form` and `created_by`)
 * that are an answer of this very actor whose form hides who answered, among
 * those `of` names. In the table nobody may change or delete such a row of
 * their own: with their name on the change, or with the form's where anybody
 * else's name stood, it would say whose answer it is. The write applies
 * nothing unless it is 0, and the refusal (`ownHidden`) goes to this person
 * alone: nothing is written that anyone else could read.
 */
const ownHiddenRows = (G, from, of = "true") =>
  `(SELECT count(*) FROM ${from} WHERE l.via_form IS NOT NULL AND l.created_by=l.via_form AND ${of} AND ${answeredBy(G.s, "l.id", G.actor)})::int`;

/**
 * DG-586: the SQL that keeps `table_links` in step with the link cells one
 * write touches, or null when it touches none (the statement then stays the
 * one a table without links has). `inp` is the statement's input: `id`,
 * `cells` and, for `mode: "set"`, `clear` and `stay`. `ctes` go before
 * `chk`; `lost` counts the entries naming no row of the linked table (absent
 * or a private form answer, answered alike); `writes` go after `go`; `list`
 * answers the lost entries for the refusal (`lostLinks`).
 *
 * An entry the row's cell already holds is never lost, so a row whose link
 * went dead (its row was deleted) can still be edited, and the dead entry
 * stays in the index: bringing the row back connects it again. A row of the
 * same call may be named by another (`mode: "add"`, a table linking to
 * itself). `mode: "restore"` counts nothing as lost.
 */
function linkSql(bind, G, map, input, mode) {
  const touched = new Set(
    input.flatMap((row) => [...Object.keys(row.cells), ...(row.clear ?? [])]),
  );
  const links = linkColumns(map).filter((link) => touched.has(link.key));
  if (!links.length) return null;
  const kept =
    mode === "set"
      ? ` AND NOT EXISTS (SELECT 1 FROM l CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(l.cells->li.key)='array' THEN l.cells->li.key ELSE '[]'::jsonb END) o WHERE l.id=li.row_id AND o->>'id'=li.target_row::text)`
      : mode === "add"
        ? ` AND NOT (li.target=${G.s} AND li.target_row IN (SELECT id FROM inp))`
        : " AND false";
  return {
    ctes: [
      `lc AS MATERIALIZED (SELECT x.key, x.target FROM jsonb_to_recordset(${bind(JSON.stringify(links))}::jsonb) AS x(key text, target uuid))`,
      `li AS MATERIALIZED (SELECT inp.id AS row_id, lc.key, lc.target, (e->>'id')::uuid AS target_row FROM inp JOIN lc ON inp.cells ? lc.key CROSS JOIN LATERAL jsonb_array_elements(inp.cells->lc.key) e WHERE e ? 'id')`,
      `lm AS MATERIALIZED (SELECT li.row_id, li.key, li.target_row FROM li WHERE NOT EXISTS (SELECT 1 FROM table_rows t WHERE t.store_id=li.target AND t.id=li.target_row AND NOT t.private_answer)${kept})`,
    ],
    lost: "(SELECT count(*) FROM lm)::int",
    writes: [
      ...(mode === "set" || mode === "relink"
        ? [
            `ld AS (DELETE FROM table_links k USING inp, lc, go WHERE k.store_id=${G.s} AND k.row_id=inp.id AND k.column_key=lc.key AND NOT inp.stay AND (inp.cells ? lc.key OR inp.clear ? lc.key) AND NOT EXISTS (SELECT 1 FROM li WHERE li.row_id=k.row_id AND li.key=k.column_key AND li.target_row=k.target_row_id))`,
          ]
        : []),
      `lw AS (INSERT INTO table_links(store_id, row_id, column_key, target_store_id, target_row_id) SELECT ${G.s}, li.row_id, li.key, li.target, li.target_row FROM li, go WHERE li.target IS NOT NULL ON CONFLICT DO NOTHING)`,
    ],
    list: `, (SELECT jsonb_agg(jsonb_build_object('rowId', row_id, 'key', key, 'link', target_row)) FROM lm) AS lost`,
  };
}

/** A link to a row the linked table does not hold: `invalid-input`, reason `link-target`, naming each. */
function lostLinks(row) {
  if (row.lost?.length)
    throw new TableRowsError("invalid-input", {
      reason: "link-target",
      links: row.lost,
    });
}

/**
 * DG-593: runs the caller's `check` (`typeCheck` in table-type-check.mjs) on
 * the columns `input` touches. The write's statement holds the store by now,
 * and nothing of its answer is used before: a refusal made from the old type
 * would mislead too. Without a `check` nothing is looked at; only a write
 * inside the save of the definition itself may go without
 * (scripts/tests/table-type-check.test.mjs lists them).
 *
 * `unchanged` is what the statement itself answered (`unchangedSql`): true
 * settles it, and with anything else `check` reads for itself what changed,
 * also for a write that touches no cell: the rows may be in Public by now.
 */
async function checkTypes(check, input, unchanged) {
  if (!check || unchanged === true) return;
  await check(touchedKeys(input));
}

/** A write that touched a row the person may not change: `not-own-row`. */
function notOwn(chk) {
  if (chk && Number(chk.foreign_rows) > 0)
    throw new TableRowsError("not-own-row", {
      rows: Number(chk.foreign_rows),
    });
}

/** A write that would change, delete or bring back the actor's own hidden answer: `own-hidden-answer`. */
function ownHidden(chk) {
  if (chk && Number(chk.own_hidden) > 0)
    throw new TableRowsError("own-hidden-answer", {
      rows: Number(chk.own_hidden),
    });
}

/**
 * Creates the empty store of a table document. The store's workspace is
 * read from the database (the tenant of the document's owner), never taken
 * from the caller: `tenantId`, when given, must be that tenant. Refused with
 * `invalid-input` (reason `document`) when the document does not exist, is
 * in the Trash, is no table, or belongs to another tenant.
 *
 * DG-593: the document is locked shared before the store is made, in a save's
 * own order (document, then store). A save that changes a column's type holds
 * the document and finds no store to lock, so without this the first row could
 * be written next to it, as the old type.
 *
 * `publishedAs`, when given, is the document in Public (null for none) the
 * caller read for this one. An approval can have moved the table there since,
 * and a store made here then would hide the rows in Public from their own
 * draft for good. With another one now, nothing is made and the write starts
 * again (`startAgain`); the insert itself asks, once it holds the document.
 */
export async function createStore(
  db,
  { storeId = randomUUID(), tenantId, documentId, publishedAs },
) {
  const id = uuid(storeId, "store");
  const tenant = tenantId === undefined ? null : uuid(tenantId, "tenant");
  const document = uuid(documentId, "document");
  // Two first rows can race to make the store: the loser's insert does
  // nothing (ON CONFLICT on the unique document_id) and both callers answer
  // the one store. The read after it runs on the same tenant and table rules.
  const asked = publishedAs !== undefined;
  const { rows } = await runStatement(
    db,
    `INSERT INTO table_stores(id, tenant_id, document_id) SELECT $1::uuid, u.tenant_id, d.id FROM documents d JOIN subjects u ON u.id=d.owner_id WHERE d.id=$3::uuid AND d.kind='table' AND d.deleted_at IS NULL AND ($2::uuid IS NULL OR u.tenant_id=$2::uuid)${asked ? " AND d.published_as IS NOT DISTINCT FROM $4::uuid" : ""} FOR SHARE OF d ON CONFLICT (document_id) DO NOTHING RETURNING id`,
    asked
      ? [
          id,
          tenant,
          document,
          publishedAs === null ? null : uuid(publishedAs, "document"),
        ]
      : [id, tenant, document],
  );
  if (rows.length) return { storeId: id };
  const existing = await runStatement(
    db,
    "SELECT ts.id FROM table_stores ts JOIN documents d ON d.id=ts.document_id JOIN subjects u ON u.id=d.owner_id WHERE ts.document_id=$2::uuid AND d.kind='table' AND d.deleted_at IS NULL AND ts.tenant_id=u.tenant_id AND ($1::uuid IS NULL OR u.tenant_id=$1::uuid)",
    [tenant, document],
  );
  // A document that is gone is refused by the next try's own decision.
  if (!existing.rows.length) throw asked ? startAgain() : invalid("document");
  return { storeId: existing.rows[0].id };
}

/**
 * Adds `rows` ([{ id?, position?, cells }], at most 500) in one guarded
 * statement. A row without a position goes after the last one. Answers
 * `{ seq, rows: [{ id, version, position }], marked }`.
 *
 * DG-590: `answer` (`answerOf`) makes the one row a form's answer: the row,
 * its change (marked when private) and its `form_answers` entry are written
 * together or not at all. With `once`, a person who has an answer is refused
 * `already-answered`: by the count in `chk`, and, for two sends at the same
 * moment (the later one's snapshot does not see the earlier), by the unique
 * index, on whose insert (`fa`) every other write of the statement waits.
 * With `hidden` (the form hides names) the row and its change carry the
 * form's id instead of the person's, so `created_by = via_form` is what says
 * the name is hidden; only `form_answers` holds the person. Whatever reads
 * an author, an earlier release included, then has no name to show.
 *
 * A caller's own `id` is refused `invalid-input` (reason `row id`) when
 * `form_answers` has an entry for it: the id is that of an answer, and only
 * `restoreRows` brings an answer back.
 */
export async function addRows(
  db,
  {
    storeId,
    guard,
    columns,
    rows,
    via,
    limits = TABLE_LIMIT_DEFAULTS,
    answer = null,
    check = null,
  },
) {
  const store = uuid(storeId, "store");
  const g = guardOf(guard);
  checkLimits(limits);
  const map = columnMap(columns);
  let marked = 0;
  const input = batch(rows).map((row) => {
    const { set, marked: m } = prepareCells(map, row?.cells ?? {}, limits);
    marked += m;
    return {
      id: row.id === undefined ? randomUUID() : uuid(row.id, "row"),
      position:
        row.position == null
          ? null
          : (parseDecimal(row.position), row.position),
      cells: set,
    };
  });
  if (new Set(input.map((r) => r.id)).size !== input.length)
    throw invalid("duplicate row");
  const named = rows.some((row) => row?.id !== undefined);
  const { values, bind } = binder();
  const G = guardSql(bind, store, g);
  const n = input.length;
  const links = linkSql(bind, G, map, input, "add");
  const form = answerOf(answer, input, via, ["once", "private", "hidden"]);
  const A = form && {
    form: `${bind(form.formId)}::uuid`,
    once: `${bind(form.once)}::boolean`,
    private: `${bind(form.private)}::boolean`,
    hidden: `${bind(form.hidden)}::boolean`,
    padding: `${bind(form.padding)}::int`,
  };
  const author = A
    ? `CASE WHEN ${A.hidden} THEN ${A.form} ELSE ${G.actor} END`
    : G.actor;
  const keys = `${bind(personKeys([...map.values()]))}::text[]`;
  const people = personMark(peopleIn(keys, "nw.cells ? pk.k"));
  const fits = unchangedSql(bind, check);
  const sql = `WITH ${[
    ...G.ctes,
    ...(fits ? [fits.cte] : []),
    `inp AS (SELECT x.id, x.position, x.cells, x.ord FROM ROWS FROM (jsonb_to_recordset(${bind(JSON.stringify(input))}::jsonb) AS (id uuid, position numeric, cells jsonb)) WITH ORDINALITY AS x(id, position, cells, ord))`,
    `nw AS (SELECT inp.id, COALESCE(inp.position, floor(s.tail) + inp.ord) AS position, inp.cells, inp.ord${A ? `, ${A.private} AS private` : ""} FROM inp, s)`,
    ...(links?.ctes ?? []),
    `chk AS (SELECT s.id, s.change_seq, s.row_count, s.bytes, GREATEST(s.tail, (SELECT max(position) FROM nw)) AS tail, (SELECT COALESCE(max(octet_length(cells::text)), 0) FROM nw)${A ? ` + ${A.padding}` : ""} AS widest, s.bytes + (SELECT COALESCE(sum(octet_length(cells::text)), 0) FROM nw) AS bytes_after, (SELECT COALESCE(sum(row_count), 0) FROM table_stores w WHERE w.tenant_id=s.tenant_id) AS workspace_rows${links ? `, ${links.lost} AS lost_links` : ""}${A ? `, (SELECT count(*) FROM form_answers fe WHERE ${A.once} AND fe.form_id=${A.form} AND fe.respondent=${G.actor} AND fe.gone_at IS NULL)::int AS answered` : ""}${named ? `, (SELECT count(*) FROM form_answers fe WHERE fe.store_id=${G.s} AND fe.row_id IN (SELECT id FROM inp))::int AS taken_ids` : ""} FROM s)`,
    `${A ? "ok" : "go"} AS (SELECT * FROM chk WHERE ${A ? "answered=0 AND " : ""}${named ? "taken_ids=0 AND " : ""}${links ? "lost_links=0 AND " : ""}widest <= ${bind(limits.bytesPerRow)} AND row_count + ${bind(n)} <= ${bind(limits.rowsPerTable)} AND bytes_after <= ${bind(limits.bytesPerTable)} AND workspace_rows + ${bind(n)} <= ${bind(limits.rowsPerWorkspace)})`,
    ...(A
      ? [
          `fa AS (INSERT INTO form_answers(store_id, row_id, form_id, respondent, once) SELECT ${G.s}, nw.id, ${A.form}, ${G.actor}, ${A.once} FROM nw, ok ON CONFLICT (form_id, respondent) WHERE once AND gone_at IS NULL DO NOTHING RETURNING row_id)`,
          `go AS (SELECT * FROM ok WHERE EXISTS (SELECT 1 FROM fa))`,
        ]
      : []),
    `w AS (INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by${A ? ", via_form, private_answer" : ""}) SELECT ${G.s}, nw.id, nw.position, nw.cells, ${author}, ${author}${A ? `, ${A.form}, ${A.private}` : ""} FROM nw, go RETURNING id, version, position)`,
    `c AS (INSERT INTO table_row_changes(store_id, seq, row_id, actor, via, before, after) SELECT ${G.s}, go.change_seq + nw.ord, nw.id, ${author}, ${bind(viaOf(via))}, NULL, nw.cells || jsonb_build_object('${POSITION_KEY}', nw.position::text) || ${people}${A ? ` || ${privateMark("nw")}` : ""} FROM nw, go RETURNING seq)`,
    ...(links?.writes ?? []),
    `n AS (UPDATE table_stores SET change_seq=go.change_seq + ${bind(n)}, row_count=go.row_count + ${bind(n)}, bytes=go.bytes_after, tail=go.tail FROM go WHERE table_stores.id=go.id RETURNING table_stores.change_seq)`,
  ].join(",\n")}
SELECT ${G.checks}, (SELECT row_to_json(chk) FROM chk) AS chk, (SELECT count(*) FROM go)::int AS applied, (SELECT max(seq) FROM c) AS seq, (SELECT jsonb_agg(jsonb_build_object('id', id, 'version', version, 'position', position::text)) FROM w) AS written${A ? ", (SELECT count(*) FROM ok)::int AS passed" : ""}${links?.list ?? ""}${fits?.answer ?? ""}`;
  const row = (await runStatement(db, prepared(sql), values)).rows[0];
  refused(row);
  await checkTypes(check, input, row.unchanged);
  if (row.chk?.taken_ids) throw invalid("row id");
  if (form && (row.chk?.answered || (row.passed && !row.applied)))
    throw new TableRowsError("already-answered");
  lostLinks(row);
  if (!row.applied) {
    capacity(row, limits, n);
    throw new TableRowsError("table-gone");
  }
  const order = new Map(input.map((r, i) => [r.id, i]));
  return {
    seq: Number(row.seq),
    marked,
    rows: row.written.sort((a, b) => order.get(a.id) - order.get(b.id)),
  };
}

/**
 * Changes cells and positions: `rows` [{ id, version, cells?, position? }]
 * (at most 500), all or none. A row whose version is not `version` (or that
 * is gone) applies nothing: `cell-changed`, naming for each such row its
 * current version, the current values of the cells the caller sent, and the
 * author of each. A private form answer is absent without `answers`: it
 * answers as a row id that does not exist, never its cells. A row with
 * `stay: true` (DG-585: a move onto its own spot; no cells, no position)
 * passes every check of the write, its version and own-row ones included,
 * and then is not written: no new version, no change entry; it answers its
 * current version, and a call of only such rows answers the store's current
 * change number. Answers `{ seq, rows: [{ id, version }], marked }`.
 *
 * DG-590: with `answers`, the scope of this store (table-answer-scope.mjs),
 * private form answers are rows like any other. A change of a private answer
 * is marked so on both sides, whoever makes it. The actor's own answer of a
 * form that hides names is refused (`ownHidden`) unless the row only moves,
 * which names the actor as every other move does, or `structural` is true: a
 * change of the table that reaches every row, as the rename of a choice, says
 * nothing about one of them, and reaches the answers the actor does not see
 * too: a clash there would answer them, so its caller holds the store's lock
 * and sends the versions it read under it.
 *
 * DG-590: with `answer` (`answerOf`) the one row must be this form's answer of
 * the person writing (`answeredBy`), private or not; any other row answers as
 * one that does not exist. A private answer's change is marked on both sides.
 * With `answer` or `ownOnly`, a row that hides who answered keeps doing so
 * (`ownAuthor`).
 */
export async function setRows(
  db,
  {
    storeId,
    guard,
    columns,
    rows,
    via,
    limits = TABLE_LIMIT_DEFAULTS,
    ownOnly = false,
    relink = false,
    structural = false,
    answer = null,
    answers = null,
    check = null,
  },
) {
  const store = uuid(storeId, "store");
  const g = guardOf(guard);
  checkLimits(limits);
  const map = columnMap(columns);
  let marked = 0;
  const input = batch(rows).map((row) => {
    if (!Number.isSafeInteger(row?.version) || row.version < 1)
      throw invalid("version");
    const {
      set,
      clear,
      marked: m,
    } = prepareCells(map, row.cells ?? {}, limits);
    marked += m;
    const stay = row.stay === true;
    if (
      stay &&
      (Object.keys(set).length || clear.length || row.position != null)
    )
      throw invalid("stay");
    return {
      id: uuid(row.id, "row"),
      version: row.version,
      stay,
      position:
        row.position == null
          ? null
          : (parseDecimal(row.position), row.position),
      cells: set,
      clear,
    };
  });
  if (new Set(input.map((r) => r.id)).size !== input.length)
    throw invalid("duplicate row");
  const { values, bind } = binder();
  const G = guardSql(bind, store, g);
  const foreign = foreignRows(bind, G, ownOnly);
  const links = linkSql(bind, G, map, input, relink ? "relink" : "set");
  const form = answerOf(answer, input, via, []);
  const readable = form
    ? `r.via_form=${bind(form.formId)}::uuid AND ${answeredBy("r.store_id", "r.id", G.actor)}`
    : structural === true
      ? "true"
      : shownSql(db, store, answers);
  const own = form !== null || ownOnly;
  const author = own ? "nw.author" : G.actor;
  const keys = `${bind(personKeys([...map.values()]))}::text[]`;
  const people = personMark(
    peopleIn(keys, "nw.old->pk.k IS DISTINCT FROM nw.cells->pk.k"),
  );
  const changed = (side) =>
    `COALESCE((SELECT jsonb_object_agg(k, nw.${side}->k) FROM jsonb_object_keys(nw.old || nw.cells) k WHERE nw.old->k IS DISTINCT FROM nw.cells->k), '{}'::jsonb) || CASE WHEN nw.old_position IS DISTINCT FROM nw.position THEN jsonb_build_object('${POSITION_KEY}', nw.${side === "old" ? "old_position" : "position"}::text) ELSE '{}'::jsonb END || ${people} || ${privateMark("nw")}`;
  const mine =
    form || structural === true
      ? "0"
      : ownHiddenRows(
          G,
          "l JOIN inp ON inp.id=l.id",
          "(inp.cells <> '{}'::jsonb OR inp.clear <> '[]'::jsonb)",
        );
  const fits = unchangedSql(bind, check);
  const sql = `WITH ${[
    ...G.ctes,
    ...(fits ? [fits.cte] : []),
    `inp AS (SELECT x.* FROM ROWS FROM (jsonb_to_recordset(${bind(JSON.stringify(input))}::jsonb) AS (id uuid, version integer, stay boolean, position numeric, cells jsonb, clear jsonb)) WITH ORDINALITY AS x(id, version, stay, position, cells, clear, ord))`,
    `l AS (SELECT r.id, r.cells, r.version, r.position, r.created_by, r.updated_by, r.updated_at, r.via_form, r.private_answer AS private${own ? `, ${ownAuthor(G)}` : ""} FROM table_rows r WHERE r.store_id=${G.s} AND r.id IN (SELECT id FROM inp) AND ${readable} AND EXISTS (SELECT 1 FROM s) ORDER BY r.id FOR UPDATE OF r)`,
    `bad AS (SELECT inp.id FROM inp LEFT JOIN l ON l.id=inp.id WHERE l.id IS NULL OR l.version<>inp.version)`,
    `nw AS (SELECT l.id, l.cells AS old, (l.cells || inp.cells) - ARRAY(SELECT jsonb_array_elements_text(inp.clear)) AS cells, l.position AS old_position, COALESCE(inp.position, l.position) AS position, inp.ord, l.private${own ? ", l.author" : ""} FROM l JOIN inp ON inp.id=l.id WHERE NOT inp.stay)`,
    ...(links?.ctes ?? []),
    `chk AS (SELECT s.id, s.change_seq, s.row_count, s.bytes, GREATEST(s.tail, (SELECT max(position) FROM nw)) AS tail, (SELECT count(*) FROM bad)::int AS clashes, ${foreign} AS foreign_rows, ${mine} AS own_hidden, (SELECT COALESCE(max(octet_length(cells::text)), 0) FROM nw)${form ? ` + ${bind(form.padding)}::int` : ""} AS widest, s.bytes + (SELECT COALESCE(sum(octet_length(cells::text) - octet_length(old::text)), 0) FROM nw) AS bytes_after${links ? `, ${links.lost} AS lost_links` : ""} FROM s)`,
    `go AS (SELECT * FROM chk WHERE ${links ? "lost_links=0 AND " : ""}clashes=0 AND foreign_rows=0 AND own_hidden=0 AND widest <= ${bind(limits.bytesPerRow)} AND bytes_after <= ${bind(limits.bytesPerTable)})`,
    `w AS (UPDATE table_rows SET cells=nw.cells, position=nw.position, version=table_rows.version + 1, updated_by=${author}, updated_at=clock_timestamp() FROM nw, go WHERE table_rows.store_id=${G.s} AND table_rows.id=nw.id RETURNING table_rows.id, table_rows.version)`,
    `c AS (INSERT INTO table_row_changes(store_id, seq, row_id, actor, via, before, after) SELECT ${G.s}, go.change_seq + row_number() OVER (ORDER BY nw.ord), nw.id, ${author}, ${bind(viaOf(via))}, ${changed("old")}, ${changed("cells")} FROM nw, go RETURNING seq)`,
    ...(links?.writes ?? []),
    `n AS (UPDATE table_stores SET change_seq=go.change_seq + (SELECT count(*) FROM nw), bytes=go.bytes_after, tail=go.tail FROM go WHERE table_stores.id=go.id AND EXISTS (SELECT 1 FROM nw) RETURNING table_stores.change_seq)`,
  ].join(",\n")}
SELECT ${G.checks}, (SELECT row_to_json(chk) FROM chk) AS chk, (SELECT count(*) FROM go)::int AS applied, COALESCE((SELECT max(seq) FROM c), (SELECT change_seq FROM go)) AS seq, (SELECT jsonb_agg(jsonb_build_object('id', x.id, 'version', x.version)) FROM (SELECT id, version FROM w UNION ALL SELECT l.id, l.version FROM l JOIN inp ON inp.id=l.id AND inp.stay WHERE EXISTS (SELECT 1 FROM go)) x) AS written, (SELECT jsonb_agg(jsonb_build_object('id', b.id, 'found', l.id IS NOT NULL, 'version', l.version, 'cells', l.cells, 'updatedBy', l.updated_by, 'updatedAt', l.updated_at)) FROM bad b LEFT JOIN l ON l.id=b.id) AS clashes${links?.list ?? ""}${fits?.answer ?? ""}`;
  const row = (await runStatement(db, prepared(sql), values)).rows[0];
  refused(row);
  await checkTypes(check, input, row.unchanged);
  notOwn(row.chk);
  ownHidden(row.chk);
  if (row.clashes?.length) {
    const sent = new Map(
      input.map((r) => [r.id, [...Object.keys(r.cells), ...r.clear]]),
    );
    const authors = await authorsOf(
      db,
      store,
      row.clashes
        .filter((clash) => clash.found)
        .map((clash) => ({ id: clash.id, keys: sent.get(clash.id) })),
    );
    const clashes = row.clashes.map((clash) => ({
      id: clash.id,
      found: clash.found,
      version: clash.version,
      cells: Object.fromEntries(
        sent.get(clash.id).map((k) => [k, clash.cells?.[k] ?? null]),
      ),
      authors: authors.get(clash.id) ?? {},
    }));
    throw new TableRowsError("cell-changed", { rows: clashes });
  }
  lostLinks(row);
  if (!row.applied) {
    capacity(row, limits, 0);
    throw new TableRowsError("table-gone");
  }
  return { seq: Number(row.seq), marked, rows: row.written };
}

/** -1, 0 or 1 as decimal string `a` is below, equal to or above `b`. */
function comparePositions(a, b) {
  const x = parseDecimal(a),
    y = parseDecimal(b);
  const scale = Math.max(x.scale, y.scale);
  const d = scaled(x, scale) - scaled(y, scale);
  return d < 0n ? -1 : d > 0n ? 1 : 0;
}

/**
 * DG-585 (row move): the position that puts each of `moves` [{ id, after }]
 * (at most 500) right after its `after` row in the table's order (position,
 * then id), or first when `after` is null; the moves apply in order, each
 * seeing the ones before it. The new position lies strictly between the
 * anchor's and the next higher position among the other rows (private form
 * answers count as neighbours), through `positionBetween`; a row tied with
 * the anchor stays before the moved row. The store is locked first (after
 * the transaction's policy lock, the guarded statements' own order), so no
 * other write lands between this read and the `setRows` that writes the
 * answer. An `after` that is the row itself, not a row of this store, or a
 * private form answer (without `answers`) is `invalid-input` (reason `after`), a hidden row
 * answered as a missing one. Answers a Map of row id to position; a full
 * gap is `position-exhausted`. A row already right after its anchor (or
 * already first for null), before any other move of the call, maps to null:
 * it stays where it is, and the caller writes nothing for it. Run it inside
 * a store transaction.
 */
export async function movePositions(db, { storeId, moves, answers = null }) {
  const store = uuid(storeId, "store");
  const list = batch(moves).map((move) => {
    const id = uuid(move?.id, "row");
    const after = move.after == null ? null : uuid(move.after, "after");
    if (after === id) throw invalid("after");
    return { id, after };
  });
  await runStatement(
    db,
    "SELECT id FROM table_stores WHERE id=$1::uuid FOR NO KEY UPDATE",
    [store],
  );
  const anchors = [...new Set(list.map((m) => m.after).filter(Boolean))];
  const known = new Map();
  if (anchors.length)
    for (const row of (
      await runStatement(
        db,
        `SELECT r.id, r.position::text AS position FROM table_rows r WHERE r.store_id=$1::uuid AND r.id = ANY($2::uuid[]) AND ${shownSql(db, store, answers)}`,
        [store, anchors],
      )
    ).rows)
      known.set(row.id, row.position);
  // The rows moved so far, at their new positions; their stored ones are
  // passed over in the reads below.
  const moved = new Map();
  const stays = new Set();
  for (const move of list) {
    let low = null;
    if (move.after !== null) {
      low = moved.get(move.after) ?? known.get(move.after);
      if (low === undefined) throw invalid("after");
    }
    // Onto its own spot: the row's predecessor in the table's order (every
    // row counted, private answers too) is already the anchor. Checked only
    // while no row of this call has moved, so stored positions are the order.
    if (moved.size === 0) {
      const here = (
        await runStatement(
          db,
          `SELECT (SELECT p.id FROM table_rows p WHERE p.store_id=r.store_id AND p.id<>r.id AND (p.position, p.id) < (r.position, r.id) ORDER BY p.position DESC, p.id DESC LIMIT 1) AS before FROM table_rows r WHERE r.store_id=$1::uuid AND r.id=$2::uuid AND ${shownSql(db, store, answers)}`,
          [store, move.id],
        )
      ).rows[0];
      if (here && (here.before ?? null) === move.after) {
        stays.add(move.id);
        continue;
      }
    }
    const skip = [move.id, ...moved.keys()];
    const next = (
      await runStatement(
        db,
        low === null
          ? "SELECT position::text AS position FROM table_rows WHERE store_id=$1::uuid AND NOT (id = ANY($2::uuid[])) ORDER BY position, id LIMIT 1"
          : "SELECT position::text AS position FROM table_rows WHERE store_id=$1::uuid AND NOT (id = ANY($2::uuid[])) AND position > $3::numeric ORDER BY position, id LIMIT 1",
        low === null ? [store, skip] : [store, skip, low],
      )
    ).rows[0];
    let high = next ? next.position : null;
    for (const [id, position] of moved)
      if (
        id !== move.id &&
        (low === null || comparePositions(position, low) > 0) &&
        (high === null || comparePositions(position, high) < 0)
      )
        high = position;
    stays.delete(move.id);
    moved.delete(move.id);
    moved.set(move.id, positionBetween(low, high));
  }
  for (const id of stays) moved.set(id, null);
  return moved;
}

/**
 * DG-593: the cells of copies of plain values (`holdsOrigins`: what a table in
 * Public shows of other tables, its totals, a chart's fixed copy) that were
 * worked out with one of `rowIds` (rows of `storeId`), however many tables
 * away, are emptied, each as a whole. Sent before these rows are deleted, in
 * the same transaction and with the store already held.
 * A caller that deletes more rows than one `deleteRows` takes sends this once
 * with all of them first (`removeAll`, table-history.mjs): the copies are then
 * held in one list, and the deletes find no such cell any more.
 *
 * Lock order, as in an erase (`erase_table_rows`, migration 187), in taking a
 * copy and in an approval (table-publishing.mjs): the table's own store, then
 * every copy at once in one list by id, the table's own copies and those of
 * other tables alike. The first cell is emptied only when all are held
 * (`array_agg` reads them to the end).
 */
export async function emptyCopiedCells(db, { storeId, rowIds }) {
  await runStatement(
    db,
    `WITH held AS MATERIALIZED (
       SELECT st.id FROM table_stores st
        WHERE st.id IN (
          SELECT cp.id FROM table_stores cp WHERE cp.source_store_id=$1::uuid
          UNION SELECT k.store_id FROM table_links k
            JOIN table_stores cp ON cp.id=k.store_id AND ${holdsOrigins("cp")}
           WHERE k.target_store_id=$1::uuid AND k.target_row_id=ANY($2::uuid[]))
        ORDER BY st.id FOR NO KEY UPDATE OF st),
     list AS (SELECT array_agg(held.id ORDER BY held.id) AS ids FROM held)
     SELECT count(public.empty_copied_cells(c.id, $1::uuid, $2::uuid[]))::int AS copies
       FROM list, unnest(list.ids) AS c(id)`,
    [storeId, rowIds],
  );
}

/**
 * Deletes `rows` [{ id, version? }] (at most 500), all or none: a row whose
 * version is given and differs applies nothing (`cell-changed`); a row
 * already gone is skipped. The change keeps the whole row in `before`; the
 * row's own link entries go with it. A private form answer is absent here,
 * as in readPage: skipped as gone, unless `answers` is the scope of this store
 * (table-answer-scope.mjs). The actor's own answer of a form that hides names
 * is refused (`ownHidden`, DG-590). A private answer's change is marked `"@private": true` on
 * its `before` side (DG-615), so a table restore never adds it back. The
 * `before` side also names who added the row (`"@by"`, `CREATOR_KEY`,
 * DG-585), for an undelete: of an answer that hides who sent it, the form's
 * id, and with `ownOnly` the change itself names the form too (`ownAuthor`).
 *
 * DG-593: `columns` is the whole definition in force (computed columns too);
 * the change then says which cells were people (`PERSON_KEY`). Its caller
 * holds the store and has checked them (`typeCheck`). Without `columns` the
 * change says that nobody knows.
 *
 * DG-593: an ordinary delete is one statement. It looks up itself whether a
 * copy in Public shows a value worked out with one of the rows (`origins`).
 * Only then it deletes nothing yet, those cells are emptied
 * (`emptyCopiedCells`), and it is sent again: two statements more, and only
 * after every refusal had its turn. The entries that name the rows are gone by
 * then, so the second time finds none.
 * Answers `{ seq, deleted }`.
 */
export async function deleteRows(
  db,
  {
    storeId,
    guard,
    rows,
    via,
    columns = null,
    ownOnly = false,
    answers = null,
  },
) {
  const store = uuid(storeId, "store");
  const g = guardOf(guard);
  const input = batch(rows).map((row) => ({
    id: uuid(row?.id, "row"),
    version: row.version == null ? null : row.version,
  }));
  for (const row of input)
    if (
      row.version !== null &&
      (!Number.isSafeInteger(row.version) || row.version < 1)
    )
      throw invalid("version");
  const { values, bind } = binder();
  const G = guardSql(bind, store, g);
  const foreign = foreignRows(bind, G, ownOnly);
  const sql = `WITH ${[
    ...G.ctes,
    `inp AS (SELECT x.* FROM ROWS FROM (jsonb_to_recordset(${bind(JSON.stringify(input))}::jsonb) AS (id uuid, version integer)) WITH ORDINALITY AS x(id, version, ord))`,
    `l AS (SELECT r.id, r.cells, r.version, r.position, r.created_by, r.updated_by, r.updated_at, r.via_form, r.private_answer AS private${ownOnly ? `, ${ownAuthor(G)}` : ""} FROM table_rows r WHERE r.store_id=${G.s} AND r.id IN (SELECT id FROM inp) AND ${shownSql(db, store, answers)} AND EXISTS (SELECT 1 FROM s) ORDER BY r.id FOR UPDATE OF r)`,
    `bad AS (SELECT inp.id FROM inp JOIN l ON l.id=inp.id WHERE inp.version IS NOT NULL AND l.version<>inp.version)`,
    `nw AS (SELECT l.id, l.cells, l.position, l.private, l.created_by${ownOnly ? ", l.author" : ""}, inp.ord FROM l JOIN inp ON inp.id=l.id)`,
    `chk AS (SELECT s.id, s.change_seq, s.row_count, s.bytes, (SELECT count(*) FROM bad)::int AS clashes, ${foreign} AS foreign_rows, ${ownHiddenRows(G, "l")} AS own_hidden, (SELECT jsonb_agg(DISTINCT k.target_row_id) FROM table_links k JOIN table_stores cp ON cp.id=k.store_id AND ${holdsOrigins("cp")} WHERE k.target_store_id=${G.s} AND k.target_row_id IN (SELECT id FROM l)) AS origins FROM s)`,
    `go AS (SELECT * FROM chk WHERE clashes=0 AND foreign_rows=0 AND own_hidden=0 AND origins IS NULL)`,
    `w AS (DELETE FROM table_rows r USING nw, go WHERE r.store_id=${G.s} AND r.id=nw.id RETURNING r.id, octet_length(r.cells::text) AS size)`,
    `lk AS (DELETE FROM table_links k USING nw, go WHERE k.store_id=${G.s} AND k.row_id=nw.id)`,
    // DG-588: a deleted row leaves every copy taken of the table at once.
    `cs AS (SELECT cp.id FROM table_stores cp, go WHERE cp.source_store_id=go.id ORDER BY cp.id FOR NO KEY UPDATE OF cp)`,
    `cr AS (DELETE FROM table_rows r USING cs, nw WHERE r.store_id=cs.id AND r.id=nw.id RETURNING r.store_id, octet_length(r.cells::text) AS size)`,
    `ck AS (DELETE FROM table_links k USING cs, nw WHERE k.store_id=cs.id AND k.row_id=nw.id)`,
    `cn AS (UPDATE table_stores cp SET row_count=cp.row_count - x.n, bytes=cp.bytes - x.size FROM (SELECT store_id, count(*) AS n, sum(size) AS size FROM cr GROUP BY store_id) x WHERE cp.id=x.store_id)`,
    `c AS (INSERT INTO table_row_changes(store_id, seq, row_id, actor, via, before, after) SELECT ${G.s}, go.change_seq + row_number() OVER (ORDER BY nw.ord), nw.id, ${ownOnly ? "nw.author" : G.actor}, ${bind(viaOf(via))}, nw.cells || jsonb_build_object('${POSITION_KEY}', nw.position::text) || ${privateMark("nw")} || ${creatorMark("nw")} || ${rowMark(bind, columns, "nw.cells")}, NULL FROM nw, go RETURNING seq)`,
    `n AS (UPDATE table_stores SET change_seq=go.change_seq + (SELECT count(*) FROM nw), row_count=go.row_count - (SELECT count(*) FROM nw), bytes=go.bytes - (SELECT COALESCE(sum(octet_length(cells::text)), 0) FROM nw) FROM go WHERE table_stores.id=go.id RETURNING table_stores.change_seq)`,
  ].join(",\n")}
SELECT ${G.checks}, (SELECT row_to_json(chk) FROM chk) AS chk, (SELECT count(*) FROM go)::int AS applied, (SELECT max(seq) FROM c) AS seq, (SELECT count(*) FROM w)::int AS deleted, (SELECT jsonb_agg(jsonb_build_object('id', b.id, 'found', true, 'version', l.version, 'updatedBy', l.updated_by, 'updatedAt', l.updated_at)) FROM bad b JOIN l ON l.id=b.id) AS clashes`;
  const send = async () => {
    const row = (await runStatement(db, prepared(sql), values)).rows[0];
    refused(row);
    notOwn(row.chk);
    ownHidden(row.chk);
    if (row.clashes?.length)
      throw new TableRowsError("cell-changed", {
        rows: row.clashes.map((c) => ({ ...c, cells: {}, authors: {} })),
      });
    return row;
  };
  let row = await send();
  if (row.chk?.origins?.length) {
    await emptyCopiedCells(db, { storeId: store, rowIds: row.chk.origins });
    row = await send();
  }
  if (!row.applied) throw new TableRowsError("table-gone");
  return {
    seq: row.seq == null ? null : Number(row.seq),
    deleted: row.deleted,
  };
}

/**
 * DG-615 (RS-45 contract, section 4.4): erases rows of one table for good.
 * Each row goes with its private answer, all of its changes (so no restore
 * brings it back) and its link entries both ways; a receipt without content
 * (`table_erasures`: store, row, actor, time) records each erased row. The
 * delete itself is the SECURITY DEFINER `erase_table_rows` (migration 164):
 * the runtime holds no DELETE on the append-only changes.
 *
 * Built and switched off (owner decision 2026-12-19): unless `enabled` is
 * exactly `true` (the operator's ATLAS_TABLE_ERASURE=on, config.mjs) it
 * throws `erasure-off` before any statement, so nothing is deleted until the
 * owner approves the retention rules (G-RETENTION) and switches it on.
 * Its callers are table-row-services' `erase` (slice S5: the route
 * `POST /api/v1/tables/{tableId}/rows/erase` and the MCP `table` verb
 * `erase`), inside its `write` (the rights check and `ownOnly`), as `remove`
 * calls `deleteRows`, and its `eraseAnswerBatches` (DG-615 milestones 3 and
 * 4: a person's own answers, after the read decision on each table, and an
 * administrator's erase of one person's answers, after the administrator
 * check); nothing else calls this (managed-table-erasure.test.mjs holds it
 * to those two call sites).
 *
 * The write is guarded like every row write (`guardSql`). With `ownOnly`,
 * every named row must exist and be created by the actor, or be the answer
 * the actor sent (`answeredBy`), else `not-own-row` and nothing is erased (an
 * already erased row counts as not own: fail closed). With `answersOf` (a
 * subject id), every named row must exist and be that person's form answer
 * (`via_form` set, `created_by` the person, or named in `form_answers`), else
 * `not-own-answer` and nothing is erased, checked in the same statement as
 * the erase; `trashed` (only with `answersOf`) lets the guard
 * pass a table in the Trash. Returns `{ erased }`, the rows anything was
 * erased of; erasing them again erases 0.
 */
export async function eraseRows(
  db,
  {
    storeId,
    guard,
    rows,
    enabled,
    ownOnly = false,
    answersOf = null,
    trashed = false,
  },
) {
  if (enabled !== true) throw new TableRowsError("erasure-off");
  const store = uuid(storeId, "store");
  const g = guardOf(guard);
  const ids = [...new Set(batch(rows).map((row) => uuid(row?.id, "row")))];
  const only = erasedOnly({ ownOnly, answersOf, trashed });
  const { values, bind } = binder();
  const G = guardSql(bind, store, g, { trashed: only.trashed });
  const list = `${bind(ids)}::uuid[]`;
  const foreign = foreignErased(bind, G, list, only);
  // Sent unnamed: it runs rarely, and its one write is the function call.
  const sql = `WITH ${[
    ...G.ctes,
    `chk AS (SELECT s.id, ${foreign} AS foreign_rows FROM s)`,
    `e AS (SELECT public.erase_table_rows(chk.id, ${list}, ${G.actor}) AS n FROM chk WHERE chk.foreign_rows=0)`,
  ].join(",\n")}
SELECT ${G.checks}, (SELECT row_to_json(chk) FROM chk) AS chk, (SELECT n FROM e) AS erased`;
  const row = (await runStatement(db, sql, values)).rows[0];
  refused(row);
  notOwnErased(row.chk, only);
  if (row.erased == null) throw new TableRowsError("table-gone");
  return { erased: row.erased };
}

/**
 * The erase's limit to some rows: `ownOnly` (the table's `rows.own`) or
 * `answersOf` (DG-615 milestones 3 and 4: one person's form answers, a
 * subject id), never both; `trashed` (the administrator's erase reaches
 * tables in the Trash) only with `answersOf`.
 */
function erasedOnly({ ownOnly, answersOf, trashed }) {
  if (typeof ownOnly !== "boolean") throw invalid("ownOnly");
  if (typeof trashed !== "boolean") throw invalid("trashed");
  if (answersOf === null || answersOf === undefined) {
    if (trashed) throw invalid("trashed");
    return { ownOnly, answersOf: null, trashed: false };
  }
  if (ownOnly) throw invalid("answersOf");
  return { ownOnly: false, answersOf: uuid(answersOf, "answersOf"), trashed };
}

/**
 * With `ownOnly`, the count of named rows that do not exist in the store or
 * were not created by the actor (fail closed); with `answersOf`, of named
 * rows that are not that person's form answers in the store (`via_form`
 * set, `created_by` the person); without either, always 0. Either way an
 * answer the person sent is theirs by its entry (`answeredBy`), also when its
 * row is deleted and only its changes are left to erase.
 */
function foreignErased(bind, G, list, only) {
  const sentBy = (person) => `AND NOT ${answeredBy(G.s, "i.id", person)}`;
  if (only.answersOf)
    return `(SELECT count(*) FROM unnest(${list}) AS i(id) WHERE NOT EXISTS (SELECT 1 FROM table_rows r WHERE r.store_id=${G.s} AND r.id=i.id AND r.via_form IS NOT NULL AND r.created_by=${bind(only.answersOf)}::uuid) ${sentBy(`${bind(only.answersOf)}::uuid`)})::int`;
  return only.ownOnly
    ? `(SELECT count(*) FROM unnest(${list}) AS i(id) WHERE NOT EXISTS (SELECT 1 FROM table_rows r WHERE r.store_id=${G.s} AND r.id=i.id AND r.created_by=${G.actor}) ${sentBy(G.actor)})::int`
    : "0";
}

/** `not-own-row`, or with `answersOf` `not-own-answer`, when a named row is foreign. */
function notOwnErased(chk, only) {
  if (only.answersOf && chk && Number(chk.foreign_rows) > 0)
    throw new TableRowsError("not-own-answer", {
      rows: Number(chk.foreign_rows),
    });
  notOwn(chk);
}

/**
 * DG-615 (slice S5): what `eraseRows` of the same rows would erase, read
 * without writing: `{ rows, changes, links, threads, pictures }`. `rows` is
 * the number `eraseRows` answers as `erased` (the named rows anything
 * would go of); `changes` the rows' changes; `links` the link entries both
 * ways, without those that say where a cell of a copy came from (`holdsOrigins`,
 * DG-593: they go as well, but nobody linked anything there); `threads` the comment threads on the rows; `pictures` the distinct
 * pictures of those threads' entries. The predicates are those of
 * `erase_table_rows` and `erase_row_comments` (migration 174). Guarded and
 * refused as `eraseRows` is (`refused`, then `not-own-row` with `ownOnly`);
 * it takes the store's lock but locks no row or thread. Run in the erase's
 * own transaction just before it, its counts are what that snapshot held:
 * a thread another transaction commits in between can still go with the
 * erase. Sent unnamed, as `eraseRows` is.
 */
export async function countErasure(
  db,
  { storeId, guard, rows, ownOnly = false, answersOf = null, trashed = false },
) {
  const store = uuid(storeId, "store");
  const g = guardOf(guard);
  const ids = [...new Set(batch(rows).map((row) => uuid(row?.id, "row")))];
  const only = erasedOnly({ ownOnly, answersOf, trashed });
  const { values, bind } = binder();
  const G = guardSql(bind, store, g, { trashed: only.trashed });
  const list = `${bind(ids)}::uuid[]`;
  const foreign = foreignErased(bind, G, list, only);
  const sql = `WITH ${[
    ...G.ctes,
    `chk AS (SELECT s.id, ${foreign} AS foreign_rows FROM s)`,
    `cr AS (SELECT r.id FROM table_rows r JOIN s ON r.store_id=s.id WHERE r.id=ANY(${list}))`,
    `cc AS (SELECT h.row_id FROM table_row_changes h JOIN s ON h.store_id=s.id WHERE h.row_id=ANY(${list}))`,
    `cl AS (SELECT CASE WHEN k.store_id=s.id AND k.row_id=ANY(${list}) THEN k.row_id ELSE k.target_row_id END AS row_id, EXISTS (SELECT 1 FROM table_stores cp WHERE cp.id=k.store_id AND ${holdsOrigins("cp")}) AS origin FROM table_links k JOIN s ON (k.store_id=s.id AND k.row_id=ANY(${list})) OR (k.target_store_id=s.id AND k.target_row_id=ANY(${list})))`,
    // The table's own document, and its drafts once it is in Public.
    `own AS (SELECT st.document_id AS id FROM table_stores st JOIN s ON st.id=s.id UNION SELECT d.id FROM table_stores st JOIN s ON st.id=s.id JOIN documents d ON d.published_as=st.document_id)`,
    `ct AS (SELECT t.id, t.anchor->>'rowId' AS row_id FROM comment_threads t JOIN own ON own.id=t.document_id WHERE t.anchor->>'kind'='row' AND t.anchor->>'rowId'=ANY(${list}::text[]))`,
    `cp AS (SELECT DISTINCT e.picture_id FROM comment_entries e JOIN ct ON e.thread_id=ct.id WHERE e.picture_id IS NOT NULL)`,
  ].join(",\n")}
SELECT ${G.checks}, (SELECT row_to_json(chk) FROM chk) AS chk, (SELECT count(*) FROM (SELECT id::text FROM cr UNION SELECT row_id::text FROM cc UNION SELECT row_id::text FROM cl UNION SELECT row_id FROM ct) u)::int AS rows, (SELECT count(*) FROM cc)::int AS changes, (SELECT count(*) FROM cl WHERE NOT origin)::int AS links, (SELECT count(*) FROM ct)::int AS threads, (SELECT count(*) FROM cp)::int AS pictures`;
  const row = (await runStatement(db, sql, values)).rows[0];
  refused(row);
  notOwnErased(row.chk, only);
  if (row.chk == null) throw new TableRowsError("table-gone");
  return {
    rows: row.rows,
    changes: row.changes,
    links: row.links,
    threads: row.threads,
    pictures: row.pictures,
  };
}

/**
 * DG-615 (milestones 3 and 4): the per-person answer reads. An answer is a
 * row written through a form (`via_form IS NOT NULL`); its person is
 * `created_by` (a team-list row is never one) or, always for a hidden name,
 * the respondent of its `form_answers` entry (DG-590). Both are asked: rows
 * from before migration 179 or from a restored dump have no entry. `gone` says
 * the answer was deleted and only its changes still hold it; whoever asks for
 * living answers leaves those out. Each read is bounded to the workspace's stores (`tenantId`) and served by the indexes
 * `table_rows_answers` (migration 167) and `form_answers_respondent` (179).
 */
const ANSWERS_OF_PERSON = `(SELECT x.store_id, x.id, false AS gone FROM public.table_rows x
              WHERE x.created_by=$2::uuid AND x.via_form IS NOT NULL
              UNION SELECT fe.store_id, fe.row_id, fe.gone_at IS NOT NULL FROM public.form_answers fe
              WHERE fe.respondent=$2::uuid)`;

/**
 * The stores of the workspace holding answers of `subjectId`, by store id:
 * `[{ storeId, documentId, title, answers, deleted }]`. Tables in the Trash
 * only with `trashed` (the administrator's erase); the person's own list
 * never. `answers` counts living ones. `deleted` counts the deleted ones whose
 * changes are still kept, and only with `deleted: true` (an erase): without
 * it, it is 0 and a store holding nothing else is left out.
 */
export async function answerStores(
  db,
  { tenantId, subjectId, trashed = false, deleted = false },
) {
  if (typeof trashed !== "boolean") throw invalid("trashed");
  if (typeof deleted !== "boolean") throw invalid("deleted");
  const { rows } = await runStatement(
    db,
    `SELECT a.store_id, s.document_id, d.title, a.answers, a.deleted
       FROM (SELECT r.store_id, (count(*) FILTER (WHERE NOT r.gone))::int AS answers,
                    (count(*) FILTER (WHERE r.gone))::int AS deleted
               FROM ${ANSWERS_OF_PERSON} r
              WHERE $4::boolean OR NOT r.gone
              GROUP BY r.store_id) a
       JOIN public.table_stores s ON s.id=a.store_id AND s.tenant_id=$1::uuid
       JOIN public.documents d ON d.id=s.document_id
      WHERE $3::boolean OR d.deleted_at IS NULL
      ORDER BY a.store_id`,
    [uuid(tenantId, "tenant"), uuid(subjectId, "subject"), trashed, deleted],
  );
  return rows.map((row) => ({
    storeId: row.store_id,
    documentId: row.document_id,
    title: row.title,
    answers: row.answers,
    deleted: row.deleted,
  }));
}

/**
 * One page of the answers of `subjectId` in `storeIds`, newest first
 * (`answeredAt`, then store and row id, descending): `{ rows: [{ storeId,
 * rowId, answeredAt, private, changed, cells }], next }`, `changed` whether
 * somebody else changed a cell of it since. `after` is the previous
 * page's `next` (`{ at, store, row }`, `at` with microseconds); `next` is
 * null on the last page.
 */
export async function answerPage(
  db,
  { storeIds, subjectId, after = null, limit },
) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw invalid("limit");
  const stores = (Array.isArray(storeIds) ? storeIds : []).map((id) =>
    uuid(id, "store"),
  );
  if (!stores.length) return { rows: [], next: null };
  const values = [stores, uuid(subjectId, "subject"), limit + 1];
  let keyset = "";
  if (after !== null) {
    if (typeof after?.at !== "string" || after.at.length > 40)
      throw invalid("after");
    values.push(after.at, uuid(after.store, "after"), uuid(after.row, "after"));
    keyset =
      " AND (r.created_at, r.store_id, r.id) < ($4::timestamptz, $5::uuid, $6::uuid)";
  }
  const { rows } = await runStatement(
    db,
    `SELECT r.store_id, r.id, r.cells, r.private_answer,
            EXISTS (SELECT 1 FROM public.table_row_changes c
                     WHERE c.store_id=r.store_id AND c.row_id=r.id AND c.actor<>r.created_by
                       AND c.before IS NOT NULL AND c.after IS NOT NULL
                       AND EXISTS (SELECT 1 FROM jsonb_object_keys(c.before || c.after) k WHERE left(k, 1) <> '@')) AS changed,
            to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at
       FROM ${ANSWERS_OF_PERSON} o
       JOIN public.table_rows r ON r.store_id=o.store_id AND r.id=o.id
      WHERE r.store_id=ANY($1::uuid[]) AND NOT o.gone${keyset}
      ORDER BY r.created_at DESC, r.store_id DESC, r.id DESC
      LIMIT $3`,
    values,
  );
  const page = rows.slice(0, limit).map((row) => ({
    storeId: row.store_id,
    rowId: row.id,
    answeredAt: new Date(row.at).toISOString(),
    private: row.private_answer === true,
    changed: row.changed === true,
    cells: row.cells ?? {},
    at: row.at,
  }));
  const last = page.at(-1);
  return {
    rows: page.map(({ at: _at, ...row }) => row),
    next:
      rows.length > limit
        ? { at: last.at, store: last.storeId, row: last.rowId }
        : null,
  };
}

/**
 * At most `limit` answer ids of `subjectId` in `storeIds`, by store id then
 * row id (the order an erase takes them): `[{ storeId, rowId }]`. Deleted ones
 * whose changes are still kept are among them.
 */
export async function answerIds(db, { storeIds, subjectId, limit }) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw invalid("limit");
  const stores = (Array.isArray(storeIds) ? storeIds : []).map((id) =>
    uuid(id, "store"),
  );
  if (!stores.length) return [];
  const { rows } = await runStatement(
    db,
    `SELECT r.store_id, r.id FROM ${ANSWERS_OF_PERSON} r
      WHERE r.store_id=ANY($1::uuid[])
      ORDER BY r.store_id, r.id
      LIMIT $3`,
    [stores, uuid(subjectId, "subject"), limit],
  );
  return rows.map((row) => ({ storeId: row.store_id, rowId: row.id }));
}

/**
 * The step after the owner confirmed a column's removal: every cell of
 * `key` leaves `cells`, each kept in its row's change (`before`) for the 90
 * days changes are kept; a private answer's change is marked
 * `"@private": true` on both sides (DG-615). One guarded statement.
 * Answers `{ seq, rows }`.
 */
export async function removeColumnCells(
  db,
  { storeId, guard, key: column, via },
) {
  const store = uuid(storeId, "store");
  const g = guardOf(guard);
  const k = lit(column);
  const { values, bind } = binder();
  const G = guardSql(bind, store, g);
  const sql = `WITH ${[
    ...G.ctes,
    `l AS (SELECT r.id, r.cells, r.position, r.private_answer AS private FROM table_rows r WHERE r.store_id=${G.s} AND r.cells ? ${k} AND EXISTS (SELECT 1 FROM s) ORDER BY r.id FOR UPDATE OF r)`,
    `nw AS (SELECT l.id, l.private, l.cells->${k} AS value, octet_length(l.cells::text) - octet_length((l.cells - ${k})::text) AS freed, row_number() OVER (ORDER BY l.position, l.id) AS ord FROM l)`,
    `w AS (UPDATE table_rows SET cells=table_rows.cells - ${k}, version=table_rows.version + 1, updated_by=${G.actor}, updated_at=clock_timestamp() FROM nw, s WHERE table_rows.store_id=${G.s} AND table_rows.id=nw.id RETURNING table_rows.id)`,
    `c AS (INSERT INTO table_row_changes(store_id, seq, row_id, actor, via, before, after) SELECT ${G.s}, s.change_seq + nw.ord, nw.id, ${G.actor}, ${bind(viaOf(via))}, jsonb_build_object(${k}, nw.value) || ${privateMark("nw")} || ${NO_TYPES}, jsonb_build_object(${k}, NULL) || ${privateMark("nw")} || ${NO_TYPES} FROM nw, s RETURNING seq)`,
    `lk AS (DELETE FROM table_links t USING s WHERE t.store_id=${G.s} AND t.column_key=${k})`,
    `n AS (UPDATE table_stores SET change_seq=s.change_seq + (SELECT count(*) FROM nw), bytes=s.bytes - (SELECT COALESCE(sum(freed), 0) FROM nw) FROM s WHERE table_stores.id=s.id RETURNING table_stores.change_seq)`,
  ].join(",\n")}
SELECT ${G.checks}, (SELECT max(seq) FROM c) AS seq, (SELECT count(*) FROM w)::int AS rows`;
  const row = (await runStatement(db, sql, values)).rows[0];
  refused(row);
  return { seq: row.seq == null ? null : Number(row.seq), rows: row.rows };
}

/**
 * DG-586: the rows `rowIds` of a store with only the cells `keys`, a private
 * form answer left out without `answers`: `Map<rowId, cells>`. The caller decided the rights.
 */
export async function rowsById(db, { storeId, keys, rowIds, answers = null }) {
  const store = uuid(storeId, "store");
  keys.forEach(key);
  const ids = [...new Set(rowIds.map((id) => uuid(id, "row")))];
  if (!ids.length) return new Map();
  const { rows } = await runStatement(
    db,
    `SELECT r.id,
            (SELECT jsonb_object_agg(k, r.cells->k) FROM unnest($2::text[]) AS k
              WHERE r.cells ? k) AS cells
       FROM table_rows r
      WHERE r.store_id=$1::uuid AND r.id = ANY($3::uuid[]) AND ${shownSql(db, store, answers)}`,
    [store, keys, ids],
  );
  return new Map(rows.map((row) => [row.id, row.cells ?? {}]));
}

/**
 * DG-586: the rows of `sourceStoreId` whose link column `linkKey` points to a
 * row of `storeId` (to one of `rowIds`, or any when null), with only the cells
 * `keys`: `{ rows: [{ to, id, cells }], more }`, `more` true (and no rows) past
 * `max`. Private form answers are left out without `answers`, the scope of
 * `sourceStoreId`. The caller decided the rights.
 */
export async function linkingRows(
  db,
  { storeId, sourceStoreId, linkKey, rowIds = null, keys, max, answers = null },
) {
  key(linkKey);
  keys.forEach(key);
  const ids = rowIds === null ? null : rowIds.map((id) => uuid(id, "row"));
  if (ids && !ids.length) return { rows: [], more: false };
  const { rows } = await runStatement(
    db,
    `SELECT l.target_row_id AS "to", x.id,
            (SELECT jsonb_object_agg(k, x.cells->k) FROM unnest($4::text[]) AS k
              WHERE x.cells ? k) AS cells
       FROM table_links l
       JOIN table_rows x ON x.store_id=l.store_id AND x.id=l.row_id
      WHERE l.target_store_id=$1::uuid AND l.store_id=$2::uuid AND l.column_key=$3
        AND ($5::uuid[] IS NULL OR l.target_row_id = ANY($5::uuid[]))
        AND ${shownSql(db, sourceStoreId, answers, "x")}
      ORDER BY l.target_row_id, x.position, x.id
      LIMIT $6`,
    [
      uuid(storeId, "store"),
      uuid(sourceStoreId, "source store"),
      linkKey,
      keys,
      ids,
      max + 1,
    ],
  );
  if (rows.length > max) return { rows: [], more: true };
  return {
    rows: rows.map((row) => ({
      to: row.to,
      id: row.id,
      cells: row.cells ?? {},
    })),
    more: false,
  };
}

/**
 * DG-586: the rows whose link column `linkKey` names `rowId`, in their table's
 * order: `{ count, rows: [{ id, cells }] }`, `count` all of them, `rows` at
 * most `limit`. Private answers are neither counted nor answered without
 * `answers`, the scope of `sourceStoreId`. The caller
 * decided the rights.
 */
export async function rowsLinkingTo(
  db,
  { storeId, sourceStoreId, linkKey, rowId, keys, limit, answers = null },
) {
  key(linkKey);
  keys.forEach(key);
  const { rows } = await runStatement(
    db,
    `WITH n AS (
       SELECT DISTINCT x.id, x.position, x.cells
         FROM table_links l
         JOIN table_rows x ON x.store_id=l.store_id AND x.id=l.row_id
        WHERE l.target_store_id=$1::uuid AND l.store_id=$2::uuid AND l.column_key=$3
          AND l.target_row_id=$4::uuid AND ${shownSql(db, sourceStoreId, answers, "x")})
     SELECT (SELECT count(*)::int FROM n) AS count, n.id,
            (SELECT jsonb_object_agg(k, n.cells->k) FROM unnest($5::text[]) AS k
              WHERE n.cells ? k) AS cells
       FROM n ORDER BY n.position, n.id LIMIT $6`,
    [
      uuid(storeId, "store"),
      uuid(sourceStoreId, "source store"),
      linkKey,
      uuid(rowId, "row"),
      keys,
      limit,
    ],
  );
  return {
    count: rows[0]?.count ?? 0,
    rows: rows.map((row) => ({ id: row.id, cells: row.cells ?? {} })),
  };
}

/**
 * DG-586: how many rows of each table still name one of `rowIds` (rows of
 * `storeId`): `[{ documentId, keys, count }]` (`keys` the link columns),
 * the most first, at most `limit` tables. Private answers are not in `count`
 * but apart in `answers`, for a caller that sees them (`showsAnswers` with
 * `storeId` and `moved`). The caller decides which
 * of the tables may be mentioned. DG-593: a copy of plain values links
 * nothing (`holdsOrigins`): its entries say where its cells came from, so it is
 * no such table.
 */
export async function rowsNaming(db, { storeId, rowIds, limit }) {
  const { rows } = await runStatement(
    db,
    `SELECT l.store_id AS store, ts.document_id AS document, array_agg(DISTINCT l.column_key) AS keys, count(DISTINCT l.row_id) FILTER (WHERE NOT x.private_answer)::int AS count, count(DISTINCT l.row_id) FILTER (WHERE x.private_answer)::int AS answers, bool_or(${movedSql("ts")}) AS moved
       FROM table_links l
       JOIN table_rows x ON x.store_id=l.store_id AND x.id=l.row_id
       JOIN table_stores ts ON ts.id=l.store_id AND NOT (${holdsOrigins("ts")})
      WHERE l.target_store_id=$1::uuid AND l.target_row_id=ANY($2::uuid[])
      GROUP BY l.store_id, ts.document_id
      ORDER BY 4 DESC, 1 LIMIT $3`,
    [uuid(storeId, "store"), rowIds.map((id) => uuid(id, "row")), limit],
  );
  return rows.map((row) => ({
    documentId: row.document,
    keys: row.keys,
    count: row.count,
    answers: row.answers,
    storeId: row.store,
    moved: row.moved,
  }));
}

/**
 * DG-586: the rows of a linked table by name: for each of `texts` (compared
 * without case and outer spaces) the rows whose name is it, at most `each` a
 * text: `Map<text as compared, [{ id, name }]>`. `column` is the table's name
 * column, a plain one. The caller decided the rights.
 */
export async function rowsByName(db, { storeId, column, texts, each = 5 }) {
  const out = new Map();
  if (!texts.length) return out;
  const { rows } = await runStatement(
    db,
    `WITH q AS (SELECT DISTINCT lower(btrim(t)) AS k FROM unnest($2::text[]) AS t),
     n AS (SELECT r.id, r.position, ${cellTextSql(`r.cells->${lit(column.key)}`)} AS name FROM table_rows r WHERE r.store_id=$1::uuid AND NOT r.private_answer),
     m AS (SELECT q.k, n.id, n.name, row_number() OVER (PARTITION BY q.k ORDER BY n.position, n.id) AS at FROM q JOIN n ON lower(btrim(n.name))=q.k)
     SELECT k, id, name FROM m WHERE at <= $3 ORDER BY k, at`,
    [uuid(storeId, "store"), texts, each],
  );
  for (const row of rows) {
    if (!out.has(row.k)) out.set(row.k, []);
    out.get(row.k).push({ id: row.id, name: row.name });
  }
  return out;
}

/**
 * DG-586: the different texts of column `key`, the most frequent first, at
 * most `max`, from the first `rows` rows of the table: without case and outer
 * spaces two texts are one, answered as it is written first in the alphabet.
 */
export async function columnTexts(db, { storeId, key: name, rows, max }) {
  const c = `r.cells->${lit(key(name))}`;
  const found = await runStatement(
    db,
    `WITH t AS (SELECT ${cellTextSql("x.c")} AS name FROM (SELECT ${c} AS c FROM table_rows r WHERE r.store_id=$1::uuid AND NOT r.private_answer ORDER BY r.position, r.id LIMIT $2) x)
     SELECT min(btrim(name)) AS name FROM t WHERE btrim(name) <> '' GROUP BY lower(btrim(name)) ORDER BY count(*) DESC, lower(btrim(name)) LIMIT $3`,
    [uuid(storeId, "store"), rows, max],
  );
  return found.rows.map((row) => row.name);
}

/**
 * DG-586: how a table's rows are named by `column`, a plain one: `{ rows,
 * distinct, once }`: the rows with a name, the different names, and which of
 * `texts` (as compared: lower case, trimmed) name exactly one row.
 */
export async function nameFacts(db, { storeId, column, texts }) {
  const { rows } = await runStatement(
    db,
    `WITH n AS (SELECT lower(btrim(x.name)) AS k, count(*) AS n FROM (SELECT ${cellTextSql(`r.cells->${lit(column.key)}`)} AS name FROM table_rows r WHERE r.store_id=$1::uuid AND NOT r.private_answer) x WHERE btrim(x.name) <> '' GROUP BY 1)
     SELECT coalesce(sum(n),0)::int AS rows, count(*)::int AS distinct, coalesce(array_agg(k) FILTER (WHERE n=1 AND k = ANY($2::text[])), '{}') AS once FROM n`,
    [uuid(storeId, "store"), texts],
  );
  const [facts] = rows;
  return {
    rows: facts.rows,
    distinct: facts.distinct,
    once: new Set(facts.once),
  };
}

/** DG-586: the names of `column` about as long as one of `texts` (two letters more or fewer), at most `max`. */
export async function similarNames(
  db,
  { storeId, column, texts, max = 5_000 },
) {
  const { rows } = await runStatement(
    db,
    `SELECT DISTINCT btrim(x.name) AS name FROM (SELECT ${cellTextSql(`r.cells->${lit(column.key)}`)} AS name FROM table_rows r WHERE r.store_id=$1::uuid AND NOT r.private_answer) x
      WHERE btrim(x.name) <> '' AND EXISTS (SELECT 1 FROM unnest($2::text[]) AS t WHERE abs(char_length(btrim(x.name)) - char_length(btrim(t))) <= 2)
      ORDER BY 1 LIMIT $3`,
    [uuid(storeId, "store"), texts, max],
  );
  return rows.map((row) => row.name);
}

/**
 * A linked table's rows by name, as SQL (`id`, `name`, `person`: whether the
 * name is a person's): from its cells, or as given.
 */
function namesSql(names, bind) {
  if (!names?.storeId && !names?.ids)
    return "SELECT NULL::uuid AS id, NULL::text AS name, false AS person WHERE false";
  if (names.ids)
    return `SELECT id, name, person FROM unnest(${bind(names.ids.map((id) => uuid(id, "row")))}::uuid[], ${bind(names.texts)}::text[], ${bind(names.people ?? names.ids.map(() => false))}::boolean[]) AS x(id, name, person)`;
  return `SELECT x.id, ${names.column ? cellTextSql(`x.cells->${lit(names.column.key)}`) : "NULL::text"} AS name, false AS person FROM table_rows x WHERE x.store_id=${bind(uuid(names.storeId, "names store"))}::uuid AND NOT x.private_answer`;
}

const PERSON_ID_SQL =
  "'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'";
/** SQL: whether the cell `c`, written while its column was a Person column, holds a person's id. */
const holdsPerson = (c) =>
  `(CASE WHEN jsonb_typeof(${c})='string' THEN (${c}#>>'{}') ~* ${PERSON_ID_SQL} ELSE false END)`;
/** SQL: that id, null when it holds none. */
const personId = (c) =>
  `(CASE WHEN ${holdsPerson(c)} THEN (${c}#>>'{}')::uuid END)`;

/**
 * DG-593: which words of a column's texts a person typed, by the change log:
 * the CTEs after `l` (`id`: the rows) and `pc` (`id`, `o`, `t`, `person`: the
 * texts asked about). `un` then holds the `id` and `o` of every text with a
 * word that is not known to be typed: Atlas may have taken it from a linked
 * table while the column was a link, and not every reader may open that table.
 *
 * A word is a part of a text between ";", compared as names are. It is typed
 * when the log shows somebody write it: as a link's entry without `p`, or in a
 * text that did not have it before. It is not, whatever else the log says, when
 * the log shows it with `p`, or shows a link become text with a word nobody had
 * typed there (the row's name then). And nobody can tell, so it is not typed
 * either, when
 * - no change of the row names it, or it stood in the text before the oldest
 *   change the log still has;
 * - the change that wrote it may have brought an older text back, whose own
 *   change is gone: the log no longer begins with the store's first change.
 *   After a clean-up this holds for every word written while the column was
 *   text, except in a row a form or an import added;
 * - it came with the copy of a table: an add in a copied table is not told
 *   apart from one. A row a form or an import added was written by it.
 *
 * Reads the changes of each row through the index by row, in the one statement.
 */
function typedWordsSql(s, k) {
  const list = (c) => `jsonb_typeof(${c})='array'`;
  return [
    `lg AS MATERIALIZED (SELECT EXISTS (SELECT 1 FROM table_row_changes z WHERE z.store_id=${s} AND z.seq=1) AS whole, EXISTS (SELECT 1 FROM table_stores st JOIN documents d ON d.id=st.document_id OR d.published_as=st.document_id JOIN copy_origins o ON o.document_id=d.id WHERE st.id=${s}) AS copied)`,
    // `sure`: the log would show it if this change brought an older text back.
    `ev AS MATERIALIZED (SELECT l.id, c.seq, c.before IS NULL AS added, c.before->${k} AS was, c.after->${k} AS now, (${list(`c.before->${k}`)} AND c.after IS NOT NULL AND ${list(`c.after->${k}`)} IS NOT TRUE) IS TRUE AS turned, c.seq = min(c.seq) OVER (PARTITION BY l.id) AS oldest, ((c.before IS NULL AND c.via IN ('form', 'import')) OR (lg.whole AND NOT (lg.copied AND c.before IS NULL))) AS sure FROM l JOIN table_row_changes c ON c.store_id=${s} AND c.row_id=l.id AND (c.before ? ${k} OR c.after ? ${k}) CROSS JOIN lg)`,
    // One row a word of a change: on which side it is, in a link's entry or in a text.
    `wd AS (SELECT ev.id, ev.seq, ${wordSql("u.w")} AS word, ev.added, ev.turned, ev.oldest, ev.sure, bool_or(y.taken) AS taken, bool_or(y.entry AND NOT y.taken) AS said, bool_or(y.entry AND NOT y.taken AND x.old) AS said_before, bool_or(NOT y.entry AND x.old) AS text_before, bool_or(NOT y.entry AND NOT x.old) AS text_after FROM ev CROSS JOIN LATERAL (VALUES (true, ev.was), (false, ev.now)) AS x(old, c) CROSS JOIN LATERAL (SELECT e->>'t' AS t, ${takenSql("e")} AS taken, true AS entry FROM jsonb_array_elements(CASE WHEN ${list("x.c")} THEN x.c ELSE '[]'::jsonb END) e UNION ALL SELECT ${cellTextSql("x.c")}, false, false WHERE ${list("x.c")} IS FALSE) y CROSS JOIN LATERAL regexp_split_to_table(y.t, ';') AS u(w) WHERE ${wordSql("u.w")} <> '' GROUP BY 1, 2, 3, 4, 5, 6, 7)`,
    `ty AS MATERIALIZED (SELECT wd.id, wd.word FROM wd GROUP BY 1, 2 HAVING NOT bool_or(wd.taken OR (wd.turned AND wd.text_after AND NOT wd.said_before)) AND (bool_or(wd.said) OR (bool_or(wd.text_after AND NOT wd.text_before AND NOT wd.turned AND wd.sure) AND NOT bool_or((wd.oldest AND wd.text_before) OR (wd.added AND wd.text_after AND NOT wd.sure)))))`,
    `un AS MATERIALIZED (SELECT DISTINCT pc.id, pc.o FROM pc CROSS JOIN LATERAL regexp_split_to_table(pc.t, ';') AS u(w) LEFT JOIN ty ON ty.id=pc.id AND ty.word=${wordSql("u.w")} WHERE NOT pc.person AND ${wordSql("u.w")} <> '' AND ty.id IS NULL)`,
  ];
}

/**
 * DG-593: for each of `texts` (`[{ rowId, text }]`), logged for column `key`
 * while it was no link, whether the log shows that a person typed it
 * (`typedWordsSql`). One statement for all.
 */
export async function typedTexts(db, { storeId, key: column, texts }) {
  const store = uuid(storeId, "store");
  const k = lit(key(column));
  if (!texts.length) return [];
  const { rows } = await runStatement(
    db,
    `WITH ${[
      `pc AS MATERIALIZED (SELECT x.id, x.o, x.t, false AS person FROM jsonb_to_recordset($2::jsonb) AS x(id uuid, o bigint, t text))`,
      `l AS MATERIALIZED (SELECT DISTINCT pc.id FROM pc)`,
      ...typedWordsSql("$1::uuid", k),
    ].join(",\n")}
SELECT DISTINCT un.o::int AS o FROM un`,
    [
      store,
      JSON.stringify(
        texts.map(({ rowId, text }, o) => ({
          id: uuid(rowId, "row"),
          o,
          t: text,
        })),
      ),
    ],
  );
  const unsure = new Set(rows.map(({ o }) => o));
  return texts.map((_, o) => !unsure.has(o));
}

/**
 * DG-593: the words of the text each link cell was made from, as the CTE `kp`
 * (`id`, `word`) after `l`: of every row whose last change in column `k` turned
 * a text into this link, and that holds a name Atlas took. Words as in
 * `typedWordsSql`, and the whole text, for a link to one row is not split.
 */
function keptWordsSql(s, k) {
  const text = cellTextSql("x.was");
  return `kp AS MATERIALIZED (SELECT DISTINCT x.id, ${wordSql("u.w")} AS word FROM (SELECT l.id, z.was, z.now FROM l CROSS JOIN LATERAL (SELECT c.before->${k} AS was, c.after->${k} AS now FROM table_row_changes c WHERE c.store_id=${s} AND c.row_id=l.id AND (c.before ? ${k} OR c.after ? ${k}) ORDER BY c.seq DESC LIMIT 1) z WHERE l.cells->${k} @> '[{"p": true}]'::jsonb) x CROSS JOIN LATERAL (SELECT p.w FROM regexp_split_to_table(${text}, ';') AS p(w) UNION ALL SELECT ${text}) AS u(w) WHERE jsonb_typeof(x.now)='array' AND jsonb_typeof(x.was) <> 'array')`;
}

/**
 * DG-586, DG-593: the cells of a column that became a link or a Person
 * column, stopped being one, or points to another table now, rewritten in one
 * guarded statement so none is lost.
 *
 * `from` is null for a plain column. For an old link it is
 * `{ closed, names, open }`: its entries, each by its row's current name (`names`: `{ storeId, column }`
 * or, for a name worked out, `{ ids, texts, people }`), else by the text
 * someone typed. A name Atlas took from the linked table (`p`) is never
 * written from the entry itself: the row it named is gone, or this person may
 * not read it. With `closed` (the old table is not open to this person) only
 * the texts someone typed count. With `open` (everyone who reads the column
 * read its text before it became this link) a name Atlas took that names no row
 * stays too, still marked `p`, when the cell's last change is the one that made
 * the text a link and the text had that word (`keptWordsSql`).
 * For an old Person column it is `{ people: true }`: each person by their display name, and nothing for somebody
 * unknown or in an answer of a form that hides names; what else a cell held
 * stays as it was typed.
 *
 * In a link to another table such a name is marked `p` again, for it is not
 * this person's word: only an entry somebody typed, and whose row has that
 * name, goes without.
 *
 * `to` is null for a column that is neither now (the texts joined with "; ";
 * in a number, date or checkbox column such a text does not fit, as any
 * other), `{ storeId, many, names, traced }` for a link: a text naming exactly one row
 * links to it, any other stays as text; with `many` a text of several names is
 * split at ";" (never a person's name). With `traced` (the column can have been
 * a link before) a text not known to be typed (`typedWordsSql`) is marked `p`:
 * a name Atlas took stays hidden from who cannot open the linked table, also
 * after the column was text in between. `{ people: true, back }` is a Person
 * column: a text stays, marked as not fitting, also one that looks like a
 * person's id: what stands in a column of another type was typed, and the way
 * back gives the same text. With `back` a cell whose last
 * change is the one that took its person away (`PERSON_KEY`) gets that person
 * again, or stays empty when they are gone; every row of the table then reads
 * its own newest changes, through the index by row.
 *
 * Every changed row gets a new version and a change entry. Answers `{ seq,
 * rows, names }`, `names` how many names of people became text.
 */
export async function convertColumnCells(
  db,
  {
    storeId,
    guard,
    key: column,
    from = null,
    to = null,
    via,
    limits = TABLE_LIMIT_DEFAULTS,
  },
) {
  const store = uuid(storeId, "store");
  const g = guardOf(guard);
  checkLimits(limits);
  const k = lit(column);
  const { values, bind } = binder();
  const G = guardSql(bind, store, g);
  const cell = `l.cells->${k}`;
  const most = bind(limits.linksPerCell);
  const isPerson = (id) =>
    `EXISTS (SELECT 1 FROM public.subjects p JOIN s ON s.tenant_id=p.tenant_id WHERE p.id=${id})`;
  // Only an old link whose text was open to its readers keeps such words.
  const keeps = from?.open === true && !from.people;
  // One row a piece of text: the person, the old entries, or the text (split when it may be).
  let pieces;
  if (from?.people)
    pieces = `SELECT l.id, 1::bigint AS o, btrim(CASE WHEN NOT ${holdsPerson(cell)} THEN ${cellTextSql(cell)} WHEN l.hidden THEN NULL ELSE u.display_name END) AS t, ${holdsPerson(cell)} AS person, false AS taken FROM l LEFT JOIN public.subjects u ON u.id=${personId(cell)} AND u.tenant_id=(SELECT tenant_id FROM s)`;
  else if (from)
    pieces = `SELECT l.id, e.o, btrim(COALESCE(NULLIF(btrim(o.name), ''), CASE WHEN ${keeps ? "kp.id IS NOT NULL OR " : ""}NOT COALESCE((e.v->>'p')::boolean, false) THEN e.v->>'t' END)) AS t, (o.person AND btrim(o.name) <> '') IS TRUE AS person, (btrim(o.name) <> '' AND (${takenSql("e.v")} OR lower(btrim(o.name)) IS DISTINCT FROM lower(btrim(e.v->>'t')))) IS TRUE${keeps ? " OR kp.id IS NOT NULL" : ""} AS taken FROM l CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(${cell})='array' THEN ${cell} ELSE jsonb_build_array(jsonb_build_object('t', ${cellTextSql(cell)})) END) WITH ORDINALITY AS e(v, o) LEFT JOIN od o ON o.id=(e.v->>'id')::uuid${keeps ? ` LEFT JOIN kp ON kp.id=l.id AND ${takenSql("e.v")} AND NOT e.v ? 'id' AND kp.word=${wordSql("e.v->>'t'")}` : ""}`;
  else if (to?.people)
    pieces =
      "SELECT NULL::uuid AS id, 1::bigint AS o, NULL::text AS t, false AS person, false AS taken WHERE false";
  else
    pieces = `SELECT l.id, e.o, btrim(e.t) AS t, false AS person, false AS taken FROM l LEFT JOIN nm w ON w.k=lower(btrim(${cellTextSql(cell)})) CROSS JOIN LATERAL (SELECT u.t, u.o FROM regexp_split_to_table(${cellTextSql(cell)}, CASE WHEN ${to?.many ? "w.id IS NULL" : "false"} AND array_length(string_to_array(${cellTextSql(cell)}, ';'), 1) <= ${most} THEN ';' ELSE '$^' END) WITH ORDINALITY AS u(t, o)) e`;
  // An old link's entries say themselves what was typed.
  const traced = to?.traced === true && !(from && !from.people);
  const joined = "string_agg(pc.t, '; ' ORDER BY pc.o)";
  let made;
  if (to?.people)
    made = `SELECT l.id, CASE WHEN bk.id IS NOT NULL THEN bk.cell ${
      from
        ? "WHEN j.t IS NOT NULL THEN jsonb_build_object('v', j.t, 'bad', true) END"
        : `WHEN jsonb_typeof(${cell})='string' THEN jsonb_build_object('v', ${cell}, 'bad', true) ELSE ${cell} END`
    } AS cell FROM l LEFT JOIN bk ON bk.id=l.id${from ? ` LEFT JOIN (SELECT pc.id, ${joined} AS t FROM pc GROUP BY pc.id) j ON j.id=l.id` : ""}`;
  else if (to)
    made = `SELECT y.id, jsonb_agg(CASE WHEN y.row IS NULL THEN jsonb_build_object('t', y.t) ELSE jsonb_build_object('id', y.row, 't', y.t) END || CASE WHEN y.taken THEN jsonb_build_object('p', true) ELSE '{}'::jsonb END ORDER BY y.o) AS cell FROM (SELECT z.*, bool_or(z.atlas) OVER (PARTITION BY z.id, z.same) AS taken, row_number() OVER (PARTITION BY z.id, z.same ORDER BY z.o) AS nth FROM (SELECT pc.id, pc.o, pc.t, nm.id AS row, COALESCE(nm.id::text, lower(pc.t)) AS same, ${traced ? "(pc.taken OR un.id IS NOT NULL)" : "pc.taken"} AS atlas FROM pc LEFT JOIN nm ON nm.k=lower(pc.t)${traced ? " LEFT JOIN un ON un.id=pc.id AND un.o=pc.o" : ""}) z) y WHERE y.nth=1 GROUP BY y.id`;
  else
    made = `SELECT pc.id, to_jsonb(${joined}) AS cell FROM pc GROUP BY pc.id`;
  // The person each cell lost in its last change, when that change was a conversion.
  const lost = to?.back
    ? `SELECT l.id, CASE WHEN ${holdsPerson("x.was")} AND NOT ${isPerson(personId("x.was"))} THEN NULL ELSE x.was END AS cell FROM l CROSS JOIN LATERAL (SELECT c.before->${k} AS was, COALESCE(c.before->'${PERSON_KEY}'->${k} = 'true'::jsonb AND c.after IS NOT NULL AND (c.after->'${PERSON_KEY}'->${k}) IS DISTINCT FROM 'true'::jsonb, false) AS person FROM table_row_changes c WHERE c.store_id=${G.s} AND c.row_id=l.id AND (c.before ? ${k} OR c.after ? ${k}) ORDER BY c.seq DESC LIMIT 1) x WHERE x.person`
    : "SELECT NULL::uuid AS id, NULL::jsonb AS cell WHERE false";
  // Which side was the Person column: the way back starts from it (`lost`).
  const markOf = (side) =>
    personMark(side?.people ? `jsonb_build_object(${k}, true)` : "'{}'::jsonb");
  const sql = `WITH ${[
    ...G.ctes,
    `l AS (SELECT r.id, r.cells, r.position, r.private_answer AS private, (r.via_form IS NOT NULL AND r.created_by=r.via_form) AS hidden FROM table_rows r WHERE r.store_id=${G.s}${to?.back ? "" : ` AND r.cells ? ${k}`} AND EXISTS (SELECT 1 FROM s) ORDER BY r.id FOR UPDATE OF r)`,
    `od AS MATERIALIZED (${namesSql(from && !from.closed ? from.names : null, bind)})`,
    `nm AS MATERIALIZED (SELECT lower(btrim(x.name)) AS k, (array_agg(x.id))[1] AS id FROM (${namesSql(to?.names ?? null, bind)}) x WHERE btrim(x.name) <> '' GROUP BY 1 HAVING count(*)=1)`,
    ...(keeps ? [keptWordsSql(G.s, k)] : []),
    `pa AS (${pieces})`,
    `pc AS MATERIALIZED (SELECT pa.id, pa.o, pa.t, pa.person, pa.taken FROM pa WHERE pa.t <> '')`,
    ...(traced ? typedWordsSql(G.s, k) : []),
    ...(to?.people ? [`bk AS MATERIALIZED (${lost})`] : []),
    `mk AS MATERIALIZED (${made})`,
    // Every link the column holds afterwards: an entry that stays keeps its index row.
    `fl AS MATERIALIZED (${to?.storeId ? "SELECT mk.id AS row_id, (e->>'id')::uuid AS target FROM mk CROSS JOIN LATERAL jsonb_array_elements(mk.cell) e WHERE e ? 'id'" : "SELECT NULL::uuid AS row_id, NULL::uuid AS target WHERE false"})`,
    `nw AS MATERIALIZED (SELECT l.id, l.private, ${cell} AS was, mk.cell AS now, CASE WHEN mk.cell IS NULL THEN l.cells - ${k} ELSE l.cells || jsonb_build_object(${k}, mk.cell) END AS cells, octet_length(l.cells::text) AS bytes, row_number() OVER (ORDER BY l.position, l.id) AS ord FROM l LEFT JOIN mk ON mk.id=l.id WHERE mk.cell IS DISTINCT FROM ${cell})`,
    `chk AS (SELECT s.id, s.change_seq, s.row_count, s.bytes, (SELECT COALESCE(max(octet_length(cells::text)), 0) FROM nw) AS widest, (SELECT COALESCE(max(length(now#>>'{}')), 0) FROM nw WHERE jsonb_typeof(now)='string') AS longest, (SELECT COALESCE(max(jsonb_array_length(now)), 0) FROM nw WHERE jsonb_typeof(now)='array') AS most, s.bytes + (SELECT COALESCE(sum(octet_length(cells::text) - bytes), 0) FROM nw) AS bytes_after FROM s)`,
    `go AS (SELECT * FROM chk WHERE widest <= ${bind(limits.bytesPerRow)} AND longest <= ${bind(limits.charactersPerCell)} AND most <= ${most} AND bytes_after <= ${bind(limits.bytesPerTable)})`,
    `w AS (UPDATE table_rows SET cells=nw.cells, version=table_rows.version + 1, updated_by=${G.actor}, updated_at=clock_timestamp() FROM nw, go WHERE table_rows.store_id=${G.s} AND table_rows.id=nw.id RETURNING table_rows.id)`,
    `c AS (INSERT INTO table_row_changes(store_id, seq, row_id, actor, via, before, after) SELECT ${G.s}, go.change_seq + nw.ord, nw.id, ${G.actor}, ${bind(viaOf(via))}, jsonb_build_object(${k}, nw.was) || ${privateMark("nw")} || ${markOf(from)}, jsonb_build_object(${k}, nw.now) || ${privateMark("nw")} || ${markOf(to)} FROM nw, go RETURNING seq)`,
    `ld AS (DELETE FROM table_links t USING go WHERE t.store_id=${G.s} AND t.column_key=${k} AND NOT EXISTS (SELECT 1 FROM fl WHERE fl.row_id=t.row_id AND fl.target=t.target_row_id))`,
    ...(to?.storeId
      ? [
          `lw AS (INSERT INTO table_links(store_id, row_id, column_key, target_store_id, target_row_id) SELECT ${G.s}, fl.row_id, ${k}, ${bind(uuid(to.storeId, "link store"))}::uuid, fl.target FROM fl, go ON CONFLICT DO NOTHING)`,
        ]
      : []),
    `n AS (UPDATE table_stores SET change_seq=go.change_seq + (SELECT count(*) FROM nw), bytes=go.bytes_after FROM go WHERE table_stores.id=go.id RETURNING table_stores.change_seq)`,
  ].join(",\n")}
SELECT ${G.checks}, (SELECT row_to_json(chk) FROM chk) AS chk, (SELECT count(*) FROM go)::int AS applied, (SELECT max(seq) FROM c) AS seq, (SELECT count(*) FROM w)::int AS rows, (SELECT count(*) FROM pc WHERE pc.person)::int AS names`;
  const row = (await runStatement(db, sql, values)).rows[0];
  refused(row);
  if (!row.applied) {
    if (Number(row.chk?.longest) > limits.charactersPerCell)
      throw new TableRowsError("capacity-exceeded", {
        limit: "charactersPerCell",
        max: limits.charactersPerCell,
      });
    if (Number(row.chk?.most) > limits.linksPerCell)
      throw new TableRowsError("capacity-exceeded", {
        limit: "linksPerCell",
        max: limits.linksPerCell,
      });
    capacity(row, limits, 0);
    throw new TableRowsError("table-gone");
  }
  return {
    seq: row.seq == null ? null : Number(row.seq),
    rows: row.rows,
    names: row.names,
  };
}

/**
 * "Copy with rows": every row of `fromStoreId` into the new, empty store
 * `toStoreId`, with new row ids, in one statement, one change a row (seq 1
 * to n). Link entries come along; a link to a row of the copied table points
 * to that row's copy, in the index and in the cell (DG-586; a link to a
 * deleted row keeps its text only). Private form answers (`private_answer`) stay behind
 * (DG-594): a copy has its own sharing, so it must not show answers sent only
 * to the owner; a link to one from a copied row is left out with it. DG-590:
 * a copied public answer is an ordinary row of the copy, added by whoever
 * copies: `via_form` stays behind. With `created_by` it would make the person
 * copying the one who answered, in "My answers" and in the erase of one
 * person's answers; and nobody sent an answer to the new table. No entry in
 * `form_answers` is copied either, so no hidden name comes along. Runs inside
 * the copy's own store transaction (which holds the policy lock), so it
 * carries no guard. `columns` is the definition the copied cells were written
 * by, as `deleteRows` takes it. Refused with `capacity-exceeded` when the workspace would
 * hold too many rows. Answers `{ rows }`.
 */
export async function copyRows(
  db,
  {
    fromStoreId,
    toStoreId,
    actorId,
    via,
    columns = null,
    limits = TABLE_LIMIT_DEFAULTS,
  },
) {
  const from = uuid(fromStoreId, "store");
  const to = uuid(toStoreId, "store");
  if (from === to) throw invalid("same store");
  const actor = uuid(actorId, "actor");
  checkLimits(limits);
  const values = [from, to, actor, viaOf(via), limits.rowsPerWorkspace];
  const mark = rowMark((v) => `$${values.push(v)}`, columns, "src.cells");
  const sql = `WITH t AS (SELECT st.id, st.tenant_id FROM table_stores st WHERE st.id=$2::uuid AND st.change_seq=0 AND st.row_count=0 FOR NO KEY UPDATE OF st),
sk AS MATERIALIZED (SELECT DISTINCT k.column_key AS key FROM table_links k WHERE k.store_id=$1::uuid AND k.target_store_id=$1::uuid),
ids AS MATERIALIZED (SELECT r.id AS old, gen_random_uuid() AS id FROM table_rows r WHERE r.store_id=$1::uuid AND NOT r.private_answer AND EXISTS (SELECT 1 FROM t)),
own AS MATERIALIZED (SELECT r.id AS old, sk.key, jsonb_agg(CASE WHEN n.e ? 'id' THEN (n.e - 'id') || COALESCE(jsonb_build_object('id', m.id), '{}'::jsonb) ELSE n.e END ORDER BY n.o) FILTER (WHERE pr.id IS NULL) AS cell FROM table_rows r JOIN sk ON jsonb_typeof(r.cells->sk.key)='array' CROSS JOIN LATERAL jsonb_array_elements(r.cells->sk.key) WITH ORDINALITY AS n(e, o) LEFT JOIN ids m ON m.old=(n.e->>'id')::uuid LEFT JOIN table_rows pr ON pr.store_id=$1::uuid AND pr.id=(n.e->>'id')::uuid AND pr.private_answer WHERE r.store_id=$1::uuid GROUP BY r.id, sk.key),
own1 AS MATERIALIZED (SELECT old, array_agg(key) AS keys, COALESCE(jsonb_object_agg(key, cell) FILTER (WHERE cell IS NOT NULL), '{}'::jsonb) AS cells FROM own GROUP BY old),
src AS MATERIALIZED (SELECT r.id AS old, ids.id, r.position, CASE WHEN own1.old IS NULL THEN r.cells ELSE (r.cells - own1.keys) || own1.cells END AS cells, row_number() OVER (ORDER BY r.position, r.id) AS ord FROM table_rows r JOIN ids ON ids.old=r.id LEFT JOIN own1 ON own1.old=r.id WHERE r.store_id=$1::uuid),
chk AS (SELECT t.id, (SELECT count(*) FROM src) AS n, (SELECT COALESCE(sum(octet_length(cells::text)), 0) FROM src) AS bytes, (SELECT COALESCE(sum(row_count), 0) FROM table_stores w WHERE w.tenant_id=t.tenant_id) AS workspace_rows FROM t),
go AS (SELECT * FROM chk WHERE workspace_rows + n <= $5),
w AS (INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by) SELECT $2::uuid, src.id, src.position, src.cells, $3::uuid, $3::uuid FROM src, go RETURNING id),
lk AS (INSERT INTO table_links(store_id, row_id, column_key, target_store_id, target_row_id) SELECT $2::uuid, src.id, k.column_key, CASE WHEN k.target_store_id=$1::uuid THEN $2::uuid ELSE k.target_store_id END, COALESCE(tr.id, k.target_row_id) FROM table_links k JOIN src ON src.old=k.row_id LEFT JOIN src tr ON k.target_store_id=$1::uuid AND tr.old=k.target_row_id CROSS JOIN go WHERE k.store_id=$1::uuid AND (k.target_store_id<>$1::uuid OR tr.id IS NOT NULL)),
c AS (INSERT INTO table_row_changes(store_id, seq, row_id, actor, via, before, after) SELECT $2::uuid, src.ord, src.id, $3::uuid, $4, NULL, src.cells || jsonb_build_object('${POSITION_KEY}', src.position::text) || ${mark} FROM src, go RETURNING seq),
n AS (UPDATE table_stores SET change_seq=go.n, row_count=go.n, bytes=go.bytes, tail=GREATEST(table_stores.tail, (SELECT COALESCE(max(position), 0) FROM src)) FROM go WHERE table_stores.id=go.id RETURNING table_stores.id)
SELECT (SELECT count(*) FROM t)::int AS empty_target, (SELECT row_to_json(chk) FROM chk) AS chk, (SELECT count(*) FROM go)::int AS applied, (SELECT count(*) FROM w)::int AS rows`;
  const row = (await runStatement(db, sql, values)).rows[0];
  if (!row.empty_target) throw invalid("the copy's store is not new");
  if (!row.applied)
    throw new TableRowsError("capacity-exceeded", {
      limit: "rowsPerWorkspace",
      max: limits.rowsPerWorkspace,
    });
  return { rows: row.rows };
}

/**
 * DG-592: empty stores that wait in an import and belong to no document
 * (kind `import`, migration 186): no reader that starts from a document, a
 * folder or a publication comes to one. The workspace is that of the person
 * who imports, read from the database; nothing is made unless they are
 * making the workbook of this import now.
 *
 * `publishedAs` and `check` (`createStore`, `addRows`) have nothing to compare
 * here: both ask whether a document moved, went to Public or changed its
 * columns since the write was prepared, and a waiting store has no document
 * and no definition anybody could change. `handOverStores` asks when there is
 * one.
 */
export async function createWaitingStores(db, { importId, actorId, storeIds }) {
  const ids = storeIds.map((id) => uuid(id, "store"));
  const { rows } = await runStatement(
    db,
    "INSERT INTO table_stores(id, tenant_id, kind, import_id) SELECT x.id, u.tenant_id, 'import', i.id FROM table_imports i JOIN subjects u ON u.id=i.created_by CROSS JOIN unnest($3::uuid[]) AS x(id) WHERE i.id=$1::uuid AND i.created_by=$2::uuid AND i.state='committing' RETURNING id",
    [uuid(importId, "import"), uuid(actorId, "actor"), ids],
  );
  if (rows.length !== ids.length) throw new TableRowsError("table-gone");
}

/**
 * One page of an import's rows, after the last one of its waiting store:
 * `rows`, the JSON of `[{ id, cells }]` (`count` of them, their cells as
 * `importValue` made them for the columns), and `links`, the JSON of
 * `[{ r, c, t, i }]`: row, column, store it points to, row there. One change a row,
 * as `addRows` writes it. Runs in the transaction that holds the import's row
 * and the policy lock, so it carries no guard (`copyRows`).
 *
 * The workspace's rows are counted over every store, the waiting ones of
 * other imports too, so two imports that only together pass the limit never
 * both end: the later page is refused. Two pages at the same moment may miss
 * each other's rows here; `handOverStores` counts once more. A link only ever
 * points to a store of the same import. Refused with `capacity-exceeded`, and with `table-gone` when
 * the store waits no longer, or not for this import and person.
 */
export async function addWaitingRows(
  db,
  {
    storeId,
    importId,
    actorId,
    count,
    rows,
    links,
    via = "import",
    limits = TABLE_LIMIT_DEFAULTS,
  },
) {
  checkLimits(limits);
  const sql = `WITH s AS MATERIALIZED (SELECT st.id, st.tenant_id, st.change_seq, st.row_count, st.bytes, st.tail FROM table_stores st JOIN table_imports i ON i.id=st.import_id WHERE st.id=$1::uuid AND st.kind='import' AND i.id=$2::uuid AND i.created_by=$3::uuid AND i.state='committing' FOR NO KEY UPDATE OF st),
nw AS MATERIALIZED (SELECT x.id, floor(s.tail) + x.ord AS position, x.cells, x.ord FROM ROWS FROM (jsonb_to_recordset($4::jsonb) AS (id uuid, cells jsonb)) WITH ORDINALITY AS x(id, cells, ord), s),
chk AS MATERIALIZED (SELECT s.id, s.change_seq, s.row_count, s.bytes, (SELECT count(*) FROM nw) AS n, (SELECT max(position) FROM nw) AS tail, (SELECT COALESCE(max(octet_length(cells::text)), 0) FROM nw) AS widest, s.bytes + (SELECT COALESCE(sum(octet_length(cells::text)), 0) FROM nw) AS bytes_after, (SELECT COALESCE(sum(row_count), 0) FROM table_stores w WHERE w.tenant_id=s.tenant_id) AS workspace_rows FROM s),
go AS (SELECT * FROM chk WHERE n=$5 AND widest <= $7 AND row_count + n <= $8 AND bytes_after <= $9 AND workspace_rows + n <= $10),
w AS (INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by) SELECT go.id, nw.id, nw.position, nw.cells, $3::uuid, $3::uuid FROM nw, go RETURNING id),
lk AS (INSERT INTO table_links(store_id, row_id, column_key, target_store_id, target_row_id) SELECT go.id, x.r, x.c, ts.id, x.i FROM jsonb_to_recordset($6::jsonb) AS x(r uuid, c text, t uuid, i uuid) CROSS JOIN go JOIN table_stores ts ON ts.id=x.t AND ts.kind='import' AND ts.import_id=$2::uuid),
c AS (INSERT INTO table_row_changes(store_id, seq, row_id, actor, via, before, after) SELECT go.id, go.change_seq + nw.ord, nw.id, $3::uuid, $11, NULL, nw.cells || jsonb_build_object('${POSITION_KEY}', nw.position::text) || ${personMark("'{}'::jsonb")} FROM nw, go),
n AS (UPDATE table_stores SET change_seq=go.change_seq + go.n, row_count=go.row_count + go.n, bytes=go.bytes_after, tail=go.tail FROM go WHERE table_stores.id=go.id RETURNING table_stores.id)
SELECT (SELECT row_to_json(chk) FROM chk) AS chk, (SELECT count(*) FROM n)::int AS applied`;
  const row = (
    await runStatement(db, prepared(sql), [
      uuid(storeId, "store"),
      uuid(importId, "import"),
      uuid(actorId, "actor"),
      rows,
      count,
      links,
      limits.bytesPerRow,
      limits.rowsPerTable,
      limits.bytesPerTable,
      limits.rowsPerWorkspace,
      viaOf(via),
    ])
  ).rows[0];
  if (row.applied) return;
  capacity(row, limits, count);
  throw new TableRowsError("table-gone");
}

/**
 * The step that ends an import: every waiting store of it becomes that of the
 * new table document named with it, `stores` `[{ storeId, documentId }]`. It
 * changes one row a table and none of their rows, whatever their number.
 *
 * It asks for itself, in this one statement's transaction, what the writes of
 * a store for a document ask: the import is still being committed, by this
 * person, and its lease holds (`now`); each document is a table of theirs,
 * not in the Trash and not in Public (`published_as`, as `createStore` asks);
 * and the workspace holds no more rows than it may, the waiting ones counted.
 * Anything else refuses the whole step: `table-gone` or `capacity-exceeded`.
 */
export async function handOverStores(
  db,
  { importId, actorId, now, stores, limits = TABLE_LIMIT_DEFAULTS },
) {
  const id = uuid(importId, "import");
  const actor = uuid(actorId, "actor");
  const held = (
    await runStatement(
      db,
      "SELECT st.id, (SELECT COALESCE(sum(w.row_count), 0) FROM table_stores w WHERE w.tenant_id=st.tenant_id) AS workspace_rows FROM table_stores st WHERE st.import_id=$1::uuid AND st.kind='import' ORDER BY st.id FOR UPDATE OF st",
      [id],
    )
  ).rows;
  if (held.length && Number(held[0].workspace_rows) > limits.rowsPerWorkspace)
    throw new TableRowsError("capacity-exceeded", {
      limit: "rowsPerWorkspace",
      max: limits.rowsPerWorkspace,
    });
  const { rows } = await runStatement(
    db,
    "UPDATE table_stores st SET kind='table', import_id=NULL, document_id=d.id FROM unnest($3::uuid[], $4::uuid[]) AS x(store_id, document_id) JOIN documents d ON d.id=x.document_id JOIN subjects u ON u.id=d.owner_id, table_imports i WHERE st.id=x.store_id AND st.kind='import' AND st.import_id=$1::uuid AND i.id=$1::uuid AND i.created_by=$2::uuid AND i.state='committing' AND i.lease_until>$5::timestamptz AND i.expires_at>$5::timestamptz AND d.kind='table' AND d.owner_id=$2::uuid AND d.deleted_at IS NULL AND d.published_as IS NULL AND u.tenant_id=st.tenant_id RETURNING st.id",
    [
      id,
      actor,
      stores.map(({ storeId }) => uuid(storeId, "store")),
      stores.map(({ documentId }) => uuid(documentId, "document")),
      now,
    ],
  );
  if (rows.length !== stores.length || rows.length !== held.length)
    throw new TableRowsError("table-gone");
}

/**
 * DG-594: brings rows back that were deleted since the moment a table is
 * restored to, with their own ids and positions, in one guarded statement
 * (`addRows`'s): `rows` [{ id, position, cells, createdBy? }] (at most 500).
 * `createdBy` is who added the row (its delete's `"@by"` or its add in the
 * change log), so `rows.own` still names them; null is the restoring
 * person. A row id that exists applies nothing (`cell-changed`). Each row's
 * change is an add, as `addRows` writes it. Answers `{ seq, rows: [{ id,
 * version, position }], marked }`.
 *
 * DG-590: a form's answer comes back as the answer it was: `via_form` is that
 * of its marked `form_answers` entry (the trigger `revive_form_answer` clears
 * the mark), and where nothing says who added it, the form does, never the
 * restorer. With `ownOnly` the restorer is its own person, so a row that hides
 * who answered keeps their name out of its change too (as `ownAuthor`).
 *
 * DG-590 (590-B2): an answer that was private comes back private, and its
 * change says so: the statement reads that from the row's own delete, never
 * from the caller, and an answer whose delete is not there any more comes back
 * private. The actor's own answer of a form that hides names is refused
 * (`ownHidden`), as in `deleteRows`.
 */
export async function restoreRows(
  db,
  {
    storeId,
    guard,
    columns,
    rows,
    via,
    limits = TABLE_LIMIT_DEFAULTS,
    ownOnly = false,
    check = null,
  },
) {
  const store = uuid(storeId, "store");
  const g = guardOf(guard);
  if (typeof ownOnly !== "boolean") throw invalid("ownOnly");
  checkLimits(limits);
  const map = columnMap(columns);
  let marked = 0;
  const input = batch(rows).map((row) => {
    const { set, marked: m } = prepareCells(map, row?.cells ?? {}, limits);
    marked += m;
    parseDecimal(row.position);
    return {
      id: uuid(row.id, "row"),
      position: row.position,
      cells: set,
      created_by:
        row.createdBy == null ? null : uuid(row.createdBy, "createdBy"),
    };
  });
  if (new Set(input.map((r) => r.id)).size !== input.length)
    throw invalid("duplicate row");
  const { values, bind } = binder();
  const G = guardSql(bind, store, g);
  const n = input.length;
  const links = linkSql(bind, G, map, input, "restore");
  const author = ownOnly
    ? `CASE WHEN inp.created_by=inp.form_id THEN inp.form_id ELSE ${G.actor} END`
    : G.actor;
  const keys = `${bind(personKeys([...map.values()]))}::text[]`;
  const people = personMark(peopleIn(keys, "inp.cells ? pk.k"));
  const fits = unchangedSql(bind, check);
  const sql = `WITH ${[
    ...G.ctes,
    ...(fits ? [fits.cte] : []),
    `inp AS (SELECT x.id, x.position, x.cells, COALESCE(x.created_by, fe.form_id, ${G.actor}) AS created_by, fe.form_id, COALESCE((SELECT h.before ? '${PRIVATE_KEY}' FROM table_row_changes h WHERE h.store_id=${G.s} AND h.row_id=x.id AND h.before IS NOT NULL AND h.after IS NULL ORDER BY h.seq DESC LIMIT 1), fe.form_id IS NOT NULL) AS private, COALESCE(fe.respondent=${G.actor} AND COALESCE(x.created_by, fe.form_id)=fe.form_id, false) AS mine, x.ord FROM ROWS FROM (jsonb_to_recordset(${bind(JSON.stringify(input))}::jsonb) AS (id uuid, position numeric, cells jsonb, created_by uuid)) WITH ORDINALITY AS x(id, position, cells, created_by, ord) LEFT JOIN form_answers fe ON fe.store_id=${G.s} AND fe.row_id=x.id AND fe.gone_at IS NOT NULL)`,
    `taken AS (SELECT r.id FROM table_rows r WHERE r.store_id=${G.s} AND r.id IN (SELECT id FROM inp))`,
    ...(links?.ctes ?? []),
    `chk AS (SELECT s.id, s.change_seq, s.row_count, s.bytes, GREATEST(s.tail, (SELECT max(position) FROM inp)) AS tail, (SELECT count(*) FROM taken)::int AS clashes, (SELECT count(*) FROM inp WHERE mine)::int AS own_hidden, (SELECT COALESCE(max(octet_length(cells::text)), 0) FROM inp) AS widest, s.bytes + (SELECT COALESCE(sum(octet_length(cells::text)), 0) FROM inp) AS bytes_after, (SELECT COALESCE(sum(row_count), 0) FROM table_stores w WHERE w.tenant_id=s.tenant_id) AS workspace_rows FROM s)`,
    `go AS (SELECT * FROM chk WHERE clashes=0 AND own_hidden=0 AND widest <= ${bind(limits.bytesPerRow)} AND row_count + ${bind(n)} <= ${bind(limits.rowsPerTable)} AND bytes_after <= ${bind(limits.bytesPerTable)} AND workspace_rows + ${bind(n)} <= ${bind(limits.rowsPerWorkspace)})`,
    `w AS (INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by, via_form, private_answer) SELECT ${G.s}, inp.id, inp.position, inp.cells, inp.created_by, ${author}, inp.form_id, inp.private FROM inp, go RETURNING id, version, position)`,
    `c AS (INSERT INTO table_row_changes(store_id, seq, row_id, actor, via, before, after) SELECT ${G.s}, go.change_seq + inp.ord, inp.id, ${author}, ${bind(viaOf(via))}, NULL, inp.cells || jsonb_build_object('${POSITION_KEY}', inp.position::text) || ${people} || ${privateMark("inp")} FROM inp, go RETURNING seq)`,
    ...(links?.writes ?? []),
    `n AS (UPDATE table_stores SET change_seq=go.change_seq + ${bind(n)}, row_count=go.row_count + ${bind(n)}, bytes=go.bytes_after, tail=go.tail FROM go WHERE table_stores.id=go.id RETURNING table_stores.change_seq)`,
  ].join(",\n")}
SELECT ${G.checks}, (SELECT row_to_json(chk) FROM chk) AS chk, (SELECT count(*) FROM go)::int AS applied, (SELECT max(seq) FROM c) AS seq, (SELECT jsonb_agg(jsonb_build_object('id', id, 'version', version, 'position', position::text)) FROM w) AS written, (SELECT jsonb_agg(id) FROM taken) AS taken${fits?.answer ?? ""}`;
  const row = (await runStatement(db, prepared(sql), values)).rows[0];
  refused(row);
  await checkTypes(check, input, row.unchanged);
  ownHidden(row.chk);
  if (row.taken?.length)
    throw new TableRowsError("cell-changed", {
      rows: row.taken.map((id) => ({
        id,
        found: true,
        version: null,
        cells: {},
        authors: {},
      })),
    });
  if (!row.applied) {
    capacity(row, limits, n);
    throw new TableRowsError("table-gone");
  }
  const order = new Map(input.map((r, i) => [r.id, i]));
  return {
    seq: Number(row.seq),
    marked,
    rows: row.written.sort((a, b) => order.get(a.id) - order.get(b.id)),
  };
}
