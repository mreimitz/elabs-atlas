/**
 * DG-336: the access log line says what a request cost the database. Every
 * statement sent to PostgreSQL counts once, including BEGIN, the policy lock
 * and COMMIT/ROLLBACK; parallel requests never mix their counts; the line
 * carries numbers only. The real database reading is the statement-budget
 * suite in scripts/integration/.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { connect } from "node:net";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import {
  createPostgresStore,
  POLICY_CHANGE_ATTEMPTS,
  POLICY_LOCK_ATTEMPTS,
  SUPPORTED_SCHEMA_VERSION,
} from "../../server/managed/postgres.mjs";
import {
  measureStatement,
  requestCost,
  requestCostReader,
  withRequestCost,
} from "../../server/managed/request-cost.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const source = (path) =>
  readFileSync(
    new URL(`../../server/managed/${path}`, import.meta.url),
    "utf8",
  );

/** Makes `performance.now()` return a time only the test moves. */
function fixedClock(t) {
  const clock = { now: 1000 };
  t.mock.method(performance, "now", () => clock.now);
  return clock;
}

test("outside a scope a statement only runs and every reader reports zeros", async () => {
  const zero = { dbStatements: 0, dbMs: 0 };
  assert.deepEqual(requestCost(), zero);
  assert.deepEqual(requestCostReader()(), zero);
  assert.equal(await measureStatement(async () => "answer"), "answer");
  await assert.rejects(
    measureStatement(async () => {
      throw new Error("refused");
    }),
    /refused/,
  );
  assert.deepEqual(requestCost(), zero);
});

test("a scope starts at zero, sums the time first and rounds the sum", async (t) => {
  const clock = fixedClock(t);
  await withRequestCost(async () => {
    assert.deepEqual(requestCost(), { dbStatements: 0, dbMs: 0 });
    const statement = async () => {
      clock.now += 10.4;
      return "answer";
    };
    assert.equal(await measureStatement(statement), "answer");
    assert.deepEqual(requestCost(), { dbStatements: 1, dbMs: 10 });
    await measureStatement(statement);
    // 10.4 + 10.4 is 21 when rounded last; rounding each one would give 20.
    assert.deepEqual(requestCost(), { dbStatements: 2, dbMs: 21 });
  });
});

test("a failed statement still counts, with its time", async (t) => {
  const clock = fixedClock(t);
  await withRequestCost(async () => {
    await assert.rejects(
      measureStatement(async () => {
        clock.now += 5;
        throw new Error("refused");
      }),
      /refused/,
    );
    await assert.rejects(
      measureStatement(() => {
        clock.now += 2;
        throw new Error("thrown before any promise");
      }),
      /thrown before any promise/,
    );
    assert.deepEqual(requestCost(), { dbStatements: 2, dbMs: 7 });
  });
});

test("a statement starts synchronously, so parallel statements keep their order", async () => {
  await withRequestCost(async () => {
    const started = [];
    const first = measureStatement(async () => started.push("first"));
    const second = measureStatement(async () => started.push("second"));
    assert.deepEqual(started, ["first", "second"]);
    await Promise.all([first, second]);
    assert.equal(requestCost().dbStatements, 2);
  });
});

test("parallel statements in one scope sum their round trips", async (t) => {
  const clock = fixedClock(t);
  await withRequestCost(async () => {
    const gate = Promise.withResolvers();
    const both = Promise.all(
      [1, 2].map(() => measureStatement(() => gate.promise)),
    );
    clock.now += 40;
    gate.resolve();
    await both;
    // 80 ms of round trips in 40 ms of wall clock: dbMs can exceed durationMs.
    assert.deepEqual(requestCost(), { dbStatements: 2, dbMs: 80 });
  });
});

test("parallel scopes never mix their counts", async () => {
  const gates = [Promise.withResolvers(), Promise.withResolvers()];
  const scope = (mine, other, statements) =>
    withRequestCost(async () => {
      for (let n = 0; n < statements; n++) {
        await measureStatement(async () => {});
        // Hand over after every statement, so the two scopes interleave.
        other.resolve();
        await mine.promise;
      }
      return requestCost();
    });
  const [first, second] = await Promise.all([
    scope(gates[0], gates[1], 3),
    scope(gates[1], gates[0], 1),
  ]);
  assert.equal(first.dbStatements, 3);
  assert.equal(second.dbStatements, 1);
  assert.deepEqual(requestCost(), { dbStatements: 0, dbMs: 0 });
});

test("a bound reader reads its own scope from any later context", async () => {
  const reader = await withRequestCost(async () => {
    await measureStatement(async () => {});
    return requestCostReader();
  });
  assert.equal(reader().dbStatements, 1);
  await withRequestCost(async () => {
    await measureStatement(async () => {});
    await measureStatement(async () => {});
    assert.equal(reader().dbStatements, 1);
    assert.equal(requestCost().dbStatements, 2);
  });
});

test("the cost module imports only Node builtins", () => {
  const imports = [
    ...source("request-cost.mjs").matchAll(/from "([^"]+)"/g),
  ].map((match) => match[1]);
  assert.ok(imports.length > 0);
  for (const name of imports) assert.match(name, /^node:/);
});

test("postgres.mjs sends every statement through its one counting helper", () => {
  const text = source("postgres.mjs");
  const count = (pattern) => (text.match(pattern) ?? []).length;
  assert.equal(count(/\bclient\.query\(/g), 1, "one client.query call");
  assert.match(
    text,
    /measureStatement\(\(\) => client\.query\(\.\.\.statement\)\)/,
  );
  assert.equal(count(/\bpool\.query\(/g), 1, "one pool.query call");
  assert.match(text, /measureStatement\(\(\) => pool\.query\(sql\)\)/);
});

/**
 * A real store on a fake pg. Every statement waits a fixed 7 ms on the test's
 * clock, is logged, and fails when `fail` says so.
 */
function fakeDatabase(t, { fail = () => null, clock } = {}) {
  const statements = [];
  const released = [];
  const answer = (text, values) => {
    statements.push(text);
    if (clock) clock.now += 7;
    const failure = fail(text, statements);
    if (failure) throw failure;
    if (/^SELECT epoch FROM policy_state/.test(text))
      return { rows: [{ epoch: "1" }], rowCount: 1 };
    if (/UPDATE event_clock/.test(text))
      return {
        rows: values[1].map((_, i) => ({ sequence: String(i + 1) })),
        rowCount: values[1].length,
      };
    if (/^UPDATE t\b/.test(text))
      return { command: "UPDATE", rows: [], rowCount: 1 };
    if (/has_table_privilege/.test(text))
      return { rows: [{ granted: true }], rowCount: 1 };
    if (/AS missing/.test(text))
      return { rows: [{ missing: false }], rowCount: 1 };
    if (/FROM schema_migrations/.test(text))
      return {
        rows: [
          {
            known: SUPPORTED_SCHEMA_VERSION,
            newest: SUPPORTED_SCHEMA_VERSION,
            unsafe: 0,
            epoch: "1",
            sequence: "1",
          },
        ],
        rowCount: 1,
      };
    return { rows: [], rowCount: 0 };
  };
  t.mock.method(pg.Pool.prototype, "connect", async () => ({
    on() {},
    off() {},
    release: (discard) => released.push(Boolean(discard)),
    async query(sql, values) {
      return typeof sql === "string"
        ? answer(sql, values)
        : answer(sql.text, sql.values);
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

/** Names a logged statement, so a test proves which ones were counted. */
const label = (text) =>
  /set_config/.test(text)
    ? "bounds"
    : /^SELECT epoch FROM policy_state/.test(text)
      ? `policy-lock ${/FOR (\w+)/.exec(text)[1]}`
      : /^UPDATE policy_state/.test(text)
        ? "epoch"
        : /^WITH c AS \(UPDATE event_clock\b.*\bINSERT INTO event_outbox\b/.test(
              text,
            )
          ? "outbox"
          : /^SET CONSTRAINTS/.test(text)
            ? "constraints"
            : /^[A-Z]+( t)?/.exec(text)[0];

test("a commit counts BEGIN, bounds, lock, callback, epoch, outbox and COMMIT", async (t) => {
  const clock = fixedClock(t);
  const { store, statements } = fakeDatabase(t, { clock });
  await withRequestCost(async () => {
    const value = await store.transaction(
      async (tx) => {
        await tx.query("UPDATE t SET a=1");
        await tx.checkDeferredConstraints();
        tx.enqueue({ type: "changed", requestId: "r" });
        tx.enqueue({ type: "changed", requestId: "r" });
        return "saved";
      },
      { policyMutation: true, bounds: { lockMs: 100, statementMs: 100 } },
    );
    assert.equal(value, "saved");
    assert.deepEqual(statements.map(label), [
      "BEGIN",
      "bounds",
      "policy-lock UPDATE",
      "UPDATE t",
      "constraints",
      "epoch",
      "outbox",
      "COMMIT",
    ]);
    assert.deepEqual(requestCost(), {
      dbStatements: statements.length,
      dbMs: statements.length * 7,
    });
  });
});

test("a read counts BEGIN, the shared lock, its query and the ROLLBACK", async (t) => {
  const clock = fixedClock(t);
  const { store, statements } = fakeDatabase(t, { clock });
  await withRequestCost(async () => {
    await store.read((tx) => tx.query("SELECT 1"));
    assert.deepEqual(statements.map(label), [
      "BEGIN",
      "policy-lock SHARE",
      "SELECT",
      "ROLLBACK",
    ]);
    assert.deepEqual(requestCost(), { dbStatements: 4, dbMs: 28 });
  });
});

test("a failed callback statement counts, and so does the ROLLBACK after it", async (t) => {
  const clock = fixedClock(t);
  const { store, statements, released } = fakeDatabase(t, {
    clock,
    fail: (text) =>
      /^SELECT 1/.test(text)
        ? Object.assign(new Error("refused"), { code: "57014" })
        : null,
  });
  await withRequestCost(async () => {
    await assert.rejects(
      store.transaction((tx) => tx.query("SELECT 1")),
      { name: "StoreError" },
    );
    assert.deepEqual(statements.map(label), [
      "BEGIN",
      "policy-lock SHARE",
      "SELECT",
      "ROLLBACK",
    ]);
    assert.deepEqual(requestCost(), { dbStatements: 4, dbMs: 28 });
    assert.deepEqual(released, [false]);
  });
});

test("a ROLLBACK that fails still counts", async (t) => {
  const { store, statements, released } = fakeDatabase(t, {
    fail: (text) => (text === "ROLLBACK" ? new Error("connection lost") : null),
  });
  await withRequestCost(async () => {
    await assert.rejects(
      store.transaction(() => {
        throw new Error("refused");
      }),
    );
    assert.deepEqual(statements.map(label), [
      "BEGIN",
      "policy-lock SHARE",
      "ROLLBACK",
    ]);
    assert.equal(requestCost().dbStatements, 3);
    assert.deepEqual(released, [true]);
  });
});

test("every retried policy-lock attempt counts", async (t) => {
  const { store, statements } = fakeDatabase(t, {
    fail: (text) =>
      /^SELECT epoch FROM policy_state/.test(text)
        ? Object.assign(new Error("lock timeout"), { code: "55P03" })
        : null,
  });
  await withRequestCost(async () => {
    await assert.rejects(
      store.transaction(async () => "never", { policyMutation: true }),
      { code: "transaction-retry-required" },
    );
    // DG-582: a policy change asks POLICY_CHANGE_ATTEMPTS (10) times.
    const attempt = ["BEGIN", "policy-lock UPDATE", "ROLLBACK"];
    assert.equal(POLICY_CHANGE_ATTEMPTS, 10);
    assert.deepEqual(
      statements.map(label),
      Array.from({ length: 10 }, () => attempt).flat(),
    );
    assert.equal(requestCost().dbStatements, 30);
  });
});

test("an ordinary transaction still asks POLICY_LOCK_ATTEMPTS (3) times", async (t) => {
  const { store, statements } = fakeDatabase(t, {
    fail: (text) =>
      /^SELECT epoch FROM policy_state/.test(text)
        ? Object.assign(new Error("lock timeout"), { code: "55P03" })
        : null,
  });
  await withRequestCost(async () => {
    await assert.rejects(
      store.transaction(async () => "never"),
      { code: "transaction-retry-required" },
    );
    const attempt = ["BEGIN", "policy-lock SHARE", "ROLLBACK"];
    assert.equal(POLICY_LOCK_ATTEMPTS, 3);
    assert.deepEqual(
      statements.map(label),
      Array.from({ length: 3 }, () => attempt).flat(),
    );
    assert.equal(requestCost().dbStatements, 9);
  });
});

test("DG-582: the policy lock queues in the same statement, shared for a transaction and alone for a change", async (t) => {
  const { store, statements } = fakeDatabase(t);
  await store.transaction(async () => {});
  await store.transaction(async () => {}, { policyMutation: true });
  const locks = statements.filter((text) =>
    /^SELECT epoch FROM policy_state/.test(text),
  );
  assert.equal(locks.length, 2);
  assert.match(
    locks[0],
    /pg_advisory_xact_lock_shared\(hashtextextended\('atlas\.policy-queue',0\)\).*FOR SHARE$/,
  );
  assert.match(
    locks[1],
    /pg_advisory_xact_lock\(hashtextextended\('atlas\.policy-queue',0\)\).*FOR UPDATE$/,
  );
});

test("waiting for a connection that never comes counts nothing", async (t) => {
  const { store } = fakeDatabase(t);
  t.mock.method(pg.Pool.prototype, "connect", async () => {
    throw new Error("no connection");
  });
  await withRequestCost(async () => {
    await assert.rejects(store.read(async () => "never"));
    assert.deepEqual(requestCost(), { dbStatements: 0, dbMs: 0 });
  });
});

test("after-commit work the request waits for counts in the same scope", async (t) => {
  const { store, statements } = fakeDatabase(t);
  await withRequestCost(async () => {
    await store.transaction(async (tx) => {
      tx.afterCommit(() => store.read(async () => {}));
    });
    assert.deepEqual(statements.map(label), [
      "BEGIN",
      "policy-lock SHARE",
      "COMMIT",
      "BEGIN",
      "policy-lock SHARE",
      "ROLLBACK",
    ]);
    assert.equal(requestCost().dbStatements, 6);
  });
});

test("the readiness probe counts each of its statements", async (t) => {
  const clock = fixedClock(t);
  const { store, statements } = fakeDatabase(t, { clock });
  await withRequestCost(async () => {
    assert.equal(await store.ready(), true);
    // DG-400 S2: the directory block's column probe and grant check.
    assert.equal(statements.length, 14);
    assert.deepEqual(requestCost(), { dbStatements: 14, dbMs: 98 });
  });
});

test("a readiness probe that fails counts what it sent", async (t) => {
  const { store, statements } = fakeDatabase(t, {
    fail: (_text, sent) => (sent.length === 3 ? new Error("refused") : null),
  });
  await withRequestCost(async () => {
    assert.equal(await store.ready(), false);
    assert.equal(statements.length, 3);
    assert.equal(requestCost().dbStatements, 3);
  });
});

test("a store outside any scope behaves the same and counts nothing", async (t) => {
  const { store, statements } = fakeDatabase(t);
  assert.equal(await store.read(async () => "value"), "value");
  assert.equal(statements.length, 3);
  assert.deepEqual(requestCost(), { dbStatements: 0, dbMs: 0 });
});

async function running(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-request-cost-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const logs = [];
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger: (entry) => logs.push(entry),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return { port: server.address().port, logs };
}

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, agent: false, headers },
      (res) => {
        res.resume();
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            requestId: res.headers["x-request-id"],
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

/** The log line follows the answer: waits for `count` request-complete lines. */
async function completed(logs, count) {
  const entries = () =>
    logs.filter((entry) => entry.event === "request-complete");
  for (let turn = 0; turn < 500 && entries().length < count; turn++)
    await delay(2);
  assert.equal(entries().length, count, JSON.stringify(logs));
  return entries();
}

/** Readiness dependencies whose store probe is `health`. */
const withStore = (health) => ({
  identity: { health: async () => true },
  policy: { health: async () => true },
  store: { health },
});

const LOG_FIELDS = [
  "dbMs",
  "dbStatements",
  "durationMs",
  "event",
  "method",
  "requestId",
  "route",
  "status",
];

test("the log line carries the statements and time of its request", async (t) => {
  const { port, logs } = await running(
    t,
    withStore(async () => {
      for (let n = 0; n < 3; n++) await measureStatement(() => delay(15));
      return true;
    }),
  );
  const { status, requestId } = await call(port, "/health/ready");
  assert.equal(status, 200);
  const [entry] = await completed(logs, 1);
  assert.deepEqual(Object.keys(entry).sort(), LOG_FIELDS);
  assert.equal(entry.requestId, requestId);
  assert.equal(entry.route, "health-ready");
  assert.equal(entry.dbStatements, 3);
  assert.ok(Number.isInteger(entry.dbMs), String(entry.dbMs));
  assert.ok(entry.dbMs >= 40, String(entry.dbMs));
  assert.ok(entry.dbMs <= entry.durationMs + 1, JSON.stringify(entry));
});

test("a request that sends no statement logs zero and zero", async (t) => {
  const { port, logs } = await running(t, {});
  assert.equal((await call(port, "/health/live")).status, 200);
  assert.equal((await call(port, "/api/version")).status, 200);
  // HEAD: a static GET that the client closes after the last byte can end with
  // `close` and no `finish`, so no line is written (a known gap of the logger).
  assert.equal(
    (await call(port, "/index.html", { method: "HEAD" })).status,
    200,
  );
  const entries = await completed(logs, 3);
  for (const entry of entries) {
    assert.deepEqual(Object.keys(entry).sort(), LOG_FIELDS);
    assert.equal(entry.dbStatements, 0, entry.route);
    assert.equal(entry.dbMs, 0, entry.route);
  }
});

test("a failed statement counts on the log line of a failed request", async (t) => {
  const { port, logs } = await running(
    t,
    withStore(async () => {
      await measureStatement(async () => "fine");
      await measureStatement(async () => {
        throw new Error("refused");
      });
      return true;
    }),
  );
  assert.equal((await call(port, "/health/ready")).status, 503);
  const [entry] = await completed(logs, 1);
  assert.equal(entry.status, 503);
  assert.equal(entry.dbStatements, 2);
});

test("requests running at the same time log only their own statements", async (t) => {
  // Every request's probe waits until all three are inside, then the k-th to
  // arrive sends k statements, each yielding to the others.
  const all = Promise.withResolvers();
  let arrived = 0;
  const { port, logs } = await running(
    t,
    withStore(async () => {
      const statements = ++arrived;
      if (arrived === 3) all.resolve();
      await all.promise;
      for (let n = 0; n < statements; n++)
        await measureStatement(() => delay(1));
      return true;
    }),
  );
  const answers = await Promise.all(
    [1, 2, 3].map(() => call(port, "/health/ready")),
  );
  assert.deepEqual(
    answers.map((answer) => answer.status),
    [200, 200, 200],
  );
  const entries = await completed(logs, 3);
  assert.deepEqual(
    entries.map((entry) => entry.dbStatements).sort(),
    [1, 2, 3],
  );
});

test("two requests pipelined on one connection log their own statements", async (t) => {
  // The second answer waits behind the first and finishes in its context, so
  // the line must read the scope of its own request.
  let arrived = 0;
  const { port, logs } = await running(
    t,
    withStore(async () => {
      if (++arrived === 1) {
        await delay(20);
        for (let n = 0; n < 3; n++) await measureStatement(async () => {});
      } else await measureStatement(async () => {});
      return true;
    }),
  );
  const socket = connect(port, "127.0.0.1");
  t.after(() => socket.destroy());
  socket.on("error", () => {});
  socket.resume();
  const ask = "GET /health/ready HTTP/1.1\r\nHost: atlas.example.test\r\n\r\n";
  socket.write(ask + ask);
  const entries = await completed(logs, 2);
  assert.deepEqual(
    entries.map((entry) => entry.dbStatements),
    [3, 1],
  );
});

test("a real store through the server: the line equals the database's statement log", async (t) => {
  const { store, statements } = fakeDatabase(t);
  const { port, logs } = await running(
    t,
    withStore(() => store.ready()),
  );
  assert.equal((await call(port, "/health/ready")).status, 200);
  const [entry] = await completed(logs, 1);
  assert.equal(statements.length, 14);
  assert.equal(entry.dbStatements, statements.length);
  const line = JSON.stringify(entry);
  // Numbers only: no SQL, no table, no value reaches the log.
  for (const leak of ["SELECT", "schema_migrations", "api_keys", "postgres:"])
    assert.ok(!line.includes(leak), `${leak} leaked: ${line}`);
});

test("a write that fails on the policy lock logs every attempt", async (t) => {
  const { store, statements } = fakeDatabase(t, {
    fail: (text) =>
      /^SELECT epoch FROM policy_state/.test(text)
        ? Object.assign(new Error("lock timeout"), { code: "55P03" })
        : null,
  });
  const { port, logs } = await running(t, {
    identity: {
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      assertUnsafe: async () => true,
      authenticate: async () => ({
        id: "00000000-0000-4000-8000-000000000001",
        sessionId: "00000000-0000-4000-8000-000000000002",
        sessionVersion: "1",
        identityVersion: "1",
        expiresAt: Date.now() + 3600000,
      }),
    },
    writes: {
      createFolder: () =>
        store.transaction(async () => ({ value: {} }), {
          policyMutation: true,
        }),
    },
  });
  const body = JSON.stringify({ parentId: null, name: "Root" });
  const answer = await call(port, "/api/v1/folders", {
    method: "POST",
    body,
    headers: {
      Cookie: `__Host-atlas_session=${"S".repeat(43)}`,
      Origin: "https://atlas.example.test",
      "X-CSRF-Token": "C".repeat(43),
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
    },
  });
  assert.equal(answer.status, 503);
  const [entry] = await completed(logs, 1);
  assert.equal(entry.route, "folders-create");
  // DG-582: 10 attempts of BEGIN, the policy lock and ROLLBACK.
  assert.equal(statements.length, 30);
  assert.equal(entry.dbStatements, 30);
});
