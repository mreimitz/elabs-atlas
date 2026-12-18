/**
 * DG-596: the formula tools never throw, whatever the text. Seeded random token sequences of up
 * to 50 tokens go through tokenize, parse, check, readFormula, showFormula, evaluate,
 * evaluateColumn and evaluateText; one row worked out alone equals that row of the column.
 *
 * Run: node --test scripts/tests/formula-property.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  FORMULA_FUNCTIONS,
  check,
  evaluate,
  evaluateColumn,
  evaluateText,
  isFormulaError,
  parse,
  readFormula,
  showFormula,
  tokenize,
} from "../../src/spec/formula/index.mjs";

/** A small seeded generator (mulberry32): the same cases on every run. */
function generator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIECES = [
  "(",
  ")",
  ",",
  "+",
  "-",
  "*",
  "/",
  "^",
  "&",
  "=",
  "<>",
  "<",
  ">",
  "<=",
  ">=",
  "%",
  "×",
  "÷",
  " ",
  "  ",
  "0",
  "1",
  "2.5",
  ".5",
  "1e3",
  "1e",
  "12abc",
  "TRUE",
  "false",
  "revenue",
  "Day rate",
  "{revenue}",
  "{Revenue}",
  "{",
  "}",
  "{}",
  "{ x }",
  '"text"',
  '"a""b"',
  '"',
  '""',
  "'",
  "#",
  "€",
  "😀",
  "\n",
  "RUNNING",
  "ALLROWS",
  "VLOOKUP",
  "RAND",
  "nope",
  ...FORMULA_FUNCTIONS.map((fn) => `${fn.name}(`),
];
const NAMES = [
  { key: "revenue", label: "Revenue", type: "number" },
  { key: "x", label: "x", type: "number" },
];
/** Three rows of the names, with an empty cell, a text and an error among them. */
const ROWS = {
  revenue: [100, null, "12abc"],
  x: [2.5, 0, { error: "#N/A", message: "No value" }],
};

/** Whether a value is one formula value: a number, text, boolean, empty or an error. */
const isValue = (value) =>
  value === null ||
  ["number", "string", "boolean"].includes(typeof value) ||
  isFormulaError(value);

/** A readable formula, so the generator also reaches the checker's branches. */
function expression(next, depth) {
  const pick = (list) => list[Math.floor(next() * list.length)];
  const roll = next();
  if (depth <= 0 || roll < 0.3)
    return pick(["1", "2.5", '"a"', "TRUE", "{revenue}", "{x}", "{ghost}"]);
  if (roll < 0.55)
    return `${expression(next, depth - 1)} ${pick(["+", "-", "*", "/", "^", "&", "=", "<>", "<="])} ${expression(next, depth - 1)}`;
  if (roll < 0.65) return `-${expression(next, depth - 1)}`;
  if (roll < 0.72) return `(${expression(next, depth - 1)})%`;
  const fn = pick(FORMULA_FUNCTIONS);
  const count = Math.floor(next() * 4);
  const args = Array.from({ length: count }, () => expression(next, depth - 1));
  return `${fn.name}(${args.join(", ")})`;
}

test("no token sequence of up to 50 tokens makes the formula tools throw", () => {
  const next = generator(596);
  const started = Date.now();
  const kinds = ["chart", "table", "document", "story", "whiteboard"];
  let parsed = 0;
  for (let n = 0; n < 6000; n += 1) {
    const count = Math.floor(next() * 51);
    let text = "";
    if (n % 2 === 0) text = expression(next, 1 + (n % 5));
    else
      for (let i = 0; i < count; i += 1)
        text += PIECES[Math.floor(next() * PIECES.length)];
    const kind = kinds[n % kinds.length];
    assert.doesNotThrow(() => {
      tokenize(text);
      const { ast, diagnostics } = parse(text);
      assert.ok(Array.isArray(diagnostics));
      assert.equal(ast === null, diagnostics.length > 0, text);
      if (ast) parsed += 1;
      for (const item of [
        ...diagnostics,
        ...check(ast, {
          kind,
          names: NAMES,
          self: n % 3 === 0 ? "x" : undefined,
          dependsOn: () => ["x"],
        }),
      ]) {
        assert.ok(
          item.from >= 0 && item.to >= item.from && item.to <= text.length,
          text,
        );
      }
      const stored = readFormula(text, NAMES);
      showFormula(stored, NAMES);
      showFormula(text, NAMES);
      const one = evaluate(ast, {
        value: (key) => (Object.hasOwn(ROWS, key) ? ROWS[key][0] : undefined),
        today: 46373,
        kind,
      });
      assert.ok(isValue(one), text);
      if (typeof one === "number") assert.ok(Number.isFinite(one), text);
      const all = evaluateColumn(ast, ROWS, 3, { today: 46373, kind });
      assert.equal(all.length, 3, text);
      assert.ok(all.every(isValue), text);
      const checked = evaluateText(text, { names: NAMES, kind, today: 46373 });
      assert.ok(checked.value === null || isValue(checked.value), text);
    }, JSON.stringify(text));
  }
  // The generator reaches readable formulas too, not only noise.
  assert.ok(parsed > 1000, `only ${parsed} formulas read`);
  assert.ok(Date.now() - started < 5000);
});

test("one row worked out alone equals that row of the whole column", () => {
  const next = generator(5960);
  const kinds = ["chart", "table", "document"];
  // The whole-column functions see all rows in a column and one row alone: left out here.
  const rowFunctions = FORMULA_FUNCTIONS.filter(
    (fn) => !["ALLROWS", "RUNNING", "PREVIOUS", "FIRSTVALUE"].includes(fn.name),
  );
  const pick = (list) => list[Math.floor(next() * list.length)];
  const leaf = () =>
    pick([
      "1",
      "0",
      "2.5",
      '"a"',
      '""',
      '"7"',
      "TRUE",
      "{revenue}",
      "{x}",
      "{ghost}",
    ]);
  const formula = (depth) => {
    const roll = next();
    if (depth <= 0 || roll < 0.3) return leaf();
    if (roll < 0.6)
      return `${formula(depth - 1)} ${pick(["+", "-", "*", "/", "^", "&", "=", "<>", "<", ">="])} ${formula(depth - 1)}`;
    if (roll < 0.68) return `-${formula(depth - 1)}`;
    if (roll < 0.74) return `(${formula(depth - 1)})%`;
    const fn = pick(rowFunctions);
    const count = Math.max(
      fn.minArgs,
      Math.min(fn.maxArgs, fn.minArgs + Math.floor(next() * 3)),
    );
    const args = Array.from({ length: count }, () => formula(depth - 1));
    return `${fn.name}(${args.join(", ")})`;
  };
  let compared = 0;
  for (let n = 0; n < 1500; n += 1) {
    const text = formula(1 + (n % 4));
    const { ast } = parse(text);
    if (!ast) continue;
    const kind = kinds[n % kinds.length];
    const all = evaluateColumn(ast, ROWS, 3, { today: 46373, kind });
    for (let row = 0; row < 3; row += 1) {
      const one = evaluate(ast, {
        value: (key) => (Object.hasOwn(ROWS, key) ? ROWS[key][row] : undefined),
        today: 46373,
        kind,
      });
      assert.deepEqual(all[row], one, `${text} (row ${row})`);
      compared += 1;
    }
  }
  assert.ok(compared > 3000, `only ${compared} rows compared`);
});

test("odd input types do not throw either", () => {
  for (const value of [undefined, null, 5, {}, [], "\u0000", "\ud800"]) {
    assert.doesNotThrow(() => {
      tokenize(value);
      parse(value);
      readFormula(value, null);
      showFormula(value, undefined);
      check(parse(String(value)).ast, undefined);
      check(null, { kind: "chart", names: NAMES });
      evaluate(parse(String(value)).ast, /** @type {any} */ (value));
      evaluate(/** @type {any} */ (value), { value: () => value });
      evaluateColumn(/** @type {any} */ (value), /** @type {any} */ (value), 2);
      evaluateText(/** @type {any} */ (value), /** @type {any} */ (value));
    });
  }
});
