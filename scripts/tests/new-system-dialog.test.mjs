/**
 * DG-608 (C2) on DG-611's dialog: "New design system" is one dialog wherever it is offered. From a
 * system's own page (`copyFrom`) it starts at a copy of that system and sends the copy body;
 * elsewhere, or for a page's system that cannot be copied, it starts empty; a name another
 * design uses shows under the field: the dialog stays open, nothing navigates and nothing else
 * is sent. That the server creates nothing for a taken copy name is the DB proof in
 * `scripts/integration/managed-design-starts.test.mjs` (S4, `asNew` named "corporate": 409).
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
    `${root}scripts/tests/helpers/new-system-dialog-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;

const SYSTEM = "11111111-1111-4111-8111-111111111111";
const OTHER = "44444444-4444-4444-8444-444444444444";
const UNPUBLISHED = "55555555-5555-4555-8555-555555555555";
const DRAFT = "22222222-2222-4222-8222-222222222222";
const draft = {
  id: DRAFT,
  documentId: DRAFT,
  authorId: "33333333-3333-4333-8333-333333333333",
  lineage: null,
  kind: "design-package",
  basePublicationId: null,
  sourceVersion: null,
  currentVersion: null,
  packageDraftId: null,
};
const SYSTEMS = [
  { id: "base", label: "Base", official: true, publicationId: "p-base" },
  { id: OTHER, label: "Harbour", official: true, publicationId: "p-other" },
  { id: SYSTEM, label: "Corporate", official: true, publicationId: "p-1" },
  { id: UNPUBLISHED, label: "Sketch", official: false, publicationId: null },
];
const TAKEN =
  "Another theme package already uses the name acme. Choose another name.";
const design = { name: "acme", label: "Acme" };

/** Opens the dialog with a client that records each body and answers `answer(body)`. */
async function openDialog({ copyFrom, answer }) {
  const sent = [];
  let closed = 0;
  ui.configureManaged({
    client: {
      getDesignSystems: async () => ({ systems: SYSTEMS }),
      createDesignDraft: async (body) => {
        sent.push(body);
        return answer(body);
      },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  await act(async () => {
    tree.render(
      h(ui.NewSystemDialog, {
        open: true,
        onClose: () => {
          closed += 1;
        },
        copyFrom,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return {
    sent,
    closed: () => closed,
    checked: () =>
      document
        .querySelector('[data-start-choice] [role=radio][aria-checked="true"]')
        ?.closest("[data-start-choice]")
        ?.getAttribute("data-start-choice") ?? null,
    copyShown: () =>
      document.querySelector('[data-slot="new-system-copy-of"]')?.textContent ??
      null,
    async type(text) {
      const input = document.querySelector('[data-slot="new-system-name"]');
      assert.ok(input, "the name field is drawn");
      const setValue = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set;
      await act(async () => {
        setValue.call(input, text);
        input.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
    },
    async start() {
      const button = document.querySelector('[data-slot="new-system-start"]');
      assert.ok(button, "the dialog's start button is drawn");
      await act(async () => {
        button.closest("form").requestSubmit();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    },
    async close() {
      await act(async () => tree.unmount());
      host.remove();
    },
  };
}

test("DG-608: from a system's page the dialog starts at a copy of that system and sends the copy", async () => {
  const dialog = await openDialog({ copyFrom: SYSTEM, answer: () => draft });
  assert.equal(dialog.checked(), "copy");
  assert.match(dialog.copyShown() ?? "", /Corporate/);
  await dialog.type("Acme");
  await dialog.start();
  assert.deepEqual(dialog.sent, [{ packageId: SYSTEM, asNew: design }]);
  assert.equal(dialog.closed(), 1, "it closes on success");
  await dialog.close();
});

test("DG-608: elsewhere, or for a system that cannot be copied, the dialog starts empty", async () => {
  for (const copyFrom of [null, UNPUBLISHED, "base"]) {
    const dialog = await openDialog({ copyFrom, answer: () => draft });
    assert.equal(dialog.checked(), "empty", String(copyFrom));
    assert.equal(dialog.copyShown(), null, String(copyFrom));
    await dialog.type("Acme");
    await dialog.start();
    assert.deepEqual(dialog.sent, [{ newPackage: design }], String(copyFrom));
    await dialog.close();
  }
});

test("DG-608: a copy under a used name shows the refusal under the field and starts nothing", async () => {
  const dialog = await openDialog({
    copyFrom: SYSTEM,
    answer: () => {
      throw new ui.ManagedApiError(409, "conflict", TAKEN, "req-1");
    },
  });
  const before = window.location.hash;
  await dialog.type("Acme");
  await dialog.start();
  assert.deepEqual(dialog.sent, [{ packageId: SYSTEM, asNew: design }]);
  const refused = document.querySelector('[data-slot="new-system-refused"]');
  assert.ok(refused, "the refusal shows under the name field");
  assert.match(refused.textContent, /Choose another name\./);
  assert.equal(dialog.closed(), 0, "the dialog stays open");
  assert.equal(window.location.hash, before, "nothing opens");
  await dialog.close();
});
