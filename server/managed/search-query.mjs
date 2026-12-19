/**
 * DG-480 (RS-38 contract 2): the ranked search's statements over the part
 * index of DG-479 (`document_search_text.head_tsv`/`tsv`,
 * `document_search_parts`, `search_lexicon`), as SQL builders and pure
 * helpers. Each builder answers `[sql, values]`; each runner takes
 * `query(sql, values) -> {rows}` (a read transaction's `tx.query`) and runs
 * one statement. No policy is decided here: the statements select within the
 * caller's scope (contract 2, A1); the read service then decides the page's
 * hits with the policy engine (A2 to A6).
 *
 * The rules follow the RS-38 reference rules
 * (`scripts/spikes/rs38/search-reference.mjs`), rewritten for the real
 * schema, the caller's scope and the filters; nothing is imported from the
 * spike.
 */
import { assetKindMap } from "./asset-kinds.mjs";
import { FACTS_LIMITS } from "./facts.mjs";
import { inLibrarySql } from "./owned-charts.mjs";
import { notArchivedDraftSql } from "./archived-drafts.mjs";
import { ID_PATTERN } from "../../src/spec/whiteboard-source.mjs";

/** Contract 2, section 5: the field weights, D C B A. */
export const WEIGHTS = "{0.1, 0.2, 0.4, 1.0}";
/** Contract 2, section 5: recency `1 + 0.2 * exp(-age days / 180)`. */
export const RECENCY_GAIN = 0.2;
export const RECENCY_DAYS = 180;
/** Contract 2, section 5: the current publication's boost. */
export const PUBLISHED_GAIN = 0.1;
/** Contract 2, section 6: the correction stage. */
export const CORRECTION_MIN_SIMILARITY = 0.45;
export const CORRECTION_MIN_LENGTH = 4;
export const CORRECTION_CANDIDATES = 5;
/** Contract 2, section 6: the `any` stage needs this many terms. */
export const ANY_MIN_WORDS = 3;
/** Contract 2, section 2: at most this many words. */
export const MAX_WORDS = 16;
/** Contract 2, section 7: evidence parts per hit. */
export const EVIDENCE_PARTS = 3;
/** Contract 2, section 4: a ranked stage ranks its newest matches only. */
export const CANDIDATES = 1000;
/** Contract 2, A6: a page reads this many hits beyond its limit. */
export const OVERFETCH = 5;
/** Contract 3, section 3: a search answers at most this many hits. */
export const MAX_HITS = 250;
/** Contract 3, section 2: the ranked page's largest limit. */
export const PAGE_MAX = 50;
/** Contract 2, section 9: each search statement's timeout. */
export const STATEMENT_MS = 250;
/** Contract 2, section 6: the infix stage's budget, past which it is skipped. */
export const INFIX_BUDGET_MS = 150;
/** Contract 2, section 4: timeline and tag-count bounds. */
export const TIMELINE_BUCKETS = 36;
export const TAG_COUNTS = 50;
/** Contract 3, section 3: the search language of the vectors (migration 111). */
export const SEARCH_LANGUAGE = "english";
/**
 * Kinds a search leaves out unless the caller asks for them by kind: the
 * catalog's entries and the design resources are found where they live.
 */
export const HIDDEN_KINDS = Object.freeze([
  "catalog-entry",
  "theme",
  "document-design",
  "story-template",
  // DG-547: found in Design, beside its theme.
  "design-package",
]);
/** Contract 3, section 2: the `partTypes` of objective `reference`. */
export const PART_TYPES = Object.freeze([
  "element",
  "flow",
  "step",
  "section",
  "slide",
  "scene",
  "route",
  "card",
  "asset",
]);
export const AREAS = Object.freeze(["public", "shared", "personal"]);
export const STAGES = Object.freeze(["all", "infix", "corrected", "any"]);
/** As every folder walk (read-models.mjs `FOLDER_TREE_DEPTH`). */
const FOLDER_TREE_DEPTH = 64;
const KIND = /^[a-z][a-z0-9-]{0,63}$/;
/** A Markdown heading id the document route takes as `&section=`. */
const SECTION_ID = /^[a-z][a-z0-9-]{0,63}$/;
/** A scene key the story route takes (use-hash.ts `STORY_SCENE_KEY`). */
const SCENE_KEY = /^[a-z][a-z0-9-]{0,63}(?:\/[a-z][a-z0-9-]{0,63}){0,8}$/;
/** A route id the story route takes (use-hash.ts `STORY_ROUTE_ID`). */
const ROUTE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
/** A focus the document route takes (use-hash.ts: at most 200 characters). */
const FOCUS_MAX = 200;

/**
 * Contract 3, section 2: the typed terms `kind:<kind>` and `in:<area>`
 * taken out of `text` (after the `tag:` terms); anything else stays a word.
 */
export function typedTerms(text) {
  const kinds = [];
  let area;
  const rest = [];
  for (const token of String(text).split(/\s+/).filter(Boolean)) {
    const at = token.indexOf(":");
    const name = at > 0 ? token.slice(0, at).toLowerCase() : "";
    const value = at > 0 ? token.slice(at + 1).toLowerCase() : "";
    if (name === "kind" && KIND.test(value)) {
      if (!kinds.includes(value)) kinds.push(value);
    } else if (name === "in" && AREAS.includes(value)) area = value;
    else rest.push(token);
  }
  return { kinds, area, rest: rest.join(" ") };
}

/**
 * The word compiler (contract 2, section 3): for each word its exact tokens,
 * its stem (empty for a stop word), its prefix (the last word while typing,
 * letters and digits only) and its English stems (for highlighting), each as
 * text. One statement for the whole query.
 */
export function compileStatement(words, typing) {
  const last = words.length - 1;
  return [
    `SELECT w.at::int AS at,
       plainto_tsquery('simple', w.word)::text AS exact,
       plainto_tsquery('${SEARCH_LANGUAGE}', w.word)::text AS stem,
       CASE WHEN w.prefix THEN to_tsquery('simple', quote_literal(w.word) || ':*')::text END AS pre,
       tsvector_to_array(to_tsvector('${SEARCH_LANGUAGE}', w.word)) AS stems
     FROM unnest($1::text[], $2::boolean[]) WITH ORDINALITY AS w(word, prefix, at)
     ORDER BY w.at`,
    [
      words,
      words.map(
        (word, i) => typing && i === last && /^[\p{L}\p{N}]+$/u.test(word),
      ),
    ],
  ];
}

const termOf = (...parts) => `(${parts.filter(Boolean).join(" | ")})`;

/**
 * The compiled query of `words` from the compiler's rows: `terms` (one per
 * word kept, as tsquery text), `termWords` (the word of each term), `all`
 * (every term), `any` (any term), `phrase` (the folded query, for tier 0)
 * and `stems` (for highlighting). A stop word is dropped unless every word
 * is one; then each word matches by its exact tokens only.
 */
export function compiledQuery(words, rows) {
  const usable = rows.filter((row) => row.exact || row.stem);
  const kept = usable.filter((row) => row.stem);
  const chosen = kept.length
    ? kept.map((row) => ({
        word: words[row.at - 1],
        term: termOf(row.exact, row.stem, row.pre),
        row,
      }))
    : usable
        .filter((row) => row.exact)
        .map((row) => ({
          word: words[row.at - 1],
          term: termOf(row.exact, row.pre),
          row,
        }));
  const terms = chosen.map((c) => c.term);
  return {
    words,
    rows,
    terms,
    termWords: chosen.map((c) => c.word),
    phrase: words.join(" "),
    all: terms.join(" & "),
    any: terms.join(" | "),
    stems: [
      ...new Set(
        rows.flatMap((row) => (Array.isArray(row.stems) ? row.stems : [])),
      ),
    ],
  };
}

/** `compiledQuery` with word `index` replaced by a correction (no prefix). */
export function correctedQuery(q, index, candidate) {
  const words = q.words.map((w, i) => (i === index ? candidate.word : w));
  const rows = q.rows.map((row) =>
    row.at - 1 === index
      ? {
          at: row.at,
          exact: candidate.exact,
          stem: candidate.stem,
          pre: null,
          stems: candidate.stems,
        }
      : { ...row, pre: null },
  );
  return compiledQuery(words, rows);
}

/** A statement's values, each placed once and named by its `$n`. */
function parameters(initial = []) {
  const values = [...initial];
  return {
    values,
    at(value) {
      values.push(value);
      return `$${values.length}`;
    },
  };
}

/**
 * Contract 2, A1: the rows of `document_search_text t` (with `documents d`)
 * the caller could match. In the draft scope (shared documents of the
 * `drafts` folders, private ones of the `readable` folders whose root
 * revision is the caller's) the head row; in any other readable folder the
 * current publication's row; nothing in an `unsettled` folder (its decision
 * failed: DG-500 counts it as denied, so no count includes it). And
 * (DG-500) only a row whose stored closure the caller reads (`closureSql`).
 *
 * Returns the row condition (`clause`) and `closure(from)`, the
 * `closure_bad` CTE the condition reads, built from the rows of `from` (a
 * relation holding at least every row the condition is applied to).
 */
function scopeSql(at, scope) {
  const shared = at(scope.drafts),
    readable = at(scope.readable),
    unsettled = at(scope.unsettled),
    actor = at(scope.actorId);
  const draft = `((d.visibility='shared' AND d.folder_id=ANY(${shared}::uuid[])) OR (d.visibility='private' AND d.folder_id=ANY(${readable}::uuid[]) AND EXISTS(SELECT 1 FROM revisions r WHERE r.document_id=d.id AND r.parent_revision_id IS NULL AND r.actor_id=${actor}::uuid)))`;
  const closure = closureSql(at, scope, { shared, readable, unsettled, actor });
  return {
    clause: `d.deleted_at IS NULL AND NOT d.folder_id=ANY(${unsettled}::uuid[]) AND (
    (t.source='head' AND ${draft})
    OR (t.source='publication' AND t.publication_id=d.publication_id
        AND d.folder_id=ANY(${readable}::uuid[]) AND NOT ${draft}))
    AND ${closure.clause}`,
    closure: closure.cte,
  };
}

/**
 * DG-500: the closure the policy walks from a row's revision (migration
 * 120 stores it on the row, `search_text_closure`), checked against the
 * caller now, so every count holds only rows the page policy would keep
 * (A2 stays the authority; this only narrows). The stored part is what
 * never changes: the parts reached and the closure's size, and whether an
 * immutable fact already denies it for everyone (a cycle, a pin of the
 * wrong shape, an invalid published revision). What can change is checked
 * here, from the caller's folders as the scope has them:
 *
 * - each part pinned directly (`closure_documents`, `closure_revisions`):
 *   it exists and is not deleted, its folder is readable and settled, a
 *   private part is the caller's (its root revision), and a shared part in
 *   a folder whose drafts the caller does not read is that very revision's
 *   own publication;
 * - each publication-authority target (`closure_targets`, a copy's source
 *   and a pin through a publication): it exists, is shared and not
 *   deleted, and its folder is readable and settled;
 * - each such publication's revision document (`closure_sources`): it
 *   exists and is not deleted;
 * - the walk's depth, nodes and bytes are within the policy's limits;
 * - the publications the policy may load (it fails past the node limit,
 *   `publishedFor`): every one it loads belongs to the row's document or a
 *   document of its closure (a publication's history stays with its
 *   target, `proposal_base_fk`), and a document's publications number at
 *   most its highest publication number, so a row whose documents' highest
 *   numbers add up past the limit is left out. When the highest number of
 *   all, times the most documents a row names, stays within the limit (an
 *   index lookup, `publications_number`), no row can pass it and nothing
 *   more is read. DG-503: otherwise only the rows naming a document with a
 *   publication numbered past the limit divided by that most are summed
 *   (the index again), each document's highest number read by its key: a
 *   row past the limit names one, so the same rows are left out, without
 *   building or summing every row of `from`.
 *
 * The facts that can change are decided once per statement, for the
 * distinct documents the rows of `from` name (`closure_bad`, arrays of
 * the ones that deny), read from the rows that name any (`closure_rows`,
 * one pass over `from`); each row then only compares its arrays with them,
 * so a row costs no lookup of its own.
 *
 * Never less than the policy excludes, sometimes more: an asset grant on a
 * part in an unreadable folder, a part in an unsettled folder, the longest
 * path as the depth, an upper bound of the catalog bytes and of the
 * publications all leave a row out that the policy might keep.
 */
function closureSql(at, scope, { shared, readable, unsettled, actor }) {
  const limits = scope.limits ?? FACTS_LIMITS;
  const depth = at(limits.maxClosureDepth),
    nodes = at(limits.maxClosureNodes),
    bytes = at(limits.maxClosureBytes);
  // DG-536: the stored size sums text and pictures. A kind whose pictures have
  // a limit of their own (asset-kinds.mjs `ownedMediaBytes`) may hold both
  // limits together; a save holds each on its own. The kind is read from the
  // row's own `d` (every caller joins documents d ON d.id=t.document_id): a
  // per-row EXISTS on documents here made the planner misjudge the hit
  // rows and doubled broad searches.
  const withPictures = Object.entries(assetKindMap("ownedMediaBytes"))
    .map(
      ([kind, own]) =>
        ` OR t.closure_bytes<=${at(limits.maxClosureBytes + own)}::bigint AND d.kind=${at(kind)}`,
    )
    .join("");
  const settled = (x) =>
    `${x}.folder_id=ANY(${readable}::uuid[]) AND NOT ${x}.folder_id=ANY(${unsettled}::uuid[])`;
  const named = (s) =>
    `ARRAY[${s}.document_id] || ${s}.closure_documents || ${s}.closure_targets || ${s}.closure_sources`;
  // DG-503: the most documents a row names, and the documents with a
  // publication numbered past the node limit divided by it (`publications_number`).
  // A row past the limit names one of them: of its at most `most` documents
  // one has the highest number, at least the limit divided by `most`.
  // It assumes one row of `from` per (document_id, source), as the text
  // rows are keyed: the sum is grouped by that pair. `referenceStatement`'s
  // `closed` is a UNION ALL of the part hits' text rows and, with assets,
  // the images' rows; an image row in both would be summed twice by a
  // whole-`from` sum and once here, so this clause would then leave out
  // less than such a sum (a spurious exclusion), never more than the
  // policy allows.
  const most = `(SELECT 1+coalesce(max(cardinality(s.closure_documents)+cardinality(s.closure_targets)+cardinality(s.closure_sources)), 0) FROM closure_rows s)`;
  const big = `ARRAY(SELECT DISTINCT p.document_id FROM publications p WHERE p.number > ${nodes}::int / ${most})`;
  const ids = (column) =>
    `SELECT DISTINCT u.id FROM closure_rows s CROSS JOIN LATERAL unnest(s.${column}) u(id)`;
  const cte = (from) => `closure_rows AS MATERIALIZED (
       SELECT s.closure_documents, s.closure_revisions, s.closure_targets, s.closure_sources
       FROM ${from} s
       WHERE cardinality(s.closure_documents)+cardinality(s.closure_targets)+cardinality(s.closure_sources)>0),
     closure_bad AS MATERIALIZED (
       SELECT
         ARRAY(SELECT n.id FROM (${ids("closure_documents")}) n
           LEFT JOIN documents x ON x.id=n.id
           WHERE x.id IS NULL OR x.deleted_at IS NOT NULL OR NOT (${settled("x")})
             OR (x.visibility IS DISTINCT FROM 'private' AND x.visibility IS DISTINCT FROM 'shared')
             OR (x.visibility='private' AND NOT EXISTS(SELECT 1 FROM revisions r WHERE r.document_id=x.id AND r.parent_revision_id IS NULL AND r.actor_id=${actor}::uuid))) AS documents,
         ARRAY(SELECT n.revision_id FROM (
             SELECT DISTINCT u.id, u.revision_id FROM closure_rows s
             CROSS JOIN LATERAL unnest(s.closure_documents, s.closure_revisions) u(id, revision_id)) n
           JOIN documents x ON x.id=n.id
           WHERE x.visibility='shared' AND NOT x.folder_id=ANY(${shared}::uuid[])
             AND NOT EXISTS(SELECT 1 FROM publications p WHERE p.document_id=x.id AND p.revision_document_id=x.id AND p.revision_id=n.revision_id)) AS revisions,
         ARRAY(SELECT n.id FROM (${ids("closure_targets")}) n
           LEFT JOIN documents x ON x.id=n.id
           WHERE x.id IS NULL OR x.deleted_at IS NOT NULL OR x.visibility IS DISTINCT FROM 'shared' OR NOT (${settled("x")})) AS targets,
         ARRAY(SELECT n.id FROM (${ids("closure_sources")}) n
           LEFT JOIN documents x ON x.id=n.id
           WHERE x.id IS NULL OR x.deleted_at IS NOT NULL) AS sources,
         ARRAY(SELECT c.document_id FROM (
             SELECT s.document_id, s.source, ${named("s")} AS names FROM ${from} s, (SELECT ${big} AS ids) b
             WHERE (SELECT max(p.number) FROM publications p) * ${most} > ${nodes}::int
               AND (s.document_id=ANY(b.ids) OR s.closure_documents && b.ids OR s.closure_targets && b.ids OR s.closure_sources && b.ids)
             OFFSET 0) c
           CROSS JOIN LATERAL unnest(c.names) u(id)
           CROSS JOIN LATERAL (SELECT max(p.number) AS n FROM publications p WHERE p.document_id=u.id) m
           GROUP BY c.document_id, c.source HAVING sum(m.n) > ${nodes}::int) AS heavy)`;
  const bad = (column) => `(SELECT ${column} FROM closure_bad)`;
  return {
    clause: `t.closure_revision_id=t.revision_id AND NOT t.closure_denied
    AND t.closure_depth<=${depth}::int AND t.closure_nodes<=${nodes}::int AND (t.closure_bytes<=${bytes}::bigint${withPictures})
    AND (cardinality(t.closure_documents)=0 OR NOT (t.closure_documents && ${bad("documents")} OR t.closure_revisions && ${bad("revisions")}))
    AND (cardinality(t.closure_targets)=0 OR NOT t.closure_targets && ${bad("targets")})
    AND (cardinality(t.closure_sources)=0 OR NOT t.closure_sources && ${bad("sources")})
    AND NOT t.document_id=ANY(${bad("heavy")}::uuid[])`,
    cte,
  };
}

/** A folder subtree, as an uncorrelated initplan. */
const treeOf = (roots) =>
  `ARRAY(WITH RECURSIVE s(id,depth) AS (SELECT id,0 FROM folders WHERE ${roots} UNION ALL SELECT f.id,s.depth+1 FROM folders f JOIN s ON f.parent_id=s.id WHERE s.depth<${FOLDER_TREE_DEPTH}) SELECT id FROM s)`;

/** The column a date range narrows: `updated` (the matched row) or `created`. */
const dateColumn = (field) =>
  field === "created" ? "d.created_at" : "t.updated_at";

/**
 * The filters of a search (contract 3, section 2) as conditions on `t` and
 * `d`: kinds (else the hidden kinds stay out), folder tree, area, tags
 * (every one), and the date range unless `withRange` is false. A chart that
 * belongs to a document is never a hit of its own (DG-574), nor is an
 * archived design draft (DG-570).
 */
function filterSql(at, filters, actorId, { withRange = true } = {}) {
  const clauses = [inLibrarySql("d"), notArchivedDraftSql("d")];
  if (filters.kinds?.length)
    clauses.push(`d.kind=ANY(${at(filters.kinds)}::text[])`);
  else clauses.push(`d.kind<>ALL(${at(HIDDEN_KINDS)}::text[])`);
  if (filters.withinFolderId)
    clauses.push(
      `d.folder_id=ANY(${treeOf(`id=${at(filters.withinFolderId)}::uuid`)})`,
    );
  if (filters.area === "public")
    clauses.push(`d.folder_id=ANY(${treeOf("slot='public-root'")})`);
  else if (filters.area === "personal")
    clauses.push(
      `d.folder_id=ANY(${treeOf(`personal_owner_id=${at(actorId)}::uuid`)})`,
    );
  else if (filters.area === "shared")
    clauses.push(
      `d.folder_id=ANY(${treeOf(`parent_id IS NULL AND slot IS NULL AND personal_owner_id IS DISTINCT FROM ${at(actorId)}::uuid`)})`,
    );
  for (const key of filters.tagKeys ?? []) {
    const p = at(key);
    clauses.push(
      `d.id=ANY(ARRAY(SELECT x.document_id FROM document_tags x WHERE x.tag_key=${p} UNION SELECT y.id FROM folder_tags ft JOIN documents y ON y.folder_id=ft.folder_id AND y.kind='project' WHERE ft.tag_key=${p}))`,
    );
  }
  if (withRange) clauses.push(...rangeSql(at, filters));
  return clauses.join(" AND ");
}

function rangeSql(at, filters) {
  const column = dateColumn(filters.dateField);
  const out = [];
  if (filters.from) out.push(`${column}>=${at(filters.from)}::timestamptz`);
  if (filters.toBefore)
    out.push(`${column}<${at(filters.toBefore)}::timestamptz`);
  else if (filters.to) out.push(`${column}<=${at(filters.to)}::timestamptz`);
  return out;
}

/** An RFC 3339 date or date-time, as `from` and `to` take it. */
const RFC3339 =
  /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:[Zz]|[+-]\d{2}:\d{2}))?$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Contract 3, section 2: the range `from` to `to`, both inclusive, each an
 * RFC 3339 date or date-time (a date alone is that day in UTC). `{from, to,
 * toBefore}` as ISO times: a date-only `to` keeps its whole day, so it
 * becomes `toBefore`, the next day's start, compared with `<`; a date-time
 * `to` stays `to`, compared with `<=`. `null` for a value that is no such
 * date, or a range that ends before it starts.
 */
export function searchDateRange(from, to) {
  const parse = (value) => {
    if (value === undefined) return undefined;
    if (typeof value !== "string" || !RFC3339.test(value)) return null;
    const time = Date.parse(
      DATE_ONLY.test(value) ? `${value}T00:00:00Z` : value,
    );
    return Number.isFinite(time) ? time : null;
  };
  const start = parse(from),
    end = parse(to);
  if (start === null || end === null) return null;
  const before =
    end !== undefined && DATE_ONLY.test(to) ? end + 86_400_000 : undefined;
  if (
    start !== undefined &&
    end !== undefined &&
    (before === undefined ? start > end : start >= before)
  )
    return null;
  const iso = (time) =>
    time === undefined ? undefined : new Date(time).toISOString();
  return {
    from: iso(start),
    to: before === undefined ? iso(end) : undefined,
    toBefore: iso(before),
  };
}

/** Contract 2, section 5: the score of a ranked row `r` with rank `rank`. */
const scoreSql = (rank, now) =>
  `${rank} * (1 + ${RECENCY_GAIN} * exp(-GREATEST(0, EXTRACT(EPOCH FROM (${now}::timestamptz - r.updated_at)) / 86400) / ${RECENCY_DAYS})) * (CASE WHEN r.source='publication' THEN ${1 + PUBLISHED_GAIN} ELSE 1 END)`;

/** The like pattern of a folded word (backslash escapes, as the index stores text). */
export const likePattern = (word) =>
  `%${word
    .replaceAll("\0", "\n")
    .toWellFormed()
    .replace(/[\\%_]/g, "\\$&")}%`;

/**
 * The columns a candidate statement's `hit` keeps of each match: what the
 * scope, the filters and the bound read, so no match is read twice (as the
 * spike's statements). Never a vector: only the bounded set reads one.
 */
const HIT_COLUMNS = `t.document_id, t.source, t.publication_id, t.updated_at, t.title_text,
  t.revision_id, t.closure_revision_id, t.closure_denied, t.closure_depth, t.closure_nodes,
  t.closure_bytes, t.closure_documents, t.closure_revisions, t.closure_targets, t.closure_sources`;

/** The columns each ranked page row carries besides its rank. */
const PAGE_COLUMNS = `k.document_id, k.source, k.tier, k.score, k.updated_at, k.covered, k.missing,
  t.revision_id, d.created_at, d.publication_id,
  EXISTS(SELECT 1 FROM copy_origins co WHERE co.document_id=k.document_id) AS copy`;

/**
 * One ranked statement: the index finds the rows (`match`, materialized),
 * the scope and filters keep the caller's, the newest CANDIDATES (an exact
 * title first) are ranked, and one page of them is answered with the total.
 * Always one row at least: `total` with a NULL page row when the page is
 * past the end.
 *
 * DG-601: it runs unnamed, planned for its words each time. A named
 * statement under plan_cache_mode auto took a generic plan after five runs,
 * and a word in every document then took 262 ms in place of 81 ms (the
 * evidence of a two-letter prefix ran out of time). The correction, facets
 * and evidence statements, which read the same index, run unnamed too.
 */
function rankedStatement({
  match,
  where = "",
  first = "",
  rank,
  order,
  extra = "",
  join = "",
  q,
  scope,
  filters,
  page,
  now,
  values = [],
}) {
  const p = parameters(values);
  const scoped = scopeSql(p.at, scope);
  const filterClause = filterSql(p.at, filters, scope.actorId);
  // A parameter only when used: PostgreSQL cannot type an unused one.
  const phrase = `${first}${rank}`.includes("$phrase")
    ? `${p.at(q?.phrase ?? null)}::text`
    : "";
  const at = rank.includes("$now") ? `${p.at(now)}::timestamptz` : "";
  const offset = p.at(page.offset),
    limit = p.at(page.limit);
  const firstOrder = first.replaceAll("$phrase", phrase);
  const rankSql = rank.replaceAll("$phrase", phrase).replaceAll("$now", at);
  return [
    `WITH hit AS MATERIALIZED (
       SELECT ${HIT_COLUMNS} FROM document_search_text t
       WHERE ${match}${where ? ` AND ${where}` : ""}),
     ${scoped.closure("hit")},
     recent AS (
       SELECT t.document_id, t.source, t.title_text, t.updated_at
       FROM hit t JOIN documents d ON d.id=t.document_id
       WHERE ${scoped.clause} AND ${filterClause}
       ORDER BY ${firstOrder} t.updated_at DESC, t.document_id LIMIT ${CANDIDATES}),
     ranked AS (
       SELECT r.document_id, r.source, r.updated_at, ${rankSql}
       FROM recent r JOIN document_search_text t USING (document_id, source)${join}
       ${extra})
     SELECT c.total, c.considered, p.* FROM (
       SELECT (SELECT count(*) FROM ranked)::int AS total,
              (SELECT count(*) FROM recent)::int AS considered) c
     LEFT JOIN LATERAL (
       SELECT ${PAGE_COLUMNS}
       FROM ranked k JOIN document_search_text t USING (document_id, source)
       JOIN documents d ON d.id=k.document_id
       ORDER BY ${order} OFFSET ${offset} LIMIT ${limit}) p ON true`,
    p.values,
  ];
}

const RELEVANCE = "k.tier, k.score DESC, k.updated_at DESC, k.document_id";
const NEWEST = "k.updated_at DESC, k.document_id";
const TITLE_TIER =
  "CASE WHEN r.title_text=$phrase THEN 0 WHEN ts_filter(t.head_tsv, '{a}') @@ $1::tsquery THEN 1";

/**
 * Stage `all`, statement 1 (named): every word in the title, part labels
 * and identifiers (`head_tsv`), tiers 0 to 2, ranked on `head_tsv`.
 * `titleOnly` keeps tiers 0 and 1. With `sort: "updated"` the one statement
 * of the stage: every match (`tsv`), tiers 0 to 3, newest first; with
 * `namedOnly` (objective `jump`) the named matches only, tiers 0 to 2.
 */
export function namedStatement({ q, scope, filters, page, now }) {
  if (filters.sort === "updated")
    return rankedStatement({
      match:
        filters.titleOnly || filters.namedOnly
          ? "t.head_tsv @@ $1::tsquery"
          : "t.tsv @@ $1::tsquery",
      where: filters.titleOnly
        ? "ts_filter(t.head_tsv, '{a}') @@ $1::tsquery"
        : "",
      rank: `${TITLE_TIER} WHEN t.head_tsv @@ $1::tsquery THEN 2 ELSE 3 END AS tier, 0::real AS score, NULL::int AS covered, NULL::int[] AS missing`,
      order: NEWEST,
      q,
      scope,
      filters,
      page,
      now,
      values: [q.all],
    });
  return rankedStatement({
    match: "t.head_tsv @@ $1::tsquery",
    where: filters.titleOnly
      ? "ts_filter(t.head_tsv, '{a}') @@ $1::tsquery"
      : "",
    first: "(t.title_text = $phrase) DESC,",
    rank: `${TITLE_TIER} ELSE 2 END AS tier, ${scoreSql(`ts_rank_cd('${WEIGHTS}', t.head_tsv, $1::tsquery, 0)`, "$now")} AS score, NULL::int AS covered, NULL::int[] AS missing`,
    order: RELEVANCE,
    q,
    scope,
    filters,
    page,
    now,
    values: [q.all],
  });
}

/**
 * Stage `all`, statement 2 (body), only when the page has room: every word,
 * but body text was needed (`tsv`, not `head_tsv`), tier 3, ranked on `tsv`.
 */
export function bodyStatement({ q, scope, filters, page, now }) {
  return rankedStatement({
    match: "t.tsv @@ $1::tsquery AND NOT (t.head_tsv @@ $1::tsquery)",
    rank: `3 AS tier, ${scoreSql(`ts_rank_cd('${WEIGHTS}', t.tsv, $1::tsquery, 0)`, "$now")} AS score, NULL::int AS covered, NULL::int[] AS missing`,
    order: filters.sort === "updated" ? NEWEST : RELEVANCE,
    q,
    scope,
    filters,
    page,
    now,
    values: [q.all],
  });
}

/**
 * Stage `any` (contract 2, section 6): at least half of the terms, most
 * terms first, over the newest CANDIDATES documents holding any term; each
 * row lists the terms (1-based) it lacks.
 */
export function anyStatement({ q, scope, filters, page, now }) {
  const need = Math.ceil(q.terms.length / 2);
  return rankedStatement({
    match: "t.tsv @@ $1::tsquery",
    join: ` CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE t.tsv @@ u.term)::int AS covered, array_agg(u.at::int) FILTER (WHERE NOT (t.tsv @@ u.term)) AS missing FROM unnest($2::tsquery[]) WITH ORDINALITY AS u(term, at)) cov`,
    extra: `WHERE cov.covered >= $3`,
    rank: `4 AS tier, ${scoreSql(`ts_rank_cd('${WEIGHTS}', t.tsv, $1::tsquery, 0)`, "$now")} AS score, cov.covered, cov.missing`,
    order:
      filters.sort === "updated"
        ? NEWEST
        : "k.covered DESC, k.score DESC, k.updated_at DESC, k.document_id",
    q,
    scope,
    filters,
    page,
    now,
    values: [q.any, q.terms, need],
  });
}

/**
 * Stage `infix` (contract 2, section 6): today's test, every word as a
 * fragment of the folded text (`search_text`, or the title alone with
 * `titleOnly`), through the trigram index; newest first, no score, tier 5.
 */
export function infixStatement({ q, scope, filters, page, now }) {
  const column = filters.titleOnly ? "t.title_text" : "t.search_text";
  const p = parameters();
  const likes = q.words.map((w) => `${column} LIKE ${p.at(likePattern(w))}`);
  return rankedStatement({
    match: likes.join(" AND "),
    rank: `5 AS tier, 0::real AS score, NULL::int AS covered, NULL::int[] AS missing`,
    order: NEWEST,
    q,
    scope,
    filters,
    page,
    now,
    values: p.values,
  });
}

/**
 * The correction candidates (contract 2, section 6) of every eligible word
 * at once: a word of at least CORRECTION_MIN_LENGTH letters the lexicon
 * does not hold, its nearest lexicon words (trigram similarity at least
 * CORRECTION_MIN_SIMILARITY, length within 2), at most
 * CORRECTION_CANDIDATES each, best first, each compiled as the word
 * compiler would. `null` when no word is eligible (no statement).
 */
export function correctionStatement(words) {
  const eligible = words
    .map((word, i) => ({ word, i }))
    .filter(
      ({ word }) =>
        word.length >= CORRECTION_MIN_LENGTH &&
        word.length <= 40 &&
        /^\p{L}+$/u.test(word),
    );
  if (!eligible.length) return null;
  return [
    `SELECT w.at::int AS at, l.word, l.s,
       plainto_tsquery('simple', l.word)::text AS exact,
       plainto_tsquery('${SEARCH_LANGUAGE}', l.word)::text AS stem,
       tsvector_to_array(to_tsvector('${SEARCH_LANGUAGE}', l.word)) AS stems
     FROM unnest($1::text[], $2::int[]) AS w(word, at)
     CROSS JOIN LATERAL (
       SELECT x.word, extensions.similarity(x.word, w.word) AS s FROM search_lexicon x
       WHERE x.word OPERATOR(extensions.%) w.word AND abs(length(x.word) - length(w.word)) <= 2
       ORDER BY extensions.similarity(x.word, w.word) DESC, x.word LIMIT ${CORRECTION_CANDIDATES}) l
     WHERE NOT EXISTS (SELECT 1 FROM search_lexicon k WHERE k.word = w.word)
       AND l.s >= ${CORRECTION_MIN_SIMILARITY}
     ORDER BY w.at, l.s DESC, l.word`,
    [eligible.map((e) => e.word), eligible.map((e) => e.i)],
  ];
}

/**
 * The facets of a first page (contract 2, section 4) in one statement over
 * the newest CANDIDATES matches of the stage that answered, every filter but
 * the date range applied (objective `jump`, `namedOnly`: the named matches
 * only): the rows grouped by day of both dates, kind and
 * whether the range keeps them (`groups`), and the tags of the rows the
 * range keeps, most frequent first, the label as first written (`tags`).
 * Every row of the scope counts (DG-500): the scope leaves out each row
 * whose closure the caller cannot read (`closureSql`).
 */
export function facetsStatement({ stage, q, scope, filters }) {
  const p = parameters();
  let match,
    where = "";
  if (stage === "infix") {
    const column = filters.titleOnly ? "t.title_text" : "t.search_text";
    match = q.words
      .map((w) => `${column} LIKE ${p.at(likePattern(w))}`)
      .join(" AND ");
  } else if (stage === "any") {
    const query = p.at(q.any);
    match = `t.tsv @@ ${query}::tsquery`;
    where = `(SELECT count(*) FROM unnest(${p.at(q.terms)}::tsquery[]) u(term) WHERE t.tsv @@ u.term) >= ${p.at(Math.ceil(q.terms.length / 2))}`;
  } else {
    const query = p.at(q.all);
    match =
      filters.titleOnly || filters.namedOnly
        ? `t.head_tsv @@ ${query}::tsquery`
        : `t.tsv @@ ${query}::tsquery`;
    if (filters.titleOnly)
      where = `ts_filter(t.head_tsv, '{a}') @@ ${query}::tsquery`;
  }
  const scoped = scopeSql(p.at, scope);
  const filterClause = filterSql(p.at, filters, scope.actorId, {
    withRange: false,
  });
  const range = rangeSql(p.at, filters);
  return [
    `WITH hit AS MATERIALIZED (
       SELECT ${HIT_COLUMNS} FROM document_search_text t
       WHERE ${match}${where ? ` AND ${where}` : ""}),
     ${scoped.closure("hit")},
     recent AS (
       SELECT t.document_id, t.updated_at, d.created_at, d.kind, d.folder_id,
              ${range.length ? range.join(" AND ") : "true"} AS in_range
       FROM hit t JOIN documents d ON d.id=t.document_id
       WHERE ${scoped.clause} AND ${filterClause}
       ORDER BY t.updated_at DESC, t.document_id LIMIT ${CANDIDATES})
     SELECT
       (SELECT coalesce(json_agg(g), '[]'::json) FROM (
          SELECT to_char(date_trunc('day', updated_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS u,
                 to_char(date_trunc('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS c,
                 kind AS k, in_range AS r, count(*)::int AS n
          FROM recent GROUP BY 1, 2, 3, 4) g) AS groups,
       (SELECT count(*) FROM recent)::int AS considered,
       (SELECT coalesce(json_agg(x), '[]'::json) FROM (
          SELECT (array_agg(y.label ORDER BY y.created_at, y.label))[1] AS tag,
                 count(DISTINCT y.document_id)::int AS count
          FROM (
            SELECT a.document_id, a.tag_key, a.label, a.created_at
            FROM recent r JOIN document_tags a ON a.document_id=r.document_id WHERE r.in_range
            UNION ALL
            SELECT r.document_id, b.tag_key, b.label, b.created_at
            FROM recent r JOIN folder_tags b ON b.folder_id=r.folder_id
            WHERE r.in_range AND r.kind='project') y
          GROUP BY y.tag_key ORDER BY count(DISTINCT y.document_id) DESC, y.tag_key
          LIMIT ${TAG_COUNTS}) x) AS tags`,
    p.values,
  ];
}

/**
 * The evidence of a page (contract 2, section 7) in one statement: for each
 * authorized hit `{id, source, revisionId}` its best parts of that very
 * source and revision (A4), at most EVIDENCE_PARTS, by rank on the part's
 * vector then document order, with the number of matching rows (`total`)
 * and, for a step, its place among the document's steps.
 */
export function evidenceStatement(hits, query) {
  return [
    `SELECT h.document_id, p.part_type, p.part_id, p.label, p.body, p.ordinal, p.total::int AS total,
       CASE WHEN p.part_type='step' THEN (
         SELECT count(DISTINCT coalesce(s.part_id, s.label))::int FROM document_search_parts s
         WHERE s.document_id=h.document_id AND s.source=h.source AND s.part_type='step'
           AND s.ordinal < p.ordinal
           AND coalesce(s.part_id, s.label) <> coalesce(p.part_id, p.label)) END AS step_index
     FROM unnest($1::uuid[], $2::text[], $3::uuid[]) WITH ORDINALITY AS h(document_id, source, revision_id, at)
     CROSS JOIN LATERAL (
       SELECT x.part_type, x.part_id, x.label, x.body, x.ordinal, count(*) OVER () AS total
       FROM document_search_parts x
       WHERE x.document_id=h.document_id AND x.source=h.source AND x.revision_id=h.revision_id
         AND x.tsv @@ $4::tsquery
       ORDER BY ts_rank_cd('${WEIGHTS}', x.tsv, $4::tsquery, 0) DESC, x.ordinal
       LIMIT ${EVIDENCE_PARTS}) p
     ORDER BY h.at, p.ordinal`,
    [
      hits.map((h) => h.id),
      hits.map((h) => h.source),
      hits.map((h) => h.revisionId),
      query,
    ],
  ];
}

/**
 * DG-515 (contract 3, section 3): the kinds a whole-document item of part
 * type `asset` may have: the kinds a reference may point at (the picker's
 * `PICKABLE`, src/managed/reference-picker/model.ts), Image assets, charts and
 * whiteboards (DG-537: a whiteboard's picker finds them). A caller that takes
 * fewer kinds names its own in `kinds`.
 */
export const ASSET_KINDS = Object.freeze([
  "diagram",
  "component",
  "doc",
  "project",
  "product",
  "story",
  "image",
  "chart",
  "whiteboard",
]);

/**
 * DG-515 (contract 3, section 2): with `target`, the documents a reference
 * search never answers: the target itself and every live document that
 * already reaches it through reference edges (a head's or a current
 * publication's pins), directly or through other documents, the include
 * cycle a save would refuse. One recursive walk up the reverse index
 * (`reference_edges_target`), each document once, so a cycle in the edges
 * ends it. A whiteboard never extends it (DG-537): it places documents, which
 * no save refuses as an include. `target` is the placed parameter.
 */
const reachingTargetSql = (target) => `reach(id) AS (
       SELECT ${target}::uuid
       UNION
       SELECT e.source_document_id FROM reach r
       JOIN reference_edges e ON e.target_document_id=r.id
       JOIN documents s ON s.id=e.source_document_id AND s.deleted_at IS NULL
       WHERE s.kind<>'whiteboard')`;

/**
 * Objective `reference` (contract 3, section 1): parts by name, in the
 * caller's scope and filters, of `partTypes` (`asset`: whole documents of
 * ASSET_KINDS by their named text). A part whose label holds every word
 * first, then its identifiers, then its text; the current publication
 * before a draft, newer before older. One row per part (its first row), one
 * page. DG-515: with `target` (a document id) nothing of the target and of
 * a document that already includes it (`reachingTargetSql`).
 */
export function referenceStatement({
  q,
  scope,
  filters,
  partTypes,
  page,
  target,
}) {
  const p = parameters([q.all]);
  const scoped = scopeSql(p.at, scope);
  const filterClause = filterSql(p.at, filters, scope.actorId);
  const types = partTypes.filter((type) => type !== "asset");
  const assets = partTypes.includes("asset");
  // DG-485: `asset` alone asks for whole documents only: the part branch
  // matches no type then (an empty list), instead of every part type.
  const typeList = p.at(types.length || assets ? types : PART_TYPES);
  const assetKinds = assets ? p.at(ASSET_KINDS) : null;
  const offset = p.at(page.offset),
    limit = p.at(page.limit);
  const reach = target ? reachingTargetSql(p.at(target)) : null;
  const outside = (column) =>
    reach ? ` AND ${column} NOT IN (SELECT id FROM reach)` : "";
  const assetRows = assets
    ? `UNION ALL
       SELECT t.document_id, t.source, NULL::text AS part_type, NULL::text AS part_id, NULL::text AS label, NULL::text AS body, -1 AS ordinal,
         CASE WHEN ts_filter(t.head_tsv, '{a}') @@ $1::tsquery THEN 0 ELSE 1 END AS tier, t.updated_at, t.revision_id
       FROM document_search_text t JOIN documents d ON d.id=t.document_id
       WHERE t.head_tsv @@ $1::tsquery AND d.kind=ANY(${assetKinds}::text[])${outside("t.document_id")} AND ${scoped.clause} AND ${filterClause}`
    : "";
  // The rows the scope is applied to, for the closure checks
  // (`closure_bad`): each matched part's text row, and with assets each
  // whole document's row its named text matches.
  const closedAssets = assets
    ? `UNION ALL
       SELECT ${HIT_COLUMNS} FROM document_search_text t JOIN documents d ON d.id=t.document_id
       WHERE t.head_tsv @@ $1::tsquery AND d.kind=ANY(${assetKinds}::text[])${outside("t.document_id")}`
    : "";
  return [
    `WITH ${reach ? `RECURSIVE ${reach},\n     ` : ""}hit AS MATERIALIZED (
       SELECT x.document_id, x.source, x.ordinal FROM document_search_parts x
       WHERE x.tsv @@ $1::tsquery AND x.part_type=ANY(${typeList}::text[])${outside("x.document_id")}),
     closed AS MATERIALIZED (
       SELECT ${HIT_COLUMNS} FROM document_search_text t
       WHERE (t.document_id, t.source) IN (SELECT document_id, source FROM hit)
       ${closedAssets}),
     ${scoped.closure("closed")},
     parts AS (
       SELECT DISTINCT ON (x.document_id, x.source, x.part_type, coalesce(x.part_id, x.label))
         x.document_id, x.source, x.part_type, x.part_id, x.label, x.body, x.ordinal,
         CASE WHEN ts_filter(x.tsv, '{b}') @@ $1::tsquery THEN 0
              WHEN ts_filter(x.tsv, '{b,c}') @@ $1::tsquery THEN 1 ELSE 2 END AS tier,
         t.updated_at, t.revision_id
       FROM hit h JOIN document_search_parts x USING (document_id, source, ordinal)
       JOIN document_search_text t ON t.document_id=x.document_id AND t.source=x.source AND t.revision_id=x.revision_id
       JOIN documents d ON d.id=x.document_id
       WHERE ${scoped.clause} AND ${filterClause}
       ORDER BY x.document_id, x.source, x.part_type, coalesce(x.part_id, x.label), x.ordinal),
     found AS (SELECT * FROM parts ${assetRows}),
     bounded AS (SELECT * FROM found ORDER BY updated_at DESC, document_id, ordinal LIMIT ${CANDIDATES})
     SELECT c.total, k.* FROM (SELECT count(*)::int AS total FROM bounded) c
     LEFT JOIN LATERAL (
       SELECT b.document_id, b.source, b.part_type, b.part_id, b.label, b.body, b.tier, b.updated_at,
              b.revision_id, d.created_at, d.publication_id,
              EXISTS(SELECT 1 FROM copy_origins co WHERE co.document_id=b.document_id) AS copy
       FROM bounded b JOIN documents d ON d.id=b.document_id
       ORDER BY b.tier, (b.source='publication') DESC, b.updated_at DESC, b.document_id, b.ordinal
       OFFSET ${offset} LIMIT ${limit}) k ON true`,
    p.values,
  ];
}

/**
 * `usedIn` of objective `reference`: per target document the number of
 * distinct documents in the caller's scope whose head or publication
 * references it (never a count of documents the caller cannot reach).
 * Whiteboards are not counted, as "Used in" does not list them yet (DG-541).
 */
export function usedInStatement(ids, scope) {
  const p = parameters([ids]);
  const shared = p.at(scope.drafts),
    readable = p.at(scope.readable);
  return [
    `SELECT e.target_document_id AS id, count(DISTINCT e.source_document_id)::int AS n
     FROM reference_edges e JOIN documents d ON d.id=e.source_document_id
     WHERE e.target_document_id=ANY($1::uuid[]) AND d.deleted_at IS NULL AND d.kind<>'whiteboard'
       AND ((e.role='head' AND d.folder_id=ANY(${shared}::uuid[]))
         OR (e.role='publication' AND e.publication_id=d.publication_id AND d.folder_id=ANY(${readable}::uuid[])))
     GROUP BY e.target_document_id`,
    p.values,
  ];
}

/**
 * Contract 3, section 4: where a part opens, as an app route that exists.
 * `stepIndex` is a step's place (0-based) among its document's steps.
 * DG-533: `kind` is the document's stored kind. A whiteboard's part opens
 * with the board's scope grammar (src/routes/use-hash.ts
 * `writeWhiteboardScope`): an element is the object of that ID
 * (`&object=<id>`, a frame and a layout included: each is an object of the
 * board), a step the step of that ID (`&step=<id>`, never an index); a part
 * without a board ID (an area, see search-parts.ts) opens the board.
 */
export function partLink(documentId, part, kind) {
  const doc = `#m/doc/${documentId}`;
  const id = typeof part?.id === "string" ? part.id : "";
  if (kind === "whiteboard") {
    if (!ID_PATTERN.test(id)) return doc;
    if (part?.type === "element") return `${doc}&object=${id}`;
    if (part?.type === "step") return `${doc}&step=${id}`;
    return doc;
  }
  switch (part?.type) {
    case "element":
    case "flow":
      return id && id.length <= FOCUS_MAX
        ? `${doc}&focus=${encodeURIComponent(id)}`
        : doc;
    case "step":
      return Number.isInteger(part.stepIndex) && part.stepIndex >= 0
        ? `${doc}&step=${part.stepIndex}`
        : doc;
    case "section":
      return SECTION_ID.test(id) ? `${doc}&section=${id}` : doc;
    case "slide":
    case "scene":
      return SCENE_KEY.test(id) ? `#story/${documentId}/${id}` : doc;
    case "route":
      return ROUTE_ID.test(id) ? `#story/${documentId}&route=${id}` : doc;
    default:
      return doc;
  }
}

/** Contract 3, section 3: a hit's state. */
export const hitState = (row) =>
  row.copy ? "copy" : row.source === "publication" ? "published" : "draft";

const DAY = 86_400_000;
const monthIndex = (date) => date.getUTCFullYear() * 12 + date.getUTCMonth();
const monthStart = (index) =>
  new Date(Date.UTC(Math.floor(index / 12), index % 12, 1));

/** Contract 3, section 3: a timeline's `byKind` holds at most this many kinds, as `counts.byKind`. */
export const TIMELINE_KINDS = 64;

/**
 * DG-514: the kinds a first page's facets name per kind, the same for
 * `counts.byKind` and `timeline.byKind`: every kind of the facet groups,
 * sorted by name, at most TIMELINE_KINDS.
 */
export function facetKinds(groups) {
  return [
    ...new Set(
      groups.map((g) => g.k).filter((k) => typeof k === "string" && k),
    ),
  ]
    .sort()
    .slice(0, TIMELINE_KINDS);
}

/**
 * Contract 2, section 4: `counts` of the facet groups, over the rows inside
 * the date range (`r`); `byKind` names only kinds of `facetKinds`, so it
 * names no kind the timeline leaves out.
 */
export function facetCounts(groups) {
  const kinds = new Set(facetKinds(groups));
  const byKind = {};
  let all = 0;
  for (const g of groups)
    if (g.r) {
      all += g.n;
      if (kinds.has(g.k)) byKind[g.k] = (byKind[g.k] ?? 0) + g.n;
    }
  return { all, byKind };
}

/**
 * Contract 2, section 4: the timeline of the facet groups (`{u, c, k, n}`,
 * `u` and `c` as `YYYY-MM-DD`, `k` the kind) for both dates: the axis from
 * the oldest date (at least eleven months back) to the current month; weeks
 * under 120 days, quarters past 30 months, else months; at most
 * TIMELINE_BUCKETS buckets (anything older goes into the first).
 *
 * DG-514: `byKind` holds the same series for each kind on the same axis
 * (at most TIMELINE_KINDS kinds, by name), so a kind tab draws bars that
 * sum to its own count; with at most TIMELINE_KINDS kinds, the series of
 * every kind add up to `updated` and `created`.
 */
export function timelineOf(groups, now) {
  const today = new Date(now);
  const current = monthIndex(today);
  let oldest = current - 11;
  for (const g of groups)
    for (const day of [g.u, g.c]) {
      const m = monthIndex(new Date(`${day}T00:00:00Z`));
      if (m < oldest) oldest = m;
    }
  const months = current - oldest + 1;
  const end = monthStart(current + 1);
  let unit, start, bucketOf, count;
  if ((end - monthStart(oldest)) / DAY < 120) {
    unit = "week";
    start = new Date(monthStart(oldest));
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    count = Math.min(TIMELINE_BUCKETS, Math.ceil((end - start) / (7 * DAY)));
    bucketOf = (date) => Math.floor((date - start) / (7 * DAY));
  } else if (months > 30) {
    unit = "quarter";
    const first = Math.floor(oldest / 3) * 3;
    count = Math.min(TIMELINE_BUCKETS, Math.floor(current / 3) - first / 3 + 1);
    const firstShown = (Math.floor(current / 3) - count + 1) * 3;
    start = monthStart(firstShown);
    bucketOf = (date) => Math.floor((monthIndex(date) - firstShown) / 3);
  } else {
    unit = "month";
    count = Math.min(TIMELINE_BUCKETS, months);
    const firstShown = current - count + 1;
    start = monthStart(firstShown);
    bucketOf = (date) => monthIndex(date) - firstShown;
  }
  const series = () => ({
    updated: new Array(count).fill(0),
    created: new Array(count).fill(0),
  });
  const total = series();
  const kinds = facetKinds(groups);
  const byKind = Object.fromEntries(kinds.map((k) => [k, series()]));
  const place = (list, day, n) => {
    const i = bucketOf(new Date(`${day}T00:00:00Z`));
    list[Math.max(0, Math.min(count - 1, i))] += n;
  };
  for (const g of groups)
    for (const into of Object.hasOwn(byKind, g.k)
      ? [total, byKind[g.k]]
      : [total]) {
      place(into.updated, g.u, g.n);
      place(into.created, g.c, g.n);
    }
  return {
    unit,
    start: start.toISOString(),
    end: end.toISOString(),
    updated: total.updated,
    created: total.created,
    byKind,
  };
}

/**
 * The ranked cursor position `{s, c, o}`: the stage that answered, the
 * corrected words (stage `corrected`), the offset into its order. `null`
 * for a first page; a malformed one is refused.
 */
export function rankedPosition(position) {
  if (position === null || position === undefined) return null;
  if (
    !position ||
    Object.getPrototypeOf(position) !== Object.prototype ||
    !STAGES.includes(position.s) ||
    !Number.isInteger(position.o) ||
    position.o < 1 ||
    position.o >= MAX_HITS ||
    (position.s === "corrected"
      ? !Array.isArray(position.c) ||
        position.c.length < 1 ||
        position.c.length > MAX_WORDS ||
        position.c.some((w) => typeof w !== "string" || !w || w.length > 256)
      : position.c !== undefined) ||
    Object.keys(position).some((k) => !["s", "c", "o"].includes(k))
  )
    return undefined;
  return position;
}

/**
 * A search leg: `leg(ms, work)` runs `work(send)` inside the read
 * transaction `tx` through its bounded savepoint (`tx.bounded`, the store's
 * seam): its statements end after `ms`, and sequential scans are off for
 * them, since the planner does not count reading a large vector out of line
 * (TOAST): for a word in most documents it read every `tsv` (140 ms of a
 * 190 ms facets statement at 20,000 documents, `scripts/search-timing.mjs`)
 * where the index finds the same rows in 5 ms (contract 2, section 4: the
 * index decides a match). Resolves to whether the work finished; a
 * statement that ran out of time (57014) rolls the savepoint back, leaves
 * the transaction usable and resolves false. No leg takes a connection or a
 * transaction of its own.
 */
export function boundedLeg(tx) {
  return async (ms, work) =>
    (await tx.bounded(ms, () => work((sql, values) => tx.query(sql, values))))
      .finished === true;
}

/**
 * Contract 2, section 6: a correction is kept only when the caller gets a
 * hit with it; the lexicon holds words of text the caller may not read, so
 * a correction that finds nothing for this caller is never shown or named.
 * `survivors` is the number of the page's rows the policy step kept. A
 * first page of stage `corrected` none of whose rows survived answers the
 * original words with stage `none`: no hits, no correction, no facets of
 * the corrected words. Any other answer is returned as it is.
 */
export function withoutHiddenCorrection(answer, survivors) {
  if (answer.stage !== "corrected" || survivors > 0) return answer;
  return {
    ...answer,
    q: answer.base ?? answer.q,
    stage: "none",
    corrected: undefined,
    rows: [],
    ended: true,
    capped: false,
    facets: null,
  };
}

/** A ranked statement's answer: its page rows, total and candidates read. */
function rankedRows(result) {
  const first = result.rows[0];
  return {
    total: first?.total ?? 0,
    considered: first?.considered ?? 0,
    rows: result.rows.filter((row) => row.document_id !== null),
  };
}

/**
 * The ladder of contract 2, section 6, for one page: the stage that
 * answers, its page rows (at most `size + OVERFETCH`, from `position.o` on)
 * and, on a first page, its facets. Stages: `all` (named, then body when the
 * page has room), `infix` (only when no lexical stage found anything; the
 * last with `literal`), `corrected` (one word at a time, its lexicon
 * neighbours best first, kept only when they find something, at most
 * CORRECTION_CANDIDATES attempts in all), `any` (at least ANY_MIN_WORDS
 * terms; `mode: "any"` starts there), else `none`. A continuation runs only
 * the stage its position names. `namedOnly` (objective `jump`, contract 3,
 * section 1): the named statement of stage `all` alone, tiers 0 to 2; no
 * body statement and no other stage.
 *
 * DG-514: with a date range, stages `all`, `infix` and `any` are chosen by
 * what the question finds before the range (`beforeRange`); a stage that
 * finds rows only outside it answers with no rows and its facets. Stage
 * `corrected` still needs a row inside the range: a correction is named
 * only with a hit the caller gets (`withoutHiddenCorrection`), so a
 * correction found only outside the range moves the ladder on: to `any`
 * for ANY_MIN_WORDS or more terms (which `beforeRange` can settle), else
 * to `none`.
 *
 * `leg(ms, run)` runs `run(query)` bounded (`boundedLeg`): its statements
 * end after `ms`; it resolves to whether it finished. A leg that ran out of
 * time keeps what it found (the named hits when the body statement ran out)
 * and marks the answer `partial`.
 */
export async function rankedStages({
  leg,
  words,
  typing,
  mode,
  literal,
  namedOnly = false,
  scope,
  filters: asked,
  position,
  size,
  now,
}) {
  const filters = namedOnly ? { ...asked, namedOnly: true } : asked;
  const at = new Date(now).toISOString();
  const offset = position?.o ?? 0;
  const page = {
    offset,
    limit: Math.max(0, Math.min(size + OVERFETCH, MAX_HITS - offset)),
  };
  const answer = {
    q: null,
    base: null,
    stage: "none",
    corrected: undefined,
    rows: [],
    ended: true,
    capped: false,
    partial: false,
    facets: null,
    statements: 0,
  };
  const args = { scope, filters, now: at };
  let query;
  const run = async (statement) => {
    answer.statements++;
    return query(...statement);
  };
  const compile = async (list, live) =>
    compiledQuery(list, (await run(compileStatement(list, live))).rows);
  const ranked = async (statement) => {
    const found = rankedRows(await run(statement));
    if (found.considered >= CANDIDATES) answer.capped = true;
    return found;
  };
  // `kept(found)`: the named hits, settled before the body statement runs,
  // so a body statement that runs out of time leaves them in the answer.
  const all = async (q, kept) => {
    if (!q.terms.length) return { rows: [], ended: true };
    const named = await ranked(namedStatement({ q, ...args, page }));
    let rows = named.rows;
    if (
      filters.sort !== "updated" &&
      !filters.titleOnly &&
      !namedOnly &&
      rows.length < page.limit
    ) {
      if (rows.length) kept?.({ rows, ended: false });
      const body = await ranked(
        bodyStatement({
          q,
          ...args,
          page: {
            offset: Math.max(0, page.offset - named.total),
            limit: page.limit - rows.length,
          },
        }),
      );
      rows = rows.concat(body.rows);
    }
    return { rows, ended: rows.length < page.limit };
  };
  const any = async (q) => {
    if (!q.terms.length) return { rows: [], ended: true };
    const found = await ranked(anyStatement({ q, ...args, page }));
    return { rows: found.rows, ended: found.rows.length < page.limit };
  };
  const infix = async (q) => {
    const found = await ranked(infixStatement({ q, ...args, page }));
    return { rows: found.rows, ended: found.rows.length < page.limit };
  };
  const settle = (stage, q, found) => {
    answer.stage = stage;
    answer.q = q;
    answer.rows = found.rows;
    answer.ended = found.ended;
  };
  const facets = async (stage, q) => {
    if (position !== null) return;
    const result = await run(
      facetsStatement({
        stage: stage === "corrected" ? "all" : stage,
        q,
        scope,
        filters,
      }),
    );
    const row = result.rows[0];
    if (row?.considered >= CANDIDATES) answer.capped = true;
    answer.facets = row ?? null;
  };
  // DG-514 (contract 3, section 3): the date range narrows the stage's rows,
  // it never chooses the stage. A first page whose stage finds nothing
  // inside the range still answers with that stage, no rows and its facets
  // when the question finds rows before the range (the facets statement
  // counts them without it), so the timeline stays and a range never moves
  // the ladder on to another stage. Without a range no rows means no
  // matches, and nothing more is read.
  const ranged = Boolean(filters.from || filters.to || filters.toBefore);
  const beforeRange = async (stage, q) => {
    if (!ranged || position !== null) return false;
    if (stage !== "infix" && !q.terms.length) return false;
    await facets(stage, q);
    if (answer.facets?.considered > 0) return true;
    answer.facets = null;
    return false;
  };
  const within = async (ms, work) => {
    if (answer.partial) return;
    const finished = await leg(ms, async (send) => {
      query = send;
      await work();
    });
    if (!finished) answer.partial = true;
  };
  let base = null;
  if (page.limit === 0) return answer;

  // A continuation: the stage its position names, nothing else.
  if (position !== null) {
    await within(STATEMENT_MS, async () => {
      if (position.s === "corrected") {
        const q = await compile(position.c, false);
        answer.corrected = position.c.join(" ");
        settle(
          "corrected",
          q,
          await all(q, (found) => settle("corrected", q, found)),
        );
        return;
      }
      const q = await compile(words, typing);
      const found =
        position.s === "all"
          ? await all(q, (named) => settle("all", q, named))
          : position.s === "any"
            ? await any(q)
            : await infix(q);
      settle(position.s, q, found);
    });
    return answer;
  }

  await within(STATEMENT_MS, async () => {
    base = await compile(words, typing);
    answer.q = base;
    answer.base = base;
    const stage = mode === "any" && !namedOnly ? "any" : "all";
    const found =
      stage === "any"
        ? await any(base)
        : await all(base, (named) => settle("all", base, named));
    if (!found.rows.length) {
      if (await beforeRange(stage, base)) settle(stage, base, found);
      return;
    }
    settle(stage, base, found);
    await facets(stage, base);
  });
  if (answer.stage !== "none" || !base || mode === "any" || namedOnly)
    return answer;

  await within(INFIX_BUDGET_MS, async () => {
    const found = await infix(base);
    if (!found.rows.length) {
      if (await beforeRange("infix", base)) settle("infix", base, found);
      return;
    }
    settle("infix", base, found);
    await facets("infix", base);
  });
  if (answer.stage !== "none" || literal || !base.terms.length) return answer;

  await within(STATEMENT_MS, async () => {
    // Only the words that are terms are corrected (never a stop word).
    const statement = correctionStatement(
      base.words.map((word) => (base.termWords.includes(word) ? word : "")),
    );
    if (!statement) return;
    const candidates = (await run(statement)).rows;
    let q = base,
      found = null,
      attempts = 0;
    for (const index of [...new Set(candidates.map((c) => c.at))]) {
      for (const candidate of candidates.filter((c) => c.at === index)) {
        if (attempts >= CORRECTION_CANDIDATES) break;
        attempts++;
        const next = correctedQuery(q, index, candidate);
        const result = await all(next, (named) => {
          settle("corrected", next, named);
          answer.corrected = next.words.join(" ");
        });
        if (result.rows.length) {
          q = next;
          found = result;
          break;
        }
      }
    }
    if (!found) return;
    settle("corrected", q, found);
    answer.corrected = q.words.join(" ");
    await facets("corrected", q);
  });
  if (answer.stage !== "none" || base.terms.length < ANY_MIN_WORDS)
    return answer;

  await within(STATEMENT_MS, async () => {
    const found = await any(base);
    if (!found.rows.length) {
      if (await beforeRange("any", base)) settle("any", base, found);
      return;
    }
    settle("any", base, found);
    await facets("any", base);
  });
  return answer;
}
