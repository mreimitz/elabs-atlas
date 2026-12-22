/**
 * DG-586: the Colour tool's own logic (src/managed/tables/table-colour.tsx): the rule "+ Rule"
 * adds, a rule in words, which part a rule colours, and a save that never writes over the rules
 * someone else changed meanwhile.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-colour-tool.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const colour = await load("src/managed/tables/table-colour.tsx");
const client = await load("src/managed/tables/table-client.ts");

const COLUMNS = [
  { key: "name", label: "Point", type: "text" },
  { key: "status", label: "Status", type: "choice", options: ["Open", "Done"] },
  { key: "due", label: "Due", type: "date" },
  { key: "owner", label: "Owner", type: "person" },
];
const DUE = {
  key: "due",
  op: "before",
  value: "today",
  tone: "attention",
  scope: "row",
};
const TABLE = `table: 1
title: Tasks
one: task
columns:
  - { key: due, label: Due, type: date } # when
views:
  - { id: all, name: All, kind: grid }
`;

test("a new rule asks about the first date, else a choice, else the first column", () => {
  const fresh = colour.freshRule(COLUMNS);
  assert.equal(fresh.key, "due");
  assert.equal(fresh.value, "today");
  assert.deepEqual([fresh.tone, fresh.scope], ["attention", "row"]);
  assert.deepEqual(
    [colour.freshRule(COLUMNS.slice(0, 2))].map((r) => [r.key, r.value]),
    [["status", "Open"]],
  );
  assert.equal(colour.freshRule(COLUMNS.slice(0, 1)).key, "name");
  assert.equal(colour.freshRule([]), null);
});

test("another column keeps the colour and what is coloured", () => {
  const next = colour.ruleOn(COLUMNS[1], { tone: "good", scope: "cell" });
  assert.deepEqual(
    [next.key, next.tone, next.scope],
    ["status", "good", "cell"],
  );
});

test("a rule in words names the column, the day and the person", () => {
  assert.match(colour.ruleText(DUE, COLUMNS), /^Due .*today: .+, the row$/i);
  const named = colour.ruleText(
    { key: "owner", op: "is", value: "p1", tone: "good", scope: "cell" },
    COLUMNS,
    (id) => (id === "p1" ? "Anna" : null),
  );
  assert.match(named, /^Owner is Anna: .+, the cell$/i);
  assert.doesNotMatch(
    colour.ruleText(
      { key: "owner", op: "is", value: "p2", tone: "good", scope: "cell" },
      COLUMNS,
    ),
    /p2/,
    "an id is never shown",
  );
});

test("a row rule colours the row, a cell rule only its own value", () => {
  assert.match(colour.rowTone(DUE), /table-tone-attention/);
  assert.equal(colour.valueTone(DUE, "due"), "");
  const cell = { ...DUE, scope: "cell" };
  assert.equal(colour.rowTone(cell), "");
  assert.match(colour.valueTone(cell, "due"), /table-tone-attention/);
  assert.equal(colour.valueTone(cell, "name"), "");
});

test("a column from a table the reader cannot open is not offered", () => {
  const offered = colour.colourableColumns([
    ...COLUMNS,
    { key: "phone", label: "Phone", type: "text", closed: true },
  ]);
  assert.deepEqual(
    offered.map((c) => c.key),
    COLUMNS.map((c) => c.key),
  );
});

/** The table behind the editor's save: what is read, and what was written. */
function store(yaml) {
  const saved = [];
  const head = { id: "r1", yaml };
  const loaded = {
    document: { id: "t", kind: "table", headRevisionId: "r1" },
    etag: '"1"',
    head,
  };
  const editing = {
    settle: async () => null,
    store: { get: () => ({ documentId: "t", loaded }) },
    reviewBase: () => undefined,
    open: () => {},
  };
  const api = {
    saveRevision: async (id, input) => {
      saved.push(input.yaml);
      return { value: { id: "r2", yaml: input.yaml }, etag: '"2"' };
    },
  };
  return { saved, deps: { client: () => api, editing: () => editing } };
}

test("rules changed by someone else since they were read are not written over", async () => {
  const theirs = `${TABLE}colours:\n  - { key: due, op: empty, tone: watch, scope: row }\n`;
  const { deps, saved } = store(theirs);
  await assert.rejects(colour.saveColours("t", [DUE], [], deps));
  assert.equal(saved.length, 0);
  // Read as they are now, the same change is saved.
  const base = client.readTableDefinition(theirs).colours;
  await colour.saveColours("t", [DUE], base, deps);
  assert.equal(saved.length, 1);
  assert.match(saved[0], /before/);
  assert.match(saved[0], /# when/, "comments stay");
});

test("the picker offers the four meanings, then the theme's chart colours", () => {
  const meanings = ["attention", "watch", "good", "note"];
  assert.deepEqual(colour.tonesFor("good", ["chart-1", "chart-2"]), [
    ...meanings,
    "chart-1",
    "chart-2",
  ]);
  // A rule's colour this theme lacks stays in its own picker.
  assert.deepEqual(colour.tonesFor("chart-7", []), [...meanings, "chart-7"]);
});
