// DG-94 P4a — the process kind switched on end to end: the scene → React Flow projection
// (decorated, nominal box, no geometry), the structure key and the staging rules that keep the
// last layout while a re-layout runs, the family on the compiled graph, stories over a process
// and their camera frame, the lane legend, Manual mode, and the publish sanitizer (a subprocess's
// `ws/` ref dropped with its derived id written in its place).
import assert from "node:assert/strict";
import { layeredDialectFixtures } from "./helpers/dialect-fixtures.mjs";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

// The icon a base catalog part draws under the active pack: the base entry, overlaid by the pack's
// own part file of the same vendor (a pack may give the base people its own icon set).
const PACK_PART_FILES = Object.entries(loadOrganizationPack().files)
  .filter(([key]) => key.startsWith("catalog.parts."))
  .map(([, file]) => file);
function partIcon(vendor, slug) {
  let icon = parse(
    readFileSync(join(root, `catalog/parts/${vendor}.yaml`), "utf8"),
  )?.[slug]?.icon;
  for (const file of PACK_PART_FILES)
    if (basename(file) === `${vendor}.yaml`)
      icon = parse(readFileSync(file, "utf8"))?.[slug]?.icon ?? icon;
  assert.ok(icon, `${vendor}/${slug} has an icon`);
  return icon;
}
// One module graph for every import (ELK is imported lazily, after the modules load).
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}${path}`);
const { compileText } = await load("src/state/compile-text.ts");
const { structureKey, stageGraph, patchGraph } = await load(
  "src/state/pipeline.ts",
);
const graphApi = await load("src/state/process-graph.ts");
const story = await load("src/story/process-story.ts");
const { buildLegendForKind, buildProcessLegend } = await load(
  "src/chrome/build-legend.ts",
);
const { sanitizePublishedText } = await load("src/viewer/manifest.ts");
const { createViewerSnapshot } = await load("src/viewer/create-snapshot.ts");
const { familyFor, layoutWithFamily } = await load(
  "src/layout/families/index.ts",
);
const { checkProcessGeometry } = await load(
  "src/layout/families/swimlane-layered.ts",
);
const { manualEdit } = await load("src/layout/layout-edits.ts");
const { bundledCatalog } = await load("src/catalog/catalog-bundle.ts");
const { CALLOUT_PIN_HALF_WIDTH, CALLOUT_PIN_HEIGHT } = await load(
  "src/story/sequence-story.ts",
);
const fit = await load("src/chrome/fit-padding.ts");
const { getViewportForBounds } = await load("node_modules/@xyflow/react");

const fixture = (name) =>
  readFile(`${layeredDialectFixtures()}/${name}`, "utf8");
const starter = (name) =>
  readFile(`${root}/workspace/starters/process/${name}.yaml`, "utf8");
const full = await fixture("valid-process-full.yaml");
const nolanes = await fixture("valid-process-nolanes.yaml");
const sales = await starter("sales-handoff");
const byType = (graph, type) => graph.nodes.filter((n) => n.type === type);

/** The compiled graph laid out by the registered family, as the canvas does (estimate measure). */
async function laidOut(text) {
  const compiled = compileText(text);
  const result = await layoutWithFamily(
    familyFor("process"),
    { nodes: compiled.graph.nodes, edges: compiled.graph.edges },
    {
      direction: compiled.spec.layout.direction,
      noteAnchors: {},
      collapse: [],
    },
    () => undefined,
  );
  return { compiled, result };
}

test("a process file compiles to a decorated React Flow graph with no geometry yet", () => {
  const compiled = compileText(full);
  assert.equal(compiled.ok, true);
  assert.deepEqual(compiled.issues, []);
  assert.ok(compiled.process, "the process pipeline ran");
  assert.deepEqual(compiled.process.lanes, [
    "sales",
    "administrator",
    "delivery",
  ]);
  const { graph } = compiled;
  assert.equal(byType(graph, "proc/lane").length, 3);
  assert.equal(byType(graph, "proc/phase").length, 3);
  assert.equal(byType(graph, "proc/step").length, 17);
  assert.equal(graph.edges.filter((e) => e.type === "proc/next").length, 17);
  assert.equal(
    graph.edges.filter((e) => e.type === "proc/association").length,
    1,
  );
  // Every process node has the nominal box and no geometry; no edge has a route.
  for (const node of graph.nodes) {
    assert.equal(graphApi.isProcessNode(node), true, node.id);
    assert.deepEqual(
      [node.width, node.height],
      [graphApi.PROVISIONAL_BOX.width, graphApi.PROVISIONAL_BOX.height],
      node.id,
    );
    assert.equal("geometry" in node.data, false, node.id);
  }
  for (const edge of graph.edges) {
    assert.equal(graphApi.isProcessEdge(edge), true, edge.id);
    assert.equal("route" in (edge.data ?? {}), false, edge.id);
  }
  // The decoration: bands inert and below the steps, steps named with lane and phase.
  // DG-115 (owner 2026-10-27): a lane with a ref is one named tab stop (its card, its drill-in);
  // it stays unselectable, undraggable, below the steps and click-through but for its title.
  const referenced = byType(graph, "proc/lane").filter(
    (lane) => typeof lane.data.ref === "string",
  );
  assert.ok(referenced.length > 0, "the fixture has a referenced lane");
  for (const lane of referenced) {
    assert.equal(lane.selectable, false, lane.id);
    assert.equal(lane.focusable, true, lane.id);
    assert.equal(lane.draggable, false, lane.id);
    assert.equal(lane.ariaLabel, `${lane.data.title} lane`, lane.id);
    assert.equal(lane.style.pointerEvents, "none", lane.id);
    assert.ok(lane.zIndex < 0, lane.id);
  }
  for (const band of [
    ...byType(graph, "proc/lane").filter((lane) => !referenced.includes(lane)),
    ...byType(graph, "proc/phase"),
  ]) {
    assert.equal(band.selectable, false, band.id);
    assert.equal(band.focusable, false, band.id);
    assert.equal(band.draggable, false, band.id);
    assert.equal(band.ariaRole, "presentation", band.id);
    assert.equal(band.style.pointerEvents, "none", band.id);
    assert.ok(band.zIndex < 0, band.id);
  }
  const fit = graph.nodes.find((n) => n.id === "fit");
  // P4c: a step leaves `draggable` to the canvas (`nodesDraggable`: false wherever read-only).
  assert.equal("draggable" in fit, false, "the canvas decides");
  assert.equal(fit.zIndex, 0);
  assert.equal(fit.ariaLabel, "Decision: Good fit?, Sales lane, Qualify phase");
  const noFit = graph.edges.find((e) => e.id === "no-fit");
  assert.equal(noFit.focusable, true);
  assert.match(noFit.ariaLabel, /Good fit\?/);
  // What the panes read: the authored story, the legend mode, nothing collapsed or anchored.
  assert.equal(compiled.view.story.explicit, true);
  assert.equal(compiled.view.story.steps.length, 3);
  assert.equal(compiled.view.legend, "auto");
  assert.deepEqual(compiled.view.collapsed, []);
  assert.deepEqual(compiled.view.noteAnchors, {});
});

test("a v0/v1 or other v2 file never takes the process path", () => {
  const arch = compileText('diagram: "1"\nnodes: [{ id: a }]\n');
  assert.equal(arch.process, undefined);
  assert.equal(graphApi.isProcessNode(arch.graph.nodes[0]), false);
  const tree = compileText('diagram: "2"\nkind: tree\n');
  assert.equal(tree.process, undefined);
});

// Refine 1, finding 6: the family and the source line follow what the compile drew, so taking
// process out of IMPLEMENTED_KINDS is the whole switch back.
test("the drawn kind follows the compile: out of IMPLEMENTED_KINDS, a process lays out as architecture", async () => {
  const { drawnKind } = await load("src/state/compile-text.ts");
  const { IMPLEMENTED_KINDS } = await load("src/spec/dialect/types.ts");
  assert.equal(drawnKind(compileText(full)), "process");
  assert.equal(familyFor(drawnKind(compileText(full))).id, "swimlane-layered");
  assert.equal(
    drawnKind(compileText('diagram: "1"\nnodes: [{ id: a }]\n')),
    "architecture",
  );
  // DG-96 T3: a tree draws through its own pipeline now.
  assert.equal(drawnKind(compileText('diagram: "2"\nkind: tree\n')), "tree");
  const at = IMPLEMENTED_KINDS.indexOf("process");
  IMPLEMENTED_KINDS.splice(at, 1);
  try {
    const off = compileText(full);
    assert.equal(off.process, undefined);
    assert.equal(
      off.spec.kind,
      "process",
      "the declared kind is still process",
    );
    assert.equal(drawnKind(off), "architecture");
    assert.equal(familyFor(drawnKind(off)).id, "layered");
  } finally {
    IMPLEMENTED_KINDS.splice(at, 0, "process");
  }
  // Every pane picks its family from the drawn kind; the canvas source line too.
  for (const pane of [
    "src/panes/canvas-pane.tsx",
    "src/panes/live-view.tsx",
    "src/interaction/drill-down-view.tsx",
    "src/interaction/component-preview.tsx",
  ]) {
    const source = await readFile(`${root}/${pane}`, "utf8");
    assert.doesNotMatch(source, /kind: diagramKind\(spec\)/, pane);
  }
  const canvas = await readFile(`${root}/src/panes/canvas-pane.tsx`, "utf8");
  assert.doesNotMatch(canvas, /diagramKind\(spec\) === "process"/);
});

test("structure key: every word of a process is structure; comments and spacing are not", () => {
  const key = structureKey(compileText(full));
  assert.equal(structureKey(compileText(`${full}\n# a comment\n`)), key);
  for (const [from, to] of [
    ["title: Good fit?", "title: Good fit for us?"],
    ["direction: TB", "direction: LR"],
    ["label: No", "label: Nope"],
    ["  - nurture -> lost\n", ""],
  ]) {
    assert.ok(full.includes(from), from);
    assert.notEqual(
      structureKey(compileText(full.replace(from, to))),
      key,
      `${from} → ${to}`,
    );
  }
});

test("staging keeps a process node's last geometry and an edge's last route until the layout lands", async () => {
  const { compiled, result } = await laidOut(full);
  const live = result.nodes;
  const liveEdges = result.edges;
  // A new compile of a renamed step: no geometry, no route yet.
  const again = compileText(full.replace("title: Lost", "title: Closed lost"));
  // Refine 1, finding 4: stageGraph itself carries both over, so every caller (canvas, live
  // view, drill-down, preview) gets it; there is no per-pane route helper any more.
  const staged = stageGraph(live, again.graph, false, liveEdges);
  for (const node of staged.nodes) {
    const old = live.find((n) => n.id === node.id);
    assert.deepEqual(node.data.geometry, old.data.geometry, node.id);
    assert.deepEqual(node.position, old.position, node.id);
  }
  assert.equal(
    staged.nodes.find((n) => n.id === "lost").data.title,
    "Closed lost",
    "the new data is staged; only the geometry is kept",
  );
  for (const edge of staged.edges)
    assert.deepEqual(
      edge.data.route,
      liveEdges.find((e) => e.id === edge.id).data.route,
      edge.id,
    );
  assert.equal(graphApi.keepProcessRoutes, undefined, "no per-pane helper");
  for (const pane of [
    "src/panes/canvas-pane.tsx",
    "src/panes/live-view.tsx",
    "src/interaction/drill-down-view.tsx",
  ]) {
    const source = await readFile(`${root}/${pane}`, "utf8");
    assert.doesNotMatch(source, /keepProcessRoutes/, pane);
    assert.match(
      source,
      /stageGraph\(getNodes\(\), graph, manual, getEdges\(\)\)/,
      `${pane} hands its edges`,
    );
  }
  // A new step has nothing to keep: it waits for its layout, and its edges stay hidden.
  const grown = compileText(
    full.replace(
      "  - { id: lost, type: end, title: Lost, lane: sales, phase: qualify }\n",
      "  - { id: lost, type: end, title: Lost, lane: sales, phase: qualify }\n  - { id: extra, title: Extra, lane: sales, phase: qualify }\n",
    ),
  );
  const grownStaged = stageGraph(live, grown.graph, false, liveEdges);
  assert.equal(
    "geometry" in grownStaged.nodes.find((n) => n.id === "extra").data,
    false,
  );
  // A changed edge (new endpoints) keeps nothing: an old route would join the wrong steps.
  const rewired = compileText(
    full.replace("  - nurture -> lost\n", "  - nurture -> proposal\n"),
  );
  const rewiredStaged = stageGraph(live, rewired.graph, false, liveEdges);
  const moved = rewiredStaged.edges.find((e) => e.id === "nurture->proposal");
  assert.equal("route" in moved.data, false);
  // Other kinds are untouched: an architecture edge without a route stays without one.
  const flow = { id: "f", type: "flow", source: "a", target: "b", data: {} };
  const routed = { ...flow, data: { route: { points: [] } } };
  const a = { id: "a", position: { x: 0, y: 0 }, data: {} };
  const b = { id: "b", position: { x: 0, y: 0 }, data: {} };
  assert.equal(
    "route" in
      stageGraph([a, b], { nodes: [a, b], edges: [flow] }, false, [routed])
        .edges[0].data,
    false,
  );
  // The geometry rule passes everything else through untouched.
  const arch = { id: "a", type: "service", position: { x: 0, y: 0 }, data: {} };
  assert.equal(graphApi.keepProcessGeometry(arch, arch), arch);
  const step = compiled.graph.nodes.find((n) => n.id === "fit");
  assert.equal(graphApi.keepProcessGeometry(step, undefined), step);
  assert.equal(
    graphApi.keepProcessGeometry(step, { ...live[0], type: "proc/lane" }),
    step,
    "a node whose type changed keeps nothing",
  );
  const laidStep = live.find((n) => n.id === "fit");
  assert.equal(
    graphApi.keepProcessGeometry(
      laidStep,
      live.find((n) => n.id === "lead"),
    ),
    laidStep,
    "a node that has geometry keeps its own",
  );
  // A comment-only edit is no structure change: the laid-out arrays stay as they are.
  const patched = patchGraph(
    live,
    liveEdges,
    compileText(`${full}\n#\n`).graph,
  );
  assert.equal(patched.nodes, live);
  assert.equal(patched.edges, liveEdges);
});

test("the registered family lays out the compiled graph: every shape and route attached, zero geometry errors", async () => {
  for (const text of [
    full,
    nolanes,
    sales,
    sales.replace("kind: process\n", "kind: process\ndirection: LR\n"),
  ]) {
    const { compiled, result } = await laidOut(text);
    assert.equal(result.engine, "elk");
    assert.ok(result.process);
    for (const node of result.nodes)
      assert.ok(node.data.geometry, `${compiled.spec.title}: ${node.id}`);
    for (const edge of result.edges)
      assert.ok(edge.data.route, `${compiled.spec.title}: ${edge.id}`);
    // The decoration survives the attachment.
    const step = result.nodes.find((n) => n.type === "proc/step");
    assert.equal(
      step.ariaLabel,
      compiled.graph.nodes.find((n) => n.id === step.id).ariaLabel,
    );
    assert.deepEqual(
      checkProcessGeometry(result.process, compiled.spec)
        .filter((i) => i.severity === "error")
        .map((i) => i.message),
      [],
      compiled.spec.title,
    );
  }
});

test("an authored story steps through bands, steps and next edges in written order", () => {
  const { view, spec } = compileText(full);
  const [qualify, close, deliver] = view.story.steps;
  assert.equal(view.story.explicit, true);
  assert.deepEqual(
    qualify.nodeIds.sort(),
    // The phase lights its band and every step inside it.
    ["fit", "lead", "lost", "nurture", "qualify", "qualify-lead"],
  );
  assert.deepEqual(qualify.edgeIds, [
    "lead->qualify-lead",
    "qualify-lead->fit",
    "no-fit",
    "nurture->lost",
  ]);
  // A lane target lights the lane and its steps; an edge lights itself and both ends.
  assert.ok(close.nodeIds.includes("administrator"));
  assert.ok(close.nodeIds.includes("review"));
  assert.ok(close.nodeIds.includes("signed"));
  assert.ok(close.nodeIds.includes("merge"), "the edge's source");
  assert.ok(close.edgeIds.includes("merge->review"));
  const selected = new Set(close.nodeIds);
  assert.deepEqual(
    new Set(close.edgeIds),
    new Set(
      spec.edges
        .filter(
          (edge) =>
            edge.type === "proc/next" &&
            selected.has(edge.source) &&
            selected.has(edge.target),
        )
        .map((edge) => edge.id),
    ),
  );
  assert.deepEqual(
    close.follow.map((entry) => entry.edgeId),
    close.edgeIds,
  );
  assert.deepEqual(close.callouts, [
    { at: "review", text: "Legal owns this step." },
  ]);
  for (const s of view.story.steps)
    assert.equal(new Set(s.nodeIds).size, s.nodeIds.length, "no repeats");
  const laneSteps = spec.nodes
    .filter((n) => n.type === "proc/step" && n.data.lane === "delivery")
    .map((n) => n.id);
  for (const id of laneSteps) assert.ok(deliver.nodeIds.includes(id), id);
  // The sales hand-off starter's three steps resolve the same way.
  const salesStory = compileText(sales).view.story;
  assert.deepEqual(
    salesStory.steps.map((s) => s.title),
    ["Qualify the deal", "Shape the proposal", "Hand over to delivery"],
  );
  assert.match(salesStory.steps[0].text, /discovery/);
});

test("without a story, step: on next edges is the walk-through, one step per number", () => {
  const text = full.replace(/\nstory:[\s\S]*$/, "\n");
  const { view } = compileText(text);
  assert.equal(view.story.explicit, false);
  assert.deepEqual(
    view.story.steps.map((s) => [s.id, s.title, s.edgeIds, s.nodeIds]),
    [
      [
        "step:1",
        "merge → Contract review",
        ["merge->review"],
        ["merge", "review"],
      ],
      ["step:2", "Signed?: Yes", ["signed->split"], ["signed", "split"]],
      ["step:3", "join → Customer live", ["join->live"], ["join", "live"]],
    ],
  );
  // A process without step numbers and without a story has no walk-through.
  assert.deepEqual(compileText(nolanes).view.story.steps, []);
});

test("a story target or callout the scene does not hold is skipped, never reported twice", () => {
  const ast = {
    story: {
      steps: [
        {
          title: "Ghosts",
          targets: ["nowhere", "fit", "ghost->edge"],
          callouts: [
            { at: "nowhere", text: "x" },
            { at: "sales", text: "Lane pin" },
          ],
        },
      ],
    },
  };
  const { spec } = compileText(full);
  const resolved = story.resolveProcessStory(ast, spec);
  assert.deepEqual(resolved.issues, []);
  // Refine 1, finding 5: a lane callout pins the lane but does not light it.
  assert.deepEqual(resolved.steps[0].nodeIds, ["fit"]);
  assert.deepEqual(resolved.steps[0].edgeIds, []);
  assert.deepEqual(resolved.steps[0].callouts, [
    { at: "sales", text: "Lane pin" },
  ]);
});

test("the story camera frames lit bands, steps with outside labels, routes and callout pins", async () => {
  const { compiled, result } = await laidOut(full);
  const [qualify, close] = compiled.view.story.steps;
  const nodes = result.nodes;
  const edges = result.edges;
  const contains = (frame, r) =>
    r.x >= frame.x - 1e-6 &&
    r.y >= frame.y - 1e-6 &&
    r.x + (r.width ?? 0) <= frame.x + frame.width + 1e-6 &&
    r.y + (r.height ?? 0) <= frame.y + frame.height + 1e-6;
  const frame = story.processCameraFrame(qualify, nodes, edges);
  const phase = nodes.find((n) => n.id === "qualify").data.geometry.rect;
  assert.deepEqual(
    frame,
    phase,
    "a phase step frames its band, which holds its steps",
  );
  const closeFrame = story.processCameraFrame(close, nodes, edges);
  for (const id of close.nodeIds) {
    const g = nodes.find((n) => n.id === id).data.geometry;
    assert.ok(contains(closeFrame, g.rect), id);
    if (g.label) assert.ok(contains(closeFrame, g.label.box), `${id} label`);
  }
  const route = edges.find((e) => e.id === "merge->review").data.route;
  for (const p of route.points) assert.ok(contains(closeFrame, p));
  const review = nodes.find((n) => n.id === "review").data.geometry.rect;
  assert.ok(
    contains(closeFrame, {
      x: review.x + review.width / 2 - CALLOUT_PIN_HALF_WIDTH,
      y: review.y - CALLOUT_PIN_HEIGHT,
      width: 2 * CALLOUT_PIN_HALF_WIDTH,
      height: CALLOUT_PIN_HEIGHT,
    }),
    "the callout pin above its step",
  );
  // A step that names nothing laid out frames nothing (the camera falls back to the selection).
  const empty = { nodeIds: [], edgeIds: [], callouts: [] };
  assert.equal(story.processCameraFrame(empty, nodes, edges), null);
  assert.equal(
    story.processCameraFrame(close, compiled.graph.nodes, compiled.graph.edges),
    null,
    "before the first layout there is nothing to frame",
  );
  // Another kind's nodes never count, even with a matching id.
  assert.equal(
    story.processCameraFrame(
      { nodeIds: ["a"], edgeIds: [], callouts: [] },
      [
        {
          id: "a",
          type: "seq/participant",
          data: { geometry: { rect: phase } },
        },
      ],
      [],
    ),
    null,
  );
});

// Refine 1, finding 5: a callout pin on a lane lights no band and frames only its pin.
test("a lane callout lights no band, dims no band and widens the frame only by its pin", async () => {
  const { result } = await laidOut(full);
  const { spec } = compileText(full);
  const ast = {
    story: {
      steps: [
        {
          title: "Pin a lane",
          targets: ["fit"],
          callouts: [{ at: "delivery", text: "Delivery joins here." }],
        },
      ],
    },
  };
  const step = story.resolveProcessStory(ast, spec).steps[0];
  assert.deepEqual(step.nodeIds, ["fit"], "the lane is not lit");
  assert.deepEqual(step.callouts, [
    { at: "delivery", text: "Delivery joins here." },
  ]);
  assert.equal(
    story.bandsLit(new Set(step.nodeIds), result.nodes),
    false,
    "so no other band dims",
  );
  const frame = story.processCameraFrame(step, result.nodes, result.edges);
  const geometry = (id) => result.nodes.find((n) => n.id === id).data.geometry;
  const fit = geometry("fit");
  const lane = geometry("delivery").rect;
  const pin = {
    x: lane.x + lane.width / 2 - CALLOUT_PIN_HALF_WIDTH,
    y: lane.y - CALLOUT_PIN_HEIGHT,
    width: 2 * CALLOUT_PIN_HALF_WIDTH,
    height: CALLOUT_PIN_HEIGHT,
  };
  const boxes = [fit.rect, fit.label?.box, pin].filter(Boolean);
  const want = {
    x: Math.min(...boxes.map((r) => r.x)),
    y: Math.min(...boxes.map((r) => r.y)),
  };
  want.width = Math.max(...boxes.map((r) => r.x + r.width)) - want.x;
  want.height = Math.max(...boxes.map((r) => r.y + r.height)) - want.y;
  assert.deepEqual(frame, want, "the step and the pin, not the whole lane");
  assert.ok(frame.height < lane.height / 2, "far shorter than the lane");
});

test("bands stay undimmed unless the step lights a band", () => {
  const nodes = [
    { id: "sales", type: "proc/lane" },
    { id: "qualify", type: "proc/phase" },
    { id: "fit", type: "proc/step" },
  ];
  assert.equal(story.isProcessBand(nodes[0]), true);
  assert.equal(story.isProcessBand(nodes[1]), true);
  assert.equal(story.isProcessBand(nodes[2]), false);
  assert.equal(story.isProcessBand({ id: "z", type: "zone" }), false);
  assert.equal(story.bandsLit(new Set(["fit"]), nodes), false);
  assert.equal(story.bandsLit(new Set(["fit", "qualify"]), nodes), true);
});

// Refine 1, finding 2: a chrome fit frames the whole process drawing (cells and beside labels),
// whether the caller fits `diagramBounds` (the canvas) or React Flow's node box (`fitView`).
test("the chrome fit frames every beside label of a lane-less process, for both kinds of caller", async () => {
  const { result } = await laidOut(nolanes);
  const nodes = result.nodes;
  const W = 900;
  const H = 600;
  // A pane with no panels: only the frame gap applies.
  const pane = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }),
    querySelectorAll: () => [],
    closest: () => null,
  };
  const limits = { minZoom: 0.05, maxZoom: 2 };
  // Every outside label and cell, in flow units.
  const ink = nodes
    .filter((n) => n.type === "proc/step")
    .flatMap((n) => [n.data.geometry.label?.box, n.data.geometry.cell])
    .filter(Boolean);
  const outside = (vp) =>
    ink.filter((r) => {
      const x0 = r.x * vp.zoom + vp.x;
      const y0 = r.y * vp.zoom + vp.y;
      return (
        x0 < -0.5 ||
        y0 < -0.5 ||
        x0 + r.width * vp.zoom > W + 0.5 ||
        y0 + r.height * vp.zoom > H + 0.5
      );
    });
  // React Flow's `fitView` frames the node box; the padding is translated to it.
  const nodeBox = fit.diagramBounds(nodes);
  const drawn = fit.drawnBounds(nodes);
  assert.ok(
    drawn.width > nodeBox.width || drawn.height > nodeBox.height,
    "the beside labels and cells reach past the node boxes",
  );
  const padding = fit.chromeFitPadding(pane, nodes, limits);
  const viaFitView = getViewportForBounds(
    nodeBox,
    W,
    H,
    limits.minZoom,
    limits.maxZoom,
    padding,
  );
  assert.deepEqual(outside(viaFitView), [], "fitView frame");
  // The helper the panes call gives the same viewport.
  const helper = fit.chromeFitViewport(pane, nodes, limits);
  assert.ok(Math.abs(helper.zoom - viaFitView.zoom) < 1e-9);
  assert.ok(Math.abs(helper.x - viaFitView.x) < 1e-6);
  assert.deepEqual(outside(helper), []);
  // The frame carries its own box: the node box, with the padding for it.
  assert.deepEqual(fit.chromeFit(pane, nodes, limits).bounds, nodeBox);
});

// Refine 2, finding 2: the live view's fits get the layout's edges, as the canvas's do, so a
// re-layout reserves its own routes and branch labels (HTML, not SVG paths), never the previous
// layout's painted paths.
test("the live view hands the layout's edges to every fit", async () => {
  const source = await readFile(`${root}/src/panes/live-view.tsx`, "utf8");
  assert.match(
    source,
    /fitFrame = useCallback\(\s*\(laid: Node\[\], limits: FitZoomLimits, laidEdges\?: Edge\[\]\) =>\s*pane\.current \? chromeFit\(pane\.current, laid, limits, laidEdges\)/,
  );
  assert.match(
    source,
    /chromeFitViewport\(\s*pane\.current,\s*current,[\s\S]*?getEdges\(\),\s*\)/,
  );
  // With its edges, the fit reserves a branch label that reaches past the drawn box.
  const { result } = await laidOut(nolanes);
  const pane = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 900, height: 600 }),
    querySelectorAll: () => [],
    closest: () => null,
  };
  const limits = { minZoom: 0.05, maxZoom: 2 };
  const edge = result.edges.find((e) => e.data.route.label);
  const far = {
    ...edge,
    data: {
      ...edge.data,
      route: {
        ...edge.data.route,
        label: {
          ...edge.data.route.label,
          box: { ...edge.data.route.label.box, x: 2000 },
        },
      },
    },
  };
  const edges = result.edges.map((e) => (e === edge ? far : e));
  const withEdges = fit.chromeFitViewport(pane, result.nodes, limits, edges);
  const without = fit.chromeFitViewport(pane, result.nodes, limits);
  assert.ok(withEdges.zoom < without.zoom, "the far label is reserved");
});

test("the legend lists the lanes drawn, in lane order, with header title and icon", () => {
  const { graph } = compileText(full);
  const legend = buildLegendForKind(
    "process",
    graph.nodes,
    graph.edges,
    "auto",
  );
  assert.deepEqual(legend.lanes, [
    { id: "sales", title: "Sales", icon: partIcon("generic", "business-user") },
    {
      id: "administrator",
      title: "Administrator",
      icon: partIcon("generic", "administrator"),
    },
    { id: "delivery", title: "Data engineer", icon: "lucide/users" },
  ]);
  assert.deepEqual(
    [
      legend.owners,
      legend.providers,
      legend.edgeKinds,
      legend.secure,
      legend.hasSteps,
    ],
    [[], [], [], [], false],
    "no architecture sections and no step-shape key",
  );
  // Order is the lane order, whatever order the nodes arrive in; hidden lanes are not listed.
  const shuffled = [...graph.nodes].reverse();
  assert.deepEqual(
    buildProcessLegend(shuffled, "auto").lanes.map((l) => l.id),
    ["sales", "administrator", "delivery"],
  );
  assert.deepEqual(
    buildProcessLegend(
      graph.nodes.map((n) => (n.id === "sales" ? { ...n, hidden: true } : n)),
      "auto",
    ).lanes.map((l) => l.id),
    ["administrator", "delivery"],
  );
  // `legend: none` is no legend; a list lists lanes only when it names owners.
  assert.equal(buildProcessLegend(graph.nodes, "none"), null);
  assert.deepEqual(buildProcessLegend(graph.nodes, ["edges"]).lanes, []);
  assert.equal(buildProcessLegend(graph.nodes, ["owners"]).lanes.length, 3);
  // A process without lanes lists none (and so draws no legend).
  const plain = compileText(nolanes).graph;
  assert.deepEqual(buildProcessLegend(plain.nodes, "auto").lanes, []);
  // A lane without an icon is listed with its title only.
  const noIcon = compileText(sales.replace(", icon: lucide/store", "")).graph;
  assert.deepEqual(buildProcessLegend(noIcon.nodes, "auto").lanes[0], {
    id: "sales",
    title: "Sales",
  });
});

test("Auto/Manual: switching to manual writes only layout: manual, never a position", () => {
  const compiled = compileText(sales);
  const placements = compiled.graph.nodes.map((n) => ({
    id: n.id,
    position: n.position,
  }));
  const next = manualEdit(placements, [], true)(sales, compiled);
  assert.ok(next, "the edit applies");
  assert.doesNotMatch(next, /position:/, "no position is written");
  assert.match(next, /^layout: manual$/m);
  const again = compileText(next);
  assert.deepEqual(again.issues, []);
  // Drawn the same: the scene does not change with the mode (drag within a lane is P4c).
  assert.deepEqual(
    again.spec.nodes.map((n) => [n.id, n.data]),
    compiled.spec.nodes.map((n) => [n.id, n.data]),
  );
  for (const node of again.graph.nodes)
    assert.notEqual(node.draggable, true, `${node.id} cannot be dragged yet`);
});

// Refine 1, finding 3: Manual → Auto confirms "Every position is removed" only when there is one.
test("Manual → Auto asks first only when the file has positions to remove", async () => {
  const { autoEdit, positionsToRemove } = await load(
    "src/layout/layout-edits.ts",
  );
  const manualProcess = sales.replace(
    /^(description: .*\n)/m,
    "$1layout: manual\n",
  );
  const compiled = compileText(manualProcess);
  assert.equal(compiled.ast.layout, "manual");
  assert.equal(positionsToRemove(compiled), false, "a process has none");
  assert.equal(
    autoEdit(manualProcess, compiled),
    sales,
    "back to auto removes only the layout line",
  );
  const placed =
    'diagram: "1"\nlayout: manual\nnodes:\n  - { id: a, position: { x: 10, y: 20 } }\n';
  assert.equal(positionsToRemove(compileText(placed)), true);
  assert.equal(
    positionsToRemove(
      compileText('diagram: "1"\nlayout: manual\nnodes: [{ id: a }]\n'),
    ),
    false,
    "an architecture file without positions has nothing to remove",
  );
  // The control decides through it: no dialog when nothing would be removed.
  const controls = await readFile(
    `${root}/src/layout/layout-controls.tsx`,
    "utf8",
  );
  assert.match(controls, /positionsToRemove\(/);
});

// Refine 2, findings 8 and 9: one scan of the written positions serves both the question and the
// edit (P4c adds step positions in one place), and each doc comment sits on its own function.
test("autoEdit and positionsToRemove share one writtenPositions scan; docs sit on their functions", async () => {
  const edits = await load("src/layout/layout-edits.ts");
  const placed = compileText(
    'diagram: "1"\nlayout: manual\nzones:\n  - id: z\n    position: { x: 0, y: 0 }\n    children:\n      - { id: a }\nnodes:\n  - { id: b, position: { x: 10, y: 20 } }\n  - { id: c }\n',
  );
  assert.deepEqual(
    edits.writtenPositions(placed.ast).map((entry) => entry.path),
    ["zones[0]", "nodes[0]"],
  );
  assert.deepEqual(edits.writtenPositions(compileText(sales).ast), []);
  const source = await readFile(`${root}/src/layout/layout-edits.ts`, "utf8");
  const body = (name) =>
    new RegExp(`export (?:const|function) ${name}[\\s\\S]*?\\n};?\\n`).exec(
      source,
    )?.[0] ?? "";
  for (const name of ["autoEdit", "positionsToRemove"]) {
    assert.match(body(name), /writtenPositions\(/, `${name} uses the scan`);
    assert.doesNotMatch(
      body(name),
      /\.\.\.ast\.zones/,
      `${name} has no scan of its own`,
    );
  }
  // The doc right above autoEdit is autoEdit's, and no doc block is left without its function.
  assert.match(
    source,
    /\/\*\* `layout: manual` → auto:[^\n]*\*\/\nexport const autoEdit/,
  );
  assert.doesNotMatch(source, /\*\/\n\/\*\*/, "two doc blocks in a row");
});

/** A subprocess with no authored id: its id is derived from its `ws/` ref (dialect v2 §9.5). */
const WS_SUBPROCESS = [
  'diagram: "2"',
  "kind: process",
  "title: Contract",
  "lanes:",
  "  - { id: legal, ref: catalog/generic/administrator, title: Legal }",
  "steps:",
  "  - { id: start, type: start, title: Start, lane: legal }",
  "  - type: subprocess",
  "    title: Contract review",
  "    ref: ws/starters/process/approval",
  "    lane: legal",
  "  - { type: annotation, title: Two days, at: approval }",
  "  - { id: done, type: end, title: Done, lane: legal }",
  "next:",
  "  - start -> approval",
  "  - approval -> done: { label: Approved, step: 1 }",
  "notes:",
  "  - { at: approval, text: PRIVATE_NOTE }",
  "story:",
  "  steps:",
  "    - title: Review",
  "      targets: [approval, start->approval]",
  "",
].join("\n");

test("publishing keeps the process vocabulary; a subprocess's ws/ ref is kept beside its derived id", () => {
  // DG-94 P4d refine: with `expand: true` too; a published file without the canvas's judge
  // drops the expand. DG-115 (owner 2026-10-27, was: the ref was dropped too): the ref stays as
  // a drill-in, and the publisher embeds its document.
  const text = WS_SUBPROCESS.replace(
    "    ref: ws/starters/process/approval\n",
    "    ref: ws/starters/process/approval\n    expand: true\n",
  );
  assert.match(text, /expand: true/);
  const before = compileText(text);
  assert.deepEqual(before.issues, [], "the editor compiles it cleanly");
  assert.ok(before.graph.nodes.some((n) => n.id === "approval"));
  const published = sanitizePublishedText(text);
  assert.match(published, /^kind: process$/m);
  assert.match(published, /^lanes:/m);
  assert.match(published, /^phases:|^steps:/m);
  assert.match(published, /^next:/m);
  assert.match(published, /^story:/m);
  assert.match(
    published,
    /ref: ws\/starters\/process\/approval/,
    "the ws/ ref is kept",
  );
  assert.doesNotMatch(
    published,
    /expand:/,
    "expand is dropped without a judge",
  );
  assert.match(published, /id: approval/, "the derived id is written");
  assert.match(
    published,
    /catalog\/generic\/administrator/,
    "a catalog ref stays",
  );
  assert.doesNotMatch(published, /PRIVATE_NOTE/, "notes stay private");
  // Published text sanitizes to itself.
  assert.equal(sanitizePublishedText(published), published);
  const after = compileText(published);
  assert.deepEqual(after.issues, [], "no unknown-endpoint once published");
  assert.deepEqual(
    after.graph.nodes.map((n) => [n.id, n.type, n.ariaLabel]),
    before.graph.nodes.map((n) => [n.id, n.type, n.ariaLabel]),
  );
  assert.deepEqual(
    after.graph.edges.map((e) => [e.id, e.source, e.target, e.data.label]),
    before.graph.edges.map((e) => [e.id, e.source, e.target, e.data.label]),
  );
  assert.deepEqual(after.view.story.steps, before.view.story.steps);
  // Unknown keys never reach a published file.
  const leaky = sanitizePublishedText(
    full
      .replace("title: Good fit?,", "title: Good fit?, secret: S1,")
      .replace(
        "  - { id: qualify, title: Qualify }",
        "  - { id: qualify, title: Qualify, secret: S2 }",
      )
      .replace(
        "    condition: budget below 10k",
        "    condition: budget below 10k\n    secret: S3",
      ),
  );
  assert.doesNotMatch(leaky, /S1|S2|S3/);
  assert.deepEqual(compileText(leaky).issues, []);
});

// Refine 1, finding 12: one helper sanitizes a message, a marketecture arrow and a next edge.
// The sequence and marketecture output is byte-identical to before the extraction: these are
// the SHA-256 prefixes of sanitizePublishedText on the frozen dialect fixtures, captured on the
// code before it (an error is digested as "ERROR <message>"). The two fixtures whose tiles name an
// organization pack's capability catalog moved to that pack with their digests (its check
// pack/<id>/checks/<this file name> runs them).
const PUBLISHED_BEFORE = {
  "invalid-direction-on-sequence.yaml": "44e1323875dce632",
  "invalid-marketecture-arch-keys.yaml": "29be4c79da0661d8",
  "invalid-marketecture-arrows.yaml": "58f821a91054e76a",
  "invalid-marketecture-duplicate-id.yaml": "57d3b7b3e7a759b5",
  "invalid-marketecture-region-keys.yaml": "5f917cfcaef3efad",
  "invalid-marketecture-tiles.yaml": "0b820aa67bc39d7f",
  "invalid-sequence-arch-keys.yaml": "8f149bd1a18641a7",
  "invalid-sequence-else-on-par.yaml": "573562876b144cac",
  "invalid-sequence-fragment-range.yaml": "e0afabeea94af94b",
  "invalid-sequence-unknown-participant.yaml": "dc9ce675d2054cac",
  "valid-marketecture-min.yaml": "74151c032e7e8d99",
  "valid-sequence-full.yaml": "8e44ba650e9f488b",
  "valid-sequence-min.yaml": "a863320f1c8f6be8",
};
test("one edge-entry helper publishes messages, arrows and next edges; sequence and marketecture byte-identical", async () => {
  const { createHash } = await import("node:crypto");
  for (const [name, want] of Object.entries(PUBLISHED_BEFORE)) {
    let result;
    try {
      result = sanitizePublishedText(await fixture(name));
    } catch (error) {
      result = `ERROR ${error.message}`;
    }
    assert.equal(
      createHash("sha256").update(result).digest("hex").slice(0, 16),
      want,
      name,
    );
  }
  for (const [kind, head, noun] of [
    ["sequence", "messages", "message"],
    ["marketecture", "arrows", "arrow"],
    ["process", "next", "next edge"],
  ])
    assert.throws(
      () =>
        sanitizePublishedText(
          `diagram: "2"\nkind: ${kind}\n${head}:\n  - { a -> b: x, c -> d: y }\n`,
        ),
      new RegExp(`^Error: A shorthand ${noun} must have one expression\\.$`),
    );
  // One helper for the three v2 edge kinds (the architecture flow keeps its own code path:
  // architecture publishing is left exactly as it was).
  const source = await readFile(`${root}/src/viewer/manifest.ts`, "utf8");
  assert.doesNotMatch(
    source,
    /A shorthand (message|arrow|next edge) must have one expression/,
    "no per-kind copy",
  );
  assert.equal(
    source.match(/A shorthand \$\{noun\} must have one expression/g)?.length,
    1,
    "one helper",
  );
});

test("a published process snapshot embeds its lane and step catalog entries and its ws/ document", async () => {
  // DG-115 (owner 2026-10-27, was: no ws/ document was read): the subprocess's drill-in target
  // is embedded.
  const catalog = [...bundledCatalog().values()];
  const loaded = [];
  const snapshot = await createViewerSnapshot({
    text: WS_SUBPROCESS,
    theme: "light",
    catalog,
    iconNames: new Set(),
    loadDocument: async (path) => {
      loaded.push(path);
      return readFile(`${root}workspace/${path}`, "utf8");
    },
    loadIcon: async () => ({
      label: "x",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });
  assert.deepEqual(loaded, ["starters/process/approval.yaml"]);
  assert.deepEqual(Object.keys(snapshot.documents), [
    "published.yaml",
    "embedded/component-1.yaml",
  ]);
  assert.match(snapshot.documents["published.yaml"], /id: approval/);
  assert.match(
    snapshot.documents["published.yaml"],
    /ref: ws\/embedded\/component-1\.yaml/,
  );
  assert.ok(
    snapshot.catalog.some(
      (e) =>
        e.legacyName === "generic/administrator" || e.slug === "administrator",
    ),
    "the lane's persona is embedded",
  );
});
