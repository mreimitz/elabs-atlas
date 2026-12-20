/**
 * DG-583: where the function library answers differently from Excel, the engine adapter
 * (src/spec/formula/engine-adapter.mjs) answers as Excel does, so the PostgreSQL form of a formula
 * (to-sql.mjs) and JavaScript agree.
 *
 * Run: node --test scripts/tests/formula-library-fixes.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { evaluate, parse } from "../../src/spec/formula/index.mjs";

const cells = { empty: null, note: "a😀b" };
const answer = (formula) =>
  evaluate(parse(formula).ast, {
    kind: "table",
    value: (key) => cells[key],
  });

test("ROUND, ROUNDUP and ROUNDDOWN round the decimal form, large and small", () => {
  assert.equal(answer("ROUND(7e20, 1)"), 7e20);
  assert.equal(answer("ROUND(1e20, 2)"), 1e20);
  assert.equal(answer("ROUND(1.5e-7, 8)"), 1.5e-7);
  assert.equal(answer("ROUND(1.5e-7, 7)"), 2e-7);
  assert.equal(answer("ROUNDUP(1.5e-7, 7)"), 2e-7);
  assert.equal(answer("ROUNDDOWN(1.5e-7, 7)"), 1e-7);
  assert.equal(answer("ROUND(-2.5, 0)"), -3);
  assert.equal(answer("ROUND(2.675, 2)"), 2.68);
  assert.equal(answer("ROUND(1234.5, -2)"), 1200);
  assert.equal(answer("ROUNDUP(0.001, 1)"), 0.1);
  assert.equal(answer("ROUND(1.5, 0.5)").error, "#NUM!");
  assert.equal(answer("ROUND(1.5, 301)").error, "#NUM!");
  assert.equal(answer("ROUNDDOWN(1.5, -301)").error, "#NUM!");
  assert.equal(answer("ROUND(1.5, 300)"), 1.5);
});

test("SUBSTITUTE: an empty new text removes, and the first instance is the first match", () => {
  assert.equal(answer('SUBSTITUTE("Ab", "b", {empty})'), "A");
  assert.equal(answer('SUBSTITUTE("-a-b", "-", "+", 1)'), "+a-b");
  assert.equal(answer('SUBSTITUTE("-a-b", "-", "+", 2)'), "-a+b");
  assert.equal(answer('SUBSTITUTE("-a-b", "-", "+", 3)'), "-a-b");
  assert.equal(answer('SUBSTITUTE("aaaa", "aa", "x", 2)'), "aax");
  assert.equal(answer('SUBSTITUTE("a-b", "-", "+", 0)').error, "#VALUE!");
});

test("MID counts characters, as LEFT and RIGHT do", () => {
  assert.equal(answer("MID({note}, 3, 1)"), "b");
  assert.equal(answer("MID({note}, 2, 1)"), "😀");
  assert.equal(answer("MID(123, 2, 1)"), "2");
  assert.equal(answer('MID("abc", 0, 1)').error, "#VALUE!");
});

test("a date in the years 0 to 99 keeps its year", () => {
  // new Date(100, -12, 1) is 1 January of year 99, serial -657799 (not 1999's 36161).
  assert.equal(answer("DATE(100, -11, 1)"), -657799);
  assert.equal(answer("EDATE(1, -100000)"), -3043686);
});
