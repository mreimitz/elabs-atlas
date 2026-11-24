// DG-413 milestone 7 in the DOM: StudioMap with `flow` draws one route as the Flow tab's line
// (RS-32 v2 flow-tab.html, target-14 to target-17), read-only or edited. Read-only it offers no
// edit handle and a click goes to onNavigate; edited, its tools, "+", Add scene tile, keys and
// drops build that route, each change naming the route and none writing the author's layout.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, after } from "node:test";
import { loadStudio } from "./helpers/story-studio-dom.mjs";
const { studio, close } = await loadStudio();
after(close);
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const {
  StudioMap,
  FLOW_MAP_LABELS,
  FLOW_SCENE_MIME,
  studioActions,
  readStudio,
  applyStoryOperations,
} = studio;

// Technical (default): s-open, sc-arch, sc-demo, s-end; sc-detail hangs under sc-arch; the
// go-to cn-short runs s-open > s-end. Executive: s-open, s-end.
const TEXT = readFileSync(
  new URL("../../tests/fixtures/stories/minimal-mixed.md", import.meta.url),
  "utf8",
);
const MODEL = readStudio(TEXT);
// Every operation any test made: the Flow canvas never writes the author's layout.
const written = [];

async function render(props, { selection = null, editable = true } = {}) {
  const path = `flow-${Math.random()}`;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const calls = { apply: [], propose: [], select: [], open: [], insert: [] };
  const context = {
    path,
    model: MODEL,
    text: TEXT,
    editable,
    selection,
    apply: (operations, label) => {
      assert.ok(applyStoryOperations(TEXT, operations).ok, label);
      calls.apply.push(operations);
      written.push(...operations);
      return true;
    },
    propose: (operations) => {
      calls.propose.push(operations);
      written.push(...operations);
      return true;
    },
    select: (id) => calls.select.push(id),
    open: (id) => calls.open.push(id),
    announce: () => {},
  };
  await act(async () =>
    root.render(
      h(
        ThemeProvider,
        { storageKey: null },
        h(StudioMap, {
          path,
          context,
          flow: true,
          extensions: {
            sceneThumbnail: (s) => h("span", { "data-thumbnail": s.id }),
          },
          onInsert: (at) => calls.insert.push(at),
          ...props,
        }),
      ),
    ),
  );
  const all = (selector) => [...host.querySelectorAll(selector)];
  return {
    host,
    calls,
    all,
    node: (id) => host.querySelector(`.react-flow__node[data-id="${id}"]`),
    async key(target, key) {
      await act(async () => {
        target.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
    },
    async close() {
      await act(async () => root.unmount());
      host.remove();
      studioActions.forget(path);
    },
  };
}

const ids = (els, attr = "data-scene-id") =>
  els.map((e) => e.getAttribute(attr));

test("read-only, the route is a line of numbered stations with captions, its detour open, no edit handle", async () => {
  const navigated = [];
  const map = await render(
    {
      readOnly: true,
      route: "rt-tech",
      onNavigate: (id) => navigated.push(id),
    },
    { editable: false },
  );
  try {
    const root = map.host.querySelector('[data-slot="studio-map"]');
    assert.equal(root.getAttribute("data-flow"), "");
    assert.equal(root.getAttribute("data-route"), "rt-tech");
    const stations = map.all('[data-slot="studio-scene-card"][data-station]');
    assert.deepEqual(ids(stations), ["s-open", "sc-arch", "sc-demo", "s-end"]);
    assert.deepEqual(ids(stations, "data-station"), ["1", "2", "3", "4"]);
    for (const station of stations) {
      assert.ok(station.querySelector('[data-slot="studio-station"]'));
      assert.ok(station.querySelector('[data-slot="flow-scene-kind"]'));
      // No reader's place on the Flow route: the author's view follows no current scene.
      assert.equal(station.getAttribute("data-station-state"), null);
    }
    assert.equal(
      map.all('[data-slot="studio-station-line"]').length,
      3,
      "a solid line between the four stations",
    );
    const detour = map.host.querySelector(
      '[data-detour][data-scene-id="sc-detail"]',
    );
    assert.ok(detour, "the detour shows open, under its stop");
    assert.match(
      detour.querySelector('[data-slot="flow-scene-kind"]').textContent,
      /^Detour · /,
    );
    assert.ok(map.host.querySelector('[data-slot="studio-station-branch"]'));
    // The picture's cell: 176 px frames, 216 px apart.
    assert.equal(
      map.node("s-open").querySelector('[data-slot="studio-scene-card"]').style
        .width,
      "176px",
    );
    assert.match(map.node("sc-arch").style.transform, /translate\(216px/);
    for (const slot of [
      "flow-station-tools",
      "flow-insert",
      "flow-add",
      "flow-link-handle",
    ])
      assert.equal(map.all(`[data-slot="${slot}"]`).length, 0, slot);
    assert.ok(map.host.querySelector(".dot-ground"), "the dotted ground");
    assert.deepEqual(ids(map.all("[data-flow-zoom]"), "aria-label"), [
      FLOW_MAP_LABELS.zoomOut,
      FLOW_MAP_LABELS.zoomIn,
      FLOW_MAP_LABELS.fit,
    ]);
    assert.equal(
      map.host.querySelector('[data-slot="flow-zoom-level"]').textContent,
      "100%",
      "between zoom out and zoom in (a pane of no size here: the route at 100 % until measured)",
    );
    await act(async () => map.node("sc-demo").click());
    assert.deepEqual(navigated, ["sc-demo"], "a click goes there");
    await map.key(map.node("s-end"), "Enter");
    assert.deepEqual(navigated, ["sc-demo", "s-end"]);
    assert.deepEqual(map.calls.select, []);
  } finally {
    await map.close();
  }
});

test("edited, each station has its tools, a + to the next, a link handle; the route ends in Add scene", async () => {
  const map = await render({ readOnly: false, route: "rt-exec" });
  try {
    assert.deepEqual(
      ids(map.all('[data-slot="studio-scene-card"][data-station]')),
      ["s-open", "s-end"],
    );
    assert.equal(map.all('[data-slot="flow-station-tools"]').length, 2);
    assert.equal(map.all('[data-slot="flow-link-handle"]').length, 2);
    const inserts = map.all('[data-slot="flow-insert"]');
    assert.equal(inserts.length, 1, "a + between the two stations only");
    await act(async () => inserts[0].click());
    assert.deepEqual(map.calls.insert, [
      { after: "s-open", route: "rt-exec", origin: "edge" },
    ]);
    const add = map.host.querySelector('[data-slot="flow-add"]');
    assert.equal(add.getAttribute("aria-label"), FLOW_MAP_LABELS.add);
    await act(async () => add.click());
    assert.deepEqual(map.calls.insert.at(-1), {
      after: "s-end",
      route: "rt-exec",
      origin: "card",
    });
    const edit = map.node("s-open").querySelector('[data-flow-action="edit"]');
    assert.equal(edit.getAttribute("aria-label"), "Edit slide");
    await act(async () => edit.click());
    assert.deepEqual(map.calls.open, ["s-open"]);
    assert.deepEqual(map.calls.select, [], "a tool does not select");
    await act(async () => map.node("s-end").click());
    assert.deepEqual(
      map.calls.select,
      ["s-end"],
      "a click selects the station",
    );
    assert.deepEqual(map.calls.apply, [], "selecting writes nothing");
  } finally {
    await map.close();
  }
});

test("a station's More menu takes it off this route or makes it optional", async () => {
  // One map per choice: a menu opened right after another closed is jsdom's timing, not the map's.
  const choose = async (scene, action) => {
    const map = await render({ readOnly: false, route: "rt-tech" });
    try {
      const more = map.node(scene).querySelector('[data-flow-action="more"]');
      assert.equal(more.getAttribute("aria-label"), FLOW_MAP_LABELS.more);
      await act(async () => {
        more.dispatchEvent(
          new MouseEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            button: 0,
          }),
        );
      });
      const item = document.querySelector(`[data-flow-action="${action}"]`);
      assert.ok(item, `${action} in the menu`);
      await act(async () => item.click());
      return map.calls.apply;
    } finally {
      await map.close();
    }
  };
  assert.deepEqual(await choose("sc-demo", "remove"), [
    [{ op: "removeStop", route: "rt-tech", stop: "sc-demo" }],
  ]);
  assert.deepEqual(await choose("sc-arch", "optional"), [
    [{ op: "markStopOptional", route: "rt-tech", stop: "sc-arch" }],
  ]);
});

test("an optional stop's station is hollow and its caption says so; Stop makes it essential again", async () => {
  const marked = applyStoryOperations(TEXT, [
    { op: "markStopOptional", route: "rt-exec", stop: "s-end" },
  ]);
  assert.ok(marked.ok);
  // The marked story, through a map of its own.
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const applied = [];
  const context = {
    path: "flow-optional",
    model: readStudio(marked.text),
    text: marked.text,
    editable: true,
    selection: null,
    apply: (operations) => (
      applied.push(operations),
      written.push(...operations),
      true
    ),
    propose: () => true,
    select: () => {},
    open: () => {},
    announce: () => {},
  };
  try {
    await act(async () =>
      root.render(
        h(
          ThemeProvider,
          { storageKey: null },
          h(StudioMap, {
            path: "flow-optional",
            context,
            flow: true,
            readOnly: false,
            route: "rt-exec",
            extensions: {},
          }),
        ),
      ),
    );
    const end = host.querySelector('[data-scene-id="s-end"]');
    assert.equal(end.getAttribute("data-optional"), "true");
    assert.match(
      end.querySelector('[data-slot="flow-scene-kind"]').textContent,
      /· optional$/,
    );
    assert.equal(
      host
        .querySelector('[data-scene-id="s-open"]')
        .getAttribute("data-optional"),
      null,
    );
    const more = end.querySelector('[data-flow-action="more"]');
    await act(async () => {
      more.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    const item = document.querySelector('[data-flow-action="optional"]');
    assert.equal(item.textContent, FLOW_MAP_LABELS.essential);
    await act(async () => item.click());
    assert.deepEqual(applied.at(-1), [
      { op: "markStopEssential", route: "rt-exec", stop: "s-end" },
    ]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    studioActions.forget("flow-optional");
  }
});

test("a selected stop moves along the line with the arrow keys, on the route drawn", async () => {
  const exec = await render(
    { readOnly: false, route: "rt-exec" },
    { selection: "s-open" },
  );
  try {
    assert.equal(
      exec
        .node("s-open")
        .querySelector('[data-slot="studio-scene-card"]')
        .getAttribute("data-selected"),
      "true",
      "the selected station is marked",
    );
    await exec.key(exec.node("s-open"), "ArrowRight");
    assert.deepEqual(exec.calls.apply, [
      [{ op: "moveStop", route: "rt-exec", stop: "s-open", to: 1 }],
    ]);
    await exec.key(exec.node("s-open"), "ArrowLeft");
    assert.equal(
      exec.calls.apply.length,
      1,
      "the first stop goes no further left",
    );
  } finally {
    await exec.close();
  }
  const tech = await render(
    { readOnly: false, route: "rt-tech" },
    { selection: "sc-demo" },
  );
  try {
    await tech.key(tech.node("sc-demo"), "ArrowLeft");
    const [moves] = tech.calls.apply;
    assert.deepEqual(moves[0], {
      op: "moveStop",
      route: "rt-tech",
      stop: "sc-demo",
      to: 1,
    });
  } finally {
    await tech.close();
  }
});

test("Delete on a selected link deletes it; Escape clears the selection", async () => {
  const map = await render(
    { readOnly: false, route: "rt-tech" },
    { selection: "cn-short" },
  );
  try {
    const root = map.host.querySelector('[data-slot="studio-map"]');
    await map.key(root, "Delete");
    assert.deepEqual(map.calls.propose, [
      [{ op: "deleteConnection", id: "cn-short" }],
    ]);
    await map.key(root, "Escape");
    assert.deepEqual(map.calls.select.at(-1), null);
  } finally {
    await map.close();
  }
  const reader = await render(
    { readOnly: true, route: "rt-tech" },
    { selection: "cn-short", editable: false },
  );
  try {
    await reader.key(
      reader.host.querySelector('[data-slot="studio-map"]'),
      "Delete",
    );
    assert.deepEqual(reader.calls.propose, [], "read-only deletes nothing");
  } finally {
    await reader.close();
  }
});

/** A drag event at a client point carrying `scene` as the shelf's payload. */
function dragEvent(type, x, y, scene) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, "dataTransfer", {
    value: {
      types: [FLOW_SCENE_MIME],
      dropEffect: "none",
      getData: (type) => (type === FLOW_SCENE_MIME ? scene : ""),
    },
  });
  return event;
}

test("a shelf scene dropped on the line is added there; under a stop it hangs as a detour", async () => {
  const map = await render({ readOnly: false, route: "rt-exec" });
  try {
    const root = map.host.querySelector('[data-slot="studio-map"]');
    // Unmeasured, the canvas stands at 100 % with the line under its link's arc (flowViewport).
    const zoom = 1;
    const ox = 40 * zoom;
    const oy = (50 + 16) * zoom;
    const at = (x, y) => [ox + x * zoom, oy + y * zoom];
    // Between s-open (centre 88) and s-end (centre 304), on the line.
    await act(async () => {
      root.dispatchEvent(dragEvent("dragover", ...at(200, 40), ""));
    });
    const bar = map.host.querySelector('[data-slot="flow-drop-indicator"]');
    assert.ok(bar, "the place it would land shows");
    assert.equal(bar.getAttribute("data-kind"), "line");
    assert.equal(bar.getAttribute("data-at"), "1");
    await act(async () => {
      root.dispatchEvent(dragEvent("drop", ...at(200, 40), "sc-demo"));
    });
    assert.equal(
      map.host.querySelector('[data-slot="flow-drop-indicator"]'),
      null,
    );
    assert.deepEqual(map.calls.apply.at(-1), [
      { op: "addStop", route: "rt-exec", stop: "sc-demo", at: 1 },
    ]);
    // Under s-open, below its caption: a detour (an explore connection from it).
    await act(async () => {
      root.dispatchEvent(dragEvent("dragover", ...at(90, 260), ""));
    });
    const place = map.host.querySelector('[data-slot="flow-drop-indicator"]');
    assert.equal(place.getAttribute("data-kind"), "detour");
    assert.equal(place.getAttribute("data-under"), "s-open");
    await act(async () => {
      root.dispatchEvent(dragEvent("drop", ...at(90, 260), "sc-arch"));
    });
    const [op] = map.calls.apply.at(-1);
    assert.equal(op.op, "createConnection");
    assert.equal(op.from, "s-open");
    assert.equal(op.to, "sc-arch");
    assert.equal(op.meaning, "explore");
  } finally {
    await map.close();
  }
  const reader = await render(
    { readOnly: true, route: "rt-exec" },
    { editable: false },
  );
  try {
    const root = reader.host.querySelector('[data-slot="studio-map"]');
    await act(async () => {
      root.dispatchEvent(dragEvent("drop", 60, 60, "sc-demo"));
    });
    assert.deepEqual(reader.calls.apply, [], "read-only takes no drop");
  } finally {
    await reader.close();
  }
});

test("without flow the map is the edit map or the navigator, as before", async () => {
  const map = await render({ readOnly: false, route: "rt-tech", flow: false });
  try {
    const root = map.host.querySelector('[data-slot="studio-map"]');
    assert.equal(root.getAttribute("data-flow"), null);
    assert.equal(
      map.all('[data-variant="station"]').length,
      0,
      "edit keeps its cards",
    );
    assert.equal(map.all('[data-slot="flow-zoom"]').length, 0);
  } finally {
    await map.close();
  }
});

test("nothing the Flow canvas wrote moves the author's layout", () => {
  assert.ok(written.length > 0);
  assert.ok(written.every((op) => op.op !== "layoutMove"));
});
