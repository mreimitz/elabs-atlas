/**
 * DG-583: the SQL form of the formula language gives the JavaScript answer. Every case of
 * scripts/fixtures/formula/excel-conformance.json whose functions are all flagged `sql` in
 * FORMULA_FUNCTIONS, and every formula of scripts/fixtures/formula/table-sql-fixture.json, is
 * worked out by evaluate.mjs and by PostgreSQL (to-sql.mjs over a temporary table of jsonb cells,
 * read as the row store reads them) and the two answers compared: numbers to a relative 1e-9, text
 * and booleans exactly, errors by code, empty as empty. Today is pinned on both sides.
 *
 * Run: node scripts/test-managed-db.mjs --suite formula-to-sql-conformance
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import pg from "pg";
import { typedCell } from "../../server/managed/table-rows.mjs";
import {
  FORMULA_FUNCTIONS,
  dateToSerial,
  evaluate,
  evaluateColumn,
  isFormulaError,
  parse,
  toSql,
} from "../../src/spec/formula/index.mjs";

const adminUrl = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !adminUrl?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const root = new URL("../../", import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const excel = read("scripts/fixtures/formula/excel-conformance.json");
const table = read("scripts/fixtures/formula/table-sql-fixture.json");

const TODAY = dateToSerial(table.today);
const SQL = new Set(
  FORMULA_FUNCTIONS.filter((fn) => fn.sql).map((fn) => fn.name),
);
const LETTERS = ["a", "b", "c", "d", "e"];
const COLUMN_OF = { C: "a", D: "b", E: "c", F: "d", G: "e" };

/** The names of the functions a tree calls. */
function calls(ast, out = new Set()) {
  if (!ast || typeof ast !== "object") return out;
  if (ast.type === "call") {
    out.add(String(ast.name).toUpperCase());
    for (const arg of ast.args ?? []) calls(arg, out);
  }
  for (const key of ["left", "right", "operand"]) calls(ast[key], out);
  return out;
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

const isDate = (value) =>
  value !== null && typeof value === "object" && "serial" in value;
const typeOfValue = (value) =>
  typeof value === "number"
    ? "number"
    : typeof value === "string"
      ? "text"
      : typeof value === "boolean"
        ? "check"
        : null;

/**
 * One excel case as table rows: `{ formula, columns: {key: type}, rows: [{key: cell}], js }`, or
 * null when its range mixes kinds (a column has one type). `empty` is the type of empty cells.
 */
function excelCase(item, empty) {
  const ranges = [];
  const formula = item.template.replace(
    /\{([a-e]):([a-e])\}/g,
    (_, from, to) => {
      const key = `${from}_${to}`;
      if (!ranges.includes(key)) ranges.push(key);
      return `ALLROWS({${key}})`;
    },
  );
  const inputs = Object.fromEntries(LETTERS.map((letter) => [letter, null]));
  for (const [cellName, value] of Object.entries(item.inputs))
    inputs[COLUMN_OF[cellName[0]]] = value;
  const jsValue = (value) => (isDate(value) ? value.serial : value);
  const columns = {};
  const cell = {};
  for (const letter of LETTERS) {
    const value = inputs[letter];
    if (isDate(value)) {
      const [y, m, d] = value.date;
      columns[letter] = "date";
      cell[letter] =
        `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    } else {
      columns[letter] = typeOfValue(value) ?? empty;
      cell[letter] = value;
    }
  }
  const lists = {};
  for (const key of ranges) {
    const [from, to] = key.split("_").map((letter) => LETTERS.indexOf(letter));
    const list = LETTERS.slice(from, to + 1).map((letter) =>
      jsValue(inputs[letter]),
    );
    const kinds = new Set(list.map(typeOfValue).filter(Boolean));
    if (kinds.size > 1) return null;
    columns[key] = [...kinds][0] ?? empty;
    lists[key] = list;
  }
  const rowCount = ranges.length
    ? Math.max(...Object.values(lists).map((list) => list.length))
    : 1;
  const rows = Array.from({ length: rowCount }, (_, index) => {
    const row = { ...cell };
    for (const key of ranges) row[key] = lists[key][index] ?? null;
    return row;
  });
  const { ast } = parse(formula);
  let js;
  if (!ranges.length)
    js = [
      evaluate(ast, {
        value: (key) =>
          Object.hasOwn(inputs, key) ? jsValue(inputs[key]) : undefined,
        today: TODAY,
        kind: "table",
      }),
    ];
  else {
    const jsColumns = Object.fromEntries(
      LETTERS.map((letter) => [
        letter,
        new Array(rowCount).fill(jsValue(inputs[letter])),
      ]),
    );
    Object.assign(jsColumns, lists);
    js = evaluateColumn(ast, jsColumns, rowCount, {
      today: TODAY,
      kind: "table",
    }).slice(0, 1);
  }
  return { id: item.id, formula, ast, columns, rows, js };
}

/** The table fixture as one case per formula, every row compared. */
function tableCase(formula) {
  const { ast } = parse(formula);
  const rows = table.rows;
  const jsColumns = Object.fromEntries(
    Object.entries(table.columns).map(([key, type]) => [
      key,
      rows.map((row) =>
        type === "date" && row[key] !== null
          ? dateToSerial(row[key])
          : row[key],
      ),
    ]),
  );
  const js = evaluateColumn(ast, jsColumns, rows.length, {
    today: TODAY,
    kind: "table",
  });
  return { id: formula, formula, ast, columns: table.columns, rows, js };
}

test("the SQL form of formulas gives the JavaScript answer", async (t) => {
  const db = new pg.Client({ connectionString: adminUrl });
  await db.connect();
  try {
    await db.query(
      "CREATE TEMP TABLE formula_rows (case_id int NOT NULL, ord int NOT NULL, cells jsonb NOT NULL)",
    );
    let nextId = 0;
    const exercised = new Set();
    const report = { compared: 0, refused: [], mismatched: [] };

    /** Work one case out in PostgreSQL and compare every row. */
    async function check(item, options = {}) {
      const id = (nextId += 1);
      for (const [index, row] of item.rows.entries())
        await db.query("INSERT INTO formula_rows VALUES ($1, $2, $3)", [
          id,
          index,
          JSON.stringify(row),
        ]);
      const result = toSql(item.ast, {
        column: (key) =>
          Object.hasOwn(item.columns, key)
            ? {
                sql: typedCell(`r.cells->'${key}'`, item.columns[key]).value,
                type: item.columns[key],
              }
            : undefined,
        today: options.today ?? TODAY,
        firstParam: 2,
        order: "r.ord",
        fold: options.fold,
      });
      if (result.reason) {
        report.refused.push(`${item.id} ${item.formula}: ${result.reason}`);
        return;
      }
      const { rows } = await db.query(
        `SELECT ${result.sql} AS v, ${result.error} AS e FROM formula_rows r WHERE r.case_id = $1 ORDER BY r.ord`,
        [id, ...result.params],
      );
      for (const name of calls(item.ast)) exercised.add(name);
      item.js.forEach((expected, index) => {
        const row = rows[index];
        const actual = row.e === null ? row.v : { error: row.e };
        report.compared += 1;
        if (!same(actual, expected))
          report.mismatched.push(
            `${item.id} ${item.formula} row ${index}: SQL ${JSON.stringify(actual)}, JavaScript ${JSON.stringify(expected)} (${JSON.stringify(item.rows[index])})`,
          );
      });
    }

    await t.test("every SQL-flagged conformance case", async () => {
      let cases = 0;
      for (const item of excel.cases) {
        const probe = excelCase(item, "number");
        if (
          !probe?.ast ||
          ![...calls(probe.ast)].every((name) => SQL.has(name))
        )
          continue;
        cases += 1;
        for (const empty of ["number", "text"])
          for (const fold of [true, false]) {
            const one = excelCase(item, empty);
            if (one) await check(one, { fold });
          }
      }
      assert.ok(cases > 200, `only ${cases} SQL-flagged cases`);
    });

    await t.test(
      "the table fixture, every row, today as a date expression",
      async () => {
        for (const formula of table.formulas) {
          await check(tableCase(formula));
          await check(tableCase(formula), { today: `DATE '${table.today}'` });
        }
      },
    );

    await t.test("the acceptance formula gives Soon in both", async () => {
      const item = tableCase(table.acceptance.formula);
      assert.equal(item.js[table.acceptance.row], table.acceptance.expected);
      const before = report.mismatched.length;
      await check(item);
      assert.equal(report.mismatched.length, before);
    });

    await t.test(
      "no differences, and every flagged function is exercised",
      () => {
        t.diagnostic(
          `compared ${report.compared} values; ${report.refused.length} translations refused`,
        );
        for (const line of report.refused) t.diagnostic(`refused: ${line}`);
        assert.deepEqual(report.mismatched, []);
        assert.deepEqual(
          report.refused.filter((line) => line.endsWith(": too-large")),
          [],
          "a formula an author would write is too large",
        );
        assert.deepEqual(
          [...SQL].filter((name) => !exercised.has(name)),
          [],
          "flagged functions no fixture formula reaches",
        );
      },
    );
  } finally {
    await db.end();
  }
});
