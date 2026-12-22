import assert from "node:assert/strict";
import { test } from "node:test";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { validateRequest } from "../../server/managed/service-context.mjs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { tableSearchFields } = await load("src/spec/search-fields.ts");
const { searchPartsOfText } = await load("src/spec/search-parts.ts");

/**
 * DG-584: the stored kind `table` as the server checks it. A table is a definition only (its
 * rows live in the row store): the hosted check refuses what the format refuses, a workbook or
 * a form stored as a table, examples (a new table starts empty, decision 19), the column types
 * of later items, and a save that changes a column's key (keys never change; a rename changes
 * the label only). Search reads the definition's words, never a key.
 */
const TABLE = `table: 1
title: Orders
one: order
about: Orders to suppliers.
columns:
  - { key: no, label: Order, type: text, about: The supplier's order number. }
  - { key: days, label: Days, type: number }
  - { key: notes, label: Private notes, type: text, internal: true }
views:
  - { id: all, name: All orders, kind: grid }
`;

const compat = createContentCompatibility();
const inspect = (yamlText, previousText) =>
  compat.inspectContent({
    kind: "table",
    yamlText,
    ...(previousText === undefined ? {} : { previousText }),
  });
const codes = (result) => result.issues.map((issue) => issue.code);

test("a valid table definition is valid and carries no dependencies", async () => {
  const result = await inspect(TABLE);
  assert.equal(result.status, "valid", JSON.stringify(result.issues));
  assert.equal(result.kind, "table");
  assert.deepEqual(result.issues, []);
  await assert.rejects(
    compat.inspectContent({
      kind: "table",
      yamlText: TABLE,
      dependencies: [{ id: "x" }],
    }),
  );
});

test("the format's own refusals reach the server as dialect errors with their path", async () => {
  const result = await inspect(TABLE.replace("type: number", "type: money"));
  assert.equal(result.status, "invalid");
  const issue = result.issues.find((i) => i.path === "columns[1].type");
  assert.ok(issue, JSON.stringify(result.issues));
  assert.equal(issue.stage, "dialect");
  assert.equal(issue.severity, "error");
});

test("a workbook or a form is not stored as a table", async () => {
  const workbook = await inspect(
    "workbook: 1\ntitle: Purchasing\nlists:\n  - { key: orders, title: Orders }\n",
  );
  assert.ok(codes(workbook).includes("wrong-kind"), codes(workbook).join());
});

test("a stored table holds no examples: a new table starts empty", async () => {
  const result = await inspect(`${TABLE}examples:\n  - { no: A-1, days: 3 }\n`);
  assert.equal(result.status, "invalid");
  assert.ok(
    result.issues.some(
      (i) => i.code === "examples-not-stored" && i.path === "examples",
    ),
    JSON.stringify(result.issues),
  );
});

test("DG-586: link, lookup and rollup columns are stored; a lookup needs a link of its own table", async () => {
  const withColumns = (lines) =>
    TABLE.replace(
      "  - { key: days, label: Days, type: number }\n",
      `  - { key: days, label: Days, type: number }\n${lines.map((line) => `  - ${line}\n`).join("")}`,
    );
  const other = "ws/6a0f7a52-6f0e-4f0a-9d5e-2f4f3b1a7c11";
  const link = `{ key: sup, label: Supplier, type: link, table: ${other} }`;
  const sound = await inspect(
    withColumns([
      link,
      "{ key: rate, label: Rate, type: lookup, via: sup, column: rate }",
      `{ key: spent, label: Spent, type: rollup, table: ${other}, link: order, column: amount, agg: sum }`,
    ]),
  );
  assert.equal(sound.status, "valid", JSON.stringify(sound.issues));
  const loose = await inspect(
    withColumns([
      "{ key: rate, label: Rate, type: lookup, via: days, column: rate }",
    ]),
  );
  assert.equal(loose.status, "invalid");
  assert.ok(
    codes(loose).includes("lookup-needs-link"),
    JSON.stringify(loose.issues),
  );
});

test("DG-583: a formula column is stored; its formula is checked by the formula language", async () => {
  const withFormula = (formulas) =>
    TABLE.replace(
      "  - { key: days, label: Days, type: number }\n",
      `  - { key: days, label: Days, type: number }\n${formulas
        .map(
          ([key, formula]) =>
            `  - { key: ${key}, label: ${key.toUpperCase()}, type: formula, formula: '${formula}' }\n`,
        )
        .join("")}`,
    );
  const sound = await inspect(withFormula([["twice", "{days} * 2"]]));
  assert.equal(sound.status, "valid", JSON.stringify(sound.issues));
  const refusedWith = async (formulas, expected) => {
    const result = await inspect(withFormula(formulas));
    assert.equal(result.status, "invalid", JSON.stringify(result.issues));
    assert.deepEqual(
      result.issues.map((i) => i.code).sort(),
      expected,
      JSON.stringify(result.issues),
    );
    for (const issue of result.issues) {
      assert.equal(issue.stage, "dialect");
      assert.equal(issue.severity, "error");
    }
  };
  // A circle through other formula columns, and a formula that reads itself.
  await refusedWith(
    [
      ["a", "{b} + 1"],
      ["b", "{c} + 1"],
      ["c", "{a} + {days}"],
    ],
    ["circle", "circle", "circle"],
  );
  await refusedWith([["a", "{a} + 1"]], ["circle"]);
  // RUNNING, PREVIOUS and FIRSTVALUE depend on row order (decision 35); ALLROWS is allowed.
  await refusedWith([["r", "RUNNING({days})"]], ["order-function"]);
  await refusedWith([["p", "PREVIOUS({days})"]], ["order-function"]);
  await refusedWith([["f", "FIRSTVALUE({days})"]], ["order-function"]);
  const share = await inspect(
    withFormula([["s", "{days} / SUM(ALLROWS({days}))"]]),
  );
  assert.equal(share.status, "valid", JSON.stringify(share.issues));
  await refusedWith([["u", "{dayz} + 1"]], ["unknown-column"]);
});

test("a save never changes a column's key; a label change is a rename", async () => {
  const renamedKey = TABLE.replace(
    "key: days, label: Days",
    "key: span, label: Days",
  );
  const refused = await inspect(renamedKey, TABLE);
  assert.equal(refused.status, "invalid");
  const issue = refused.issues.find((i) => i.code === "key-changed");
  assert.ok(issue, JSON.stringify(refused.issues));
  assert.equal(issue.path, "columns[1].key");
  assert.match(issue.message, /days/);
  // The label alone changes: valid.
  const relabelled = TABLE.replace("label: Days", "label: Lead time");
  assert.deepEqual(codes(await inspect(relabelled, TABLE)), []);
  assert.equal((await inspect(relabelled, TABLE)).status, "valid");
  // A first save (no previous definition) and an unreadable previous text check nothing.
  assert.equal((await inspect(renamedKey)).status, "valid");
  assert.deepEqual(codes(await inspect(renamedKey, "{ not yaml")), []);
  // A new column beside the old ones is no key change.
  const added = TABLE.replace(
    "  - { key: days, label: Days, type: number }\n",
    "  - { key: days, label: Days, type: number }\n  - { key: due, label: Due, type: date }\n",
  );
  assert.equal((await inspect(added, TABLE)).status, "valid");
});

test("search reads a table's words, never a key and never an internal column", () => {
  const root = {
    table: 1,
    title: "Orders",
    one: "order",
    about: "Orders to suppliers.",
    columns: [
      { key: "no", label: "Order", about: "The supplier's order number." },
      { key: "days", label: "Days" },
      { key: "notes", label: "Private notes", internal: true },
    ],
    views: [{ id: "all", name: "All orders", kind: "grid" }],
  };
  assert.deepEqual(tableSearchFields(root), [
    "order",
    "Orders to suppliers.",
    "Order",
    "The supplier's order number.",
    "Days",
    "All orders",
  ]);
  const parts = searchPartsOfText(TABLE, "table");
  assert.equal(parts.length, 1);
  assert.equal(parts[0].type, "card");
  assert.equal(parts[0].label, "Orders");
  assert.doesNotMatch(parts[0].body, /Private notes|\bnotes\b/);
});

test("the copy body names rows only as with or empty", () => {
  const sourcePublicationId = "00000000-0000-4000-8000-000000000001";
  for (const rows of ["with", "empty"])
    assert.equal(
      validateRequest("CreateCopy", { sourcePublicationId, rows }).rows,
      rows,
    );
  for (const rows of ["all", "", null, true, 1])
    assert.throws(() =>
      validateRequest("CreateCopy", { sourcePublicationId, rows }),
    );
});
