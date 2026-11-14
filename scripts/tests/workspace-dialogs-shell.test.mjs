/**
 * DG-188 (wave C2a fixes): the workspace dialogs keep what they had before the shell.
 *
 * - The name dialog's Cancel reads its label from the dialog's own string table.
 * - Move to Trash and Delete folder keep Cancel enabled while the request is out: the dialog
 *   itself refuses to close then (its `onOpenChange` guard), so Cancel needs no disabling.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/workspace-dialogs-shell.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

// A browser for React and Radix: jsdom's window, before either loads.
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
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const ui = await load("scripts/tests/helpers/workspace-dialogs-entry.ts");

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
  });

const host = document.createElement("div");
document.body.append(host);
const reactRoot = createRoot(host);
after(async () => {
  await act(async () => reactRoot.unmount());
  window.close();
});
const render = (element) => act(async () => reactRoot.render(element));

const dialogOf = (role) => document.querySelector(`[role="${role}"]`);
const cancelOf = (dialog) =>
  dialog.querySelector(
    '[data-slot="dialog-footer"] [data-slot="dialog-shell-secondary"]',
  );
const primaryOf = (dialog) =>
  dialog.querySelector(
    '[data-slot="dialog-footer"] [data-slot="dialog-shell-primary"]',
  );

test("the name dialog's Cancel says what its string table says", async () => {
  const original = ui.NAME_DIALOG_LABELS.cancel;
  // The table is the one place the word lives: a change there reaches the button.
  ui.NAME_DIALOG_LABELS.cancel = "Never mind";
  try {
    await render(
      h(ui.NameDialog, {
        open: true,
        onOpenChange: () => {},
        title: "New folder",
        description: "Name the folder.",
        label: "Name",
        submitLabel: "Create",
        maxLength: 80,
        onSubmit: async () => {},
      }),
    );
    await settle();
    const dialog = dialogOf("dialog");
    assert.ok(dialog, "the name dialog is open");
    assert.equal(cancelOf(dialog)?.textContent, "Never mind");
  } finally {
    ui.NAME_DIALOG_LABELS.cancel = original;
    await render(null);
  }
});

/** A managed client whose delete never answers, so the dialog stays pending. */
function pendingClient() {
  const never = new Promise(() => {});
  return {
    getDocument: async () => ({ etag: '"1"' }),
    deleteDocument: () => never,
    getFolder: async () => ({ etag: '"1"' }),
    deleteFolder: () => never,
  };
}

for (const [name, component, target] of [
  [
    "Move to Trash",
    "DeleteDocumentDialog",
    { id: "d1", title: "Plan", folderId: "f0" },
  ],
  [
    "Delete folder",
    "DeleteFolderDialog",
    { id: "f1", name: "Team", parentId: null },
  ],
]) {
  test(`${name}: Cancel stays enabled while the request is out, and the dialog stays open`, async () => {
    ui.configureManaged({ client: pendingClient() });
    const closes = [];
    try {
      await render(
        h(ui[component], {
          target,
          onOpenChange: (open) => closes.push(open),
        }),
      );
      await settle();
      const dialog = dialogOf("alertdialog");
      assert.ok(dialog, `${name} is open`);
      await act(async () => primaryOf(dialog).click());
      await settle();
      assert.equal(
        primaryOf(dialog).getAttribute("aria-busy"),
        "true",
        "the request is out",
      );
      const cancel = cancelOf(dialog);
      assert.equal(cancel.disabled, false, "Cancel is enabled");
      await act(async () => cancel.click());
      await settle();
      assert.deepEqual(closes, [], "the dialog refuses to close while busy");
      assert.ok(dialogOf("alertdialog"), `${name} is still open`);
    } finally {
      await render(null);
      ui.configureManaged({});
    }
  });
}
