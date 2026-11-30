/**
 * DG-472 milestone 4: the named frames of a figure model. `deriveFrames` draws the assembly at
 * 25, 50 and 75 % of its timeline and the hero in its click state, each into the still's plate.
 * Checked here: the six round-trip models give their frames twice byte-identically; the
 * timeline at 100 % is the still byte for byte, and an `intro: none` model's assembly frames are
 * the still; which parts each assembly frame draws, and each travelling part's offset, match an
 * independent computation of the lead's timeline (model order, the hero last, 20 % of the
 * largest rest extent along `mounts.from`, 600 ms ease-out cubic, 150 ms apart, at most 2 s);
 * no part is drawn before the part it mounts on; every frame has the still's view box and size;
 * the click frame poses the hinged lid and every key and leaves the rest at rest, and a hero
 * without a click gives no click frame; every frame passes the SVG contract and draws only the
 * still's part ids.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import YAML from "yaml";
import { auditIllustration } from "../../src/illustration/authoring/audit-v1.mjs";
import { checkSvgText } from "../../src/illustration/authoring/svg-contract-v1.mjs";
import { metaJson } from "../../src/illustration/kit/scene.mjs";
import { FIGURE_SCALE } from "../../src/illustration/figure/derive.mjs";
import {
  FRAME_NAMES,
  assemblyTimeline,
  deriveAssemblyAt,
  deriveFrames,
} from "../../src/illustration/figure/frames.mjs";

const MODELS = new URL(
  "../../src/illustration/figure/models/",
  import.meta.url,
);
const S = FIGURE_SCALE;
const MODEL_NAMES = [
  "line-crate",
  "line-gauge",
  "line-compute-store",
  "key-family-device",
  "turning-dial-instrument",
  "hinged-lid-case",
];
/** Half the meta's 0.01 px rounding on each side, plus float noise. */
const BOX_TOLERANCE = 0.01 + 1e-9;

const load = (name) =>
  YAML.parse(readFileSync(new URL(`${name}.figure.yaml`, MODELS), "utf8"));
const frames = (doc) => deriveFrames(doc.figure, { title: doc.title });
const drawnIds = (svg) =>
  [...svg.matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]).sort();
const attr = (svg, name) =>
  svg.slice(0, svg.indexOf(">")).match(new RegExp(` ${name}="([^"]+)"`))?.[1];
const boxOf = (meta, id) => meta.parts.find((p) => p.id === id)?.box;
const byName = (out, name) => out.frames.find((f) => f.name === name);

/** The model's rest box in model units, written here without the derive module's helpers. */
function restBox(figure) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of figure.parts)
    for (const s of p.solids) {
      let u;
      let v;
      if (s.rrect)
        [u, v] = [
          [s.rrect[0], s.rrect[2]],
          [s.rrect[1], s.rrect[3]],
        ];
      else if (s.circle != null)
        [u, v] = [
          [s.at[0] - s.circle, s.at[0] + s.circle],
          [s.at[1] - s.circle, s.at[1] + s.circle],
        ];
      else
        [u, v] = [0, 1].map((k) => [
          Math.min(...s.polygon.map((q) => q[k])),
          Math.max(...s.polygon.map((q) => q[k])),
        ]);
      const axis = s.axis ?? "z";
      // [x, y, z] ranges: the footprint (u, v) and the span along the axis.
      const r =
        axis === "x"
          ? [s.span, u, v]
          : axis === "y"
            ? [u, s.span, v]
            : [u, v, s.span];
      const count = s.repeat?.count ?? 1;
      for (let k = 0; k < count; k += 1)
        for (let i = 0; i < 3; i += 1) {
          const d = (s.repeat?.step[i] ?? 0) * k;
          lo[i] = Math.min(lo[i], r[i][0] + d);
          hi[i] = Math.max(hi[i], r[i][1] + d);
        }
    }
  return { lo, hi };
}

/**
 * The lead's assembly timeline, computed independently: `{ total, parts: [{ id, start, from }],
 * distance }`, in assembly order.
 */
function expectedTimeline(figure) {
  const heroes = new Set([figure.hero].flat());
  const order = [
    ...figure.parts.filter((p) => !heroes.has(p.id)),
    ...figure.parts.filter((p) => heroes.has(p.id)),
  ];
  const n = order.length;
  let step = 150;
  if ((n - 1) * step + 600 > 2000) step = 1400 / (n - 1);
  const words = { up: [0, 0, 1], front: [0, 1, 0], side: [1, 0, 0] };
  const { lo, hi } = restBox(figure);
  return {
    total: (n - 1) * step + 600,
    distance: 0.2 * Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]),
    parts: order.map((p, i) => {
      const from = p.mounts?.from ?? "up";
      return {
        id: p.id,
        start: i * step,
        from: typeof from === "string" ? words[from] : from,
      };
    }),
  };
}

/** Each started part's expected offset (model units) at `share` of the timeline. */
function expectedOffsets(figure, share) {
  const line = expectedTimeline(figure);
  const t = share * line.total;
  const out = new Map();
  for (const { id, start, from } of line.parts) {
    if (t < start) continue;
    const p = Math.min(1, (t - start) / 600);
    // What is left of the travel after an ease-out cubic: (1 - p) cubed.
    const left = figure.intro === "stack" ? line.distance * (1 - p) ** 3 : 0;
    out.set(
      id,
      from.map((v) => v * left),
    );
  }
  return out;
}

for (const name of MODEL_NAMES) {
  test(`${name}: gives its frames twice byte-identically, named in order`, () => {
    const doc = load(name);
    const one = frames(doc);
    const two = frames(doc);
    assert.equal(one.ok, true, JSON.stringify(one.findings));
    assert.deepEqual(one.findings, []);
    assert.deepEqual(
      one.frames.map((f) => f.name),
      FRAME_NAMES,
      "every named frame, in order",
    );
    assert.deepEqual(one.omitted, []);
    assert.equal(one.still.svg, two.still.svg);
    one.frames.forEach((f, i) => {
      assert.equal(f.svg, two.frames[i].svg, `${f.name} draws the same bytes`);
      assert.equal(metaJson(f.meta), metaJson(two.frames[i].meta));
      assert.deepEqual(f.parts, two.frames[i].parts);
    });
  });

  test(`${name}: the timeline at 100 % is the still, byte for byte`, () => {
    const doc = load(name);
    const out = deriveAssemblyAt(doc.figure, 1, { title: doc.title });
    assert.equal(out.ok, true, JSON.stringify(out.findings));
    assert.equal(out.frame.svg, out.still.svg);
    assert.deepEqual(drawnIds(out.frame.svg), drawnIds(out.still.svg));
  });

  test(`${name}: every frame has the still's plate, passes the SVG contract and draws only the still's parts`, () => {
    const out = frames(load(name));
    const stillIds = drawnIds(out.still.svg);
    for (const f of out.frames) {
      for (const a of ["viewBox", "width", "height"])
        assert.equal(
          attr(f.svg, a),
          attr(out.still.svg, a),
          `${f.name}: ${a} is the still's`,
        );
      assert.deepEqual(f.meta.viewBox, out.still.meta.viewBox);
      assert.deepEqual(f.meta.size, out.still.meta.size);
      const checked = checkSvgText(f.svg);
      assert.equal(checked.ok, true, `${f.name}: ${checked.message}`);
      const ids = drawnIds(f.svg);
      assert.ok(ids.length > 0, `${f.name} draws a part`);
      for (const id of ids)
        assert.ok(stillIds.includes(id), `${f.name}: ${id} is a still part`);
      assert.deepEqual(
        [...new Set(checked.parts)].sort(),
        [...new Set(ids)],
        `${f.name}: the contract reads the parts drawn`,
      );
    }
  });

  test(`${name}: each assembly frame draws the parts started, each at the lead's offset, never before its parent`, () => {
    const doc = load(name);
    const out = frames(doc);
    const line = assemblyTimeline(doc.figure);
    assert.equal(line.ok, true);
    const mine = expectedTimeline(doc.figure);
    assert.deepEqual(
      line.order.map((p) => [p.id, p.start]),
      mine.parts.map((p) => [p.id, p.start]),
    );
    assert.ok(line.total <= 2000);
    const parent = new Map(doc.figure.parts.map((p) => [p.id, p.mounts?.on]));
    const startOf = new Map(line.order.map((p) => [p.id, p.start]));
    for (const p of line.order)
      if (parent.get(p.id))
        assert.ok(
          startOf.get(parent.get(p.id)) < p.start,
          `${p.id} starts after ${parent.get(p.id)}`,
        );
    for (const share of [0.25, 0.5, 0.75]) {
      const f = byName(out, `assembly-${share * 100}`);
      const want = expectedOffsets(doc.figure, share);
      assert.deepEqual(
        drawnIds(f.svg),
        [...want.keys()].sort(),
        `${f.name}: the parts started`,
      );
      for (const id of drawnIds(f.svg))
        if (parent.get(id))
          assert.ok(
            drawnIds(f.svg).includes(parent.get(id)),
            `${f.name}: ${id} is drawn with its parent ${parent.get(id)}`,
          );
      for (const { id, offset } of f.parts) {
        const exp = want.get(id);
        offset.forEach((v, i) =>
          assert.ok(
            Math.abs(v - exp[i]) < 1e-9,
            `${f.name}: ${id} offset ${offset} is ${exp}`,
          ),
        );
        // The drawing moved with it: the part's world box is the still's, moved.
        const rest = boxOf(out.still.meta, id);
        const now = boxOf(f.meta, id);
        now.forEach((v, i) =>
          assert.ok(
            Math.abs(v - (rest[i] + exp[i % 3] * S)) <= BOX_TOLERANCE,
            `${f.name}: ${id} box ${now} is the still's ${rest} moved by ${exp}`,
          ),
        );
      }
    }
  });
}

test("line-compute-store (the spike subject): at a quarter the first parts are there and the hero is not", () => {
  const doc = load("line-compute-store");
  const f = byName(frames(doc), "assembly-25");
  assert.deepEqual(drawnIds(f.svg), ["base", "compute", "feed"]);
  assert.ok(!f.svg.includes('data-part="lid"'), "the hero is not drawn");
  assert.equal(f.meta.line.heroless, true, "drawn without a hero");
  // The feed has just started: it is drawn at its full travel along +x.
  const feed = f.parts.find((p) => p.id === "feed");
  assert.deepEqual(feed.offset, [0.2 * 156, 0, 0]);
});

test("at a quarter the hero is not drawn yet, on every stack model whose hero starts later", () => {
  for (const name of [
    "line-crate",
    "line-gauge",
    "line-compute-store",
    "hinged-lid-case",
  ]) {
    const doc = load(name);
    const f = byName(frames(doc), "assembly-25");
    for (const h of [doc.figure.hero].flat())
      assert.ok(!drawnIds(f.svg).includes(h), `${name}: ${h} is not drawn`);
    assert.ok(drawnIds(f.svg).includes(doc.figure.parts[0].id));
  }
  // The key family: nine parts start 150 ms apart over 1800 ms; at a quarter (450 ms) the
  // first key's start is reached, so it is drawn at its full travel and the other keys are not.
  const doc = load("key-family-device");
  const f = byName(frames(doc), "assembly-25");
  assert.deepEqual(drawnIds(f.svg), ["body", "cable", "key-1", "lamp"]);
  assert.deepEqual(f.parts.find((p) => p.id === "key-1").offset, [0, 0, 20]);
});

test("the hero arrives last even when the model lists it earlier", () => {
  const doc = load("line-compute-store");
  const [base, compute, feed, store, lid] = doc.figure.parts;
  doc.figure.parts = [base, compute, store, lid, feed];
  const line = assemblyTimeline(doc.figure);
  assert.equal(line.ok, true, JSON.stringify(line.findings));
  assert.deepEqual(
    line.order.map((p) => p.id),
    ["base", "compute", "store", "feed", "lid"],
  );
  const f = byName(frames(doc), "assembly-50");
  assert.deepEqual(
    drawnIds(f.svg),
    [...expectedOffsets(doc.figure, 0.5).keys()].sort(),
  );
});

test("a part mounted on the hero arrives after it, never before its parent", () => {
  const doc = load("line-compute-store");
  doc.figure.parts.push({
    id: "knob",
    mounts: { on: "lid", from: "up" },
    solids: [{ circle: 4, at: [42, -6], span: [49, 52] }],
  });
  const line = assemblyTimeline(doc.figure);
  assert.equal(line.ok, true, JSON.stringify(line.findings));
  assert.deepEqual(
    line.order.map((p) => p.id),
    ["base", "compute", "feed", "store", "lid", "knob"],
  );
  const out = frames(doc);
  assert.equal(out.ok, true, JSON.stringify(out.findings));
  for (const f of out.frames)
    if (drawnIds(f.svg).includes("knob"))
      assert.ok(drawnIds(f.svg).includes("lid"), `${f.name}: knob after lid`);
});

test("an intro: none model's assembly frames are the still; an intro: draw model's parts are at rest", () => {
  const doc = load("line-crate");
  doc.figure.intro = "none";
  const out = frames(doc);
  assert.equal(out.ok, true, JSON.stringify(out.findings));
  for (const name of ["assembly-25", "assembly-50", "assembly-75"])
    assert.equal(byName(out, name).svg, out.still.svg, `${name} is the still`);

  const dial = frames(load("turning-dial-instrument"));
  const f = byName(dial, "assembly-25");
  assert.deepEqual(drawnIds(f.svg), ["case", "display", "rails"]);
  for (const p of f.parts) assert.deepEqual(p.offset, [0, 0, 0]);
  assert.ok(!/stroke-dash|<animate|<set/.test(f.svg), "no dash, no animation");
});

test("click: the hinged lid swings open about its hinge line and the rest stays at rest", () => {
  const doc = load("hinged-lid-case");
  const out = frames(doc);
  const f = byName(out, "click");
  assert.deepEqual(
    f.parts.map((p) => [p.id, p.state]),
    [
      ["body", null],
      ["rails", null],
      ["hinges", null],
      ["clasp", null],
      ["lid", "open"],
    ],
  );
  for (const id of ["body", "rails", "hinges", "clasp"])
    assert.deepEqual(boxOf(f.meta, id), boxOf(out.still.meta, id), id);
  // The lid's box turned 105 degrees about x through (y, z) = (-38.5, 31.5), from its solids.
  const lid = doc.figure.parts.find((p) => p.id === "lid");
  const t = (105 * Math.PI) / 180;
  const [c, s] = [Math.cos(t), Math.sin(t)];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const sol of lid.solids) {
    const [u0, v0, u1, v1] = sol.rrect;
    for (const y of [v0, v1])
      for (const z of sol.span) {
        const ty = c * (y + 38.5) - s * (z - 31.5) - 38.5;
        const tz = s * (y + 38.5) + c * (z - 31.5) + 31.5;
        [
          [0, u0],
          [0, u1],
          [1, ty],
          [2, tz],
        ].forEach(([i, v]) => {
          lo[i] = Math.min(lo[i], v);
          hi[i] = Math.max(hi[i], v);
        });
      }
  }
  const want = [...lo, ...hi].map((v) => v * S);
  boxOf(f.meta, "lid").forEach((v, i) =>
    assert.ok(
      Math.abs(v - want[i]) <= BOX_TOLERANCE,
      `lid box ${boxOf(f.meta, "lid")} is ${want}`,
    ),
  );
  assert.ok(f.svg.includes('data-part="lid"'));
});

/**
 * A part's solids' world box (px) turned about the x line through (y, z) = `about` by `degrees`
 * and then moved by `move` (model units), written from the solids' own rrects (axis z).
 */
function posedBox(part, { about, degrees, move = [0, 0, 0] }) {
  const t = (degrees * Math.PI) / 180;
  const [c, s] = [Math.cos(t), Math.sin(t)];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const sol of part.solids) {
    const [u0, v0, u1, v1] = sol.rrect;
    for (const y of [v0, v1])
      for (const z of sol.span) {
        const dy = y - about[0];
        const dz = z - about[1];
        [
          [0, u0 + move[0]],
          [0, u1 + move[0]],
          [1, c * dy - s * dz + about[0] + move[1]],
          [2, s * dy + c * dz + about[1] + move[2]],
        ].forEach(([i, v]) => {
          lo[i] = Math.min(lo[i], v);
          hi[i] = Math.max(hi[i], v);
        });
      }
  }
  return [...lo, ...hi].map((v) => v * S);
}
const near = (got, want, what) =>
  got.forEach((v, i) =>
    assert.ok(
      Math.abs(v - want[i]) <= BOX_TOLERANCE,
      `${what}: box ${got} is ${want}`,
    ),
  );
const HINGE = [-38.5, 31.5];

test("click: a part mounted on the hero is posed with it, turned about the hinge with the lid", () => {
  const doc = load("hinged-lid-case");
  const knob = {
    id: "knob",
    mounts: { on: "lid", from: "up" },
    solids: [{ rrect: [-3, -3, 3, 3], r: 1, span: [48, 52] }],
  };
  doc.figure.parts.push(knob);
  const out = frames(doc);
  assert.equal(out.ok, true, JSON.stringify(out.findings));
  const f = byName(out, "click");
  assert.deepEqual(f.parts.find((p) => p.id === "knob").state, null);
  const turned = posedBox(knob, { about: HINGE, degrees: 105 });
  near(boxOf(f.meta, "knob"), turned, "knob carried with the lid");
  const rest = boxOf(out.still.meta, "knob");
  assert.ok(
    rest.some((v, i) => Math.abs(v - turned[i]) > 1),
    "the knob has moved from its still box",
  );
});

test("click: a state with a move and a turn turns first and then moves", () => {
  const doc = load("hinged-lid-case");
  const move = [3, -2, 1];
  doc.figure.parts.find((p) => p.id === "lid").states.open.move = move;
  const out = frames(doc);
  assert.equal(out.ok, true, JSON.stringify(out.findings));
  const lid = doc.figure.parts.find((p) => p.id === "lid");
  const want = posedBox(lid, { about: HINGE, degrees: 105, move });
  near(boxOf(byName(out, "click").meta, "lid"), want, "lid turned, then moved");
  const unmoved = posedBox(lid, { about: HINGE, degrees: 105 });
  assert.ok(
    want.some((v, i) => Math.abs(v - unmoved[i]) > 1),
    "the move shows in the box",
  );
});

test("a model of many parts shares the 2 s cap: the step shrinks to 1400 / (n - 1)", () => {
  const doc = load("hinged-lid-case");
  doc.figure.dense = true;
  for (let k = 0; k < 8; k += 1)
    doc.figure.parts.push({
      id: `peg-${k}`,
      mounts: { on: "body", from: "up" },
      solids: [
        { rrect: [-50 + k * 14, -30, -44 + k * 14, -24], r: 1, span: [34, 38] },
      ],
    });
  const n = doc.figure.parts.length;
  assert.ok(n >= 12, `${n} parts`);
  const line = assemblyTimeline(doc.figure);
  assert.equal(line.ok, true, JSON.stringify(line.findings));
  assert.equal(line.total, 2000);
  assert.ok(Math.abs(line.step - 1400 / (n - 1)) < 1e-9, `step ${line.step}`);
  line.order.forEach((p, i) =>
    assert.ok(Math.abs(p.start - (i * 1400) / (n - 1)) < 1e-9, p.id),
  );
});

test("click: every key of the family is pressed and the rest stays at rest", () => {
  const doc = load("key-family-device");
  const out = frames(doc);
  const f = byName(out, "click");
  const keys = [doc.figure.hero].flat();
  for (const p of f.parts)
    assert.equal(p.state, keys.includes(p.id) ? "pressed" : null, p.id);
  for (const id of ["body", "lamp", "cable"])
    assert.deepEqual(boxOf(f.meta, id), boxOf(out.still.meta, id), id);
  for (const id of keys) {
    const rest = boxOf(out.still.meta, id);
    boxOf(f.meta, id).forEach((v, i) =>
      assert.ok(
        Math.abs(v - (rest[i] + (i % 3 === 2 ? -2 * S : 0))) <= BOX_TOLERANCE,
        `${id} is pressed 2 units down`,
      ),
    );
    assert.ok(f.svg.includes(`data-part="${id}"`), `${id} is drawn`);
  }
});

test("click: the six pressed keys are drawn, none covered by the body", () => {
  const out = frames(load("key-family-device"));
  assert.equal(out.ok, true, JSON.stringify(out.findings));
  const f = byName(out, "click");
  // Paint order: a part painted before the body under it is covered by the body's top face.
  const order = [...f.svg.matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]);
  const body = order.indexOf("body");
  assert.ok(body >= 0, "the body is drawn");
  for (let k = 1; k <= 6; k += 1) {
    const at = order.indexOf(`key-${k}`);
    assert.ok(at > body, `key-${k} is painted after the body (${order})`);
  }
  // A pressed key touches the body's top and does not enter it: no overlap finding.
  const overlaps = auditIllustration(f.svg, { meta: f.meta }).findings.filter(
    (x) => x.rule === "overlap",
  );
  assert.deepEqual(
    overlaps.map((x) => `${x.part}: ${x.message}`),
    [],
  );
});

test("a hero without a click gives no click frame, and the result says so", () => {
  const doc = load("line-compute-store");
  const lid = doc.figure.parts.find((p) => p.id === "lid");
  lid.on = { hover: "peek" };
  const out = frames(doc);
  assert.equal(out.ok, true, JSON.stringify(out.findings));
  assert.deepEqual(
    out.frames.map((f) => f.name),
    ["assembly-25", "assembly-50", "assembly-75"],
  );
  assert.equal(out.omitted.length, 1);
  assert.equal(out.omitted[0].name, "click");
  assert.match(out.omitted[0].reason, /"lid" has no on\.click/);
});

test("an invalid model is refused with the still's findings, and a share outside 0 to 1 throws", () => {
  const doc = load("line-compute-store");
  doc.figure.parts[1].mounts.on = "nowhere";
  const out = frames(doc);
  assert.equal(out.ok, false);
  assert.ok(out.findings.some((f) => f.path === "figure.parts[1].mounts.on"));
  assert.throws(
    () => deriveAssemblyAt(load("line-crate").figure, 1.5, { title: "x" }),
    /share must be 0 to 1/,
  );
});
