/**
 * DG-412 reading rule 5, in the reader's scene view (src/story-player/explore/scene-view.tsx):
 * the four arrows move the story also while a diagram has the focus. Owner ruling 2026-11-23:
 * so do the reader's own letters, `S` (presenter view), `E` (edit this scene) and `M` (the
 * story's flow), the same way the arrows do. Every other key stays with the diagram.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-reader-letters.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const rootPath = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(rootPath);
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
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");

const manifest = pilotManifest();

/** A native scene (a diagram): it draws a focusable canvas inside its stage container. */
const nativeAdapter = (scene) => ({
  capabilities: {
    beats: false,
    capture: false,
    native: true,
    frame: false,
    media: false,
  },
  async load() {},
  render(element) {
    const canvas = document.createElement("div");
    canvas.tabIndex = 0;
    canvas.dataset.canvas = scene.id;
    canvas.textContent = scene.title;
    element.append(canvas);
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

test("S and E on a focused diagram reach the reader, as the arrows do; other keys stay with the diagram (owner ruling 2026-11-23)", async () => {
  const hash = `#story/${manifest.story}`;
  window.history.replaceState({}, "", hash);
  const session = createExploreSession({
    manifest,
    persist: false,
    hash,
    adapterFor: nativeAdapter,
  });
  const presenter = [];
  const edits = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const draw = () =>
    act(async () =>
      root.render(
        h(
          ThemeProvider,
          { storageKey: null },
          h(ExploreSceneView, {
            session,
            snapshot: session.snapshot(),
            info: pilotInfo,
            onPresenter: () => presenter.push(true),
            onEdit: (key) => edits.push(key),
          }),
        ),
      ),
    );
  try {
    await session.start("rt-main");
    await session.idle();
    await draw();
    const stage = host.querySelector('[data-explore="stage"]');
    assert.equal(stage.dataset.keysLocal, "true", "a native scene");
    const canvas = host.querySelector(`[data-canvas="s-open"]`);
    assert.ok(canvas, "the diagram's canvas is on the stage");
    assert.ok(canvas.closest("[data-story-stage]"));

    // The diagram's own keys stay with it.
    for (const key of ["j", " ", "Home"]) {
      const event = keydown(canvas, key);
      assert.equal(
        event.defaultPrevented,
        false,
        `${key} stays with the diagram`,
      );
    }
    assert.equal(
      keydown(canvas, "s").defaultPrevented,
      true,
      "S is the reader's",
    );
    assert.deepEqual(
      presenter,
      [true],
      "S on a diagram opens the presenter view",
    );
    assert.equal(
      keydown(canvas, "e").defaultPrevented,
      true,
      "E is the reader's",
    );
    assert.deepEqual(edits, ["s-open"], "E on a diagram edits its scene");

    // The arrows are the story's, also here.
    const right = keydown(canvas, "ArrowRight");
    assert.equal(right.defaultPrevented, true);
    await session.idle();
    assert.equal(session.snapshot().state.node, "s-overview");

    // On the stage's own container (not inside the diagram) the letters are the reader's.
    await draw();
    const container = host.querySelector(
      '[data-explore="stage"] [data-story-stage]:not([hidden])',
    );
    assert.ok(container);
    assert.equal(keydown(container, "e").defaultPrevented, true);
    assert.deepEqual(edits, ["s-open", "s-overview"]);
    assert.equal(keydown(container, "s").defaultPrevented, true);
    assert.deepEqual(presenter, [true, true]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    session.dispose();
  }
});
