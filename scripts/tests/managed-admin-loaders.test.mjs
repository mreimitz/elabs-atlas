/**
 * DG-190 milestones 1 and 6 and the panel follow-up:
 *
 * - an Administration list the server never answers shows "Could not load" with Retry after
 *   8 seconds (fake clock), in neutral text, and Retry issues a new request;
 * - Updates and GitHub backup show only where the deployment offers them: the route's own 404
 *   is absence, any other failure is a configured feature that failed;
 * - the Inspector and the Details panel never stay open together.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: {
    hash: "#home",
    pathname: "/",
    search: "",
    origin: "https://x.test",
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/admin-loaders-entry.ts`, {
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
  };
}
async function flush() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

test("an Administration list with no answer shows Could not load and Retry at 8 s; Retry asks again", async () => {
  const clock = fakeClock();
  const asked = [];
  let answer = null;
  const pager = ui.createAdminPager((cursor, signal) => {
    asked.push(signal);
    return answer ?? new Promise(() => {});
  }, clock);
  void pager.load();
  await flush();
  await clock.advance(7999);
  assert.equal(pager.store.get().status, "loading");
  await clock.advance(1);
  const state = pager.store.get();
  assert.equal(state.status, "error");
  assert.equal(state.timedOut, true);
  const html = renderToStaticMarkup(
    h(
      "div",
      null,
      ui.listState(state, () => {}),
    ),
  );
  assert.match(html, /Could not load/);
  assert.match(html, /The server did not answer within 8 seconds\./);
  assert.match(html, /data-slot="loader-retry"[^>]*>Retry</);
  // Neutral: not the design system's red error state.
  assert.doesNotMatch(html, /destructive/);
  assert.equal(asked.length, 1);
  answer = Promise.resolve({ items: [{ id: "a" }], nextCursor: null });
  await pager.retry();
  assert.equal(asked.length, 2, "Retry issued exactly one new request");
  assert.equal(pager.store.get().status, "ready");
});

test("the operations status read ends with its abort signal", async () => {
  const seen = [];
  const api = ui.createOperationsClient(async (url, init) => {
    seen.push(init.signal);
    return new Response("{}", { status: 404 });
  });
  const controller = new AbortController();
  await api.status(controller.signal).catch(() => {});
  assert.equal(seen[0], controller.signal);
});

test("operations availability: the route's 404 is absence, any other failure is a feature that failed", () => {
  const a = ui.operationsAvailability;
  assert.equal(a({ status: "idle", errorStatus: null }), "unknown");
  assert.equal(a({ status: "loading", errorStatus: null }), "unknown");
  assert.equal(a({ status: "ready", errorStatus: null }), "offered");
  assert.equal(a({ status: "error", errorStatus: 404 }), "absent");
  for (const code of [0, 500, 502, 503, 401, 403])
    assert.equal(
      a({ status: "error", errorStatus: code }),
      "offered",
      `${code}`,
    );
});

test("Updates and GitHub backup are hidden unless the deployment offers them", () => {
  const admin = { version: 2, deploymentRole: "platform-administrator" };
  for (const offer of ["unknown", "absent"]) {
    const tabs = ui.visibleTabs(admin, offer);
    assert.ok(tabs.includes("users"));
    assert.ok(!tabs.includes("roles") && !tabs.includes("handover"));
    assert.ok(!tabs.includes("updates") && !tabs.includes("backup"), offer);
    assert.equal(ui.resolveTab("backup", admin, offer), "personal");
  }
  assert.ok(ui.visibleTabs(admin, "offered").includes("backup"));
  assert.deepEqual(ui.adminTabs("offered"), [...ui.ADMIN_TABS]);
  assert.equal(ui.resolveTab("backup", admin, "offered"), "backup");
});

function resetPanels() {
  ui.detailsPanelActions.closeFor(ui.detailsPanelStore.get().documentId ?? "");
  ui.editActions.setInspectorOpen(false);
}

test("opening the Inspector closes the Details panel, without handing focus back", () => {
  resetPanels();
  const unbind = ui.bindExclusivePanels("doc-1");
  let focusedMenu = 0;
  ui.detailsPanelActions.open("doc-1", "versions", {
    onClosed: () => focusedMenu++,
  });
  assert.equal(ui.detailsPanelStore.get().documentId, "doc-1");
  ui.editActions.setInspectorOpen(true);
  assert.equal(ui.detailsPanelStore.get().documentId, null);
  assert.equal(
    ui.diagramStore.get().inspectorOpen,
    true,
    "the Inspector stays",
  );
  assert.equal(focusedMenu, 0, "focus stays with the Inspector just opened");
  unbind();
  resetPanels();
});

test("opening the Details panel closes the Inspector; Escape-style close still returns focus", () => {
  resetPanels();
  const unbind = ui.bindExclusivePanels("doc-1");
  ui.editActions.setInspectorOpen(true);
  let focusedMenu = 0;
  ui.detailsPanelActions.open("doc-1", "published", {
    onClosed: () => focusedMenu++,
  });
  assert.equal(ui.diagramStore.get().inspectorOpen, false);
  assert.equal(
    ui.detailsPanelStore.get().documentId,
    "doc-1",
    "the panel stays",
  );
  ui.detailsPanelActions.close();
  assert.equal(
    focusedMenu,
    1,
    "closing the panel itself keeps its focus return",
  );
  unbind();
  resetPanels();
});

test("another page's panel is left alone, and nothing is bound after unbind", () => {
  resetPanels();
  const unbind = ui.bindExclusivePanels("doc-1");
  ui.detailsPanelActions.open("doc-2", "details");
  ui.editActions.setInspectorOpen(true);
  assert.equal(ui.detailsPanelStore.get().documentId, "doc-2");
  assert.equal(ui.diagramStore.get().inspectorOpen, true);
  unbind();
  ui.detailsPanelActions.open("doc-1", "details");
  assert.equal(ui.diagramStore.get().inspectorOpen, true, "unbound: untouched");
  resetPanels();
  ui.detailsPanelActions.closeFor("doc-2");
});
