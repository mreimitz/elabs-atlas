/**
 * DG-189 wave C3: the Leave-edit question ("Leave edit mode?") moved from brand-ui's
 * ConfirmDialog onto the dialog shell. It stays what it was: an alert dialog that ignores a
 * click outside it (only Keep editing, Leave or Escape answer it), and it is not destructive
 * (Leave was never red). Rendered here from the real shell component.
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
globalThis.CustomEvent = window.CustomEvent;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.PointerEvent ??= window.MouseEvent;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.CSS ??= { escape: (value) => value.replace(/["\\]/g, "\\$&") };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { LeaveEditDialog, modeStore } = await load(
  "scripts/tests/helpers/leave-edit-entry.ts",
);

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
  });

const host = document.createElement("div");
document.body.append(host);
const outside = document.createElement("button");
outside.textContent = "Outside";
document.body.append(outside);
const tree = createRoot(host);
after(() => tree.unmount());

test("the Leave-edit question is a non-destructive alert dialog that ignores a click outside it", async () => {
  await act(async () => {
    tree.render(h(LeaveEditDialog));
  });
  await act(async () => {
    modeStore.set({ pendingEscape: "doc:leave-test" });
  });
  await settle();
  const dialog = document.querySelector('[data-slot="confirm-dialog"]');
  assert.ok(dialog, "the question is open");
  assert.equal(dialog.getAttribute("role"), "alertdialog");
  assert.equal(dialog.getAttribute("data-dialog-variant"), "form");
  const title = document.getElementById(dialog.getAttribute("aria-labelledby"));
  assert.equal(title?.textContent, "Leave edit mode?");
  const leave = dialog.querySelector('[data-slot="dialog-shell-primary"]');
  assert.equal(leave?.textContent, "Leave");
  assert.doesNotMatch(leave.className, /destructive/, "Leave is not red");

  // A whole left click outside the dialog (Radix waits for the click after a left
  // pointer-down): it dismisses unless the dialog prevents it.
  await act(async () => {
    for (const type of [
      "pointerdown",
      "mousedown",
      "pointerup",
      "mouseup",
      "click",
    ])
      outside.dispatchEvent(
        new window.MouseEvent(type, { bubbles: true, button: 0 }),
      );
  });
  await settle();
  assert.equal(
    modeStore.get().pendingEscape,
    "doc:leave-test",
    "a click outside does not answer the question",
  );
  assert.ok(
    document.querySelector('[data-slot="confirm-dialog"][data-state="open"]'),
    "the question is still open",
  );
});
