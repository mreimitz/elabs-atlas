/**
 * DG-182: solid isometric illustrations. Covers the solid engine (`src/illustration/kit/solid.mjs`:
 * face tones by orientation, outlines only where the shape turns, back-to-front order, face
 * frames and details), the solid primitives' refusals (panel, pipe), the decorative floor grid
 * (role `decor`, the only layer with opacity), the `stage` scene structure and its draw order,
 * the audit's opacity rule, and the managed upload check on a staged scene.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { validateImageUpload } from "../../server/managed/asset-validation.mjs";
import { iso } from "../../src/illustration/kit/camera.mjs";
import {
  block,
  cylinder,
  floorGrid,
  GRID_BANDS,
  panel,
  pipe,
  stage,
} from "../../src/illustration/kit/primitives.mjs";
import { render } from "../../src/illustration/kit/scene.mjs";
import {
  boxSolid,
  cylinderSolid,
  decal,
  drawSolids,
  facesViewer,
  faceFrame,
  orderSolids,
  orientation,
} from "../../src/illustration/kit/solid.mjs";
import { audit } from "../../.claude/skills/atlas-illustration/kit/audit.mjs";

const cam = iso();
const accepted = (svg) =>
  validateImageUpload({
    bytes: new TextEncoder().encode(svg),
    declaredType: "image/svg+xml",
  });

/** The segments of a path `d` made only of `M x y L x y` pairs. */
const segments = (d) =>
  [...d.matchAll(/M(-?[\d.]+) (-?[\d.]+)L(-?[\d.]+) (-?[\d.]+)/g)].map((m) =>
    m.slice(1).map(Number),
  );
const upright = (d) =>
  segments(d).filter(([x0, , x1]) => Math.abs(x0 - x1) < 0.01).length;

test("faces take their tone from their orientation and only seen faces draw", () => {
  assert.equal(orientation([0, 0, 1]), "top");
  assert.equal(orientation([0, 0, -1]), "bottom");
  assert.equal(orientation([0, 1, 0]), "left");
  assert.equal(orientation([1, 0, 0]), "right");
  assert.equal(facesViewer([0, 0, 1]), true);
  assert.equal(facesViewer([-1, 0, 0]), false);
  const nodes = drawSolids(cam, [boxSolid([0, 0, 0, 32, 32, 16])]);
  const fills = nodes.map((n) => n.attrs.fill);
  const tones = fills
    .filter((f) => f !== "none")
    .map((f) => f.match(/--([a-z-]+)/)[1]);
  assert.deepEqual([...tones].sort(), ["paper", "shade", "wash"]);
  // Every face is stroked in its own fill so curved strips merge.
  for (const n of nodes.filter((x) => x.attrs.fill !== "none"))
    assert.equal(n.attrs.stroke, n.attrs.fill);
});

test("a box shows three upright edges; a cylinder only its two silhouettes", () => {
  const outline = (solid) => {
    const nodes = drawSolids(cam, [solid]);
    return nodes[nodes.length - 1].attrs.d;
  };
  assert.equal(upright(outline(boxSolid([0, 0, 0, 32, 32, 16]))), 3);
  assert.equal(upright(outline(cylinderSolid([16, 16], 16, 0, 16))), 2);
  // A rounded box is smooth around its corners too: two silhouettes, no seams.
  assert.equal(
    upright(outline(boxSolid([0, 0, 0, 64, 64, 16], { radius: 8 }))),
    2,
  );
});

test("solids draw back to front and details sit in their face's frame", () => {
  const near = boxSolid([32, 32, 0, 64, 64, 16]);
  const far = boxSolid([0, 0, 0, 32, 32, 16]);
  assert.deepEqual(orderSolids([near, far]), [far, near]);
  const box = [0, 0, 0, 64, 32, 16];
  assert.deepEqual(faceFrame(box, "top").o, [0, 0, 16]);
  assert.deepEqual(faceFrame(box, "left"), {
    o: [0, 32, 16],
    u: [1, 0, 0],
    v: [0, 0, -1],
    w: 64,
    h: 16,
  });
  assert.deepEqual(faceFrame(box, "right").o, [64, 32, 16]);
  assert.throws(() => decal(boxSolid(box), "back", []), /unknown face "back"/);
  const solid = decal(boxSolid(box), "left", [{ led: [8, 8] }]);
  const nodes = drawSolids(cam, [solid]);
  assert.match(nodes[nodes.length - 1].attrs.fill, /--accent/);
  assert.throws(
    () =>
      drawSolids(cam, [
        decal(boxSolid(box), "top", [{ rect: [0, 0, 4, 4], fill: "red" }]),
      ]),
    /unknown colour token "red"/,
  );
});

test("the solid primitives refuse what they cannot draw", () => {
  assert.throws(
    () => panel(cam, { id: "p", at: [0, 0, 0], size: [2, 2], facing: "up" }),
    /facing must be left or right/,
  );
  assert.throws(
    () => pipe(cam, { id: "q", path: [[0, 0, 0]] }),
    /a path needs two points/,
  );
  assert.throws(
    () =>
      pipe(cam, {
        id: "q",
        path: [
          [0, 0, 0],
          [1, 1, 0],
        ],
      }),
    /leg 1 must run along one axis/,
  );
  const flatCam = { ...cam, kind: "flat" };
  assert.throws(() => block(flatCam, { id: "b", at: [0, 0, 0], size: [1, 1] }));
  // Solids play a lift by default: a tint would flatten their shading.
  const b = block(cam, { id: "b", at: [0, 0, 0], size: [1, 1] });
  assert.equal(b.role, "prop");
  assert.equal(b.hover, "lift");
});

test("the floor grid is decor: dashed, faded in three bands, no hover", () => {
  const grid = floorGrid(cam, { id: "g", at: [0, 0, 0], size: [8, 8] });
  assert.equal(grid.role, "decor");
  assert.equal(grid.hover, "none");
  assert.ok(grid.elements.length > 0);
  for (const e of grid.elements) {
    assert.ok(GRID_BANDS.includes(e.attrs.opacity), String(e.attrs.opacity));
    assert.equal(e.attrs["stroke-dasharray"], "2.5 3");
    assert.match(e.attrs.stroke, /--ink-faint/);
  }
});

test("a stage is the grid then one floating group, with no plinth unless asked", () => {
  const hero = cylinder(cam, { id: "db", at: [2, 2, 1], radius: 1, height: 2 });
  const floor = { at: [0, 0, 1], size: [5, 5] };
  const parts = stage(cam, { id: "scene", floor, parts: [hero] });
  assert.deepEqual(
    parts.map((p) => [p.id, p.role, p.hover]),
    [
      ["scene-grid", "decor", "none"],
      ["scene", "group", "float"],
    ],
  );
  assert.equal(parts[1].axis, "z");
  // Owner, 2026-10-20: the baseplate is not an enforced default.
  assert.deepEqual(
    parts[1].parts.map((p) => p.id),
    ["db"],
  );
  // Opting in slips the plinth under the floor: the parts keep their places
  // and the grid drops to the plinth's foot.
  const based = stage(cam, { id: "scene", floor, plinth: true, parts: [hero] });
  assert.deepEqual(
    based[1].parts.map((p) => [p.id, p.role, p.hover]),
    [
      ["scene-plinth", "slab", "none"],
      ["db", "prop", "lift"],
    ],
  );
  assert.equal(based[1].parts[0].box[5], hero.box[2]);
  assert.notDeepEqual(based[0].elements, parts[0].elements);
  const bare = stage(cam, {
    id: "s",
    grid: false,
    float: false,
    parts: [hero],
  });
  assert.equal(bare.length, 1);
  assert.equal(bare[0].hover, "none");
  assert.throws(
    () => stage(cam, { id: "s", parts: [hero] }),
    /the floor grid needs a floor/,
  );
});

test("a staged scene draws the grid first, passes the audit and the upload check", async () => {
  const parts = stage(cam, {
    id: "scene",
    floor: { at: [0, 0, 1], size: [5, 5] },
    plinth: true,
    parts: [
      cylinder(cam, { id: "db", at: [2, 2, 1], radius: 1, height: 2 }),
      panel(cam, {
        id: "card",
        at: [0, 4, 1],
        size: [2, 2],
        lift: 2,
        details: [{ text: [6, 6, 40] }],
      }),
    ],
  });
  const { svg, meta } = render(parts, { camera: cam, title: "A staged scene" });
  const order = [...svg.matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(order[0], "scene-grid");
  assert.ok(order.indexOf("scene-plinth") < order.indexOf("db"));
  const result = await audit(svg, { meta });
  assert.deepEqual(result.findings, []);
  assert.equal(accepted(svg).ok, true);
});

test("the audit refuses opacity outside the decor layer", async () => {
  const parts = [block(cam, { id: "b", at: [0, 0, 0], size: [1, 1] })];
  const { svg } = render(parts, { camera: cam, title: "Faded block" });
  const faded = svg.replace(/<path /, '<path opacity="0.5" ');
  const result = await audit(faded);
  assert.ok(
    result.findings.some((f) => f.rule === "opacity"),
    JSON.stringify(result.findings),
  );
});
