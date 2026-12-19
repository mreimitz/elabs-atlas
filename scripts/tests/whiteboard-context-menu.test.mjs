/**
 * DG-534: the whiteboard's context menu, on the real editor under jsdom, with the canvas's and the
 * document's own actions registered as in the app.
 *
 * - The board's targets (object, selection, canvas) take only the board's entries; a diagram or
 *   document target never takes one, and a board target never takes theirs.
 * - The entries are the product call's: on an object or selection Edit text, Duplicate, Delete,
 *   Group / Ungroup, Bring forward, Send backward, Bring to front, Send to back, Lock; on a
 *   locked object Unlock alone; on empty canvas the quick menu (DG-536): what can be pasted and
 *   added, then Select all and Fit board.
 * - Each keyed entry shows its keymap shortcut and runs the key's command: the same text, one
 *   history step. Lock and Unlock are one step each.
 * - A right-click, Shift+F10 and the Menu key open it; Escape closes it and focus is back on the
 *   canvas; Edit text from the menu leaves the caret in the text field. The read-only view has
 *   no board menu.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { group, updateObjects } from "../../src/spec/whiteboard-edit.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ENTRY = "virtual:whiteboard-context-menu-test";

let window;
let React;
let client;
let m;
let server;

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
  globalThis.HTMLTextAreaElement ??= window.HTMLTextAreaElement;
  globalThis.HTMLFormElement ??= window.HTMLFormElement;
  globalThis.performance ??= window.performance;
  React = await import("react");
  client = await import("react-dom/client");
  server = await ssrTestServer(root, {
    plugins: [
      {
        name: "entry",
        resolveId: (id) => (id === ENTRY ? `\0${ENTRY}` : null),
        load: (id) =>
          id === `\0${ENTRY}`
            ? [
                `export { WhiteboardEditor } from "${root}src/whiteboard/editor/whiteboard-editor.tsx";`,
                `export { exportCalls } from "board-export-dialog-stub";`,
                `export { WhiteboardView } from "${root}src/whiteboard/whiteboard-view.tsx";`,
                `export { BOARD_MENU, menuShortcut } from "${root}src/whiteboard/editor/editor-labels.ts";`,
                `export { contextActionsFor } from "${root}src/interaction/context-actions.ts";`,
                `export { PointContextMenu } from "${root}src/interaction/context-menu-entries.tsx";`,
                `export { SHORTCUTS } from "${root}src/shell/keymap.ts";`,
                // The canvas's and the document's actions are registered too, as in the app.
                `import "${root}src/interaction/context-menu.tsx";`,
                `import "${root}src/interaction/document-context-menu.tsx";`,
              ].join("\n")
            : null,
      },
      {
        // The export dialog draws board previews jsdom cannot; the stub records each open.
        name: "board-export-dialog-stub",
        enforce: "pre",
        resolveId: (id) =>
          id === "board-export-dialog-stub" ||
          /\/board-export-dialog(\.tsx)?$/.test(id)
            ? "\0board-export-dialog-stub"
            : null,
        load: (id) =>
          id === "\0board-export-dialog-stub"
            ? [
                "export const exportCalls = [];",
                "export function openBoardExportDialog(boardId, selection = [], opener) { exportCalls.push({ boardId, selection: [...selection], opener }); }",
                "export function useNarrowBoard() { return false; }",
                "export function BoardExportDialog() { return null; }",
                "export const boardExportOpened = () => null;",
              ].join("\n")
            : null,
      },
      {
        name: "no-chart-renderer",
        enforce: "pre",
        resolveId: (id) =>
          /chart-spec-view(\.tsx)?$/.test(id) ? "\0no-renderer" : null,
        load: (id) =>
          id === "\0no-renderer"
            ? "export default function ChartSpecView() { return null; }"
            : null,
      },
      {
        name: "no-css",
        enforce: "pre",
        resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
        load: (id) => (id === "\0no-css" ? "export default {}" : null),
      },
    ],
  });
  m = await server.ssrLoadModule(ENTRY);
});

after(async () => {
  await server?.close();
  window?.close();
});

const wait = (ms) =>
  React.act(() => new Promise((resolve) => setTimeout(resolve, ms)));

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
/** wb-small with `n2` and `t-note` grouped as `g-pair` and `n3` locked. */
function fixtureText() {
  const grouped = group(small, ["n2", "t-note"], { id: "g-pair" });
  assert.ok(grouped.ok);
  const locked = updateObjects(grouped.text, [
    { id: "n3", set: { locked: true } },
  ]);
  assert.ok(locked.ok);
  return locked.text;
}
const START = fixtureText();

// Board points (jsdom draws nothing: the canvas sits at 0, 0 and the camera at identity).
const N1 = { x: -100, y: 0 };
const S_API = { x: 180, y: 100 };
const N3 = { x: 1060, y: 60 };
const EMPTY = { x: 600, y: 700 };

/** The editor with its text kept in a state, as a page keeps it. */
async function mount(text = START) {
  document.getElementById("root").innerHTML = "";
  const host = document.createElement("div");
  document.getElementById("root").append(host);
  const changes = [];
  let controller = null;
  function Page() {
    const [value, setValue] = React.useState(text);
    return React.createElement(m.WhiteboardEditor, {
      text: value,
      title: "Ingest review",
      onChange: (next) => {
        changes.push(next);
        setValue(next);
      },
      onReady: (made) => {
        controller = made;
      },
    });
  }
  const reactRoot = client.createRoot(host);
  await React.act(async () => reactRoot.render(React.createElement(Page)));
  const canvas = document.querySelector('[data-slot="whiteboard-editor"]');
  assert.ok(canvas && controller, "the editor mounts");
  return {
    canvas,
    controller,
    changes,
    unmount: () => React.act(async () => reactRoot.unmount()),
  };
}

const menu = () =>
  document.querySelector('[data-slot="whiteboard-context-menu"]');
const header = () =>
  document.querySelector('[data-slot="whiteboard-context-header"]')
    ?.textContent;
const entries = () =>
  [
    ...document.querySelectorAll(
      '[data-slot="whiteboard-context-menu"] [data-menu-entry]',
    ),
  ].map((el) => el.getAttribute("data-menu-entry"));

async function rightClick(element, at) {
  const event = new window.MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    button: 2,
    clientX: at.x,
    clientY: at.y,
  });
  await React.act(async () => {
    element.dispatchEvent(event);
  });
  await wait(30);
  return event.defaultPrevented;
}

async function press(target, key, init = {}) {
  const event = new window.KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  await React.act(async () => {
    target.dispatchEvent(event);
  });
  await wait(30);
  return event.defaultPrevented;
}

async function choose(id) {
  const item = menu()?.querySelector(`[data-menu-entry="${id}"]`);
  assert.ok(item, `the menu offers ${id}`);
  await React.act(async () => item.click());
  await wait(30);
}

const OBJECT_ENTRIES = [
  "board-edit-text",
  "board-use-as-value",
  "board-copy",
  "board-duplicate",
  "board-delete",
  "board-forward",
  "board-backward",
  "board-front",
  "board-back",
  "board-lock",
  "board-paste",
  "board-paste-stickies",
];

test("a right-click on an object opens its menu with the product call's entries and their keys; the read-only view has none", async () => {
  const { canvas, controller, unmount } = await mount();
  assert.equal(
    await rightClick(canvas, N1),
    true,
    "the browser's menu is held back",
  );
  assert.ok(menu(), "the board menu opens");
  assert.equal(menu().getAttribute("data-target-kind"), "board-object");
  assert.equal(header(), "Latency budget is 200 ms");
  assert.deepEqual(controller.store.getSelection(), ["n1"], "it selects n1");
  assert.deepEqual(entries(), OBJECT_ENTRIES);
  // Each keyed entry shows its key as the keymap lists it.
  for (const entry of m.BOARD_MENU.filter((e) => e.keys)) {
    const item = menu().querySelector(
      `[data-menu-entry="board-${entry.command}"]`,
    );
    if (!item) continue;
    assert.ok(
      item.textContent.endsWith(m.menuShortcut(entry.keys)),
      `${entry.command} shows ${m.menuShortcut(entry.keys)}: ${item.textContent}`,
    );
  }
  await press(document.activeElement ?? document.body, "Escape");
  assert.equal(menu(), null, "Escape closes the menu");
  assert.equal(document.activeElement, canvas, "focus is back on the canvas");
  await unmount();

  // The read-only view of the same board has no board menu.
  document.getElementById("root").innerHTML = "";
  const host = document.createElement("div");
  document.getElementById("root").append(host);
  const reactRoot = client.createRoot(host);
  await React.act(async () =>
    reactRoot.render(
      React.createElement(m.WhiteboardView, {
        state: { status: "ready", text: START },
      }),
    ),
  );
  const view = document.querySelector('[data-slot="whiteboard-view"]');
  assert.ok(view);
  assert.equal(await rightClick(view, N1), false, "the browser's menu stays");
  view.focus();
  await press(view, "F10", { shiftKey: true });
  assert.equal(menu(), null);
  assert.equal(document.querySelector("[data-menu-entry]"), null);
  await React.act(async () => reactRoot.unmount());
});

test("a selection, a group, a locked object and empty canvas each offer their own entries", async () => {
  const { canvas, controller, unmount } = await mount();
  // Two objects: Group, not Edit text.
  controller.select(["n1", "s-api"]);
  await rightClick(canvas, S_API);
  assert.equal(menu().getAttribute("data-target-kind"), "board-selection");
  assert.equal(header(), "2 selected");
  assert.deepEqual(entries(), [
    "board-copy",
    "board-duplicate",
    "board-delete",
    "board-group",
    "board-forward",
    "board-backward",
    "board-front",
    "board-back",
    "board-tidy",
    "board-line-style",
    "board-lock",
    "board-paste",
    "board-paste-stickies",
  ]);
  await press(document.activeElement, "Escape");

  // A group: Ungroup.
  await rightClick(canvas, { x: 150, y: 250 });
  assert.deepEqual(controller.store.getSelection(), ["g-pair"]);
  assert.ok(entries().includes("board-ungroup"));
  assert.ok(!entries().includes("board-group"));
  assert.ok(!entries().includes("board-edit-text"));
  await press(document.activeElement, "Escape");

  // A locked object: Unlock alone, and the selection is untouched.
  controller.select([]);
  await rightClick(canvas, N3);
  assert.equal(header(), "Retention 30 days");
  assert.deepEqual(entries(), ["board-unlock"]);
  assert.deepEqual(controller.store.getSelection(), []);
  await press(document.activeElement, "Escape");

  // Empty canvas.
  await rightClick(canvas, EMPTY);
  assert.equal(menu().getAttribute("data-target-kind"), "board-canvas");
  assert.equal(header(), "Whiteboard");
  assert.deepEqual(entries(), [
    "board-paste",
    "board-paste-stickies",
    "board-add-sticky",
    "board-add-text",
    "board-shape",
    "board-add-frame",
    "board-select-all",
    "board-fit",
  ]);
  await press(document.activeElement, "Escape");
  await unmount();
});

test("board entries reach only board targets; diagram and document entries never reach a board", async () => {
  const board = {
    kind: "board-object",
    label: "Note",
    board: { applies: () => true, run: () => {} },
  };
  const ids = (target) =>
    m.contextActionsFor(target).flatMap((g) => g.actions.map((a) => a.id));
  const boardIds = ids(board);
  assert.ok(boardIds.length > 0);
  assert.ok(
    boardIds.every((id) => id.startsWith("board-")),
    `a board target takes only board entries: ${boardIds}`,
  );
  const others = [
    { kind: "node", id: "api", label: "API" },
    { kind: "sheet", label: "Sheet" },
    { kind: "zone", id: "z", label: "Zone" },
    { kind: "block", label: "Block", range: { from: 1, to: 2 } },
    { kind: "selection", label: "Selection", range: { from: 1, to: 2 } },
  ];
  for (const target of others)
    assert.ok(
      !ids(target).some((id) => id.startsWith("board-")),
      `${target.kind} takes no board entry`,
    );
  // A board target without its surface (a read-only board) takes nothing at all.
  assert.deepEqual(ids({ kind: "board-canvas", label: "Whiteboard" }), []);
});

test("each keyed entry runs the key's command: the same text, one history step", async () => {
  const keyed = m.BOARD_MENU.filter(
    // These write nothing (DG-537: "open-asset" is tested with the Atlas assets; DG-536: the two
    // pastes are tested in whiteboard-paste-menu; DG-542: copy in whiteboard-copy-paste).
    (e) =>
      e.keys &&
      ![
        "copy",
        "edit-text",
        "open-asset",
        "select-all",
        "fit",
        "tidy",
        "paste",
        "paste-stickies",
      ].includes(e.command),
  );
  assert.deepEqual(
    keyed.map((e) => e.command),
    [
      "duplicate",
      "delete",
      "group",
      "ungroup",
      "forward",
      "backward",
      "front",
      "back",
    ],
  );
  for (const entry of keyed) {
    const selection =
      entry.command === "group"
        ? ["n1", "s-api"]
        : entry.command === "ungroup"
          ? ["g-pair"]
          : ["s-api"];
    // By key.
    const byKey = await mount();
    byKey.controller.select(selection);
    const mod = entry.keys.includes("Mod");
    const key = entry.keys.at(-1);
    await press(byKey.canvas, key.length === 1 ? key.toLowerCase() : key, {
      metaKey: mod,
      ctrlKey: false,
      shiftKey: entry.keys.includes("Shift"),
    });
    assert.equal(byKey.changes.length, 1, `${entry.command} by key`);
    const keyed = byKey.changes[0];
    await byKey.unmount();
    // By menu.
    const byMenu = await mount();
    byMenu.controller.select(selection);
    byMenu.canvas.focus();
    await press(byMenu.canvas, "F10", { shiftKey: true });
    await choose(`board-${entry.command}`);
    assert.equal(byMenu.changes.length, 1, `${entry.command} is one step`);
    assert.equal(
      byMenu.changes[0],
      keyed,
      `${entry.command} writes the key's text`,
    );
    assert.equal(document.activeElement, byMenu.canvas);
    byMenu.controller.undo();
    assert.equal(
      byMenu.controller.store.text,
      START,
      `${entry.command} undoes in one`,
    );
    await byMenu.unmount();
  }
});

test("Tidy opens its preview from the context menu without writing", async () => {
  const { canvas, controller, changes, unmount } = await mount();
  try {
    controller.select(["n1", "s-api"]);
    await rightClick(canvas, S_API);
    await choose("board-tidy");
    assert.equal(menu(), null);
    assert.equal(
      document.querySelectorAll('[data-slot="whiteboard-tidy-ghost"]').length,
      2,
    );
    assert.equal(changes.length, 0);
  } finally {
    await unmount();
  }
});

test("the keyboard context menu opens the existing line style controls", async () => {
  const { canvas, controller, changes, unmount } = await mount();
  try {
    await React.act(async () => controller.select(["s-api"]));
    canvas.focus();
    await press(canvas, "F10", { shiftKey: true });
    const entry = menu().querySelector('[data-menu-entry="board-line-style"]');
    assert.equal(entry?.textContent, "Line style…");
    entry.focus();
    await press(entry, "Enter");
    const stroke = document.querySelector(
      '[aria-label="Line style"][role="dialog"]',
    );
    assert.ok(stroke);
    assert.ok(document.activeElement.matches("[data-stroke-line]"));
    assert.equal(changes.length, 0);
    const clean = stroke.querySelector('[data-stroke-line="clean"]');
    await React.act(async () => clean.click());
    assert.equal(changes.length, 1);
    assert.match(changes[0], /line: clean/);
  } finally {
    await unmount();
  }
});

test("Lock and Unlock are one step each; Select all and Fit run the keys' commands", async () => {
  const { canvas, controller, changes, unmount } = await mount();
  await rightClick(canvas, S_API);
  await choose("board-lock");
  assert.equal(changes.length, 1);
  assert.match(changes[0], /id: s-api\n[\s\S]*?locked: true/);
  assert.deepEqual(
    controller.store.getSelection(),
    [],
    "a locked object is not selected",
  );
  await rightClick(canvas, S_API);
  assert.deepEqual(entries(), ["board-unlock"]);
  await choose("board-unlock");
  assert.equal(changes.length, 2);
  assert.equal(
    controller.store.text,
    START,
    "unlocked, the text is the start's",
  );
  assert.deepEqual(controller.store.getSelection(), ["s-api"]);
  controller.undo();
  controller.undo();
  assert.equal(controller.store.text, START);

  const written = changes.length;
  await rightClick(canvas, EMPTY);
  await choose("board-select-all");
  assert.equal(
    controller.store.getSelection().length,
    10,
    "every unlocked unit",
  );
  assert.equal(changes.length, written, "selecting writes nothing");
  await unmount();
});

test("Sticky note places a note where the menu opened and leaves the caret in it", async () => {
  const { canvas, controller, changes, unmount } = await mount();
  await rightClick(canvas, EMPTY);
  await choose("board-add-sticky");
  assert.equal(changes.length, 1, "one step");
  const added = controller.store.board.objects.at(-1);
  assert.equal(added.type, "sticky");
  assert.ok(
    added.box.x <= EMPTY.x && added.box.x + added.box.w >= EMPTY.x,
    "the note covers the point",
  );
  await wait(30);
  const field = document.querySelector('[data-slot="whiteboard-text-field"]');
  assert.ok(field, "the text field opens");
  assert.equal(document.activeElement, field, "the caret is in the note");
  await unmount();
});

test("Edit text from the menu opens the object's text field with the caret in it", async () => {
  const { canvas, unmount } = await mount();
  await rightClick(canvas, N1);
  await choose("board-edit-text");
  await wait(30);
  assert.equal(menu(), null);
  const field = document.querySelector('[data-slot="whiteboard-text-field"]');
  assert.ok(field, "the text field opens");
  assert.equal(field.value ?? field.textContent, "Latency budget is 200 ms");
  assert.equal(document.activeElement, field);
  await unmount();
});

test("Shift+F10 and the Menu key open the selection's menu, else the board's; modifiers leave them alone", async () => {
  const { canvas, controller, unmount } = await mount();
  canvas.focus();
  assert.equal(await press(canvas, "F10", { shiftKey: true }), true);
  assert.equal(menu().getAttribute("data-target-kind"), "board-canvas");
  await press(document.activeElement, "Escape");
  assert.equal(document.activeElement, canvas);

  controller.select(["s-api"]);
  assert.equal(await press(canvas, "ContextMenu"), true);
  assert.equal(menu().getAttribute("data-target-kind"), "board-object");
  assert.equal(header(), "Ingest API");
  assert.deepEqual(controller.store.getSelection(), ["s-api"]);
  await press(document.activeElement, "Escape");

  assert.equal(await press(canvas, "F10"), false, "F10 alone is not the menu");
  assert.equal(menu(), null);
  assert.equal(
    await press(canvas, "F10", { shiftKey: true, metaKey: true }),
    false,
  );
  assert.equal(menu(), null);
  await unmount();
});

test("the browser's own long-press menu after a touch is held back and opens no board menu", async () => {
  const { canvas, unmount } = await mount();
  const down = new window.MouseEvent("pointerdown", {
    bubbles: true,
    cancelable: true,
    clientX: EMPTY.x,
    clientY: EMPTY.y,
    button: 0,
  });
  Object.defineProperty(down, "pointerType", { value: "touch" });
  Object.defineProperty(down, "pointerId", { value: 4 });
  await React.act(async () => canvas.dispatchEvent(down));
  assert.equal(await rightClick(canvas, EMPTY), true);
  assert.equal(
    menu(),
    null,
    "only the editor's own 500 ms long-press opens it",
  );
  await unmount();
});

test("a finger resting 500 ms on the canvas opens the board menu at that point", async () => {
  const { canvas, controller, changes, unmount } = await mount();
  const touch = (type) => {
    const event = new window.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: N1.x,
      clientY: N1.y,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
    });
    Object.defineProperty(event, "pointerType", { value: "touch" });
    Object.defineProperty(event, "pointerId", { value: 6 });
    return event;
  };
  await React.act(async () => canvas.dispatchEvent(touch("pointerdown")));
  await wait(300);
  assert.equal(menu(), null, "not yet at 300 ms");
  await wait(300);
  assert.ok(menu(), "open after 500 ms");
  assert.equal(menu().getAttribute("data-target-kind"), "board-object");
  assert.equal(header(), "Latency budget is 200 ms");
  await React.act(async () => canvas.dispatchEvent(touch("pointerup")));
  assert.equal(changes.length, 0);
  assert.deepEqual(controller.store.getSelection(), ["n1"]);
  await press(document.activeElement, "Escape");
  await unmount();
});

test("the menu's shortcuts are the keymap's keys, drawn for Mac and other platforms", () => {
  const byId = new Map(m.SHORTCUTS.map((s) => [s.id, s]));
  for (const entry of m.BOARD_MENU.filter((e) => e.keys)) {
    const listed = byId.get(entry.keymap);
    assert.ok(listed, `${entry.keymap} is in the keymap`);
    assert.deepEqual(entry.keys, listed.keys, entry.command);
  }
  assert.equal(m.menuShortcut(["Mod", "Shift", "G"], true), "⌘⇧G");
  assert.equal(m.menuShortcut(["Mod", "Shift", "G"], false), "Ctrl+Shift+G");
  assert.equal(m.menuShortcut(["Mod", "]"], true), "⌘]");
  assert.equal(m.menuShortcut(["Delete"], false), "Delete");
});

/** Stands in `platform` for `navigator.platform` while `run` runs. */
async function onPlatform(platform, run) {
  const had = Object.getOwnPropertyDescriptor(navigator, "platform");
  Object.defineProperty(navigator, "platform", {
    value: platform,
    configurable: true,
  });
  try {
    await run();
  } finally {
    if (had) Object.defineProperty(navigator, "platform", had);
    else delete navigator.platform;
  }
}

function mouse(type, at, init = {}) {
  const event = new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: at.x,
    clientY: at.y,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
    ...init,
  });
  Object.defineProperty(event, "pointerType", { value: "mouse" });
  Object.defineProperty(event, "pointerId", { value: 1 });
  return event;
}

test("on a Mac, Control+click on a selected object keeps the selection and opens the menu of all of it", async () => {
  const THREE = ["n1", "s-api", "s-db"];
  await onPlatform("MacIntel", async () => {
    const { canvas, controller, changes, unmount } = await mount();
    await React.act(async () => controller.select(THREE));
    await React.act(async () => {
      canvas.dispatchEvent(mouse("pointerdown", N1, { ctrlKey: true }));
      canvas.dispatchEvent(mouse("pointerup", N1, { ctrlKey: true }));
    });
    assert.deepEqual(
      controller.store.getSelection(),
      THREE,
      "the press leaves the selection as it was",
    );
    assert.equal(await rightClick(canvas, N1), true);
    assert.ok(menu(), "the board menu opens");
    assert.equal(menu().getAttribute("data-target-kind"), "board-selection");
    assert.deepEqual(controller.store.getSelection(), THREE);
    await press(document.activeElement, "Escape");
    assert.equal(changes.length, 0);
    await unmount();
  });
  // Elsewhere Control is Mod: Control+click still takes the object out of the selection.
  await onPlatform("Win32", async () => {
    const { canvas, controller, unmount } = await mount();
    await React.act(async () => controller.select(THREE));
    await React.act(async () => {
      canvas.dispatchEvent(mouse("pointerdown", N1, { ctrlKey: true }));
      canvas.dispatchEvent(mouse("pointerup", N1, { ctrlKey: true }));
    });
    assert.deepEqual(controller.store.getSelection(), ["s-api", "s-db"]);
    await unmount();
  });
});

test("the board menu's rows reach 44 px on a touch screen; a diagram menu's rows keep their height", async () => {
  const { canvas, unmount } = await mount();
  await rightClick(canvas, N1);
  const rows = [...menu().querySelectorAll("[data-menu-entry]")];
  assert.ok(rows.length > 0);
  for (const row of rows)
    assert.match(
      row.className,
      /(^| )pointer-coarse:min-h-11( |$)/,
      `${row.getAttribute("data-menu-entry")} is 44 px on touch`,
    );
  await press(document.activeElement, "Escape");
  await unmount();

  // The same menu on a diagram's sheet (the canvas's "Mark an area…") keeps its rows.
  document.getElementById("root").innerHTML = "";
  const host = document.createElement("div");
  document.getElementById("root").append(host);
  const handle = React.createRef();
  const reactRoot = client.createRoot(host);
  await React.act(async () =>
    reactRoot.render(
      React.createElement(m.PointContextMenu, {
        handle,
        slot: "diagram-test-menu",
        headerSlot: "diagram-test-header",
      }),
    ),
  );
  await React.act(async () => {
    assert.equal(
      handle.current.openAt({ kind: "sheet", label: "Sheet" }, 10, 10),
      true,
    );
  });
  await wait(30);
  const diagramRows = [
    ...document.querySelectorAll(
      '[data-slot="diagram-test-menu"] [data-menu-entry]',
    ),
  ];
  assert.ok(diagramRows.length > 0, "the diagram menu has rows");
  for (const row of diagramRows) assert.doesNotMatch(row.className, /min-h-11/);
  await React.act(async () => reactRoot.unmount());
});

test("the menu's keys follow the shell's one platform check, read when drawn", async () => {
  await onPlatform("MacIntel", async () => {
    assert.equal(m.menuShortcut(["Mod", "D"]), "⌘D");
  });
  await onPlatform("Win32", async () => {
    assert.equal(m.menuShortcut(["Mod", "D"]), "Ctrl+D");
  });
  // One check: the editor's words import the shell's, and hold no copy of it.
  const labels = readFileSync(
    new URL("../../src/whiteboard/editor/editor-labels.ts", import.meta.url),
    "utf8",
  );
  assert.match(
    labels,
    /import \{ isMacPlatform \} from "\.\.\/\.\.\/shell\/keymap"/,
  );
  assert.doesNotMatch(labels, /navigator/);
});

test("Export… from the menu names the canvas as the control focus returns to when the dialog closes", async () => {
  m.exportCalls.length = 0;
  document.getElementById("root").innerHTML = "";
  const host = document.createElement("div");
  document.getElementById("root").append(host);
  const boardId = "b-export-focus";
  const reactRoot = client.createRoot(host);
  await React.act(async () =>
    reactRoot.render(
      React.createElement(m.WhiteboardEditor, {
        text: START,
        title: "Ingest review",
        boardId,
        onChange: () => {},
      }),
    ),
  );
  const canvas = document.querySelector('[data-slot="whiteboard-editor"]');
  assert.ok(canvas, "the editor mounts");
  await rightClick(canvas, N1);
  await choose("board-export");
  assert.equal(m.exportCalls.length, 1, "the dialog is asked to open once");
  const [call] = m.exportCalls;
  assert.equal(call.boardId, boardId);
  // The menu row that was chosen is gone once the dialog closes, so the dialog needs the canvas.
  // Compared as a description: a failed equal on two DOM nodes prints the whole document.
  const named = (element) =>
    element
      ? `${element.tagName.toLowerCase()}[data-slot=${element.getAttribute("data-slot")}]`
      : String(element);
  assert.equal(
    call.opener === canvas ? "the canvas" : named(call.opener),
    "the canvas",
    "the canvas is the opener, not the vanished menu row",
  );
  await React.act(async () => reactRoot.unmount());
});
