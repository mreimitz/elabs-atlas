// DG-503: a shared read is handed out as `copyData(value)`, the copy
// `structuredClone` makes, built directly for plain data. It must give the
// same value, independent of the one it copies, for everything a read holds,
// and hand anything else to `structuredClone` itself.
import test from "node:test";
import assert from "node:assert/strict";
import { copyData } from "../../server/managed/repositories/read-models.mjs";

// Values as the read models hold them: rows, facts, owners and grants.
const corpus = () => [
  null,
  undefined,
  0,
  -0,
  Number.NaN,
  12n,
  "text",
  true,
  [],
  {},
  [1, "two", null, undefined, [3, [4]]],
  {
    id: "4b0c8c9e-62a5-4f0e-9d65-8d3e0b8b1f10",
    version: "7",
    createdAt: new Date(Date.UTC(2026, 11, 1, 8, 30)),
    owners: [{ id: "a", displayName: "Olivia" }],
    grants: [{ principal: { type: "user", objectId: "x" }, role: "reader" }],
    nested: { deeper: { deepest: [1, 2, { three: 3 }] } },
    empty: null,
    absent: undefined,
    big: 9007199254740993n,
  },
  Object.assign(Object.create(null), { plain: "no prototype" }),
];

test("copyData gives structuredClone's value for the data a read holds", () => {
  for (const value of corpus()) {
    const copy = copyData(value);
    assert.deepStrictEqual(copy, structuredClone(value));
    if (value !== null && typeof value === "object")
      assert.notEqual(copy, value, "a new object");
  }
});

test("the copy is independent: changing it changes nothing the next reader is answered with", () => {
  const value = {
    rows: [{ id: 1, tags: ["a"] }],
    at: new Date(0),
    facts: { folder: { grants: [{ role: "reader" }] } },
  };
  const copy = copyData(value);
  copy.rows[0].tags.push("b");
  copy.rows.push({ id: 2 });
  copy.at.setTime(1000);
  copy.facts.folder.grants[0].role = "folder-owner";
  delete copy.facts.folder;
  assert.deepStrictEqual(value, {
    rows: [{ id: 1, tags: ["a"] }],
    at: new Date(0),
    facts: { folder: { grants: [{ role: "reader" }] } },
  });
});

test("shared references and cycles stay shared, as structuredClone keeps them", () => {
  const shared = { role: "reader" };
  const value = { a: shared, b: [shared, shared] };
  value.self = value;
  value.b.push(value.b);
  const copy = copyData(value);
  assert.equal(copy.a, copy.b[0]);
  assert.equal(copy.b[0], copy.b[1]);
  assert.notEqual(copy.a, shared);
  assert.equal(copy.self, copy);
  assert.equal(copy.b[2], copy.b);
  const buffer = Buffer.from("bytes");
  const twice = copyData({ x: buffer, y: buffer });
  assert.equal(twice.x, twice.y, "a cloned value is shared too");
});

test("an own __proto__ key stays an own key and never becomes the prototype", () => {
  const value = JSON.parse('{"__proto__": {"polluted": true}, "id": 1}');
  const copy = copyData(value);
  assert.equal(Object.getPrototypeOf(copy), Object.prototype);
  assert.equal(copy.polluted, undefined);
  assert.deepStrictEqual(Object.keys(copy), ["__proto__", "id"]);
  assert.deepStrictEqual(
    Object.getOwnPropertyDescriptor(copy, "__proto__").value,
    { polluted: true },
  );
  assert.deepStrictEqual(copy, structuredClone(value));
  assert.equal({}.polluted, undefined);
});

test("anything but plain data is structuredClone's own copy, errors included", () => {
  class Row {
    constructor() {
      this.id = 1;
    }
  }
  const sparse = [1, , 3]; // eslint-disable-line no-sparse-arrays
  const labelled = Object.assign([1, 2], { label: "x" });
  for (const value of [
    Buffer.from("bytes"),
    new Uint8Array([1, 2]),
    new Map([["k", { v: 1 }]]),
    new Set([1, 2]),
    new Row(),
    sparse,
    labelled,
    /x/g,
    { inside: new Map([["k", 1]]) },
  ])
    assert.deepStrictEqual(copyData(value), structuredClone(value));
  for (const value of [() => 1, { f() {} }, [Symbol("s")]])
    assert.throws(
      () => copyData(value),
      (e) => e?.name === "DataCloneError",
    );
});

test("DG-503 round 2: a pooled small Buffer is copied as its view, not its whole pool", () => {
  // A small Buffer (a pg bytea under 4 KB) is a slice of the shared pool.
  const pooled = Buffer.from("revision bytes");
  assert.ok(pooled.buffer.byteLength > pooled.byteLength, "a pooled slice");
  for (const view of [pooled, new Uint8Array(pooled.buffer, 3, 5)]) {
    const copy = copyData({ bytes: view }).bytes;
    assert.equal(Object.getPrototypeOf(copy), Uint8Array.prototype);
    assert.equal(copy.byteLength, view.byteLength);
    assert.equal(copy.buffer.byteLength, view.byteLength, "only the view");
    assert.deepStrictEqual([...copy], [...view]);
    assert.deepStrictEqual(copy, structuredClone(view));
    copy[0] ^= 0xff;
    assert.notEqual(copy[0], view[0], "independent of the pool");
  }
});
