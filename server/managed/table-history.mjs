import { StoreError } from "./store-errors.mjs";
import { createServiceContext } from "./service-context.mjs";
import { requireUuid } from "./facts.mjs";
import { draftAccess, effectiveDocumentAccess } from "./policy.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";
import { todaySerial } from "../../src/spec/formula/values.mjs";
import { lru } from "./lru.mjs";
import { createTableGraph, opener } from "./table-links.mjs";
import { storeBehind } from "./table-published.mjs";
import {
  asDraft,
  drawn,
  isRetyped,
  loggedInDraft,
  refuseRetyped,
  withPublicTypes,
} from "./table-in-public.mjs";
import {
  personNames,
  repeatOnTypeChange,
  typeCheck,
} from "./table-type-check.mjs";
import { NOT_KNOWN, asColumnsNow } from "./table-person-history.mjs";
import {
  answersFor,
  movedSql,
  openedAsDraft,
  showsAnswers,
} from "./table-answer-scope.mjs";
import { actorPart, authorsFor, openForms } from "./table-answer-author.mjs";
import {
  PLAIN_COLUMN_TYPES,
  POSITION_KEY,
  PRIVATE_KEY,
  CREATOR_KEY,
  ROWS_PER_CALL,
  TABLE_LIMIT_DEFAULTS,
  TableRowsError,
  deleteRows,
  emptyCopiedCells,
  restoreRows,
  setRows,
} from "./table-rows.mjs";

/**
 * DG-594: a row's changes and restore, over the row store's change log
 * (`table_row_changes`, migration 149; RS-45 contract, section 6.2:
 * `GET /tables/{id}/rows/{rowId}/changes` and `POST /tables/{id}/restore`).
 *
 * History. A row's changes of the last 90 days (`HISTORY_DAYS`), newest
 * first, in pages: who, when, through what (`via`: browser, mcp, form,
 * import), and the old and new value of each cell the change touched.
 * Rights: `document.read` on the table's head, as the rows API reads rows
 * (table-row-services.mjs `readable`): someone who may not read the rows gets
 * `not-found`. A history never shows a value the reader may not read: only
 * the cells of the head definition's plain and link columns (`cellsOf`; a
 * link into a table the reader cannot open shows only typed text), so a
 * removed column's cells, which removing it keeps in the log
 * (`removeColumnCells`), never show; and a private form answer has a history
 * only for somebody who sees it in the table (DG-590), for anyone else none at
 * all (`not-found`, as the rows API answers it: a row that does not exist),
 * its removed cells included. Where a form hides who answered, a change says
 * through which form in place of the person (table-answer-author.mjs).
 *
 * Restore. Back to the table's state right after change number `seq` (the
 * store's change sequence), or at a moment `at` (the state after the last
 * change at or before it), within the 90 days: a cell, a row, or the whole
 * table. Written as new changes through the row store's guarded statements,
 * never by rewriting a change (the log is append-only), all in one
 * transaction (decision 42: one restore is one new change). `dryRun`
 * answers the list of what would change and writes nothing. `basedOn`, the
 * change number a dry run answered, makes the real restore refuse with
 * `cell-changed` when anything changed since that list was made.
 *
 * What a table restore does, per row changed since (and only those):
 * - a row that exists now and then: its cells of the head definition's plain
 *   columns and its position become what they were then (a cell empty then is
 *   emptied); cells of columns that no longer exist are never brought back;
 *   a row changed and changed back is not touched;
 * - a row added since: deleted;
 * - a row deleted since: added back with its id, position and plain cells of
 *   then, with who added it as its creator, read as undelete reads it (its
 *   last delete's `"@by"`, else its first add), the restorer only when the
 *   log names no one;
 * - a private form answer this person does not see in the table (DG-590,
 *   `seesIn`): never touched and never listed, and one deleted since stays
 *   deleted. For everybody who reads the draft it is a row like any other,
 *   except the respondent's own answer of a form that hides names, which the
 *   row store refuses them (`own-hidden-answer`). A row is a private answer when it is one now
 *   (`private_answer`) or when any of its changes read carries
 *   `"@private": true` (`PRIVATE_KEY`) on either side: whatever writes a
 *   private answer's change (a form's answer, its deletion) marks it so, as
 *   it records `@position`, because a deleted row's privacy lives nowhere
 *   else.
 *
 * Deleted rows (DG-585). The rows of a table that do not exist now and
 * whose last change is a delete within the 90 days, newest delete first, in
 * pages by the delete's change number, each with the plain cells it had
 * (`cellsOf`). Rights as a history (`document.read`); a private form
 * answer (a mark on any of its changes) is listed only for somebody who sees
 * it in the table. Only deletes a row
 * restore can still reach are listed: the last `changesPerRestore` changes,
 * a range of the log's primary key `(store_id, seq)`, never a scan of the
 * store's whole log. A row restore to the delete's change number minus 1
 * brings the row back (`restore`, scope row, below).
 *
 * Rights: restore decides `table.rows.write` (as the rows API's writes do);
 * a reader who may not change rows gets `forbidden`. With `rows.own`, someone
 * below owner level restores only cells and rows they added (`not-own-row`,
 * 403) and never a whole table (403): a table restore touches anyone's rows.
 * A deleted row brought back by a row restore counts as theirs only when its
 * add in the log is theirs.
 *
 * Columns that changed to or from Person (DG-593). Every logged cell is read by
 * the type its column had when it was logged (`asColumnsNow`), before anything
 * is shown, compared or written: a person shows as their name where the column
 * is text now. A value nobody can tell, or a person without a name, is
 * `NOT_KNOWN`: a history shows an empty cell, an undelete leaves the cell
 * empty, and a restore keeps the value the cell has now; restoring that one
 * cell alone is refused (`value-not-known`). No answer says how many cells were
 * kept.
 *
 * Limits, each an operator setting (`config.tableLimits`, table-rows.mjs
 * `TABLE_LIMIT_SETTINGS`): a restore reads at most `changesPerRestore`
 * changes and at most `bytesPerRestore` bytes of cells (the JSON text of
 * both sides of those changes and of the current cells of the rows they
 * touch, counted in the database before any is read), and writes
 * at most `rowsPerRestore` rows, else `capacity-exceeded` naming the limit.
 * Finding the change at a moment reads at most `changesPerRestore` + 1
 * changes, by change number on the log's primary key.
 *
 * Undelete. Brings rows deleted from the table back by their ids (`POST
 * /tables/{id}/rows/undelete`), each with the same id, plain cells and
 * position its delete recorded, so its comments, its history and the links
 * other tables hold to it find it again. All or nothing, in one transaction:
 * when any id cannot come back, nothing is written and the answer is
 * `not-deleted` with a reason per refused id: `live` (the row exists now),
 * `expired` (its delete is older than the 90 days the log keeps) or
 * `unknown` (never in this table, erased, its last change no delete, or a
 * private form answer this person does not see, which is never told apart from
 * a row that does not exist). Rights as deleting rows: `table.rows.write`, a reader is
 * `forbidden`; with `rows.own` only rows the person added (`not-own-row`,
 * failing closed when the log names no creator). Who added a row is the
 * creator its delete recorded (`"@by"`, `CREATOR_KEY`), else the first add
 * the log holds; the row comes back with that creator, whoever restores it.
 * Both rights checks come before any limit or reason, so a reader over the
 * limit is still `forbidden`, and someone limited to their own rows never
 * learns whether another person's row is live, expired or unknown. Limits: at most `rowsPerRestore` ids and `bytesPerRestore` bytes of the
 * deletes' recorded cells (summed in the database before any is read), and
 * the table's own capacity (`restoreRows`). Not brought back: cells of
 * columns removed since. An answer stays the answer it was (`restoreRows`). Its links come back with
 * it (DG-586); one to a row deleted since shows as deleted.
 */

export const HISTORY_DAYS = 90;
export const HISTORY_PAGE_MAX = 100;
export const HISTORY_PAGE_DEFAULT = 50;
/** The limits of one restore, among the table limits (table-rows.mjs). */
export const RESTORE_LIMIT_NAMES = Object.freeze([
  "changesPerRestore",
  "rowsPerRestore",
  "bytesPerRestore",
]);
/** The key under which a private answer's change says it is one (table-rows.mjs). */
export { PRIVATE_KEY };

/** A change side marked a private answer, as jsonb containment matches it. */
const PRIVATE_MARK = JSON.stringify({ [PRIVATE_KEY]: true });

const UTF8 = new TextDecoder("utf-8", { fatal: true });
const notFound = () => new StoreError("not-found");
const DEFINITION_CACHE_ENTRIES = 1024;
const definitions = lru(DEFINITION_CACHE_ENTRIES);

/** A dry run's answer, thrown to roll its transaction back. */
class DryRunDone extends Error {
  constructor(result) {
    super("dry-run");
    this.name = "DryRunDone";
    this.result = result;
  }
}

/** The first row-store error or dry-run answer in `error`'s cause chain, else `error`. */
export function historyCause(error) {
  let link = error;
  for (let depth = 0; depth < 6 && link && typeof link === "object"; depth++) {
    if (link instanceof TableRowsError || link instanceof DryRunDone)
      return link;
    link = link.cause;
  }
  return error;
}

// --- pure parts -----------------------------------------------------------------

/** A JSON value as canonical text (object keys sorted), for comparing cells. */
function canonical(value) {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
    .join(",")}}`;
}
const same = (a, b) => canonical(a ?? null) === canonical(b ?? null);

/** The columns of `table` whose cells are stored: plain ones and links. */
const storedKeys = (table) =>
  table.columns
    .filter(({ type }) => type === "link" || PLAIN_COLUMN_TYPES.includes(type))
    .map(({ key }) => key);

/** `cells` with only `keys`, empty and unknown values left out. */
function only(cells, keys) {
  const out = {};
  for (const k of keys)
    if (
      cells &&
      cells[k] !== undefined &&
      cells[k] !== null &&
      cells[k] !== NOT_KNOWN
    )
      out[k] = cells[k];
  return out;
}

/** The rows of `changes` marked a private answer on either side. */
export function privateRows(changes) {
  const ids = new Set();
  for (const change of changes)
    if (
      change.before?.[PRIVATE_KEY] === true ||
      change.after?.[PRIVATE_KEY] === true
    )
      ids.add(change.row_id);
  return ids;
}

/**
 * Each row's state right after change `seq`, walked back from now:
 * `changes` are the store's changes after `seq` for these rows, newest
 * first (`{ row_id, before, after }`); `current` maps a row id to its row
 * now (`{ cells, position }`), absent when the row does not exist now.
 * Answers a Map of row id to `{ exists, cells }`, where `cells` carries the
 * position under `@position`. A change undone in turn: an add (no `before`)
 * means the row did not exist; a delete (no `after`) means it existed with
 * `before`, whole; any other change puts back each cell of its `before`
 * (null: empty).
 */
export function rowsThen(changes, current) {
  const state = new Map();
  for (const [id, row] of current)
    state.set(id, {
      exists: true,
      cells: { ...row.cells, [POSITION_KEY]: row.position },
    });
  for (const change of changes) {
    const id = change.row_id;
    if (!state.has(id)) state.set(id, { exists: false, cells: {} });
    const s = state.get(id);
    if (change.after == null && change.before != null)
      state.set(id, { exists: true, cells: { ...change.before } });
    else if (change.before == null) state.set(id, { exists: false, cells: {} });
    else if (s.exists)
      for (const [k, v] of Object.entries(change.before)) {
        if (v === null) delete s.cells[k];
        else s.cells[k] = v;
      }
  }
  return state;
}

/**
 * What restoring the rows of `ids` to `then` changes, in the row store's
 * words, and the list a person is shown. `current` as in `rowsThen` (plus
 * `version` and `private`), `keys` the plain and link columns' keys of the head
 * definition, `position` whether positions are restored too. Without `sees`
 * a private answer (one now, one in `privateIds`, or one whose state then says
 * so) is never touched, listed or added back. A cell whose value then is `NOT_KNOWN`
 * keeps the one it has. Answers `{ list, change, remove, add }`.
 */
export function restorePlan({
  ids,
  current,
  then,
  keys,
  position = true,
  privateIds = new Set(),
  sees = false,
}) {
  const list = [];
  const change = [];
  const remove = [];
  const add = [];
  for (const id of ids) {
    const now = current.get(id) ?? null;
    const was = then.get(id) ?? { exists: false, cells: {} };
    if (
      !sees &&
      (now?.private || privateIds.has(id) || was.cells?.[PRIVATE_KEY] === true)
    )
      continue;
    if (now && was.exists) {
      const cells = {};
      const shown = {};
      for (const k of keys)
        if (was.cells[k] !== NOT_KNOWN && !same(now.cells[k], was.cells[k])) {
          cells[k] = was.cells[k] ?? null;
          shown[k] = { now: now.cells[k] ?? null, then: was.cells[k] ?? null };
        }
      const thenPosition = was.cells[POSITION_KEY];
      const moved =
        position &&
        typeof thenPosition === "string" &&
        thenPosition !== now.position;
      if (!Object.keys(cells).length && !moved) continue;
      change.push({
        id,
        version: now.version,
        cells,
        ...(moved ? { position: thenPosition } : {}),
      });
      list.push({
        rowId: id,
        action: "change",
        cells: shown,
        ...(moved
          ? { position: { now: now.position, then: thenPosition } }
          : {}),
      });
    } else if (now && !was.exists) {
      remove.push({ id, version: now.version });
      list.push({
        rowId: id,
        action: "delete",
        cells: Object.fromEntries(
          Object.entries(only(now.cells, keys)).map(([k, v]) => [
            k,
            { now: v, then: null },
          ]),
        ),
      });
    } else if (!now && was.exists) {
      const cells = only(was.cells, keys);
      add.push({ id, position: was.cells[POSITION_KEY], cells });
      list.push({
        rowId: id,
        action: "add",
        cells: Object.fromEntries(
          Object.entries(cells).map(([k, v]) => [k, { now: null, then: v }]),
        ),
      });
    }
  }
  return { list, change, remove, add };
}

/**
 * A change as history answers it: only `keys`, the position apart. `who` is
 * whom its author names for this reader (`actorPart`).
 */
export function shownChange(row, keys, who = { actor: row.actor }) {
  const kind =
    row.before == null ? "add" : row.after == null ? "delete" : "change";
  const side = (cells) => (cells == null ? null : pick(cells, keys));
  const out = {
    seq: Number(row.seq),
    at: new Date(row.at).toISOString(),
    ...who,
    via: row.via,
    kind,
    before: side(row.before),
    after: side(row.after),
  };
  if (
    kind === "change" &&
    (row.before?.[POSITION_KEY] != null || row.after?.[POSITION_KEY] != null)
  )
    out.position = {
      before: row.before[POSITION_KEY] ?? null,
      after: row.after[POSITION_KEY] ?? null,
    };
  return out;
}
/** `cells` with only `keys` (null kept: an empty cell on that side, or an unknown one). */
function pick(cells, keys) {
  const out = {};
  for (const k of keys)
    if (Object.hasOwn(cells, k))
      out[k] = cells[k] === NOT_KNOWN ? null : cells[k];
  return out;
}

/**
 * Who added each of `ids` (a Map, row id to person id): the creator the row's
 * last delete recorded (`"@by"`, `CREATOR_KEY`), else, for a delete written
 * before deletes recorded it, the first add the log holds. A row the log
 * names no creator for is absent. Undelete and table restore both give a row
 * back to this person, so a restorer never becomes its creator.
 */
async function creatorsOf(tx, store, ids) {
  if (!ids.length) return new Map();
  const { rows } = await tx.query(
    `SELECT row_id,
            (array_agg(before->>'${CREATOR_KEY}' ORDER BY seq DESC)
               FILTER (WHERE jsonb_typeof(before->'${CREATOR_KEY}') = 'string'))[1] AS recorded,
            (array_agg(actor ORDER BY seq) FILTER (WHERE before IS NULL))[1] AS added
       FROM table_row_changes
      WHERE store_id=$1::uuid AND row_id = ANY($2::uuid[])
      GROUP BY row_id`,
    [store, ids],
  );
  const out = new Map();
  for (const r of rows) {
    const who = r.recorded ?? r.added ?? null;
    if (who !== null) out.set(r.row_id, who);
  }
  return out;
}

const chunks = (items, size = ROWS_PER_CALL) => {
  const out = [];
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size));
  return out;
};

/**
 * DG-593: deletes all `rows` of a restore, `ROWS_PER_CALL` at a time, and tells
 * `wrote` each change number. One delete holds the charts' fixed copies its
 * rows are worked into in one list by id; several would hold them in several
 * lists, which a delete in another table could meet crosswise. So with more
 * rows than one delete takes, the cells of all of them are emptied first, with
 * every copy held at once. The caller holds the store and has done its
 * refusals; one that `deleteRows` still makes takes everything back.
 */
export async function removeAll(tx, { rows, ...rest }, wrote) {
  if (rows.length > ROWS_PER_CALL)
    await emptyCopiedCells(tx, {
      storeId: rest.storeId,
      rowIds: rows.map((row) => row.id),
    });
  for (const part of chunks(rows))
    wrote((await deleteRows(tx, { ...rest, rows: part })).seq);
}

const MOMENT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * The change number a restore goes back to: `seq`, or the last change at or
 * before `at`. Refused (`restore-too-old`) when the state then is older than
 * the 90 days the log keeps; `invalid-input` past the last change or in the
 * future. `changeSeq` is the store's last change, read under the store's
 * lock.
 *
 * For `at`, the first change after it is looked for only among the last
 * `changesPerRestore` + 1 changes (change numbers from `changeSeq -
 * changesPerRestore` to `changeSeq`, a range of the primary key `(store_id,
 * seq)`) and the 90 days. Every write locks the store's row first and, under
 * that lock, gives its change both its number (`change_seq` + 1) and its time
 * (`at`, `clock_timestamp()` at the insert, migration 149), so change numbers
 * and times are assigned in the same order (unless the server's clock is set
 * back): when the first change of that range is already after `at`, the
 * restore would read more than `changesPerRestore` changes, which the caller
 * refuses. Never a scan of the store's whole log.
 */
export async function restoreTarget(
  tx,
  { store, changeSeq, to, changesPerRestore },
) {
  if (to.at !== undefined) {
    const from = Math.max(changeSeq - changesPerRestore, 1);
    const { rows } = await tx.query(
      `SELECT $2::timestamptz < now() - make_interval(days => $3) AS too_old,
              $2::timestamptz > now() AS future,
              (SELECT seq FROM table_row_changes
                WHERE store_id=$1::uuid AND seq >= $4::bigint AND seq <= $5::bigint
                  AND at > $2::timestamptz AND at >= now() - make_interval(days => $3)
                ORDER BY seq LIMIT 1) AS next`,
      [store, to.at, HISTORY_DAYS, from, changeSeq],
    );
    const r = rows[0];
    if (r.future) throw new TableRowsError("invalid-input", { reason: "at" });
    if (r.too_old) throw new TableRowsError("restore-too-old");
    return r.next == null ? changeSeq : Number(r.next) - 1;
  }
  const seq = to.seq;
  if (seq > changeSeq)
    throw new TableRowsError("invalid-input", { reason: "seq" });
  if (seq === changeSeq) return seq;
  const { rows } = await tx.query(
    "SELECT at >= now() - make_interval(days => $3) AS kept FROM table_row_changes WHERE store_id=$1::uuid AND seq=$2",
    [store, seq + 1, HISTORY_DAYS],
  );
  if (!rows.length || !rows[0].kept)
    throw new TableRowsError("restore-too-old");
  return seq;
}

/**
 * DG-585: a row or cell restore's row, decided before anything else reads the
 * row's changes. `row` is the row now (`rowsNow`), or undefined. Answers
 * `{ absent }`: false for a present row a restore may read, true for a row
 * absent now that a row restore may bring back. Not-found for a private
 * answer (without `sees`), for a cell restore of a row absent now, and for a row with no change
 * since `seq` or any change marked a private answer. A row restore of a
 * present private answer runs the same query as one of a row never seen
 * before its not-found, so the two take the same path, not only the same
 * answer; a cell restore of either ends before any query.
 */
export async function restoreRow(
  tx,
  { store, rowId, seq, scope, row, sees = false },
) {
  if (row && (!row.private || sees)) return { absent: false };
  if (scope === "cell") throw notFound();
  const { rows: seen } = await tx.query(
    `SELECT count(*) FILTER (WHERE seq > $3::bigint)::int AS since,
            COALESCE(bool_or(before @> $4::jsonb OR after @> $4::jsonb), false) AS private
       FROM table_row_changes WHERE store_id=$1::uuid AND row_id=$2::uuid`,
    [store, rowId, seq, PRIVATE_MARK],
  );
  if (row?.private || !seen[0].since || (seen[0].private && !sees))
    throw notFound();
  return { absent: true };
}

// --- services ---------------------------------------------------------------------

/**
 * Why an id cannot be undeleted, else null. `live` is the row now (`{
 * private }`) or null; `last` its last change in the log, described without
 * its values (`{ deleted, private, placed, kept }`: a delete, a private
 * answer's, its position recorded, within the 90 days), or null. A private
 * answer is like any row with `sees`, and like none without it.
 */
export function undeleteRefusal({ live, last, sees = false }) {
  if (live?.private && !sees) return "unknown";
  if (live) return "live";
  if (!last?.deleted || (last.private && !sees) || !last.placed)
    return "unknown";
  if (!last.kept) return "expired";
  return null;
}

/** The ids of an undelete: 1 to `ROWS_PER_CALL` distinct lower-case row ids. */
export function undeleteIds(ids) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > ROWS_PER_CALL)
    throw new TableRowsError("invalid-input", { reason: "ids" });
  const out = [];
  for (const id of ids) {
    let given;
    try {
      given = requireUuid(id);
    } catch {
      throw new TableRowsError("invalid-input", { reason: "ids" });
    }
    out.push(given);
  }
  if (new Set(out).size !== out.length)
    throw new TableRowsError("invalid-input", { reason: "ids" });
  return out;
}

/**
 * How many of the deleted rows `ids` are not `actorId`'s: neither added by
 * them (`creators`) nor, DG-590, their answer by its marked `form_answers`
 * entry, the only place that knows when the form hides names.
 */
export async function foreignAdds(tx, store, ids, creators, actorId) {
  const others = ids.filter((id) => (creators.get(id) ?? null) !== actorId);
  if (!others.length) return 0;
  const { rows } = await tx.query(
    "SELECT count(*)::int AS answered FROM form_answers WHERE store_id=$1::uuid AND row_id = ANY($2::uuid[]) AND respondent=$3::uuid AND gone_at IS NOT NULL",
    [store, others, actorId],
  );
  return others.length - rows[0].answered;
}

export function createTableHistoryServices(config) {
  const c = config.context ?? createServiceContext(config);
  const tenantId = c.settings.tenantId;
  const limits = config.tableLimits ?? TABLE_LIMIT_DEFAULTS;
  // A limit missing from the operator's set would never stop a restore.
  for (const name of RESTORE_LIMIT_NAMES)
    if (!Number.isSafeInteger(limits[name]) || limits[name] < 1)
      throw new TypeError(`tableLimits.${name} is a positive whole number.`);
  // Test seam: runs inside a restore's transaction after its decision and
  // before its first guarded statement.
  const beforeWrite = config.beforeWrite ?? null;
  // Test seam: runs inside a restore's or an undelete's transaction after its
  // decision and before it locks the store (an approval in that gap is provable).
  const beforeLock = config.beforeLock ?? null;

  /**
   * The table, read as `actor` on its head (the rows API's rule):
   * `{ f, d, table, columns, draft }`; `not-found` for anyone who may not read
   * its rows. It opens drafts only, so `draft` (table-answer-scope.mjs) is
   * always there.
   */
  async function readable(tx, actor, state, documentId) {
    const resource = { kind: "document", id: documentId };
    const f = await c.load(tx, actor, state, "document.read", resource);
    const d = f.documents?.[documentId];
    if (!d || d.kind !== "table") throw notFound();
    c.decide(f, actor, state.now, "document.read", {
      ...resource,
      revisionId: d.headRevisionId,
    });
    const access = effectiveDocumentAccess({
      facts: f,
      actor,
      now: state.now,
      documentId,
    });
    if (draftAccess(access, d, actor.id) === null) throw notFound();
    const definition = await definitionOf(tx, d);
    if (!definition) throw new TableRowsError("table-unreadable");
    return withPublicTypes(
      tx,
      {
        f,
        d,
        ...definition,
        revisionId: d.headRevisionId,
        draft: openedAsDraft(tx, d),
      },
      (headRevisionId, id) => definitionOf(tx, { headRevisionId, id }),
    );
  }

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
   * The cells a history shows and a restore writes: the plain columns of the
   * head definition and, DG-586, its link columns. `{ keys, columns, shown,
   * closed }`: `columns` as the row store writes them, `shown(list)` stored
   * cells as this person may read them (a link by its rows' names now; into a
   * table they cannot open, only the words someone typed), `closed` the link
   * columns into such a table. A table without a link opens no other table.
   */
  async function cellsOf(tx, actor, state, opened, at) {
    const { d, table, columns, behind = null } = opened;
    const storeId = at?.id ?? null;
    const keys = columns.map((column) => column.key);
    const links = table.columns.filter((column) => column.type === "link");
    if (!links.length)
      return { keys, columns, closed: [], shown: async (list) => list };
    const graph = createTableGraph({
      tx,
      today: todaySerial(new Date(state.now)),
      limits,
      icuReady: async () => false,
      open: opener(
        (documentId) => readable(tx, actor, state, documentId),
        async (_, other, open) => {
          const held = await storeAt(tx, other);
          return {
            storeId: held?.id ?? null,
            answers: answersIn(tx, open, held),
            asDraft: true,
          };
        },
      ),
      peopleNames: namesIn(tx),
    });
    const node = graph.top({
      documentId: d.id,
      table,
      behind,
      storeId,
      title: d.title,
      answers: answersIn(tx, opened, at),
      asDraft: true,
    });
    const access = await graph.access(node);
    return {
      keys: [...keys, ...links.map((column) => column.key)],
      columns: graph.writable(access),
      closed: access.closedLinks,
      shown: (list) => graph.shownLinks(access, list),
    };
  }

  /**
   * The keys whose stored values may be sent as they are: the plain columns.
   * A link's stored cell names rows the reader may not see, so a live change
   * only says that it changed and the page reads the row again.
   */
  const visibleKeys = (columns) => columns.map((column) => column.key);

  /** `changes` of the store with their cells as the table's columns are now. */
  const readNow = (tx, { table }, storeId, changes) =>
    asColumnsNow(
      tx,
      { tenantId, storeId, table, keys: storedKeys(table) },
      changes,
    );

  /** People's display names by id, for what is read as names (table-in-public.mjs). */
  const namesIn = (tx) => async (ids) =>
    Object.fromEntries(await personNames(tx, { tenantId, ids }));

  /** A restore's list with its link cells as `shown` answers them. */
  async function shownList(tx, list, shown, behind) {
    const sides = await drawn(
      behind,
      null,
      await shown(
        list.flatMap(({ cells }) =>
          ["now", "then"].map((side) =>
            Object.fromEntries(
              Object.entries(cells).map(([key, pair]) => [key, pair[side]]),
            ),
          ),
        ),
      ),
      namesIn(tx),
    );
    const side = (at, key) =>
      isRetyped(behind, key) ? (sides[at][key] ?? null) : sides[at][key];
    return list.map((row, i) => ({
      ...row,
      cells: Object.fromEntries(
        Object.keys(row.cells).map((key) => [
          key,
          {
            now: side(2 * i, key),
            then: side(2 * i + 1, key),
          },
        ]),
      ),
    }));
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
    throw new StoreError("forbidden");
  }

  /**
   * The store whose changes the table `d` shows: `{ id, from, moved,
   * documentId, ownerId }` or null; `ownerId` is the document that holds it and
   * `moved` whether that one is in Public (`movedSql`). DG-588: a table that moved to Public has one history. In Public
   * it starts after change `from`, the move; its draft shows all of it. A
   * fixed copy has none. `found` is its own store as `withPublicTypes` read
   * it, null for none.
   */
  async function storeAt(tx, d, found = undefined) {
    if (found?.tenant === tenantId)
      return {
        id: found.id,
        from: Number(found.from ?? 0),
        moved: found.moved,
        documentId: d.id,
        ownerId: d.id,
      };
    const { rows } =
      found === null
        ? { rows: [] }
        : await tx.query(
            `SELECT id, history_from, ${movedSql("table_stores")} AS moved FROM table_stores WHERE document_id=$1::uuid AND tenant_id=$2::uuid`,
            [d.id, tenantId],
          );
    if (rows.length)
      return {
        id: rows[0].id,
        from: Number(rows[0].history_from ?? 0),
        moved: rows[0].moved,
        documentId: d.id,
        ownerId: d.id,
      };
    if (!d.publishedAs) return null;
    const moved = await storeBehind(tx, { documentId: d.id, tenantId });
    return moved?.kind === "table"
      ? {
          id: moved.id,
          from: 0,
          moved: true,
          documentId: moved.documentId,
          ownerId: moved.ownerId,
        }
      : null;
  }

  /**
   * DG-590: the scope of the private form answers in the store `at` (what
   * `storeAt` answered for `opened`) and whether this reader sees them: in a
   * table that moved to Public, those who read its draft do, not its keepers
   * there (table-answer-scope.mjs).
   */
  const answersIn = (tx, opened, at) =>
    at
      ? answersFor(tx, opened, {
          id: at.id,
          kind: "table",
          documentId: at.ownerId,
        })
      : null;
  const seesIn = (tx, opened, at) =>
    at !== null && showsAnswers(tx, at.id, answersIn(tx, opened, at), at.moved);

  /** Each of `rows`' authors as this person may know them (`actorPart`), in order. */
  async function namedAuthors(tx, actor, state, rows) {
    const authors = await authorsFor(
      tx,
      { c, tenantId, actor, state },
      rows.map((row) => row.actor),
    );
    return rows.map((row) => actorPart(authors, row.actor));
  }

  /**
   * What a restore may change, `{ ownOnly, at, store, from, heldBy }`, `heldBy`
   * the document `typeCheck` has to find the store with. The rows of a
   * table in Public are changed from its draft only by who may change them
   * there: its owner, or someone who keeps the Public document.
   */
  async function restorable(tx, actor, state, opened) {
    const { f, d, table, ownStore } = opened;
    const right = decideWrite(f, actor, state, d, table);
    const store = await storeAt(tx, d, ownStore);
    if (store && store.documentId !== d.id && d.ownerId !== actor.id)
      throw new StoreError("forbidden");
    return {
      ...right,
      at: store,
      answers: answersIn(tx, opened, store),
      sees: seesIn(tx, opened, store),
      store: store?.id ?? null,
      from: store?.from ?? 0,
      heldBy: store?.ownerId ?? d.id,
    };
  }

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

  /**
   * Locks the store's row (after the transaction's policy lock, the guarded
   * statements' own order) and answers its last change number, or null when
   * the table has no store yet.
   */
  async function lockStore(tx, store) {
    if (!store) return null;
    const { rows } = await tx.query(
      "SELECT change_seq FROM table_stores WHERE id=$1::uuid FOR NO KEY UPDATE",
      [store],
    );
    return rows.length ? Number(rows[0].change_seq) : null;
  }

  /** The row now: `{ cells, position, version, private }`, or null. */
  async function rowsNow(tx, store, ids) {
    const { rows } = await tx.query(
      "SELECT id, cells, position::text AS position, version, private_answer FROM table_rows WHERE store_id=$1::uuid AND id = ANY($2::uuid[])",
      [store, ids],
    );
    return new Map(
      rows.map((r) => [
        r.id,
        {
          cells: r.cells,
          position: r.position,
          version: r.version,
          private: r.private_answer === true,
        },
      ]),
    );
  }

  return Object.freeze({
    /**
     * DG-589: the access decision and the column filter of this service, for
     * the table's live changes (table-live-services.mjs), so a history and a
     * live change can never show different things to one reader.
     */
    live: Object.freeze({
      readable,
      visibleKeys,
      decideWrite,
      /** DG-590: whether this reader sees the table's private form answers. */
      sees: async (tx, opened) =>
        seesIn(tx, opened, await storeAt(tx, opened.d, opened.ownStore)),
      /** DG-590: the forms `ids` this reader may open: `Map<id, { id, name }>`. */
      forms: (tx, actor, state, ids) => openForms(tx, { c, actor, state }, ids),
    }),
    /**
     * One row's changes: `{ actor, documentId, rowId, before?, limit? }`,
     * `before` the `nextBefore` of the previous page. Answers `{
     * documentId, rowId, hiddenColumns, changes: [{ seq, at, actor, via,
     * kind, before, after, position? }], nextBefore }`.
     */
    async changes(input) {
      const documentId = requireUuid(input.documentId);
      const rowId = requireUuid(input.rowId).toLowerCase();
      const limit = input.limit ?? HISTORY_PAGE_DEFAULT;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > HISTORY_PAGE_MAX)
        throw new TableRowsError("invalid-input", { reason: "limit" });
      const before = input.before ?? null;
      if (before !== null && (!Number.isSafeInteger(before) || before < 1))
        throw new TableRowsError("invalid-input", { reason: "before" });
      try {
        return await c.store.read(async (tx) => {
          const { actor, state } = await enter(tx, input.actor);
          const found = asDraft(await readable(tx, actor, state, documentId));
          const at = await storeAt(tx, found.d);
          if (!at) throw notFound();
          const store = at.id;
          const now = await rowsNow(tx, store, [rowId]);
          // A row that does not exist now has no history to show, nor has a
          // private form answer for somebody who does not see it (the rows API
          // answers them neither).
          const row = now.get(rowId);
          if (!row || (row.private && !seesIn(tx, found, at))) throw notFound();
          const { keys, closed, shown } = await cellsOf(
            tx,
            actor,
            state,
            found,
            at,
          );
          const { rows } = await tx.query(
            `SELECT seq, row_id, actor, via, before, after, at FROM table_row_changes
              WHERE store_id=$1::uuid AND row_id=$2::uuid
                AND at >= now() - make_interval(days => $3)
                AND seq > $7::bigint
                AND ($4::bigint IS NULL OR seq < $4::bigint)
                AND (before IS NULL OR after IS NULL OR before ?| $5::text[] OR after ?| $5::text[] OR before ? '${POSITION_KEY}' OR after ? '${POSITION_KEY}')
              ORDER BY seq DESC LIMIT $6`,
            [store, rowId, HISTORY_DAYS, before, keys, limit + 1, at.from],
          );
          const page = await readNow(tx, found, store, rows.slice(0, limit));
          const who = await namedAuthors(tx, actor, state, page);
          const changes = page.map((r, i) => shownChange(r, keys, who[i]));
          const sides = loggedInDraft(
            found.behind,
            await shown(changes.flatMap((r) => [r.before, r.after])),
          );
          return {
            documentId,
            rowId,
            hiddenColumns: [],
            ...(closed.length ? { closedLinks: closed } : {}),
            changes: changes.map((r, i) => ({
              ...r,
              before: sides[2 * i],
              after: sides[2 * i + 1],
            })),
            nextBefore:
              rows.length > limit ? Number(page[page.length - 1].seq) : null,
          };
        });
      } catch (error) {
        throw historyCause(error);
      }
    },

    /**
     * DG-585: the table's deleted rows: `{ actor, documentId, before?, limit?
     * }`, `before` the `nextBefore` of the previous page. Answers `{
     * documentId, rows: [{ rowId, seq, at, actor, via, cells }], nextBefore
     * }`, newest delete first: `seq` is the delete's change number (a row
     * restore to `seq - 1` brings the row back), `cells` its plain cells
     * then. Listed: a row absent now whose last change is a delete within
     * the 90 days and within the last `changesPerRestore` changes (the
     * reach of a restore), a private answer only for somebody who sees it in
     * the table.
     */
    async deletedRows(input) {
      const documentId = requireUuid(input.documentId);
      const limit = input.limit ?? HISTORY_PAGE_DEFAULT;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > HISTORY_PAGE_MAX)
        throw new TableRowsError("invalid-input", { reason: "limit" });
      const before = input.before ?? null;
      if (before !== null && (!Number.isSafeInteger(before) || before < 1))
        throw new TableRowsError("invalid-input", { reason: "before" });
      try {
        return await c.store.read(async (tx) => {
          const { actor, state } = await enter(tx, input.actor);
          const found = asDraft(await readable(tx, actor, state, documentId));
          const empty = { documentId, rows: [], nextBefore: null };
          const at = await storeAt(tx, found.d);
          if (!at) return empty;
          const store = at.id;
          const sees = seesIn(tx, found, at);
          const { rows: stores } = await tx.query(
            "SELECT change_seq FROM table_stores WHERE id=$1::uuid",
            [store],
          );
          if (!stores.length) return empty;
          const changeSeq = Number(stores[0].change_seq);
          // A restore reaches change numbers changeSeq - changesPerRestore
          // and later (`restore`: changeSeq - seq <= changesPerRestore, seq
          // the delete's number minus 1): a range of the primary key, read
          // backwards from `before`. Each candidate is checked on the
          // indexes (store_id, row_id, seq) and table_rows (store_id, id).
          const from = Math.max(
            changeSeq - limits.changesPerRestore + 1,
            at.from + 1,
          );
          const { rows } = await tx.query(
            `SELECT d.seq, d.row_id, d.actor, d.via, d.before, d.at FROM table_row_changes d
              WHERE d.store_id=$1::uuid AND d.seq >= $2::bigint
                AND ($3::bigint IS NULL OR d.seq < $3::bigint)
                AND d.after IS NULL AND d.before IS NOT NULL
                AND d.at >= now() - make_interval(days => $4)
                AND NOT EXISTS (SELECT 1 FROM table_rows r
                  WHERE r.store_id=d.store_id AND r.id=d.row_id)
                AND NOT EXISTS (SELECT 1 FROM table_row_changes l
                  WHERE l.store_id=d.store_id AND l.row_id=d.row_id AND l.seq > d.seq)
                AND ($7::boolean OR NOT EXISTS (SELECT 1 FROM table_row_changes p
                  WHERE p.store_id=d.store_id AND p.row_id=d.row_id
                    AND (p.before @> $5::jsonb OR p.after @> $5::jsonb)))
              ORDER BY d.seq DESC LIMIT $6`,
            [store, from, before, HISTORY_DAYS, PRIVATE_MARK, limit + 1, sees],
          );
          const page = rows.slice(0, limit);
          const { keys, shown } = await cellsOf(tx, actor, state, found, at);
          // The query's mark check, again on what it read.
          const open = await readNow(
            tx,
            found,
            store,
            page.filter((r) => sees || r.before?.[PRIVATE_KEY] !== true),
          );
          const who = await namedAuthors(tx, actor, state, open);
          const cells = loggedInDraft(
            found.behind,
            await shown(open.map((r) => only(r.before, keys))),
          );
          return {
            documentId,
            rows: open.map((r, i) => ({
              rowId: r.row_id,
              seq: Number(r.seq),
              at: new Date(r.at).toISOString(),
              ...who[i],
              via: r.via,
              cells: only(cells[i], keys),
            })),
            nextBefore:
              rows.length > limit ? Number(page[page.length - 1].seq) : null,
          };
        });
      } catch (error) {
        throw historyCause(error);
      }
    },

    /**
     * Restore: `{ actor, documentId, scope: "cell"|"row"|"table", rowId?,
     * key?, seq?|at?, basedOn?, dryRun? }`. Answers `{ documentId, scope,
     * toSeq, basedOn, changeSeq, rows: [{ rowId, action, cells: { key: {
     * now, then } }, position? }], dryRun? }`: `basedOn` the change number the
     * list was made on, `changeSeq` the last change written (null when
     * nothing changes).
     */
    async restore(input) {
      const documentId = requireUuid(input.documentId);
      const scope = input.scope;
      if (!["cell", "row", "table"].includes(scope))
        throw new TableRowsError("invalid-input", { reason: "scope" });
      const to = {};
      if (input.at !== undefined && input.at !== null) {
        if (
          scope !== "table" ||
          typeof input.at !== "string" ||
          !MOMENT.test(input.at) ||
          !Number.isFinite(Date.parse(input.at))
        )
          throw new TableRowsError("invalid-input", { reason: "at" });
        to.at = input.at;
      }
      if (input.seq !== undefined && input.seq !== null) {
        if (!Number.isSafeInteger(input.seq) || input.seq < 0)
          throw new TableRowsError("invalid-input", { reason: "seq" });
        to.seq = input.seq;
      }
      if ((to.at === undefined) === (to.seq === undefined))
        throw new TableRowsError("invalid-input", { reason: "seq" });
      const rowId =
        scope === "table" ? null : requireUuid(input.rowId).toLowerCase();
      const key = scope === "cell" ? input.key : null;
      if (scope === "cell" && typeof key !== "string")
        throw new TableRowsError("invalid-input", { reason: "key" });
      const basedOn = input.basedOn ?? null;
      if (basedOn !== null && (!Number.isSafeInteger(basedOn) || basedOn < 0))
        throw new TableRowsError("invalid-input", { reason: "basedOn" });
      const dryRun = input.dryRun === true;
      try {
        return await repeatOnTypeChange(() =>
          c.store.transaction(async (tx) => {
            const { actor, state } = await enter(tx, input.actor);
            const opened = await readable(tx, actor, state, documentId);
            const { ownOnly, at, store, from, heldBy, answers, sees } =
              await restorable(tx, actor, state, opened);
            // A table restore touches anyone's rows: not for someone limited
            // to their own.
            if (scope === "table" && ownOnly) throw new StoreError("forbidden");
            const { keys, columns, closed, shown } = await cellsOf(
              tx,
              actor,
              state,
              opened,
              at,
            );
            if (scope === "cell" && !keys.includes(key))
              throw new TableRowsError("unknown-column", { key });
            // Putting back one cell of links into a table they cannot open
            // would choose rows they may not see.
            if (scope === "cell" && closed.includes(key))
              throw new TableRowsError("hidden-source", { key });
            // The store is locked first (after the transaction's policy lock,
            // the guarded statements' own order): the list and the writes see
            // one state, and no other write lands between them.
            if (beforeLock) await beforeLock(tx, { actor, documentId });
            const changeSeq = (await lockStore(tx, store)) ?? 0;
            // The plan below reads the cells by their columns' types, and the
            // rows must still be those the right was decided for.
            if (store)
              await typeCheck(
                tx,
                opened,
                heldBy,
              )(scope === "cell" ? [key] : keys);
            if (scope === "cell") refuseRetyped(opened.behind, [key]);
            if (basedOn !== null && basedOn !== changeSeq)
              throw new TableRowsError("cell-changed", { rows: [] });
            if (!store) {
              if ((to.seq ?? 0) !== 0 && to.at === undefined)
                throw new TableRowsError("invalid-input", { reason: "seq" });
              if (rowId) throw notFound();
              return {
                documentId,
                scope,
                toSeq: 0,
                basedOn: 0,
                changeSeq: null,
                rows: [],
                ...(dryRun ? { dryRun: true } : {}),
              };
            }
            const seq = await restoreTarget(tx, {
              store,
              changeSeq,
              to,
              changesPerRestore: limits.changesPerRestore,
            });
            // Before the move to Public the history is its publisher's.
            if (seq < from)
              throw new TableRowsError("invalid-input", { reason: "seq" });
            if (changeSeq - seq > limits.changesPerRestore)
              throw new TableRowsError("capacity-exceeded", {
                limit: "changesPerRestore",
                max: limits.changesPerRestore,
              });
            let current;
            let absent = false;
            if (rowId) {
              current = await rowsNow(tx, store, [rowId]);
              // DG-585: a row restore may bring back a deleted row; a cell
              // restore needs the row now. A private answer this person does
              // not see, present or not, answers as a row never seen, on the
              // same path.
              ({ absent } = await restoreRow(tx, {
                store,
                rowId,
                seq,
                scope,
                row: current.get(rowId),
                sees,
              }));
            }
            // The bytes a restore reads, summed in the database before any is
            // read here: the changes since (both sides) and the current cells
            // of the rows they touch. Apart from the one row a row or cell
            // restore checks above (at most `bytesPerRow`), a restore never
            // reads more than `bytesPerRestore`. The CTE keeps only sizes, so
            // the database holds no cell values while it sums.
            const { rows: size } = await tx.query(
              `WITH since AS (SELECT row_id,
                    COALESCE(octet_length(before::text), 0) + COALESCE(octet_length(after::text), 0) AS bytes
                  FROM table_row_changes
                WHERE store_id=$1::uuid AND seq > $2::bigint AND ($3::uuid IS NULL OR row_id=$3::uuid))
             SELECT (SELECT COALESCE(sum(bytes), 0) FROM since)
                  + (SELECT COALESCE(sum(octet_length(r.cells::text)), 0) FROM table_rows r
                      WHERE r.store_id=$1::uuid AND r.id IN (SELECT row_id FROM since))
                  AS bytes`,
              [store, seq, rowId],
            );
            if (Number(size[0].bytes) > limits.bytesPerRestore)
              throw new TableRowsError("capacity-exceeded", {
                limit: "bytesPerRestore",
                max: limits.bytesPerRestore,
              });
            const { rows: logged } = await tx.query(
              `SELECT row_id, before, after FROM table_row_changes
              WHERE store_id=$1::uuid AND seq > $2::bigint AND ($3::uuid IS NULL OR row_id=$3::uuid)
              ORDER BY seq DESC`,
              [store, seq, rowId],
            );
            const log = await readNow(tx, opened, store, logged);
            const ids = [...new Set(log.map((r) => r.row_id))];
            if (!rowId) current = await rowsNow(tx, store, ids);
            const then = rowsThen(log, current);
            if (absent) {
              // A row absent now and then (added since and deleted again) is
              // as unknown as a row never seen.
              const was = then.get(rowId);
              if (
                !was?.exists ||
                (!sees &&
                  (was.cells?.[PRIVATE_KEY] === true ||
                    privateRows(log).has(rowId)))
              )
                throw notFound();
            } else if (rowId && !(then.get(rowId)?.exists ?? true))
              throw new TableRowsError("row-absent-then");
            if (scope === "cell" && then.get(rowId)?.cells[key] === NOT_KNOWN)
              throw new TableRowsError("value-not-known", {
                label:
                  opened.table.columns.find((column) => column.key === key)
                    .label ?? key,
              });
            const plan = restorePlan({
              ids: rowId ? [rowId] : ids,
              current,
              then,
              keys: scope === "cell" ? [key] : keys,
              position: scope !== "cell",
              privateIds: privateRows(log),
              sees,
            });
            refuseRetyped(
              opened.behind,
              [...plan.change, ...plan.add].flatMap(({ cells }) =>
                Object.keys(cells),
              ),
            );
            if (plan.list.length > limits.rowsPerRestore)
              throw new TableRowsError("capacity-exceeded", {
                limit: "rowsPerRestore",
                max: limits.rowsPerRestore,
              });
            // Who added each row that comes back, as undelete reads it: its
            // last delete's "@by", else its first add; the restorer only when
            // the log names no one.
            const creators = await creatorsOf(
              tx,
              store,
              plan.add.map((r) => r.id),
            );
            // DG-585: someone limited to their own rows brings back only a
            // row they added (as `creatorsOf` names it); the add path writes
            // no other check, and without one the row would come back as
            // theirs. Refused before any write, its dryRun too.
            if (ownOnly) {
              const foreign = await foreignAdds(
                tx,
                store,
                plan.add.map((r) => r.id),
                creators,
                actor.id,
              );
              if (foreign)
                throw new TableRowsError("not-own-row", { rows: foreign });
            }
            if (beforeWrite) await beforeWrite(tx, { actor, documentId });
            const guard = guardOf(tx, actor);
            const via = viaOf(actor);
            let last = null;
            const wrote = (n) => {
              if (n != null && Number.isFinite(n))
                last = Math.max(last ?? 0, n);
            };
            await removeAll(
              tx,
              {
                storeId: store,
                guard,
                rows: plan.remove,
                via,
                columns: opened.table.columns,
                ownOnly,
                answers,
              },
              wrote,
            );
            for (const part of chunks(plan.change))
              wrote(
                (
                  await setRows(tx, {
                    storeId: store,
                    guard,
                    columns,
                    rows: part,
                    via,
                    limits,
                    ownOnly,
                    answers,
                    relink: true,
                  })
                ).seq,
              );
            for (const part of chunks(plan.add))
              wrote(
                (
                  await restoreRows(tx, {
                    storeId: store,
                    guard,
                    columns,
                    rows: part.map((r) => ({
                      ...r,
                      createdBy: creators.get(r.id) ?? null,
                    })),
                    via,
                    limits,
                    ownOnly,
                  })
                ).seq,
              );
            const result = {
              documentId,
              scope,
              toSeq: seq,
              basedOn: changeSeq,
              changeSeq: last,
              rows: await shownList(tx, plan.list, shown, opened.behind),
            };
            if (dryRun) {
              await tx.checkDeferredConstraints?.();
              // Nothing written: no change number to answer.
              throw new DryRunDone({
                ...result,
                changeSeq: null,
                dryRun: true,
              });
            }
            return result;
          }),
        );
      } catch (error) {
        const cause = historyCause(error);
        if (cause instanceof DryRunDone) return cause.result;
        throw cause;
      }
    },

    /**
     * Undelete: `{ actor, documentId, ids, dryRun? }`. Answers `{
     * documentId, changeSeq, rows: [{ rowId, version, position }], dryRun?
     * }`, the rows in the order of `ids`; refused as a whole with
     * `not-deleted` (`rows: [{ rowId, reason }]`, only the refused ids).
     */
    async undelete(input) {
      const documentId = requireUuid(input.documentId);
      const ids = undeleteIds(input.ids);
      const dryRun = input.dryRun === true;
      try {
        return await repeatOnTypeChange(() =>
          c.store.transaction(async (tx) => {
            const { actor, state } = await enter(tx, input.actor);
            const opened = await readable(tx, actor, state, documentId);
            // Rights come before every limit and every reason: a reader is
            // refused whatever they send, and someone limited to their own
            // rows learns nothing about anyone else's (live, expired or
            // unknown) before not-own-row refuses them.
            const { ownOnly, at, store, from, heldBy, sees } = await restorable(
              tx,
              actor,
              state,
              opened,
            );
            // A table without a store never had a row: none is anyone's own.
            if (!store) {
              if (ownOnly)
                throw new TableRowsError("not-own-row", { rows: ids.length });
              throw new TableRowsError("not-deleted", {
                rows: ids.map((rowId) => ({ rowId, reason: "unknown" })),
              });
            }
            if (beforeLock) await beforeLock(tx, { actor, documentId });
            await lockStore(tx, store);
            // What comes back is read by its columns' types, and goes where
            // the right was decided for.
            await typeCheck(tx, opened, heldBy)(storedKeys(opened.table));
            // Who added each row (`creatorsOf`). An undelete gives the row
            // back to them. Someone limited to their own rows brings back only
            // rows they added; a row whose creator the log no longer names, or
            // one never in the table, counts as someone else's.
            const creators = await creatorsOf(tx, store, ids);
            if (ownOnly) {
              const foreign = await foreignAdds(
                tx,
                store,
                ids,
                creators,
                actor.id,
              );
              if (foreign)
                throw new TableRowsError("not-own-row", { rows: foreign });
            }
            if (ids.length > limits.rowsPerRestore)
              throw new TableRowsError("capacity-exceeded", {
                limit: "rowsPerRestore",
                max: limits.rowsPerRestore,
              });
            const live = await rowsNow(tx, store, ids);
            // Each id's last change, without its values: whether it is a
            // delete still kept, a private answer's, and its size.
            const { rows: lastRows } = await tx.query(
              `SELECT DISTINCT ON (row_id) row_id, seq,
                    (before IS NOT NULL AND after IS NULL) AS deleted,
                    (before->'${PRIVATE_KEY}' = 'true'::jsonb OR after->'${PRIVATE_KEY}' = 'true'::jsonb) AS private,
                    jsonb_typeof(before->'${POSITION_KEY}') = 'string' AS placed,
                    at >= now() - make_interval(days => $3) AS kept,
                    COALESCE(octet_length(before::text), 0) AS bytes
               FROM table_row_changes
              WHERE store_id=$1::uuid AND row_id = ANY($2::uuid[]) AND seq > $4::bigint
              ORDER BY row_id, seq DESC`,
              [store, ids, HISTORY_DAYS, from],
            );
            const last = new Map(
              lastRows.map((r) => [
                r.row_id,
                {
                  seq: r.seq,
                  deleted: r.deleted === true,
                  private: r.private === true,
                  placed: r.placed === true,
                  kept: r.kept === true,
                  bytes: Number(r.bytes),
                },
              ]),
            );
            const refusedRows = [];
            for (const rowId of ids) {
              const reason = undeleteRefusal({
                live: live.get(rowId) ?? null,
                last: last.get(rowId) ?? null,
                sees,
              });
              if (reason) refusedRows.push({ rowId, reason });
            }
            if (refusedRows.length)
              throw new TableRowsError("not-deleted", { rows: refusedRows });
            const bytes = ids.reduce((sum, id) => sum + last.get(id).bytes, 0);
            if (bytes > limits.bytesPerRestore)
              throw new TableRowsError("capacity-exceeded", {
                limit: "bytesPerRestore",
                max: limits.bytesPerRestore,
              });
            const { rows: deletes } = await tx.query(
              `SELECT row_id, before FROM table_row_changes
              WHERE store_id=$1::uuid AND seq = ANY($2::bigint[])`,
              [store, ids.map((id) => last.get(id).seq)],
            );
            const recorded = new Map(
              (await readNow(tx, opened, store, deletes)).map((r) => [
                r.row_id,
                r.before,
              ]),
            );
            const { keys, columns } = await cellsOf(
              tx,
              actor,
              state,
              opened,
              at,
            );
            const back = ids.map((id) => {
              const before = recorded.get(id);
              return {
                id,
                position: before[POSITION_KEY],
                cells: only(before, keys),
                createdBy: creators.get(id) ?? null,
              };
            });
            refuseRetyped(
              opened.behind,
              back.flatMap(({ cells }) => Object.keys(cells)),
            );
            if (beforeWrite) await beforeWrite(tx, { actor, documentId });
            const guard = guardOf(tx, actor);
            const via = viaOf(actor);
            let changeSeq = null;
            const rows = [];
            for (const part of chunks(back)) {
              const wrote = await restoreRows(tx, {
                storeId: store,
                guard,
                columns,
                rows: part,
                via,
                limits,
                ownOnly,
              });
              changeSeq = Math.max(changeSeq ?? 0, wrote.seq);
              for (const r of wrote.rows)
                rows.push({
                  rowId: r.id,
                  version: r.version,
                  position: r.position,
                });
            }
            const result = { documentId, changeSeq, rows };
            if (dryRun) {
              await tx.checkDeferredConstraints?.();
              throw new DryRunDone({
                ...result,
                changeSeq: null,
                dryRun: true,
              });
            }
            return result;
          }),
        );
      } catch (error) {
        const cause = historyCause(error);
        if (cause instanceof DryRunDone) return cause.result;
        throw cause;
      }
    },
  });
}
