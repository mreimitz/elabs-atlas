/**
 * DG-338 (C1 carry-over): the hosted design-state and catalog-revision pollers run on the page's
 * one shared 30 s cadence (`sharedPollCadence`), not on timers of their own: subscribing
 * registers one task each, the task reads its route, and the last unsubscribe releases it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));

// The browser globals the pollers look for: a visible page, a window and the network.
const listeners = [];
globalThis.document ??= {
  visibilityState: "visible",
  addEventListener: () => {},
  removeEventListener: () => {},
};
globalThis.window ??= {
  addEventListener: (type) => listeners.push(type),
  removeEventListener: () => {},
};
const asked = [];
globalThis.fetch = async (url) => {
  asked.push(String(url));
  return new Response(JSON.stringify({ error: "no", code: "x" }), {
    status: 503,
    headers: { "Content-Type": "application/json" },
  });
};

const { sharedPollCadence, setCatalogHosted, catalogService, designOverrides } =
  (
    await runnerImport(`${root}/scripts/tests/helpers/poll-cadence-entry.ts`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

/**
 * Records what registers on the shared cadence. `restore` (run in `t.after`) also releases any
 * registration a failed assertion left behind, so its timer cannot hold the test process open.
 */
function registrations() {
  const tasks = [];
  const wakes = [];
  const released = [];
  const live = new Set();
  const register = sharedPollCadence.register;
  sharedPollCadence.register = (task, options) => {
    tasks.push(task);
    wakes.push((options?.wake ?? []).map((w) => w.type));
    const release = register.call(sharedPollCadence, task, options);
    const releaseOnce = () => {
      if (!live.delete(releaseOnce)) return;
      released.push(task);
      release();
    };
    live.add(releaseOnce);
    return releaseOnce;
  };
  return {
    tasks,
    wakes,
    released,
    restore: () => {
      for (const release of [...live]) release();
      sharedPollCadence.register = register;
    },
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the hosted catalog revision poller registers one task on the shared cadence", async (t) => {
  setCatalogHosted(true);
  const seen = registrations();
  t.after(() => {
    seen.restore();
    setCatalogHosted(false);
  });
  const off = catalogService.subscribe(() => {});
  assert.equal(seen.tasks.length, 1, "one task on the shared cadence");
  // DG-339: each catalog revision bump wakes it while the change stream is up.
  assert.deepEqual(seen.wakes[0], ["catalog.changed"]);
  catalogService.subscribe(() => {})();
  assert.equal(seen.tasks.length, 1, "a second view adds no task");
  asked.length = 0;
  await seen.tasks[0]();
  await settle();
  assert.ok(
    asked.includes("/api/catalog/revision"),
    `the task probes the revision: ${asked.join(", ")}`,
  );
  off();
  assert.equal(seen.released.length, 1, "the last view releases it");
});

test("the hosted design-state poller registers one task on the shared cadence", async (t) => {
  setCatalogHosted(true);
  const seen = registrations();
  t.after(() => {
    seen.restore();
    setCatalogHosted(false);
  });
  const off = designOverrides.subscribe(() => {});
  assert.equal(seen.tasks.length, 1, "one task on the shared cadence");
  // DG-339: a new default and a new (theme or design) publication wake it.
  assert.deepEqual(seen.wakes[0], ["design.changed", "publication.created"]);
  asked.length = 0;
  await Promise.resolve(seen.tasks[0]()).catch(() => {});
  await settle();
  assert.ok(
    asked.includes("/api/catalog/design"),
    `the task reads the design state: ${asked.join(", ")}`,
  );
  off();
  assert.equal(seen.released.length, 1, "the last view releases it");
});
