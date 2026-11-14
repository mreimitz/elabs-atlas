/**
 * DG-237: the six archetypes build from their inputs only (two builds are byte-identical), audit
 * to zero findings, and the motion contract is enforced by the audit: one clock, at most 8 steps
 * and 2 items per step, and a static frame that shows every part.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { audit } from "../../.claude/skills/atlas-illustration/kit/audit.mjs";
import * as archetypes from "../../.claude/skills/atlas-illustration/kit/archetypes.mjs";
import {
  CLOCK,
  card,
  flat,
  metaJson,
  render,
} from "../../.claude/skills/atlas-illustration/kit/index.mjs";
import {
  FIXTURE_DIR,
  FIXTURES,
} from "../../.claude/skills/atlas-illustration/fixtures/build-all.mjs";

const ARCHETYPES = [
  "fan-out",
  "hub-and-spokes",
  "cycle-ring",
  "stacked-cards",
  "exploded-stack",
  "layered-platform",
];

const load = (name) => import(`${FIXTURE_DIR}/${name}.mjs`);
const rules = (result) => result.findings.map((f) => f.rule);

for (const name of ARCHETYPES) {
  test(`archetype ${name}: listed, byte-identical across builds, audited to zero, committed copy current`, async () => {
    assert.ok(FIXTURES.includes(name));
    const mod = await load(name);
    const first = mod.build();
    const second = mod.build();
    assert.equal(first.svg, second.svg);
    assert.equal(metaJson(first.meta), metaJson(second.meta));
    // A fresh copy of the inputs gives the same bytes too: only the inputs matter.
    const copy = JSON.parse(JSON.stringify(mod.INPUTS));
    const fn = Object.entries({
      "fan-out": archetypes.fanOut,
      "hub-and-spokes": archetypes.hubAndSpokes,
      "cycle-ring": archetypes.cycleRing,
      "stacked-cards": archetypes.stackedCards,
      "exploded-stack": archetypes.explodedStack,
      "layered-platform": archetypes.layeredPlatform,
    }).find(([key]) => key === name)[1];
    assert.equal(fn({ ...copy, name }).svg, first.svg);
    assert.deepEqual(
      (await audit(first.svg, { meta: first.meta })).findings,
      [],
    );
    assert.equal(readFileSync(`${FIXTURE_DIR}/${name}.svg`, "utf8"), first.svg);
    assert.equal(
      readFileSync(`${FIXTURE_DIR}/${name}.meta.json`, "utf8"),
      metaJson(first.meta),
    );
  });
}

test("the inputs change the geometry (a fan-out gains a target and a connector)", () => {
  const a = archetypes.fanOut({ title: "t", source: "S", targets: ["A", "B"] });
  const b = archetypes.fanOut({
    title: "t",
    source: "S",
    targets: ["A", "B", "C"],
  });
  assert.equal(a.meta.parts.length + 2, b.meta.parts.length);
  assert.throws(() =>
    archetypes.fanOut({ title: "t", source: "S", targets: ["A"] }),
  );
});

test("reveal and step motion record the sequence and the one clock in the sidecar", async () => {
  const fan = (await load("fan-out")).build();
  assert.equal(fan.meta.motion.mode, "reveal");
  assert.deepEqual(fan.meta.motion.clock, CLOCK);
  assert.deepEqual(CLOCK, { fast: 160, step: 480, hold: 720 });
  assert.equal(fan.meta.motion.steps.length, 4);
  const ring = (await load("cycle-ring")).build();
  assert.equal(ring.meta.motion.mode, "step");
  const plain = (await load("stacked-cards")).build();
  assert.equal(plain.meta.motion, undefined);
});

// ------------------------------------------------------ motion audit

function twoCards(motion) {
  const cam = flat();
  const parts = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map(
    (id, i) =>
      card(cam, {
        id,
        at: [0, 64 * i],
        size: [128, 48],
        title: id,
        motion: "draw",
      }),
  );
  return render(parts, { camera: cam, title: "Ten cards", motion });
}

const ids = "abcdefghij".split("");

test("the audit accepts a reveal of 8 steps and one of 2 items per step", async () => {
  const eight = twoCards({
    mode: "reveal",
    steps: ids.slice(0, 8).map((id) => [id]),
  });
  assert.deepEqual((await audit(eight.svg, { meta: eight.meta })).findings, []);
  const pairs = twoCards({
    mode: "reveal",
    steps: [ids.slice(0, 2), ids.slice(2, 4), ids.slice(4, 6), ids.slice(6, 8)],
  });
  assert.deepEqual((await audit(pairs.svg, { meta: pairs.meta })).findings, []);
});

test("the audit refuses a motion sequence over 8 steps", async () => {
  const { svg, meta } = twoCards({
    mode: "reveal",
    steps: ids.slice(0, 9).map((id) => [id]),
  });
  const found = (await audit(svg, { meta })).findings;
  assert.ok(
    found.some((f) => f.rule === "motion" && /9 motion steps/.test(f.message)),
  );
});

test("the audit refuses more than 2 items in one step", async () => {
  const { svg, meta } = twoCards({ mode: "step", steps: [ids.slice(0, 3)] });
  const found = (await audit(svg, { meta })).findings;
  assert.ok(
    found.some((f) => f.rule === "motion" && /3 items/.test(f.message)),
  );
});

test("the audit refuses a second clock, an unknown mode and a missing part", async () => {
  const { svg, meta } = twoCards({ mode: "reveal", steps: [["a"]] });
  const slow = {
    ...meta,
    motion: { ...meta.motion, clock: { ...CLOCK, step: 600 } },
  };
  assert.ok(
    (await audit(svg, { meta: slow })).findings.some((f) =>
      /clock step/.test(f.message),
    ),
  );
  const odd = { ...meta, motion: { ...meta.motion, mode: "spin" } };
  assert.ok(rules(await audit(svg, { meta: odd })).includes("motion"));
  const ghost = { ...meta, motion: { ...meta.motion, steps: [["zzz"]] } };
  assert.ok(rules(await audit(svg, { meta: ghost })).includes("motion"));
});

test("the audit refuses a figure whose static frame hides a part", async () => {
  const { svg, meta } = twoCards({ mode: "reveal", steps: [["a"]] });
  assert.deepEqual((await audit(svg, { meta })).findings, []);
  for (const [from, to] of [
    [
      '<g data-part="b" data-role="prop"',
      '<g data-part="b" data-role="prop" display="none"',
    ],
    [
      '<g data-part="b" data-role="prop"',
      '<g data-part="b" data-role="prop" visibility="hidden"',
    ],
    [
      '<g data-part="b" data-role="prop"',
      '<g data-part="b" data-role="prop" style="opacity:0"',
    ],
  ]) {
    const hidden = svg.replace(from, to);
    assert.notEqual(hidden, svg);
    const result = await audit(hidden, { meta, validate: false });
    assert.ok(
      result.findings.some((f) => f.rule === "static-frame" && f.part === "b"),
      to,
    );
  }
  // A part that draws nothing is hidden too.
  const empty = svg.replace(
    /<g data-part="c"[^]*?\n {2}<\/g>/,
    '<g data-part="c" data-role="prop" data-hover="tint"/>',
  );
  assert.notEqual(empty, svg);
  assert.ok(
    (await audit(empty, { meta, validate: false })).findings.some(
      (f) => f.rule === "static-frame" && f.part === "c",
    ),
  );
});
