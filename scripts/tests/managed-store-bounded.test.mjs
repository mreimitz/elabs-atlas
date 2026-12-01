/**
 * DG-480 fix round 1: `tx.bounded(ms, fn)` on the PostgreSQL store runs
 * `fn` inside a savepoint whose statements end after `ms` and run without
 * sequential scans. A statement that runs out of time (57014) rolls the
 * savepoint back and the transaction stays usable; both settings are the
 * transaction's own again afterwards, whether the savepoint was released
 * (SET LOCAL survives RELEASE until the transaction ends) or rolled back.
 *
 * The fake connection keeps the two settings as PostgreSQL does: a
 * savepoint remembers them, ROLLBACK TO restores them, RELEASE keeps the
 * current ones. The same rules run against PostgreSQL in
 * scripts/integration/managed-search-ranked.test.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { openCallScope } from "../../server/managed/call-scope.mjs";

const SESSION = { statement_timeout: "30s", enable_seqscan: "on" };

function fakeStore(t) {
  const statements = [];
  const connections = { opened: 0 };
  let settings = { ...SESSION };
  const savepoints = [];
  let aborted = false;
  t.mock.method(
    pg.Pool.prototype,
    "connect",
    async () => (
      connections.opened++,
      {
        on() {},
        off() {},
        release() {},
        async query(sql) {
          const text = typeof sql === "string" ? sql : sql.text;
          const values = typeof sql === "string" ? [] : (sql.values ?? []);
          statements.push(text);
          if (/^ROLLBACK TO SAVEPOINT (\w+)$/.test(text)) {
            settings = { ...savepoints.at(-1) };
            aborted = false;
            return { rows: [] };
          }
          if (aborted && text !== "ROLLBACK")
            throw Object.assign(Error("current transaction is aborted"), {
              code: "25P02",
            });
          if (text === "BEGIN" || text === "ROLLBACK" || text === "COMMIT") {
            settings = { ...SESSION };
            return { rows: [] };
          }
          if (/^SAVEPOINT \w+$/.test(text)) {
            savepoints.push({ ...settings });
            return { rows: [] };
          }
          if (/^RELEASE SAVEPOINT \w+$/.test(text)) {
            savepoints.pop();
            return { rows: [] };
          }
          if (/FROM policy_state/.test(text))
            return { rows: [{ epoch: "1" }], rowCount: 1 };
          if (/set_config/.test(text)) {
            const before = { ...settings };
            const set = [
              ...text.matchAll(
                /set_config\('(\w+)',(?:\$(\d)|'(\w+)'),true\)/g,
              ),
            ];
            for (const [, name, at, literal] of set)
              settings[name] = at ? values[Number(at) - 1] : literal;
            return {
              rows: [
                {
                  statement_timeout: before.statement_timeout,
                  enable_seqscan: before.enable_seqscan,
                },
              ],
            };
          }
          if (/current_setting/.test(text)) return { rows: [{ ...settings }] };
          if (/pg_sleep/.test(text)) {
            aborted = true;
            throw Object.assign(Error("canceling statement due to timeout"), {
              code: "57014",
            });
          }
          if (/FAIL/.test(text)) {
            aborted = true;
            throw Object.assign(Error("division by zero"), { code: "22012" });
          }
          return { rows: [{ seen: { ...settings } }], rowCount: 1 };
        },
      }
    ),
  );
  const store = createPostgresStore({
    connectionString: "postgres://atlas@127.0.0.1:1/atlas",
    ssl: false,
  });
  t.after(() => store.close?.());
  return { store, statements, connections, settings: () => settings };
}

const current = (tx) =>
  tx
    .query(
      "SELECT current_setting('statement_timeout') AS statement_timeout,current_setting('enable_seqscan') AS enable_seqscan",
    )
    .then((r) => r.rows[0]);

test("a bounded step runs its statements bounded and restores both settings after RELEASE", async (t) => {
  const { store, statements } = fakeStore(t);
  await store.read(async (tx) => {
    assert.equal(typeof tx.bounded, "function");
    const done = await tx.bounded(250, async (inner) => {
      assert.equal(inner, tx);
      return (await tx.query("SELECT 1 AS one")).rows[0].seen;
    });
    assert.deepEqual(done, {
      finished: true,
      value: { statement_timeout: "250ms", enable_seqscan: "off" },
    });
    // SET LOCAL survives RELEASE; the step put the transaction's own back.
    assert.deepEqual(await current(tx), SESSION);
  });
  const at = statements.indexOf("SELECT 1 AS one");
  assert.match(statements[at - 2], /^SAVEPOINT \w+$/);
  assert.match(statements[at + 1], /^RELEASE SAVEPOINT \w+$/);
});

test("a statement that runs out of time rolls the savepoint back; the transaction stays usable", async (t) => {
  const { store, statements } = fakeStore(t);
  const value = await store.transaction(async (tx) => {
    const done = await tx.bounded(5, async () => {
      await tx.query("SELECT 1 AS before");
      await tx.query("SELECT pg_sleep(1)");
      assert.fail("the timeout ends the step");
    });
    assert.deepEqual(done, { finished: false });
    assert.deepEqual(await current(tx), SESSION);
    // The transaction goes on after the timeout, unbounded again.
    return (await tx.query("SELECT 2 AS after")).rows[0].seen;
  });
  assert.deepEqual(value, SESSION);
  assert.ok(statements.some((s) => /^ROLLBACK TO SAVEPOINT \w+$/.test(s)));
  assert.equal(statements.at(-1), "COMMIT");
});

test("any other failure rolls the savepoint back and reaches the caller", async (t) => {
  const { store } = fakeStore(t);
  await store.read(async (tx) => {
    await assert.rejects(
      tx.bounded(250, () => tx.query("SELECT FAIL")),
      (error) => error.code === "22012",
    );
    assert.deepEqual(await current(tx), SESSION);
    await assert.rejects(
      tx.bounded(250, () => {
        throw new Error("not SQL");
      }),
      /not SQL/,
    );
    assert.deepEqual(await current(tx), SESSION);
  });
});

test("a bounded step takes a bound of 1 to 60000 ms and runs one at a time", async (t) => {
  const { store } = fakeStore(t);
  await store.read(async (tx) => {
    for (const ms of [0, 60001, 1.5, "250", undefined])
      await assert.rejects(
        tx.bounded(ms, async () => {}),
        {
          name: "StoreError",
          code: "invalid-input",
        },
      );
    await assert.rejects(tx.bounded(250, "no function"), {
      code: "invalid-input",
    });
    await tx.bounded(250, async () => {
      await assert.rejects(
        tx.bounded(250, async () => {}),
        {
          code: "invalid-input",
        },
      );
    });
    assert.deepEqual(await current(tx), SESSION);
  });
});

test("a timeout the savepoint absorbed leaves the call's shared read session open", async (t) => {
  const { store, statements, connections } = fakeStore(t);
  const scope = openCallScope();
  t.after(() => scope.end());
  await scope.run(async () => {
    const done = await store.read((tx) =>
      tx.bounded(5, () => tx.query("SELECT pg_sleep(1)")),
    );
    assert.deepEqual(done, { finished: false });
    // The next read of the same call reuses the session's connection.
    const seen = await store.read(
      async (tx) => (await tx.query("SELECT 3 AS next")).rows[0].seen,
    );
    assert.deepEqual(seen, SESSION);
  });
  assert.equal(connections.opened, 1, "one connection for both reads");
  assert.equal(statements.filter((s) => s === "BEGIN").length, 1);
});
