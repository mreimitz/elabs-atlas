import { StoreError } from "./store-errors.mjs";
import { createServiceContext } from "./service-context.mjs";
import { requireUuid } from "./facts.mjs";
import { draftAccess, effectiveDocumentAccess } from "./policy.mjs";
import { ROWS_PER_CALL, TableRowsError } from "./table-rows.mjs";

/**
 * DG-594: a table in the Trash and its links (RS-45 remaining areas, section
 * 2: "Deleted tables wait in the Trash like any asset; restoring brings back
 * their connections where the other tables still exist, otherwise the names
 * as text"; contract, section 4.2: a link cell keeps the text as typed
 * beside each row id).
 *
 * The rule, over the whole life of a table:
 *
 * - Deleting a table (the document routes, MCP `diagram_trash`) moves its
 *   document to the Trash and touches nothing of its row store: its rows, its
 *   change log, its own link entries and other tables' link entries into it
 *   are all kept. A write is refused there (the row store's guard reads
 *   `deleted_at`), and a read of its rows is not-found (document.read).
 * - While it is in the Trash, a link into it shows no row of it: the link
 *   resolves as text (`resolveLinks`), for every reader.
 * - Restoring it (restore-deleted, MCP `deleted_restore`, or its folder's
 *   restore) brings the document back and writes nothing here: its own links
 *   resolve again where the other table is live and the reader may open it,
 *   and other tables' links into it resolve again. A link whose other table
 *   was purged meanwhile has no entry any more (trash-purge.mjs, `unlink`):
 *   its cell keeps the linked row's name as text.
 * - The purge removes the row store for good (rows, changes, its own link
 *   entries, and kept tables' entries into it); kept tables' cells are not
 *   rewritten, so their text stays.
 *
 * `resolveLinks` is where every link read decides what it may show. No route
 * reads link cells before DG-586 (links): this module is that read's rule,
 * and the row services call it then.
 */

/**
 * SQL that is true while the store `storeExpr` exists and its table is not
 * in the Trash. Every read that crosses from one table into another (a link
 * sort, a lookup) joins its target through this.
 */
export function liveStoreSql(storeExpr) {
  return `EXISTS (SELECT 1 FROM table_stores lts JOIN documents ld ON ld.id=lts.document_id WHERE lts.id=${storeExpr} AND ld.deleted_at IS NULL)`;
}

const LINKS_SQL = `SELECT l.row_id::text AS row_id, l.column_key, l.target_row_id::text AS target_row_id,
  ts.document_id::text AS target_document_id, (d.deleted_at IS NULL) AS table_live,
  EXISTS (SELECT 1 FROM table_rows tr WHERE tr.store_id=l.target_store_id AND tr.id=l.target_row_id AND NOT tr.private_answer) AS row_live
 FROM table_links l
 JOIN table_stores ts ON ts.id=l.target_store_id
 JOIN documents d ON d.id=ts.document_id
 WHERE l.store_id=$1::uuid AND l.row_id=ANY($2::uuid[]) AND ${liveStoreSql("$1::uuid")}
 ORDER BY l.row_id, l.column_key, l.target_row_id`;

/**
 * The link entries of `rowIds` in the store `storeId`, each decided:
 * `{ rowId, columnKey, targetRowId, shown: true, targetDocumentId }` when the
 * other table is live (not in the Trash), the linked row exists (and is no
 * private answer) and `mayOpen(targetDocumentId)` says the reader may open
 * that table; else `{ rowId, columnKey, targetRowId, shown: false }`, the
 * cell's text as typed. `why: "row-deleted"` is added only when the reader
 * may open the other table and its row is gone, so a table the reader may
 * not open, or one in the Trash, is never told apart from any other text.
 * A link whose entry is gone (its table purged) is absent: its cell is text.
 *
 * `mayOpen` is required and asked once per live table; the answer never
 * holds a row of another table. A store whose own table is in the Trash
 * answers no entries.
 */
export async function resolveLinks(db, { storeId, rowIds, mayOpen }) {
  const store = requireUuid(storeId);
  if (typeof mayOpen !== "function")
    throw new TableRowsError("invalid-input", { reason: "mayOpen" });
  if (
    !Array.isArray(rowIds) ||
    rowIds.length > ROWS_PER_CALL ||
    new Set(rowIds).size !== rowIds.length
  )
    throw new TableRowsError("invalid-input", { reason: "rowIds" });
  if (!rowIds.length) return [];
  rowIds.forEach((id) => requireUuid(id));
  const { rows } = await db.query(LINKS_SQL, [store, rowIds]);
  const open = new Map();
  const links = [];
  for (const row of rows) {
    let may = false;
    if (row.table_live) {
      if (!open.has(row.target_document_id))
        open.set(
          row.target_document_id,
          (await mayOpen(row.target_document_id)) === true,
        );
      may = open.get(row.target_document_id);
    }
    const link = {
      rowId: row.row_id,
      columnKey: row.column_key,
      targetRowId: row.target_row_id,
    };
    if (may && row.row_live)
      links.push({
        ...link,
        shown: true,
        targetDocumentId: row.target_document_id,
      });
    else if (may) links.push({ ...link, shown: false, why: "row-deleted" });
    else links.push({ ...link, shown: false });
  }
  return links;
}

const DENIED = ["not-found", "forbidden"];

/**
 * Whether `actor` may read the rows of the table `documentId`: document.read
 * on its head, read as a draft (the row services' rule, table-row-services.mjs
 * `readable`). A table in the Trash, of another kind, or refused is false.
 */
export async function mayReadRows(c, tx, actor, state, documentId) {
  const resource = { kind: "document", id: documentId };
  try {
    const f = await c.load(tx, actor, state, "document.read", resource);
    const d = f.documents?.[documentId];
    if (!d || d.kind !== "table" || d.deletedAt) return false;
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
    return draftAccess(access, d, actor.id) !== null;
  } catch (error) {
    if (error instanceof StoreError && DENIED.includes(error.code))
      return false;
    throw error;
  }
}

/**
 * The link reads of the row services, decided server-side:
 * `linksOf({ actor, documentId, rowIds })` reads the table as `actor` (a
 * table the actor may not read, or one in the Trash, is not-found) and
 * answers `{ documentId, links }` by `resolveLinks`, each other table
 * decided as `mayReadRows` for the same actor.
 */
export function createTableTrashServices(config) {
  const c = config.context ?? createServiceContext(config);
  const tenantId = c.settings.tenantId;
  return Object.freeze({
    async linksOf({ actor: given, documentId, rowIds }) {
      requireUuid(documentId);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, given, { deferred: true });
        const actor = state.actor;
        if (!(await mayReadRows(c, tx, actor, state, documentId)))
          throw new StoreError("not-found");
        const { rows } = await tx.query(
          "SELECT id FROM table_stores WHERE document_id=$1::uuid AND tenant_id=$2::uuid",
          [documentId, tenantId],
        );
        if (!rows.length) return { documentId, links: [] };
        const links = await resolveLinks(tx, {
          storeId: rows[0].id,
          rowIds,
          mayOpen: (id) => mayReadRows(c, tx, actor, state, id),
        });
        return { documentId, links };
      });
    },
  });
}
