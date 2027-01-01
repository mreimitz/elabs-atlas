import { tableRef } from "./table-links.mjs";
import { StoreError } from "./store-errors.mjs";
import { rowsLinkingTo, rowsNaming } from "./table-rows.mjs";

/**
 * DG-586: the other direction of a link column: which tables' link columns
 * name this table (what an "Add up" column can add up), and, for one row,
 * which of their rows link to it (what the opened row lists).
 */
export const LINKED_FROM_LIMITS = Object.freeze({
  /** Tables opened whose definition names this one, the last changed first. */
  tables: 40,
  /** Link columns answered. */
  links: 40,
  /** Rows answered of one link column; `count` counts all of them. */
  rows: 100,
  /** Time for finding the tables. */
  timeMs: 2_000,
});

/** The tables whose definition may name `documentId`, this one included. */
async function tablesNaming(tx, { tenantId, documentId }) {
  const { rows } = await tx.query(
    `SELECT d.id
       FROM public.documents d
       JOIN public.revisions r ON r.id = d.head_revision_id AND r.document_id = d.id
       JOIN public.subjects u ON u.id = d.owner_id
      WHERE u.tenant_id = $1::uuid AND d.kind = 'table' AND d.deleted_at IS NULL
        AND position(convert_to($2, 'UTF8') IN r.source_bytes) > 0
      ORDER BY r.created_at DESC, d.id
      LIMIT $3`,
    [tenantId, `ws/${documentId}`, LINKED_FROM_LIMITS.tables],
  );
  return rows.map((row) => row.id);
}

/** The table as this person may open it, else null. */
async function openNode(graph, id) {
  try {
    return await graph.nodeAt(id);
  } catch (error) {
    // One table whose access is too large to decide is passed over, as findOffers does.
    if (
      error instanceof StoreError &&
      error.code === "unavailable" &&
      error.cause?.code === "capacity-exceeded"
    )
      return null;
    throw error;
  }
}

/**
 * The tables of `ids` this person may open whose link columns name the table
 * `documentId`, each once: `{ source, links }`. A draft and its place in
 * Public are two documents that are one table (`aliases` in table-links.mjs):
 * whichever of them is met first with such a column stands for both, and who
 * may open only one of them gets that one (DG-588, `opening` in
 * table-row-services.mjs).
 */
async function* openTables(graph, ids, documentId) {
  const seen = new Set();
  for (const id of ids) {
    const source = await openNode(graph, id);
    if (!source) continue;
    const same = [source.documentId, ...source.aliases];
    if (same.some((one) => seen.has(one))) continue;
    const links = source.columns.filter(
      (column) => column.type === "link" && tableRef(column) === documentId,
    );
    if (!links.length) continue;
    for (const one of same) seen.add(one);
    yield { source, links };
  }
}

/**
 * The other tables this person can open whose link columns name the table
 * `documentId`: `[{ documentId, title }]`, what taking it away leaves
 * without its rows.
 */
export async function tablesLinkingTo(
  tx,
  { tenantId, documentId, except = [], graph },
) {
  const found = await tx.bounded(LINKED_FROM_LIMITS.timeMs, () =>
    tablesNaming(tx, { tenantId, documentId }),
  );
  if (!found.finished) throw new StoreError("unavailable");
  const out = [];
  for await (const { source } of openTables(graph, found.value, documentId)) {
    const same = [source.documentId, ...source.aliases];
    if (same.some((id) => id === documentId || except.includes(id))) continue;
    out.push({ documentId: source.documentId, title: source.title });
  }
  return out;
}

/**
 * `[{ table: { id, title }, key, label, columns: [{ key, label, type,
 * options? }], count?, rows?: [{ id, name }] }]`, one per link column, `count`
 * and `rows` only with a `rowId`. `graph.nodeAt` answers only tables this
 * person can open, so a closed one is not mentioned; a table where people
 * see their own rows only is left out.
 */
export async function findLinkedFrom(
  tx,
  { tenantId, node, graph, rowId = null },
) {
  const found = await tx.bounded(LINKED_FROM_LIMITS.timeMs, () =>
    tablesNaming(tx, { tenantId, documentId: node.documentId }),
  );
  // Out of time is said as such: an empty answer would say nothing links here.
  if (!found.finished) throw new StoreError("unavailable");
  const out = [];
  for await (const { source, links } of openTables(
    graph,
    found.value,
    node.documentId,
  )) {
    if (source.table.rows?.own === true) continue;
    const columns = await graph.readableColumns(source);
    for (const link of links) {
      if (out.length === LINKED_FROM_LIMITS.links) return out;
      const linking =
        rowId === null
          ? null
          : source.storeId && node.storeId
            ? await rowsLinkingTo(tx, {
                storeId: node.storeId,
                sourceStoreId: source.storeId,
                linkKey: link.key,
                rowId,
                keys: await graph.nameCells(source),
                limit: LINKED_FROM_LIMITS.rows,
              })
            : { count: 0, rows: [] };
      out.push({
        table: { id: source.documentId, title: source.title },
        key: link.key,
        label: link.label,
        columns,
        ...(linking
          ? {
              count: linking.count,
              rows: await graph.namedRows(source, linking.rows),
            }
          : {}),
      });
    }
  }
  return out;
}

/**
 * How many rows still name one of the rows just deleted (`rowIds`), in the
 * tables this person can open: what a delete says, so the person knows whose
 * cells now read "…, deleted". 0 also when counting ran out of time: the
 * delete is done and is never refused for the count. `graphOf()` answers the
 * table's graph; it is not asked when no row names them.
 */
export async function countRowsNaming(
  tx,
  { documentId, storeId, rowIds, graphOf },
) {
  const found = await tx.bounded(LINKED_FROM_LIMITS.timeMs, () =>
    rowsNaming(tx, { storeId, rowIds, limit: LINKED_FROM_LIMITS.tables }),
  );
  if (!found.finished) return 0;
  if (!found.value.length) return 0;
  const { graph } = await graphOf();
  let count = 0;
  for (const naming of found.value) {
    const source = await openNode(graph, naming.documentId);
    if (!source || source.table.rows?.own === true) continue;
    // A column that links here no more keeps its old entries for its undo.
    const linking = source.columns.some(
      (column) =>
        column.type === "link" &&
        naming.keys.includes(column.key) &&
        tableRef(column) === documentId,
    );
    if (linking) count += naming.count;
  }
  return count;
}
