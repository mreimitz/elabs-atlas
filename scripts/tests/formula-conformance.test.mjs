/**
 * DG-596: Excel conformance of the Atlas formula language. Every case of
 * scripts/fixtures/formula/excel-conformance.json is written in the Atlas language (its
 * `template`: `{a}` … `{e}` are the inputs in columns C … G of the case's row, `{a:e}` the range
 * of them), worked out by `evaluate` (or `evaluateColumn` with `ALLROWS` for a range) and compared
 * with the expected value: numbers to a relative 1e-9, text exactly, errors by code. The item's
 * acceptance level is 98 % of the cases in scope; every remaining difference is printed, and the
 * list in docs/formula-language.md ("Differences from Excel") must name exactly those cases.
 *
 * Run: node --test scripts/tests/formula-conformance.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import {
  checkText,
  evaluate,
  evaluateColumn,
  isFormulaError,
  parse,
  todaySerial,
} from "../../src/spec/formula/index.mjs";

const root = new URL("../../", import.meta.url);
const fixture = JSON.parse(
  readFileSync(
    new URL("scripts/fixtures/formula/excel-conformance.json", root),
    "utf8",
  ),
);
const doc = readFileSync(new URL("docs/formula-language.md", root), "utf8");

const LETTERS = ["a", "b", "c", "d", "e"];
const COLUMN_OF = { C: "a", D: "b", E: "c", F: "d", G: "e" };

/** The case's inputs by letter: dates as their serial, missing cells empty. */
function inputsOf(item) {
  const out = Object.fromEntries(LETTERS.map((letter) => [letter, null]));
  for (const [cellName, value] of Object.entries(item.inputs)) {
    const letter = COLUMN_OF[cellName[0]];
    out[letter] =
      value !== null && typeof value === "object" && "serial" in value
        ? value.serial
        : value;
  }
  return out;
}

/** The case as an Atlas formula: a range `{a:e}` becomes `ALLROWS({a_e})`. */
function atlasFormula(item) {
  const ranges = [];
  const formula = item.template.replace(
    /\{([a-e]):([a-e])\}/g,
    (_, from, to) => {
      const key = `${from}_${to}`;
      if (!ranges.includes(key)) ranges.push(key);
      return `ALLROWS({${key}})`;
    },
  );
  return { formula, ranges };
}

/** The value of one case. */
function run(item) {
  const inputs = inputsOf(item);
  const { formula, ranges } = atlasFormula(item);
  const { ast, diagnostics } = parse(formula);
  if (!ast)
    return {
      formula,
      value: { error: `bad-formula: ${diagnostics[0]?.message}` },
    };
  const today = todaySerial();
  if (ranges.length === 0)
    return {
      formula,
      value: evaluate(ast, {
        value: (key) => (Object.hasOwn(inputs, key) ? inputs[key] : undefined),
        today,
        kind: "table",
      }),
    };
  // A range is a column of a table, read whole by ALLROWS; single inputs are the same in each row.
  const lists = ranges.map((key) => {
    const [from, to] = key.split("_").map((letter) => LETTERS.indexOf(letter));
    return LETTERS.slice(from, to + 1).map((letter) => inputs[letter]);
  });
  const rowCount = Math.max(...lists.map((list) => list.length));
  const columns = Object.fromEntries(
    LETTERS.map((letter) => [letter, new Array(rowCount).fill(inputs[letter])]),
  );
  ranges.forEach((key, index) => {
    columns[key] = lists[index];
  });
  const values = evaluateColumn(ast, columns, rowCount, {
    today,
    kind: "table",
  });
  return { formula, value: values[0] };
}

/** Numbers to a relative 1e-9, text and booleans exactly, errors by code. */
function same(actual, expected) {
  if (isFormulaError(expected))
    return isFormulaError(actual) && actual.error === expected.error;
  if (isFormulaError(actual)) return false;
  if (typeof expected === "number") {
    if (typeof actual !== "number" || !Number.isFinite(actual)) return false;
    if (expected === 0) return Math.abs(actual) <= 1e-9;
    return Math.abs(actual - expected) <= 1e-9 * Math.abs(expected);
  }
  return actual === expected;
}

/** Whether a case is in the language: its functions are all in the function list. */
function inScope(formula) {
  const { diagnostics } = checkText(formula, {
    kind: "table",
    names: [...LETTERS, "a_b", "a_e", "c_d"].map((key) => ({
      key,
      label: key,
      type: "number",
    })),
  });
  return !diagnostics.some((item) =>
    ["unknown-function", "not-available", "bad-formula"].includes(item.code),
  );
}

const show = (value) =>
  isFormulaError(value) ? value.error : JSON.stringify(value);

test("the fixture agrees with Excel in at least 98 % of the cases in scope", () => {
  const cases = fixture.cases;
  assert.ok(cases.length >= 300, `only ${cases.length} cases`);
  const outOfScope = [];
  const differences = [];
  let equal = 0;
  for (const item of cases) {
    const { formula, value } = run(item);
    if (!inScope(formula)) {
      outOfScope.push(`${item.id} ${item.template}`);
      continue;
    }
    if (same(value, item.expected)) equal += 1;
    else
      differences.push(
        `${item.id} ${item.template}: expected ${show(item.expected)}, got ${show(value)}`,
      );
  }
  const total = cases.length - outOfScope.length;
  const percent = (equal / total) * 100;
  console.log(
    `Excel conformance: ${equal} of ${total} cases in scope equal (${percent.toFixed(2)} %); ${outOfScope.length} out of scope.`,
  );
  for (const line of outOfScope) console.log(`  out of scope: ${line}`);
  for (const line of differences) console.log(`  difference: ${line}`);
  assert.ok(percent >= 98, `${percent.toFixed(2)} % equal, below 98 %`);
  // Only the cases that write an error literal are out of scope; a new case that falls out for
  // another reason must not leave the percentage silently.
  assert.deepEqual(
    outOfScope.map((line) => line.split(" ")[0]).sort(),
    ["c062", "c065", "c066", "c107", "c109", "c123"],
    "cases out of scope other than the six error-literal cases",
  );
  // docs/formula-language.md lists exactly the remaining differences, by case id.
  const section = doc.split("## Differences from Excel")[1] ?? "";
  const listed = [...section.matchAll(/^- (c\d{3})\b/gm)].map(
    (match) => match[1],
  );
  assert.deepEqual(
    [...new Set(listed)].sort(),
    differences.map((line) => line.split(" ")[0]).sort(),
    "docs/formula-language.md, Differences from Excel, lists other cases than remain",
  );
});

test("only the engine adapter imports the function library", () => {
  const importers = [];
  for (const folder of ["src", "server"])
    for (const file of readdirSync(new URL(`${folder}/`, root), {
      recursive: true,
    })) {
      const path = `${folder}/${String(file)}`;
      if (!/\.(m?[jt]sx?|mts)$/.test(path)) continue;
      if (
        /(?:from|import)\s*\(?\s*["']@formulajs\/formulajs["']/.test(
          readFileSync(new URL(path, root), "utf8"),
        )
      )
        importers.push(path);
    }
  assert.deepEqual(importers, ["src/spec/formula/engine-adapter.mjs"]);
});
