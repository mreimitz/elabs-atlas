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

/**
 * DG-588: whether table `linked` in Public already shows revision `r` with the
 * answers of `entry`, its entry in an approved request: it is then not
 * published again. A fixed copy and the rows of another table are taken anew
 * each time, so never those.
 *
 * DG-593: who reads only the publication sees the title recorded with it, so
 * `title` says whether that is the entry's too; one that recorded no title
 * has another. Answers `{ content, title }`.
 */
export async function shownAsSent(tx, linked, r, entry) {
  const not = { content: false, title: false };
  if (!linked.publicationId || entry.carries) return not;
  if (entry.rows !== "move" || Object.values(entry.sources).includes("show"))
    return not;
  const current = await tx.publications.get(linked.publicationId),
    before = await publicationAnswers(tx, current.proposalId),
    plain = (sources) => JSON.stringify(Object.entries(sources ?? {}).sort());
  return {
    content:
      (await tx.revisions.get(current.revisionId)).contentHash ===
        r.contentHash &&
      before?.rows === "move" &&
      plain(before.sources) === plain(entry.sources),
    title:
      current.displayMetadata?.status === "recorded" &&
      current.displayMetadata.title === entry.title,
  };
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
  return rows.length ? copyRead(tx, rows[0], view) : null;
}

/**
 * A fixed copy of a view as it is shown, `{ storeId, table, asOf }`. Of what is
 * kept with it only the title and the columns are read: `taken` (`takenOf`)
 * is the server's alone and reaches nobody from here.
 */
async function copyRead(tx, row, view) {
  const { title, columns: taken } = row.shown_columns;
  const choices = taken.filter(({ options }) => options).map(({ key }) => key);
  const { rows: used } = choices.length
    ? await tx.query(
        "SELECT DISTINCT c.key, c.value FROM table_rows r, jsonb_each_text(r.cells) c WHERE r.store_id=$1::uuid AND c.key=ANY($2::text[])",
        [row.id, choices],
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
    storeId: row.id,
    table: { title, columns, views: view === null ? [] : [{ id: view }] },
    asOf: valuesFrom(row),
  };
}

const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isId = (value) => typeof value === "string" && ID.test(value);
const isWord = (value) => typeof value === "string" && value !== "";

/**
 * DG-593: how the fixed copy behind a chart was taken, the key `taken` of its
 * `shown_columns` (`takeFixedCopy` in table-publishing.mjs writes it):
 *
 * - `chartRevisionId`: the chart's version it was taken for;
 * - `seqs`: the change number of every store it read, `{ storeId: "12" }`;
 * - `behind`: the same of the tables behind the fixed copies among them, whose
 *   deleted rows leave both copies;
 * - `erased`: how many rows were erased by then in each of these where one
 *   counts, as an erase changes no change number;
 * - `published`: what has to be in Public still at the approval, each with the
 *   publication it was read with, or null where any is as good;
 * - `notes`: `[{ code, column }]`, what the publisher is told of a column;
 * - `used`: `[{ documentId, column, meaning }]`, every column a value or the
 *   choice of rows comes from, `meaning` a hash of what it works out;
 * - `readBack`: whether a value of one row may come from another row of the
 *   same table, so that a deleted one leaves something to take again.
 *
 * No cell value and no formula is in it, and it is the server's alone. Null for
 * one that is missing or not whole: such a copy counts as none.
 */
export function takenOf(shown) {
  const taken = isObject(shown) ? shown.taken : null;
  if (!isObject(taken)) return null;
  const {
    chartRevisionId,
    seqs,
    behind,
    erased,
    published,
    notes,
    used,
    readBack,
  } = taken;
  const areSeqs = (value) =>
    isObject(value) &&
    Object.entries(value).every(
      ([id, seq]) =>
        isId(id) && typeof seq === "string" && /^\d{1,18}$/.test(seq),
    );
  const whole =
    isId(chartRevisionId) &&
    areSeqs(seqs) &&
    Object.keys(seqs).length > 0 &&
    areSeqs(behind) &&
    areSeqs(erased) &&
    isObject(published) &&
    Object.entries(published).every(
      ([id, publicationId]) =>
        isId(id) && (publicationId === null || isId(publicationId)),
    ) &&
    Array.isArray(notes) &&
    notes.every(
      (note) => isObject(note) && isWord(note.code) && isWord(note.column),
    ) &&
    Array.isArray(used) &&
    used.length > 0 &&
    used.every(
      (one) =>
        isObject(one) &&
        isId(one.documentId) &&
        isWord(one.column) &&
        typeof one.meaning === "string" &&
        /^[0-9a-f]{64}$/.test(one.meaning),
    ) &&
    typeof readBack === "boolean";
  return whole
    ? {
        chartRevisionId,
        seqs,
        behind,
        erased,
        published,
        notes,
        used,
        readBack,
      }
    : null;
}

/**
 * DG-593: the fixed copy that request `proposalId` took of the view `view` of
 * table `sourceDocumentId` for the chart `chartId`, as `fixedCopyOf` answers
 * one, with the `chartRevisionId` it was taken for and its `notes` (`[{ code,
 * column }]`, for `fixedCopyNotes`). Null when there is none, when it was
 * taken for another version of the chart than `chartRevisionId` (where that is
 * given), or when what is kept with it is not whole (`takenOf`).
 *
 * The caller decided that this person may read the request. What else is kept
 * with the copy stays here.
 */
export async function waitingCopyOf(
  tx,
  {
    proposalId,
    chartId,
    sourceDocumentId,
    view = null,
    chartRevisionId = null,
    tenantId,
  },
) {
  const { rows } = await tx.query(
    `SELECT s.id, s.shown_columns, s.created_at
       FROM table_stores s
      WHERE s.proposal_id=$1::uuid AND s.shown_in=$2::uuid AND s.source_document_id=$3::uuid
        AND s.tenant_id=$4::uuid AND s.source_view IS NOT DISTINCT FROM $5::text`,
    [proposalId, chartId, sourceDocumentId, tenantId, view],
  );
  const shown = rows[0]?.shown_columns;
  const taken = takenOf(shown);
  if (
    !taken ||
    (chartRevisionId !== null && taken.chartRevisionId !== chartRevisionId) ||
    !isWord(shown.title) ||
    !Array.isArray(shown.columns) ||
    !shown.columns.every(
      (column) =>
        isObject(column) &&
        isWord(column.key) &&
        (column.options === undefined || Array.isArray(column.options)),
    )
  )
    return null;
  return {
    ...(await copyRead(tx, rows[0], view)),
    chartRevisionId: taken.chartRevisionId,
    notes: taken.notes.map(({ code, column }) => ({ code, column })),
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
