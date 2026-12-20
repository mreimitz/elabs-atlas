/**
 * DG-624: the search's opt-in step timing is off by default and changes no
 * answer, and the timing script's report (scripts/search-timing-report.mjs)
 * has its shape: per step and per statement, median and p95. The timing
 * itself needs a 20,000-document PostgreSQL (scripts/search-timing.mjs) and
 * runs at night.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { COMMENT_SEARCH_LIMITS } from "../../server/managed/comment-search.mjs";
import {
  createManagedReadServices,
  searchStepTimer,
} from "../../server/managed/read-services.mjs";
import {
  MARKERS,
  quantile,
  restOf,
  spread,
  statementLines,
  statementTable,
  stepLines,
  stepRound,
  stepTable,
  timingSettings,
} from "../search-timing-report.mjs";
import { NOW } from "./managed-policy-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const engine = (
  await runnerImport(`${root}/src/spec/search-fields.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

// The ranked search's steps in the order it marks them (read-services.mjs).
const ORDER = [
  "begin",
  "session",
  "arguments",
  "index check",
  "role map",
  "comments start",
  "ladder",
  "policy",
  "page",
  "evidence",
  "hits",
  "tags",
  "facets",
  "comments",
  "commit",
];

test("DG-624: the step clock is off without a report, and marks each step's time since the last", () => {
  assert.equal(searchStepTimer(undefined), undefined);
  const told = [];
  const step = searchStepTimer((name, ms) => told.push({ name, ms }));
  step("begin");
  step("session");
  step("commit");
  assert.deepEqual(
    told.map((t) => t.name),
    ["begin", "session", "commit"],
  );
  for (const { ms } of told) assert.ok(Number.isFinite(ms) && ms >= 0);
});

test("DG-624: the service takes a step report only as a function", () => {
  for (const searchSteps of [5, "yes", true, null, {}])
    assert.throws(
      () =>
        createManagedReadServices({
          store: { read: (fn) => fn({}) },
          tenantId: randomUUID(),
          searchSteps,
        }),
      /invalid-input/,
      String(searchSteps),
    );
  assert.doesNotThrow(() =>
    createManagedReadServices({
      store: { read: (fn) => fn({}) },
      tenantId: randomUUID(),
    }),
  );
});

test("DG-624: a ranked search tells its steps only when asked, and answers the same either way", async () => {
  const tenantId = randomUUID();
  const actor = {
    id: randomUUID(),
    objectId: "entra-pat",
    tenantId,
    groupIds: [],
    eligible: true,
    complete: true,
    sessionVersion: "1",
    identityVersion: "1",
    verifiedAt: NOW - 10,
    expiresAt: NOW + 1000,
    writableUntil: NOW + 1000,
    sessionId: randomUUID(),
  };
  // A transaction as managed-comment-search.test.mjs fakes it (the session,
  // the subject, an empty folder tree and a built index), whose statements
  // find nothing: the ladder answers no rows, so the search runs every step
  // through to its page, with the comment side's answer.
  const tx = {
    policyEpoch: 1,
    canWrite: () => false,
    query: async () => ({ rows: [] }),
    bounded: async (_ms, work) => {
      await work();
      return { finished: true };
    },
    sessions: {
      getValid: async ({ id }) => ({ id, subjectId: actor.id }),
    },
    readModels: {
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0 }),
        subjects: {
          get: async ({ id }) => ({ id, tenantId, objectId: actor.objectId }),
        },
        folders: { prefetchTree: async () => [] },
      }),
      documents: { rankedSearchReady: async () => true },
    },
  };
  const run = async (searchSteps) => {
    const asked = [];
    const reads = createManagedReadServices({
      store: { read: (fn) => fn({ ...tx }) },
      tenantId,
      clock: () => NOW,
      loadEngine: async () => engine,
      commentSearchService: {
        limits: COMMENT_SEARCH_LIMITS,
        async search(_tx, _actor, query, options) {
          asked.push({ query, options });
          return { items: [], truncated: false };
        },
      },
      ...(searchSteps ? { searchSteps } : {}),
    });
    const outcome = await reads
      .search({
        actor,
        position: null,
        limit: 10,
        ranked: true,
        query: "kubernetes",
      })
      .then(
        (page) => ({ page }),
        (error) => ({ failed: error?.code ?? error?.message ?? String(error) }),
      );
    return { outcome, asked };
  };
  const plain = await run(undefined);
  const told = [];
  const timed = await run((step, ms) => told.push({ step, ms }));
  // A page, not a failure, with the comment side's answer in it.
  assert.ok(plain.outcome.page, JSON.stringify(plain.outcome));
  assert.ok("comments" in plain.outcome.page);
  assert.deepEqual(timed.outcome, plain.outcome);
  assert.deepEqual(timed.asked, plain.asked);
  assert.equal(plain.asked.length, 1);
  // Every step, in order, through the facets, the comments and the commit.
  assert.deepEqual(
    told.map((t) => t.step),
    ORDER,
  );
  for (const { ms } of told) assert.ok(Number.isFinite(ms) && ms >= 0);
});

test("DG-624: the timing's settings: no profile, no JSON, load limit 4 unless asked", () => {
  assert.deepEqual(timingSettings({}), {
    profile: false,
    json: null,
    loadLimit: 4,
  });
  assert.deepEqual(
    timingSettings({
      ATLAS_TIMING_PROFILE: "1",
      ATLAS_TIMING_JSON: "/tmp/run.json",
      ATLAS_TIMING_LOAD_LIMIT: "3",
    }),
    { profile: true, json: "/tmp/run.json", loadLimit: 3 },
  );
  assert.equal(timingSettings({ ATLAS_TIMING_PROFILE: "yes" }).profile, false);
  assert.equal(timingSettings({ ATLAS_TIMING_JSON: "" }).json, null);
});

test("DG-624: median and p95 by nearest rank", () => {
  const values = Array.from({ length: 20 }, (_, i) => 20 - i);
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2);
  assert.deepEqual(spread(values), { median: 10, p95: 19 });
  assert.deepEqual(spread([0.12344]), { median: 0.123, p95: 0.123 });
});

test("DG-624: a round's steps are net of the excluded legs that fell in them", () => {
  let excluded = 0;
  const round = stepRound(() => excluded);
  excluded = 5; // the case's legs ran before the first mark
  round.mark("begin", 6);
  round.mark("session", 1);
  excluded = 7; // an own bounded leg in the ladder step
  round.mark("ladder", 3);
  assert.deepEqual(round.steps, [
    { step: "begin", ms: 6, net: 1 },
    { step: "session", ms: 1, net: 1 },
    { step: "ladder", ms: 3, net: 1 },
  ]);
});

test("DG-624: the step table has each step once, in order, with median and p95", () => {
  const rounds = Array.from({ length: 20 }, (_, i) => [
    { step: "begin", ms: 1 + i, net: 1 },
    { step: "session", ms: 2, net: 2 },
    ...(i % 2 ? [{ step: "evidence", ms: 4, net: 0 }] : []),
    { step: "commit", ms: 0.5, net: 0.5 },
  ]);
  const table = stepTable(rounds);
  assert.deepEqual(
    table.map((row) => [row.step, row.rounds]),
    [
      ["begin", 20],
      ["session", 20],
      ["evidence", 10],
      ["commit", 20],
    ],
  );
  assert.deepEqual(table[0], {
    step: "begin",
    rounds: 20,
    ms: { median: 10, p95: 19 },
    net: { median: 1, p95: 1 },
  });
  // A reference search's round first (no evidence, no tags), then the
  // ordinary search's: the table keeps the order the service marks them.
  const reference = ["page", "hits", "facets", "comments", "commit"];
  const ordinary = [
    "page",
    "evidence",
    "hits",
    "tags",
    "facets",
    "comments",
    "commit",
  ];
  const marks = (names) => names.map((step) => ({ step, ms: 1, net: 1 }));
  assert.deepEqual(
    stepTable([marks(reference), marks(ordinary)]).map((row) => row.step),
    ordinary,
  );
  assert.deepEqual(stepTable([]), []);
  const lines = stepLines(table);
  assert.equal(lines.length, 1 + table.length);
  assert.match(lines[1], /begin.*whole.*10\.00 \/.*19\.00 ms.*net/);
});

test("DG-624: the statement table follows the search's own connection, with markers, after and the others' span", () => {
  const own = {},
    aside = {};
  const round = (shift) =>
    restOf(
      [
        { client: own, text: "BEGIN", phase: "service", start: 1, end: 2 },
        { client: own, text: "ladder 1", phase: "case", start: 2, end: 5 },
        { client: own, text: "ladder 2", phase: "case", start: 5, end: 7 },
        {
          client: own,
          text: "SELECT  role\n map",
          phase: "service",
          start: 8 + shift,
          end: 9 + shift,
        },
        { client: own, text: "own leg", phase: "own", start: 10, end: 11 },
        {
          client: aside,
          text: "comments",
          phase: "service",
          start: 3,
          end: 6,
        },
      ],
      0,
      14,
    );
  const rest = round(0);
  assert.deepEqual(
    rest.steps.map((s) => s.label),
    ["BEGIN", "[case]", "SELECT role map", "[own]"],
  );
  assert.equal(rest.steps[1].count, 2);
  assert.equal(rest.after, 3);
  assert.deepEqual(rest.others, { count: 1, from: 3, to: 6 });

  const table = statementTable([rest, round(0.5)]);
  assert.equal(table.rounds, 2);
  assert.equal(table.alike, 2);
  assert.deepEqual(table.rows, [
    {
      label: "BEGIN",
      statement: { median: 1, p95: 1 },
      before: { median: 1, p95: 1 },
    },
    { marker: "case", label: MARKERS.case, statements: 2 },
    {
      label: "SELECT role map",
      statement: { median: 1, p95: 1 },
      before: { median: 1, p95: 1.5 },
    },
    { marker: "own", label: MARKERS.own, statements: 1 },
  ]);
  assert.deepEqual(table.after, { median: 3, p95: 3 });
  assert.deepEqual(table.others, {
    statements: 1,
    from: { median: 3, p95: 3 },
    to: { median: 6, p95: 6 },
  });
  assert.deepEqual(statementTable([]), {
    rounds: 0,
    alike: 0,
    rows: [],
    after: null,
    others: null,
  });
  const lines = statementLines(table);
  assert.equal(lines.length, 1 + table.rows.length + 1);
  assert.match(lines[0], /2 of 2 rounds/);
});
