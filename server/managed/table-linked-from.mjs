import { tableRef } from "./table-links.mjs";
import { StoreError } from "./store-errors.mjs";
import { showsAnswers } from "./table-answer-scope.mjs";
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

/**
 * The tables whose definition may name `documentId`, this one included:
 * `[{ id, place }]`, `place` the document in Public that a draft was
 * published as. Neither says that the person may open it.
 */
async function tablesNaming(tx, { tenantId, documentId }) {
  const { rows } = await tx.query(
    `SELECT d.id, d.published_as AS place
       FROM public.documents d
       JOIN public.revisions r ON r.id = d.head_revision_id AND r.document_id = d.id
       JOIN public.subjects u ON u.id = d.owner_id
      WHERE u.tenant_id = $1::uuid AND d.kind = 'table' AND d.deleted_at IS NULL
        AND position(convert_to($2, 'UTF8') IN r.source_bytes) > 0
      ORDER BY r.created_at DESC, d.id
      LIMIT $3`,
    [tenantId, `ws/${documentId}`, LINKED_FROM_LIMITS.tables],
  );
  return rows.map(({ id, place = null }) => ({ id, place }));
}

/** The table as this person may open it, else null; `options` as `nodeAt` takes them. */
async function openNode(graph, id, options) {
  try {
    return await graph.nodeAt(id, null, options);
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
 * Of `found` (`tablesNaming`) the tables this person may open whose link
 * columns name the table `documentId`, one list a table, in that order:
 * `[{ source, links, inDraft, published? }]`. A draft and its place in Public
 * are two documents of one table, and a fixed copy in Public has rows of its
 * own: whoever may open the draft gets each column from there, whichever was
 * saved last. The place comes after it, only with the columns that link here in it
 * and not in the draft (`inDraft`: the draft has others). Who cannot open the
 * draft gets the place for it (`opening` in table-row-services.mjs).
 * A draft's `published`, `{ id, keys }`, is its place and the link columns
 * here that it has too, only when this person may open the place as well.
 * `skips(source)` leaves a document out before it stands for the other one.
 */
async function* openTables(graph, found, documentId, skips = () => false) {
  const rest = new Map(found.map((one) => [one.id, one]));
  const listed = new Set();
  for (const first of found) {
    if (!rest.delete(first.id)) continue;
    const table = [first];
    for (const one of table)
      for (const other of rest.values())
        if (other.place === one.id || one.place === other.id) {
          rest.delete(other.id);
          table.push(other);
        }
    const entries = [];
    /** Lists `id` after its drafts; answers the link columns any of them has. */
    const list = async (id) => {
      const keys = new Set();
      for (const draft of table.filter(({ place }) => place === id))
        for (const key of await list(draft.id)) keys.add(key);
      const source = await openNode(graph, id, { itself: true });
      if (!source || listed.has(source.documentId) || skips(source))
        return keys;
      // A closed draft answers its place, which has its own turn.
      if (
        source.documentId !== id &&
        table.some((one) => one.id === source.documentId)
      )
        return keys;
      listed.add(source.documentId);
      const links = source.columns.filter(
        (column) => column.type === "link" && tableRef(column) === documentId,
      );
      // Only a document that answered as itself is named: a closed one gives its place.
      for (const entry of source.documentId === id ? entries : [])
        if (
          table.some(
            (one) => one.id === entry.source.documentId && one.place === id,
          )
        )
          entry.published = { id, keys: new Set(links.map(({ key }) => key)) };
      const more = links.filter(({ key }) => !keys.has(key));
      if (more.length)
        entries.push({ source, links: more, inDraft: keys.size > 0 });
      for (const { key } of links) keys.add(key);
      return keys;
    };
    const last = table.find(
      ({ place }) => !table.some((one) => one.id === place),
    );
    if (last) await list(last.id);
    yield entries;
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
  const itself = [documentId, ...except];
  const others = found.value.filter(({ id }) => !itself.includes(id));
  for await (const entries of openTables(graph, others, documentId))
    for (const { source, inDraft } of entries) {
      const same = [source.documentId, ...source.aliases];
      if (inDraft || same.some((id) => itself.includes(id))) continue;
      out.push({ documentId: source.documentId, title: source.title });
    }
  return out;
}

/**
 * `[{ table: { id, title }, publishedTableId?, key, label, columns: [{ key,
 * label, type, options? }], count?, rows?: [{ id, name }] }]`, one per link
 * column, `count` and `rows` only with a `rowId`. `publishedTableId` is the
 * draft's place in Public, which an "Add up" column may name instead: only
 * where this person may open it and it has the same link column.
 * `graph.nodeAt` answers only tables this person can open, so a closed one is
 * not mentioned; a table where people see their own rows only is left out.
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
  for await (const entries of openTables(
    graph,
    found.value,
    node.documentId,
    (source) => source.table.rows?.own === true,
  ))
    for (const { source, links, published } of entries) {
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
                  answers: source.answers,
                })
              : { count: 0, rows: [] };
        out.push({
          table: { id: source.documentId, title: source.title },
          ...(published?.keys.has(link.key)
            ? { publishedTableId: published.id }
            : {}),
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
 * cells now read "…, deleted". DG-590: a private form answer counts only for
 * somebody who sees it there. 0 also when counting ran out of time: the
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
    if (!linking) continue;
    count += naming.count;
    // DG-590: form answers only for somebody who sees them in that table.
    if (
      source.storeId === naming.storeId &&
      showsAnswers(tx, naming.storeId, source.answers, naming.moved)
    )
      count += naming.answers;
  }
  return count;
}
