// DG-363 (RS-32 D2 to D6): the reader host (`ExploreMode`) draws the storyline story page, the
// same page Edit draws, so a reader sees the route picker, the strip and Start; coming back from
// a scene focuses that scene's card on the strip.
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

test("the reader's story page is the storyline page: route picker, strip and Start, no routes page", async () => {
  const page = await mount();
  try {
    const opening = page.q('[data-slot="explore-opening"]');
    assert.ok(opening, "the story page is drawn");
    assert.equal(opening.getAttribute("data-layout"), "storyline");
    assert.ok(page.q('[data-explore="route-picker-button"]'));
    assert.ok(page.q('[data-slot="storyline"] [data-explore="scene"]'));
    const start = page.q('[data-explore="start"]');
    assert.ok(start, "Start the chosen route");
    assert.equal(
      start.getAttribute("data-route"),
      manifest.routes.find((r) => r.default)?.id ?? manifest.routes[0].id,
    );
    // Reading has no Edit tools.
    assert.equal(page.q("[data-explore-edit]"), null);
  } finally {
    await page.close();
  }
});

test("coming back from a scene focuses that scene's card on the storyline strip", async () => {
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
    assert.ok(focused.closest('[data-slot="storyline"]'));
  } finally {
    await page.close();
  }
});

test("the strip card of the scene the reader left says where you left off, and only that card", async () => {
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
    const column = page.q(
      `[data-slot="storyline-scene"][data-scene="${scene}"]`,
    );
    assert.ok(column, "the scene left off is a strip column");
    assert.ok(column.hasAttribute("data-here"));
    assert.match(
      column.querySelector('[data-explore="scene"]').getAttribute("aria-label"),
      /^Scene 1 of \d+: .+, where you left off$/,
    );
    assert.equal(
      column.querySelector('[data-explore="left-off"]')?.textContent,
      "Where you left off",
    );
    const marked = Array.from(
      document.querySelectorAll('[data-slot="storyline-scene"][data-here]'),
    ).map((each) => each.getAttribute("data-scene"));
    assert.deepEqual(marked, [scene]);
  } finally {
    await page.close();
  }
});

// RS-32 3.2 (DG-363 milestone 2): the reading page keeps at most 8 controls besides the scene
// thumbnails, however many detours the picked scene has. The header and strip spend up to five
// (the hosted walk counts five on a scene without detours), so the picked scene's detours get at
// most three: two chips and one menu with the rest.
const CONTROLS = 'button, a[href], input, select, textarea, [role="combobox"]';
const readingControls = (root) =>
  Array.from(root.querySelectorAll(CONTROLS)).filter(
    (el) =>
      el.getAttribute("data-explore") !== "scene" && !el.closest("[hidden]"),
  );

test("a picked scene with four detours spends at most three controls on them, so the reading page stays at 8 or fewer", async () => {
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
    const opening = page.q('[data-slot="explore-opening"]');
    const column = () =>
      page.q('[data-slot="storyline-scene"][data-scene="s-overview"]');
    await act(async () =>
      column().querySelector('[data-explore="scene"]').click(),
    );
    assert.ok(column().hasAttribute("data-picked"), "s-overview is picked");
    const detourControls = readingControls(column()).filter((el) =>
      ["detour", "more-detours"].includes(el.getAttribute("data-explore")),
    );
    assert.deepEqual(
      detourControls.map((el) => el.getAttribute("data-explore")),
      ["detour", "detour", "more-detours"],
      "two detour chips and one menu for the other two",
    );
    assert.equal(
      column().querySelector('[data-explore="more-detours"]').textContent,
      "2 more detours",
    );
    const controls = readingControls(opening);
    assert.ok(
      controls.length <= 8,
      `${controls.length} controls: ${controls.map((el) => el.getAttribute("data-explore")).join(", ")}`,
    );
  } finally {
    await page.close();
  }
});
