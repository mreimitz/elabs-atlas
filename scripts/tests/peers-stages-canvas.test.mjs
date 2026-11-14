// DG-120 D — `peers: compare` stage columns with the node boxes the canvas lays out
// (src/layout/semantic-layout.ts `stageColumns`, `heldStages`; the stage pass in
// src/layout/layout-from-spec.ts `layoutVisible`).
//
// The canvas (src/layout/use-diagram-layout.ts) hands `layoutDiagram` React Flow's nodes: a leaf
// there carries its size only in `measured`, never in `width`/`height` (the app sets those on
// zones alone). The stage functions read only `width`/`height`, so every leaf counted as
// zero-size: no rank had overlapping members (`kb-agent` and `help-agent` became two ranks), the
// pads were the leaves' whole extent off, `heldStages` failed, and the canvas kept plain `equal`
// (`stages.unmet`) where node tests, whose estimated nodes set `width`, recorded `stages.shared`.
// tests/peers-compare.mjs showed it in the browser: the last stages 669 px apart (LR) and 402 px
// (TB). These tests replay the canvas input: leaves with `measured` only, and the canvas's handle
// anchors (an empty map per diagram without composite rows).
// Fixture: pack/<id>/checks/fixtures/layout-quality/answers-peers.yaml with `peers: compare` on
// `formulation`, as written (LR) and turned top to bottom as tests/peers-compare.mjs turns it.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { stageColumns, heldStages } = await load("layout/semantic-layout.ts");
test("stageColumns and heldStages read a leaf's measured size when it has no width", () => {
  const leaf = (id, parentId, x, width) => ({
    id,
    parentId,
    position: { x, y: 0 },
    measured: { width, height: 40 },
    data: {},
  });
  const zone = (id, parentId, x, width, data = {}) => ({
    id,
    parentId,
    position: { x, y: 0 },
    width,
    height: 100,
    data,
  });
  const laid = [
    zone("p", undefined, 0, 600, { direction: "LR", peers: "compare" }),
    zone("a", "p", 0, 400),
    leaf("a1", "a", 10, 100),
    leaf("a2", "a", 150, 80),
    leaf("a3", "a", 280, 100),
    zone("b", "p", 0, 400),
    leaf("b1", "b", 10, 60),
    // Two members of one rank: they overlap along the flow only by their measured widths.
    leaf("b2", "b", 330, 100),
    leaf("b3", "b", 340, 80),
  ];
  const plan = stageColumns(laid, ["a", "b"], "width", "LR");
  assert.deepEqual(
    plan.siblings.map((s) => s.ranks.map((r) => r.ids)),
    [
      [["a1"], ["a2"], ["a3"]],
      [["b1"], ["b2", "b3"]],
    ],
  );
  assert.deepEqual(plan.width, [100, 80, 100]);
  assert.deepEqual(plan.pads.get("b1"), { axis: "width", lead: 20, trail: 20 });
  // b3 (80 wide) is centred in column 2 (100 wide): 10 on each side.
  assert.deepEqual(plan.pads.get("b3"), { axis: "width", lead: 10, trail: 10 });
  // Before any pad the columns do not line up; the centres come from the measured widths.
  const { held, centres: at } = heldStages(laid, plan);
  assert.equal(held, false);
  assert.deepEqual(at[0], { a: 60, b: 40 });
});
