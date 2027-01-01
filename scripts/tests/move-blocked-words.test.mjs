// What the Move window says when a move is refused because another person's unpublished version
// would become readable: for one item and for several. Every kept version counts and the server
// names no person, so the text states no more than may happen and offers only what always stands.
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import {
  SUBJECT,
  folder,
  managedSession,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
// Every DOM class Node lacks (the role menus' select checks `HTMLFormElement`, the portals
// make a `DocumentFragment`).
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.MutationObserver = window.MutationObserver;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.Event = window.Event;
globalThis.CustomEvent = window.CustomEvent;
globalThis.localStorage = window.localStorage;
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.CSS = { escape: (value) => value };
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
window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

// One module graph: the windows, the store whose client they use and the gate's session context.
const ui = (
  await runnerImport("virtual:move-blocked-test", {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "entry",
        resolveId: (id) =>
          id === "virtual:move-blocked-test" ? "\0move-blocked-test" : null,
        load: (id) =>
          id === "\0move-blocked-test"
            ? [
                `export { MoveDialog, MOVE_LABELS } from "${root}src/managed/move-dialog.tsx";`,
                `export { BatchMoveDialog } from "${root}src/managed/batch-dialogs.tsx";`,
                `export { configureManaged, managedNavStore } from "${root}src/managed/store.ts";`,
                `export { GateSessionProvider } from "${root}src/shell/sign-in-screen.tsx";`,
              ].join("\n")
            : null,
      },
    ],
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const WHY =
  "may show unpublished versions by someone else to people who cannot see them now";
const target = folder({ ownerIds: [SUBJECT], name: "Campaigns" });
const item = (name) => ({
  kind: "document",
  id: `id-${name}`,
  name,
  currentFolderId: null,
});
const blocked = () => ({
  id: "preview-1",
  destinationFolderId: target.id,
  destinationEtag: '"d"',
  sourceEtag: '"s"',
  blockedRestrictedHistory: true,
  broadensAccess: true,
  locksOutDiagramUsers: false,
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
});

after(() => {
  ui.configureManaged({});
  window.close();
});

/** Opens one window, checks the move there and returns what its alert says. */
async function refusalIn(element) {
  const nav = ui.managedNavStore.get();
  ui.managedNavStore.set({
    personal: { status: "ready", area: null, error: null },
    shared: { ...nav.shared, status: "ready", folders: [target] },
    index: { ...nav.index, status: "ready" },
  });
  const asked = [];
  ui.configureManaged({
    client: {
      previewMove: async (kind, id, destination) => {
        asked.push([kind, id, destination]);
        return blocked();
      },
    },
  });
  const mount = window.document.body.appendChild(
    window.document.createElement("div"),
  );
  const reactRoot = createRoot(mount);
  const button = (label) =>
    [...window.document.querySelectorAll("button")].find(
      (each) => each.textContent.trim() === label,
    );
  try {
    await act(async () =>
      reactRoot.render(
        h(ui.GateSessionProvider, { session: managedSession() }, element),
      ),
    );
    if (button(ui.MOVE_LABELS.check))
      await act(async () => button(ui.MOVE_LABELS.check).click());
    const alert = window.document.querySelector(
      '[data-slot="managed-move-preview"] [role="alert"]',
    );
    assert.ok(alert, "the window explains the refusal");
    assert.equal(button(ui.MOVE_LABELS.move).disabled, true);
    return { text: alert.textContent, asked };
  } finally {
    await act(async () => reactRoot.unmount());
    mount.remove();
  }
}

/** No claim that somebody cannot see it, and no advice that may not help. */
function assertTrue(text) {
  assert.ok(text.includes(WHY), text);
  assert.match(text, /Choose another folder/);
  assert.doesNotMatch(text, /publish or|remove|drafts first|would show/i);
}

test("the Move window says why a move is blocked and offers only another folder", async () => {
  const { text } = await refusalIn(
    h(ui.MoveDialog, {
      target: { ...item("Plan"), preview: blocked() },
      onOpenChange() {},
    }),
  );
  assertTrue(text);
});

test("the Move window for several items says the same and names them", async () => {
  const { text, asked } = await refusalIn(
    h(ui.BatchMoveDialog, {
      targets: [item("Plan"), item("Notes")],
      destination: target.id,
      onOpenChange() {},
    }),
  );
  assert.equal(asked.length, 2);
  assertTrue(text);
  assert.ok(text.includes("“Plan”, “Notes”"), text);
});

test("a commit refused after the check gives the same reason", () => {
  assert.ok(ui.MOVE_LABELS.refused.includes(WHY));
});
