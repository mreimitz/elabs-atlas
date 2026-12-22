/** DG-586: a table's colour rules: which rule holds for a row, and how the list is written. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  colourHolds,
  colourRuleFor,
  localDay,
} from "../../src/spec/table-colours.mjs";
import { defineTable } from "../../src/spec/table-define.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";

const where = { today: "2026-12-22", me: "anna" };
const holds = (op, value, cell) =>
  colourHolds({ key: "k", op, value }, cell, where);

test("the first rule that holds decides", () => {
  const rules = [
    { key: "status", op: "is", value: "Done", tone: "good", scope: "row" },
    {
      key: "due",
      op: "before",
      value: "today",
      tone: "attention",
      scope: "row",
    },
  ];
  const overdue = { due: "2026-12-21" };
  assert.equal(colourRuleFor(rules, overdue, where)?.tone, "attention");
  assert.equal(
    colourRuleFor(rules, { ...overdue, status: "Done" }, where)?.tone,
    "good",
  );
  assert.equal(
    colourRuleFor([...rules].reverse(), { ...overdue, status: "Done" }, where)
      ?.tone,
    "attention",
  );
  assert.equal(colourRuleFor(rules, { due: "2026-12-22" }, where), null);
});

test("dates: today and in 7 days move with the reader's day", () => {
  assert.equal(holds("is", "today", "2026-12-22"), true);
  assert.equal(holds("before", "today", "2026-12-22"), false);
  assert.equal(holds("before", "week", "2026-12-28"), true);
  assert.equal(holds("before", "week", "2026-12-29"), false);
  assert.equal(holds("after", "week", "2026-12-30"), true);
  assert.equal(holds("before", "2026-01-01", "2025-12-31"), true);
  assert.equal(holds("before", "soon", "2025-12-31"), false);
  assert.equal(localDay(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
});

test("numbers, words, checks and people", () => {
  assert.equal(holds("above", "10", 10.5), true);
  assert.equal(holds("above", "10", 9), false);
  assert.equal(holds("below", "", 9), false);
  assert.equal(holds("is", "10.0", 10), true);
  assert.equal(holds("has", "LATE", "too late"), true);
  assert.equal(holds("is", "true", true), true);
  assert.equal(holds("is", "false", undefined), false);
  assert.equal(holds("is", "@me", "anna"), true);
  assert.equal(holds("isNot", "@me", "ben"), true);
});

test("empty cells, several values, linked rows and problems", () => {
  for (const cell of [undefined, null, "", []]) {
    assert.equal(holds("empty", undefined, cell), true);
    assert.equal(holds("isNot", "Done", cell), true);
    assert.equal(holds("is", "Done", cell), false);
  }
  const links = [{ id: "1", text: "Alder" }, { text: "Delta" }];
  assert.equal(holds("is", "Delta", links), true);
  assert.equal(holds("isNot", "Delta", links), false);
  assert.equal(holds("isNot", "Cobalt", links), true);
  assert.equal(holds("above", "1200", [1100, 1450]), true);
  for (const op of ["is", "isNot", "above", "empty"]) {
    assert.equal(
      holds(op, "x", { error: "hidden-source", message: "" }),
      false,
    );
    assert.equal(holds(op, "x", { bad: true, v: "x" }), false);
  }
});

const TABLE = `table: 1
title: Tasks
one: task
columns:
  - key: due
    label: Due
    type: date
  - key: status
    label: Status
    type: choice
    options: [ Open, Done ]
views:
  - { id: all, name: All, kind: grid }
# who asked for these
colours:
  # overdue work
  - key: due
    op: before
    value: today
    tone: attention
    scope: row
  - key: status
    op: is
    value: Done
    tone: good
    scope: cell # only the cell
`;
const DUE = {
  key: "due",
  op: "before",
  value: "today",
  tone: "attention",
  scope: "row",
};
const DONE = {
  key: "status",
  op: "is",
  value: "Done",
  tone: "good",
  scope: "cell",
};
const set = (yaml, colours) =>
  defineTable(yaml, [{ op: "setColours", colours }]);

test("setColours writes the list and keeps the comments of the rules that stay", () => {
  assert.equal(set(TABLE, [DUE, DONE]).yaml, TABLE);
  const swapped = set(TABLE, [DONE, DUE]);
  assert.deepEqual(swapped.colours, [DONE, DUE]);
  assert.match(swapped.yaml, /# overdue work/);
  assert.match(swapped.yaml, /scope: cell # only the cell/);
  const changed = set(TABLE, [{ ...DUE, tone: "watch" }, DONE]);
  assert.equal(changed.yaml, TABLE.replace("tone: attention", "tone: watch"));
  const empty = set(TABLE, [
    { key: "due", op: "empty", tone: "note", scope: "row" },
  ]);
  assert.deepEqual(empty.colours, [
    { key: "due", op: "empty", tone: "note", scope: "row" },
  ]);
});

test("setColours adds the first rule, and an empty list takes the key away", () => {
  const bare = TABLE.slice(0, TABLE.indexOf("# who asked"));
  assert.deepEqual(set(bare, [DUE]).colours, [DUE]);
  assert.doesNotMatch(set(TABLE, []).yaml, /colours:/);
  assert.equal(set(bare, []).yaml, bare);
});

test("a sixth rule, an unknown column and an unknown tone are refused", () => {
  const refused = (colours) =>
    loadTable(set(TABLE, colours).yaml).diagnostics?.map(
      (d) => d.path ?? d.code,
    ) ?? [];
  assert.deepEqual(refused(Array(5).fill(DUE)), []);
  assert.deepEqual(refused(Array(6).fill(DUE)), ["colours"]);
  assert.equal(refused([{ ...DUE, key: "gone" }]).length, 1);
  assert.deepEqual(refused([{ ...DUE, tone: "red" }]), ["colours[0].tone"]);
});
