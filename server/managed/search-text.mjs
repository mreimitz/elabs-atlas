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
 * DG-479 (migration 111): the same writes store each row's vectors and part
 * rows (`searchIndexRowOf`: the parts are the content engine's
 * `searchPartRowsOfText`, RS-38 contract 1; `searchIndexOfText` reads the
 * body text and the parts from one parse of the source) and add its words to the
 * lexicon; a rename rebuilds the head row from the head revision, because
 * the title is in both vectors. Without the engine a row has no vectors and
 * no part rows, and the start-up repair rebuilds it. A database before 111
 * gets the 044 row only.
 *
 * DG-501: where composition enables it (`retrySearchRepair`), such a row is
 * also rebuilt without a restart: a bounded repair pass a few seconds after
 * the write commits, and the daily `search-index-repair` job for the rest.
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

/** A row stored without the engine, logged without user text. */
function degraded(error, context) {
  logDegraded({
    level: "warn",
    event: "search-text-degraded",
    documentId: context.documentId ?? null,
    revisionId: context.revisionId ?? null,
    reason: String(error?.code ?? error?.name ?? "error").slice(0, 64),
  });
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
    degraded(error, context);
    return {
      titleText: storable(String(title).toLowerCase()),
      bodyText: sourceBytes === null ? null : "",
      extracted: false,
    };
  }
}

/**
 * DG-479: how much folded text a document's vectors hold (title, labels,
 * identifiers, bodies, in that order): at most about 4.2 bytes of vector a
 * character (hyphenated and CJK text, measured), so about half of the
 * 1 MB a tsvector holds. Text past it is cut from the vectors and the row is
 * `truncated`; `search_text` keeps it.
 */
export const SEARCH_VECTOR_TEXT_MAX = 120_000;
/** A lexicon word: a folded run of 4 to 40 letters (contract 1, section 5). */
const LEXICON_WORD = /(?<!\p{L})\p{L}{4,40}(?!\p{L})/gu;

/** `text` cut to `max` UTF-16 units, never inside a surrogate pair. */
function cutText(text, max) {
  if (text.length <= max) return text;
  const end = /[\uD800-\uDBFF]/.test(text[max - 1] ?? "") ? max - 1 : max;
  return text.slice(0, Math.max(end, 0));
}

/**
 * The vectors' texts, part rows and lexicon words of a revision's parts
 * (`searchPartRowsOfText`): see repositories/search-text.mjs.
 */
function indexOf(engine, titleText, { parts, truncated }) {
  const fold = (value) => storable(engine.normalizeText(String(value)));
  let cut = truncated === true;
  /** A budget of `SEARCH_VECTOR_TEXT_MAX` characters, taken text by text in order. */
  const budget = () => {
    let left = SEARCH_VECTOR_TEXT_MAX;
    return (text) => {
      if (text.length <= left) {
        left -= text.length;
        return text;
      }
      cut = true;
      const kept = cutText(text, left);
      left = 0;
      return kept;
    };
  };
  const take = budget();
  const rows = parts.map((part) => {
    // A part's vector holds its label, identifiers and body (R2 may have merged many rows into
    // one): they share one budget, as the document's texts do, so it stays under 1 MB (W2).
    const fit = budget();
    return {
      ordinal: part.ordinal,
      type: part.type,
      id: part.id === null ? null : storable(part.id),
      label: storable(part.label),
      // A row R2 merged others into may be long: it is cut as a vector is.
      body: cutText(storable(part.body), SEARCH_VECTOR_TEXT_MAX),
      foldedLabel: fit(fold(part.label)),
      foldedIdentifiers: fit(fold(part.identifiers)),
      foldedBody: fit(fold(part.body)),
    };
  });
  const join = (key) =>
    rows
      .map((row) => row[key])
      .filter(Boolean)
      .join(SEPARATOR);
  const title = take(titleText);
  const labels = take(join("foldedLabel"));
  const identifiers = take(join("foldedIdentifiers"));
  const bodies = take(join("foldedBody"));
  const words = new Set();
  for (const text of [title, labels, identifiers, bodies])
    for (const [word] of text.matchAll(LEXICON_WORD)) words.add(word);
  return {
    title,
    labels,
    identifiers,
    bodies,
    truncated: cut,
    parts: rows,
    words: [...words].sort(),
  };
}

/**
 * DG-479: `searchTextOf` plus the row's `index` (its vectors' texts, part
 * rows and lexicon words; null without the engine). Never throws, as
 * `searchTextOf`: without the engine (or one without the part extractor) the
 * lower-cased title only, unextracted.
 */
export async function searchIndexRowOf(title, sourceBytes, context = {}) {
  try {
    const engine = await searchEngine();
    if (typeof engine.searchIndexOfText !== "function")
      throw new TypeError("Search part functions missing.");
    const titleText = storable(engine.normalizeText(String(title)));
    // One parse of the source for the body text and the part rows.
    const { bodyText, ...rows } = engine.searchIndexOfText(
      decode(sourceBytes),
      context.kind,
    );
    return {
      titleText,
      bodyText: storable(bodyText),
      extracted: true,
      index: indexOf(engine, titleText, rows),
    };
  } catch (error) {
    degraded(error, context);
    return {
      titleText: storable(String(title).toLowerCase()),
      bodyText: "",
      extracted: false,
      index: null,
    };
  }
}

/** Whether this database has the index (schema 44); upgrade suites run older ones. */
async function indexed(tx) {
  return (await historySchema(tx)).searchText;
}

/**
 * The row of a title and a revision's source bytes for this database: with
 * its vectors and part rows from schema 111 (DG-479), else the 044 row.
 */
async function rowOf(tx, title, sourceBytes, context) {
  return (await historySchema(tx)).searchParts
    ? searchIndexRowOf(title, sourceBytes, context)
    : searchTextOf(title, sourceBytes, context);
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
  const text = await rowOf(
    tx,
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
  if (!text.extracted) retryAfterCommit(tx);
}

/**
 * Rewrites the head row's title after a rename. DG-479: the title is in both
 * vectors, so from schema 111 the head row is rebuilt from the head
 * revision (W1); without the engine it waits, unbuilt, for the repair
 * (DG-501: the retry after commit, the daily job or the next start).
 */
export async function refreshHeadTitle(tx, documentId, title) {
  const schema = await historySchema(tx);
  if (!schema.searchText) return;
  if (!schema.searchParts) {
    const { titleText, extracted } = await searchTextOf(title, null, {
      documentId,
    });
    await tx.searchText.retitle({ documentId, titleText, extracted });
    if (!extracted) retryAfterCommit(tx);
    return;
  }
  const head = (
    await tx.query(
      "SELECT d.head_revision_id,d.kind,r.source_bytes FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
      [documentId],
    )
  ).rows[0];
  if (!head) return;
  const text = await searchIndexRowOf(title, head.source_bytes, {
    documentId,
    revisionId: head.head_revision_id,
    kind: head.kind,
  });
  if (!text.extracted) {
    await tx.searchText.unbuild({ documentId, titleText: text.titleText });
    retryAfterCommit(tx);
    return;
  }
  await tx.searchText.upsert({
    documentId,
    source: "head",
    revisionId: head.head_revision_id,
    publicationId: null,
    ...text,
  });
}

/**
 * DG-501: a row stored without the engine is rebuilt soon after, not only at
 * the next start. A write that stores one asks, once per transaction and
 * only once it commits (`tx.afterCommit`, which hands over the store that
 * wrote), for one repair pass on that store `SEARCH_RETRY_DELAY_MS` later:
 * `backfillSearchText` with at most `SEARCH_RETRY_BATCHES` batches, under
 * its advisory lock, so it rebuilds this row and any other unbuilt one
 * (each only while it still names its revision). Bounded per store: at most
 * one pass waits and one runs; a write while one waits is covered by it, a
 * write while one runs asks for one more after it. A pass that stops at its
 * budget logs the overflow (counts only) and the daily job, or the next
 * start, rebuilds the rest; a pass without the engine leaves its rows for
 * them too. Only a store composition enabled retries, so a test store never
 * runs a timer of its own.
 */
export const SEARCH_RETRY_DELAY_MS = 5_000;
export const SEARCH_RETRY_BATCHES = 2;
/** The daily job's budget (`search-index-repair`, composition): rows = batches × 50. */
export const SEARCH_REPAIR_DAILY_BATCHES = 100;
const retryStores = new WeakMap();
const retryAsked = new WeakSet();
let retryTimer = (run, ms) => setTimeout(run, ms).unref?.();
/** Tests replace the retry timer (`(run, ms)`; `run` returns the pass). */
export function useSearchRetryTimer(timer) {
  if (typeof timer !== "function") throw new TypeError("Invalid retry timer.");
  retryTimer = timer;
}
/**
 * Composition enables the retry for its store; `log` gets counts only.
 * Returns `stop()`: no pass starts after it, and it waits for one running.
 */
export function retrySearchRepair(store, { log } = {}) {
  if (!store || typeof store.transaction !== "function")
    throw new TypeError("Invalid store.");
  if (typeof log !== "function") throw new TypeError("Invalid logger.");
  const state = {
    log,
    waiting: false,
    running: null,
    again: false,
    stopped: false,
  };
  retryStores.set(store, state);
  return {
    stop() {
      state.stopped = true;
      if (retryStores.get(store) === state) retryStores.delete(store);
      return Promise.resolve(state.running);
    },
  };
}
/** Asks, after `tx` commits, for one repair pass on the store that wrote. */
function retryAfterCommit(tx) {
  if (typeof tx.afterCommit !== "function" || retryAsked.has(tx)) return;
  retryAsked.add(tx);
  tx.afterCommit((store) => {
    const state = store && retryStores.get(store);
    if (!state || state.waiting) return;
    state.waiting = true;
    retryTimer(() => {
      state.waiting = false;
      return runRetry(store, state);
    }, SEARCH_RETRY_DELAY_MS);
  });
}
function runRetry(store, state) {
  if (state.stopped) return Promise.resolve();
  if (state.running) {
    state.again = true;
    return state.running;
  }
  state.running = retryPass(store, state.log).finally(() => {
    state.running = null;
    if (state.again && !state.stopped) {
      state.again = false;
      return runRetry(store, state);
    }
  });
  return state.running;
}
/** One bounded pass; never throws (logs a code). */
async function retryPass(store, log) {
  try {
    const result = await backfillSearchText(store, {
      maxBatches: SEARCH_RETRY_BATCHES,
    });
    log({
      level: result.skipped === "budget" ? "warn" : "info",
      event:
        result.skipped === "budget"
          ? "search-index-retry-overflow"
          : "search-index-retry",
      ...result,
    });
  } catch (error) {
    log({
      level: "warn",
      event: "search-index-retry-failed",
      code: typeof error?.code === "string" ? error.code : "retry-failed",
    });
  }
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
    const text = await rowOf(tx, title, event.sourceBytes, event);
    await tx.searchText.upsert({
      documentId: event.documentId,
      source: "head",
      revisionId: event.revisionId,
      publicationId: null,
      ...text,
    });
    if (!text.extracted) retryAfterCommit(tx);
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
 * DG-479 (migration 111): the repair also rebuilds every row without
 * vectors (the migration adds them NULL and leaves `extracted` alone, so the
 * first start after it rebuilds the whole index with its vectors and part
 * rows), logs
 * each batch's progress (counts only, `search-index-rebuild`), and sets
 * `search_index_state.parts_built_at` once a pass leaves no row unbuilt.
 *
 * DG-500 (migration 120): each repair batch also gives up to `batch` rows
 * whose stored closure is stale (every row the migration found) their
 * closure, through the trigger, under the same lock; `parts_built_at` then
 * also waits for no stale closure.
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
      ? {
          ...(
            await tx.query(
              "SELECT backfilled_at FROM search_index_state WHERE singleton",
            )
          ).rows[0],
          parts: (await historySchema(tx)).searchParts,
          // DG-500 (migration 120): each row's stored closure.
          closures: (
            await tx.query(
              "SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.document_search_text'::regclass AND attname='closure_revision_id' AND attnum>0 AND NOT attisdropped) AS closures",
            )
          ).rows[0].closures,
        }
      : null,
  );
  if (!state)
    return { backfilled: 0, repaired: 0, done: false, skipped: "schema" };
  const progress = (pass, rows, written) => {
    if (rows > 0)
      logDegraded({
        level: "info",
        event: "search-index-rebuild",
        pass,
        rows,
        written,
        backfilled,
        repaired,
      });
  };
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
          const text = await rowOf(tx, d.title, r.source_bytes, {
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
          const text = await rowOf(
            tx,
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
      return { written, last, end: rows.length < batch, rows: rows.length };
    });
    if (step === null)
      return { backfilled, repaired, done: false, skipped: "locked" };
    backfilled += step.written;
    progress("missing", step.rows, step.written);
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
          // DG-479: from schema 111 also a row without vectors.
          `SELECT s.document_id,s.source,s.revision_id,s.publication_id,d.title,d.kind,r.source_bytes,m.status,m.title AS published_title FROM document_search_text s JOIN documents d ON d.id=s.document_id JOIN revisions r ON r.id=s.revision_id LEFT JOIN publication_display_metadata m ON m.publication_id=s.publication_id WHERE ${state.parts ? "(NOT s.extracted OR s.tsv IS NULL)" : "NOT s.extracted"} ORDER BY s.document_id,s.source LIMIT $1 FOR UPDATE OF s SKIP LOCKED`,
          [batch],
        )
      ).rows;
      let fixed = 0;
      for (const s of rows) {
        const text = await rowOf(
          tx,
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
          publicationId: s.publication_id,
          titleText: text.titleText,
          bodyText: text.bodyText,
          index: text.index,
        });
      }
      // DG-500: a row whose stored closure is not its revision's (every
      // row the migration found, NULL) gets it: the trigger
      // `search_text_closure` recomputes it on this no-op update. A row
      // the repair rewrites gets it from the same trigger, so this runs
      // once the repair has nothing more to rewrite.
      const repairing = rows.length === batch && fixed > 0;
      const closed =
        state.closures && !repairing
          ? (
              await tx.query(
                "UPDATE document_search_text s SET updated_at=s.updated_at FROM (SELECT document_id,source FROM document_search_text WHERE closure_revision_id IS DISTINCT FROM revision_id ORDER BY document_id,source LIMIT $1 FOR UPDATE SKIP LOCKED) x WHERE s.document_id=x.document_id AND s.source=x.source",
                [batch],
              )
            ).rowCount
          : 0;
      const more = repairing || closed === batch;
      // DG-479: the first pass that leaves no row unbuilt records it (DG-500:
      // and no row without its closure).
      if (!more && state.parts)
        await tx.query(
          `UPDATE search_index_state SET parts_built_at=clock_timestamp() WHERE singleton AND parts_built_at IS NULL AND backfilled_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM document_search_text WHERE NOT extracted OR tsv IS NULL)${state.closures ? " AND NOT EXISTS (SELECT 1 FROM document_search_text WHERE closure_revision_id IS DISTINCT FROM revision_id)" : ""}`,
        );
      return { fixed, more, rows: rows.length, closed };
    });
    if (step === null)
      return { backfilled, repaired, done: false, skipped: "locked" };
    repaired += step.fixed;
    progress("repair", step.rows, step.fixed);
    progress("closure", step.closed ?? 0, step.closed ?? 0);
    if (!step.more) break;
  }
  return { backfilled, repaired, done: true };
}
