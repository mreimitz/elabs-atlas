import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CANDIDATES,
  MAX_HITS,
  TIMELINE_BUCKETS,
  anyStatement,
  bodyStatement,
  compileStatement,
  compiledQuery,
  correctedQuery,
  correctionStatement,
  evidenceStatement,
  facetsStatement,
  hitState,
  infixStatement,
  likePattern,
  namedStatement,
  partLink,
  rankedPosition,
  referenceStatement,
  timelineOf,
  typedTerms,
  usedInStatement,
} from "../../server/managed/search-query.mjs";
// Fix round 1: the helpers read through the module, so a missing export
// fails its own test only.
import * as searchQuery from "../../server/managed/search-query.mjs";
import { FACTS_LIMITS } from "../../server/managed/facts.mjs";

/**
 * DG-480: the ranked search's SQL builders and pure helpers
 * (server/managed/search-query.mjs). The statements run in
 * scripts/integration/managed-search-ranked.test.mjs; here every builder's
 * parameters are checked without a database.
 */

const ID = "11111111-1111-4111-8111-111111111111";
const DOC = "22222222-2222-4222-8222-222222222222";
const scope = {
  drafts: [ID],
  readable: [ID],
  unsettled: [],
  actorId: ID,
};
const rows = [
  { at: 1, exact: "'cloud'", stem: "'cloud'", pre: null, stems: ["cloud"] },
  { at: 2, exact: "'the'", stem: "", pre: null, stems: [] },
  {
    at: 3,
    exact: "'gateways'",
    stem: "'gateway'",
    pre: "'gateways':*",
    stems: ["gateway"],
  },
];
const q = compiledQuery(["cloud", "the", "gateways"], rows);
const FILTERS = [
  {},
  { titleOnly: true },
  { sort: "updated" },
  { sort: "updated", titleOnly: true },
  {
    kinds: ["diagram"],
    withinFolderId: ID,
    area: "personal",
    tagKeys: ["edge"],
    dateField: "created",
    from: "2026-01-01T00:00:00.000Z",
    to: "2026-02-01T00:00:00.000Z",
  },
  { area: "public" },
  { area: "shared", from: "2026-01-01T00:00:00.000Z" },
];
const page = { offset: 0, limit: 55 };
const now = "2026-11-30T00:00:00.000Z";

/**
 * Every value of `[sql, values]` is named in the SQL as `$n`, and nothing
 * names a value that is not there: PostgreSQL cannot type a parameter no
 * expression uses ("could not determine data type of parameter").
 */
function assertParameters([sql, values], label) {
  const named = new Set([...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
  for (let n = 1; n <= values.length; n++)
    assert.ok(named.has(n), `${label}: $${n} is never used`);
  for (const n of named)
    assert.ok(n >= 1 && n <= values.length, `${label}: $${n} has no value`);
}

test("every ranked statement names each of its parameters", () => {
  for (const filters of FILTERS) {
    const label = JSON.stringify(filters);
    const args = { q, scope, filters, page, now };
    assertParameters(namedStatement(args), `named ${label}`);
    assertParameters(bodyStatement(args), `body ${label}`);
    assertParameters(anyStatement(args), `any ${label}`);
    assertParameters(infixStatement(args), `infix ${label}`);
    for (const stage of ["all", "corrected", "any", "infix"])
      assertParameters(
        facetsStatement({ stage, q, scope, filters }),
        `facets ${stage} ${label}`,
      );
    for (const partTypes of [["section"], ["asset"], ["element", "asset"]])
      assertParameters(
        referenceStatement({ q, scope, filters, partTypes, page }),
        `reference ${partTypes} ${label}`,
      );
    // DG-515: the target's walk names its own parameter too.
    for (const partTypes of [["section"], ["asset"], ["element", "asset"]])
      assertParameters(
        referenceStatement({ q, scope, filters, partTypes, page, target: DOC }),
        `reference ${partTypes} target ${label}`,
      );
  }
  assertParameters(compileStatement(["a", "b"], true), "compile");
  assertParameters(correctionStatement(["clowd", "x"]), "correction");
  assertParameters(
    evidenceStatement([{ id: DOC, source: "head", revisionId: ID }], q.any),
    "evidence",
  );
  assertParameters(usedInStatement([DOC], scope), "usedIn");
});

test("a ranked statement ranks the newest candidates and pages after them", () => {
  const [sql, values] = namedStatement({ q, scope, filters: {}, page, now });
  assert.match(sql, /WITH hit AS MATERIALIZED/);
  assert.match(sql, new RegExp(`LIMIT ${CANDIDATES}\\)`));
  // Each match is read once: the bound reads the hit's own columns, never
  // the index row again (a second read cost 10 ms at 20,000 documents).
  for (const [text] of [
    [sql],
    facetsStatement({ stage: "all", q, scope, filters: {} }),
  ]) {
    assert.match(text, /FROM hit t JOIN documents d/);
    assert.doesNotMatch(text, /FROM hit h JOIN document_search_text/);
  }
  // The tsquery is a direct parameter, never folded into the text.
  assert.equal(values[0], q.all);
  assert.doesNotMatch(sql, /cloud/);
  // A hidden kind stays out unless asked for by kind.
  assert.ok(values.some((v) => Array.isArray(v) && v.includes("theme")));
  const [, asked] = namedStatement({
    q,
    scope,
    filters: { kinds: ["theme"] },
    page,
    now,
  });
  assert.ok(asked.some((v) => Array.isArray(v) && v[0] === "theme"));
  assert.ok(
    !asked.some((v) => Array.isArray(v) && v.includes("catalog-entry")),
  );
});

test("the compiled query drops stop words and keeps the typing prefix", () => {
  assert.deepEqual(q.termWords, ["cloud", "gateways"]);
  assert.equal(
    q.all,
    "('cloud' | 'cloud') & ('gateways' | 'gateway' | 'gateways':*)",
  );
  assert.equal(
    q.any,
    "('cloud' | 'cloud') | ('gateways' | 'gateway' | 'gateways':*)",
  );
  assert.equal(q.phrase, "cloud the gateways");
  assert.deepEqual(q.stems, ["cloud", "gateway"]);
  // Only stop words: each matches by its exact tokens.
  const stops = compiledQuery(
    ["the", "a"],
    [
      { at: 1, exact: "'the'", stem: "", pre: null, stems: [] },
      { at: 2, exact: "'a'", stem: "", pre: null, stems: [] },
    ],
  );
  assert.equal(stops.all, "('the') & ('a')");
  // A correction replaces one word and drops every prefix.
  const fixed = correctedQuery(q, 0, {
    word: "clout",
    exact: "'clout'",
    stem: "'clout'",
    stems: ["clout"],
  });
  assert.deepEqual(fixed.words, ["clout", "the", "gateways"]);
  assert.equal(fixed.all, "('clout' | 'clout') & ('gateways' | 'gateway')");
});

test("the word compiler marks only a last plain word as a prefix", () => {
  assert.deepEqual(compileStatement(["api", "gate"], true)[1][1], [
    false,
    true,
  ]);
  assert.deepEqual(compileStatement(["api", "gate"], false)[1][1], [
    false,
    false,
  ]);
  assert.deepEqual(compileStatement(["api", "c++"], true)[1][1], [
    false,
    false,
  ]);
  assert.equal(correctionStatement(["api", "x1y2"]), null);
});

test("typed terms take kind: and in: out of the query", () => {
  assert.deepEqual(typedTerms("kind:Diagram cloud in:public kind:diagram x"), {
    kinds: ["diagram"],
    area: "public",
    rest: "cloud x",
  });
  assert.deepEqual(typedTerms("in:nowhere kind:Bad_Kind a:b"), {
    kinds: [],
    area: undefined,
    rest: "in:nowhere kind:Bad_Kind a:b",
  });
});

test("a like pattern escapes the wildcard characters", () => {
  assert.equal(likePattern("a%b_c\\d"), "%a\\%b\\_c\\\\d%");
  assert.equal(likePattern("x\0y"), "%x\ny%");
});

test("a part links to a route that exists, or to its document", () => {
  const doc = `#m/doc/${DOC}`;
  assert.equal(
    partLink(DOC, { type: "element", id: "api gw" }),
    `${doc}&focus=api%20gw`,
  );
  assert.equal(partLink(DOC, { type: "element", id: "x".repeat(201) }), doc);
  assert.equal(partLink(DOC, { type: "step", stepIndex: 2 }), `${doc}&step=2`);
  assert.equal(partLink(DOC, { type: "step", stepIndex: null }), doc);
  assert.equal(
    partLink(DOC, { type: "section", id: "s-overview" }),
    `${doc}&section=s-overview`,
  );
  // A section without a heading id links to the document.
  assert.equal(partLink(DOC, { type: "section", id: null }), doc);
  assert.equal(
    partLink(DOC, { type: "slide", id: "intro/one" }),
    `#story/${DOC}/intro/one`,
  );
  assert.equal(partLink(DOC, { type: "scene", id: "Bad Key" }), doc);
  assert.equal(
    partLink(DOC, { type: "route", id: "r1" }),
    `#story/${DOC}&route=r1`,
  );
  assert.equal(partLink(DOC, { type: "card", id: "c" }), doc);
});

test("a hit's state names a copy, a publication or a draft", () => {
  assert.equal(hitState({ copy: true, source: "head" }), "copy");
  assert.equal(hitState({ copy: false, source: "publication" }), "published");
  assert.equal(hitState({ copy: false, source: "head" }), "draft");
});

test("the timeline keeps both dates in at most 36 buckets", () => {
  const today = "2026-11-30T12:00:00.000Z";
  const months = timelineOf(
    [
      { u: "2026-11-02", c: "2026-10-03", n: 2 },
      { u: "2026-06-15", c: "2026-01-01", n: 1 },
    ],
    today,
  );
  assert.equal(months.unit, "month");
  assert.equal(months.start, "2025-12-01T00:00:00.000Z");
  assert.equal(months.end, "2026-12-01T00:00:00.000Z");
  assert.equal(months.updated.length, 12);
  assert.equal(months.updated[11], 2);
  assert.equal(months.updated[6], 1);
  assert.equal(months.created[10], 2);
  assert.equal(months.created[1], 1);
  const quarters = timelineOf(
    [{ u: "2010-01-01", c: "2009-01-01", n: 4 }],
    today,
  );
  assert.equal(quarters.unit, "quarter");
  assert.equal(quarters.updated.length, TIMELINE_BUCKETS);
  // Anything older than the axis counts in the first bucket.
  assert.equal(quarters.updated[0], 4);
  assert.equal(quarters.created[0], 4);
});

test("DG-514: the timeline counts per kind on the same axis, and the kinds sum to the whole", () => {
  const today = "2026-11-30T12:00:00.000Z";
  const groups = [
    { u: "2026-11-02", c: "2026-10-03", k: "diagram", n: 2 },
    { u: "2026-06-15", c: "2026-01-01", k: "story", n: 1 },
    { u: "2026-11-20", c: "2026-11-20", k: "story", n: 3 },
    { u: "2026-03-01", c: "2026-03-01", k: "document", n: 1 },
  ];
  const timeline = timelineOf(groups, today);
  assert.deepEqual(Object.keys(timeline.byKind), [
    "diagram",
    "document",
    "story",
  ]);
  const sum = (series) => series.reduce((a, b) => a + b, 0);
  for (const field of ["updated", "created"]) {
    const kinds = Object.values(timeline.byKind);
    for (const kind of kinds)
      assert.equal(kind[field].length, timeline[field].length);
    timeline[field].forEach((total, i) =>
      assert.equal(
        kinds.reduce((a, kind) => a + kind[field][i], 0),
        total,
        `${field}[${i}]`,
      ),
    );
  }
  assert.equal(sum(timeline.byKind.story.updated), 4);
  assert.equal(sum(timeline.byKind.diagram.created), 2);
  assert.equal(timeline.byKind.story.updated[11], 3);
  // No groups, no kinds.
  assert.deepEqual(timelineOf([], today).byKind, {});
});

test("DG-514: with more than 64 kinds, counts and the timeline name the same kinds", () => {
  const today = "2026-11-30T12:00:00.000Z";
  // 70 kinds, the later names first, each with one row inside the range.
  const names = Array.from(
    { length: 70 },
    (_, i) => `k${String(i).padStart(2, "0")}`,
  );
  const groups = [...names]
    .reverse()
    .map((k) => ({ u: "2026-11-02", c: "2026-11-02", k, n: 1, r: true }));
  const counts = searchQuery.facetCounts(groups);
  const timeline = timelineOf(groups, today);
  assert.equal(counts.all, 70, "every row counts in all");
  assert.equal(Object.keys(counts.byKind).length, 64);
  assert.deepEqual(
    Object.keys(counts.byKind).sort(),
    Object.keys(timeline.byKind),
    "the same 64 kinds, by name",
  );
  // A row outside the range is in the timeline, never in counts.
  const outside = searchQuery.facetCounts([
    { u: "2025-01-02", c: "2025-01-02", k: "doc", n: 2, r: false },
    { u: "2026-11-02", c: "2026-11-02", k: "diagram", n: 1, r: true },
  ]);
  assert.deepEqual(outside, { all: 1, byKind: { diagram: 1 } });
});

test("a ranked cursor position is exactly {s, c, o}", () => {
  assert.equal(rankedPosition(null), null);
  assert.deepEqual(rankedPosition({ s: "all", o: 55 }), { s: "all", o: 55 });
  assert.deepEqual(rankedPosition({ s: "corrected", c: ["cloud"], o: 5 }), {
    s: "corrected",
    c: ["cloud"],
    o: 5,
  });
  for (const bad of [
    { s: "all", o: 0 },
    { s: "all", o: MAX_HITS },
    { s: "none", o: 5 },
    { s: "all", o: 5, c: ["x"] },
    { s: "corrected", o: 5 },
    { s: "corrected", o: 5, c: [] },
    { s: "all", o: 5, x: 1 },
    { s: "all", o: 1.5 },
    "all:5",
    [],
  ])
    assert.equal(rankedPosition(bad), undefined, JSON.stringify(bad));
});

/**
 * A read transaction double for the ladder: answers each search statement
 * by its kind and counts them (`tx.bounded` adds no search statement of its
 * own). `timeOut` names the statement kinds that run out of time (57014).
 */
function ladderTx({
  named = 1,
  body = 1,
  timeOut = [],
  considered = named + body,
} = {}) {
  const sent = [];
  const kindOf = (sql) =>
    /plainto_tsquery\('simple', w\.word\)/.test(sql)
      ? "compile"
      : /AS groups/.test(sql)
        ? "facets"
        : /NOT \(t\.head_tsv @@ \$1::tsquery\)/.test(sql)
          ? "body"
          : /FROM document_search_parts x/.test(sql) &&
              /h\.revision_id/.test(sql)
            ? "evidence"
            : /search_lexicon/.test(sql)
              ? "correction"
              : / LIKE /.test(sql)
                ? "infix"
                : /cov\.covered/.test(sql)
                  ? "any"
                  : /WITH hit AS MATERIALIZED/.test(sql)
                    ? "named"
                    : "other";
  const pageRows = (n, tier) => [
    ...Array.from({ length: n }, (_, i) => ({
      total: n,
      considered: n,
      document_id: `d-${tier}-${i}`,
      source: "head",
      tier,
    })),
    ...(n ? [] : [{ total: 0, considered: 0, document_id: null }]),
  ];
  const tx = {
    sent,
    async query(sql) {
      const kind = kindOf(sql);
      sent.push(kind);
      if (timeOut.includes(kind))
        throw Object.assign(Error("canceling statement"), { code: "57014" });
      if (kind === "compile")
        return {
          rows: [
            {
              at: 1,
              exact: "'cloud'",
              stem: "'cloud'",
              pre: null,
              stems: ["cloud"],
            },
          ],
        };
      if (kind === "named") return { rows: pageRows(named, 1) };
      if (kind === "body") return { rows: pageRows(body, 3) };
      if (kind === "facets")
        return { rows: [{ groups: [], considered, tags: [] }] };
      return { rows: [] };
    },
    async bounded(ms, fn) {
      try {
        return { finished: true, value: await fn(tx) };
      } catch (error) {
        if (error?.code === "57014") return { finished: false };
        throw error;
      }
    },
  };
  return tx;
}
const ladderArgs = (tx, extra = {}) => ({
  leg: searchQuery.boundedLeg(tx),
  words: ["cloud"],
  typing: false,
  mode: "all",
  literal: false,
  scope,
  filters: {},
  position: null,
  size: 20,
  now,
  ...extra,
});

test("fix 1: a date-only to keeps its whole day; a date-time to is inclusive", () => {
  const range = searchQuery.searchDateRange;
  assert.equal(typeof range, "function");
  assert.deepEqual(range(undefined, "2026-11-30"), {
    from: undefined,
    to: undefined,
    toBefore: "2026-12-01T00:00:00.000Z",
  });
  assert.deepEqual(range("2026-11-30", "2026-11-30T12:00:00Z"), {
    from: "2026-11-30T00:00:00.000Z",
    to: "2026-11-30T12:00:00.000Z",
    toBefore: undefined,
  });
  // A time on the `to` day is inside a date-only range.
  assert.deepEqual(range("2026-11-30T18:00:00Z", "2026-11-30"), {
    from: "2026-11-30T18:00:00.000Z",
    to: undefined,
    toBefore: "2026-12-01T00:00:00.000Z",
  });
  assert.deepEqual(
    range("2026-12-31", "2026-12-31").toBefore,
    "2027-01-01T00:00:00.000Z",
  );
  for (const [from, to] of [
    ["2026-12-01", "2026-11-30"],
    ["2026-11-30T00:00:01Z", "2026-11-30T00:00:00Z"],
    [undefined, "2026-13-01"],
    [undefined, "yesterday"],
    [undefined, 20261130],
  ])
    assert.equal(range(from, to), null, `${from} ${to}`);
  // The statements compare before the next day, never at midnight.
  for (const statement of [
    namedStatement({
      q,
      scope,
      filters: { toBefore: "2026-12-01T00:00:00.000Z" },
      page,
      now,
    }),
    facetsStatement({
      stage: "all",
      q,
      scope,
      filters: { toBefore: "2026-12-01T00:00:00.000Z" },
    }),
  ]) {
    assertParameters(statement, "toBefore");
    assert.match(statement[0], /t\.updated_at<\$\d+::timestamptz/);
    assert.ok(statement[1].includes("2026-12-01T00:00:00.000Z"));
  }
});

test("fix 2: a body statement that runs out of time keeps the named hits and answers partial", async () => {
  const tx = ladderTx({ named: 2, timeOut: ["body"] });
  const answer = await searchQuery.rankedStages(ladderArgs(tx));
  assert.equal(answer.partial, true);
  assert.equal(answer.stage, "all");
  assert.deepEqual(
    answer.rows.map((r) => r.document_id),
    ["d-1-0", "d-1-1"],
  );
  assert.equal(answer.ended, false, "the rest of the page may follow");
  assert.deepEqual(tx.sent, ["compile", "named", "body"]);
});

test("fix 4: a first page that stage all answers runs at most 8 of the search's own statements (role map as one; policy step and savepoint control not counted)", async () => {
  const tx = ladderTx({ named: 3, body: 2 });
  const answer = await searchQuery.rankedStages(ladderArgs(tx));
  assert.equal(answer.stage, "all");
  assert.equal(answer.rows.length, 5);
  // The ladder: the word compiler, named, body (the page has room), the
  // facets (timeline and tag counts in one statement).
  assert.deepEqual(tx.sent, ["compile", "named", "body", "facets"]);
  assert.equal(answer.statements, 4);
  // The read service then reads the evidence of the decided hits once.
  await tx.query(
    ...evidenceStatement(
      answer.rows.map((r) => ({ id: DOC, source: r.source, revisionId: ID })),
      answer.q.any,
    ),
  );
  assert.equal(tx.sent.at(-1), "evidence");
  // Contract 2, section 9 counts the search's own statements: the role map
  // (one, cached per transaction; read-services.mjs `folderRoles`), the
  // compiler, named, body, the evidence, the hits' tags (`attachHitTags`)
  // and the facets. It does not count the policy step (`policyScan`, the
  // listings' rule), the savepoint and settings statements of each bounded
  // step, or the folder loads of a role map that is not cached yet
  // (docs/managed-platform-contract.md, "At most 8 ...").
  const ROLE_MAP = 1,
    HIT_TAGS = 1;
  assert.ok(tx.sent.length + ROLE_MAP + HIT_TAGS <= 8, String(tx.sent));
});

test("DG-514: a range that keeps no row of stage all still answers stage all with its facets", async () => {
  const range = {
    from: "2001-01-01T00:00:00.000Z",
    toBefore: "2001-01-02T00:00:00.000Z",
  };
  // The question finds 4 documents; none inside the range.
  const tx = ladderTx({ named: 0, body: 0, considered: 4 });
  const answer = await searchQuery.rankedStages(
    ladderArgs(tx, { filters: range }),
  );
  assert.equal(answer.stage, "all");
  assert.deepEqual(answer.rows, []);
  assert.equal(answer.facets?.considered, 4);
  // The facets statement decides; no later stage runs.
  assert.deepEqual(tx.sent, ["compile", "named", "body", "facets"]);
  // A question that finds nothing even without the range moves on as before.
  const nothing = ladderTx({ named: 0, body: 0, considered: 0 });
  const moved = await searchQuery.rankedStages(
    ladderArgs(nothing, { filters: range }),
  );
  assert.notEqual(moved.stage, "all");
  assert.equal(moved.facets ?? null, null);
  assert.deepEqual(nothing.sent.slice(0, 4), [
    "compile",
    "named",
    "body",
    "facets",
  ]);
  assert.ok(nothing.sent.includes("infix"), String(nothing.sent));
  // Without a range an empty stage runs no extra facets statement.
  const plain = ladderTx({ named: 0, body: 0, considered: 4 });
  await searchQuery.rankedStages(ladderArgs(plain));
  assert.deepEqual(plain.sent.slice(0, 4), [
    "compile",
    "named",
    "body",
    "infix",
  ]);
  // A later page never probes: the cursor already names its stage.
  const later = ladderTx({ named: 0, body: 0, considered: 4 });
  await searchQuery.rankedStages(
    ladderArgs(later, { filters: range, position: { s: "all", o: 20 } }),
  );
  assert.equal(later.sent.includes("facets"), false, String(later.sent));
});

test("fix 5: objective jump is named only, tiers 0 to 2", async () => {
  const empty = ladderTx({ named: 0, body: 4 });
  const none = await searchQuery.rankedStages(
    ladderArgs(empty, { namedOnly: true, words: ["cloud", "gateway", "edge"] }),
  );
  assert.equal(none.stage, "none");
  // No body, infix, correction or any statement.
  assert.deepEqual(empty.sent, ["compile", "named"]);
  const some = ladderTx({ named: 2, body: 4 });
  const found = await searchQuery.rankedStages(
    ladderArgs(some, { namedOnly: true }),
  );
  assert.equal(found.stage, "all");
  assert.ok(found.rows.every((r) => r.tier <= 2));
  assert.deepEqual(some.sent, ["compile", "named", "facets"]);
  // Newest first, too, reads only the named text (head_tsv).
  const [sql] = namedStatement({
    q,
    scope,
    filters: { sort: "updated", namedOnly: true },
    page,
    now,
  });
  assert.match(sql, /t\.head_tsv @@ \$1::tsquery/);
  assert.doesNotMatch(sql, /t\.tsv @@/);
  const [facets] = facetsStatement({
    stage: "all",
    q,
    scope,
    filters: { namedOnly: true },
  });
  assert.doesNotMatch(facets, /t\.tsv @@/);
});

test("DG-500: every statement's scope leaves out a row whose stored closure the caller cannot read", () => {
  const anyQ = { ...compiledQuery(["kelp"], []), terms: ["kelp"], any: "kelp" };
  const limits = {
    maxFolderDepth: 64,
    maxClosureDepth: 7,
    maxClosureNodes: 70,
    maxClosureBytes: 7000,
  };
  const statements = (scope) => [
    ["named", namedStatement({ q, scope, filters: {}, page, now })],
    ["body", bodyStatement({ q, scope, filters: {}, page, now })],
    ["any", anyStatement({ q, scope, filters: {}, page, now })],
    ["infix", infixStatement({ q, scope, filters: {}, page, now })],
    ...["all", "infix", "any"].map((stage) => [
      `facets ${stage}`,
      facetsStatement({ stage, q: anyQ, scope, filters: {} }),
    ]),
    [
      "reference",
      referenceStatement({
        q,
        scope,
        filters: {},
        partTypes: ["element", "asset"],
        page,
      }),
    ],
  ];
  for (const [label, [sql, values]] of statements(scope)) {
    // The closure stored for the row's own revision, never one of another.
    assert.match(sql, /t\.closure_revision_id=t\.revision_id/, label);
    assert.match(sql, /NOT t\.closure_denied/, label);
    // The policy's limits (facts.mjs FACTS_LIMITS by default).
    const limit = (column, cast) => {
      const m = new RegExp(`t\\.${column}<=\\$(\\d+)::${cast}`).exec(sql);
      assert.ok(m, `${label}: ${column}`);
      return values[Number(m[1]) - 1];
    };
    assert.equal(limit("closure_depth", "int"), FACTS_LIMITS.maxClosureDepth);
    assert.equal(limit("closure_nodes", "int"), FACTS_LIMITS.maxClosureNodes);
    assert.equal(
      limit("closure_bytes", "bigint"),
      FACTS_LIMITS.maxClosureBytes,
    );
    // DG-536: only a whiteboard's row may be larger, by its pictures' limit.
    // Its kind is read from the row's joined document: a per-row EXISTS on
    // documents doubled broad searches (DG-500's timing, 75 to 190 ms).
    const larger =
      /AND \(t\.closure_bytes<=\$\d+::bigint OR t\.closure_bytes<=\$(\d+)::bigint AND d\.kind=\$(\d+)\)/.exec(
        sql,
      );
    assert.ok(larger, label);
    assert.match(sql, /JOIN documents d ON d\.id=(t|x)\.document_id/, label);
    assert.doesNotMatch(sql, /FROM documents k\b/, label);
    assert.deepEqual(
      [values[larger[1] - 1], values[larger[2] - 1]],
      [72_000_000, "whiteboard"],
      label,
    );
    // Each part the walk reached, checked against the caller's folders
    // now: once per statement for the rows' distinct parts (`closure_bad`),
    // then each row compares its arrays with the denied ones.
    assert.match(sql, /closure_bad AS MATERIALIZED/, label);
    assert.match(
      sql,
      /unnest\(s\.closure_documents, ?s\.closure_revisions\)/,
      label,
    );
    for (const [column, bad] of [
      ["closure_documents", "documents"],
      ["closure_revisions", "revisions"],
      ["closure_targets", "targets"],
      ["closure_sources", "sources"],
    ])
      assert.match(
        sql,
        new RegExp(`t\\.${column} && \\(SELECT ${bad} FROM closure_bad\\)`),
        `${label}: ${column}`,
      );
    // The policy's publication limit: a row whose documents' highest
    // publication numbers add up past the node limit is left out.
    const heavy = /HAVING sum\(m\.n\) > \$(\d+)::int\) AS heavy/.exec(sql);
    assert.ok(heavy, `${label}: publications`);
    assert.equal(values[Number(heavy[1]) - 1], FACTS_LIMITS.maxClosureNodes);
    assert.match(sql, /t\.document_id=ANY\(\(SELECT heavy FROM closure_bad\)/);
    // DG-503: past the index lookup, only the rows naming a document with
    // a publication numbered past the limit divided by the most documents a
    // row names are summed (the index again), each document's highest
    // number read by its key, never every row of the scope.
    const most =
      "(SELECT 1+coalesce(max(cardinality(s.closure_documents)+cardinality(s.closure_targets)+cardinality(s.closure_sources)), 0) FROM closure_rows s)";
    const big = new RegExp(
      `\\(SELECT ARRAY\\(SELECT DISTINCT p\\.document_id FROM publications p WHERE p\\.number > \\$(\\d+)::int / ${most.replace(/[()+.*]/g, "\\$&")}\\) AS ids\\) b\\b`,
      "g",
    );
    const summed = sql.slice(
      sql.lastIndexOf("ARRAY(SELECT c.document_id", heavy.index),
      heavy.index,
    );
    const bigs = [...summed.matchAll(big)];
    assert.equal(bigs.length, 1, `${label}: the documents past the bound`);
    assert.equal(values[Number(bigs[0][1]) - 1], FACTS_LIMITS.maxClosureNodes);
    assert.equal(
      summed.split(
        "AND (s.document_id=ANY(b.ids) OR s.closure_documents && b.ids OR s.closure_targets && b.ids OR s.closure_sources && b.ids)",
      ).length,
      2,
      `${label}: only the rows naming one are summed`,
    );
    assert.equal(
      summed.split(
        "CROSS JOIN LATERAL (SELECT max(p.number) AS n FROM publications p WHERE p.document_id=u.id) m",
      ).length,
      2,
      `${label}: each named document's highest number, by its key`,
    );
    // A folder whose decision failed counts as denied: no row of it.
    const unsettled =
      /d\.deleted_at IS NULL AND NOT d\.folder_id=ANY\(\$(\d+)::uuid\[\]\)/.exec(
        sql,
      );
    assert.ok(unsettled, `${label}: unsettled`);
    assert.equal(values[Number(unsettled[1]) - 1], scope.unsettled, label);
    // So does a part or a publication target of the closure in one: the
    // denied parts and targets take the unsettled folders too, not only
    // the row's own folder.
    const closure = sql.slice(sql.indexOf("closure_bad AS MATERIALIZED"));
    for (const name of ["documents", "targets"]) {
      const end = closure.indexOf(`) AS ${name}`);
      assert.ok(end > 0, `${label}: ${name}`);
      const denied = closure.slice(closure.lastIndexOf("ARRAY(", end), end);
      const folder =
        /x\.folder_id=ANY\(\$(\d+)::uuid\[\]\) AND NOT x\.folder_id=ANY\(\$(\d+)::uuid\[\]\)/.exec(
          denied,
        );
      assert.ok(folder, `${label}: ${name} in an unsettled folder`);
      assert.equal(values[Number(folder[1]) - 1], scope.readable, label);
      assert.equal(values[Number(folder[2]) - 1], scope.unsettled, label);
    }
  }
  for (const [label, [sql, values]] of statements({ ...scope, limits })) {
    const at = (column) =>
      values[Number(new RegExp(`t\\.${column}<=\\$(\\d+)`).exec(sql)[1]) - 1];
    assert.equal(at("closure_depth"), 7, label);
    assert.equal(at("closure_nodes"), 70, label);
    assert.equal(at("closure_bytes"), 7000, label);
  }
});

test("DG-500: counts, timeline and tag counts take every row of the scope (no safe-row rule)", () => {
  const q = compiledQuery(["kelp"], []);
  for (const stage of ["all", "infix", "any"]) {
    const [sql] = facetsStatement({
      stage,
      q: { ...q, terms: ["kelp"], any: "kelp" },
      scope,
      filters: {},
    });
    assert.doesNotMatch(sql, /revision_dependencies/, stage);
    assert.doesNotMatch(sql, /revision_catalog_sources/, stage);
    assert.doesNotMatch(sql, /copy_origins/, stage);
    assert.doesNotMatch(sql, /\bsafe\b/, stage);
    assert.match(sql, /FROM recent GROUP BY/, stage);
    assert.match(sql, /WHERE r\.in_range/, stage);
    assert.match(sql, /\(SELECT count\(\*\) FROM recent\)::int AS considered/);
  }
});

test("fix 9: a correction no hit of the page survives is never shown", () => {
  const keep = searchQuery.withoutHiddenCorrection;
  assert.equal(typeof keep, "function");
  const base = compiledQuery(["quilwort"], []);
  const corrected = {
    q: compiledQuery(["quillwort"], []),
    base,
    stage: "corrected",
    corrected: "quillwort",
    rows: [{ document_id: DOC }],
    ended: false,
    capped: true,
    partial: false,
    facets: {
      groups: [
        { u: "2026-11-30", c: "2026-11-30", k: "diagram", r: true, n: 1 },
      ],
    },
    statements: 5,
  };
  const hidden = keep(corrected, 0);
  assert.equal(hidden.stage, "none");
  assert.equal(hidden.corrected, undefined);
  assert.equal(hidden.q, base, "the original words are answered");
  assert.deepEqual(hidden.rows, []);
  assert.equal(hidden.ended, true);
  assert.equal(hidden.facets, null, "no counts of the corrected words");
  assert.equal(hidden.capped, false);
  // A hit that survives keeps it; other stages are never touched.
  assert.equal(keep(corrected, 1), corrected);
  const all = { ...corrected, stage: "all", corrected: undefined };
  assert.equal(keep(all, 0), all);
});

test("DG-500: the stage-none rule is gone; only a hidden correction answers stage none", () => {
  // The scope leaves out every row the page policy would deny, so a page
  // the policy step empties keeps its stage (stale rows, a read-budget stop).
  assert.equal(searchQuery.withoutDeniedPage, undefined);
  assert.equal(typeof searchQuery.withoutHiddenCorrection, "function");
});

test("fix 3: a search leg runs in the transaction's bounded savepoint", async () => {
  const calls = [];
  const tx = {
    async query(sql, values) {
      calls.push(["query", sql, values]);
      if (sql === "SLOW") throw Object.assign(Error("t"), { code: "57014" });
      return { rows: [] };
    },
    async bounded(ms, fn) {
      calls.push(["bounded", ms]);
      try {
        return { finished: true, value: await fn(tx) };
      } catch (error) {
        if (error?.code === "57014") return { finished: false };
        throw error;
      }
    },
  };
  const leg = searchQuery.boundedLeg(tx);
  assert.equal(await leg(250, (send) => send("SELECT 1", [1])), true);
  assert.deepEqual(calls, [
    ["bounded", 250],
    ["query", "SELECT 1", [1]],
  ]);
  assert.equal(await leg(250, (send) => send("SLOW")), false);
  await assert.rejects(
    leg(250, () =>
      Promise.reject(Object.assign(Error("x"), { code: "40001" })),
    ),
  );
});

// DG-480: the ranges the ranked search marks (src/spec/search-fields.ts `searchRangesOf`).
const root = fileURLToPath(new URL("../../", import.meta.url));
const { searchRangesOf } = (
  await runnerImport(`${root}/src/spec/search-fields.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("a word marks its substring and a stem marks the whole token it starts", () => {
  const text = "Hybrid Architectures for Café";
  assert.deepEqual(searchRangesOf(text, ["arch"]), [{ start: 7, end: 11 }]);
  // The stem lights the whole word; the plain word only its letters.
  assert.deepEqual(searchRangesOf(text, ["architecture"], ["architectur"]), [
    { start: 7, end: 20 },
  ]);
  // A stem inside a word marks nothing.
  assert.deepEqual(searchRangesOf("rearchitect", [], ["architect"]), []);
  // Accents fold both ways, on original indices.
  assert.deepEqual(searchRangesOf(text, ["cafe"]), [{ start: 25, end: 29 }]);
  assert.deepEqual(searchRangesOf("", ["x"]), []);
});

test("DG-515: a reference target leaves out itself and every document that includes it", () => {
  const without = referenceStatement({
    q,
    scope,
    filters: {},
    partTypes: ["element", "asset"],
    page,
  });
  assert.doesNotMatch(without[0], /reference_edges|reach/);
  const [sql, values] = referenceStatement({
    q,
    scope,
    filters: {},
    partTypes: ["element", "asset"],
    page,
    target: DOC,
  });
  // One recursive walk up the reverse edges from the target, skipping a
  // deleted includer; UNION ends it on a cycle.
  assert.match(sql, /^WITH RECURSIVE reach\(id\) AS \(/);
  const walk =
    /SELECT \$(\d+)::uuid\s+UNION\s+SELECT e\.source_document_id FROM reach r\s+JOIN reference_edges e ON e\.target_document_id=r\.id\s+JOIN documents s ON s\.id=e\.source_document_id AND s\.deleted_at IS NULL\s+WHERE s\.kind<>'whiteboard'\)/.exec(
      sql,
    );
  assert.ok(walk, "the walk from the target");
  assert.equal(values[Number(walk[1]) - 1], DOC);
  // Both part rows and whole documents are left out.
  assert.match(sql, /x\.document_id NOT IN \(SELECT id FROM reach\)/);
  assert.match(sql, /t\.document_id NOT IN \(SELECT id FROM reach\)/);
  // `asset` answers whole documents of every pickable kind, images, charts and whiteboards.
  assert.deepEqual(searchQuery.ASSET_KINDS, [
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
  assert.ok(
    values.some(
      (value) =>
        Array.isArray(value) && value.join() === searchQuery.ASSET_KINDS.join(),
    ),
    "the asset kinds are a parameter",
  );
  assert.doesNotMatch(sql, /d\.kind='image'/);
});

test("DG-485: `asset` alone asks for whole documents only, never parts", () => {
  // The part branch's type list: the parameter `x.part_type=ANY(...)` names.
  const partTypesOf = (partTypes) => {
    const [sql, values] = referenceStatement({
      q,
      scope,
      filters: {},
      partTypes,
      page,
    });
    const m = /x\.part_type=ANY\(\$(\d+)::text\[\]\)/.exec(sql);
    assert.ok(m, "the part branch names its types");
    return values[Number(m[1]) - 1];
  };
  // `asset` alone: no part type, so the part branch answers no row.
  assert.deepEqual(partTypesOf(["asset"]), []);
  // `asset` with part types: those types alone.
  assert.deepEqual(partTypesOf(["section", "asset"]), ["section"]);
  assert.deepEqual(partTypesOf(["element"]), ["element"]);
  // Without `partTypes` the route sends every type (asset included): unchanged.
  assert.deepEqual(partTypesOf([...searchQuery.PART_TYPES]), [
    ...searchQuery.PART_TYPES.filter((type) => type !== "asset"),
  ]);
});

test("DG-537: the `usedIn` count leaves whiteboards out", () => {
  const [sql] = searchQuery.usedInStatement([DOC], scope);
  // Every counted row is a join of the source document, whose kind is checked for both roles.
  assert.match(
    sql,
    /JOIN documents d ON d\.id=e\.source_document_id\s+WHERE e\.target_document_id=ANY\(\$1::uuid\[\]\) AND d\.deleted_at IS NULL AND d\.kind<>'whiteboard'\s+AND \(\(e\.role='head'/,
  );
});
