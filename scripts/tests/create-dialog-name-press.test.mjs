/**
 * DG-359 (`imageAssetWalk`): in a just-opened Create dialog the Name field has focus and is empty.
 * A press on Document takes focus off it; the name's error line, shown at once, pushed the choice
 * down under the pointer, the release landed beside Document and the click was lost. The error
 * now waits for the press to end; leaving the field by keyboard still shows it at once.
 */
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
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
// Node has its own of these; Radix dispatches them on DOM elements, which take only the DOM's.
for (const name of [
  "Event",
  "CustomEvent",
  "KeyboardEvent",
  "MouseEvent",
  "FocusEvent",
  "EventTarget",
])
  globalThis[name] = window[name];
globalThis.localStorage = window.localStorage;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.CSS = { escape: (value) => value, supports: () => false };
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const { CreateDialog, CREATE_LABELS } = (
  await runnerImport(`${root}/src/home/create-dialog.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const folders = () => [{ path: "", name: "Personal", children: [] }];
/** A target with a Document step and nothing to load: the dialog's state is all that matters. */
const target = {
  initialFolder: () => "",
  load: async () => ({ sources: [], files: [], folders }),
  roleOf: () => "diagram",
  trail: () => ["Personal"],
  ancestors: () => [],
  location: (_role, name) => `Personal / ${name}`,
  nameHint: "Saved at:",
  savesAs: () => "Saved as a diagram in this folder.",
  create: async () => ({ notOpened: "test" }),
  documents: {
    allowed: () => true,
    initialFolder: () => "",
    folders,
    source: (name) => `# ${name}\n`,
    savesAs: "Saved as a document in this folder.",
    create: async () => ({ notOpened: "test" }),
  },
};

const settle = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  });

async function openDialog() {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  act(() =>
    reactRoot.render(
      h(CreateDialog, { open: true, onOpenChange: () => {}, target }),
    ),
  );
  await settle();
  const dialog = document.querySelector('[role="dialog"]');
  assert.ok(dialog, "the Create dialog is open");
  const radio = (label) =>
    [...dialog.querySelectorAll('[role="radio"]')].find(
      (el) => el.textContent.trim() === label,
    );
  const nameField = dialog.querySelector('input[id$="-name"]');
  assert.ok(nameField, "the Name field is drawn");
  return {
    dialog,
    radio,
    nameField,
    error: () =>
      [...dialog.querySelectorAll('[role="alert"]')].some((el) =>
        el.textContent.includes(CREATE_LABELS.nameError),
      ),
    async close() {
      act(() => reactRoot.unmount());
      host.remove();
      await settle();
    },
  };
}

const pointer = (type, target) =>
  target.dispatchEvent(
    new window.MouseEvent(type, { bubbles: true, cancelable: true }),
  );

test("a press that takes focus off the empty name shows the name's error only once it ends", async () => {
  const view = await openDialog();
  act(() => view.nameField.focus());
  assert.equal(document.activeElement, view.nameField);
  const documentChoice = view.radio("Document");
  assert.ok(documentChoice, "Document is offered");
  // The browser's order for a mouse click: pointerdown, focus moves (the name blurs), pointerup,
  // then click. Nothing below the name may move before the release.
  act(() => pointer("pointerdown", documentChoice));
  act(() => documentChoice.focus());
  assert.notEqual(document.activeElement, view.nameField);
  assert.equal(
    view.error(),
    false,
    "the name's error waits while the press is down",
  );
  act(() => pointer("pointerup", documentChoice));
  act(() => documentChoice.click());
  await settle();
  assert.equal(documentChoice.getAttribute("aria-checked"), "true");
  assert.equal(view.error(), true, "the error shows once the press ended");
  await view.close();
});

test("leaving the empty name by keyboard shows the name's error at once", async () => {
  const view = await openDialog();
  act(() => view.nameField.focus());
  act(() => view.radio("Diagram").focus());
  assert.equal(view.error(), true);
  await view.close();
});

test("a press that ends without a click still shows the error, after the release", async () => {
  const view = await openDialog();
  act(() => view.nameField.focus());
  const story = view.radio("Document");
  act(() => pointer("pointerdown", story));
  act(() => story.focus());
  assert.equal(view.error(), false);
  act(() => pointer("pointercancel", story));
  await settle();
  assert.equal(view.error(), true);
  await view.close();
});
