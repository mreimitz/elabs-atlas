/**
 * DG-153: the explorer's error panel. A folder whose listing fails shows the reason and Try
 * again; Try again asks the server again and the folder's items replace the panel. A folder
 * whose next page fails keeps the items it has, with a small panel and its own Try again under
 * them.
 *
 * The real ExplorerBrowser in jsdom, with a fake managed client whose listing fails on demand.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.MouseEvent = window.MouseEvent;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
// jsdom has none; an item asks whether this is a phone (DG-537: no drag onto a board there).
window.matchMedia = (query) => ({
  media: query,
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { documentBody, folder } =
  await import("./helpers/managed-ui-fixtures.mjs");

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/explorer-error-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const projects = folder({ name: "Projects" });
const doc = (title) => documentBody({ folderId: projects.id, title });
const REFUSED = "You do not have permission to do this.";

/**
 * A client whose `listDocuments` answers from `pages` (by cursor) and fails while `failing` is
 * set; every call is counted.
 */
function fakeClient(pages) {
  const state = { failing: false, calls: 0 };
  const client = {
    async listDocuments({ view, cursor }) {
      state.calls += 1;
      if (state.failing)
        throw new ui.ManagedApiError(403, "forbidden", "refused");
      if (view !== "mine") return { items: [], nextCursor: null };
      return pages[cursor ?? "first"];
    },
    async listLibrary() {
      return { items: [], nextCursor: null };
    },
    // DG-611: the folder's design system banner reads these; none here, so no banner.
    async getFolderDesignSystem() {
      throw new ui.ManagedApiError(404, "not-found", "no design system");
    },
    async getDesignSystems() {
      return { systems: [] };
    },
  };
  return { client, state };
}

const noop = () => {};
let mounted = null;
async function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  const rootNode = createRoot(container);
  await act(() =>
    rootNode.render(
      h(ui.ExplorerBrowser, {
        folder: projects,
        known: [projects],
        newItems: [],
        onEnterFolder: noop,
        onOpenDocument: noop,
        onOpenCatalog: noop,
      }),
    ),
  );
  mounted = { rootNode, container };
  return container;
}
async function unmount() {
  if (!mounted) return;
  await act(() => mounted.rootNode.unmount());
  mounted.container.remove();
  mounted = null;
}
after(unmount);

const retryButtons = (container) =>
  [...container.querySelectorAll("button")].filter(
    (button) => button.textContent === "Try again",
  );
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve)));

test("a folder whose listing fails shows the reason and Try again, which loads its items", async () => {
  const { client, state } = fakeClient({
    first: { items: [doc("Payments")], nextCursor: null },
  });
  ui.configureManaged({ client });
  ui.explorerStore.set({ layout: "list" });
  state.failing = true;
  await ui.managedNavActions.loadDocuments(projects.id);
  assert.equal(ui.managedNavStore.get().documents[projects.id].status, "error");

  const container = await mount();
  assert.match(container.textContent, new RegExp(REFUSED));
  assert.doesNotMatch(container.textContent, /Payments/);
  const [retry] = retryButtons(container);
  assert.ok(retry, "the error panel offers Try again");

  const before = state.calls;
  state.failing = false;
  await act(() => retry.click());
  await settle();
  assert.ok(state.calls > before, "Try again asks the server again");
  assert.match(container.textContent, /Payments/);
  assert.doesNotMatch(container.textContent, new RegExp(REFUSED));
  assert.equal(retryButtons(container).length, 0);
  await unmount();
});

test("a next page that fails keeps the items, with a small panel whose Try again continues", async () => {
  const { client, state } = fakeClient({
    first: { items: [doc("Payments")], nextCursor: "page-2" },
    "page-2": { items: [doc("Billing")], nextCursor: null },
  });
  ui.configureManaged({ client });
  ui.explorerStore.set({ layout: "list" });
  await ui.managedNavActions.loadDocuments(projects.id);
  state.failing = true;
  await ui.managedNavActions.loadDocuments(projects.id, true);
  assert.equal(ui.managedNavStore.get().documents[projects.id].status, "error");

  const container = await mount();
  assert.match(container.textContent, /Payments/);
  assert.match(container.textContent, new RegExp(REFUSED));
  const [retry] = retryButtons(container);
  assert.ok(retry, "the small panel offers Try again");

  state.failing = false;
  await act(() => retry.click());
  await settle();
  assert.match(container.textContent, /Payments/);
  assert.match(container.textContent, /Billing/);
  assert.doesNotMatch(container.textContent, new RegExp(REFUSED));
  await unmount();
});
