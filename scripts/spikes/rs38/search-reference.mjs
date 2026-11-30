/**
 * RS-38 reference rules: the search index and the ranked query, as plain SQL
 * over PostgreSQL full-text search and pg_trgm. A spike, not product code:
 * it has no policy engine, no cursors and no budgets. It exists so the
 * contracts' rules can be run against the fixtures in
 * tests/fixtures/search/ (ranking-proof.mjs).
 *
 * `db` is anything with `query(sql, params) -> { rows }` (pg's Client, a
 * pool, or PGlite).
 */

/** Case- and diacritic-folded, as src/spec/search-fields.ts `normalizeText`. */
export const fold = (text) =>
  String(text).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Contract 2, section 2: the field weights, D C B A. */
export const WEIGHTS = "{0.1, 0.2, 0.4, 1.0}";
/** Contract 2, section 5: boosts. */
export const RECENCY_GAIN = 0.2;
export const RECENCY_DAYS = 180;
export const PUBLISHED_GAIN = 0.1;
/** Contract 2, section 6: the ladder. */
export const CORRECTION_MIN_SIMILARITY = 0.45;
export const CORRECTION_MIN_LENGTH = 4;
export const ANY_MIN_WORDS = 3;
export const MAX_WORDS = 16;
export const EVIDENCE_PARTS = 3;
/** Contract 2, section 4: a ranked stage looks at its newest matches only. */
export const CANDIDATES = 1000;

export const SCHEMA = `
CREATE EXTENSION IF NOT EXISTS pg_trgm;
-- Contract 2, section 8: the index answers a search; a vector is never read to decide a match.
SET enable_seqscan = off;
CREATE TABLE documents (
  id text PRIMARY KEY,
  kind text NOT NULL,
  folder_id text NOT NULL,
  title text NOT NULL,
  updated_at timestamptz NOT NULL,
  published boolean NOT NULL,
  deleted_at timestamptz
);
CREATE INDEX documents_folder ON documents(folder_id);
-- Migration 044's table, plus two vectors (contract 1, section 3):
-- head_tsv is small (title A, part labels B, identifiers C) and ranked for
-- every match; tsv adds the body (D) and is ranked for a bounded set.
CREATE TABLE document_search_text (
  document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('head','publication')),
  title_text text NOT NULL,
  search_text text NOT NULL,
  head_tsv tsvector NOT NULL,
  tsv tsvector NOT NULL,
  PRIMARY KEY (document_id, source)
);
CREATE INDEX document_search_text_head_tsv ON document_search_text USING gin (head_tsv);
CREATE INDEX document_search_text_tsv ON document_search_text USING gin (tsv);
CREATE INDEX documents_updated ON documents(updated_at DESC, id);
CREATE INDEX document_search_text_trgm ON document_search_text USING gin (search_text gin_trgm_ops);
-- Contract 1, section 4: one row per part.
CREATE TABLE document_search_parts (
  document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('head','publication')),
  ordinal integer NOT NULL,
  part_type text NOT NULL,
  part_id text,
  label text NOT NULL,
  body text NOT NULL,
  tsv tsvector NOT NULL,
  PRIMARY KEY (document_id, source, ordinal)
);
CREATE INDEX document_search_parts_tsv ON document_search_parts USING gin (tsv);
-- Contract 1, section 5: the words corrections may propose.
CREATE TABLE search_lexicon (word text PRIMARY KEY);
CREATE INDEX search_lexicon_trgm ON search_lexicon USING gin (word gin_trgm_ops);
`;

/** Both vectors of one text: exact tokens and the language's stems. */
const vector = (param, language, weight) =>
  `setweight(to_tsvector('simple', ${param}) || to_tsvector('${language}', ${param}), '${weight}')`;

/** The lexicon's words of a folded text: letters only, 4 to 40 long. */
export const lexiconWords = (folded) => [
  ...new Set(folded.match(/\p{L}{4,40}/gu) ?? []),
];

/**
 * Writes one document's rows for one source (contract 1, section 6): the
 * document row and its part rows, replacing what was there. `parts` are
 * `{type, id, label, ids?, body}` in document order.
 */
export async function indexSource(db, language, doc, source, parts) {
  await db.query(
    "DELETE FROM document_search_parts WHERE document_id=$1 AND source=$2",
    [doc.id, source],
  );
  const title = fold(doc.title);
  const labels = [],
    ids = [],
    bodies = [];
  let ordinal = 0;
  for (const part of parts) {
    const label = fold(part.label ?? ""),
      id = fold(part.ids ?? part.id ?? ""),
      body = fold(part.body ?? "");
    labels.push(label);
    ids.push(id);
    bodies.push(body);
    await db.query(
      `INSERT INTO document_search_parts(document_id,source,ordinal,part_type,part_id,label,body,tsv)
       VALUES($1,$2,$3,$4,$5,$6,$7, ${vector("$8", language, "B")} || ${vector("$9", language, "C")} || ${vector("$10", language, "D")})`,
      [
        doc.id,
        source,
        ordinal++,
        part.type,
        part.id ?? null,
        part.label ?? "",
        part.body ?? "",
        label,
        id,
        body,
      ],
    );
  }
  const all = [title, ...labels, ...ids, ...bodies].join("\n");
  await db.query(
    `INSERT INTO document_search_text(document_id,source,title_text,search_text,head_tsv,tsv)
     VALUES($1,$2,$3,$4,
       ${vector("$3", language, "A")} || ${vector("$5", language, "B")} || ${vector("$6", language, "C")},
       ${vector("$3", language, "A")} || ${vector("$5", language, "B")} || ${vector("$6", language, "C")} || ${vector("$7", language, "D")})
     ON CONFLICT (document_id,source) DO UPDATE SET title_text=EXCLUDED.title_text, search_text=EXCLUDED.search_text, head_tsv=EXCLUDED.head_tsv, tsv=EXCLUDED.tsv`,
    [
      doc.id,
      source,
      title,
      all,
      labels.join("\n"),
      ids.join("\n"),
      bodies.join("\n"),
    ],
  );
  const words = lexiconWords(all);
  if (words.length)
    await db.query(
      "INSERT INTO search_lexicon(word) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING",
      [words],
    );
}

/** The folded, distinct query words (at most MAX_WORDS). */
export const queryWords = (query) =>
  [...new Set(fold(query).trim().split(/\s+/).filter(Boolean))].slice(
    0,
    MAX_WORDS,
  );

/**
 * Each word as a tsquery text: its exact tokens OR its stem; the last word
 * of a query being typed also as a prefix. A stop word of `language` has no
 * term (contract 2, section 3). One statement for the whole query.
 */
async function wordQueries(db, language, words, typing) {
  const last = words.length - 1;
  const { rows } = await db.query(
    `SELECT plainto_tsquery('simple', w.word)::text AS exact,
            plainto_tsquery('${language}', w.word)::text AS stem,
            CASE WHEN w.prefix THEN to_tsquery('simple', quote_literal(w.word) || ':*')::text END AS pre
     FROM unnest($1::text[], $2::boolean[]) WITH ORDINALITY AS w(word, prefix, at) ORDER BY w.at`,
    [
      words,
      words.map(
        (word, i) => typing && i === last && /^[\p{L}\p{N}]+$/u.test(word),
      ),
    ],
  );
  return rows
    .filter((row) => row.stem)
    .map(
      (row) =>
        `(${[row.exact, row.stem, row.pre].filter(Boolean).join(" | ")})`,
    );
}

const scopeSql = `
  d.deleted_at IS NULL
  AND t.source = CASE WHEN d.folder_id = ANY($2::text[]) THEN 'head' ELSE 'publication' END
  AND (d.folder_id = ANY($2::text[]) OR d.folder_id = ANY($3::text[]))
  AND ($4::text[] IS NULL OR d.kind = ANY($4::text[]))`;

const scoreSql = `
  r * (1 + ${RECENCY_GAIN} * exp(-GREATEST(0, EXTRACT(EPOCH FROM ($5::timestamptz - updated_at)) / 86400) / ${RECENCY_DAYS}))
    * (CASE WHEN published THEN ${1 + PUBLISHED_GAIN} ELSE 1 END)`;

const COLUMNS =
  "t.document_id, t.source, d.kind, d.folder_id, d.title, d.updated_at, d.published";

/**
 * The candidates of a ranked stage: the index finds the matching rows (a
 * bitmap scan, no vector is read), the scope keeps the caller's, and the
 * newest CANDIDATES of them go on to be ranked. `first` orders ahead of
 * recency (an exact title is never cut off).
 */
const candidates = (match, first = "") => `
  hit AS MATERIALIZED (
    SELECT t.document_id, t.source, t.title_text FROM document_search_text t WHERE ${match}),
  recent AS (
    SELECT ${COLUMNS}, t.title_text
    FROM hit t JOIN documents d ON d.id = t.document_id
    WHERE ${scopeSql}
    ORDER BY ${first} d.updated_at DESC, t.document_id LIMIT ${CANDIDATES})`;

/**
 * Stage `all` (contract 2, sections 4 and 5): every word. First the matches
 * a title, a part label or an identifier explains (tiers 0 to 2, ranked on
 * the small vector); then, only when the page has room, the matches that
 * need body text (tier 3), ranked on the full vector.
 */
async function lexical(db, q, scope, input) {
  const params = [
    q.all,
    scope.drafts,
    scope.readable,
    input.kinds ?? null,
    input.now,
    q.phrase,
  ];
  const named = await db.query(
    `WITH ${candidates("t.head_tsv @@ $1::tsquery", "(t.title_text = $6) DESC,")},
     cand AS (
       SELECT recent.*,
         CASE WHEN recent.title_text = $6 THEN 0
              WHEN ts_filter(t.head_tsv, '{a}') @@ $1::tsquery THEN 1
              ELSE 2 END AS tier,
         ts_rank_cd('${WEIGHTS}', t.head_tsv, $1::tsquery, 0) AS r
       FROM recent JOIN document_search_text t USING (document_id, source))
     SELECT *, ${scoreSql} AS score, (SELECT count(*) FROM recent)::int AS considered FROM cand
     ORDER BY tier, score DESC, updated_at DESC, document_id LIMIT $7`,
    [...params, input.limit],
  );
  const hits = named.rows.map((row) => ({ ...row, match: "lexical" }));
  let capped = (named.rows[0]?.considered ?? 0) >= CANDIDATES;
  if (hits.length >= input.limit) return { hits, capped };
  const body = await db.query(
    `WITH ${candidates("t.tsv @@ $1::tsquery AND NOT (t.head_tsv @@ $1::tsquery)")},
     cand AS (
       SELECT recent.*, 3 AS tier, ts_rank_cd('${WEIGHTS}', t.tsv, $1::tsquery, 0) AS r
       FROM recent JOIN document_search_text t USING (document_id, source)
       WHERE $6::text IS NOT NULL)
     SELECT *, ${scoreSql} AS score, (SELECT count(*) FROM recent)::int AS considered FROM cand
     ORDER BY score DESC, updated_at DESC, document_id LIMIT $7`,
    [...params, input.limit - hits.length],
  );
  capped ||= (body.rows[0]?.considered ?? 0) >= CANDIDATES;
  return {
    hits: [...hits, ...body.rows.map((row) => ({ ...row, match: "lexical" }))],
    capped,
  };
}

/** Stage `infix` (contract 2, section 6): today's substring test, when no word matches. */
async function infix(db, q, scope, input, seen, room) {
  if (room <= 0) return [];
  const likes = q.words
    .map((_, i) => `t.search_text LIKE $${i + 8}`)
    .join(" AND ");
  const { rows } = await db.query(
    `SELECT t.document_id, t.source, d.kind, d.folder_id, d.title, d.updated_at, d.published, 5 AS tier, 0::real AS score
     FROM document_search_text t JOIN documents d ON d.id = t.document_id
     WHERE ${scopeSql} AND $1::text IS NOT NULL AND $5::timestamptz IS NOT NULL
       AND NOT (t.document_id = ANY($6::text[])) AND ${likes}
     ORDER BY d.updated_at DESC, t.document_id LIMIT $7`,
    [
      "infix",
      scope.drafts,
      scope.readable,
      input.kinds ?? null,
      input.now,
      seen,
      room,
      ...q.words.map((w) => `%${w.replace(/[\\%_]/g, "\\$&")}%`),
    ],
  );
  return rows.map((row) => ({ ...row, match: "infix" }));
}

/**
 * Stage `any` (contract 2, section 6): most words first, at least half of
 * them, over the newest CANDIDATES documents holding any word.
 */
async function relaxed(db, q, scope, input) {
  const need = Math.ceil(q.terms.length / 2);
  const { rows } = await db.query(
    `WITH ${candidates("t.tsv @@ $1::tsquery")},
     cand AS (
       SELECT recent.*,
         (SELECT count(*) FROM unnest($6::tsquery[]) term WHERE t.tsv @@ term)::int AS covered,
         ts_rank_cd('${WEIGHTS}', t.tsv, $1::tsquery, 0) AS r
       FROM recent JOIN document_search_text t USING (document_id, source))
     SELECT *, 4 AS tier, ${scoreSql} AS score FROM cand WHERE covered >= $7
     ORDER BY covered DESC, score DESC, updated_at DESC, document_id LIMIT $8`,
    [
      q.any,
      scope.drafts,
      scope.readable,
      input.kinds ?? null,
      input.now,
      q.terms,
      need,
      input.limit,
    ],
  );
  return rows.map((row) => ({ ...row, match: "any" }));
}

/**
 * The best parts of each hit: why it matched and where to open it
 * (contract 2, section 7). One statement for the whole page.
 */
async function evidence(db, q, hits) {
  if (!hits.length) return hits;
  const { rows } = await db.query(
    `SELECT h.document_id, p.part_type, p.part_id, p.label, p.body,
            ts_headline('simple', p.label || E'\\n' || p.body, $3::tsquery, 'HighlightAll=true, StartSel=«, StopSel=»') AS marked
     FROM unnest($1::text[], $2::text[]) AS h(document_id, source)
     CROSS JOIN LATERAL (
       SELECT p.* FROM document_search_parts p
       WHERE p.document_id = h.document_id AND p.source = h.source AND p.tsv @@ $3::tsquery
       ORDER BY ts_rank_cd('${WEIGHTS}', p.tsv, $3::tsquery, 0) DESC, p.ordinal LIMIT ${EVIDENCE_PARTS}) p`,
    [hits.map((hit) => hit.document_id), hits.map((hit) => hit.source), q.any],
  );
  for (const hit of hits)
    hit.parts = rows.filter((row) => row.document_id === hit.document_id);
  return hits;
}

/** A word the lexicon does not hold, replaced by its nearest word, or null. */
async function correctWord(db, word) {
  if (word.length < CORRECTION_MIN_LENGTH || !/^\p{L}+$/u.test(word))
    return null;
  const known = await db.query("SELECT 1 FROM search_lexicon WHERE word = $1", [
    word,
  ]);
  if (known.rows.length) return null;
  const { rows } = await db.query(
    `SELECT word, similarity(word, $1) AS s FROM search_lexicon
     WHERE word % $1 AND abs(length(word) - length($1)) <= 2
     ORDER BY s DESC, word LIMIT 5`,
    [word],
  );
  return rows
    .filter((row) => row.s >= CORRECTION_MIN_SIMILARITY)
    .map((row) => row.word);
}

async function compile(db, language, words, typing) {
  const terms = await wordQueries(db, language, words, typing);
  return {
    words,
    terms,
    phrase: words.join(" "),
    all: terms.join(" & "),
    any: terms.join(" | "),
  };
}

/**
 * The ranked search (contract 2). `input`: `{query, mode?: "all"|"any",
 * kinds?, limit?, now, typing?}`; `scope`: `{drafts, readable}` folder ids.
 * Answers `{stage, corrected, hits}`; each hit has `document_id, source,
 * tier, score, match, parts`; `capped` is true when body ranking looked at
 * the newest CANDIDATES matches only.
 */
export async function search(db, language, scope, input) {
  const args = { limit: 20, typing: true, mode: "all", ...input };
  const words = queryWords(args.query);
  if (!words.length) return { stage: "none", corrected: null, hits: [] };
  let capped = false;
  const run = async (q) => {
    if (!q.terms.length) return [];
    const ranked = await lexical(db, q, scope, args);
    capped = ranked.capped;
    if (ranked.hits.length) return ranked.hits;
    // Stage `infix`: only when no word-level match exists at all.
    return infix(db, q, scope, args, [], args.limit);
  };
  let q = await compile(db, language, words, args.typing);
  if (args.mode === "any") {
    const hits = await evidence(db, q, await relaxed(db, q, scope, args));
    return { stage: hits.length ? "any" : "none", corrected: null, hits };
  }
  let hits = await run(q);
  if (hits.length)
    return {
      stage: hits[0].match === "infix" ? "infix" : "all",
      corrected: null,
      capped,
      hits: await evidence(db, q, hits),
    };
  // Correction: one word at a time, kept only when the caller gets a hit
  // (so a correction never names a word only unreadable text holds).
  for (const [i, word] of words.entries()) {
    for (const candidate of (await correctWord(db, word)) ?? []) {
      const fixed = words.map((w, at) => (at === i ? candidate : w));
      const fq = await compile(db, language, fixed, false);
      hits = await run(fq);
      if (hits.length)
        return {
          stage: "corrected",
          corrected: fixed.join(" "),
          hits: await evidence(db, fq, hits),
        };
    }
  }
  if (q.terms.length >= ANY_MIN_WORDS) {
    hits = await evidence(db, q, await relaxed(db, q, scope, args));
    if (hits.length) return { stage: "any", corrected: null, hits };
  }
  return { stage: "none", corrected: null, hits: [] };
}

/**
 * Reference lookup (contract 3, objective `reference`): parts by name. A
 * part whose label holds every word comes first, then its ids, then its
 * text; published before draft, newer before older.
 */
export async function searchParts(db, language, scope, input) {
  const args = { limit: 20, ...input };
  const q = await compile(db, language, queryWords(args.query), true);
  if (!q.terms.length) return { hits: [] };
  const { rows } = await db.query(
    `SELECT p.document_id, p.part_type, p.part_id, p.label, d.title, d.kind,
       CASE WHEN ts_filter(p.tsv, '{b}') @@ $1::tsquery THEN 0
            WHEN ts_filter(p.tsv, '{b,c}') @@ $1::tsquery THEN 1 ELSE 2 END AS tier
     FROM document_search_parts p
     JOIN document_search_text t ON t.document_id = p.document_id AND t.source = p.source
     JOIN documents d ON d.id = p.document_id
     WHERE ${scopeSql} AND p.tsv @@ $1::tsquery
       AND ($5::text[] IS NULL OR p.part_type = ANY($5::text[]))
     ORDER BY tier, d.published DESC, d.updated_at DESC, p.document_id, p.ordinal LIMIT $6`,
    [
      q.all,
      scope.drafts,
      scope.readable,
      args.kinds ?? null,
      args.partTypes ?? null,
      args.limit,
    ],
  );
  return { hits: rows };
}
