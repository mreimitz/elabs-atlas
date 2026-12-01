/**
 * DG-62 slice 2: the checks the hosted load test (scripts/load-managed.mjs) adds for copy,
 * publication and download sessions, the paged history walk and the connection readout of an
 * `--ephemeral` run. Pure functions over recorded results; no server and no database.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  BUDGET_STATUS,
  devLifecycle,
  HISTORY_PAGE_SIZE,
  historyPageGuard,
  historyWalkFindings,
  summarizeConnections,
  verdict,
  workloadRecord,
} from "../load-managed-checks.mjs";

const ids = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
const fine = {
  routes: {},
  leaks: [],
  losses: [],
  p95Ms: 1000,
  saves: 3,
  conflicts: 1,
};
const allOps = { publications: 1, copies: 1, downloads: 1 };

test("a bounded, complete history walk has no findings and counts its pages", () => {
  const walk = {
    documentId: "d1",
    expected: 61,
    pageSizes: [20, 20, 20, 1],
    ids: ids("r", 61),
    complete: true,
  };
  const h = historyWalkFindings([walk, { ...walk, documentId: "d2" }]);
  assert.deepEqual(h, {
    walks: 2,
    pagesRead: 8,
    entriesRead: 122,
    pageSize: HISTORY_PAGE_SIZE,
    findings: [],
  });
  assert.deepEqual(verdict({ ...fine, operations: allOps, history: h }), []);
});

test("a history page with more entries than the page size fails the run as unbounded", () => {
  const h = historyWalkFindings([
    {
      documentId: "d1",
      expected: 61,
      pageSizes: [61],
      ids: ids("r", 61),
      complete: true,
    },
  ]);
  assert.deepEqual(h.findings, [
    "d1: history page 1 returned 61 entries, over the page size 20 (the limit is not honoured)",
  ]);
  assert.ok(
    verdict({ ...fine, operations: allOps, history: h }).includes(
      h.findings[0],
    ),
  );
});

test("a history walk that never ends, repeats entries or drops revisions fails the run", () => {
  const h = historyWalkFindings([
    {
      documentId: "loop",
      expected: 61,
      pageSizes: [20, 20, 20, 20, 20, 20],
      ids: ids("r", 120),
      complete: false,
    },
    {
      documentId: "twice",
      expected: 21,
      pageSizes: [20, 20],
      ids: [...ids("r", 20), "r0", ...[]].slice(0, 21).concat(ids("x", 19)),
      complete: true,
    },
    {
      documentId: "short",
      expected: 61,
      pageSizes: [20, 20],
      ids: ids("r", 40),
      complete: true,
    },
  ]);
  assert.deepEqual(h.findings, [
    "loop: the history walk did not reach its last page (6 page(s) read)",
    "twice: the history walk read 1 entry(ies) twice",
    "twice: the history walk returned 39 of 21 revisions",
    "short: the history walk returned 40 of 61 revisions",
  ]);
});

test("the page guard allows every full page plus an empty last one, and no more", () => {
  assert.equal(historyPageGuard(61), 6);
  assert.equal(historyPageGuard(60), 5);
  assert.equal(historyPageGuard(0), 2);
});

test("a run that read no history page, or never published, copied or downloaded, fails", () => {
  const none = historyWalkFindings([]);
  assert.deepEqual(
    verdict({
      ...fine,
      operations: { publications: 0, copies: 0, downloads: 0 },
      history: none,
    }),
    [
      "no proposal was approved into a publication",
      "no copy was made",
      "no download was recorded",
      "no history page was read",
    ],
  );
  // Without the slice 2 inputs the verdict is the slice 1 verdict.
  assert.deepEqual(verdict(fine), []);
});

test("a slow copy, approval or download fails the proposed budget like any timed route", () => {
  const route = (p95) => ({
    count: 3,
    p50: 10,
    p95,
    max: p95,
    statuses: { 201: 3 },
    unexpected: 0,
    serverErrors: 0,
  });
  const failures = verdict({
    ...fine,
    operations: allOps,
    history: historyWalkFindings([]),
    routes: {
      "POST copies": route(1205),
      "POST proposals/{id}/approve": route(40),
      "POST export-records (download)": route(1001),
    },
  });
  assert.deepEqual(failures, [
    "POST copies: p95 1205 ms is over 1000 ms",
    "POST export-records (download): p95 1001 ms is over 1000 ms",
    "no history page was read",
  ]);
  assert.match(BUDGET_STATUS, /^proposed/);
});

test("the connection readout reports connections in use, its peak and per application", () => {
  const c = summarizeConnections(
    [
      { total: 3, active: 1, byApplication: { "atlas-managed": 2, other: 1 } },
      { total: 9, active: 4, byApplication: { "atlas-managed": 8, other: 1 } },
      { total: 5, active: 2, byApplication: { "atlas-managed": 4, other: 1 } },
    ],
    { intervalMs: 250 },
  );
  assert.deepEqual(c, {
    unit: "connections",
    samples: 3,
    intervalMs: 250,
    max: 9,
    p95: 9,
    maxActive: 4,
    maxByApplication: { "atlas-managed": 8, other: 1 },
  });
  assert.deepEqual(summarizeConnections([]), {
    unit: "connections",
    samples: 0,
    intervalMs: null,
    max: null,
    p95: null,
    maxActive: null,
    maxByApplication: {},
  });
});

test("--ephemeral also reads the throwaway database's port and state directory from the ready line", () => {
  assert.deepEqual(
    devLifecycle(
      JSON.stringify({
        event: "dev-managed-ready",
        origin: "http://localhost:51234",
        stateDir: "/tmp/run-x",
        database: { container: "c", port: 55432 },
      }),
    ),
    {
      origin: "http://localhost:51234",
      databasePort: 55432,
      stateDir: "/tmp/run-x",
    },
  );
});

test("the workload block counts the new operations and the seeded history documents", () => {
  const w = workloadRecord({
    documents: new Map(),
    sessions: 3,
    people: ["bea", "chris", "dana"],
    operations: { publications: 2, copies: 1, downloads: 4 },
    history: { count: 3, revisionsEach: 61 },
  });
  assert.deepEqual(w.operations, { publications: 2, copies: 1, downloads: 4 });
  assert.deepEqual(w.historyDocuments, { count: 3, revisionsEach: 61 });
  const plain = workloadRecord({
    documents: new Map(),
    sessions: 1,
    people: ["bea"],
  });
  assert.equal("operations" in plain, false);
});
