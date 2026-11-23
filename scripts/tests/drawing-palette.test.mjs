/**
 * DG-358: the backup colours a drawing file carries come from the theme in use
 * (`src/themes/drawing-palette.mjs`), and the drawing toolkit itself holds no organization colour.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  drawingPalette,
  drawingPalettes,
  hexColour,
} from "../../src/themes/drawing-palette.mjs";
import { SHIPPED_BASE } from "../../src/spec/theme-resolution.mjs";
import {
  BRAND_PROFILE,
  PALETTE_ROLES,
  THEMES,
} from "../../src/illustration/kit/file-palette.mjs";
import { buildIllustration } from "../../src/illustration/authoring/index.mjs";
import {
  sampleInput,
  SAMPLE_NAMES,
} from "../../src/illustration/authoring/samples.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const HEX6 = /^#[0-9A-F]{6}$/;

test("hexColour reads one opaque colour as #RRGGBB and refuses everything else", () => {
  assert.equal(hexColour("#abc"), "#AABBCC");
  assert.equal(hexColour("#4f5a00"), "#4F5A00");
  assert.equal(hexColour(" rgb(18 52 86) "), "#123456");
  assert.match(hexColour("oklch(0.44 0.14 116.5)"), HEX6);
  for (const unreadable of [
    "rgb(0 0 0 / 50%)",
    "var(--primary)",
    "color-mix(in oklch, red, blue)",
    "",
    null,
    undefined,
    "#12345",
  ])
    assert.equal(hexColour(unreadable), null, String(unreadable));
});

test("a theme's roles become backups: hex kept, variables followed, unreadable roles fall back", () => {
  const both = (value) => ({ light: value, dark: value });
  const theme = {
    theme: "probe",
    version: "1",
    illustration: {
      ink: both("#abc"),
      accent: both("var(--primary)"),
      wash: both("rgb(0 0 0 / 50%)"),
      "accent-2": both("rgb(18 52 86)"),
    },
  };
  const light = drawingPalette({ theme });
  assert.deepEqual(Object.keys(light), [...PALETTE_ROLES]);
  for (const value of Object.values(light)) assert.match(value, HEX6);
  assert.equal(light.ink, "#AABBCC", "a hex role is kept, upper-cased");
  assert.equal(
    light.accent,
    hexColour(SHIPPED_BASE.tokens.light["--primary"]),
    "a variable is followed through the base tokens",
  );
  assert.equal(
    light.wash,
    THEMES.light.wash,
    "a translucent role keeps the toolkit default",
  );
  assert.equal(light["accent-2"], "#123456");
  const pair = drawingPalettes({ theme });
  assert.deepEqual(pair.light, light);
  assert.equal(
    pair.dark.accent,
    hexColour(SHIPPED_BASE.tokens.dark["--primary"]),
  );
  assert.ok(Object.isFrozen(light));
});

test("the brand profile's backups are its screen tokens' base values, whatever theme is given", () => {
  const brand = drawingPalette({ profile: BRAND_PROFILE });
  assert.deepEqual(
    drawingPalette({ profile: BRAND_PROFILE, theme: { theme: "other" } }),
    brand,
  );
  // `--chart-1` names `--primary` in the base table: followed to its colour.
  assert.equal(brand.accent, hexColour(SHIPPED_BASE.tokens.light["--primary"]));
  assert.equal(
    brand.ink,
    hexColour(SHIPPED_BASE.tokens.light["--border-strong"]),
  );
  assert.equal(
    brand["accent-2"],
    hexColour(SHIPPED_BASE.tokens.light["--chart-2"]),
  );
});

/**
 * The first organization palette the toolkit shipped (1.0.0, light, dark and brand), as the
 * leading 16 hex digits of the SHA-256 of each upper-case `#RRGGBB`, so the scan itself names
 * no organization colour. This is a guard against their return, not a secret: the values are in
 * the 1.0.0 history. White is left out: the neutral palette shares it.
 */
const FIRST_PALETTE_DIGESTS = new Set([
  "1eecbd8571b6d9f5",
  "2f44a50c00f164b8",
  "4e58484beae6dc00",
  "4e8cb64ad94de7bc",
  "57fc22f9f558b1f0",
  "5e95750d22db55c6",
  "5fe150126c197f85",
  "69542b934ddbb126",
  "75c15e1dcaa82bd2",
  "7f6fe813de8e0755",
  "88e195eebd5c4ec9",
  "8a8b68eb8ede84b3",
  "93908647eee799e9",
  "9a65547004912dd2",
  "af38de528788e634",
  "b11bddd4e30f2795",
  "bd86ff5a9a46a35d",
  "c031b6baca46f510",
  "c3060edfff350f3a",
  "c38656d59470406b",
  "dbe84375164add48",
  "e4a86398ec005b1d",
  "f570a590595b285d",
  "f833cf5d8fe80408",
]);
const firstPaletteHits = (text) =>
  [...new Set(text.toUpperCase().match(/#[0-9A-F]{6}\b/g) ?? [])].filter(
    (hex) =>
      FIRST_PALETTE_DIGESTS.has(
        createHash("sha256").update(hex).digest("hex").slice(0, 16),
      ),
  );

function* files(path) {
  if (statSync(path).isDirectory()) {
    for (const entry of readdirSync(path).sort()) {
      if (entry === "node_modules") continue;
      yield* files(join(path, entry));
    }
  } else if (/\.(m?js|ts|d\.mts|json|svg|ya?ml|md)$/.test(path)) yield path;
}

test("no colour of the first organization palette is left in the drawing toolkit or its files", () => {
  const scanned = [
    "src/illustration",
    "src/themes/drawing-palette.mjs",
    "public/icons/illustration-primitives",
    ".claude/skills/atlas-illustration",
    ".agents/skills/atlas-illustration",
    "mcp/skills/atlas-illustrations",
    "schema/illustration-build.v1.json",
    "docs/illustration-standard.md",
    "docs/illustration-authoring.md",
  ];
  let count = 0;
  for (const top of scanned)
    for (const file of files(join(root, top))) {
      count++;
      assert.deepEqual(
        firstPaletteHits(readFileSync(file, "utf8")),
        [],
        relative(root, file),
      );
    }
  assert.ok(count > 100, `scanned ${count} files`);
  for (const name of SAMPLE_NAMES)
    for (const profile of [undefined, BRAND_PROFILE]) {
      const input = sampleInput(name);
      if (profile) input.themeProfile = profile;
      const built = buildIllustration(input);
      assert.ok(built.ok, name);
      assert.deepEqual(
        firstPaletteHits(built.svg + JSON.stringify(built.sidecar)),
        [],
        `${name} ${profile ?? "standard"}`,
      );
    }
});
