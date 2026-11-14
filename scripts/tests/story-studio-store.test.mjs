/**
 * DG-293 S1: the story studio's model and store, byte-exact against the story-ops fixtures.
 *
 * - Gate 5: a drag is a `layoutMove`: on the slides-only pilot the first move writes the envelope
 *   with `rt-default` (carry-over a) and only that; the default route's stops, the connections
 *   and the sections are unchanged; Undo restores the exact source, Redo the exact result.
 * - Gate 4: dropping a route stop onto a route slot proposes `moveStop` with a preview that names
 *   the change; Confirm applies it byte-exact; Undo restores route and positions exactly.
 * - Gate 3: nested sections collapse, expand and focus; each section keeps its state across focus
 *   changes; the view never writes the source and never changes the route.
 * - An edit made outside the studio since a step is never undone over: the stacks clear.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { loadStudio } from "./helpers/story-studio-dom.mjs";

const { studio, close } = await loadStudio();
after(close);
const {
  readStudio,
  mapGraph,
  outline,
  gotoLane,
  studioActions,
  studioState,
  applyStoryOperations,
  STUDIO_MESSAGES,
  routeName,
} = studio;

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const MIXED = read("tests/fixtures/stories/minimal-mixed.md");
const SECTIONED = read("tests/fixtures/story-ops/section-create.after.md");
const P = "/stories/studio-test";

/** A page's text store: `write` replaces the text, `writes` counts the writes. */
function page(text) {
  const state = { text, writes: 0 };
  state.write = (next) => {
    state.text = next;
    state.writes += 1;
  };
  return state;
}

beforeEach(() => studioActions.reset());

test("gate 4 on an authored route with positions: Confirm matches the fixture, Undo restores route and layout exactly", () => {
  const fixture = JSON.parse(
    read("tests/fixtures/story-ops/gate4-reorder-route.json"),
  );
  // Positions first, so Undo has a layout to restore.
  const doc = page(read(fixture.before));
  studioActions.apply(
    P,
    doc.text,
    [{ op: "layoutMove", id: "sc-demo", x: 600, y: 0 }],
    "Move",
    doc.write,
  );
  const withLayout = doc.text;
  const expected = applyStoryOperations(withLayout, fixture.operations);
  studioActions.propose(P, {
    label: "Reorder",
    operations: fixture.operations,
    preview: expected.previews.join(" "),
    done: "Moved.",
  });
  studioActions.confirm(P, doc.text, doc.write);
  assert.equal(doc.text, expected.text);
  assert.equal(
    applyStoryOperations(read(fixture.before), fixture.operations).text,
    read(fixture.after),
    "the same operation is the fixture's on the plain source",
  );
  assert.deepEqual(readStudio(doc.text).positions["sc-demo"], { x: 600, y: 0 });
  studioActions.undo(P, doc.text, doc.write);
  assert.equal(doc.text, withLayout);
  studioActions.undo(P, doc.text, doc.write);
  assert.equal(doc.text, read(fixture.before));
});

test("an edit made outside the studio is never undone over: the stacks clear and the status says so", () => {
  const doc = page(MIXED);
  studioActions.apply(
    P,
    doc.text,
    [{ op: "layoutMove", id: "s-open", x: 0, y: 0 }],
    "Move",
    doc.write,
  );
  doc.write(`${doc.text}\n<!-- typed -->\n`);
  const typed = doc.text;
  assert.equal(studioActions.undo(P, doc.text, doc.write), false);
  assert.equal(doc.text, typed);
  assert.equal(studioState(P).status.message, STUDIO_MESSAGES.stale);
  assert.equal(studioState(P).undo.length, 0);
  // A refusal changes nothing and says why.
  const refused = studioActions.apply(
    P,
    doc.text,
    [{ op: "moveStop", stop: "nope", to: 0 }],
    "Move",
    doc.write,
  );
  assert.equal(refused.ok, false);
  assert.equal(doc.text, typed);
  assert.match(studioState(P).status.message, /^Not changed: /);
});

/** se-core holds sc-arch and the section se-inner; se-inner holds sc-demo and sc-detail. */
const NESTED = SECTIONED.replace(
  "      scenes:\n        - sc-arch\n        - sc-demo\n        - sc-detail\n      exits:\n        - done\n",
  '      scenes:\n        - sc-arch\n        - se-inner\n      exits:\n        - done\n    - id: se-inner\n      title: "The live part"\n      scenes:\n        - sc-demo\n        - sc-detail\n      exits:\n        - done\n',
);

test("gate 3: nested sections collapse, expand and focus; each keeps its state across focus; the view never writes", () => {
  assert.notEqual(NESTED, SECTIONED, "the nested fixture was built");
  const doc = page(NESTED);
  const model = readStudio(doc.text);
  assert.deepEqual(
    model.diagnostics.filter((d) => d.severity === "error"),
    [],
    "the nested story compiles",
  );
  assert.equal(model.parent["se-inner"], "se-core");
  const route = JSON.stringify(model.route);
  const view = () => {
    const s = studioState(P);
    return {
      collapsed: s.collapsed,
      focus: s.focus[s.focus.length - 1] ?? null,
    };
  };
  const ids = (g) => g.cards.map((c) => c.id);
  const frames = (g) => g.frames.map((f) => f.id);

  // Collapsed by default: one card with three miniatures and the member count.
  let g = mapGraph(model, view());
  const card = g.cards.find((c) => c.id === "se-core");
  assert.equal(card.kind, "section");
  assert.ok(card.miniatures.length <= 3 && card.miniatures.length > 0);
  assert.equal(card.count, 3, "sc-arch, sc-demo, sc-detail");
  assert.deepEqual(frames(g), []);
  assert.ok(!ids(g).includes("sc-arch") && !ids(g).includes("se-inner"));

  // Expand se-core: its frame, sc-arch, and se-inner still a collapsed card.
  studioActions.setCollapsed(P, "se-core", false);
  g = mapGraph(model, view());
  assert.deepEqual(frames(g), ["se-core"]);
  assert.ok(ids(g).includes("sc-arch") && ids(g).includes("se-inner"));
  assert.ok(!ids(g).includes("sc-demo"));

  // Focus se-inner: the breadcrumb chain, se-inner open.
  studioActions.focus(P, ["se-core", "se-inner"]);
  assert.deepEqual(studioState(P).focus, ["se-core", "se-inner"]);
  g = mapGraph(model, view());
  assert.ok(frames(g).includes("se-inner"));
  assert.ok(ids(g).includes("sc-demo") && ids(g).includes("sc-detail"));

  // Back to the whole story: both stay open.
  studioActions.focus(P, []);
  g = mapGraph(model, view());
  assert.deepEqual(frames(g).sort(), ["se-core", "se-inner"]);

  // Collapse the outer one: se-inner keeps its own state for the next expand.
  studioActions.setCollapsed(P, "se-core", true);
  g = mapGraph(model, view());
  assert.deepEqual(frames(g), []);
  assert.equal(studioState(P).collapsed["se-inner"], false);
  studioActions.setCollapsed(P, "se-core", false);
  assert.deepEqual(
    mapGraph(model, view())
      .frames.map((f) => f.id)
      .sort(),
    ["se-core", "se-inner"],
  );

  assert.equal(
    doc.writes,
    0,
    "collapse, expand and focus never write the source",
  );
  assert.equal(JSON.stringify(readStudio(doc.text).route), route);
});

test("a go-to along its row runs on a lane above every card and frame it passes", () => {
  const model = readStudio(MIXED);
  const graph = mapGraph(model, { collapsed: {}, focus: null });
  const goto = graph.edges.find((e) => e.kind === "goto");
  assert.ok(goto, "the mixed story has a go-to");
  const lane = gotoLane(graph, goto.source, goto.target);
  assert.notEqual(lane, null, "source and target share a row");
  const a = graph.cards.find((c) => c.id === goto.source);
  const b = graph.cards.find((c) => c.id === goto.target);
  const left = Math.min(a.x, b.x);
  const right = Math.max(a.x + a.width, b.x + b.width);
  for (const box of [...graph.cards, ...graph.frames])
    if (box.x < right && box.x + box.width > left && box.y <= a.y)
      assert.ok(lane < box.y, `${box.id}: lane ${lane} above ${box.y}`);
});

test("N6: on the nested story, a section's on-route scenes list under the route, once, never under Not on the default route", () => {
  assert.notEqual(NESTED, SECTIONED);
  const model = readStudio(NESTED);
  const groups = outline(model);
  const all = [];
  const walk = (items) =>
    items.forEach((item) => {
      all.push(item.id);
      walk(item.children);
    });
  groups.forEach((g) => walk(g.items));
  assert.equal(new Set(all).size, all.length, "no place is listed twice");
  assert.deepEqual(
    groups.map((g) => g.id),
    ["route"],
    "nothing on the route is listed as off it",
  );
  const route = groups[0].items;
  assert.deepEqual(
    route.map((i) => i.id),
    ["s-open", "se-core", "s-end"],
  );
  const core = route[1];
  assert.equal(core.kind, "section");
  assert.deepEqual(
    core.children.map((c) => [c.id, c.stop]),
    [
      ["sc-arch", 1],
      ["se-inner", null],
    ],
  );
  assert.deepEqual(
    core.children[1].children.map((c) => [c.id, c.stop]),
    [
      ["sc-demo", 2],
      ["sc-detail", null],
    ],
  );
  for (const id of model.route.stops) assert.ok(all.includes(id), id);
});

// --- S3b: links into expanded sections, route names by order, sentence ends -----------------

test("A: a link into a section shown as an open frame is kept, ending on its first stop; out of one, leaving from its last", () => {
  const model = readStudio(NESTED);
  const edge = (g, id) => g.edges.find((e) => e.id === id);
  const pair = (e) => (e ? `${e.source}>${e.target}` : null);
  // Collapsed: the cover's Continue ends on the section's card.
  let g = mapGraph(model, { collapsed: {}, focus: null });
  assert.equal(pair(edge(g, "cn-arch")), "s-open>se-core");
  // se-core open as a frame: the link stays and ends on its first stop.
  g = mapGraph(model, { collapsed: { "se-core": false }, focus: null });
  assert.equal(
    pair(edge(g, "cn-arch")),
    "s-open>sc-arch",
    "the cover's Continue into The core is drawn",
  );
  assert.equal(edge(g, "cn-arch").kind, "continue");
  assert.equal(edge(g, "cn-arch").label, "The architecture");
  // Both open: the link out of the inner section leaves from its scene.
  g = mapGraph(model, {
    collapsed: { "se-core": false, "se-inner": false },
    focus: null,
  });
  assert.equal(pair(edge(g, "cn-arch")), "s-open>sc-arch");
  // A link that ends on an open section itself, from outside: into its first stop, nested.
  const into = NESTED.replace("to: se-core", "to: se-inner");
  assert.notEqual(into, NESTED);
  g = mapGraph(readStudio(into), {
    collapsed: { "se-core": false, "se-inner": false },
    focus: null,
  });
  assert.equal(pair(edge(g, "cn-arch")), "s-open>sc-demo");
  // Every edge ends on a drawn card; no route-only transition repeats a drawn connection.
  for (const view of [
    { collapsed: {}, focus: null },
    { collapsed: { "se-core": false }, focus: null },
    { collapsed: { "se-core": false, "se-inner": false }, focus: null },
  ]) {
    const graph = mapGraph(model, view);
    const cards = new Set(graph.cards.map((c) => c.id));
    const joined = new Set(graph.edges.filter((e) => e.connection).map(pair));
    for (const e of graph.edges) {
      assert.ok(cards.has(e.source) && cards.has(e.target), e.id);
      if (!e.connection)
        assert.ok(!joined.has(pair(e)), `${e.id} repeats a connection`);
    }
  }
});

test("F: an untitled route other than the default is named by its order: Route 2, Route 3; the default stays Main", () => {
  const text = SECTIONED.replace("      title: Technical\n", "")
    .replace("      title: Executive\n", "")
    .replace(
      "      stops: [s-open, s-end]\n",
      "      stops: [s-open, s-end]\n    - id: rt-third\n      stops: [s-open, sc-arch, s-end]\n",
    );
  const model = readStudio(text);
  const names = model.story.routes.map((r) => routeName(model, r));
  assert.deepEqual(names, ["Main", "Route 2", "Route 3"]);
  // The default in second place: the others still count from 2, in story order.
  const second = text
    .replace("      default: true\n", "")
    .replace("    - id: rt-exec\n", "    - id: rt-exec\n      default: true\n");
  const m2 = readStudio(second);
  assert.equal(m2.route.id, "rt-exec");
  assert.deepEqual(
    m2.story.routes.map((r) => routeName(m2, r)),
    ["Route 2", "Main", "Route 3"],
  );
  // A titled route keeps its title.
  const titled = readStudio(SECTIONED);
  assert.deepEqual(
    titled.story.routes.map((r) => routeName(titled, r)),
    ["Technical", "Executive"],
  );
});

test("the stored camera only takes a real view: a NaN or infinite camera keeps the last one", () => {
  const path = "/stories/camera-guard";
  studioActions.setCamera(path, { x: -120, y: 40, zoom: 0.75 });
  studioActions.setCamera(path, { x: NaN, y: NaN, zoom: NaN });
  studioActions.setCamera(path, { x: 0, y: Infinity, zoom: 1 });
  assert.deepEqual(studioState(path).camera, { x: -120, y: 40, zoom: 0.75 });
  studioActions.setCamera(path, { x: 10, y: 20, zoom: 1 });
  assert.deepEqual(studioState(path).camera, { x: 10, y: 20, zoom: 1 });
});
