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
  renamesFit,
} from "../../server/managed/table-define.mjs";
import { totalChoices } from "../../src/spec/table-source.mjs";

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

test("total sets a column's sum or average; null clears it", () => {
  const set = defineColumns(TABLE_YAML, [
    { op: "setColumn", key: "amount", set: { total: "sum" } },
    { op: "setColumn", key: "rate", set: { total: "average" } },
  ]);
  assert.equal(set.columns[1].total, "sum");
  assert.equal(set.columns[2].total, "average");
  const cleared = defineColumns(set.yaml, [
    { op: "setColumn", key: "amount", set: { total: null } },
  ]);
  assert.equal("total" in cleared.columns[1], false);
  assert.equal(cleared.columns[2].total, "average");
});

test("a type change to a type without totals drops the total; formula keeps it, and a total given with the type stays", () => {
  const { yaml } = defineColumns(TABLE_YAML, [
    { op: "setColumn", key: "amount", set: { total: "sum" } },
  ]);
  const text = defineColumns(yaml, [
    { op: "setColumn", key: "amount", set: { type: "text" } },
  ]);
  assert.equal(text.columns[1].type, "text");
  assert.equal("total" in text.columns[1], false);
  const formula = defineColumns(yaml, [
    {
      op: "setColumn",
      key: "amount",
      set: { type: "formula", formula: "1 + 1" },
    },
  ]);
  assert.equal(formula.columns[1].total, "sum");
  const given = defineColumns(yaml, [
    { op: "setColumn", key: "amount", set: { type: "text", total: "sum" } },
  ]);
  assert.equal(given.columns[1].total, "sum");
});

test("totalChoices offers sum and average for number, formula and rollup columns only", () => {
  for (const type of ["number", "formula", "rollup"])
    assert.deepEqual([...totalChoices(type)], ["sum", "average"], type);
  for (const type of ["text", "choice", "date", "link", "lookup", "x"])
    assert.deepEqual([...totalChoices(type)], [], type);
});

// DG-585: renameOption, the choice rename whose rows the save rewrites
// (content-services.mjs `renameOptions`, table-row-services.mjs
// `renameChoiceCells`).
const STAGES = `table: 1
title: Work
one: task
columns:
  - { key: name, label: Name, type: text }
  - { key: stage, label: Stage, type: choice, options: [Open, In progress, Done] } # stages
  - { key: team, label: Team, type: choice, list: teams }
  - { key: size, label: Size, type: number }
views:
  - { id: all, name: All, kind: grid }
  - id: doing
    name: Doing now
    kind: grid
    filters:
      - { key: stage, op: is, value: In progress }
      - { key: stage, op: has, value: prog }
  - { id: board, name: Board, kind: board, group: stage }
colours:
  - { key: stage, op: is, value: In progress, tone: watch, scope: row }
`;

// Revert note: remove the "renameOption" case from defineTable (src/spec/table-define.mjs) and
// this fails with "unknown operation renameOption"; remove only the rewriteMentions call and the
// filter and colour assertions fail (they keep "In progress").
test("renameOption renames the option in place and rewrites the filters and colour rules holding exactly the old word", () => {
  const out = defineTable(STAGES, [
    { op: "renameOption", key: "stage", from: "In progress", to: "Doing" },
  ]);
  assert.match(
    out.yaml,
    /options: \[ Open, Doing, Done \] \} # stages|options: \[Open, Doing, Done\] \} # stages/,
  );
  const stage = out.columns.find((c) => c.key === "stage");
  assert.deepEqual(stage.options, ["Open", "Doing", "Done"]);
  const doing = out.views.find((v) => v.id === "doing");
  assert.deepEqual(doing.filters, [
    { key: "stage", op: "is", value: "Doing" },
    // Part of a word is left as it was: it still finds what its letters find.
    { key: "stage", op: "has", value: "prog" },
  ]);
  assert.match(
    out.yaml,
    /colours:\n {2}- \{ key: stage, op: is, value: Doing,/,
  );
  assert.deepEqual(out.changed, ["stage"]);
  assert.deepEqual(out.changedViews, ["doing"]);
  assert.deepEqual(out.renamed, [
    { key: "stage", from: "In progress", to: "Doing" },
  ]);
});

// Revert note: drop any one refusal in renameRefusal (src/spec/table-define.mjs) and its case here
// fails: the define then renames (or crashes on a missing options list) instead of refusing.
test("renameOption refuses in words: unknown column, another type, a shared list, an unknown word, an empty or taken new word", () => {
  const refused = (operation, words) =>
    assert.throws(
      () => defineTable(STAGES, [{ op: "renameOption", ...operation }]),
      (error) =>
        error instanceof DefineError &&
        error.message.startsWith("changes[0]: ") &&
        words.test(error.message),
    );
  refused({ key: "phase", from: "Open", to: "New" }, /no column phase/);
  refused({ key: "size", from: "1", to: "2" }, /not a choice column/);
  refused({ key: "team", from: "Red", to: "Blue" }, /shared list teams/);
  refused({ key: "stage", from: "open", to: "New" }, /no option "open"/);
  refused({ key: "stage", from: "Open", to: "  " }, /is empty/);
  refused(
    { key: "stage", from: "Open", to: "Done" },
    /already has the option "Done"/,
  );
});

// Revert note: make renamesFit return null at its top and the second and third cases fail (a
// rename the head does not allow, or a final word the saved text lacks, would reach the rows).
test("renamesFit: the renames must fit the head in order and the saved text must hold each final word", () => {
  const PLAIN = `table: 1
title: Work
one: task
columns:
  - { key: name, label: Name, type: text }
  - { key: stage, label: Stage, type: choice, options: [Open, In progress, Done] }
views:
  - { id: all, name: All, kind: grid }
`;
  const next = defineTable(PLAIN, [
    { op: "renameOption", key: "stage", from: "In progress", to: "Doing" },
    { op: "renameOption", key: "stage", from: "Doing", to: "Busy" },
  ]).yaml;
  assert.equal(
    renamesFit(PLAIN, next, [
      { key: "stage", from: "In progress", to: "Doing" },
      { key: "stage", from: "Doing", to: "Busy" },
    ]),
    null,
  );
  assert.match(
    renamesFit(STAGES, next, [{ key: "team", from: "Red", to: "Blue" }]),
    /shared list/,
  );
  assert.match(
    renamesFit(PLAIN, PLAIN, [
      { key: "stage", from: "In progress", to: "Doing" },
    ]),
    /saved text has no option "Doing"/,
  );
});

// DG-585, "Save for everyone" of the layout (design A): the table text holds
// the column order and each column's width. Revert note: without "width" in
// DEFINE_FIELDS/CLEARABLE the set is ignored and the null is refused; without
// the moveColumn case the operation is not one the engine knows.
test("setColumn width sets a column's width in the table text; null clears it", () => {
  const wide = defineTable(TABLE_YAML, [
    { op: "setColumn", key: "amount", set: { width: 240 } },
  ]);
  assert.equal(wide.columns[1].width, 240);
  assert.deepEqual(wide.changed, ["amount"]);
  assert.ok(
    wide.yaml.includes(
      "  - { key: amount, label: Amount, type: number, unit: EUR, width: 240 }",
    ),
    wide.yaml,
  );
  const cleared = defineTable(wide.yaml, [
    { op: "setColumn", key: "amount", set: { width: null } },
  ]);
  assert.equal("width" in cleared.columns[1], false);
  assert.equal(cleared.yaml, TABLE_YAML);
});

test("moveColumn puts a column right after another, or first for null, keeping the list's style", () => {
  const moved = defineTable(TABLE_YAML, [
    { op: "moveColumn", key: "name", after: "amount" },
  ]);
  assert.deepEqual(
    moved.columns.map((column) => column.key),
    ["amount", "name", "rate"],
  );
  assert.deepEqual(moved.changed, ["name"]);
  assert.ok(
    moved.yaml.includes(
      "  - { key: amount, label: Amount, type: number, unit: EUR }\n  - { key: name, label: Name, type: text }\n  - { key: rate,",
    ),
    moved.yaml,
  );
  const first = defineTable(TABLE_YAML, [
    { op: "moveColumn", key: "rate", after: null },
  ]);
  assert.deepEqual(
    first.columns.map((column) => column.key),
    ["rate", "name", "amount"],
  );
  // A whole order, as the grid's Save for everyone sends it, in one call.
  const order = defineTable(TABLE_YAML, [
    { op: "moveColumn", key: "rate", after: null },
    { op: "moveColumn", key: "amount", after: "rate" },
    { op: "setColumn", key: "name", set: { width: 300 } },
  ]);
  assert.deepEqual(
    order.columns.map((column) => [column.key, column.width]),
    [
      ["rate", undefined],
      ["amount", undefined],
      ["name", 300],
    ],
  );
});

test("moveColumn of a missing column, after itself, after a missing one or one this call removes, is refused in words", () => {
  const refused = (operations, message) =>
    assert.throws(
      () => defineTable(TABLE_YAML, operations),
      (error) => error instanceof DefineError && error.message === message,
    );
  refused(
    [{ op: "moveColumn", key: "nothing", after: null }],
    "changes[0]: the table has no column nothing.",
  );
  refused(
    [{ op: "moveColumn", key: "name", after: "name" }],
    "changes[0]: a column cannot go after itself (name).",
  );
  refused(
    [{ op: "moveColumn", key: "name", after: "nothing" }],
    "changes[0]: the table has no column nothing to move after.",
  );
  refused(
    [
      { op: "removeColumn", key: "amount" },
      { op: "moveColumn", key: "name", after: "amount" },
    ],
    "changes[1]: the table has no column amount to move after.",
  );
});

test("DG-586: an added-up column turned into a count drops its column; another type drops all it added up with", () => {
  const added = defineTable(TABLE_YAML, [
    {
      op: "addColumn",
      column: {
        key: "days",
        label: "Days",
        type: "rollup",
        table: "ws/t-1",
        link: "supplier",
        column: "days",
        agg: "sum",
      },
    },
  ]).yaml;
  const counted = defineTable(added, [
    { op: "setColumn", key: "days", set: { agg: "count", column: null } },
  ]).columns.find((c) => c.key === "days");
  assert.equal(counted.agg, "count");
  assert.equal("column" in counted, false);
  assert.equal(counted.link, "supplier");
  const plain = defineTable(added, [
    { op: "setColumn", key: "days", set: { type: "number" } },
  ]).columns.find((c) => c.key === "days");
  assert.deepEqual(plain, { key: "days", label: "Days", type: "number" });
});
