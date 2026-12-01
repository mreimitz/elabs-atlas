/**
 * `tx.afterCommit` on the PostgreSQL store (owner decision 2026-11-04,
 * Public auto-publish): a callback registered in a write transaction runs
 * once, after COMMIT, in registration order; a rolled-back transaction or a
 * read never runs it; a callback's own failure never fails the committed
 * transaction; a lock-timeout retry runs only the attempt that committed.
 */
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";

function fakeStore(t, { lockTimeouts = 0 } = {}) {
  const statements = [];
  let timeouts = lockTimeouts;
  t.mock.method(pg.Pool.prototype, "connect", async () => ({
    on() {},
    off() {},
    release() {},
    async query(sql) {
      const text = typeof sql === "string" ? sql : sql.text;
      statements.push(text);
      if (/FROM policy_state/.test(text)) {
        if (timeouts > 0) {
          timeouts--;
          throw Object.assign(new Error("lock timeout"), { code: "55P03" });
        }
        return { rows: [{ epoch: "1" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  }));
  const store = createPostgresStore({
    connectionString: "postgres://atlas@127.0.0.1:1/atlas",
    ssl: false,
  });
  t.after(() => store.close?.());
  return { store, statements };
}

test("afterCommit callbacks run after COMMIT, in order, and never fail the transaction", async (t) => {
  const { store, statements } = fakeStore(t);
  const ran = [];
  const value = await store.transaction(async (tx) => {
    tx.afterCommit(async () => {
      ran.push(["first", statements.includes("COMMIT")]);
      throw new Error("callback failure stays inside the callback");
    });
    tx.afterCommit(() => ran.push(["second", statements.includes("COMMIT")]));
    assert.deepEqual(ran, []);
    return "saved";
  });
  assert.equal(value, "saved");
  assert.deepEqual(ran, [
    ["first", true],
    ["second", true],
  ]);
});

test("a rolled-back transaction and a read never run afterCommit callbacks", async (t) => {
  const { store } = fakeStore(t);
  const ran = [];
  await assert.rejects(
    store.transaction(async (tx) => {
      tx.afterCommit(() => ran.push("rolled back"));
      throw new Error("refused");
    }),
  );
  await store.read(async (tx) => {
    tx.afterCommit(() => ran.push("read"));
  });
  assert.deepEqual(ran, []);
});

test("a policy-lock retry runs the callbacks of the committed attempt only", async (t) => {
  const { store } = fakeStore(t, { lockTimeouts: 1 });
  let calls = 0;
  const ran = [];
  await store.transaction(async (tx) => {
    calls++;
    tx.afterCommit(() => ran.push(calls));
  });
  assert.equal(calls, 1);
  assert.deepEqual(ran, [1]);
});

test("DG-501: each afterCommit callback gets the store that committed", async (t) => {
  const { store } = fakeStore(t);
  const got = [];
  await store.transaction(async (tx) => {
    tx.write();
    tx.afterCommit((committed) => got.push(committed));
  });
  assert.equal(got.length, 1);
  assert.equal(got[0], store);
});
