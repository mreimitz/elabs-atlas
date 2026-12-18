/**
 * DG-596: the speed criterion of the formula language, as docs/findings/2026-12-18-formula-engine-choice.md
 * measured it: one column of 1,000,000 rows with `IF({a} > {b}, {a} - {b}, 0)` in 1.5 s or less, and
 * `SUM(ALLROWS({a}, {g}))` with 1,000 groups in 2 s or less, in Node on the development Mac.
 *
 * Run: node --test scripts/tests/formula-benchmark.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { evaluateColumn, parse } from "../../src/spec/formula/index.mjs";

const ROWS = 1_000_000;
const GROUPS = 1000;
const a = new Array(ROWS);
const b = new Array(ROWS);
const g = new Array(ROWS);
for (let row = 0; row < ROWS; row += 1) {
  a[row] = (row * 7919) % 1000;
  b[row] = (row * 104729) % 1000;
  g[row] = `group ${row % GROUPS}`;
}

/** The column of `text` over the rows, and how long it took in milliseconds. */
function time(text) {
  const { ast } = parse(text);
  assert.ok(ast, `${text} does not parse`);
  const started = performance.now();
  const out = evaluateColumn(ast, { a, b, g }, ROWS);
  const took = performance.now() - started;
  assert.equal(out.length, ROWS);
  console.log(`${text}: ${took.toFixed(0)} ms for ${ROWS} rows`);
  return { out, took };
}

test("IF over 1,000,000 rows in 1.5 s or less", () => {
  const { out, took } = time("IF({a} > {b}, {a} - {b}, 0)");
  assert.ok(took <= 1500, `IF took ${took.toFixed(0)} ms`);
  for (const row of [0, 1, 12345, ROWS - 1])
    assert.equal(out[row], Math.max(a[row] - b[row], 0));
});

test("SUM(ALLROWS) with 1,000 groups over 1,000,000 rows in 2 s or less", () => {
  const { out, took } = time("SUM(ALLROWS({a}, {g}))");
  assert.ok(took <= 2000, `SUM(ALLROWS) took ${took.toFixed(0)} ms`);
  const sums = new Array(GROUPS).fill(0);
  for (let row = 0; row < ROWS; row += 1) sums[row % GROUPS] += a[row];
  for (const row of [0, 1, 999, 12345, ROWS - 1])
    assert.equal(out[row], sums[row % GROUPS]);
});
