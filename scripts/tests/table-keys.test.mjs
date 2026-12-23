/**
 * DG-585 (unit): a column key never comes back (server/managed/table-keys.mjs).
 * The repository's use of it, for every save path, is in the DB suite
 * managed-table (scripts/integration/managed-table.test.mjs).
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  addedColumnKeys,
  columnKeys,
  columnsChanged,
  reusedKeyProblems,
  staleColumnProblems,
} from "../../server/managed/table-keys.mjs";

const table = (...keys) =>
  `table: 1\ntitle: T\none: t\ncolumns:\n${keys
    .map(
      (key) => `  - { key: ${key}, label: ${key.toUpperCase()}, type: text }`,
    )
    .join("\n")}\nviews:\n  - { id: all, name: All, kind: grid }\n`;

test("columnKeys reads the declared keys and nothing from text that does not parse", () => {
  assert.deepEqual(columnKeys(table("a", "b")), ["a", "b"]);
  assert.deepEqual(columnKeys("columns: ["), []);
  assert.deepEqual(columnKeys(null), []);
});

test("addedColumnKeys answers only the keys the new text adds", () => {
  assert.deepEqual(addedColumnKeys(table("a", "b"), table("a", "c", "d")), [
    "c",
    "d",
  ]);
  assert.deepEqual(addedColumnKeys(table("a"), table("a")), []);
});

test("a key an earlier revision had as a column is refused with key-removed", () => {
  const text = table("a", "b");
  const problems = reusedKeyProblems(
    text,
    ["b"],
    [table("a"), table("a", "b")],
  );
  assert.equal(problems.length, 1);
  assert.equal(problems[0].code, "key-removed");
  assert.match(problems[0].message, /^columns\[1\]\.key: the key b /);
  assert.match(problems[0].message, /never comes back/);
  assert.equal(problems[0].sceneId, null);
  assert.equal(problems[0].line, null);
});

test("a key only named in an earlier text (a label, a formula) is not a removed column", () => {
  const earlier =
    'table: 1\ntitle: b\none: t\ncolumns:\n  - { key: a, label: b, type: text }\n  - { key: f, label: F, type: formula, formula: "{b}" }\nviews:\n  - { id: all, name: All, kind: grid }\n';
  assert.deepEqual(reusedKeyProblems(table("a", "b"), ["b"], [earlier]), []);
  assert.deepEqual(reusedKeyProblems(table("a", "b"), [], [table("b")]), []);
});

const typed = (...columns) =>
  `table: 1\ntitle: T\none: t\ncolumns:\n${columns
    .map(
      ([name, type]) =>
        `  - { key: ${name}, label: ${name.toUpperCase()}, type: ${type} }`,
    )
    .join("\n")}\nviews:\n  - { id: all, name: All, kind: grid }\n`;

test("approval over a head that removed a column the suggestion still carries is refused, in words", () => {
  const base = typed(["a", "text"], ["b", "number"]);
  const head = typed(["a", "text"]);
  const problems = staleColumnProblems(base, head, base);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].code, "column-removed-since");
  assert.equal(problems[0].path, "columns[1].key");
  assert.match(
    problems[0].message,
    /removed from the table after this suggestion/,
  );
});

test("approval over a head that retyped a column the suggestion keeps in its old type is refused", () => {
  const base = typed(["a", "number"]);
  const head = typed(["a", "text"]);
  const problems = staleColumnProblems(base, head, base);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].code, "column-retyped-since");
  assert.match(problems[0].message, /from number to text/);
  assert.deepEqual(staleColumnProblems(base, head, head), []);
});

test("an unchanged head, or no base (none, or its publication gone), refuses nothing", () => {
  const base = typed(["a", "text"]);
  assert.deepEqual(staleColumnProblems(base, base, typed(["a", "number"])), []);
  assert.deepEqual(staleColumnProblems(null, base, base), []);
  assert.deepEqual(
    staleColumnProblems(null, typed(["a", "text"], ["c", "text"]), base),
    [],
  );
});

test("approval over a head that added a column the suggestion lacks is refused, in words; a suggestion that carries it is not", () => {
  const base = typed(["a", "text"]);
  const head = typed(["a", "text"], ["c", "number"]);
  const problems = staleColumnProblems(base, head, base);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].code, "column-added-since");
  assert.equal(problems[0].path, "columns");
  assert.match(
    problems[0].message,
    /The column c \(number\) was added to the table after this suggestion/,
  );
  assert.deepEqual(staleColumnProblems(base, head, head), []);
});

test("DG-588: columns changed means what readers see of them, not their place or width", () => {
  const two = table("a", "b");
  assert.equal(columnsChanged(two, table("b", "a")), false);
  assert.equal(
    columnsChanged(two, two.replace("type: text }", "type: text, width: 90 }")),
    false,
  );
  assert.equal(
    columnsChanged(two, two.replace("name: All", "name: Mine")),
    false,
  );
  assert.equal(columnsChanged(two, table("a", "b", "c")), true);
  assert.equal(columnsChanged(two, table("a")), true);
  assert.equal(
    columnsChanged(two, two.replace("label: A,", "label: X,")),
    true,
  );
});
