// DG-337: the project tag adoption's end (`tag_adoption_state`) is read
// once per store after a read transaction saw it finished; an unfinished
// adoption, a write transaction's answer and another store are read again.
import test from "node:test";
import assert from "node:assert/strict";
import { tagRepositories } from "../../server/managed/repositories/tags.mjs";
import { STORE_SCHEMA } from "../../server/managed/repositories/common.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const ADOPTION = /FROM tag_adoption_state/;
/** A transaction of `store` answering the adoption state from `state`. */
function transaction(store, state, { readOnly = true } = {}) {
  const sent = [];
  const tx = {
    [STORE_SCHEMA]: store,
    canWrite() {
      return !readOnly;
    },
    write() {
      if (readOnly) throw new StoreError("read-only-transaction");
    },
    async query(sql) {
      sent.push(sql);
      if (ADOPTION.test(sql)) return { rows: [{ done: state.done }] };
      if (/^UPDATE tag_adoption_state/.test(sql)) {
        state.done = true;
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`unexpected statement: ${sql}`);
    },
  };
  return { tags: tagRepositories(tx).tags, sent };
}
const adoptionReads = (sent) => sent.filter((sql) => ADOPTION.test(sql));

test("a finished adoption seen by a read transaction is not read again by the store", async () => {
  const store = {},
    state = { done: true };
  const first = transaction(store, state);
  assert.equal(await first.tags.adoptionDone(), true);
  assert.equal(adoptionReads(first.sent).length, 1);
  const second = transaction(store, state);
  assert.equal(await second.tags.adoptionDone(), true);
  assert.equal(await second.tags.adoptionDone(), true);
  assert.deepEqual(second.sent, []);
});

test("an unfinished adoption is read again by every transaction until one sees it finished", async () => {
  const store = {},
    state = { done: false };
  for (let i = 0; i < 2; i++) {
    const tx = transaction(store, state);
    assert.equal(await tx.tags.adoptionDone(), false);
    assert.equal(adoptionReads(tx.sent).length, 1);
  }
  state.done = true;
  const after = transaction(store, state);
  assert.equal(await after.tags.adoptionDone(), true);
  assert.equal(adoptionReads(after.sent).length, 1);
  // From then on the store remembers it.
  const later = transaction(store, state);
  assert.equal(await later.tags.adoptionDone(), true);
  assert.deepEqual(later.sent, []);
});

test("a write transaction's own end of the adoption is not remembered; a read's is", async () => {
  const store = {},
    state = { done: false };
  const writer = transaction(store, state, { readOnly: false });
  await writer.tags.markAdopted();
  assert.equal(await writer.tags.adoptionDone(), true);
  // The writer may roll back: the next transaction reads the state again.
  state.done = false;
  const next = transaction(store, state);
  assert.equal(await next.tags.adoptionDone(), false);
  assert.equal(adoptionReads(next.sent).length, 1);
  // A read transaction that sees it finished is remembered.
  state.done = true;
  const reader = transaction(store, state);
  assert.equal(await reader.tags.adoptionDone(), true);
  assert.equal(adoptionReads(reader.sent).length, 1);
  const further = transaction(store, state);
  assert.equal(await further.tags.adoptionDone(), true);
  assert.deepEqual(further.sent, []);
});

test("one store's finished adoption is not another store's", async () => {
  const first = {},
    state = { done: true };
  assert.equal(await transaction(first, state).tags.adoptionDone(), true);
  const again = transaction(first, state);
  assert.equal(await again.tags.adoptionDone(), true);
  assert.deepEqual(again.sent, []);
  const other = transaction({}, { done: false });
  assert.equal(await other.tags.adoptionDone(), false);
  assert.equal(adoptionReads(other.sent).length, 1);
});

test("a transaction without a store reads the state every time", async () => {
  const state = { done: true };
  // Control: with a store the second transaction sends nothing.
  const store = {};
  assert.equal(await transaction(store, state).tags.adoptionDone(), true);
  const control = transaction(store, state);
  assert.equal(await control.tags.adoptionDone(), true);
  assert.deepEqual(control.sent, []);
  for (let i = 0; i < 2; i++) {
    const tx = transaction(undefined, state);
    assert.equal(await tx.tags.adoptionDone(), true);
    assert.equal(adoptionReads(tx.sent).length, 1);
  }
});
