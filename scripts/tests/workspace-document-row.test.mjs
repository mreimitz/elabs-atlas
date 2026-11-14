// DG-284 (RS-24 §"Pane policy", acceptance A01/A02): the document row as measured decides
// whether Compare's two panes fit; when they do not, the layout controls describe what is drawn
// (the editor, with Write and Preview as alternates) and the stored choice is kept, so Compare
// comes back by itself with the room. Synthetic widths; a stand-in ResizeObserver.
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

// The row's width, and the observers watching it.
let rowWidth = 1400;
const observers = new Set();
class FakeResizeObserver {
  constructor(callback) {
    this.callback = callback;
  }
  observe() {
    observers.add(this);
  }
  disconnect() {
    observers.delete(this);
  }
}
globalThis.ResizeObserver = FakeResizeObserver;
window.ResizeObserver = FakeResizeObserver;

const m = (
  await runnerImport(`${root}scripts/tests/helpers/workspace-row-entry.ts`, {
    server: { fs: { strict: false } },
  })
).module;
const { act, createElement: h } = m;

function Row({ support }) {
  const ref = m.useRef(null);
  const row = m.useDocumentRow(ref, true, support);
  return h(
    "div",
    {
      ref,
      "data-docked": String(row.docked),
      "data-notice": row.notice ?? "",
    },
    h(m.TooltipProvider, null, h(m.DocumentViewControls, { edit: true })),
  );
}

const resize = async (width) => {
  rowWidth = width;
  await act(async () => {
    for (const observer of observers) observer.callback([]);
  });
};

test("Compare that does not fit is drawn and offered as Write; it comes back with the room", async () => {
  m.editorModeActions.setLayout("split");
  const host = document.createElement("div");
  document.body.append(host);
  const view = m.createRoot(host);
  const proto = window.HTMLElement.prototype;
  const original = proto.getBoundingClientRect;
  proto.getBoundingClientRect = function () {
    return this.dataset?.docked !== undefined
      ? {
          width: rowWidth,
          height: 600,
          top: 0,
          left: 0,
          right: rowWidth,
          bottom: 600,
        }
      : original.call(this);
  };
  try {
    await act(async () => view.render(h(Row, { support: null })));
    const row = () => host.querySelector("[data-docked]");
    const layouts = () =>
      [...host.querySelectorAll("[data-layout]")].map((item) => [
        item.dataset.layout,
        item.getAttribute("aria-checked") ?? item.getAttribute("aria-pressed"),
      ]);
    assert.equal(row().dataset.docked, "true", "1400 px: two 699 px panes");
    assert.deepEqual(layouts(), [
      ["editor", "false"],
      ["split", "true"],
      ["result", "false"],
    ]);

    await resize(1000);
    assert.equal(row().dataset.docked, "false", "1000 px: two panes under 540");
    assert.equal(m.compareFitStore.get().docked, false);
    assert.deepEqual(
      layouts(),
      [
        ["editor", "true"],
        ["result", "false"],
      ],
      "the selector describes the editor alone, Preview its alternate",
    );
    assert.equal(row().dataset.notice, "", "hidden for width alone: no notice");

    await resize(1100);
    assert.equal(row().dataset.docked, "false", "back only with 32 px spare");
    await resize(1113);
    assert.equal(row().dataset.docked, "true", "the stored Compare returns");

    // Comments open beside a 910 px row: the preview gives way, and says why.
    await resize(910);
    await act(async () => view.render(h(Row, { support: "comments" })));
    assert.equal(row().dataset.docked, "false");
    assert.equal(
      row().dataset.notice,
      "Preview is hidden while comments are open.",
    );
    await act(async () => view.unmount());
    assert.equal(
      m.compareFitStore.get().docked,
      true,
      "no workspace on screen: nothing narrows the controls",
    );
  } finally {
    proto.getBoundingClientRect = original;
    host.remove();
  }
});
