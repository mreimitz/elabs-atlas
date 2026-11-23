// DG-438: the canvas selection outline and a text field's edge are essential boundaries
// (WCAG 1.4.11, 3:1) in both themes of the neutral pack.
// The walk measured them at 1.3:1 (the lime --primary as a line on the light canvas) and 1.44:1
// (the --input hairline on a white popover); this test reads the same tokens from the pack's
// theme files and the canvas rules.
// Run: node --test scripts/tests/selection-field-contrast.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { contrastRatio } from "../../src/spec/colour-contrast.mjs";

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

/** The custom properties a theme file declares, `var()` references resolved. */
const tokensOf = (css) => {
  const raw = Object.fromEntries(
    [...css.matchAll(/^\s*(--[a-z0-9-]+):\s*([^;]+);/gm)].map((m) => [
      m[1],
      m[2].trim(),
    ]),
  );
  const resolve = (value, depth = 0) => {
    const ref = /^var\((--[a-z0-9-]+)\)$/.exec(value);
    return ref && depth < 8 ? resolve(raw[ref[1]] ?? value, depth + 1) : value;
  };
  return (name) => resolve(raw[name]);
};

const themes = {
  light: tokensOf(read("pack/neutral/theme/light.css")),
  dark: tokensOf(read("pack/neutral/theme/dark.css")),
};
const SURFACES = [
  "--background",
  "--card",
  "--popover",
  "--muted",
  "--surface-muted",
  "--canvas",
];

/** The declarations of one rule in src/index.css, by its exact selector. */
const ruleOf = (selector) => {
  const css = read("src/index.css");
  const at = css.indexOf(`${selector} {`);
  assert.ok(at >= 0, `src/index.css has the rule ${selector}`);
  return css.slice(at, css.indexOf("}", at));
};

const ratioOf = (theme, ink, surface) => {
  const value = contrastRatio(themes[theme](ink), themes[theme](surface));
  assert.ok(value !== null, `${theme} ${ink} on ${surface} is measurable`);
  return value;
};

test("the selected node's outline and a path node's draw in the on-surface brand rung", () => {
  assert.match(
    ruleOf(".react-flow__node.hl-selected > *"),
    /outline: 3px solid var\(--primary-text\);/,
  );
  assert.match(
    ruleOf(".react-flow__node.hl-path > *"),
    /outline: 2px dashed var\(--primary-text\);/,
  );
});

for (const theme of ["light", "dark"])
  test(`${theme}: the selection outline reads at 3:1 on every surface`, () => {
    for (const surface of SURFACES) {
      const outline = ratioOf(theme, "--primary-text", surface);
      assert.ok(
        outline >= 3,
        `${theme} selection outline on ${surface}: ${outline.toFixed(2)}`,
      );
    }
  });

for (const theme of ["light", "dark"])
  test(`${theme}: a field's edge reads at 3:1 on every surface`, () => {
    for (const surface of SURFACES) {
      const edge = ratioOf(theme, "--input", surface);
      assert.ok(
        edge >= 3,
        `${theme} field edge on ${surface}: ${edge.toFixed(2)}`,
      );
    }
  });
