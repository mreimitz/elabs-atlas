// DG-665: on a phone Comments is an entry of the options menu, and it acts as the toolbar's
// button does: with the marks hidden it shows them and opens the panel; with the marks shown and
// the panel closed it opens the panel and keeps them; with the panel open it hides both.
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const DOC = "11111111-1111-4111-8111-111111111111";

let window;
let React;
let client;
let ui;

before(async () => {
  window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMRect ??= window.DOMRect;
  globalThis.HTMLInputElement ??= window.HTMLInputElement;
  globalThis.localStorage ??= {
    getItem: () => null,
    setItem() {},
    removeItem() {},
  };
  React = await import("react");
  client = await import("react-dom/client");
  ui = (
    await runnerImport("virtual:comments-toggle-test", {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        {
          name: "entry",
          resolveId: (id) =>
            id === "virtual:comments-toggle-test"
              ? "\0comments-toggle-test"
              : null,
          load: (id) =>
            id === "\0comments-toggle-test"
              ? `export { CommentsMenuItem, CommentsToggle } from "${root}src/comments/comments-toggle.tsx";\n` +
                `export { comments } from "${root}src/comments/store.ts";\n` +
                `export { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, TooltipProvider } from "@elabs-ai/components-ui";`
              : null,
        },
      ],
    })
  ).module;
});

after(() => window?.close());

const press = {
  "the toolbar button": {
    element: () => React.createElement(ui.CommentsToggle),
    find: () => window.document.querySelector("[data-slot=comments-toggle]"),
    state: (control) => control.getAttribute("aria-pressed"),
  },
  "the menu entry": {
    element: () =>
      React.createElement(
        ui.DropdownMenu,
        { open: true, modal: false },
        React.createElement(ui.DropdownMenuTrigger, null, "Options"),
        React.createElement(
          ui.DropdownMenuContent,
          null,
          React.createElement(ui.CommentsMenuItem),
        ),
      ),
    find: () => window.document.querySelector("[role=menuitemcheckbox]"),
    state: (control) => control.getAttribute("aria-checked"),
  },
};

const HIDDEN = { visible: false, panelOpen: false };
const CLOSED = { visible: true, panelOpen: false };
const OPEN = { visible: true, panelOpen: true };

/** Presses the control with the store at `from`; the store and the control then say `to`. */
async function pressed({ element, find, state }, from, to) {
  const { comments } = ui;
  comments.store.set({
    ...comments.store.get(),
    host: {
      documentId: DOC,
      subjectId: null,
      moderate: false,
      shownPublication: null,
      assetHash: "#doc/Team/flow.yaml",
    },
    ...from,
  });
  const host = window.document.createElement("div");
  window.document.body.append(host);
  const reactRoot = client.createRoot(host);
  await React.act(async () =>
    reactRoot.render(React.createElement(ui.TooltipProvider, null, element())),
  );
  try {
    assert.equal(state(find()), String(from.visible), "before the press");
    await React.act(async () => find().click());
    const { visible, panelOpen } = comments.store.get();
    assert.deepEqual({ visible, panelOpen }, to);
    assert.equal(state(find()), String(to.visible), "after the press");
  } finally {
    await React.act(async () => reactRoot.unmount());
    host.remove();
  }
}

test("the toolbar button, marks hidden: shows them and opens the panel", () =>
  pressed(press["the toolbar button"], HIDDEN, OPEN));

test("the toolbar button, marks shown, panel closed: opens the panel, the marks stay", () =>
  pressed(press["the toolbar button"], CLOSED, OPEN));

test("the toolbar button, panel open: hides both", () =>
  pressed(press["the toolbar button"], OPEN, HIDDEN));

test("the menu entry, marks hidden: shows them and opens the panel", () =>
  pressed(press["the menu entry"], HIDDEN, OPEN));

test("the menu entry, marks shown, panel closed: opens the panel, the marks stay", () =>
  pressed(press["the menu entry"], CLOSED, OPEN));

test("the menu entry, panel open: hides both", () =>
  pressed(press["the menu entry"], OPEN, HIDDEN));
