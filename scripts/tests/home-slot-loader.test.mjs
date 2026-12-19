/**
 * DG-489 step 3: the slot state machine. Each Home slot loads on its own through the Settings
 * loader (`createTimedLoader`): skeleton while it waits, ready with the answer, failed with the
 * slot's words and a "Try again" that issues a new request. One slot failing or hanging never
 * holds another back; "seen" is sent after five seconds on screen and not when cancelled.
 * Driven with a fake clock.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/home-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map();
  return {
    setTimeout(run, ms) {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    async advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, t]) => t.at <= until)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].run();
        await flush();
      }
      now = until;
      await flush();
    },
    pending: () => timers.size,
  };
}
async function flush() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}
const view = (slot) => ui.slotView(slot.store.get());

const RECENT = { items: [], nextCursor: null };
const NEEDS = { items: [], total: 0 };
const SINCE = { items: [], since: "2026-11-23T10:00:00.000Z", total: 0 };

function client(overrides = {}) {
  const calls = [];
  return {
    calls,
    listRecent: async (o) => (calls.push(["recent", o]), RECENT),
    listNeeds: async () => (calls.push(["needs"]), NEEDS),
    listSince: async (o) => (calls.push(["since", o]), SINCE),
    ...overrides,
  };
}

test("a slot shows its skeleton until its read answers, then the answer", async () => {
  const clock = fakeClock();
  const slots = ui.createHomeSlots(client(), { clock });
  assert.deepEqual(view(slots.needs), { phase: "skeleton" });
  const loading = slots.needs.load();
  assert.deepEqual(view(slots.needs), { phase: "skeleton" });
  await loading;
  assert.deepEqual(view(slots.needs), {
    phase: "ready",
    value: NEEDS,
    refreshing: false,
  });
});

test("loadAll starts the three reads at once with their limits", async () => {
  const c = client();
  const slots = ui.createHomeSlots(c, {
    clock: fakeClock(),
    recentLimit: 12,
    sinceLimit: 4,
  });
  await slots.loadAll();
  assert.deepEqual(
    c.calls.map(([name, o]) => [name, o?.limit]),
    [
      ["recent", 12],
      ["needs", undefined],
      ["since", 4],
    ],
  );
  for (const key of ["continue", "needs", "since"])
    assert.equal(view(slots[key]).phase, "ready", key);
});

test("a failed slot says what could not load and Try again asks again; the others stay ready", async () => {
  const clock = fakeClock();
  let fail = true;
  let asked = 0;
  const c = client({
    listNeeds: async () => {
      asked += 1;
      if (fail) throw new Error("boom");
      return NEEDS;
    },
  });
  const slots = ui.createHomeSlots(c, { clock });
  await slots.loadAll();
  const failed = view(slots.needs);
  assert.equal(failed.phase, "failed");
  assert.equal(failed.timedOut, false);
  assert.equal(ui.slotFailureText("needs"), "Could not load Needs you.");
  // Earlier's filtered reads and New in Public say the same, never the request's error text.
  assert.equal(ui.slotFailureText("earlier"), "Could not load Earlier.");
  assert.equal(
    ui.slotFailureText("newInPublic"),
    "Could not load New in Public.",
  );
  // DG-491: the new user's slots say what could not load, in words.
  assert.equal(ui.slotFailureText("examples"), "Could not load the examples.");
  assert.equal(ui.slotFailureText("setup"), "Could not load Get set up.");
  assert.equal(ui.slotFailureText("shared"), "Could not load Shared with you.");
  assert.equal(
    ui.slotFailureText("projects"),
    "Could not load Active projects.",
  );
  assert.equal(ui.SLOT_LABELS.retry, "Try again");
  assert.equal(view(slots.continue).phase, "ready");
  assert.equal(view(slots.since).phase, "ready");
  fail = false;
  await slots.needs.retry();
  // Try again is a new request, not the first answer replayed.
  assert.equal(asked, 2);
  assert.equal(view(slots.needs).phase, "ready");
});

test("a slot that never answers fails on the deadline while the others have answered", async () => {
  const clock = fakeClock();
  const c = client({ listSince: () => new Promise(() => {}) });
  const slots = ui.createHomeSlots(c, { clock });
  const all = slots.loadAll();
  await flush();
  assert.equal(view(slots.continue).phase, "ready");
  assert.equal(view(slots.needs).phase, "ready");
  assert.equal(view(slots.since).phase, "skeleton");
  // The Settings deadline is 8 seconds: still waiting a millisecond before it, failed on it.
  await clock.advance(7999);
  assert.equal(view(slots.since).phase, "skeleton");
  await clock.advance(1);
  const since = view(slots.since);
  assert.equal(since.phase, "failed");
  assert.equal(since.timedOut, true);
  await all;
});

test("a reload keeps the old answer on screen as refreshing", async () => {
  const clock = fakeClock();
  const slots = ui.createHomeSlots(client(), { clock });
  await slots.needs.load();
  let release;
  const c2 = ui.createHomeSlots(
    client({ listNeeds: () => new Promise((r) => (release = r)) }),
    { clock },
  );
  c2.needs.store.set({ status: "ready", value: NEEDS });
  const again = c2.needs.load();
  assert.deepEqual(view(c2.needs), {
    phase: "ready",
    value: NEEDS,
    refreshing: true,
  });
  release(NEEDS);
  await again;
  assert.equal(view(c2.needs).refreshing, false);
});

test("the seen mark is sent after five seconds, not before, and not when cancelled", async () => {
  const clock = fakeClock();
  let sent = 0;
  const mark = async () => {
    sent += 1;
  };
  ui.scheduleSeen(mark, { clock });
  await clock.advance(4999);
  assert.equal(sent, 0);
  await clock.advance(1);
  assert.equal(sent, 1);

  const cancel = ui.scheduleSeen(mark, { clock });
  await clock.advance(2000);
  cancel();
  await clock.advance(10_000);
  assert.equal(sent, 1);
  assert.equal(clock.pending(), 0);
  assert.equal(ui.SEEN_AFTER_MS, 5000);
});

test("a refused seen mark is swallowed", async () => {
  const clock = fakeClock();
  ui.scheduleSeen(
    async () => {
      throw new Error("503");
    },
    { clock },
  );
  await clock.advance(5000);
});
