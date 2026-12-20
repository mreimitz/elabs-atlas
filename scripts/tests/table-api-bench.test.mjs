/**
 * DG-584: the pure parts of the API measurement (scripts/table-api-bench.mjs): the row cells it
 * loads, the marked count it expects, the timing statistics and the target verdicts.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  TARGETS,
  canonical,
  evaluate,
  markedIn,
  percentile,
  rowCells,
  stats,
  storedCells,
} from "../table-api-bench.mjs";

test("rows have 11 plain cells and one 'about 12' in every 100,000", () => {
  const cells = rowCells(1);
  assert.deepEqual(Object.keys(cells).sort(), [
    "amount",
    "code",
    "date",
    "days",
    "due",
    "name",
    "note",
    "ok",
    "person",
    "rate",
    "status",
  ]);
  assert.equal(rowCells(7).amount, "about 12");
  assert.equal(rowCells(100_007).amount, "about 12");
  assert.equal(typeof rowCells(8).amount, "number");
  assert.deepEqual(storedCells(7).amount, { v: "about 12", bad: true });
  assert.match(
    cells.person,
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  assert.match(cells.date, /^2026-\d{2}-\d{2}$/);
  assert.equal(rowCells(365).date, "2026-01-01");
  assert.equal(rowCells(366).date, "2026-01-02");
  // DG-583: what the formula targets read.
  assert.equal(rowCells(97).rate, 1);
  assert.equal(rowCells(96).rate, 97);
  assert.equal(rowCells(30).days, 1);
  assert.equal(rowCells(730).due, "2026-01-01");
  assert.equal(rowCells(729).due, "2027-12-31");
  assert.equal(markedIn(1_000_000), 10);
  assert.equal(markedIn(100_000), 1);
  assert.equal(markedIn(20_000), 1);
  assert.equal(markedIn(6), 0);
  let counted = 0;
  for (let g = 1; g <= 200_010; g++)
    if (typeof rowCells(g).amount === "string") counted++;
  assert.equal(counted, markedIn(200_010));
});

test("canonical compares cells regardless of key order", () => {
  assert.equal(
    canonical({ b: 1, a: { y: 2, x: [1, "z"] } }),
    canonical({ a: { x: [1, "z"], y: 2 }, b: 1 }),
  );
  assert.notEqual(canonical({ a: 1 }), canonical({ a: "1" }));
});

test("stats and percentile", () => {
  assert.equal(stats([]), null);
  assert.deepEqual(stats([5, 1, 3, 2, 4]), {
    n: 5,
    min: 1,
    median: 3,
    max: 5,
  });
  assert.equal(stats([1, 2, 3, 4]).median, 2.5);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95), 10);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.5), 5);
  assert.equal(percentile([], 0.5), null);
});

test("a read target passes on a median under its limit with no failed read", () => {
  const timings = Object.fromEntries(
    TARGETS.map((t) => [t.id, { median: t.limitMs - 1, errors: 0 }]),
  );
  assert.ok(evaluate({ timings }).every((t) => t.pass));
  const slow = { ...timings, "large.sum": { median: 1000, errors: 0 } };
  assert.equal(
    evaluate({ timings: slow }).find((t) => t.id === "large.sum").pass,
    false,
  );
  const failed = { ...timings, "small.page": { median: 1, errors: 1 } };
  assert.equal(
    evaluate({ timings: failed }).find((t) => t.id === "small.page").pass,
    false,
  );
  const missing = { ...timings, "small.sum": null };
  assert.equal(
    evaluate({ timings: missing }).find((t) => t.id === "small.sum").pass,
    false,
  );
});

test("the edit target needs every edit and sharing change and the kept rate", () => {
  const timings = {};
  const edits = {
    rate: 100,
    seconds: 10,
    scheduled: 1000,
    succeeded: 1000,
    lastDoneMs: 10_400,
  };
  const sharing = { perMinute: 20, scheduled: 3, succeeded: 3 };
  const verdict = (e, s) =>
    evaluate({ timings, edits: e, sharing: s }).find((t) => t.id === "edits");
  assert.equal(verdict(edits, sharing).pass, true);
  assert.equal(verdict({ ...edits, succeeded: 999 }, sharing).pass, false);
  assert.equal(verdict(edits, { ...sharing, succeeded: 2 }).pass, false);
  const late = verdict({ ...edits, lastDoneMs: 11_500 }, sharing);
  assert.equal(late.pass, false);
  assert.equal(late.keptRate, false);
});
