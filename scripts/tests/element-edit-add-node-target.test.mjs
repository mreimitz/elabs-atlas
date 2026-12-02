// DG-526: the element edit's Add node here… chooser opens with the open diagram as its target.
// Its recent list leaves the diagram out, and a typed word asks the reference search with
// `target`, so the server leaves out the diagram and every diagram that includes it (adding one
// as a node would be an include cycle). Rendered with the real host, diagram store and picker;
// the server is a stub that records each request. It would fail if the host opened the chooser
// without the open diagram (`selfId` null): the recent list then offers the diagram itself and
// the search carries no target.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.localStorage = window.localStorage;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
for (const name of ["Event", "CustomEvent", "EventTarget"])
  globalThis[name] = window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;
window.ResizeObserver = NoResizeObserver;

/** Every request the modal and its picker send; the reference search answers nothing. */
const requests = [];
const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
globalThis.fetch = async (input) => {
  const url = new URL(String(input), "http://localhost");
  requests.push(url);
  if (url.pathname === "/api/v1/search")
    return json(200, { items: [], nextCursor: null });
  // No other server here: every other read is refused.
  return json(503, { error: "offline" });
};

const m = (
  await runnerImport(
    `${root}scripts/tests/helpers/element-edit-revoked-entry.ts`,
    { server: { fs: { strict: false } } },
  )
).module;
const { act, createElement: h } = m;

const DOC_ID = "4c1d0f9e-0000-4000-8000-000000000526";
const FREE_ID = "4c1d0f9e-0000-4000-8000-000000000527";
const path = m.managedPath(DOC_ID);
const SOURCE = `diagram: "1"
title: Shop
nodes:
  - id: api
    title: API
`;

const recentItem = (id, title) => ({
  id,
  kind: "diagram",
  title,
  folderId: null,
  place: "",
  lastAction: "opened",
  openedAt: Date.now(),
  unseen: false,
  unpublishedChanges: false,
  changedSinceVisit: false,
});

const settle = (ms = 20) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
const q = (slot) => document.querySelector(`[data-slot="${slot}"]`);
const rowIds = () =>
  [...document.querySelectorAll("[data-tree-id]")].map((row) =>
    row.getAttribute("data-tree-id"),
  );
/** Type into a React-controlled input as a person does. */
const type = (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  setter.call(input, value);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
};

test("DG-526: Add node here… leaves out the open diagram and asks the search with it as target", async () => {
  window.location.hash = m.toHash({ kind: "doc", path });
  m.lensStore.set({ ...m.lensStore.get(), target: "technical", position: 0 });
  m.modeStore.set({ modes: { ...m.modeStore.get().modes, [path]: "edit" } });
  m.diagramActions.load(SOURCE, path);
  m.recentStore.set({
    status: "ready",
    stale: false,
    items: [recentItem(DOC_ID, "Shop"), recentItem(FREE_ID, "Payments")],
  });
  const host = document.createElement("div");
  document.body.append(host);
  const view = m.createRoot(host);
  try {
    await act(async () =>
      view.render(
        h(
          m.ThemeProvider,
          { themes: m.appThemes, defaultTheme: m.LIGHT_THEME, storageKey: "t" },
          h(m.TooltipProvider, null, h(m.ElementEditHost)),
        ),
      ),
    );
    await act(async () =>
      m.elementEditStore.set({ choosingNode: {}, newNode: null }),
    );
    await settle();
    const search = q("reference-search");
    assert.ok(search, "Add node here… opens the chooser");
    const rows = rowIds();
    assert.ok(
      rows.some((id) => id.includes(FREE_ID)),
      `the recent list offers another diagram (${rows.join(", ")})`,
    );
    assert.ok(
      !rows.some((id) => id.includes(DOC_ID)),
      `the recent list leaves out the open diagram (${rows.join(", ")})`,
    );
    const before = requests.length;
    await act(async () => type(search, "orders"));
    await settle(600);
    const asked = requests
      .slice(before)
      .filter(
        (url) =>
          url.pathname === "/api/v1/search" &&
          url.searchParams.get("objective") === "reference",
      );
    assert.ok(asked.length > 0, "the typed word asks the reference search");
    for (const url of asked)
      assert.equal(
        url.searchParams.get("target"),
        DOC_ID,
        "the search names the open diagram as its target",
      );
    await act(async () => view.unmount());
  } finally {
    host.remove();
  }
});
