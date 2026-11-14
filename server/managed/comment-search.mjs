import { StoreError } from "./store-errors.mjs";
import { commentAccess, threadVisible } from "./comment-policy.mjs";
import { createServiceContext } from "./service-context.mjs";
import { createSourceSelection } from "./source-selection.mjs";

/**
 * DG-216 comment search: the comment threads whose entries hold every query
 * word, for workspace search (`GET /api/v1/search`, its first page) and the
 * ⌘K palette. A word matches anywhere inside an entry's text, ignoring case
 * (`lower(body) LIKE`, migration 046's trigram index). Accents are not
 * folded: comment text is stored as written, unlike the document index.
 *
 * Who sees a hit is DG-203's comment policy, exactly as opening the thread:
 * `commentAccess` on its document (draft access sees every thread, a reader
 * of the publication only threads made on v1..vN, anyone else nothing) and
 * `threadVisible`. A document the caller cannot read is skipped without a
 * trace, never an error. Deleted entries are never candidates. A reader of
 * the publication gets the publication's frozen title and the reader copy of
 * the anchor label, never the draft's.
 *
 * Bounded: at most `candidates` matching entries (newest first) are read,
 * at most `documents` documents are authorized, and at most `hits` threads
 * are returned, one per thread (its newest matching entry). `truncated`
 * says a bound stopped the search. Comment text is user data: matched and
 * returned, never interpreted.
 */
export const COMMENT_SEARCH_LIMITS = Object.freeze({
  hits: 20,
  candidates: 200,
  documents: 25,
  snippetChars: 160,
  // Workspace search runs the comment search on its own read connection, in
  // parallel with the document search (owner decision 2026-10-26: 2 of the
  // pool's connections per first page). Its statements and lock waits are
  // bounded, and the document page waits at most `graceMs` for it after
  // its own results are ready (`searchCommentsAside`): enough for a fresh
  // pool connection, never the comment search's whole statement bound.
  statementMs: 2000,
  lockMs: 1000,
  graceMs: 250,
});

/** A degraded comment search is logged without user text; tests replace the logger. */
let logDegraded = (entry) => console.log(JSON.stringify(entry));
export function useCommentSearchLogger(log) {
  if (typeof log !== "function") throw new TypeError("Invalid logger.");
  logDegraded = log;
}

/**
 * DG-216: `search` started on its own bounded read transaction, so it runs
 * while the caller's document search runs on another connection. `take()`
 * resolves once the documents are ready: the hits (each passed through
 * `check`, which may throw) when the comment search finished in time, else `[]` and a `comment-search-degraded` log line
 * (`failed` with the error code, or `late`). It never rejects, and the
 * transaction ends (its connection released) on every path: a late search
 * still finishes or hits its statement bound, and its answer is dropped.
 */
export function searchCommentsAside(
  store,
  commentSearch,
  actor,
  query,
  check = (hit) => hit,
) {
  const { statementMs, lockMs, graceMs } = commentSearch.limits;
  let done = false;
  const result = store
    .read((tx) => commentSearch.search(tx, actor, query), {
      bounds: { statementMs, lockMs },
    })
    .then((value) => ({ items: value.items.map(check) }))
    .catch((error) => ({
      failed: String(error?.code ?? error?.name ?? "error").slice(0, 64),
    }))
    .finally(() => {
      done = true;
    });
  return {
    async take() {
      let timer;
      const late = new Promise((resolve) => {
        timer = setTimeout(() => resolve({ late: true }), graceMs);
      });
      const outcome = await Promise.race([result, late]);
      clearTimeout(timer);
      if (outcome.items) return outcome.items;
      logDegraded({
        level: "warn",
        event: "comment-search-degraded",
        reason: outcome.late ? "late" : "failed",
        code: outcome.failed ?? null,
        settled: done,
      });
      return [];
    },
  };
}

/** The query's distinct words, lower-cased; `[]` when none can be matched. */
export function commentQueryWords(query) {
  if (typeof query !== "string" || query.includes("\0")) return [];
  return [
    ...new Set(
      query.toWellFormed().toLowerCase().trim().split(/\s+/).filter(Boolean),
    ),
  ];
}

/** A LIKE pattern holding `word` anywhere (the default escape is `\`). */
const containing = (word) => `%${word.replace(/[\\%_]/g, "\\$&")}%`;

/**
 * At most `max` characters of `body` around the first word's first match,
 * with an ellipsis where text was cut; control characters become spaces.
 */
export function commentSnippet(body, words, max) {
  // eslint-disable-next-line no-control-regex -- exactly these are replaced
  const text = body.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
  if (text.length <= max) return text;
  const lower = text.toLowerCase();
  const at = lower.length === text.length ? lower.indexOf(words[0] ?? "") : 0;
  const start = Math.max(
    0,
    Math.min(at - Math.floor(max / 4), text.length - max),
  );
  let cut = text.slice(start, start + max);
  if (start > 0) cut = `…${cut.slice(1)}`;
  if (start + max < text.length) cut = `${cut.slice(0, -1)}…`;
  return cut.toWellFormed();
}

export function createCommentSearch(config) {
  const c = config.context ?? createServiceContext(config),
    sources =
      config.sources ?? createSourceSelection({ ...config, context: c }),
    limits = {
      ...COMMENT_SEARCH_LIMITS,
      ...(config.commentSearchLimits ?? {}),
    };

  /** The caller's comment access to a document, or null (not readable). */
  async function accessOf(tx, actor, state, documentId) {
    try {
      return await commentAccess(sources, tx, actor, state, documentId);
    } catch (error) {
      if (error instanceof StoreError && error.code === "not-found")
        return null;
      throw error;
    }
  }

  return Object.freeze({
    limits: Object.freeze({ ...limits }),
    /**
     * `{ items, truncated }` for `query`, in the caller's read transaction.
     * Items are newest first.
     */
    async search(tx, actor, query) {
      const words = commentQueryWords(query);
      if (words.length === 0) return { items: [], truncated: false };
      const state = await c.authenticate(tx, actor);
      const params = [c.settings.tenantId];
      const likes = words.map((w) => {
        params.push(containing(w));
        return `lower(e.body) LIKE $${params.length}`;
      });
      params.push(limits.candidates);
      const { rows } = await tx.query(
        `SELECT e.id AS entry_id, e.thread_id, e.author_id, e.body,
                e.created_at, t.document_id
           FROM public.comment_entries e
           JOIN public.comment_threads t ON t.id = e.thread_id
           JOIN public.documents d ON d.id = t.document_id
           JOIN public.subjects o ON o.id = d.owner_id
          WHERE e.deleted_at IS NULL AND d.deleted_at IS NULL
            AND o.tenant_id = $1 AND ${likes.join(" AND ")}
          ORDER BY e.created_at DESC, e.id DESC
          LIMIT $${params.length}`,
        params,
      );
      // Every candidate's thread in one read, not one per row.
      const candidateThreads = new Map(
        (
          await tx.comments.threads([...new Set(rows.map((r) => r.thread_id))])
        ).map((t) => [t.id, t]),
      );
      const byDocument = new Map();
      const threads = new Set();
      const found = [];
      let truncated = rows.length >= limits.candidates;
      for (const r of rows) {
        if (found.length >= limits.hits) {
          truncated = true;
          break;
        }
        if (threads.has(r.thread_id)) continue;
        if (!byDocument.has(r.document_id)) {
          if (byDocument.size >= limits.documents) {
            truncated = true;
            break;
          }
          byDocument.set(
            r.document_id,
            await accessOf(tx, actor, state, r.document_id),
          );
        }
        const a = byDocument.get(r.document_id);
        if (!a) continue;
        const t = candidateThreads.get(r.thread_id);
        if (!t || !threadVisible(a, t)) continue;
        threads.add(t.id);
        found.push({ r, t, a });
      }
      const people = new Map(
        (
          await tx.comments.people([
            ...new Set(found.map(({ r }) => r.author_id)),
          ])
        ).map((p) => [p.id, p]),
      );
      return {
        items: found.map(({ r, t, a }) => {
          const metadata = a.draft
            ? null
            : a.facts.publications?.[a.publication.id]?.displayMetadata;
          const author = people.get(r.author_id);
          return {
            threadId: t.id,
            entryId: r.entry_id,
            documentId: a.document.id,
            documentTitle: a.draft
              ? a.document.title
              : metadata?.status === "recorded"
                ? metadata.title
                : "Published document",
            documentKind: a.document.kind,
            anchorLabel:
              (a.draft ? t.anchorLabel : t.publishedAnchorLabel) ?? null,
            status: t.status,
            author: author
              ? {
                  id: author.id,
                  displayName: author.displayName,
                  markerColor: author.markerColor ?? null,
                }
              : null,
            snippet: commentSnippet(r.body, words, limits.snippetChars),
            createdAt: new Date(r.created_at).toISOString(),
          };
        }),
        truncated,
      };
    },
  });
}
