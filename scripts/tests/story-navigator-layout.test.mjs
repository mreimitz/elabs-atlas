// DG-413 milestones 1 to 3: the story map as a navigator (RS-32 v2 target-21, target-24 to
// target-26). Pure layout: the route drawn, station numbering, visited and current, detours under
// their stop, links over the line, and the opening/follow viewport at a readable zoom.
import assert from "node:assert/strict";
import { test, after } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const {
  navigatorLayout,
  navigatorViewport,
  navigatorHeight,
  NAVIGATOR,
  STOP_BOX,
  DETOUR_BOX,
} = await server.ssrLoadModule("/src/story-studio/navigator-layout.ts");
const { studioModel } = await server.ssrLoadModule(
  "/src/story-studio/studio-model.ts",
);

const scene = (id) => ({
  id,
  type: "slide",
  title: id.toUpperCase(),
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
const link = (id, from, to, meaning, label = null) => ({
  id,
  from,
  to,
  exit: null,
  meaning,
  label,
  estimate: null,
  line: null,
});
// Nine scenes; the main route runs a..f, the short route runs a, d, f; d has two detours, e one;
// b links to f. The author's layout places everything far apart: the navigator ignores it.
const story = {
  envelope: true,
  line: null,
  scenes: ["a", "b", "c", "d", "e", "f", "x", "y", "z"].map(scene),
  sections: [],
  connections: [
    link("d-x", "d", "x", "explore"),
    link("d-y", "d", "y", "explore"),
    link("e-z", "e", "z", "explore"),
    link("b-f", "b", "f", "goto", "Skip to the end"),
    link("a-b", "a", "b", "continue"),
  ],
  routes: [
    route("main", ["a", "b", "c", "d", "e", "f"], true),
    route("short", ["a", "d", "f"]),
  ],
  defaultRoute: "main",
  layout: { a: { x: 900, y: 700 }, d: { x: -400, y: 1200 } },
};
const model = studioModel(story);

test("the navigator draws the route being played or selected, not only the default one", () => {
  const main = navigatorLayout(model, null, null);
  assert.equal(main.route, "main");
  assert.deepEqual(
    main.stops.map((s) => s.id),
    ["a", "b", "c", "d", "e", "f"],
  );
  const short = navigatorLayout(model, "short", null);
  assert.equal(short.route, "short");
  assert.deepEqual(
    short.stops.map((s) => s.id),
    ["a", "d", "f"],
  );
  // Station numbers follow the route drawn: d is station 2 on the short route, 4 on the main.
  assert.equal(short.stops.find((s) => s.id === "d").index, 1);
  assert.equal(main.stops.find((s) => s.id === "d").index, 3);
  // An unknown route falls back to the model's route.
  assert.equal(navigatorLayout(model, "gone", null).route, "main");
});

test("stops stand on one line at the navigator's pitch, never at the author's layout", () => {
  const { stops } = navigatorLayout(model, "short", null);
  assert.deepEqual(
    stops.map((s) => [s.x, s.y]),
    [
      [0, 0],
      [NAVIGATOR.pitch, 0],
      [2 * NAVIGATOR.pitch, 0],
    ],
  );
});

test("visited and current follow the current scene on the route drawn", () => {
  const states = (layout) => layout.stops.map((s) => `${s.id}:${s.state}`);
  assert.deepEqual(states(navigatorLayout(model, "main", "d")), [
    "a:visited",
    "b:visited",
    "c:visited",
    "d:current",
    "e:ahead",
    "f:ahead",
  ]);
  // The same scene on the short route: one stop passed.
  assert.deepEqual(states(navigatorLayout(model, "short", "d")), [
    "a:visited",
    "d:current",
    "f:ahead",
  ]);
  const none = navigatorLayout(model, "main", null);
  assert.equal(none.currentStop, -1);
  assert.equal(none.current, null);
  assert.ok(none.stops.every((s) => s.state === "ahead"));
});

test("detours hang under their stop; inside a detour its stop stays the current station", () => {
  const layout = navigatorLayout(model, "main", "y");
  const d = layout.stops.find((s) => s.id === "d");
  assert.deepEqual(d.detours, ["x", "y"]);
  const [x, y] = layout.detours.filter((t) => t.from === "d");
  assert.equal(x.x, d.x + NAVIGATOR.detour.indent);
  assert.ok(x.y >= STOP_BOX.height, "the first detour starts under the stop");
  assert.equal(y.y - x.y, NAVIGATOR.detour.pitch, "detours stack down");
  assert.equal(layout.current, "y", "the detour is ringed");
  assert.equal(layout.currentStop, 3);
  assert.equal(d.state, "current");
  // On the short route e is not a stop, so its detour z is not drawn.
  const short = navigatorLayout(model, "short", null);
  assert.deepEqual(
    short.detours.map((t) => t.id),
    ["x", "y"],
  );
});

test("links between two stops of the route drawn are kept for the arcs, with their label", () => {
  assert.deepEqual(navigatorLayout(model, "main", null).links, [
    { id: "b-f", from: "b", to: "f", label: "Skip to the end" },
  ]);
  // b is not on the short route: its link is not drawn there.
  assert.deepEqual(navigatorLayout(model, "short", null).links, []);
});

test("the navigator opens at its readable zoom with the current station second from the left", () => {
  const layout = navigatorLayout(model, "main", "d");
  const narrow = 3 * NAVIGATOR.pitch;
  const view = navigatorViewport(layout, narrow);
  assert.equal(view.zoom, NAVIGATOR.zoom);
  assert.ok(view.zoom >= 1, "readable, never a fit-all");
  const c = layout.stops.find((s) => s.id === "c");
  assert.equal(
    view.x + c.x * view.zoom,
    NAVIGATOR.margin,
    "c, before d, at the left",
  );
  // With links the line leaves room for the arcs above it.
  assert.equal(view.y, NAVIGATOR.linkRoom);
  assert.equal(
    navigatorViewport(navigatorLayout(model, "short", "d"), 4000).y,
    NAVIGATOR.margin,
  );
});

test("the view follows the current scene and never runs past the route's end", () => {
  const narrow = 3 * NAVIGATOR.pitch;
  const at = (current) =>
    navigatorViewport(navigatorLayout(model, "main", current), narrow).x;
  assert.ok(at("e") < at("d"), "the view moves on as the current scene does");
  assert.equal(
    at("a"),
    at("b"),
    "the first two stations keep the start in view",
  );
  const layout = navigatorLayout(model, "main", "f");
  const last = layout.stops.at(-1);
  assert.equal(
    at("f") + (last.x + STOP_BOX.width) * NAVIGATOR.zoom,
    narrow - NAVIGATOR.margin,
    "the last stop ends at the right margin",
  );
  // A route that fits the pane shows from its start, whatever is current.
  const wide = navigatorViewport(layout, 4000);
  assert.equal(wide.x, NAVIGATOR.margin);
});

test("the presenter's inset lines the frames up with the pane's edge, at both ends", () => {
  const narrow = 3 * NAVIGATOR.pitch;
  const layout = navigatorLayout(model, "main", "d");
  const c = layout.stops.find((s) => s.id === "c");
  const view = navigatorViewport(layout, narrow, 1, NAVIGATOR.flush);
  assert.equal(view.x + c.x * view.zoom, NAVIGATOR.flush, "c at the edge");
  assert.ok(NAVIGATOR.flush < NAVIGATOR.margin);
  const end = navigatorLayout(model, "main", "f");
  const last = end.stops.at(-1);
  assert.equal(
    navigatorViewport(end, narrow, 1, NAVIGATOR.flush).x +
      (last.x + STOP_BOX.width) * NAVIGATOR.zoom,
    narrow - NAVIGATOR.flush,
  );
  assert.equal(
    navigatorViewport(end, 4000, 1, NAVIGATOR.flush).x,
    NAVIGATOR.flush,
  );
});

test("the navigator's height reaches the bottom of the deepest detour's title", () => {
  // d holds two detours, under the arc of the b-f link.
  const layout = navigatorLayout(model, "main", "d");
  const deepest = Math.max(...layout.detours.map((t) => t.y));
  assert.equal(
    navigatorHeight(layout),
    NAVIGATOR.linkRoom + deepest + DETOUR_BOX.height,
  );
  assert.equal(
    navigatorHeight(layout),
    NAVIGATOR.linkRoom +
      STOP_BOX.height +
      NAVIGATOR.detour.gap +
      NAVIGATOR.detour.pitch +
      DETOUR_BOX.height,
  );
  // No links, no detours: the margin over one row of stops.
  const plain = studioModel({
    ...story,
    connections: [],
    routes: [route("main", ["a", "b"], true)],
  });
  assert.equal(
    navigatorHeight(navigatorLayout(plain, "main", null)),
    NAVIGATOR.margin + STOP_BOX.height,
  );
});
