/**
 * DG-583 (unit): defineColumns (server/managed/table-define.mjs), the pure
 * column change behind the MCP `table` verb define: the YAML text in, the
 * changed text out. The MCP-level answers are in
 * managed-mcp-table-define.test.mjs; this file holds the module's own cases.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  DefineError,
  defineColumns,
} from "../../server/managed/table-define.mjs";

const TABLE_YAML = `table: 1
title: Suppliers
one: supplier
columns:
  - { key: name, label: Name, type: text }
  - { key: amount, label: Amount, type: number, unit: EUR }
  - { key: rate, label: Rate, type: formula, formula: "{amount} / 100" }
views:
  - { id: all, name: All, kind: grid }
`;

test("defineColumns keeps a block-style columns list as written", () => {
  const text =
    "table: 1\ntitle: T\none: t\ncolumns:\n- key: a\n  label: A\n  type: number\n";
  const { yaml } = defineColumns(text, [
    {
      op: "addColumn",
      column: { key: "b", label: "B", type: "formula", formula: "{A} + 1" },
    },
  ]);
  assert.ok(yaml.startsWith(text), yaml);
  assert.match(
    yaml,
    /- key: b\n {2}label: B\n {2}type: formula\n {2}formula: "\{a\} \+ 1"\n$/,
  );
});

test("setColumn with a type other than formula turns a formula column back into a plain one", () => {
  const { yaml, columns, changed } = defineColumns(TABLE_YAML, [
    { op: "setColumn", key: "rate", set: { type: "number" } },
  ]);
  const rate = columns.find((column) => column.key === "rate");
  assert.equal(rate.type, "number");
  assert.equal("formula" in rate, false);
  assert.ok(
    yaml.includes("  - { key: rate, label: Rate, type: number }"),
    yaml,
  );
  assert.deepEqual(changed, ["rate"]);
});

test("setColumn giving a plain type and a formula together is still refused", () => {
  assert.throws(
    () =>
      defineColumns(TABLE_YAML, [
        {
          op: "setColumn",
          key: "rate",
          set: { type: "number", formula: "{Amount} / 10" },
        },
      ]),
    (error) =>
      error instanceof DefineError &&
      error.index === 0 &&
      /only a column of type formula takes a formula/.test(error.message),
  );
});

test("a refusal names the last operation that touched the column, and changed lists each key once", () => {
  const operations = [
    { op: "setColumn", key: "amount", set: { label: "Net" } },
    { op: "setColumn", key: "name", set: { label: "Who" } },
    { op: "setColumn", key: "amount", set: { type: "formula" } },
  ];
  assert.throws(
    () => defineColumns(TABLE_YAML, operations),
    (error) =>
      error instanceof DefineError &&
      error.index === 2 &&
      error.message ===
        "changes[2]: amount is a formula column and needs a formula.",
  );
  const { changed } = defineColumns(TABLE_YAML, operations.slice(0, 2));
  assert.deepEqual(changed, ["amount", "name"]);
  const twice = defineColumns(TABLE_YAML, [
    { op: "setColumn", key: "amount", set: { label: "Net" } },
    { op: "setColumn", key: "amount", set: { unit: "USD" } },
  ]);
  assert.deepEqual(twice.changed, ["amount"]);
});
