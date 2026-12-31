// DG-207-b: the mark layer on a real React Flow store. It draws nothing while the toggle is off;
// each chip is a button named "Comment <n> by <name>, open|resolved"; focusing one thread raises
// its mark to full ink and dims the others to 30 %; resolved threads draw in pencil grey with a
// struck-through first line; and a pan or zoom moves marks and chips with the drawing.
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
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
// A chip's face watches whether it may move.
globalThis.MutationObserver = window.MutationObserver;
globalThis.localStorage = window.localStorage;
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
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
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

// One module graph, so the layer reads the same context object the test provides.
const { CommentMarkLayer, CommentMarksContext, RESOLVED_INK, personInk } = (
  await runnerImport("virtual:comment-marks-test", {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "entry",
        resolveId: (id) =>
          id === "virtual:comment-marks-test" ? "\0comment-marks-test" : null,
        load: (id) =>
          id === "\0comment-marks-test"
            ? `export { CommentMarkLayer } from "${root}src/comments/marks/mark-layer.tsx";\n` +
              `export { CommentMarksContext } from "${root}src/comments/marks/context.ts";\n` +
              `export { RESOLVED_INK, personInk } from "${root}src/comments/marks/ink.ts";`
            : null,
      },
    ],
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ReactFlowProvider, useStoreApi } = await import("@xyflow/react");

const NODES = [
  { id: "api", position: { x: 100, y: 100 }, width: 160, height: 60, data: {} },
  { id: "db", position: { x: 700, y: 360 }, width: 160, height: 60, data: {} },
];
const thread = (id, number, elementId, extra = {}) => ({
  id,
  number,
  anchor: { kind: "element", elementId },
  authorId: `u-${id}`,
  authorName: number === 1 ? "Ada Lovelace" : "Grace Hopper",
  firstLine: `First line of ${id}`,
  status: "open",
  createdAt: "2026-10-25T10:00:00Z",
  ...extra,
});
const THREADS = [thread("t1", 1, "api"), thread("t2", 2, "db")];

let store;
function Grab() {
  store = useStoreApi();
  return null;
}

async function mount(value) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const render = async (next) =>
    act(async () => {
      reactRoot.render(
        h(
          ReactFlowProvider,
          { initialNodes: NODES, initialWidth: 1200, initialHeight: 800 },
          h(Grab),
          h(
            CommentMarksContext.Provider,
            {
              value: {
                focusedThreadId: null,
                onFocus() {},
                onOpen() {},
                ...next,
              },
            },
            h(CommentMarkLayer),
          ),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
  await render(value);
  return {
    host,
    render,
    unmount: () => act(() => reactRoot.unmount()),
  };
}

const markOf = (host, id) =>
  host.querySelector(`[data-comment-mark][data-thread="${id}"]`);
const chipOf = (host, id) =>
  host.querySelector(`[data-comment-chip][data-thread="${id}"]`);

test("the toggle off, or no threads, draws nothing", async () => {
  const off = await mount({ threads: THREADS, visible: false });
  assert.equal(off.host.querySelector("[data-slot=comment-marks]"), null);
  await off.render({ threads: [], visible: true });
  assert.equal(off.host.querySelector("[data-slot=comment-marks]"), null);
  await off.unmount();
});

test("each thread gets a mark and a named chip; a click opens it", async () => {
  const opened = [];
  const view = await mount({
    threads: THREADS,
    visible: true,
    onOpen: (id) => opened.push(id),
  });
  const layer = view.host.querySelector("[data-slot=comment-marks]");
  assert.equal(layer.getAttribute("data-diagram-export"), "exclude");
  assert.equal(markOf(view.host, "t1").getAttribute("data-mark-kind"), "arrow");
  assert.equal(markOf(view.host, "t1").getAttribute("opacity"), "0.9");
  const chip = chipOf(view.host, "t2");
  assert.equal(chip.tagName, "BUTTON");
  assert.equal(
    chip.getAttribute("aria-label"),
    "Comment 2 by Grace Hopper, open",
  );
  // The mark draws in its author's ink, the colour their avatar has everywhere (owner
  // decision 2026-10-29), and the chip's face shows the same.
  assert.equal(
    markOf(view.host, "t1").getAttribute("stroke"),
    personInk("u-t1"),
  );
  assert.equal(
    chipOf(view.host, "t1")
      .querySelector('[data-slot="person-avatar"]')
      .getAttribute("data-ink"),
    personInk("u-t1"),
  );
  await act(async () => chip.click());
  assert.deepEqual(opened, ["t2"]);
  await view.unmount();
});

test("focusing one thread raises its mark to full ink with a second pass and dims the rest", async () => {
  const view = await mount({
    threads: THREADS,
    visible: true,
    focusedThreadId: "t1",
  });
  const focused = markOf(view.host, "t1");
  assert.equal(focused.getAttribute("data-mark-state"), "focused");
  assert.equal(focused.getAttribute("opacity"), "1");
  assert.ok(focused.querySelector("[data-mark-pass=second]"));
  const other = markOf(view.host, "t2");
  assert.equal(other.getAttribute("data-mark-state"), "dimmed");
  assert.equal(other.getAttribute("opacity"), "0.3");
  assert.equal(other.querySelector("[data-mark-pass=second]"), null);
  assert.ok(chipOf(view.host, "t1").hasAttribute("data-focused"));
  await view.unmount();
});

test("a focused thread that is not drawn dims no mark", async () => {
  const view = await mount({
    threads: [THREADS[0], thread("t2", 2, "db", { status: "resolved" })],
    visible: true,
    focusedThreadId: "gone",
  });
  const open = markOf(view.host, "t1");
  assert.equal(open.getAttribute("data-mark-state"), "rest");
  const resolved = markOf(view.host, "t2");
  assert.equal(resolved.getAttribute("data-mark-state"), "rest");
  assert.equal(resolved.getAttribute("opacity"), "0.35");
  await view.unmount();
});

test("a resolved thread is pencil grey at 35 % and its chip strikes the first line", async () => {
  const view = await mount({
    threads: [THREADS[0], thread("t2", 2, "db", { status: "resolved" })],
    visible: true,
  });
  const resolved = markOf(view.host, "t2");
  assert.equal(resolved.getAttribute("stroke"), RESOLVED_INK);
  assert.equal(resolved.getAttribute("opacity"), "0.35");
  const chip = chipOf(view.host, "t2");
  assert.equal(
    chip.getAttribute("aria-label"),
    "Comment 2 by Grace Hopper, resolved",
  );
  assert.ok(chip.querySelector(".line-through"));
  await view.unmount();
});

test("a pan and zoom move the marks and chips with the drawing", async () => {
  const value = { threads: THREADS, visible: true };
  const view = await mount(value);
  const before = markOf(view.host, "t1")
    .querySelector("path")
    .getAttribute("d");
  const chipBefore = chipOf(view.host, "t1").style.left;
  await act(async () => {
    store.setState({ transform: [120, 40, 1.5] });
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
  const after = markOf(view.host, "t1").querySelector("path").getAttribute("d");
  assert.notEqual(after, before);
  assert.notEqual(chipOf(view.host, "t1").style.left, chipBefore);
  await act(async () => {
    store.setState({ transform: [0, 0, 1] });
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
  assert.equal(
    markOf(view.host, "t1").querySelector("path").getAttribute("d"),
    before,
    "back to the same strokes",
  );
  await view.unmount();
});
