/**
 * DG-586: the tones of a table's colour rules (src/managed/tables/table-tones.css) keep the words
 * on them readable: 4.5:1 or better for each ink a cell uses, in the light and the dark theme and
 * in a second brand's. Mixed here in OKLab, as `color-mix(in oklab, …)` does.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { COLOUR_TONES } from "../../src/spec/table-schema.mjs";
import { contrastRatio } from "../../src/spec/colour-contrast.mjs";

const read = (file) =>
  fs.readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const TONES = read("src/managed/tables/table-tones.css");
/** The inks a cell draws its value with. */
const INKS = ["foreground", "muted-foreground", "destructive-text"];

const tokens = (css) =>
  Object.fromEntries(
    [...css.matchAll(/^\s*--([\w-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2]]),
  );
const light = tokens(read("pack/neutral/theme/light.css"));
const dark = tokens(read("pack/neutral/theme/dark.css"));
/** Another brand: tinted cards, an orange primary, strong chart colours. Made up. */
const brand = {
  card: "oklch(0.985 0.008 80)",
  foreground: "oklch(0.27 0.03 40)",
  "muted-foreground": "oklch(0.47 0.03 40)",
  "destructive-text": "oklch(0.47 0.2 25)",
  primary: "oklch(0.64 0.2 45)",
  destructive: "oklch(0.55 0.23 25)",
  warning: "oklch(0.7 0.17 65)",
  success: "oklch(0.52 0.14 150)",
  info: "oklch(0.5 0.16 255)",
  "chart-1": "var(--primary)",
  "chart-2": "oklch(0.5 0.2 300)",
  "chart-3": "oklch(0.55 0.15 200)",
  "chart-4": "oklch(0.75 0.18 90)",
  "chart-5": "oklch(0.45 0.18 270)",
  "chart-6": "oklch(0.6 0.22 0)",
  "chart-7": "oklch(0.65 0.17 140)",
  "chart-8": "oklch(0.4 0.1 230)",
};

function lab(theme, name) {
  const text = theme[name];
  assert.ok(text, `the theme has --${name}`);
  const other = /^var\(--([\w-]+)\)$/.exec(text);
  if (other) return lab(theme, other[1]);
  const m = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(text);
  assert.ok(m, `${name}: ${text}`);
  const hue = (Number(m[3]) * Math.PI) / 180;
  return [
    Number(m[1]),
    Number(m[2]) * Math.cos(hue),
    Number(m[2]) * Math.sin(hue),
  ];
}
const css = (value) => `oklab(${value.map((n) => n.toFixed(6)).join(" ")})`;

/** Each tone as the stylesheet mixes it under `scope`: the token and its share. */
const mixed = (scope) =>
  new Map(
    [
      ...TONES.matchAll(
        /^(.*)\.table-tone-([\w-]+) \{\s*--table-tone: color-mix\(in oklab, var\(--([\w-]+)\) (\d+)%, var\(--card\)\);/gm,
      ),
    ]
      .filter((m) => m[1] === scope)
      .map((m) => [m[2], { token: m[3], share: Number(m[4]) / 100 }]),
  );
const mixes = mixed("");
const darkMixes = new Map([...mixes, ...mixed('[data-theme="dark"] ')]);

test("every tone of the format is drawn, from a token of the theme", () => {
  assert.deepEqual([...mixes.keys()], [...COLOUR_TONES]);
});

for (const [name, theme, shares] of [
  ["light", light, mixes],
  ["dark", dark, darkMixes],
  ["another brand", brand, mixes],
])
  test(`words on each tone keep 4.5:1 (${name})`, () => {
    const card = lab(theme, "card");
    const low = [];
    for (const [tone, { token, share }] of shares) {
      const colour = lab(theme, token);
      const ground = card.map((n, i) => n * (1 - share) + colour[i] * share);
      for (const ink of INKS) {
        const ratio = contrastRatio(css(lab(theme, ink)), css(ground));
        if (!(ratio >= 4.5)) low.push(`${ink} on ${tone}: ${ratio}`);
      }
    }
    assert.deepEqual(low, []);
  });
