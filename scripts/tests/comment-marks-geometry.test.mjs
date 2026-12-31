// DG-207-b: where a comment's mark goes. Element anchors follow their element in either lens
// (the visual lens through its lanes and boxes), rect anchors are fractions of the drawing's
// extent, story anchors draw only while their step plays, and the screen projection follows
// pan and zoom. Chips sit in the gutters, never overlap, and collapse within 24 px.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.localStorage = {
  getItem: () => null,
  setItem() {},
  removeItem() {},
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const geo = await load("src/comments/marks/use-anchor-geometry.ts");
const layout = await load("src/comments/marks/chip-layout.ts");
const mark = await load("src/comments/marks/comment-mark.tsx");

const thread = (id, number, anchor, extra = {}) => ({
  id,
  number,
  anchor,
  authorId: `u-${id}`,
  authorName: `Author ${number}`,
  firstLine: `Comment ${number}`,
  status: "open",
  createdAt: "2026-10-25T10:00:00Z",
  ...extra,
});
const context = (elements, extra = {}) => ({
  element: (id) => elements[id],
  sheet: { x: 0, y: 0, width: 1000, height: 500 },
  storyIndex: null,
  storySteps: [],
  ...extra,
});
const close = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const centre = (box) => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
});

test("rect anchors are fractions of the drawing's extent and survive the round trip", () => {
  const sheet = { x: -200, y: 40, width: 800, height: 400 };
  const area = { x: 0, y: 140, width: 200, height: 100 };
  const fractions = geo.sheetRectToFractions(area, sheet);
  assert.deepEqual(fractions, {
    kind: "rect",
    x: 0.25,
    y: 0.25,
    w: 0.25,
    h: 0.25,
  });
  assert.deepEqual(geo.fractionsToSheetRect(fractions, sheet), area);
  const clipped = geo.sheetRectToFractions(
    { x: 500, y: 0, width: 400, height: 800 },
    sheet,
  );
  assert.ok(clipped.x + clipped.w <= 1 && clipped.y + clipped.h <= 1);
  assert.deepEqual(
    geo.resolveAnchor({ kind: "rect", ...fractions }, context({}, { sheet })),
    { kind: "frame", box: area },
  );
  assert.equal(
    geo.resolveAnchor(
      { kind: "rect", ...fractions },
      context({}, { sheet: null }),
    ),
    null,
  );
});

test("the projection follows pan and zoom, and back", () => {
  const box = { x: 100, y: 50, width: 160, height: 60 };
  const screen = geo.sheetToScreen(box, [30, -20, 2]);
  assert.deepEqual(screen, { x: 230, y: 80, width: 320, height: 120 });
  assert.deepEqual(geo.screenToSheet({ x: 230, y: 80 }, [30, -20, 2]), {
    x: 100,
    y: 50,
  });
});

test("nodes take an arrow, zones a frame, flow labels a circle, bare flows an arrow", () => {
  const box = { x: 0, y: 0, width: 10, height: 10 };
  const ctx = context({
    api: { shape: "node", box },
    edge: { shape: "zone", box },
    "api->db": { shape: "flow-label", box },
    bare: { shape: "flow", box: { x: 5, y: 5, width: 0, height: 0 } },
  });
  const kind = (elementId) =>
    geo.resolveAnchor({ kind: "element", elementId }, ctx)?.kind;
  assert.equal(kind("api"), "arrow");
  assert.equal(kind("edge"), "frame");
  assert.equal(kind("api->db"), "circle");
  assert.equal(kind("bare"), "arrow");
  assert.equal(
    kind("missing"),
    undefined,
    "an element this canvas does not draw has no mark",
  );
});

test("a story thread draws only while its step plays", () => {
  const steps = [
    { nodeIds: ["api"], edgeIds: [] },
    { nodeIds: ["api", "db"], edgeIds: [] },
  ];
  const elements = {
    api: { shape: "node", box: { x: 0, y: 0, width: 100, height: 50 } },
    db: { shape: "node", box: { x: 300, y: 0, width: 100, height: 50 } },
  };
  const at = (storyIndex, stepIndex) =>
    geo.resolveAnchor(
      { kind: "story", stepIndex },
      context(elements, { storyIndex, storySteps: steps }),
    );
  assert.equal(at(null, 0), null);
  assert.equal(at(1, 0), null);
  assert.deepEqual(at(0, 0), { kind: "arrow", box: elements.api.box });
  assert.deepEqual(at(1, 1), {
    kind: "frame",
    box: { x: 0, y: 0, width: 400, height: 50 },
  });
});

test("the visual lens finds a zone's lane, a node's box and a flow's aggregate", () => {
  const lens = {
    lanes: [{ id: "edge-lane", of: ["edge"] }],
    boxes: [
      { id: "box:api", members: [{ id: "api" }, { id: "worker" }] },
      { id: "box:db", members: [{ id: "db" }], boundaryOf: "data" },
      { id: "box:cache", members: [{ id: "cache" }] },
    ],
    flows: [{ id: "vflow:1", sourceFlowIds: ["api-db"] }],
    relationships: [{ id: "api-worker", from: "api", to: "worker" }],
  };
  const parents = new Map([
    ["core", undefined],
    ["inner", "core"],
    ["cache", "inner"],
    ["api", undefined],
  ]);
  const resolve = geo.visualElementResolver(
    lens,
    parents,
    new Set(["core", "inner", "edge", "data"]),
  );
  assert.deepEqual(resolve("edge"), {
    nodeIds: ["lane:edge-lane"],
    edgeIds: [],
    zone: true,
  });
  assert.deepEqual(resolve("data"), {
    nodeIds: ["box:db"],
    edgeIds: [],
    zone: true,
  });
  assert.deepEqual(resolve("core"), {
    nodeIds: ["box:cache"],
    edgeIds: [],
    zone: true,
  });
  assert.deepEqual(resolve("worker"), { nodeIds: ["box:api"], edgeIds: [] });
  assert.deepEqual(resolve("api-db"), { nodeIds: [], edgeIds: ["vflow:1"] });
  assert.deepEqual(resolve("api-worker"), {
    nodeIds: ["box:api"],
    edgeIds: [],
  });
  assert.equal(resolve("nowhere"), undefined);
});

/** Where a thread's arrow ends on screen, from its laid-out chip. */
const arrowEnd = (
  threads,
  ctx,
  transform,
  canvas = { width: 1400, height: 900 },
) => {
  const targets = geo.screenTargets(threads, ctx, transform);
  const sheet = geo.sheetToScreen(ctx.sheet, transform);
  const [placement] = layout.layoutChips(targets, sheet, canvas);
  const start = layout.connectorStart(placement);
  return {
    target: targets[0],
    start,
    end: layout.connectorEnd(start, targets[0]),
  };
};

/** The gap between a point and a box's outline, for a point outside it. */
const gap = (point, box) =>
  Math.hypot(
    Math.max(box.x - point.x, 0, point.x - (box.x + box.width)),
    Math.max(box.y - point.y, 0, point.y - (box.y + box.height)),
  );

test("a node's arrow stops 4 px short of the node through pan, zoom and either layout direction", () => {
  const threads = [thread("t1", 1, { kind: "element", elementId: "api" })];
  const lr = {
    api: { shape: "node", box: { x: 600, y: 100, width: 160, height: 60 } },
  };
  const tb = {
    api: { shape: "node", box: { x: 200, y: 380, width: 160, height: 60 } },
  };
  for (const elements of [lr, tb])
    for (const transform of [
      [0, 0, 1],
      [140, 80, 0.5],
      [-300, 40, 1.75],
    ]) {
      const { target, end } = arrowEnd(threads, context(elements), transform);
      const expected = geo.sheetToScreen(elements.api.box, transform);
      assert.deepEqual(target.box, expected);
      assert.equal(target.kind, "arrow");
      assert.ok(
        close(gap(end, expected), layout.ARROW_SHORT, 1e-6),
        `gap ${gap(end, expected)}`,
      );
    }
});

test("a zone's frame hugs it with 6 px slack, whichever lens draws the zone", () => {
  const zone = { x: 100, y: 100, width: 400, height: 200 };
  const threads = [thread("z", 1, { kind: "element", elementId: "edge" })];
  const target = geo.screenTargets(
    threads,
    context({ edge: { shape: "zone", box: zone } }),
    [0, 0, 1],
  )[0];
  assert.equal(target.kind, "frame");
  assert.deepEqual(layout.frameBox(target.box), {
    x: 94,
    y: 94,
    width: 412,
    height: 212,
  });
  // The visual lens: the zone is a lane; the resolver marks it as a zone, so it frames too.
  assert.equal(geo.markKindOf("zone"), "frame");
});

test("marks are identical after a reload: same inputs, same strokes", () => {
  const box = { x: 100, y: 200, width: 160, height: 60 };
  const draw = () =>
    ["arrow", "frame", "circle"].map((kind) =>
      mark.markPaths(
        {
          thread: thread("t9", 9, { kind: "element", elementId: "x" }),
          kind,
          box,
        },
        { x: 40, y: 20 },
      ),
    );
  assert.deepEqual(draw(), draw());
});

test("three threads 10 px apart become one cluster of three; their marks stay", () => {
  const box = (x) => ({ x, y: 300, width: 0, height: 0 });
  const targets = [3, 1, 2].map((n) => ({
    thread: thread(`c${n}`, n, { kind: "element", elementId: `e${n}` }),
    kind: "arrow",
    box: box(400 + n * 10),
  }));
  const placements = layout.layoutChips(
    targets,
    { x: 0, y: 100, width: 1000, height: 400 },
    { width: 1200, height: 800 },
  );
  assert.equal(placements.length, 1);
  assert.equal(placements[0].cluster, true);
  assert.deepEqual(
    placements[0].targets.map((target) => target.thread.number),
    [1, 2, 3],
  );
  assert.equal(placements[0].width, layout.clusterWidth(3));
  // targets[1] is thread 1 at x 410; thread 2 moved to exactly 24 px from it.
  const apart = layout.clusterTargets([
    targets[1],
    { ...targets[2], box: box(434) },
  ]);
  assert.equal(apart.length, 2, "24 px or more apart stays two chips");
});

test("chips take the nearer gutter, keep inside the canvas and never overlap", () => {
  const sheet = { x: 100, y: 200, width: 900, height: 400 };
  const targets = Array.from({ length: 9 }, (_, i) => ({
    thread: thread(`g${i}`, i + 1, { kind: "element", elementId: `e${i}` }),
    kind: "arrow",
    box: { x: 120 + i * 100, y: i % 2 ? 250 : 550, width: 60, height: 30 },
  }));
  const canvas = { width: 1100, height: 1000 };
  const placements = layout.layoutChips(targets, sheet, canvas);
  assert.equal(placements.length, 9);
  for (const placement of placements) {
    const index = Number(placement.targets[0].thread.id.slice(1));
    assert.equal(placement.gutter, index % 2 ? "top" : "bottom");
    if (placement.gutter === "top")
      assert.ok(placement.y + placement.height <= sheet.y);
    else assert.ok(placement.y >= sheet.y + sheet.height);
    assert.ok(placement.x >= layout.EDGE_MARGIN);
    assert.ok(
      placement.x + placement.width <= canvas.width - layout.EDGE_MARGIN,
    );
  }
  for (const a of placements)
    for (const b of placements)
      if (a !== b)
        assert.ok(
          a.x + a.width <= b.x ||
            b.x + b.width <= a.x ||
            a.y + a.height <= b.y ||
            b.y + b.height <= a.y,
          `${a.targets[0].thread.id} overlaps ${b.targets[0].thread.id}`,
        );
  assert.deepEqual(
    layout.layoutChips(targets, sheet, canvas),
    placements,
    "deterministic",
  );
});

test("a circle's leader ends on the circle; a frame's on the frame", () => {
  const box = { x: 100, y: 100, width: 40, height: 20 };
  const from = { x: 120, y: 0 };
  const circle = layout.connectorEnd(from, {
    kind: "circle",
    box,
    thread: null,
  });
  const { rx, ry } = layout.circleRadii(box);
  const c = centre(box);
  assert.ok(
    close(((circle.x - c.x) / rx) ** 2 + ((circle.y - c.y) / ry) ** 2, 1),
  );
  const frame = layout.connectorEnd(from, { kind: "frame", box, thread: null });
  assert.ok(close(frame.y, box.y - layout.FRAME_SLACK));
});

test("a cluster's stack leaves each face's initials clear of the next face and its ring", () => {
  // The stack's own rule places the faces (DG-664): a ringed face stands this share of its size
  // after the one before it. Its ring reaches 15% of the face back (RING_SCALE 1.3), and its halo,
  // painted over the face before it, reaches as far as its own rule says.
  const css = readFileSync(
    new URL("../../src/index.css", import.meta.url),
    "utf8",
  );
  const rule =
    /\[data-slot="face-stack-item"\] \+ \[data-slot="face-stack-item"\]\[data-ringed\] \{\s*margin-inline-start: calc\(var\(--face-size\) \* ([\d.]+)\);/.exec(
      css,
    );
  assert.ok(rule, "the stack's rule for a ringed face");
  const halo =
    /\[data-slot="face-stack-item"\]\[data-ringed\] \{\s*box-shadow: 0 0 0 calc\(var\(--face-size\) \* ([\d.]+)\)/.exec(
      css,
    );
  assert.ok(halo, "the halo of a ringed face");
  const face = 24;
  assert.ok(close(layout.CLUSTER_STEP, face * (1 + Number(rule[1]))));
  const uncovered =
    layout.CLUSTER_STEP - face * Math.max(0.15, Number(halo[1]));
  assert.ok(uncovered >= 18, `only ${uncovered} px of each face shows`);
  assert.ok(
    close(
      layout.clusterWidth(3),
      layout.CLUSTER_SIZE + 2 * layout.CLUSTER_STEP,
    ),
  );
  assert.ok(
    close(layout.clusterWidth(9), layout.clusterWidth(3)),
    "three faces",
  );
  assert.equal(layout.clusterWidth(1), layout.CLUSTER_SIZE);
});
