/**
 * DG-62: the pure parts of the browser responsiveness timing (scripts/browser-timing-checks.mjs):
 * the seeded diagram parses as a valid diagram, and the round summary and the budget check
 * decide the exit code.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { parse } from "yaml";
import {
  BROWSER_BUDGETS,
  browserFindings,
  diagramOfSize,
  summarizeRounds,
} from "../browser-timing-checks.mjs";

test("the timing diagram is a chain of the asked size with the asked id prefix", () => {
  const doc = parse(diagramOfSize('A "quoted" title', 40, "b"));
  assert.equal(doc.diagram, "1");
  assert.equal(doc.title, 'A "quoted" title');
  assert.equal(doc.nodes.length, 40);
  assert.equal(doc.edges.length, 39);
  assert.equal(doc.nodes[0].id, "b01");
  assert.equal(doc.nodes[39].id, "b40");
  assert.deepEqual(doc.edges[0], { from: "b01", to: "b02" });
  assert.equal(parse(diagramOfSize("t", 2)).nodes[1].id, "n02");
  for (const size of [1, 501, 2.5])
    assert.throws(() => diagramOfSize("t", size), /2 to 500/);
  for (const prefix of ["", "A", "a-", "1"])
    assert.throws(() => diagramOfSize("t", 5, prefix), /prefix/);
});

test("rounds summarize per screen with nearest-rank percentiles and the failed rounds", () => {
  const samples = [
    ...[100, 300, 200, 500, 400].map((ms) => ({ screen: "home", ms })),
    { screen: "home", error: "timeout" },
    { screen: "diagramOpen", error: "no nodes" },
  ];
  assert.deepEqual(summarizeRounds(samples), {
    home: {
      rounds: 5,
      failed: 1,
      errors: ["timeout"],
      p50: 300,
      p95: 500,
      max: 500,
    },
    diagramOpen: {
      rounds: 0,
      failed: 1,
      errors: ["no nodes"],
      p50: null,
      p95: null,
      max: null,
    },
  });
});

test("the findings fail a slow p95, a failed round and a screen never timed", () => {
  const fast = (ms) => ({
    rounds: 3,
    failed: 0,
    errors: [],
    p50: ms,
    p95: ms,
    max: ms,
  });
  const all = {
    home: fast(100),
    diagramOpen: fast(100),
    documentOpen: fast(100),
    diagramSwitch: fast(100),
  };
  assert.deepEqual(browserFindings(all), []);
  assert.deepEqual(
    browserFindings({
      ...all,
      home: fast(BROWSER_BUDGETS.home + 1),
      diagramSwitch: { ...fast(10), failed: 1 },
      documentOpen: undefined,
    }),
    [
      `home: p95 ${BROWSER_BUDGETS.home + 1} ms is over ${BROWSER_BUDGETS.home} ms`,
      "documentOpen: no round was timed",
      "diagramSwitch: 1 round(s) failed",
    ],
  );
});
