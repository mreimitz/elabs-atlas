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
  reusedKeyProblems,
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
