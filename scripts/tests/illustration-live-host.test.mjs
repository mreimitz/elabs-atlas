/**
 * DG-474 milestone 5: the canvas and the published viewer use the live figure runtime for a
 * figure model, fall back to the still when the engine cannot start, and print and pictures show
 * the still.
 *
 * - The figure node (`src/nodes/illustration/figure-node.tsx`, drawn by the canvas and the
 *   viewer alike) starts the runtime over the figure model's still, through the host loader;
 *   here the loader is a stand-in runtime, so the host's side is checked without a GPU: what it
 *   passes, the still's runtime letting go while live (one focus stop), the fallback, dispose,
 *   and no start in print or under an off-screen picture canvas.
 * - A picture's copy of a live canvas shows the still (`stillIllustrations`).
 * - The published page: one with a figure model carries the live figure code in its one script
 *   under the same policy (one hash, no eval, no remote source); one without is written byte for
 *   byte as before, whatever the template carries.
 * - The viewer's own module graph never reaches the runtime, the mount module or the engine.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { relative, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { VIEWER_ADAPTERS } from "../build-viewer.mjs";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const FIGURE_TEXT = readFileSync(
  resolve(root, "src/illustration/figure/models/line-crate.figure.yaml"),
  "utf8",
);
const ILLUSTRATION_DIR = resolve(
  root,
  "src/spec/dialect/__fixtures__/illustration",
);
/** A free drawing: an illustration file without a figure model. */
const DRAWING_TEXT = readFileSync(
  resolve(
    ILLUSTRATION_DIR,
    readdirSync(ILLUSTRATION_DIR).find((name) =>
      /^svg:/m.test(readFileSync(resolve(ILLUSTRATION_DIR, name), "utf8")),
    ),
  ),
  "utf8",
);
const PLAIN_TEXT =
  'diagram: "1"\ntitle: Plain\nnodes:\n  - {id: a, title: A}\n  - {id: b, title: B}\nflows:\n  - {from: a, to: b}\n';

let win;
let React;
let client;
let M;

/** The stand-in runtime: every start, and how its `ready` settles. */
const fake = {
  starts: [],
  outcome: "live",
  fail: false,
  takesZoom: true,
  reset() {
    this.takesZoom = true;
    this.starts = [];
    this.outcome = "live";
    this.fail = false;
  },
};

before(async () => {
  win = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  win.matchMedia = (query) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  });
  globalThis.matchMedia = win.matchMedia;
  for (const key of ["SVGElement", "SVGSVGElement", "HTMLDivElement"])
    globalThis[key] ??= win[key];
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.__liveHostTest = {
    load: async () => {
      if (fake.fail) throw new Error("the runtime did not load");
      return {
        startLiveFigure(container, figure, options) {
          const start = {
            container,
            figure,
            options,
            disposed: false,
            calls: [],
          };
          // As the engine does when staged: its wheel listener on the container, registered at
          // mount, takes a Ctrl+wheel (a trackpad pinch) to zoom the figure.
          const zoom = (event) => {
            if (event.ctrlKey && fake.takesZoom) event.preventDefault();
          };
          container.addEventListener("wheel", zoom);
          fake.starts.push(start);
          // As the runtime does on a reduced-motion change: the engine mounts again, so its
          // wheel listener is registered again, after any the host added since.
          start.remount = () => {
            container.removeEventListener("wheel", zoom);
            container.addEventListener("wheel", zoom);
          };
          // As the runtime does when the engine fails while live: its attributes go, the still
          // shows, the host is told (the engine's listener may outlive it).
          start.fallBack = () => {
            container.removeAttribute("tabindex");
            container.removeAttribute("role");
            container.dataset.live = "still";
            options.onFallback?.("engine-failed");
          };
          const ready = Promise.resolve().then(() => {
            if (fake.outcome === "live") {
              // What the runtime does once mounted: the container is the focus stop.
              container.setAttribute("tabindex", "0");
              container.setAttribute("role", "group");
              container.dataset.live = "live";
              return "live";
            }
            options.onFallback?.("no-webgl");
            return "still";
          });
          return {
            ready,
            retheme(tokens, theme) {
              start.retheme = { tokens, theme };
            },
            state(part, name) {
              start.calls.push(["state", part, name]);
              return false;
            },
            // DG-475: the host contract a story scene drives, recorded in order.
            progress(t) {
              start.calls.push(["progress", t]);
            },
            release(part) {
              start.calls.push(["release", part]);
            },
            dispose() {
              start.disposed = true;
              container.removeEventListener("wheel", zoom);
              container.removeAttribute("tabindex");
              container.removeAttribute("role");
              delete container.dataset.live;
            },
          };
        },
      };
    },
  };
  React = await import("react");
  client = await import("react-dom/client");
  M = (
    await runnerImport("virtual:illustration-live-host-test", {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        atlasPack(),
        {
          name: "entry",
          enforce: "pre",
          resolveId(id, importer) {
            if (id === "virtual:illustration-live-host-test")
              return "\0illustration-live-host-test";
            // The host loader is the stand-in runtime's.
            if (importer && id.endsWith("/live/host-load.mjs"))
              return "\0live-host-load";
            return null;
          },
          load(id) {
            if (id === "\0live-host-load")
              return "export const loadLiveRuntime = () => globalThis.__liveHostTest.load();";
            if (id !== "\0illustration-live-host-test") return null;
            return [
              `export { IllustrationFigure } from "${root}src/nodes/illustration/figure-node.tsx";`,
              `export { LiveFiguresContext, LiveFigureDriveContext, PublishedFigureFramesContext, stillTokens } from "${root}src/nodes/illustration/use-live-figure.ts";`,
              `export { createFigureDrive } from "${root}src/story-player/adapters/figure-drive.ts";`,
              `export { figureFrameKey } from "${root}src/viewer/figure-frames.ts";`,
              `export { IllustrationStoryContext } from "${root}src/illustration/runtime/story-context.ts";`,
              `export { IllustrationPrintContext } from "${root}src/illustration/inline/inline-illustration.tsx";`,
              `export { ILLUSTRATION_TOKEN_NAMES } from "${root}src/illustration/inline/sanitise.ts";`,
              `export { stillIllustrations } from "${root}src/illustration/runtime/motion.ts";`,
              `export { compileText } from "${root}src/state/compile-text.ts";`,
              `export { ILLUSTRATION_FIGURE_TYPE } from "${root}src/spec/flow-spec/illustration.ts";`,
              `export { viewerHtml, snapshotHasFigure } from "${root}src/viewer/html.ts";`,
              `export { fetchViewerTemplate } from "${root}src/io/viewer-template.ts";`,
              `export { stillOf } from "${root}src/story-player/adapters/canvas-scene.tsx";`,
              `export { keepInCapture, plainButton } from "${root}src/feedback/capture.ts";`,
              `export { createViewerSnapshot } from "${root}src/viewer/create-snapshot.ts";`,
            ].join("\n");
          },
        },
      ],
    })
  ).module;
});
after(() => win?.close());

/** The figure node's data for an illustration text. */
function figureData(text) {
  const compiled = M.compileText(text);
  assert.equal(compiled.ok, true);
  const node = compiled.graph.nodes.find(
    (n) => n.type === M.ILLUSTRATION_FIGURE_TYPE,
  );
  assert.ok(node, "the text compiles to one figure node");
  return node.data;
}

/** Renders the figure node, optionally under contexts; returns the host and an unmount. */
async function renderFigure(
  data,
  {
    live = true,
    print = null,
    story = null,
    drive = null,
    published = null,
  } = {},
) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = client.createRoot(host);
  const tree = (story) => {
    // The canvas's node wrapper: the canvas's own listeners are on its ancestors.
    let element = React.createElement(
      "div",
      { className: "react-flow__node" },
      React.createElement(M.IllustrationFigure, {
        id: "figure",
        data,
      }),
    );
    element = React.createElement(
      M.IllustrationStoryContext.Provider,
      { value: story },
      element,
    );
    element = React.createElement(
      M.LiveFiguresContext.Provider,
      { value: live },
      element,
    );
    element = React.createElement(
      M.LiveFigureDriveContext.Provider,
      { value: drive },
      element,
    );
    element = React.createElement(
      M.PublishedFigureFramesContext.Provider,
      { value: published },
      element,
    );
    return React.createElement(
      M.IllustrationPrintContext.Provider,
      { value: print },
      element,
    );
  };
  const settle = async () => {
    // The loader's promise, the start and `ready`.
    for (let i = 0; i < 4; i++) await React.act(async () => {});
  };
  await React.act(async () => reactRoot.render(tree(story)));
  await settle();
  return {
    host,
    container: host.querySelector('[data-slot="illustration-figure"]'),
    still: host.querySelector("svg[data-atlas-illustration]"),
    async story(next) {
      await React.act(async () => reactRoot.render(tree(next)));
      await settle();
    },
    /** Runs `change` (a drive's stage) and lets the node follow it. */
    async act(change) {
      await React.act(async () => change());
      await settle();
    },
    async unmount() {
      await React.act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}
test("a figure model starts the live runtime over its still, which lets go of its focus stop", async () => {
  fake.reset();
  const data = figureData(FIGURE_TEXT);
  const view = await renderFigure(data);
  assert.equal(fake.starts.length, 1);
  const [start] = fake.starts;
  assert.equal(start.container, view.container);
  assert.deepEqual(start.figure, data.illustration.figure.model);
  assert.equal(start.options.still, view.still);
  assert.equal(start.options.name, "A crate with a lid");
  assert.equal(start.options.theme, "light");
  // Every illustration token the still draws with, as concrete values.
  for (const name of M.ILLUSTRATION_TOKEN_NAMES)
    assert.ok(start.options.tokens[name], `token ${name}`);
  // Live: the container is the one focus stop; the still is hidden from assistive technology.
  assert.equal(view.container.getAttribute("tabindex"), "0");
  assert.equal(view.still.getAttribute("tabindex"), null);
  assert.equal(view.still.getAttribute("aria-hidden"), "true");
  // The still runtime's own focus stop and name are gone (the drawing's root keeps its own).
  assert.notEqual(view.still.getAttribute("role"), "group");
  assert.doesNotMatch(
    view.still.getAttribute("aria-label") ?? "",
    /Arrow keys/,
  );
  assert.ok(view.container.classList.contains("nodrag"));
  assert.ok(view.container.classList.contains("nopan"));
  // A live part shows its card, anchored on the still's part, until it is dismissed.
  const card = () =>
    document.querySelector('[data-slot="illustration-part-card"]');
  // Elements are checked by identity (a failed equal would print the whole document).
  assert.ok(card() === null, "no card before a part is active");
  await React.act(async () => start.options.onActive("lid"));
  assert.ok(card(), "the lid's card shows while the still is covered");
  assert.equal(card().querySelector("h2")?.textContent, "Lid");
  assert.match(card().textContent, /Lifts off to show what the crate holds/);
  await React.act(async () => {
    card().dispatchEvent(
      new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  assert.ok(card() === null, "dismissed, the card goes");
  assert.equal(start.disposed, false);
  await view.unmount();
  assert.equal(start.disposed, true);
});

test("when the engine cannot start, the still stays with its own runtime and focus stop", async () => {
  fake.reset();
  fake.outcome = "still";
  const data = figureData(FIGURE_TEXT);
  const view = await renderFigure(data);
  assert.equal(fake.starts.length, 1);
  assert.equal(view.container.getAttribute("tabindex"), null);
  assert.equal(view.still.getAttribute("tabindex"), "0");
  assert.equal(view.still.getAttribute("aria-hidden"), null);
  assert.equal(view.container.classList.contains("nodrag"), false);
  await view.unmount();

  // The engine fails after it was live: the still is back, and every wheel is the canvas's again.
  fake.reset();
  const failing = await renderFigure(data);
  assert.equal(failing.container.getAttribute("tabindex"), "0", "live");
  await React.act(async () => fake.starts[0].fallBack());
  assert.equal(failing.still.getAttribute("tabindex"), "0");
  assert.equal(failing.container.classList.contains("nodrag"), false);
  const reached = [];
  failing.host.addEventListener("wheel", (event) =>
    reached.push(event.ctrlKey ? "ctrl" : "plain"),
  );
  failing.container.dispatchEvent(
    new win.WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    }),
  );
  assert.deepEqual(
    reached,
    ["ctrl"],
    "a Ctrl+wheel after the fallback reaches the canvas",
  );
  await failing.unmount();

  fake.reset();
  fake.fail = true;
  const failed = await renderFigure(data);
  assert.equal(fake.starts.length, 0);
  assert.equal(failed.still.getAttribute("tabindex"), "0");
  await failed.unmount();
});

test("no live figure in print, under a picture's off-screen canvas, or for another body", async () => {
  const data = figureData(FIGURE_TEXT);
  for (const contexts of [{ print: "plain" }, { live: false }]) {
    fake.reset();
    const view = await renderFigure(data, contexts);
    assert.equal(fake.starts.length, 0, JSON.stringify(contexts));
    assert.ok(view.still, "the still is drawn");
    await view.unmount();
  }
  // The host element is the still's size: one that is not 5:4, or under 160 px tall, keeps the
  // still (the adapter's plate share holds only there).
  assert.equal(data.width * 4, data.height * 5, "the still is 5:4");
  for (const [width, height] of [
    [data.height, data.height],
    [150 * 1.25, 150],
  ]) {
    fake.reset();
    const view = await renderFigure({ ...data, width, height });
    assert.equal(fake.starts.length, 0, `${width} by ${height}`);
    await view.unmount();
  }
  fake.reset();
  const drawing = await renderFigure(figureData(DRAWING_TEXT));
  assert.equal(fake.starts.length, 0);
  assert.ok(drawing.still);
  await drawing.unmount();
});

test("a Ctrl+wheel the live figure takes zooms only the figure; a plain wheel reaches the canvas", async () => {
  fake.reset();
  const view = await renderFigure(figureData(FIGURE_TEXT));
  assert.equal(view.container.getAttribute("tabindex"), "0", "live");
  // The canvas around the node (React Flow's zoom listens on an ancestor).
  const reached = [];
  view.host.addEventListener("wheel", (event) =>
    reached.push(event.ctrlKey ? "ctrl" : "plain"),
  );
  const wheel = (ctrlKey) => {
    const event = new win.WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey,
      deltaY: -40,
    });
    view.still.querySelector("[data-part]").dispatchEvent(event);
    return event;
  };
  assert.equal(wheel(true).defaultPrevented, true, "the figure zoomed");
  assert.deepEqual(reached, [], "the canvas did not zoom too");
  assert.equal(wheel(false).defaultPrevented, false);
  assert.deepEqual(reached, ["plain"], "a plain wheel reaches the canvas");
  // A Ctrl+wheel the engine does not take (not interactive yet) is the canvas's, as before.
  fake.takesZoom = false;
  wheel(true);
  assert.deepEqual(reached, ["plain", "ctrl"]);
  // After the runtime mounts the engine again (reduced motion changed), the same holds.
  fake.takesZoom = true;
  fake.starts[0].remount();
  assert.equal(wheel(true).defaultPrevented, true, "the figure zoomed");
  assert.deepEqual(reached, ["plain", "ctrl"], "the canvas did not zoom too");
  // Back to the still: every wheel is the canvas's again.
  fake.takesZoom = true;
  await view.unmount();
  const still = await renderFigure(figureData(FIGURE_TEXT), { live: false });
  const after = [];
  still.host.addEventListener("wheel", () => after.push(1));
  still.still.dispatchEvent(
    new win.WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    }),
  );
  assert.deepEqual(after, [1]);
  await still.unmount();
});

test("a story step that highlights parts of a figure shows the still for that step, then live again", async () => {
  fake.reset();
  const view = await renderFigure(figureData(FIGURE_TEXT));
  assert.equal(fake.starts.length, 1);
  assert.equal(
    fake.starts[0].options.intro,
    undefined,
    "the first start plays the intro",
  );
  // The step highlights the lid: the live figure goes, the still's runtime marks the part.
  await view.story(new Map([["figure", ["lid"]]]));
  assert.equal(fake.starts[0].disposed, true);
  assert.equal(fake.starts.length, 1, "no start while the step holds parts");
  const still = view.host.querySelector("svg[data-atlas-illustration]");
  assert.equal(still.getAttribute("aria-hidden"), null);
  assert.equal(
    still.querySelector('[data-part="lid"]').hasAttribute("data-held"),
    true,
    "the lid is highlighted",
  );
  assert.equal(view.container.classList.contains("nodrag"), false);
  // A step that names another element's parts leaves this figure live.
  await view.story(new Map([["other", ["lid"]]]));
  assert.equal(fake.starts.length, 2);
  assert.equal(fake.starts[1].options.intro, "none", "back without the intro");
  assert.equal(view.container.getAttribute("tabindex"), "0");
  assert.equal(
    view.host
      .querySelector("svg[data-atlas-illustration]")
      .getAttribute("aria-hidden"),
    "true",
  );
  await view.story(null);
  assert.equal(fake.starts.length, 2, "the step ending changes nothing more");
  await view.unmount();
});

test("a story scene's drive drives the figure it starts; off stage it is disposed and the still shows", async () => {
  fake.reset();
  const drive = M.createFigureDrive({
    request: () => 0,
    cancel() {},
    now: () => 0,
  });
  drive.show({ progress: 1, state: { part: "lid", name: "open" } }, "settle");
  const view = await renderFigure(figureData(FIGURE_TEXT), { drive });
  assert.equal(fake.starts.length, 1);
  assert.deepEqual(
    fake.starts[0].calls,
    [
      ["progress", 1],
      ["state", "lid", "open"],
    ],
    "the beat's figure, progress first, from the start",
  );
  assert.equal(view.container.dataset.live, "live");
  // Its element carries the drive's value, read-only (the hosted walk reads it).
  assert.equal(view.container.dataset.figureProgress, "1");
  assert.equal(view.container.dataset.figureState, "lid:open");
  // The scene is left: the live figure stops and the still shows.
  await view.act(() => drive.setStage(false));
  assert.equal(fake.starts[0].disposed, true);
  assert.equal(view.container.dataset.figureProgress, undefined);
  assert.equal(view.container.dataset.figureState, undefined);
  assert.equal(fake.starts.length, 1, "nothing starts off stage");
  assert.equal(view.container.dataset.live, undefined);
  const still = view.host.querySelector("svg[data-atlas-illustration]");
  assert.equal(still.getAttribute("aria-hidden"), null, "the still shows");
  // The beat changes off stage; entering again mounts the figure, settled, without its intro.
  drive.show({ progress: 0.4, state: null }, "settle");
  await view.act(() => drive.setStage(true));
  assert.equal(fake.starts.length, 2);
  assert.equal(fake.starts[1].options.intro, "none");
  assert.deepEqual(fake.starts[1].calls, [["progress", 0.4]]);
  // A disposed figure is no longer driven.
  drive.show({ progress: 0.9, state: null }, "settle");
  assert.equal(
    fake.starts[0].calls.some((c) => c[1] === 0.9),
    false,
  );
  assert.equal(fake.starts[1].calls.at(-1)[1], 0.9);
  await view.unmount();
  drive.show({ progress: 0.1, state: null }, "settle");
  assert.equal(fake.starts[1].calls.at(-1)[1], 0.9, "unmounted: let go");
});

test("a picture's copy of a live figure shows the still: no engine canvas, no status, no hiding", () => {
  const plate = document.createElement("div");
  plate.dataset.live = "drawn";
  plate.innerHTML =
    '<svg xmlns="http://www.w3.org/2000/svg" data-atlas-illustration="" style="opacity: 0; width: 100%"><g data-part="lid"></g></svg>' +
    '<canvas class="view"></canvas><span data-live-figure-status="">Lid</span>';
  const copy = document.createElement("div");
  copy.append(plate.cloneNode(true));
  M.stillIllustrations(copy);
  assert.equal(copy.querySelectorAll("canvas").length, 0);
  assert.equal(copy.querySelector("[data-live-figure-status]"), null);
  const still = copy.querySelector("svg");
  assert.equal(still.style.opacity, "");
  assert.equal(still.style.width, "100%");
  // The page's own figure is untouched.
  assert.equal(plate.querySelectorAll("canvas").length, 1);
  assert.equal(plate.querySelector("svg").style.opacity, "0");
});

test("a picture's copy of a live figure reads as the still: no focus stop, group or keyboard hint, the still named and not hidden", () => {
  const plate = document.createElement("div");
  plate.dataset.live = "drawn";
  plate.setAttribute("tabindex", "0");
  plate.setAttribute("role", "group");
  plate.setAttribute(
    "aria-label",
    "Compute store. Arrow keys step through its parts.",
  );
  plate.innerHTML =
    '<svg xmlns="http://www.w3.org/2000/svg" data-atlas-illustration="" aria-hidden="true" inert="" style="opacity: 0"><g data-part="lid"></g></svg>' +
    '<canvas class="view"></canvas>';
  const copy = plate.cloneNode(true);
  M.stillIllustrations(copy);
  for (const attr of ["tabindex", "role", "aria-label", "data-live"])
    assert.equal(copy.hasAttribute(attr), false, attr);
  const still = copy.querySelector("svg");
  assert.equal(still.hasAttribute("inert"), false, "inert");
  assert.equal(still.hasAttribute("aria-hidden"), false, "aria-hidden");
  assert.equal(still.getAttribute("role"), "img");
  assert.equal(still.getAttribute("aria-label"), "Compute store.");
  // A figure its host named nothing stays an unnamed, hidden picture.
  const unnamed = plate.cloneNode(true);
  unnamed.setAttribute(
    "aria-label",
    "Live figure. Arrow keys step through its parts.",
  );
  M.stillIllustrations(unnamed);
  const quiet = unnamed.querySelector("svg");
  assert.equal(quiet.getAttribute("aria-hidden"), "true");
  assert.equal(quiet.hasAttribute("aria-label"), false);
  assert.equal(quiet.hasAttribute("inert"), false);
  // The page's own figure is untouched.
  assert.equal(plate.getAttribute("tabindex"), "0");
  assert.equal(plate.querySelector("svg").hasAttribute("inert"), true);
});

test("when the live figure ends with focus on it, the still takes the focus back", async () => {
  fake.reset();
  const view = await renderFigure(figureData(FIGURE_TEXT));
  const outside = document.createElement("button");
  // A failed check still unmounts, so the run reports it rather than waiting on the root.
  try {
    assert.equal(view.container.getAttribute("tabindex"), "0", "live");
    view.container.focus();
    // Elements are compared by identity (a failed equal would print the whole document).
    assert.ok(
      document.activeElement === view.container,
      "focus is on the figure",
    );
    // A story step holds the lid: the live figure goes, the still is the focus stop again.
    await view.story(new Map([["figure", ["lid"]]]));
    assert.equal(fake.starts[0].disposed, true);
    const still = view.host.querySelector("svg[data-atlas-illustration]");
    assert.equal(still.getAttribute("tabindex"), "0");
    assert.ok(document.activeElement === still, "focus is on the still");
    // Without focus on the live figure, its end moves no focus.
    await view.story(null);
    assert.equal(view.container.getAttribute("tabindex"), "0", "live again");
    document.body.append(outside);
    outside.focus();
    await view.story(new Map([["figure", ["lid"]]]));
    assert.ok(document.activeElement === outside, "focus stays where it was");
  } finally {
    outside.remove();
    await view.unmount();
  }
});

/** A canvas mount point with a live figure that has drawn its first frame. */
function livePlate() {
  const mount = document.createElement("div");
  mount.innerHTML =
    '<div class="react-flow__node"><div data-slot="illustration-figure" data-live="drawn">' +
    '<svg xmlns="http://www.w3.org/2000/svg" data-atlas-illustration="" style="opacity: 0; width: 100%"><g data-part="lid"></g></svg>' +
    '<canvas class="view"></canvas><span data-live-figure-status="">Lid</span></div></div>';
  return mount;
}

test("a story's still frame of a live canvas shows the figure's still", () => {
  const mount = livePlate();
  const copy = M.stillOf(mount, "scene");
  assert.equal(copy.getAttribute("data-slot"), "canvas-still");
  assert.equal(copy.querySelectorAll("canvas").length, 0);
  assert.equal(copy.querySelector("[data-live-figure-status]"), null);
  assert.equal(copy.querySelector("svg").style.opacity, "");
  assert.equal(copy.querySelector("svg").style.width, "100%");
  // The page's own figure is untouched.
  assert.equal(mount.querySelectorAll("canvas").length, 1);
  assert.equal(mount.querySelector("svg").style.opacity, "0");
});

test("a feedback screenshot draws a live figure as its still", () => {
  const mount = livePlate();
  const plate = mount.querySelector("[data-live]");
  // The capture leaves the engine's canvas and the status line out, and keeps the still.
  assert.equal(M.keepInCapture(plate.querySelector("canvas")), false);
  assert.equal(
    M.keepInCapture(plate.querySelector("[data-live-figure-status]")),
    false,
  );
  assert.equal(M.keepInCapture(plate.querySelector("svg")), true);
  assert.equal(M.keepInCapture(document.createElement("canvas")), true);
  // The container's copy (its children copied, the hidden still's opacity with them) shows the
  // still.
  const copy = plate.cloneNode(true);
  M.plainButton(copy);
  assert.equal(copy.querySelector("svg").style.opacity, "");
  assert.equal(plate.querySelector("svg").style.opacity, "0");
});

test("a body without a live figure renders the node no more often than before", async () => {
  /** How often the figure node renders for `data` (it reads `data.arts` once per render). */
  const renders = async (data) => {
    let count = 0;
    const counted = new Proxy(data, {
      get(target, key, receiver) {
        if (key === "arts") count++;
        return Reflect.get(target, key, receiver);
      },
    });
    const host = document.createElement("div");
    document.body.append(host);
    const reactRoot = client.createRoot(host);
    await React.act(async () =>
      reactRoot.render(
        React.createElement(M.IllustrationFigure, {
          id: "figure",
          data: counted,
        }),
      ),
    );
    for (let i = 0; i < 4; i++) await React.act(async () => {});
    await React.act(async () => reactRoot.unmount());
    host.remove();
    return count;
  };
  fake.reset();
  // A drawing, and a figure model that cannot be live (not 5:4): the mount, then the render
  // its loaded marks ask for; nothing for a live figure's host element.
  const figure = figureData(FIGURE_TEXT);
  for (const data of [
    figureData(DRAWING_TEXT),
    { ...figure, width: figure.height, height: figure.height },
  ])
    assert.equal(await renders(data), 2);
  assert.equal(fake.starts.length, 0);
});

// ------------------------------------------------- DG-476 slice 3: the offline page's frames

/** The fixture in `style` (a line figure has no display). */
const styledFigure = (style) =>
  style === "line"
    ? FIGURE_TEXT
    : FIGURE_TEXT.replace(/^figure:/m, `display:\n  style: ${style}\nfigure:`);
const FRAME_URL = "data:image/png;base64,iVBORw0KGgo=";
/** The page's frames: the figure's own frame, under the key the publisher gives it. */
function framesFor(data) {
  const figure = data.illustration.figure;
  return new Map([[M.figureFrameKey(figure.model, figure.display), FRAME_URL]]);
}
const frameParts = (view) => ({
  frame: view.host.querySelector("img[data-published-frame]"),
  note: view.host.querySelector('[data-slot="figure-frame-note"]'),
});

test("offline page: a dots figure that is not live shows its frame over the still", async () => {
  fake.reset();
  fake.outcome = "still";
  const data = figureData(styledFigure("dots"));
  for (const live of [false, true]) {
    const view = await renderFigure(data, {
      live,
      published: framesFor(data),
    });
    const { frame, note } = frameParts(view);
    assert.ok(frame, `the frame shows (live figures ${live})`);
    assert.equal(frame.getAttribute("src"), FRAME_URL);
    assert.equal(frame.dataset.publishedFrame, "dots");
    assert.equal(frame.getAttribute("aria-hidden"), "true");
    assert.equal(frame.getAttribute("alt"), "");
    assert.equal(note, null);
    assert.ok(view.still, "the still stays under it (its parts, its labels)");
    await view.unmount();
  }
});

test("offline page: a shader figure without its frame keeps the still and shows the note", async () => {
  fake.reset();
  const data = figureData(styledFigure("pencil"));
  const view = await renderFigure(data, { live: false, published: new Map() });
  const { frame, note } = frameParts(view);
  assert.equal(frame, null);
  assert.ok(note, "the note shows");
  assert.equal(
    note.textContent,
    "Shown as a line drawing instead of the Pencil style.",
  );
  assert.ok(view.still);
  await view.unmount();
});

test("offline page: a live figure shows neither; neither shows off the offline page or for a line or accent figure", async () => {
  fake.reset();
  const dots = figureData(styledFigure("dots"));
  const live = await renderFigure(dots, { published: framesFor(dots) });
  assert.equal(fake.starts.length, 1);
  assert.deepEqual(frameParts(live), { frame: null, note: null });
  await live.unmount();
  // the app's canvas: no page frames at all
  const canvas = await renderFigure(dots, { live: false });
  assert.deepEqual(frameParts(canvas), { frame: null, note: null });
  await canvas.unmount();
  for (const style of ["line", "accent"]) {
    const data = figureData(styledFigure(style));
    const view = await renderFigure(data, {
      live: false,
      published: new Map(),
    });
    assert.deepEqual(frameParts(view), { frame: null, note: null }, style);
    await view.unmount();
  }
});

// ---------------------------------------------------------------- the published page

const snapshotOf = (text) =>
  M.createViewerSnapshot({
    text,
    theme: "light",
    catalog: [],
    iconNames: new Set(),
    loadDocument: async () => {
      throw Error("Missing");
    },
    loadIcon: async () => {
      throw Error("Missing");
    },
  });

const TEMPLATE = { code: "window.viewer=1;", css: "body{}" };
const LIVE = "var AtlasLiveFigures=function(){return{startLiveFigure(){}}}();";

/** The page's policy and its executable inline scripts. */
function pageParts(html) {
  const policy = html.match(
    /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/,
  )?.[1];
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    (m) => m[1],
  );
  return { policy: policy?.replaceAll("&#39;", "'"), scripts };
}
const policyFor = (code) =>
  `default-src 'none'; script-src 'sha256-${createHash("sha256").update(code).digest("base64")}'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;

test("only a snapshot with a figure model is a figure page", async () => {
  assert.equal(M.snapshotHasFigure(await snapshotOf(FIGURE_TEXT)), true);
  assert.equal(M.snapshotHasFigure(await snapshotOf(DRAWING_TEXT)), false);
  assert.equal(M.snapshotHasFigure(await snapshotOf(PLAIN_TEXT)), false);
});

test("a page without a figure is written byte for byte as before, whatever the template carries", async () => {
  for (const text of [PLAIN_TEXT, DRAWING_TEXT]) {
    const snapshot = await snapshotOf(text);
    const before = await M.viewerHtml(snapshot, TEMPLATE, "Title");
    const after = await M.viewerHtml(
      snapshot,
      { ...TEMPLATE, live: LIVE },
      "Title",
    );
    assert.equal(after, before);
    assert.ok(!after.includes("AtlasLiveFigures"));
    const { policy, scripts } = pageParts(after);
    assert.deepEqual(scripts, [TEMPLATE.code]);
    assert.equal(policy, policyFor(TEMPLATE.code));
  }
});

// DG-505: the published page names the organization in effect at publication
// in the two meta tags the app reads, escaped as attribute text.
test("a published page carries the organization's names as escaped meta tags; without them it is unchanged", async () => {
  const snapshot = await snapshotOf(PLAIN_TEXT);
  const before = await M.viewerHtml(snapshot, TEMPLATE, "Title");
  assert.equal(
    await M.viewerHtml(snapshot, TEMPLATE, "Title", undefined),
    before,
  );
  const name = 'Walk & "Setup" <Co>';
  const html = await M.viewerHtml(snapshot, TEMPLATE, "Title", {
    name,
    shortName: "W<k",
  });
  assert.ok(!html.includes(name), "the raw name never reaches the page");
  assert.ok(
    html.includes(
      '<meta name="atlas-organization" content="Walk &amp; &quot;Setup&quot; &lt;Co&gt;">',
    ),
  );
  assert.ok(
    html.includes('<meta name="atlas-organization-short" content="W&lt;k">'),
  );
  const page = new win.DOMParser().parseFromString(html, "text/html");
  const meta = (key) =>
    page.querySelector(`meta[name="${key}"]`)?.getAttribute("content");
  assert.equal(meta("atlas-organization"), name);
  assert.equal(meta("atlas-organization-short"), "W<k");
  // The page is otherwise the same: same policy, same one script.
  assert.deepEqual(pageParts(html), pageParts(before));
  // A blank name is left out rather than written empty.
  assert.equal(
    await M.viewerHtml(snapshot, TEMPLATE, "Title", {
      name: " ",
      shortName: null,
    }),
    before,
  );
});

test("a page with a figure carries the live code in its one script, under the same policy", async () => {
  const snapshot = await snapshotOf(FIGURE_TEXT);
  const html = await M.viewerHtml(
    snapshot,
    { ...TEMPLATE, live: LIVE },
    "Title",
  );
  const { policy, scripts } = pageParts(html);
  assert.equal(scripts.length, 1);
  const [code] = scripts;
  assert.ok(code.indexOf(LIVE) >= 0, "the live code is in the script");
  assert.ok(
    code.indexOf(LIVE) < code.indexOf(TEMPLATE.code),
    "the live code runs before the viewer",
  );
  assert.equal(policy, policyFor(code));
  assert.doesNotMatch(policy, /unsafe-eval|https?:|blob:|'self'/);
  // A template without live code still publishes the figure (as its still).
  const still = pageParts(await M.viewerHtml(snapshot, TEMPLATE, "Title"));
  assert.deepEqual(still.scripts, [TEMPLATE.code]);
});

test("a publish fetches the live figure code only for a page with a figure", async () => {
  const fetches = [];
  const load = async (url) => {
    fetches.push(url);
    const body =
      url === "/viewer.template.json"
        ? TEMPLATE
        : url === "/viewer.live.json"
          ? { code: LIVE }
          : null;
    return {
      ok: body !== null,
      json: async () => structuredClone(body),
    };
  };
  for (const text of [PLAIN_TEXT, DRAWING_TEXT]) {
    fetches.length = 0;
    const template = await M.fetchViewerTemplate(await snapshotOf(text), load);
    assert.deepEqual(fetches, ["/viewer.template.json"]);
    assert.deepEqual(template, TEMPLATE);
  }
  fetches.length = 0;
  const template = await M.fetchViewerTemplate(
    await snapshotOf(FIGURE_TEXT),
    load,
  );
  assert.deepEqual(fetches, ["/viewer.template.json", "/viewer.live.json"]);
  assert.deepEqual(template, { ...TEMPLATE, live: LIVE });
  // A live file that does not load fails the publish, as the template does.
  await assert.rejects(
    M.fetchViewerTemplate(await snapshotOf(FIGURE_TEXT), async (url) =>
      url === "/viewer.live.json" ? { ok: false } : load(url),
    ),
    /could not be built/,
  );
});

// ---------------------------------------------------------------- the viewer's module graph

test("the published viewer's own code reaches the live runtime only through its adapter", async () => {
  const require = createRequire(import.meta.url);
  const { build } = createRequire(require.resolve("vite"))("esbuild");
  const adapters = new Map(
    Object.entries(VIEWER_ADAPTERS).map(([source, target]) => [
      resolve(root, `src/${source}`),
      resolve(root, `src/viewer/adapters/${target}.ts`),
    ]),
  );
  const result = await build({
    entryPoints: [resolve(root, "src/viewer/main.tsx")],
    bundle: true,
    write: false,
    metafile: true,
    packages: "external",
    format: "esm",
    logLevel: "silent",
    loader: { ".svg": "text", ".png": "dataurl", ".yaml": "text" },
    plugins: [
      {
        name: "viewer-adapters",
        setup(builder) {
          // Stylesheets and raw text carry no imports of their own.
          builder.onResolve(
            { filter: /\?raw$|\.css$|\?url$|\?inline$/ },
            (args) => ({ path: args.path, external: true }),
          );
          // A generated server bundle (`.managed/`, made by `pnpm build:managed`) is one prebuilt
          // file, never a source module of its own: a checkout that has not built it still runs.
          builder.onResolve({ filter: /\/\.managed\// }, (args) => ({
            path: args.path,
            external: true,
          }));
          builder.onResolve({ filter: /^\./ }, (args) => {
            const target = adapters.get(
              resolve(args.resolveDir, args.path).replace(/\.(tsx?|jsx?)$/, ""),
            );
            return target ? { path: target } : undefined;
          });
        },
      },
    ],
  });
  const modules = new Set(
    Object.keys(result.metafile.inputs).map((input) =>
      relative(root, resolve(process.cwd(), input)).split("\\").join("/"),
    ),
  );
  assert.ok(modules.has("src/nodes/illustration/use-live-figure.ts"));
  assert.ok(modules.has("src/viewer/adapters/live-figures.ts"));
  const live = [...modules].filter((m) =>
    /^src\/illustration\/live\/(?:host-load|runtime|load|mount|adapter)\.mjs$|^src\/illustration\/live\/vendor\//.test(
      m,
    ),
  );
  assert.deepEqual(live, []);
});
