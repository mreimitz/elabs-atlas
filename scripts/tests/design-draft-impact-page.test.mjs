/**
 * DG-608 M3: the impact line on a design draft's page, the page mounted. It draws the server's
 * count before anything is proposed, and nothing while the count is read, when the read fails,
 * when nothing is affected or for a reader, who asks nothing. The wording's own cases are in
 * `draft-impact-line.test.mjs`; the count itself is DB proof (`hosted-design-review.test.mjs`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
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
for (const name of ["HTMLElement", "Element", "Node", "Event", "KeyboardEvent"])
  globalThis[name] = window[name];
for (const name of [
  "CustomEvent",
  "MouseEvent",
  "FocusEvent",
  "InputEvent",
  "PointerEvent",
  "MutationObserver",
])
  if (window[name]) globalThis[name] = window[name];
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;
window.HTMLElement.prototype.scrollIntoView ??= () => {};
window.HTMLElement.prototype.hasPointerCapture ??= () => false;

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/design-draft-impact-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const DRAFT = "22222222-2222-4222-8222-222222222222";
const PATH = `managed/${DRAFT}`;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const counts = (patch = {}) => ({
  documentId: DRAFT,
  published: true,
  valid: true,
  follows: 3,
  stays: 0,
  pinned: 1,
  complete: true,
  ...patch,
});

/** The theme draft's page; `impact` answers each count read, every other read stays open. */
async function mount({ impact, readOnly = false }) {
  const reads = [];
  const client = new Proxy(
    {
      getDesignDraftImpact: (documentId) => {
        reads.push(documentId);
        return impact(reads.length);
      },
    },
    {
      get: (target, key) => target[key] ?? (() => new Promise(() => {})),
    },
  );
  ui.configureManaged({ client });
  const show = (head) =>
    ui.managedDocumentActions.show({
      path: PATH,
      document: { id: DRAFT, title: "Harbour", kind: "theme" },
      head: { id: head },
      publication: null,
      permissions: {},
    });
  show("head-1");
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  await act(async () => {
    tree.render(
      h(ui.ThemeDraftPage, {
        path: PATH,
        form: false,
        toggle: true,
        readOnly,
      }),
    );
    await tick();
  });
  const line = () =>
    host.querySelector('[data-slot="design-draft-impact"] [role="status"]')
      ?.textContent ?? null;
  return {
    reads,
    line,
    page: () => host.querySelector("[data-design-draft]"),
    seeImpact: () =>
      [...host.querySelectorAll("button")].find(
        (button) => button.textContent === "See impact",
      ),
    async save(head) {
      await act(async () => {
        show(head);
        await tick();
      });
    },
    async close() {
      await act(async () => {
        ui.closeAction();
        tree.unmount();
        ui.managedDocumentActions.clear(PATH);
      });
      host.remove();
    },
  };
}

test("DG-608: the draft's page shows what publishing moves, before anything is proposed", async () => {
  for (const [answer, text] of [
    [
      counts(),
      "Publishing this changes 3 assets that follow the latest version; 1 is pinned and stays.",
    ],
    [
      counts({ follows: 1, stays: 2, pinned: 0 }),
      "Publishing this changes 1 asset that follows the latest version; 2 stay on their version.",
    ],
    [
      counts({ follows: 500, pinned: 0, complete: false }),
      "Publishing this changes at least 500 assets that follow the latest version.",
    ],
  ]) {
    const view = await mount({ impact: async () => answer });
    assert.equal(view.line(), text);
    assert.deepEqual(view.reads, [DRAFT]);
    await act(async () => view.seeImpact().click());
    assert.equal(ui.currentAction()?.kind, "design-preview");
    await view.close();
  }
});

test("DG-608: no line while the count is read, when the read fails or when nothing is affected", async () => {
  for (const [name, impact] of [
    ["loading", () => new Promise(() => {})],
    [
      "failed",
      async () => {
        throw new ui.ManagedApiError(503, "unavailable", "Busy.", "req-1");
      },
    ],
    ["nothing moves", async () => counts({ follows: 0, pinned: 0 })],
    ["never published", async () => counts({ published: false })],
    ["not a valid design", async () => counts({ valid: false })],
  ]) {
    const view = await mount({ impact });
    assert.ok(view.page(), name);
    assert.deepEqual(view.reads, [DRAFT], name);
    assert.equal(view.line(), null, name);
    assert.ok(!view.seeImpact(), name);
    await view.close();
  }
});

test("DG-608: a saved version is counted again, and a failed recount takes the old line away", async () => {
  const view = await mount({
    impact: async (read) => {
      if (read === 3)
        throw new ui.ManagedApiError(503, "unavailable", "Busy.", "req-2");
      return counts({ follows: read, pinned: 0 });
    },
  });
  assert.match(view.line(), /changes 1 asset that follows/);
  await view.save("head-2");
  assert.match(view.line(), /changes 2 assets that follow/);
  await view.save("head-3");
  assert.equal(view.line(), null);
  await view.close();
});

test("DG-608: a reader of someone else's draft asks for no count", async () => {
  const view = await mount({
    impact: async () => counts(),
    readOnly: true,
  });
  assert.ok(view.page());
  assert.deepEqual(view.reads, []);
  assert.equal(view.line(), null);
  await view.close();
});
