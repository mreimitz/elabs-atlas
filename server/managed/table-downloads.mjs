import { StoreError } from "./store-errors.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import { requireUuid } from "./facts.mjs";
import { draftAccess, effectiveDocumentAccess } from "./policy.mjs";
import * as tags from "./preconditions.mjs";
import { cursorContextFromActor } from "./cursors.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";
import { tableFormulaPlan } from "../../src/spec/table-formula.mjs";
import { todaySerial } from "../../src/spec/formula/values.mjs";
import { lru } from "./lru.mjs";
import { createTableGraph, opener, tableRef } from "./table-links.mjs";
import {
  drawn,
  filterInPublic,
  isRetyped,
  revisionOf,
  withOwnHead,
  withPublicTypes,
  withoutHidden,
} from "./table-in-public.mjs";
import {
  PAGE_MAX,
  PLAIN_COLUMN_TYPES,
  PRIVATE_KEY,
  TABLE_LIMIT_DEFAULTS,
  TableRowsError,
  countRows,
  readPage,
  resolveFilterMe,
  rowsById,
} from "./table-rows.mjs";
import { rowsCause } from "./table-row-services.mjs";
import {
  draftsOf,
  leftOutInPublic,
  publicationAnswers,
  publishedAsOf,
  shownIn,
  storeBehind,
} from "./table-published.mjs";

/**
 * DG-591: what a file made of a table or a workbook may hold (RS-45 contract,
 * sections 5, 6.6 and 8). The server decides; the browser only writes the
 * file it was given.
 *
 * One decision. `decideTable` says for one table and one person which
 * columns are in the file, which stay out and why, and which rows are kept.
 * The plan (`plan`), the rows (`rows`) and the evidence of a recorded
 * download (`planIn`) all take that one answer; none has a rule of its own.
 * `rows` takes it again on every page, with the person's sign-in, their
 * right to read and the download switch, before it looks at the cursor. So
 * access lost, or downloads switched off, between two pages ends the download
 * with that refusal.
 *
 * Rights. A table is opened as the rows API opens it (table-row-services.mjs
 * `readable`): its head for whoever reads drafts, else its published state;
 * a table or workbook the person cannot open is `not-found`, and a table of a
 * workbook they cannot open is not in the workbook's plan. Then
 * `table.download` (policy.mjs) with the download switch, else
 * `download-not-allowed`.
 *
 * The switch (`asset_access.download_allowed`, migration 176) is the topmost
 * document's: a table inside a workbook, a chart, a document, a story or a
 * whiteboard has none of its own, nor has a chart inside a document
 * (`topmostOf` walks up). Setting it on one of those is `owned-by-parent`.
 *
 * What stays out for everyone: a column from a table this person cannot
 * open, or that Public leaves out (`owner-only`); private form answers.
 *
 * What stays out for a customer as well:
 * - a column marked internal (`internal`);
 * - every column worked out from one (`worked-out`, `from` naming it), at any
 *   distance and across tables: through a formula, a value shown from a
 *   linked table, an added-up value, the condition and the link such a value
 *   goes by, and the column a link names its rows by, today's and the one
 *   a fixed copy was published with. Every table, the one in the file too,
 *   counts with each definition it has now, draft and published: a column
 *   internal in either is internal;
 * - a column whose own table, or the table it links to, has a definition that
 *   cannot be read (`unreadable`): it may mark anything internal;
 * - a column holding a private answer's name, taken through a link;
 * - a link into a table the sender cannot open;
 * - a colour rule on a column that stays out: a colour gives its value away.
 *
 * Rows, for a customer. The rows a view keeps say something about the columns
 * it filters by, so a view that filters by a column staying out is refused
 * (`view-uses-internal`): dropping the filter would send rows the view hides.
 * A sort by such a column is dropped, and the rows come in the table's order.
 *
 * Links. An entry naming a private answer is left out of every file: one
 * whose row is a private answer now, or is gone while no kept change shows
 * it was not one.
 */

const DOWNLOAD_FORMATS = Object.freeze(["html", "xlsx", "csv", "pdf"]);
const DOWNLOAD_AUDIENCES = Object.freeze(["internal", "customer"]);
const DOWNLOAD_COLUMNS = Object.freeze(["view", "all"]);
/** Who changed the switch, in the audit. */
export const DOWNLOAD_SETTING_AUDIT_ACTION = "document.download.set";

const CURSOR_PURPOSE = "table.download-rows";
/** What may be the topmost document above a table (policy.mjs `DOWNLOAD_HOLDERS`). */
const HOLDERS = Object.freeze([
  "table",
  "workbook",
  "doc",
  "story",
  "whiteboard",
  "chart",
]);
/** More documents above one another than there can be: never followed without an end. */
const MAX_DEPTH = 8;
const MAX_FILTERS = 20;
/** The columns a row is named by, as table-links.mjs `nameKeyOf` looks for them. */
const NAME_TYPES = Object.freeze(["text", "choice", "number", "date"]);
const SUBJECT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A view's condition words as the row store's (src/spec table views). */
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
const ADDED_UP = Object.freeze({
  sum: "Sum",
  average: "Average",
  largest: "Largest",
  smallest: "Smallest",
  count: "Count",
});
const UNKNOWN_PERSON = "Unknown person";

const UTF8 = new TextDecoder("utf-8", { fatal: true });
const definitions = lru(1024);
const notFound = () => new StoreError("not-found");
const invalid = (reason) => new TableRowsError("invalid-input", { reason });

const isPlain = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * A request's body, checked: `{ format, columns, audience, view, workbook,
 * cursor }`. `kind` is what is downloaded, `rows` whether this is one page of
 * a table's rows. No view is chosen for a workbook, and none for a table read
 * as part of one: each of its tables comes with its first view.
 */
export function downloadInput(body, { kind, rows = false }) {
  if (!isPlain(body)) throw invalid("body");
  const known = ["format", "columns", "audience", "view"];
  if (rows) known.push("workbook", "cursor");
  for (const key of Object.keys(body))
    if (!known.includes(key)) throw invalid(key);
  const { format, columns, audience } = body;
  if (!DOWNLOAD_FORMATS.includes(format)) throw invalid("format");
  if (!DOWNLOAD_COLUMNS.includes(columns)) throw invalid("columns");
  if (!DOWNLOAD_AUDIENCES.includes(audience)) throw invalid("audience");
  const text = (key, max) => {
    if (!Object.hasOwn(body, key)) return null;
    const value = body[key];
    if (typeof value !== "string" || !value || value.length > max)
      throw invalid(key);
    return value;
  };
  const view = text("view", 200);
  const cursor = text("cursor", 8192);
  let workbook = null;
  if (Object.hasOwn(body, "workbook"))
    try {
      workbook = requireUuid(body.workbook).toLowerCase();
    } catch {
      throw invalid("workbook");
    }
  if (kind === "workbook" || workbook !== null) {
    if (view !== null) throw invalid("view");
    // One CSV file holds one table.
    if (format === "csv") throw invalid("format");
  }
  return { format, columns, audience, view, workbook, cursor };
}

/** "{days} * {rate}" with the columns' labels and a times sign; the words in quotes stay. */
export function formulaWords(formula, labelOf) {
  return formula.replace(/"(?:[^"]|"")*"|\{([^{}]*)\}|\*/g, (part, key) => {
    if (part === "*") return "×";
    if (key === undefined) return part;
    return `{${labelOf(key.trim()) ?? key}}`;
  });
}

/** A file name that every system takes: "Rate card 2026-12-31.xlsx". */
export function fileNameOf(title, asOf, format) {
  const name = [
    ...String(title)
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f\\/:*?"<>|]+/g, " ")
      .replace(/\p{Cf}+/gu, "")
      .replace(/\s+/g, " ")
      .trim(),
  ]
    .slice(0, 100)
    .join("")
    .replace(/^[. ]+|[. ]+$/g, "");
  return `${name || "Table"} ${asOf.slice(0, 10)}.${format}`;
}

/** Whether a read failed on a float overflow in a formula's SQL (SQLSTATE 22003). */
function overflowed(error) {
  let link = error;
  for (let depth = 0; depth < 6 && link && typeof link === "object"; depth++) {
    if (link.code === "22003") return true;
    link = link.cause;
  }
  return false;
}

/**
 * SQL, true for a link entry that must not carry its row's name: `r` is the
 * linked row (or none), `l` the entry. A row that is gone counts as a private
 * answer unless a kept change of it shows it was not one.
 */
const WITHHELD = `(COALESCE(r.private_answer, false) OR (r.id IS NULL AND NOT EXISTS (
      SELECT 1 FROM table_row_changes h
       WHERE h.store_id=l.target_store_id AND h.row_id=l.target_row_id
         AND h.before IS NOT NULL AND NOT (h.before ? '${PRIVATE_KEY}'))))`;

/**
 * The topmost document above `documentId` (itself when no document holds it)
 * and its download switch: `{ id, owned, allowed, version }`. The rights of
 * everything held come from there, so this is the only place the switch is
 * read. `not-found` when no topmost document is reached.
 */
export async function topmostOf(tx, documentId) {
  const { rows } = await tx.query(
    `WITH RECURSIVE up AS (
       SELECT id, parent_document_id, 1 AS depth FROM documents WHERE id=$1::uuid
       UNION ALL
       SELECT d.id, d.parent_document_id, up.depth + 1
         FROM up JOIN documents d ON d.id=up.parent_document_id
        WHERE up.depth < ${MAX_DEPTH})
     SELECT up.id, up.depth > 1 AS owned,
            COALESCE(a.download_allowed, true) AS allowed,
            COALESCE(a.version, 1)::text AS version
       FROM up LEFT JOIN asset_access a ON a.document_id=up.id
      WHERE up.parent_document_id IS NULL`,
    [documentId],
  );
  const row = rows[0];
  if (!row) throw notFound();
  return {
    id: row.id,
    owned: row.owned === true,
    allowed: row.allowed === true,
    version: String(row.version),
  };
}

/**
 * Whether this person may take the rows of the document `documentId` out:
 * `table.download` (policy.mjs) with the switch of its topmost document, on
 * the facts `f` the caller read it with. Else throws `refusal()`. The one
 * decision of a download, of a copy with its rows (content-services
 * `rowsReadable`) and of a template with example rows (workbook-services
 * `saveTemplate`). The caller has decided the right to read before.
 */
export async function decideTaking(
  c,
  tx,
  { actor, state, f, documentId, publicationId = null },
  refusal,
) {
  const top = await topmostOf(tx, documentId);
  try {
    c.decide(
      f,
      actor,
      state.now,
      "table.download",
      { kind: "document", id: documentId },
      {
        downloadAllowed: top.allowed,
        ...(publicationId ? { publicationId } : {}),
      },
    );
  } catch (error) {
    if (error instanceof StoreError && error.code === "not-found")
      throw refusal();
    throw error;
  }
}

export function createTableDownloadServices(config) {
  const c = config.context ?? createServiceContext(config);
  const tenantId = c.settings.tenantId;
  const limits = config.tableLimits ?? TABLE_LIMIT_DEFAULTS;
  const codec = config.cursorCodec ?? null;
  const preconditions = config.preconditions ?? tags;
  const formulaToday =
    config.formulaToday ?? ((now) => todaySerial(new Date(now)));
  let icu = null;

  // --- opening tables, as the rows API opens them (table-row-services.mjs) ------

  /**
   * The document `id` as this person reads it: its head, or its published
   * state. `kinds` null takes any kind.
   */
  async function opened(tx, actor, state, id, kinds) {
    const resource = { kind: "document", id };
    const f = await c.load(tx, actor, state, "document.read", resource);
    const d = f.documents?.[id];
    if (!d || (kinds && !kinds.includes(d.kind))) throw notFound();
    const access = effectiveDocumentAccess({
      facts: f,
      actor,
      now: state.now,
      documentId: id,
    });
    if (draftAccess(access, d, actor.id) !== null) {
      c.decide(f, actor, state.now, "document.read", {
        ...resource,
        revisionId: d.headRevisionId,
      });
      return {
        f,
        d,
        revisionId: d.headRevisionId,
        revisionDocumentId: d.id,
        publicationId: null,
      };
    }
    if (!d.publicationId) throw notFound();
    const published = { kind: "publication", id: d.publicationId };
    const facts = await c.load(tx, actor, state, "publication.read", published);
    const target = facts.documents?.[id];
    const pub = facts.publications?.[d.publicationId];
    if (
      !target ||
      target.kind !== d.kind ||
      target.publicationId !== d.publicationId ||
      pub?.documentId !== id
    )
      throw notFound();
    c.decide(facts, actor, state.now, "publication.read", published);
    return {
      f: facts,
      d: target,
      revisionId: pub.revisionId,
      revisionDocumentId: pub.revisionDocumentId,
      publicationId: d.publicationId,
      proposalId: pub.proposalId,
    };
  }

  async function readable(tx, actor, state, documentId) {
    const read = await opened(tx, actor, state, documentId, ["table"]);
    if (
      read.publicationId !== null &&
      !(await publicationAnswers(tx, read.proposalId))
    )
      throw notFound();
    const definition = await definitionOf(
      tx,
      read.revisionId,
      read.revisionDocumentId,
    );
    if (!definition) throw new TableRowsError("table-unreadable");
    // DG-593: the columns as the rows are stored, for a draft whose rows are in
    // Public and for a publication that is not the table's newest version.
    return (read.publicationId === null ? withPublicTypes : withOwnHead)(
      tx,
      { ...read, ...definition },
      (revisionId, id) => definitionOf(tx, revisionId, id),
    );
  }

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

  async function icuReady(tx) {
    if (icu === null) {
      const { rows } = await tx.query(
        "SELECT EXISTS (SELECT 1 FROM pg_collation WHERE collname='und-x-icu') AS icu",
      );
      icu = rows[0]?.icu === true;
    }
    return icu;
  }

  async function storeOf(tx, d) {
    const { rows } = await tx.query(
      "SELECT id FROM table_stores WHERE document_id=$1::uuid AND tenant_id=$2::uuid",
      [d.id, tenantId],
    );
    if (rows.length)
      return {
        id: rows[0].id,
        kind: "table",
        asOf: null,
        sourceId: rows[0].id,
      };
    if (!d.publishedAs && !d.publicationId) return null;
    return storeBehind(tx, { documentId: d.id, tenantId });
  }

  async function nodeRows(tx, d) {
    const store = await storeOf(tx, d);
    const shown = d.publicationId
      ? await shownIn(tx, {
          documentId: d.id,
          publicationId: d.publicationId,
          tenantId,
        })
      : null;
    return {
      storeId: store?.id ?? null,
      ...(store?.kind === "copy"
        ? { linkStoreId: store.sourceId, copied: true, asOf: store.asOf }
        : {}),
      aliases: [
        ...(d.publishedAs ? [d.publishedAs] : []),
        ...(shown ? await draftsOf(tx, d.id) : []),
      ],
      shown,
      ...(d.publishedAs ? { leaves: await leftOutInPublic(tx, d.id) } : {}),
    };
  }

  function opening(tx, actor, state) {
    const open = opener(
      (documentId) => readable(tx, actor, state, documentId),
      (_, d) => nodeRows(tx, d),
    );
    return async (documentId, { inPublic = false } = {}) => {
      const own = inPublic ? null : await open(documentId);
      if (own) return own;
      const published = await publishedAsOf(tx, documentId);
      const found = published ? await open(published) : null;
      return found ?? (inPublic ? open(documentId) : null);
    };
  }

  // --- the right to download ----------------------------------------------------

  /** Refuses with `download-not-allowed` who reads `read` but may not take it out. */
  async function mayDownload(tx, actor, state, read) {
    await decideTaking(
      c,
      tx,
      {
        actor,
        state,
        f: read.f,
        documentId: read.d.id,
        publicationId: read.publicationId,
      },
      () => new TableRowsError("download-not-allowed"),
    );
  }

  // --- what a customer may not see ------------------------------------------------

  /**
   * One request's walk through what columns are worked out from. `top` is the
   * graph's node of the table in the file. Every table counts with each
   * definition it has now, `top` with the one in the file as well.
   */
  async function sensitivity(tx, graph, top) {
    const families = new Map();
    const held = new Map();

    /** Every document that is the table `ref`, and its definitions now. */
    async function family(ref) {
      if (families.has(ref)) return families.get(ref);
      const { rows } = await tx.query(
        `WITH root AS (SELECT COALESCE(published_as, id) AS id FROM documents WHERE id=$1::uuid)
         SELECT d.id AS document_id, v.revision_id, v.revision_document_id
           FROM root JOIN documents d ON (d.id=root.id OR d.published_as=root.id) AND d.kind='table'
           CROSS JOIN LATERAL (
             SELECT d.head_revision_id AS revision_id, d.id AS revision_document_id
             UNION
             SELECT p.revision_id, p.revision_document_id FROM publications p WHERE p.id=d.publication_id) v
          ORDER BY d.id, v.revision_id`,
        [ref],
      );
      const found = [];
      let whole = rows.length > 0;
      for (const row of rows) {
        const definition = await definitionOf(
          tx,
          row.revision_id,
          row.revision_document_id,
        );
        if (definition) found.push(definition.table);
        else whole = false;
      }
      const one = {
        id: rows[0]?.document_id ?? ref,
        ref,
        documentIds: [...new Set(rows.map((row) => row.document_id))],
        // One that does not load may mark anything internal.
        tables: whole ? found : [],
      };
      for (const id of [ref, ...one.documentIds]) families.set(id, one);
      return one;
    }

    const isTop = (ref) => ref === top.documentId || top.aliases.includes(ref);
    const own = await family(top.documentId);
    const topScope = {
      id: "top",
      ref: top.documentId,
      documentIds: own.documentIds,
      tables: own.tables.length ? [top.table, ...own.tables] : [],
    };
    const scopeOf = async (ref) => {
      if (!ref) return null;
      return isTop(ref) ? topScope : family(ref);
    };

    /** Whether a link column holds an entry whose row's name must not be told. */
    async function namesPrivate(scope, key) {
      const at = `${scope.id}/${key}`;
      if (held.has(at)) return held.get(at);
      const { rows } = await tx.query(
        `SELECT EXISTS (
           SELECT 1 FROM table_links l
             JOIN table_rows o ON o.store_id=l.store_id AND o.id=l.row_id AND NOT o.private_answer
             LEFT JOIN table_rows r ON r.store_id=l.target_store_id AND r.id=l.target_row_id
            WHERE l.store_id IN (
                    SELECT id FROM table_stores
                     WHERE document_id = ANY($1::uuid[]) OR shown_in = ANY($1::uuid[])
                        OR source_store_id IN (SELECT id FROM table_stores WHERE document_id = ANY($1::uuid[])))
              AND l.column_key=$2 AND ${WITHHELD}) AS names_private`,
        [scope.documentIds, key],
      );
      // Anything but a plain "no" counts as "yes".
      const answer = rows[0]?.names_private !== false;
      held.set(at, answer);
      return answer;
    }

    /**
     * What keeps column `key` of the table in the file from a customer: null,
     * or `{ reason, from }`. Every step is followed, each column once. A step
     * keeps the graph's `node` the value is really read from, which may be a
     * fixed copy; null where the graph has none.
     */
    async function why(key) {
      const seen = new Map();
      const hits = [];
      const queue = [{ scope: topScope, node: top, key, own: true }];
      const push = (scope, node, next, only = false) =>
        queue.push({ scope, node, key: next, only });
      const linkedNode = async (node, name) =>
        node?.byKey.has(name)
          ? ((await graph.sourceOf(node, name)).target ?? null)
          : null;
      while (queue.length) {
        const at = queue.shift();
        const { scope, node } = at;
        const mark = `${scope?.id ?? "none"}/${at.key}/${at.only === true}/${at.own === true}`;
        if (!seen.has(node)) seen.set(node, new Set());
        if (seen.get(node).has(mark)) continue;
        seen.get(node).add(mark);
        const found = (scope?.tables ?? []).flatMap((table) =>
          table.columns
            .filter((column) => column.key === at.key)
            .map((column) => ({ table, column })),
        );
        if (scope && !scope.tables.length) {
          hits.push({ ...at, unreadable: true });
          continue;
        }
        // A column that is not there any more may have been anything.
        if (!found.length || found.some(({ column }) => column.internal)) {
          hits.push(at);
          continue;
        }
        if (at.only) continue;
        for (const { table, column } of found) {
          if (column.type === "formula") {
            const reads = tableFormulaPlan(table.columns).reads.get(column.key);
            const keys = new Set(table.columns.map((one) => one.key));
            for (const read of reads ?? [])
              if (keys.has(read)) push(scope, node, read);
          } else if (column.type === "link") {
            // The column's own cells leave such entries out; what is worked
            // out from them does not.
            if (!at.own && (await namesPrivate(scope, column.key)))
              hits.push(at);
            const target = await scopeOf(tableRef(column));
            if (!target?.tables.length) {
              hits.push({ ...at, unreadable: true });
              continue;
            }
            // The column these names are really taken from: a fixed copy's
            // is the first it had when it was published.
            const linked = await linkedNode(node, column.key);
            const named = linked ? await graph.nameKeyOf(linked) : null;
            if (named) push(target, linked, named);
            for (const other of target.tables) {
              const name = other.columns.find((one) =>
                NAME_TYPES.includes(one.type),
              );
              if (name) push(target, linked, name.key);
              else
                for (const one of other.columns)
                  if (one.type === "formula") push(target, linked, one.key);
            }
          } else if (column.type === "lookup") {
            push(scope, node, column.via, true);
            const via = table.columns.find((one) => one.key === column.via);
            push(
              await scopeOf(tableRef(via)),
              await linkedNode(node, column.key),
              column.column,
            );
          } else if (column.type === "rollup") {
            const target = await scopeOf(tableRef(column));
            const from = await linkedNode(node, column.key);
            push(target, from, column.link, true);
            if (column.column != null) push(target, from, column.column);
            if (column.where != null) push(target, from, column.where.key);
          }
        }
      }
      if (!hits.length) return null;
      if (hits[0].own)
        return { reason: hits[0].unreadable ? "unreadable" : "internal" };
      const from = [];
      for (const hit of hits) {
        const label = await labelOf(hit);
        if (label && !from.includes(label)) from.push(label);
      }
      return { reason: "worked-out", ...(from.length ? { from } : {}) };
    }

    /** A column's label as this person may read it, null when they may not. */
    async function labelOf({ scope, key }) {
      if (!scope) return null;
      if (scope === topScope) return top.byKey.get(key)?.label ?? null;
      const node = await graph.nodeAt(scope.ref, top);
      const label = node?.byKey.get(key)?.label;
      return label ? `${label} (${node.title})` : null;
    }

    /** Whether the rows a filter or a sort by `key` keeps or orders give away what stays out. */
    const givesAway = async (key) =>
      (await why(key)) !== null ||
      (top.byKey.get(key)?.type === "link" &&
        (await namesPrivate(topScope, key)));

    return { why, givesAway };
  }

  // --- the one decision -------------------------------------------------------------

  /**
   * What of the table `read` is in the file: the one place that says so.
   * `shows` and the cells of `answer.columns` alone may reach a file; `filter`
   * null keeps no row. `inFile(node)` answers the id a linked table has in
   * the file, or null.
   */
  async function decideTable(request, read) {
    const { tx, actor, state, input } = request;
    const { d, table } = read;
    const customer = input.audience === "customer";
    const graph = createTableGraph({
      tx,
      today: formulaToday(state.now),
      limits,
      icuReady: () => icuReady(tx),
      open: opening(tx, actor, state),
      peopleNames: namesFor(tx),
    });
    const node = graph.top({
      ...(await nodeRows(tx, d)),
      documentId: d.id,
      table,
      behind: read.behind,
      title: d.title,
    });
    const access = await graph.access(node);
    const view = input.view
      ? table.views.find((one) => one.id === input.view)
      : table.views[0];
    if (!view) throw invalid("view");
    const guard = customer ? await sensitivity(tx, graph, node) : null;

    const hides = new Set(input.columns === "view" ? (view.hidden ?? []) : []);
    const omittedOf = new Map();
    const columns = [];
    const hidden = [];
    const omitted = [];
    for (const column of (read.own ?? table).columns) {
      const { key, label } = column;
      const source = node.sources.get(key);
      const closed =
        source?.left === true ||
        access.hidden.includes(key) ||
        (customer && access.closedLinks.includes(key));
      const why = closed
        ? { reason: "owner-only" }
        : customer
          ? await guard.why(key)
          : null;
      if (why) omittedOf.set(key, why);
      if (hides.has(key)) hidden.push(label);
      else if (why) omitted.push({ label, ...why });
      else columns.push(column);
    }
    const keys = new Set(columns.map((column) => column.key));

    const colours = [];
    for (const rule of table.colours ?? []) {
      if (keys.has(rule.key)) colours.push({ ...rule });
      else if (omittedOf.has(rule.key) && !hides.has(rule.key))
        omitted.push({
          label: `Colour by ${node.byKey.get(rule.key).label}`,
          ...omittedOf.get(rule.key),
        });
    }

    // The rows: the view's conditions, all of them or the download is refused.
    const typeOf = (key) =>
      (node.sources.get(key) ?? node.byKey.get(key))?.type ?? null;
    const conditions = (view.filters ?? []).map(({ key, op, value }) => {
      if (op === "empty") return { key, op: "empty" };
      return {
        key,
        op: VIEW_OPS[op],
        value:
          typeOf(key) === "check" && ["true", "false"].includes(value)
            ? value === "true"
            : value,
      };
    });
    for (const { key } of conditions) {
      graph.refuseHidden(access, [key]);
      if (omittedOf.has(key) || (customer && (await guard.givesAway(key))))
        throw new TableRowsError("view-uses-internal", {
          key,
          table: d.title,
          column: node.byKey.get(key)?.label ?? null,
        });
    }
    const people = [
      ...read.columns,
      ...graph
        .personKeys(access)
        .filter((key) => !read.columns.some((column) => column.key === key))
        .map((key) => ({ key, type: "person" })),
    ];
    const filter = filterInPublic(
      resolveFilterMe(conditions, people, actor.id),
      read.behind,
      node,
    );
    let sort = view.sort
      ? { key: view.sort.key, dir: view.sort.desc === true ? "desc" : "asc" }
      : null;
    if (
      sort &&
      (omittedOf.has(sort.key) ||
        access.closedLinks.includes(sort.key) ||
        (customer && (await guard.givesAway(sort.key))))
    )
      sort = null;

    const worked = new Map();
    return {
      read,
      node,
      graph,
      columns,
      keys,
      hidden,
      omitted,
      colours,
      filter,
      sort,
      storeId: node.storeId,
      /** What the row store needs to filter and sort by worked-out columns. */
      async formulas(noSql, { sorted = false } = {}) {
        const named = [
          ...(sorted && sort ? [sort.key] : []),
          ...(filter ?? []).map((item) => item.key),
        ];
        const at = `${noSql}/${sorted}`;
        if (!worked.has(at))
          worked.set(at, await graph.sources(node, named, { noSql }));
        return worked.get(at);
      },
    };
  }

  // --- describing it ------------------------------------------------------------------

  const SHOWS = ["number", "date", "check", "choice", "person"];

  /** When the values of `key` were fixed at publishing, or null while they are live. */
  function fixedAt(node, key, seen = new Set()) {
    if (seen.has(key)) return null;
    seen.add(key);
    const source = node.sources.get(key);
    const at = source?.numbers?.asOf ?? source?.target?.asOf ?? null;
    if (at) return at;
    if (source?.column?.type === "formula")
      for (const read of node.plan.reads.get(key) ?? []) {
        const found = fixedAt(node, read, seen);
        if (found) return found;
      }
    return node.asOf ?? null;
  }

  /** In plain words, where a shown or an added-up value comes from. */
  function sourceWords(node, column, source) {
    if (column.type === "lookup") {
      const via = node.byKey.get(column.via)?.label;
      const label = source.target?.byKey.get(column.column)?.label;
      if (!label) return null;
      return `${label} from ${source.target.title}${via ? `, through ${via}` : ""}`;
    }
    if (column.type !== "rollup") return null;
    const how = ADDED_UP[column.agg] ?? "Added up";
    // The table behind fixed numbers is one its readers may not know of.
    if (!source.target) return `${how} from another table`;
    const label =
      column.column == null
        ? "rows"
        : source.target.byKey.get(column.column)?.label;
    const where =
      column.where == null
        ? null
        : source.target.byKey.get(column.where.key)?.label;
    return `${how} of ${label ?? "rows"} in ${source.target.title}${where ? `, only some rows, by ${where}` : ""}`;
  }

  /** How the cells of `column` read: `{ type, many, options?, tableId? }`. */
  async function showsOf(request, decision, column) {
    const { node, graph } = decision;
    // Drawn for the draft's own column: nothing of Public's type counts.
    const retyped = isRetyped(decision.read.behind, column.key);
    const source = retyped ? undefined : node.sources.get(column.key);
    if (column.type === "link") {
      const target = source?.target
        ? await request.inFile(source.target)
        : null;
      return {
        type: "link",
        many: column.many === true,
        ...(target ? { tableId: target } : {}),
      };
    }
    const type = source?.type ?? column.type;
    const options = source
      ? graph.choicesOf(source).options
      : type === "choice"
        ? column.options
        : undefined;
    return {
      type: SHOWS.includes(type) ? type : "text",
      many: source?.many === true,
      ...(Array.isArray(options) ? { options: [...options] } : {}),
    };
  }

  /** A colour rule as the file reads it: a person by the name in its cells, never an id. */
  async function coloursOf(request, decision) {
    const { node, colours } = decision;
    const out = [];
    for (const rule of colours) {
      // A rule for a person on a column that holds text in Public fits no cell.
      const retyped = decision.read.behind?.retyped.get(rule.key);
      if (retyped?.own.type === "person") continue;
      const type = (node.sources.get(rule.key) ?? node.byKey.get(rule.key))
        .type;
      if (type !== "person" || typeof rule.value !== "string") {
        out.push(rule);
        continue;
      }
      const id = rule.value === "@me" ? request.actor.id : rule.value;
      if (!SUBJECT_ID.test(id)) out.push(rule);
      else {
        const name = (await peopleOf(request.tx, [id])).get(id.toLowerCase());
        if (name) out.push({ ...rule, value: name });
      }
    }
    return out;
  }

  /** The table as a plan says it (`DownloadTable`). */
  async function describeTable(request, decision, noSql) {
    const { node, storeId, filter, read } = decision;
    const columns = [];
    const namesOnly = [];
    for (const column of decision.columns) {
      const source = node.sources.get(column.key);
      const shows = await showsOf(request, decision, column);
      if (shows.type === "link" && !shows.tableId) namesOnly.push(column.label);
      const words = source ? sourceWords(node, column, source) : null;
      const asOf = fixedAt(node, column.key);
      columns.push({
        key: column.key,
        label: column.label,
        type: column.type,
        shows,
        ...(typeof column.unit === "string" ? { unit: column.unit } : {}),
        ...(["sum", "average"].includes(column.total)
          ? { total: column.total }
          : {}),
        ...(column.type === "formula"
          ? {
              formula: formulaWords(
                column.formula,
                (key) => node.byKey.get(key)?.label,
              ),
            }
          : {}),
        ...(words ? { source: words } : {}),
        ...(asOf ? { asOf } : {}),
      });
    }
    let rowCount = 0;
    if (storeId && filter)
      rowCount = (
        await countRows(request.tx, {
          storeId,
          columns: read.columns,
          filter,
          formulas: await decision.formulas(noSql),
        })
      ).n;
    return {
      id: read.d.id,
      title: read.d.title,
      ...(typeof read.table.one === "string" ? { one: read.table.one } : {}),
      columns,
      rowCount,
      colours: await coloursOf(request, decision),
      omitted: decision.omitted,
      hidden: decision.hidden,
      privateAnswers: await privateAnswers(request.tx, decision),
      namesOnly,
    };
  }

  /** How many private answers stay out; someone who reads only what is published learns of none. */
  async function privateAnswers(tx, { read, storeId }) {
    if (!storeId || read.publicationId) return 0;
    const { rows } = await tx.query(
      "SELECT count(*)::int AS private_answers FROM table_rows WHERE store_id=$1::uuid AND private_answer",
      [storeId],
    );
    return Number(rows[0]?.private_answers ?? 0);
  }

  // --- one request ------------------------------------------------------------------------

  /**
   * The tables of the file and each one's decision, made once a request.
   * `ids` are the file's tables in order; `readTable(id)` is null for one this
   * person cannot open, which is then not in the file.
   */
  async function requestOf(tx, actor, state, input, ids, known = null) {
    const reads = new Map(known ? [[known.d.id, known]] : []);
    const decisions = new Map();
    const published = new Map();
    if (ids.length > 1)
      for (const row of (
        await tx.query(
          "SELECT id, published_as FROM documents WHERE id = ANY($1::uuid[])",
          [ids],
        )
      ).rows)
        published.set(row.id, row.published_as);
    else published.set(ids[0], known?.d.publishedAs ?? null);
    const request = {
      tx,
      actor,
      state,
      input,
      async readTable(id) {
        if (!reads.has(id)) {
          let read = null;
          try {
            read = await readable(tx, actor, state, id);
          } catch (error) {
            if (!(error instanceof StoreError && error.code === "not-found"))
              throw error;
          }
          reads.set(id, read);
        }
        return reads.get(id);
      },
      async decided(id) {
        if (!decisions.has(id)) {
          const read = await request.readTable(id);
          decisions.set(id, read ? await decideTable(request, read) : null);
        }
        return decisions.get(id);
      },
      async inFile(node) {
        const names = [node.documentId, ...node.aliases];
        const id = ids.find(
          (one) =>
            names.includes(one) ||
            (published.get(one) && names.includes(published.get(one))),
        );
        return id && (await request.readTable(id)) ? id : null;
      },
    };
    return request;
  }

  /** The tables of a workbook, in its order. */
  const tablesOf = async (tx, id) =>
    (await tx.documents.ownedTables(id)).map((row) => row.id);

  /** The plan and each table's decision, for whoever `actor` is in this transaction. */
  async function planned(tx, actor, state, { kind, documentId, input }, noSql) {
    let read;
    let ids;
    if (kind === "workbook") {
      read = await opened(tx, actor, state, documentId, ["workbook"]);
      await mayDownload(tx, actor, state, read);
      ids = await tablesOf(tx, documentId);
    } else {
      read = await readable(tx, actor, state, documentId);
      await mayDownload(tx, actor, state, read);
      ids = [documentId];
    }
    const request = await requestOf(
      tx,
      actor,
      state,
      input,
      ids,
      kind === "table" ? read : null,
    );
    const tables = [];
    const decisions = [];
    for (const id of ids) {
      const decision = await request.decided(id);
      if (!decision) continue;
      decisions.push(decision);
      tables.push(await describeTable(request, decision, noSql));
    }
    const asOf = new Date(state.now).toISOString();
    return {
      read,
      decisions,
      plan: {
        kind,
        id: read.d.id,
        title: read.d.title,
        format: input.format,
        audience: input.audience,
        columns: input.columns,
        asOf,
        fileName: fileNameOf(read.d.title, asOf, input.format),
        tables,
      },
    };
  }

  // --- the rows ----------------------------------------------------------------------------

  async function peopleOf(tx, ids) {
    const wanted = [
      ...new Set(
        ids
          .filter((id) => typeof id === "string" && SUBJECT_ID.test(id))
          .map((id) => id.toLowerCase()),
      ),
    ];
    const names = new Map();
    if (!wanted.length) return names;
    for (const one of (await tx.comments.peopleNames({
      tenantId,
      ids: wanted,
    })) ?? [])
      if (typeof one?.displayName === "string")
        names.set(String(one.id).toLowerCase(), one.displayName);
    return names;
  }

  /** The same by plain id, as a graph and `drawn` take names. */
  const namesFor = (tx) => async (ids) =>
    Object.fromEntries(await peopleOf(tx, ids));

  /** `rows` without the link entries that must not carry their row's name. */
  async function withoutPrivateNames(tx, { node, storeId }, rows) {
    const links = node.columns
      .filter((column) => column.type === "link")
      .map((column) => column.key);
    if (!links.length || !rows.length) return rows;
    const { rows: found } = await tx.query(
      `SELECT l.row_id, l.column_key, l.target_row_id AS withheld_row_id
         FROM table_links l
         LEFT JOIN table_rows r ON r.store_id=l.target_store_id AND r.id=l.target_row_id
        WHERE l.store_id=$1::uuid AND l.row_id = ANY($2::uuid[])
          AND l.column_key = ANY($3::text[]) AND ${WITHHELD}`,
      [storeId, rows.map((row) => row.id), links],
    );
    if (!found.length) return rows;
    const gone = new Set(
      found.map((r) => `${r.row_id}/${r.column_key}/${r.withheld_row_id}`),
    );
    return rows.map((row) => {
      const cells = { ...row.cells };
      for (const key of links)
        if (Array.isArray(cells[key]))
          cells[key] = cells[key].filter(
            (entry) => !gone.has(`${row.id}/${key}/${entry?.id}`),
          );
      return { ...row, cells };
    });
  }

  /** Those of `ids` that are rows of the file: kept by the same decision as that table's own rows. */
  async function keptRows(tx, decision, ids, noSql) {
    const { storeId, filter, read } = decision;
    const kept = new Set();
    if (!storeId || !filter) return kept;
    if (!filter.length)
      return new Set(
        (await rowsById(tx, { storeId, keys: [], rowIds: ids })).keys(),
      );
    // No room for one more condition: the names stay, without their rows.
    if (filter.length >= MAX_FILTERS) return kept;
    let key = "fileRow";
    while (decision.node.byKey.has(key)) key += "s";
    const own = await decision.formulas(noSql);
    for (let i = 0; i < ids.length; i += PAGE_MAX) {
      const some = ids.slice(i, i + PAGE_MAX);
      const formulas = new Map([
        ...own,
        [
          key,
          {
            key,
            kind: "number",
            reads: [],
            values: {
              ids: some,
              v: some.map(() => 1),
              e: some.map(() => null),
              vs: null,
            },
          },
        ],
      ]);
      const page = await readPage(tx, {
        storeId,
        columns: read.columns,
        filter: [...filter, { key, op: "is", value: 1 }],
        limit: PAGE_MAX,
        formulas,
      });
      for (const row of page.rows) kept.add(row.id);
    }
    return kept;
  }

  /** One page's rows as the file takes them: only the decision's columns, never another cell. */
  async function cellsOf(request, decision, found, noSql) {
    const { tx } = request;
    const { node, graph, columns } = decision;
    const rows = await withoutHidden(
      tx,
      decision.read.behind,
      decision.storeId,
      await withoutPrivateNames(tx, decision, found),
    );
    const answered = await drawn(
      decision.read.behind,
      node,
      await graph.answered(
        {
          node,
          keys: columns
            .map((column) => column.key)
            .filter(
              (key) => !PLAIN_COLUMN_TYPES.includes(node.byKey.get(key).type),
            ),
        },
        rows,
        { noSql },
      ),
      namesFor(tx),
    );
    const shows = new Map();
    for (const column of columns)
      shows.set(column.key, await showsOf(request, decision, column));

    const names = await peopleOf(
      tx,
      columns
        .filter((column) => shows.get(column.key).type === "person")
        .flatMap((column) => answered.flatMap((cells) => cells[column.key])),
    );
    // A link leads to a row only when that row is in the file too.
    const kept = new Map();
    for (const column of columns) {
      const { tableId } = shows.get(column.key);
      if (!tableId) continue;
      if (!kept.has(tableId)) kept.set(tableId, new Set());
      for (const cells of answered)
        for (const entry of [cells[column.key] ?? []].flat())
          if (entry?.id && entry.deleted !== true)
            kept.get(tableId).add(entry.id);
    }
    for (const [tableId, ids] of kept)
      if (ids.size)
        kept.set(
          tableId,
          await keptRows(tx, await request.decided(tableId), [...ids], noSql),
        );

    const one = (value, { type, tableId }) => {
      if (value === undefined || value === null || value === "") return null;
      if (type === "link") {
        if (typeof value !== "object") return { text: String(value) };
        const text = typeof value.text === "string" ? value.text : "";
        if (tableId && value.id && kept.get(tableId).has(value.id))
          return { text, rowId: value.id };
        // No name and no row to lead to (a deleted row in a published copy): nothing to write.
        return text === "" ? null : { text };
      }
      if (typeof value === "object") {
        // A cell that does not fit its column shows what was typed; an error nothing.
        if (typeof value.error === "string") return null;
        const typed = value.v;
        return ["string", "number", "boolean"].includes(typeof typed)
          ? typed
          : null;
      }
      if (type === "person")
        return names.get(String(value).toLowerCase()) ?? UNKNOWN_PERSON;
      return value;
    };
    return rows.map((row, i) => ({
      id: row.id,
      cells: Object.fromEntries(
        columns.map((column) => {
          const how = shows.get(column.key);
          const value = answered[i][column.key];
          if (!how.many)
            return [
              column.key,
              one(Array.isArray(value) ? value[0] : value, how),
            ];
          // One error for the whole cell is an empty cell, not a list.
          if (isPlain(value) && typeof value.error === "string")
            return [column.key, null];
          return [
            column.key,
            [value ?? []]
              .flat()
              .map((item) => one(item, how))
              .filter((item) => item !== null),
          ];
        }),
      ),
    }));
  }

  // --- transactions -------------------------------------------------------------------------

  async function reading(given, run) {
    const attempt = (noSql) =>
      c.store.read(async (tx) => {
        const state = await c.authenticate(tx, given, { deferred: true });
        return run(tx, state.actor, state, noSql);
      });
    try {
      try {
        return await attempt(false);
      } catch (error) {
        if (!overflowed(error)) throw error;
        return await attempt(true);
      }
    } catch (error) {
      throw rowsCause(error);
    }
  }

  function idOf(value) {
    try {
      return requireUuid(value).toLowerCase();
    } catch {
      throw notFound();
    }
  }

  /** The switch as `GET` and `PUT` answer it, with the tag a change needs. */
  function settingAnswer({ documentId, top, mayTake, mayChange, version }) {
    return {
      value: {
        documentId,
        downloadAllowed: top.allowed,
        mayDownload: mayTake,
        mayChange,
      },
      // A table inside another document has nothing of its own to change.
      etag: top.owned
        ? null
        : preconditions.aggregateEtag({
            tenantId,
            kind: "asset-access",
            id: documentId,
            version: version ?? top.version,
          }),
    };
  }
  /** Whether the policy lets this person do `action`; anything but a plain refusal is thrown. */
  function allows(read, actor, state, action, operation, id = read.d.id) {
    try {
      c.decide(
        read.f,
        actor,
        state.now,
        action,
        { kind: "document", id },
        operation,
      );
      return true;
    } catch (error) {
      if (
        error instanceof StoreError &&
        ["not-found", "owned-by-parent"].includes(error.code)
      )
        return false;
      throw error;
    }
  }

  return Object.freeze({
    /** What a file of this table or workbook would hold (`DownloadPlan`). Nothing is kept. */
    async plan({ actor: given, kind, documentId, input: body }) {
      const id = idOf(documentId);
      const input = downloadInput(body, { kind });
      return reading(
        given,
        async (tx, actor, state, noSql) =>
          (
            await planned(
              tx,
              actor,
              state,
              { kind, documentId: id, input },
              noSql,
            )
          ).plan,
      );
    },

    /**
     * One page of a table's rows as the file takes them, at most 200:
     * `{ rows, nextCursor }`. `workbook` names the workbook the file is of,
     * whose tables the links may then lead into.
     */
    async rows({ actor: given, documentId, input: body }) {
      const id = idOf(documentId);
      const input = downloadInput(body, { kind: "table", rows: true });
      return reading(given, async (tx, actor, state, noSql) => {
        let ids = [id];
        if (input.workbook) {
          const holder = await opened(tx, actor, state, input.workbook, [
            "workbook",
          ]);
          await mayDownload(tx, actor, state, holder);
          ids = await tablesOf(tx, input.workbook);
          if (!ids.includes(id)) throw notFound();
        }
        const read = await readable(tx, actor, state, id);
        await mayDownload(tx, actor, state, read);
        const request = await requestOf(tx, actor, state, input, ids, read);
        const decision = await request.decided(id);
        // Only now the cursor: a right lost since the last page is told first.
        const binding = {
          purpose: CURSOR_PURPOSE,
          context: cursorContextFromActor(actor, {
            tenantId,
            policyVersion: String(tx.policyEpoch),
          }),
          filters: {
            table: id,
            workbook: input.workbook,
            revision: revisionOf(read),
            format: input.format,
            columns: input.columns,
            audience: input.audience,
            view: input.view,
          },
          limit: 1,
        };
        const after =
          input.cursor === null
            ? null
            : codec.decode(input.cursor, binding).position;
        if (!decision.storeId || !decision.filter)
          return { rows: [], nextCursor: null };
        const page = await readPage(tx, {
          storeId: decision.storeId,
          columns: read.columns,
          filter: decision.filter,
          sort: decision.sort,
          after,
          limit: PAGE_MAX,
          formulas: await decision.formulas(noSql, { sorted: true }),
        });
        return {
          rows: await cellsOf(request, decision, page.rows, noSql),
          nextCursor: page.next
            ? codec.encode({ ...binding, position: page.next })
            : null,
        };
      });
    },

    /**
     * The plan of a download being recorded, inside the caller's transaction
     * (export-records.mjs), decided there again: what was read (`read`) and
     * the evidence kept with the record. Labels, keys and counts, no cell.
     */
    async planIn(tx, { actor, state, documentId, input: body }) {
      // Read as the person first: a document they cannot open answers as one
      // that does not exist, whatever its kind and whatever was asked.
      const { kind } = (await opened(tx, actor, state, documentId, null)).d;
      if (!["table", "workbook"].includes(kind)) throw invalid("kind");
      const input = downloadInput(body, { kind });
      // No second try inside a write: every formula is worked out here at once.
      const { read, plan, decisions } = await planned(
        tx,
        actor,
        state,
        { kind, documentId, input },
        true,
      );
      return {
        read,
        evidence: {
          kind,
          columns: plan.columns,
          ...(input.view ? { view: input.view } : {}),
          asOf: plan.asOf,
          tables: plan.tables.map((table, i) => ({
            id: table.id,
            title: table.title,
            revisionId: decisions[i].read.revisionId,
            publicationId: decisions[i].read.publicationId,
            rowCount: table.rowCount,
            columns: table.columns.map(({ key, label }) => ({ key, label })),
            omitted: table.omitted,
            hidden: table.hidden,
            privateAnswers: table.privateAnswers,
          })),
        },
      };
    },

    /** Whether a document's tables may be downloaded, for anyone who can open it. */
    async setting({ actor: given, documentId }) {
      const id = idOf(documentId);
      return reading(given, async (tx, actor, state) => {
        const read = await opened(tx, actor, state, id, HOLDERS);
        const top = await topmostOf(tx, id);
        const mayChange = allows(
          read,
          actor,
          state,
          "table.download.manage",
          {},
        );
        return settingAnswer({
          documentId: id,
          top,
          mayChange,
          mayTake:
            read.d.kind === "table" || read.d.kind === "workbook"
              ? allows(read, actor, state, "table.download", {
                  downloadAllowed: top.allowed,
                  ...(read.publicationId
                    ? { publicationId: read.publicationId }
                    : {}),
                })
              : // A chart may stand inside a document: its owners are that one's.
                top.allowed ||
                allows(read, actor, state, "table.download.manage", {}, top.id),
        });
      });
    },

    /**
     * Allows or stops downloads by people who do not own the document. Kept
     * with its sharing setting, under the same `asset-access` If-Match, with
     * an audit row and a `document.changed` event.
     */
    async setSetting({ actor: given, documentId, input, ifMatch, requestId }) {
      const id = idOf(documentId);
      if (
        !isPlain(input) ||
        Object.keys(input).length !== 1 ||
        typeof input.downloadAllowed !== "boolean"
      )
        throw invalid("downloadAllowed");
      const audit = commandAudit(
        given,
        DOWNLOAD_SETTING_AUDIT_ACTION,
        requestId,
      );
      return c.store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, given);
          const actor = state.actor ?? given;
          const read = await opened(tx, actor, state, id, HOLDERS);
          const resource = { kind: "document", id };
          try {
            c.decide(
              read.f,
              actor,
              state.now,
              "table.download.manage",
              resource,
              {},
            );
          } catch (error) {
            // They can open it, so they may know it is not theirs to change.
            if (error instanceof StoreError && error.code === "not-found")
              throw new StoreError("forbidden");
            throw error;
          }
          // Before the tag: a table inside another document never had one.
          preconditions.validateIfMatch(ifMatch);
          await c.refresh(tx, actor, state);
          const top = await topmostOf(tx, id);
          if (top.owned) throw new StoreError("owned-by-parent");
          preconditions.requireIfMatch({
            ifMatch,
            tenantId,
            kind: "asset-access",
            id,
            lockedVersion: top.version,
          });
          tx.policyWrite();
          const { rows } = await tx.query(
            `INSERT INTO asset_access (document_id, tenant_id, version, download_allowed) VALUES ($1,$2,2,$3)
             ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, download_allowed=EXCLUDED.download_allowed, updated_at=clock_timestamp()
             RETURNING version`,
            [id, tenantId, input.downloadAllowed],
          );
          const version = String(rows[0].version);
          await tx.audit.append({
            ...audit,
            resourceId: id,
            resourceVersion: version,
            details: {
              downloadAllowed: input.downloadAllowed,
              before: top.allowed,
            },
          });
          tx.outbox.enqueue({
            type: "document.changed",
            resourceId: id,
            requestId: audit.requestId,
          });
          return settingAnswer({
            documentId: id,
            top: { ...top, allowed: input.downloadAllowed },
            mayTake: true,
            mayChange: true,
            version,
          });
        },
        { policyMutation: true },
      );
    },
  });
}
