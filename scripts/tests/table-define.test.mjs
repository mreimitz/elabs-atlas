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
  defineTable,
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

// DG-585: views and columns.
const VIEWS_YAML = `table: 1
title: Orders
one: order
columns:
  - { key: name, label: Name, type: text }
  - { key: days, label: Days, type: number }
  - { key: stage, label: Stage, type: choice, options: [Open, Done] }
  - { key: weight, label: Weight, type: formula, formula: "{days} * 2" }
views:
  - { id: all, name: All, kind: grid, filters: [{ key: days, op: above, value: 1 }], sort: { key: days }, hidden: [days, name] }
  - { id: board, name: Board, kind: board, group: stage }
`;

test("removeColumn takes the column out, drops it from the views, and answers what used it", () => {
  const { yaml, columns, views, changed, changedViews, stops } = defineTable(
    VIEWS_YAML,
    [{ op: "removeColumn", key: "days" }],
  );
  assert.deepEqual(
    columns.map((column) => column.key),
    ["name", "stage", "weight"],
  );
  const all = views.find((view) => view.id === "all");
  assert.equal("filters" in all, false, yaml);
  assert.equal("sort" in all, false, yaml);
  assert.deepEqual(all.hidden, ["name"]);
  assert.deepEqual(changed, ["days"]);
  assert.deepEqual(changedViews, []);
  assert.deepEqual(
    stops.map((stop) => `${stop.what}:${stop.id}:${stop.how}`),
    [
      "column:weight:reads it",
      "view:all:filters by it",
      "view:all:sorts by it",
    ],
  );
  assert.ok(stops.every((stop) => stop.column === "days"));
});

test("a type change answers what uses the column; a plain label change answers nothing", () => {
  const typed = defineTable(VIEWS_YAML, [
    { op: "setColumn", key: "days", set: { type: "text" } },
  ]);
  assert.deepEqual(
    typed.stops.map((stop) => `${stop.what}:${stop.id}`),
    ["column:weight", "view:all", "view:all"],
  );
  const named = defineTable(VIEWS_YAML, [
    { op: "setColumn", key: "days", set: { label: "Duration" } },
  ]);
  assert.deepEqual(named.stops, []);
});

test("a key removed in a call cannot be added again in the same call", () => {
  assert.throws(
    () =>
      defineTable(VIEWS_YAML, [
        { op: "removeColumn", key: "name" },
        {
          op: "addColumn",
          column: { key: "name", label: "Name", type: "text" },
        },
      ]),
    (error) =>
      error instanceof DefineError &&
      /changes\[1\]/.test(error.message) &&
      /never comes back/.test(error.message),
  );
});

test("addColumn with after puts the column right after that one, in the list's own style", () => {
  const { yaml, columns } = defineTable(TABLE_YAML, [
    {
      op: "addColumn",
      column: { key: "due", label: "Due", type: "date" },
      after: "name",
    },
  ]);
  assert.deepEqual(
    columns.map((column) => column.key),
    ["name", "due", "amount", "rate"],
  );
  assert.ok(
    yaml.includes(
      "  - { key: name, label: Name, type: text }\n  - { key: due, label: Due, type: date }\n  - { key: amount,",
    ),
    yaml,
  );
  // Without after it still goes last.
  const last = defineTable(TABLE_YAML, [
    { op: "addColumn", column: { key: "due", label: "Due", type: "date" } },
  ]);
  assert.equal(last.columns.at(-1).key, "due");
});

test("addColumn after a column the table lacks, or one this call removes, is refused in words", () => {
  assert.throws(
    () =>
      defineTable(TABLE_YAML, [
        {
          op: "addColumn",
          column: { key: "due", label: "Due", type: "date" },
          after: "nothing",
        },
      ]),
    (error) =>
      error instanceof DefineError &&
      error.message ===
        "changes[0]: the table has no column nothing to add after.",
  );
  assert.throws(
    () =>
      defineTable(TABLE_YAML, [
        { op: "removeColumn", key: "name" },
        {
          op: "addColumn",
          column: { key: "due", label: "Due", type: "date" },
          after: "name",
        },
      ]),
    (error) =>
      error instanceof DefineError &&
      error.message ===
        "changes[1]: the column name goes in this call, so nothing can be added after it.",
  );
});

test("internal marks a column Only for us; internal: false clears it", () => {
  const marked = defineTable(VIEWS_YAML, [
    { op: "setColumn", key: "name", set: { internal: true } },
  ]);
  assert.equal(marked.columns[0].internal, true);
  const cleared = defineTable(marked.yaml, [
    { op: "setColumn", key: "name", set: { internal: false } },
  ]);
  assert.equal("internal" in cleared.columns[0], false);
});

test("hideColumn adds the key to the view's hidden list once", () => {
  const once = defineTable(VIEWS_YAML, [
    { op: "hideColumn", key: "stage", id: "board" },
  ]);
  assert.deepEqual(once.views[1].hidden, ["stage"]);
  assert.deepEqual(once.changedViews, ["board"]);
  const twice = defineTable(once.yaml, [
    { op: "hideColumn", key: "stage", id: "board" },
  ]);
  assert.deepEqual(twice.views[1].hidden, ["stage"]);
  assert.throws(
    () =>
      defineTable(VIEWS_YAML, [{ op: "hideColumn", key: "stage", id: "x" }]),
    /no view x/,
  );
});

test("addView, setView and removeView change the views list; null clears a look field", () => {
  const added = defineTable(VIEWS_YAML, [
    {
      op: "addView",
      view: { id: "open", name: "Open", kind: "grid", group: "stage" },
    },
    { op: "setView", id: "all", set: { name: "Everything", filters: null } },
    { op: "removeView", id: "board" },
  ]);
  assert.deepEqual(
    added.views.map((view) => view.id),
    ["all", "open"],
  );
  assert.equal(added.views[0].name, "Everything");
  assert.equal("filters" in added.views[0], false);
  assert.deepEqual(added.views[0].sort, { key: "days" });
  assert.deepEqual(added.changedViews, ["open", "all", "board"]);
  assert.throws(
    () =>
      defineTable(VIEWS_YAML, [
        { op: "addView", view: { id: "all", name: "Again", kind: "grid" } },
      ]),
    /a view all exists/,
  );
  assert.throws(
    () =>
      defineTable(VIEWS_YAML, [
        { op: "setView", id: "all", set: { name: null } },
      ]),
    /name cannot be cleared/,
  );
});
