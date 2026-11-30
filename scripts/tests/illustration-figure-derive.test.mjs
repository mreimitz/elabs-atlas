/**
 * DG-472 milestone 3: the still of a figure model. `deriveStill` turns an `atlas-figure/1` body
 * into kit parts under the line look profile at the rest view, with the plate fitted over every
 * declared state and each model part one named part. Checked here: the six round-trip models
 * derive twice byte-identically with zero derive and audit findings; reordering the parts
 * changes no id and no geometry, and the paint order follows depth, not ids; the fit covers a
 * move and a turn beyond the rest bounds; an invalid model is refused with the validator's
 * findings; the three line fixtures' part ids, roles, slots, hover and boxes come out of their
 * models; the mount rule, the crease share and the thin-solid crease rule are refused with the
 * field they name, on small inline models; the audit still finds an overlap; and the kit's added
 * `lineTones` option draws a part's tone and refuses what it cannot draw.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import YAML from "yaml";
import { auditIllustration } from "../../src/illustration/authoring/audit-v1.mjs";
import { dimetric } from "../../src/illustration/kit/camera.mjs";
import { part } from "../../src/illustration/kit/primitives.mjs";
import { metaJson, render } from "../../src/illustration/kit/scene.mjs";
import { boxSolid } from "../../src/illustration/kit/solid.mjs";
import {
  FIGURE_SCALE,
  deriveStill,
} from "../../src/illustration/figure/derive.mjs";
import { validateFigure } from "../../src/illustration/figure/model.mjs";
import { buildFixture } from "../../.claude/skills/atlas-illustration/fixtures/build-all.mjs";
import { audit } from "../../.claude/skills/atlas-illustration/kit/audit.mjs";

const MODELS = new URL(
  "../../src/illustration/figure/models/",
  import.meta.url,
);
const S = FIGURE_SCALE;
const COS30 = Math.cos(Math.PI / 6);

const load = (name) =>
  YAML.parse(readFileSync(new URL(`${name}.figure.yaml`, MODELS), "utf8"));
const clone = (v) => structuredClone(v);
const derive = (doc, options = {}) =>
  deriveStill(doc.figure, { title: doc.title, ...options });
const paths = (findings) => findings.map((f) => f.path);
const messages = (findings) =>
  findings.map((f) => `${f.rule} ${f.part}: ${f.message}`);

/** The six round-trip models. */
const MODEL_NAMES = [
  "line-crate",
  "line-gauge",
  "line-compute-store",
  "key-family-device",
  "turning-dial-instrument",
  "hinged-lid-case",
];

for (const name of MODEL_NAMES) {
  test(`${name}: derives twice byte-identically, with zero derive and audit findings`, async () => {
    const doc = load(name);
    const one = derive(doc);
    const two = derive(doc);
    assert.equal(one.svg, two.svg, "two derivations draw the same bytes");
    assert.equal(metaJson(one.meta), metaJson(two.meta));
    assert.deepEqual(one.findings, [], "no derive finding");
    assert.equal(one.ok, true);
    assert.deepEqual(
      messages(auditIllustration(one.svg, { meta: one.meta }).findings),
      [],
      "audit-v1 finds nothing",
    );
    assert.deepEqual(
      messages((await audit(one.svg, { meta: one.meta })).findings),
      [],
      "the skill kit audit finds nothing",
    );
    // One named part per model part, role prop; the hero (or family) holds the accent slot.
    const ids = doc.figure.parts.map((p) => p.id).sort();
    assert.deepEqual(one.meta.parts.map((p) => p.id).sort(), ids);
    for (const p of one.meta.parts) assert.equal(p.role, "prop");
    const heroes = [doc.figure.hero].flat().sort();
    assert.deepEqual([...(one.meta.slots?.accent ?? [])].sort(), heroes);
    for (const id of ids)
      assert.ok(one.svg.includes(`data-part="${id}"`), `${id} is drawn`);
  });
}

/** The parts in an order mounting allows (each part after its parent), ties broken by `rank`. */
function reorder(parts, rank) {
  const done = new Set();
  const out = [];
  while (out.length < parts.length) {
    const ready = parts
      .filter((p) => !done.has(p.id) && (!p.mounts || done.has(p.mounts.on)))
      .sort((a, b) => rank(a) - rank(b));
    out.push(ready[0]);
    done.add(ready[0].id);
  }
  return out;
}

test("reordering the parts changes no data-part id and no part's geometry", () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (const name of [
    "line-crate",
    "line-gauge",
    "hinged-lid-case",
    "key-family-device",
  ]) {
    const doc = load(name);
    const base = derive(doc);
    assert.equal(base.ok, true);
    const original = doc.figure.parts.map((p) => p.id);
    const orders = [
      reorder(doc.figure.parts, (p) => -original.indexOf(p.id)),
      reorder(doc.figure.parts, (p) => (p.id < "m" ? 1 : 0)),
      ...[1, 2, 3].map(() => {
        const keys = new Map(doc.figure.parts.map((p) => [p.id, random()]));
        return reorder(doc.figure.parts, (p) => keys.get(p.id));
      }),
    ];
    let changed = 0;
    for (const parts of orders) {
      const moved = clone(doc);
      moved.figure.parts = clone(parts);
      if (parts.map((p) => p.id).join() !== original.join()) changed += 1;
      assert.deepEqual(validateFigure(moved.figure), [], "the order is valid");
      const still = derive(moved);
      assert.equal(still.ok, true);
      assert.deepEqual(
        still.meta.parts,
        base.meta.parts,
        `${name}: same ids, roles and boxes`,
      );
      assert.equal(still.svg, base.svg, `${name}: same bytes`);
      assert.equal(metaJson(still.meta), metaJson(base.meta));
    }
    assert.ok(
      changed >= 2,
      `${name}: at least two orders differ from the file`,
    );
  }
});

/** The strokes of a part's 1 px outlines in a drawn still. */
const outlinesOf = (svg, id) => {
  const at = svg.indexOf(`<g data-part="${id}"`);
  assert.ok(at >= 0, `${id} is drawn`);
  const inner = svg.slice(at, svg.indexOf("</g>", at));
  return [...inner.matchAll(/<path\b([^>]*)>/g)]
    .map(([, attrs]) =>
      Object.fromEntries(
        [...attrs.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]),
      ),
    )
    .filter((a) => a["stroke-width"] === "1")
    .map((a) => a.stroke);
};

test("a model part's tone outlines it in that line tone, at 1 px", () => {
  // DG-472: tone mid is the inner line, tone lo the flat mark tone; the case keeps the silhouette.
  for (const [name, id, token] of [
    ["hinged-lid-case", "hinges", "ink-mid"],
    ["hinged-lid-case", "clasp", "ink-mid"],
    ["hinged-lid-case", "rails", "ink-mark"],
    ["hinged-lid-case", "body", "ink-edge"],
    ["turning-dial-instrument", "rails", "ink-mark"],
    ["turning-dial-instrument", "display", "ink-mid"],
  ]) {
    const still = derive(load(name));
    assert.equal(still.ok, true);
    const strokes = outlinesOf(still.svg, id);
    assert.ok(strokes.length > 0, `${name} ${id} has a 1 px outline`);
    for (const stroke of strokes)
      assert.ok(
        stroke.startsWith(`var(--${token},`),
        `${name} ${id} is outlined in ${token}, not ${stroke}`,
      );
  }
});

/** The still's figure bounds as [x0, y0, x1, y1]. */
const boundsOf = (still) => {
  const [x, y, w, h] = still.meta.line.bounds;
  return [x, y, x + w, y + h];
};
const withoutStates = (doc) => {
  const bare = clone(doc);
  for (const p of bare.figure.parts) {
    delete p.states;
    delete p.on;
    delete p.clock;
  }
  return bare;
};
const near = (a, b, what, tolerance = 0.02) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} is not ${b}`);

test("the plate fit covers a move beyond the rest bounds", () => {
  const doc = load("line-crate");
  const rest = boundsOf(derive(withoutStates(doc)));
  // The crate's own states: the lid lifts 4 and comes off 16 units; the fit reaches z 16.
  const own = boundsOf(derive(doc));
  near(own[1], rest[1] - 16 * S * COS30, "top reaches the lid's off state");
  near(own[0], rest[0], "left unchanged");
  near(own[2], rest[2], "right unchanged");
  near(own[3], rest[3], "bottom unchanged");

  // A state that slides the lid 40 units along x, past every rest bound on the right. (A
  // lift high enough to pass the top would make the figure too tall for the 5:4 plate: the
  // kit refuses that, and derivation reports it at path "figure".)
  const far = clone(doc);
  const lid = far.figure.parts.find((p) => p.id === "lid");
  lid.states.away = { move: [40, 0, 0] };
  const still = derive(far);
  assert.equal(still.ok, true, JSON.stringify(still.findings));
  const b = boundsOf(still);
  near(b[2], rest[2] + 40 * S * Math.SQRT1_2, "right reaches the away state");
  assert.ok(b[2] > rest[2] + 60, "the away state lies beyond the rest bounds");
  near(b[0], rest[0], "left unchanged");
  near(b[1], own[1], "top still the off state");
  near(b[3], rest[3], "bottom unchanged");
  const high = clone(doc);
  high.figure.parts.find((p) => p.id === "lid").states.away = {
    move: [0, 0, 80],
  };
  const tall = derive(high);
  assert.equal(tall.ok, false);
  assert.deepEqual(paths(tall.findings), ["figure"]);
  assert.match(tall.findings[0].message, /too tall for the 5:4 plate/);
  // The bounds still take the fit of the 5:4 plate, inside the view box.
  const [vx, vy, vw, vh] = still.svg
    .match(/viewBox="([^"]+)"/)[1]
    .split(" ")
    .map(Number);
  assert.equal(vw * 4, vh * 5, "the plate is 5:4");
  assert.ok(b[0] >= vx && b[1] >= vy && b[2] <= vx + vw && b[3] <= vy + vh);
  assert.equal(still.meta.line.poses, 3);
  const share = Math.max((b[2] - b[0]) / vw, (b[3] - b[1]) / vh);
  near(share, 0.7, "the bounds take 0.7 of the plate", 0.01);
});

test("the plate fit covers a turn beyond the rest bounds", () => {
  const doc = load("hinged-lid-case");
  const still = derive(doc);
  assert.equal(still.ok, true);
  const b = boundsOf(still);
  const rest = boundsOf(derive(withoutStates(doc)));
  // Points on the lid's slab (mid edges of its footprint, top and bottom) turned 105 degrees
  // about the hinge line, along x by the right-hand rule, computed here independently.
  const cam = dimetric();
  const { about, degrees } = doc.figure.parts.find((p) => p.id === "lid").states
    .open.turn;
  const t = (degrees * Math.PI) / 180;
  const turn = ([x, y, z]) => {
    const dy = y - about[1];
    const dz = z - about[2];
    return [
      x,
      about[1] + dy * Math.cos(t) - dz * Math.sin(t),
      about[2] + dy * Math.sin(t) + dz * Math.cos(t),
    ];
  };
  const slab = [];
  for (const z of [34, 44])
    for (const [x, y] of [
      [0, -38],
      [0, 38],
      [-58, 0],
      [58, 0],
    ])
      slab.push([x, y, z]);
  let outside = 0;
  for (const p of slab) {
    const [sx, sy] = cam.project(turn(p).map((v) => v * S));
    const at = `turned point ${p}`;
    assert.ok(
      sx >= b[0] - 0.02 && sx <= b[2] + 0.02,
      `${at}: x ${sx} in bounds`,
    );
    assert.ok(
      sy >= b[1] - 0.02 && sy <= b[3] + 0.02,
      `${at}: y ${sy} in bounds`,
    );
    if (sx < rest[0] || sx > rest[2] || sy < rest[1] || sy > rest[3])
      outside += 1;
  }
  assert.ok(outside > 0, "the open lid reaches beyond the rest bounds");
  assert.ok(b[1] < rest[1], "the fit grows upwards for the open lid");
});

test("an invalid model is refused with the validator's findings and no still", () => {
  const doc = load("line-crate");
  doc.figure.parts[1].mounts.on = "nowhere";
  doc.figure.parts[4].solids[0].crease = -1;
  const expected = validateFigure(doc.figure);
  assert.ok(expected.length >= 2);
  const result = derive(doc);
  assert.deepEqual(result, { ok: false, findings: expected });
  assert.ok(
    result.findings.some((f) =>
      f.message.startsWith("figure.parts[1].mounts.on"),
    ),
  );
  assert.throws(() => deriveStill(load("line-crate").figure, {}), /title/);
});

/** Meta parts, sorted by id. */
const byId = (list) =>
  [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

// Each fixture's thin marks in the mark tone: the compute store draws none.
for (const [name, hero, marks] of [
  ["line-crate", "dark-line", 1],
  ["line-gauge", "solid-accent", 11],
  ["line-compute-store", "accent-line", 0],
]) {
  test(`${name}: the still carries the fixture's part ids, roles, slots, hover and boxes`, async () => {
    const fixture = await buildFixture(name);
    const still = derive(load(name), { hero });
    assert.equal(still.ok, true);
    assert.deepEqual(byId(still.meta.parts), byId(fixture.meta.parts));
    assert.deepEqual(still.meta.slots, fixture.meta.slots);
    assert.deepEqual(still.meta.hover, fixture.meta.hover);
    assert.equal(still.meta.line.hero, fixture.meta.line.hero);
    assert.deepEqual(still.meta.line.plate, fixture.meta.line.plate);
    assert.equal(still.meta.line.solids, fixture.meta.line.solids);
    // Marks are drawn thin in the mark tone, as the fixture draws them.
    const thin = (svg) =>
      svg.match(/stroke="var\(--ink-mark[^"]*\)" stroke-width="0\.5"/g)
        ?.length ?? 0;
    assert.equal(thin(still.svg), marks);
    assert.equal(thin(fixture.svg), marks);
    // Every stroke, by tone and width, is the fixture's.
    const strokes = (svg) => {
      const tally = {};
      for (const m of svg.match(/stroke="[^"]*" stroke-width="[^"]*"/g) ?? [])
        tally[m] = (tally[m] ?? 0) + 1;
      return tally;
    };
    assert.deepEqual(strokes(still.svg), strokes(fixture.svg));
  });
}

/** A small figure: a 60 by 40 block, with `extra` parts on it. */
const block = (...extra) => ({
  model: "atlas-figure/1",
  intro: "stack",
  hero: "block",
  parts: [
    {
      id: "block",
      solids: [{ rrect: [-30, -20, 30, 20], r: 2, span: [0, 20] }],
    },
    ...extra,
  ],
});

/** A cap on the block's up face, over z `span`, its footprint from x `at`. */
const cap = (span, at = -10) => ({
  id: "cap",
  mounts: { on: "block", from: "up" },
  solids: [{ rrect: [at, -10, at + 20, 10], r: 1, span }],
});

test("the mount rule: no penetration, a footprint over the face, a gap at most the part's own extent", () => {
  const title = "A block";
  const still = (figure) => deriveStill(figure, { title });
  assert.equal(still(block()).ok, true);
  // Seated flush, and a gap up to the cap's own 4 units along the normal (the limit).
  for (const span of [
    [20, 24],
    [22, 26],
    [24, 28],
  ]) {
    const r = still(block(cap(span)));
    assert.deepEqual(r.findings, [], `cap at ${span}`);
    assert.equal(r.ok, true);
  }
  // One past the limit.
  const far = still(block(cap([24.01, 28.01])));
  assert.deepEqual(paths(far.findings), ["figure.parts[1].mounts"]);
  assert.match(
    far.findings[0].message,
    /"cap" is not seated on the "up" face of "block".*sits 4\.01 units away from that face, more than its own extent of 4 units/,
  );
  // A penetration along the mount direction.
  const into = still(block(cap([19, 23])));
  assert.deepEqual(paths(into.findings), ["figure.parts[1].mounts"]);
  assert.match(
    into.findings[0].message,
    /reaches 1 units into it past that face/,
  );
  // A footprint beside the face, not over it.
  const beside = still(block(cap([20, 24], 30)));
  assert.deepEqual(paths(beside.findings), ["figure.parts[1].mounts"]);
  assert.match(beside.findings[0].message, /has no solid over that face/);
  // Along a signed axis vector too: a foot under the block, then 1 unit into it.
  const foot = (span) => ({
    id: "foot",
    mounts: { on: "block", from: [0, 0, -1] },
    solids: [{ rrect: [-10, -10, 10, 10], r: 1, span }],
  });
  assert.equal(still(block(foot([-4, 0]))).ok, true);
  assert.deepEqual(paths(still(block(foot([-4, 1]))).findings), [
    "figure.parts[1].mounts",
  ]);
});

test("derivation refuses a crease outside 1 to 2.5 % and a thin solid's crease", () => {
  const title = "A block";
  // 60 units wide: 0.6 to 1.5 is allowed; 1.6 and 0.5 are not.
  for (const [crease, refused] of [
    [1.6, true],
    [0.5, true],
    [1.5, false],
    [0.6, false],
  ]) {
    const figure = block();
    figure.parts[0].solids[0].crease = crease;
    const still = deriveStill(figure, { title });
    assert.deepEqual(
      paths(still.findings),
      refused ? ["figure.parts[0].solids[0].crease"] : [],
      `crease ${crease}`,
    );
  }

  // A pin 2 units square is drawn under 4 px: it carries no crease, even an allowed one.
  const pin = deriveStill(
    block({
      id: "pin",
      mounts: { on: "block", from: "up" },
      solids: [{ rrect: [-1, -1, 1, 1], r: 0.2, span: [20, 24], crease: 0.9 }],
    }),
    { title },
  );
  assert.deepEqual(paths(pin.findings), ["figure.parts[1].solids[0].crease"]);
  assert.match(
    pin.findings[0].message,
    /thin solid carries no crease.*under 4/,
  );
});

test("a crease on a solid along y is refused by the validator before derivation", () => {
  const figure = block({
    id: "knob",
    mounts: { on: "block", from: "front" },
    solids: [{ circle: 6, at: [0, 10], axis: "y", span: [20, 26], crease: 1 }],
  });
  const result = deriveStill(figure, { title: "A block" });
  assert.deepEqual(result, { ok: false, findings: validateFigure(figure) });
  assert.deepEqual(paths(result.findings), [
    "figure.parts[1].solids[0].crease",
  ]);
  assert.match(result.findings[0].message, /a solid along y carries no crease/);
  delete figure.parts[1].solids[0].crease;
  const plain = deriveStill(figure, { title: "A block" });
  assert.equal(plain.ok, true, JSON.stringify(plain.findings));
});

test("the audit's overlap rule still reads a derived still: two parts seated on one face, run into each other, are found", () => {
  const sunk = deriveStill(
    block(cap([20, 24]), {
      id: "slab",
      mounts: { on: "block", from: "up" },
      solids: [{ rrect: [0, -15, 25, 15], r: 1, span: [20, 23] }],
    }),
    { title: "A block" },
  );
  assert.equal(sunk.ok, true, JSON.stringify(sunk.findings));
  const found = auditIllustration(sunk.svg, { meta: sunk.meta }).findings;
  assert.deepEqual(
    found.map((f) => f.rule),
    ["overlap"],
    messages(found).join("\n"),
  );
});

test("the paint order follows depth, not ids: a front part with the earlier id is painted after the part behind it", () => {
  // "a" sits on the front (+y) face of "b", nearer the 2:1 camera; the id order says a, b.
  const figure = (front) => ({
    model: "atlas-figure/1",
    intro: "stack",
    hero: "b",
    parts: [
      {
        id: "b",
        solids: [{ rrect: [-30, -20, 30, 20], r: 2, span: [0, 20] }],
      },
      {
        id: front,
        mounts: { on: "b", from: "front" },
        solids: [{ rrect: [-10, 20, 10, 24], r: 1, span: [4, 16] }],
      },
    ],
  });
  for (const front of ["a", "c"]) {
    const still = deriveStill(figure(front), { title: "A block" });
    assert.equal(still.ok, true, JSON.stringify(still.findings));
    const at = (id) => still.svg.indexOf(`data-part="${id}"`);
    assert.ok(at("b") >= 0 && at(front) >= 0);
    assert.ok(
      at("b") < at(front),
      `the block is painted first, the front plate "${front}" over it`,
    );
  }
});

test("the line look's lineTones draws a part's tone and refuses what it cannot draw", () => {
  const cam = dimetric();
  const parts = () => [
    part(cam, {
      id: "base",
      role: "prop",
      solids: [boxSolid([0, 0, 0, 96, 64, 24])],
    }),
    part(cam, {
      id: "top",
      role: "prop",
      slot: "accent",
      solids: [boxSolid([24, 16, 24, 72, 48, 36])],
    }),
  ];
  const options = {
    camera: cam,
    title: "Two blocks",
    family: "test",
    profile: "atlas-line/1",
  };
  const plain = render(parts(), options).svg;
  const toned = render(parts(), {
    ...options,
    lineTones: { base: "ink-mid" },
  }).svg;
  const base = (svg) =>
    svg.slice(svg.indexOf('data-part="base"'), svg.indexOf('data-part="top"'));
  assert.ok(base(plain).includes("var(--ink-edge"));
  assert.ok(!base(toned).includes("var(--ink-edge"));
  assert.ok(base(toned).includes("var(--ink-mid"));
  assert.equal(
    render(parts(), { ...options, lineTones: {} }).svg,
    plain,
    "an empty lineTones draws the same bytes",
  );
  for (const [lineTones, message] of [
    [{ nope: "ink-mid" }, /nope/],
    [{ top: "ink-mid" }, /hero/],
    [{ base: "accent" }, /accent/],
    [[], /lineTones/],
    [null, /render: lineTones must be \{ partId: token \}/],
  ])
    assert.throws(() => render(parts(), { ...options, lineTones }), message);
  // Like every line option, lineTones under the shaded look is refused, not ignored.
  const { profile: _line, ...shaded } = options;
  assert.throws(
    () => render(parts(), { ...shaded, lineTones: { base: "ink-mid" } }),
    /render: "lineTones" is a line profile option: pass profile "atlas-line\/1" with it/,
  );
});

const KEYS = ["key-1", "key-2", "key-3", "key-4", "key-5", "key-6"];

test("a state that pushes a part into the part it mounts on is refused, naming the state", () => {
  // The keypad as it was before milestone 4: keys on the body's top, pressed 2 units into it.
  const doc = load("key-family-device");
  for (const p of doc.figure.parts)
    if (KEYS.includes(p.id)) p.solids[0].span = [20, 26];
  assert.deepEqual(validateFigure(doc.figure), [], "the model itself is valid");
  const out = derive(doc);
  assert.equal(out.ok, false);
  assert.deepEqual(
    paths(out.findings),
    [3, 4, 5, 6, 7, 8].map((i) => `figure.parts[${i}].states.pressed`),
  );
  for (const f of out.findings) {
    assert.equal(f.code, "derive");
    assert.match(
      f.message,
      /^figure\.parts\[\d\]\.states\.pressed: part "key-\d" in its state "pressed" reaches 2 units into "body" past the "up" face it mounts on/,
    );
  }
  // At rest the keys are seated: only the state is refused, not the mount.
  assert.ok(!paths(out.findings).some((p) => p.endsWith(".mounts")));
});

test("every state of the six models stays out of the part it mounts on", () => {
  for (const name of MODEL_NAMES) {
    const doc = load(name);
    const out = derive(doc);
    assert.equal(out.ok, true, `${name}: ${JSON.stringify(out.findings)}`);
    const states = doc.figure.parts.filter((p) => p.mounts && p.states);
    assert.ok(states.length > 0, `${name} has a mounted part with states`);
  }
});

test("a state that reaches below the face wholly beside its parent is accepted", () => {
  // The hinged lid, open: turned 105 degrees about the hinge line, it hangs behind the case's
  // back face (y = -36), its lowest point below the case's top (z = 34), never inside the case.
  const doc = load("hinged-lid-case");
  const lid = doc.figure.parts.find((p) => p.id === "lid");
  assert.deepEqual(lid.states.open.turn, {
    about: [0, -38.5, 31.5],
    axis: "x",
    degrees: 105,
  });
  const out = derive(doc);
  assert.equal(out.ok, true, JSON.stringify(out.findings));
  const box = byIdBox(out.meta, "lid");
  assert.ok(box, "the lid is drawn");
  // The same turn moved forward over the case top (the hinge line at y = 0) does enter it.
  const inside = load("hinged-lid-case");
  const l2 = inside.figure.parts.find((p) => p.id === "lid");
  l2.states = {
    open: { turn: { about: [0, 0, 31.5], axis: "x", degrees: 105 } },
  };
  l2.on = { click: "open" };
  const refused = derive(inside);
  assert.equal(refused.ok, false);
  assert.deepEqual(paths(refused.findings), ["figure.parts[4].states.open"]);
});

const byIdBox = (meta, id) => meta.parts.find((p) => p.id === id)?.box;
