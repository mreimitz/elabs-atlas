/**
 * DG-584: the table copy's rows dialog. A host that unmounts mid-ask cancels it (the copy stops
 * waiting); a second ask for a same-titled table starts at "With rows" again.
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
  await runnerImport(`${root}scripts/tests/helpers/copy-rows-dialog-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const checked = () =>
  document
    .querySelector(
      "[data-copy-rows][data-copy-rows] [role=radio][data-state=checked]",
    )
    ?.closest("[data-copy-rows]")
    ?.getAttribute("data-copy-rows");

test("a host that unmounts while the ask is open answers it with null", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  await act(async () => tree.render(h(ui.CopyRowsDialog)));
  let asked;
  await act(async () => {
    asked = ui.askCopyRows("Books");
  });
  assert.ok(ui.copyRowsStore.get().pending);
  await act(async () => tree.unmount());
  assert.equal(await asked, null);
  assert.equal(ui.copyRowsStore.get().pending, null);
  host.remove();
});

test("a second ask for a same-titled table starts at With rows", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  await act(async () => tree.render(h(ui.CopyRowsDialog)));
  let first;
  await act(async () => {
    first = ui.askCopyRows("Books");
  });
  assert.equal(checked(), "with");
  const empty = document.querySelector("#copy-rows-empty");
  await act(async () => empty.click());
  assert.equal(checked(), "empty");
  // A newer ask replaces the open one at once (no empty moment between them).
  let second;
  await act(async () => {
    second = ui.askCopyRows("Books");
  });
  assert.equal(await first, null);
  assert.equal(checked(), "with");
  await act(async () => tree.unmount());
  host.remove();
});
