import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  createMemoryJobLedger,
  utcDay,
} from "../../server/managed/daily-jobs.mjs";
import {
  createScheduler,
  schedulerConfigFrom,
} from "../../server/managed/scheduler.mjs";
import {
  RUN_DUE_PATH,
  runDueRoute,
} from "../../server/managed/scheduler-trigger.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { schedulerConformance } from "./helpers/scheduler-conformance.mjs";
import { jobLedgerConformance } from "./helpers/job-ledger-conformance.mjs";

/**
 * DG-403 scheduler port (contract E2): the conformance suite against both
 * adapters, the settings, and the external trigger route.
 */
const TOKEN = "job-token-0123456789abcdefghijklmnopqrstuv";
const fakeTimers = () => {
  const pending = new Set();
  return {
    pending,
    setTimeout(fn, ms) {
      const timer = { fn, ms, unref() {} };
      pending.add(timer);
      return timer;
    },
    clearTimeout(timer) {
      pending.delete(timer);
    },
  };
};

for (const [adapter, config] of [
  ["in-process", undefined],
  ["in-process", { adapter: "in-process", token: "" }],
  ["external", { adapter: "external", token: TOKEN }],
])
  schedulerConformance({
    test,
    name: `${adapter}${config ? "" : " (no setting)"} over the process ledger`,
    makeLedger: () => createMemoryJobLedger(),
    make: ({ clock, logger, ledger }) =>
      createScheduler({ config, clock, logger, ledger, timers: fakeTimers() }),
  });

jobLedgerConformance({
  test,
  name: "process ledger",
  makeLedger: () => createMemoryJobLedger(),
});

test("utcDay names the UTC day of a clock value", () => {
  assert.equal(utcDay(Date.UTC(2026, 10, 29, 23, 59, 59, 999)), "2026-11-29");
  assert.equal(utcDay(Date.UTC(2026, 10, 30)), "2026-11-30");
  assert.throws(() => utcDay(Number.NaN), TypeError);
});

test("the process ledger keeps the later day and refuses a bad entry", async () => {
  const ledger = createMemoryJobLedger();
  await ledger.record("job", "2026-11-29");
  await ledger.record("job", "2026-11-28");
  assert.deepEqual(
    [...(await ledger.lastDays(["job", "other"]))],
    [["job", "2026-11-29"]],
  );
  await assert.rejects(ledger.record("Job", "2026-11-29"), TypeError);
  await assert.rejects(ledger.record("job", "29.11.2026"), TypeError);
});

test("in-process starts its timer; external starts nothing and arms no timer", async () => {
  for (const [config, runsAtStart, timersArmed] of [
    [undefined, 1, 1],
    [{ adapter: "external", token: TOKEN }, 0, 0],
  ]) {
    const timers = fakeTimers();
    const s = createScheduler({
      config,
      timers,
      clock: () => Date.UTC(2026, 10, 29, 1),
    });
    let runs = 0;
    s.register("count", async () => {
      runs++;
    });
    await s.start();
    assert.equal(runs, runsAtStart);
    assert.equal(timers.pending.size, timersArmed);
    await s.stop();
    assert.equal(timers.pending.size, 0);
  }
});

test("external without a mounted trigger warns at start that no daily job will run", async () => {
  // Owner 2026-11-29: the run-due route stays unmounted until its MCP
  // disposition is recorded.
  for (const [config, triggerMounted, expected] of [
    [
      { adapter: "external", token: TOKEN },
      undefined,
      [{ event: "scheduler-trigger-not-mounted" }],
    ],
    [{ adapter: "external", token: TOKEN }, true, []],
    [undefined, undefined, []],
    [{ adapter: "in-process", token: "" }, undefined, []],
    [
      { adapter: "external", token: "" },
      undefined,
      [{ event: "scheduler-unavailable", reason: "no-token" }],
    ],
  ]) {
    const logs = [];
    const s = createScheduler({
      config,
      triggerMounted,
      logger: (entry) => logs.push(entry),
      timers: fakeTimers(),
      clock: () => Date.UTC(2026, 10, 29, 1),
    });
    s.register("count", async () => {});
    await s.start();
    await s.stop();
    assert.deepEqual(
      logs.filter((entry) => entry.event !== "daily-job"),
      expected,
      JSON.stringify([config?.adapter ?? null, triggerMounted ?? null]),
    );
  }
});

test("scheduler settings: absent is in-process; a bad one is inert and logged by reason only", async () => {
  assert.deepEqual(schedulerConfigFrom(null), {
    status: "default",
    adapter: "in-process",
  });
  assert.deepEqual(schedulerConfigFrom({ adapter: "", token: "" }), {
    status: "configured",
    adapter: "in-process",
  });
  const external = schedulerConfigFrom({ adapter: "external", token: TOKEN });
  assert.deepEqual(external, { status: "configured", adapter: "external" });
  assert.ok(!JSON.stringify(external).includes(TOKEN));
  for (const [input, reason] of [
    [{ adapter: "cron", token: TOKEN }, "unknown-adapter"],
    [{ adapter: "external", token: "" }, "no-token"],
    [{ adapter: "external", token: "short" }, "invalid-token"],
    [{ adapter: "external", token: `${"x".repeat(40)} y` }, "invalid-token"],
  ]) {
    assert.equal(schedulerConfigFrom(input).reason, reason);
    const logs = [];
    const timers = fakeTimers();
    const s = createScheduler({
      config: input,
      timers,
      logger: (e) => logs.push(e),
    });
    let ran = false;
    s.register("job", async () => {
      ran = true;
    });
    await s.start();
    assert.equal(ran, false, `${reason}: nothing runs at start`);
    assert.equal(timers.pending.size, 0, `${reason}: no timer`);
    assert.equal(s.status, "invalid");
    assert.equal(s.acceptsToken(TOKEN), false);
    assert.deepEqual(logs, [{ event: "scheduler-unavailable", reason }]);
    await s.stop();
  }
});

test("acceptsToken matches only the configured external token", () => {
  const s = createScheduler({ config: { adapter: "external", token: TOKEN } });
  assert.equal(s.acceptsToken(TOKEN), true);
  for (const wrong of [`${TOKEN}x`, TOKEN.slice(1), "", null, undefined])
    assert.equal(s.acceptsToken(wrong), false, String(wrong));
  const inProcess = createScheduler({});
  assert.equal(inProcess.acceptsToken(TOKEN), false);
  assert.ok(!JSON.stringify(s).includes(TOKEN));
});

test("ATLAS_SCHEDULER settings reach services only when set", () => {
  assert.equal(
    Object.hasOwn(loadManagedConfig({}).services, "scheduler"),
    false,
  );
  assert.deepEqual(
    loadManagedConfig({
      ATLAS_SCHEDULER: "external",
      ATLAS_SCHEDULER_TOKEN: TOKEN,
    }).services.scheduler,
    { adapter: "external", token: TOKEN },
  );
  assert.deepEqual(
    loadManagedConfig({ ATLAS_SCHEDULER_TOKEN: TOKEN }).services.scheduler,
    { adapter: "", token: TOKEN },
  );
  // An unusable scheduler setting never stops the server.
  assert.doesNotThrow(() => loadManagedConfig({ ATLAS_SCHEDULER: "cron" }));
});

async function serve(t, dependencies) {
  const logs = [];
  const server = http.createServer((req, res) => {
    const requestId = initializeResponse(req, res);
    void runDueRoute({
      req,
      res,
      requestId,
      dependencies,
      logger: (e) => logs.push(e),
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}${RUN_DUE_PATH}`;
  const call = async ({ method = "POST", headers = {}, body } = {}) => {
    const response = await fetch(base, { method, headers, body });
    return {
      status: response.status,
      headers: response.headers,
      body: await response.json(),
    };
  };
  return { call, logs };
}

test("the run-due route refuses a missing or wrong token and any session cookie", async (t) => {
  let runs = 0;
  const scheduler = createScheduler({
    config: { adapter: "external", token: TOKEN },
    clock: () => Date.UTC(2026, 10, 29, 3),
  });
  scheduler.register("count", async () => {
    runs++;
  });
  await scheduler.start();
  const { call, logs } = await serve(t, { scheduler });
  const auth = { authorization: `Bearer ${TOKEN}` };
  for (const headers of [
    {},
    { authorization: "Bearer wrong-token-0123456789abcdefghijklmno" },
    { authorization: TOKEN },
    { authorization: `Basic ${TOKEN}` },
    { authorization: `Bearer  ${TOKEN}` },
    { authorization: `Bearer ${TOKEN.toUpperCase()}` },
  ]) {
    const refused = await call({ headers });
    assert.equal(refused.status, 401, JSON.stringify(headers));
    assert.equal(refused.body.code, "job-token-invalid");
    assert.equal(refused.headers.get("www-authenticate"), "Bearer");
  }
  for (const headers of [
    { cookie: "atlas_session=a-real-looking-session" },
    { ...auth, cookie: "atlas_session=a-real-looking-session" },
  ]) {
    const refused = await call({ headers });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.code, "cookie-refused");
  }
  const get = await call({ method: "GET", headers: auth });
  assert.equal(get.status, 405);
  assert.equal(get.headers.get("allow"), "POST");
  const withBody = await call({ headers: auth, body: "{}" });
  assert.equal(withBody.status, 400);
  assert.equal(withBody.body.code, "body-not-supported");
  assert.equal(runs, 0, "no refused request ran a job");
  const ok = await call({ headers: { authorization: `bearer ${TOKEN}` } });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { ran: ["count"], failed: [] });
  assert.equal(ok.headers.get("cache-control"), "no-store");
  const again = await call({ headers: auth });
  assert.deepEqual(again.body, { ran: [], failed: [] });
  assert.equal(runs, 1);
  assert.deepEqual(logs, [
    { event: "run-due", ran: 1, failed: 0 },
    { event: "run-due", ran: 0, failed: 0 },
  ]);
  assert.ok(!JSON.stringify(logs).includes(TOKEN));
  await scheduler.stop();
});

test("the run-due route: absent for in-process, 503 when unusable or the ledger is down", async (t) => {
  for (const scheduler of [undefined, createScheduler({})]) {
    const { call } = await serve(t, { scheduler });
    const absent = await call({
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(absent.status, 404);
  }
  const unusable = createScheduler({
    config: { adapter: "external", token: "" },
  });
  {
    const { call } = await serve(t, { scheduler: unusable });
    const refused = await call({
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(refused.status, 503);
    assert.equal(refused.body.code, "scheduler-unavailable");
    assert.equal(refused.headers.get("retry-after"), null);
  }
  const down = createScheduler({
    config: { adapter: "external", token: TOKEN },
    ledger: {
      lastDays: async () => {
        throw new Error("db down");
      },
      record: async () => {},
    },
  });
  down.register("job", async () => {});
  const { call, logs } = await serve(t, { scheduler: down });
  const busy = await call({ headers: { authorization: `Bearer ${TOKEN}` } });
  assert.equal(busy.status, 503);
  assert.equal(busy.body.code, "scheduler-unavailable");
  assert.equal(busy.headers.get("retry-after"), "60");
  assert.deepEqual(logs, []);
});
