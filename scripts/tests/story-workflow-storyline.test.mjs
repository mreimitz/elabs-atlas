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

test("the reading UI displays complete numbered previews; choosing a route does not start it and any scene opens directly", async () => {
  const opens = [],
    starts = [],
    routes = [],
    previews = [];
  const model = openingModel(manifest, pilotInfo);
  const ui = await render({
    model,
    onStart: (id) => starts.push(id),
    onSection() {},
    onSelectRoute: (id) => routes.push(id),
    onScene: (...args) => opens.push(args),
    picture: (key) => {
      previews.push(key);
      return h("span", {}, "Preview");
    },
  });
  try {
    assert.equal(
      ui.host.querySelectorAll(
        'ol[aria-label="Scenes on this route"] [data-explore="scene"]',
      ).length,
      9,
    );
    assert.equal(
      ui.host.querySelectorAll('[data-slot="storyline-scene"]').length,
      manifest.scenes.length,
    );
    assert.equal(
      ui.host.querySelector('[data-explore="scene"]').tagName,
      "BUTTON",
    );
    const fifth = ui.host.querySelectorAll('ol [data-explore="scene"]')[4];
    await act(async () => fifth.click());
    assert.deepEqual(opens, [[model.routes[0].scenes[4].key, "rt-main"]]);
    await act(async () =>
      ui.host.querySelector('[data-route="rt-tech"]').click(),
    );
    assert.deepEqual(starts, []);
    assert.deepEqual(routes, ["rt-tech"]);
    assert.equal(
      ui.host
        .querySelector('[data-route="rt-tech"]')
        .getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      ui.host.querySelectorAll('ol [data-explore="scene"]').length,
      4,
    );
    await act(async () =>
      ui.host.querySelector('[data-explore="start"]').click(),
    );
    assert.deepEqual(starts, ["rt-tech"]);
    for (const scene of manifest.scenes.filter(
      (scene) => scene.status !== "ok",
    ))
      assert.ok(
        !previews.includes(scene.id),
        "unreadable scenes never request previews",
      );
    assert.equal(
      ui.host.querySelector('[data-slot="explore-cover"]'),
      null,
      "the title is not repeated in an oversized cover",
    );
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
