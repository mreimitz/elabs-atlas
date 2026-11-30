/**
 * DG-471 (milestone 4b, owner decision 2026-11-29): the side tone of a solid accent hero,
 * `accent-side`, is computed from each theme's own accent, one fixed step darker, for every theme
 * and scheme. It is not a role a theme writes: one derivation (`sideTone` for a backup colour,
 * `SIDE_CSS` on screen) serves every path that resolves a palette, and nothing a theme writes,
 * nor any existing picture, changes.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import YAML from "yaml";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const win = installEditorDom();
after(() => win.close());

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(`${root}${path}`, "utf8");
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const filePalette = await import("../../src/illustration/kit/file-palette.mjs");
const kit = await import("../../src/illustration/kit/tokens.mjs");
const profiles =
  await import("../../src/illustration/authoring/profiles-v1.mjs");
const drawing = await import("../../src/themes/drawing-palette.mjs");
const { luminance } = await import("../../src/spec/colour-contrast.mjs");

const EVENT = YAML.parse(read("tests/fixtures/design/event.theme.yaml"));
const THEMES = { corporate: undefined, event: EVENT };
const SIDE_CSS = "color-mix(in oklab, var(--accent) 85%, black)";

const ratio = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
/** The OKLCH hue of `#RRGGBB`, in degrees. */
const hue = (hex) => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
};

test("the side tone is one mix of the accent toward black in oklab, as a backup colour and on screen", () => {
  assert.equal(filePalette.SIDE_ROLE, "accent-side");
  assert.equal(filePalette.SIDE_MIX, 0.85);
  assert.equal(filePalette.SIDE_CSS, SIDE_CSS);
  // Scaling oklab by 0.85 scales linear sRGB by 0.85 cubed, so the hex is exact and in gamut.
  assert.equal(filePalette.sideTone("#4F5A00"), "#3E4700");
  assert.equal(filePalette.sideTone("#d0e268"), "#A7B652");
  assert.equal(filePalette.sideTone("#000000"), "#000000");
  assert.throws(() => filePalette.sideTone("var(--accent)"), {
    message: 'side tone: "var(--accent)" is not #RRGGBB',
  });
  for (const scheme of ["light", "dark", "print"])
    assert.deepEqual(filePalette.SIDE_THEMES[scheme], {
      "accent-side": filePalette.sideTone(filePalette.THEMES[scheme].accent),
    });
  assert.ok(kit.TOKENS.includes("accent-side"));
  assert.ok(kit.LINE_TONES.includes("accent-side"));
  assert.equal(kit.paint("accent-side"), "var(--accent-side, #3E4700)");
  assert.match(kit.themeCss("dark"), /--accent-side: #A7B652;/);
});

test("in every registered theme and scheme the side tone is one step darker than the theme's own accent, which no theme writes", () => {
  const seen = new Set();
  for (const [name, theme] of Object.entries(THEMES))
    for (const scheme of ["light", "dark"]) {
      const at = `${name} ${scheme}`;
      const { accent, paper } = drawing.drawingPalette({ theme, scheme });
      const side = filePalette.sideTone(accent);
      seen.add(side);
      assert.ok(luminance(side) < luminance(accent), `${at}: darker`);
      assert.ok(
        ratio(side, paper) >= 3,
        `${at}: ${ratio(side, paper)} on paper`,
      );
      assert.ok(
        ratio(side, accent) >= 1.2,
        `${at}: ${ratio(side, accent)} on accent`,
      );
      assert.ok(Math.abs(hue(side) - hue(accent)) <= 2, `${at}: hue`);
    }
  assert.equal(seen.size, 4, "each theme and scheme derives its own");
  // A theme cannot write it, and the palettes a theme resolves stay what they were.
  const schema = JSON.parse(read("schema/theme.v1.json"));
  assert.equal(schema.properties.illustration.additionalProperties, false);
  assert.equal(
    schema.properties.illustration.properties["accent-side"],
    undefined,
  );
  assert.doesNotMatch(read("pack/neutral/theme/themes.css"), /accent-side/);
  assert.doesNotMatch(
    read("pack/neutral/theme/extension-defaults.json"),
    /accent-side/,
  );
  for (const theme of Object.values(THEMES))
    for (const scheme of ["light", "dark"])
      assert.equal(
        Object.hasOwn(drawing.drawingPalette({ theme, scheme }), "accent-side"),
        false,
      );
});

test("the contrast bound: an accent at the 4.5:1 floor on the dark paper gives a side at 3.11:1, above the 3:1 of a graphic", () => {
  // The step is fixed (SIDE_MIX): the side's linear channels are 0.85 cubed of the accent's, so
  // its contrast on a dark paper falls by a fixed share. Recorded, not tuned: the derivation
  // stays as decided; this pins what it reaches at the weakest accent a theme may set.
  const paper = filePalette.THEMES.dark.paper;
  assert.equal(paper, "#15191E");
  for (const [accent, side] of [
    ["#7B873B", "#626C2E"], // the dark accent's hue, darkened to the floor
    ["#818181", "#676767"], // a grey at the floor
  ]) {
    assert.equal(
      ratio(accent, paper).toFixed(2),
      accent === "#7B873B" ? "4.51" : "4.53",
    );
    assert.equal(filePalette.sideTone(accent), side);
    assert.equal(
      ratio(side, paper).toFixed(2),
      accent === "#7B873B" ? "3.11" : "3.12",
    );
    assert.ok(ratio(side, paper) >= 3, `${side} on paper`);
    assert.equal(ratio(side, accent).toFixed(2), "1.45");
  }
});

test("a drawing's side tone backup is repainted from the palette's accent; a drawing without it keeps its bytes", () => {
  const text = (side) =>
    `<svg xmlns="http://www.w3.org/2000/svg"><rect fill="var(--accent, #4F5A00)"/><rect fill="var(--accent-side, ${side})"/></svg>`;
  const event = drawing.drawingPalette({ theme: EVENT, scheme: "light" });
  const repainted = text(filePalette.sideTone(event.accent)).replace(
    "#4F5A00",
    event.accent,
  );
  assert.notEqual(repainted, text("#3E4700"));
  assert.equal(
    drawing.repaintDrawingFallbacks(text("#3E4700"), event),
    repainted,
  );
  assert.equal(profiles.applyFilePalette(text("#3E4700"), event), repainted);
  const seven = `<svg xmlns="http://www.w3.org/2000/svg"><rect fill="var(--accent, #4F5A00)"/></svg>`;
  const same = { ...filePalette.THEMES.light };
  assert.equal(drawing.repaintDrawingFallbacks(seven, same), seven);
  assert.equal(profiles.applyFilePalette(seven, same), seven);
  assert.equal(
    drawing.repaintDrawingFallbacks(text("#3E4700"), same),
    text("#3E4700"),
  );
});

test("on screen and in print the side tone follows the accent in use", async () => {
  const tokens = await load("src/illustration/inline/tokens.ts");
  const { printTokens } = await load("src/illustration/inline/print-tokens.ts");
  for (const dark of [false, true]) {
    assert.equal(
      tokens.resolveIllustrationTokens(dark)["accent-side"],
      SIDE_CSS,
    );
    // An `atlas-brand/1` asset never names the side tone: its map stays as it was.
    assert.equal(
      Object.hasOwn(
        tokens.resolveIllustrationTokens(dark, "atlas-brand/1"),
        "accent-side",
      ),
      false,
    );
    assert.equal(
      Object.hasOwn(profiles.brandScreenTokens(dark), "accent-side"),
      false,
    );
  }
  for (const design of ["plain", "whitepaper"]) {
    assert.equal(printTokens(design)["accent-side"], SIDE_CSS);
    assert.equal(tokens.resolvePrintTokens(design)["accent-side"], SIDE_CSS);
  }
});

test("an atlas-brand/1 asset's screen and print maps keep exactly the keys they had, and its root sets no side tone", async () => {
  const tokens = await load("src/illustration/inline/tokens.ts");
  const SEVEN = [
    "ink",
    "ink-faint",
    "paper",
    "wash",
    "shade",
    "accent",
    "accent-2",
  ];
  const LINES = ["ink-edge", "ink-mid", "ink-mark"];
  for (const dark of [false, true]) {
    const screen = tokens.resolveIllustrationTokens(dark, "atlas-brand/1");
    assert.deepEqual(Object.keys(screen), [...SEVEN, ...LINES]);
    assert.deepEqual(screen, profiles.brandScreenTokens(dark));
    assert.equal(
      Object.hasOwn(tokens.tokenStyle(screen), "--accent-side"),
      false,
    );
  }
  for (const design of ["plain", "whitepaper"]) {
    const print = tokens.resolvePrintTokens(design, "atlas-brand/1");
    assert.deepEqual(Object.keys(print), SEVEN);
    assert.deepEqual(print, profiles.BRAND_LIGHT);
    assert.equal(
      Object.hasOwn(tokens.tokenStyle(print), "--accent-side"),
      false,
    );
  }
  // Under every other asset the root carries the side tone, computed from its accent.
  assert.equal(
    tokens.tokenStyle(tokens.resolveIllustrationTokens(false))["--accent-side"],
    SIDE_CSS,
  );
});
