// DG-588: who may change a table's rows, as the publish window and the MCP verb `define` save it.
import assert from "node:assert/strict";
import test from "node:test";
import { parse } from "yaml";
import { DefineError, defineTable } from "../../src/spec/table-define.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";

const EVA = "11111111-1111-4111-8111-111111111111";
const BEN = "22222222-2222-4222-8222-222222222222";
const TABLE = `table: 1
title: Suppliers
one: supplier
columns:
  - key: name
    label: Supplier
    type: text
views:
  - { id: all, name: All, kind: grid }
`;
const HELD = `${TABLE}# agreed with purchasing
rows:
  change: chosen # these two
  own: true
  people:
    - ${EVA}
    - ${BEN}
`;
const set = (yaml, operation) =>
  defineTable(yaml, [{ op: "setRights", ...operation }]).yaml;
const rows = (yaml) => {
  assert.deepEqual(loadTable(yaml).diagnostics, []);
  return parse(yaml).rows;
};

test("setRights writes who may change the rows into a table that did not say", () => {
  assert.equal(rows(set(TABLE, { rows: "owners" })).change, "owners");
  const named = rows(set(TABLE, { rows: "chosen", people: [EVA, EVA] }));
  assert.equal(named.change, "chosen");
  assert.deepEqual(named.people, [EVA]);
});

test("setRights keeps the comments and the own-rows mark, and drops people no longer named", () => {
  assert.equal(set(HELD, { rows: "chosen", people: [EVA, BEN] }), HELD);
  const all = set(HELD, { rows: "readers" });
  assert.match(all, /# agreed with purchasing/);
  assert.match(all, /change: readers # these two/);
  assert.doesNotMatch(all, /people:/);
  assert.equal(rows(all).own, true);
});

test("setRights refuses an unknown right, chosen without people, and people with anything else", () => {
  for (const operation of [
    { rows: "everyone" },
    { rows: "chosen" },
    { rows: "chosen", people: [] },
    { rows: "owners", people: [EVA] },
  ])
    assert.throws(() => set(TABLE, operation), DefineError);
});
