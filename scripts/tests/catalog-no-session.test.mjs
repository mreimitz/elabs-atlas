/**
 * DG-113 slice 12: the catalog always behaves as hosted. Without a session (its probe failed:
 * the gate never calls `setCatalogSession(true)`) the catalog asks the server with the session's
 * cookie and shows the server's refusal as an error over the bundled catalog, the design state is
 * never read and stays "not loaded" instead of settling as "no changes", and neither poller
 * registers. Editing without a session is `catalog-access.test.mjs`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));

globalThis.document ??= {
  visibilityState: "visible",
  addEventListener: () => {},
  removeEventListener: () => {},
};
globalThis.window ??= {
  addEventListener: () => {},
  removeEventListener: () => {},
};
/** Every request, with its options; the server refuses each as it does without a session. */
const asked = [];
globalThis.fetch = async (url, init) => {
  asked.push({ url: String(url), init });
  return new Response(
    JSON.stringify({ error: "Sign in to continue.", code: "unauthenticated" }),
    { status: 401, headers: { "Content-Type": "application/json" } },
  );
};

const { sharedPollCadence, catalogService, designOverrides } = (
  await runnerImport(`${root}/scripts/tests/helpers/poll-cadence-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("without a session the catalog asks with the cookie, uncached, and shows the refusal", async () => {
  asked.length = 0;
  await catalogService.ready();
  const all = asked.filter(({ url }) => url.startsWith("/api/catalog/all"));
  assert.equal(all.length, 1, asked.map(({ url }) => url).join(", "));
  assert.equal(all[0].init?.credentials, "same-origin");
  assert.equal(all[0].init?.cache, "no-store");
  const state = catalogService.state();
  // The existing error state: the server's message over the bundled catalog, never an empty one.
  assert.equal(state.loaded, true);
  assert.equal(state.live, false);
  assert.equal(state.error, "Sign in to continue.");
  assert.ok(state.entries.size > 0, "the bundled catalog is shown");
});

test("without a session the design state is not read and stays not loaded", async () => {
  asked.length = 0;
  await designOverrides.load();
  assert.equal(
    designOverrides.state.loaded,
    false,
    "never settled as no changes",
  );
  assert.equal(designOverrides.state.error, null);
  // `ready` settles only by its timeout, as for a server that does not answer.
  let settled = false;
  const ready = designOverrides.ready(200).then(() => {
    settled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, "ready did not settle at once");
  await ready;
  assert.equal(designOverrides.state.loaded, false);
  assert.deepEqual(
    asked.map(({ url }) => url).filter((url) => url.includes("/design")),
    [],
  );
});

test("without a session neither the catalog nor the design state polls", (t) => {
  const register = sharedPollCadence.register;
  const registered = [];
  sharedPollCadence.register = (task, options) => {
    registered.push(task);
    return register.call(sharedPollCadence, task, options);
  };
  const offs = [];
  t.after(() => {
    for (const off of offs) off();
    sharedPollCadence.register = register;
  });
  offs.push(catalogService.subscribe(() => {}));
  offs.push(designOverrides.subscribe(() => {}));
  assert.equal(registered.length, 0, "no task on the shared cadence");
});
