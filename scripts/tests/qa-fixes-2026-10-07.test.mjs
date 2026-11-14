/** QA fixes of 2026-10-07: canvas arrow navigation, lens-greyed controls, live toolbar fold. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { root })).module;

const box = (id, x, y) => ({ id, x, y, width: 100, height: 50 });

test("an arrow picks the nearest node in its direction, preferring one straight ahead", async () => {
  const { nearestInDirection, isArrowKey } = await load(
    "src/interaction/node-nav.ts",
  );
  const here = box("here", 0, 0);
  const all = [
    here,
    box("right", 200, 0),
    box("farRight", 500, 0),
    box("rightLow", 150, 300),
    box("below", 0, 200),
    box("left", -200, 10),
  ];
  assert.equal(nearestInDirection(here, all, "ArrowRight"), "right");
  assert.equal(nearestInDirection(here, all, "ArrowDown"), "below");
  assert.equal(nearestInDirection(here, all, "ArrowLeft"), "left");
  assert.equal(nearestInDirection(here, all, "ArrowUp"), null);
  assert.equal(nearestInDirection(here, [here], "ArrowRight"), null);
  assert.equal(isArrowKey("ArrowUp"), true);
  assert.equal(isArrowKey("Enter"), false);
});

test("the visual lens gives an enabled control a reason, and leaves a disabled one's own", async () => {
  const { lensGate } = await load("src/chrome/kind-chrome.ts");
  assert.deepEqual(lensGate({ enabled: true }, true, "why"), {
    enabled: false,
    reason: "why",
  });
  assert.deepEqual(lensGate({ enabled: true }, false, "why"), {
    enabled: true,
  });
  assert.deepEqual(lensGate({ enabled: false, reason: "own" }, true, "why"), {
    enabled: false,
    reason: "own",
  });
});

test("the toolbar re-measures on window and breadcrumb resizes, not only the header's", () => {
  const source = readFileSync(`${root}src/shell/top-bar.tsx`, "utf8");
  assert.match(source, /addEventListener\("resize", measure\)/);
  assert.match(source, /observer\.observe\(nav\)/);
});

// Live-browser regressions (SAP integration patterns diagram, 2026-10-07).

test("an arrow prefers nodes over zones, and never selects the zone around the origin", async () => {
  const { nearestInDirection } = await load("src/interaction/node-nav.ts");
  // The zone's centre lies below the gateway's centre, so a plain score picked it.
  const zone = {
    id: "zone",
    x: -50,
    y: -100,
    width: 400,
    height: 700,
    container: true,
  };
  const gateway = box("gateway", 100, 100);
  const below = box("below", 100, 400);
  assert.equal(
    nearestInDirection(gateway, [zone, gateway, below], "ArrowDown"),
    "below",
  );
  // With nothing else ahead, the enclosing zone is still not a target.
  assert.equal(
    nearestInDirection(below, [zone, gateway, below], "ArrowDown"),
    null,
  );
  // A zone that does not enclose the origin is a target when no node lies that way.
  const other = {
    id: "other",
    x: 0,
    y: 700,
    width: 300,
    height: 200,
    container: true,
  };
  assert.equal(
    nearestInDirection(below, [zone, below, other], "ArrowDown"),
    "other",
  );
});

test("captions that are drawn on the same spot fold into one chip, whatever the layout estimated", async () => {
  const { createLabelRegistry } = await load(
    "src/edges/rendered-label-groups.ts",
  );
  const queue = [];
  const registry = createLabelRegistry((run) => queue.push(run));
  let notified = 0;
  registry.subscribe(() => notified++);
  // Four captions the renderer placed on one point (the smooth-step fallback) plus a lone one.
  for (const [id, label] of [
    ["a", "ALV reports"],
    ["b", "BW artifacts"],
    ["c", "Tables / CDS"],
    ["d", "ODP artifacts"],
  ])
    registry.publish({ id, x: 607, y: 307, width: 70, height: 40, label });
  registry.publish({
    id: "far",
    x: 900,
    y: 700,
    width: 70,
    height: 40,
    label: "Far",
  });
  assert.equal(
    registry.groupOf("a"),
    undefined,
    "nothing groups before the pass runs",
  );
  queue.splice(0).forEach((run) => run());
  const group = registry.groupOf("c");
  assert.deepEqual(group.memberIds, ["a", "b", "c", "d"]);
  assert.equal(group.ownerId, "a");
  assert.deepEqual(group.labels, [
    "ALV reports",
    "BW artifacts",
    "Tables / CDS",
    "ODP artifacts",
  ]);
  assert.equal(registry.groupOf("far"), undefined);
  assert.equal(notified, 1);
  // A caption that moves away leaves the group; the rest stay grouped.
  registry.publish({
    id: "d",
    x: 607,
    y: 500,
    width: 70,
    height: 40,
    label: "ODP artifacts",
  });
  queue.splice(0).forEach((run) => run());
  assert.deepEqual(registry.groupOf("a").memberIds, ["a", "b", "c"]);
  assert.equal(registry.groupOf("d"), undefined);
  // An unchanged republish does nothing.
  const before = registry.groupOf("a");
  registry.publish({
    id: "a",
    x: 607.2,
    y: 307,
    width: 70,
    height: 40,
    label: "ALV reports",
  });
  assert.equal(queue.length, 0);
  assert.equal(registry.groupOf("a"), before);
  // A removed caption leaves its group.
  registry.retract("c");
  queue.splice(0).forEach((run) => run());
  assert.deepEqual(registry.groupOf("a").memberIds, ["a", "b"]);
});

test("a flow into a folded zone keeps the handle of its other end", async () => {
  const { foldZone } = await load("src/layout/zone-folds.ts");
  const node = (id, extra = {}) => ({
    id,
    type: "arch/service",
    position: { x: 0, y: 0 },
    width: 100,
    height: 50,
    data: {},
    ...extra,
  });
  const graph = {
    nodes: [
      node("zone", { type: "arch/zone", width: 300, height: 300, data: {} }),
      node("inner", { parentId: "zone", extent: "parent" }),
      node("outer"),
    ],
    edges: [
      {
        id: "outer->inner",
        source: "outer",
        target: "inner",
        sourceHandle: "right",
        targetHandle: "left",
        data: {},
      },
    ],
  };
  const folded = foldZone(graph, "zone");
  const proxy = folded.edges.find((e) => e.id.startsWith("flow-group-proxy__"));
  assert.ok(proxy, "a proxy is drawn for the folded zone");
  assert.equal(proxy.target, "zone");
  assert.equal(proxy.targetHandle, undefined, "the chip has no handle");
  assert.equal(
    proxy.sourceHandle,
    "right",
    "without it React Flow takes the first handle, the entry side",
  );
});

test("publishing a diagram with notes sanitizes to a fixed point (validateSnapshot re-sanitizes)", async () => {
  const { sanitizePublishedText } = await load("src/viewer/manifest.ts");
  const text = [
    "diagram: 1",
    "title: T",
    "nodes:",
    "  - id: a",
    "    title: A",
    "notes:",
    "  - at: a",
    "    text: A private note that is long enough to wrap across several lines of the card.",
    "",
  ].join("\n");
  const once = sanitizePublishedText(text, new Map(), () => false, {
    noteLines: [7],
  });
  assert.ok(!once.includes("private note"));
  assert.equal(
    sanitizePublishedText(once, new Map(), () => true),
    once,
  );
});
