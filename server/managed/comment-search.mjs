import { StoreError } from "./store-errors.mjs";
import { commentAccess, threadVisible } from "./comment-policy.mjs";
import { createServiceContext } from "./service-context.mjs";
import { createSourceSelection } from "./source-selection.mjs";
import { evaluatePolicy } from "./policy.mjs";
import {
  ANY_MIN_WORDS,
  CORRECTION_CANDIDATES,
  MAX_WORDS,
  SEARCH_LANGUAGE,
  compileStatement,
  compiledQuery,
  correctedQuery,
  correctionStatement,
  likePattern,
} from "./search-query.mjs";

/**
 * DG-216 comment search: the comment threads whose entries match the query,
 * for workspace search (`GET /api/v1/search`, its first page), the search
 * window and MCP `find` (`comments: true`).
 *
 * DG-486: the words, the matching rule and the stage ladder are the ranked
 * document search's (RS-38 contract 2, sections 2, 3 and 6; the shared
 * builders of search-query.mjs): a word matches an entry by its exact token,
 * by its English word form, or, for the last word while typing, as a prefix
 * (stage `all`); else every word anywhere inside the folded text (`infix`);
 * else, unless `literal`, one word replaced by its nearest document word of
 * the lexicon (`corrected`, kept only when the caller gets a hit with it);
 * else, with at least three terms, at least half of them (`any`, with the
 * `missing` words). Comment text keeps its own index (migration 129's
 * expression indexes on the folded text; nothing of it enters the document
 * part index). Every hit carries its snippet with the matched ranges, the
 * part its thread is anchored to and the thread link.
 *
 * DG-229: stages `all`, `infix` and `corrected` also match a thread's anchor
 * label (`labelStatement`), so a comment on a story's scene is found by the
 * scene's title its label carries; the hit's entry is then the thread's
 * first. A label is matched by the label its caller sees (`labelVisible`).
 * Labels have no index of their own: the label candidates are read from the
 * tenant's threads, bounded by `candidates` as an entry stage is. Stage `any`
 * stays on entry text.
 *
 * Who sees a hit is DG-203's comment policy, exactly as opening the thread:
 * `commentAccess` on its document (draft access sees every thread, a reader
 * of the publication only threads made on v1..vN, anyone else nothing) and
 * `threadVisible`. A document the caller cannot read is skipped without a
 * trace, never an error, and a stage that finds only such threads finds
 * nothing. Deleted entries are never candidates. A reader of the
 * publication gets the publication's frozen title and the reader copy of
 * the anchor and its label, never the draft's.
 *
 * Bounded: each stage reads at most `candidates` matching entries (newest
 * first; stage `any` the entries holding most terms first), at most
 * `documents` documents are authorized over all stages, and at most `hits`
 * threads are returned, one per thread (its first candidate). `truncated`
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
 * DG-216: `search` (with `options`, DG-486) started on its own bounded read
 * transaction, so it runs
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
  options = {},
) {
  const { statementMs, lockMs, graceMs } = commentSearch.limits;
  let done = false;
  const result = store
    .read((tx) => commentSearch.search(tx, actor, query, options), {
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

/**
 * DG-486: the combining marks the fold removes: the combining diacritical
 * blocks (Latin, Greek and Cyrillic accents), as code point ranges, and as
 * the PostgreSQL regular expression class over them (backslash-u
 * escapes; migration 129 holds the same text).
 */
const COMBINING_RANGES = [
  [0x0300, 0x036f],
  [0x1ab0, 0x1aff],
  [0x1dc0, 0x1dff],
  [0x20d0, 0x20ff],
  [0xfe20, 0xfe2f],
];
const hex = (code) => `\\u${code.toString(16).padStart(4, "0")}`;
const COMBINING_MARKS = `[${COMBINING_RANGES.map(([from, to]) => `${hex(from)}-${hex(to)}`).join("")}]`;
/** `text` without the combining marks (`COMBINING_RANGES`). */
const withoutMarks = (text) =>
  [...text]
    .filter((character) => {
      const code = character.codePointAt(0);
      return !COMBINING_RANGES.some(([from, to]) => code >= from && code <= to);
    })
    .join("");

/**
 * DG-486: the folded text of comment text `column` (decomposed, combining
 * marks removed, lower-cased), exactly as migration 129 indexes it; a query
 * repeats this expression so the planner uses the index.
 */
export const commentFoldSql = (column) =>
  `lower(regexp_replace(normalize(${column}, NFD), '${COMBINING_MARKS}', '', 'g'))`;

/** DG-486: the words of comment text `column`, as migration 129 indexes them. */
export const commentVectorSql = (column) =>
  `(to_tsvector('simple'::regconfig, ${commentFoldSql(column)}) || to_tsvector('${SEARCH_LANGUAGE}'::regconfig, ${commentFoldSql(column)}))`;

/**
 * DG-486: the query's words for comment search (RS-38 contract 2, section
 * 2): split on white space, folded, each kept once, at most MAX_WORDS. The
 * fold is the one comment text gets (`commentFoldSql`): for Latin, Greek and
 * Cyrillic text it is the document search's (`queryWords`); a mark outside
 * the combining blocks stays on both sides, so a word holding one still
 * matches its text, as before. `[]` when none can be matched.
 */
export function commentWords(query) {
  if (commentQueryWords(query).length === 0) return [];
  return [
    ...new Set(
      withoutMarks(query.toWellFormed().normalize("NFD"))
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .filter(Boolean),
    ),
  ].slice(0, MAX_WORDS);
}

/**
 * The anchor's id inside its document: an element, an entry, a block or a
 * table row (DG-584); DG-229: a story's slide, scene or connection, and the
 * slide of an area on a slide.
 */
const anchorId = (anchor) => {
  const id =
    anchor.elementId ??
    anchor.key ??
    anchor.blockId ??
    anchor.rowId ??
    anchor.slideId ??
    anchor.sceneId ??
    anchor.connectionId ??
    anchor.slide;
  return typeof id === "string" && id.length > 0 && id.length <= 512
    ? id
    : null;
};

/**
 * DG-486: the part a thread is anchored to, as the caller sees it (the
 * reader copy for a reader of the publication): its anchor kind, its id
 * inside the document (an element, a catalog entry, a block or a table row;
 * DG-229: a story's slide, scene or connection, or the slide an area is on;
 * null for any other area, a story step or a place on a whiteboard) and its label
 * (null when the thread stored none or an empty one). `null` without an anchor.
 */
export function commentPart(anchor, label) {
  if (!anchor || typeof anchor.kind !== "string") return null;
  return { type: anchor.kind, id: anchorId(anchor), label: label || null };
}

/**
 * DG-486: the folder of a found thread's document, as a document hit shows
 * it (`visibleFolderId`): its id when the caller may read the folder, else
 * null. Decided over the facts the thread's access already loaded; no read.
 */
export function commentFolderId(access, actor, now) {
  const id = access.document.folderId ?? null;
  return id !== null &&
    evaluatePolicy({
      facts: access.facts,
      actor,
      now,
      action: "folder.read",
      resource: { kind: "folder", id },
      operation: {},
    }).allowed
    ? id
    : null;
}

/** DG-486: the thread link (DG-207, `src/comments/deep-link.ts`). */
export const commentLink = (documentId, threadId) =>
  `#m/doc/${documentId}&comment=${encodeURIComponent(threadId)}`;

/**
 * DG-486: the snippet of entry text `body` with the query words marked, as
 * a document part's evidence (RS-38 contract 2, section 7): at most
 * `max` characters around the first match, control characters as spaces,
 * an ellipsis where text was cut, and the ranges of the words (`q.words`)
 * and their word forms (`q.stems`) inside the snippet. `engine` is the
 * content engine (`searchDisplayText`, `searchRangesOf`, `snippetOf`).
 */
export function commentExcerpt(engine, body, q, max) {
  const text = engine.searchDisplayText(body);
  const ranges = engine.searchRangesOf(text, q.words, q.stems ?? []);
  // `snippetOf` adds up to two ellipses to what it cuts.
  const cut = engine.snippetOf(
    { field: "description", text, ranges },
    text.length <= max ? max : max - 2,
  );
  return { text: cut.text.toWellFormed(), ranges: cut.ranges };
}

/** A statement's values, each placed once and named by its `$n`. */
function parameters(initial) {
  const values = [...initial];
  return {
    values,
    at(value) {
      values.push(value);
      return `$${values.length}`;
    },
  };
}

const ENTRY = "e.body";
const NEWEST = "e.created_at DESC, e.id DESC";

/**
 * One stage's candidate entries: the newest `limit` entries (ordered by
 * `order`) of the tenant's live documents that `match` selects, deleted
 * entries never. `join` adds columns (`covered`, `missing`).
 */
function candidateStatement({ tenantId, limit, match, values, join, order }) {
  const p = parameters([tenantId, ...values]);
  const cap = p.at(limit);
  return [
    `SELECT e.id AS entry_id, e.thread_id, e.author_id, e.body, e.created_at,
            e.edited_at, t.document_id${join ? ", cov.covered, cov.missing" : ""}
       FROM public.comment_entries e
       JOIN public.comment_threads t ON t.id = e.thread_id
       JOIN public.documents d ON d.id = t.document_id
       JOIN public.subjects o ON o.id = d.owner_id${join ?? ""}
      WHERE e.deleted_at IS NULL AND d.deleted_at IS NULL
        AND o.tenant_id = $1 AND ${match}
      ORDER BY ${order ?? NEWEST}
      LIMIT ${cap}`,
    p.values,
  ];
}

/**
 * DG-229: one stage's candidate threads by their anchor label (a story
 * comment's label names its scene, so a scene's title finds it): the newest
 * `limit` threads of the tenant's live documents whose editor label or
 * reader label `matchOf` selects, each with its first entry that is not
 * deleted as the hit's entry. `draft_label` and `reader_label` say which
 * label matched: the search keeps a hit only by the label its caller sees
 * (the reader copy's for a reader of the publication), so a reader never
 * finds a thread by an editor's label, which may name a draft.
 */
function labelStatement({ tenantId, limit, matchOf, values }) {
  const p = parameters([tenantId, ...values]);
  const cap = p.at(limit);
  const draft = matchOf("coalesce(t.anchor_label, '')");
  const reader = matchOf("coalesce(t.published_anchor_label, '')");
  return [
    `SELECT e.id AS entry_id, t.id AS thread_id, e.author_id, e.body,
            e.created_at, e.edited_at, t.document_id,
            ${draft} AS draft_label, ${reader} AS reader_label
       FROM public.comment_threads t
       JOIN public.documents d ON d.id = t.document_id
       JOIN public.subjects o ON o.id = d.owner_id
       CROSS JOIN LATERAL (
         SELECT e.id, e.author_id, e.body, e.created_at, e.edited_at
           FROM public.comment_entries e
          WHERE e.thread_id = t.id AND e.deleted_at IS NULL
          ORDER BY e.created_at, e.id
          LIMIT 1) e
      WHERE d.deleted_at IS NULL AND o.tenant_id = $1
        AND (${draft} OR ${reader})
      ORDER BY t.created_at DESC, t.id DESC
      LIMIT ${cap}`,
    p.values,
  ];
}

/** DG-229: stage `all`'s (and `corrected`'s) label candidates. */
export function commentLabelAllStatement(tenantId, q, limit) {
  return labelStatement({
    tenantId,
    limit,
    matchOf: (column) => `${commentVectorSql(column)} @@ $2::tsquery`,
    values: [q.all],
  });
}

/** DG-229: stage `infix`'s label candidates. */
export function commentLabelInfixStatement(tenantId, q, limit) {
  return labelStatement({
    tenantId,
    limit,
    matchOf: (column) =>
      `(${q.words.map((_, i) => `${commentFoldSql(column)} LIKE $${i + 2}`).join(" AND ")})`,
    values: q.words.map(likePattern),
  });
}

/**
 * DG-229: whether candidate `r` is a hit for a caller with access `a`: an
 * entry's own text always; a label candidate only by the label the caller
 * sees.
 */
export const labelVisible = (a, r) =>
  r.draft_label === undefined ||
  (a.draft ? r.draft_label === true : r.reader_label === true);

/** Stage `all` (and `corrected`): every term, by its token or word form. */
export function commentAllStatement(tenantId, q, limit) {
  return candidateStatement({
    tenantId,
    limit,
    match: `${commentVectorSql(ENTRY)} @@ $2::tsquery`,
    values: [q.all],
  });
}

/** Stage `infix`: every word as a fragment of the folded text. */
export function commentInfixStatement(tenantId, q, limit) {
  const fold = commentFoldSql(ENTRY);
  return candidateStatement({
    tenantId,
    limit,
    match: q.words.map((_, i) => `${fold} LIKE $${i + 2}`).join(" AND "),
    values: q.words.map(likePattern),
  });
}

/**
 * Stage `any`: at least half the terms (rounded up); the entries holding
 * most first, then the newest. `missing` lists the terms (1-based) an
 * entry lacks.
 */
export function commentAnyStatement(tenantId, q, limit) {
  return candidateStatement({
    tenantId,
    limit,
    match: `${commentVectorSql(ENTRY)} @@ $2::tsquery AND cov.covered >= $4`,
    values: [q.any, q.terms, Math.ceil(q.terms.length / 2)],
    join: `
      CROSS JOIN LATERAL (SELECT ${commentVectorSql(ENTRY)} AS tsv OFFSET 0) v
      CROSS JOIN LATERAL (
        SELECT count(*) FILTER (WHERE v.tsv @@ u.term)::int AS covered,
               array_agg(u.at::int) FILTER (WHERE NOT (v.tsv @@ u.term)) AS missing
          FROM unnest($3::tsquery[]) WITH ORDINALITY AS u(term, at)) cov`,
    order: `cov.covered DESC, ${NEWEST}`,
  });
}

export function createCommentSearch(config) {
  const c = config.context ?? createServiceContext(config),
    sources =
      config.sources ?? createSourceSelection({ ...config, context: c }),
    limits = {
      ...COMMENT_SEARCH_LIMITS,
      ...(config.commentSearchLimits ?? {}),
    },
    { loadEngine } = config;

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

  async function engineOf() {
    if (typeof loadEngine !== "function")
      throw new StoreError("store-unavailable");
    const engine = await loadEngine();
    if (
      ["searchDisplayText", "searchRangesOf", "snippetOf"].some(
        (name) => typeof engine?.[name] !== "function",
      )
    )
      throw new StoreError("store-unavailable");
    return engine;
  }

  return Object.freeze({
    limits: Object.freeze({ ...limits }),
    /**
     * `{ items, truncated }` for `query`, in the caller's read transaction.
     * `options`: `typing` (the last word also matches as a prefix), `mode`
     * (`"any"` starts at stage `any`) and `literal` (no stage after
     * `infix`), as the document search takes them.
     */
    async search(tx, actor, query, options = {}) {
      const words = commentWords(query);
      if (words.length === 0) return { items: [], truncated: false };
      const { typing = false, mode, literal = false } = options;
      const engine = await engineOf();
      const state = await c.authenticate(tx, actor);
      const tenantId = c.settings.tenantId;
      // The policy of each document, read once for every stage: at most
      // `limits.documents` documents in all, as before the ladder.
      const byDocument = new Map();
      let bounded = false;
      /**
       * The candidates' visible threads, one per thread (its first
       * candidate), at most `limits.hits`; `truncated` when a bound stopped
       * the walk.
       */
      async function visible(rows) {
        const threads = new Map(
          (
            await tx.comments.threads([
              ...new Set(rows.map((r) => r.thread_id)),
            ])
          ).map((t) => [t.id, t]),
        );
        const seen = new Set();
        const found = [];
        let truncated = rows.length >= limits.candidates;
        for (const r of rows) {
          if (found.length >= limits.hits) {
            truncated = true;
            break;
          }
          if (seen.has(r.thread_id)) continue;
          if (!byDocument.has(r.document_id)) {
            if (byDocument.size >= limits.documents) {
              truncated = bounded = true;
              break;
            }
            byDocument.set(
              r.document_id,
              await accessOf(tx, actor, state, r.document_id),
            );
          }
          const a = byDocument.get(r.document_id);
          if (!a) continue;
          const t = threads.get(r.thread_id);
          if (!t || !threadVisible(a, t) || !labelVisible(a, r)) continue;
          seen.add(t.id);
          found.push({ r, t, a });
        }
        return { found, truncated };
      }
      const run = async (statement) =>
        visible((await tx.query(...statement)).rows);
      // DG-229: the entries' text first, then the threads' labels.
      const runWithLabels = async (statement, labels) =>
        visible([
          ...(await tx.query(...statement)).rows,
          ...(await tx.query(...labels)).rows,
        ]);

      // RS-38 contract 2, section 6: the first stage whose candidates hold
      // a thread the caller may read answers. A stage that finds only
      // threads the caller may not read finds nothing.
      const base = compiledQuery(
        words,
        (await tx.query(...compileStatement(words, typing))).rows,
      );
      let answer = null;
      const settle = (stage, q, result) => {
        if (result.found.length) answer = { stage, q, ...result };
        return answer !== null;
      };
      if (mode === "any") {
        if (base.terms.length)
          settle(
            "any",
            base,
            await run(commentAnyStatement(tenantId, base, limits.candidates)),
          );
      } else {
        if (base.terms.length)
          settle(
            "all",
            base,
            await runWithLabels(
              commentAllStatement(tenantId, base, limits.candidates),
              commentLabelAllStatement(tenantId, base, limits.candidates),
            ),
          );
        if (!answer)
          settle(
            "infix",
            base,
            await runWithLabels(
              commentInfixStatement(tenantId, base, limits.candidates),
              commentLabelInfixStatement(tenantId, base, limits.candidates),
            ),
          );
        // A correction comes from the document words (`search_lexicon`) and
        // is kept only when the caller gets a comment hit with it.
        const correction =
          !answer && !literal && base.terms.length
            ? correctionStatement(
                base.words.map((word) =>
                  base.termWords.includes(word) ? word : "",
                ),
              )
            : null;
        if (correction) {
          const candidates = (await tx.query(...correction)).rows;
          let q = base,
            result = null,
            attempts = 0;
          for (const index of [...new Set(candidates.map((x) => x.at))]) {
            for (const candidate of candidates.filter((x) => x.at === index)) {
              if (attempts >= CORRECTION_CANDIDATES) break;
              attempts++;
              const next = correctedQuery(q, index, candidate);
              const found = await runWithLabels(
                commentAllStatement(tenantId, next, limits.candidates),
                commentLabelAllStatement(tenantId, next, limits.candidates),
              );
              if (found.found.length) {
                q = next;
                result = found;
                break;
              }
            }
          }
          if (result) settle("corrected", q, result);
        }
        if (!answer && !literal && base.terms.length >= ANY_MIN_WORDS)
          settle(
            "any",
            base,
            await run(commentAnyStatement(tenantId, base, limits.candidates)),
          );
      }
      if (!answer) return { items: [], truncated: bounded };

      const { stage, q, found } = answer;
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
          const label =
            (a.draft ? t.anchorLabel : t.publishedAnchorLabel) ?? null;
          const snippet = commentExcerpt(
            engine,
            r.body,
            q,
            limits.snippetChars,
          );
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
            folderId: commentFolderId(a, actor, state.now),
            anchorLabel: label,
            part: commentPart(a.draft ? t.anchor : t.publishedAnchor, label),
            status: t.status,
            author: author
              ? {
                  id: author.id,
                  displayName: author.displayName,
                  markerColor: author.markerColor ?? null,
                }
              : null,
            snippet: snippet.text,
            snippetRanges: snippet.ranges,
            createdAt: new Date(r.created_at).toISOString(),
            updatedAt: new Date(r.edited_at ?? r.created_at).toISOString(),
            link: commentLink(a.document.id, t.id),
            stage,
            ...(stage === "corrected" ? { corrected: q.words.join(" ") } : {}),
            ...(stage === "any"
              ? {
                  missing: (r.missing ?? [])
                    .map((i) => q.termWords[i - 1])
                    .filter((w) => typeof w === "string"),
                }
              : {}),
          };
        }),
        truncated: answer.truncated || bounded,
      };
    },
  });
}
