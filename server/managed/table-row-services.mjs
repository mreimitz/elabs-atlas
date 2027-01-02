import { createHash } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import {
  createAdministratorAuthority,
  loadAdministrationFacts,
  requireUuid,
} from "./facts.mjs";
import {
  draftAccess,
  effectiveDocumentAccess,
  evaluateAdministration,
} from "./policy.mjs";
import { CursorError, cursorContextFromActor } from "./cursors.mjs";
import { createPrincipalSearchLimit } from "./principal-search.mjs";
import {
  CHART_LIMITS,
  TABLE_REF_PATTERN,
} from "../../src/spec/chart-schema.mjs";
import { parseChart } from "../../src/spec/chart-source.mjs";
import {
  TABLE_COPY_CHANGED,
  copyRefusalMessage,
} from "./approval-copy-refusals.mjs";
import {
  cannotPublish,
  chartCell,
  copyAnswer,
  idsIn,
  readCopyRows,
} from "./chart-copy-rows.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";
import { lru } from "./lru.mjs";
import { TABLE_CHANGES_DAYS } from "./table-changes-prune.mjs";
import { todaySerial } from "../../src/spec/formula/values.mjs";
import { circleOf, circleRefusal, tableProblems } from "./table-graph.mjs";
import { createTableGraph, opener, tableRef } from "./table-links.mjs";
import { countRowsNaming, findLinkedFrom } from "./table-linked-from.mjs";
import {
  VERSIONS_MAX,
  columnsOfCopy,
  definitionColumns,
  drawn,
  drawnGroups,
  filterInPublic,
  headsUnchanged,
  isClosed,
  isRetyped,
  proposedInPublic,
  readOtherwise,
  refuseRetyped,
  retypedColumns,
  revisionOf,
  sameCells,
  withOwnHead,
  withPublicTypes,
  withoutHidden,
} from "./table-in-public.mjs";
import { asSent, repeatOnTypeChange, typeCheck } from "./table-type-check.mjs";
import {
  answersFor,
  movedSql,
  openedAsDraft,
  shownSql,
  showsAnswers,
  unseenSql,
} from "./table-answer-scope.mjs";
import { actorPart, authorsFor, withAnswers } from "./table-answer-author.mjs";
import {
  PERSON_ID,
  createTablePublishing,
  fixedCopyNotes,
  originsOf,
} from "./table-publishing.mjs";
import {
  dismissOffer,
  dismissedOffers,
  findFit,
  findOffers,
} from "./table-offers.mjs";
import {
  PAGE_DEFAULT,
  PAGE_MAX,
  ROWS_BY_ID_MAX,
  PLAIN_COLUMN_TYPES,
  ROWS_PER_CALL,
  STORED_COLUMN_TYPES,
  TABLE_LIMIT_DEFAULTS,
  TOO_LARGE_TO_SORT_WORDS,
  TableRowsError,
  addRows,
  answerIds,
  answerPage,
  answerStores,
  columnRanges,
  convertColumnCells,
  countErasure,
  countRows,
  createStore,
  deleteRows,
  eraseRows,
  findInRows,
  movePositions,
  readPage,
  resolveFilterMe,
  rowsById,
  runStatement,
  setRows,
  sumColumn,
  unmatchedNames,
} from "./table-rows.mjs";
import {
  draftsOf,
  fixedCopyOf,
  leftOutInPublic,
  waitingRequestOf,
  publicationAnswers,
  publishedAsOf,
  shownIn,
  storeBehind,
  waitingCopyOf,
} from "./table-published.mjs";
import { mayOwnDocuments } from "./owned-charts.mjs";
import { publishedTitle } from "./projections.mjs";
import { INFRASTRUCTURE, requireAuthoring } from "./source-selection.mjs";
import { dropSharedReads } from "./repositories/read-models.mjs";

/** DG-586: the most unmatched names `linkGaps` answers a column. */
const UNMATCHED_NAMES_MAX = 20;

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
 * `evaluateColumn`); and, DG-586, the links by their rows' names now, the
 * lookups and the rollups (table-links.mjs). A lookup, a rollup or a formula
 * reading a table this person may not read (`document.read` on its head,
 * decided here before any of its rows is read) answers
 * `hidden-source` in every cell and is named in `hiddenColumns`; its value
 * is never worked out. A link into such a table shows only the text someone
 * typed and is named in `closedLinks` (contract, "Lookups never widen"). A formula with
 * ALLROWS is worked out over the whole table once per read, up to
 * ALLROWS_ROWS_MAX rows; beyond, the database works it out when the formula
 * has a SQL form (to-sql.mjs), else its cells answer #CALC!. A sort, filter,
 * sum or group by a formula column runs in the database (`formulaSources`):
 * through its SQL form, or from values worked out in JavaScript up to
 * FORMULA_SORT_ROWS_MAX rows (refused beyond: `too-large-to-sort`, named in
 * `unsortableColumns`); never by a column named in `hiddenColumns`
 * (`hidden-source`).
 * Pages are keyset pages under an AEAD cursor bound to the table and its
 * head revision, the person and session, the policy epoch, the view, the
 * filter, the sort and the page size.
 */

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
 * DG-593: what one chart reads of its table: as many rows as a chart can
 * hold, and for all its reads together `timeMs`. They run in one transaction
 * with the shared policy lock, which a change of folders, rights or the Trash
 * waits for. Beyond either the read is refused (`too-large-to-draw`): a part
 * of the rows would be another chart.
 */
export const CHART_ROWS_LIMITS = Object.freeze({
  rows: CHART_LIMITS.rows,
  timeMs: 2000,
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
 * How many table stores stay known by their table and its version. A table's own store keeps its
 * id and goes only with its document's permanent purge; it changes its document only when the
 * table moves to Public or back (DG-588), which changes the version of the document it leaves.
 * Only a store found by a read is kept, never one this transaction made, and never a copy.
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

/** What a row store refusal inside a table's save answers: a StoreError the save's route words. */
function saveRefusal(error) {
  const cause = rowsCause(error);
  if (!(cause instanceof TableRowsError)) return error;
  // A retryable database error goes back to the save's transaction as it was.
  if (cause.code === "transaction-retry-required" && cause.cause)
    return cause.cause;
  if (["capacity-exceeded", "too-large-to-sort"].includes(cause.code))
    return new StoreError("capacity-exceeded", { cause });
  if (
    ["credential-revoked", "not-own-row", "own-hidden-answer"].includes(
      cause.code,
    )
  )
    return new StoreError("forbidden", { cause });
  if (
    ["invalid-input", "unknown-column", "table-unreadable"].includes(cause.code)
  )
    return new StoreError("invalid-input", { cause });
  // cell-changed, policy-changed, table-gone: the table moved under the save; read again.
  return new StoreError("conflict", { cause });
}

/** The table a text holds, or null when it is none. */
function tableOf(text) {
  if (typeof text !== "string") return null;
  const loaded = loadTable(text);
  return loaded?.kind === "table" ? (loaded.source ?? null) : null;
}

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
  // Test seams of a chart's read: runs before each page, `{ page }` from 0 in
  // each read (a write between two pages is provable), and its clock.
  const beforeChartPage = config.beforeChartPage ?? null;
  const chartClock = config.chartClock ?? Date.now;
  const log = typeof config.logger === "function" ? config.logger : () => {};
  // Test seam: whether the copy of a waiting request may still be published
  // (every answer, a failure and a slow one are provable).
  const copiesStillGo =
    config.copiesStillGo ??
    ((tx, asked) => publishing.copiesStillGo(tx, asked));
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

  /**
   * The table as `actor` reads it: `{ f, d, table, columns, revisionId,
   * publicationId }`. Someone with draft access reads the head. Anyone else
   * who may read the publication (DG-588) reads the published columns, and
   * only when its author answered how the table goes to Public: a
   * publication without answers shows its columns but no rows, as before.
   * DG-593: a draft whose rows are in Public is answered with the columns as
   * those rows are stored (`withPublicTypes`), and so is a publication that is
   * not the table's newest version (`withOwnHead`).
   */
  async function readable(tx, actor, state, documentId) {
    const resource = { kind: "document", id: documentId };
    const f = await c.load(tx, actor, state, "document.read", resource);
    const d = f.documents?.[documentId];
    if (!d || d.kind !== "table") throw notFound();
    const access = effectiveDocumentAccess({
      facts: f,
      actor,
      now: state.now,
      documentId,
    });
    if (draftAccess(access, d, actor.id) === null) {
      if (!d.publicationId) throw notFound();
      return publishedTable(tx, actor, state, documentId, d.publicationId);
    }
    c.decide(f, actor, state.now, "document.read", {
      ...resource,
      revisionId: d.headRevisionId,
    });
    const definition = await definitionOf(tx, d.headRevisionId, d.id);
    if (!definition) throw new TableRowsError("table-unreadable");
    return withPublicTypes(
      tx,
      {
        f,
        d,
        ...definition,
        revisionId: d.headRevisionId,
        publicationId: null,
        draft: openedAsDraft(tx, d),
      },
      (revisionId, id) => definitionOf(tx, revisionId, id),
    );
  }

  /** Whether `actor` is shown the private answers of the table `documentId`, when it holds any. */
  async function readsAnswers(tx, actor, state, documentId) {
    let opened;
    try {
      opened = await readable(tx, actor, state, documentId);
    } catch (error) {
      if (
        error instanceof StoreError &&
        (error.code === "not-found" || error.code === "forbidden")
      )
        return false;
      throw error;
    }
    const store = await storeOf(tx, opened.d);
    const answers = answersFor(tx, opened, store);
    if (!answers) return false;
    const { rows } = await tx.query(
      `SELECT ${movedSql("s")} AS moved FROM table_stores s WHERE s.id=$1::uuid`,
      [store.id],
    );
    return showsAnswers(tx, store.id, answers, rows[0]?.moved);
  }

  /** People's names as the values of a draft's own columns are drawn with (table-in-public.mjs). */
  const namesFor = (tx) => (ids) => peopleOf(tx, ids);

  /** What holds tables, as `readable` answers a table's draft; null for any other document. */
  async function holder(tx, actor, state, resource) {
    const f = await c.load(tx, actor, state, "document.read", resource);
    const d = f.documents?.[resource.id];
    if (!d || !mayOwnDocuments(d.kind)) return null;
    c.decide(f, actor, state.now, "document.read", {
      ...resource,
      revisionId: d.headRevisionId,
    });
    return { f, d, revisionId: d.headRevisionId, publicationId: null };
  }

  /** The published table `documentId`, decided as its publication `publicationId`. */
  async function publishedTable(tx, actor, state, documentId, publicationId) {
    const resource = { kind: "publication", id: publicationId };
    const f = await c.load(tx, actor, state, "publication.read", resource);
    const d = f.documents?.[documentId];
    const pub = f.publications?.[publicationId];
    if (
      d?.kind !== "table" ||
      d.publicationId !== publicationId ||
      pub?.documentId !== documentId
    )
      throw notFound();
    c.decide(f, actor, state.now, "publication.read", resource);
    if (!(await publicationAnswers(tx, pub.proposalId))) throw notFound();
    const definition = await definitionOf(
      tx,
      pub.revisionId,
      pub.revisionDocumentId,
    );
    if (!definition) throw new TableRowsError("table-unreadable");
    return withOwnHead(
      tx,
      {
        f,
        // The title it was published with: a newer one is the draft's.
        d: { ...d, title: publishedTitle(pub.displayMetadata) },
        ...definition,
        revisionId: pub.revisionId,
        publicationId,
      },
      (revisionId, id) => definitionOf(tx, revisionId, id),
    );
  }

  /**
   * The parsed definition of a revision, `{ table, columns }`, or null when it does
   * not load as a table. Read once per revision (`definitions`): only its text, by the
   * revision id the decided facts named.
   */
  async function definitionOf(tx, revisionId, documentId) {
    const known = definitions.get(revisionId);
    if (known !== undefined) return known;
    const { rows } = await tx.query(
      "SELECT source_bytes FROM revisions WHERE id=$1::uuid AND document_id=$2::uuid",
      [revisionId, documentId],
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
    definitions.set(revisionId, definition);
    return definition;
  }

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
   * What a graph needs of a table's rows (`nodeOf` in table-links.mjs). `d` is
   * the one `readable` chose the columns by, so its publication is theirs.
   * `opened` is `readable`'s answer where the table's form answers may be read
   * with it, null where they never are (table-answer-scope.mjs).
   */
  async function nodeRows(tx, d, live = false, opened = null) {
    const store = await storeOf(tx, d);
    const shown =
      d.publicationId && !live
        ? await shownIn(tx, {
            documentId: d.id,
            publicationId: d.publicationId,
            tenantId,
          })
        : null;
    return {
      storeId: store?.id ?? null,
      ...answering(tx, opened, store),
      publicationId: d.publicationId ?? null,
      ...(store?.kind === "copy"
        ? { linkStoreId: store.sourceId, copied: true, asOf: store.asOf }
        : {}),
      aliases: [
        ...(d.publishedAs ? [d.publishedAs] : []),
        ...(shown || live ? await draftsOf(tx, d.id) : []),
      ],
      shown,
      ...(d.publishedAs ? { leaves: await leftOutInPublic(tx, d.id) } : {}),
    };
  }

  /**
   * DG-590: what a graph is told of the form answers of a table (`nodeOf`):
   * their scope for `store`, and whether the table was opened as a draft at
   * all, without which no table read through it shows any either.
   */
  const answering = (tx, opened, store) =>
    opened?.draft
      ? { answers: answersFor(tx, opened, store), asDraft: true }
      : {};

  /**
   * How a graph opens another table: as `readable` opens any. A column names
   * the table it was made with (DG-588): from a published table that is its
   * place in Public where it has one, from a draft only when the person
   * cannot open the draft itself. `answers` (DG-590) is whether the table
   * asking was itself opened as a draft; nothing in Public ever asks so.
   */
  function opening(tx, actor, state) {
    const openWith = (answers) =>
      opener(
        (documentId) => readable(tx, actor, state, documentId),
        (_, d, opened) => nodeRows(tx, d, false, answers ? opened : null),
      );
    return async (documentId, { inPublic = false, answers = false } = {}) => {
      const open = openWith(answers && !inPublic);
      const own = inPublic ? null : await open(documentId);
      if (own) return own;
      const published = await publishedAsOf(tx, documentId);
      const found = published ? await open(published) : null;
      return found ?? (inPublic ? open(documentId) : null);
    };
  }

  /**
   * DG-586: the values of the table read that are not in its own cells
   * (table-links.mjs), for this transaction and person: `{ graph, node,
   * access }`. Every other table is opened as `readable` opens this one, so
   * its `document.read` is decided before any of its rows is read. `behind`
   * is what `readable` answered with the table, where there is one. `live`
   * reads it as its author works on it, never as a publication shows it;
   * with `held` (DG-593) what its fixed copy holds of other tables.
   * DG-590: form answers, its own and those of every table read through it,
   * only with `opened`, what `readable` answered, and `store`, the table's
   * (`storeOf`). What publishes, copies or draws a chart passes neither.
   */
  async function graphOf(
    tx,
    actor,
    state,
    { d, table, behind = null, opened = null, store = null },
    storeId,
    live = false,
    held = null,
  ) {
    const graph = createTableGraph({
      tx,
      today: formulaToday(state.now),
      limits,
      icuReady: () => icuReady(tx),
      open: opening(tx, actor, state),
      peopleNames: namesFor(tx),
    });
    const node = graph.top({
      ...(await nodeRows(tx, d, live === true)),
      ...(held ? { shown: held } : {}),
      documentId: d.id,
      table,
      behind,
      head: d.headRevisionId ?? null,
      storeId,
      title: d.title,
      ...answering(tx, opened, store),
    });
    return { graph, node, access: await graph.access(node) };
  }

  /** What a rows answer says of the worked-out columns: hidden ones, and links into a closed table. */
  const closedOf = ({ hidden, closedLinks, leftOut }, behind = null) => {
    const closed = closedLinks.filter(
      (key) => !isRetyped(behind, key) || isClosed(behind, key),
    );
    return {
      hiddenColumns: [...hidden],
      ...(closed.length ? { closedLinks: closed } : {}),
      ...(leftOut?.length ? { leftOut: [...leftOut] } : {}),
    };
  };
  /** `graph.described`, without the columns the draft has as no such link (DG-593). */
  const linkedOf = (graph, access, behind) =>
    Object.fromEntries(
      Object.entries(graph.described(access)).filter(
        ([key]) => !isRetyped(behind, key),
      ),
    );

  /** The columns a filter reads "@me" in: every column holding people. */
  const mineOf = (columns, graph, access) => [
    ...columns,
    ...graph
      .personKeys(access)
      .filter((key) => !columns.some((column) => column.key === key))
      .map((key) => ({ key, type: "person" })),
  ];

  /**
   * DG-586: the link cells of a write (`rows`: `[{ id?, cells }]`), made ready
   * by `graph.resolve`. Nothing is read when the rows name no link column.
   * Answers `{ rows, columns, shown, answer }`: `columns` what the row store
   * writes, `answer(ids)` the link cells as they stand after it, each with
   * the rows an unclear name could mean.
   */
  async function linkWrite(tx, w, rows) {
    const keys = w.table.columns
      .filter(
        ({ key, type }) =>
          type === "link" &&
          rows.some((row) => Object.hasOwn(row.cells ?? {}, key)),
      )
      .map(({ key }) => key);
    if (!keys.length)
      return { rows, columns: w.columns, shown: (list) => list, answer: null };
    const { graph, node, access } = await w.graph();
    const ids = rows.flatMap((row) => (row.id == null ? [] : [row.id]));
    const now = ids.length
      ? await rowsById(tx, {
          storeId: w.store,
          keys,
          rowIds: ids,
          answers: w.answers,
        })
      : new Map();
    const { rows: ready, ambiguous } = await graph.resolve(
      access,
      rows,
      (id, key) => now.get(String(id).toLowerCase())?.[key],
    );
    await w.exposed(
      ready,
      (id, key) => now.get(String(id).toLowerCase())?.[key],
    );
    return {
      rows: ready,
      columns: graph.writable(access),
      shown: (list) => graph.shownLinks(access, list),
      async answer(rowIds) {
        const links = [];
        for (const key of keys) {
          const cells = await graph.linkCells(node, key, ready);
          ready.forEach((row, at) => {
            if (!Object.hasOwn(row.cells, key)) return;
            const choices = ambiguous
              .filter((item) => item.at === at && item.key === key)
              .map(({ text, candidates }) => ({ text, rows: candidates }));
            links.push({
              rowId: rowIds[at],
              key,
              cell: cells[at],
              ...(choices.length ? { choices } : {}),
            });
          });
        }
        return links;
      },
    };
  }

  /** `table.rows.write` on the facts `readable` loaded: `{ ownOnly }`. */
  function decideWrite(f, actor, state, d, table, publicationId = null) {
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
        ...(publicationId ? { publicationId } : {}),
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

  /** Whether the person may change the table itself (`document.write` on its head), its columns included. */
  async function mayEdit(tx, actor, state, d) {
    const resource = { kind: "document", id: d.id };
    try {
      const f = await c.load(tx, actor, state, "document.write", resource);
      c.decide(f, actor, state.now, "document.write", {
        ...resource,
        revisionId: d.headRevisionId,
      });
      return true;
    } catch (error) {
      if (
        error instanceof StoreError &&
        (error.code === "not-found" || error.code === "forbidden")
      )
        return false;
      throw error;
    }
  }

  /**
   * The store whose rows the table `d` shows, `{ id, kind, documentId,
   * ownerId, asOf }`, or null while it has none: its own, else what
   * `storeBehind` finds. `ownerId` is the document that holds it.
   * Only a table's own store is kept, under the document's version: a move
   * to or from Public changes the version of the document it leaves.
   * `found` is its own store as `withPublicTypes` read it, null for none.
   */
  async function storeOf(tx, d, found = undefined) {
    const key = `${tenantId}:${d.id}:${d.version}`;
    const own = (id) => ({
      id,
      kind: "table",
      documentId: d.id,
      ownerId: d.id,
      asOf: null,
      sourceId: id,
    });
    const known = stores.get(key);
    if (known) return own(known);
    if (found?.tenant === tenantId) return own(found.id);
    const { rows } =
      found === null
        ? { rows: [] }
        : await tx.query(
            "SELECT id FROM table_stores WHERE document_id=$1::uuid AND tenant_id=$2::uuid",
            [d.id, tenantId],
          );
    if (rows.length) {
      // A draft's rows may move to its published document later on, which
      // changes that document's version and not the draft's.
      if (!d.publishedAs) stores.set(key, rows[0].id);
      return own(rows[0].id);
    }
    if (!d.publishedAs && !d.publicationId) return null;
    return storeBehind(tx, { documentId: d.id, tenantId });
  }

  /**
   * The rows this person may change in the table `read` (`readable`'s
   * answer): `{ ownOnly, store }`. A fixed copy takes no change. The rows of
   * a table that moved to Public are changed from its draft only as they are
   * changed in Public. `table` is the definition the rights are read from,
   * the one read unless a save brings a new one.
   */
  async function writable(tx, actor, state, read, table = read.table) {
    const { f, d, publicationId } = read;
    const right = decideWrite(f, actor, state, d, table, publicationId);
    const store = await storeOf(tx, d, read.ownStore);
    if (!store || store.documentId === d.id) {
      if (store?.kind === "copy") throw new StoreError("forbidden");
      return { ...right, store };
    }
    let open;
    try {
      open = await readable(tx, actor, state, store.documentId);
    } catch (error) {
      if (error instanceof StoreError && error.code === "not-found")
        throw new StoreError("forbidden");
      throw error;
    }
    return {
      ...decideWrite(
        open.f,
        actor,
        state,
        open.d,
        open.table,
        open.publicationId,
      ),
      store,
    };
  }

  /**
   * The cursor's binding. `revision` is the revision read, the table's head or its publication: the view's filters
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
  function viewOf(table, viewId, node) {
    if (viewId == null) return { filter: [], sort: null };
    const view = (table.views ?? []).find((v) => v.id === viewId);
    if (!view) throw new TableRowsError("invalid-input", { reason: "view" });
    const filter = (view.filters ?? []).map((item) => {
      const op = VIEW_OPS[item.op];
      if (!op) throw new TableRowsError("invalid-input", { reason: "view" });
      if (op === "empty") return { key: item.key, op };
      // A view's values are written as text; a check column's are "true" and
      // "false", also where a lookup or a formula answers a check (DG-586).
      const type = (node.sources.get(item.key) ?? node.byKey.get(item.key))
        ?.type;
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
   * store, guard, check, sent, via, graph }`, `graph()` the table's `graphOf`,
   * `check` what every write hands to the row store or calls itself once it
   * holds the store (`typeCheck`): also whether the rows are still those of
   * the document the right was decided for,
   * `sent(rows)` the sent rows as the columns are now (`asSent`), refused
   * when one names a column that is of another type in Public.
   * When a column changed its type meanwhile, or the table moved to Public,
   * all of it is done again, the decision and the question included.
   */
  function write(input, options, run) {
    return repeatOnTypeChange((people, texts) =>
      writeOnce(input, options, run, { people, texts }),
    );
  }

  async function writeOnce(
    input,
    { create = false, idempotency = null },
    run,
    changed,
  ) {
    const documentId = requireUuid(input.documentId);
    const dryRun = input.dryRun === true;
    try {
      return await c.store.transaction(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        const opened = await readable(tx, actor, state, documentId);
        const { d, table, columns } = opened;
        const right = await writable(tx, actor, state, opened);
        const { ownOnly } = right;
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
        let found = right.store;
        if (!found && create)
          found = {
            id: (
              await createStore(tx, {
                tenantId,
                documentId,
                publishedAs: d.publishedAs ?? null,
              })
            ).storeId,
            kind: "table",
            documentId,
          };
        if (beforeWrite) await beforeWrite(tx, { actor, documentId });
        const result = await run(tx, {
          actor,
          table,
          columns,
          ownOnly,
          store: found?.id ?? null,
          answers: answersFor(tx, opened, found),
          authors: (ids) => authorsFor(tx, { c, tenantId, actor, state }, ids),
          guard: guardOf(tx, actor),
          // A store made above is the table's own, as one found here is.
          check: typeCheck(tx, opened, right.store?.ownerId ?? d.id),
          sent: (rows) => {
            refuseRetyped(
              opened.behind,
              rows.flatMap((row) => Object.keys(row.cells ?? {})),
            );
            return asSent(tx, { tenantId, table, ...changed }, rows);
          },
          via: viaOf(actor),
          graph: () =>
            graphOf(
              tx,
              actor,
              state,
              { d, table, behind: opened.behind, opened, store: found },
              found?.id ?? null,
            ),
          // DG-588: the draft of a table that moved to Public writes there.
          exposed: async (rows, held) => {
            if (!d.publishedAs || found?.documentId !== d.publishedAs) return;
            await publishing.exposed(tx, actor, state, {
              d,
              storeId: found.id,
              rows,
              held,
              confirm: input.confirm,
              requestId: input.requestId,
            });
          },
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

  /**
   * DG-615 (milestones 3 and 4): one person's form answers. `administrators`
   * is the check every `/api/v1/admin/*` route makes (an Atlas
   * administrator, by group or grant, not suspended).
   */
  const administrators = createAdministratorAuthority({
    tenantId,
    groupEvidence: config.administratorEvidence,
  });
  const erasureState = () => (config.tableErasure === true ? "on" : "off");

  /**
   * The tables `actor` holds answers in and may open now, by store id:
   * `[{ storeId, documentId, title, answers, columns }]`. The same read
   * decision as the table's rows (`readable`); a table they may not open,
   * or whose definition does not load, is left out. Tables in the Trash
   * never. With `deleted` (an erase of them all) also those of deleted answers.
   */
  async function openAnswerStores(tx, actor, state, { deleted = false } = {}) {
    const open = [];
    for (const held of await answerStores(tx, {
      tenantId,
      subjectId: actor.id,
      deleted,
    })) {
      try {
        const read = await readable(tx, actor, state, held.documentId);
        open.push({
          ...held,
          // As `readable` names it: who reads only the publication gets its title.
          title: read.d.title,
          columns: read.ownColumns ?? read.columns,
          behind: read.behind ?? null,
        });
      } catch (error) {
        if (!closedTable(error)) throw error;
      }
    }
    return open;
  }

  /** DG-593: `rows` of those tables with the cells as each table's own columns draw them. */
  async function drawnAnswers(tx, open, rows) {
    const out = new Map();
    for (const { storeId, behind } of open) {
      if (!behind?.retyped.size) continue;
      const some = rows.filter((row) => row.storeId === storeId);
      const cells = await drawn(
        behind,
        null,
        some.map((row) => row.cells),
        namesFor(tx),
      );
      some.forEach((row, i) => out.set(row, { ...row, cells: cells[i] }));
    }
    return rows.map((row) => out.get(row) ?? row);
  }

  /**
   * The named answers `[{ tableId, rowId }]` as erase batches, each table
   * decided first: a table `actor` may not open (or without a store) refuses
   * the whole call `not-own-answer`, the answer a foreign row gets, so the
   * refusal says nothing of the table.
   */
  async function namedAnswerPlan(tx, actor, state, named) {
    const byTable = new Map();
    for (const { tableId, rowId } of named) {
      if (!byTable.has(tableId)) byTable.set(tableId, new Set());
      byTable.get(tableId).add(rowId);
    }
    const plan = [];
    for (const [tableId, rowIds] of byTable) {
      let held;
      try {
        held = await readable(tx, actor, state, tableId);
      } catch (error) {
        if (closedTable(error)) throw new TableRowsError("not-own-answer");
        throw error;
      }
      const found = await storeOf(tx, held.d);
      if (!found) throw new TableRowsError("not-own-answer");
      plan.push({
        storeId: found.id,
        rows: [...rowIds].map((id) => ({ id })),
      });
    }
    return plan;
  }

  /**
   * The answers of `subjectId` in `held` (answerStores' list) as erase
   * batches, at most `ANSWER_LIMITS.perRequest` of them, a dry run too (one
   * request never loads or counts more). `remaining` is what the erase leaves
   * for the next request; `total` and `tables` count every held answer
   * (`erasable`).
   */
  async function heldAnswerPlan(tx, held, subjectId) {
    const { answers: total, tables } = erasable(held);
    if (total === 0) return { plan: [], remaining: 0, total, tables };
    const limit = Math.min(total, ANSWER_LIMITS.perRequest);
    const ids = await answerIds(tx, {
      storeIds: held.map((store) => store.storeId),
      subjectId,
      limit,
    });
    const byStore = new Map();
    for (const { storeId, rowId } of ids) {
      if (!byStore.has(storeId)) byStore.set(storeId, []);
      byStore.get(storeId).push({ id: rowId });
    }
    return {
      plan: [...byStore].map(([storeId, rows]) => ({ storeId, rows })),
      remaining: Math.max(0, total - ids.length),
      total,
      tables,
    };
  }

  /**
   * A dry run's answer. For a whole held set (`all`), `answers` and `tables`
   * count every answer, while changes, links, threads and pictures cover the
   * first `ANSWER_LIMITS.perRequest` answers; `remaining` says how many were
   * left out of those (0 for a named list).
   */
  function dryRunAnswer(done, held) {
    if (!held) return { dryRun: true, counts: done.counts, remaining: 0 };
    return {
      dryRun: true,
      counts: { ...done.counts, answers: held.total, tables: held.tables },
      remaining: held.remaining,
    };
  }

  /**
   * Counts, and unless `dryRun` erases, the answers of `plan` (`[{ storeId,
   * rows }]`): the stores in id order (two erases never wait on each other
   * in a circle), at most ROWS_PER_CALL rows a statement, each statement
   * refusing the whole call `not-own-answer` when one named row is not
   * `subjectId`'s form answer (`answersOf`). `trashed` reaches tables in the
   * Trash (the administrator's erase only). Answers `{ counts, erased }`.
   */
  async function eraseAnswerBatches(
    tx,
    { plan, subjectId, guard, dryRun, trashed = false },
  ) {
    const counts = {
      answers: 0,
      tables: 0,
      changes: 0,
      links: 0,
      threads: 0,
      pictures: 0,
    };
    let erased = 0;
    const ordered = plan
      .filter((batch) => batch.rows.length > 0)
      .sort((a, b) =>
        a.storeId < b.storeId ? -1 : a.storeId > b.storeId ? 1 : 0,
      );
    for (const { storeId, rows } of ordered) {
      counts.tables++;
      for (let at = 0; at < rows.length; at += ROWS_PER_CALL) {
        const options = {
          storeId,
          guard,
          rows: rows.slice(at, at + ROWS_PER_CALL),
          answersOf: subjectId,
          trashed,
        };
        const counted = await countErasure(tx, options);
        counts.answers += counted.rows;
        counts.changes += counted.changes;
        counts.links += counted.links;
        counts.threads += counted.threads;
        counts.pictures += counted.pictures;
        if (!dryRun)
          erased += (
            await eraseRows(tx, {
              ...options,
              enabled: config.tableErasure === true,
            })
          ).erased;
      }
    }
    return { counts, erased };
  }

  /**
   * The one transaction of an answer erase (own or administrator): the
   * person checked first (`enter`), then `run(tx, actor, state)`; a dry run
   * rolls back.
   */
  async function answerWrite(input, run) {
    try {
      return await c.store.transaction(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        const result = await run(tx, actor, state);
        if (input.dryRun === true) throw new DryRunDone(result);
        return result;
      }, WRITE_OPTIONS);
    } catch (error) {
      const cause = rowsCause(error);
      if (cause instanceof DryRunDone) return cause.result;
      throw cause;
    }
  }

  /**
   * The administration decision of `action` on the person, decided as every
   * administration action is (`evaluateAdministration` over
   * `loadAdministrationFacts`): `admin.user.read` for the count,
   * `admin.user.answers.erase` for the erase. Anyone but an administrator,
   * an unknown person and another workspace's person: `not-found`.
   */
  async function answersSubject(tx, actor, state, subjectId, action) {
    const facts = await loadAdministrationFacts(tx, {
      tenantId,
      actor,
      now: state.now,
      action,
      authority: administrators,
      readBudget: state.readBudget,
      subjectId,
    });
    const decision = evaluateAdministration({
      actor,
      action,
      facts,
      operation: { subjectId },
      now: state.now,
    });
    if (decision.allowed) return subjectId;
    if (decision.code === "authentication-required")
      throw new StoreError("authentication-required");
    if (["gate-closed", "forbidden", "not-found"].includes(decision.code))
      throw notFound();
    throw new StoreError("unavailable");
  }

  /**
   * DG-585 (lead call 2026-12-20): a choice rename's rows, inside the caller's
   * transaction (the content services' save, after its new head is written):
   * for each rename `{ key, from, to }` in order, every row whose cell holds
   * `from` exactly gets `to`, a new row version and a change entry in the
   * saver's name (`setRows`, guarded like every row write). The columns are
   * the saved text's (`yaml`), so `to` is a valid option. Rights: the row
   * write decision, as a row change; with own rows only, a rename reaching
   * any row is forbidden (as a table restore). The store is locked first so
   * no row write interleaves between the read and the rewrite. Above
   * `rowsPerRestore` rows in all: capacity-exceeded. The renames of one
   * column are worked out per row from the word it holds before the save,
   * before anything is written: renames chained on one column (A to B, then
   * B to C) write the final word (C) at once, and a swap in one save (A to X,
   * B to A, X to B) leaves the A rows on B and the B rows on A, never all on
   * one word. DG-590: a private form answer is renamed like any row, also where
   * the saver does not see it: its word would be no option any more. Such a
   * row is not in the counts. Answers the rows rewritten per rename, `[{ key,
   * from, to, rows }]`, a row counted at the first rename that moves its word. Every refusal is
   * a StoreError, so the save's route answers it in its own words.
   */
  async function renameChoiceCells(
    tx,
    { actor: given, documentId, yaml, renames },
  ) {
    try {
      const state = await c.authenticate(tx, given);
      const actor = state.actor ?? given;
      const opened = await readable(tx, actor, state, documentId);
      const loaded = loadTable(String(yaml ?? ""));
      if (loaded?.kind !== "table" || !loaded.source)
        throw new StoreError("invalid-input");
      const table = loaded.source;
      const columns = table.columns.filter((column) =>
        PLAIN_COLUMN_TYPES.includes(column.type),
      );
      const { ownOnly, store: found } = await writable(
        tx,
        actor,
        state,
        opened,
        table,
      );
      const answer = renames.map(({ key, from, to }) => ({
        key,
        from,
        to,
        rows: 0,
      }));
      if (!found) return answer;
      // The store's row for the length of this transaction (as a restore).
      await tx.query(
        "SELECT change_seq FROM table_stores WHERE id=$1::uuid FOR NO KEY UPDATE",
        [found.id],
      );
      const guard = guardOf(tx, actor);
      const via = viaOf(actor);
      const answers = answersFor(tx, opened, found);
      let total = 0;
      // One column at a time, in the order its first rename comes. Each column's rows are read
      // once, on the words they hold before any of its renames is written, so a row an earlier
      // rename moved is never picked up again by a later one (a swap would merge two options).
      const keys = [...new Set(renames.map(({ key }) => key))];
      for (const key of keys) {
        const steps = [...renames.entries()].filter(
          ([, rename]) => rename.key === key,
        );
        // The word a row ends on, from the word it holds now: every rename of the column, in
        // order (Doing, then Busy: the final word at once, never a passing one the saved text
        // no longer lists); and the rename that first moves it, for the answer's count.
        const fate = (word) => {
          let first = -1;
          for (const [index, { from, to }] of steps)
            if (word === from) {
              if (first < 0) first = index;
              word = to;
            }
          return { word, first };
        };
        const words = [...new Set(steps.map(([, { from }]) => from))];
        const { rows } = await tx.query(
          `SELECT r.id, r.version, r.cells->>$2::text AS word, ${shownSql(tx, found.id, answers)} AS shown FROM table_rows r WHERE r.store_id=$1::uuid AND jsonb_typeof(r.cells->$2::text) = 'string' AND r.cells->>$2::text = ANY($3::text[]) ORDER BY r.id`,
          [found.id, key, words],
        );
        const moved = [];
        for (const row of rows) {
          const { word, first } = fate(row.word);
          if (first < 0 || word === row.word) continue;
          if (row.shown) answer[first].rows += 1;
          moved.push({
            id: row.id,
            version: Number(row.version),
            cells: { [key]: word },
          });
        }
        total += moved.length;
        if (total > limits.rowsPerRestore)
          throw new StoreError("capacity-exceeded");
        if (moved.length && ownOnly) throw new StoreError("forbidden");
        for (let at = 0; at < moved.length; at += ROWS_PER_CALL)
          await setRows(tx, {
            storeId: found.id,
            guard,
            columns,
            rows: moved.slice(at, at + ROWS_PER_CALL),
            via,
            limits,
            structural: true,
          });
      }
      return answer;
    } catch (error) {
      throw saveRefusal(error);
    }
  }

  /**
   * DG-593: the earlier revisions of a table, as SQL after FROM: its own but
   * the one just written, and those of the draft it was published from (its
   * rows moved with it). `NAMING`: those that name one of `keys` anywhere.
   */
  const NAMING = `EXISTS (SELECT 1 FROM unnest($2::text[]) k WHERE position(convert_to(k,'UTF8') IN r.source_bytes)>0)`;
  const EARLIER = `revisions r JOIN documents d ON d.id=r.document_id
     WHERE (d.id=$1::uuid OR d.published_as=$1::uuid)
       AND r.id IS DISTINCT FROM (SELECT h.head_revision_id FROM documents h WHERE h.id=$1::uuid)`;

  /**
   * DG-593: the columns `keys`, which the version before this one lacks, as
   * the table last had them: `Map<key, column>`, without the keys it never
   * had. Only a restore finds any (a removed key never comes back in a save).
   * `writtenBy` is the document whose versions count first.
   *
   * It looks at the newest `VERSIONS_MAX`. When more are left and a key is not
   * found while rows still have a value under it, nobody can say what those
   * values are: the text is refused and nothing changes, so none is lost. A
   * key that is new has no values, whatever the table's age.
   */
  async function removedColumns(tx, documentId, { columns, keys, writtenBy }) {
    const { rows } = await tx.query(
      `SELECT r.id FROM ${EARLIER} ORDER BY (d.id=$2::uuid) DESC, r.created_at DESC, r.id DESC LIMIT ${VERSIONS_MAX + 1}`,
      [documentId, writtenBy],
    );
    const ids = rows.slice(0, VERSIONS_MAX).map(({ id }) => id);
    const found = new Map();
    const open = () => keys.filter((key) => !found.has(key));
    for (let at = 0; at < ids.length && open().length; at += 50) {
      const some = ids.slice(at, at + 50);
      const { rows: read } = await tx.query(
        `SELECT r.id, r.source_bytes AS bytes FROM revisions r WHERE r.id=ANY($1::uuid[]) AND ${NAMING}`,
        [some, open()],
      );
      const texts = new Map(read.map(({ id, bytes }) => [id, bytes]));
      for (const id of some) {
        const bytes = texts.get(id);
        const table = bytes ? tableOf(UTF8.decode(bytes)) : null;
        for (const column of table?.columns ?? [])
          if (keys.includes(column.key) && !found.has(column.key))
            found.set(column.key, column);
      }
    }
    if (rows.length <= VERSIONS_MAX || !open().length) return found;
    const { rows: filled } = await tx.query(
      "SELECT k FROM unnest($2::text[]) k WHERE EXISTS (SELECT 1 FROM table_rows r JOIN table_stores st ON st.id=r.store_id WHERE st.kind='table' AND (st.document_id=$1::uuid OR st.document_id=(SELECT d.published_as FROM documents d WHERE d.id=$1::uuid)) AND r.cells ? k)",
      [documentId, open()],
    );
    if (filled.length)
      throw tableProblems(
        filled.map(({ k }) => {
          const index = columns.findIndex(({ key }) => key === k);
          return {
            code: "column-too-old",
            path: `columns[${index}].key`,
            message: `The table had the column ${columns[index].label} too many versions ago to tell what its values are. Add a new column instead.`,
          };
        }),
      );
    return found;
  }

  /**
   * DG-593: whether column `key` can have been a Person column before: a
   * cheap question that may say yes too often, so that a first change to
   * Person does not read the change log of every row.
   */
  async function wasPerson(tx, documentId, key) {
    const { rows } = await tx.query(
      `SELECT EXISTS (SELECT 1 FROM ${EARLIER} AND ${NAMING} AND position(convert_to('person','UTF8') IN r.source_bytes)>0) AS yes`,
      [documentId, [key]],
    );
    return rows[0]?.yes === true;
  }

  /**
   * DG-593: whether column `key` can have been a link before, in this table or
   * in one it was copied from: some earlier version has it as one. The words of
   * a column that never was are typed, and the change log is not read for it.
   * A version that does not read as a table, or more versions than are looked
   * at, can hide one: then the log decides.
   */
  async function wasLink(tx, documentId, key) {
    const { rows } = await tx.query(
      `WITH RECURSIVE o(id) AS (SELECT $1::uuid UNION SELECT x.id FROM o CROSS JOIN LATERAL (SELECT c.source_document_id AS id FROM copy_origins c WHERE c.document_id=o.id UNION ALL SELECT d.id FROM documents d WHERE d.published_as=o.id UNION ALL SELECT d.published_as FROM documents d WHERE d.id=o.id AND d.published_as IS NOT NULL) x)
       SELECT r.id FROM revisions r JOIN o ON o.id=r.document_id
        WHERE r.id IS DISTINCT FROM (SELECT h.head_revision_id FROM documents h WHERE h.id=$1::uuid)
          AND ${NAMING} AND position(convert_to('link','UTF8') IN r.source_bytes)>0
        ORDER BY r.created_at DESC, r.id DESC LIMIT ${VERSIONS_MAX + 1}`,
      [documentId, [key]],
    );
    if (rows.length > VERSIONS_MAX) return true;
    for (let at = 0; at < rows.length; at += 50) {
      const { rows: read } = await tx.query(
        "SELECT r.source_bytes AS bytes FROM revisions r WHERE r.id=ANY($1::uuid[])",
        [rows.slice(at, at + 50).map(({ id }) => id)],
      );
      for (const { bytes } of read) {
        const table = tableOf(UTF8.decode(bytes));
        if (
          !table ||
          table.columns.some((one) => one.key === key && one.type === "link")
        )
          return true;
      }
    }
    return false;
  }

  /**
   * DG-593: whether everyone who reads the link column `key` of `documentId`
   * read the text it was made from. Only then may a word of that text that
   * names no row stand in the column as text again (`open` of
   * `convertColumnCells`).
   *
   * Whoever edits a table reads its newest version; anyone else reads what is
   * published (in a team folder that may be the columns alone, without rows),
   * and nothing of a column that is another type by now. So the last text
   * before the link, one version or several in a row, has to be published
   * before the link was made, and with the type it had at its end. A table that
   * never was published is read only by those who read its newest version.
   * Someone given access since counts as having read the text.
   *
   * Unlike `wasLink`, whatever cannot be told is no: a version that does not
   * read as a table or lacks the column, more versions than are looked at, a
   * column that held no cells of its own (a formula), a table whose rows came
   * with its publication (`writtenBy`), a draft of a table in Public, and one
   * whose rows a fixed copy shows elsewhere.
   */
  async function wasOpen(tx, documentId, key) {
    const { rows: alone } = await tx.query(
      `SELECT d.id FROM documents d WHERE d.id=$1::uuid AND d.published_as IS NULL
          AND NOT EXISTS (SELECT 1 FROM table_stores st JOIN table_stores cp ON cp.source_store_id=st.id WHERE st.document_id=d.id)`,
      [documentId],
    );
    if (!alone.length) return false;
    const { rows: versions } = await tx.query(
      `SELECT v.id FROM revisions v
        WHERE v.document_id=$1::uuid AND v.id IS DISTINCT FROM (SELECT h.head_revision_id FROM documents h WHERE h.id=$1::uuid)
        ORDER BY v.created_at DESC, v.id DESC LIMIT ${VERSIONS_MAX}`,
      [documentId],
    );
    let link = null; // the version that made the column a link
    let last = null; // the type of the text before it
    let published = null; // the version its readers had then
    for (let at = 0; at < versions.length; at += 50) {
      const some = versions.slice(at, at + 50).map(({ id }) => id);
      const { rows: read } = await tx.query(
        "SELECT r.id, r.source_bytes AS bytes FROM revisions r WHERE r.id=ANY($1::uuid[])",
        [some],
      );
      const texts = new Map(read.map(({ id, bytes }) => [id, bytes]));
      for (const id of some) {
        const type = definitionColumns(texts.get(id)).find(
          (one) => one.key === key,
        )?.type;
        if (type === "link" && last === null) {
          link = id;
          continue;
        }
        if (!link || !PLAIN_COLUMN_TYPES.includes(type)) return false;
        if (last === null) {
          last = type;
          const { rows } = await tx.query(
            `SELECT EXISTS (SELECT 1 FROM publications p WHERE p.document_id=$1::uuid) AS ever,
                    (SELECT p.revision_id FROM publications p WHERE p.document_id=$1::uuid AND p.created_at < (SELECT v.created_at FROM revisions v WHERE v.id=$2::uuid) ORDER BY p.number DESC LIMIT 1) AS id`,
            [documentId, link],
          );
          if (rows[0]?.ever === false) return true;
          published = rows[0]?.id ?? null;
          if (!published) return false;
        }
        if (id === published) return type === last;
      }
    }
    return false;
  }

  /**
   * DG-593: `graph.namesOf(node)` as people may read it. A table named by a
   * formula over a Person column has the people's ids for names: each is the
   * person's name instead, and nothing for somebody unknown, for an answer of
   * a form that hides names, and for a name made from an id.
   *
   * A table is named by a plain column of its definition, never by a Person
   * column (`NAME_TYPES` in table-links.mjs). One that is a Person column only
   * in the version its cells follow is read by the people's names already
   * (`asSeen` there), and so is a formula over it: nothing is left to do here.
   */
  async function rowNames(tx, graph, node) {
    const names = await graph.namesOf(node);
    if (!names?.ids?.length) return names;
    const origin = (await originsOf(graph, node, [node.nameKey])).get(
      node.nameKey,
    );
    if (origin === "none") return names;
    if (origin !== "person")
      return { ids: names.ids, texts: names.texts.map(() => "") };
    const people = names.texts.map((text) => PERSON_ID.test(text));
    const known = await peopleOf(
      tx,
      names.texts.map((text) => text.toLowerCase()),
    );
    const { rows } = await tx.query(
      "SELECT r.id FROM table_rows r WHERE r.store_id=$1::uuid AND r.via_form IS NOT NULL AND r.created_by=r.via_form AND r.id=ANY($2::uuid[])",
      [node.storeId, names.ids],
    );
    const hidden = new Set(rows.map((row) => row.id));
    return {
      ids: names.ids,
      texts: names.texts.map((text, i) =>
        !people[i]
          ? text
          : hidden.has(names.ids[i])
            ? ""
            : (known[text.toLowerCase()] ?? ""),
      ),
      people,
    };
  }

  /**
   * DG-586: what a table's new version means for its links and rows, in the
   * transaction that writes it (a save, a restore, an approval), after the
   * version is written: `before` the text it replaces (null for a new table),
   * `yaml` its own.
   *
   * A column that newly points to a table this person cannot open is refused
   * (`invalid-content` at the column; missing and closed are alike). The cells
   * of a column that became a link, stopped being one or points to another
   * table now are rewritten (`convertColumnCells`): the names stay, as links
   * where they name one row and as text where not. Someone who may change
   * only their own rows may not change a column that holds any.
   *
   * DG-593: the same for a column that stops being a Person column, whatever
   * it becomes (the people's names, never their ids), and for one that becomes
   * a Person column (the people its last change took away). A column a restore
   * brings back is measured against the type it had when it was removed: its
   * cells stayed. Answers `{ namesWritten }`, whether a person's name became
   * text, or nothing when no cell was looked at.
   *
   * `approval`: the text comes from an approved request, in the approval's
   * transaction. The approval is the decision: the approver needs no right of
   * their own on the rows, and anyone's rows are rewritten, in the approver's
   * name. It refuses nothing a save would for what the approver cannot open:
   * the names of a column that now points there stay as text. A table without
   * rows of its own has nothing to follow. `writtenBy`: the draft by whose
   * definition the cells were written, when its rows moved here just now.
   * `writtenAs`: the columns the cells were written by, in place of `before`.
   * `publishes`: the text is published in this same transaction, perhaps with
   * a new fixed copy; that step asks `keepsCopy` itself, once it is there.
   */
  async function applyDefinition(
    tx,
    {
      actor: given,
      documentId,
      before = null,
      writtenAs = null,
      yaml,
      approval = false,
      writtenBy = documentId,
      publishes = false,
    },
  ) {
    const next = tableOf(yaml);
    if (!next) return;
    const last = writtenAs ? { columns: writtenAs } : tableOf(before);
    const was = new Map(last?.columns.map((column) => [column.key, column]));
    const isLink = (column) => column?.type === "link";
    const isPerson = (column) => column?.type === "person";
    const back = last
      ? next.columns.map((c) => c.key).filter((key) => !was.has(key))
      : [];
    // Whether a fixed copy the table may show is asked about: it never changes,
    // and nothing below converts a cell of it.
    const asksCopy =
      !publishes &&
      last !== null &&
      next.columns.some((column) => {
        const old = was.get(column.key);
        return !old || old.type !== column.type || !sameCells(old, column);
      });
    // What the cells of each column were written as. An approval or a restore
    // of a table whose rows are elsewhere leaves them, so it asks nothing.
    const asks =
      back.length > 0 &&
      (!approval || (await ownStore(tx, documentId)) !== null);
    const held = new Map([
      ...was,
      ...(asks
        ? await removedColumns(tx, documentId, {
            columns: next.columns,
            keys: back,
            writtenBy,
          })
        : []),
    ]);
    const points = (column) =>
      ["link", "rollup"].includes(column?.type) ? tableRef(column) : null;
    const pointed = [...next.columns.entries()].filter(
      ([, column]) =>
        points(column) && points(column) !== points(was.get(column.key)),
    );
    const turned = next.columns
      .filter((column) => {
        const old = held.get(column.key);
        return (
          old &&
          (isPerson(old) !== isPerson(column) ||
            ((isLink(old) || isLink(column)) &&
              !(
                isLink(old) &&
                isLink(column) &&
                points(old) === points(column)
              )))
        );
      })
      // A link of the table to itself may be named by a Person column of this same save.
      .sort(
        (a, b) =>
          Number(isPerson(held.get(b.key))) - Number(isPerson(held.get(a.key))),
      );
    const listed = [...next.columns.entries()].filter(([, column]) => {
      const old = was.get(column.key);
      return (
        column.type === "choice" &&
        column.list !== undefined &&
        (old?.list !== column.list ||
          JSON.stringify(old.options) !== JSON.stringify(column.options))
      );
    });
    // A write prepared from the version before must not land beside this one.
    const retyped = [...was.values()].some((old) => {
      const column = next.columns.find(({ key }) => key === old.key);
      return (
        column?.type !== old.type ||
        (isLink(old) && points(old) !== points(column))
      );
    });
    if (
      !pointed.length &&
      !turned.length &&
      !listed.length &&
      !retyped &&
      !asksCopy
    )
      return;
    try {
      // The table's own store, or that of the Public table its rows moved to,
      // until this transaction commits, also when no cell changes: a row write
      // either came first, and is rewritten below, or reads the new types
      // (`typeCheck`).
      const { rows: stores } =
        turned.length || retyped
          ? await tx.query(
              "SELECT st.id, st.document_id FROM table_stores st WHERE st.kind='table' AND (st.document_id=$1::uuid OR st.document_id=(SELECT d.published_as FROM documents d WHERE d.id=$1::uuid)) ORDER BY st.id FOR NO KEY UPDATE OF st",
              [documentId],
            )
          : { rows: [] };
      // DG-593: a draft whose rows are in Public, where the column may be a
      // Person or a link: then text may not become a number here either.
      const inPublic =
        stores.length > 0 &&
        stores.every(({ document_id }) => document_id !== documentId);
      const plain =
        approval || !inPublic
          ? []
          : next.columns.filter((column) => {
              const old = was.get(column.key);
              return (
                old && old.type !== column.type && !turned.includes(column)
              );
            });
      const copied = asksCopy && (await keepsCopy(tx, documentId, next));
      if (
        approval
          ? !turned.length
          : !pointed.length && !turned.length && !listed.length && !plain.length
      )
        return;
      const state = await c.authenticate(tx, given);
      const actor = state.actor ?? given;
      const opened = approval
        ? null
        : await readable(tx, actor, state, documentId);
      const { f, d } = opened ?? {};
      if (!approval && listed.length && d.visibility === "shared") {
        const lists = (await workbookOf(tx, f, d))?.lists ?? {};
        const wrong = listed.filter(
          ([, { list, options }]) =>
            JSON.stringify(lists[list]?.options) !== JSON.stringify(options),
        );
        if (wrong.length)
          throw tableProblems(
            wrong.map(([index, { label, list }]) => ({
              code: "shared-choices",
              path: `columns[${index}].options`,
              message: lists[list]
                ? `The choices of ${label} are shared by the tables of the workbook. Change them there.`
                : `The choices of ${label} name the list ${list}, which this table's workbook does not have.`,
            })),
          );
      }
      const graph = createTableGraph({
        tx,
        today: formulaToday(state.now),
        limits,
        icuReady: () => icuReady(tx),
        open: opening(tx, actor, state),
        peopleNames: namesFor(tx),
      });
      const closed = [];
      for (const [index, column] of approval ? [] : pointed)
        if (!(await graph.nodeAt(points(column))))
          closed.push({
            code: "table-not-found",
            path: `columns[${index}].table`,
            message: `The column ${column.label} points to a table you cannot open.`,
          });
      if (closed.length) throw tableProblems(closed);
      if ((!turned.length && !plain.length) || copied) return;
      const { ownOnly, store } = approval
        ? { ownOnly: false, store: await ownStore(tx, documentId) }
        : turned.length
          ? await writable(tx, actor, state, opened, next)
          : { store: await storeOf(tx, d) };
      if (!store) return;
      // DG-588: Public still reads these cells with the published columns.
      // DG-593: a column that takes the type it has there is as its cells are.
      // One Public does not have now never passes: nothing would convert its
      // cells, and nobody in Public can say what they are.
      // Also while that document is in the Trash: it can come back.
      const home = store.ownerId ?? store.documentId;
      if (home !== documentId) {
        const there = await retypedInPublic(tx, home, next);
        const shownAs = (column) => there.columns.get(column.key);
        const apart = [
          // Nothing but the type it has there: the cells are written by it.
          ...turned.filter(
            (column) =>
              shownAs(column)?.type !== column.type ||
              there.retyped.has(column.key),
          ),
          ...plain.filter((column) => {
            // One Public removed counts with the type it last had there.
            const last = there.retyped.get(column.key);
            const shown =
              shownAs(column) ?? (last?.unknown ? null : last?.shown);
            return isPerson(shown) || isLink(shown);
          }),
        ];
        if (!apart.length) return;
        throw tableProblems(
          apart.map((column) => ({
            code: "column-in-public",
            path: `columns[${next.columns.indexOf(column)}].type`,
            message:
              store.documentId === documentId
                ? `The rows belong to the table in Public, which is in the Trash. Add a new column instead of changing the type of ${column.label}.`
                : !there.columns.has(column.key)
                  ? `The rows belong to the table in Public, which does not have the column ${column.label}. Add a new column instead of changing its type.`
                  : `The column ${column.label} is shown in Public. Add a new column instead of changing its type.`,
          })),
        );
      }
      if (!turned.length) return;
      const guard = guardOf(tx, actor);
      let namesWritten = false;
      for (const column of turned) {
        const old = held.get(column.key);
        const from = isLink(old) ? await graph.nodeAt(tableRef(old)) : null;
        const to = isLink(column) ? await graph.nodeAt(tableRef(column)) : null;
        const { rows, names } = await convertColumnCells(tx, {
          storeId: store.id,
          guard,
          key: column.key,
          from: isPerson(old)
            ? { people: true }
            : isLink(old)
              ? {
                  closed: !from,
                  names: from ? await rowNames(tx, graph, from) : null,
                  open:
                    writtenBy === documentId &&
                    (await wasOpen(tx, documentId, column.key)),
                }
              : null,
          to: isPerson(column)
            ? {
                people: true,
                back: await wasPerson(tx, documentId, column.key),
              }
            : isLink(column)
              ? {
                  // Only an approval gets here without the table (`closed`).
                  ...(to ? { storeId: to.linkStoreId } : {}),
                  many: column.many === true,
                  names: to ? await rowNames(tx, graph, to) : null,
                  traced:
                    !isLink(old) && (await wasLink(tx, documentId, column.key)),
                }
              : null,
          via: viaOf(actor),
          limits,
        });
        if (rows && ownOnly) throw new StoreError("forbidden");
        if (names) namesWritten = true;
      }
      return { namesWritten };
    } catch (error) {
      throw saveRefusal(error);
    }
  }

  /**
   * DG-593: whether the table `documentId` shows a fixed copy, whose cells stay
   * as they were taken. So `table`, a new definition of it, is refused when it
   * reads one of its Person or link columns as another type, or another column
   * as one of these. The copy's own text counts, never the version before: a
   * column removed in one version and added in the next has its old cells.
   * `names`: see `readOtherwise`. `sent`: the copy came with the request that
   * is being approved, so only a new request can bring another.
   */
  async function keepsCopy(
    tx,
    documentId,
    table,
    { names, sent = false } = {},
  ) {
    if (await ownStore(tx, documentId)) return false;
    const shown = await storeBehind(tx, { documentId, tenantId });
    if (shown?.kind !== "copy") return false;
    const columns = await columnsOfCopy(
      tx,
      shown.id,
      (revisionId, id) => definitionOf(tx, revisionId, id),
      { exact: sent },
    );
    // Neither text of the copy can be read, so nobody can say what its cells are.
    if (!columns.length) throw new TableRowsError("table-unreadable");
    const apart = await readOtherwise(tx, columns, table, names);
    const linked = ({ key, type }) =>
      type === "link" &&
      columns.find((column) => column.key === key).type === "link";
    if (apart.length)
      throw tableProblems(
        apart.map((column) => ({
          code: "column-in-fixed-copy",
          path: sent ? null : `columns[${table.columns.indexOf(column)}].type`,
          message: sent
            ? `The column ${column.label} changed type after the fixed copy was taken. The table has to be sent again.`
            : `${table.title} shows a fixed copy of its rows, which never changes. It was taken when the column ${column.label} ${linked(column) ? "linked to another table" : "had another type"}. Add a new column with another name and key instead; it is empty in the copy.`,
        })),
      );
    return true;
  }

  /** What the document in Public `documentId` has now: `{ columns: Map<key, column>, retyped }`, for `table`. */
  async function retypedInPublic(tx, documentId, table) {
    const { rows } = await tx.query(
      "SELECT head_revision_id AS id FROM documents WHERE id=$1::uuid",
      [documentId],
    );
    const there = rows[0]?.id
      ? await definitionOf(tx, rows[0].id, documentId)
      : null;
    const columns = there?.table.columns ?? [];
    return {
      columns: new Map(columns.map((column) => [column.key, column])),
      retyped: rows[0]?.id
        ? await retypedColumns(tx, table, {
            documentId,
            revisionId: rows[0].id,
            columns,
          })
        : new Map(),
    };
  }

  /** The rows that are `documentId`'s own, as `storeOf` names a store, or null. */
  async function ownStore(tx, documentId) {
    const { rows } = await tx.query(
      "SELECT id FROM table_stores WHERE document_id=$1::uuid AND kind='table' AND tenant_id=$2::uuid",
      [documentId, tenantId],
    );
    return rows.length ? { id: rows[0].id, documentId } : null;
  }

  /** The definition of the workbook table `d` belongs to (`{ title, lists?, about? }`), or null. */
  async function workbookOf(tx, f, d) {
    const parent = f.documents?.[d.parentDocumentId ?? ""];
    if (parent?.kind !== "workbook") return null;
    const { rows } = await tx.query(
      "SELECT source_bytes FROM revisions WHERE id=$1::uuid AND document_id=$2::uuid",
      [parent.headRevisionId, parent.id],
    );
    if (!rows.length) return null;
    const loaded = loadTable(UTF8.decode(rows[0].source_bytes));
    return loaded?.kind === "workbook" ? (loaded.source ?? null) : null;
  }

  /**
   * DG-587: the first rows of a table made in this same transaction: the
   * example rows of a template (`rows`: `[{ column: value }]`, a link by its
   * row's name, "@me" the person who creates). The same path and rights as
   * any added row.
   */
  async function seedRows(tx, { actor: given, documentId, rows }) {
    if (!rows?.length) return 0;
    try {
      const state = await c.authenticate(tx, given);
      const actor = state.actor ?? given;
      const opened = await readable(tx, actor, state, documentId);
      const { d, table, columns } = opened;
      const store =
        (await writable(tx, actor, state, opened)).store?.id ??
        (await createStore(tx, { tenantId, documentId })).storeId;
      const people = new Set(
        columns.filter(({ type }) => type === "person").map(({ key }) => key),
      );
      const links = await linkWrite(
        tx,
        {
          table,
          columns,
          store,
          graph: () => graphOf(tx, actor, state, { d, table }, store),
          // Made in this transaction, so nothing of it is in Public yet.
          exposed: async () => {},
        },
        rows.map((cells) => ({
          cells: Object.fromEntries(
            Object.entries(cells).map(([key, value]) => [
              key,
              people.has(key) && value === "@me" ? actor.id : value,
            ]),
          ),
        })),
      );
      const added = await addRows(tx, {
        storeId: store,
        guard: guardOf(tx, actor),
        columns: links.columns,
        rows: links.rows,
        via: viaOf(actor),
        limits,
      });
      return added.rows.length;
    } catch (error) {
      throw saveRefusal(error);
    }
  }

  /**
   * DG-587: one table of a workbook or document as its map shows it: `{ id,
   * title, about?, rows, columns, links }`. `links` are its connections, each
   * with the names that are no row yet (`unmatched`); a table this person may
   * not open has no title (`closed`). The caller decided nothing;
   * `document.read` on the table is decided here.
   */
  async function overview(tx, { actor, state, documentId }) {
    const opened = await readable(tx, actor, state, documentId);
    const { d, table: stored, own: table = stored, behind } = opened;
    const store = await storeOf(tx, d);
    const answers = answersFor(tx, opened, store);
    const { graph } = await graphOf(
      tx,
      actor,
      state,
      { d, table: stored, behind, opened, store },
      store?.id ?? null,
    );
    // DG-590: the store counts its private answers among its rows; whoever
    // does not see them is not told how many there are. Nobody else pays for
    // that count, and it costs as much as there are answers (`unseenSql`).
    const { rows: counted } = store
      ? await tx.query(
          `SELECT st.row_count - ${unseenSql(tx, store.id, answers, "st")} AS row_count FROM table_stores st WHERE st.id=$1::uuid`,
          [store.id],
        )
      : { rows: [] };
    const linked = table.columns.filter(({ type }) => type === "link");
    const left = store
      ? await unmatchedNames(tx, {
          storeId: store.id,
          keys: linked
            .map(({ key }) => key)
            .filter((key) => !isRetyped(behind, key)),
          max: 1,
          answers,
        })
      : {};
    const links = [];
    for (const column of linked) {
      const target = await graph.nodeAt(tableRef(column));
      links.push({
        key: column.key,
        table: target
          ? { id: target.documentId, title: target.title }
          : { closed: true },
        unmatched: target ? (left[column.key]?.count ?? 0) : 0,
      });
    }
    return {
      id: documentId,
      title: d.title,
      ...(table.about ? { about: table.about } : {}),
      rows: Number(counted[0]?.row_count ?? 0),
      columns: table.columns.map(({ key, label, type, list }) => ({
        key,
        label: label ?? key,
        type,
        ...(list === undefined ? {} : { list }),
      })),
      links,
    };
  }

  /**
   * DG-587: the first `limit` rows of one table as a template takes them, in
   * table order: `[cells]`, as `list` answers them with no view. `decide`
   * gets what `readable` answered (the read is decided) and refuses before a
   * row is read, in the caller's transaction. Every value is worked out here,
   * never in SQL: a formula's failed SQL would end that transaction.
   */
  async function examples(tx, { actor, state, documentId, limit, decide }) {
    const opened = await readable(tx, actor, state, documentId);
    await decide(opened);
    const { d, table, columns } = opened;
    const store = await storeOf(tx, d);
    if (!store) return [];
    const { graph, node, access } = await graphOf(
      tx,
      actor,
      state,
      { d, table, behind: opened.behind },
      store.id,
    );
    const page = await readPage(tx, {
      storeId: store.id,
      columns,
      filter: [],
      sort: null,
      after: null,
      limit,
      formulas: await graph.sources(node, [], { noSql: true }),
      ids: null,
    });
    return drawn(
      opened.behind,
      node,
      await graph.answered(
        access,
        await withoutHidden(tx, opened.behind, store.id, page.rows),
        { noSql: true },
      ),
      namesFor(tx),
    );
  }

  /**
   * The chart version asked for, decided by the rights on it alone: `{ d,
   * text }`. An earlier version as the history reads it (`history.read` and
   * `requireAuthoring`), a publication as its readers do; any other document,
   * and a publication of another chart, is `not-found`.
   */
  async function chartVersion(
    tx,
    actor,
    state,
    { documentId, revisionId = null, publicationId = null },
  ) {
    const [action, resource] = publicationId
      ? ["publication.read", { kind: "publication", id: publicationId }]
      : ["history.read", { kind: "document", id: documentId, revisionId }];
    const f = await c.load(tx, actor, state, action, resource);
    const d = f.documents?.[documentId];
    const publication = publicationId
      ? f.publications?.[publicationId]
      : { documentId, revisionId, revisionDocumentId: documentId };
    if (d?.kind !== "chart" || publication?.documentId !== documentId)
      throw notFound();
    c.decide(f, actor, state.now, action, resource);
    // `history.read` alone lets a reader of Public name the published revision.
    if (!publicationId) requireAuthoring(f, actor, state.now, documentId);
    const text = await chartTextOf(
      tx,
      publication.revisionId,
      publication.revisionDocumentId,
    );
    if (text === null) throw notFound();
    return { d, text };
  }

  /** The stored text of one version of a document, or null. */
  async function chartTextOf(tx, revisionId, documentId) {
    const { rows } = await tx.query(
      "SELECT source_bytes FROM revisions WHERE id=$1::uuid AND document_id=$2::uuid",
      [revisionId, documentId],
    );
    return rows.length ? UTF8.decode(rows[0].source_bytes) : null;
  }

  /**
   * What a chart answers whose table is closed to this person, gone or in the
   * Trash, the same for all three: the version in Public where this person may
   * read it and it holds its own rows or the fixed copy of them, else that
   * there is none.
   */
  async function chartWithoutTable(tx, actor, state, d) {
    const quiet = async (fn) => {
      try {
        return await fn();
      } catch (error) {
        if (
          error instanceof StoreError &&
          ["not-found", "forbidden"].includes(error.code)
        )
          return null;
        throw error;
      }
    };
    const publicationOf = async (documentId) => {
      const resource = { kind: "document", id: documentId };
      const f = await c.load(tx, actor, state, "document.read", resource);
      return f.documents?.[documentId]?.publicationId ?? null;
    };
    const documentId = d.publicationId ? d.id : (d.publishedAs ?? null);
    const publicationId =
      d.publicationId ??
      (documentId && (await quiet(() => publicationOf(documentId))));
    const shown =
      publicationId &&
      (await quiet(() =>
        chartVersion(tx, actor, state, { documentId, publicationId }),
      ));
    if (!shown) return UNAVAILABLE;
    const reads = tableReadBy(shown.text);
    return reads === null || (await publishedCopy(tx, publicationId, reads))
      ? { status: "published", documentId, publicationId }
      : UNAVAILABLE;
  }

  /** The fixed copy a publication holds of what its chart reads, or null. */
  const publishedCopy = async (tx, publicationId, { tableId, view }) =>
    tableId
      ? fixedCopyOf(tx, {
          publicationId,
          sourceDocumentId: tableId,
          view,
          tenantId,
        })
      : null;

  /**
   * The rows of the fixed copy `find()` answers, `{ copy, rows }`, or null when
   * there is none, within the bounds of a live read. A copy can hold more rows
   * than a chart draws (`PUBLISH_LIMITS.rowsPerSource`): those are refused as
   * the live ones are.
   *
   * `mayGo(copy)`, for a request alone, is asked within the same time before
   * any row is read. Only a yes in time opens them: after a no, a failure or no
   * answer in time it is `{ copy, rows: null }`, and nothing more is asked of
   * the database, whose transaction a failure may have ended.
   */
  async function copyRowsIn(tx, find, mayGo = null) {
    const { rows: max, timeMs } = CHART_ROWS_LIMITS;
    const end = chartClock() + timeMs;
    let unsure = null;
    let read;
    try {
      read = await tx.bounded(timeMs, async () => {
        const copy = await find();
        if (copy && mayGo) {
          unsure = copy;
          if (!(await mayGo(copy)) || chartClock() >= end) return null;
          unsure = null;
        }
        const rows =
          copy &&
          (await readCopyRows(tx, {
            storeId: copy.storeId,
            tenantId,
            max: max + 1,
          }));
        return rows ? { copy, rows } : null;
      });
    } catch (error) {
      if (!unsure) throw error;
      // The person is told that the table changed: only this line says that the
      // question failed. Ids and a code, never the error's words: they can hold
      // a value of the table.
      log({
        event: "chart-rows-recheck-failed",
        storeId: unsure.storeId,
        code: typeof error?.code === "string" ? error.code : "unexpected",
        name: error instanceof Error ? error.name : "unknown",
      });
    }
    if (unsure) return { copy: unsure, rows: null };
    if (!read.finished) throw tooLargeToDraw("time");
    if (read.value && read.value.rows.length > max)
      throw tooLargeToDraw("rows", max);
    return read.value;
  }

  const answerOfCopy = (tx, { copy, rows }, { keys }) =>
    copyAnswer({ copy, rows, keys, peopleOf: (ids) => peopleOf(tx, ids) });

  /**
   * Who reads the request `proposalId`: "reviewer" while it waits, "author"
   * also once it was sent back, decided as its charts are (`chartsOf` in
   * review-services.mjs) and before anything is looked up. Every other person,
   * state and id is the same `not-found`.
   */
  async function requestReader(tx, actor, state, proposalId) {
    const resource = { kind: "proposal", id: proposalId };
    const f = await c.load(tx, actor, state, "proposal.read", resource);
    const may = (operation) => {
      try {
        c.decide(f, actor, state.now, "proposal.read", resource, operation);
        return true;
      } catch (error) {
        if (!(error instanceof StoreError) || INFRASTRUCTURE.has(error.code))
          throw error;
        return false;
      }
    };
    const p = f.proposals?.[proposalId];
    if (p?.status === "submitted" && may({ reviewer: true })) return "reviewer";
    if (
      p?.authorId === actor.id &&
      ["submitted", "changes-requested"].includes(p.status) &&
      may()
    )
      return "author";
    throw notFound();
  }

  /** Whether this person may open a table now: not closed to them, gone or in the Trash. */
  async function opensTable(tx, actor, state, documentId) {
    try {
      return Boolean(await readable(tx, actor, state, documentId));
    } catch (error) {
      if (!closedTable(error)) throw error;
      return false;
    }
  }

  /**
   * DG-593: the rows that go out with the chart `documentId` in the request
   * `proposalId`: the fixed copy it took, never the table as it is now. The
   * text is the version of the chart the copy was taken for. Its reviewer gets
   * them also when the table is closed to them, and what the approval would
   * refuse; its author only while they may open the table, else the day alone.
   *
   * Whoever would get rows gets them only while the copy may still be published
   * (`copiesStillGo`): a column can have become internal, or a table gone to the
   * Trash, since the request was sent. Else it is the day and one sentence, the
   * same for every reason. The reason stays here. An author without the table
   * is answered before that is asked, so the day alone tells them nothing of it.
   */
  async function requestRowsIn(
    tx,
    { actor, state, documentId, proposalId, publishChecks },
  ) {
    const reader = await requestReader(tx, actor, state, proposalId);
    const { rows: taken } = await tx.query(
      `SELECT s.source_document_id, s.source_view
         FROM table_stores s JOIN documents d ON d.id=s.shown_in
        WHERE s.proposal_id=$1::uuid AND s.shown_in=$2::uuid AND s.tenant_id=$3::uuid
          AND s.source_document_id IS NOT NULL AND d.kind='chart' LIMIT 2`,
      [proposalId, documentId, tenantId],
    );
    if (taken.length !== 1) return UNAVAILABLE;
    const [{ source_document_id: tableId, source_view: view }] = taken;
    const opens = await opensTable(tx, actor, state, tableId);
    const waiting = () =>
      waitingCopyOf(tx, {
        proposalId,
        chartId: documentId,
        sourceDocumentId: tableId,
        view,
        tenantId,
      });
    if (reader === "author" && !opens) {
      const copy = await waiting();
      return copy ? { ...UNAVAILABLE, asOf: copy.asOf } : UNAVAILABLE;
    }
    const found = await copyRowsIn(tx, waiting, async ({ storeId }) => {
      const codes = await copiesStillGo(tx, { storeIds: [storeId] });
      // Only null is a yes: not a code unknown here, and not a missing answer.
      return codes.get(storeId) === null;
    });
    if (!found) return UNAVAILABLE;
    const { copy } = found;
    if (!found.rows)
      return {
        ...UNAVAILABLE,
        asOf: copy.asOf,
        cannotPublish: [copyRefusalMessage(TABLE_COPY_CHANGED)],
      };
    const text = await chartTextOf(tx, copy.chartRevisionId, documentId);
    const reads = text === null ? null : tableReadBy(text);
    if (reads?.tableId !== tableId || reads.view !== view) return UNAVAILABLE;
    const answer = await answerOfCopy(tx, found, reads);
    // The sentences are made from the title, which only who may open the table reads.
    const named = opens ? copy.table : { ...copy.table, title: "the table" };
    return {
      ...answer,
      notes: fixedCopyNotes(named, copy.notes).map(({ message }) => message),
      newerRows: await publishing.newerRows(tx, { storeId: copy.storeId }),
      ...(reader === "reviewer"
        ? {
            cannotPublish: cannotPublish(publishChecks, text, {
              ...found,
              people: answer.people,
            }),
          }
        : {}),
    };
  }

  /**
   * DG-593: the rows of the chart the request `proposalId` itself submits
   * (`requestChartRows`). Who reads it is decided before the submitted document
   * or its kind is looked at. That document's id stays here: no answer, no
   * refusal and no detail of one names it. A request that submits something
   * else, or a chart that holds its own rows, is one refusal that says neither.
   */
  async function requestChartRowsIn(
    tx,
    { actor, state, proposalId, publishChecks },
  ) {
    await requestReader(tx, actor, state, proposalId);
    const resource = { kind: "proposal", id: proposalId };
    const f = await c.load(tx, actor, state, "proposal.read", resource);
    const { submittedDocumentId: documentId, submittedRevisionId } =
      f.proposals[proposalId];
    const text =
      f.documents[documentId]?.kind === "chart"
        ? await chartTextOf(tx, submittedRevisionId, documentId)
        : null;
    if (text === null || tableReadBy(text) === null)
      throw new TableRowsError("invalid-input", { reason: "no-table-chart" });
    return requestRowsIn(tx, {
      actor,
      state,
      documentId,
      proposalId,
      publishChecks,
    });
  }

  /**
   * DG-593: the rows of the table a chart reads, for one person, in the
   * caller's transaction (`chartRows`). A publication is answered from the
   * fixed copy it holds and from nothing else: its table is not opened, for
   * nobody, and without a copy there are no rows. Of a saved version the table
   * is the one its stored text names, never one the request does, read as `list`
   * reads it: every page through `readPage`, every value as the graph answers
   * it. Nothing is answered of a column the chart does not use.
   *
   * READ COMMITTED lets a row change between two statements. The answer counts
   * as one state when the table's `change_seq` and `row_count` are the same
   * before the first and after the last read of its rows (the formulas' own
   * reads included), and no table read has another definition by then; else all
   * is read once more, then `transaction-retry-required`. Both numbers are
   * needed: an erased row, and a deleted one that leaves a published copy, lower
   * `row_count` alone. A row of another table, read through a link, may still
   * be newer than the rest.
   */
  async function chartRowsIn(
    tx,
    { actor, state, documentId, revisionId = null, publicationId = null },
  ) {
    const { d, text } = await chartVersion(tx, actor, state, {
      documentId,
      revisionId,
      publicationId,
    });
    const reads = tableReadBy(text);
    if (reads === null)
      throw new TableRowsError("invalid-input", { reason: "no-table" });
    if (publicationId) {
      const found = await copyRowsIn(tx, () =>
        publishedCopy(tx, publicationId, reads),
      );
      return found ? answerOfCopy(tx, found, reads) : UNAVAILABLE;
    }
    const end = chartClock() + CHART_ROWS_LIMITS.timeMs;
    for (let again = false; ; again = true) {
      let opened = null;
      if (reads.tableId)
        try {
          opened = await readable(tx, actor, state, reads.tableId);
        } catch (error) {
          if (!closedTable(error)) throw error;
        }
      if (!opened) return chartWithoutTable(tx, actor, state, d);
      const answer = await withFallback((noSql) =>
        chartTableRows(tx, { actor, state, opened, reads, end, noSql }),
      );
      if (answer) return answer;
      if (again) throw new StoreError("transaction-retry-required");
      // The facts of the first pass would name the old definition again.
      dropSharedReads(tx);
    }
  }

  /** One read of `chartRowsIn`, or null when the table changed during it. */
  async function chartTableRows(
    tx,
    { actor, state, opened, reads, end, noSql },
  ) {
    const { table, columns, behind } = opened;
    const found = await storeOf(tx, opened.d);
    const { graph, node, access } = await graphOf(
      tx,
      actor,
      state,
      { d: opened.d, table, behind },
      found?.id ?? null,
    );
    // A view that is gone is the chart's to say; no row fits it.
    const named = table.views?.find((view) => view.id === reads.view);
    const gone = reads.view !== null && !named;
    const { filter: asked, sort } = viewOf(table, named?.id, node);
    const filter = filterInPublic(
      resolveFilterMe(asked, mineOf(columns, graph, access), actor.id),
      behind,
      node,
    );
    graph.refuseHidden(access, [sort?.key, ...asked.map((f) => f?.key)]);
    // The columns as this person's own definition has them.
    const used = (opened.own ?? table).columns.filter(({ key }) =>
      reads.keys.has(key),
    );
    const keys = new Set(used.map(({ key }) => key));
    const ofUsed = (list = []) => list.filter((key) => keys.has(key));
    const origins = await originsOf(graph, node, [...keys]);
    // `drawn` takes out a formula that reads a person's id of a column that is
    // read otherwise in Public. Its cells are missing, not empty.
    const unshown = new Set(
      ofUsed(access.keys).filter(
        (key) =>
          !isRetyped(behind, key) &&
          filterInPublic([{ key, op: "empty" }], behind, node) === null,
      ),
    );
    for (const key of keys)
      if (
        unshown.has(key) ||
        (behind?.retyped.get(key)?.shown.type === "link" &&
          origins.get(key) !== "none")
      )
        origins.set(key, "derived");
    const closed = closedOf(access, behind);
    const left = (key) => node.sources.get(key)?.left === true;
    const linked = linkedOf(graph, access, behind);
    const answer = {
      status: "rows",
      table: {
        columns: used.map(({ key, label, type }) => ({
          key,
          label: label ?? key,
          type,
        })),
        views: named ? [{ id: named.id, name: named.name ?? named.id }] : [],
      },
      rows: [],
      people: {},
      linkedColumns: Object.fromEntries(
        ofUsed(Object.keys(linked)).map((key) => [
          key,
          { type: linked[key].type },
        ]),
      ),
      personOrigins: Object.fromEntries(origins),
      hiddenColumns: ofUsed(closed.hiddenColumns),
      closedLinks: ofUsed(closed.closedLinks),
      leftOut: ofUsed(closed.leftOut).filter(left),
      leavesForReaders: ofUsed(closed.leftOut).filter((key) => !left(key)),
      rowsVersion: 0,
    };
    if (!found || filter === null || gone) return answer;

    const inTime = () => {
      const remaining = Math.floor(end - chartClock());
      if (remaining < 1) throw tooLargeToDraw("time");
      return remaining;
    };
    const stateOf = async () => {
      const { rows } = await tx.query(
        "SELECT change_seq, row_count FROM table_stores WHERE id=$1::uuid",
        [found.id],
      );
      if (!rows.length) throw new TableRowsError("table-gone");
      return {
        changeSeq: Number(rows[0].change_seq),
        rowCount: Number(rows[0].row_count),
      };
    };
    const read = await tx.bounded(inTime(), async () => {
      const before = await stateOf();
      const changed = async () => {
        const now = await stateOf();
        return (
          now.changeSeq !== before.changeSeq || now.rowCount !== before.rowCount
        );
      };
      const formulas = await graph.sources(
        node,
        [sort?.key, ...filter.map((f) => f?.key)],
        { noSql },
      );
      const rows = [];
      let after = null;
      do {
        await tx.query("SELECT set_config('statement_timeout', $1, true)", [
          `${inTime()}ms`,
        ]);
        if (beforeChartPage)
          await beforeChartPage(tx, { page: rows.length / PAGE_MAX });
        const page = await readPage(tx, {
          storeId: found.id,
          columns,
          filter,
          sort,
          after,
          limit: PAGE_MAX,
          formulas,
          ids: null,
        });
        rows.push(...page.rows);
        after = page.next;
        if (after && rows.length >= CHART_ROWS_LIMITS.rows)
          throw tooLargeToDraw("rows", CHART_ROWS_LIMITS.rows);
      } while (after);
      // Already changed: no need to work the formulas out first.
      if (await changed()) return null;
      const answered = await graph.answered(
        { ...access, keys: ofUsed(access.keys) },
        await withoutHidden(tx, behind, found.id, rows),
        { noSql },
      );
      if (await changed()) return null;
      const cells = await drawn(behind, node, answered, namesFor(tx));
      inTime();
      if (!(await headsUnchanged(tx, graph.tablesRead()))) return null;
      return { cells, rowsVersion: before.changeSeq };
    });
    if (!read.finished) throw tooLargeToDraw("time");
    if (!read.value) return null;
    const people = new Set();
    const rows = read.value.cells.map((cells) => ({
      cells: Object.fromEntries(
        [...keys].flatMap((key) => {
          const origin = origins.get(key);
          const cell = unshown.has(key)
            ? { error: "derived" }
            : chartCell(cells[key], origin);
          if (cell === undefined) return [];
          if (origin === "person")
            for (const id of idsIn(cell)) people.add(id.toLowerCase());
          return [[key, cell]];
        }),
      ),
    }));
    return {
      ...answer,
      rows,
      people: await peopleOf(tx, [...people]),
      rowsVersion: read.value.rowsVersion,
    };
  }

  /**
   * DG-586: a save's refused circle (table-graph.mjs) in words that name the
   * tables this person can open, and no other. Any other error as it is.
   */
  async function nameCircle(tx, given, error) {
    const circle = circleOf(error);
    if (!circle) return error;
    const state = await c.authenticate(tx, given);
    const open = opener(
      (id) => readable(tx, state.actor ?? given, state, id),
      async () => null,
    );
    const titles = new Map();
    for (const { documentId } of circle.path)
      if (documentId !== circle.documentId && !titles.has(documentId))
        titles.set(documentId, (await open(documentId))?.title ?? null);
    return circleRefusal(circle, ({ documentId, label }) => {
      const title = titles.get(documentId);
      return title ? `${label} in ${title}` : "a table you cannot open";
    });
  }

  // DG-588: a table on its way to Public, for the review services.
  const publishing = createTablePublishing({
    c,
    tenantId,
    limits,
    definitionOf,
    storeOf,
    applyDefinition,
    keepsCopy,
    readsAnswers,
    readAs: (tx, read) =>
      withPublicTypes(tx, read, (revisionId, id) =>
        definitionOf(tx, revisionId, id),
      ),
    liveGraph: (tx, actor, state, given, storeId, held = null) =>
      graphOf(tx, actor, state, given, storeId, true, held),
  });

  return Object.freeze({
    applyDefinition,
    publishing,
    nameCircle,
    // DG-587: what a workbook asks of its tables, in its own transaction.
    seedRows,
    overview,
    examples,
    /** DG-585: a choice rename's rows in the caller's transaction (`renameChoiceCells`). */
    renameChoiceCells,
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
     * an address. DG-585 (gap G1): `ids` (1 to ROWS_BY_ID_MAX row ids)
     * reads those rows only, in table order, under the same read; never with
     * `view`, `filter`, `sort`, `after` or `limit` (`invalid-input`, reason
     * `ids`). An id the person may not see (a private answer) or the table
     * does not hold is left out without saying so, as a page leaves it out.
     * It answers no `unsortableColumns` and `nextCursor` null. DG-586:
     * `definition` (only with `ids`), a table's text not saved yet: the rows'
     * linked and formula cells are worked out as that text says, each other
     * table decided for this person as ever (MCP `define`'s dry run).
     */
    async list(input) {
      const documentId = requireUuid(input.documentId);
      const ids = input.ids ?? null;
      const proposed =
        input.definition == null ? null : tableOf(input.definition);
      if (input.definition != null && (!proposed || ids === null))
        throw new TableRowsError("invalid-input", { reason: "definition" });
      if (
        ids !== null &&
        (!Array.isArray(ids) ||
          ids.length < 1 ||
          ids.length > ROWS_BY_ID_MAX ||
          input.view != null ||
          input.filter != null ||
          input.sort != null ||
          input.after != null ||
          input.limit != null)
      )
        throw new TableRowsError("invalid-input", { reason: "ids" });
      const limit = ids ? ids.length : (input.limit ?? PAGE_DEFAULT);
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
          const opened = await readable(tx, actor, state, documentId);
          const { d, table, columns } = opened;
          const binding = cursorBinding(
            actor,
            documentId,
            request,
            revisionOf(opened),
            String(tx.policyEpoch),
          );
          const after =
            input.after == null
              ? null
              : codec.decode(input.after, binding).position;
          const found = await storeOf(tx, d);
          const { table: shown, behind } = proposed
            ? await proposedInPublic(tx, opened.behind ?? null, proposed)
            : { table, behind: opened.behind };
          const { graph, node, access } = await graphOf(
            tx,
            actor,
            state,
            { d, table: shown, behind, opened, store: found },
            found?.id ?? null,
          );
          const view = viewOf(table, request.view, node);
          const asked = [...view.filter, ...(request.filter ?? [])];
          const sort = request.sort ?? view.sort;
          const mine = mineOf(columns, graph, access);
          // DG-585: "@me" is the caller; with no person, no rows.
          const filter = filterInPublic(
            resolveFilterMe(asked, mine, actor.id),
            behind,
            node,
          );
          graph.refuseHidden(access, [sort?.key, ...asked.map((f) => f?.key)]);
          const linked = linkedOf(graph, access, behind);
          const waiting =
            after === null && ids === null
              ? await waitingRequestOf(tx, { documentId, actorId: actor.id })
              : null;
          const answer = {
            documentId,
            changeSeq: 0,
            marked: 0,
            ...closedOf(access, behind),
            // The first page only: a later page, and a read by id, pays for
            // no count.
            ...(after === null && ids === null
              ? {
                  unsortableColumns: await graph.unsortable(access),
                  ...(Object.keys(linked).length
                    ? { linkedColumns: linked }
                    : {}),
                  // DG-588: when the fixed copy a publication shows was taken.
                  ...(found?.asOf ? { copiedAt: found.asOf } : {}),
                  ...(waiting ? { waitingRequest: waiting } : {}),
                }
              : {}),
            rows: [],
            nextCursor: null,
            people: {},
          };
          if (!found || filter === null) {
            if (after !== null) throw new CursorError();
            return answer;
          }
          const formulas = await graph.sources(
            node,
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
            ids,
            answers: answersFor(tx, opened, found),
          });
          const cells = await drawn(
            behind,
            node,
            await graph.answered(
              access,
              await withoutHidden(tx, behind, found.id, page.rows),
              { noSql },
            ),
            namesFor(tx),
          );
          const rows = await withAnswers(
            tx,
            { c, tenantId, actor, state },
            page.rows.map((row, i) => ({ ...row, cells: cells[i] })),
          );
          // DG-585: the names of the people this page's person cells name,
          // from the cells answered only (a column the caller does not
          // receive names no one here).
          const personKeys = graph
            .personKeys(access)
            .filter((key) => !isRetyped(behind, key));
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
              rows.flatMap((row) =>
                personKeys.flatMap((key) => row.cells[key]),
              ),
            ),
          };
        });
      return withFallback(attempt);
    },

    /** DG-593: the same answer in the caller's transaction, `{ actor, state, … }` as it checked them. */
    chartRowsIn,
    /**
     * DG-593: the rows one version of a chart is drawn from, where it reads
     * them from a table: `{ documentId, revisionId | publicationId |
     * proposalId }`, one of the three; with `proposalId` also `publishChecks`
     * (`blockingChartChecks`), what an approval would refuse. Answers
     * - `{ status: "rows", table: { columns, views }, rows: [{ cells }],
     *   people, linkedColumns, personOrigins, hiddenColumns, closedLinks,
     *   leftOut, leavesForReaders, rowsVersion }`, what `resolveChart`
     *   (chart-table-rows.mjs) takes, of the chart's own columns alone. From
     *   the fixed copy of a publication or a request without `rowsVersion` and
     *   with `asOf`, the day its values are from; of a request also `notes`
     *   and `newerRows`, and for its reviewer `cannotPublish`
     *   (`requestRowsIn`);
     * - `{ status: "published", documentId, publicationId }` when this person
     *   may not open the table and the chart's version in Public holds its
     *   own rows or a fixed copy of them;
     * - `{ status: "unavailable" }` when there is no such version, in the same
     *   way for a table that does not exist, and when a publication or a
     *   request has no copy. With `asOf` alone for the author of a request who
     *   may not open the table; with `asOf` and one sentence in
     *   `cannotPublish` for who would read the rows of a request, when a table
     *   behind it changed or that could not be said in time.
     */
    async chartRows(input) {
      const documentId = requireUuid(input.documentId);
      const [name, ...others] = [
        "revisionId",
        "publicationId",
        "proposalId",
      ].filter((key) => input[key] != null);
      if (!name || others.length)
        throw new TableRowsError("invalid-input", { reason: "version" });
      const asked = { documentId, [name]: requireUuid(input[name]) };
      return read(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        return asked.proposalId
          ? requestRowsIn(tx, {
              actor,
              state,
              ...asked,
              publishChecks: input.publishChecks,
            })
          : chartRowsIn(tx, { actor, state, ...asked });
      });
    },

    /**
     * DG-593: the rows of the chart a request itself submits, asked by the
     * request alone: `{ proposalId, publishChecks }`. Answers as `chartRows`
     * does for a request, never `published`, so never with the id of a
     * document. A request that submits no chart reading a table is
     * `invalid-input`.
     */
    async requestChartRows(input) {
      const proposalId = requireUuid(input.proposalId);
      return read(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        return requestChartRowsIn(tx, {
          actor,
          state,
          proposalId,
          publishChecks: input.publishChecks,
        });
      });
    },

    /**
     * DG-583: the formula columns of `{ documentId }` reading a table this
     * person may not open, as `list` names them (`hiddenColumns`), under the
     * same rights (`not-found` for a table this person may not read). Reads
     * no row and works out no formula: only the table's definition and a
     * `document.read` decision on each table a link or lookup points to.
     * Answers `{ documentId, hiddenColumns, closedLinks?, linkedColumns? }`
     * (DG-586), as `list` does.
     */
    async hiddenColumns(input) {
      const documentId = requireUuid(input.documentId);
      return read(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        const { d, table, behind } = await readable(
          tx,
          actor,
          state,
          documentId,
        );
        const { graph, access } = await graphOf(
          tx,
          actor,
          state,
          { d, table, behind },
          null,
        );
        const linked = linkedOf(graph, access, behind);
        // DG-588: only an assistant's describe asks; it fixes the columns.
        const waiting =
          input.waiting === true
            ? await waitingRequestOf(tx, { documentId, actorId: actor.id })
            : null;
        return {
          documentId,
          ...closedOf(access, behind),
          ...(Object.keys(linked).length ? { linkedColumns: linked } : {}),
          ...(waiting ? { waitingRequest: waiting } : {}),
        };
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
     * sum's `marked`). DG-586: `groupBy` without `sum` answers `groups: [{
     * value, count }]`; `having` (with groupBy) keeps the groups whose total
     * or count meets every condition (`sumColumn`).
     */
    async query(input) {
      const documentId = requireUuid(input.documentId);
      if (input.ranges != null && typeof input.ranges !== "boolean")
        throw new TableRowsError("invalid-input", { reason: "ranges" });
      const ranges = input.ranges === true;
      if (ranges && (input.sum != null || input.groupBy != null))
        throw new TableRowsError("invalid-input", { reason: "ranges" });
      const having = input.having ?? [];
      if (
        having.length &&
        (input.groupBy == null ||
          (input.sum == null && having.some((h) => h?.of === "total")))
      )
        throw new TableRowsError("invalid-input", { reason: "having" });
      const attempt = (noSql) =>
        read(async (tx) => {
          const { actor, state } = await enter(tx, input.actor);
          const opened = await readable(tx, actor, state, documentId);
          const { d, table, columns, behind } = opened;
          const found = await storeOf(tx, d);
          const answers = answersFor(tx, opened, found);
          const { graph, node, access } = await graphOf(
            tx,
            actor,
            state,
            { d, table, behind, opened, store: found },
            found?.id ?? null,
          );
          const view = viewOf(table, input.view ?? null, node);
          const asked = [...view.filter, ...(input.filter ?? [])];
          const mine = mineOf(columns, graph, access);
          // DG-585: "@me" is the caller; with no person, no rows, no sum and
          // no group.
          const filter = filterInPublic(
            resolveFilterMe(asked, mine, actor.id),
            behind,
            node,
          );
          const keys = new Set([
            ...columns.map((column) => column.key),
            ...access.keys,
          ]);
          for (const key of [input.sum, input.groupBy])
            if (key != null && !keys.has(key))
              throw new TableRowsError("unknown-column", { key });
          for (const item of asked)
            if (!keys.has(item?.key))
              throw new TableRowsError("unknown-column", { key: item?.key });
          const named = [input.sum, input.groupBy, ...asked.map((f) => f?.key)];
          graph.refuseHidden(access, named);
          const summed =
            input.sum == null ? null : await graph.sourceOf(node, input.sum);
          const grouped =
            input.groupBy == null
              ? null
              : await graph.sourceOf(node, input.groupBy);
          // Several values in one cell add up or group under no one row.
          if (summed?.many || grouped?.many)
            throw new TableRowsError("invalid-input", { reason: "list" });
          if (
            summed &&
            summed.kind !== "number" &&
            !columns.some((column) => column.key === input.sum)
          )
            throw new TableRowsError("invalid-input", { reason: "sum" });
          const empty =
            input.sum == null
              ? null
              : input.groupBy == null
                ? { column: input.sum, total: 0, n: 0, marked: 0 }
                : { column: input.sum, groups: [] };
          if (!found || filter === null)
            return {
              documentId,
              count: 0,
              marked: 0,
              ...(empty ? { sum: empty } : {}),
              ...(!empty && input.groupBy != null ? { groups: [] } : {}),
              ...(ranges ? { ranges: {} } : {}),
              people: {},
            };
          const formulas = await graph.sources(node, named, { noSql });
          const counted = await countRows(tx, {
            storeId: found.id,
            columns,
            filter,
            formulas,
            answers,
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
                answers,
              }),
              people: {},
            };
          if (input.sum == null && input.groupBy == null)
            return { ...answer, people: {} };
          const sum = await sumColumn(tx, {
            storeId: found.id,
            columns,
            column: input.sum ?? null,
            filter,
            groupBy: input.groupBy ?? null,
            having,
            formulas,
            answers,
          });
          if (sum.groups)
            sum.groups = await drawnGroups(
              behind,
              node,
              input.groupBy,
              sum.groups,
              namesFor(tx),
            );
          // DG-585: grouped by a person column, each group's value is a
          // subject id; the answer names those people (only these groups').
          const byPerson =
            input.groupBy != null &&
            !isRetyped(behind, input.groupBy) &&
            graph.personKeys(access).includes(input.groupBy);
          return {
            ...answer,
            ...(input.sum == null
              ? { groups: sum.groups }
              : { sum: { column: input.sum, ...sum } }),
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
     * and date columns the caller reads; private form answers only for whoever
     * sees them in the table.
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
          `SELECT s.id AS store_id, s.kind, o.id AS owner_id, d.id AS document_id
             FROM public.table_stores s
             JOIN public.documents o ON o.id = s.document_id
             -- DG-588: a table taken back from Public is its draft's again.
             JOIN public.documents d ON d.id = CASE WHEN o.deleted_at IS NULL THEN o.id
               ELSE (SELECT b.id FROM public.documents b
                      WHERE b.published_as = o.id AND b.deleted_at IS NULL
                      ORDER BY b.id LIMIT 1) END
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
              // The table that owns the rows: a table in Public that lies in
              // the Trash still does while its draft shows them.
              answers: answersFor(tx, decided, {
                id: candidate.store_id,
                kind: candidate.kind,
                documentId: candidate.owner_id,
              }),
              storeId: candidate.store_id,
              documentId: candidate.document_id,
              // As decided for this person: a newer title is the draft's.
              title: decided.d.title,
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
              answers: table.answers,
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

    /**
     * Adds rows: `{ documentId, rows, dryRun?, confirm?, requestId?,
     * idempotencyKey? }`. DG-588: `confirm` is the owner's yes to rows of
     * their private table that Public would show newly (`exposed`).
     */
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
          const links = await linkWrite(tx, w, await w.sent(rows));
          const added = await addRows(tx, {
            storeId: w.store,
            guard: w.guard,
            columns: links.columns,
            rows: links.rows,
            via: w.via,
            limits,
            check: w.check,
          });
          return {
            documentId: input.documentId,
            changeSeq: added.seq,
            marked: added.marked,
            rows: added.rows,
            ...(links.answer
              ? { links: await links.answer(added.rows.map((row) => row.id)) }
              : {}),
          };
        },
      );
    },

    /**
     * Changes rows: `{ documentId, rows: [{ rowId, version, cells?, after? }],
     * dryRun?, confirm?, requestId? }`. DG-585: `after` (a row id, null for the top) moves the row
     * in the table's own order; its position is worked out here, under the
     * store's lock (`movePositions`), and written with its cells in one
     * `setRows`, under the rights, version check and change entry of a cell
     * change. A move onto the row's own spot (its anchor is already its
     * predecessor) with no cells is checked as a write and not written: no
     * new version, no change entry, the row's current version answered.
     */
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
        const moves = input.rows
          .filter((row) => row.after !== undefined)
          .map((row) => ({ id: row.rowId, after: row.after }));
        const positions = moves.length
          ? await movePositions(tx, {
              storeId: w.store,
              moves,
              answers: w.answers,
            })
          : new Map();
        const links = await linkWrite(
          tx,
          w,
          await w.sent(
            input.rows.map((row) => ({ id: row.rowId, cells: row.cells })),
          ),
        );
        const changed = await setRows(tx, {
          storeId: w.store,
          guard: w.guard,
          columns: links.columns,
          rows: input.rows.map((row, i) => {
            const position =
              row.after === undefined
                ? undefined
                : positions.get(String(row.rowId).toLowerCase());
            const cells = links.rows[i].cells ?? {};
            // null: the row is already in place; with no cells it stays.
            const stay = position === null && Object.keys(cells).length === 0;
            return {
              id: row.rowId,
              version: row.version,
              cells,
              ...(stay ? { stay: true } : {}),
              ...(position == null ? {} : { position }),
            };
          }),
          via: w.via,
          limits,
          ownOnly: w.ownOnly,
          check: w.check,
          answers: w.answers,
        }).catch(async (error) => {
          // A clash answers the cells now: a link by its rows' names, and who
          // wrote them as this person may know it (table-answer-author.mjs).
          if (
            error instanceof TableRowsError &&
            error.code === "cell-changed"
          ) {
            const rows = error.details?.rows ?? [];
            const cells = await links.shown(rows.map((row) => row.cells));
            const written = rows.flatMap((row) =>
              Object.values(row.authors ?? {}),
            );
            const authors = await w.authors(written.map(({ actor }) => actor));
            rows.forEach((row, i) => {
              row.cells = cells[i];
              row.authors = Object.fromEntries(
                Object.entries(row.authors ?? {}).map(
                  ([key, { actor, at }]) => [
                    key,
                    { ...actorPart(authors, actor), at },
                  ],
                ),
              );
            });
          }
          throw error;
        });
        return {
          documentId: input.documentId,
          changeSeq: changed.seq,
          marked: changed.marked,
          rows: changed.rows,
          ...(links.answer
            ? { links: await links.answer(input.rows.map((row) => row.rowId)) }
            : {}),
        };
      });
    },

    /**
     * Deletes rows: `{ documentId, rows: [{ rowId, version? }], dryRun? }`.
     * `linked` in the answer: rows that still name one of them (DG-586).
     */
    async remove(input) {
      return write(input, {}, async (tx, w) => {
        if (!w.store)
          return { documentId: input.documentId, changeSeq: 0, deleted: 0 };
        // The store in a statement of its own: `deleteRows` is one statement,
        // and one that waits for the store itself goes on with what it saw
        // before, without a copy committed meanwhile. That copy would keep
        // the rows (DG-593, and DG-588 for a table's own copies).
        await runStatement(
          tx,
          "SELECT id FROM table_stores WHERE id=$1::uuid FOR NO KEY UPDATE",
          [w.store],
        );
        // The change says which of the rows' cells are people (DG-593).
        await w.check(
          w.table.columns
            .filter(({ type }) => STORED_COLUMN_TYPES.includes(type))
            .map(({ key }) => key),
        );
        const removed = await deleteRows(tx, {
          storeId: w.store,
          guard: w.guard,
          rows: input.rows.map((row) => ({
            id: row.rowId,
            version: row.version,
          })),
          via: w.via,
          columns: w.table.columns,
          ownOnly: w.ownOnly,
          answers: w.answers,
        }).catch(async (error) => {
          // A clash answers who changed the row: never a form in place of a
          // person (table-answer-author.mjs), as for a change above.
          if (
            error instanceof TableRowsError &&
            error.code === "cell-changed"
          ) {
            const rows = error.details?.rows ?? [];
            const authors = await w.authors(rows.map((row) => row.updatedBy));
            for (const row of rows)
              row.updatedBy = actorPart(authors, row.updatedBy).actor;
          }
          throw error;
        });
        const linked = await countRowsNaming(tx, {
          documentId: input.documentId,
          storeId: w.store,
          rowIds: input.rows.map((row) => row.rowId),
          graphOf: w.graph,
        });
        return {
          documentId: input.documentId,
          changeSeq: removed.seq ?? 0,
          deleted: removed.deleted,
          ...(linked > 0 ? { linked } : {}),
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
        await writable(
          tx,
          actor,
          state,
          await readable(tx, actor, state, documentId),
        );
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
     * DG-586: the offers to connect a text column to the table its names are
     * in (table-offers.mjs): `{ actor, documentId }`, answers `{ documentId,
     * offers }`. Only someone who may change the table gets any, and only of
     * tables they can open: every other table is decided `document.read` as
     * `readable` decides this one, before any of its rows is read. Nothing of
     * a table they cannot open is said, not even that one was passed over.
     * With `key` and `table` (a document id) it answers that one pair
     * instead (`findFit`), however few names are found.
     */
    async offers(input) {
      const documentId = requireUuid(input.documentId);
      const asked = input.table == null ? null : requireUuid(input.table);
      return read(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        const { d, table, behind } = await readable(
          tx,
          actor,
          state,
          documentId,
        );
        const store = await storeOf(tx, d);
        const none = { documentId, offers: [] };
        if (asked && isRetyped(behind, input.key)) return none;
        if (!store || !(await mayEdit(tx, actor, state, d))) return none;
        const { graph, node } = await graphOf(
          tx,
          actor,
          state,
          { d, table, behind },
          store.id,
        );
        return {
          documentId,
          offers: (asked
            ? await findFit(tx, {
                node,
                graph,
                key: input.key,
                documentId: asked,
              })
            : await findOffers(tx, {
                tenantId,
                node,
                graph,
                dismissed: await dismissedOffers(tx, store.id),
                linkColumnsMax: limits.linkColumnsPerTable,
              })
          ).filter(({ key }) => !isRetyped(behind, key)),
        };
      });
    },

    /**
     * DG-586: the link columns that name this table (table-linked-from.mjs):
     * `{ actor, documentId, rowId? }`, answers `{ documentId, links }`, with
     * a `rowId` each with the rows linking to that row. Only of tables the
     * person can open, each decided `document.read` before any of its rows
     * is read; nothing of any other is said.
     */
    async linkedFrom(input) {
      const documentId = requireUuid(input.documentId);
      const rowId = input.rowId == null ? null : requireUuid(input.rowId);
      return read(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        const opened = await readable(tx, actor, state, documentId);
        const { d, table, behind } = opened;
        const store = await storeOf(tx, d);
        const { graph, node } = await graphOf(
          tx,
          actor,
          state,
          { d, table, behind, opened, store },
          store?.id ?? null,
        );
        return {
          documentId,
          links: await findLinkedFrom(tx, { tenantId, node, graph, rowId }),
        };
      });
    },

    /**
     * DG-588: what sending this table, or a workbook or document with its
     * tables, to Public asks its author (table-publishing.mjs `plan`),
     * `{ actor, documentId }`; writes
     * nothing. Only for who may send it, and only of its saved head.
     */
    async publishPlan(input) {
      const documentId = requireUuid(input.documentId);
      return read(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        const resource = { kind: "document", id: documentId };
        const { f, d, revisionId, publicationId } =
          (await holder(tx, actor, state, resource)) ??
          (await readable(tx, actor, state, documentId));
        if (publicationId !== null) throw notFound();
        c.decide(f, actor, state.now, "document.write", resource);
        return publishing.plan(tx, actor, state, { d, revisionId });
      });
    },

    /**
     * DG-588: what a request shows with its table (`requested`), for whoever
     * may read the request: `{ actor, proposalId }`, answers `{ proposalId,
     * table }`, `table` null for one sent without answers.
     */
    async publishRequest(input) {
      const resource = {
        kind: "proposal",
        id: requireUuid(input.proposalId),
      };
      return read(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        const f = await c.load(tx, actor, state, "proposal.read", resource);
        c.decide(f, actor, state.now, "proposal.read", resource);
        return {
          proposalId: resource.id,
          table: await publishing.requested(tx, f.proposals[resource.id]),
        };
      });
    },

    /**
     * DG-586: the names typed into this table's link columns that name no row
     * of the other table: `{ documentId, unmatched: { [key]: { count, names }
     * } }` (`unmatchedNames`), under the same read as the rows. Only link
     * columns into tables the person can open; into another they read the
     * typed text in the cells.
     */
    async linkGaps(input) {
      const documentId = requireUuid(input.documentId);
      return read(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        const opened = await readable(tx, actor, state, documentId);
        const { d, table, behind } = opened;
        const store = await storeOf(tx, d);
        if (!store) return { documentId, unmatched: {} };
        const { access } = await graphOf(
          tx,
          actor,
          state,
          { d, table, behind, opened, store },
          store.id,
        );
        const keys = table.columns
          .filter(
            (column) =>
              column.type === "link" &&
              !isRetyped(behind, column.key) &&
              !access.closedLinks.includes(column.key),
          )
          .map((column) => column.key);
        return {
          documentId,
          unmatched: await unmatchedNames(tx, {
            storeId: store.id,
            keys,
            max: UNMATCHED_NAMES_MAX,
            answers: answersFor(tx, opened, store),
          }),
        };
      });
    },

    /**
     * DG-593: which rows this person may change, `{ documentId, rowsRight }`:
     * `all`, `own` or `none`. Decided as a write of theirs is (`writable`),
     * with the publication where that is all they read; a fixed copy is
     * `none`. It reads only and holds nothing.
     */
    async rowsRight(input) {
      const documentId = requireUuid(input.documentId);
      return read(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        const opened = await readable(tx, actor, state, documentId);
        try {
          const { ownOnly } = await writable(tx, actor, state, opened);
          return { documentId, rowsRight: ownOnly ? "own" : "all" };
        } catch (error) {
          if (!(error instanceof StoreError) || error.code !== "forbidden")
            throw error;
          return { documentId, rowsRight: "none" };
        }
      });
    },

    /**
     * DG-586: "Don't ask again" for a column and a table: `{ actor,
     * documentId, key, table, dryRun? }` (`table` the offered table's document id).
     * For someone who may change the table (else `forbidden`) and can open
     * the offered one (else `not-found`). Answers `{ documentId, key, table }`.
     */
    async dismissOffer(input) {
      const documentId = requireUuid(input.documentId);
      const table = requireUuid(input.table);
      return answerWrite(input, async (tx, actor, state) => {
        const own = await readable(tx, actor, state, documentId);
        if (!(await mayEdit(tx, actor, state, own.d)))
          throw new StoreError("forbidden");
        const { key } = input;
        if (!own.table.columns.some((column) => column.key === key))
          throw new TableRowsError("unknown-column", { key });
        const other = await readable(tx, actor, state, table);
        await dismissOffer(tx, {
          storeId: (await storeOf(tx, own.d))?.id,
          key,
          targetStoreId: (await storeOf(tx, other.d))?.id,
          actorId: actor.id,
        });
        return { documentId, key, table };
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
     * in its transaction: the table, the row ids, the counts and the actor,
     * never content. For a caller limited to their own rows (`rows.own`) it
     * names the person instead of the table, and holds `erased` and
     * `counted` only: which rows were whose stays out of the audit, for an
     * answer with a hidden name and an ordinary row alike (DG-590).
     * A row id the table does not hold counts 0.
     *
     * The store is locked first, as every write of rows does, and then it is
     * asked whether the table moved to Public meanwhile (`check`): its rows
     * would be erased there by a right of the draft. This erase and an approval
     * of its table, or the Trash, take their locks in one order, so neither
     * can wait for the other in a circle:
     *
     *   policy, then documents and folders, then table stores (the table
     *   before its copies, each by id), then rows, comments and pictures.
     *
     * - This erase: policy (shared), this store, then in `erase_table_rows`
     *   (migration 174) the comments on the rows and the copies of this table
     *   by id. It locks no document, before or after.
     * - An approval: policy (shared), the documents (`lockPublished`,
     *   review-services.mjs), then every store it locks or changes at once
     *   (`holdAll`, table-publishing.mjs), before it changes the first.
     * - Emptying the Trash: the documents and folders (`lockEntry`), then the
     *   stores of their tables and after them the copies, each by id
     *   (`lockStores`), before it looks at anything and removes it
     *   (trash-purge.mjs). This erase never meets it: a table in the Trash is
     *   refused here.
     * - An erase of a person's answers, their own or an administrator's:
     *   policy, then store by store in id order (`eraseAnswerBatches`). An
     *   administrator's also reaches tables in the Trash, so it can meet the
     *   purge there: both take stores by id, and one waits for the other. It
     *   takes several stores, and so does the approval of a workbook, which
     *   holds them all by id first: one of the two waits for the other.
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
        if (w.store) {
          await runStatement(
            tx,
            "SELECT id FROM table_stores WHERE id=$1::uuid FOR NO KEY UPDATE",
            [w.store],
          );
          await w.check([]);
        }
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
          ...(w.ownOnly
            ? { resourceId: w.actor.id, details: { erased, counted: counts } }
            : {
                resourceId: input.documentId,
                details: {
                  tableId: input.documentId,
                  storeId: w.store,
                  rowIds,
                  erased,
                  counted: counts,
                },
              }),
        });
        return { documentId: input.documentId, erased };
      });
    },

    /**
     * DG-615 (milestone 3): my answers, a page `{ actor, cursor?, limit? }`
     * (limit 1 to 200, default 100), newest first. Answers `{ erasure,
     * deletedKeptDays, tables: [{ tableId, title, columns: [{ key, label }],
     * answers: [{ rowId, answeredAt, private, changed?, cells }] }], nextCursor }`; a
     * table is on every page that holds answers of it. Only tables the person
     * may open now; never the Trash. A read: it works while erasure is off.
     * `deletedKeptDays` is the setting how many days a deleted answer's
     * changes are kept (ATLAS_TABLE_CHANGES_DAYS), the same for everyone; the
     * daily job removes them after that, so they can be there a little longer.
     */
    async myAnswers(input) {
      const limit = input.limit ?? ANSWER_LIMITS.pageDefault;
      if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > ANSWER_LIMITS.pageMax
      )
        throw new TableRowsError("invalid-input", { reason: "limit" });
      return read(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        if (!codec) throw new StoreError("store-unavailable");
        const binding = {
          purpose: ANSWERS_CURSOR_PURPOSE,
          context: cursorContextFromActor(actor, {
            tenantId,
            policyVersion: String(tx.policyEpoch),
          }),
          filters: { limit },
          limit: CURSOR_CODEC_LIMIT,
        };
        const after =
          input.cursor == null
            ? null
            : codec.decode(input.cursor, binding).position;
        const open = await openAnswerStores(tx, actor, state);
        const page = await answerPage(tx, {
          storeIds: open.map((store) => store.storeId),
          subjectId: actor.id,
          after,
          limit,
        });
        return {
          erasure: erasureState(),
          deletedKeptDays:
            config.tableChangesDays ?? TABLE_CHANGES_DAYS.default,
          tables: answerTables(
            open,
            await drawnAnswers(tx, open, page.rows),
            false,
          ),
          nextCursor: page.next
            ? codec.encode({ ...binding, position: page.next })
            : null,
        };
      });
    },

    /**
     * DG-615 (milestone 3): every answer of mine in the tables I may open,
     * `{ exportedAt, tables: [{ tableId, title, answers: [{ rowId,
     * answeredAt, private, changed?, cells }] }] }`, cells by column label. More than
     * ANSWER_LIMITS.exportMax answers is `too-many-answers` (`max`). A read:
     * it works while erasure is off.
     */
    async exportMyAnswers(input) {
      return read(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        const open = await openAnswerStores(tx, actor, state);
        const total = open.reduce((sum, store) => sum + store.answers, 0);
        if (total > ANSWER_LIMITS.exportMax)
          throw new TableRowsError("too-many-answers", {
            max: ANSWER_LIMITS.exportMax,
          });
        const page = await answerPage(tx, {
          storeIds: open.map((store) => store.storeId),
          subjectId: actor.id,
          limit: ANSWER_LIMITS.exportMax,
        });
        return {
          exportedAt: new Date(state.now).toISOString(),
          tables: answerTables(
            open,
            await drawnAnswers(tx, open, page.rows),
            true,
          ).map(({ tableId, title, answers }) => ({ tableId, title, answers })),
        };
      });
    },

    /**
     * DG-615 (milestone 3): erases my own answers for good: `{ actor,
     * answers: [{ tableId, rowId }] (1 to 500) | all: true, dryRun?,
     * requestId }`. Its own rights check, never `table.rows.write`: each
     * named table must be one I may open now, and each named row my own form
     * answer in it, else `not-own-answer` and nothing is erased. `all` takes
     * my answers in the tables I may open, at most ANSWER_LIMITS.perRequest
     * a request (`remaining` says how many are left). Off: `erasure-off`
     * before any statement, dry run included. A dry run answers `{ dryRun:
     * true, counts }`, the erase `{ erased, remaining }` and appends one
     * audit event `table.answers.erase` (counts only: never content, nor a
     * table, store or row id).
     */
    async eraseMyAnswers(input) {
      if (config.tableErasure !== true) throw new TableRowsError("erasure-off");
      const named = answerRequest(input);
      const dryRun = input.dryRun === true;
      return answerWrite(input, async (tx, actor, state) => {
        const audit = dryRun
          ? null
          : commandAudit(actor, ANSWERS_ERASE_AUDIT_ACTION, input.requestId);
        const heldPlan = named
          ? null
          : await heldAnswerPlan(
              tx,
              await openAnswerStores(tx, actor, state, { deleted: true }),
              actor.id,
            );
        const { plan, remaining } = heldPlan ?? {
          plan: await namedAnswerPlan(tx, actor, state, named),
          remaining: 0,
        };
        const done = await eraseAnswerBatches(tx, {
          plan,
          subjectId: actor.id,
          guard: guardOf(tx, actor),
          dryRun,
        });
        if (dryRun) return dryRunAnswer(done, heldPlan);
        await tx.audit.append({
          ...audit,
          resourceId: actor.id,
          details: {
            erased: done.erased,
            remaining,
            counted: done.counts,
          },
        });
        return { erased: done.erased, remaining };
      });
    },

    /**
     * DG-615 (milestone 4): how many answers one person holds in this
     * workspace, Trash included, for an administrator only (anyone else, an
     * unknown person and another workspace's person: `not-found`). Numbers
     * only: `{ erasure, answers, tables }`, one total with the deleted
     * answers that are still kept in it (`erasable`), and never how many
     * those are.
     */
    async userAnswers(input) {
      const subjectId = requireUuid(input.subjectId);
      return read(async (tx) => {
        const { actor, state } = await enter(tx, input.actor);
        await answersSubject(tx, actor, state, subjectId, "admin.user.read");
        const held = await answerStores(tx, {
          tenantId,
          subjectId,
          trashed: true,
          deleted: true,
        });
        return { erasure: erasureState(), ...erasable(held) };
      });
    },

    /**
     * DG-615 (milestone 4): an administrator erases one person's answers in
     * this workspace, Trash included: `{ actor, subjectId, dryRun?,
     * requestId }`, at most ANSWER_LIMITS.perRequest a request. The
     * administrator check is its rights check (no table right is needed or
     * gained). Off: `erasure-off` before any statement. A dry run answers
     * `{ dryRun: true, counts, remaining }` (changes, links, threads and
     * pictures counted for the first perRequest answers only; `remaining`
     * names the rest, so a dry run stays bounded), the erase `{ erased, remaining }` and
     * appends one audit event `admin.answers.erase` (the person and
     * counts; never content, nor a table, store or row id).
     */
    async eraseUserAnswers(input) {
      if (config.tableErasure !== true) throw new TableRowsError("erasure-off");
      const subjectId = requireUuid(input.subjectId);
      const dryRun = input.dryRun === true;
      return answerWrite(input, async (tx, actor, state) => {
        const audit = dryRun
          ? null
          : commandAudit(
              actor,
              ADMIN_ANSWERS_ERASE_AUDIT_ACTION,
              input.requestId,
            );
        await answersSubject(
          tx,
          actor,
          state,
          subjectId,
          "admin.user.answers.erase",
        );
        const held = await answerStores(tx, {
          tenantId,
          subjectId,
          trashed: true,
          deleted: true,
        });
        const heldPlan = await heldAnswerPlan(tx, held, subjectId);
        const { plan, remaining } = heldPlan;
        const done = await eraseAnswerBatches(tx, {
          plan,
          subjectId,
          guard: guardOf(tx, actor),
          dryRun,
          trashed: true,
        });
        if (dryRun) return dryRunAnswer(done, heldPlan);
        await tx.audit.append({
          ...audit,
          resourceId: subjectId,
          details: {
            subjectId,
            erased: done.erased,
            remaining,
            counted: done.counts,
          },
        });
        return { erased: done.erased, remaining };
      });
    },
  });
}

/** DG-615: the audit action of an own-answer erase (one event per request). */
export const ANSWERS_ERASE_AUDIT_ACTION = "table.answers.erase";
/** DG-615: the audit action of an administrator's answer erase. */
export const ADMIN_ANSWERS_ERASE_AUDIT_ACTION = "admin.answers.erase";

/**
 * DG-615 (milestones 3 and 4, design 2026-12-20): a page of my answers 1 to
 * `pageMax` (default `pageDefault`); an export at most `exportMax` answers;
 * a named erase 1 to `named` answers; an erase of all answers at most
 * `perRequest` a request (ROWS_PER_CALL a statement).
 */
export const ANSWER_LIMITS = Object.freeze({
  pageDefault: 100,
  pageMax: 200,
  exportMax: 10000,
  named: 500,
  perRequest: 2000,
});
const ANSWERS_CURSOR_PURPOSE = "table.answers";

/**
 * DG-590: what an erase of everything in `held` (`answerStores` with
 * `deleted`) takes: `{ answers, tables }`. Deleted answers whose changes are
 * still kept count, and nothing says how many they are; the pages say it in
 * one general sentence. This is the one place that adds them up.
 */
export function erasable(held) {
  const counts = held.map((store) => store.answers + store.deleted);
  return {
    answers: counts.reduce((sum, count) => sum + count, 0),
    tables: counts.filter((count) => count > 0).length,
  };
}

/**
 * What a chart's text reads from a table: `{ tableId, view, keys }`, `keys`
 * its columns without those it works out itself, and no `tableId` where the
 * text does not name one. Null for a chart that holds its own rows. The one
 * rule for it: a table's Used in confirms its charts with it
 * (used-in-services.mjs).
 */
export function tableReadBy(text) {
  const data = parseChart(text).value?.data;
  const table = data?.table;
  if (data && table === undefined) return null;
  const ref = table?.ref;
  const named = typeof ref === "string" && TABLE_REF_PATTERN.test(ref);
  return {
    tableId: named && SUBJECT_ID.test(ref.slice(3)) ? ref.slice(3) : null,
    view: table?.view ?? null,
    keys: new Set(
      (Array.isArray(table?.columns) ? table.columns : [])
        .filter((column) => column?.formula === undefined)
        .map((column) => column?.key)
        .filter((key) => typeof key === "string"),
    ),
  };
}

/** A chart without rows for this person, whatever the reason. */
const UNAVAILABLE = Object.freeze({ status: "unavailable" });

const tooLargeToDraw = (reason, max) =>
  new TableRowsError("too-large-to-draw", {
    reason,
    ...(max === undefined ? {} : { max }),
  });

/** A table refused to this person (or unreadable): left out, never told apart. */
function closedTable(error) {
  return (
    (error instanceof StoreError && error.code === "not-found") ||
    (error instanceof TableRowsError && error.code === "table-unreadable")
  );
}

/**
 * The named answers of an erase request, or null for `all: true`; exactly
 * one of them, else `invalid-input`.
 */
function answerRequest(input) {
  if (input.dryRun !== undefined && typeof input.dryRun !== "boolean")
    throw new TableRowsError("invalid-input", { reason: "dryRun" });
  if (input.all !== undefined) {
    if (input.all !== true || input.answers !== undefined)
      throw new TableRowsError("invalid-input", { reason: "all" });
    return null;
  }
  if (
    !Array.isArray(input.answers) ||
    input.answers.length < 1 ||
    input.answers.length > ANSWER_LIMITS.named
  )
    throw new TableRowsError("invalid-input", {
      reason: "answers",
      max: ANSWER_LIMITS.named,
    });
  return input.answers.map((answer) => ({
    tableId: requireUuid(answer?.tableId),
    rowId: requireUuid(answer?.rowId),
  }));
}

/**
 * Answer rows grouped by table in the order they come (newest first): `{
 * tableId, title, columns, answers }`, each answer's cells only of the
 * table's readable columns, keyed by column key or (`byLabel`) by label (a
 * label two columns share gets its key added).
 */
function answerTables(open, rows, byLabel) {
  const byStore = new Map(open.map((store) => [store.storeId, store]));
  const tables = new Map();
  for (const row of rows) {
    const store = byStore.get(row.storeId);
    if (!store) continue;
    let table = tables.get(row.storeId);
    if (!table) {
      table = {
        tableId: store.documentId,
        title: store.title,
        columns: store.columns.map((column) => ({
          key: column.key,
          label: column.label,
        })),
        names: cellNames(store.columns, byLabel),
        answers: [],
      };
      tables.set(row.storeId, table);
    }
    const cells = row.cells ?? {};
    table.answers.push({
      rowId: row.rowId,
      answeredAt: row.answeredAt,
      private: row.private,
      ...(row.changed ? { changed: true } : {}),
      cells: Object.fromEntries(
        store.columns
          .filter((column) => Object.hasOwn(cells, column.key))
          .map((column) => [table.names.get(column.key), cells[column.key]]),
      ),
    });
  }
  return [...tables.values()].map(({ names: _names, ...table }) => table);
}

/** Each column's name in an answer's cells: its key, or its label. */
function cellNames(columns, byLabel) {
  if (!byLabel)
    return new Map(columns.map((column) => [column.key, column.key]));
  const seen = new Map();
  for (const column of columns)
    seen.set(column.label, (seen.get(column.label) ?? 0) + 1);
  return new Map(
    columns.map((column) => [
      column.key,
      seen.get(column.label) > 1
        ? `${column.label} (${column.key})`
        : column.label,
    ]),
  );
}

/** DG-615: the audit action of an erase (one event per erase). */
export const ERASE_AUDIT_ACTION = "table.rows.erase";

export { ROWS_PER_CALL, TOO_LARGE_TO_SORT_WORDS };
