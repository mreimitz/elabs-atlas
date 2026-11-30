// A pack check (docs/organization-pack.md, "Checks"), DG-358: under the neutral pack the backup
// colours Atlas gives a drawing file are the drawing toolkit's own defaults, so a build with the
// theme in use and a build with no palette write the same bytes. An organization pack's files
// carry its own colours instead, and its checks pin those.
import assert from "node:assert/strict";
import { test } from "node:test";
import { core } from "@atlas/pack-test-kit";

const drawingPaletteModule = await core("drawing-palette");
const { drawingPalette, drawingPalettes } = drawingPaletteModule;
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

test("under the neutral pack a drawing file's backups repaint to themselves, so every served and written primitive is the source byte for byte", () => {
  // scripts/tests/drawing-palette-shipped.test.mjs proves each path writes the source repainted in
  // the active pack's palette; here that palette is the toolkit's own (DG-462).
  const { repaintDrawingFallbacks } = drawingPaletteModule;
  const text = Object.entries(THEMES.light)
    .map(([role, colour]) => `<path fill="var(--${role}, ${colour})"/>`)
    .join("\n");
  assert.equal(repaintDrawingFallbacks(text, drawingPalette()), text);
  assert.equal(
    repaintDrawingFallbacks(text, drawingPalette({ profile: undefined })),
    text,
  );
});

test("the command line's storage sample builds the same bytes with and without the neutral palette handed over as a file", () => {
  // scripts/tests/drawing-palette-shipped.test.mjs compares the pack-aware command line with the
  // plain one given the active pack's palette as a file; under the neutral pack that file is the
  // toolkit's own palette, so the two builds are one (DG-462). The palette goes through JSON, as a
  // `--palette` file does.
  const input = sampleInput("storage");
  const file = JSON.parse(
    JSON.stringify(drawingPalette({ profile: input.themeProfile })),
  );
  const plain = buildIllustration(input);
  const themed = buildIllustration(input, { palette: file });
  assert.ok(plain.svg.length > 0);
  assert.equal(themed.svg, plain.svg);
});
