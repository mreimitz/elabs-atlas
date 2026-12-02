// DG-484 (RS-38 contract 4 section 6a) with DG-186's Escape contract: the find marks are an app
// layer. Escape closes the topmost open layer only, so a panel opened after the landing closes
// first and the next Escape clears the marks; an open dialog keeps its own Escape. On a story
// route the reader hears Escape on the document before the shell's keymap: its open map and the
// board's selection come first, then the marks, and only then does the reader leave the scene.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
// `CustomEvent`: the tooltip's dismiss layer dispatches one (DG-520); Node has its own.
for (const name of [
  "Element",
  "Node",
  "HTMLElement",
  "Event",
  "KeyboardEvent",
  "CustomEvent",
])
  globalThis[name] = window[name];
globalThis.localStorage = window.localStorage;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.CSS = { escape: (value) => value, supports: () => false };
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
globalThis.matchMedia = window.matchMedia;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
// jsdom draws nothing: every range has one box, on screen.
const box = { top: 0, bottom: 10, left: 0, right: 10, width: 10, height: 10 };
window.Range.prototype.getClientRects = () => [box];
window.Range.prototype.getBoundingClientRect = () => box;

// The story board imports its own CSS (DG-520's tooltip test reaches it); nothing here draws.
const noCss = {
  name: "find-layer-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0find-layer-css" : null),
  load: (id) => (id === "\0find-layer-css" ? "export default '';" : null),
};
const api = (
  await runnerImport(`${root}/scripts/tests/helpers/find-layer-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [noCss],
  })
).module;
const { act, createElement: h, createRoot } = api;

const ID = "11111111-1111-4111-8111-111111111111";
api.setManagedRoutes(true);
window.addEventListener("keydown", api.onShellKeyDown);

/** The asset's pane with the words in it, and the find layer over it, at `hash`. */
function mount(
  hash,
  html = ["<p>The recovery plan.</p>", "<p>Recovery again.</p>"],
) {
  window.location.hash = hash;
  const pane = document.createElement("div");
  pane.id = "diagram-workspace";
  pane.innerHTML = html.join("");
  document.body.append(pane);
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  act(() => reactRoot.render(h(api.FindLayer)));
  return {
    unmount() {
      act(() => reactRoot.unmount());
      host.remove();
      pane.remove();
      // No finding outlives its test: the next one starts from no marks.
      api.findActions.forget(Object.keys(api.findStore.get().byPath));
      window.location.hash = "#home";
    },
  };
}

function escape(target = document.body) {
  const event = new window.KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

/**
 * Whether the find bar shows. A boolean, never the element: a failed assertion prints its
 * values, and printing a jsdom element walks the whole window (the run then never ends).
 */
const bar = () => document.querySelector('[data-slot="find-bar"]') !== null;
const marked = (path) => Boolean(api.findStore.get().byPath[path]);

test("a layer opened after the landing closes first; the next Escape clears the marks", () => {
  const path = api.managedPath(ID);
  const view = mount(`#m/doc/${ID}&find=recovery`);
  try {
    assert.ok(bar(), "the find bar shows");
    assert.equal(
      document.querySelector("[data-find-count]").textContent,
      "1 of 2",
    );
    const closed = [];
    const removePanel = api.registerLayer({
      id: "panel",
      close: () => {
        closed.push("panel");
        removePanel();
      },
    });
    const first = escape();
    assert.deepEqual(closed, ["panel"], "the panel on top closes");
    assert.equal(first.defaultPrevented, true);
    assert.ok(bar(), "the marks stay");
    assert.ok(marked(path));
    assert.match(window.location.hash, /&find=recovery/);

    escape();
    assert.deepEqual(closed, ["panel"], "the panel is not closed twice");
    assert.equal(bar(), false, "the second Escape clears the marks");
    assert.equal(marked(path), false);
    assert.equal(window.location.hash, `#m/doc/${ID}`);
  } finally {
    view.unmount();
  }
});

test("an open dialog keeps Escape; the marks and the layers beneath it stay", () => {
  const path = api.managedPath(ID);
  const view = mount(`#m/doc/${ID}&find=recovery`);
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("data-state", "open");
  document.body.append(dialog);
  try {
    assert.ok(bar());
    escape(dialog);
    assert.ok(bar(), "the marks stay under the dialog");
    assert.ok(marked(path));
    dialog.remove();
    escape();
    assert.equal(bar(), false);
  } finally {
    dialog.remove();
    view.unmount();
  }
});

test("Escape in a field is the field's", () => {
  const path = api.managedPath(ID);
  const view = mount(`#m/doc/${ID}&find=recovery`);
  const field = document.createElement("input");
  document.body.append(field);
  try {
    escape(field);
    assert.ok(bar());
    assert.ok(marked(path));
  } finally {
    field.remove();
    view.unmount();
  }
});

/**
 * The story reader as `scene-view.tsx` wires it: the real `useStoryKeys` on the document, its
 * `close-map` and `overview` keys through `readerEscape`. `state.map` is the open flow.
 */
function Reader({ state }) {
  api.useStoryKeys({
    mode: "reader",
    context: () => ({ mapOpen: state.map }),
    onDirection() {},
    onOther: (op, event) => {
      if (op !== "close-map" && op !== "overview") return false;
      const step = api.readerEscape(op, event, state.map);
      state.steps.push(step);
      if (step === "overlay") return false;
      if (step === "map") state.map = false;
      return;
    },
  });
  return null;
}

function mountReader(state) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  act(() => reactRoot.render(h(Reader, { state })));
  return () => {
    act(() => reactRoot.unmount());
    host.remove();
  };
}

test("on a story with the map open, Escape closes the map first, then the marks, then the reader leaves", () => {
  const view = mount(`#story/${ID}/intro&find=recovery`);
  const state = { map: true, steps: [] };
  const unmountReader = mountReader(state);
  try {
    assert.ok(bar(), "the find bar shows on the story");
    const first = escape();
    assert.equal(state.map, false, "the first Escape closes the map");
    assert.equal(first.defaultPrevented, true);
    assert.ok(bar(), "the marks stay");
    assert.match(window.location.hash, /&find=recovery/);

    escape();
    assert.equal(bar(), false, "the second Escape clears the marks");
    assert.doesNotMatch(window.location.hash, /&find=/);

    escape();
    assert.deepEqual(state.steps, ["map", "layer", "leave"]);
  } finally {
    unmountReader();
    view.unmount();
  }
});

test("on a story with the map closed, the marks clear before the reader leaves", () => {
  const view = mount(`#story/${ID}/intro&find=recovery`);
  const state = { map: false, steps: [] };
  const unmountReader = mountReader(state);
  try {
    assert.ok(bar());
    escape();
    assert.equal(bar(), false, "the first Escape clears the marks");
    assert.deepEqual(state.steps, ["layer"], "the reader does not leave yet");
    escape();
    assert.deepEqual(state.steps, ["layer", "leave"]);
  } finally {
    unmountReader();
    view.unmount();
  }
});

test("on the story board, Escape lets go of the selected scene before it clears the marks", () => {
  const view = mount(`#story/${ID}/intro&find=recovery`);
  let selected = true;
  // The board's listener (`story-board.tsx`, editing rule 4) on the document.
  const onBoardKey = (event) => {
    if (!selected) return;
    if (api.boardSelectionEscape(event, false)) selected = false;
  };
  document.addEventListener("keydown", onBoardKey);
  try {
    assert.ok(bar());
    escape();
    assert.equal(selected, false, "the selection goes first");
    assert.ok(bar(), "the marks stay");
    escape();
    assert.equal(bar(), false, "then the marks clear");
  } finally {
    document.removeEventListener("keydown", onBoardKey);
    view.unmount();
  }
});

// DG-520, owner pass-through ruling 2026-10-25 (`layer-stack.ts`, PASS_THROUGH_OVERLAY): the
// story board's hover tooltip is a resting-pointer card. One Escape closes it and still reaches
// the layer beneath, so the same Escape clears the marks. With no marks it closes the tip only.
function mountBoardTips() {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  act(() =>
    reactRoot.render(
      h(
        api.TooltipProvider,
        { delayDuration: 300 },
        h("button", { type: "button", "data-board-tip": "Play this route" }),
        h(api.BoardTips),
      ),
    ),
  );
  const button = host.querySelector("button");
  return {
    button,
    unmount() {
      act(() => reactRoot.unmount());
      host.remove();
    },
  };
}
/** Whether the board's tip shows. A boolean, for the same reason as `bar`. */
const tip = () => document.querySelector("[data-board-tip-anchor]") !== null;

test("on the story board, one Escape closes the hover tip and clears the marks", () => {
  const view = mount(`#story/${ID}&find=recovery`);
  const board = mountBoardTips();
  try {
    assert.ok(bar(), "the find bar shows on the story board");
    act(() => board.button.focus());
    assert.ok(tip(), "the tip shows on the focused control");
    escape(board.button);
    assert.equal(tip(), false, "the Escape closes the tip");
    assert.equal(bar(), false, "the same Escape clears the marks");
    assert.doesNotMatch(window.location.hash, /&find=/);
  } finally {
    board.unmount();
    view.unmount();
  }
});

test("on the story board without marks, Escape closes the hover tip only", () => {
  const board = mountBoardTips();
  const closed = [];
  const unregister = api.registerLayer({
    id: "panel",
    close: () => {
      closed.push("panel");
      unregister();
    },
  });
  try {
    act(() => board.button.focus());
    assert.ok(tip());
    escape(board.button);
    assert.equal(tip(), false);
    // The ruling: the key still reaches the app's layer beneath the card.
    assert.deepEqual(closed, ["panel"]);
  } finally {
    unregister();
    board.unmount();
  }
});

test("on the board with a selected scene, the tip's Escape lets go of the selection, not the marks", () => {
  const view = mount(`#story/${ID}&find=recovery`);
  const board = mountBoardTips();
  let selected = true;
  // The board's selection listener (`story-board.tsx`, editing rule 4) on the document.
  const onBoardKey = (event) => {
    if (!selected) return;
    if (api.boardSelectionEscape(event, false)) selected = false;
  };
  document.addEventListener("keydown", onBoardKey);
  try {
    act(() => board.button.focus());
    assert.ok(tip());
    escape(board.button);
    assert.equal(tip(), false, "the Escape closes the tip");
    assert.equal(selected, false, "and reaches the selection beneath it");
    assert.ok(bar(), "the selection used it: the marks stay");
    escape(board.button);
    assert.equal(bar(), false, "the next Escape clears the marks");
  } finally {
    document.removeEventListener("keydown", onBoardKey);
    board.unmount();
    view.unmount();
  }
});

test("a landing on a focused element starts at its finding", async () => {
  const view = mount(`#m/doc/${ID}&focus=b&find=recovery`, [
    '<div class="react-flow__node" data-id="a">Recovery</div>',
    '<div class="react-flow__node" data-id="b">Recovery</div>',
  ]);
  try {
    // The landing waits until the asset is still (`LAND_QUIET_MS`, 200 ms).
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    assert.equal(
      document.querySelector("[data-find-count]").textContent,
      "2 of 2",
      "the finding in the focused element b is the current one",
    );
  } finally {
    view.unmount();
  }
});

test("F3 and Shift+F3 still step the findings", () => {
  const view = mount(`#m/doc/${ID}&find=recovery`);
  const count = () => document.querySelector("[data-find-count]").textContent;
  const f3 = (shiftKey = false) =>
    act(() => {
      document.body.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "F3",
          shiftKey,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  try {
    assert.equal(count(), "1 of 2");
    f3();
    assert.equal(count(), "2 of 2");
    f3(true);
    assert.equal(count(), "1 of 2");
  } finally {
    view.unmount();
  }
});
