/**
 * DG-414: New block with a diagram view and no diagram chosen. The refusal is said beside the
 * diagram, never at the Title field (no invalid mark, no error under it), and it clears once a
 * diagram is chosen or the kind changes.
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
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
for (const name of [
  "CustomEvent",
  "MouseEvent",
  "FocusEvent",
  "InputEvent",
  "PointerEvent",
  "MutationObserver",
])
  if (window[name]) globalThis[name] = window[name];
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
const { NewBlockDialog } = (
  await runnerImport(`${root}src/managed/block-dialogs.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const host = document.createElement("div");
document.body.append(host);
const tree = createRoot(host);
const wait = () => act(() => new Promise((done) => setTimeout(done, 20)));

test("a diagram view with no diagram is refused beside the diagram, not at the Title", async () => {
  await act(async () => {
    tree.render(
      h(NewBlockDialog, {
        documentId: "11111111-1111-4111-8111-111111111111",
        open: true,
        onOpenChange: () => {},
        onCreated: () => assert.fail("nothing is created"),
        initialKind: "diagram-view",
      }),
    );
  });
  await wait();
  const title = document.getElementById("managed-name");
  assert.ok(title, "the Title field is drawn");
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    setter.call(title, "A view");
    title.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  const form = title.closest("form");
  assert.ok(form, "the dialog is a form");
  await act(async () => {
    form.dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  await wait();
  const refusal = document.querySelector(
    '[data-slot="new-block-diagram-error"]',
  );
  assert.ok(refusal, "the refusal is drawn beside the diagram");
  assert.match(refusal.textContent, /Choose the diagram or component/);
  assert.equal(refusal.getAttribute("role"), "alert");
  assert.equal(
    title.getAttribute("aria-invalid"),
    null,
    "the Title field is not marked",
  );
  assert.equal(document.getElementById("managed-name-error"), null);
  // Choosing another kind ends the refusal.
  await act(async () => {
    document
      .querySelector('[data-block-kind-option="datatable"]')
      .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  await wait();
  assert.equal(
    document.querySelector('[data-slot="new-block-diagram-error"]'),
    null,
  );
});
