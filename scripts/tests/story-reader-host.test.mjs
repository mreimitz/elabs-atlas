// DG-363 and DG-411 (RS-32 D2 to D6, v2): the reader host (`ExploreMode`) draws the v2 story page,
// one row per route with Play on the main route; coming back from a scene focuses that scene's
// frame on its route line.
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
const { ExploreMode } = await load("src/story-player/explore/explore.tsx");
const { createExploreSession } = await load(
  "src/story-player/explore/explore-session.ts",
);
const { pilotManifest, pilotInfo } = await load(
  "tests/story-player/explore-harness/pilot.ts",
);
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const manifest = pilotManifest();

const adapter = (scene) => ({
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

const CONTROLS = 'button, a[href], input, select, textarea, [role="combobox"]';

async function mount(source = manifest) {
  const session = createExploreSession({
    manifest: source,
    persist: false,
    hash: `#story/${source.story}`,
    adapterFor: adapter,
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      h(
        ThemeProvider,
        { storageKey: null },
        h(ExploreMode, { session, info: pilotInfo }),
      ),
    ),
  );
  return {
    session,
    q: (s) => host.querySelector(s),
    close: async () => {
      await act(async () => root.unmount());
      session.dispose();
      host.remove();
    },
  };
}

test("the reader's story page is the v2 board: one row per route, accent Play on the main route, no picker, no routes page", async () => {
  const page = await mount();
  try {
    const opening = page.q('[data-slot="explore-opening"]');
    assert.ok(opening, "the story page is drawn");
    assert.equal(opening.getAttribute("data-layout"), "storyline");
    assert.equal(opening.getAttribute("data-board"), "v2");
    // The DG-363 picker is gone; every route is a row that carries its own Play.
    assert.equal(page.q('[data-explore="route-picker-button"]'), null);
    const rows = [...document.querySelectorAll("[data-board-route]")];
    assert.deepEqual(
      rows.map((row) => row.getAttribute("data-board-route")),
      manifest.routes.map((route) => route.id),
    );
    assert.ok(page.q('[data-board-strip] [data-explore="scene"]'));
    const mainId =
      manifest.routes.find((r) => r.default)?.id ?? manifest.routes[0].id;
    const start = page.q('[data-explore="start"]');
    assert.ok(start, "Play on the main route");
    assert.equal(start.getAttribute("data-route"), mainId);
    assert.equal(document.querySelectorAll('[data-explore="start"]').length, 1);
    assert.deepEqual(
      [...document.querySelectorAll('[data-board-action="play"]')]
        .filter((b) => b.classList.contains("bg-primary"))
        .map((b) => b.getAttribute("data-route")),
      [mainId],
      "only the main route's Play is the accent",
    );
    // Reading has no Edit tools.
    assert.equal(page.q("[data-explore-edit]"), null);
  } finally {
    await page.close();
  }
});

test("coming back from a scene focuses that scene's frame on a route line", async () => {
  const page = await mount();
  try {
    await act(async () => {
      await page.session.start();
    });
    const scene = page.session.snapshot().state.node;
    assert.equal(page.session.snapshot().view, "scene");
    await act(async () => {
      page.session.openOpening();
      await page.session.idle();
    });
    const focused = document.activeElement;
    assert.equal(focused?.getAttribute("data-explore"), "scene");
    assert.equal(focused?.getAttribute("data-scene"), scene);
    assert.ok(focused.closest("[data-board-strip]"));
    assert.ok(focused.closest("[data-board-route]"));
  } finally {
    await page.close();
  }
});

// The DG-363 page marked the scene the reader left with a "Where you left off" card. The v2 design
// has no such card (a state is shown once; the reader's place is the focus), so the page must not
// show one.
test("the v2 page shows no where-you-left-off card or marker; the left scene's frame is only focused", async () => {
  const page = await mount();
  try {
    await act(async () => {
      await page.session.start();
    });
    const scene = page.session.snapshot().state.node;
    await act(async () => {
      page.session.openOpening();
      await page.session.idle();
    });
    assert.equal(page.q('[data-explore="left-off"]'), null);
    assert.equal(document.querySelector("[data-here]"), null);
    assert.doesNotMatch(document.body.textContent, /where you left off/i);
    const frame = document.activeElement;
    assert.equal(frame.getAttribute("data-scene"), scene);
    assert.match(
      frame.getAttribute("aria-label"),
      /^.+, scene \d+ of \d+: .+$/,
    );
    assert.doesNotMatch(frame.getAttribute("aria-label"), /left off/i);
  } finally {
    await page.close();
  }
});

// RS-32 3.2 (DG-363 milestone 2) kept a picked scene's detours to three controls. In v2 a scene's
// detours collapse behind one toggle with their count, however many there are, and their frames
// are out of the tab order until it opens.
test("a scene with four detours shows one collapsed toggle with the count; its frames are unreachable until it opens", async () => {
  const extra = ["s-security", "s-appendix"].map((to, i) => ({
    id: `cn-more-${i}`,
    from: "s-overview",
    to,
    meaning: "explore",
    label: `More detail ${i + 1}`,
    via: null,
  }));
  const source = {
    ...manifest,
    connections: [...manifest.connections, ...extra],
  };
  const page = await mount(source);
  try {
    const mainId = source.routes.find((r) => r.default)?.id;
    const cell = page.q(
      `[data-board-route="${mainId}"] [data-board-cell="s-overview"]`,
    );
    assert.ok(cell, "s-overview is on the main route");
    const toggles = cell.querySelectorAll("[data-board-detours]");
    assert.equal(toggles.length, 1, "one control for all its detours");
    const toggle = toggles[0];
    assert.equal(toggle.getAttribute("aria-label"), "4 detours");
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    const detours = [...cell.querySelectorAll("[data-board-detour]")];
    assert.equal(detours.length, 4);
    assert.ok(
      detours.every((el) => el.tabIndex === -1),
      "closed detour frames are not tab stops",
    );
    assert.equal(
      cell.querySelector(".sb-branch").getAttribute("aria-hidden"),
      "true",
    );
    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.ok(
      [...cell.querySelectorAll("[data-board-detour]")].every(
        (el) => el.tabIndex === 0,
      ),
      "open detour frames are reachable",
    );
    // Closed again, four detours add no tab stop beyond their one toggle (the cell's own frame is
    // a tab stop only on the first scene of a line).
    await act(async () => toggle.click());
    assert.deepEqual(
      [...cell.querySelectorAll(CONTROLS)].filter(
        (el) => el.tabIndex >= 0 && !el.closest("[hidden]"),
      ),
      [toggle],
    );
  } finally {
    await page.close();
  }
});
