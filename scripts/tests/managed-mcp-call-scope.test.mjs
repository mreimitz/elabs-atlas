/**
 * DG-332: one hosted MCP read call runs in a call scope (call-scope.mjs).
 * Its sequential reads share one read transaction of the real store
 * (postgres.mjs, here on a fake pg), and an answer that timed out aborts the
 * scope, so the abandoned work sends no further statement, settles, and frees
 * the request's limiter slots (`keep`). The real database reading is the
 * statement-budget suite managed-mcp-call-cost in scripts/integration/.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import {
  createPostgresStore,
  SHARED_READ_IDLE_MS,
} from "../../server/managed/postgres.mjs";
import { openCallScope } from "../../server/managed/call-scope.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";

/** A real store on a fake pg that logs every statement. */
function fakeDatabase(t) {
  const statements = [];
  const released = [];
  const answer = (text) => {
    statements.push(text);
    if (/^SELECT epoch FROM policy_state/.test(text))
      return { rows: [{ epoch: "1" }], rowCount: 1 };
    if (/^SELECT broken/.test(text))
      throw Object.assign(new Error("syntax"), { code: "42601" });
    return { rows: [], rowCount: 0 };
  };
  t.mock.method(pg.Pool.prototype, "connect", async () => ({
    on() {},
    off() {},
    release: (discard) => released.push(Boolean(discard)),
    async query(sql) {
      return answer(typeof sql === "string" ? sql : sql.text);
    },
  }));
  t.mock.method(pg.Pool.prototype, "query", async (sql) => answer(sql));
  const store = createPostgresStore({
    connectionString: "postgres://atlas@127.0.0.1:1/atlas",
    ssl: false,
  });
  t.after(() => store.close());
  return { store, statements, released };
}
const label = (text) =>
  /^SELECT epoch FROM policy_state/.test(text)
    ? `lock ${/FOR (\w+)/.exec(text)[1]}`
    : (/^SELECT (\w+)/.exec(text)?.[1] ?? /^[A-Z]+/.exec(text)[0]);
const select = (name) => (tx) => tx.query(`SELECT ${name}`);

test("a read call's sequential reads share one transaction; outside a call each read has its own", async (t) => {
  const { store, statements, released } = fakeDatabase(t);
  await store.read(select("a"));
  await store.read(select("b"));
  assert.deepEqual(statements.map(label), [
    "BEGIN",
    "lock SHARE",
    "a",
    "ROLLBACK",
    "BEGIN",
    "lock SHARE",
    "b",
    "ROLLBACK",
  ]);
  statements.length = 0;
  const scope = openCallScope();
  await scope.run(async () => {
    await store.read(select("a"));
    await store.read(select("b"));
    await store.read(select("c"));
  });
  scope.end();
  await delay(0);
  assert.deepEqual(statements.map(label), [
    "BEGIN",
    "lock SHARE",
    "a",
    "b",
    "c",
    "ROLLBACK",
  ]);
  assert.deepEqual(released, [false, false, false]);
});

test("a shared read ends before the call writes, after a failed use, when idle, and is never used concurrently", async (t) => {
  const { store, statements } = fakeDatabase(t);
  const scope = openCallScope();
  await scope.run(async () => {
    await store.read(select("a"));
    // The write waits for the shared read's ROLLBACK (its policy lock).
    await store.transaction(select("w"), { policyMutation: true });
    await store.read(select("b"));
    // A failed use rolls back before its error reaches the caller.
    await assert.rejects(store.read(select("broken")), {
      code: "invalid-input",
    });
    await store.read(select("c"));
    // Two reads at once: the second gets a transaction of its own.
    await Promise.all([store.read(select("d")), store.read(select("e"))]);
    await delay(SHARED_READ_IDLE_MS + 100);
    await store.read(select("f"));
  });
  scope.end();
  await delay(0);
  assert.deepEqual(statements.map(label), [
    "BEGIN",
    "lock SHARE",
    "a",
    "ROLLBACK",
    "BEGIN",
    "lock UPDATE",
    "w",
    "COMMIT",
    "BEGIN",
    "lock SHARE",
    "b",
    "broken",
    "ROLLBACK",
    "BEGIN",
    "lock SHARE",
    "c",
    // `d` uses the shared read; `e`, at the same time, its own.
    "d",
    "BEGIN",
    "lock SHARE",
    "e",
    "ROLLBACK",
    // Idle past SHARED_READ_IDLE_MS: released, so `f` opens a new one.
    "ROLLBACK",
    "BEGIN",
    "lock SHARE",
    "f",
    "ROLLBACK",
  ]);
});

test("an idle shared read gives its connection back when the pool has none left", async (t) => {
  const { store, statements } = fakeDatabase(t);
  t.mock.getter(pg.Pool.prototype, "idleCount", () => 0);
  t.mock.getter(pg.Pool.prototype, "totalCount", () => 10);
  const scope = openCallScope();
  await scope.run(() => store.read(select("a")));
  // Another request's read: the call's idle shared read is released as it
  // asks for a connection (its ROLLBACK goes out while `b` begins), not when
  // the call ends.
  await store.read(select("b"));
  const before = statements.map(label);
  scope.end();
  await delay(0);
  assert.deepEqual(before, [
    "BEGIN",
    "lock SHARE",
    "a",
    "BEGIN",
    "ROLLBACK",
    "lock SHARE",
    "b",
    "ROLLBACK",
  ]);
  assert.equal(statements.length, before.length);
});

test("a shared read gives its connection back at the end of a use while other requests wait for one", async (t) => {
  const { store, statements, released } = fakeDatabase(t);
  // Another request queues in pool.connect while `a` runs (pg-pool's
  // waitingCount), as when every connection is held by a busy shared read.
  let waiting = 0;
  t.mock.getter(pg.Pool.prototype, "waitingCount", () => waiting);
  const scope = openCallScope();
  let atEndOfUse;
  await scope.run(async () => {
    await store.read(async (tx) => {
      await tx.query("SELECT a");
      waiting = 1;
    });
    // At the end of that use, not at the idle timer or at the call's end.
    await delay(10);
    atEndOfUse = { sent: statements.map(label), released: [...released] };
    // While requests still wait, the call's next read takes its turn in
    // its own transaction instead of opening another shared one.
    await store.read(select("b"));
  });
  scope.end();
  await delay(0);
  assert.deepEqual(atEndOfUse, {
    sent: ["BEGIN", "lock SHARE", "a", "ROLLBACK"],
    released: [false],
  });
  assert.deepEqual(statements.map(label), [
    "BEGIN",
    "lock SHARE",
    "a",
    "ROLLBACK",
    "BEGIN",
    "lock SHARE",
    "b",
    "ROLLBACK",
  ]);
});

test("an idle shared read is not used again once other requests wait for a connection", async (t) => {
  const { store, statements, released } = fakeDatabase(t);
  let waiting = 0;
  t.mock.getter(pg.Pool.prototype, "waitingCount", () => waiting);
  const scope = openCallScope();
  await scope.run(async () => {
    await store.read(select("a"));
    // A request starts waiting while the call computes between two reads.
    waiting = 1;
    await store.read(select("b"));
    await delay(10);
    assert.deepEqual(released, [false, false]);
  });
  scope.end();
  await delay(0);
  assert.deepEqual(statements.map(label), [
    "BEGIN",
    "lock SHARE",
    "a",
    // The idle shared read goes back as `b` asks for a connection (its
    // ROLLBACK goes out while `b` begins); `b` gets its own transaction.
    "BEGIN",
    "ROLLBACK",
    "lock SHARE",
    "b",
    "ROLLBACK",
  ]);
});

test("a shared read in which a statement failed is not used again, even when its callback caught the failure", async (t) => {
  const { store, statements } = fakeDatabase(t);
  const scope = openCallScope();
  await scope.run(async () => {
    // PostgreSQL refuses every later statement of that transaction (25P02).
    const value = await store.read(async (tx) => {
      await tx.query("SELECT broken").catch(() => {});
      return "answered";
    });
    assert.equal(value, "answered");
    await store.read(select("c"));
  });
  scope.end();
  await delay(0);
  assert.deepEqual(statements.map(label), [
    "BEGIN",
    "lock SHARE",
    "broken",
    "ROLLBACK",
    "BEGIN",
    "lock SHARE",
    "c",
    "ROLLBACK",
  ]);
});

test("an aborted call's reads send no further statement but their ROLLBACK; its writes are not cut", async (t) => {
  const { store, statements } = fakeDatabase(t);
  const scope = openCallScope();
  await scope.run(async () => {
    await store
      .read(async (tx) => {
        await tx.query("SELECT a");
        scope.abort();
        await assert.rejects(tx.query("SELECT b"), {
          code: "transaction-closed",
        });
      })
      .catch((error) => assert.equal(error.code, "transaction-closed"));
    await assert.rejects(store.read(select("c")), {
      code: "transaction-closed",
    });
    await assert.rejects(
      store.read(select("d"), { bounds: { lockMs: 100, statementMs: 100 } }),
      {
        code: "transaction-closed",
      },
    );
    await store.transaction(select("w"));
  });
  scope.end();
  await delay(0);
  assert.deepEqual(statements.map(label), [
    "BEGIN",
    "lock SHARE",
    "a",
    "ROLLBACK",
    "BEGIN",
    "lock SHARE",
    "w",
    "COMMIT",
  ]);
});

test("a read call that timed out stops issuing statements and frees its slot", async (t) => {
  const { store, statements } = fakeDatabase(t);
  const tool = createManagedTools({}).find(
    ({ name }) => name === "authoring_capabilities",
  );
  let rounds = 0;
  const protocol = createMcpProtocol({
    callBudgetMs: 60,
    tools: [
      {
        ...tool,
        write: false,
        // Work that reads until it is stopped: without the abort it never
        // settles and holds the request's slots for good.
        run: async () => {
          for (;;) {
            rounds += 1;
            await store.read(select(`round${rounds}`));
            await delay(5);
          }
        },
      },
    ],
  });
  const kept = [];
  const response = await protocol.request(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "authoring_capabilities", arguments: {} },
    },
    {
      actor: {},
      bodyBytes: 100,
      requestId: "test-request",
      keep: (promise) => kept.push(promise),
    },
  );
  assert.equal(response.result.isError, true);
  assert.match(response.result.content[0].text, /timed-out/);
  assert.equal(kept.length, 1);
  // The slot is freed: the kept work settles within a few rounds.
  const freed = await Promise.race([
    kept[0].then(() => "freed"),
    delay(1000).then(() => "held"),
  ]);
  assert.equal(freed, "freed");
  // And no statement follows once it settled.
  const sent = statements.length;
  await delay(100);
  assert.equal(statements.length, sent);
  assert.equal(statements.at(-1), "ROLLBACK");
});

test("a read call continues in the request's scope (the key's own read); a write call ends it first", async (t) => {
  const { store, statements } = fakeDatabase(t);
  const tool = createManagedTools({}).find(
    ({ name }) => name === "authoring_capabilities",
  );
  const protocol = createMcpProtocol({
    tools: [
      {
        ...tool,
        name: "reads",
        write: false,
        run: () => store.read(select("tool")),
      },
      {
        ...tool,
        name: "writes",
        write: true,
        run: async () => {
          await store.read(select("prepare"));
          await store.transaction(select("save"));
          return {};
        },
      },
    ],
  });
  const ask = (name) =>
    protocol.request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: {} },
      },
      { actor: {}, bodyBytes: 100, requestId: "test-request" },
    );
  for (const name of ["reads", "writes"]) {
    const scope = openCallScope();
    // The route authenticates the key in the request's scope.
    await scope.run(async () => {
      await store.read(select("key"));
      const response = await ask(name);
      assert.notEqual(response.result.isError, true, name);
    });
    scope.end();
    await delay(0);
  }
  assert.deepEqual(statements.map(label), [
    // The read call: the key's read and the tool's in one transaction.
    "BEGIN",
    "lock SHARE",
    "key",
    "tool",
    "ROLLBACK",
    // The write call: its preparing read and its write as before.
    "BEGIN",
    "lock SHARE",
    "key",
    "ROLLBACK",
    "BEGIN",
    "lock SHARE",
    "prepare",
    "ROLLBACK",
    "BEGIN",
    "lock SHARE",
    "save",
    "COMMIT",
  ]);
});
