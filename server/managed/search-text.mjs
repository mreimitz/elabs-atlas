import { registerRevisionHook } from "./revision-hooks.mjs";
import { historySchema } from "./repositories/common.mjs";

/**
 * DG-245: keeps the search index (`document_search_text`, migration 044)
 * current. Each live document has a 'head' row (its head revision and
 * title) and, once published, a 'publication' row (its current
 * publication's revision and frozen display title): at most two rows,
 * whatever its history. Every write happens in the transaction that saves,
 * publishes or renames, so a document is findable as soon as that returns:
 *
 * - `search.text` revision hook: every revision insertRevision writes (a
 *   create, a save, an autosave, a restore, an import, an MCP write)
 *   becomes the head, so its text replaces the head row;
 * - `indexPublication(tx, documentId, publicationId)`: called by
 *   `documents.advancePublication`, the only write of
 *   `documents.publication_id` (a publication is never withdrawn; a
 *   republication replaces the row);
 * - `refreshHeadTitle(tx, documentId, title)`: called by `documents.rename`.
 *
 * Move, trash and restore write nothing: a search joins `documents` for the
 * folder, `deleted_at` and visibility. The text is the content engine's
 * (`searchIndexText`, `normalizeText` of src/spec/search-fields.ts), the
 * same code `matchDocumentText` matches with, for every document kind: a
 * Markdown document (`doc`, DG-331) by its headings, heading ids and text
 * blocks, a project or product file by its profile fields, any other source
 * read as YAML (no fields in one that is not, exactly as the matcher). A
 * save never fails for the index: when the engine cannot load, the row
 * keeps the lower-cased title only, `extracted` false, and
 * `backfillSearchText` rewrites it at the next start. Database errors are
 * not caught: the transaction is lost then anyway.
 *
 * Text is user data: folded and stored, never interpreted.
 */

let loadEngine = () => import("../../.managed/content-engine.mjs");
let enginePromise;
/** Tests replace the engine loader. */
export function useSearchTextEngine(load) {
  if (typeof load !== "function") throw new TypeError("Invalid engine loader.");
  loadEngine = load;
  enginePromise = undefined;
}
async function searchEngine() {
  if (!enginePromise)
    enginePromise = Promise.resolve()
      .then(() => loadEngine())
      .then((engine) => {
        if (
          typeof engine?.searchIndexText !== "function" ||
          typeof engine?.normalizeText !== "function"
        )
          throw new TypeError("Search engine functions missing.");
        return engine;
      })
      .catch((error) => {
        enginePromise = undefined;
        throw error;
      });
  return enginePromise;
}

/** A degraded row is logged without user text; tests replace the logger. */
let logDegraded = (entry) => console.log(JSON.stringify(entry));
export function useSearchTextLogger(log) {
  if (typeof log !== "function") throw new TypeError("Invalid logger.");
  logDegraded = log;
}

/**
 * The separator `searchIndexText` joins fields with: a query word never
 * contains whitespace, so it never matches across one.
 */
const SEPARATOR = "\n";
/**
 * PostgreSQL text holds no NUL and no lone surrogate: a NUL becomes the
 * separator, a lone surrogate U+FFFD (what the driver would send anyway).
 */
const storable = (text) => text.replaceAll("\0", SEPARATOR).toWellFormed();

/** Revision source bytes as the read path decodes them (facts.mjs). */
const decode = (bytes) =>
  new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);

/**
 * `{titleText, bodyText, extracted}` of a title and a revision's source
 * bytes. Never throws: without the engine (or for undecodable bytes, which
 * exactBytes already refuses on write) the title only, lower-cased.
 * `context.kind` is the document's stored kind: a project file's body is its
 * profile fields (DG-260, `searchIndexText` with the kind).
 */
export async function searchTextOf(title, sourceBytes, context = {}) {
  try {
    const engine = await searchEngine();
    return {
      titleText: storable(engine.normalizeText(String(title))),
      bodyText:
        sourceBytes === null
          ? null
          : storable(engine.searchIndexText(decode(sourceBytes), context.kind)),
      extracted: true,
    };
  } catch (error) {
    logDegraded({
      level: "warn",
      event: "search-text-degraded",
      documentId: context.documentId ?? null,
      revisionId: context.revisionId ?? null,
      reason: String(error?.code ?? error?.name ?? "error").slice(0, 64),
    });
    return {
      titleText: storable(String(title).toLowerCase()),
      bodyText: sourceBytes === null ? null : "",
      extracted: false,
    };
  }
}

/** Whether this database has the index (schema 44); upgrade suites run older ones. */
async function indexed(tx) {
  return (await historySchema(tx)).searchText;
}

/**
 * The display title the published-document projections show: the frozen
 * title, or "Published document" when none was recorded (projections.mjs).
 */
const publishedTitle = (status, title) =>
  status === "recorded" && typeof title === "string"
    ? title
    : "Published document";

/** Writes the 'publication' row of `documentId` for `publicationId`. */
export async function indexPublication(tx, documentId, publicationId) {
  if (!(await indexed(tx))) return;
  const found = (
    await tx.query(
      "SELECT p.revision_id,r.source_bytes,m.status,m.title,d.kind FROM publications p JOIN revisions r ON r.id=p.revision_id JOIN documents d ON d.id=p.document_id LEFT JOIN publication_display_metadata m ON m.publication_id=p.id WHERE p.id=$1 AND p.document_id=$2",
      [publicationId, documentId],
    )
  ).rows[0];
  // advancePublication's own foreign key already refused an unknown one.
  if (!found) return;
  const text = await searchTextOf(
    publishedTitle(found.status, found.title),
    found.source_bytes,
    { documentId, revisionId: found.revision_id, kind: found.kind },
  );
  await tx.searchText.upsert({
    documentId,
    source: "publication",
    revisionId: found.revision_id,
    publicationId,
    ...text,
  });
}

/** Rewrites the head row's title after a rename. */
export async function refreshHeadTitle(tx, documentId, title) {
  if (!(await indexed(tx))) return;
  const { titleText, extracted } = await searchTextOf(title, null, {
    documentId,
  });
  await tx.searchText.retitle({ documentId, titleText, extracted });
}

registerRevisionHook({
  name: "search.text",
  async afterRevision(tx, event) {
    if (!(await indexed(tx))) return;
    let title = event.title;
    if (typeof title !== "string")
      title = (
        await tx.query("SELECT title FROM documents WHERE id=$1", [
          event.documentId,
        ])
      ).rows[0]?.title;
    if (typeof title !== "string") return;
    const text = await searchTextOf(title, event.sourceBytes, event);
    await tx.searchText.upsert({
      documentId: event.documentId,
      source: "head",
      revisionId: event.revisionId,
      publicationId: null,
      ...text,
    });
  },
});

/**
 * Rows for every document that predates the index, and a rewrite of every
 * row stored without the engine. Run at start by every replica
 * (composition's `indexSearchText`); safe concurrently and resumable:
 *
 * - one transaction per batch of at most `batch` documents, in id order;
 *   each batch first takes `pg_try_advisory_xact_lock`, so while one
 *   replica works another stops (and its next start resumes);
 * - a missing row is inserted with ON CONFLICT DO NOTHING, so a row a
 *   concurrent save or publication wrote (always the newer text) wins;
 * - an unextracted row is rewritten only while it still names the same
 *   revision and is still unextracted, each batch also under the advisory
 *   lock (DG-331: migration 085 marks every Markdown document's rows
 *   unextracted, so this pass rebuilds them with the Markdown fields);
 * - `search_index_state.backfilled_at` is set once a full pass found
 *   nothing missing; from then on a start only checks the unextracted rows
 *   (a partial index, normally empty).
 *
 * Returns `{ backfilled, repaired, done, skipped? }`. Never throws for a
 * missing engine: such rows stay unextracted until a later start.
 */
export const BACKFILL_LOCK = 742913045;
export async function backfillSearchText(
  store,
  { batch = 50, maxBatches = Infinity } = {},
) {
  if (!Number.isInteger(batch) || batch < 1 || batch > 500)
    throw new TypeError("Invalid batch size.");
  const state = await store.read(async (tx) =>
    (await indexed(tx))
      ? (
          await tx.query(
            "SELECT backfilled_at FROM search_index_state WHERE singleton",
          )
        ).rows[0]
      : null,
  );
  if (!state)
    return { backfilled: 0, repaired: 0, done: false, skipped: "schema" };
  let backfilled = 0,
    repaired = 0,
    after = "00000000-0000-0000-0000-000000000000",
    batches = 0;
  // Missing rows: only until a full pass has completed once.
  let pending = state.backfilled_at === null;
  while (pending) {
    if (batches++ >= maxBatches)
      return { backfilled, repaired, done: false, skipped: "budget" };
    const step = await store.transaction(async (tx) => {
      tx.write();
      const locked = (
        await tx.query("SELECT pg_try_advisory_xact_lock($1) AS locked", [
          BACKFILL_LOCK,
        ])
      ).rows[0].locked;
      if (!locked) return null;
      const rows = (
        await tx.query(
          "SELECT d.id,d.title,d.kind,d.head_revision_id,d.publication_id,(h.document_id IS NULL) AS head_missing,(d.publication_id IS NOT NULL AND p.document_id IS NULL) AS publication_missing FROM documents d LEFT JOIN document_search_text h ON h.document_id=d.id AND h.source='head' LEFT JOIN document_search_text p ON p.document_id=d.id AND p.source='publication' WHERE d.id>$1 ORDER BY d.id LIMIT $2",
          [after, batch],
        )
      ).rows;
      let written = 0;
      for (const d of rows) {
        if (d.head_missing) {
          const r = (
            await tx.query("SELECT source_bytes FROM revisions WHERE id=$1", [
              d.head_revision_id,
            ])
          ).rows[0];
          const text = await searchTextOf(d.title, r.source_bytes, {
            documentId: d.id,
            revisionId: d.head_revision_id,
            kind: d.kind,
          });
          written += await tx.searchText.insertMissing({
            documentId: d.id,
            source: "head",
            revisionId: d.head_revision_id,
            publicationId: null,
            ...text,
          });
        }
        if (d.publication_missing) {
          const found = (
            await tx.query(
              "SELECT p.revision_id,r.source_bytes,m.status,m.title FROM publications p JOIN revisions r ON r.id=p.revision_id LEFT JOIN publication_display_metadata m ON m.publication_id=p.id WHERE p.id=$1",
              [d.publication_id],
            )
          ).rows[0];
          const text = await searchTextOf(
            publishedTitle(found.status, found.title),
            found.source_bytes,
            { documentId: d.id, revisionId: found.revision_id, kind: d.kind },
          );
          written += await tx.searchText.insertMissing({
            documentId: d.id,
            source: "publication",
            revisionId: found.revision_id,
            publicationId: d.publication_id,
            ...text,
          });
        }
      }
      const last = rows.at(-1)?.id ?? null;
      if (rows.length < batch)
        await tx.query(
          "UPDATE search_index_state SET backfilled_at=clock_timestamp() WHERE singleton AND backfilled_at IS NULL",
        );
      return { written, last, end: rows.length < batch };
    });
    if (step === null)
      return { backfilled, repaired, done: false, skipped: "locked" };
    backfilled += step.written;
    if (step.end) pending = false;
    else after = step.last;
  }
  // Rows stored without the engine (normally none), and the rows migration
  // 085 marked for a rebuild (every Markdown document's, DG-331): under the
  // same advisory lock, so one replica rebuilds while another starts.
  for (;;) {
    if (batches++ >= maxBatches)
      return { backfilled, repaired, done: false, skipped: "budget" };
    const step = await store.transaction(async (tx) => {
      tx.write();
      const locked = (
        await tx.query("SELECT pg_try_advisory_xact_lock($1) AS locked", [
          BACKFILL_LOCK,
        ])
      ).rows[0].locked;
      if (!locked) return null;
      const rows = (
        await tx.query(
          "SELECT s.document_id,s.source,s.revision_id,s.publication_id,d.title,d.kind,r.source_bytes,m.status,m.title AS published_title FROM document_search_text s JOIN documents d ON d.id=s.document_id JOIN revisions r ON r.id=s.revision_id LEFT JOIN publication_display_metadata m ON m.publication_id=s.publication_id WHERE NOT s.extracted ORDER BY s.document_id,s.source LIMIT $1 FOR UPDATE OF s SKIP LOCKED",
          [batch],
        )
      ).rows;
      let fixed = 0;
      for (const s of rows) {
        const text = await searchTextOf(
          s.source === "head"
            ? s.title
            : publishedTitle(s.status, s.published_title),
          s.source_bytes,
          {
            documentId: s.document_id,
            revisionId: s.revision_id,
            kind: s.kind,
          },
        );
        if (!text.extracted) continue;
        fixed += await tx.searchText.repair({
          documentId: s.document_id,
          source: s.source,
          revisionId: s.revision_id,
          titleText: text.titleText,
          bodyText: text.bodyText,
        });
      }
      return { fixed, more: rows.length === batch && fixed > 0 };
    });
    if (step === null)
      return { backfilled, repaired, done: false, skipped: "locked" };
    repaired += step.fixed;
    if (!step.more) break;
  }
  return { backfilled, repaired, done: true };
}
