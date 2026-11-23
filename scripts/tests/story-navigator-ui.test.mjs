// DG-413 milestones 1 and 3 in the DOM: outside edit the one story map (StudioMap) draws as the
// navigator, compact scenes (thumbnail, station number, title) on the route being played or
// selected, without a header row, kind tag, buttons or zoom controls. Edit keeps its cards.
import assert from "node:assert/strict";
import { test, after } from "node:test";
import { loadStudio } from "./helpers/story-studio-dom.mjs";
const { studio, close } = await loadStudio();
after(close);
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { StudioMap, studioActions, studioModel } = studio;

const scene = (id) => ({
  id,
  type: "slide",
  title: `Scene ${id}`,
  line: null,
  explanation: null,
  notes: null,
  fallback: null,
  hidden: false,
  provisional: false,
  entry: {},
  beats: [],
});
const route = (id, stops, isDefault = false) => ({
  id,
  title: id,
  audience: null,
  default: isDefault,
  implicit: false,
  stops,
  optional: [],
  line: null,
});
const model = studioModel({
  envelope: true,
  line: null,
  scenes: ["a", "b", "c", "d", "f", "x"].map(scene),
  sections: [],
  connections: [
    {
      id: "d-x",
      from: "d",
      to: "x",
      exit: null,
      meaning: "explore",
      label: null,
      estimate: null,
      line: null,
    },
  ],
  routes: [
    route("main", ["a", "b", "c", "d", "f"], true),
    route("short", ["a", "d", "f"]),
  ],
  defaultRoute: "main",
  layout: {},
});

async function render(props) {
  const path = `navigator-${Math.random()}`;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const context = {
    path,
    model,
    text: "",
    editable: false,
    selection: null,
    apply: () => false,
    propose: () => false,
    select: () => {},
    open: () => {},
    announce: () => {},
  };
  const draw = (more) =>
    act(async () =>
      root.render(
        h(
          ThemeProvider,
          { storageKey: null },
          h(StudioMap, {
            path,
            context,
            canInsert: false,
            extensions: {
              sceneThumbnail: (s) => h("span", { "data-thumbnail": s.id }),
            },
            ...props,
            ...more,
          }),
        ),
      ),
    );
  await draw();
  return {
    host,
    draw,
    stations: () =>
      [
        ...host.querySelectorAll(
          '[data-slot="studio-scene-card"][data-station]',
        ),
      ].map(
        (el) =>
          `${el.getAttribute("data-station")}:${el.getAttribute("data-scene-id")}:${el.getAttribute("data-station-state")}`,
      ),
    async close() {
      await act(async () => root.unmount());
      host.remove();
      studioActions.forget(path);
    },
  };
}

test("outside edit the map draws compact scenes: thumbnail, station number and title only", async () => {
  const map = await render({
    readOnly: true,
    navigator: true,
    route: "short",
    currentScene: "d",
    onNavigate: () => {},
  });
  try {
    const cards = [
      ...map.host.querySelectorAll('[data-slot="studio-scene-card"]'),
    ];
    assert.deepEqual(
      cards.map((c) => c.getAttribute("data-scene-id")).sort(),
      ["a", "d", "f", "x"],
      "the route's stops and the detour of d, nothing off the route",
    );
    for (const card of cards) {
      assert.equal(card.getAttribute("data-variant"), "station");
      const id = card.getAttribute("data-scene-id");
      assert.ok(
        card.querySelector(`[data-thumbnail="${id}"]`),
        `${id} shows its thumbnail`,
      );
      assert.equal(
        card.querySelector('[data-slot="studio-scene-title"]').textContent,
        `Scene ${id}`,
      );
    }
    assert.equal(
      map.host.querySelectorAll(
        '[data-slot="studio-card-head"], [data-slot="studio-card-type"], [data-slot="studio-scene-state"]',
      ).length,
      0,
      "no header row and no kind tag",
    );
    assert.equal(
      map.host.querySelectorAll(".react-flow__node button").length,
      0,
      "no buttons on the scenes",
    );
    assert.equal(
      map.host.querySelector('[data-slot="zoom-controls"]'),
      null,
      "the navigator has no zoom controls",
    );
    assert.ok(
      map.host.querySelector('[data-scene-id="x"][data-detour]'),
      "the detour has no station of its own",
    );
    // The target's look: frames with the scale's 4px corners, muted titles, and the dashed
    // branch's tick into each detour's picture (none on a stop).
    for (const frame of map.host.querySelectorAll(
      '[data-slot="studio-station-frame"]',
    ))
      assert.ok(frame.classList.contains("rounded-lg"), "4px corners");
    for (const title of map.host.querySelectorAll(
      '[data-variant="station"] [data-slot="studio-scene-title"]',
    ))
      assert.ok(title.classList.contains("text-muted-foreground"));
    assert.equal(
      map.host.querySelectorAll(
        '[data-scene-id="x"][data-detour] [data-slot="studio-station-tick"]',
      ).length,
      1,
      "the detour's tick",
    );
    assert.equal(
      map.host.querySelectorAll(
        '[data-station] [data-slot="studio-station-tick"]',
      ).length,
      0,
      "no tick on a stop",
    );
    const paper = map.host.querySelector('[data-slot="canvas-shell"]');
    assert.ok(
      paper.classList.contains("bg-transparent") &&
        !paper.classList.contains("bg-canvas"),
      "no grey paper: the frames sit on the page or the panel under them",
    );
  } finally {
    await map.close();
  }
});

test("numbering, visited and current follow the route being played or selected", async () => {
  const map = await render({
    readOnly: true,
    navigator: true,
    route: "short",
    currentScene: "d",
    onNavigate: () => {},
  });
  try {
    assert.deepEqual(map.stations(), [
      "1:a:visited",
      "2:d:current",
      "3:f:ahead",
    ]);
    assert.equal(
      map.host
        .querySelector('[data-scene-id="d"]')
        .getAttribute("aria-current"),
      "step",
    );
    assert.equal(
      map.host
        .querySelector('.react-flow__node[data-id="d"]')
        .getAttribute("aria-label"),
      "Slide: Scene d, stop 2, current",
      "the station number and its place are read with the scene's name",
    );
    const label = (id) =>
      map.host
        .querySelector(`.react-flow__node[data-id="${id}"]`)
        .getAttribute("aria-label");
    assert.equal(label("a"), "Slide: Scene a, stop 1, visited");
    assert.equal(label("f"), "Slide: Scene f, stop 3, not visited");
    await map.draw({ route: "main" });
    assert.deepEqual(map.stations(), [
      "1:a:visited",
      "2:b:visited",
      "3:c:visited",
      "4:d:current",
      "5:f:ahead",
    ]);
    await map.draw({ route: "main", currentScene: "x" });
    assert.equal(
      map.host
        .querySelector('[data-scene-id="x"]')
        .getAttribute("aria-current"),
      "step",
      "inside a detour the detour is current",
    );
    assert.match(
      map.host
        .querySelector('.react-flow__node[data-id="x"]')
        .getAttribute("aria-label"),
      /, current$/,
      "the current detour reads as current",
    );
    assert.ok(map.stations().includes("4:d:current"));
  } finally {
    await map.close();
  }
});

test("the navigator is a mode of the read-only map: edit keeps its full cards", async () => {
  const reading = await render({ readOnly: true, navigator: true });
  try {
    assert.ok(
      reading.host.querySelectorAll('[data-variant="station"]').length > 0,
      "read-only, the map draws as the navigator",
    );
  } finally {
    await reading.close();
  }
  // A separate map: jsdom cannot re-measure nodes that change type in place (DOMMatrixReadOnly).
  const editing = await render({ readOnly: false, navigator: true });
  try {
    assert.equal(
      editing.host.querySelectorAll('[data-variant="station"]').length,
      0,
    );
    assert.ok(editing.host.querySelector('[data-slot="studio-card-head"]'));
  } finally {
    await editing.close();
  }
});

test("on the navigator the arrows are the story's: they reach the page, the focus stays; a click goes there", async () => {
  const opened = [];
  const map = await render({
    readOnly: true,
    navigator: true,
    route: "short",
    currentScene: "a",
    onNavigate: (id) => opened.push(id),
  });
  const reached = [];
  const listen = (event) => reached.push(event.key);
  document.addEventListener("keydown", listen);
  try {
    const first = map.host.querySelector('.react-flow__node[data-id="a"]');
    first.focus();
    for (const key of ["ArrowRight", "ArrowDown", "ArrowUp", "ArrowLeft"]) {
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => first.dispatchEvent(event));
      assert.equal(event.defaultPrevented, false, `${key} is not the map's`);
    }
    assert.deepEqual(
      reached,
      ["ArrowRight", "ArrowDown", "ArrowUp", "ArrowLeft"],
      "every arrow reaches the story keys",
    );
    assert.ok(
      document.activeElement === first,
      "no roving focus: the arrows did not move it",
    );
    await act(async () =>
      map.host.querySelector('.react-flow__node[data-id="x"]').click(),
    );
    assert.deepEqual(opened, ["x"], "a click on the detour goes there");
  } finally {
    document.removeEventListener("keydown", listen);
    await map.close();
  }
});
