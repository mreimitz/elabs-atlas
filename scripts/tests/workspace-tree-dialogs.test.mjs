/**
 * DG-189 (wave C3b) — the workspace tree's dialogs on the dialog shell: Rename / New folder and
 * the move-to-trash confirm. Mounted in jsdom with their real store (`ask`), opened the way the
 * tree's "…" menu opens them (from a button that has since lost focus).
 */
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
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
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: tree } = await runnerImport(
  `${root}/src/shell/workspace-tree.tsx`,
  { root, configFile: false, logLevel: "error" },
);

const settle = (ms = 0) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
  });
const dialogEl = () => document.querySelector("[data-dialog-size]");
const buttons = () => [
  ...document.querySelectorAll('[data-slot="dialog-footer"] button'),
];

let cleanup = [];
async function open(request) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  // The "…" button whose menu asked; the menu item that held focus is gone by now.
  const opener = document.createElement("button");
  opener.textContent = "More";
  document.body.append(opener);
  opener.focus();
  await act(async () => reactRoot.render(h(tree.TreeDialogs)));
  await act(async () => tree.ask(request, opener));
  await settle();
  cleanup.push(async () => {
    await act(async () => reactRoot.unmount());
    host.remove();
    opener.remove();
  });
  return opener;
}
afterEach(async () => {
  for (const undo of cleanup.splice(0)) await undo();
});
after(() => window.close());

test("Rename opens on the shell at md with focus in the name field, Cancel then Rename", async () => {
  await open({ kind: "rename", path: "a/plan.yaml", title: "Plan" });
  const dialog = dialogEl();
  assert.equal(dialog.getAttribute("data-dialog-size"), "md");
  assert.equal(dialog.getAttribute("data-dialog-variant"), "form");
  assert.equal(document.activeElement.id, "workspace-tree-name");
  assert.deepEqual(
    buttons().map((button) => button.textContent),
    ["Cancel", "Rename"],
  );
});

test("Cancel on Rename closes it and focus goes back to the button that opened it", async () => {
  const opener = await open({
    kind: "rename",
    path: "a/plan.yaml",
    title: "P",
  });
  assert.notEqual(document.activeElement, opener);
  await act(async () => buttons()[0].click());
  await settle(200);
  assert.equal(dialogEl()?.getAttribute("data-state") ?? "gone", "gone");
  assert.equal(document.activeElement, opener);
});

test("an invalid name still submits: it shows why and keeps focus in the field", async () => {
  await open({ kind: "new-folder", folder: "a" });
  const input = document.getElementById("workspace-tree-name");
  await act(async () => buttons()[1].click());
  assert.ok(document.querySelector('[role="alert"]'));
  assert.equal(document.activeElement, input);
  assert.ok(dialogEl(), "still open");
});

/** Types into a React-controlled input: the native setter, then the input event React reads. */
async function type(input, text) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    setter.call(input, text);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

test("New folder with an empty name: Create is aria-disabled, never disabled, until a name is typed", async () => {
  await open({ kind: "new-folder", folder: "a" });
  const create = () => buttons()[1];
  assert.equal(create().textContent, "Create");
  assert.equal(create().getAttribute("aria-disabled"), "true");
  assert.equal(create().disabled, false, "it keeps focus and still submits");
  await type(document.getElementById("workspace-tree-name"), "plans");
  assert.equal(create().hasAttribute("aria-disabled"), false);
});

test("move to trash is a destructive sm confirm: focus on the dialog, not Cancel", async () => {
  const opener = await open({ kind: "trash", path: "a/plan.yaml" });
  const dialog = dialogEl();
  assert.equal(dialog.getAttribute("role"), "alertdialog");
  assert.equal(dialog.getAttribute("data-dialog-size"), "sm");
  assert.equal(dialog.getAttribute("data-dialog-variant"), "destructive");
  assert.equal(document.activeElement, dialog);
  assert.deepEqual(
    buttons().map((button) => button.textContent),
    ["Keep it", "Move to trash"],
  );
  assert.match(buttons()[1].className, /\bbg-destructive\b/);
  await act(async () => buttons()[0].click());
  await settle(200);
  assert.equal(document.activeElement, opener);
});
