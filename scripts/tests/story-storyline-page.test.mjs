// DG-363 (RS-32 D2 to D6, D8), translated to DG-411 (RS-32 v2): the storyline story page, rendered
// in a DOM. Reading: one row per route, one accent Play, the type ladder only. Edit: the same board
// with one inspector: one click to the scene's editor, Stop / Optional / Off for the selected route,
// problems as sentences with an action, scenes on no route as the Scenes tab's last group, and the
// arrange gestures (drag, Alt with an arrow, +) on every route's own line.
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
const { LADDER_CLASSES, storylineModel } = await load(
  "src/story-player/explore/storyline-model.ts",
);
const { PageEditBar } = await load(
  "src/story-player/explore/page-edit-tools.tsx",
);
const { StorylineGrid } = await load(
  "src/story-player/explore/storyline-grid.tsx",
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
    // DG-411 D1: the Scenes tab's group tiles ask which owned section a group is.
    sectionOfGroup: () => null,
    ...Object.fromEntries(
      [
        "onUndo",
        "onRedo",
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

/** Renders any element in the test's theme; the same handle as `render`. */
async function renderElement(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(h(ThemeProvider, { storageKey: null }, element)),
  );
  return {
    q: (s) => host.querySelector(s),
    text: () => host.textContent,
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

// DG-413 milestone 8: the map is the story page's Flow tab, so the page's edit bar loses "Arrange
// in map" and the DG-363 grid loses "Open the story map".
test("DG-413: the page's edit bar and the scene grid open no story map (no Arrange in map, no Open the story map)", async () => {
  const calls = [];
  const bar = await renderElement(h(PageEditBar, { edit: editActions(calls) }));
  try {
    assert.ok(bar.q('[data-explore-edit="undo"]'), "the bar renders");
    // `ok` with a message: a failing `equal` would print the whole DOM node.
    assert.ok(!bar.q('[data-explore-edit="arrange"]'), "no Arrange in map");
    assert.doesNotMatch(bar.text(), /Arrange in map/);
  } finally {
    await bar.close();
  }
  const grid = await renderElement(
    h(StorylineGrid, {
      storyline: storylineModel(map, [], map.routes[0]?.id ?? null, null),
      picked: null,
      onPick: () => {},
      edit: { onDrop: () => {}, onBulk: () => {} },
    }),
  );
  try {
    assert.ok(grid.q('[data-slot="storyline-grid"]'), "the grid renders");
    assert.ok(!grid.q('[data-explore-edit="arrange"]'), "no map button");
    assert.doesNotMatch(grid.text(), /Open the story map/);
  } finally {
    await grid.close();
  }
  assert.deepEqual(calls, []);
});

// DG-411 (RS-32 v2): the reading page is one row per route. The DG-363 picker, Start, comparison
// lines and inspector are gone; what replaces each is asserted here.
test("DG-411 reading: one row per route, accent Play on the main route only, a frame plays from that scene, controls are Play, pager and More per row", async () => {
  const calls = [];
  const ui = await render(reading(calls));
  try {
    assert.equal(
      ui.q('[data-slot="explore-opening"]').dataset.layout,
      "storyline",
    );
    assert.ok(ui.q('[data-board="v2"]'), "the v2 board");
    const title = ui.q("h1");
    assert.equal(title.textContent, model.title);
    // The old page's tabs, radio chooser and line map are gone from this layout.
    assert.equal(ui.q('[data-explore="route-chooser"]'), null);
    assert.equal(ui.q('[data-explore="route-line-map"]'), null);
    assert.equal(ui.q('[data-explore="tab-scenes"]'), null);

    // The picker, comparison lines, inspector and left-off card are not designed on v2.
    for (const gone of [
      "route-picker-button",
      "strip-line",
      "play-from",
      "left-off",
    ])
      assert.equal(
        ui.q(`[data-explore="${gone}"]`),
        null,
        `${gone} is not on the v2 reading page`,
      );
    assert.equal(ui.q('[data-slot="scene-inspector"]'), null);

    // Replaces the picker: every route is one row, in route order, the main one marked.
    const rows = ui.qa("[data-board-route]");
    assert.deepEqual(
      rows.map((r) => r.dataset.boardRoute),
      map.routes.map((r) => r.id),
    );
    const main = map.routes.find((r) => r.main) ?? map.routes[0];
    assert.deepEqual(
      rows
        .filter((r) => r.hasAttribute("data-main"))
        .map((r) => r.dataset.boardRoute),
      [main.id],
    );

    // One accent control: Play on the main route. The others use the gray plate.
    const plays = ui.qa('[data-board-action="play"]');
    assert.equal(plays.length, map.routes.length);
    assert.deepEqual(
      plays
        .filter((b) => b.classList.contains("bg-primary"))
        .map((b) => b.dataset.route),
      [main.id],
    );
    assert.equal(ui.qa('[data-explore="start"]').length, 1);
    const start = ui.q('[data-explore="start"]');
    assert.equal(start.dataset.route, main.id);
    // Download moved into each route's More menu; it is not a control of the page itself.
    assert.equal(ui.q('[data-explore="download-pdf"]'), null);
    assert.equal(ui.qa('[data-board-action="more"]').length, map.routes.length);

    // Controls besides the frames: two tabs, and per route Play, earlier, later, More, plus a
    // toggle for each scene that has detours. Nothing else.
    const toggles = ui.qa("[data-board-detours]").length;
    const found = controls(ui.host).filter(
      (el) =>
        el.getAttribute("role") !== "tablist" &&
        !el.hasAttribute("data-board-frame") &&
        !el.hasAttribute("data-board-detour"),
    );
    assert.equal(
      found.length,
      2 + map.routes.length * 4 + toggles,
      `controls: ${found.map((el) => el.getAttribute("aria-label") ?? el.textContent).join(", ")}`,
    );
    const frames = ui.qa("[data-board-frame]");
    assert.equal(
      frames.length,
      map.routes.reduce((n, r) => n + r.stops.length, 0),
      "every stop of every route is a frame",
    );

    for (const size of sizeClasses(ui.host))
      assert.ok(LADDER_CLASSES.has(size), `${size} is on the type ladder`);

    // A frame plays its route from that scene; no picked-scene panel replaces Play from here.
    const own = ui.qa(`[data-board-route="${main.id}"] [data-board-frame]`);
    assert.ok(own.length > 1);
    await click(own[1]);
    assert.deepEqual(calls.at(-1), ["scene", own[1].dataset.scene, main.id]);
    assert.equal(ui.q('[data-slot="scene-inspector"]'), null);

    await click(start);
    assert.deepEqual(calls.at(-1), ["start", main.id]);
    const other = plays.find((b) => b.dataset.route !== main.id);
    assert.ok(other, "the pilot has a second route");
    await click(other);
    assert.deepEqual(calls.at(-1), ["start", other.dataset.route]);
  } finally {
    await ui.close();
  }
});

// DG-411 (RS-32 v2 README, editing rules 1 to 6): Edit is the same board with one inspector. The
// DG-363 edit tests are translated here, each to what replaces its control on the board: the eye and
// the dots become Stop / Optional / Off in the inspector (target-06), the backup list becomes the
// Scenes tab's "Not on any route" group, the scene menu sits behind the selected frame's More, and
// the strip's gestures (drag, Alt with an arrow, +) work on every route's own line.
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
/** Drags the frame `from` (a button) onto the cell `onto`; true when `onto` was marked as the drop. */
async function drag(from, onto) {
  await fire(from, dragEvent("dragstart"));
  await fire(onto, dragEvent("dragover"));
  const marked = onto.hasAttribute("data-drop");
  await fire(onto, dragEvent("drop"));
  await fire(from, dragEvent("dragend"));
  return marked;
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
const frameOf = (ui, route, k) =>
  ui.q(`[data-board-route="${route}"] [data-board-frame][data-scene="${k}"]`);
const cellOf = (ui, route, k) =>
  ui.q(`[data-board-route="${route}"] [data-board-cell="${k}"]`);
/** Radix tabs switch on mousedown with the main button (a person's click). */
async function openTab(ui, name) {
  await fire(
    ui.q(`[data-board-tab="${name}"]`),
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
  );
  assert.ok(ui.q(`[data-board-view="${name}"]`), `the ${name} tab shows`);
}
const named = (calls, name) => calls.filter((c) => c[0] === name);
/** The pilot with Technical deep dive cut down to one stop, s-arch. */
const lone = {
  ...manifest,
  routes: manifest.routes.map((r) =>
    r.id === "rt-tech" ? { ...r, stops: ["s-arch"] } : r,
  ),
};

test("DG-411 edit (was DG-363 one click to Edit slide, the eye control): the inspector's first control is Edit slide, Stop / Optional / Off replaces the eye, detour and duplicate are its icons", async () => {
  const calls = [];
  const slide = mainLine.stops
    .map((k) => map.columns.find((c) => c.key === k))
    .find((c) => c && c.type === "slide" && !c.restricted);
  assert.ok(slide, "the main route stops at a readable slide");
  const ui = await render({ ...reading(), edit: editActions(calls) });
  try {
    assert.ok(ui.q('[data-board="edit"]'), "Edit is the v2 board");
    // No Confirm or Discard: every change is one write (Undo is the document bar's, target-06).
    for (const word of ["Confirm", "Discard"])
      assert.ok(
        !ui.qa("button").some((b) => b.textContent.trim() === word),
        `no ${word}`,
      );
    // Title and description edit in place (editing rule 3): a click turns each into a field.
    await click(ui.q('[data-board-edit="title"]'));
    const titleField = ui.q('[data-board-field="title"]');
    assert.ok(titleField, "the title edits in place");
    titleField.value = "A new title";
    await act(async () => titleField.blur());
    assert.deepEqual(named(calls, "onTitle"), [["onTitle", "A new title"]]);
    assert.ok(
      ui.q('[data-board-edit="promise"]'),
      "the description edits in place",
    );

    // Nothing selected: the inspector shows the story.
    const inspector = () => ui.q('[data-board="inspector"]');
    assert.equal(inspector().dataset.inspecting, "story");
    await click(frameOf(ui, mainLine.id, slide.key));
    assert.equal(inspector().dataset.inspecting, "scene");
    assert.equal(
      frameOf(ui, mainLine.id, slide.key).getAttribute("aria-pressed"),
      "true",
    );
    const editButton = ui.q('[data-board-action="edit-scene"]');
    assert.equal(editButton.textContent.trim(), "Edit slide");
    assert.equal(
      [...inspector().querySelectorAll("button")].find(
        (b) => !b.closest("[data-board-heading]"),
      ),
      editButton,
      "Edit slide is the inspector's first control below its heading",
    );
    await click(editButton);
    assert.deepEqual(
      named(calls, "onEditScene"),
      [["onEditScene", slide.key]],
      "Edit slide is one click from the selected scene",
    );

    // The eye control is now one segmented control for the selected route (editing rule 4).
    const seg = ui.q('[data-board="visibility"]');
    assert.ok(seg, "Stop / Optional / Off for the selected route");
    assert.deepEqual(
      [...seg.querySelectorAll("[data-board-state]")].map((b) => [
        b.dataset.boardState,
        b.textContent.trim(),
      ]),
      [
        ["stop", "Stop"],
        ["optional", "Optional"],
        ["off", "Off"],
      ],
    );
    assert.equal(
      seg
        .querySelector('[data-board-state="stop"]')
        .getAttribute("aria-checked"),
      "true",
      "the scene's state on this route is shown",
    );
    await click(seg.querySelector('[data-board-state="optional"]'));
    await click(ui.q('[data-board-state="off"]'));
    assert.deepEqual(named(calls, "onVisibility"), [
      ["onVisibility", slide.key, mainLine.id, "optional"],
      ["onVisibility", slide.key, mainLine.id, "off"],
    ]);
    assert.equal(
      inspector().dataset.inspecting,
      "story",
      "Off takes the scene off this line, so the inspector lets go of it",
    );

    // Was the inspector's "add detail": the heading's detour icon, and Duplicate beside it.
    await click(frameOf(ui, mainLine.id, slide.key));
    await click(ui.q('[data-board-action="add-detour"]'));
    const detour = named(calls, "onAddDetailScene");
    assert.equal(detour.length, 1);
    assert.equal(detour[0][1], slide.key);
    assert.match(detour[0][2], /^More on /);
    await click(ui.q('[data-board-action="duplicate"]'));
    assert.deepEqual(named(calls, "onDuplicate"), [
      ["onDuplicate", slide.key, false],
    ]);

    for (const size of sizeClasses(ui.host))
      assert.ok(LADDER_CLASSES.has(size), `${size} is on the type ladder`);
  } finally {
    await ui.close();
  }
});

/**
 * Done's problem list as the top bar shows it (`useEditProblems` with `ProblemsList`), for the
 * story at `path`: the owner ruling of 2026-11-22 puts the story page's checks there, once.
 */
async function renderDone(path) {
  const { ProblemsList, useEditProblems } = await load(
    "src/shell/edit-problems.tsx",
  );
  function Done() {
    const problems = useEditProblems(path, true, false);
    return problems
      ? h(ProblemsList, {
          issues: problems.issues,
          fixOf: problems.fixOf,
          onReveal: (issue) => problems.reveal(issue),
        })
      : null;
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(h(ThemeProvider, { storageKey: null }, h(Done))),
  );
  return {
    host,
    list: () => host.querySelector('[data-slot="edit-problems"]'),
    row: (text) =>
      [...host.querySelectorAll("li")].find((li) =>
        li.textContent.includes(text),
      ),
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test("DG-411 edit (was DG-363 sentences with an action): the page's problems show in Done's list as sentences with their action, never as a code, and not on the board", async () => {
  // Owner ruling 2026-11-22: the page's checks join Done's problems sign and list; a state is
  // shown once, so the board has no problem list of its own. The sentence, its action and the
  // missing code are checked where the problem now shows: Done's list.
  const fixed = [];
  const slide = map.columns.find((c) => c.type === "slide" && !c.restricted);
  const sentence =
    "Intro is marked hidden, which a story with routes no longer uses: readers skip it on every route.";
  const path = "/stories/sentences.md";
  const done = await renderDone(path);
  const ui = await render({
    ...reading(),
    edit: editActions([], {
      path,
      checks: [
        {
          id: "L-413-x",
          code: "L-413",
          sentence,
          sceneId: slide.key,
          fix: { label: "Take it off every route", run: () => fixed.push(1) },
        },
      ],
    }),
  });
  try {
    assert.ok(ui.q('[data-board="edit"]'), "Edit is the v2 board");
    assert.ok(
      !ui.host.textContent.includes(sentence),
      "the board does not list the problem: it shows once, in Done",
    );
    assert.equal(
      ui.q('[data-slot="page-checks"]'),
      null,
      "no list on the board",
    );
    assert.ok(done.list(), "Done lists the story's problems");
    assert.ok(
      done.host.textContent.includes(sentence),
      "the problem is shown as its sentence",
    );
    assert.doesNotMatch(done.host.textContent, /L-\d{3}/, "no code shown");
    const fix = [...done.host.querySelectorAll("button")].find(
      (b) => b.textContent.trim() === "Take it off every route",
    );
    assert.ok(fix, "the problem's action is a button");
    assert.ok(done.row(sentence).contains(fix), "under its own problem");
    await click(fix);
    assert.deepEqual(fixed, [1]);
  } finally {
    await ui.close();
    await done.close();
  }
  assert.equal(done.list(), null, "leaving Edit withdraws the page's problems");
});

test("DG-411 edit (owner ruling 2026-11-22, page checks in Done): a page check joins the workspace's problems in Done's one list, and choosing it selects its scene on the board", async () => {
  const { publishEditProblems } = await load(
    "src/shell/edit-problems-store.ts",
  );
  const path = "/stories/merged.md";
  const slide = mainLine.stops
    .map((k) => map.columns.find((c) => c.key === k))
    .find(
      (c) => c && c.type === "slide" && !c.restricted && c.kind === "scene",
    );
  const sentence = `${slide.title ?? "This scene"} has no way back to the main route.`;
  // The story workspace's own publisher: a front matter problem, and the saved text's copy of a
  // story check that the page now computes from the text being edited.
  const revealed = [];
  const frontMatter = {
    stage: "dialect",
    path: "",
    code: "L-001",
    message: "Audience is missing from the front matter.",
    severity: "error",
  };
  const savedCopy = {
    stage: "dialect",
    path: "",
    code: "L-409",
    message: "raw saved copy of the page's check",
    severity: "warning",
  };
  const withdraw = publishEditProblems({
    path,
    issues: [frontMatter, savedCopy],
    reveal: (issue) => revealed.push(issue.code),
  });
  const done = await renderDone(path);
  const ui = await render({
    ...reading(),
    edit: editActions([], {
      path,
      checks: [
        {
          id: "L-409-x",
          code: "L-409",
          sentence,
          sceneId: slide.key,
          fix: null,
        },
      ],
    }),
  });
  try {
    const rows = [...done.host.querySelectorAll("li")].map((li) =>
      li.textContent.trim(),
    );
    assert.equal(rows.length, 2, `one list, each problem once: ${rows}`);
    assert.ok(done.row(frontMatter.message), "the workspace's problem shows");
    assert.ok(done.row(sentence), "the page's check shows in the same list");
    assert.ok(
      !done.host.textContent.includes(savedCopy.message),
      "the saved copy of the page's check is left out",
    );
    assert.match(
      done.host.textContent,
      /1 error, 1 warning/,
      "the heading counts both sets",
    );

    const frame = frameOf(ui, mainLine.id, slide.key);
    assert.equal(frame.getAttribute("aria-pressed"), "false");
    await click(done.row(sentence).querySelector("button"));
    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    assert.equal(
      frameOf(ui, mainLine.id, slide.key).getAttribute("aria-pressed"),
      "true",
      "choosing the check selects its scene on the main route",
    );
    assert.equal(
      ui.q('[data-board="inspector"]').dataset.inspecting,
      "scene",
      "the inspector shows the scene",
    );
    assert.equal(
      document.activeElement,
      frameOf(ui, mainLine.id, slide.key),
      "its frame has the focus",
    );
    assert.deepEqual(revealed, [], "the workspace's reveal is not asked");

    await click(done.row(frontMatter.message).querySelector("button"));
    assert.deepEqual(
      revealed,
      ["L-001"],
      "the workspace's problem is revealed by the workspace",
    );
  } finally {
    await ui.close();
    await done.close();
    withdraw();
  }
});

test("DG-411 edit (was DG-363 backup scenes under their own heading): a scene off every route is the Scenes tab's last group, Not on any route, with a route checklist", async () => {
  const calls = [];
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
    edit: editActions(calls),
  });
  try {
    assert.equal(
      ui.q(`[data-board-frame][data-scene="${off}"]`),
      null,
      "no route's line draws it",
    );
    await openTab(ui, "scenes");
    const groups = ui.qa("[data-board-group]");
    const last = groups.at(-1);
    assert.equal(last.dataset.boardGroup, "Not on any route");
    assert.ok(last.hasAttribute("data-unused"), "listed last, dimmed");
    assert.ok(last.querySelector(`[data-board-card="${off}"]`));
    assert.equal(
      groups.filter((g) => g.querySelector(`[data-board-card="${off}"]`))
        .length,
      1,
      "listed once",
    );
    // Its heading says what it is, not that something is wrong.
    assert.match(
      last.querySelector(".sb-meta").textContent,
      /^\d+ scenes? · readers never reach (it|them)$/,
    );
    assert.doesNotMatch(last.textContent, /problem|warning|error/i);

    // Selecting it lists every route, none ticked; ticking adds it to the end of that route.
    await click(ui.q(`[data-board-card="${off}"] [data-explore="scene"]`));
    const checks = ui.q('[data-board="route-checks"]');
    assert.ok(checks, "the scene's route checklist");
    const boxes = [...checks.querySelectorAll('[role="checkbox"]')];
    assert.equal(boxes.length, backupMap.routes.length);
    assert.ok(boxes.every((b) => b.getAttribute("aria-checked") === "false"));
    await click(ui.q(`[data-board-check="${mainLine.id}"] [role="checkbox"]`));
    assert.deepEqual(named(calls, "onVisibility"), [
      ["onVisibility", off, mainLine.id, "stop"],
    ]);
  } finally {
    await ui.close();
  }
});

test("DG-411 edit (was DG-363 dragging in the strip): dragging a frame along its line moves its stop on that route; onto another route adds it there", async () => {
  const calls = [];
  const ui = await render({ ...reading(), edit: editActions(calls) });
  try {
    const demo = frameOf(ui, mainLine.id, "s-demo");
    assert.equal(demo.getAttribute("draggable"), "true");
    const target = cellOf(ui, mainLine.id, "s-overview");
    const marked = await drag(demo, target);
    assert.ok(marked, "the frame under the pointer is marked while dragging");
    assert.equal(target.hasAttribute("data-drop"), false, "and cleared");
    // Only the route the frame was dragged on: rt-tech does not stop at s-demo and gets nothing.
    assert.deepEqual(named(calls, "onMoves"), [
      [
        "onMoves",
        [
          {
            route: mainLine.id,
            stop: "s-demo",
            to: mainLine.stops.indexOf("s-overview"),
          },
        ],
      ],
    ]);
    // A drop on itself writes nothing.
    await drag(demo, cellOf(ui, mainLine.id, "s-demo"));
    assert.equal(named(calls, "onMoves").length, 1);

    // Onto another route: added there, before the frame it was dropped on.
    await drag(
      frameOf(ui, mainLine.id, "s-demo"),
      cellOf(ui, "rt-tech", "s-arch"),
    );
    assert.deepEqual(named(calls, "onVisibility"), [
      ["onVisibility", "s-demo", "rt-tech", "stop", 1],
    ]);
    // A route that already stops at the scene takes no second stop.
    await drag(
      frameOf(ui, mainLine.id, "s-overview"),
      cellOf(ui, "rt-tech", "s-arch"),
    );
    assert.equal(named(calls, "onVisibility").length, 1);
    assert.equal(named(calls, "onMoves").length, 1);
  } finally {
    await ui.close();
  }
});

// The design lists "selecting several scenes" as not designed (README, "Not designed here"), so
// the DG-363 grid's Shift and Cmd selection and its bulk actions are not on the board. This test
// proves their absence: a modified click selects one scene, as a plain click does.
test("DG-411 edit (was DG-363 grid range and bulk actions): selecting several scenes is not designed, so Shift and Cmd select one scene and no bulk action shows", async () => {
  const calls = [];
  const ui = await render({ ...reading(), edit: editActions(calls) });
  try {
    assert.equal(ui.q('[data-explore-edit="grid"]'), null, "no Arrange grid");
    assert.equal(ui.q('[data-slot="storyline-grid"]'), null);
    const pressed = () =>
      ui
        .qa('[aria-pressed="true"]')
        .map((el) => `${el.dataset.route ?? ""}:${el.dataset.scene}`);
    const [a, b, c] = mainLine.stops;
    await clickWith(frameOf(ui, mainLine.id, a));
    assert.deepEqual(pressed(), [`${mainLine.id}:${a}`]);
    await clickWith(frameOf(ui, mainLine.id, b), { shiftKey: true });
    assert.deepEqual(pressed(), [`${mainLine.id}:${b}`], "Shift selects one");
    await clickWith(frameOf(ui, mainLine.id, c), { metaKey: true });
    assert.deepEqual(pressed(), [`${mainLine.id}:${c}`], "Cmd selects one");
    await clickWith(frameOf(ui, "rt-tech", "s-arch"), { ctrlKey: true });
    assert.deepEqual(pressed(), ["rt-tech:s-arch"], "Ctrl selects one");
    assert.equal(ui.q('[data-board="inspector"]').dataset.inspecting, "scene");
    assert.equal(ui.q('[data-explore-edit^="bulk-"]'), null, "no bulk action");
    assert.equal(ui.q('[data-explore-edit="grid-count"]'), null);

    await openTab(ui, "scenes");
    const card = (k) => ui.q(`[data-board-card="${k}"] [data-explore="scene"]`);
    await clickWith(card("s-open"));
    await clickWith(card("s-arch"), { shiftKey: true });
    assert.deepEqual(pressed(), [":s-arch"], "the Scenes tab selects one too");
    assert.equal(named(calls, "onOperations").length, 0);
  } finally {
    await ui.close();
  }
});

test("DG-411 edit (was DG-363 the scene menu): the selected frame's pencil opens its editor; its More duplicates with animation, moves later and covers, and leaves plain Duplicate to the inspector", async () => {
  const calls = [];
  const slide = mainLine.stops
    .map((k) => map.columns.find((c) => c.key === k))
    .find(
      (c) => c && c.type === "slide" && !c.restricted && c.kind === "scene",
    );
  const ui = await render({ ...reading(), edit: editActions(calls) });
  try {
    await click(frameOf(ui, mainLine.id, slide.key));
    const cell = cellOf(ui, mainLine.id, slide.key);
    // target-06: the selected frame carries a pencil and a More icon.
    await click(cell.querySelector('[data-board-action="frame-edit"]'));
    assert.deepEqual(named(calls, "onEditScene"), [["onEditScene", slide.key]]);
    const trigger = () =>
      cell.querySelector(
        '[data-board-action="frame-more"], [data-explore-edit="scene-menu"]',
      );
    assert.ok(trigger(), "the selected frame's More (target-06)");
    const item = async (name) => {
      // ArrowDown opens the menu (Enter toggles it, which races the last item's close).
      await key(trigger(), "ArrowDown");
      const found = document.querySelector(
        `[role="menuitem"][data-explore-edit="${name}"], [role="menuitem"][data-board-menu="${name}"]`,
      );
      assert.ok(found, `the frame's More offers ${name}`);
      await click(found);
      // Let the closed menu hand focus back to its trigger before the next one opens.
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      assert.equal(trigger().getAttribute("aria-expanded"), "false");
    };
    // One entry per action (ui-controls): plain Duplicate is the inspector header's icon only.
    await key(trigger(), "ArrowDown");
    assert.ok(
      document.querySelector(
        '[role="menuitem"][data-board-menu="duplicate-animate"]',
      ),
      "the More menu is open",
    );
    assert.equal(
      document.querySelector('[role="menuitem"][data-board-menu="duplicate"]'),
      null,
      "plain Duplicate is not in the frame's More",
    );
    await key(document.activeElement, "Escape");
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    assert.equal(
      ui.qa('[data-board-action="duplicate"]').length,
      1,
      "Duplicate has one entry: the inspector header's icon",
    );
    await item("duplicate-animate");
    assert.deepEqual(named(calls, "onDuplicate"), [
      ["onDuplicate", slide.key, true],
    ]);
    await item("later");
    // Later moves the scene one place on its route: one onMove (the page's own move by one).
    const moved = calls.filter((c) => c[0] === "onMove" || c[0] === "onMoves");
    assert.deepEqual(moved, [["onMove", slide.key, 1]]);
    await item("cover");
    assert.deepEqual(named(calls, "onCover").at(-1), ["onCover", slide.key]);
  } finally {
    await ui.close();
  }
});

test("DG-411 edit (was DG-363 arrows, Alt with an arrow, +): arrows move between frames, Alt with an arrow moves the scene on its line, + inserts after it, the dashed tile adds at the end", async () => {
  const calls = [];
  const ui = await render({ ...reading(), edit: editActions(calls) });
  try {
    const frames = () =>
      ui.qa(`[data-board-route="${mainLine.id}"] [data-board-frame]`);
    const f = (i) => frames()[i];
    f(1).focus();
    await key(f(1), "ArrowRight");
    assert.equal(document.activeElement, f(2), "ArrowRight focuses the next");
    await key(f(2), "ArrowLeft");
    assert.equal(document.activeElement, f(1));
    await key(f(1), "End");
    assert.equal(document.activeElement, frames().at(-1), "End: the last");
    await key(frames().at(-1), "Home");
    assert.equal(document.activeElement, f(0), "Home: the first");

    const k = f(1).dataset.scene;
    f(1).focus();
    await key(f(1), "ArrowRight", { altKey: true });
    assert.deepEqual(named(calls, "onMoves"), [
      ["onMoves", [{ route: mainLine.id, stop: k, to: 2 }]],
    ]);
    assert.equal(document.activeElement, f(1), "Alt moves, not focus");
    // At the start of the line there is no earlier place: nothing is written.
    f(0).focus();
    await key(f(0), "ArrowLeft", { altKey: true });
    assert.equal(named(calls, "onMoves").length, 1);

    const plus = ui.q(
      `[data-board-route="${mainLine.id}"] [data-board-action="insert"][data-after="${k}"]`,
    );
    assert.ok(plus, "+ on the line after the scene");
    assert.equal(plus.closest("[data-board-cell]").dataset.boardCell, k);
    await click(plus);
    const column = map.columns.find((c) => c.key === k).index;
    assert.deepEqual(named(calls, "onInsert"), [
      ["onInsert", column + 1, mainLine.id],
    ]);
    const lastColumn = map.columns.find(
      (c) => c.key === mainLine.stops.at(-1),
    ).index;
    await click(
      ui.q(
        `[data-board-route="${mainLine.id}"] [data-board-action="add-scene"]`,
      ),
    );
    assert.deepEqual(named(calls, "onInsert").at(-1), [
      "onInsert",
      lastColumn + 1,
      mainLine.id,
    ]);
  } finally {
    await ui.close();
  }
});

test("DG-411 edit (was DG-363 a dot adds a stop at its place): a drop adds a stop at its place, the checklist adds at the end; a route's only stop shows Off disabled", async () => {
  const calls = [];
  const loneMap = routeMapModel(lone, pilotInfo);
  const ui = await render({
    ...reading(),
    model: openingModel(lone, pilotInfo),
    map: loneMap,
    edit: editActions(calls),
  });
  try {
    // A drop before s-arch adds at 0; on the dashed tile, after it (1).
    await drag(
      frameOf(ui, mainLine.id, "s-demo"),
      cellOf(ui, "rt-tech", "s-arch"),
    );
    await drag(
      frameOf(ui, mainLine.id, "s-video"),
      ui
        .q('[data-board-route="rt-tech"] [data-board-action="add-scene"]')
        .closest("li"),
    );
    assert.deepEqual(named(calls, "onVisibility"), [
      ["onVisibility", "s-demo", "rt-tech", "stop", 0],
      ["onVisibility", "s-video", "rt-tech", "stop", 1],
    ]);

    await click(frameOf(ui, "rt-tech", "s-arch"));
    const off = ui.q('[data-board-state="off"]');
    assert.equal(off.disabled, true, "the only stop cannot be turned off");
    assert.match(
      off.getAttribute("title"),
      /only scene on Technical deep dive/,
    );
    await click(off);
    assert.equal(
      named(calls, "onVisibility").length,
      2,
      "the only stop's Off changes nothing",
    );

    // Was the off dot of a backup scene: the Scenes tab's checklist adds it to the route.
    await openTab(ui, "scenes");
    await click(ui.q('[data-board-card="s-appendix"] [data-explore="scene"]'));
    await click(ui.q('[data-board-check="rt-tech"] [role="checkbox"]'));
    assert.deepEqual(named(calls, "onVisibility").at(-1), [
      "onVisibility",
      "s-appendix",
      "rt-tech",
      "stop",
    ]);
  } finally {
    await ui.close();
  }
});

test("DG-411 edit (was DG-363 only stop cannot be hidden everywhere or turned off): Off, the route's checkbox and Delete are all refused for a route's only stop", async () => {
  const calls = [];
  const ui = await render({
    ...reading(),
    model: openingModel(lone, pilotInfo),
    map: routeMapModel(lone, pilotInfo),
    edit: editActions(calls, {
      onlyStopOf: (k) => (k === "s-arch" ? "Technical deep dive" : null),
    }),
  });
  try {
    await click(frameOf(ui, "rt-tech", "s-arch"));
    const off = ui.q('[data-board-state="off"]');
    assert.ok(
      off.disabled,
      "Off is disabled on the route it is the only stop of",
    );
    assert.match(
      off.getAttribute("title"),
      /only scene on Technical deep dive/,
    );
    await click(off);

    // Was Hide everywhere: on the Scenes tab, each route's checkbox takes it off that route.
    await openTab(ui, "scenes");
    await click(ui.q('[data-board-card="s-arch"] [data-explore="scene"]'));
    const box = ui.q('[data-board-check="rt-tech"] [role="checkbox"]');
    assert.equal(box.getAttribute("aria-checked"), "true");
    assert.equal(box.disabled, true, "the only stop's route stays ticked");
    await click(box);
    assert.deepEqual(
      named(calls, "onVisibility"),
      [],
      "neither writes an operation the server refuses with last-stop",
    );

    // Delete takes the scene off every route, so the only stop of a route cannot be deleted.
    await openTab(ui, "routes");
    await click(frameOf(ui, "rt-tech", "s-arch"));
    const del = ui.q('[data-board-action="delete"]');
    assert.equal(
      del.disabled,
      true,
      "Delete is refused for a route's only stop",
    );
    await click(del);
    assert.deepEqual(named(calls, "onDeleteScene"), []);
  } finally {
    await ui.close();
  }
});

test("DG-411 (was DG-363 the strip is one tab stop): each route's line is one tab stop, the focused frame (the first before any)", async () => {
  const ui = await render({ ...reading(), edit: editActions([]) });
  try {
    const line = (route) =>
      ui.qa(`[data-board-route="${route}"] [data-board-frame]`);
    const stops = (route) => line(route).filter((t) => t.tabIndex === 0);
    for (const route of map.routes) {
      assert.ok(line(route.id).length > 2, `${route.id} draws several frames`);
      assert.deepEqual(
        stops(route.id),
        [line(route.id)[0]],
        `before any focus, ${route.id}'s first frame is its tab stop`,
      );
      assert.ok(
        line(route.id).every((t) => t.tabIndex === 0 || t.tabIndex === -1),
      );
    }
    const third = line(mainLine.id)[2];
    third.focus();
    await click(third);
    assert.equal(third.getAttribute("aria-pressed"), "true");
    assert.deepEqual(
      stops(mainLine.id),
      [third],
      "the focused frame is its line's only tab stop",
    );
    const other = map.routes.find((r) => r.id !== mainLine.id).id;
    assert.deepEqual(stops(other), [line(other)[0]], "other lines keep theirs");
  } finally {
    await ui.close();
  }
});

test("DG-411 edit (was DG-363 a backup scene is not draggable): a scene on no route has no frame, its Scenes card is not draggable, and dragging it writes nothing", async () => {
  const calls = [];
  const ui = await render({ ...reading(), edit: editActions(calls) });
  try {
    const backup = map.unplaced[0];
    assert.ok(backup, "the pilot has a scene on no route");
    assert.equal(ui.q(`[data-board-frame][data-scene="${backup}"]`), null);
    const frames = ui.qa("[data-board-frame]");
    assert.ok(frames.length > 0);
    assert.ok(
      frames.every((f) => f.getAttribute("draggable") === "true"),
      "every frame on a line drags",
    );

    await openTab(ui, "scenes");
    const card = ui.q(`[data-board-card="${backup}"] [data-explore="scene"]`);
    assert.ok(card, "the backup scene is on the Scenes tab");
    assert.notEqual(card.getAttribute("draggable"), "true");
    assert.notEqual(card.closest("li").getAttribute("draggable"), "true");
    await fire(card, dragEvent("dragstart"));
    await openTab(ui, "routes");
    const onto = cellOf(ui, mainLine.id, mainLine.stops[1]);
    await fire(onto, dragEvent("dragover"));
    assert.equal(onto.hasAttribute("data-drop"), false, "no drop is offered");
    await fire(onto, dragEvent("drop"));
    assert.deepEqual(named(calls, "onMoves"), []);
    assert.deepEqual(named(calls, "onVisibility"), []);
  } finally {
    await ui.close();
  }
});

test("DG-411 edit (target-08): a route's audience reads For ... in edit as in reading, and edits as the bare audience", async () => {
  const calls = [];
  const ui = await render({ ...reading(), edit: editActions(calls) });
  try {
    const line = map.routes.find((r) => r.audience?.trim());
    assert.ok(line, "the pilot has a route with an audience");
    const lowered = `${line.audience.charAt(0).toLowerCase()}${line.audience.slice(1)}`;
    const button = ui.q(`[data-board-edit="route-audience:${line.id}"]`);
    assert.equal(button.textContent, `For ${lowered}`);
    await click(button);
    assert.equal(
      ui.q(`[data-board-field="route-audience:${line.id}"]`).value,
      line.audience,
      "the field holds the audience itself, not the For line",
    );
  } finally {
    await ui.close();
  }
});
