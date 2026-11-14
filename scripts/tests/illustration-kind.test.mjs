/**
 * DG-174: the flat illustration kind (docs/dialect-v2.md §14). The whitepaper fixtures that name
 * no icon (src/spec/dialect/__fixtures__/illustration/) check clean, compile to one figure node and
 * draw a contract SVG: every part present, colours only from the six
 * tokens, strokes only 1 or 1.5, and the managed upload check accepts the drawing. Then the
 * iso projection switched on, the dialect's refusals (off-grid, a key of another type, two
 * subjects, a taken id, an arrow between overlapping shapes, a story target with no part), story
 * parts and the layout family. The fixtures that draw the organization pack's illustration icons,
 * and the conversion of that set's own <use> icon, are a pack check
 * (pack/<id>/checks/illustration-kind.test.mjs); here icons come from a made-up organization's line
 * icon drawn inline, so the cases hold under every pack.
 */
import assert from "node:assert/strict";
import { BASE_DIALECT_FIXTURES } from "./helpers/dialect-fixtures.mjs";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
// DG-347: the shipped icons, the base sets with the organization pack's.
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import {
  layeredIconIndex,
  shippedIconFile,
} from "../../server/organization-pack-plugin.mjs";
import { validateImageUpload } from "../../server/managed/asset-validation.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: M } = await runnerImport(
  `${root}scripts/tests/helpers/illustration-kind-entry.ts`,
  { root, configFile: false, logLevel: "error" },
);

// The base fixtures, whichever pack is active; rag-plain is the pack figure rag without its icons.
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

// A made-up organization's illustration icon (Acme), one line drawing in the kit's ink, so the
// icon cases below do not depend on the active pack's icon sets.
const LINE_ICON = "acme-generic/gear";
const LINE_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="12" fill="none" stroke="#54565a" stroke-width="1.5"/><path d="M24 4v8M24 36v8M4 24h8M36 24h8" fill="none" stroke="#54565a" stroke-width="1.5"/></svg>';
const ICON_NAMES = new Set([...M.ICON_NAMES, LINE_ICON]);
const lineIcon = (name) =>
  name === LINE_ICON ? M.iconFromText(LINE_ICON_SVG, name) : icon(name);
const check = (text) => M.checkText(text, ICON_NAMES);
const codes = (result) => result.issues.map((i) => i.code);
const fixture = (name) => readFileSync(`${FIXTURES}${name}.yaml`, "utf8");

/** Every part a figure holds: elements, stack layers, ring segments and arrows. */
const expectedParts = (spec) =>
  spec.elements.length +
  spec.elements.reduce(
    (n, e) => n + (e.layers?.length ?? 0) + (e.segments?.length ?? 0),
    0,
  ) +
  spec.arrows.length;

// The fixtures fragmented, centralized and rag draw the pack's illustration icons: pack check.
const CASES = [
  { name: "federated", parts: 19 },
  { name: "anatomy", parts: 14 },
];

for (const { name, parts } of CASES) {
  test(`the ${name} whitepaper figure checks clean, compiles and draws to the contract`, () => {
    const result = check(fixture(name));
    assert.deepEqual(result.issues, [], `${name} has no diagnostics`);
    assert.equal(result.ast.kind, "illustration");
    const spec = result.ast.illustration;
    assert.equal(spec.projection, "flat");
    // One figure node, no edges: the arrows are drawn inside it.
    assert.equal(result.spec.nodes.length, 1);
    assert.equal(result.spec.nodes[0].type, M.ILLUSTRATION_FIGURE_TYPE);
    assert.equal(result.spec.nodes[0].id, "figure");
    assert.equal(result.spec.edges.length, 0);
    assert.equal(result.illustration.figure, "figure");

    // Every icon the figure names converts, so no placeholder stands in for it.
    const data = result.spec.nodes[0].data;
    for (const named of data.icons)
      assert.ok(icon(named), `${name}: ${named} converts for the drawing`);

    const drawn = M.renderIllustration(spec, {
      title: result.ast.title,
      icons: icon,
    });
    assert.deepEqual(drawn.problems, []);
    assert.equal(expectedParts(spec), parts);
    assert.equal(drawn.partIds.length, parts, `${name} draws every part`);
    assert.equal(data.partCount, parts, "the compile counts the same parts");
    assert.equal(new Set(drawn.partIds).size, parts, "part ids are unique");
    for (const arrow of spec.arrows)
      assert.ok(drawn.arrowParts[arrow.id], `${name}: ${arrow.id} is drawn`);

    const svg = drawn.svg;
    // Colours: only the seven tokens (as `var(--token, <light value>)`) or none.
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

    // The managed upload check accepts the drawing as an image.
    const accepted = validateImageUpload({
      bytes: new TextEncoder().encode(svg),
      declaredType: "image/svg+xml",
    });
    assert.ok(accepted, `${name} passes the image upload check`);
  });
}

const HEAD = 'diagram: "2"\nkind: illustration\n';

test("the iso projection is implemented (DG-175; scripts/tests/illustration-iso.test.mjs)", () => {
  assert.deepEqual([...M.IMPLEMENTED_PROJECTIONS], ["flat", "iso"]);
  const result = check(
    `${HEAD}projection: iso\nelements:\n  - { id: a, type: tile, label: A, at: [0, 0, 0] }\n`,
  );
  assert.deepEqual(result.issues, []);
  assert.notEqual(M.cameraFor("iso"), null);
  assert.equal(M.ELEMENT_BOXES.iso, undefined);
  const drawn = M.renderIllustration(result.ast.illustration, { title: "x" });
  assert.match(drawn.svg, /data-part="a"/);
});

test("an off-grid point is a warning that names the nearest grid point", () => {
  const result = check(
    `${HEAD}projection: flat\nelements:\n  - { id: a, type: tile, label: A, at: [3, 13] }\n`,
  );
  assert.deepEqual(codes(result), ["off-grid"]);
  const [warning] = result.issues;
  assert.equal(warning.severity, "warning");
  assert.equal(warning.path, "elements[0].at");
  assert.match(warning.message, /\[0, 16\]/);
  // It is drawn at that point.
  const drawn = M.renderIllustration(result.ast.illustration, { title: "x" });
  assert.match(drawn.svg, /data-part="a"/);
});

test("a key of another element type is bad-element", () => {
  const result = check(
    `${HEAD}elements:\n  - { id: a, type: tile, label: A, radius: 32, at: [0, 0] }\n`,
  );
  assert.deepEqual(codes(result), ["bad-element"]);
  assert.equal(result.issues[0].severity, "error");
});

test("only one element, layer, segment or arrow is the subject", () => {
  const result = check(
    `${HEAD}elements:\n  - { id: a, type: tile, label: A, at: [0, 0], emphasis: subject }\n  - id: s\n    type: stack\n    at: [0, 160]\n    layers:\n      - { id: top, emphasis: subject }\n`,
  );
  assert.deepEqual(codes(result), ["too-many-subjects"]);
  assert.match(result.issues[0].message, /"a" already is/);
});

test("element, layer, segment and arrow ids share one space", () => {
  const result = check(
    `${HEAD}elements:\n  - { id: a, type: tile, label: A, at: [0, 0] }\n  - id: s\n    type: stack\n    at: [0, 160]\n    layers:\n      - { id: a }\n`,
  );
  assert.ok(codes(result).includes("duplicate-id"));
});

test("an arrow between overlapping shapes is reported by the compile, and the rest still draws", () => {
  const result = check(
    `${HEAD}elements:\n  - { id: a, type: card, at: [0, 0] }\n  - { id: b, type: card, at: [80, 48] }\narrows:\n  - a -> b\n`,
  );
  assert.deepEqual(codes(result), ["arrow-not-drawn"]);
  assert.equal(result.issues[0].severity, "warning");
  assert.equal(result.issues[0].path, "arrows[0]");
  assert.equal(result.spec.nodes[0].data.partCount, 2);
  assert.deepEqual(result.spec.nodes[0].data.arrowParts, {});
  // Written straight, the same arrow is still refused: the shapes overlap.
  const straight = check(
    `${HEAD}elements:\n  - { id: a, type: card, at: [0, 0] }\n  - { id: b, type: card, at: [80, 48] }\narrows:\n  - a -> b: { route: straight }\n`,
  );
  assert.deepEqual(codes(straight), ["arrow-not-drawn"]);
});

test("a story target names an element, an arrow or <element>#<layer or segment>", () => {
  const bad = check(
    `${fixture("anatomy")}\n`.replace(
      "targets: [product#infra]",
      "targets: [product#roof]",
    ),
  );
  assert.deepEqual(codes(bad), ["unknown-story-target"]);
  assert.match(bad.issues[0].message, /no layer or segment "roof"/);

  const anatomy = check(fixture("anatomy"));
  const story = M.resolveIllustrationStory(anatomy.ast, anatomy.spec);
  assert.deepEqual(
    story.steps.map((s) => s.parts?.figure),
    [["contract"], ["code"], ["data"], ["infra"]],
  );
  assert.deepEqual(story.steps[0].nodeIds, ["figure"]);

  const rag = check(fixture("rag-plain"));
  const ragStory = M.resolveIllustrationStory(rag.ast, rag.spec);
  assert.deepEqual(
    ragStory.steps.map((s) => s.parts?.figure),
    [
      ["user", "ask"],
      ["search", "vectors"],
      ["prompt", "llm"],
      ["respond", "answer"],
    ],
  );
  assert.deepEqual(ragStory.steps[3].callouts, [
    { at: "figure", text: "Every sentence points back to a source document." },
  ]);
});

test("the figure node never takes an element's id", () => {
  const result = check(
    `${HEAD}elements:\n  - { id: figure, type: tile, label: A, at: [0, 0] }\n`,
  );
  assert.deepEqual(result.issues, []);
  assert.equal(result.spec.nodes[0].id, "figure-2");
});

test("the illustration family stands the figure at the origin at its drawn size", async () => {
  const result = check(fixture("rag-plain"));
  const family = M.illustrationFamily;
  assert.equal(family.manual, "none");
  assert.equal(family.axes.direction, false);
  const scene = { nodes: result.spec.nodes, edges: [] };
  const sizes = family.measure(scene);
  const { width, height } = result.spec.nodes[0].data;
  assert.deepEqual(sizes.get("figure"), { width, height });
  const placed = await family.layout(scene, sizes);
  assert.deepEqual(placed.nodes[0].position, { x: 0, y: 0 });
  assert.equal(placed.nodes[0].width, width);
  assert.equal(placed.nodes[0].height, height);
  assert.deepEqual(placed.edges, []);
});

// Owner finding 2026-10-19 (whitepaper recreation): a hexagon's icon, a ring segment's icon, a
// caption's wrap width and the solid fills.
test("a hexagon draws its icon above its title, in paper on a solid fill", () => {
  const result = check(
    `${HEAD}elements:\n  - { id: h, type: hexagon, title: Data product, icon: acme-generic/gear, at: [96, 96], fill: ink }\n`,
  );
  assert.deepEqual(result.issues, []);
  const drawn = M.renderIllustration(result.ast.illustration, {
    title: "x",
    icons: lineIcon,
  });
  const part = drawn.svg.slice(drawn.svg.indexOf('data-part="h"'));
  assert.match(part, /class="icon"/, "the icon is drawn");
  assert.match(part, /fill="var\(--paper/, "its ink is paper on the ink fill");
  assert.ok(
    !/fill="var\(--ink,/.test(part.slice(part.indexOf("<text"))),
    "the title is not drawn in ink on the ink fill",
  );
});

test("a region refuses the solid fills; a card takes them", () => {
  const region = check(
    `${HEAD}elements:\n  - { id: r, type: region, at: [0, 0], fill: accent }\n`,
  );
  assert.deepEqual(codes(region), ["bad-element"]);
  const card = check(
    `${HEAD}elements:\n  - { id: c, type: card, title: C, at: [0, 0], fill: accent }\n`,
  );
  assert.deepEqual(card.issues, []);
});

test("a ring segment's icon is drawn outside the ring; an unknown one is unknown-icon", () => {
  const result = check(
    `${HEAD}elements:\n  - id: r\n    type: ring\n    at: [200, 200]\n    radius: 120\n    segments:\n      - { id: a, label: One, icon: acme-generic/gear }\n      - { id: b, label: Two }\n`,
  );
  assert.deepEqual(result.issues, []);
  const drawn = M.renderIllustration(result.ast.illustration, {
    title: "x",
    icons: lineIcon,
  });
  const a = drawn.svg.slice(drawn.svg.indexOf('data-part="a"'));
  assert.match(a.slice(0, a.indexOf('data-part="b"')), /class="icon"/);
  assert.ok(result.spec.nodes[0].data.icons.includes("acme-generic/gear"));
  const unknown = check(
    `${HEAD}elements:\n  - id: r\n    type: ring\n    at: [200, 200]\n    segments:\n      - { id: a, label: One, icon: acme-generic/no-such-icon }\n`,
  );
  assert.deepEqual(codes(unknown), ["unknown-icon"]);
  assert.equal(unknown.issues[0].path, "elements[0].segments[0].icon");
});

test("a caption with a width wraps into one text element per line", () => {
  const result = check(
    `${HEAD}elements:\n  - { id: c, type: caption, text: "Trusted secure domain-oriented contextual and LLM-ready data", at: [0, 0], width: 120 }\n`,
  );
  assert.deepEqual(result.issues, []);
  const drawn = M.renderIllustration(result.ast.illustration, { title: "x" });
  const part = drawn.svg.slice(drawn.svg.indexOf('data-part="c"'));
  const lines = part.split("<text").length - 1;
  assert.ok(lines >= 3, `wrapped into ${lines} lines`);
  assert.deepEqual(M.wrapText("one two three four", 1000), [
    "one two three four",
  ]);
  assert.deepEqual(M.wrapText("alpha beta gamma", 40), [
    "alpha",
    "beta",
    "gamma",
  ]);
});

test("an icon's <use> of its own defs is drawn in place; a use of nothing is refused", () => {
  const drawn = M.iconFromText(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 16 16"><defs><g id="a"><circle cx="8" cy="8" r="4" fill="#54565a"/></g></defs><use xlink:href="#a" x="2"/></svg>`,
    "use-test",
  );
  assert.equal(drawn.children.length, 1);
  assert.equal(drawn.children[0].attrs.transform, "translate(2 0)");
  assert.equal(drawn.children[0].children[0].children[0].name, "circle");
  assert.throws(
    () =>
      M.iconFromText(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><use href="#missing"/></svg>`,
        "gone",
      ),
    /cannot carry/,
  );
});

test("a tile with an empty label is its icon alone, filling a bare tile's box", () => {
  const result = check(
    `${HEAD}elements:\n  - { id: t, type: tile, label: "", icon: acme-generic/gear, at: [0, 0], size: [96, 48], frame: none }\n`,
  );
  assert.deepEqual(result.issues, []);
  const drawn = M.renderIllustration(result.ast.illustration, {
    title: "x",
    icons: lineIcon,
  });
  const part = drawn.svg.slice(drawn.svg.indexOf('data-part="t"'));
  assert.doesNotMatch(part.slice(0, part.indexOf("</g>")), /<text/);
  // 48 px wide, centred in the 96 px box: the icon scales its view box to 48 and starts at x 24.
  assert.match(part, /matrix\(\S+ 0 0 \S+ 24 0\)/);
  assert.doesNotMatch(part, /matrix\(\S+ 0 0 \S+ 36 12\)/);
});

test("on a dark surface, free text inside a light card keeps the ink token; a leader wraps at its width", () => {
  const result = check(
    `${HEAD}elements:\n  - { id: c, type: card, title: Inputs, at: [0, 0], size: [160, 96], fill: paper }\n  - { id: in, type: caption, text: Inside, at: [16, 64] }\n  - { id: out, type: caption, text: Outside, at: [16, 200] }\n  - { id: l, type: leader, for: c, at: [80, 0], to: [120, -40], text: "Metadata and business semantics", width: 80 }\n`,
  );
  assert.deepEqual(result.issues, []);
  const drawn = M.renderIllustration(result.ast.illustration, {
    title: "x",
    labelInk: "paper",
  });
  const part = (id) => {
    const from = drawn.svg.indexOf(`data-part="${id}"`);
    return drawn.svg.slice(from, drawn.svg.indexOf("</g>", from));
  };
  assert.match(part("in"), /var\(--ink,/);
  assert.match(part("out"), /var\(--paper,/);
  assert.ok(part("l").split("<text").length - 1 >= 2, "leader text wrapped");
  const boxes = M.lightBoxes(result.ast.illustration.elements);
  assert.equal(boxes.length, 1);
});
