/**
 * DG-175: the isometric illustration (docs/dialect-v2.md §15). The base iso fixtures
 * (src/spec/dialect/__fixtures__/illustration/, whichever pack is active) check clean, compile to one figure node and draw
 * a contract SVG: every part present, colours only from the seven tokens, strokes only 1 or 1.5,
 * slabs lift on hover, and the managed upload check accepts the drawing. Then the computed depth
 * order, the stack layers as story parts, the cell rules (whole cells, three numbers, inside the
 * sheet), the refused region, and the iso arrows (upright between levels, refused on overlap).
 * DG-182: the solids (block, panel, pipe, cone), face details and the root `scene` (floor grid
 * first, one floating group, a plinth only when the file asks for one).
 * The `-plain` fixtures are the organization pack's iso figures without their icons; the pack's
 * check (pack/<id>/checks/<this file name>) runs the originals, icons and all.
 */
import assert from "node:assert/strict";
import { BASE_DIALECT_FIXTURES } from "./helpers/dialect-fixtures.mjs";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { runnerImport } from "vite";
// DG-347: the shipped icons, the base sets with the organization pack's.
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import {
  layeredIconIndex,
  shippedIconFile,
} from "../../server/organization-pack-plugin.mjs";
import { parse } from "yaml";
import { validateImageUpload } from "../../server/managed/asset-validation.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: M } = await runnerImport(
  `${root}scripts/tests/helpers/illustration-kind-entry.ts`,
  { root, configFile: false, logLevel: "error" },
);

const FIXTURES = `${BASE_DIALECT_FIXTURES}/illustration/`;
const PACK = loadOrganizationPack();
const ICON_INDEX = layeredIconIndex(PACK);

/** An icon name's converted drawing, read from public/icons as the app serves it. */
const loaded = new Map();
function icon(name) {
  if (!loaded.has(name)) {
    const entry = ICON_INDEX[name];
    loaded.set(
      name,
      entry
        ? M.iconFromText(
            readFileSync(shippedIconFile(PACK, entry.path), "utf8"),
            name,
          )
        : undefined,
    );
  }
  return loaded.get(name);
}

const check = (text) => M.checkText(text, M.ICON_NAMES);
const codes = (result) => result.issues.map((i) => i.code);
const fixture = (name) => readFileSync(`${FIXTURES}${name}.yaml`, "utf8");
const draw = (result) =>
  M.renderIllustration(result.ast.illustration, {
    title: result.ast.title ?? "Figure",
    icons: icon,
  });
/** The order the parts are drawn in: each `data-part` id as it first appears in the SVG. */
const drawOrder = (svg) => [
  ...new Set([...svg.matchAll(/data-part="([^"]+)"/g)].map((m) => m[1])),
];
const before = (order, a, b) => {
  assert.ok(order.includes(a), `${a} is drawn`);
  assert.ok(order.includes(b), `${b} is drawn`);
  assert.ok(order.indexOf(a) < order.indexOf(b), `${a} is drawn before ${b}`);
};

const HEAD = 'diagram: "2"\nkind: illustration\nprojection: iso\n';

const CASES = [
  { name: "layer-pile", parts: 12, slabs: 5 },
  { name: "saas-three-slabs-plain", parts: 11, slabs: 3 },
  { name: "exploded-stack-plain", parts: 14, slabs: 4 },
  // DG-182: solids with face details on a scene (one asks for a plinth, one has none).
  { name: "data-warehouse-scene-plain", parts: 10, slabs: 0 },
  { name: "edge-device-scene", parts: 9, slabs: 0 },
];

for (const { name, parts, slabs } of CASES) {
  test(`the ${name} iso figure checks clean, compiles and draws to the contract`, () => {
    const result = check(fixture(name));
    assert.deepEqual(result.issues, [], `${name} has no diagnostics`);
    assert.equal(result.ast.kind, "illustration");
    const spec = result.ast.illustration;
    assert.equal(spec.projection, "iso");
    // One figure node, no edges: the arrows are drawn inside it.
    assert.equal(result.spec.nodes.length, 1);
    assert.equal(result.spec.nodes[0].type, M.ILLUSTRATION_FIGURE_TYPE);
    assert.equal(result.spec.edges.length, 0);
    const data = result.spec.nodes[0].data;
    assert.ok(data.width > 0 && data.height > 0, "the figure has a size");
    for (const named of data.icons)
      assert.ok(icon(named), `${name}: ${named} converts for the drawing`);

    const drawn = draw(result);
    assert.deepEqual(drawn.problems, []);
    assert.equal(drawn.partIds.length, parts, `${name} draws every part`);
    assert.equal(data.partCount, parts, "the compile counts the same parts");
    assert.equal(new Set(drawn.partIds).size, parts, "part ids are unique");
    for (const arrow of spec.arrows)
      assert.ok(drawn.arrowParts[arrow.id], `${name}: ${arrow.id} is drawn`);

    const svg = drawn.svg;
    assert.ok(svg, `${name} draws`);
    // Every slab and stack layer lifts on hover.
    assert.equal(
      [...svg.matchAll(/data-role="slab" data-hover="lift"/g)].length,
      slabs,
      `${name}: ${slabs} slabs lift`,
    );
    // Colours: only the seven tokens (as `var(--token, <light value>)`) or none, so the theme
    // (light or dark) recolours the whole figure.
    const paints = [
      ...svg.matchAll(/\b(?:fill|stroke|stop-color|color)="([^"]*)"/g),
    ].map((m) => m[1]);
    assert.ok(paints.length > 0);
    const TOKEN = new RegExp(
      `^var\\(--(${M.TOKENS.join("|")}), #[0-9A-Fa-f]{6}\\)$`,
    );
    for (const value of new Set(paints))
      assert.ok(
        value === "none" || TOKEN.test(value),
        `${name}: ${value} is a token`,
      );
    assert.doesNotMatch(svg, /\bstyle="/, "no inline style carries a colour");
    assert.doesNotMatch(
      svg.replace(/var\(--[a-z-]+, #[0-9A-Fa-f]{6}\)/g, ""),
      /#[0-9A-Fa-f]{3,8}\b|rgba?\(|hsla?\(/,
      "no raw colour outside a token's fallback",
    );
    // Strokes: 1 or 1.5 only.
    const widths = new Set(
      [...svg.matchAll(/\bstroke-width="([^"]*)"/g)].map((m) => Number(m[1])),
    );
    assert.ok(widths.size > 0);
    for (const width of widths)
      assert.ok(M.STROKE_WEIGHTS.includes(width), `${name}: stroke ${width}`);

    const accepted = validateImageUpload({
      bytes: new TextEncoder().encode(svg),
      declaredType: "image/svg+xml",
    });
    assert.ok(accepted, `${name} passes the image upload check`);
  });
}

test("the iso projection is implemented beside flat", () => {
  assert.deepEqual([...M.IMPLEMENTED_PROJECTIONS], ["flat", "iso"]);
  assert.equal(M.cameraFor("iso")?.kind, "iso");
  // Element boxes in written pixels are the flat projection's; iso derives them from cells.
  assert.equal(M.ELEMENT_BOXES.iso, undefined);
});

test("the depth order is computed: the farther of two overlapping slabs is drawn first", () => {
  // Written front first; the camera still draws the back slab first.
  const result = check(
    `${HEAD}elements:\n  - { id: front, type: slab, at: [3, 1, 0], size: [2, 2] }\n  - { id: back, type: slab, at: [0, 0, 0], size: [3, 3] }\n`,
  );
  assert.deepEqual(result.issues, []);
  before(drawOrder(draw(result).svg), "back", "front");

  // A stack is drawn bottom first: each layer covers the one under it.
  const pile = drawOrder(draw(check(fixture("layer-pile"))).svg);
  for (const [lower, upper] of [
    ["sources", "ingestion"],
    ["ingestion", "storage"],
    ["storage", "semantics"],
    ["semantics", "apps"],
  ])
    before(pile, lower, upper);

  // The exploded stack: board, then the module layers above it, then the cloud on top.
  const exploded = drawOrder(draw(check(fixture("exploded-stack-plain"))).svg);
  before(exploded, "board", "firmware");
  before(exploded, "applications", "cloud");
  // Three slabs side by side along x: back to front.
  const saas = drawOrder(draw(check(fixture("saas-three-slabs-plain"))).svg);
  before(saas, "clinic", "platform");
  before(saas, "platform", "insurer");
});

test("a story steps through a pile layer by layer", () => {
  const result = check(fixture("layer-pile"));
  const story = M.resolveIllustrationStory(result.ast, result.spec);
  assert.deepEqual(
    story.steps.map((s) => s.parts?.figure),
    [["sources"], ["ingestion"], ["storage"], ["semantics"], ["apps"]],
  );
  assert.deepEqual(story.steps[0].nodeIds, ["figure"]);
  // A layer the pile does not have is refused like a flat one.
  const bad = check(
    fixture("layer-pile").replace(
      "targets: [pile#apps]",
      "targets: [pile#roof]",
    ),
  );
  assert.deepEqual(codes(bad), ["unknown-story-target"]);
});

test("a position is a whole cell [col, row, level] inside the sheet", () => {
  // Pixels [x, y] belong to flat.
  const pair = check(
    `${HEAD}elements:\n  - { id: a, type: slab, at: [0, 0] }\n`,
  );
  assert.deepEqual(codes(pair), ["bad-element"]);
  assert.equal(pair.issues[0].severity, "error");
  assert.equal(pair.issues[0].path, "elements[0].at");
  assert.match(pair.issues[0].message, /\[col, row, level\]/);

  // Between cells: a warning naming the nearest cell, where it is drawn.
  const between = check(
    `${HEAD}elements:\n  - { id: a, type: slab, at: [1.4, 0, 2] }\n`,
  );
  assert.deepEqual(codes(between), ["off-grid"]);
  assert.equal(between.issues[0].severity, "warning");
  assert.match(between.issues[0].message, /\[1, 0, 2\]/);
  assert.match(draw(between).svg, /data-part="a"/);

  // Off the sheet.
  const far = check(
    `${HEAD}elements:\n  - { id: a, type: slab, at: [65, 0, 0] }\n`,
  );
  assert.deepEqual(codes(far), ["out-of-range"]);

  // A leader's end is a cell too.
  const leader = check(
    `${HEAD}elements:\n  - { id: n, type: leader, at: [0, 0, 0], to: [40, 0], text: A }\n`,
  );
  assert.deepEqual(codes(leader), ["bad-element"]);
  assert.equal(leader.issues[0].path, "elements[0].to");
});

test("sizes and lengths are whole cells or levels", () => {
  const cube = check(
    `${HEAD}elements:\n  - { id: a, type: cube, at: [0, 0, 0], size: [1, 1] }\n`,
  );
  assert.deepEqual(codes(cube), ["bad-element"]);
  assert.match(cube.issues[0].message, /one number, its side in cells/);

  const half = check(
    `${HEAD}elements:\n  - { id: a, type: slab, at: [0, 0, 0], size: [2.5, 2] }\n`,
  );
  assert.deepEqual(codes(half), ["off-grid"]);

  const gap = check(
    `${HEAD}elements:\n  - id: s\n    type: stack\n    at: [0, 0, 0]\n    gap: 40\n    layers: [{ id: one }]\n`,
  );
  assert.deepEqual(codes(gap), ["out-of-range"]);
  assert.equal(gap.issues[0].path, "elements[0].gap");
});

test("a region has no isometric meaning and is refused at its type", () => {
  const result = check(
    `${HEAD}elements:\n  - { id: r, type: region, title: Area, at: [0, 0, 0] }\n  - { id: s, type: slab, at: [0, 0, 0] }\n`,
  );
  assert.deepEqual(codes(result), ["bad-element"]);
  assert.equal(result.issues[0].severity, "error");
  assert.equal(result.issues[0].path, "elements[0].type");
  assert.match(result.issues[0].message, /slab/);
});

test("iso arrows run along the axes, upright between levels, and are refused on overlap", () => {
  // One above the other: one upright line, its ends clear of both.
  const upright = check(
    `${HEAD}elements:\n  - { id: low, type: slab, at: [0, 0, 0], size: [3, 3] }\n  - { id: high, type: slab, at: [0, 0, 6], size: [3, 3] }\narrows:\n  - low -> high\n`,
  );
  assert.deepEqual(upright.issues, []);
  const drawn = draw(upright);
  const part = drawn.arrowParts["low->high"];
  assert.ok(part);
  const line = drawn.svg
    .match(new RegExp(`<g data-part="${part}"[\\s\\S]*?</g>`))[0]
    .match(/<path d="M(\S+) (\S+) L(\S+) (\S+)"/);
  assert.ok(line, "one straight stretch");
  assert.equal(line[1], line[3], "upright on screen");
  assert.ok(Number(line[2]) > Number(line[4]), "rising from low to high");

  // Apart along x on the floor: drawn.
  const apart = check(
    `${HEAD}elements:\n  - { id: a, type: slab, at: [0, 0, 0], size: [2, 2] }\n  - { id: b, type: slab, at: [4, 0, 0], size: [2, 2] }\narrows:\n  - a -> b: hand-off\n`,
  );
  assert.deepEqual(apart.issues, []);
  assert.ok(draw(apart).arrowParts["a->b"]);

  // Overlapping at one level: no room, so the compile reports it and the rest still draws.
  const overlap = check(
    `${HEAD}elements:\n  - { id: a, type: slab, at: [0, 0, 0], size: [3, 3] }\n  - { id: b, type: slab, at: [2, 2, 0], size: [3, 3] }\narrows:\n  - a -> b\n`,
  );
  assert.deepEqual(codes(overlap), ["arrow-not-drawn"]);
  assert.equal(overlap.issues[0].severity, "warning");
  assert.equal(overlap.issues[0].path, "arrows[0]");
  assert.equal(overlap.spec.nodes[0].data.partCount, 2);
});

test("the editor's iso snippets write clean iso elements", async () => {
  const { module: S } = await runnerImport(`${root}src/editor/snippets.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  });
  for (const [label, drawn] of [
    ["illustration iso slab", /data-part="platform" data-role="slab"/],
    ["illustration iso block", /data-part="server" data-role="prop"/],
  ]) {
    const snippet = S.entrySnippetsFor("illustration").find(
      (s) => s.label === label,
    );
    assert.ok(snippet, label);
    // Each placeholder takes its default; the body is one list entry under `elements`.
    const body = snippet.body
      .replace(/\$\{\d+:([^}]*)\}/g, "$1")
      .replace(/\$0/g, "");
    const entry = body
      .split("\n")
      .map((line, i) => (i === 0 ? `  - ${line}` : `    ${line}`))
      .join("\n");
    const result = check(`${HEAD}elements:\n${entry}\n`);
    assert.deepEqual(result.issues, [], label);
    assert.match(draw(result).svg, drawn, label);
  }
});

// ── DG-182: solids, details and the scene ─────────────────────────────────────────────

/** The drawing's meta part of `id`. */
const metaPart = (drawn, id) => drawn.meta.parts.find((p) => p.id === id);

test("the spec's iso pixel sizes are the kit's tokens", () => {
  assert.equal(M.ISO_CELL_PX, M.CELL);
  assert.equal(M.ISO_LEVEL_PX, M.LEVEL);
  assert.equal(M.ISO_SLAB_PX, M.SLAB);
});

test("a scene draws the floor grid first, then one floating group with the plinth first", () => {
  const result = check(fixture("data-warehouse-scene-plain"));
  assert.deepEqual(result.issues, []);
  const drawn = draw(result);
  const order = drawOrder(drawn.svg);
  assert.deepEqual(order.slice(0, 3), ["scene-grid", "scene", "scene-plinth"]);
  assert.equal(metaPart(drawn, "scene-grid").role, "decor");
  const scene = metaPart(drawn, "scene");
  assert.equal(scene.role, "group");
  assert.equal(scene.hover, "float");
  assert.equal(metaPart(drawn, "scene-plinth").parent, "scene");
  // Every element and arrow stands inside the group, and keeps its own hover.
  for (const id of [
    "sources",
    "warehouse",
    "feed",
    "lake",
    "dashboard",
    "lake-to-warehouse",
  ])
    assert.equal(metaPart(drawn, id).parent, "scene", `${id} is in the scene`);
  assert.equal(metaPart(drawn, "warehouse").hover, "lift");
  // The story still lights the elements by their own ids.
  const story = M.resolveIllustrationStory(result.ast, result.spec);
  assert.deepEqual(
    story.steps.map((s) => s.parts?.figure),
    [["sources", "feed"], ["warehouse"], ["dashboard"]],
  );

  // `float: false` keeps the group still; `grid: false` leaves the grid out.
  const still = check(
    `${HEAD}scene: { grid: false, float: false }\nelements:\n  - { id: b, type: block, at: [0, 0, 0] }\n`,
  );
  assert.deepEqual(still.issues, []);
  const stillDrawn = draw(still);
  assert.deepEqual(stillDrawn.partIds, ["scene", "b"]);
  assert.equal(metaPart(stillDrawn, "scene").hover, undefined);
});

test("a scene has no plinth unless the file asks for one", () => {
  const block = "elements:\n  - { id: b, type: block, at: [0, 0, 0] }\n";
  for (const scene of [
    "scene: {}",
    "scene: { plinth: false }",
    "scene: { grid: true }",
  ]) {
    const result = check(`${HEAD}${scene}\n${block}`);
    assert.deepEqual(result.issues, [], scene);
    const drawn = draw(result);
    assert.deepEqual(drawn.partIds, ["scene-grid", "scene", "b"], scene);
    assert.doesNotMatch(drawn.svg, /plinth/, `${scene}: no plinth`);
  }
  assert.equal(
    check(`${HEAD}scene: {}\n${block}`).ast.illustration.scene.plinth,
    undefined,
    "the normalized scene has no plinth",
  );
  // The edge-device fixture's scene has none either.
  assert.doesNotMatch(draw(check(fixture("edge-device-scene"))).svg, /plinth/);

  // Asked for: fitted under the figure, or placed, its `at` level its top.
  const fitted = draw(check(`${HEAD}scene: { plinth: true }\n${block}`));
  assert.deepEqual(fitted.partIds, [
    "scene-grid",
    "scene",
    "scene-plinth",
    "b",
  ]);
  const placed = draw(
    check(
      `${HEAD}scene:\n  plinth: { at: [-1, -1, 0], size: [4, 3], height: 2 }\n${block}`,
    ),
  );
  assert.deepEqual(
    metaPart(placed, "scene-plinth").box,
    [-32, -32, -32, 96, 64, 0],
  );
});

test("without a scene the figure draws no grid, group or plinth", () => {
  for (const name of [
    "layer-pile",
    "saas-three-slabs-plain",
    "exploded-stack-plain",
  ]) {
    const result = check(fixture(name));
    assert.equal(result.ast.illustration.scene, undefined);
    const drawn = draw(result);
    assert.ok(
      drawn.partIds.every((id) => !/^scene/.test(id)),
      `${name} has no scene part`,
    );
    assert.doesNotMatch(drawn.svg, /data-role="decor"/);
  }
});

test("a scene's id steps around the ids the figure already uses", () => {
  const result = check(
    `${HEAD}scene: { plinth: true }\nelements:\n  - { id: scene, type: block, at: [0, 0, 0] }\n  - { id: scene-2-grid, type: block, at: [3, 0, 0] }\n`,
  );
  assert.deepEqual(result.issues, []);
  assert.deepEqual(draw(result).partIds.slice(0, 3), [
    "scene-3-grid",
    "scene-3",
    "scene-3-plinth",
  ]);
});

test("the solids draw in iso, take their own keys, and are refused under flat", () => {
  const result = check(
    `${HEAD}elements:\n  - { id: b, type: block, at: [0, 0, 0], size: [2, 1], height: 2, rounded: true }\n  - { id: p, type: panel, at: [4, 0, 0], size: [2, 3], facing: right, lift: 1 }\n  - { id: c, type: cone, at: [8, 1, 0], radius: 1, top: 0, height: 3 }\n  - { id: t, type: pipe, path: [[0, 3, 0], [4, 3, 0], [4, 3, 2]] }\narrows:\n  - b -> c\n`,
  );
  assert.deepEqual(result.issues, []);
  const drawn = draw(result);
  assert.deepEqual(drawn.problems, []);
  assert.deepEqual([...drawn.partIds].sort(), ["b", "b-to-c", "c", "p", "t"]);
  // A block's box: [w, d] cells, `height` levels.
  assert.deepEqual(metaPart(drawn, "b").box, [0, 0, 0, 64, 32, 32]);
  // A panel hangs `lift` levels up.
  assert.equal(metaPart(drawn, "p").box[2], 16);

  // Under flat each is refused at its type and not drawn.
  for (const type of ["block", "panel", "cone"]) {
    const flat = check(
      `diagram: "2"\nkind: illustration\nelements:\n  - { id: x, type: ${type}, at: [0, 0] }\n`,
    );
    assert.deepEqual(codes(flat), ["bad-element"], type);
    assert.equal(flat.issues[0].path, "elements[0].type");
  }

  // A pipe is not an arrow end.
  const pipeEnd = check(
    `${HEAD}elements:\n  - { id: t, type: pipe, path: [[0, 0, 0], [2, 0, 0]] }\n  - { id: b, type: block, at: [4, 0, 0] }\narrows:\n  - t -> b\n`,
  );
  assert.deepEqual(codes(pipeEnd), ["bad-arrow"]);
});

test("a pipe runs through at least two cells, each leg along one axis", () => {
  const diagonal = check(
    `${HEAD}elements:\n  - { id: p, type: pipe, path: [[0, 0, 0], [2, 1, 0]] }\n`,
  );
  assert.deepEqual(codes(diagonal), ["bad-element"]);
  assert.equal(diagonal.issues[0].severity, "error");
  assert.equal(diagonal.issues[0].path, "elements[0].path[1]");
  assert.match(diagonal.issues[0].message, /runs along 2 axes/);
  assert.deepEqual(draw(diagonal).partIds, [], "the pipe is not drawn");

  const single = check(
    `${HEAD}elements:\n  - { id: p, type: pipe, path: [[0, 0, 0]] }\n`,
  );
  assert.deepEqual(codes(single), ["bad-element"]);
  assert.equal(single.issues[0].path, "elements[0].path");
  assert.match(single.issues[0].message, /at least two cells/);

  const repeat = check(
    `${HEAD}elements:\n  - { id: p, type: pipe, path: [[0, 0, 0], [0, 0, 0]] }\n`,
  );
  assert.deepEqual(codes(repeat), ["bad-element"]);

  const long = check(
    `${HEAD}elements:\n  - { id: p, type: pipe, path: [${Array.from({ length: 17 }, (_, i) => `[${i}, 0, 0]`).join(", ")}] }\n`,
  );
  assert.deepEqual(codes(long), ["out-of-range"], "17 cells: one issue");
  assert.equal(long.issues[0].path, "elements[0].path");

  const missing = check(`${HEAD}elements:\n  - { id: p, type: pipe }\n`);
  assert.deepEqual(codes(missing), ["missing-prop"]);
  assert.equal(missing.issues[0].path, "elements[0].path");

  const at = check(
    `${HEAD}elements:\n  - { id: p, type: pipe, at: [0, 0, 0], path: [[0, 0, 0], [2, 0, 0]] }\n`,
  );
  assert.deepEqual(codes(at), ["bad-element"]);
  assert.equal(at.issues[0].path, "elements[0].at");
});

test("a panel faces left or right", () => {
  const bad = check(
    `${HEAD}elements:\n  - { id: c, type: panel, at: [0, 0, 0], facing: up }\n`,
  );
  assert.deepEqual(codes(bad), ["bad-element"]);
  assert.equal(bad.issues[0].path, "elements[0].facing");
  assert.match(bad.issues[0].message, /left .* or right/);
});

test("a size between cells is a warning and draws at the nearest whole size", () => {
  const half = check(
    `${HEAD}elements:\n  - { id: b, type: block, at: [0, 0, 0], size: [1.5, 2] }\n`,
  );
  assert.deepEqual(codes(half), ["off-grid"]);
  assert.equal(half.issues[0].severity, "warning");
  assert.equal(half.issues[0].path, "elements[0].size");
  assert.deepEqual(metaPart(draw(half), "b").box, [0, 0, 0, 64, 64, 16]);
});

test("face details name one preset, take no colour, and warn outside their face", () => {
  const detail = (d, type = "block") =>
    check(
      `${HEAD}elements:\n  - { id: b, type: ${type}, at: [0, 0, 0], details: ${d} }\n`,
    );
  const unknown = detail("{ left: [ { sticker: [0, 0] } ] }");
  assert.deepEqual(codes(unknown), ["bad-element"]);
  assert.equal(unknown.issues[0].path, "elements[0].details.left[0]");
  assert.match(unknown.issues[0].message, /"sticker" is not one/);

  const colour = detail("{ left: [ { led: [4, 4], fill: red } ] }");
  assert.deepEqual(codes(colour), ["bad-element"]);
  assert.equal(colour.issues[0].path, "elements[0].details.left[0].fill");

  const face = detail("{ front: [ { led: [4, 4] } ] }");
  assert.deepEqual(codes(face), ["bad-element"]);
  assert.equal(face.issues[0].path, "elements[0].details.front");

  const noDetails = detail("{ top: [ { led: [4, 4] } ] }", "screen");
  assert.deepEqual(codes(noDetails), ["bad-element"]);
  assert.equal(noDetails.issues[0].path, "elements[0].details");

  // Outside the face (a 1×1 block's left face is 32 × 16 px): a warning, drawn where written.
  const outside = detail("{ left: [ { led: [90, 4] } ] }");
  assert.deepEqual(codes(outside), ["out-of-range"]);
  assert.equal(outside.issues[0].severity, "warning");
  assert.match(outside.issues[0].message, /drawn where written/);
  const inside = draw(detail("{ left: [ { led: [8, 8] } ] }"));
  assert.ok(draw(outside).width > inside.width, "the outside detail is drawn");

  // A panel's details are one list on its front.
  const panel = check(
    `${HEAD}elements:\n  - { id: c, type: panel, at: [0, 0, 0], details: [ { text: [4, 4, 40] } ] }\n`,
  );
  assert.deepEqual(panel.issues, []);
  assert.equal(panel.ast.illustration.elements[0].details.front.length, 1);
});

test("a scene belongs to iso and reads only its own keys", () => {
  const flat = check(
    `diagram: "2"\nkind: illustration\nscene: {}\nelements:\n  - { id: t, type: badge, letter: A, at: [0, 0] }\n`,
  );
  assert.deepEqual(codes(flat), ["bad-element"]);
  assert.equal(flat.issues[0].path, "scene");
  assert.equal(flat.issues[0].severity, "error");

  const bad = check(
    `${HEAD}scene: { plinth: maybe, grid: 3, roof: true }\nelements:\n  - { id: b, type: block, at: [0, 0, 0] }\n`,
  );
  assert.deepEqual(bad.issues.map((i) => i.path).sort(), [
    "scene.grid",
    "scene.plinth",
    "scene.roof",
  ]);
});

test("the v2 schema accepts the scene fixtures and refuses what normalize refuses", () => {
  const v2 = new Ajv2020({ strict: true, allErrors: true }).compile(
    JSON.parse(
      readFileSync(`${root}schema/arch-diagram.v2.schema.json`, "utf8"),
    ),
  );
  for (const { name } of CASES)
    assert.ok(
      v2(parse(fixture(name))),
      `${name}: ${JSON.stringify(v2.errors)}`,
    );
  const doc = (body) => parse(`${HEAD}${body}`);
  for (const [why, body] of [
    [
      "a pipe has no at",
      "elements:\n  - { id: p, type: pipe, at: [0, 0, 0], path: [[0, 0, 0], [1, 0, 0]] }\n",
    ],
    ["a pipe needs a path", "elements:\n  - { id: p, type: pipe }\n"],
    ["a block needs at", "elements:\n  - { id: b, type: block }\n"],
    [
      "a panel faces left or right",
      "elements:\n  - { id: c, type: panel, at: [0, 0, 0], facing: up }\n",
    ],
    [
      "a detail names a preset",
      "elements:\n  - { id: b, type: block, at: [0, 0, 0], details: { left: [ { r: 4 } ] } }\n",
    ],
    [
      "a detail takes no colour",
      "elements:\n  - { id: b, type: block, at: [0, 0, 0], details: { left: [ { led: [4, 4], fill: red } ] } }\n",
    ],
    [
      "a scene reads its own keys",
      "scene: { roof: true }\nelements:\n  - { id: b, type: block, at: [0, 0, 0] }\n",
    ],
  ])
    assert.equal(v2(doc(body)), false, why);
});
