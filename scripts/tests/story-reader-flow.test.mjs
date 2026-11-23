/**
 * DG-413 milestone 4, in the reader's scene view (src/story-player/explore/scene-view.tsx): `M`
 * or the flow button opens the story's flow over the bottom of the scene as the navigator, the
 * one story map (StudioMap's compact form, no dialog). A click on a stop or a detour goes there;
 * the arrows keep moving the story while the flow has the focus and the navigator follows the
 * current scene; `Esc` closes the flow before it goes back to the story; nothing is editable.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-reader-flow.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
// The map's section frames read the viewport's transform (studio-groups.tsx).
globalThis.DOMMatrix ??= class {
  constructor() {
    this.a = 1;
    this.e = 0;
    this.f = 0;
  }
};
const rootPath = fileURLToPath(new URL("../../", import.meta.url));
// Vite cannot transform a stylesheet here: a `.css` import loads as an empty module.
const noCss = {
  name: "story-reader-flow-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0story-reader-flow-css" : null),
  load: (id) =>
    id === "\0story-reader-flow-css" ? "export default '';" : null,
};
const server = await ssrTestServer(rootPath, { plugins: [noCss] });
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${rootPath}${path}`);
const { createExploreSession } = await load(
  "src/story-player/explore/explore-session.ts",
);
const { ExploreSceneView } = await load(
  "src/story-player/explore/scene-view.tsx",
);
const { pilotManifest, pilotInfo } = await load(
  "tests/story-player/explore-harness/pilot.ts",
);
const { createElement: h, act, useSyncExternalStore } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");

const manifest = pilotManifest();

/** A slide: a plain block on the stage that keeps no keys of its own. */
const slideAdapter = (scene) => ({
  capabilities: {
    beats: false,
    capture: false,
    native: false,
    frame: false,
    media: false,
  },
  async load() {},
  render(element) {
    element.textContent = scene.title;
  },
  focus() {},
  pause() {},
  dispose() {},
  staticFallback: () => null,
  accessibleDescription: () => scene.title,
});

const keydown = (target, key) => {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
};

function Reader({ session }) {
  const snapshot = useSyncExternalStore(session.subscribe, session.snapshot);
  return h(ExploreSceneView, { session, snapshot, info: pilotInfo });
}

async function open() {
  const hash = `#story/${manifest.story}`;
  window.history.replaceState({}, "", hash);
  const session = createExploreSession({
    manifest,
    persist: false,
    hash,
    adapterFor: slideAdapter,
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await session.start("rt-main");
  await session.idle();
  await act(async () =>
    root.render(h(ThemeProvider, { storageKey: null }, h(Reader, { session }))),
  );
  /** Runs a step and lets the session and React settle. */
  const settle = async (run) => {
    await act(async () => {
      run?.();
    });
    await session.idle();
    await act(async () => {});
  };
  return {
    host,
    session,
    settle,
    $: (selector) => host.querySelector(selector),
    flow: () => host.querySelector('[data-slot="explore-flow"]'),
    node: () => session.snapshot().state.node,
    station: (id) =>
      host.querySelector(
        `[data-slot="explore-flow"] .react-flow__node[data-id="${id}"]`,
      ),
    async close() {
      await act(async () => root.unmount());
      host.remove();
      session.dispose();
    },
  };
}

test("M opens the flow as the navigator over the scene, not a dialog, with nothing to edit", async () => {
  const r = await open();
  try {
    const button = r.$('[data-explore="flow"]');
    assert.equal(button.getAttribute("aria-expanded"), "false");
    assert.ok(r.flow() === null, "the flow starts closed");
    await r.settle(() => keydown(document.body, "m"));
    const flow = r.flow();
    assert.ok(flow, "M opens the flow");
    assert.equal(button.getAttribute("aria-expanded"), "true");
    assert.equal(button.getAttribute("aria-controls"), flow.id);
    assert.ok(
      button.classList.contains("bg-secondary"),
      "the flow button sits on the gray plate while the flow is open",
    );
    assert.equal(
      r.$('[data-slot="explore-map"]') === null,
      true,
      "no separate map dialog",
    );
    assert.ok(document.querySelector('[role="dialog"]') === null, "no dialog");
    assert.ok(
      flow.closest('[data-slot="reader-line"]'),
      "the flow sits on the reader's line, over the scene's bottom",
    );
    assert.ok(flow.querySelector("[data-navigator]"), "the one story map");
    const stations = [
      ...flow.querySelectorAll('[data-slot="studio-scene-card"]'),
    ];
    assert.ok(stations.length > 0);
    for (const card of stations)
      assert.equal(card.getAttribute("data-variant"), "station");
    assert.ok(
      flow.querySelector('[data-scene-id="s-arch"][data-detour]'),
      "a detour hangs under its stop",
    );
    assert.equal(
      flow
        .querySelector('[data-slot="explore-flow-map"]')
        .getAttribute("data-current-scene"),
      "s-open",
    );
    assert.equal(
      flow.querySelectorAll(
        '[data-slot="studio-port"], .react-flow__node button, [data-slot="zoom-controls"], [data-slot="studio-card-head"]',
      ).length,
      0,
      "no ports, buttons, zoom controls or card heads: nothing to edit",
    );
    // target-21: the card's white with a hairline above and one before the line; the map draws
    // no grey paper of its own over it.
    for (const name of ["bg-card", "border-y", "border-border"])
      assert.ok(flow.classList.contains(name), `the flow panel has ${name}`);
    const paper = flow.querySelector('[data-slot="canvas-shell"]');
    assert.ok(paper.classList.contains("bg-transparent"));
    assert.ok(!paper.classList.contains("bg-canvas"), "no grey canvas");
    // The button closes it again.
    await r.settle(() => button.click());
    assert.ok(r.flow() === null, "the flow button closes the flow");
    await r.settle(() => button.click());
    assert.ok(r.flow(), "and opens it");
    await r.settle(() => keydown(document.body, "M"));
    assert.ok(r.flow() === null, "M closes it");
  } finally {
    await r.close();
  }
});

test("a click on a stop goes there; a click on a detour enters it from its stop", async () => {
  const r = await open();
  try {
    await r.settle(() => keydown(document.body, "m"));
    await r.settle(() => r.station("s-demo").click());
    assert.equal(r.node(), "s-demo", "the stop is shown");
    assert.ok(r.flow(), "the flow stays open");
    assert.equal(
      r.$('[data-slot="explore-flow-map"]').getAttribute("data-current-scene"),
      "s-demo",
      "the navigator follows the current scene",
    );
    await r.settle(() => r.station("s-arch").click());
    assert.equal(r.node(), "s-arch", "the detour is shown");
    assert.deepEqual(
      r.session.snapshot().state.stack.map((f) => f.origin),
      ["s-overview"],
      "entered from the stop it hangs from",
    );
  } finally {
    await r.close();
  }
});

test("while the flow has the focus the arrows move the story by the two-direction rule", async () => {
  const r = await open();
  try {
    await r.settle(() => keydown(document.body, "m"));
    // Right along the route, from a stop that has the focus.
    const first = r.station("s-open");
    first.focus();
    let event;
    await r.settle(() => (event = keydown(first, "ArrowRight")));
    assert.equal(event.defaultPrevented, true, "the story took the arrow");
    assert.equal(r.node(), "s-overview");
    // Down into the stop's first detour, Up back.
    const focused = () =>
      r.flow().querySelector(".react-flow__node[tabindex='0']") ?? r.flow();
    await r.settle(() => keydown(focused(), "ArrowDown"));
    assert.equal(r.node(), "s-arch", "Down enters the next detour");
    await r.settle(() => keydown(focused(), "ArrowUp"));
    assert.equal(r.node(), "s-overview", "Up comes back");
    // Right inside a detour returns to its stop.
    await r.settle(() => keydown(focused(), "ArrowDown"));
    assert.equal(r.node(), "s-arch");
    await r.settle(() => keydown(focused(), "ArrowRight"));
    assert.equal(r.node(), "s-overview", "Right inside a detour returns");
    assert.equal(
      r.$('[data-slot="explore-flow-map"]').getAttribute("data-current-scene"),
      "s-overview",
      "the navigator follows the current scene",
    );
    assert.ok(r.flow(), "the arrows leave the flow open");
  } finally {
    await r.close();
  }
});

test("Esc closes the flow first, then goes back to the story page", async () => {
  const r = await open();
  try {
    // From inside the flow: it closes and the focus goes back to its button.
    await r.settle(() => keydown(document.body, "m"));
    const stop = r.station("s-open");
    stop.focus();
    await r.settle(() => keydown(stop, "Escape"));
    assert.ok(r.flow() === null, "Esc in the flow closes it");
    assert.equal(r.session.snapshot().view, "scene", "still reading");
    assert.ok(
      document.activeElement === r.$('[data-explore="flow"]'),
      "the focus goes back to the flow button",
    );
    // From outside it (the focus left the button, whose tooltip takes the first Esc): the flow
    // still closes before Esc goes back to the story.
    document.activeElement.blur();
    await r.settle(() => keydown(document.body, "m"));
    assert.ok(r.flow());
    await r.settle(() => keydown(document.body, "Escape"));
    assert.ok(r.flow() === null, "Esc closes the open flow first");
    assert.equal(r.session.snapshot().view, "scene");
    // The story page is the mode's (explore.tsx): here only the session is asked for it.
    const pages = [];
    r.session.openOpening = () => pages.push("story page");
    await act(async () => {
      keydown(document.body, "Escape");
    });
    assert.deepEqual(
      pages,
      ["story page"],
      "then Esc goes back to the story page",
    );
  } finally {
    await r.close();
  }
});
