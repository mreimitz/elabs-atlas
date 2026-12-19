/**
 * DG-601: the permission and folder reads of a search (the folder tree, the
 * set closure, its publications and content, a listing's page, an item's
 * tags) are named prepared statements (`prepared`, DG-584), so each
 * connection reuses their plans. A named statement lists its columns, never
 * `*`: a migration that adds a column then changes no prepared result. If a
 * prepared result changes anyway (PostgreSQL 0A000, "cached plan must not
 * change result type"), the store drops the connection (DG-584), logs the
 * statement once, and a read runs once more on a fresh connection.
 *
 * The same path runs against PostgreSQL in
 * scripts/integration/managed-store.test.mjs and
 * scripts/integration/managed-search.test.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {
  createPostgresStore,
  planChanged,
} from "../../server/managed/postgres.mjs";
import {
  prepared,
  statementName,
} from "../../server/managed/statement-names.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import {
  CONTENT_SQL,
  PUBLICATION_SET_SQL,
  SEED_FOLDERS_SQL,
  SESSION_SUBJECT_SQL,
  TREE_SQL,
  setSql,
} from "../../server/managed/repositories/read-models.mjs";

const changed = () =>
  Object.assign(Error("cached plan must not change result type"), {
    code: "0A000",
  });

// A pool whose every checkout is a new connection with its own prepared
// statements; `stale` named statements fail once each with 0A000 on a
// connection that prepared them before.
function fakeStore(t, { stale = 0, named = true } = {}) {
  const trips = [];
  const released = [];
  const logs = [];
  let failures = stale;
  let connections = 0;
  t.mock.method(pg.Pool.prototype, "connect", async () => {
    const id = ++connections;
    const parsed = new Set();
    return {
      on() {},
      off() {},
      release(discard) {
        released.push([id, Boolean(discard)]);
      },
      async query(sql) {
        trips.push([id, sql]);
        const text = typeof sql === "string" ? sql : sql.text;
        if (typeof sql === "object" && sql.name) {
          if (failures > 0 && parsed.has(sql.name)) {
            failures--;
            throw changed();
          }
          parsed.add(sql.name);
        }
        if (/FROM policy_state/.test(text))
          return { rows: [{ epoch: "1" }], rowCount: 1 };
        return { rows: [{ one: 1 }], rowCount: 1 };
      },
    };
  });
  const store = createPostgresStore({
    connectionString: "postgres://atlas@127.0.0.1:1/atlas",
    ssl: false,
    namedStatements: named,
    logger: (entry) => logs.push(entry),
  });
  t.after(() => store.close?.());
  return { store, trips, released, logs };
}

test("planChanged finds PostgreSQL's 0A000 result change on the error or a cause below it", () => {
  assert.equal(planChanged(changed()), true);
  assert.equal(
    planChanged(Object.assign(Error("store"), { cause: changed() })),
    true,
  );
  assert.equal(
    planChanged(
      Object.assign(Error("0A000 other"), {
        code: "0A000",
        message: "cannot do that",
      }),
    ),
    false,
  );
  assert.equal(
    planChanged(
      Object.assign(Error("cached plan must not change result type"), {
        code: "XX000",
      }),
    ),
    false,
  );
  assert.equal(planChanged(undefined), false);
});

test("the folder tree and set prefetch statements are named and list their columns", () => {
  const statements = {
    TREE_SQL,
    PUBLICATION_SET_SQL,
    CONTENT_SQL,
    // DG-602: the folder seed and the session recheck of every edit.
    SEED_FOLDERS_SQL,
    SESSION_SUBJECT_SQL,
    ...Object.fromEntries(
      [false, true].flatMap((g) =>
        [false, true].map((o) => [`setSql(${g},${o})`, setSql(g, o)]),
      ),
    ),
  };
  for (const [label, sql] of Object.entries(statements)) {
    assert.match(String(statementName(sql)), /^atlas_[0-9a-f]{32}$/, label);
    // `x.*`, `SELECT *`, `, *` (never `count(*)`).
    assert.doesNotMatch(sql, /(?:\.|\bSELECT\s+|,\s*)\*/i, label);
  }
  // DG-602: the session columns migration 007 added are read through the
  // row's JSON, never by name, so the recheck parses on older schemas.
  assert.doesNotMatch(SESSION_SUBJECT_SQL, /\bse\.eligibility_/);
});

test("a named statement whose result changed drops its connection, is logged, and the read runs once more on a fresh one", async (t) => {
  const { store, trips, released, logs } = fakeStore(t, { stale: 1 });
  const probe = prepared("SELECT 1 AS one /* store-plans retry */");
  const name = statementName(probe);
  // The first read prepares the statement on connection 1; the shared read
  // keeps it, so the second read below meets it there.
  let calls = 0;
  const read = async (tx) => {
    calls++;
    await tx.query(probe);
    return (await tx.query(probe)).rows;
  };
  assert.deepEqual(await store.read(read), [{ one: 1 }]);
  assert.equal(calls, 2, "read once more");
  const sent = trips.filter(([, s]) => s?.name === name);
  assert.deepEqual(
    sent.map(([id]) => id),
    [1, 1, 2, 2],
    "the second attempt runs on a fresh connection",
  );
  assert.deepEqual(released, [
    [1, true],
    [2, false],
  ]);
  assert.deepEqual(logs, [
    {
      level: "warn",
      event: "store-plan-stale",
      statement: name,
      stalePlans: 1,
    },
  ]);
});

test("a read whose second attempt meets a changed result too reaches the caller", async (t) => {
  const { store, logs } = fakeStore(t, { stale: 2 });
  const probe = prepared("SELECT 1 AS one /* store-plans twice */");
  let calls = 0;
  await assert.rejects(
    store.read(async (tx) => {
      calls++;
      await tx.query(probe);
      return tx.query(probe);
    }),
    (e) => planChanged(e),
  );
  assert.equal(calls, 2, "read once more, never twice");
  assert.deepEqual(
    logs.map((l) => l.stalePlans),
    [1, 2],
  );
});

test("a write transaction that meets a changed result is not run again", async (t) => {
  const { store, logs } = fakeStore(t, { stale: 1 });
  const probe = prepared("SELECT 1 AS one /* store-plans write */");
  let calls = 0;
  await assert.rejects(
    store.transaction(async (tx) => {
      calls++;
      await tx.query(probe);
      return tx.query(probe);
    }),
    (e) => planChanged(e),
  );
  assert.equal(calls, 1);
  assert.equal(logs.length, 1);
});

// DG-602: the statement a transaction takes the policy lock with, as sent.
const lockOf = (trips) =>
  trips
    .map(([, sql]) => sql)
    .find((sql) => /FROM policy_state/.test(sql?.text ?? sql));
const FORCE_GENERIC =
  /set_config\('plan_cache_mode','force_generic_plan',true\)/;

test("a genericPlans transaction takes its named policy lock with plan_cache_mode forced generic for itself only", async (t) => {
  const { store, trips } = fakeStore(t);
  const probe = prepared("SELECT 1 AS one /* store-plans generic */");
  await store.transaction((tx) => tx.query(probe), { genericPlans: true });
  const lock = lockOf(trips);
  assert.match(lock.text, FORCE_GENERIC);
  assert.match(lock.text, /pg_advisory_xact_lock_shared\(.*FOR SHARE$/);
  assert.match(String(lock.name), /^atlas_[0-9a-f]{32}$/);
  assert.equal(
    trips[0][1],
    "BEGIN",
    "after BEGIN: it ends with the transaction",
  );
  const sent = trips.find(([, sql]) => sql?.text === probe)[1];
  assert.equal(sent.name, statementName(probe), "its statements stay named");
  // An exclusive policy transaction takes its own lock the same way.
  trips.length = 0;
  await store.transaction(async () => {}, {
    genericPlans: true,
    policyMutation: true,
  });
  assert.match(lockOf(trips).text, FORCE_GENERIC);
  assert.match(lockOf(trips).text, /FOR UPDATE$/);
});

test("without genericPlans, or with statements sent unnamed, no transaction changes plan_cache_mode", async (t) => {
  const { store, trips } = fakeStore(t);
  await store.transaction(async () => {});
  await store.read(async () => {});
  const unnamed = fakeStore(t, { named: false });
  await unnamed.store.transaction(async () => {}, { genericPlans: true });
  for (const [, sql] of [...trips, ...unnamed.trips])
    assert.doesNotMatch(String(sql?.text ?? sql), /plan_cache_mode/);
  await assert.rejects(
    store.transaction(async () => {}, { genericPlans: 1 }),
    (e) => e.code === "invalid-input",
  );
});

test("every table row write asks the store for generic plans", async () => {
  const asked = [];
  const stop = new Error("stop after the store options");
  const services = createTableRowServices({
    context: {
      settings: { tenantId: "00000000-0000-4000-8000-000000000001" },
      store: {
        async transaction(fn, options) {
          asked.push(options);
          throw stop;
        },
      },
    },
  });
  const documentId = "00000000-0000-4000-8000-000000000002";
  const rows = [{ rowId: "00000000-0000-4000-8000-000000000003", cells: {} }];
  for (const call of [
    () => services.add({ documentId, rows: [{ cells: {} }] }),
    () => services.change({ documentId, rows }),
    () => services.remove({ documentId, rows }),
  ])
    await assert.rejects(call(), (e) => e === stop);
  assert.deepEqual(asked, [
    { genericPlans: true },
    { genericPlans: true },
    { genericPlans: true },
  ]);
});
