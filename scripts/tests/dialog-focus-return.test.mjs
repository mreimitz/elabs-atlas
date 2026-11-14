/**
 * DG-189 wave C3: a dialog opened from a menu item or a button that may be gone has no
 * `DialogTrigger`, so Radix would drop focus to the page on close. The migrated dialogs hand
 * focus back themselves. Checked here on the real components: the catalog folder tree's
 * "New catalog folder" dialog (opened from a folder's actions menu) returns focus to that
 * folder's actions button, and the embed inspector's "Promote to Image asset" dialog returns
 * focus to the source editor.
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
const { NewCatalogFolderDialog } = await load(
  "src/catalog/catalog-folder-tree.tsx",
);
const { DirectiveInspector } = await load(
  "src/managed/authoring/directive-inspector.tsx",
);
const { useState } = await import("react");

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
  });
const click = (element) =>
  act(async () => {
    element.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, button: 0 }),
    );
  });
const buttonNamed = (scope, name) =>
  [...scope.querySelectorAll("button")].find(
    (button) => button.textContent.trim() === name,
  );

const host = document.createElement("div");
document.body.append(host);
const tree = createRoot(host);
after(() => tree.unmount());

test("closing the menu-opened New catalog folder dialog hands focus back to its folder-actions button", async () => {
  const path = "catalog/aws";
  const opener = document.createElement("button");
  opener.setAttribute("aria-label", `Folder actions for ${path}`);
  document.body.append(opener);
  // The tree's own wiring: the menu item sets parent and openedFrom; closing clears parent.
  function Harness() {
    const [parent, setParent] = useState(path);
    return h(NewCatalogFolderDialog, {
      parent,
      openedFrom: path,
      onOpenChange: (open) => {
        if (!open) setParent(null);
      },
      onCreate: async () => undefined,
    });
  }
  await act(async () => {
    tree.render(h(Harness));
  });
  await settle();
  const dialog = document.querySelector('[role="dialog"]');
  assert.ok(dialog, "the dialog is open");
  assert.match(dialog.textContent, /New catalog folder/);
  assert.notEqual(document.activeElement, opener);
  await click(buttonNamed(dialog, "Cancel"));
  await settle();
  await settle();
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(document.activeElement, opener);
  opener.remove();
  await act(async () => {
    tree.render(null);
  });
});

/** An editor stub with the caret on `body`'s `caret` offset; it counts `focus()` calls. */
function stubEditor(body, caret) {
  const lineStarts = [0];
  for (let i = 0; i < body.length; i++)
    if (body[i] === "\n") lineStarts.push(i + 1);
  const positionAt = (offset) => {
    let line = lineStarts.length;
    while (lineStarts[line - 1] > offset) line--;
    return { lineNumber: line, column: offset - lineStarts[line - 1] + 1 };
  };
  const listener = () => ({ dispose() {} });
  const editor = {
    focused: 0,
    getModel: () => ({
      getValue: () => body,
      getOffsetAt: ({ lineNumber, column }) =>
        lineStarts[lineNumber - 1] + column - 1,
      getPositionAt: positionAt,
    }),
    getPosition: () => positionAt(caret),
    onDidChangeCursorPosition: listener,
    onDidChangeModelContent: listener,
    onDidChangeModel: listener,
    pushUndoStop: () => true,
    executeEdits: () => true,
    focus() {
      editor.focused += 1;
    },
  };
  return editor;
}

test("closing the inspector's Promote to Image asset dialog hands focus back to the editor", async () => {
  const asset = "00000000-0000-4000-8000-000000000805";
  const body = `# T\n\n![Logo](asset:${asset})\n`;
  const editor = stubEditor(body, body.indexOf("Logo"));
  await act(async () => {
    tree.render(
      h(DirectiveInspector, {
        editor,
        readOnly: false,
        references: null,
        documentId: "00000000-0000-4000-8000-000000000806",
      }),
    );
  });
  await settle();
  const promote = buttonNamed(document.body, "Promote to Image asset");
  assert.ok(promote, "the inspector offers promote");
  promote.focus();
  await click(promote);
  await settle();
  const dialog = document.querySelector('[data-slot="image-promote"]');
  assert.ok(dialog, "the promote dialog is open");
  assert.equal(editor.focused, 0);
  await click(buttonNamed(dialog, "Cancel"));
  await settle();
  await settle();
  assert.equal(document.querySelector('[data-slot="image-promote"]'), null);
  assert.equal(editor.focused, 1, "focus goes back to the editor");
});
