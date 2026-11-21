// DG-363 (RS-32 D2 to D6, D8): the storyline story page, rendered in a DOM. Reading: at most 8
// controls besides the thumbnails, the type ladder only, the chosen route and one comparison
// route, a scene picked on the strip shown at the top right with Play from here. Edit: one click
// from the inspector to the scene's editor, the eye control, problems as sentences with an action
// and backup scenes listed, not counted.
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
const { LADDER_CLASSES } = await load(
  "src/story-player/explore/storyline-model.ts",
);
const { pilotManifest, pilotInfo } = await load(
  "tests/story-player/explore-harness/pilot.ts",
);
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const manifest = pilotManifest();
const model = openingModel(manifest, pilotInfo);
const map = routeMapModel(manifest, pilotInfo);

async function render(props) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      h(
        ThemeProvider,
        { storageKey: null },
        h(ExploreOpening, { layout: "storyline", ...props }),
      ),
    ),
  );
  return {
    host,
    q: (s) => host.querySelector(s),
    qa: (s) => [...host.querySelectorAll(s)],
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const click = (el) => act(async () => el.click());

const reading = (calls = []) => ({
  model,
  map,
  onStart: (id) => calls.push(["start", id]),
  onRoute: (id) => calls.push(["route", id]),
  onScene: (key, routeId) => calls.push(["scene", key, routeId ?? null]),
  onDetour: (d, routeId) => calls.push(["detour", d.connection, routeId]),
  onDownloadPdf: (id) => calls.push(["pdf", id]),
  picture: () => h("span", {}, "Preview"),
});

function editActions(calls, overrides = {}) {
  const rec =
    (name, value) =>
    (...args) => {
      calls.push([name, ...args]);
      return value;
    };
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
      ].map((name) => [name, rec(name)]),
    ),
    ...overrides,
  };
}

/** Every font-size class on the page (colour, alignment and wrapping classes are not sizes). */
const SIZE =
  /^(?:[a-z0-9-]+:)*text-(xs|sm|base|lg|[2-9]?xl|display(?:-[a-z]+)?|kpi(?:-[a-z]+)?|title|subtitle|body|caption|meta|eyebrow|label|heading(?:-[a-z]+)?)$/;
function sizeClasses(host) {
  const out = new Set();
  for (const el of host.querySelectorAll("[class]"))
    for (const name of el.getAttribute("class").split(/\s+/))
      if (SIZE.test(name)) out.add(name.replace(/^(?:[a-z0-9-]+:)*/, ""));
  return out;
}
/** What a reader can operate, without the strip's thumbnails. */
const controls = (host) =>
  [
    ...host.querySelectorAll(
      'button, a[href], input, select, textarea, [role="combobox"], [tabindex="0"]',
    ),
  ].filter((el) => el.dataset.explore !== "scene");

test("DG-363 reading: route picker, Start, the picked scene top right, two route lines, at most 8 controls", async () => {
  const calls = [];
  const ui = await render(reading(calls));
  try {
    assert.equal(
      ui.q('[data-slot="explore-opening"]').dataset.layout,
      "storyline",
    );
    const title = ui.q("h1");
    assert.equal(title.textContent, model.title);
    assert.ok(
      title.classList.contains("text-kpi"),
      "the title is 32 (text-kpi)",
    );
    // The old page's tabs, radio chooser and line map are gone from this layout.
    assert.equal(ui.q('[data-explore="route-chooser"]'), null);
    assert.equal(ui.q('[data-explore="route-line-map"]'), null);
    assert.equal(ui.q('[data-explore="tab-scenes"]'), null);

    const picker = ui.q('[data-explore="route-picker-button"]');
    assert.ok(picker, "one route picker");
    const main = map.routes.find((r) => r.main) ?? map.routes[0];
    assert.equal(picker.dataset.route, main.id);
    assert.ok(ui.q('[data-explore="start"]'));
    assert.ok(ui.q('[data-explore="download-pdf"]'));

    const found = controls(ui.host);
    assert.ok(
      found.length <= 8,
      `at most 8 controls besides thumbnails, found ${found.length}: ${found
        .map(
          (el) =>
            el.dataset.explore ??
            el.getAttribute("aria-label") ??
            el.textContent,
        )
        .join(", ")}`,
    );
    const thumbs = ui.qa('[data-explore="scene"]');
    assert.equal(thumbs.length, map.columns.length + map.unplaced.length);

    // The chosen route and one comparison route; never a third line.
    const lines = new Set(
      ui.qa('[data-explore="strip-line"]').map((el) => el.dataset.route),
    );
    assert.equal(
      lines.size,
      Math.min(2, map.routes.length),
      `route lines: ${[...lines]}`,
    );
    assert.ok(lines.has(main.id));

    for (const size of sizeClasses(ui.host))
      assert.ok(LADDER_CLASSES.has(size), `${size} is on the type ladder`);

    // A thumbnail picks its scene for the panel; Play from here opens it on the route.
    const second = thumbs[1];
    await click(second);
    const panel = ui.q('[data-slot="scene-inspector"]');
    assert.equal(
      panel.dataset.scene,
      second.closest("[data-scene]").dataset.scene,
    );
    assert.equal(second.getAttribute("aria-pressed"), "true");
    await click(ui.q('[data-explore="play-from"]'));
    const played = calls.find((c) => c[0] === "scene");
    assert.equal(played[1], panel.dataset.scene);

    await click(ui.q('[data-explore="start"]'));
    assert.deepEqual(calls.at(-1), ["start", main.id]);
  } finally {
    await ui.close();
  }
});

test("DG-363 edit: one click to Edit slide, the eye control, sentences with an action, backup scenes listed", async () => {
  const calls = [];
  const fixed = [];
  const slide = map.columns.find((c) => c.type === "slide" && !c.restricted);
  assert.ok(slide, "the pilot has a readable slide");
  const edit = editActions(calls, {
    checks: [
      {
        id: "L-413-x",
        code: "L-413",
        sentence:
          "Intro is marked hidden, which a story with routes no longer uses: readers skip it on every route. Use the eye control to take it off every route; that removes the mark.",
        sceneId: slide.key,
        fix: { label: "Take it off every route", run: () => fixed.push(1) },
      },
    ],
  });
  const ui = await render({ ...reading(), edit });
  try {
    // No Confirm or Discard: Undo and Redo.
    assert.ok(ui.q('[data-explore-edit="undo"], [aria-label="Undo"]'));
    for (const word of ["Confirm", "Discard"])
      assert.ok(
        !ui.qa("button").some((b) => b.textContent.trim() === word),
        `no ${word}`,
      );
    assert.ok(ui.q('[data-explore-edit="title"]'), "title edits in place");
    assert.ok(
      ui.q('[data-explore-edit="description"]'),
      "description edits in place",
    );

    const thumb = ui.q(
      `[data-slot="storyline-scene"][data-scene="${slide.key}"] [data-explore="scene"]`,
    );
    await click(thumb);
    const editButton = ui.q('[data-explore-edit="edit-scene"]');
    assert.equal(editButton.textContent.trim(), "Edit slide");
    await click(editButton);
    assert.deepEqual(
      calls.filter((c) => c[0] === "onEditScene"),
      [["onEditScene", slide.key]],
      "Edit slide is one click from the picked scene",
    );

    assert.ok(ui.q('[data-explore-edit="eye"]'), "the eye control");
    await click(ui.q('[data-explore-edit="eye-off"]'));
    const eye = calls.find((c) => c[0] === "onVisibility");
    assert.equal(eye[1], slide.key);
    assert.equal(eye[3], "off");

    await click(ui.q('[data-explore-edit="add-detail"]'));
    assert.equal(calls.find((c) => c[0] === "onAddDetailScene")[1], slide.key);

    const check = ui.q('[data-explore-edit="check"]');
    assert.match(check.textContent, /eye control/);
    assert.doesNotMatch(check.textContent, /L-\d{3}/, "no code shown");
    await click(check.querySelector('[data-explore-edit="check-fix"]'));
    assert.deepEqual(fixed, [1]);

    for (const size of sizeClasses(ui.host))
      assert.ok(LADDER_CLASSES.has(size), `${size} is on the type ladder`);
  } finally {
    await ui.close();
  }
});

test("DG-363 edit: backup scenes are listed under their own heading, never as a problem", async () => {
  // A scene taken off every route is a backup scene (RS-32 motion contract 7).
  const off = manifest.scenes.find(
    (scene) =>
      scene.status === "ok" &&
      manifest.routes.every(
        (r) => r.stops.filter((s) => s !== scene.id).length > 0,
      ) &&
      manifest.routes.some((r) => r.stops.includes(scene.id)),
  ).id;
  const backed = {
    ...manifest,
    routes: manifest.routes.map((r) => ({
      ...r,
      stops: r.stops.filter((s) => s !== off),
    })),
  };
  const backupMap = routeMapModel(backed, pilotInfo);
  assert.ok(backupMap.unplaced.includes(off), `${off} is off every route`);
  const ui = await render({
    ...reading(),
    model: openingModel(backed, pilotInfo),
    map: backupMap,
    edit: editActions([]),
  });
  try {
    const list = ui.q('[data-explore="backup-list"]');
    assert.ok(list, "the backup scenes are listed");
    assert.ok(list.querySelector(`[data-scene="${off}"]`));
    assert.equal(ui.q('[data-slot="page-checks"]').dataset.count, "0");
    assert.equal(ui.q('[data-explore-edit="check"]'), null, "not a problem");
    assert.notEqual(
      ui.q(`[data-slot="storyline-scene"][data-scene="${off}"]`).dataset.backup,
      undefined,
      "the strip shows it as a backup scene",
    );
  } finally {
    await ui.close();
  }
});

// DG-363: the strip's and the grid's edit gestures, driven through the page as a person does.
// Each asserts the one operation list the page hands its host (one apply, so one Undo).
const fire = (el, event) => act(async () => void el.dispatchEvent(event));
/** A drag event with the `dataTransfer` the page writes to (jsdom has no DragEvent). */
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
  return event;
}
async function drag(from, onto) {
  await fire(from, dragEvent("dragstart"));
  await fire(onto, dragEvent("dragover"));
  const over = onto.dataset.over !== undefined;
  await fire(onto, dragEvent("drop"));
  await fire(from, dragEvent("dragend"));
  return over;
}
const clickWith = (el, mods = {}) =>
  fire(
    el,
    new MouseEvent("click", { bubbles: true, cancelable: true, ...mods }),
  );
const key = (el, k, mods = {}) =>
  fire(
    el,
    new KeyboardEvent("keydown", {
      key: k,
      bubbles: true,
      cancelable: true,
      ...mods,
    }),
  );
const mainLine = map.routes.find((r) => r.main) ?? map.routes[0];
const order = [...map.columns.map((c) => c.key), ...map.unplaced];
const restrictedKeys = new Set(
  map.columns.filter((c) => c.restricted).map((c) => c.key),
);

test("DG-363 edit: dragging a scene in the strip moves its stop on each shown route that has it", async () => {
  const calls = [];
  const ui = await render({ ...reading(), edit: editActions(calls) });
  try {
    const li = (k) => ui.q(`[data-slot="storyline-scene"][data-scene="${k}"]`);
    assert.equal(li("s-demo").getAttribute("draggable"), "true");
    const over = await drag(li("s-demo"), li("s-overview"));
    assert.ok(over, "the scene under the pointer is marked while dragging");
    assert.equal(li("s-overview").dataset.over, undefined, "and cleared");
    // rt-main stops at s-demo; rt-tech (the comparison route) does not, so it gets no move.
    assert.deepEqual(
      calls.filter((c) => c[0] === "onMoves"),
      [["onMoves", [{ route: mainLine.id, stop: "s-demo", to: 1 }]]],
    );
    // A drop on itself writes nothing.
    await drag(li("s-demo"), li("s-demo"));
    assert.equal(calls.filter((c) => c[0] === "onMoves").length, 1);
  } finally {
    await ui.close();
  }
});

test("DG-363 edit: the grid selects a range with Shift, adds one with Cmd or Ctrl, and runs bulk actions as one list", async () => {
  const calls = [];
  const ui = await render({ ...reading(), edit: editActions(calls) });
  try {
    assert.equal(ui.q('[data-slot="storyline-grid"]'), null);
    const toggle = ui.q('[data-explore-edit="grid"]');
    await click(toggle);
    assert.equal(toggle.getAttribute("aria-pressed"), "true");
    assert.ok(ui.q('[data-slot="storyline-grid"]'), "Arrange opens the grid");
    const cell = (k) =>
      ui.q(`[data-explore-edit="grid-scene"][data-scene="${k}"]`);
    const pressed = () =>
      ui
        .qa('[data-explore-edit="grid-scene"][aria-pressed="true"]')
        .map((el) => el.dataset.scene);
    const count = () => ui.q('[data-explore-edit="grid-count"]').textContent;

    // Plain click picks one (and the panel shows it); Shift extends to a range in strip order.
    await clickWith(cell(order[0]));
    assert.deepEqual(pressed(), [order[0]]);
    assert.equal(ui.q('[data-slot="scene-inspector"]').dataset.scene, order[0]);
    await clickWith(cell(order[3]), { shiftKey: true });
    const range = order.slice(0, 4);
    assert.deepEqual(new Set(pressed()), new Set(range));
    assert.equal(count(), "4 scenes selected");

    const offs = range.filter(
      (k) => mainLine.stops.includes(k) && !restrictedKeys.has(k),
    );
    assert.ok(offs.length > 1, "the range holds stops of the main route");
    await click(ui.q('[data-explore-edit="bulk-off"]'));
    assert.deepEqual(calls.filter((c) => c[0] === "onOperations").at(-1), [
      "onOperations",
      offs.map((id) => ({
        op: "setSceneVisibility",
        id,
        route: mainLine.id,
        state: "off",
      })),
      "Change 4 scenes",
    ]);

    // Ctrl takes one out of the selection, Cmd puts another in.
    await clickWith(cell(order[1]), { ctrlKey: true });
    const extra = order.find(
      (k) => !range.includes(k) && !restrictedKeys.has(k),
    );
    await clickWith(cell(extra), { metaKey: true });
    const chosen = [order[0], order[2], order[3], extra];
    assert.deepEqual(new Set(pressed()), new Set(chosen));
    await click(ui.q('[data-explore-edit="bulk-delete"]'));
    const deleted = calls.filter((c) => c[0] === "onOperations").at(-1);
    const scenes = new Set(
      [...map.columns, ...map.unplaced.map((k) => ({ key: k, kind: "scene" }))]
        .filter((c) => c.kind === "scene" && !restrictedKeys.has(c.key))
        .map((c) => c.key),
    );
    assert.deepEqual(
      deleted[1],
      order
        .filter((k) => chosen.includes(k) && scenes.has(k))
        .map((id) => ({ op: "removeScene", id })),
    );
    assert.equal(deleted[2], "Change 4 scenes");
    assert.deepEqual(pressed(), [], "Delete clears the selection");

    // Dragging in the grid moves the stop the same way as in the strip.
    const gridLi = (k) =>
      ui.q(`[data-slot="storyline-grid-scene"][data-scene="${k}"]`);
    await drag(gridLi("s-demo"), gridLi("s-overview"));
    assert.deepEqual(calls.filter((c) => c[0] === "onMoves").at(-1), [
      "onMoves",
      [{ route: mainLine.id, stop: "s-demo", to: 1 }],
    ]);

    await click(
      ui.q('[data-slot="storyline-grid"] [data-explore-edit="arrange"]'),
    );
    assert.equal(calls.filter((c) => c[0] === "onArrange").length, 1);
    await click(toggle);
    assert.equal(
      ui.q('[data-slot="storyline-grid"]'),
      null,
      "back to the strip",
    );
  } finally {
    await ui.close();
  }
});

test("DG-363 edit: the scene menu duplicates (and duplicates with animation), moves and covers the picked scene", async () => {
  const calls = [];
  const slide = map.columns.find(
    (c) => c.type === "slide" && !c.restricted && c.kind === "scene",
  );
  const ui = await render({ ...reading(), edit: editActions(calls) });
  try {
    await click(
      ui.q(
        `[data-slot="storyline-scene"][data-scene="${slide.key}"] [data-explore="scene"]`,
      ),
    );
    const item = async (name) => {
      const trigger = ui.q(
        '[data-slot="scene-inspector"] [data-explore-edit="scene-menu"]',
      );
      // ArrowDown opens the menu (Enter toggles it, which races the last item's close).
      await key(trigger, "ArrowDown");
      const found = document.querySelector(
        `[role="menuitem"][data-explore-edit="${name}"]`,
      );
      assert.ok(found, `the scene menu offers ${name}`);
      await click(found);
      // Let the closed menu hand focus back to its trigger before the next one opens.
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      assert.equal(trigger.getAttribute("aria-expanded"), "false");
    };
    await item("duplicate");
    await item("duplicate-animate");
    assert.deepEqual(
      calls.filter((c) => c[0] === "onDuplicate"),
      [
        ["onDuplicate", slide.key, false],
        ["onDuplicate", slide.key, true],
      ],
    );
    await item("later");
    assert.deepEqual(calls.filter((c) => c[0] === "onMove").at(-1), [
      "onMove",
      slide.key,
      1,
    ]);
    await item("cover");
    assert.deepEqual(calls.filter((c) => c[0] === "onCover").at(-1), [
      "onCover",
      slide.key,
    ]);
    await item("hide-everywhere");
    assert.deepEqual(calls.filter((c) => c[0] === "onVisibility").at(-1), [
      "onVisibility",
      slide.key,
      "*",
      "off",
    ]);
  } finally {
    await ui.close();
  }
});

test("DG-363 edit: arrows move between thumbnails, Alt with an arrow moves the scene, + adds one after it", async () => {
  const calls = [];
  const ui = await render({ ...reading(), edit: editActions(calls) });
  try {
    const thumb = (i) =>
      ui.q(`[data-explore="scene"][data-strip-index="${i}"]`);
    thumb(1).focus();
    await key(thumb(1), "ArrowRight");
    assert.equal(
      document.activeElement,
      thumb(2),
      "ArrowRight focuses the next",
    );
    await key(thumb(2), "ArrowLeft");
    assert.equal(document.activeElement, thumb(1));
    const k = thumb(1).dataset.scene;
    await key(thumb(1), "ArrowRight", { altKey: true });
    assert.deepEqual(
      calls.filter((c) => c[0] === "onMove"),
      [["onMove", k, 1]],
    );
    assert.equal(document.activeElement, thumb(1), "Alt moves, not focus");

    await click(thumb(1));
    const plus = ui.q('[data-explore-edit="insert-after"]');
    assert.equal(
      plus.closest("[data-scene]").dataset.scene,
      k,
      "+ sits on the picked scene",
    );
    await click(plus);
    assert.deepEqual(
      calls.filter((c) => c[0] === "onInsert"),
      [["onInsert", 2, mainLine.id]],
    );
    await click(ui.q('[data-explore-edit="add-scene"]'));
    assert.equal(calls.filter((c) => c[0] === "onAddScene").length, 1);
  } finally {
    await ui.close();
  }
});

test("DG-363 edit: a dot adds a stop at its place or takes one off; a route's only stop stays", async () => {
  const calls = [];
  const lone = {
    ...manifest,
    routes: manifest.routes.map((r) =>
      r.id === "rt-tech" ? { ...r, stops: ["s-arch"] } : r,
    ),
  };
  const loneMap = routeMapModel(lone, pilotInfo);
  const ui = await render({
    ...reading(),
    model: openingModel(lone, pilotInfo),
    map: loneMap,
    selectedRoute: "rt-tech",
    edit: editActions(calls),
  });
  try {
    const dot = (k) =>
      ui.q(
        `[data-explore-edit="dot"][data-route="rt-tech"][data-scene="${k}"]`,
      );
    assert.equal(
      ui.q('[data-explore-edit="dot"]:not([data-route="rt-tech"])'),
      null,
      "only the chosen route's dots edit",
    );
    const only = dot("s-arch");
    assert.equal(only.dataset.state, "stop");
    assert.notEqual(only.dataset.only, undefined);
    assert.equal(only.getAttribute("aria-disabled"), "true");
    assert.match(only.getAttribute("aria-label"), /only stop/);
    await click(only);
    assert.deepEqual(
      calls.filter((c) => c[0] === "onVisibility"),
      [],
      "the only stop's dot changes nothing",
    );
    // An off dot after s-arch becomes a stop after it (index 1 on the route).
    // An off dot becomes a stop after the route's stops left of it: before s-arch at 0, the
    // backup scene after it at 1.
    assert.deepEqual(
      loneMap.columns.map((c) => c.key).at(-1),
      "s-arch",
      "s-arch is drawn last of the route columns",
    );
    await click(dot("s-demo"));
    await click(dot("s-appendix"));
    assert.deepEqual(
      calls.filter((c) => c[0] === "onVisibility"),
      [
        ["onVisibility", "s-demo", "rt-tech", "stop", 0],
        ["onVisibility", "s-appendix", "rt-tech", "stop", 1],
      ],
    );
  } finally {
    await ui.close();
  }
});

test("DG-363 edit: a route's only stop cannot be hidden everywhere or turned off on that route", async () => {
  const calls = [];
  const lone = {
    ...manifest,
    routes: manifest.routes.map((r) =>
      r.id === "rt-tech" ? { ...r, stops: ["s-arch"] } : r,
    ),
  };
  const ui = await render({
    ...reading(),
    model: openingModel(lone, pilotInfo),
    map: routeMapModel(lone, pilotInfo),
    selectedRoute: "rt-tech",
    edit: editActions(calls, {
      onlyStopOf: (k) => (k === "s-arch" ? "Technical deep dive" : null),
    }),
  });
  try {
    await click(
      ui.q(
        '[data-slot="storyline-scene"][data-scene="s-arch"] [data-explore="scene"]',
      ),
    );
    const off = ui.q('[data-explore-edit="eye-off"]');
    assert.ok(
      off.disabled,
      "Off is disabled on the route it is the only stop of",
    );
    assert.match(off.getAttribute("title"), /only stop of Technical deep dive/);
    await click(off);

    const trigger = ui.q(
      '[data-slot="scene-inspector"] [data-explore-edit="scene-menu"]',
    );
    await key(trigger, "ArrowDown");
    const hide = document.querySelector(
      '[role="menuitem"][data-explore-edit="hide-everywhere"]',
    );
    assert.ok(hide, "the scene menu still lists Hide everywhere");
    assert.equal(hide.getAttribute("aria-disabled"), "true");
    assert.match(
      hide.getAttribute("title"),
      /only stop of Technical deep dive/,
    );
    await click(hide);
    assert.deepEqual(
      calls.filter((c) => c[0] === "onVisibility"),
      [],
      "neither writes an operation the server refuses with last-stop",
    );
  } finally {
    await ui.close();
  }
});

test("DG-363: the strip is one tab stop, the picked thumbnail (the first before any pick)", async () => {
  const ui = await render({ ...reading(), edit: editActions([]) });
  try {
    const thumbs = () => ui.qa('[data-explore="strip"] [data-explore="scene"]');
    const stops = () => thumbs().filter((t) => t.tabIndex === 0);
    assert.ok(thumbs().length > 2, "the pilot draws several thumbnails");
    assert.deepEqual(
      stops().map((t) => t.dataset.stripIndex),
      ["0"],
      "before a pick, the first thumbnail is the strip's tab stop",
    );
    assert.ok(thumbs().every((t) => t.tabIndex === 0 || t.tabIndex === -1));
    const third = thumbs()[2];
    await click(third);
    assert.deepEqual(
      stops().map((t) => t.dataset.scene),
      [third.dataset.scene],
      "the picked thumbnail is the only tab stop",
    );
  } finally {
    await ui.close();
  }
});

test("DG-363 edit: a backup scene is not draggable, in the strip or the grid (no route has a stop to move)", async () => {
  const calls = [];
  const ui = await render({ ...reading(), edit: editActions(calls) });
  try {
    const backup = ui.q('[data-slot="storyline-scene"][data-backup]');
    assert.ok(backup, "the pilot has a backup scene");
    const li = (k) => ui.q(`[data-slot="storyline-scene"][data-scene="${k}"]`);
    assert.equal(li("s-demo").getAttribute("draggable"), "true");
    assert.equal(backup.getAttribute("draggable"), "false");
    await drag(backup, li("s-overview"));
    assert.deepEqual(
      calls.filter((c) => c[0] === "onMoves"),
      [],
    );

    await click(ui.q('[data-explore-edit="grid"]'));
    const cell = (k) =>
      ui.q(`[data-slot="storyline-grid-scene"][data-scene="${k}"]`);
    assert.equal(cell("s-demo").getAttribute("draggable"), "true");
    assert.equal(cell(backup.dataset.scene).getAttribute("draggable"), "false");
  } finally {
    await ui.close();
  }
});
