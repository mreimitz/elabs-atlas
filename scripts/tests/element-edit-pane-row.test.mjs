// DG-286 M1 against DG-284's landed pane solver (`src/shell/workspace-layout.ts`): the element
// edit modal takes no docked width. Opening and closing it leaves every input of the measured
// row unchanged (the row's width, the support panel beside it, the inspector and the selection),
// so the solver's answer is the same with the modal open and closed, and the modal's own DOM is
// portalled outside the row. It would fail if the modal opened Comments, Details or the
// inspector (the support input and the solved layout change), selected the element, or drew
// itself inside the row instead of over it. Synthetic width; a stand-in ResizeObserver.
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
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.localStorage = window.localStorage;
// What Radix and React Flow read from a browser (events, observers, element classes, frames),
// taken from the same window: every name the window has and Node does not.
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
for (const name of ["Event", "CustomEvent", "EventTarget"])
  globalThis[name] = window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});

const ROW_WIDTH = 1100;
const observers = new Set();
class FakeResizeObserver {
  constructor(callback) {
    this.callback = callback;
  }
  observe() {
    observers.add(this);
  }
  unobserve() {}
  disconnect() {
    observers.delete(this);
  }
}
globalThis.ResizeObserver = FakeResizeObserver;
window.ResizeObserver = FakeResizeObserver;

const m = (
  await runnerImport(`${root}scripts/tests/helpers/element-edit-row-entry.ts`, {
    server: { fs: { strict: false } },
  })
).module;
// The active pack's app themes, from the module the app reads them from.
const { appThemes, LIGHT_THEME } = (
  await runnerImport(`${root}src/themes/app-theme.ts`, {
    server: { fs: { strict: false } },
  })
).module;
const { act, createElement: h } = m;

const path = "architecture/pane-row.yaml";
const SOURCE = `diagram: "1"
title: Shop
direction: LR
nodes:
  - id: api
    title: API # keep this comment
  - id: db
    type: datastore
    title: Orders DB
flows:
  - api -> db: writes
`;

/** The support panel the document workspace passes to the row (as it does on main). */
function Row() {
  const ref = m.useRef(null);
  const commentsOpen = m.useComments((state) => state.panelOpen);
  const detailsOpen = m.useDetailsPanel((state) => state.documentId !== null);
  const support = commentsOpen ? "comments" : detailsOpen ? "details" : null;
  const row = m.useDocumentRow(ref, true, support);
  // The modal's host sits inside the row, as the canvas's menu does: the worst case for width.
  return h(
    "div",
    {
      ref,
      "data-row": "",
      "data-docked": String(row.docked),
      "data-notice": row.notice ?? "",
      "data-support": support ?? "",
    },
    h(
      m.ThemeProvider,
      { themes: appThemes, defaultTheme: LIGHT_THEME, storageKey: "t" },
      h(
        m.TooltipProvider,
        null,
        h("div", { "data-canvas": "" }, h(m.ElementEditHost)),
      ),
    ),
  );
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    for (const observer of observers) observer.callback([]);
  });

test("the edit modal takes no docked width: the solver's inputs and answer are the same open and closed", async () => {
  window.location.hash = m.toHash({ kind: "doc", path });
  m.lensStore.set({ ...m.lensStore.get(), target: "technical", position: 0 });
  m.modeStore.set({ modes: { ...m.modeStore.get().modes, [path]: "edit" } });
  m.diagramActions.load(SOURCE, path);

  const host = document.createElement("div");
  document.body.append(host);
  const view = m.createRoot(host);
  const proto = window.HTMLElement.prototype;
  const original = proto.getBoundingClientRect;
  proto.getBoundingClientRect = function () {
    return this.dataset?.row !== undefined
      ? {
          width: ROW_WIDTH,
          height: 600,
          top: 0,
          left: 0,
          right: ROW_WIDTH,
          bottom: 600,
        }
      : original.call(this);
  };
  const row = () => host.querySelector("[data-row]");
  const modal = () => document.querySelector('[data-slot="element-edit"]');
  const inputs = () => {
    const support = row().dataset.support || null;
    return {
      rowWidth: row().getBoundingClientRect().width,
      support,
      inspectorOpen: m.diagramStore.get().inspectorOpen,
      selectedId: m.diagramStore.get().selectedId,
      docked: row().dataset.docked,
      notice: row().dataset.notice,
      compareFit: m.compareFitStore.get().docked,
      solved: m.solveDocumentRow(ROW_WIDTH, support),
    };
  };
  try {
    await act(async () => view.render(h(Row)));
    await settle();
    const closed = inputs();
    assert.equal(closed.support, null, "no support panel open to start");
    assert.equal(
      closed.solved.support.width,
      0,
      "nothing docked beside the row",
    );
    assert.equal(modal(), null);

    m.openElementEdit({ kind: "element", id: "api" });
    await settle();
    assert.ok(modal(), "the modal is open on the node");
    assert.equal(modal().dataset.editKind, "node");
    assert.equal(
      row().contains(modal()),
      false,
      "the modal is drawn over the workspace, not inside the row",
    );
    const open = inputs();
    assert.deepEqual(
      open,
      closed,
      "open: the solver's inputs and answer are unchanged",
    );
    assert.equal(open.solved.support.width, 0, "zero docked width while open");

    await act(async () =>
      document.querySelector('[data-slot="element-edit-cancel"]').click(),
    );
    await settle();
    assert.equal(modal(), null, "Cancel without changes closes the modal");
    assert.deepEqual(inputs(), closed, "closed again: still unchanged");
    await act(async () => view.unmount());
  } finally {
    proto.getBoundingClientRect = original;
    host.remove();
  }
});
