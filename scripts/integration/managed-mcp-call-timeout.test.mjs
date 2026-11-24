// DG-343 (from DG-332): a hosted MCP read call past its deadline, on real
// PostgreSQL. The call is answered `timed-out`, the database work it
// abandoned stops (the statement already running ends by itself, and no
// further statement of the call reaches the database), and the request's
// in-flight slot is free for the next call. The fake-database version of this
// is in scripts/tests/managed-mcp-call-scope.test.mjs. The statement already
// running is not cancelled: it is bounded by the pool's statement_timeout
// (server/managed/postgres-options.mjs, default 5 s, at most 60 s).
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createRateLimiter } from "../../server/managed/mcp/rate-limit.mjs";
import { migrateManaged } from "../migrate-managed.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const BUDGET_MS = 250;
const SLEEP_SECONDS = 1;

// The call takes about a second (one sleeping statement); a bound of 30 s makes
// a hang a failure, and the connections are closed in after() hooks that never
// wait on one another.
test(
  "a read call past its deadline answers timed-out, stops its database work and frees its slot",
  { timeout: 30000 },
  async (t) => {
    // A cleanup step that does not end in about 5 s is abandoned, and its
    // timer never holds the process.
    const bounded = (work) =>
      new Promise((resolve) => {
        const timer = setTimeout(resolve, 5000);
        timer.unref();
        Promise.resolve(work)
          .catch(() => {})
          .finally(() => {
            clearTimeout(timer);
            resolve();
          });
      });
    const admin = new pg.Client({ connectionString });
    await admin.connect();
    const name = `atlas_mcp_timeout_${randomUUID().replaceAll("-", "")}`;
    let created = false,
      store,
      watch;
    // One hook, in this order (the hooks of a test run in the order they were
    // registered, so separate ones would end the admin connection first).
    t.after(async () => {
      if (watch) await bounded(watch.end());
      if (store) await bounded(store.close());
      if (created)
        await bounded(
          admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`),
        );
      await bounded(admin.end());
    });
    await admin.query(`CREATE DATABASE ${name}`);
    created = true;
    const url = new URL(connectionString);
    url.pathname = `/${name}`;
    await migrateManaged({ connectionString: url.href, ssl: false });
    store = createPostgresStore({
      connectionString: url.href,
      ssl: false,
    });
    watch = new pg.Client({ connectionString: url.href });
    await watch.connect();

    const marker = `call_${randomUUID().replaceAll("-", "")}`;
    const running = async () =>
      (
        await watch.query(
          "SELECT pid, state FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND query LIKE $1 AND state<>'idle'",
          [`%${marker}%`],
        )
      ).rows;

    // A read that never ends by itself: each round is one statement that
    // sleeps on the server. Only the abort of the call stops the rounds.
    let rounds = 0;
    // The statements of the call that reach PostgreSQL (a refused one does not).
    let sent = 0;
    const original = pg.Client.prototype.query;
    pg.Client.prototype.query = function (...args) {
      const text = args[0]?.text ?? args[0];
      if (typeof text === "string" && text.includes(marker)) sent += 1;
      return original.apply(this, args);
    };
    t.after(() => {
      pg.Client.prototype.query = original;
    });
    const base = createManagedTools({}).find(
      ({ name: tool }) => tool === "authoring_capabilities",
    );
    const protocol = createMcpProtocol({
      callBudgetMs: BUDGET_MS,
      tools: [
        {
          ...base,
          write: false,
          run: async () => {
            for (;;) {
              rounds += 1;
              await store.read((tx) =>
                tx.query(`SELECT pg_sleep(${SLEEP_SECONDS}) /* ${marker} */`),
              );
            }
          },
        },
      ],
    });

    // The request's slot, held and released as the route does (routes/mcp.mjs).
    const limiter = createRateLimiter({});
    const person = randomUUID();
    const slot = limiter.person(person);
    assert.equal(slot.allowed, true);
    assert.equal(limiter.personInFlight(person), 1);
    const kept = [];
    const started = Date.now();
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
        keep: (work) => kept.push(work),
      },
    );
    assert.equal(response.result.isError, true);
    assert.match(response.result.content[0].text, /timed-out/);
    // Answered at its deadline, not when the sleeping statement ended.
    assert.ok(
      Date.now() - started < SLEEP_SECONDS * 1000,
      "the answer waited for the statement",
    );
    assert.equal(kept.length, 1);
    assert.equal(sent, 1);
    // The slot stays taken until the abandoned work has ended.
    assert.equal(limiter.personInFlight(person), 1);
    Promise.allSettled(kept).then(slot.release);

    const freed = await Promise.race([
      Promise.allSettled(kept).then(() => "freed"),
      delay(SLEEP_SECONDS * 1000 + 3000).then(() => "held"),
    ]);
    assert.equal(freed, "freed");
    await delay(50);
    assert.equal(limiter.personInFlight(person), 0, "the slot is free");
    // No second statement was sent, and nothing of the call is left running
    // or idle in a transaction on the database.
    assert.equal(sent, 1, "no statement after the answer");
    assert.equal(rounds, 2, "the next round was refused, not sent");
    assert.deepEqual(await running(), []);
    // The next call of the same person is admitted.
    const next = limiter.person(person);
    assert.equal(next.allowed, true);
    next.release();
  },
);

test("the timeout test's database is dropped when it ends", async () => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  try {
    const left = await admin.query(
      "SELECT datname FROM pg_database WHERE datname LIKE 'atlas\\_mcp\\_timeout\\_%'",
    );
    assert.deepEqual(left.rows, []);
  } finally {
    await admin.end();
  }
});
