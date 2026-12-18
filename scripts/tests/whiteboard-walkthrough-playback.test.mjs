/**
 * DG-539: playing a whiteboard's walkthrough in the reader and in the editor's preview. The camera
 * shows each step's own place exactly, moving it by hand leaves that place without leaving the
 * step, "Back to step" returns, a link to a step opens on it, and the keys play only while the
 * board, its bar or nothing has the focus.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import { stepCamera } from "../../src/spec/whiteboard-steps.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ENTRY = "virtual:whiteboard-walkthrough-playback-test";
const SIZE = { width: 1000, height: 600 };
const text = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const { board } = loadWhiteboard(text);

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
  // Everything is as big as the board's place, and motion is reduced: the camera cuts.
  window.HTMLElement.prototype.getBoundingClientRect = () => ({
    ...SIZE,
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: SIZE.width,
    bottom: SIZE.height,
    toJSON() {},
  });
  for (const [name, size] of [
    ["clientWidth", SIZE.width],
    ["clientHeight", SIZE.height],
  ])
    Object.defineProperty(window.HTMLElement.prototype, name, {
      configurable: true,
      get: () => size,
    });
  window.matchMedia = (query) => ({
    matches: query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  });
  globalThis.matchMedia = window.matchMedia;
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
                `export { WhiteboardEditor, outlineOpen } from "${root}src/whiteboard/editor/whiteboard-editor.tsx";`,
                `export { WhiteboardView } from "${root}src/whiteboard/whiteboard-view.tsx";`,
                `export { BoardPageContext } from "${root}src/whiteboard/board-page.ts";`,
                `export { stageTransform, transformAttribute } from "${root}src/whiteboard/view-transform.ts";`,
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

async function mount(element) {
  const host = document.createElement("div");
  document.getElementById("root").replaceChildren(host);
  const reactRoot = client.createRoot(host);
  await React.act(async () => reactRoot.render(element));
  return () => React.act(async () => reactRoot.unmount());
}
const view = (props = {}) =>
  React.createElement(m.WhiteboardView, {
    state: { status: "ready", text },
    ...props,
  });
const slot = (name) => document.querySelector(`[data-slot="${name}"]`);
const camera = () =>
  [...document.querySelectorAll('[data-slot="whiteboard-camera"]')]
    .at(-1)
    .getAttribute("data-transform");
const cameraOf = (index) =>
  m.transformAttribute(
    m.stageTransform(
      stepCamera(board, board.steps[index]),
      SIZE.width,
      SIZE.height,
    ),
  );
const position = () => slot("whiteboard-walk-position").textContent;
async function click(element) {
  await React.act(async () => element.click());
}
async function press(target, key) {
  const event = new window.KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
  });
  await React.act(async () => target.dispatchEvent(event));
  return event.defaultPrevented;
}
async function pointer(type, x, y, pointerType = "touch") {
  const event = new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, "pointerId", { value: 1 });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  await React.act(async () => slot("whiteboard-view").dispatchEvent(event));
}
async function finger(from, to) {
  await pointer("pointerdown", ...from);
  await pointer("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  await pointer("pointermove", ...to);
  await pointer("pointerup", ...to);
}

test("the bar plays the steps, each at its own camera, and goes back before the first", async () => {
  const unmount = await mount(view());
  const home = camera();
  const next = slot("whiteboard-walk-next");
  const previous = slot("whiteboard-walk-previous");
  assert.equal(position(), "3 steps");
  assert.equal(previous.getAttribute("aria-disabled"), "true");
  await click(next);
  assert.equal(position(), "Step 1 of 3");
  assert.equal(
    slot("whiteboard-walk-title").textContent,
    "Where requests enter",
  );
  assert.equal(
    slot("whiteboard-walk-caption").textContent,
    "The ingest API takes every write.",
  );
  assert.equal(camera(), cameraOf(0));
  await click(next);
  assert.equal(slot("whiteboard-walk-title").textContent, "Hot path");
  assert.equal(camera(), cameraOf(1));
  await click(next);
  assert.equal(camera(), cameraOf(2));
  assert.equal(next.getAttribute("aria-disabled"), "true");
  await click(next);
  assert.equal(position(), "Step 3 of 3", "the last step stays");
  await click(previous);
  await click(previous);
  await click(previous);
  assert.equal(position(), "3 steps");
  assert.equal(camera(), home, "the whole board again");
  await unmount();
});

test("keys play while the board or nothing has focus, never while another control has it", async () => {
  const unmount = await mount(
    React.createElement(
      "div",
      null,
      React.createElement("input", { id: "other" }),
      view(),
    ),
  );
  const canvas = slot("whiteboard-view");
  assert.equal(
    await press(document.getElementById("other"), "PageDown"),
    false,
  );
  assert.equal(position(), "3 steps");
  assert.equal(await press(document.body, " "), true);
  assert.equal(position(), "Step 1 of 3");
  await press(canvas, "ArrowRight");
  assert.equal(position(), "Step 2 of 3");
  assert.equal(camera(), cameraOf(1), "the arrow did not pan as well");
  await press(canvas, "ArrowLeft");
  await press(canvas, "End");
  assert.equal(position(), "Step 3 of 3");
  await press(canvas, "Home");
  assert.equal(position(), "Step 1 of 3");
  // A button that has focus keeps the key that presses it.
  assert.equal(await press(slot("whiteboard-walk-next"), " "), false);
  assert.equal(position(), "Step 1 of 3");
  await unmount();
});

test("moving the board leaves the step's camera, not the step; Back to step returns", async () => {
  const unmount = await mount(view());
  const canvas = slot("whiteboard-view");
  await press(canvas, "PageDown");
  assert.equal(slot("whiteboard-walk-back"), null);
  await press(canvas, "ArrowDown");
  assert.equal(position(), "Step 1 of 3");
  assert.notEqual(camera(), cameraOf(0));
  const moved = camera();
  await press(canvas, "ArrowRight");
  assert.equal(position(), "Step 1 of 3", "the arrows pan while exploring");
  assert.notEqual(camera(), moved);
  await click(slot("whiteboard-walk-back"));
  assert.equal(camera(), cameraOf(0));
  assert.equal(slot("whiteboard-walk-back"), null);
  assert.equal(document.activeElement, canvas);
  await press(canvas, "+");
  await press(canvas, "Escape");
  assert.equal(camera(), cameraOf(0), "Escape goes back as well");
  await press(canvas, "+");
  await press(canvas, "PageDown");
  assert.equal(camera(), cameraOf(1), "Next goes on from where one left");
  await unmount();
});

test("a finger across a step turns it, a short one does not, one along the board explores", async () => {
  const unmount = await mount(view());
  await finger([500, 300], [300, 310]);
  assert.equal(position(), "3 steps", "on the overview a finger pans");
  await press(slot("whiteboard-view"), "PageDown");
  await finger([500, 300], [300, 310]);
  assert.equal(position(), "Step 2 of 3");
  assert.equal(camera(), cameraOf(1));
  await finger([300, 300], [500, 310]);
  assert.equal(position(), "Step 1 of 3");
  await finger([300, 300], [325, 300]);
  assert.equal(position(), "Step 1 of 3");
  assert.equal(camera(), cameraOf(0));
  await finger([300, 300], [310, 450]);
  assert.equal(position(), "Step 1 of 3");
  assert.ok(slot("whiteboard-walk-back"));
  await unmount();
});

test("a link to a step opens the walkthrough on it, without the highlight of a place", async () => {
  let arrived = 0;
  const page = {
    path: "doc",
    scope: { type: "step", id: "st-2" },
    onArrived: () => void arrived++,
  };
  const unmount = await mount(
    React.createElement(m.BoardPageContext.Provider, { value: page }, view()),
  );
  assert.equal(position(), "Step 2 of 3");
  assert.equal(camera(), cameraOf(1));
  assert.equal(slot("whiteboard-place-highlight"), null);
  assert.ok(arrived > 0);
  await unmount();
});

test("a board without steps has no bar, and its keys stay its own", async () => {
  const plain = text.slice(0, text.indexOf("steps:"));
  const unmount = await mount(
    view({ state: { status: "ready", text: plain } }),
  );
  assert.ok(slot("whiteboard-view"));
  assert.equal(slot("whiteboard-walk"), null);
  assert.equal(await press(slot("whiteboard-view"), "PageDown"), false);
  await unmount();
});

test("the editor's preview plays from the chosen step and Escape returns to its button", async () => {
  const changes = [];
  let controller;
  const unmount = await mount(
    React.createElement(m.WhiteboardEditor, {
      text,
      onChange: (next) => changes.push(next),
      onReady: (made) => {
        controller = made;
      },
    }),
  );
  await React.act(async () => m.outlineOpen.set(true));
  const tab = slot("whiteboard-walkthrough-tab");
  await React.act(async () => {
    tab.dispatchEvent(
      new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
    );
    tab.focus();
  });
  await React.act(async () => controller.walk.select("st-2"));
  await click(slot("whiteboard-walkthrough-preview"));
  assert.ok(slot("whiteboard-preview"));
  assert.equal(position(), "Step 2 of 3");
  assert.equal(camera(), cameraOf(1));
  const stage = slot("whiteboard-view");
  assert.equal(document.activeElement, stage);
  assert.ok(slot("whiteboard-editor-pane").hasAttribute("inert"));
  await press(stage, "ArrowDown");
  await press(stage, "Escape");
  assert.ok(
    slot("whiteboard-preview"),
    "the first Escape goes back to the step",
  );
  await press(stage, "Escape");
  assert.equal(slot("whiteboard-preview"), null);
  assert.equal(document.activeElement, slot("whiteboard-walkthrough-preview"));
  assert.deepEqual(changes, [], "playing writes nothing");
  await unmount();
});
