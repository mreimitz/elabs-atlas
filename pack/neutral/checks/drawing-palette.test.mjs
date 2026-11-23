// A pack check (docs/organization-pack.md, "Checks"), DG-358: under the neutral pack the backup
// colours Atlas gives a drawing file are the drawing toolkit's own defaults, so a build with the
// theme in use and a build with no palette write the same bytes. An organization pack's files
// carry its own colours instead, and its checks pin those.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  drawingPalette,
  drawingPalettes,
} from "../../../src/themes/drawing-palette.mjs";
import {
  BRAND_DARK,
  BRAND_LIGHT,
  BRAND_PROFILE,
  THEMES,
} from "../../../src/illustration/kit/file-palette.mjs";
import { buildIllustration } from "../../../src/illustration/authoring/index.mjs";
import { sampleInput } from "../../../src/illustration/authoring/samples.mjs";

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
