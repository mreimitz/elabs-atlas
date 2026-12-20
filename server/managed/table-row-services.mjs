import { createHash } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import { requireUuid } from "./facts.mjs";
import { draftAccess, effectiveDocumentAccess } from "./policy.mjs";
import { CursorError, cursorContextFromActor } from "./cursors.mjs";
import { createPrincipalSearchLimit } from "./principal-search.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";
import { lru } from "./lru.mjs";
import {
  ALLROWS_ROWS_MAX,
  HIDDEN_SOURCE,
  TOO_MANY_ROWS,
  cellValue,
  evaluateTableFormulas,
  formulaReads,
  tableFormulaKinds,
  tableFormulaPlan,
} from "../../src/spec/table-formula.mjs";
import { parse as parseFormula } from "../../src/spec/formula/parse.mjs";
import {
  dateToSerial,
  serialToIso,
  todaySerial,
} from "../../src/spec/formula/values.mjs";
import {
  FORMULA_SORT_ROWS_MAX,
  PAGE_DEFAULT,
  PAGE_MAX,
  PLAIN_COLUMN_TYPES,
  ROWS_PER_CALL,
  TABLE_LIMIT_DEFAULTS,
  TOO_LARGE_TO_SORT_WORDS,
  TableRowsError,
  addRows,
  columnRanges,
  columnRows,
  countErasure,
  countRows,
  createStore,
  deleteRows,
  eraseRows,
  findInRows,
  formulaRows,
  formulaSql,
  linkedValues,
  readPage,
  rowsOver,
  setRows,
  sumColumn,
} from "./table-rows.mjs";

/**
 * DG-584: the rows API of a table (RS-45 contract, section 6.2) over the
 * row store (table-rows.mjs).
 *
 * Rights (contract, section 5). Every call decides `document.read` on the
 * table's head revision first: someone who may not read it gets `not-found`
 * (existence never leaks), and so does a folder reader of a shared table who
 * reads only its publication (rows of a publication are DG-588's). A write
 * then decides `table.rows.write` (policy.mjs `rowsWrite`) on the same facts,
 * with the table's own `rows` setting read from the head; a reader who may
 * not change rows gets `forbidden`. With `rows.own`, someone below owner
 * level passes only for rows they created; the guarded statement refuses any
 * other row (`not-own-row`) and applies nothing.
 *
 * Every write is the row store's one guarded statement: it rechecks the
 * policy epoch this transaction decided on, the session or API key named by
 * the actor, the person and the table, and appends the change, in one round
 * trip. A revoked session or key, a suspended person or a policy change
 * between the decision and the write applies nothing.
 *
 * `dryRun` runs the same statement and rolls the transaction back, so the
 * answer is what the write would do. `idempotencyKey` (adds only) keeps the
 * first answer for that key and content; other content under the key is
 * `idempotency-conflict`.
 *
 * Reads: the stored cells of the plain columns (text, number, date, check,
 * choice, person) and, DG-583, the values of the formula columns, worked out
 * for exactly the rows answered (`evaluateTableFormulas`, DG-596's
 * `evaluateColumn`); cells of other columns are left out. A formula reading
 * a link or a lookup into a table this person may not read (`document.read`
 * on its head, decided here before any of its rows is read) answers
 * `hidden-source` in every cell and is named in `hiddenColumns`; its value
 * is never worked out (contract, "Lookups never widen"). A formula with
 * ALLROWS is worked out over the whole table once per read, up to
 * ALLROWS_ROWS_MAX rows; beyond, the database works it out when the formula
 * has a SQL form (to-sql.mjs), else its cells answer #CALC!. A sort, filter,
 * sum or group by a formula column runs in the database (`formulaSources`):
 * through its SQL form, or from values worked out in JavaScript up to
 * FORMULA_SORT_ROWS_MAX rows (refused beyond: `too-large-to-sort`, named in
 * `unsortableColumns`); never by a column named in `hiddenColumns`
 * (`hidden-source`). A sort through a link is not reachable before DG-586.
 * Pages are keyset pages under an AEAD cursor bound to the table and its
 * head revision, the person and session, the policy epoch, the view, the
 * filter, the sort and the page size.
 */

/** The formula kinds a sort, filter or group takes (a list takes none). */
const FORMULA_SQL_KINDS = Object.freeze(["number", "date", "text", "boolean"]);
const ERROR_CODE = /^#[A-Z0-9/!?]{1,8}$/;
/** Plain words for an error the database worked out (DG-596's codes). */
const ERROR_WORDS = Object.freeze({
  "#DIV/0!": "Divided by zero",
  "#NUM!": "There is no result for these numbers",
  "#N/A": "No value was found",
  "#VALUE!": "These values cannot be used here",
});

/**
 * A worked-out formula value (as `evaluateTableFormulas` answers it) as the
 * row store sorts and filters it: `[value, errorCode]`, a date kind's value
 * as its serial, an empty answer `[null, null]`.
 */
export function sortValue(value, kind) {
  if (value === undefined || value === null || value === "")
    return [null, null];
  if (typeof value === "object")
    return [
      null,
      typeof value.error === "string" && ERROR_CODE.test(value.error)
        ? value.error
        : "#VALUE!",
    ];
  switch (kind) {
    case "date": {
      const serial =
        typeof value === "string" ? dateToSerial(value) : Number(value);
      return Number.isFinite(serial) ? [serial, null] : [null, "#VALUE!"];
    }
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        ? [value, null]
        : [null, "#VALUE!"];
    case "boolean":
      return typeof value === "boolean" ? [value, null] : [null, "#VALUE!"];
    default:
      // A mixed kind is text: a number or yes or no sorts as its text.
      return [
        typeof value === "boolean" ? (value ? "TRUE" : "FALSE") : String(value),
        null,
      ];
  }
}

/** A value the database worked out (`{ v, e }`) as the rows API answers it, null when empty. */
export function shownValue(cell, kind) {
  if (cell.e != null)
    return {
      error: ERROR_CODE.test(cell.e) ? cell.e : "#VALUE!",
      message: ERROR_WORDS[cell.e] ?? ERROR_WORDS["#VALUE!"],
    };
  if (cell.v === null || cell.v === undefined || cell.v === "") return null;
  if (kind === "date") {
    const iso = serialToIso(Number(cell.v));
    return iso || { error: "#NUM!", message: "Not a date" };
  }
  if (kind === "number") return Number(cell.v);
  return cell.v;
}

/** Whether a read failed on a float overflow (SQLSTATE 22003) in a formula's SQL. */
function overflowed(error) {
  let link = error;
  for (let depth = 0; depth < 6 && link && typeof link === "object"; depth++) {
    if (link.code === "22003") return true;
    link = link.cause;
  }
  return false;
}

const CURSOR_PURPOSE = "table.rows";
// A person cell's stored value: a subject id, lower case (table-rows.mjs).
const SUBJECT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CURSOR_CODEC_LIMIT = 1;
const UTF8 = new TextDecoder("utf-8", { fatal: true });
const VIEW_OPS = Object.freeze({
  is: "is",
  isNot: "is-not",
  has: "contains",
  above: "gt",
  below: "lt",
  before: "lt",
  after: "gt",
  empty: "empty",
});

/** A dry run's answer, thrown to roll its transaction back. */
class DryRunDone extends Error {
  constructor(result) {
    super("dry-run");
    this.name = "DryRunDone";
    this.result = result;
  }
}

/** The first error of these kinds in `error`'s cause chain, else `error`. */
export function rowsCause(error) {
  let link = error;
  for (let depth = 0; depth < 6 && link && typeof link === "object"; depth++) {
    if (
      link instanceof TableRowsError ||
      link instanceof DryRunDone ||
      link instanceof CursorError
    )
      return link;
    link = link.cause;
  }
  return error;
}

/**
 * DG-584 find rows (lead's product call, 2026-12-18): the text is 2 to 200
 * characters after trimming; `limit` defaults to 10, at most 20; at most the
 * 50 most recently changed tables the caller reads the rows of are searched,
 * and at most 200 candidate tables are examined for them; the scan runs
 * within 2 seconds; a snippet is at most 120 characters of the matching cell.
 */
export const FIND_ROWS_LIMITS = Object.freeze({
  textMin: 2,
  textMax: 200,
  limitDefault: 10,
  limitMax: 20,
  tables: 50,
  candidates: 200,
  timeMs: 2000,
  snippetChars: 120,
});
/**
 * DG-585 people search for person cells (owner decision 2026-12-19): `q` is
 * at most `queryRaw` characters as sent and `queryMin` to `queryMax` after
 * trimming, counted by code point, with no control characters; at most
 * `results` people answer.
 */
export const TABLE_PEOPLE_LIMITS = Object.freeze({
  queryMin: 2,
  queryMax: 100,
  queryRaw: 256,
  results: 20,
});
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;

/** The trimmed query of a people search, else `invalid-input`. */
export function tablePeopleQuery(value) {
  if (
    typeof value !== "string" ||
    [...value].length > TABLE_PEOPLE_LIMITS.queryRaw ||
    CONTROL_CHARACTERS.test(value)
  )
    throw new StoreError("invalid-input");
  const q = value.trim();
  const length = [...q].length;
  if (
    length < TABLE_PEOPLE_LIMITS.queryMin ||
    length > TABLE_PEOPLE_LIMITS.queryMax
  )
    throw new StoreError("invalid-input");
  return q;
}

/** The column types whose cell text find rows matches (a person cell holds an ID, a check a yes or no). */
const FIND_COLUMN_TYPES = Object.freeze(["text", "choice", "number", "date"]);

/** At most `max` characters of `text`, around the first match of `needle`. */
function snippetOf(text, needle, max = FIND_ROWS_LIMITS.snippetChars) {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  const at = text.toLowerCase().indexOf(needle.toLowerCase());
  const before = at < 0 ? 0 : Array.from(text.slice(0, at)).length;
  const start = Math.max(0, Math.min(before - 30, chars.length - max));
  return chars.slice(start, start + max).join("");
}

const notFound = () => new StoreError("not-found");
const fingerprint = (value) =>
  `sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;

/**
 * How many table definitions stay parsed in memory, by revision id. A revision never changes,
 * so its parsed definition is kept, never compared: a saved definition is a new head revision
 * with a new id, which the next call's `document.read` facts name. A definition that does not
 * load is kept as `null` (it never will).
 */
export const TABLE_DEFINITION_CACHE_ENTRIES = 1024;
const definitions = lru(TABLE_DEFINITION_CACHE_ENTRIES);
/**
 * How many table stores stay known by their table. A table's store is made once and keeps its
 * id (`table_stores.document_id` is unique, and the store goes only with its document's
 * permanent purge), so only a store found by a read is kept, never one this transaction made.
 */
export const TABLE_STORE_CACHE_ENTRIES = 4096;
const stores = lru(TABLE_STORE_CACHE_ENTRIES);

/**
 * DG-602: the store options of every row write (`write`): its named
 * statements (the facts' set statement, the guarded write) run on their
 * cached generic plans (postgres.mjs `genericPlans`), which run as fast as
 * the plans PostgreSQL otherwise makes anew on every edit. Every check stays
 * in the statements; only their planning goes.
 */
export const WRITE_OPTIONS = Object.freeze({ genericPlans: true });

export function createTableRowServices(config) {
  const c = config.context ?? createServiceContext(config);
  const tenantId = c.settings.tenantId;
  const limits = config.tableLimits ?? TABLE_LIMIT_DEFAULTS;
  const codec = config.cursorCodec ?? null;
  // Test seam: runs inside a write's transaction after its decision and
  // before its guarded statement (the guard's own refusal is provable).
  const beforeWrite = config.beforeWrite ?? null;
  // Test seam: runs in findRows's bounded scan before each table, under the
  // scan's statement timeout (a scan that runs out of time is provable).
  const beforeFind = config.beforeFind ?? null;
  // DG-585: the people search shares the per-credential limiter of the
  // principal search (composition); alone, it keeps its own.
  const searchLimit =
    config.principalSearchLimiter ??
    createPrincipalSearchLimit({}, c.clock ?? Date.now);
  // Test seam: the serial day TODAY() answers, given the request's time.
  const formulaToday =
    config.formulaToday ?? ((now) => todaySerial(new Date(now)));
  /** Whether the database has ICU's root collation; read once (icuReady). */
  let icu = null;

  /**
   * DG-585 (lead call 2026-12-20): the names of the people `ids` name, as
   * `{ [subjectId]: displayName }`, for the person cells of one rows answer
   * the caller already reads. Only well-formed subject ids are asked, each
   * once, in one batched lookup by id (comments.mjs `peopleNames`); none
   * asked is no lookup. An id that names no person of the tenant is left
   * out (the client shows "Unknown person"). Never an address.
   */
  async function peopleOf(tx, ids) {
    const wanted = new Set(
      ids.filter((id) => typeof id === "string" && SUBJECT_ID.test(id)),
    );
    if (!wanted.size) return {};
    const found = await tx.comments.peopleNames({ tenantId, ids: [...wanted] });
    const people = {};
    for (const p of found ?? [])
      if (wanted.has(p?.id) && typeof p.displayName === "string")
        people[p.id] = p.displayName;
    return people;
  }

  /** The table, read as `actor` on its head: `{ f, d, table, columns }`. */
  async function readable(tx, actor, state, documentId) {
    const resource = { kind: "document", id: documentId };
    const f = await c.load(tx, actor, state, "document.read", resource);
    const d = f.documents?.[documentId];
    if (!d || d.kind !== "table") throw notFound();
    c.decide(f, actor, state.now, "document.read", {
      ...resource,
      revisionId: d.headRevisionId,
    });
    // Rows are read on the head, as a draft (row comments' rule,
    // comment-anchors-table.mjs): a reader of the publication only, even
    // one whose head is the published revision, reads no rows until DG-588.
    const access = effectiveDocumentAccess({
      facts: f,
      actor,
      now: state.now,
      documentId,
    });
    if (draftAccess(access, d, actor.id) === null) throw notFound();
    const definition = await definitionOf(tx, d);
    if (!definition) throw new TableRowsError("table-unreadable");
    return { f, d, ...definition };
  }

  /**
   * The parsed definition of `d`'s head revision, `{ table, columns }`, or null when it does
   * not load as a table. Read once per revision (`definitions`): only its text, by the
   * revision id the decided facts named.
   */
  async function definitionOf(tx, d) {
    const known = definitions.get(d.headRevisionId);
    if (known !== undefined) return known;
    const { rows } = await tx.query(
      "SELECT source_bytes FROM revisions WHERE id=$1::uuid AND document_id=$2::uuid",
      [d.headRevisionId, d.id],
    );
    if (!rows.length) throw notFound();
    let loaded;
    try {
      loaded = loadTable(UTF8.decode(rows[0].source_bytes));
    } catch {
      loaded = null;
    }
    let definition = null;
    if (loaded?.kind === "table" && loaded.source) {
      const table = loaded.source;
      definition = Object.freeze({
        table,
        columns: Object.freeze(
          table.columns.filter((column) =>
            PLAIN_COLUMN_TYPES.includes(column.type),
          ),
        ),
      });
    }
    definitions.set(d.headRevisionId, definition);
    return definition;
  }

  /**
   * The table a link column points to, as `actor` reads it: `{ storeId,
   * columns }`, or null when it is not a stored table this person may read
   * (existence never leaks: unreadable, missing and in the Trash are alike).
   */
  async function linkedTable(tx, actor, state, link, seen) {
    const ref =
      typeof link?.table === "string"
        ? /^ws\/([0-9a-f-]{36})$/.exec(link.table)
        : null;
    if (!ref) return null;
    const documentId = ref[1].toLowerCase();
    if (seen.has(documentId)) return seen.get(documentId);
    let found = null;
    try {
      const target = await readable(tx, actor, state, documentId);
      const store = await storeOf(tx, documentId);
      found = { storeId: store?.id ?? null, columns: target.columns };
    } catch (error) {
      if (!(
        (error instanceof StoreError && error.code === "not-found") ||
        (error instanceof TableRowsError && error.code === "table-unreadable")
      ))
        throw error;
    }
    seen.set(documentId, found);
    return found;
  }

  /**
   * DG-583: what this person may see of the table's formula columns: `{ all,
   * plan, kinds, byKey, closed, hidden, linked }`. `closed` holds the link and
   * lookup columns into a table this person may not read (`document.read` on
   * its head, decided here before any of its rows is read); `hidden` the
   * formula columns reading one, directly or through another formula;
   * `linked` how to read each other link or lookup a formula reads.
   */
  async function formulaAccess(tx, actor, state, table) {
    const all = table.columns;
    const plan = tableFormulaPlan(all);
    const byKey = new Map(all.map((column) => [column.key, column]));
    const access = {
      all,
      plan,
      byKey,
      kinds: plan.order.length ? tableFormulaKinds(all) : {},
      closed: new Set(),
      hidden: [],
      linked: [],
    };
    if (!plan.order.length) return access;
    const seen = new Map();
    const sources = new Set();
    for (const reads of plan.reads.values())
      for (const k of reads) sources.add(k);
    for (const k of sources) {
      const column = byKey.get(k);
      if (column?.type !== "link" && column?.type !== "lookup") continue;
      const link = column.type === "link" ? column : byKey.get(column.via);
      if (link?.type !== "link") continue;
      const target = await linkedTable(tx, actor, state, link, seen);
      if (!target) {
        access.closed.add(k);
        continue;
      }
      const targetColumn =
        column.type === "lookup"
          ? target.columns.find((c) => c.key === column.column)
          : null;
      // A lookup of a column the linked table does not serve answers #REF!.
      if (column.type === "lookup" && !targetColumn) continue;
      access.linked.push({ column, link, target, targetColumn });
    }
    access.hidden = plan.order.filter((k) =>
      [...(plan.reads.get(k) ?? [])].some((read) => access.closed.has(read)),
    );
    return access;
  }

  /** Each link or lookup's values in `wanted`, one a row of `list` (`[{ id }]`). */
  async function linkedInputs(tx, access, storeId, list, rowIds, wanted) {
    const inputs = {};
    for (const { column, link, target, targetColumn } of access.linked) {
      if (!wanted.has(column.key)) continue;
      const found = target.storeId
        ? await linkedValues(tx, {
            storeId,
            linkKey: link.key,
            targetStoreId: target.storeId,
            targetKey: targetColumn?.key ?? null,
            rowIds,
          })
        : new Map();
      inputs[column.key] = list.map((row) => {
        const items = (found.get(row.id) ?? []).map((item) =>
          targetColumn ? cellValue(targetColumn, item.cell) : item.id,
        );
        return link.many === true ? items : (items[0] ?? null);
      });
    }
    return inputs;
  }

  const readsOf = (access, keys) =>
    new Set(keys.flatMap((k) => [...(access.plan.reads.get(k) ?? [])]));
  const plainReads = (access, columns, keys) => {
    const plain = new Set(columns.map((column) => column.key));
    return [...readsOf(access, keys)].filter((k) => plain.has(k));
  };

  /** Whether the database has ICU's root collation (migration 108 may have fallen back to "C"). */
  async function icuReady(tx) {
    if (icu === null) {
      const { rows } = await tx.query(
        "SELECT EXISTS (SELECT 1 FROM pg_collation WHERE collname='und-x-icu') AS icu",
      );
      icu = rows[0]?.icu === true;
    }
    return icu;
  }

  /**
   * DG-583: the parsed formula of `key` when the database can work it out:
   * it reads only plain columns of this table, `toSql` translates it, the
   * value's SQL type is the column's kind's, and the collation it names
   * exists. Else null (worked out in JavaScript, up to
   * FORMULA_SORT_ROWS_MAX rows).
   */
  async function sqlFormOf(tx, access, columns, key, today) {
    const column = access.byKey.get(key);
    const kind = access.kinds[key];
    if (column?.type !== "formula" || !FORMULA_SQL_KINDS.includes(kind))
      return null;
    const { ast } = parseFormula(column.formula);
    if (!ast) return null;
    const plain = new Set(columns.map((c) => c.key));
    if (!formulaReads(ast).every((read) => plain.has(read))) return null;
    let r;
    try {
      r = formulaSql(ast, columns, { today });
    } catch {
      return null;
    }
    if (r.reason) return null;
    if (r.type !== (kind === "date" ? "number" : kind)) return null;
    if (`${r.sql} ${r.error}`.includes("und-x-icu") && !(await icuReady(tx)))
      return null;
    return ast;
  }

  /**
   * DG-583: the formula columns `keys` (those a sort, filter, sum or group
   * names) as the row store reads them (`formulaSqlOf` in table-rows.mjs).
   * The caller refuses a formula reading a table this person may not open
   * first, with the same keys (`refuseHidden`, `hidden-source`: its order or
   * totals would show the hidden values). Refused here before any row is
   * read: a list (`invalid-input`), and one the database cannot work out on
   * a table past FORMULA_SORT_ROWS_MAX rows (`too-large-to-sort`). Under
   * that size such a formula is worked out in JavaScript for every row, with
   * the same today, and the database sorts and filters those values.
   */
  async function formulaSources(tx, ctx, keys, { noSql = false } = {}) {
    const { access, columns, storeId, today } = ctx;
    const out = new Map();
    for (const key of keys) {
      if (out.has(key) || access.byKey.get(key)?.type !== "formula") continue;
      const kind = access.kinds[key];
      if (!FORMULA_SQL_KINDS.includes(kind))
        throw new TableRowsError("invalid-input", { reason: "list" });
      const reads = plainReads(access, columns, [key]);
      const ast = noSql
        ? null
        : await sqlFormOf(tx, access, columns, key, today);
      if (ast) {
        out.set(key, { key, kind, reads, ast, today });
        continue;
      }
      const every = await columnRows(tx, {
        storeId,
        keys: reads,
        max: FORMULA_SORT_ROWS_MAX,
      });
      if (every.more) throw new TableRowsError("too-large-to-sort", { key });
      const worked = evaluateTableFormulas({
        columns: access.all,
        rows: every.rows,
        inputs: await linkedInputs(
          tx,
          access,
          storeId,
          every.rows,
          null,
          readsOf(access, [key]),
        ),
        hidden: access.closed,
        only: [key],
        today,
      });
      const v = [];
      const e = [];
      for (const row of worked) {
        const [value, error] = sortValue(row[key], kind);
        v.push(value);
        e.push(error);
      }
      out.set(key, {
        key,
        kind,
        reads,
        values: { ids: every.rows.map((row) => row.id), v, e },
      });
    }
    return out;
  }

  /**
   * DG-583: the formula columns this person cannot sort, filter or group by
   * at the table's size: a list, and one without a SQL form on a table past
   * FORMULA_SORT_ROWS_MAX rows (the column menu says
   * TOO_LARGE_TO_SORT_WORDS). Hidden ones are named in `hiddenColumns`.
   */
  async function unsortable(tx, access, columns, storeId, today) {
    const out = [];
    let large = null;
    for (const key of access.plan.order) {
      if (access.hidden.includes(key)) continue;
      if (!FORMULA_SQL_KINDS.includes(access.kinds[key])) {
        out.push(key);
        continue;
      }
      if (!storeId) continue;
      if (await sqlFormOf(tx, access, columns, key, today)) continue;
      large ??= await rowsOver(tx, { storeId, max: FORMULA_SORT_ROWS_MAX });
      if (large) out.push(key);
    }
    return out;
  }

  /**
   * DG-583: the formula columns' values of `rows` (`[{ id, cells }]`, the
   * rows answered), as this person may read them, one `{ [formulaKey]:
   * value }` a row. A formula with ALLROWS is worked out over the whole table
   * once per read: in JavaScript up to ALLROWS_ROWS_MAX rows, beyond by the
   * database when it has a SQL form (else #CALC!). With `noSql` (the read
   * again after a float overflow in a formula's SQL, `withFallback`) the
   * database works none out: past ALLROWS_ROWS_MAX rows every ALLROWS
   * formula answers #CALC!.
   */
  async function formulaCells(
    tx,
    access,
    columns,
    storeId,
    rows,
    today,
    { noSql = false } = {},
  ) {
    const { plan, byKey, closed, hidden } = access;
    if (!plan.order.length || !rows.length) return rows.map(() => ({}));
    const whole = plan.order.filter(
      (k) => plan.wholeTable.has(k) && !hidden.includes(k),
    );
    const rest = plan.order.filter((k) => !whole.includes(k));
    const values = evaluateTableFormulas({
      columns: access.all,
      rows,
      inputs: await linkedInputs(
        tx,
        access,
        storeId,
        rows,
        rows.map((row) => row.id),
        readsOf(access, rest),
      ),
      hidden: closed,
      only: rest,
      today,
    });
    if (whole.length) {
      const keys = new Set();
      for (const read of readsOf(access, whole))
        if (
          byKey.get(read) &&
          byKey.get(read).type !== "lookup" &&
          byKey.get(read).type !== "link"
        )
          keys.add(read);
      const every = await columnRows(tx, {
        storeId,
        keys: [...keys],
        max: ALLROWS_ROWS_MAX,
      });
      if (every.more) {
        // Past what JavaScript works out on a read: the database works each
        // ALLROWS formula with a SQL form out over the whole table.
        const inDb = new Map();
        for (const k of noSql ? [] : whole) {
          const ast = await sqlFormOf(tx, access, columns, k, today);
          if (ast)
            inDb.set(k, {
              key: k,
              kind: access.kinds[k],
              reads: plainReads(access, columns, [k]),
              ast,
              today,
            });
        }
        const found = inDb.size
          ? await formulaRows(tx, {
              storeId,
              columns,
              formulas: inDb,
              rowIds: rows.map((row) => row.id),
            })
          : new Map();
        rows.forEach((row, i) => {
          for (const k of whole) {
            const cell = inDb.has(k) ? found.get(row.id)?.[k] : undefined;
            if (!cell) values[i][k] = TOO_MANY_ROWS;
            else {
              const value = shownValue(cell, access.kinds[k]);
              if (value === null) delete values[i][k];
              else values[i][k] = value;
            }
          }
        });
      } else {
        const worked = evaluateTableFormulas({
          columns: access.all,
          rows: every.rows,
          inputs: await linkedInputs(
            tx,
            access,
            storeId,
            every.rows,
            null,
            readsOf(access, whole),
          ),
          hidden: closed,
          only: whole,
          today,
        });
        const at = new Map(every.rows.map((row, i) => [row.id, worked[i]]));
        rows.forEach((row, i) =>
          Object.assign(values[i], at.get(row.id) ?? {}),
        );
      }
    }
    for (const row of values) for (const k of hidden) row[k] = HIDDEN_SOURCE;
    return values;
  }

  /** `table.rows.write` on the facts `readable` loaded: `{ ownOnly }`. */
  function decideWrite(f, actor, state, d, table) {
    const resource = {
      kind: "document",
      id: d.id,
      revisionId: d.headRevisionId,
    };
    const rows = table.rows ?? {};
    const decide = (ownRows) =>
      c.decide(f, actor, state.now, "table.rows.write", resource, {
        rows,
        ownRows,
      });
    try {
      decide(false);
      return { ownOnly: false };
    } catch (error) {
      if (!(error instanceof StoreError) || error.code !== "not-found")
        throw error;
    }
    if (rows.own === true)
      try {
        decide(true);
        return { ownOnly: true };
      } catch (error) {
        if (!(error instanceof StoreError) || error.code !== "not-found")
          throw error;
      }
    // The caller reads the table (decided first): a refused write is
    // forbidden, not a missing table.
    throw new StoreError("forbidden");
  }

  /** The table's store, `{ id }`, or null while it has none. */
  async function storeOf(tx, documentId) {
    const key = `${tenantId}:${documentId}`;
    const known = stores.get(key);
    if (known) return { id: known };
    const { rows } = await tx.query(
      "SELECT id FROM table_stores WHERE document_id=$1::uuid AND tenant_id=$2::uuid",
      [documentId, tenantId],
    );
    if (!rows.length) return null;
    stores.set(key, rows[0].id);
    return { id: rows[0].id };
  }

  /**
   * The cursor's binding. `revision` is the table's head: the view's filters
   * and sort, and each column's type, come from it, so a page position read
   * under one head is never compared against another head's sort (a changed
   * view or column answers `invalid-cursor`, the listing restarts).
   * `policyVersion` is the policy epoch of this transaction; the codec
   * compares it on decode, so a policy change between pages restarts the
   * listing too (each page also decides document.read again).
   */
  function cursorBinding(actor, documentId, request, revision, policyVersion) {
    if (!codec) throw new StoreError("store-unavailable");
    return {
      purpose: CURSOR_PURPOSE,
      context: cursorContextFromActor(actor, { tenantId, policyVersion }),
      filters: {
        table: documentId,
        revision,
        view: request.view ?? null,
        filter: request.filter ?? null,
        sort: request.sort ?? null,
        limit: request.limit,
      },
      limit: CURSOR_CODEC_LIMIT,
    };
  }

  /**
   * The view's filters and sort, in the row store's words. A view's `hidden`
   * columns are display only, never a rights rule: the rows API answers
   * them as it answers every column this person may read, and only
   * `hiddenColumns` (rights, DG-586) leaves values out.
   */
  function viewOf(table, viewId) {
    if (viewId == null) return { filter: [], sort: null };
    const view = (table.views ?? []).find((v) => v.id === viewId);
    if (!view) throw new TableRowsError("invalid-input", { reason: "view" });
    const filter = (view.filters ?? []).map((item) => {
      const op = VIEW_OPS[item.op];
      if (!op) throw new TableRowsError("invalid-input", { reason: "view" });
      if (op === "empty") return { key: item.key, op };
      // A view's values are written as text; a check column's are
      // "true" and "false".
      const type = table.columns.find((col) => col.key === item.key)?.type;
      const value =
        type === "check" && (item.value === "true" || item.value === "false")
          ? item.value === "true"
          : item.value;
      return { key: item.key, op, value };
    });
    const sort = view.sort?.key
      ? { key: view.sort.key, dir: view.sort.desc === true ? "desc" : "asc" }
      : null;
    return { filter, sort };
  }

  /**
   * DG-584: the transaction's checked state and actor. A browser request's
   * session is checked here, in this transaction, before anything else it
   * reads (service-context `deferred`); any other actor is itself and
   * rechecked as before.
   */
  async function enter(tx, given) {
    const state = await c.authenticate(tx, given, { deferred: true });
    return { actor: state.actor, state };
  }

  function guardOf(tx, actor) {
    return {
      actorId: actor.id,
      epoch: tx.policyEpoch,
      credential: {
        kind: actor.credential === "api-key" ? "api-key" : "session",
        id: actor.sessionId,
        version: actor.sessionVersion,
      },
    };
  }
  const viaOf = (actor) => (actor.credential === "api-key" ? "mcp" : "browser");

  async function read(fn) {
    try {
      return await c.store.read(fn);
    } catch (error) {
      throw rowsCause(error);
    }
  }

  /**
   * One write: decide, run, and with `dryRun` roll back. `run(tx, ctx)`
   * returns the answer; `ctx` holds `{ actor, table, columns, ownOnly,
   * store, guard, via }`.
   */
  async function write(input, { create = false, idempotency = null }, run) {
    const documentId = requireUuid(input.documentId);
    const dryRun = input.dryRun === true;
    try {
      return await c.store.transaction(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        const { f, d, table, columns } = await readable(
          tx,
          actor,
          state,
          documentId,
        );
        const { ownOnly } = decideWrite(f, actor, state, d, table);
        const keyed =
          idempotency && !dryRun
            ? {
                tenantId,
                actorId: actor.id,
                operation: idempotency.operation,
                key: idempotency.key,
              }
            : null;
        const print = keyed
          ? fingerprint([documentId, idempotency.body])
          : null;
        if (keyed) {
          const kept = await tx.idempotency.lock(keyed);
          if (kept) {
            if (kept.fingerprint !== print)
              throw new TableRowsError("idempotency-conflict");
            return kept.result;
          }
        }
        let found = await storeOf(tx, documentId);
        if (!found && create)
          found = {
            id: (await createStore(tx, { tenantId, documentId })).storeId,
          };
        if (beforeWrite) await beforeWrite(tx, { actor, documentId });
        const result = await run(tx, {
          actor,
          table,
          columns,
          ownOnly,
          store: found?.id ?? null,
          guard: guardOf(tx, actor),
          via: viaOf(actor),
        });
        if (dryRun) {
          await tx.checkDeferredConstraints?.();
          throw new DryRunDone({ ...result, dryRun: true });
        }
        if (keyed)
          await tx.idempotency.put({ ...keyed, fingerprint: print, result });
        return result;
      }, WRITE_OPTIONS);
    } catch (error) {
      const cause = rowsCause(error);
      if (cause instanceof DryRunDone) return cause.result;
      throw cause;
    }
  }

  /** A sort, filter, sum or group naming a hidden formula column is refused first. */
  function refuseHidden(access, keys) {
    for (const key of keys)
      if (key != null && access.hidden.includes(key))
        throw new TableRowsError("hidden-source", { key });
  }

  /**
   * Runs a read with the database working formulas out; on a float overflow
   * in a formula's SQL (the one error `toSql` lets a row raise), once more
   * with every formula worked out in JavaScript.
   */
  async function withFallback(attempt) {
    try {
      return await attempt(false);
    } catch (error) {
      if (!overflowed(error)) throw error;
      return attempt(true);
    }
  }

  return Object.freeze({
    /**
     * A page: `{ documentId, view?, filter?, sort?, after?, limit? }`.
     * Answers `{ documentId, changeSeq, marked, hiddenColumns,
     * unsortableColumns, rows, nextCursor, people }`. DG-583: the filter and
     * the sort may name a formula column (`formulaSources`); `hiddenColumns`
     * names the formula columns reading a table this person may not open,
     * also on an empty page; `unsortableColumns` the formula columns this
     * person cannot sort, filter or group by at the table's size
     * (`unsortable`), on the first page only (no `after`): a later page
     * leaves it out, so it pays for no count of the table. DG-585: `people`
     * maps each subject id a person cell of these rows names to that
     * person's display name, under the same `document.read` as the rows (no
     * right of its own); an id no person of the tenant has is absent; never
     * an address.
     */
    async list(input) {
      const documentId = requireUuid(input.documentId);
      const limit = input.limit ?? PAGE_DEFAULT;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > PAGE_MAX)
        throw new TableRowsError("invalid-input", { reason: "limit" });
      const request = {
        view: input.view ?? null,
        filter: input.filter ?? null,
        sort: input.sort ?? null,
        limit,
      };
      const attempt = (noSql) =>
        read(async (tx) => {
          const { actor, state } = await enter(tx, input.actor);
          const { d, table, columns } = await readable(
            tx,
            actor,
            state,
            documentId,
          );
          const binding = cursorBinding(
            actor,
            documentId,
            request,
            d.headRevisionId,
            String(tx.policyEpoch),
          );
          const after =
            input.after == null
              ? null
              : codec.decode(input.after, binding).position;
          const view = viewOf(table, request.view);
          const filter = [...view.filter, ...(request.filter ?? [])];
          const sort = request.sort ?? view.sort;
          const today = formulaToday(state.now);
          const access = await formulaAccess(tx, actor, state, table);
          refuseHidden(access, [sort?.key, ...filter.map((f) => f?.key)]);
          const found = await storeOf(tx, documentId);
          const answer = {
            documentId,
            changeSeq: 0,
            marked: 0,
            hiddenColumns: [...access.hidden],
            // The first page only: a later page pays for no count.
            ...(after === null
              ? {
                  unsortableColumns: await unsortable(
                    tx,
                    access,
                    columns,
                    found?.id ?? null,
                    today,
                  ),
                }
              : {}),
            rows: [],
            nextCursor: null,
            people: {},
          };
          if (!found) {
            if (after !== null) throw new CursorError();
            return answer;
          }
          const formulas = await formulaSources(
            tx,
            { access, columns, storeId: found.id, today },
            [sort?.key, ...filter.map((f) => f?.key)],
            { noSql },
          );
          const page = await readPage(tx, {
            storeId: found.id,
            columns,
            filter,
            sort,
            after,
            limit,
            formulas,
          });
          const keys = new Set(columns.map((column) => column.key));
          const values = await formulaCells(
            tx,
            access,
            columns,
            found.id,
            page.rows,
            today,
            { noSql },
          );
          const rows = page.rows.map((row, i) => ({
            ...row,
            cells: {
              ...Object.fromEntries(
                Object.entries(row.cells ?? {}).filter(([k]) => keys.has(k)),
              ),
              ...values[i],
            },
          }));
          // DG-585: the names of the people this page's person cells name,
          // from the cells answered only (a column the caller does not
          // receive names no one here).
          const hidden = new Set(answer.hiddenColumns);
          const personKeys = columns
            .filter(
              (column) => column.type === "person" && !hidden.has(column.key),
            )
            .map((column) => column.key);
          return {
            ...answer,
            changeSeq: Number(page.changeSeq),
            marked: page.marked,
            rows,
            nextCursor: page.next
              ? codec.encode({ ...binding, position: page.next })
              : null,
            people: await peopleOf(
              tx,
              rows.flatMap((row) => personKeys.map((key) => row.cells[key])),
            ),
          };
        });
      return withFallback(attempt);
    },

    /**
     * DG-583: the formula columns of `{ documentId }` reading a table this
     * person may not open, as `list` names them (`hiddenColumns`), under the
     * same rights (`not-found` for a table this person may not read). Reads
     * no row and works out no formula: only the table's definition and a
     * `document.read` decision on each table a link or lookup points to.
     * Answers `{ documentId, hiddenColumns }`.
     */
    async hiddenColumns(input) {
      const documentId = requireUuid(input.documentId);
      return read(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        const { table } = await readable(tx, actor, state, documentId);
        const access = await formulaAccess(tx, actor, state, table);
        return { documentId, hiddenColumns: [...access.hidden] };
      });
    },

    /**
     * Counts and sums in the database: `{ documentId, view?, filter?, sum?,
     * groupBy?, ranges? }`. Answers `{ documentId, count, marked, sum?,
     * ranges?, people }`: DG-585, with `groupBy` a person column, `people`
     * names the people the groups' values are (as a page's), else `{}`.
     * `ranges: true` adds `{ [columnKey]: { min, max } }` for
     * every number and date column the caller reads, over the rows the view
     * and filter keep (as `sum`), from values that fit their column only
     * (marked and empty cells are left out); a column without such a value
     * is left out. Computed in the database. `ranges` with `sum` or
     * `groupBy` is `invalid-input`. DG-583: the filter, `sum` (a number
     * kind) and `groupBy` may name a formula column, under the rules of
     * `formulaSources` (a formula's error is skipped and counted in the
     * sum's `marked`).
     */
    async query(input) {
      const documentId = requireUuid(input.documentId);
      if (input.ranges != null && typeof input.ranges !== "boolean")
        throw new TableRowsError("invalid-input", { reason: "ranges" });
      const ranges = input.ranges === true;
      if (ranges && (input.sum != null || input.groupBy != null))
        throw new TableRowsError("invalid-input", { reason: "ranges" });
      const attempt = (noSql) =>
        read(async (tx) => {
          const { actor, state } = await enter(tx, input.actor);
          const { table, columns } = await readable(
            tx,
            actor,
            state,
            documentId,
          );
          const view = viewOf(table, input.view ?? null);
          const filter = [...view.filter, ...(input.filter ?? [])];
          const today = formulaToday(state.now);
          const access = await formulaAccess(tx, actor, state, table);
          const keys = new Set([
            ...columns.map((column) => column.key),
            ...access.plan.order,
          ]);
          for (const key of [input.sum, input.groupBy])
            if (key != null && !keys.has(key))
              throw new TableRowsError("unknown-column", { key });
          for (const item of filter)
            if (!keys.has(item?.key))
              throw new TableRowsError("unknown-column", { key: item?.key });
          const named = [
            input.sum,
            input.groupBy,
            ...filter.map((f) => f?.key),
          ];
          refuseHidden(access, named);
          if (
            input.sum != null &&
            access.byKey.get(input.sum)?.type === "formula" &&
            access.kinds[input.sum] !== "number"
          )
            throw new TableRowsError("invalid-input", { reason: "sum" });
          const found = await storeOf(tx, documentId);
          const empty =
            input.sum == null
              ? null
              : input.groupBy == null
                ? { column: input.sum, total: 0, n: 0, marked: 0 }
                : { column: input.sum, groups: [] };
          if (!found)
            return {
              documentId,
              count: 0,
              marked: 0,
              ...(empty ? { sum: empty } : {}),
              ...(ranges ? { ranges: {} } : {}),
              people: {},
            };
          const formulas = await formulaSources(
            tx,
            { access, columns, storeId: found.id, today },
            named,
            { noSql },
          );
          const counted = await countRows(tx, {
            storeId: found.id,
            columns,
            filter,
            formulas,
          });
          const answer = {
            documentId,
            count: counted.n,
            marked: counted.marked,
          };
          if (ranges)
            return {
              ...answer,
              ranges: await columnRanges(tx, {
                storeId: found.id,
                columns,
                filter,
                formulas,
              }),
              people: {},
            };
          if (input.sum == null) return { ...answer, people: {} };
          const sum = await sumColumn(tx, {
            storeId: found.id,
            columns,
            column: input.sum,
            filter,
            groupBy: input.groupBy ?? null,
            formulas,
          });
          // DG-585: grouped by a person column, each group's value is a
          // subject id; the answer names those people (only these groups').
          const byPerson =
            input.groupBy != null &&
            columns.some(
              (column) =>
                column.key === input.groupBy && column.type === "person",
            );
          return {
            ...answer,
            sum: { column: input.sum, ...sum },
            people: byPerson
              ? await peopleOf(
                  tx,
                  (sum.groups ?? []).map((group) => group.value),
                )
              : {},
          };
        });
      return withFallback(attempt);
    },

    /**
     * Finds rows by their cell text across the tables the caller reads the
     * rows of: `{ actor, text, limit? }` (FIND_ROWS_LIMITS). Answers
     * `{ rows: [{ documentId, title, rowId, snippet }], truncated }`.
     *
     * A table is searched only when the caller passes the `list` rule now
     * (`readable`: `document.read` on its head; a reader of a publication
     * only reads no rows until DG-588), at most the 50 most recently changed
     * (by their last row change). Cells match case-insensitively on their
     * text (ILIKE, the text escaped), only in the plain text, choice, number
     * and date columns the caller reads; private form answers never match.
     * Tables in order of their last change, rows in table order. An on-demand
     * scan, no index: within 2 seconds (`SET LOCAL statement_timeout`, the
     * remaining time before each table). `truncated` is true when more rows
     * matched than `limit`, the time ran out (the rows found so far are
     * answered), more readable tables than 50 were there, the candidates or
     * the read budget ran out before, or a table too heavy to decide was
     * skipped. The 200 candidates are the tenant's most recently changed
     * tables, taken before any rights check: tables the caller cannot read
     * count toward them.
     */
    async findRows(input) {
      const actor = input?.actor;
      const L = FIND_ROWS_LIMITS;
      const text =
        typeof input?.text === "string" ? input.text.trim() : undefined;
      const length = text === undefined ? 0 : Array.from(text).length;
      if (length < L.textMin || length > L.textMax)
        throw new TableRowsError("invalid-input", { reason: "text" });
      const limit = input.limit ?? L.limitDefault;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > L.limitMax)
        throw new TableRowsError("invalid-input", { reason: "limit" });
      return read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const { rows: candidates } = await tx.query(
          `SELECT s.id AS store_id, s.document_id, d.title
             FROM public.table_stores s
             JOIN public.documents d ON d.id = s.document_id
             LEFT JOIN LATERAL (
               SELECT ch.at FROM public.table_row_changes ch
                WHERE ch.store_id = s.id ORDER BY ch.seq DESC LIMIT 1
             ) last ON true
            WHERE s.tenant_id = $1::uuid AND d.kind = 'table'
              AND d.deleted_at IS NULL
            ORDER BY last.at DESC NULLS LAST, s.created_at DESC, s.id
            LIMIT $2`,
          [tenantId, L.candidates + 1],
        );
        let truncated = candidates.length > L.candidates;
        const tables = [];
        for (const candidate of candidates.slice(0, L.candidates)) {
          let decided;
          try {
            decided = await readable(tx, actor, state, candidate.document_id);
          } catch (error) {
            if (
              (error instanceof StoreError && error.code === "not-found") ||
              (error instanceof TableRowsError &&
                error.code === "table-unreadable")
            )
              continue;
            // One table too heavy to decide (the policy's own
            // capacity-exceeded, answered as unavailable) is skipped: the
            // others are still searched, and the answer says it is partial.
            if (
              error instanceof StoreError &&
              error.code === "unavailable" &&
              error.cause?.code === "capacity-exceeded"
            ) {
              truncated = true;
              continue;
            }
            // The request's read budget is spent: no further table loads.
            if (
              error instanceof StoreError &&
              error.code === "capacity-exceeded"
            ) {
              truncated = true;
              break;
            }
            throw error;
          }
          if (tables.length === L.tables) {
            // A 51st readable table: the cap is hit.
            truncated = true;
            break;
          }
          const keys = decided.columns
            .filter((column) => FIND_COLUMN_TYPES.includes(column.type))
            .map((column) => column.key);
          if (keys.length)
            tables.push({
              storeId: candidate.store_id,
              documentId: candidate.document_id,
              title: candidate.title,
              keys,
            });
        }
        const found = [];
        const started = Date.now();
        const scan = await tx.bounded(L.timeMs, async () => {
          for (const table of tables) {
            const left = L.timeMs - (Date.now() - started);
            if (left < 1) {
              truncated = true;
              return;
            }
            await tx.query("SELECT set_config('statement_timeout', $1, true)", [
              `${left}ms`,
            ]);
            if (beforeFind)
              await beforeFind(tx, { documentId: table.documentId });
            const matches = await findInRows(tx, {
              storeId: table.storeId,
              keys: table.keys,
              text,
              limit: limit + 1 - found.length,
            });
            for (const match of matches)
              found.push({
                documentId: table.documentId,
                title: table.title,
                rowId: match.rowId,
                snippet: snippetOf(match.text, text),
              });
            if (found.length > limit) return;
          }
        });
        if (!scan.finished || found.length > limit) truncated = true;
        return { rows: found.slice(0, limit), truncated };
      });
    },

    /** Adds rows: `{ documentId, rows, dryRun?, idempotencyKey? }`. */
    async add(input) {
      const rows = input.rows;
      return write(
        input,
        {
          create: true,
          idempotency:
            input.idempotencyKey == null
              ? null
              : {
                  operation: "table.rows.add",
                  key: input.idempotencyKey,
                  body: { rows, dryRun: input.dryRun === true },
                },
        },
        async (tx, w) => {
          // Someone limited to their own rows adds rows that become theirs.
          const added = await addRows(tx, {
            storeId: w.store,
            guard: w.guard,
            columns: w.columns,
            rows,
            via: w.via,
            limits,
          });
          return {
            documentId: input.documentId,
            changeSeq: added.seq,
            marked: added.marked,
            rows: added.rows,
          };
        },
      );
    },

    /** Changes rows: `{ documentId, rows: [{ rowId, version, cells }], dryRun? }`. */
    async change(input) {
      return write(input, {}, async (tx, w) => {
        if (!w.store)
          throw new TableRowsError("cell-changed", {
            rows: input.rows.map((row) => ({
              id: row.rowId,
              found: false,
              version: null,
              cells: {},
              authors: {},
            })),
          });
        const changed = await setRows(tx, {
          storeId: w.store,
          guard: w.guard,
          columns: w.columns,
          rows: input.rows.map((row) => ({
            id: row.rowId,
            version: row.version,
            cells: row.cells,
          })),
          via: w.via,
          limits,
          ownOnly: w.ownOnly,
        });
        return {
          documentId: input.documentId,
          changeSeq: changed.seq,
          marked: changed.marked,
          rows: changed.rows,
        };
      });
    },

    /** Deletes rows: `{ documentId, rows: [{ rowId, version? }], dryRun? }`. */
    async remove(input) {
      return write(input, {}, async (tx, w) => {
        if (!w.store)
          return { documentId: input.documentId, changeSeq: 0, deleted: 0 };
        const removed = await deleteRows(tx, {
          storeId: w.store,
          guard: w.guard,
          rows: input.rows.map((row) => ({
            id: row.rowId,
            version: row.version,
          })),
          via: w.via,
          ownOnly: w.ownOnly,
        });
        return {
          documentId: input.documentId,
          changeSeq: removed.seq ?? 0,
          deleted: removed.deleted,
        };
      });
    },

    /**
     * DG-585: the people a person cell of the table can name,
     * `{ documentId, q }`. Decided on `table.rows.write` (a reader is
     * refused `forbidden`, a caller who cannot see the table `not-found`),
     * then counted by the caller's search limiter. Answers `{ people: [{ id,
     * displayName, email }] }`: active, eligible people of the tenant whose
     * display name or stored sign-in address holds `q`, at most
     * `TABLE_PEOPLE_LIMITS.results`, by display name then id; `email` is the
     * stored sign-in address, null when the sign-in keeps none.
     */
    async people(input) {
      const documentId = requireUuid(input.documentId);
      const q = tablePeopleQuery(input.q);
      return read(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        const { f, d, table } = await readable(tx, actor, state, documentId);
        decideWrite(f, actor, state, d, table);
        if (!searchLimit.take(actor.sessionId))
          throw new StoreError("capacity-exceeded", { reason: "busy" });
        const found = await tx.comments.searchPeople({
          tenantId,
          q,
          limit: TABLE_PEOPLE_LIMITS.results,
        });
        return {
          people: found.slice(0, TABLE_PEOPLE_LIMITS.results).map((p) => ({
            id: p.id,
            displayName: p.displayName,
            // The contract's 3–254 characters, as the administration record
            // reads the same address; any other stored value is unknown.
            email:
              typeof p.email === "string" &&
              p.email.length >= 3 &&
              p.email.length <= 254
                ? p.email
                : null,
          })),
        };
      });
    },

    /**
     * DG-615 (slice S5): whether erasure is switched on (the operator's
     * ATLAS_TABLE_ERASURE=on, config.mjs). The MCP verb asks before it
     * resolves a table, so its off answer runs no statement either.
     */
    erasureOn() {
      return config.tableErasure === true;
    },

    /**
     * DG-615 (slice S5): erases rows for good: `{ actor, documentId, rows:
     * [{ rowId }], dryRun?, requestId }`. The same `write` as `remove`: the
     * same rights (`table.rows.write`, with `rows.own` the whole batch is
     * refused when one row is not the caller's) and the same guard.
     * Switched off (the default) it throws `erasure-off` before any
     * statement, dry run included. A dry run answers what would go and
     * writes nothing: `{ documentId, erased, counts: { rows, changes,
     * links, threads, pictures }, dryRun: true }`; the erase answers `{
     * documentId, erased }` and appends one audit event `table.rows.erase`
     * (table, row ids, counts, actor; never content) in its transaction.
     * A row id the table does not hold counts 0.
     */
    async erase(input) {
      const enabled = config.tableErasure === true;
      if (!enabled) throw new TableRowsError("erasure-off");
      const dryRun = input.dryRun === true;
      if (
        !Array.isArray(input.rows) ||
        input.rows.length < 1 ||
        input.rows.length > ROWS_PER_CALL
      )
        throw new TableRowsError("invalid-input", {
          reason: "rows",
          max: ROWS_PER_CALL,
        });
      const rows = input.rows.map((row) => ({ id: requireUuid(row?.rowId) }));
      const rowIds = [...new Set(rows.map((row) => row.id))];
      return write(input, {}, async (tx, w) => {
        // The authenticated person (a deferred session is checked by
        // `write`), and the request id checked before anything is read.
        const audit = dryRun
          ? null
          : commandAudit(w.actor, ERASE_AUDIT_ACTION, input.requestId);
        const counts = w.store
          ? await countErasure(tx, {
              storeId: w.store,
              guard: w.guard,
              rows,
              ownOnly: w.ownOnly,
            })
          : { rows: 0, changes: 0, links: 0, threads: 0, pictures: 0 };
        if (dryRun)
          return { documentId: input.documentId, erased: counts.rows, counts };
        const { erased } = w.store
          ? await eraseRows(tx, {
              storeId: w.store,
              guard: w.guard,
              rows,
              enabled,
              ownOnly: w.ownOnly,
            })
          : { erased: 0 };
        await tx.audit.append({
          ...audit,
          resourceId: input.documentId,
          details: {
            tableId: input.documentId,
            storeId: w.store,
            rowIds,
            erased,
            counted: counts,
          },
        });
        return { documentId: input.documentId, erased };
      });
    },
  });
}

/** DG-615: the audit action of an erase (one event per erase). */
export const ERASE_AUDIT_ACTION = "table.rows.erase";

export { ROWS_PER_CALL, TOO_LARGE_TO_SORT_WORDS };
