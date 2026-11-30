/**
 * DG-471 (owner decision 2026-11-29, milestone 5 stop): in print without the whitepaper design, a
 * line figure (`atlas-line/1`) prints its accent in a darker shade of the theme's accent of its
 * own, in that print mode only, so its hero line meets 4.5 against the paper; every existing
 * picture keeps its print colours. The expectations are literals, so the tests also fail on a tree
 * that lacks the change.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import YAML from "yaml";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const win = installEditorDom();
after(() => win.close());

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(`${root}${path}`, "utf8");
const M = (
  await runnerImport(
    `${root}scripts/tests/helpers/illustration-inline-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;
const { SHIPPED_BASE } = await import("../../src/spec/theme-resolution.mjs");
const content = await import("../../src/themes/content-root.mjs");
const { luminance } = await import("../../src/spec/colour-contrast.mjs");

const LINE = "atlas-line/1";
const BRAND = "atlas-brand/1";
const EVENT = YAML.parse(read("tests/fixtures/design/event.theme.yaml"));
const THEMES = { corporate: undefined, event: EVENT };
// A saved theme that writes its own illustration accent, "#009845" (3.77:1 on white, 3.61 on the corporate paper).
const OWN_ACCENT = YAML.parse(
  read("tests/fixtures/design/corporate.theme.yaml"),
);
const SIDE_CSS = "color-mix(in oklab, var(--accent) 85%, black)";
const LINE_ACCENT = "color-mix(in oklab, var(--primary) 60%, black)";

/** The base print maps, as written before this change. */
const PLAIN = {
  ink: "var(--foreground)",
  "ink-faint": "var(--muted-foreground)",
  paper: "var(--background)",
  wash: "var(--surface-muted)",
  shade: "var(--border)",
  accent: "var(--primary)",
  "accent-2": "var(--chart-1)",
  "ink-edge": "var(--muted-foreground)",
  "ink-mid": "var(--border-strong)",
  "ink-mark": "var(--rule-strong)",
  "accent-side": SIDE_CSS,
};
const WHITEPAPER = {
  ink: "var(--wp-ink, var(--foreground))",
  "ink-faint": "var(--wp-muted, var(--muted-foreground))",
  paper: "var(--background)",
  wash: "var(--surface-muted)",
  shade: "var(--border)",
  accent: "var(--wp-green, var(--primary))",
  "accent-2": "var(--wp-teal, var(--chart-1))",
  "ink-edge": "var(--wp-muted, var(--muted-foreground))",
  "ink-mid": "var(--border-strong)",
  "ink-mark": "var(--rule-strong)",
  "accent-side": SIDE_CSS,
};
/** An `atlas-brand/1` asset prints its profile's light palette (`BRAND_LIGHT`). */
const BRAND_PRINT = {
  ink: "#8C8F94",
  "ink-faint": "#5F646A",
  paper: "#FFFFFF",
  wash: "#F0F2F4",
  shade: "#F3F4F6",
  accent: "#D0E268",
  "accent-2": "#73AAD3",
};

const fixture = (name) =>
  read(`.claude/skills/atlas-illustration/fixtures/${name}.svg`);
const LINE_FIXTURES = ["line-compute-store", "line-crate", "line-gauge"];
const LEGACY = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
  <g data-part="slab" data-role="slab"><rect x="10" y="10" width="80" height="60" fill="var(--wash, #F0F2F4)" stroke="var(--ink, #414853)"/></g>
  <g data-part="mark" data-slot="accent"><rect x="120" y="10" width="40" height="40" fill="var(--accent, #4F5A00)"/></g>
</svg>`;
const BRANDED = LEGACY.replace(
  "<svg ",
  `<svg data-illustration-profile="${BRAND}" `,
);

test("a line figure in plain print takes the darker accent, and its side tone follows it", () => {
  const expected = { ...PLAIN, accent: LINE_ACCENT };
  assert.deepEqual(M.resolvePrintTokens("plain", LINE), expected);
  assert.deepEqual(M.resolvePrintTokens("plain", LINE, undefined), expected);
  // An unknown design prints as the plain one, for a line figure too.
  assert.deepEqual(M.resolvePrintTokens("no-such-design", LINE), expected);
  // The side tone is still computed from `--accent`, which is now the darker accent.
  assert.equal(M.resolvePrintTokens("plain", LINE)["accent-side"], SIDE_CSS);
  const style = M.tokenStyle(M.resolvePrintTokens("plain", LINE));
  assert.equal(style["--accent"], LINE_ACCENT);
  assert.equal(style["--accent-side"], SIDE_CSS);
  // An authored accent choice: green is the line print accent, teal and navy are unchanged.
  const tokens = M.resolvePrintTokens("plain", LINE);
  assert.equal(M.accentOverride("green", tokens), LINE_ACCENT);
  assert.equal(M.accentOverride("teal", tokens), "var(--chart-1)");
  // A theme that writes its own illustration roles keeps them: event's accent already meets 4.5.
  assert.deepEqual(M.resolvePrintTokens("plain", LINE, EVENT), {
    ...expected,
    ...content.illustrationDelta("light", EVENT),
  });
  assert.equal(M.resolvePrintTokens("plain", LINE, EVENT).accent, "#7B2D8E");
});

// Regression guard, passes on the base by design.
test("whitepaper print and the screen are unchanged for a line figure", () => {
  for (const theme of Object.values(THEMES)) {
    assert.deepEqual(M.resolvePrintTokens("whitepaper", LINE, theme), {
      ...WHITEPAPER,
      ...content.illustrationDelta("light", theme),
    });
    for (const dark of [false, true])
      assert.deepEqual(
        M.resolveIllustrationTokens(dark, LINE, theme),
        M.resolveIllustrationTokens(dark, undefined, theme),
      );
  }
});

// Regression guard, passes on the base by design.
test("brand and profile-less assets keep exactly their print and screen maps", () => {
  for (const theme of Object.values(THEMES)) {
    const delta = content.illustrationDelta("light", theme);
    assert.deepEqual(M.resolvePrintTokens("plain", undefined, theme), {
      ...PLAIN,
      ...delta,
    });
    assert.deepEqual(M.resolvePrintTokens("whitepaper", undefined, theme), {
      ...WHITEPAPER,
      ...delta,
    });
    for (const design of ["plain", "whitepaper", "no-such-design"]) {
      const brand = M.resolvePrintTokens(design, BRAND, theme);
      assert.deepEqual(Object.keys(brand), [
        ...Object.keys(BRAND_PRINT),
        ...Object.keys(delta).filter((key) => !(key in BRAND_PRINT)),
      ]);
      assert.deepEqual(brand, { ...BRAND_PRINT, ...delta });
    }
  }
  assert.deepEqual(
    Object.keys(M.resolvePrintTokens("plain")),
    Object.keys(PLAIN),
  );
  assert.deepEqual(M.resolvePrintTokens("plain"), PLAIN);
  assert.deepEqual(M.resolvePrintTokens("whitepaper"), WHITEPAPER);
});

test("the rendered root: a line fixture prints the darker accent only in the plain design", () => {
  const accentOf = (svg, design) =>
    /--accent:([^;"]+)/.exec(
      renderToStaticMarkup(
        h(M.InlineIllustration, design ? { svg, design } : { svg }),
      ),
    )?.[1];
  for (const name of LINE_FIXTURES) {
    const svg = fixture(name);
    assert.equal(accentOf(svg, "plain"), LINE_ACCENT, name);
    assert.equal(
      accentOf(svg, "whitepaper"),
      "var(--wp-green, var(--primary))",
      name,
    );
    assert.equal(
      accentOf(svg, undefined),
      M.resolveIllustrationTokens(false).accent,
      name,
    );
  }
  // A profile-less asset and a brand asset print what they always did.
  assert.equal(accentOf(LEGACY, "plain"), "var(--primary)");
  assert.equal(
    accentOf(LEGACY, "whitepaper"),
    "var(--wp-green, var(--primary))",
  );
  for (const design of ["plain", "whitepaper"])
    assert.equal(accentOf(BRANDED, design), BRAND_PRINT.accent);
  // The sanitised tree is the same text it was: the profile is read, never written.
  assert.equal(
    JSON.stringify(M.sanitiseIllustration(LEGACY)).includes(LINE),
    false,
  );
  for (const name of LINE_FIXTURES)
    assert.equal(
      M.sanitiseIllustration(fixture(name)).attrs["data-illustration-profile"],
      undefined,
    );
});

// ------------------------------------------------------------------ the colours themselves

/** OKLCH `L C H` to linear sRGB (CSS Color 4). */
function oklchLinear(L, C, H) {
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}
const gamma = (c) =>
  c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
const hex = (rgb) =>
  `#${rgb
    .map((c) =>
      Math.round(Math.min(1, Math.max(0, gamma(c))) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`;
const contrast = (x, y) => {
  const [a, b] = [luminance(x), luminance(y)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};
/** `color-mix(in oklab, <oklch> k, black)`: OKLab scaled by k, so L and C scale by k. */
const mixed = (oklch, k) => {
  const [L, C, H] = oklch
    .match(/^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/)
    .slice(1)
    .map(Number);
  return hex(oklchLinear(L * k, C * k, H));
};
const resolve = (page, value) => {
  let v = value;
  while (v.startsWith("var(")) v = page[/^var\((--[a-z0-9-]+)/.exec(v)[1]];
  return v;
};

/** A `#RRGGBB` mixed with black in OKLab at k: its linear sRGB channels scale by k^3. */
const darker = (colour, k) =>
  hex(
    [1, 3, 5].map((at) => {
      const c = parseInt(colour.slice(at, at + 2), 16) / 255;
      return (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * k ** 3;
    }),
  );

/** A colour mixed with black in OKLab at k, whether an `oklch()` or a `#RRGGBB`. */
const towardBlack = (colour, k) =>
  colour.startsWith("oklch(") ? mixed(colour, k) : darker(colour, k);
/** The colour a printed `--accent` value paints on `page`: a mix toward black, a var() or a literal. */
const printed = (page, value) => {
  const mix = /^color-mix\(in oklab, (.+) (\d+)%, black\)$/.exec(value);
  return mix
    ? towardBlack(resolve(page, mix[1]), Number(mix[2]) / 100)
    : resolve(page, value);
};

test("at 60 % the line print accent meets 4.5 and its side 3 on the paper, 1.2 apart, in every registered theme", () => {
  for (const [name, theme] of Object.entries(THEMES)) {
    const page = {
      ...SHIPPED_BASE.tokens.light,
      ...content.contentThemeRoot("light", theme).style,
    };
    const paper = resolve(page, "var(--background)");
    const darkPrimary = mixed(resolve(page, "var(--primary)"), 0.6);
    // The accent the map paints, read from the code and evaluated, and its side tone.
    const accent = printed(
      page,
      M.resolvePrintTokens("plain", LINE, theme).accent,
    );
    const side = towardBlack(accent, 0.85);
    assert.ok(contrast(accent, paper) >= 4.5, `${name} accent ${accent}`);
    assert.ok(contrast(side, paper) >= 3, `${name} side ${side}`);
    assert.ok(contrast(accent, side) >= 1.2, `${name} accent / side`);
    // The darker primary meets 4.5 too, for a theme that writes no accent of its own.
    assert.ok(contrast(darkPrimary, paper) >= 4.5, `${name} ${darkPrimary}`);
    assert.ok(contrast(darker(darkPrimary, 0.85), paper) >= 3, name);
  }
  // The corporate primary, a pale lime, is what failed before: 1.36 against the paper.
  assert.equal(mixed("oklch(0.875 0.148 116.5)", 0.6), "#677130");
  assert.ok(
    contrast("oklch(0.875 0.148 116.5)", "oklch(0.985 0.002 257)") < 1.4,
  );
});

test("a theme's own illustration accent: a line figure in plain print darkens it only below 4.5 on the paper", () => {
  // The saved theme's own accent, "#009845", is 3.77 on white (3.61 on the corporate paper): it takes the 60 % mix.
  assert.equal(
    content.illustrationDelta("light", OWN_ACCENT).accent,
    "#009845",
  );
  const own = M.resolvePrintTokens("plain", LINE, OWN_ACCENT);
  assert.equal(own.accent, "color-mix(in oklab, #009845 60%, black)");
  assert.deepEqual(
    M.resolvePrintTokens("no-such-design", LINE, OWN_ACCENT),
    own,
  );
  assert.ok(contrast("#009845", "#FFFFFF") < 4.5);
  assert.equal(darker("#009845", 0.6), "#004A1E");
  assert.ok(contrast("#004A1E", "#FFFFFF") >= 4.5);
  assert.ok(contrast(darker("#004A1E", 0.85), "#FFFFFF") >= 3);
  assert.ok(contrast("#004A1E", darker("#004A1E", 0.85)) >= 1.2);
  // Event's own accent, "#7B2D8E", is 8.05 on white (7.70 on the corporate paper): it stays, apart from its side tone.
  assert.equal(M.resolvePrintTokens("plain", LINE, EVENT).accent, "#7B2D8E");
  assert.equal(contrast("#7B2D8E", "#FFFFFF").toFixed(2), "8.05");
  assert.ok(contrast("#7B2D8E", darker("#7B2D8E", 0.85)) >= 1.2);
  // The boundary: #777777 is 4.48 on white and darkens; #767676 is 4.54 and stays.
  assert.ok(contrast("#777777", "#FFFFFF") < 4.5);
  assert.ok(contrast("#767676", "#FFFFFF") >= 4.5);
  for (const [accent, printed] of [
    ["#777777", "color-mix(in oklab, #777777 60%, black)"],
    ["#767676", "#767676"],
    // A non-literal accent is left as it is.
    ["var(--chart-2)", "var(--chart-2)"],
    // A translucent hex is measured composited on the paper (WCAG), so a faint one darkens too.
    ["#00984580", "color-mix(in oklab, #00984580 60%, black)"],
    // Opaque black is 21 on white; at half opacity, composited on the paper, it is 4.00 and darkens.
    ["#00000080", "color-mix(in oklab, #00000080 60%, black)"],
  ]) {
    const theme = {
      ...OWN_ACCENT,
      illustration: { ...OWN_ACCENT.illustration, accent },
    };
    assert.equal(content.illustrationDelta("light", theme).accent, accent);
    assert.equal(
      M.resolvePrintTokens("plain", LINE, theme).accent,
      printed,
      accent,
    );
  }
  // The rule trims the value it reads, on both paths (themes trim upstream; the rule does not rely on it).
  assert.equal(M.ownLineAccent("  var(--chart-2)  "), "var(--chart-2)");
  assert.equal(M.ownLineAccent(" #767676 "), "#767676");
});

// Regression guard, passes on the base by design.
test("a theme's own illustration accent: brand and profile-less assets, and whitepaper, keep it unchanged", () => {
  for (const [theme, own] of [
    [OWN_ACCENT, "#009845"],
    [EVENT, "#7B2D8E"],
  ]) {
    for (const profile of [undefined, "atlas-brand/1"]) {
      for (const design of ["plain", "whitepaper"]) {
        assert.equal(
          M.resolvePrintTokens(design, profile, theme).accent,
          own,
          `${design} ${profile}`,
        );
      }
    }
    assert.equal(M.resolvePrintTokens("whitepaper", LINE, theme).accent, own);
  }
});
