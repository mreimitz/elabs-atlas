// A pack check (docs/organization-pack.md, "Checks"), DG-358: under the neutral pack the backup
// colours Atlas gives a drawing file are the drawing toolkit's own defaults, so a build with the
// theme in use and a build with no palette write the same bytes. An organization pack's files
// carry its own colours instead, and its checks pin those.
import assert from "node:assert/strict";
import { test } from "node:test";
import { core } from "@atlas/pack-test-kit";

const { drawingPalette, drawingPalettes } = await core("drawing-palette");
const { BRAND_DARK, BRAND_LIGHT, BRAND_PROFILE, THEMES } = await core(
  "illustration-palette",
);
const { buildIllustration } = await core("illustration-authoring");
const { sampleInput } = await core("illustration-samples");

test("the neutral content theme's drawing backups are the toolkit defaults", () => {
  assert.deepEqual({ ...drawingPalette() }, { ...THEMES.light });
  assert.deepEqual({ ...drawingPalettes().dark }, { ...THEMES.dark });
  assert.deepEqual(
    { ...drawingPalette({ profile: BRAND_PROFILE }) },
    { ...BRAND_LIGHT },
  );
  assert.deepEqual(
    { ...drawingPalette({ profile: BRAND_PROFILE, scheme: "dark" }) },
    { ...BRAND_DARK },
  );
});

test("a build with the neutral theme's colours equals a build with none", () => {
  for (const profile of [undefined, BRAND_PROFILE]) {
    const input = sampleInput("analytical-engine");
    if (profile) input.themeProfile = profile;
    const plain = buildIllustration(input);
    const themed = buildIllustration(input, {
      palette: drawingPalette({ profile: input.themeProfile }),
    });
    assert.equal(themed.svg, plain.svg, profile ?? "standard");
  }
});
