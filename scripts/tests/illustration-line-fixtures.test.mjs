/**
 * DG-471 milestone 5: the three line-look fixtures. Each is one object of 8 to 12 solids with
 * exactly one hero under the line profile `atlas-line/1`, built by `render`; between them they
 * draw all three hero drawings (the accent line, the default, at least once). Each builds byte
 * for byte the same twice, both audits (the kit's and the server's authoring audit) find
 * nothing, every crease inset is at least 1.56 % of the object's width, no solid is thinner than
 * 1.5 model units, and the committed files are the built ones.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { auditIllustration } from "../../src/illustration/authoring/audit-v1.mjs";
import { metaJson } from "../../src/illustration/kit/scene.mjs";
import { audit } from "../../.claude/skills/atlas-illustration/kit/audit.mjs";
import {
  FIXTURE_DIR,
  FIXTURES,
  buildFixture,
} from "../../.claude/skills/atlas-illustration/fixtures/build-all.mjs";
import { subject } from "../../.claude/skills/atlas-illustration/fixtures/line-compute-store.mjs";
import { crate } from "../../.claude/skills/atlas-illustration/fixtures/line-crate.mjs";
import { gauge } from "../../.claude/skills/atlas-illustration/fixtures/line-gauge.mjs";
import { dimetric } from "../../src/illustration/kit/camera.mjs";
import { solidsOf } from "../../src/illustration/kit/solid.mjs";

const PROFILE = "atlas-line/1";
/** World pixels per model unit in every line fixture, and the thinnest solid they may draw. */
const S = 2.4;
const MIN_THICKNESS = 1.5;
/** Each fixture, its hero drawing, and the builder of its parts. */
const LINE_FIXTURES = {
  "line-compute-store": { hero: "accent-line", parts: subject },
  "line-crate": { hero: "dark-line", parts: crate },
  "line-gauge": { hero: "solid-accent", parts: gauge },
};

const messages = (findings) =>
  findings.map((f) => `${f.rule} ${f.part}: ${f.message}`);

test("the line fixtures are registered and draw all three heroes", () => {
  for (const name of Object.keys(LINE_FIXTURES))
    assert.ok(FIXTURES.includes(name), `${name} is in FIXTURES`);
  assert.deepEqual(
    new Set(Object.values(LINE_FIXTURES).map((f) => f.hero)),
    new Set(["accent-line", "dark-line", "solid-accent"]),
  );
});

for (const [name, expected] of Object.entries(LINE_FIXTURES)) {
  test(`${name}: deterministic, audited to zero, one object with one hero, committed copy is current`, async () => {
    const one = await buildFixture(name);
    const two = await buildFixture(name);
    assert.equal(one.svg, two.svg, "two builds draw the same bytes");
    assert.equal(metaJson(one.meta), metaJson(two.meta));

    // The line profile, built by render, and its record.
    assert.equal(one.meta.authoring?.themeProfile, PROFILE);
    const line = one.meta.line;
    assert.ok(line, "render wrote the line record");
    assert.equal(line.hero, expected.hero);
    assert.ok(
      line.solids >= 8 && line.solids <= 12,
      `${line.solids} solids is 8 to 12`,
    );

    // Exactly one hero: one part in the accent slot.
    const heroes = one.meta.parts.filter((p) => p.slot === "accent");
    assert.equal(heroes.length, 1, "one hero part");
    assert.deepEqual(one.meta.slots, { accent: [heroes[0].id] });
    assert.equal(
      [...one.svg.matchAll(/data-slot="accent"/g)].length,
      1,
      "one part drawn in the accent slot",
    );

    // Both audits find nothing.
    const kit = await audit(one.svg, { meta: one.meta });
    assert.deepEqual(messages(kit.findings ?? kit), []);
    assert.deepEqual(
      messages(auditIllustration(one.svg, { meta: one.meta }).findings),
      [],
    );

    // Every crease inset is at least 1.56 % of the object's width (its larger ground extent).
    const solids = expected
      .parts(dimetric())
      .flatMap((p) => solidsOf(p)?.solids ?? []);
    assert.equal(
      solids.length,
      line.solids,
      "the recorded solids are the drawn ones",
    );
    // Regression guard, passes on the base by design (it fails on the gauge before ff80ac2d).
    // No solid is thinner than 1.5 model units on any axis: a thinner one draws its two faces'
    // edges as a doubled line at 320 px (the gauge's 1-unit dial did, fixed in ff80ac2d).
    // (Thickness is compared to the hundredth of a unit, so float noise in the box is not a miss.)
    for (const { box } of solids)
      for (const axis of [0, 1, 2]) {
        const units = Math.round(((box[axis + 3] - box[axis]) / S) * 100) / 100;
        assert.ok(
          units >= MIN_THICKNESS,
          `a solid ${units} model units thick on axis ${axis}, under ${MIN_THICKNESS}`,
        );
      }
    const lo = (i) => Math.min(...solids.map((x) => x.box[i]));
    const hi = (i) => Math.max(...solids.map((x) => x.box[i]));
    const width = Math.max(hi(3) - lo(0), hi(4) - lo(1));
    const creased = solids.filter((x) => x.crease);
    assert.ok(creased.length >= 1, "the object carries a crease");
    for (const { crease } of creased)
      assert.ok(
        crease.inset / width >= 0.0156,
        `crease inset ${crease.inset} px is ${((100 * crease.inset) / width).toFixed(2)} % of ${width} px, under 1.56 %`,
      );

    // The committed files are the built ones.
    assert.equal(one.svg, readFileSync(`${FIXTURE_DIR}/${name}.svg`, "utf8"));
    assert.equal(
      metaJson(one.meta),
      readFileSync(`${FIXTURE_DIR}/${name}.meta.json`, "utf8"),
    );
  });
}
