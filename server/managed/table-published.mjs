/**
 * DG-588: whose rows a table shows, once tables go to Public.
 *
 * A table's own rows are its own store (`table_stores.document_id`), read
 * first by every caller. A table without one may still show rows:
 *
 * - `moved`: a draft whose table moved to Public. The one store now belongs
 *   to the published document (`documents.published_as`), so the draft shows
 *   and changes those rows, under the published table's row rights. While
 *   the published document is in the Trash they are the draft's alone; it
 *   is never purged before its draft (`documents_published_as_fkey`).
 * - `copy`: a published fixed copy (migration 174). Its rows are never
 *   changed; only the copy of an approved publication counts, never one
 *   that waits for its approval.
 */
const BEHIND = `SELECT s.id, s.kind, s.document_id, s.created_at, s.source_store_id, o.deleted_at IS NOT NULL AS in_trash, s.shown_columns
    FROM documents d JOIN documents o ON o.id=d.published_as JOIN table_stores s ON s.document_id=o.id
   WHERE d.id=$1::uuid AND s.kind='table' AND s.tenant_id=$2::uuid
  UNION ALL
  SELECT s.id, s.kind, s.shown_in, s.created_at, s.source_store_id, false, s.shown_columns
    FROM table_stores s
   WHERE s.shown_in=$1::uuid AND s.kind='copy' AND s.tenant_id=$2::uuid
     AND EXISTS (SELECT 1 FROM publications p WHERE p.document_id=s.shown_in AND p.proposal_id=s.proposal_id)
   ORDER BY 2 DESC, 4 DESC LIMIT 1`;

/**
 * The day the values of a copy are from. A copy read from an older copy keeps
 * that one's date (`asOf` in its `shown_columns`); without one, also in every
 * copy made before DG-593, they are from the day it was taken. A `copy` holds
 * nothing but that date there, and null when it was read from the table itself.
 */
const valuesFrom = ({ shown_columns: shown, created_at: taken }) =>
  shown?.asOf ?? new Date(taken).toISOString();

/**
 * The store a table without rows of its own shows: `{ id, kind, documentId,
 * ownerId, asOf, sourceId }` or null. `documentId` is the document whose row
 * rights count, `ownerId` the one whose definition the cells follow, also
 * while it is in the Trash (DG-593), `asOf` the day the rows of a fixed copy
 * are from and `sourceId` the table they are from, both also when it was
 * taken from another copy of them.
 */
export async function storeBehind(tx, { documentId, tenantId }) {
  const { rows } = await tx.query(BEHIND, [documentId, tenantId]);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    documentId: row.in_trash ? documentId : row.document_id,
    ownerId: row.document_id,
    sourceId: row.kind === "copy" ? row.source_store_id : row.id,
    asOf: row.kind === "copy" ? valuesFrom(row) : null,
  };
}

/** What the author answered when `proposalId` was sent, or null when it was sent without answers. */
export async function publicationAnswers(tx, proposalId) {
  const { rows } = await tx.query(
    "SELECT answers FROM table_publication_answers WHERE proposal_id=$1::uuid",
    [proposalId],
  );
  return rows[0]?.answers ?? null;
}

/** The copies approved publications of a document show, the newest first. */
const SHOWN = `SELECT s.id, s.kind, s.source_store_id, s.shown_columns, s.created_at
    FROM table_stores s
   WHERE s.shown_in=$1::uuid AND s.kind IN ('source', 'numbers') AND s.tenant_id=$2::uuid AND s.source_document_id IS NULL
     AND EXISTS (SELECT 1 FROM publications p WHERE p.document_id=s.shown_in AND p.proposal_id=s.proposal_id)
   ORDER BY s.created_at DESC, s.id`;

/** `{ sources, numbers }` of copies read newest first, as `nodeOf` in table-links.mjs takes them. */
function copiesShown(rows) {
  const sources = new Map();
  let numbers = null;
  for (const row of rows) {
    const asOf = valuesFrom(row);
    const { documentId: of, title, columns } = row.shown_columns;
    if (row.kind === "numbers")
      numbers ??= {
        storeId: row.id,
        types: Object.fromEntries(columns.map(({ key, type }) => [key, type])),
        asOf,
      };
    else if (!sources.has(of))
      sources.set(of, {
        table: { title, columns },
        title,
        storeId: row.id,
        linkStoreId: row.source_store_id,
        asOf,
        // Only where it was read from an older copy.
        fixedOn: row.shown_columns.asOf ?? null,
      });
  }
  return { sources, numbers };
}

/**
 * What a published table shows of the tables its readers may not open
 * (`nodeOf`'s `shown` in table-links.mjs), or null for a publication sent
 * without answers.
 */
export async function shownIn(tx, { documentId, publicationId, tenantId }) {
  const { rows } = await tx.query(
    "SELECT a.answers FROM publications p JOIN table_publication_answers a ON a.proposal_id=p.proposal_id WHERE p.id=$1::uuid AND p.document_id=$2::uuid",
    [publicationId, documentId],
  );
  if (!rows.length) return null;
  const { sources: answered = {} } = rows[0].answers;
  const { rows: copies } = await tx.query(SHOWN, [documentId, tenantId]);
  const leftOut = new Set(
    Object.keys(answered).filter((id) => answered[id] === "leave-out"),
  );
  return { ...copiesShown(copies), leftOut };
}

/**
 * DG-593: what the published fixed copy `storeId` of a table holds of other
 * tables: `{ sources, numbers, revisionId, documentId }`, the last two the
 * text it was published with. It is found by the copy's own request, so a
 * later publication without answers, as in a team folder, changes nothing.
 */
export async function heldWith(tx, storeId) {
  const { rows } = await tx.query(
    `SELECT s.id, s.kind, s.source_store_id, s.shown_columns, s.created_at
       FROM table_stores c JOIN table_stores s ON s.shown_in=c.shown_in AND s.proposal_id=c.proposal_id
      WHERE c.id=$1::uuid AND c.kind='copy' AND s.kind IN ('source', 'numbers') AND s.source_document_id IS NULL
      ORDER BY s.created_at DESC, s.id`,
    [storeId],
  );
  const { rows: at } = await tx.query(
    `SELECT p.revision_id, p.revision_document_id
       FROM table_stores c JOIN publications p ON p.document_id=c.shown_in AND p.proposal_id=c.proposal_id
      WHERE c.id=$1::uuid ORDER BY p.number LIMIT 1`,
    [storeId],
  );
  return {
    ...copiesShown(rows),
    revisionId: at[0]?.revision_id ?? null,
    documentId: at[0]?.revision_document_id ?? null,
  };
}

/**
 * DG-593: the two texts of the published fixed copy `storeId` of a table, each
 * `{ revisionId, documentId }`: `taken` the one that was sent with it, by which
 * its rows were taken, and `published` the one its publication has. They name
 * the same columns unless the approval merged in a change made in between.
 */
export async function textsOfCopy(tx, storeId) {
  const { rows } = await tx.query(
    `SELECT r.id AS taken_id, r.document_id AS taken_of, p.revision_id, p.revision_document_id
       FROM table_stores c JOIN publications p ON p.document_id=c.shown_in AND p.proposal_id=c.proposal_id
       LEFT JOIN proposals q ON q.id=c.proposal_id
       LEFT JOIN revisions r ON r.id=q.submitted_revision_id AND r.document_id=q.submitted_document_id
      WHERE c.id=$1::uuid AND c.kind='copy' ORDER BY p.number LIMIT 1`,
    [storeId],
  );
  const [at] = rows;
  const text = (revisionId, documentId) =>
    revisionId ? { revisionId, documentId } : null;
  return {
    taken: text(at?.taken_id, at?.taken_of),
    published: text(at?.revision_id, at?.revision_document_id),
  };
}

/**
 * DG-593: the fixed copy of the view `view` (its id; null: without a view) of
 * table `sourceDocumentId` that the publication `publicationId` of a chart,
 * document, story or whiteboard shows:
 * `{ storeId, table: { title, columns, views }, asOf }`, or null when it shows
 * none. `table` holds only the columns taken, and of the views this one's id
 * alone; a choice column has the choices its rows still use, so one whose last
 * row was deleted is not named; `asOf` is the day its values are from; the rows stand in the copy's own order (`position`).
 * An earlier publication answers its own copy. The copy of a request that waits or was
 * declined is never found: it has no publication. The caller decided
 * `publication.read` on this very publication; the source is not asked.
 */
export async function fixedCopyOf(
  tx,
  { publicationId, sourceDocumentId, view = null, tenantId },
) {
  const { rows } = await tx.query(
    `SELECT s.id, s.shown_columns, s.created_at
       FROM publications p JOIN table_stores s ON s.shown_in=p.document_id AND s.proposal_id=p.proposal_id
      WHERE p.id=$1::uuid AND s.source_document_id=$2::uuid AND s.tenant_id=$3::uuid
        AND s.source_view IS NOT DISTINCT FROM $4::text`,
    [publicationId, sourceDocumentId, tenantId, view],
  );
  if (!rows.length) return null;
  const { title, columns: taken } = rows[0].shown_columns;
  const choices = taken.filter(({ options }) => options).map(({ key }) => key);
  const { rows: used } = choices.length
    ? await tx.query(
        "SELECT DISTINCT c.key, c.value FROM table_rows r, jsonb_each_text(r.cells) c WHERE r.store_id=$1::uuid AND c.key=ANY($2::text[])",
        [rows[0].id, choices],
      )
    : { rows: [] };
  const columns = taken.map((column) =>
    column.options
      ? {
          ...column,
          options: column.options.filter((name) =>
            used.some(({ key, value }) => key === column.key && value === name),
          ),
        }
      : column,
  );
  return {
    storeId: rows[0].id,
    table: { title, columns, views: view === null ? [] : [{ id: view }] },
    asOf: valuesFrom(rows[0]),
  };
}

/**
 * The tables the author left out of what `documentId` (a draft) shows in
 * Public, as its current publication was answered. The draft itself still
 * shows them; its columns only say that Public does not.
 */
export async function leftOutInPublic(tx, documentId) {
  const { rows } = await tx.query(
    `SELECT a.answers FROM documents d
       JOIN publications p ON p.document_id=d.published_as
       JOIN table_publication_answers a ON a.proposal_id=p.proposal_id
      WHERE d.id=$1::uuid ORDER BY p.number DESC LIMIT 1`,
    [documentId],
  );
  const answered = rows[0]?.answers.sources ?? {};
  return new Set(
    Object.keys(answered).filter((id) => answered[id] === "leave-out"),
  );
}

/**
 * The request to publish table `documentId`, or the document that holds it,
 * that `actorId` sent and that still waits, or null.
 */
export async function waitingRequestOf(tx, { documentId, actorId }) {
  const { rows } = await tx.query(
    `SELECT id FROM proposals
      WHERE submitted_document_id IN ($1::uuid, (SELECT parent_document_id FROM documents WHERE id=$1::uuid))
        AND author_id=$2::uuid AND status='submitted'
      ORDER BY created_at DESC, id LIMIT 1`,
    [documentId, actorId],
  );
  return rows[0]?.id ?? null;
}

/** The drafts published as `documentId`: other names of the same table. */
export async function draftsOf(tx, documentId) {
  const { rows } = await tx.query(
    "SELECT id FROM documents WHERE published_as=$1::uuid ORDER BY id",
    [documentId],
  );
  return rows.map((row) => row.id);
}

/** The live document in Public that `documentId` was published as, or null. */
export async function publishedAsOf(tx, documentId) {
  const { rows } = await tx.query(
    "SELECT o.id FROM documents d JOIN documents o ON o.id=d.published_as WHERE d.id=$1::uuid AND o.deleted_at IS NULL",
    [documentId],
  );
  return rows[0]?.id ?? null;
}
