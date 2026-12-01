/**
 * DG-503: the services ask a transaction whether it may write with
 * `tx.canWrite()`, which answers without an exception (a `tx.write()`
 * probe built and threw a StoreError on every read). A transaction without
 * `canWrite` (a test double) is still probed with `tx.write()`, with the
 * same answers.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { operationMutates } from "../../server/managed/service-context.mjs";
import { canWrite } from "../../server/managed/repositories/read-models.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const tx = (mode) => ({
  calls: 0,
  canWrite() {
    if (mode === "closed") throw new StoreError("transaction-closed");
    return mode === "write";
  },
  write() {
    this.calls++;
    throw new Error("write() is not the probe");
  },
});
const probed = (mode) => ({
  write() {
    if (mode === "closed") throw new StoreError("transaction-closed");
    if (mode === "read") throw new StoreError("read-only-transaction");
  },
});

test("canWrite answers from tx.canWrite and never calls tx.write", () => {
  for (const [mode, answer] of [
    ["read", false],
    ["write", true],
  ]) {
    const t = tx(mode);
    assert.equal(canWrite(t), answer);
    assert.equal(operationMutates(t), answer);
    assert.equal(t.calls, 0);
  }
  assert.throws(() => canWrite(tx("closed")), { code: "transaction-closed" });
  assert.throws(() => operationMutates(tx("closed")), {
    code: "transaction-closed",
  });
});

test("a transaction without canWrite is probed with tx.write, as before", () => {
  assert.equal(canWrite(probed("read")), false);
  assert.equal(canWrite(probed("write")), true);
  assert.throws(() => canWrite(probed("closed")), {
    code: "transaction-closed",
  });
  assert.equal(operationMutates(probed("read")), false);
  assert.equal(operationMutates(probed("write")), true);
  assert.equal(operationMutates({}), true);
});
