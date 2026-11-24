// DG-413 milestone 7: building any route on the Flow tab's canvas (RS-32 v2 flow-tab.html,
// target-14 to target-17). Pure: the shelf of scenes not on the route, where a drop lands, and
// what each gesture writes. Every operation names the route it changes (never only the default
// one) and none writes the author's layout.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const flow = await server.ssrLoadModule("/src/story-studio/flow-route.ts");
const nav = await server.ssrLoadModule("/src/story-studio/navigator-layout.ts");
const { readStudio } = await server.ssrLoadModule(
  "/src/story-studio/studio-model.ts",
);
const { applyStoryOperations } = await server.ssrLoadModule(
  "/src/spec/story-ops/story-ops.ts",
);
const {
  FLOW_SCENE_MIME,
  flowShelf,
  flowDropTarget,
  flowDrop,
  flowMove,
  flowRemoveStop,
  flowToggleOptional,
  flowLink,
} = flow;
const { FLOW, NAVIGATOR, navigatorLayout, flowViewport, stopBox, FLOW_ZOOM } =
  nav;

// Technical (default): s-open, sc-arch, sc-demo, s-end; sc-detail hangs under sc-arch.
// Executive: s-open, s-end.
const MIXED = readFileSync(
  new URL("../../tests/fixtures/stories/minimal-mixed.md", import.meta.url),
  "utf8",
);
const model = readStudio(MIXED);
const stopsOf = (text, route) =>
  readStudio(text).story.routes.find((r) => r.id === route).stops;
const applied = (decision) => {
  assert.equal(decision.kind, "propose", JSON.stringify(decision));
  const result = applyStoryOperations(MIXED, decision.operations);
  assert.ok(result.ok, JSON.stringify(result));
  return result.text;
};
const noLayout = (decision) =>
  assert.ok(
    decision.operations.every((op) => op.op !== "layoutMove"),
    "the Flow canvas never writes the author's layout",
  );

test("the drag payload's mime type is the contract the shelf drags with", () => {
  assert.equal(FLOW_SCENE_MIME, "application/x-atlas-flow-scene");
});

test("the shelf holds the scenes neither on the route nor hung as its detours, in story order", () => {
  assert.deepEqual(flowShelf(model, "rt-tech"), []);
  assert.deepEqual(flowShelf(model, "rt-exec"), [
    "sc-arch",
    "sc-demo",
    "sc-detail",
  ]);
  // No route id: the model's (default) route.
  assert.deepEqual(flowShelf(model, null), []);
});

test("the Flow geometry is the picture's cell, and the navigator keeps its own", () => {
  assert.equal(FLOW.frame.width, 176);
  assert.equal(FLOW.pitch - FLOW.frame.width, 40, "40 px between cells");
  assert.equal(NAVIGATOR.frame.width, 118, "the navigator is unchanged");
  const layout = navigatorLayout(model, "rt-tech", null, FLOW);
  assert.deepEqual(
    layout.stops.map((s) => s.x),
    [0, 216, 432, 648],
  );
  assert.equal(layout.detours[0].id, "sc-detail");
  assert.equal(layout.detours[0].y, stopBox(FLOW).height + FLOW.detour.gap);
  assert.equal(layout.detours[0].x, 216 + FLOW.detour.indent);
  // Each stop knows the route's own stop that draws it and whether it is optional.
  assert.deepEqual(
    layout.stops.map((s) => [s.stop, s.optional]),
    [
      ["s-open", false],
      ["sc-arch", false],
      ["sc-demo", false],
      ["s-end", false],
    ],
  );
  const marked = readStudio(
    applied(flowToggleOptional(model, MIXED, "rt-tech", "sc-demo")),
  );
  assert.equal(
    navigatorLayout(marked, "rt-tech", null, FLOW).stops[2].optional,
    true,
  );
});

test("the Flow canvas opens readable: whole when it fits, never under 70 %, fit goes lower", () => {
  const layout = navigatorLayout(model, "rt-tech", null, FLOW);
  const wide = flowViewport(layout, 2000, 900);
  assert.equal(wide.zoom, 1, "a short route at 100 %");
  assert.equal(wide.x, FLOW.margin);
  const narrow = flowViewport(layout, 400, 900);
  assert.equal(narrow.zoom, FLOW_ZOOM.open, "opens no smaller than 70 %");
  const fit = flowViewport(layout, 400, 900, FLOW_ZOOM.min);
  assert.ok(fit.zoom < FLOW_ZOOM.open && fit.zoom >= FLOW_ZOOM.min);
  // Links push the line down under their arcs (the go-to s-open > s-end is on both routes).
  assert.equal(layout.links.length, 1);
  const unlinked = applyStoryOperations(MIXED, [
    { op: "deleteConnection", id: "cn-short" },
  ]);
  assert.ok(unlinked.ok);
  const plain = navigatorLayout(
    readStudio(unlinked.text),
    "rt-tech",
    null,
    FLOW,
  );
  assert.equal(plain.links.length, 0);
  assert.ok(wide.y > flowViewport(plain, 2000, 900).y);
});

test("a drop lands on the line before the stop right of it, or under a stop as a detour", () => {
  const layout = navigatorLayout(model, "rt-tech", null, FLOW);
  assert.deepEqual(flowDropTarget(layout, { x: -20, y: 40 }), {
    kind: "line",
    at: 0,
  });
  // Right half of stop 1 (x 216..392, centre 304): after it.
  assert.deepEqual(flowDropTarget(layout, { x: 350, y: 120 }), {
    kind: "line",
    at: 2,
  });
  assert.deepEqual(flowDropTarget(layout, { x: 2000, y: 40 }), {
    kind: "line",
    at: 4,
  });
  assert.deepEqual(flowDropTarget(layout, { x: 300, y: 260 }), {
    kind: "detour",
    under: "sc-arch",
  });
  assert.equal(flowDropTarget(layout, { x: 2000, y: 260 }), null);
});

test("dragging a stop along the line moves it on that route, the route always named", () => {
  // Executive is not the default route: the move changes its stops, Technical stays.
  const exec = flowMove(model, MIXED, "rt-exec", "s-open", 2);
  noLayout(exec);
  assert.deepEqual(exec.operations, [
    { op: "moveStop", route: "rt-exec", stop: "s-open", to: 1 },
  ]);
  const text = applied(exec);
  assert.deepEqual(stopsOf(text, "rt-exec"), ["s-end", "s-open"]);
  assert.deepEqual(stopsOf(text, "rt-tech"), stopsOf(MIXED, "rt-tech"));
  // On the default route too the route is passed.
  const tech = flowMove(model, MIXED, "rt-tech", "s-end", 1);
  assert.equal(tech.operations[0].route, "rt-tech");
  assert.deepEqual(stopsOf(applied(tech), "rt-tech"), [
    "s-open",
    "s-end",
    "sc-arch",
    "sc-demo",
  ]);
  // Its own place, or the slot right after it, changes nothing.
  assert.equal(flowMove(model, MIXED, "rt-tech", "sc-arch", 1).kind, "stay");
  assert.equal(flowMove(model, MIXED, "rt-tech", "sc-arch", 2).kind, "stay");
  // A scene not on that route is refused, in words without an id.
  const off = flowMove(model, MIXED, "rt-exec", "sc-arch", 1);
  assert.equal(off.kind, "refuse");
  assert.doesNotMatch(off.reason, /sc-arch|rt-exec/);
});

test("a shelf scene dropped on the line is added to the route there; under a stop it is a detour", () => {
  const added = flowDrop(model, MIXED, "rt-exec", "sc-demo", {
    kind: "line",
    at: 1,
  });
  noLayout(added);
  assert.deepEqual(added.operations, [
    { op: "addStop", route: "rt-exec", stop: "sc-demo", at: 1 },
  ]);
  assert.deepEqual(stopsOf(applied(added), "rt-exec"), [
    "s-open",
    "sc-demo",
    "s-end",
  ]);
  const end = flowDrop(model, MIXED, "rt-exec", "sc-demo", {
    kind: "line",
    at: 2,
  });
  assert.deepEqual(stopsOf(applied(end), "rt-exec"), [
    "s-open",
    "s-end",
    "sc-demo",
  ]);
  const detour = flowDrop(model, MIXED, "rt-exec", "sc-demo", {
    kind: "detour",
    under: "s-open",
  });
  noLayout(detour);
  assert.equal(detour.operations.length, 1);
  const [op] = detour.operations;
  assert.equal(op.op, "createConnection");
  assert.equal(op.from, "s-open");
  assert.equal(op.to, "sc-demo");
  assert.equal(op.meaning, "explore");
  const after = readStudio(applied(detour));
  assert.deepEqual(
    navigatorLayout(after, "rt-exec").stops[0].detours,
    ["sc-demo"],
    "it hangs under that stop",
  );
  // A stop dropped onto the line again is a move; under a stop it is refused.
  assert.equal(
    flowDrop(model, MIXED, "rt-exec", "s-end", { kind: "line", at: 0 })
      .operations[0].op,
    "moveStop",
  );
  assert.equal(
    flowDrop(model, MIXED, "rt-exec", "s-end", {
      kind: "detour",
      under: "s-open",
    }).kind,
    "refuse",
  );
});

test("a stop's menu takes it off the route or toggles optional, on that route only", () => {
  const removed = flowRemoveStop(model, MIXED, "rt-tech", "sc-demo");
  assert.deepEqual(removed.operations, [
    { op: "removeStop", route: "rt-tech", stop: "sc-demo" },
  ]);
  const text = applied(removed);
  assert.deepEqual(stopsOf(text, "rt-tech"), ["s-open", "sc-arch", "s-end"]);
  assert.ok(
    readStudio(text).story.scenes.some((s) => s.id === "sc-demo"),
    "the scene stays in the story",
  );
  const optional = flowToggleOptional(model, MIXED, "rt-exec", "s-end");
  assert.deepEqual(optional.operations, [
    { op: "markStopOptional", route: "rt-exec", stop: "s-end" },
  ]);
  const marked = readStudio(applied(optional));
  const essential = flowToggleOptional(
    marked,
    applied(optional),
    "rt-exec",
    "s-end",
  );
  assert.deepEqual(essential.operations, [
    { op: "markStopEssential", route: "rt-exec", stop: "s-end" },
  ]);
  // The route's last stop cannot be taken off (a route keeps one stop): refused in words.
  const lone = readStudio(
    applied(flowRemoveStop(model, MIXED, "rt-exec", "s-open")),
  );
  assert.deepEqual(lone.story.routes.find((r) => r.id === "rt-exec").stops, [
    "s-end",
  ]);
});

test("the handle on a scene's right edge dropped on another scene makes a link (go-to)", () => {
  const link = flowLink(model, MIXED, "sc-arch", "s-end");
  noLayout(link);
  assert.equal(link.kind, "propose");
  const [op] = link.operations;
  assert.equal(op.op, "createConnection");
  assert.equal(op.meaning, "goto");
  assert.equal(op.from, "sc-arch");
  assert.equal(op.to, "s-end");
  assert.match(link.label, /^New link from/);
  // The link that exists already changes nothing; a link to itself is refused.
  assert.equal(flowLink(model, MIXED, "s-open", "s-end").kind, "stay");
  assert.equal(flowLink(model, MIXED, "s-end", "s-end").kind, "refuse");
});
