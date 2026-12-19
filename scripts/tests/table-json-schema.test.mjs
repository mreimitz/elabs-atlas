/**
 * DG-584: the table format, version 1. The published schema (schema/table.v1.json) is the schema
 * module as built, and the fixtures of the RS-45 draft contract check
 * (planning/Research/RS-45-user-tables/outputs/2026-12-18-contract-check.mjs) hold for both the
 * schema and the validator: every valid fixture passes both, every invalid one fails with the
 * reason the draft names. The two must also agree on what is a shape problem.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import tableSchema from "../../src/spec/table-json-schema.mjs";
import { TABLE_LIMITS } from "../../src/spec/table-schema.mjs";
import {
  loadTable,
  parseTable,
  validateTable,
} from "../../src/spec/table-source.mjs";

const ajv = new Ajv2020({ allErrors: true, strict: false });
const shape = ajv.compile(tableSchema);

const T = (cols, more = "") =>
  `table: 1\ntitle: Orders\none: order\ncolumns:\n${cols}\nviews:\n  - { id: all, name: All, kind: grid }\n${more}`;
const BASE = `  - { key: no, label: Order, type: text }
  - { key: sup, label: Supplier, type: link, table: "ws/<suppliers>", many: true }
  - { key: rate, label: Day rate, type: lookup, via: sup, column: rate }
  - { key: days, label: Days, type: number, unit: days, total: sum }
  - { key: price, label: Price, type: formula, formula: "sum({rate}) × {days}", total: sum }
  - { key: status, label: Status, type: choice, options: [Open, Delivered, Paid] }
  - { key: due, label: Due, type: date }
  - { key: soon, label: Soon, type: formula, formula: 'if(and({due} < add_days(today(), 7), {status} <> "Paid"), "Soon", "")' }
  - { key: notes, label: Notes, type: text, internal: true }`;

// [name, text, expected]: expected is [] (valid), ["shape"], or the rule codes with subject.
const FIXTURES = [
  [
    "full table",
    T(
      BASE,
      `  - { id: board, name: Board, kind: board, group: status }\ncolours:\n  - { key: due, op: before, value: today, tone: attention, scope: row }\nrows: { change: contributors }`,
    ),
    [],
  ],
  [
    "workbook",
    "workbook: 1\ntitle: Purchasing 2027\nlists:\n  status: { options: [Open, Delivered, Paid] }",
    [],
  ],
  [
    "form",
    'form: 1\ntitle: Report an open point\ntable: "ws/<rollout readiness>"\nquestions: [point, area, supplier]\nrequired: [point]\nnames: { supplier: fixed }\nafter: totals\nonce: true',
    [],
  ],
  ["unknown key is refused", T(BASE, "colour: red"), ["shape"]],
  [
    "choice without options",
    T("  - { key: s, label: Status, type: choice }"),
    ["shape"],
  ],
  [
    "a free colour is refused",
    T(
      BASE,
      "colours:\n  - { key: due, op: before, value: today, tone: '#ff0000', scope: row }",
    ),
    ["shape"],
  ],
  [
    "six colour rules",
    T(
      BASE,
      "colours:\n" +
        "  - { key: due, op: empty, tone: note, scope: row }\n".repeat(6),
    ),
    ["shape"],
  ],
  [
    "lookup without a link",
    T(
      "  - { key: a, label: A, type: text }\n  - { key: b, label: B, type: lookup, via: a, column: x }",
    ),
    ["lookup-needs-link:b"],
  ],
  [
    "row-order function",
    T(
      "  - { key: a, label: A, type: number }\n  - { key: b, label: B, type: formula, formula: 'running({a})' }",
    ),
    ["order-function:b"],
  ],
  [
    "unknown column in a formula",
    T(
      "  - { key: a, label: A, type: number }\n  - { key: b, label: B, type: formula, formula: '{a} + {zz}' }",
    ),
    ["unknown-column:b"],
  ],
  [
    "a circle",
    T(
      "  - { key: a, label: A, type: formula, formula: '{b} + 1' }\n  - { key: b, label: B, type: formula, formula: '{a} + 1' }",
    ),
    ["circle:a", "circle:b"],
  ],
  [
    "several on a text column",
    T("  - { key: a, label: A, type: text, many: true }"),
    ["many-only-on-link:a"],
  ],
  [
    "board grouped by text",
    T(
      "  - { key: a, label: A, type: text }",
      "  - { id: b, name: B, kind: board, group: a }",
    ),
    ["board-needs-choice:b"],
  ],
  [
    "same label twice",
    T(
      "  - { key: a, label: Name, type: text }\n  - { key: b, label: name, type: text }",
    ),
    ["duplicate-label:name"],
  ],
  [
    "form requires an unasked question",
    'form: 1\ntitle: F\ntable: "ws/<t>"\nquestions: [a]\nrequired: [b]',
    ["required-not-asked:b"],
  ],
];

test("schema/table.v1.json is the schema module, as built", () => {
  const file = JSON.parse(
    readFileSync(
      new URL("../../schema/table.v1.json", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(file, JSON.parse(JSON.stringify(tableSchema)));
});

for (const [name, text, expected] of FIXTURES) {
  test(`draft fixture: ${name}`, () => {
    const { value, diagnostics: syntax } = parseTable(text);
    assert.deepEqual(syntax, []);
    const diagnostics = validateTable(value);
    const schemaOk = shape(value);
    if (expected.length === 0) {
      assert.deepEqual(diagnostics, [], "the validator accepts it");
      assert.equal(schemaOk, true, JSON.stringify(shape.errors));
      assert.ok(loadTable(text).source, "loadTable returns the source");
    } else if (expected[0] === "shape") {
      assert.equal(schemaOk, false, "the schema refuses it");
      assert.ok(
        diagnostics.length > 0 && diagnostics.every((d) => d.kind === "shape"),
        `the validator reports a shape problem: ${JSON.stringify(diagnostics)}`,
      );
      assert.equal(loadTable(text).source, null);
    } else {
      assert.equal(schemaOk, true, "the shape is sound");
      const got = diagnostics.map((d) => `${d.code}:${d.subject}`);
      assert.deepEqual([...new Set(got)].sort(), [...expected].sort());
      for (const d of diagnostics) assert.match(d.message, /\S/);
    }
  });
}

test("the limits of the definition hold in both the schema and the validator", () => {
  const column = (i) => `  - { key: c${i}, label: Column ${i}, type: text }`;
  const many = (n) => Array.from({ length: n }, (_, i) => column(i)).join("\n");
  const atLimit = T(many(TABLE_LIMITS.columns));
  assert.deepEqual(validateTable(parseTable(atLimit).value), []);
  assert.equal(shape(parseTable(atLimit).value), true);
  const over = T(many(TABLE_LIMITS.columns + 1));
  assert.equal(shape(parseTable(over).value), false);
  assert.ok(validateTable(parseTable(over).value).length > 0);
  const longFormula = T(
    `  - { key: a, label: A, type: number }\n  - { key: b, label: B, type: formula, formula: "${"{a}+".repeat(200)}1" }`,
  );
  assert.equal(shape(parseTable(longFormula).value), false);
  assert.ok(validateTable(parseTable(longFormula).value).length > 0);
});

test("fifty-one formula columns pass the shape and fail the count rule", () => {
  const cols = [
    "  - { key: a, label: A, type: number }",
    ...Array.from(
      { length: 51 },
      (_, i) =>
        `  - { key: f${i}, label: F${i}, type: formula, formula: "{a} + ${i}" }`,
    ),
  ].join("\n");
  const { value } = parseTable(T(cols));
  assert.equal(shape(value), true);
  assert.deepEqual(
    validateTable(value).map((d) => d.code),
    ["too-many-formulas"],
  );
});

test("bad input never throws, and a mapping without exactly one kind is refused", () => {
  assert.equal(loadTable("{ unclosed").source, null);
  assert.equal(loadTable("- a\n- b").source, null);
  assert.equal(loadTable("").source, null);
  assert.equal(loadTable("table: 1\nworkbook: 1\ntitle: x").source, null);
  assert.equal(loadTable(null).source, null);
});

test("an alias in the source is refused, not expanded", () => {
  const text = "a: &x [1]\ntable: 1\ntitle: *x\n";
  assert.equal(loadTable(text).source, null);
});
