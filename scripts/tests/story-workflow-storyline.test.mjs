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

// The page draws only the map that fits the screen (study 8, N4): a desktop by default, or a
// phone width, answered through `matchMedia` as a browser would.
const atWidth = (width) => (query) => {
  const min = /min-width:\s*(\d+)px/.exec(query);
  return {
    matches: min ? width >= Number(min[1]) : false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  };
};

async function render(props, { width = 1280 } = {}) {
  const matchMedia = window.matchMedia;
  window.matchMedia = atWidth(width);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      h(ThemeProvider, { storageKey: null }, h(ExploreOpening, props)),
    ),
  );
  // The scene film below the fold is drawn from the frame after the first (study 8, N4).
  await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  return {
    host,
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
      window.matchMedia = matchMedia;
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
      q('[data-explore="route-chooser"]').getAttribute("role"),
      "radiogroup",
    );
    assert.equal(
      q('[data-explore="route-chooser"]').getAttribute("aria-label"),
      "Choose a route",
    );
    // Phone (below md): the same choice as a segmented control, one segment per route, the
    // chosen route's summary under it (DG-361 phone layout).
    const segments = qa('[data-explore="route-segment"]');
    assert.deepEqual(
      segments.map((s) => [
        s.dataset.route,
        s.closest('[role="radio"]')?.getAttribute("aria-checked"),
      ]),
      [
        ["rt-main", "true"],
        ["rt-tech", "false"],
      ],
    );
    assert.match(segments[1].textContent, /Technical deep dive/);
    assert.match(
      q('[data-explore="route-segment-summary"]').textContent,
      /^Main route · For business leads · 9 scenes$/,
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
    // A desktop draws the wide map and not the phone's stop list.
    assert.equal(q('[data-explore="route-stops"]'), null);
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
  // Phone: the chosen route as a vertical line of stops, in the route's own order, each
  // opening on that route; its detours are rows under the stop they leave from. The wide map
  // is not drawn at all.
  ui = await render(props(), { width: 390 });
  try {
    const q = (s) => ui.host.querySelector(s);
    const qa = (s) => [...ui.host.querySelectorAll(s)];
    assert.equal(q('[data-explore="route-line-map"]'), null);
    const main = map.routes.find((r) => r.id === "rt-main");
    const phoneStops = qa(
      '[data-explore="route-stops"] [data-explore="route-stop"]',
    );
    assert.equal(q('[data-explore="route-stops"]').dataset.route, "rt-main");
    assert.deepEqual(
      phoneStops.map((b) => b.dataset.scene),
      [...main.stops],
    );
    assert.match(
      phoneStops[0].getAttribute("aria-label"),
      new RegExp(`^Main story, stop 1 of ${main.stops.length}: `),
    );
    await click(phoneStops[1]);
    assert.deepEqual(opens.at(-1), [main.stops[1], "rt-main"]);
    const phoneDetours = qa('[data-explore="route-stop-detour"]');
    assert.deepEqual(
      phoneDetours.map((d) => d.dataset.connection),
      map.detours
        .filter((d) => main.stops.includes(d.from))
        .map((d) => d.connection),
    );
    assert.ok(phoneDetours.length > 0, "the main route has a detour row");
    for (const row of phoneDetours) {
      const detour = map.detours.find(
        (d) => d.connection === row.dataset.connection,
      );
      assert.ok(
        row
          .closest("li")
          .parentElement.closest("li")
          .querySelector(
            `[data-explore="route-stop"][data-scene="${detour.from}"]`,
          ),
        "a detour row sits under the stop it leaves from",
      );
    }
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
      q('[data-explore="route-segment"][data-route="rt-tech"]')
        .closest('[role="radio"]')
        .getAttribute("aria-checked"),
      "true",
    );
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
  ui = await render(props(), { width: 390 });
  try {
    assert.equal(
      ui.host.querySelector('[data-explore="route-stops"]').dataset.route,
      "rt-tech",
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

/** DG-412: an Explore scene view on `manifest`, drawn again after each step of the session. */
async function readerView(authored = manifest, extra = {}) {
  const { ExploreSceneView } = await load(
    "src/story-player/explore/scene-view.tsx",
  );
  const session = createExploreSession({
    manifest: authored,
    persist: false,
    hash: `#story/${authored.story}`,
    adapterFor: adapter,
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const draw = () =>
    act(async () =>
      root.render(
        h(
          ThemeProvider,
          { storageKey: null },
          extra.wrap
            ? extra.wrap(
                h(ExploreSceneView, {
                  session,
                  snapshot: session.snapshot(),
                  info: pilotInfo,
                  ...extra.props,
                }),
              )
            : h(ExploreSceneView, {
                session,
                snapshot: session.snapshot(),
                info: pilotInfo,
                ...extra.props,
              }),
        ),
      ),
    );
  const q = (sel) => host.querySelector(sel);
  const qa = (sel) => [...host.querySelectorAll(sel)];
  const settle = async () => {
    await session.idle();
    await draw();
  };
  const click = async (el) => {
    await act(async () => el.click());
    await settle();
  };
  const key = async (name, target = document.body) => {
    await act(async () => {
      target.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: name,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await settle();
  };
  const close = async () => {
    await act(async () => root.unmount());
    host.remove();
    session.dispose();
  };
  return { session, host, draw, q, qa, settle, click, key, close };
}

const mainTitle = manifest.routes.find((r) => r.id === "rt-main").title;

test("DG-361, DG-412 reader: the route's stations jump, Next names its scene, one told line, the route's end is one line and a check back to the story", async () => {
  // The demo scene without an explanation: nothing is told under it.
  const authored = {
    ...manifest,
    scenes: manifest.scenes.map((scene) =>
      scene.id === "s-demo" ? { ...scene, explanation: "" } : scene,
    ),
  };
  const v = await readerView(authored, {
    props: { saveFollowUp: async () => ({ open() {} }) },
  });
  const { session, q, qa, click } = v;
  try {
    await session.start("rt-main");
    await v.draw();
    // The stations: every scene of the route, the first current, the mark in each name. DG-412:
    // each station is a plain button in the Tab order (the arrows are the story's, never the
    // line's), its tooltip the scene's title (target-20, `player.html` `.ln`).
    const stops = qa('[data-explore="rail-stop"]');
    assert.equal(stops.length, 9);
    assert.equal(
      q('[data-explore="rail"]').getAttribute("aria-label"),
      "Your place on this route",
    );
    assert.equal(stops[0].getAttribute("aria-current"), "step");
    assert.equal(stops[0].textContent, "1");
    assert.ok(stops.every((s) => s.tabIndex === 0));
    assert.match(
      stops[6].getAttribute("aria-label"),
      /^Go to stop 7 of 9: Content unavailable, not visited$/,
    );
    assert.equal(stops[6].getAttribute("title"), "Content unavailable");
    // The scene's title for screen readers; the route and the place in the one bar (no document
    // bar hosts this view, so it draws its own); the explanation is the one line under the scene.
    assert.equal(
      q('[data-explore="scene-title"]').textContent,
      "Why decisions wait for data",
    );
    assert.equal(q('[data-explore="route-position"]').textContent, "1 of 9");
    assert.equal(
      q('[data-explore="position"]').textContent,
      `${mainTitle} · 1 of 9`,
    );
    assert.equal(qa('[data-slot="reader-bar"]').length, 1);
    assert.ok(q('[data-explore="told"] [data-explore="explanation"]'));
    assert.equal(q('[data-explore="panel"]'), null);
    // Next names the next scene, on the pad (the one accent control).
    const next = q('[data-pad="next"]');
    assert.equal(next.getAttribute("aria-label"), "Next, Platform overview");
    assert.equal(q('[data-slot="story-control-strip"]'), null);
    // A click on a station jumps there; the earlier stations read as visited.
    await click(stops[4]);
    assert.equal(session.snapshot().state.node, "s-demo");
    const after = qa('[data-explore="rail-stop"]');
    assert.equal(after[4].dataset.mark, "current");
    assert.equal(after[0].dataset.mark, "visited");
    assert.match(after[0].getAttribute("aria-label"), /, visited$/);
    assert.equal(after[1].dataset.mark, "not-visited");
    // No explanation: no told line.
    assert.equal(q('[data-explore="told"]'), null);
    assert.equal(q('[data-explore="route-position"]').textContent, "5 of 9");
    // The route's end (target-23): one line, and Next is the check back to the story. Owner
    // ruling 2026-11-22: the route's takeaway and next action are told in that same line.
    await act(async () => session.jump("s-next"));
    await v.settle();
    const told = q('[data-explore="told"]');
    assert.equal(told.dataset.kind, "end");
    assert.equal(
      told.textContent,
      `End of ${mainTitle}. Decisions wait on data handling, not on analysis. Book a data review. The other routes are on the story page.`,
    );
    assert.equal(
      told.querySelector('[data-explore="takeaway"]').textContent,
      "Decisions wait on data handling, not on analysis.",
    );
    const action = told.querySelector('[data-explore="next-action"]');
    assert.equal(action.tagName, "A");
    assert.equal(action.getAttribute("href"), "/help/data-review");
    assert.equal(action.textContent, "Book a data review");
    assert.equal(qa('[data-explore="told"]').length, 1, "one line, no card");
    assert.equal(q('[data-slot="explore-ending"]'), null);
    assert.equal(q('[data-explore="unvisited-topics"]'), null);
    const check = q('[data-pad="next"]');
    assert.ok(check.hasAttribute("data-finish"));
    assert.equal(check.getAttribute("aria-label"), "Finish");
    await click(check);
    assert.equal(session.snapshot().view, "opening");
    // Another route from the story page: its own stations.
    await act(async () => session.start("rt-tech"));
    await v.settle();
    assert.equal(session.snapshot().state.route, "rt-tech");
    assert.equal(qa('[data-explore="rail-stop"]').length, 4);
    // A scene opened on its own: the way back and the check only; no route line, no end line.
    await act(async () => session.enterAlone("s-appendix"));
    await v.settle();
    assert.ok(q('[data-explore="back-to-story"]'));
    assert.equal(q('[data-explore="rail"]'), null);
    assert.equal(q('[data-explore="route-position"]'), null);
    assert.ok(q('[data-pad="next"]').hasAttribute("data-finish"));
    assert.equal(q('[data-explore="told"][data-kind="end"]'), null);
  } finally {
    await v.close();
  }
});

test("DG-361, DG-412 reader: in a detour, Next leads back to its scene, the told line says where it hangs, its station's dot is filled", async () => {
  const v = await readerView();
  const { session, q, qa } = v;
  try {
    await session.enterBranch("s-overview", "cn-engine", "rt-main");
    await v.draw();
    assert.equal(session.snapshot().state.node, "s-engine");
    const rail = qa('[data-explore="rail-stop"]');
    assert.equal(rail[1].dataset.mark, "current");
    assert.equal(rail[1].dataset.scene, "s-overview");
    assert.equal(
      q('[data-explore="route-position"]').textContent,
      "detour from 2",
    );
    // target-22: "Detour from scene 2." and the detour's name; no detours line inside it.
    const told = q('[data-explore="told"]');
    assert.equal(told.dataset.kind, "detour");
    assert.match(told.textContent, /^Detour from scene 2\. \S/);
    assert.equal(q('[data-explore="detours"]'), null);
    // The station the detour hangs from carries its dots; the open one is filled.
    const dots = rail[1].parentElement.querySelectorAll(
      '[data-explore="rail-detour"]',
    );
    assert.ok(dots.length >= 1);
    assert.equal(
      rail[1].parentElement.querySelectorAll(
        '[data-explore="rail-detour"][data-open]',
      ).length,
      1,
    );
    const open = [
      ...rail[1].parentElement.querySelectorAll('[data-explore="rail-detour"]'),
    ].findIndex((dot) => dot.hasAttribute("data-open"));
    assert.equal(
      open,
      session.snapshot().nav.directions(session.snapshot().state).detour,
    );
    // Right inside a detour returns to its scene.
    assert.equal(
      q('[data-pad="next"]').getAttribute("aria-label"),
      "Next, Back to “Platform overview”",
    );
    await v.key("ArrowRight");
    assert.equal(session.snapshot().state.node, "s-overview");
    assert.equal(session.snapshot().state.stack.length, 0);
  } finally {
    await v.close();
  }
});

test("DG-412 reader: the arrow keys move the story through the pad, also while the scene has the focus; the detours line enters a detour in one click", async () => {
  const v = await readerView();
  const { session, q, qa, click } = v;
  try {
    await session.start("rt-main");
    await v.draw();
    const first = session.snapshot().state.node;
    await v.key("ArrowRight");
    const second = session.snapshot().state.node;
    assert.notEqual(second, first);
    await v.key("ArrowLeft");
    assert.equal(session.snapshot().state.node, first);
    await v.key("ArrowRight");
    assert.equal(session.snapshot().state.node, "s-overview");
    // A focused element inside the stage (a diagram) still passes the arrows to the story.
    const stage = q('[data-explore="stage"]');
    const inner = document.createElement("button");
    stage.append(inner);
    inner.focus();
    await v.key("ArrowDown", inner);
    assert.equal(session.snapshot().state.stack.length, 1, "Down: a detour");
    await v.key("ArrowUp", inner);
    assert.equal(session.snapshot().state.node, "s-overview");
    assert.equal(session.snapshot().state.stack.length, 0, "Up: back out");
    assert.equal(second, "s-overview");
    inner.remove();
    // The detours line under the scene: one button per detour, each one click away (target-20).
    const line = q('[data-explore="detours"]');
    assert.ok(line, "the scene's detours are named under it");
    const detours = qa('[data-explore="detour"]');
    const directions = session
      .snapshot()
      .nav.directions(session.snapshot().state);
    assert.equal(detours.length, directions.detours.length);
    assert.match(
      line.textContent,
      directions.detours.length === 1
        ? /^Detour from here/
        : /^Detours from here/,
    );
    const last = detours.at(-1);
    await click(last);
    assert.equal(session.snapshot().state.stack.length, 1);
    assert.equal(session.snapshot().state.node, directions.detours.at(-1).to);
    // The pad: Back, Up, Down, Next; Next the one accent (default variant) control.
    assert.deepEqual(
      qa('[data-slot="story-pad"] [data-pad]').map((b) => b.dataset.pad),
      ["back", "up", "down", "next"],
    );
  } finally {
    await v.close();
  }
});

test("DG-412 reader: a document bar that hosts the reader draws its parts; the scene then draws no bar of its own", async () => {
  const {
    useReaderBarHost,
    ReaderBarPlace,
    ReaderBarActions,
    ReaderFollowUpItem,
  } = await load("src/story-player/explore/reader-bar.tsx");
  const seen = [];
  function Bar() {
    const model = useReaderBarHost(manifest.story);
    seen.push(model);
    return model
      ? h(
          "div",
          { "data-test": "doc-bar" },
          h(ReaderBarPlace, { model }),
          h(ReaderBarActions, { model }),
        )
      : null;
  }
  const { TooltipProvider } = await import("@elabs-ai/components-ui");
  const presented = [];
  const edited = [];
  const v = await readerView(manifest, {
    wrap: (view) => h(TooltipProvider, null, h(Bar), view),
    props: {
      draft: true,
      onPresenter: () => presented.push(1),
      onRehearse: () => {},
      onEdit: (key) => edited.push(key),
    },
  });
  const { session, q } = v;
  try {
    await session.start("rt-main");
    await v.draw();
    await v.draw();
    assert.equal(q('[data-slot="reader-bar"]'), null, "no second bar");
    assert.equal(q('[data-explore="draft"]'), null, "the draft is the bar's");
    const bar = q('[data-test="doc-bar"]');
    assert.ok(bar, "the document bar draws the reader's parts");
    assert.equal(
      bar.querySelector('[data-explore="position"]').textContent,
      `${mainTitle} · 1 of 9`,
    );
    const model = seen.at(-1);
    assert.equal(model.followUp.disabled, false);
    bar.querySelector('[data-story-action="presenter-view"]').click();
    bar.querySelector('[data-story-action="edit-scene"]').click();
    assert.deepEqual(presented, [1]);
    const at = session.snapshot().state.node;
    assert.deepEqual(edited, [at]);
    assert.equal(typeof ReaderFollowUpItem, "function");
    // The scene's letters: S presents, E edits, from the page.
    await v.key("s");
    await v.key("e");
    assert.deepEqual(presented, [1, 1]);
    assert.deepEqual(edited, [at, at]);
  } finally {
    // A second bar stays while the scene leaves: leaving clears what it shows.
    const probe = document.createElement("div");
    document.body.append(probe);
    const probeRoot = createRoot(probe);
    await act(async () =>
      probeRoot.render(
        h(
          ThemeProvider,
          { storageKey: null },
          h(TooltipProvider, null, h(Bar)),
        ),
      ),
    );
    assert.ok(seen.at(-1), "the probe sees the reader");
    await v.close();
    assert.equal(seen.at(-1), null);
    await act(async () => probeRoot.unmount());
    probe.remove();
  }
});

test("DG-412 reader: back on the story page the document bar shows the story's own controls again, while the scene view stays mounted", async () => {
  const { useReaderBarHost } = await load(
    "src/story-player/explore/reader-bar.tsx",
  );
  const seen = [];
  function Bar() {
    seen.push(useReaderBarHost(manifest.story));
    return null;
  }
  const v = await readerView(manifest, {
    wrap: (view) => h("div", null, h(Bar), view),
  });
  const { session } = v;
  try {
    await session.start("rt-main");
    await v.draw();
    await v.draw();
    assert.ok(seen.at(-1), "reading a scene, the bar hosts the reader");
    // The bar's back, as the reader's Escape: the story page.
    await act(async () => seen.at(-1).back());
    await v.draw();
    assert.equal(session.snapshot().view, "opening");
    assert.equal(
      seen.at(-1),
      null,
      "on the story page the bar is the story's again (pencil, download, More)",
    );
    // Reading again hosts the reader again.
    await session.start("rt-main");
    await v.draw();
    assert.ok(seen.at(-1), "back in a scene, the bar hosts the reader again");
  } finally {
    await v.close();
  }
});

/** Opens a Radix menu from its trigger, as a keyboard does. */
const openMenu = (trigger) =>
  act(async () => {
    trigger.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
  });

test("DG-412 reader (owner ruling 2026-11-22): Esc goes back to the story page, as the bar's back does; not while a menu, popover or dialog is open", async () => {
  const { READER_BAR_LABELS } = await load(
    "src/story-player/explore/reader-bar.tsx",
  );
  const v = await readerView(manifest, {
    props: { onRehearse: () => {} },
  });
  const { session, q } = v;
  try {
    await session.start("rt-main");
    await v.draw();
    await v.key("ArrowRight");
    assert.equal(session.snapshot().state.node, "s-overview");
    // The back's name and its key: the tooltip says Esc.
    const back = q('[data-explore="storyline"]');
    assert.equal(back.getAttribute("aria-keyshortcuts"), "Escape");
    assert.equal(READER_BAR_LABELS.backKey, "Esc");
    // An open dialog, popover or menu owns Esc, wherever the focus is.
    for (const layer of [
      '<div role="dialog" data-state="open"></div>',
      '<div role="menu" data-state="open"></div>',
      '<div data-radix-popper-content-wrapper><div data-state="open"></div></div>',
    ]) {
      const open = document.createElement("div");
      open.innerHTML = layer;
      document.body.append(open);
      await v.key("Escape");
      open.remove();
      assert.equal(session.snapshot().view, "scene", `Esc kept by ${layer}`);
    }
    // The reader's own More menu: Esc closes the menu only.
    await openMenu(q('[data-story-action="player-menu"]'));
    const item = document.querySelector('[data-story-menu="rehearse"]');
    assert.ok(item, "the menu is open");
    await v.key("Escape", item);
    assert.equal(session.snapshot().view, "scene", "Esc closed the menu only");
    assert.equal(session.snapshot().state.node, "s-overview");
    // A text field keeps its Esc.
    const field = document.createElement("input");
    q('[data-slot="reader-line"]').append(field);
    await v.key("Escape", field);
    field.remove();
    assert.equal(session.snapshot().view, "scene", "a field keeps Esc");
    // With nothing open, Esc is the way back to the story page.
    await v.key("Escape");
    assert.equal(session.snapshot().view, "opening");
  } finally {
    await v.close();
  }
});

test("DG-412 reader (owner ruling 2026-11-22): More shows when its one line is Create follow-up draft (no Rehearse)", async () => {
  const v = await readerView(manifest, {
    props: { saveFollowUp: async () => ({ open() {} }) },
  });
  const { session, q } = v;
  try {
    await session.start("rt-main");
    await v.draw();
    const more = q('[data-story-action="player-menu"]');
    assert.ok(more, "More is in the bar without Rehearse");
    await openMenu(more);
    assert.ok(document.querySelector('[data-story-menu="follow-up"]'));
    assert.equal(document.querySelector('[data-story-menu="rehearse"]'), null);
  } finally {
    await v.close();
  }
});

test("DG-412 reader (owner ruling 2026-11-22): the place in the bar names the section the scene sits in", async () => {
  const v = await readerView();
  const { session, q } = v;
  try {
    await session.start("rt-main");
    await v.draw();
    assert.equal(q('[data-explore="section-title"]'), null, "no section");
    await act(async () => session.jump("in-gov/s-why"));
    await v.settle();
    assert.equal(
      q('[data-explore="section-title"]').textContent,
      "Governance essentials",
    );
    assert.equal(
      q('[data-explore="position"]').textContent,
      `Governance essentials · ${mainTitle} · 3 of 9`,
    );
    assert.equal(q('[data-explore="route-position"]').textContent, "3 of 9");
    // Still one bar: no line of its own for the section.
    assert.equal(
      q('[data-explore="section-title"]').closest('[data-slot="reader-bar"]'),
      q('[data-slot="reader-bar"]'),
    );
  } finally {
    await v.close();
  }
  // The story's own section (DG-411 `groups`) is named the same way.
  const own = await readerView(manifest, {
    props: {
      info: {
        ...pilotInfo,
        groups: [{ title: "The demo", scenes: ["s-demo"] }],
      },
    },
  });
  try {
    await own.session.start("rt-main");
    await act(async () => own.session.jump("s-demo"));
    await own.settle();
    assert.equal(
      own.q('[data-explore="position"]').textContent,
      `The demo · ${mainTitle} · 5 of 9`,
    );
  } finally {
    await own.close();
  }
});

test("DG-412 reader (owner ruling 2026-11-22): the phone's More starts a follow-up and has no Export; the story page's keeps Export", async () => {
  const { DiagramOptionsMenu } = await load("src/shell/top-bar.tsx");
  const runs = [];
  const reader = {
    storyId: manifest.story,
    alone: false,
    place: null,
    editLabel: "Edit this scene",
    back() {},
    followUp: { disabled: false, run: () => runs.push(1) },
  };
  const lines = {};
  for (const [name, model] of [
    ["page", null],
    ["reader", reader],
  ]) {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(
          h(
            ThemeProvider,
            { storageKey: null },
            h(DiagramOptionsMenu, {
              managedPath: null,
              kind: "architecture",
              direction: undefined,
              nodeStyle: undefined,
              disabled: false,
              edit: false,
              lensDisabled: false,
              hasOverride: false,
              viewDirection: undefined,
              viewNodeStyle: undefined,
              onViewDirectionChange() {},
              onViewNodeStyleChange() {},
              onReset() {},
              phone: true,
              canvasView: false,
              presentStoryId: manifest.story,
              reader: model,
            }),
          ),
        ),
      );
      await openMenu(host.querySelector('[data-slot="document-file-menu"]'));
      const menu = document.querySelector('[role="menu"]');
      lines[name] = [...menu.querySelectorAll('[role="menuitem"]')].map(
        (item) => item.dataset.storyMenu ?? item.textContent.trim(),
      );
      if (model) {
        const item = menu.querySelector('[data-story-menu="follow-up"]');
        await act(async () =>
          item.dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
        );
      }
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  }
  assert.ok(lines.page.includes("Export"), "the story page offers Export");
  assert.ok(!lines.page.includes("follow-up"));
  assert.ok(lines.reader.includes("follow-up"), "the reader's More");
  assert.ok(!lines.reader.includes("Export"), "no Export in the reader");
  assert.ok(!lines.reader.some((line) => /\bpdf\b|download/i.test(line)));
  assert.ok(lines.reader.includes("rehearse"));
  assert.deepEqual(runs, [1], "the line starts the follow-up");
});
