/**
 * DG-193: the block handle's menu from the keyboard, on the visual editor's React surface under
 * jsdom. Tab in the text focuses the menu button of the caret's block (no new control: the
 * handle's own button); Enter or Space opens the menu, Escape closes it and gives the focus back
 * to the button, and a choice acts on the caret's block. A Tab the editor takes (a list item
 * indents) stays the editor's.
 *
 * DG-194: on a touch screen a long press on a block hands the block plugin the pointer move a
 * hovering mouse makes there (which shows the handle); a mouse press, a short touch or one that
 * drifts does not. jsdom has no layout, so where the plugin then places the bar is the hosted
 * proof's (`toolbarsWalk`, its touch round).
 */
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));

let window;
let React;
let client;
let editor;

before(async () => {
  window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // The fixed toolbar measures its row; jsdom has no layout to observe.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // jsdom has no PointerEvent: a mouse event with a pointer type stands in for it.
  globalThis.PointerEvent ??= class PointerEvent extends window.MouseEvent {
    constructor(type, init = {}) {
      super(type, init);
      this.pointerType = init.pointerType ?? "";
      this.isPrimary = init.isPrimary ?? false;
    }
  };
  // The bubble's anchor reports a DOMRect, which jsdom does not define.
  globalThis.DOMRect ??=
    window.DOMRect ??
    class DOMRect {
      constructor(x = 0, y = 0, width = 0, height = 0) {
        Object.assign(this, { x, y, width, height, left: x, top: y });
        this.right = x + width;
        this.bottom = y + height;
      }
    };
  React = await import("react");
  client = await import("react-dom/client");
  editor = (
    await runnerImport("virtual:block-handle-keyboard-test", {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        {
          name: "entry",
          resolveId: (id) =>
            id === "virtual:block-handle-keyboard-test"
              ? "\0block-handle-keyboard-test"
              : null,
          load: (id) =>
            id === "\0block-handle-keyboard-test"
              ? `export * from "${root}src/document-editor/visual-editor.tsx";\n` +
                `export { flushAuthoring } from "${root}src/state/authoring-flush.ts";`
              : null,
        },
        {
          name: "no-css",
          enforce: "pre",
          resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
          load: (id) => (id === "\0no-css" ? "export default {}" : null),
        },
      ],
    })
  ).module;
});

after(() => window?.close());

const wait = (ms) =>
  React.act(() => new Promise((resolve) => setTimeout(resolve, ms)));

async function mount(value) {
  const host = document.getElementById("root");
  host.innerHTML = "";
  const changes = [];
  const reactRoot = client.createRoot(host);
  await React.act(async () => {
    reactRoot.render(
      React.createElement(editor.VisualEditor, {
        value,
        onChange: (next) => changes.push(next),
        readOnly: false,
      }),
    );
  });
  for (
    let i = 0;
    i < 50 && !host.querySelector('[data-slot="atlas-block-menu-button"]');
    i++
  )
    await wait(20);
  return {
    host,
    changes,
    unmount: () => React.act(async () => reactRoot.unmount()),
  };
}

/** Puts the caret into the text `text` and focuses the editor. */
function caretIn(host, text) {
  const pm = host.querySelector(".ProseMirror");
  const node = [...pm.querySelectorAll("p, li, h1, h2")].find(
    (el) => el.textContent === text,
  );
  assert.ok(node, `no block reads ${text}`);
  pm.focus();
  const range = document.createRange();
  range.setStart(node.firstChild ?? node, 1);
  range.collapse(true);
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  document.dispatchEvent(new window.Event("selectionchange"));
  return pm;
}

/** A key pressed on `target`; whether something took it (its default prevented). */
async function press(target, key, init = {}) {
  let taken = false;
  await React.act(async () => {
    const event = new window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    target.dispatchEvent(event);
    taken = event.defaultPrevented;
  });
  await wait(30);
  return taken;
}

const menu = () => document.querySelector('[data-slot="atlas-block-menu"]');

test("Tab reaches the caret's block's handle; Enter opens its menu and Escape returns to it", async () => {
  const { host, changes, unmount } = await mount(
    "# Title\n\nFirst line.\n\nSecond line.\n",
  );
  const button = host.querySelector('[data-slot="atlas-block-menu-button"]');
  const bar = host.querySelector('[data-slot="atlas-block-handle-bar"]');
  const pm = caretIn(host, "Second line.");
  await wait(30);

  assert.equal(await press(pm, "Tab"), true, "Tab is the handle's");
  assert.equal(document.activeElement, button);
  assert.equal(bar.dataset.show, "true");
  assert.equal(button.getAttribute("aria-label"), "Paragraph: actions");

  await press(button, "Enter");
  assert.ok(menu(), "Enter opens the menu");
  await press(document.activeElement, "Escape");
  assert.equal(menu(), null, "Escape closes it");
  assert.equal(document.activeElement, button, "and the button has the focus");

  // Space opens it too; Duplicate acts on the caret's block.
  await press(button, " ");
  const duplicate = [...menu().querySelectorAll('[role="menuitem"]')].find(
    (item) => item.textContent.startsWith("Duplicate"),
  );
  await React.act(async () => duplicate.click());
  await wait(300);
  assert.equal(menu(), null);
  const paragraphs = [...pm.querySelectorAll("p")].map((p) => p.textContent);
  assert.deepEqual(paragraphs, ["First line.", "Second line.", "Second line."]);
  assert.ok(changes.length > 0);
  await unmount();
});

test("Shift+Tab from the handle goes back to the text, and a list item's Tab still indents", async () => {
  const { host, unmount } = await mount("Intro.\n\n- one\n- two\n");
  const button = host.querySelector('[data-slot="atlas-block-menu-button"]');
  const bar = host.querySelector('[data-slot="atlas-block-handle-bar"]');
  let pm = caretIn(host, "Intro.");
  await wait(30);
  await press(pm, "Tab");
  assert.equal(document.activeElement, button);
  // The browser moves the focus back; the bar goes with it.
  await React.act(async () => pm.focus());
  await wait(30);
  assert.equal(bar.dataset.show, "false");

  pm = caretIn(host, "two");
  await wait(30);
  assert.equal(await press(pm, "Tab"), true);
  assert.notEqual(document.activeElement, button, "the list item took it");
  assert.equal(pm.querySelectorAll("li li").length, 1);
  await unmount();
});

/** Pointer moves that reach the editor, with where and from what they came. */
function recordMoves(pm) {
  const moves = [];
  pm.addEventListener("pointermove", (event) =>
    moves.push({
      x: event.clientX,
      y: event.clientY,
      type: event.pointerType,
    }),
  );
  return moves;
}

function pointer(target, type, init) {
  target.dispatchEvent(
    new globalThis.PointerEvent(type, {
      bubbles: true,
      isPrimary: true,
      ...init,
    }),
  );
}

test("a long touch press on a block hands the block plugin a hover there; a mouse press does not", async () => {
  const { host, unmount } = await mount("First line.\n\nSecond line.\n");
  const pm = host.querySelector(".ProseMirror");
  const block = pm.querySelectorAll("p")[1];
  const moves = recordMoves(pm);

  pointer(block, "pointerdown", {
    pointerType: "touch",
    clientX: 40,
    clientY: 60,
  });
  await wait(300);
  assert.equal(moves.length, 0, "not yet: a press shorter than a long one");
  await wait(300);
  assert.deepEqual(moves, [{ x: 40, y: 60, type: "touch" }]);
  pointer(block, "pointerup", {
    pointerType: "touch",
    clientX: 40,
    clientY: 60,
  });

  // A mouse is never timed: hovering is what shows its handle.
  moves.length = 0;
  pointer(block, "pointerdown", {
    pointerType: "mouse",
    clientX: 40,
    clientY: 60,
  });
  await wait(700);
  assert.deepEqual(moves, []);
  pointer(block, "pointerup", {
    pointerType: "mouse",
    clientX: 40,
    clientY: 60,
  });

  // A short touch (a tap) and one that drifts (a scroll) show nothing.
  pointer(block, "pointerdown", {
    pointerType: "touch",
    clientX: 40,
    clientY: 60,
  });
  await wait(100);
  pointer(block, "pointerup", {
    pointerType: "touch",
    clientX: 40,
    clientY: 60,
  });
  pointer(block, "pointerdown", {
    pointerType: "touch",
    clientX: 40,
    clientY: 60,
  });
  pointer(block, "pointermove", {
    pointerType: "touch",
    clientX: 40,
    clientY: 90,
  });
  moves.length = 0;
  await wait(700);
  assert.deepEqual(moves, []);
  await unmount();
});

test("DG-194: Cmd/Ctrl+K in the text opens the link popover, as the Link tool's hint says", async () => {
  const { host, unmount } = await mount("Some linked words.\n");
  const pm = host.querySelector(".ProseMirror");
  const text = pm.querySelector("p").firstChild;
  pm.focus();
  const range = document.createRange();
  range.setStart(text, 5);
  range.setEnd(text, 11);
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  document.dispatchEvent(new window.Event("selectionchange"));
  await wait(30);
  const popover = () =>
    document.querySelector('[data-slot="atlas-link-popover"]');
  assert.equal(popover(), null);
  assert.equal(
    await press(pm, "k", { ctrlKey: true }),
    true,
    "the key is taken",
  );
  assert.ok(popover(), "the link popover is open");
  await unmount();
});
