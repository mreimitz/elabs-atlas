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
const { openingModel, routeOrder } = await load(
  "src/story-player/explore/explore-model.ts",
);
const { ExploreOpening } = await load("src/story-player/explore/opening.tsx");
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

async function render(props) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      h(ThemeProvider, { storageKey: null }, h(ExploreOpening, props)),
    ),
  );
  return {
    host,
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test("Storyline exposes every route stop and nested/off-route scene with clean labels and no restricted metadata", () => {
  const authored = {
    ...manifest,
    title: "Why ==value== matters",
    scenes: manifest.scenes.map((scene) =>
      scene.id === "s-open"
        ? { ...scene, title: "**Trusted** ==intelligence==" }
        : scene,
    ),
  };
  const model = openingModel(authored, pilotInfo);
  assert.equal(model.title, "Why value matters");
  assert.equal(model.routes[0].scenes[0].title, "Trusted intelligence");
  assert.deepEqual(
    model.routes[0].scenes.map((scene) => scene.key),
    routeOrder(authored, authored.routes[0]),
  );
  assert.equal(
    model.routes[0].scenes.length,
    9,
    "full route, not a three-scene teaser",
  );
  assert.deepEqual(
    model.scenes.map((scene) => scene.key),
    authored.scenes.map((scene) => scene.id),
  );
  assert.ok(
    model.scenes.some(
      (scene) =>
        scene.key === "in-gov/s-audit" &&
        scene.sectionTitle === "Governance essentials",
    ),
  );
  for (const scene of model.scenes.filter((scene) => scene.title === null)) {
    assert.equal(scene.type, null);
    assert.equal(scene.sectionTitle, null);
    assert.deepEqual(scene.branches, []);
  }
});

test("DG-360 story page: header with cover, Routes tab opens a route map, Scenes tab opens scenes alone", async () => {
  const opens = [],
    starts = [],
    routes = [],
    tabs = [],
    previews = [];
  const model = openingModel(manifest, pilotInfo);
  let tab = "routes";
  const props = () => ({
    model,
    tab,
    onTab: (next) => tabs.push(next),
    onStart: (id) => starts.push(id),
    onRoute: (id) => routes.push(id),
    onScene: (key) => opens.push(key),
    picture: (key) => {
      previews.push(key);
      return h("span", {}, "Preview");
    },
  });
  let ui = await render(props());
  try {
    // Header: title, audience and length of the main route, and its first scene as the cover.
    const header = ui.host.querySelector('[data-slot="story-header"]');
    assert.equal(header.querySelector("h1").textContent, model.title);
    assert.equal(
      ui.host
        .querySelector('[data-slot="explore-cover"]')
        .getAttribute("data-scene"),
      model.cover.key,
    );
    assert.ok(previews.includes(model.cover.key), "the cover draws its scene");
    // Routes tab: one card per route; a click opens that route's map, never starts playback.
    assert.equal(
      ui.host.querySelectorAll('[data-explore="route"]').length,
      model.routes.length,
    );
    assert.equal(ui.host.querySelectorAll('[data-explore="scene"]').length, 0);
    await act(async () =>
      ui.host
        .querySelector('[data-explore="route"][data-route="rt-tech"]')
        .click(),
    );
    assert.deepEqual(routes, ["rt-tech"]);
    assert.deepEqual(starts, []);
    await act(async () =>
      ui.host.querySelector('[data-explore="start"]').click(),
    );
    assert.deepEqual(starts, ["rt-main"], "Start reads the main route");
    // Choosing the Scenes tab reports it (Radix tabs activate on mouse down).
    await act(async () =>
      ui.host
        .querySelector('[data-explore="tab-scenes"]')
        .dispatchEvent(
          new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
        ),
    );
    assert.deepEqual(tabs, ["scenes"]);
  } finally {
    await ui.close();
  }
  tab = "scenes";
  ui = await render(props());
  try {
    assert.equal(
      ui.host.querySelectorAll('[data-slot="storyline-scene"]').length,
      manifest.scenes.length,
      "every scene, on or off a route",
    );
    assert.equal(
      ui.host.querySelectorAll('[data-slot="storyline-branches"]').length,
      0,
      "no route branches on the story page",
    );
    const fifth = ui.host.querySelectorAll('[data-explore="scene"]')[4];
    await act(async () => fifth.click());
    assert.deepEqual(opens, [model.scenes[4].key]);
    for (const scene of manifest.scenes.filter(
      (scene) => scene.status !== "ok",
    )) {
      assert.ok(
        !previews.includes(scene.id),
        "unreadable scenes never request previews",
      );
      const card = ui.host.querySelector(
        `[data-slot="storyline-scene"][data-scene="${scene.id}"]`,
      );
      assert.ok(card.textContent.includes("Content unavailable"));
    }
  } finally {
    await ui.close();
  }
});

test("preview work stays deferred until a card approaches the viewport", async () => {
  const observers = [],
    pictures = [];
  const original = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback;
      observers.push(this);
    }
    observe() {}
    disconnect() {}
  };
  const ui = await render({
    model: openingModel(manifest),
    onStart() {},
    onSection() {},
    picture: (key) => {
      pictures.push(key);
      return null;
    },
  });
  try {
    assert.deepEqual(pictures, []);
    await act(async () => observers[0].callback([{ isIntersecting: true }]));
    assert.deepEqual(pictures, ["s-open"]);
  } finally {
    await ui.close();
    globalThis.IntersectionObserver = original;
  }
});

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

test("Storyline route selection stays read-only; scene entry has no invented history and Explore branches return to their origin", async () => {
  const before = JSON.stringify(manifest);
  let loaded = 0;
  const session = createExploreSession({
    manifest,
    persist: false,
    hash: `#story/${manifest.story}`,
    adapterFor(scene) {
      loaded++;
      return adapter(scene);
    },
  });
  const stage = document.createElement("div");
  document.body.append(stage);
  session.attachStage(stage);
  try {
    assert.equal(session.snapshot().view, "opening");
    assert.equal(session.snapshot().state, null);
    assert.equal(loaded, 0);
    // Existing session APIs prove the behavioral regression before exercising new helpers.
    await session.start("rt-tech");
    session.openOpening();
    await session.idle();
    await session.start();
    assert.equal(
      session.snapshot().state.route,
      "rt-tech",
      "returning to Storyline retains the chosen route",
    );
    session.openOpening();
    await session.idle();
    const beforeSelection = session.snapshot().state;
    const loadsBeforeSelection = loaded;
    session.selectRoute("rt-tech");
    assert.equal(session.snapshot().selectedRoute, "rt-tech");
    assert.equal(session.snapshot().state, beforeSelection);
    assert.equal(loaded, loadsBeforeSelection);
    await session.enterScene("s-arch");
    assert.equal(session.snapshot().state.node, "s-arch");
    assert.equal(session.snapshot().state.route, "rt-tech");
    assert.deepEqual(session.snapshot().state.history, []);
    await session.enterBranch("s-overview", "cn-arch", "rt-main");
    assert.equal(session.snapshot().state.node, "s-arch");
    assert.equal(session.snapshot().state.stack.at(-1).origin, "s-overview");
    await session.run({ op: "return" });
    assert.equal(session.snapshot().state.node, "s-overview");
    session.openOpening();
    await session.idle();
    assert.equal(session.snapshot().selectedRoute, "rt-main");
    assert.equal(session.snapshot().view, "opening");
    assert.equal(
      JSON.stringify(manifest),
      before,
      "navigation never mutates authored data",
    );
  } finally {
    session.dispose();
    stage.remove();
  }
});

test("reading a scene and returning to Storyline retain the explicit version", async () => {
  const suffix =
    "&view=revision-pinned&revision=11111111-1111-4111-8111-111111111111";
  const hash = `#story/${manifest.story}${suffix}`;
  window.history.replaceState({}, "", hash);
  const session = createExploreSession({ manifest, hash, adapterFor: adapter });
  try {
    await session.start("rt-tech");
    assert.equal(
      window.location.hash,
      `#story/${manifest.story}/s-overview${suffix}`,
    );
    session.openOpening();
    await session.idle();
    assert.equal(window.location.hash, hash);
  } finally {
    session.dispose();
  }
});

test("a remounted reader restores its scene from a versioned tab address", async () => {
  for (const scene of ["s-arch", "in-gov/s-audit"]) {
    const suffix =
      "&view=revision-live&revision=11111111-1111-4111-8111-111111111111";
    const opening = `#story/${manifest.story}${suffix}`;
    window.history.replaceState({}, "", opening);
    const adapterFor = (scene) => ({
      ...adapter(scene),
      capabilities: { ...adapter(scene).capabilities, beats: true },
      beats: { count: () => 3, goTo() {}, next() {}, previous() {} },
    });
    const storage = { account: "storyline-regression" };
    const previous = createExploreSession({
      manifest,
      hash: opening,
      adapterFor,
      storage,
    });
    await previous.enterScene(scene, "rt-tech");
    await previous.run({ op: "continue" });
    assert.equal(previous.snapshot().state.beat, 1);
    const hash = window.location.hash;
    assert.equal(hash, `#story/${manifest.story}/${scene}/1${suffix}`);
    previous.dispose();
    window.history.replaceState({}, "", "#home");
    window.history.replaceState({}, "", hash);
    const session = createExploreSession({
      manifest,
      hash,
      adapterFor,
      storage,
    });
    const stage = document.createElement("div");
    document.body.append(stage);
    try {
      session.attachStage(stage);
      await session.idle();
      assert.equal(session.snapshot().view, "scene");
      assert.equal(session.snapshot().state.node, scene);
      assert.equal(session.snapshot().state.route, "rt-tech");
      assert.equal(session.snapshot().state.beat, 1);
      assert.equal(window.location.hash, hash);
      assert.ok(stage.querySelector(`[data-scene="${scene}"]`));
    } finally {
      session.dispose();
      stage.remove();
    }
  }
});

test("DG-360 route map: its own link, refresh restores it, a scene opens on that route and Back returns to it", async () => {
  const opening = `#story/${manifest.story}`;
  window.history.replaceState({}, "", opening);
  const session = createExploreSession({
    manifest,
    hash: opening,
    adapterFor: adapter,
  });
  const stage = document.createElement("div");
  document.body.append(stage);
  session.attachStage(stage);
  const length = window.history.length;
  try {
    session.openRoute("rt-tech");
    await session.idle();
    assert.equal(session.snapshot().view, "route");
    assert.equal(session.snapshot().selectedRoute, "rt-tech");
    assert.equal(session.snapshot().state, null, "a map starts no playback");
    assert.equal(window.location.hash, `${opening}&route=rt-tech`);
    assert.equal(window.history.length, length + 1, "the map is its own entry");
    await session.enterScene("s-arch", "rt-tech");
    assert.equal(session.snapshot().state.route, "rt-tech");
    assert.equal(session.snapshot().alone, false);
    assert.equal(window.location.hash, `#story/${manifest.story}/s-arch`);
    assert.equal(
      window.history.length,
      length + 2,
      "the scene does not replace the map, so Back returns to it",
    );
    session.openOpening();
    await session.idle();
    assert.equal(session.snapshot().view, "opening");
  } finally {
    session.dispose();
    stage.remove();
  }
  const refreshed = createExploreSession({
    manifest,
    hash: `${opening}&route=rt-tech`,
    persist: false,
    adapterFor: adapter,
  });
  try {
    assert.equal(refreshed.snapshot().view, "route");
    assert.equal(refreshed.snapshot().selectedRoute, "rt-tech");
  } finally {
    refreshed.dispose();
  }
  const unknown = createExploreSession({
    manifest,
    hash: `${opening}&route=nope`,
    persist: false,
    adapterFor: adapter,
  });
  try {
    assert.equal(unknown.snapshot().view, "opening");
  } finally {
    unknown.dispose();
  }
});

test("DG-360 a scene opened from the Scenes tab stands alone: no route steps, Back to story returns to Scenes", async () => {
  const opening = `#story/${manifest.story}`;
  window.history.replaceState({}, "", opening);
  const session = createExploreSession({
    manifest,
    hash: opening,
    adapterFor: adapter,
  });
  const stage = document.createElement("div");
  document.body.append(stage);
  session.attachStage(stage);
  try {
    session.setOpeningTab("scenes");
    assert.equal(window.location.hash, `${opening}&tab=scenes`);
    await session.enterAlone("s-overview");
    let snap = session.snapshot();
    assert.equal(snap.view, "scene");
    assert.equal(snap.alone, true);
    assert.equal(snap.state.node, "s-overview");
    assert.deepEqual(snap.state.history, []);
    assert.equal(
      window.location.hash,
      `#story/${manifest.story}/s-overview&alone=1`,
    );
    await session.run({ op: "continue" });
    await session.jump("s-arch");
    session.setMap(true);
    snap = session.snapshot();
    assert.equal(snap.state.node, "s-overview", "no step leaves the scene");
    assert.equal(snap.mapOpen, false, "no map");
    session.openOpening();
    await session.idle();
    snap = session.snapshot();
    assert.equal(snap.view, "opening");
    assert.equal(snap.openingTab, "scenes");
    assert.equal(snap.alone, false);
    assert.equal(window.location.hash, `${opening}&tab=scenes`);
  } finally {
    session.dispose();
    stage.remove();
  }
  const reopened = createExploreSession({
    manifest,
    hash: `#story/${manifest.story}/s-overview&alone=1`,
    persist: false,
    adapterFor: adapter,
  });
  try {
    assert.equal(reopened.snapshot().view, "scene");
    assert.equal(reopened.snapshot().alone, true, "refresh keeps it alone");
  } finally {
    reopened.dispose();
  }
});
