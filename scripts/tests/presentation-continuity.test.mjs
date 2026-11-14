// DG-285 (RS-24 "Motion and continuity", A16): presenting keeps the camera the person left the
// workspace with, and leaving restores it; a camera still at its fit is not handed over, so
// both canvases fit their own pane. The canvases are separate mounts, so the hook is mounted,
// unmounted and mounted again in JSDOM as the document workspace swaps them, under StrictMode.
// The user-paused flow is one preference for every canvas, so a switch keeps it. The camera
// landing on screen is measured by the hosted walk.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM(
  "<!doctype html><html><head></head><body></body></html>",
  { pretendToBeVisual: true, url: "http://localhost/#m/doc/a" },
);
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
for (const name of ["Event", "CustomEvent", "EventTarget"])
  globalThis[name] = window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
window.matchMedia = (query) => ({
  matches: false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;

const m = (
  await runnerImport(
    `${root}scripts/tests/helpers/presentation-continuity-entry.ts`,
    { server: { fs: { strict: false } } },
  )
).module;
const { act, createElement: h } = m;
const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));

/**
 * Mount one canvas's hook, as the technical canvas does: `camera` is the store's transform,
 * `moved` whether it is off its fit. Returns a handle to make it ready and to unmount it.
 */
async function canvas({ presenting, camera, moved, path = "a" }) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = m.createRoot(host);
  const applied = [];
  let store;
  function Hook({ ready }) {
    store = m.useStoreApi();
    m.usePresentationCamera({
      lens: "technical",
      ready,
      path,
      presenting,
      disabled: false,
      moved: () => moved,
      onApplied: () => applied.push(store.getState().width),
    });
    return null;
  }
  const render = (ready) =>
    act(async () =>
      view.render(
        h(m.StrictMode, null, h(m.ReactFlowProvider, null, h(Hook, { ready }))),
      ),
    );
  await render(false);
  await act(async () =>
    store.setState({ width: 1000, height: 600, transform: camera }),
  );
  return {
    applied,
    ready: () => render(true),
    async leave(hash) {
      window.location.hash = hash;
      await act(async () => view.unmount());
      host.remove();
      await settle();
    },
  };
}

test("the camera centre and the viewport that restores it agree on any pane", () => {
  const centre = m.cameraCentre([-200, 100, 0.5], 1000, 600);
  assert.deepEqual(centre, { x: 1400, y: 400, zoom: 0.5 });
  assert.deepEqual(m.viewportAt(centre, 1000, 600), {
    x: -200,
    y: 100,
    zoom: 0.5,
  });
  // A larger presentation pane: the same point under its middle, at the same zoom.
  const wide = m.viewportAt(centre, 1600, 900);
  assert.equal((800 - wide.x) / wide.zoom, 1400);
  assert.equal((450 - wide.y) / wide.zoom, 400);
});

test("the handover runs enter, shown, return and ends", () => {
  const camera = { x: 1, y: 2, zoom: 1.5 };
  let state = m.leaveCanvas(null, {
    path: "a",
    presenting: false,
    entering: true,
    settled: true,
    camera,
  });
  assert.equal(state.phase, "enter");
  let next = m.arriveCanvas(state, { path: "a", presenting: true });
  assert.deepEqual(next.apply, camera, "presenting takes the camera");
  state = m.leaveCanvas(next.state, {
    path: "a",
    presenting: true,
    entering: false,
    settled: true,
    camera: null,
  });
  assert.equal(state.phase, "return");
  next = m.arriveCanvas(state, { path: "a", presenting: false });
  assert.deepEqual(next.apply, camera, "the workspace gets it back");
  assert.equal(next.state, null);
  // Another document, or a canvas that was still at its fit, takes nothing.
  assert.deepEqual(
    m.arriveCanvas(
      { ...camera, path: "a", phase: "enter" },
      { path: "b", presenting: true },
    ),
    { apply: null, state: null },
  );
  assert.equal(
    m.leaveCanvas(null, {
      path: "a",
      presenting: false,
      entering: true,
      settled: true,
      camera: null,
    }),
    null,
  );
  assert.equal(
    m.leaveCanvas(null, {
      path: "a",
      presenting: false,
      entering: false,
      settled: true,
      camera,
    }),
    null,
    "closing a document hands nothing over",
  );
});

test("a moved workspace camera is kept into presenting and restored on return", async () => {
  const workspace = await canvas({
    presenting: false,
    camera: [-200, 100, 0.5],
    moved: true,
  });
  await workspace.ready();
  assert.equal(m.currentCameraHandoff("technical"), null, "nothing yet");
  await workspace.leave("#m/doc/a&present");
  assert.deepEqual(m.currentCameraHandoff("technical"), {
    x: 1400,
    y: 400,
    zoom: 0.5,
    path: "a",
    phase: "enter",
  });

  const show = await canvas({
    presenting: true,
    camera: [0, 0, 1],
    moved: false,
  });
  assert.equal(
    m.currentCameraHandoff("technical")?.phase,
    "enter",
    "a StrictMode remount drops nothing",
  );
  await show.ready();
  assert.equal(show.applied.length, 1, "the presentation took the camera");
  assert.equal(m.currentCameraHandoff("technical").phase, "shown");
  await show.leave("#m/doc/a");
  assert.equal(m.currentCameraHandoff("technical").phase, "return");

  const back = await canvas({
    presenting: false,
    camera: [0, 0, 1],
    moved: false,
  });
  await back.ready();
  assert.equal(back.applied.length, 1, "the workspace camera came back");
  assert.equal(m.currentCameraHandoff("technical"), null);
  await back.leave("#m/doc/a");
});

test("a canvas that goes away before it settled leaves the handover to its next mount", () => {
  const camera = { x: 1, y: 2, zoom: 1.5 };
  const enter = { ...camera, path: "a", phase: "enter" };
  // The presentation canvas mounted again before its first layout, still presenting.
  assert.deepEqual(
    m.leaveCanvas(enter, {
      path: "a",
      presenting: true,
      entering: true,
      settled: false,
      camera: null,
    }),
    enter,
  );
  // The workspace canvas mounted again before its first layout, back from presenting.
  const back = { ...camera, path: "a", phase: "return" };
  assert.deepEqual(
    m.leaveCanvas(back, {
      path: "a",
      presenting: false,
      entering: false,
      settled: false,
      camera: null,
    }),
    back,
  );
  // Leaving the presentation before it settled still returns the camera.
  assert.equal(
    m.leaveCanvas(enter, {
      path: "a",
      presenting: true,
      entering: false,
      settled: false,
      camera: null,
    }).phase,
    "return",
  );
  // Another document's canvas takes nothing.
  assert.equal(
    m.leaveCanvas(enter, {
      path: "b",
      presenting: true,
      entering: true,
      settled: false,
      camera: null,
    }),
    null,
  );
});

test("a presentation canvas mounted again before it settled still takes the camera", async () => {
  // DG-310 remounts the page shell around presenting: the presentation canvas can mount and
  // go away before its first layout settled, and the mount that settles takes the camera.
  const workspace = await canvas({
    presenting: false,
    camera: [-200, 100, 0.5],
    moved: true,
  });
  await workspace.ready();
  await workspace.leave("#m/doc/a&present");
  assert.equal(m.currentCameraHandoff("technical")?.phase, "enter");

  const early = await canvas({
    presenting: true,
    camera: [0, 0, 1],
    moved: false,
  });
  await early.leave("#m/doc/a&present");
  assert.equal(
    m.currentCameraHandoff("technical")?.phase,
    "enter",
    "an unsettled presentation canvas leaves the handover alone",
  );

  const show = await canvas({
    presenting: true,
    camera: [0, 0, 1],
    moved: false,
  });
  await show.ready();
  assert.equal(show.applied.length, 1, "the presentation took the camera");
  await show.leave("#m/doc/a");
  assert.equal(m.currentCameraHandoff("technical")?.phase, "return");

  const earlyBack = await canvas({
    presenting: false,
    camera: [0, 0, 1],
    moved: false,
  });
  await earlyBack.leave("#m/doc/a");
  const back = await canvas({
    presenting: false,
    camera: [0, 0, 1],
    moved: false,
  });
  await back.ready();
  assert.equal(back.applied.length, 1, "the workspace camera came back");
  assert.equal(m.currentCameraHandoff("technical"), null);
  await back.leave("#m/doc/a");
});

test("a camera still at its fit lets the presentation fit its own pane", async () => {
  const workspace = await canvas({
    presenting: false,
    camera: [10, 10, 1],
    moved: false,
  });
  await workspace.ready();
  await workspace.leave("#m/doc/a&present");
  assert.equal(m.currentCameraHandoff("technical"), null);
  const show = await canvas({
    presenting: true,
    camera: [0, 0, 1],
    moved: false,
  });
  await show.ready();
  assert.equal(show.applied.length, 0);
  await show.leave("#m/doc/a");
});

test("a paused flow stays paused for every canvas and across a reload", async () => {
  localStorage.clear();
  const seen = [];
  function Reader({ tag }) {
    seen.push([tag, m.useParticlePreference().paused]);
    return h(m.FlowAnimationControl);
  }
  const host = document.createElement("div");
  document.body.append(host);
  const view = m.createRoot(host);
  await act(async () =>
    view.render(h("div", null, h(Reader, { tag: "workspace" }))),
  );
  assert.ok(host.querySelector('button[aria-label="Pause flow animation"]'));
  await act(async () => m.toggleParticles());
  assert.equal(localStorage.getItem("atlas-flow-animation-paused"), "true");
  // The presentation (or the other lens) mounts afresh and reads the same preference.
  await act(async () =>
    view.render(h("div", null, h(Reader, { tag: "presentation" }))),
  );
  assert.deepEqual(seen.at(-1), ["presentation", true]);
  assert.ok(host.querySelector('button[aria-label="Resume flow animation"]'));
  await act(async () => m.toggleParticles());
  await act(async () => view.unmount());
  host.remove();
  localStorage.clear();
});
