/**
 * DG-534 editor core, the camera across Edit and Done. The board view and its editor are two
 * canvases on one page; pressing Edit swaps the first for the second and Done swaps back. A
 * person's pan or zoom in one must still be there in the other (both read the session's camera
 * memory by the document path), and a board never shown before still fits itself.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;
// A page slot of 1200 by 800 pixels, so both canvases fit the board as in the browser.
window.HTMLElement.prototype.getBoundingClientRect = () => ({
  x: 0,
  y: 0,
  left: 0,
  top: 0,
  right: 1200,
  bottom: 800,
  width: 1200,
  height: 800,
});

const { WhiteboardEditor, WhiteboardView } = (
  await runnerImport(`${root}scripts/tests/helpers/whiteboard-canvases.mjs`, {
    server: { fs: { strict: false } },
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const SMALL = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const camera = () =>
  document
    .querySelector('[data-slot="whiteboard-camera"]')
    .getAttribute("data-transform");

async function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () => view.render(element));
  return async () => {
    await act(async () => view.unmount());
    host.remove();
  };
}
const viewOf = (key) =>
  h(WhiteboardView, {
    state: { status: "ready", text: SMALL },
    cameraKey: key,
  });
const editorOf = (key, text = SMALL) =>
  h(WhiteboardEditor, { text, onChange: () => {}, cameraKey: key });

test("a pan in the view is still there in the editor after Edit, and the editor's pan after Done", async () => {
  const key = "/personal/board-a";
  let close = await mount(viewOf(key));
  const fitted = camera();
  assert.match(fitted, /^translate\(/);
  const canvas = document.querySelector('[data-slot="whiteboard-view"]');
  await act(async () => {
    canvas.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
    );
    canvas.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "+", bubbles: true }),
    );
  });
  const moved = camera();
  assert.notEqual(moved, fitted, "the view pans and zooms");
  await close();

  // Edit: the editor opens where the view was.
  close = await mount(editorOf(key));
  assert.equal(camera(), moved, "the editor keeps the view's camera");
  const editor = document.querySelector('[data-slot="whiteboard-editor"]');
  await act(async () => {
    editor.dispatchEvent(
      new window.WheelEvent("wheel", {
        deltaX: 30,
        deltaY: 70,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  const panned = camera();
  assert.notEqual(panned, moved, "the editor pans");
  await close();

  // Done: the view opens where the editor was, on the edited text too.
  close = await mount(
    h(WhiteboardView, {
      state: {
        status: "ready",
        text: SMALL.replace("Ingest review", "Ingest"),
      },
      cameraKey: key,
    }),
  );
  assert.equal(camera(), panned, "the view keeps the editor's camera");
  await close();

  // Another board, never shown: it fits itself (the memory is per board).
  close = await mount(editorOf("/personal/board-b"));
  assert.equal(camera(), fitted, "a new board fits");
  await close();
});

// Carry-over a (DG-534 tools deliverable): only a person's camera is remembered. A board first
// seen empty was fitted to nothing; once it is filled, it must fit its objects, in the view and
// in the editor, instead of reopening on the empty board's camera.
const EMPTY = "title: Empty\nwhiteboard: 1\nobjects: []\n";

test("a board seen empty and filled later fits its objects, in the editor and in the view", async () => {
  let close = await mount(viewOf("/personal/fresh"));
  const filledFit = camera();
  await close();

  // Seen empty in the view, then edited (filled) in the editor.
  close = await mount(
    h(WhiteboardView, {
      state: { status: "ready", text: EMPTY },
      cameraKey: "/personal/empty-a",
    }),
  );
  const emptyFit = camera();
  assert.notEqual(emptyFit, filledFit, "an empty board fits to nothing");
  await close();
  close = await mount(editorOf("/personal/empty-a"));
  assert.equal(camera(), filledFit, "the editor fits the filled board");
  await close();

  // Seen empty in the editor, then read (filled) in the view.
  close = await mount(editorOf("/personal/empty-b", EMPTY));
  await close();
  close = await mount(
    h(WhiteboardView, {
      state: { status: "ready", text: SMALL },
      cameraKey: "/personal/empty-b",
    }),
  );
  assert.equal(camera(), filledFit, "the view fits the filled board");
  await close();
});
