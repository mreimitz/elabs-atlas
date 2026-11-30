/**
 * DG-471 (milestone 2, owner decision 2026-11-29): the line profile `atlas-line/1` has a fourth
 * stroke weight, the thin 0.5 px, for a line figure's crease and flat marks. Only an explicit
 * line-profile opt-in reaches it: the shaded profiles `atlas-legacy/1` and `atlas-brand/1`, and a
 * call or sidecar with no profile, still refuse 0.5 with today's message.
 *
 * Every name imported here exists before the change, and the profile is spelled as data, so a
 * tree without the change runs these tests and fails them rather than failing to load.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { iso } from "../../src/illustration/kit/camera.mjs";
import {
  block,
  cube,
  strokeOf,
} from "../../src/illustration/kit/primitives.mjs";
import { render } from "../../src/illustration/kit/scene.mjs";
import { iconFromText } from "../../src/illustration/kit/icon-core.mjs";
import { STROKE_WEIGHTS } from "../../src/illustration/kit/tokens.mjs";
import { auditIllustration } from "../../src/illustration/authoring/audit-v1.mjs";
import { audit } from "../../.claude/skills/atlas-illustration/kit/audit.mjs";
import { buildFixture } from "../../.claude/skills/atlas-illustration/fixtures/build-all.mjs";

const LINE = "atlas-line/1";
const SHADED = [undefined, "atlas-legacy/1", "atlas-brand/1"];
const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path d="M8 8 L40 40" fill="none" stroke="#000"/></svg>';
const strokeWidths = (nodes) =>
  nodes.flatMap((n) => [
    ...(n.attrs?.["stroke-width"] != null ? [n.attrs["stroke-width"]] : []),
    ...strokeWidths(n.children ?? []),
  ]);
const weightFindings = (report) =>
  report.findings.filter((f) => f.rule === "stroke-weight");
const withProfile = (meta, themeProfile) =>
  themeProfile === undefined
    ? meta
    : { ...meta, authoring: { ...meta.authoring, themeProfile } };

test("a stroke draws at 0.5 px only under the line profile, and every shaded profile still refuses it with the old message", () => {
  assert.deepEqual(strokeOf("ink-mark", 0.5, LINE), {
    ...strokeOf("ink-mark", 0.75),
    "stroke-width": 0.5,
  });
  for (const profile of SHADED)
    assert.throws(
      () => strokeOf("ink", 0.5, profile),
      { message: "stroke weight must be 0.75, 1 or 1.5, not 0.5" },
      String(profile),
    );
  for (const weight of STROKE_WEIGHTS)
    for (const profile of [LINE, ...SHADED])
      assert.equal(strokeOf("ink", weight, profile)["stroke-width"], weight);
});

test("the line profile refuses a weight outside its four and names all four", () => {
  for (const weight of [0.25, 2])
    assert.throws(() => strokeOf("ink", weight, LINE), {
      message: `stroke weight must be 0.5, 0.75, 1 or 1.5 under atlas-line/1, not ${weight}`,
    });
  assert.throws(
    () => iconFromText(ICON, "line", { weight: 2, profile: LINE }),
    {
      message:
        "icon stroke weight must be 0.5, 0.75, 1 or 1.5 under atlas-line/1, not 2",
    },
  );
});

test("an icon converts at 0.5 px only under the line profile, and every shaded profile still refuses it with the old message", () => {
  const thin = iconFromText(ICON, "line", { weight: 0.5, profile: LINE });
  assert.deepEqual(strokeWidths(thin.children), [0.5]);
  for (const profile of SHADED)
    assert.throws(
      () => iconFromText(ICON, "line", { weight: 0.5, profile }),
      { message: "icon stroke weight must be 1 or 1.5, not 0.5" },
      String(profile),
    );
});

test("both audits accept a 0.5 px stroke only when the sidecar names the line profile, and keep the old finding for every shaded profile", async () => {
  // The line half on a figure `render` draws under the line profile (its sidecar names the
  // profile and carries the line record), one 0.75 seam drawn at 0.5 instead.
  const cam = iso();
  const figure = render(
    [
      block(cam, { id: "base", at: [0, 0, 0], size: [6, 4], height: 1 }),
      cube(cam, { id: "lid", at: [1, 1, 1], size: 2, emphasis: true }),
    ],
    { camera: cam, title: "Line figure", profile: LINE },
  );
  const thin = figure.svg.replace('stroke-width="0.75"', 'stroke-width="0.5"');
  assert.notEqual(thin, figure.svg);
  assert.equal(figure.meta.authoring.themeProfile, LINE);
  assert.deepEqual(
    (await audit(figure.svg, { meta: figure.meta })).findings,
    [],
  );
  assert.deepEqual((await audit(thin, { meta: figure.meta })).findings, []);
  assert.deepEqual(auditIllustration(thin, { meta: figure.meta }).findings, []);
  // The shaded half on the slab fixture.
  const built = await buildFixture("slab");
  const svg = built.svg.replace('stroke-width="0.75"', 'stroke-width="0.5"');
  assert.notEqual(svg, built.svg);
  for (const profile of SHADED) {
    const meta = withProfile(built.meta, profile);
    for (const report of [
      await audit(svg, { meta }),
      auditIllustration(svg, { meta }),
    ])
      assert.deepEqual(
        weightFindings(report).map((f) => f.message),
        ["stroke-width 0.5 on <path>; only 0.75, 1 and 1.5 are allowed"],
        String(profile),
      );
  }
});

test("under the line profile both audits still refuse a weight outside its four and name all four", async () => {
  const built = await buildFixture("slab");
  const svg = built.svg.replace('stroke-width="0.75"', 'stroke-width="0.25"');
  const meta = withProfile(built.meta, LINE);
  for (const report of [
    await audit(svg, { meta }),
    auditIllustration(svg, { meta }),
  ])
    assert.deepEqual(
      weightFindings(report).map((f) => f.message),
      ["stroke-width 0.25 on <path>; only 0.5, 0.75, 1 and 1.5 are allowed"],
    );
});
