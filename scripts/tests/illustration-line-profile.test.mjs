/**
 * DG-471 milestone 4, part a: the line look as `render` draws it under the line profile (RS-15
 * line look, rules 1, 2, 6, 8 and 9), and the audit's line rules. Faces are `paper` with the seams
 * in the face's own fill, outlines 1 px, thin lines 0.5 px; there is no plate rectangle and no
 * background; the plate is 5:4 and the figure takes 70 % of its width (60 to 75 % allowed),
 * centred, over every pose it declares; no floor grid or float unless asked for; one hero drawn
 * in the accent line (the default) or the dark line.
 *
 * These tests use only names the kit exported before the change: the line look is an option of
 * `render` and of the existing primitives, so against the kit before it they fail on their
 * assertions (the profile is ignored, nothing is refused), not on a missing import.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { flat, iso } from "../../src/illustration/kit/camera.mjs";
import {
  block,
  cube,
  floorGrid,
  label,
  leader,
  part,
  screen,
  slab,
  stage,
} from "../../src/illustration/kit/primitives.mjs";
import { render } from "../../src/illustration/kit/scene.mjs";
import {
  boxSolid,
  circleProfile,
  extrudeSolid,
  roundRectProfile,
} from "../../src/illustration/kit/solid.mjs";
import {
  geometry,
  parseSvg,
  rectOf,
  unionRect,
} from "../../src/illustration/kit/svg.mjs";
import { auditIllustration } from "../../src/illustration/authoring/audit-v1.mjs";
import { audit } from "../../.claude/skills/atlas-illustration/kit/audit.mjs";
import { computeModule } from "../../.claude/skills/atlas-illustration/kit/technical-parts.mjs";

const PROFILE = "atlas-line/1";
const cam = iso();
const LINE = { camera: cam, title: "Line figure", profile: PROFILE };

const figure = () => [
  block(cam, { id: "base", at: [0, 0, 0], size: [6, 4], height: 1, crease: 2 }),
  cube(cam, { id: "lid", at: [1, 1, 1], size: 2, emphasis: true }),
];

/** Every drawn shape's attributes, by the part it sits in. */
function shapesByPart(svg) {
  const out = {};
  for (const [, id, inner] of svg.matchAll(
    /<g data-part="([\w-]+)"[^>]*>([\s\S]*?)<\/g>/g,
  ))
    out[id] = [
      ...inner.matchAll(/<(path|rect|circle|line|polygon|ellipse)\b([^>]*)>/g),
    ].map(([, name, attrs]) => ({
      name,
      ...Object.fromEntries(
        [...attrs.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]),
      ),
    }));
  return out;
}

/** The screen rectangle the drawing covers, measured from the SVG itself. */
function drawnRect(svg) {
  let r = null;
  for (const s of geometry(parseSvg(svg)).shapes)
    for (const sp of s.subpaths) r = unionRect(r, rectOf(sp.pts));
  return r;
}

const inside = (r, [x, y, w, h]) =>
  r.x0 >= x && r.y0 >= y && r.x1 <= x + w && r.y1 <= y + h;

/** Both audits' findings, which must agree. */
async function findings(svg, meta) {
  const pure = auditIllustration(svg, { meta }).findings;
  const kit = (await audit(svg, { meta })).findings;
  assert.deepEqual(kit, pure, "the kit audit and the authoring audit agree");
  return pure;
}

const messages = (list, rule) =>
  list.filter((f) => f.rule === rule).map((f) => f.message);

test("a line figure's faces are paper, its seams in the face's fill, its outlines 1 px and its crease thin", () => {
  const { svg } = render(figure(), LINE);
  assert.doesNotMatch(svg, /--wash|--shade/);
  const parts = shapesByPart(svg);
  assert.deepEqual(Object.keys(parts).sort(), ["base", "lid"]);
  for (const [id, shapes] of Object.entries(parts))
    for (const s of shapes) {
      assert.ok(
        s.fill === "none" || s.fill.startsWith("var(--paper,"),
        `${id}: fill ${s.fill}`,
      );
      if (s["stroke-width"] === "0.75")
        assert.equal(s.stroke, s.fill, `${id}: a seam is stroked in its fill`);
      else assert.ok(["1", "0.5"].includes(s["stroke-width"]), `${id}`);
    }
  const outlines = (id) =>
    parts[id].filter((s) => s.fill === "none" && s["stroke-width"] === "1");
  assert.ok(outlines("lid").length > 0);
  assert.ok(outlines("lid").every((s) => s.stroke.startsWith("var(--accent,")));
  assert.ok(
    outlines("base").every((s) => s.stroke.startsWith("var(--ink-edge,")),
  );
  const crease = parts.base.filter((s) =>
    s.stroke.startsWith("var(--ink-mid,"),
  );
  assert.equal(crease.length, 1);
  assert.equal(crease[0]["stroke-width"], "0.5");
});

test("the plate is 5:4 with no background, and the figure takes 70 % of its width, centred", async () => {
  const { svg, meta } = render(figure(), LINE);
  const [x, y, w, h] = meta.viewBox;
  assert.equal(w * 4, h * 5);
  assert.match(svg, new RegExp(`width="${w}" height="${h}"`));
  assert.equal(meta.authoring.themeProfile, PROFILE);
  const r = drawnRect(svg);
  for (const s of geometry(parseSvg(svg)).shapes) {
    const b = rectOf(s.subpaths.flatMap((sp) => sp.pts));
    assert.ok(!(b.x0 <= x && b.y0 <= y && b.x1 >= x + w && b.y1 >= y + h));
  }
  const share = (r.x1 - r.x0 + 2) / w;
  assert.ok(Math.abs(share - 0.7) < 0.02, `share ${share}`);
  assert.ok(Math.abs((r.x0 + r.x1) / 2 - (x + w / 2)) <= 1.5);
  assert.ok(Math.abs((r.y0 + r.y1) / 2 - (y + h / 2)) <= 1.5);
  assert.deepEqual(await findings(svg, meta), []);
  for (const fit of [0.6, 0.75]) {
    const out = render(figure(), { ...LINE, fit });
    const d = drawnRect(out.svg);
    const s = (d.x1 - d.x0 + 2) / out.meta.viewBox[2];
    assert.ok(
      s >= 0.6 && s <= 0.75 && Math.abs(s - fit) < 0.02,
      `${fit}: ${s}`,
    );
    assert.deepEqual(await findings(out.svg, out.meta), []);
  }
  for (const fit of [0.59, 0.76, "0.7"])
    assert.throws(() => render(figure(), { ...LINE, fit }), {
      message: `render: fit must be 0.6 to 0.75 (the figure's share of the plate width), not ${JSON.stringify(fit)}`,
    });
});

test("the fit runs over every declared pose, so a moved part stays inside the plate", () => {
  const rest = render(figure(), LINE);
  const posed = render(figure(), { ...LINE, poses: [{ lid: [0, 0, 96] }] });
  // The lid moved 96 world px up (6 levels), drawn as its own figure.
  const moved = render(
    [
      block(cam, {
        id: "base",
        at: [0, 0, 0],
        size: [6, 4],
        height: 1,
        crease: 2,
      }),
      cube(cam, { id: "lid", at: [1, 1, 7], size: 2, emphasis: true }),
    ],
    LINE,
  );
  const r = drawnRect(moved.svg);
  assert.ok(
    inside(r, posed.meta.viewBox),
    "the moved pose fits the posed plate",
  );
  assert.ok(!inside(r, rest.meta.viewBox), "and would not fit the rest plate");
  assert.equal(posed.meta.viewBox[2] * 4, posed.meta.viewBox[3] * 5);
  assert.throws(
    () => render(figure(), { ...LINE, poses: [{ hinge: [0, 0, 8] }] }),
    {
      message: 'render: pose 0 names an unknown part "hinge"',
    },
  );
  assert.throws(() => render(figure(), { ...LINE, poses: [{ lid: [0, 8] }] }), {
    message: 'render: pose 0 moves "lid" by [0,8], not [dx, dy, dz]',
  });
});

test("under the line profile a stage has no floor grid and no float unless asked for; the grid stays available", () => {
  const floor = { at: [0, 0, 0], size: [6, 4] };
  const plain = stage(cam, {
    id: "scene",
    parts: figure(),
    floor,
    profile: PROFILE,
  });
  assert.equal(plain.length, 1);
  assert.equal(plain[0].hover, "none");
  const gridded = stage(cam, {
    id: "scene",
    parts: figure(),
    floor,
    profile: PROFILE,
    grid: {},
    float: true,
  });
  assert.deepEqual(
    gridded.map((p) => p.role),
    ["decor", "group"],
  );
  assert.equal(gridded[1].hover, "float");
  // Without the profile the stage is as it was: a grid and a float.
  const shaded = stage(cam, { id: "scene", parts: figure().slice(1), floor });
  assert.deepEqual(
    shaded.map((p) => [p.role, p.hover]),
    [
      ["decor", "none"],
      ["group", "float"],
    ],
  );
  const { svg, meta } = render(plain, LINE);
  assert.equal(meta.parts.find((p) => p.id === "scene").hover, undefined);
  assert.doesNotMatch(svg, /data-role="decor"/);
});

test("a stage built without the line profile is refused under it for the grid and float it added unasked", () => {
  const floor = { at: [0, 0, 0], size: [6, 4] };
  assert.throws(
    () => render(stage(cam, { id: "scene", parts: figure(), floor }), LINE),
    {
      message:
        'render: part "scene-grid" is a floor grid its stage added unasked: a line figure stands on nothing (build the stage with profile "atlas-line/1", and grid: {} to keep the grid)',
    },
  );
  assert.throws(
    () =>
      render(
        stage(cam, { id: "scene", parts: figure(), floor, grid: false }),
        LINE,
      ),
    {
      message:
        'render: part "scene" floats on hover because its stage was built without the line profile: a line figure floats only when asked (build the stage with profile "atlas-line/1", and float: true to keep the float)',
    },
  );
  // Asked for in so many words, the grid and the float are drawn.
  const asked = render(
    stage(cam, {
      id: "scene",
      parts: figure(),
      floor,
      grid: {},
      float: true,
    }),
    LINE,
  );
  assert.equal(asked.meta.parts.find((p) => p.id === "scene").hover, "float");
  assert.match(asked.svg, /data-part="scene-grid" data-role="decor"/);
  const still = render(
    stage(cam, {
      id: "scene",
      parts: figure(),
      floor,
      grid: false,
      float: false,
    }),
    LINE,
  );
  assert.equal(still.meta.parts.find((p) => p.id === "scene").hover, undefined);
  // The shaded stage draws as it did: the same parts, rendered without the profile.
  const shaded = render(
    stage(cam, { id: "scene", parts: figure().slice(1), floor }),
    {
      camera: cam,
      title: "Shaded",
    },
  );
  assert.deepEqual(
    shaded.meta.parts.map((p) => [p.id, p.hover ?? null]),
    [
      ["scene-grid", null],
      ["scene", "float"],
      ["lid", "lift"],
    ],
  );
});

test("the hero is drawn in the accent line by default, the dark line, or as a solid accent part", () => {
  const accent = render(figure(), LINE);
  assert.equal(accent.meta.line.hero, "accent-line");
  const dark = render(figure(), { ...LINE, hero: "dark-line" });
  assert.equal(dark.meta.line.hero, "dark-line");
  const outlines = shapesByPart(dark.svg).lid.filter(
    (s) => s.fill === "none" && s["stroke-width"] === "1",
  );
  assert.ok(outlines.length > 0);
  assert.ok(outlines.every((s) => s.stroke.startsWith("var(--ink,")));
  // DG-471 milestone 4b: the solid accent part is drawn now that the side tone exists.
  const solid = render(figure(), { ...LINE, hero: "solid-accent" });
  assert.equal(solid.meta.line.hero, "solid-accent");
  assert.throws(() => render(figure(), { ...LINE, hero: "glow" }), {
    message:
      'render: unknown hero drawing "glow": use accent-line, dark-line or solid-accent',
  });
});

const TOP = "var(--accent, #4F5A00)";
const SIDE = "var(--accent-side, #3E4700)";
const withoutPart = (svg, id) =>
  svg.replace(new RegExp(`<g data-part="${id}"[^>]*>[\\s\\S]*?</g>`), "");
const ys = (d) => [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => +m[2]);

test("a solid accent hero fills its tops accent and its sides accent-side, outlined 1 px in accent-side; every other part is unchanged", async () => {
  const solid = render(figure(), { ...LINE, hero: "solid-accent" });
  const plain = render(figure(), LINE);
  assert.equal(SIDE, "var(--accent-side, #3E4700)");
  assert.doesNotMatch(solid.svg, /--wash|--shade/);
  assert.equal(withoutPart(solid.svg, "lid"), withoutPart(plain.svg, "lid"));
  assert.notEqual(withoutPart(solid.svg, "lid"), solid.svg);
  const lid = shapesByPart(solid.svg).lid;
  const tops = lid.filter((s) => s.fill === TOP);
  const sides = lid.filter((s) => s.fill === SIDE);
  const outlines = lid.filter((s) => s.fill === "none");
  assert.equal(tops.length, 1);
  assert.equal(sides.length, 1);
  assert.equal(lid.length, tops.length + sides.length + outlines.length);
  for (const s of [...tops, ...sides]) {
    assert.equal(s["stroke-width"], "0.75");
    assert.equal(s.stroke, s.fill, "a seam is stroked in its face's fill");
  }
  assert.ok(outlines.length > 0);
  for (const s of outlines) {
    assert.equal(s["stroke-width"], "1");
    assert.equal(s.stroke, SIDE);
  }
  // The accent face is the top: it starts and ends above the sides.
  assert.ok(Math.min(...ys(tops[0].d)) < Math.min(...ys(sides[0].d)));
  assert.ok(Math.max(...ys(tops[0].d)) < Math.max(...ys(sides[0].d)));
  assert.deepEqual(await findings(solid.svg, solid.meta), []);
});

test("under the line profile render refuses a part whose elements changed after it was built; a shaded render keeps them", () => {
  // The figure without its crease: every part is drawn when it is built.
  const plainFigure = () => [
    block(cam, { id: "base", at: [0, 0, 0], size: [6, 4], height: 1 }),
    cube(cam, { id: "lid", at: [1, 1, 1], size: 2, emphasis: true }),
  ];
  const message =
    'render: part "lid" has elements its solids do not draw: the line profile draws a part again from its solids, so elements added or changed after it was built would be lost (leave its elements as built, or keep a shaded profile)';
  const added = plainFigure();
  added[1].elements.push({ ...added[1].elements[0] });
  assert.throws(() => render(added, LINE), { message });
  const dropped = plainFigure();
  dropped[1].elements = dropped[1].elements.slice(1);
  assert.throws(() => render(dropped, LINE), { message });
  // A creased part still waiting for its crease has no elements yet; one given elements instead.
  const parts = figure();
  Object.defineProperty(parts[0], "elements", { value: [], enumerable: true });
  assert.throws(() => render(parts, LINE), {
    message: message.replace('"lid"', '"base"'),
  });
  assert.doesNotThrow(() => render(plainFigure(), LINE));
  const shaded = render(added, { camera: cam, title: "Shaded" });
  const once = render(plainFigure(), { camera: cam, title: "Shaded" });
  assert.ok(shaded.svg.length > once.svg.length, "the added element is drawn");
});

test("a line figure has exactly one hero, or one family of identical parts", async () => {
  assert.throws(
    () => render([cube(cam, { id: "a", at: [0, 0, 0], size: 2 })], LINE),
    {
      message:
        "render: a line figure needs one hero: give one part, or one family of identical parts, the accent slot",
    },
  );
  assert.throws(
    () =>
      render(
        [
          cube(cam, { id: "a", at: [0, 0, 0], size: 2, emphasis: true }),
          cube(cam, { id: "b", at: [3, 0, 0], size: 1, emphasis: true }),
        ],
        LINE,
      ),
    {
      message:
        'render: a line figure has one hero, or one family of identical parts: "a", "b" are not the same part',
    },
  );
  const family = render(
    [
      cube(cam, { id: "a", at: [0, 0, 0], size: 2, emphasis: true }),
      cube(cam, { id: "b", at: [3, 0, 0], size: 2, emphasis: true }),
      cube(cam, { id: "c", at: [0, 3, 0], size: 1 }),
    ],
    LINE,
  );
  assert.deepEqual(family.meta.slots.accent, ["a", "b"]);
  assert.deepEqual(await findings(family.svg, family.meta), []);
});

test("a family of identical rounded parts at irregular offsets is drawn identically", async () => {
  // DG-472: three keys with exact arcs, apart by 9.3 and 17.7 world pixels (no whole cell):
  // every member is drawn as the first one, moved, so the audit reads one family.
  const key = (id, x, y) =>
    part(cam, {
      id,
      role: "prop",
      slot: "accent",
      arcs: true,
      solids: [
        extrudeSolid(roundRectProfile(x, y, 30, 22, 6), "z", 0, 9.3, {
          smooth: true,
        }),
      ],
    });
  const keys = [key("k1", 0, 0), key("k2", 39.3, 9.3), key("k3", 87, 17.7)];
  const family = render(keys, LINE);
  assert.deepEqual(family.meta.slots.accent, ["k1", "k2", "k3"]);
  assert.match(family.svg, /A\d/, "the keys are drawn with exact arcs");
  assert.deepEqual(await findings(family.svg, family.meta), []);
});

test("a family member authored another way is drawn as itself, and the audit refuses the family", async () => {
  // DG-472: two keys from the same rounded profile, one with smooth sides and one without. The
  // second is not drawn as the first one's copy, so the audit sees two different parts.
  const key = (id, x, smooth) =>
    part(cam, {
      id,
      role: "prop",
      slot: "accent",
      arcs: true,
      solids: [
        extrudeSolid(roundRectProfile(x, 0, 30, 22, 6), "z", 0, 9, {
          smooth,
        }),
      ],
    });
  const alone = render([key("k2", 60, false)], LINE).svg;
  const family = render([key("k1", 0, true), key("k2", 60, false)], LINE);
  assert.deepEqual(
    shapesByPart(family.svg).k2.map((s) => s.d),
    shapesByPart(alone).k2.map((s) => s.d),
    "k2 is drawn as it is drawn alone",
  );
  assert.deepEqual(messages(await findings(family.svg, family.meta), "hero"), [
    'a line figure has one hero, or one family of identical parts: "k1", "k2" are not the same part',
  ]);
});

test("more than 16 solids needs dense: true", async () => {
  const many = () => [
    cube(cam, { id: "hero", at: [0, 0, 0], size: 2, emphasis: true }),
    ...Array.from({ length: 17 }, (_, i) =>
      cube(cam, {
        id: `c${i}`,
        at: [3 + (i % 6), Math.floor(i / 6), 0],
        size: 1,
      }),
    ),
  ];
  assert.throws(() => render(many(), LINE), {
    message:
      "render: 18 solids is more than 16: a line figure that dense must say so (dense: true)",
  });
  const dense = render(many(), { ...LINE, dense: true });
  assert.equal(dense.meta.line.dense, true);
  assert.equal(dense.meta.line.solids, 18);
  assert.deepEqual(
    messages(await findings(dense.svg, dense.meta), "dense"),
    [],
  );
  const meta = { ...dense.meta, line: { ...dense.meta.line, dense: false } };
  assert.deepEqual(messages(await findings(dense.svg, meta), "dense"), [
    "18 solids is more than 16 and the sidecar does not say the figure is dense",
  ]);
});

test("a line figure stays wordless and plain: labels, face details, textures, hand-drawn and technical parts are refused", () => {
  const hero = () =>
    cube(cam, { id: "hero", at: [0, 0, 0], size: 2, emphasis: true });
  assert.throws(
    () =>
      render(
        [hero(), label(cam, { id: "note", at: [0, 0, 0], text: "x" })],
        LINE,
      ),
    { message: 'render: part "note" is a label: a line figure stays wordless' },
  );
  assert.throws(
    () =>
      render(
        [screen(cam, { id: "s", at: [0, 0], size: [3, 2], emphasis: true })],
        LINE,
      ),
    {
      message:
        'a line figure carries no "screen" face detail: it stays wordless and its faces plain',
    },
  );
  const details = {
    text: { text: [4, 4, 20] },
    bars: { bars: [4, 4, 20, 10], values: [0.5, 1] },
    spark: { spark: [4, 4, 20, 10], values: [0.5, 1] },
    grille: { grille: [4, 4, 20, 10] },
    ports: { ports: [4, 4], count: 2 },
  };
  for (const [kind, detail] of Object.entries(details))
    assert.throws(
      () =>
        render(
          [
            hero(),
            block(cam, {
              id: "box",
              at: [3, 0, 0],
              size: [3, 2],
              details: { left: [detail] },
            }),
          ],
          LINE,
        ),
      {
        message: `a line figure carries no "${kind}" face detail: it stays wordless and its faces plain`,
      },
      kind,
    );
  assert.throws(
    () =>
      render(
        [
          hero(),
          leader(cam, {
            id: "call",
            from: [0, 0, 0],
            offset: [40, -20],
            text: "x",
          }),
        ],
        LINE,
      ),
    { message: 'render: part "call" is a label: a line figure stays wordless' },
  );
  const grid = () =>
    floorGrid(cam, { id: "grid", at: [-2, -2, 0], size: [8, 8] });
  for (const tone of ["wash", "shade"]) {
    const decor = grid();
    decor.elements[0].attrs.fill = `var(--${tone}, #000000)`;
    assert.throws(() => render([decor, hero()], LINE), {
      message: `render: decor part "grid" is filled with ${tone}: a line figure has no wash or shade fill, its decor included`,
    });
  }
  assert.match(render([grid(), hero()], LINE).svg, /data-part="grid"/);
  assert.throws(
    () =>
      render(
        [
          hero(),
          slab(cam, { id: "deck", at: [3, 0], size: [3, 2], texture: true }),
        ],
        LINE,
      ),
    {
      message: `render: part "deck" carries a texture: a line figure's faces stay plain`,
    },
  );
  // Technical parts are drawn from elements (and need the iso camera): the profile refuses them.
  assert.throws(
    () =>
      render(
        [computeModule(cam, { id: "module", at: [0, 0, 0] }), hero()],
        LINE,
      ),
    {
      message:
        'render: part "module" is drawn from elements, not solids: the line profile draws again only parts built from solids (technical parts and hand-drawn elements keep a shaded profile)',
    },
  );
  assert.throws(() => render([], { ...LINE, camera: flat() }), {
    message:
      "render: the line profile draws solids, which need a 3D camera such as iso",
  });
});

test("render refuses a profile outside the registered ones instead of drawing it shaded", () => {
  const parts = () => [cube(cam, { id: "a", at: [0, 0, 0], size: 2 })];
  for (const profile of ["atlas-lnie/1", "", null])
    assert.throws(
      () => render(parts(), { camera: cam, title: "Typo", profile }),
      {
        message: `render: unknown profile ${JSON.stringify(profile)}: use atlas-legacy/1, atlas-brand/1, atlas-line/1, or leave it out`,
      },
      String(profile),
    );
  const plain = render(parts(), { camera: cam, title: "Typo" });
  for (const profile of ["atlas-legacy/1", "atlas-brand/1"])
    assert.equal(
      render(parts(), { camera: cam, title: "Typo", profile }).svg,
      plain.svg,
      profile,
    );
});

test("without the line profile render is unchanged: its line options are refused and a deferred crease is never dropped", () => {
  const { svg } = render([cube(cam, { id: "a", at: [0, 0, 0], size: 2 })], {
    camera: cam,
    title: "Shaded",
  });
  assert.doesNotMatch(svg, /ink-edge|ink-mid/);
  assert.throws(
    () =>
      render([cube(cam, { id: "a", at: [0, 0, 0], size: 2 })], {
        camera: cam,
        title: "Shaded",
        hero: "dark-line",
      }),
    {
      message:
        'render: "hero" is a line profile option: pass profile "atlas-line/1" with it',
    },
  );
  assert.throws(() => render(figure(), { camera: cam, title: "Shaded" }), {
    message:
      'part base: a crease is drawn only under the line profile, which takes the object\'s box from the whole figure: render it with profile "atlas-line/1", or pass profile and object to draw it here',
  });
});

test("render derives the crease's object box from the whole figure, and a part that gives one must give the same", () => {
  const parts = figure();
  const object = [0, 1, 2, 3, 4, 5].map((i) =>
    (i < 3 ? Math.min : Math.max)(...parts.map((p) => p.box[i])),
  );
  const given = (box) => [
    block(cam, {
      id: "base",
      at: [0, 0, 0],
      size: [6, 4],
      height: 1,
      crease: 2,
      profile: PROFILE,
      object: box,
    }),
    cube(cam, { id: "lid", at: [1, 1, 1], size: 2, emphasis: true }),
  ];
  assert.equal(render(given(object), LINE).svg, render(figure(), LINE).svg);
  const wide = [...object.slice(0, 3), object[3], object[4] + 8, object[5]];
  assert.throws(() => render(given(wide), LINE), {
    message: `render: part "base" gives object ${JSON.stringify(wide)}, but the figure's box is ${JSON.stringify(object)}: under render the object box is the whole figure's, so leave it out or give the same box`,
  });
});

test("the crease's thin rule is measured at the plate width the figure is drawn at", () => {
  const parts = () => [
    part(cam, {
      id: "big",
      role: "prop",
      slot: "accent",
      solids: [boxSolid([0, 0, 0, 250, 120, 40])],
    }),
    part(cam, {
      id: "small",
      role: "prop",
      solids: [boxSolid([10, 10, 40, 15.5, 15.5, 44], { crease: 2.5 })],
    }),
  ];
  const wide = render(parts(), LINE);
  assert.deepEqual(wide.meta.viewBox.slice(2), [460, 368]);
  assert.match(wide.svg, /width="460" height="368"/);
  assert.throws(() => render(parts(), { ...LINE, plateWidth: 320 }), {
    message:
      "a thin solid carries no crease: its shorter top side is drawn 3.83 px, under 4",
  });
  // The same plate drawn 320 px wide, without the small crease.
  const narrow = render(
    [
      parts()[0],
      part(cam, {
        id: "small",
        role: "prop",
        solids: [boxSolid([10, 10, 40, 15.5, 15.5, 44])],
      }),
    ],
    { ...LINE, plateWidth: 320 },
  );
  assert.match(
    narrow.svg,
    /viewBox="[-\d]+ [-\d]+ 460 368" width="320" height="256"/,
  );
  assert.throws(() => render(parts(), { ...LINE, plateWidth: 321 }), {
    message:
      "render: plateWidth must be a whole number of pixels divisible by 5, not 321",
  });
});

test("profiles with exact curves are immutable, since their arcs are keyed on the array", () => {
  for (const profile of [
    circleProfile(0, 0, 10),
    roundRectProfile(0, 0, 40, 20, 4),
  ]) {
    assert.ok(Object.isFrozen(profile));
    assert.ok(profile.every((p) => Object.isFrozen(p)));
    assert.throws(() => profile.push([0, 0]), TypeError);
    assert.throws(() => {
      profile[0][0] = 99;
    }, TypeError);
  }
});

test("both audits refuse the three line tones outside the line profile and accept them under it", async () => {
  const { svg, meta } = render(figure(), LINE);
  const mark = `<path d="M0 0L8 8" stroke="var(--ink-mark, #000000)" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
  const marked = svg.replace("</g>", `${mark}</g>`);
  assert.deepEqual(messages(await findings(marked, meta), "colour"), []);
  const tones = [
    ...new Set(marked.match(/var\(--ink-(edge|mid|mark), #[0-9A-Fa-f]+\)/g)),
  ];
  assert.equal(tones.length, 3);
  for (const authoring of [
    undefined,
    { themeProfile: "atlas-brand/1" },
    { themeProfile: "atlas-legacy/1" },
  ]) {
    const shaded = { ...meta, authoring };
    const refused = messages(await findings(marked, shaded), "colour");
    for (const tone of tones)
      assert.ok(
        refused.includes(
          `stroke="${tone}" on <path> is not a token (use var(--ink) and the other contract tokens)`,
        ),
        `${tone} under ${authoring?.themeProfile}`,
      );
  }
});

test("a mark on a solid accent hero's face keeps its own fill in every hero drawing; a paper face is still refused", async () => {
  const dotted = () => [
    block(cam, {
      id: "base",
      at: [0, 0, 0],
      size: [6, 4],
      height: 1,
      crease: 2,
    }),
    cube(cam, {
      id: "lid",
      at: [1, 1, 1],
      size: 2,
      emphasis: true,
      details: { right: [{ circle: [0.5, 0.5, 0.12], fill: "ink" }] },
    }),
  ];
  const INK = "var(--ink, #414853)";
  for (const hero of ["accent-line", "dark-line", "solid-accent"]) {
    const { svg, meta } = render(dotted(), { ...LINE, hero });
    const dot = shapesByPart(svg).lid.filter((s) => s.fill === INK);
    assert.equal(dot.length, 1, `${hero}: the dot is drawn in ink`);
    assert.equal(dot[0].stroke, undefined, `${hero}: a mark is no face`);
    assert.deepEqual(messages(await findings(svg, meta), "hero"), [], hero);
  }
  const { svg, meta } = render(dotted(), { ...LINE, hero: "solid-accent" });
  const PAPER = "var(--paper, #FFFFFF)";
  const face = (tone) => `fill="${tone}" stroke="${tone}"`;
  assert.deepEqual(
    messages(await findings(svg.replace(face(TOP), face(PAPER)), meta), "hero"),
    [
      "fill paper on <path> in the hero: hero drawing solid-accent fills its tops accent and its sides accent-side",
      "the hero has no face filled accent: hero drawing solid-accent fills its tops accent and its sides accent-side",
    ],
  );
});

test("both audits refuse accent-side outside the line profile, like the line tones, and accept it under it", async () => {
  const { svg, meta } = render(figure(), { ...LINE, hero: "solid-accent" });
  assert.deepEqual(messages(await findings(svg, meta), "colour"), []);
  for (const authoring of [
    undefined,
    { themeProfile: "atlas-brand/1" },
    { themeProfile: "atlas-legacy/1" },
  ]) {
    const refused = messages(
      await findings(svg, { ...meta, authoring }),
      "colour",
    );
    for (const key of ["fill", "stroke"])
      assert.ok(
        refused.includes(
          `${key}="${SIDE}" on <path> is not a token (use var(--ink) and the other contract tokens)`,
        ),
        `${key} under ${authoring?.themeProfile}`,
      );
  }
});

test("under the line profile both audits check a solid accent hero's tints: tops accent, sides accent-side, nothing else tinted", async () => {
  const { svg, meta } = render(figure(), { ...LINE, hero: "solid-accent" });
  const SPEC =
    "hero drawing solid-accent fills its tops accent and its sides accent-side";
  const face = (tone) => `fill="${tone}" stroke="${tone}"`;
  const PAPER = "var(--paper, #FFFFFF)";
  const hero = async (text, m = meta) =>
    messages(await findings(text, m), "hero");
  assert.deepEqual(await hero(svg), []);
  // A hero face left paper, or both faces one tone.
  assert.deepEqual(await hero(svg.replace(face(SIDE), face(PAPER))), [
    `fill paper on <path> in the hero: ${SPEC}`,
    `the hero has no face filled accent-side: ${SPEC}`,
  ]);
  // A hero face left paper and drawn without its seam is no less a face left paper: refused,
  // though the hero's other solid keeps a face in each tone (a two-solid hero).
  const stacked = render(
    [
      figure()[0],
      part(cam, {
        id: "lid",
        role: "prop",
        hover: "none",
        slot: "accent",
        solids: [
          boxSolid([32, 32, 16, 96, 96, 32]),
          boxSolid([48, 48, 32, 80, 80, 48]),
        ],
      }),
    ],
    { ...LINE, hero: "solid-accent" },
  );
  assert.deepEqual(await hero(stacked.svg, stacked.meta), []);
  for (const tone of [TOP, SIDE]) {
    const seamed = `${face(tone)} stroke-width="0.75"`;
    assert.equal(stacked.svg.split(seamed).length, 3, "two faces in the tone");
    assert.deepEqual(
      await hero(stacked.svg.replace(seamed, `fill="${PAPER}"`), stacked.meta),
      [`fill paper on <path> in the hero: ${SPEC}`],
    );
  }
  assert.deepEqual(await hero(svg.replace(face(SIDE), face(TOP))), [
    `the hero has no face filled accent-side: ${SPEC}`,
  ]);
  assert.deepEqual(await hero(svg.replace(face(TOP), face(SIDE))), [
    `the hero has no face filled accent: ${SPEC}`,
  ]);
  // A tint outside the hero.
  for (const [tone, name] of [
    [TOP, "accent"],
    [SIDE, "accent-side"],
  ])
    assert.deepEqual(await hero(svg.replace(face(PAPER), face(tone))), [
      `fill ${name} on <path> outside the hero: only a solid accent hero's faces are tinted`,
    ]);
  // The outline in the side tone.
  assert.deepEqual(
    await hero(
      svg.replace(
        `fill="none" stroke="${SIDE}" stroke-width="1"`,
        `fill="none" stroke="${TOP}" stroke-width="1"`,
      ),
    ),
    [
      "the hero's outline is accent, not accent-side (hero drawing solid-accent)",
    ],
  );
  // A hero drawing without faces leaves the hero paper.
  assert.deepEqual(
    await hero(svg, { ...meta, line: { ...meta.line, hero: "accent-line" } }),
    [
      "the hero's outline is accent-side, not accent (hero drawing accent-line)",
      "fill accent on <path> in the hero: hero drawing accent-line fills nothing accent or accent-side; only a solid accent hero is tinted",
      "fill accent-side on <path> in the hero: hero drawing accent-line fills nothing accent or accent-side; only a solid accent hero is tinted",
    ],
  );
  // Wash and shade stay refused by the face rule, the hero's included.
  const washed = await findings(
    svg.replace(face(TOP), face("var(--wash)")),
    meta,
  );
  assert.ok(
    messages(washed, "line-look").includes(
      "fill wash on <path>: a line figure's faces are paper, with no wash or shade",
    ),
  );
  assert.deepEqual(messages(washed, "hero"), [
    `the hero has no face filled accent: ${SPEC}`,
  ]);
  // Still one hero, or one family of identical parts.
  assert.ok(
    (
      await hero(
        svg.replace(
          'data-part="base" data-role="prop"',
          'data-part="base" data-role="prop" data-slot="accent"',
        ),
      )
    ).includes(
      'a line figure has one hero, or one family of identical parts: "base", "lid" are not the same part',
    ),
  );
});

test("both audits report a sidecar themeProfile outside the registered profiles", async () => {
  const { svg, meta } = render(
    [cube(cam, { id: "a", at: [0, 0, 0], size: 2 })],
    {
      camera: cam,
      title: "Shaded",
    },
  );
  const found = await findings(svg, {
    ...meta,
    authoring: { themeProfile: "atlas-shaded/1" },
  });
  assert.deepEqual(
    found.filter((f) => f.rule === "meta"),
    [
      {
        rule: "meta",
        part: null,
        message:
          'sidecar themeProfile "atlas-shaded/1" is not a registered profile (atlas-legacy/1, atlas-brand/1, atlas-line/1)',
      },
    ],
  );
  for (const themeProfile of ["atlas-legacy/1", "atlas-brand/1"])
    assert.deepEqual(
      messages(
        await findings(svg, { ...meta, authoring: { themeProfile } }),
        "meta",
      ),
      [],
    );
});

test("under the line profile both audits refuse words, wash and shade, stray weights and label parts", async () => {
  const { svg, meta } = render(figure(), LINE);
  const text = await findings(
    svg.replace("</g>", '<text x="0" y="0" fill="var(--ink)">x</text></g>'),
    meta,
  );
  assert.ok(
    messages(text, "line-look").includes(
      "<text> in a line figure: it stays wordless",
    ),
  );
  const wash = await findings(
    svg.replace(/fill="var\(--paper, #[0-9A-F]+\)"/, 'fill="var(--wash)"'),
    meta,
  );
  assert.ok(
    messages(wash, "line-look").includes(
      "fill wash on <path>: a line figure's faces are paper, with no wash or shade",
    ),
  );
  assert.ok(
    messages(wash, "line-look").includes(
      "stroke-width 0.75 on <path> in a line figure: outlines are 1 px and thin lines 0.5 px; 0.75 is only a seam, stroked in its face's fill",
    ),
  );
  const heavy = await findings(
    svg.replace('stroke-width="1"', 'stroke-width="1.5"'),
    meta,
  );
  assert.ok(
    messages(heavy, "line-look").includes(
      "stroke-width 1.5 on <path> in a line figure: outlines are 1 px and thin lines 0.5 px; 0.75 is only a seam, stroked in its face's fill",
    ),
  );
  const labelled = await findings(
    svg.replace(
      'data-part="base" data-role="prop"',
      'data-part="base" data-role="label"',
    ),
    meta,
  );
  assert.ok(
    labelled.some(
      (f) =>
        f.rule === "line-look" &&
        f.part === "base" &&
        f.message === "a label part in a line figure: it stays wordless",
    ),
  );
  // The decor too: the floor grid has no fill, so a wash or shade fill in it is refused.
  const gridded = render(
    stage(cam, {
      id: "scene",
      parts: figure(),
      floor: { at: [0, 0, 0], size: [6, 4] },
      profile: PROFILE,
      grid: {},
    }),
    LINE,
  );
  assert.deepEqual(await findings(gridded.svg, gridded.meta), []);
  for (const tone of ["wash", "shade"]) {
    const decor = await findings(
      gridded.svg.replace(
        /(<path class="grid"[^>]*?) fill="none"/,
        `$1 fill="var(--${tone})"`,
      ),
      gridded.meta,
    );
    assert.deepEqual(
      decor.map((f) => [f.rule, f.part, f.message]),
      [
        [
          "line-look",
          "scene-grid",
          `fill ${tone} on <path>: a line figure's faces are paper, with no wash or shade`,
        ],
      ],
    );
  }
  // The same drawings pass the shaded audit's own rules untouched by the line rules.
  const shaded = { ...meta, authoring: undefined };
  assert.deepEqual(
    messages(
      await findings(
        svg.replace('stroke-width="1"', 'stroke-width="1.5"'),
        shaded,
      ),
      "line-look",
    ),
    [],
  );
});

test("under the line profile both audits check the hero, the plate and the line record", async () => {
  const { svg, meta } = render(figure(), LINE);
  const [x, y, w, h] = meta.viewBox;
  const noHero = await findings(svg.replace(' data-slot="accent"', ""), meta);
  assert.ok(
    messages(noHero, "hero").includes(
      "a line figure has no hero: one part, or one family of identical parts, takes the accent slot",
    ),
  );
  const twoHeroes = await findings(
    svg.replace(
      'data-part="base" data-role="prop"',
      'data-part="base" data-role="prop" data-slot="accent"',
    ),
    meta,
  );
  assert.ok(
    messages(twoHeroes, "hero").includes(
      'a line figure has one hero, or one family of identical parts: "base", "lid" are not the same part',
    ),
  );
  const darkMeta = { ...meta, line: { ...meta.line, hero: "dark-line" } };
  assert.ok(
    messages(await findings(svg, darkMeta), "hero").includes(
      "the hero's outline is accent, not ink (hero drawing dark-line)",
    ),
  );
  const tall = await findings(
    svg.replace(
      `viewBox="${x} ${y} ${w} ${h}"`,
      `viewBox="${x} ${y} ${w} ${h + 10}"`,
    ),
    meta,
  );
  assert.ok(
    messages(tall, "plate").includes(
      `viewBox "${x} ${y} ${w} ${h + 10}" at ${w} x ${h} is not the 5:4 plate`,
    ),
  );
  const background = await findings(
    svg.replace(
      "</g>",
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="var(--paper)"/></g>`,
    ),
    meta,
  );
  assert.ok(
    messages(background, "plate").includes(
      "<rect> covers the whole plate: a line figure has no background",
    ),
  );
  const b = meta.line.bounds;
  const wide = await findings(svg, {
    ...meta,
    line: { ...meta.line, bounds: [x + w * 0.1, b[1], w * 0.8, b[3]] },
  });
  assert.ok(
    messages(wide, "plate").includes(
      "the figure takes 80.0 % of the plate width; it must take 60 to 75 %",
    ),
  );
  const off = await findings(svg, {
    ...meta,
    line: { ...meta.line, bounds: [b[0] + 20, b[1], b[2], b[3]] },
  });
  assert.ok(
    messages(off, "plate").includes("the figure is not centred on the plate"),
  );
  assert.ok(
    messages(off, "plate").includes(
      "the drawing reaches outside its recorded bounds",
    ),
  );
  assert.ok(
    messages(await findings(svg, { ...meta, line: null }), "meta").includes(
      "sidecar line is not a line record (hero, fit, bounds)",
    ),
  );
  // A sidecar that names the profile without the line record `render` writes is audited under
  // every line rule the drawing alone shows, and the missing record is reported.
  // It also carries a label part, a duplicated creased solid and a plate of the wrong ratio; a
  // second bare drawing keeps the plate and covers it, since the background is read only then.
  const baseGroup = /<g data-part="base"[\s\S]*?<\/g>/.exec(svg)[0];
  const copy = baseGroup.replace(
    'data-part="base" data-role="prop"',
    'data-part="base-copy" data-role="label"',
  );
  const bareMeta = {
    ...meta,
    line: undefined,
    parts: [
      ...meta.parts,
      {
        ...meta.parts.find((p) => p.id === "base"),
        id: "base-copy",
        role: "label",
      },
    ],
  };
  const bare = await findings(
    svg
      .replace(baseGroup, baseGroup + copy)
      .replace(
        `viewBox="${x} ${y} ${w} ${h}"`,
        `viewBox="${x} ${y} ${w} ${h + 10}"`,
      )
      .replace(' data-slot="accent"', "")
      .replace(/fill="var\(--paper, #[0-9A-F]+\)"/, 'fill="var(--wash)"')
      .replace('stroke-width="1"', 'stroke-width="1.5"')
      .replace("</g>", '<text x="0" y="0" fill="var(--ink)">x</text></g>'),
    bareMeta,
  );
  assert.deepEqual(
    bare
      .filter((f) =>
        ["line-look", "hero", "plate", "dense", "meta"].includes(f.rule),
      )
      .map((f) => [f.rule, f.message]),
    [
      [
        "line-look",
        "fill wash on <path>: a line figure's faces are paper, with no wash or shade",
      ],
      [
        "line-look",
        "stroke-width 0.75 on <path> in a line figure: outlines are 1 px and thin lines 0.5 px; 0.75 is only a seam, stroked in its face's fill",
      ],
      [
        "line-look",
        "stroke-width 1.5 on <path> in a line figure: outlines are 1 px and thin lines 0.5 px; 0.75 is only a seam, stroked in its face's fill",
      ],
      ["line-look", "<text> in a line figure: it stays wordless"],
      ["line-look", "a label part in a line figure: it stays wordless"],
      [
        "plate",
        `viewBox "${x} ${y} ${w} ${h + 10}" at ${w} x ${h} is not the 5:4 plate`,
      ],
      [
        "hero",
        "a line figure has no hero: one part, or one family of identical parts, takes the accent slot",
      ],
      [
        "dense",
        'a crease on 2 congruent solids ("base", "base-copy"): repeated parts carry no crease (the dense rule)',
      ],
      ["meta", "sidecar line is not a line record (hero, fit, bounds)"],
    ],
  );
  const covered = await findings(
    svg.replace(
      "</g>",
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="var(--paper)"/></g>`,
    ),
    { ...meta, line: undefined },
  );
  assert.deepEqual(
    covered
      .filter((f) =>
        ["line-look", "hero", "plate", "dense", "meta"].includes(f.rule),
      )
      .map((f) => [f.rule, f.message]),
    [
      [
        "plate",
        "<rect> covers the whole plate: a line figure has no background",
      ],
      ["meta", "sidecar line is not a line record (hero, fit, bounds)"],
    ],
  );
  assert.ok(
    messages(
      await findings(svg, { ...meta, line: { ...meta.line, hero: "glow" } }),
      "meta",
    ).includes(
      'sidecar line.hero "glow" is not a hero drawing (accent-line, dark-line, solid-accent)',
    ),
  );
});

test("under the line profile both audits flag a crease on congruent solids (the dense rule for hand-built repeats)", async () => {
  const { svg, meta } = render(
    [
      block(cam, {
        id: "left",
        at: [0, 0, 0],
        size: [3, 2],
        height: 1,
        crease: 3,
      }),
      block(cam, {
        id: "right",
        at: [4, 0, 0],
        size: [3, 2],
        height: 1,
        crease: 3,
      }),
      cube(cam, { id: "hero", at: [0, 3, 0], size: 2, emphasis: true }),
    ],
    LINE,
  );
  const dense = (await findings(svg, meta)).filter((f) => f.rule === "dense");
  assert.equal(dense.length, 1);
  assert.match(
    dense[0].message,
    /^a crease on 2 congruent solids \("(left|right)", "(left|right)"\): repeated parts carry no crease \(the dense rule\)$/,
  );
  // One crease alone is not a repeat.
  const single = render(
    [
      block(cam, {
        id: "left",
        at: [0, 0, 0],
        size: [3, 2],
        height: 1,
        crease: 3,
      }),
      block(cam, { id: "right", at: [4, 0, 0], size: [3, 2], height: 1 }),
      cube(cam, { id: "hero", at: [0, 3, 0], size: 2, emphasis: true }),
    ],
    LINE,
  );
  assert.deepEqual(
    messages(await findings(single.svg, single.meta), "dense"),
    [],
  );
});

test("heroless: true draws a line figure with no hero, only when asked; without it the refusal stands", () => {
  const plain = () => [
    block(cam, {
      id: "base",
      at: [0, 0, 0],
      size: [6, 4],
      height: 1,
      crease: 2,
    }),
    cube(cam, { id: "lid", at: [1, 1, 1], size: 2 }),
  ];
  const needsHero = {
    message:
      "render: a line figure needs one hero: give one part, or one family of identical parts, the accent slot",
  };
  assert.throws(() => render(plain(), LINE), needsHero);
  assert.throws(() => render(plain(), { ...LINE, heroless: false }), needsHero);
  const out = render(plain(), { ...LINE, heroless: true });
  assert.doesNotMatch(out.svg, /data-slot="accent"|var\(--accent/);
  // Every part outlined in the silhouette line, the crease still drawn thin in ink-mid.
  const byPart = shapesByPart(out.svg);
  for (const id of ["base", "lid"])
    assert.ok(
      byPart[id].some((s) => /ink-edge/.test(s.stroke ?? "")),
      `${id} is outlined in ink-edge`,
    );
  assert.ok(
    byPart.base.some(
      (s) => /ink-mid/.test(s.stroke ?? "") && s["stroke-width"] === "0.5",
    ),
  );
  assert.equal(out.meta.line.hero, null);
  assert.equal(out.meta.line.heroless, true);
  // The plate is fitted as for any line figure.
  assert.equal(out.meta.viewBox[2] * 4, out.meta.viewBox[3] * 5);
  // One rule with a part in the accent slot: refused, by name.
  assert.throws(() => render(figure(), { ...LINE, heroless: true }), {
    message:
      'render: heroless: true draws a figure with no hero, but "lid" takes the accent slot: leave heroless out, or the accent slot',
  });
  assert.throws(() => render(plain(), { ...LINE, heroless: "yes" }), {
    message: "render: heroless must be true or false",
  });
  assert.throws(
    () => render(plain(), { ...LINE, heroless: true, hero: "dark-line" }),
    {
      message:
        "render: hero names the hero's drawing, and a heroless figure has no hero: leave hero out",
    },
  );
  assert.throws(
    () => render(plain(), { camera: cam, title: "Shaded", heroless: true }),
    {
      message:
        'render: "heroless" is a line profile option: pass profile "atlas-line/1" with it',
    },
  );
  // A figure with its hero is drawn exactly as before, its sidecar without the heroless key.
  assert.equal(
    Object.hasOwn(render(figure(), LINE).meta.line, "heroless"),
    false,
  );
});

test("plate draws into an earlier render's plate unchanged, so a frame lines up with its still", () => {
  const still = render(figure(), LINE);
  // The still drawn again into its own plate is the still, byte for byte.
  for (const plate of [
    still.meta,
    { viewBox: still.meta.viewBox, size: still.meta.size },
  ]) {
    const again = render(figure(), { ...LINE, plate });
    assert.equal(again.svg, still.svg);
    assert.deepEqual(again.meta, still.meta);
  }
  const wide = render(figure(), { ...LINE, plateWidth: 1000 });
  assert.equal(render(figure(), { ...LINE, plate: wide.meta }).svg, wide.svg);
  // The lid lifted far past the still's bounds: fitted alone the plate grows; drawn into the
  // still's plate the view box and size are the still's.
  const lifted = () => [
    block(cam, {
      id: "base",
      at: [0, 0, 0],
      size: [6, 4],
      height: 1,
      crease: 2,
    }),
    cube(cam, { id: "lid", at: [1, 1, 5], size: 2, emphasis: true }),
  ];
  assert.notDeepEqual(render(lifted(), LINE).meta.viewBox, still.meta.viewBox);
  const frame = render(lifted(), { ...LINE, plate: still.meta });
  assert.deepEqual(frame.meta.viewBox, still.meta.viewBox);
  assert.deepEqual(frame.meta.size, still.meta.size);
  assert.deepEqual(frame.meta.line.plate, still.meta.line.plate);
  assert.equal(frame.meta.line.drawnWidth, still.meta.line.drawnWidth);
  const head = (svg) => /<svg [^>]*>/.exec(svg)[0];
  assert.equal(head(frame.svg), head(still.svg));
  assert.notEqual(frame.svg, still.svg);
  const b = frame.meta.line.bounds;
  const s = still.meta.line.bounds;
  assert.ok(b[1] < s[1], "the lifted lid reaches above the still's bounds");
});

test("fit together with plate is refused by name, since a given plate is not fitted", () => {
  const still = render(figure(), LINE);
  assert.throws(
    () => render(figure(), { ...LINE, plate: still.meta, fit: 0.7 }),
    {
      message:
        "render: plate is the plate drawn into, so fit (the share of a fitted plate) has no effect: give one of them",
    },
  );
  // Each alone is fine.
  render(figure(), { ...LINE, plate: still.meta });
  render(figure(), { ...LINE, fit: 0.7 });
});

test("a given plate sets the crease scale: the thin rule is measured at its drawn width", () => {
  const parts = (crease) => [
    part(cam, {
      id: "big",
      role: "prop",
      slot: "accent",
      solids: [boxSolid([0, 0, 0, 250, 120, 40])],
    }),
    part(cam, {
      id: "small",
      role: "prop",
      solids: [
        boxSolid([10, 10, 40, 15.5, 15.5, 44], crease ? { crease: 2.5 } : {}),
      ],
    }),
  ];
  const narrow = render(parts(false), { ...LINE, plateWidth: 320 });
  assert.doesNotThrow(() => render(parts(true), LINE));
  assert.throws(() => render(parts(true), { ...LINE, plate: narrow.meta }), {
    message:
      "a thin solid carries no crease: its shorter top side is drawn 3.83 px, under 4",
  });
});

test("a malformed plate is refused by name", () => {
  const still = render(figure(), LINE);
  const tail =
    ": give an earlier line render's meta, or { viewBox, size } from it";
  const size = still.meta.size;
  const cases = [
    [null, "plate must be an object, not null"],
    [[0, 0, 100, 80], "plate must be an object, not [0,0,100,80]"],
    [
      { size },
      "plate viewBox must be four whole numbers [x, y, width, height], not undefined",
    ],
    [
      { viewBox: [0, 0, 100], size },
      "plate viewBox must be four whole numbers [x, y, width, height], not [0,0,100]",
    ],
    [
      { viewBox: [0.5, 0, 100, 80], size },
      "plate viewBox must be four whole numbers [x, y, width, height], not [0.5,0,100,80]",
    ],
    [
      { viewBox: [0, 0, 100, 90], size },
      "plate viewBox [0,0,100,90] is not a 5:4 plate whose width is a multiple of 5",
    ],
    [
      { viewBox: [0, 0, -100, -80], size },
      "plate viewBox [0,0,-100,-80] is not a 5:4 plate whose width is a multiple of 5",
    ],
    [
      { viewBox: [0, 0, 100, 80] },
      "plate size must be { width, height }, a 5:4 drawn size whose width is a whole multiple of 5, not undefined",
    ],
    [
      { viewBox: [0, 0, 100, 80], size: { width: 500, height: 300 } },
      'plate size must be { width, height }, a 5:4 drawn size whose width is a whole multiple of 5, not {"width":500,"height":300}',
    ],
    [
      { viewBox: [0, 0, 100, 80], size: { width: 503, height: 402.4 } },
      'plate size must be { width, height }, a 5:4 drawn size whose width is a whole multiple of 5, not {"width":503,"height":402.4}',
    ],
  ];
  for (const [plate, what] of cases)
    assert.throws(() => render(figure(), { ...LINE, plate }), {
      message: `render: ${what}${tail}`,
    });
  assert.throws(
    () => render(figure(), { ...LINE, plate: still.meta, plateWidth: 500 }),
    {
      message:
        "render: plate and plateWidth both set the drawn width: give one of them",
    },
  );
  assert.throws(
    () => render(figure(), { camera: cam, title: "Shaded", plate: still.meta }),
    {
      message:
        'render: "plate" is a line profile option: pass profile "atlas-line/1" with it',
    },
  );
});
