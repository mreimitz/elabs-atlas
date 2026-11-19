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
const { routeMapModel } = await load(
  "src/story-player/explore/route-map-model.ts",
);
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

test("DG-361 story page: route chooser, Start, line map and scene cards on the chosen route", async () => {
  const opens = [],
    starts = [],
    routes = [],
    tabs = [],
    chosen = [],
    detours = [],
    previews = [];
  const model = openingModel(manifest, pilotInfo);
  const map = routeMapModel(manifest, pilotInfo);
  let tab = "routes";
  let selectedRoute = null;
  const props = () => ({
    model,
    map,
    tab,
    selectedRoute,
    onSelectRoute: (id) => chosen.push(id),
    onTab: (next) => tabs.push(next),
    onStart: (id) => starts.push(id),
    onRoute: (id) => routes.push(id),
    onScene: (key, routeId) => opens.push([key, routeId ?? null]),
    onDetour: (d, routeId) => detours.push([d.connection, routeId]),
    picture: (key) => {
      previews.push(key);
      return h("span", {}, "Preview");
    },
  });
  const click = (el) => act(async () => el.click());
  let ui = await render(props());
  try {
    const q = (s) => ui.host.querySelector(s);
    const qa = (s) => [...ui.host.querySelectorAll(s)];
    // Header: title, how many routes and scenes, and the cover on the stage.
    const header = q('[data-slot="story-header"]');
    assert.equal(header.querySelector("h1").textContent, model.title);
    assert.equal(
      q('[data-explore="story-eyebrow"]').textContent,
      `Story · 2 routes · ${model.scenes.length} scenes`,
    );
    const stage = q('[data-slot="explore-cover"]');
    assert.equal(stage.getAttribute("data-scene"), model.cover.key);
    assert.equal(stage.getAttribute("data-stage"), "cover");
    assert.match(stage.textContent, /Story cover/);
    assert.ok(previews.includes(model.cover.key), "the cover draws its scene");
    // The chooser: one radio per route, the main route first and chosen, each with what it
    // adds or skips against the main route.
    const choices = qa('[data-explore="route-choice"]');
    assert.deepEqual(
      choices.map((c) => [c.dataset.route, c.dataset.state]),
      [
        ["rt-main", "checked"],
        ["rt-tech", "unchecked"],
      ],
    );
    assert.match(choices[0].textContent, /Main route/);
    assert.match(choices[0].textContent, /9 scenes/);
    assert.equal(
      choices[1].querySelector('[data-explore="route-summary"]').textContent,
      // The governance section counts as its two scenes.
      "For architects · Adds Architecture and Security detail, skips 7 scenes",
    );
    assert.equal(
      q('[role="radiogroup"]').getAttribute("aria-label"),
      "Choose a route",
    );
    // Start reads the chosen route; choosing a route starts nothing.
    const start = q('[data-explore="start"]');
    assert.equal(start.dataset.state, "start");
    assert.match(start.textContent, /Start Main story/);
    assert.match(q('[data-explore="story-length"]').textContent, /9 scenes/);
    await click(start);
    assert.deepEqual(starts, ["rt-main"]);
    // The map: one lane per route, one column per scene in story order.
    assert.equal(qa('[data-explore="map-column"]').length, map.columns.length);
    assert.deepEqual(
      qa('[data-explore="map-lane"]').map((l) =>
        l.getAttribute("aria-pressed"),
      ),
      ["true", "false"],
    );
    assert.equal(
      qa('[data-explore="map-stop"][data-route="rt-tech"]').length,
      4,
    );
    // This route: the main route's scenes in reading order, each opening on that route.
    const cards = qa('[data-explore="scene"]');
    assert.deepEqual(
      cards.map((c) => c.dataset.scene),
      model.routes[0].scenes.map((s) => s.key),
    );
    assert.match(
      cards[1].getAttribute("aria-label"),
      /^Open scene 2: Platform overview\. On Main story, Technical deep dive\.$/,
    );
    await click(cards[1]);
    assert.deepEqual(opens.at(-1), ["s-overview", "rt-main"]);
    // A stop opens on its own route; a detour leaves from the chosen route.
    await click(
      q('[data-explore="map-stop"][data-route="rt-tech"][data-scene="s-arch"]'),
    );
    assert.deepEqual(opens.at(-1), ["s-arch", "rt-tech"]);
    await click(q('[data-explore="map-detour"][data-connection="cn-arch"]'));
    assert.deepEqual(detours, [["cn-arch", "rt-main"]]);
    // The route's visual story map (DG-360) stays one click away.
    await click(q('[data-explore="route"][data-route="rt-main"]'));
    assert.deepEqual(routes, ["rt-main"]);
    assert.deepEqual(starts, ["rt-main"]);
    await act(async () =>
      q('[data-explore="tab-scenes"]').dispatchEvent(
        new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
      ),
    );
    assert.deepEqual(tabs, ["scenes"]);
    await click(
      q('[data-explore="route-choice"][data-route="rt-tech"]').querySelector(
        '[role="radio"]',
      ),
    );
    assert.deepEqual(chosen, ["rt-tech"]);
    assert.deepEqual(starts, ["rt-main"], "choosing never starts playback");
    assert.equal(
      q('[data-explore="map-lane"][aria-pressed="true"]').dataset.route,
      "rt-tech",
      "the page follows the choice before the host answers",
    );
  } finally {
    await ui.close();
  }
  // The technical route chosen: Start, the lanes and the cards follow it.
  selectedRoute = "rt-tech";
  ui = await render(props());
  try {
    const q = (s) => ui.host.querySelector(s);
    const start = q('[data-explore="start"]');
    assert.equal(start.dataset.route, "rt-tech");
    assert.match(start.textContent, /Start Technical deep dive/);
    assert.match(q('[data-explore="story-length"]').textContent, /architects/);
    assert.equal(
      q('[data-explore="map-lane"][aria-pressed="true"]').dataset.route,
      "rt-tech",
    );
    assert.equal(
      q('[data-explore="map-line"][data-state="chosen"]').dataset.route,
      "rt-tech",
    );
    assert.deepEqual(
      [...ui.host.querySelectorAll('[data-explore="scene"]')].map(
        (c) => c.dataset.scene,
      ),
      ["s-overview", "s-arch", "s-security", "s-next"],
    );
  } finally {
    await ui.close();
  }
  // All scenes: every scene; one on the chosen route opens on it, any other opens alone.
  selectedRoute = null;
  tab = "scenes";
  ui = await render(props());
  try {
    assert.equal(
      ui.host.querySelectorAll('[data-slot="storyline-scene"]').length,
      manifest.scenes.length,
      "every scene, on or off a route",
    );
    const card = (key) =>
      ui.host.querySelector(`[data-explore="scene"][data-scene="${key}"]`);
    await click(card("s-appendix"));
    assert.deepEqual(opens.at(-1), ["s-appendix", null]);
    await click(card("s-demo"));
    assert.deepEqual(opens.at(-1), ["s-demo", "rt-main"]);
    for (const scene of manifest.scenes.filter(
      (scene) => scene.status !== "ok",
    )) {
      assert.ok(
        !previews.includes(scene.id),
        "unreadable scenes never request previews",
      );
      const shown = ui.host.querySelector(
        `[data-slot="storyline-scene"][data-scene="${scene.id}"]`,
      );
      assert.ok(shown.textContent.includes("Content unavailable"));
    }
  } finally {
    await ui.close();
  }
});

test("DG-361 Continue: a route read part way resumes where the reader left off, in this tab only", async () => {
  const opens = [],
    starts = [];
  const model = openingModel(manifest, pilotInfo);
  const map = routeMapModel(manifest, pilotInfo);
  const props = (resumeAt, visited) => ({
    model,
    map,
    resumeAt,
    visited,
    onStart: (id) => starts.push(id),
    onRoute() {},
    onScene: (key, routeId) => opens.push([key, routeId ?? null]),
  });
  let ui = await render(
    props(
      new Map([["rt-main", "s-demo"]]),
      new Set(["s-open", "s-overview", "s-demo"]),
    ),
  );
  try {
    const q = (s) => ui.host.querySelector(s);
    const start = q('[data-explore="start"]');
    assert.equal(start.dataset.state, "continue");
    assert.match(start.textContent, /Continue Main story/);
    assert.match(
      q('[data-explore="story-length"]').textContent,
      /3 of 9 scenes seen/,
    );
    const stage = q('[data-slot="explore-cover"]');
    assert.equal(stage.dataset.scene, "s-demo");
    assert.equal(stage.dataset.stage, "resume");
    assert.match(stage.textContent, /Where you left off/);
    const here = q('[data-explore="map-stop"][data-here]');
    assert.equal(here.dataset.scene, "s-demo");
    assert.match(here.getAttribute("aria-label"), /where you left off/);
    assert.ok(
      q(
        '[data-explore="map-stop"][data-route="rt-main"][data-scene="s-open"]',
      ).hasAttribute("data-visited"),
    );
    await act(async () => start.click());
    assert.deepEqual(opens, [["s-demo", "rt-main"]]);
    assert.deepEqual(starts, []);
  } finally {
    await ui.close();
  }
  // At the route's last scene there is nothing to continue: Start again.
  ui = await render(props(new Map([["rt-main", "s-next"]]), new Set()));
  try {
    assert.equal(
      ui.host.querySelector('[data-explore="start"]').dataset.state,
      "start",
    );
  } finally {
    await ui.close();
  }
});

test("DG-361 the line map is one Tab stop; arrows move between stops, lanes and columns", async () => {
  const model = openingModel(manifest, pilotInfo);
  const map = routeMapModel(manifest, pilotInfo);
  const ui = await render({
    model,
    map,
    onStart() {},
    onRoute() {},
    onScene() {},
  });
  try {
    const scroller = ui.host.querySelector('[data-explore="route-line-map"]');
    const tabbable = [...scroller.querySelectorAll("[data-map-item]")].filter(
      (el) => el.tabIndex === 0,
    );
    assert.equal(tabbable.length, 1, "one Tab stop for the whole map");
    assert.equal(tabbable[0].dataset.scene, "s-open");
    const key = (k) =>
      act(async () =>
        document.activeElement.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: k, bubbles: true }),
        ),
      );
    await act(async () => tabbable[0].focus());
    assert.equal(
      ui.host.querySelector('[data-slot="explore-cover"]').dataset.scene,
      "s-open",
    );
    await key("ArrowRight");
    assert.equal(document.activeElement.dataset.scene, "s-overview");
    assert.equal(
      ui.host.querySelector('[data-slot="explore-cover"]').dataset.stage,
      "preview",
      "a focused stop shows on the stage",
    );
    await key("ArrowDown");
    assert.equal(document.activeElement.dataset.route, "rt-tech");
    assert.equal(document.activeElement.dataset.scene, "s-overview");
    await key("End");
    assert.equal(document.activeElement.dataset.scene, "s-next");
    await key("Home");
    assert.equal(document.activeElement.dataset.explore, "map-lane");
    assert.equal(
      [...scroller.querySelectorAll("[data-map-item]")].filter(
        (el) => el.tabIndex === 0,
      ).length,
      1,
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
    map: routeMapModel(manifest),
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

test("DG-361 the session keeps, per route, where the reader left off; a scene read alone moves nothing", async () => {
  const session = createExploreSession({
    manifest,
    persist: false,
    hash: `#story/${manifest.story}`,
    adapterFor: adapter,
  });
  const stage = document.createElement("div");
  document.body.append(stage);
  session.attachStage(stage);
  try {
    assert.equal(session.snapshot().resumeAt.size, 0);
    await session.start("rt-main");
    await session.run({ op: "continue" });
    const left = session.snapshot().state.node;
    session.openOpening();
    await session.idle();
    assert.deepEqual([...session.snapshot().resumeAt], [["rt-main", left]]);
    await session.start("rt-tech");
    session.openOpening();
    await session.idle();
    assert.deepEqual(
      [...session.snapshot().resumeAt],
      [
        ["rt-main", left],
        ["rt-tech", "s-overview"],
      ],
    );
    assert.equal(session.snapshot().selectedRoute, "rt-tech");
    await session.enterAlone("s-appendix");
    session.openOpening();
    await session.idle();
    assert.equal(session.snapshot().resumeAt.get("rt-main"), left);
    assert.equal(session.snapshot().resumeAt.get("rt-tech"), "s-overview");
    assert.equal(session.snapshot().selectedRoute, "rt-tech");
  } finally {
    session.dispose();
    stage.remove();
  }
});
