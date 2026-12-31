// DG-413 deliverable B (RS-32 v2 README, "Flow tab"; owner decisions 2026-11-24): the story page's
// third tab. The address keeps it (`tab=flow`), the chooser lists every route and the whole story,
// the canvas is the host's, the shelf lists the scenes the chosen route does not take, and the
// Edit inspector follows the canvas's selection (route, scene, link).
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
const { openingModel } = await load(
  "src/story-player/explore/explore-model.ts",
);
const { ExploreOpening } = await load("src/story-player/explore/opening.tsx");
const { routeMapModel } = await load(
  "src/story-player/explore/route-map-model.ts",
);
const { createExploreSession } = await load(
  "src/story-player/explore/explore-session.ts",
);
const {
  WHOLE_STORY,
  FLOW_LABELS,
  chosenFlowRoute,
  flowInspectorMode,
  flowRouteOptions,
} = await load("src/story-player/explore/story-board-flow-model.ts");
const { FlowShelf } = await load(
  "src/story-player/explore/story-board-flow.tsx",
);
const { FLOW_SCENE_MIME } = await load("src/story-studio/flow-route.ts");
const { readStudio } = await load("src/story-studio/studio-model.ts");
const { pilotManifest, pilotInfo } = await load(
  "tests/story-player/explore-harness/pilot.ts",
);
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const manifest = pilotManifest();
const model = openingModel(manifest, pilotInfo);
const map = routeMapModel(manifest, pilotInfo);

// The studio's model of a story with the pilot's ids: the canvas, the shelf and the inspector
// read this; the board's rows read the pilot.
const STORY = `---
title: "Flow"
story:
  scenes:
    - { id: s-open, type: slide, title: "Opening" }
    - { id: s-overview, type: slide, title: "Overview" }
    - { id: s-arch, type: slide, title: "Architecture" }
    - { id: s-demo, type: slide, title: "Demo" }
    - { id: s-next, type: slide, title: "Next steps" }
    - { id: s-appendix, type: slide, title: "Appendix" }
  connections:
    - id: cn-arch
      from: s-overview
      to: s-arch
      meaning: explore
      label: "Explore the architecture"
  routes:
    - id: rt-main
      title: Main story
      default: true
      stops: [s-open, s-overview, s-demo, s-next]
    - id: rt-tech
      title: Technical deep dive
      stops: [s-overview, s-arch, s-next]
---

--- {#s-open}
# Opening

--- {#s-overview}
# Overview

--- {#s-arch}
# Architecture

--- {#s-demo}
# Demo

--- {#s-next}
# Next steps

--- {#s-appendix}
# Appendix
`;
const studioModel = readStudio(STORY);

async function mount(props) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const draw = (next) =>
    act(async () =>
      root.render(
        h(
          ThemeProvider,
          { storageKey: null },
          h(ExploreOpening, { layout: "storyline", ...next }),
        ),
      ),
    );
  await draw(props);
  return {
    host,
    draw,
    q: (s) => host.querySelector(s),
    qa: (s) => [...host.querySelectorAll(s)],
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const click = (el) => act(async () => el.click());

const reading = (calls) => ({
  model,
  map,
  onStart: (id) => calls.push(["start", id]),
  onRoute: (id) => calls.push(["route", id]),
  onScene: (key, routeId) => calls.push(["scene", key, routeId ?? null]),
  onTab: (tab) => calls.push(["tab", tab]),
  picture: () => h("span", {}, "Preview"),
});
const canvasOf = (calls) => ({
  canvas: (route) => {
    calls.push(["canvas", route]);
    return h("div", { "data-test-canvas": route });
  },
});

function editActions(calls) {
  const rec =
    (name) =>
    (...args) =>
      void calls.push([name, ...args]);
  return {
    description: null,
    cover: null,
    canUndo: true,
    canRedo: false,
    canAddRoute: true,
    renameRoute: null,
    ownScenes: new Set(map.columns.map((c) => c.key)),
    checks: [],
    optionalStops: () => new Set(),
    visibilityOf: () => "stop",
    explanationOf: () => null,
    onlyStopOf: () => null,
    canMove: () => true,
    canStop: () => true,
    sectionOfGroup: () => null,
    ...Object.fromEntries(
      [
        "onUndo",
        "onRedo",
        "onArrange",
        "onNewRoute",
        "onRenameRoute",
        "onRouteAudience",
        "onMainRoute",
        "onDeleteRoute",
        "onRenameShown",
        "onRenameScene",
        "onDeleteScene",
        "onMove",
        "onCover",
        "onAddDetour",
        "onRelabelDetour",
        "onRemoveDetour",
        "onTitle",
        "onDescription",
        "onAddScene",
        "onAddStop",
        "onRemoveStop",
        "onInsert",
        "onExplanation",
        "onVisibility",
        "onEditScene",
        "onAddDetailScene",
        "onDuplicate",
        "onMoves",
        "onOperations",
        "onAddSceneToSection",
        "onNewSection",
      ].map((name) => [name, rec(name)]),
    ),
  };
}

function studio(calls, selection = null) {
  return {
    path: "test:flow",
    text: STORY,
    model: studioModel,
    editable: true,
    selection,
    apply: (operations, label) => {
      calls.push(["apply", operations, label]);
      return true;
    },
    propose: (operations, label) => {
      calls.push(["propose", operations, label]);
      return true;
    },
    select: (id) => calls.push(["select", id]),
    open: (id) => calls.push(["open", id]),
    announce: (message) => calls.push(["announce", message]),
  };
}

function dragEvent(type) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const data = new Map();
  Object.defineProperty(event, "dataTransfer", {
    value: {
      effectAllowed: "all",
      dropEffect: "none",
      setData: (k, v) => data.set(k, v),
      getData: (k) => data.get(k) ?? "",
    },
  });
  return { event, data };
}

test("DG-413 the address keeps the Flow tab: tab=flow is written and read back", async () => {
  const opening = `#story/${manifest.story}`;
  window.history.replaceState({}, "", opening);
  const session = createExploreSession({
    manifest,
    hash: opening,
    adapterFor: () => null,
  });
  session.setOpeningTab("flow");
  assert.equal(session.snapshot().openingTab, "flow");
  assert.equal(window.location.hash, `${opening}&tab=flow`);
  session.setOpeningTab("routes");
  assert.equal(window.location.hash, opening, "Routes writes no tab");

  const again = createExploreSession({
    manifest,
    hash: `${opening}&tab=flow`,
    adapterFor: () => null,
  });
  assert.equal(again.snapshot().openingTab, "flow", "an address opens Flow");
});

test("DG-413 the chooser lists every route (the main one marked) and then Whole story; the canvas falls back to the page's route, then the main one", () => {
  const routes = [
    { id: "rt-main", title: "Main story", main: true },
    { id: "rt-tech", title: "Technical deep dive", main: false },
  ];
  assert.deepEqual(flowRouteOptions(routes), [
    { value: "rt-main", label: "Main story · Main" },
    { value: "rt-tech", label: "Technical deep dive" },
    { value: WHOLE_STORY, label: "Whole story" },
  ]);
  assert.equal(WHOLE_STORY, "__whole");
  assert.equal(chosenFlowRoute(routes, null, null), "rt-main");
  assert.equal(chosenFlowRoute(routes, null, "rt-tech"), "rt-tech");
  assert.equal(chosenFlowRoute(routes, "rt-tech", "rt-main"), "rt-tech");
  assert.equal(chosenFlowRoute(routes, "gone", "also-gone"), "rt-main");
  assert.equal(chosenFlowRoute(routes, WHOLE_STORY, "rt-tech"), WHOLE_STORY);
  assert.equal(chosenFlowRoute([], null, null), WHOLE_STORY);
});

test("DG-413 the Edit inspector follows the canvas: a link shows the link, a scene the scene, anything else the route", () => {
  assert.equal(flowInspectorMode(studioModel, null), "route");
  assert.equal(flowInspectorMode(studioModel, "cn-arch"), "link");
  assert.equal(flowInspectorMode(studioModel, "s-overview"), "scene");
  assert.equal(
    flowInspectorMode(studioModel, "route:s-open>s-overview"),
    "route",
    "a line that is only the route's order is no link",
  );
  assert.equal(flowInspectorMode(studioModel, "nothing-here"), "route");
  assert.equal(flowInspectorMode(null, "cn-arch"), "route");
});

test("DG-413 reading: Flow is the third tab; it draws the chosen route with the chooser and the one accent Play where Find sits", async () => {
  const calls = [];
  const ui = await mount({
    ...reading(calls),
    tab: "flow",
    flow: canvasOf(calls),
  });
  try {
    assert.deepEqual(
      ui.qa("[data-board-tab]").map((t) => t.dataset.boardTab),
      ["routes", "scenes", "flow"],
      "Flow comes after Scenes",
    );
    assert.equal(ui.q('[data-board-tab="flow"]').textContent, FLOW_LABELS.flow);
    assert.ok(ui.q('[data-board-view="flow"]'), "the Flow body");
    assert.equal(
      ui.q("[data-flow-route]").dataset.flowRoute,
      "rt-main",
      "the main route by default",
    );
    assert.ok(ui.q('[data-test-canvas="rt-main"]'), "the host's canvas");
    assert.equal(ui.q("[data-flow-canvas]").dataset.flowCanvas, "route");
    // The Routes tab's controls are not on this tab: no Find, no row Plays, no "+".
    assert.equal(ui.q("[data-board-find]"), null);
    assert.equal(ui.q('[data-board-action="play"]'), null);
    assert.equal(ui.q('[data-board-action="tab-new-route"]'), null);
    assert.equal(ui.q("[data-flow=shelf]"), null, "no shelf in reading");
    const play = ui.q('[data-board-action="flow-play"]');
    assert.equal(play.dataset.route, "rt-main");
    await click(play);
    assert.deepEqual(calls.at(-1), ["start", "rt-main"]);

    // The page's chosen route is the canvas's; the whole story is the free map, Play the main one.
    await ui.draw({
      ...reading(calls),
      tab: "flow",
      selectedRoute: "rt-tech",
      flow: canvasOf(calls),
    });
    assert.equal(ui.q("[data-flow-route]").dataset.flowRoute, "rt-tech");
    assert.ok(ui.q('[data-test-canvas="rt-tech"]'));
    assert.equal(
      ui.q('[data-board-action="flow-play"]').dataset.route,
      "rt-tech",
    );
    await ui.draw({
      ...reading(calls),
      tab: "flow",
      selectedRoute: "rt-tech",
      flow: { ...canvasOf(calls), route: WHOLE_STORY },
    });
    assert.ok(ui.q(`[data-test-canvas="${WHOLE_STORY}"]`));
    assert.equal(ui.q("[data-flow-canvas]").dataset.flowCanvas, "whole");
    assert.equal(
      ui.q('[data-board-action="flow-play"]').dataset.route,
      "rt-main",
      "Whole story plays the main route",
    );

    // ArrowRight from Scenes reaches Flow (the tab list's own keys).
    await ui.draw({ ...reading(calls), tab: "scenes", flow: canvasOf(calls) });
    const scenes = ui.q('[data-board-tab="scenes"]');
    scenes.focus();
    await act(async () =>
      scenes.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "ArrowRight",
          bubbles: true,
        }),
      ),
    );
    // Radix's roving focus moves focus in a setTimeout(0) after the keydown; wait one task so
    // that timer (queued first) has run before the check, instead of racing it under load.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    assert.equal(document.activeElement, ui.q('[data-board-tab="flow"]'));
  } finally {
    await ui.close();
  }
});

test("DG-413 without a canvas the page keeps two tabs, and an address on Flow shows Routes", async () => {
  const calls = [];
  const ui = await mount({ ...reading(calls), tab: "flow" });
  try {
    assert.deepEqual(
      ui.qa("[data-board-tab]").map((t) => t.dataset.boardTab),
      ["routes", "scenes"],
    );
    assert.ok(ui.q('[data-board-view="routes"]'));
    assert.equal(ui.q("[data-flow-route]"), null);
  } finally {
    await ui.close();
  }
});

test("DG-413 Edit: the route on the canvas, its shelf of scenes it does not take, and an inspector for the route, a link or a scene", async () => {
  const calls = [];
  const props = (selection, route = "rt-main") => ({
    ...reading(calls),
    tab: "flow",
    edit: editActions(calls),
    flow: { ...canvasOf(calls), route, studio: studio(calls, selection) },
  });
  const ui = await mount(props(null));
  try {
    // Done is the Edit accent: no Play here. "+" makes a route; the Routes tab's "+" is hidden.
    assert.equal(ui.q('[data-board-action="flow-play"]'), null);
    assert.equal(ui.q('[data-board-action="tab-new-route"]'), null);
    await click(ui.q('[data-board-action="flow-new-route"]'));
    assert.deepEqual(calls.at(-1), ["onNewRoute"]);

    // The shelf: the scenes not on the route and not hung under one of its stops.
    const shelf = ui.q("[data-flow=shelf]");
    assert.ok(shelf, "a shelf in Edit");
    assert.match(shelf.textContent, /Not on Main story · 1 scene/);
    const tile = ui.q('[data-flow-shelf="s-appendix"]');
    assert.ok(tile, "the off-route scene is on the shelf");
    assert.equal(ui.q('[data-flow-shelf="s-arch"]'), null, "a detour is not");
    assert.equal(tile.getAttribute("draggable"), "true");
    const { event, data } = dragEvent("dragstart");
    await act(async () => void tile.dispatchEvent(event));
    assert.equal(data.get(FLOW_SCENE_MIME), "s-appendix");
    // Without a mouse: the tile's picture adds the scene at the route's end, one apply.
    const add = tile.querySelector('[data-flow-action="add-to-route"]');
    assert.equal(add.tagName, "BUTTON");
    assert.equal(add.dataset.boardTip, "Add to route");
    await click(add);
    const applied = calls.find((c) => c[0] === "apply");
    assert.ok(applied, "one apply");
    assert.ok(
      applied[1].some(
        (op) =>
          op.op === "addStop" &&
          op.route === "rt-main" &&
          op.stop === "s-appendix",
      ),
      JSON.stringify(applied[1]),
    );

    // Nothing selected: the route.
    const inspector = () => ui.q('[data-board="inspector"]');
    assert.equal(inspector().dataset.inspecting, "route");
    assert.equal(ui.q('[data-board-field="route-name"]').value, "Main story");
    assert.ok(ui.q('[data-board-field="route-audience"]'));
    assert.ok(ui.q('[data-board-check="main"]'));
    assert.ok(
      ui.q('[data-board-action="delete-route"]').disabled,
      "the main route is not deleted",
    );
    await click(ui.q('[data-board-action="duplicate-route"]'));
    assert.deepEqual(calls.at(-1), ["onNewRoute", "rt-main"]);

    // A link: its kind as Next / Detour / Link, the label readers see, From and To, delete.
    await ui.draw(props("cn-arch"));
    assert.equal(inspector().dataset.inspecting, "link");
    assert.deepEqual(
      ui.qa("[data-board-kind]").map((k) => k.textContent),
      ["Next", "Detour", "Link"],
    );
    assert.equal(
      ui.q('[data-board-kind="explore"]').getAttribute("data-state"),
      "on",
    );
    assert.equal(
      ui.q('[data-board-field="link-label"]').value,
      "Explore the architecture",
    );
    assert.match(ui.q('[data-board-field="link-from"]').value, /Overview/);
    assert.ok(ui.q('[data-board-field="link-to"]'));
    assert.ok(ui.q('[data-board-action="delete-link"]'));

    // A scene on the route: the scene inspector with Stop / Optional / Off for this route.
    await ui.draw(props("s-overview"));
    assert.equal(inspector().dataset.inspecting, "scene");
    assert.ok(ui.q('[data-board="visibility"]'));

    // The whole story: the free map with its own panels, no board inspector and no shelf.
    await ui.draw(props(null, WHOLE_STORY));
    assert.equal(inspector(), null);
    assert.ok(ui.q("[data-flow-whole]"));
    assert.equal(ui.q("[data-flow=shelf]"), null);
    assert.ok(ui.q(`[data-test-canvas="${WHOLE_STORY}"]`));
  } finally {
    await ui.close();
  }
});

test("DG-413 the shelf names the route, counts its scenes and offers each as a keyboard action", async () => {
  const added = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      h(FlowShelf, {
        routeTitle: "Main story",
        scenes: [
          { key: "s-a", title: "Alpha", kind: "Slide", type: "slide" },
          { key: "s-b", title: "Beta", kind: null, type: "slide" },
        ],
        onAdd: (key) => added.push(key),
      }),
    ),
  );
  try {
    assert.match(host.textContent, /Not on Main story · 2 scenes/);
    const buttons = [
      ...host.querySelectorAll('[data-flow-action="add-to-route"]'),
    ];
    assert.deepEqual(
      buttons.map((b) => b.getAttribute("aria-label")),
      ["Add Alpha to Main story", "Add Beta to Main story"],
    );
    await act(async () => buttons[1].click());
    assert.deepEqual(added, ["s-b"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("DG-664: the board's By line draws the owner's face, 20 px, as decoration", async () => {
  const owned = {
    ...model,
    byline: { ...model.byline, owner: "Dana Reviewer" },
  };
  const view = await mount({ ...reading([]), model: owned });
  try {
    const face = view.q('[data-board="facts"] [data-slot="person-avatar"]');
    assert.ok(face, "the face in the facts");
    assert.equal(face.dataset.faceSize, "xs");
    assert.equal(face.getAttribute("aria-hidden"), "true");
    assert.match(
      view.q('[data-board="facts"]').textContent,
      /By.*Dana Reviewer/,
    );
  } finally {
    await view.close();
  }
});
