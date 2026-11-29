import assert from "node:assert/strict";

/**
 * DG-403 (contract E2, criteria 2 and 3): the one conformance suite of the
 * scheduler port, run against every adapter. `make({ clock, logger, ledger })`
 * returns a scheduler of the adapter under test; `makeLedger()` returns a
 * job ledger (a fresh one per case; the "two processes" case shares it
 * between two schedulers, as two server processes share one database).
 * `makeSecondLedger(ledger)`, optional, returns a second ledger over the
 * same record as `ledger` (another store on the same database), which the
 * second process of that case then uses.
 *
 * Jobs here are repeat-safe, as the contract requires: they write a value
 * per day into a shared state, so running one twice leaves the same state.
 */
const DAY = 86400000;
const noon = Date.UTC(2026, 10, 29, 12);

export function schedulerConformance({
  test,
  name,
  make,
  makeLedger,
  makeSecondLedger,
}) {
  const setup = async (now = noon) => {
    let clock = now;
    const logs = [];
    const ledger = await makeLedger();
    return {
      ledger,
      logs,
      at: (value) => {
        clock = value;
      },
      scheduler: (shared = ledger) =>
        make({
          clock: () => clock,
          logger: (e) => logs.push(e),
          ledger: shared,
        }),
    };
  };
  /** A repeat-safe job: sets `state[name:day] = day`, counting its runs. */
  const job = (state, label, runs = { count: 0 }) =>
    Object.assign(
      async ({ now }) => {
        runs.count++;
        const day = new Date(now).toISOString().slice(0, 10);
        state.set(`${label}:${day}`, day);
      },
      { runs },
    );

  test(`${name}: runDue twice on one day runs each job once`, async () => {
    const h = await setup();
    const s = h.scheduler();
    const state = new Map();
    const a = job(state, "a"),
      b = job(state, "b");
    s.register("job-a", a);
    s.register("job-b", b);
    await s.start();
    // An in-process start ran each job once already (its catch-up).
    const before = a.runs.count;
    const first = await s.runDue({ now: noon });
    const second = await s.runDue({ now: noon + 3600000 });
    assert.deepEqual(second, { ran: [], failed: [] }, "nothing due");
    assert.equal(a.runs.count, Math.max(before, 1));
    assert.equal(b.runs.count, Math.max(before, 1));
    assert.deepEqual(first.failed, []);
    assert.deepEqual(
      first.ran,
      before ? [] : ["job-a", "job-b"],
      "runDue runs what start did not",
    );
    const days = await h.ledger.lastDays(["job-a", "job-b", "job-c"]);
    assert.deepEqual(
      [...days],
      [
        ["job-a", "2026-11-29"],
        ["job-b", "2026-11-29"],
      ],
    );
    // The next UTC day, both are due again.
    const next = await s.runDue({ now: noon + DAY });
    assert.deepEqual(next, { ran: ["job-a", "job-b"], failed: [] });
    assert.equal(state.get("a:2026-11-30"), "2026-11-30");
    await s.stop();
  });

  test(`${name}: a failing job is reported, the others run, and it stays due`, async () => {
    const h = await setup();
    const s = h.scheduler();
    let attempts = 0;
    s.register("broken", async () => {
      attempts++;
      throw Object.assign(new Error("secret detail"), { code: "unavailable" });
    });
    const state = new Map();
    s.register("fine", job(state, "fine"));
    await s.start();
    const startAttempts = attempts;
    const first = await s.runDue({ now: noon });
    assert.deepEqual(first, {
      ran: startAttempts ? [] : ["fine"],
      failed: ["broken"],
    });
    const again = await s.runDue({ now: noon });
    assert.deepEqual(again, { ran: [], failed: ["broken"] });
    assert.equal(attempts, startAttempts + 2);
    assert.ok(!JSON.stringify(h.logs).includes("secret detail"));
    assert.ok(
      h.logs.some(
        (e) =>
          e.event === "daily-job-failed" &&
          e.job === "broken" &&
          e.code === "unavailable",
      ),
    );
    assert.deepEqual([...(await h.ledger.lastDays(["broken"]))], []);
    await s.stop();
  });

  test(`${name}: two processes calling runDue at once leave the state of one`, async () => {
    const single = await setup();
    const one = single.scheduler();
    const alone = new Map();
    one.register("rollup", job(alone, "rollup"));
    one.register("prune", job(alone, "prune"));
    await one.runDue({ now: noon });
    const pair = await setup();
    const both = new Map();
    const first = pair.scheduler();
    // A second process: its own ledger over the same record (on PostgreSQL
    // a second pool) when the harness gives one, else the shared ledger.
    const second = pair.scheduler(
      makeSecondLedger ? await makeSecondLedger(pair.ledger) : pair.ledger,
    );
    for (const s of [first, second]) {
      s.register("rollup", job(both, "rollup"));
      s.register("prune", job(both, "prune"));
    }
    const results = await Promise.all([
      first.runDue({ now: noon }),
      second.runDue({ now: noon }),
    ]);
    for (const result of results) assert.deepEqual(result.failed, []);
    assert.deepEqual([...both].sort(), [...alone].sort());
    assert.deepEqual(
      [...(await pair.ledger.lastDays(["rollup", "prune"]))].sort(),
      [...(await single.ledger.lastDays(["rollup", "prune"]))].sort(),
    );
    // Afterwards neither process finds anything due that day.
    assert.deepEqual(await first.runDue({ now: noon }), {
      ran: [],
      failed: [],
    });
    assert.deepEqual(await second.runDue({ now: noon }), {
      ran: [],
      failed: [],
    });
    // The next day, what one process ran is not due in the other.
    assert.deepEqual(await first.runDue({ now: noon + DAY }), {
      ran: ["rollup", "prune"],
      failed: [],
    });
    assert.deepEqual(await second.runDue({ now: noon + DAY + 60000 }), {
      ran: [],
      failed: [],
    });
  });

  test(`${name}: runs never overlap; stop waits and is final`, async () => {
    const h = await setup();
    const s = h.scheduler();
    let release,
      begun,
      active = 0,
      most = 0;
    // The body starts only after the ledger read, which over a database
    // takes several turns: wait for it, never for a fixed number of ticks.
    const started = new Promise((resolve) => {
      begun = resolve;
    });
    s.register("slow", async () => {
      active++;
      most = Math.max(most, active);
      await new Promise((resolve) => {
        release = resolve;
        begun();
      });
      active--;
    });
    const a = s.runDue({ now: noon });
    const b = s.runDue({ now: noon + DAY });
    await started;
    const stopped = s.stop();
    let done = false;
    void stopped.then(() => {
      done = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(done, false, "stop waits for the run in progress");
    release();
    assert.deepEqual(await a, { ran: ["slow"], failed: [] });
    assert.deepEqual(await b, { ran: [], failed: [] }, "stopped: nothing ran");
    await stopped;
    assert.equal(most, 1);
    assert.deepEqual(await s.runDue({ now: noon + 2 * DAY }), {
      ran: [],
      failed: [],
    });
  });

  test(`${name}: a ledger that cannot be read runs nothing`, async () => {
    const h = await setup();
    let ran = false;
    const s = h.scheduler({
      lastDays: async () => {
        throw Object.assign(new Error("db down"), { code: "unavailable" });
      },
      record: async () => {},
    });
    s.register("never", async () => {
      ran = true;
    });
    await assert.rejects(s.runDue({ now: noon }), {
      code: "scheduler-unavailable",
    });
    assert.equal(ran, false);
    await assert.rejects(s.runDue({ now: Number.NaN }), TypeError);
    await s.stop();
  });

  test(`${name}: jobs register only before start, once, with a plain name`, async () => {
    const h = await setup();
    const s = h.scheduler();
    const noop = async () => {};
    for (const bad of ["", "Stats", "1st", "a b", "x".repeat(65), null])
      assert.throws(() => s.register(bad, noop), /registration/, String(bad));
    s.register("ok", noop);
    assert.throws(() => s.register("ok", noop), /registration/);
    await s.start();
    assert.throws(() => s.register("late", noop), /registration/);
    assert.deepEqual(s.names(), ["ok"]);
    await s.stop();
  });
}
