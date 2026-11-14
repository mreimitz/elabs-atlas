// A pack check (docs/organization-pack.md, "Checks"), DG-357: with the neutral pack active the
// seeded theme `corporate` (src/themes/corporate/corporate-theme.mjs) is this pack's content
// theme (theme/content-theme.json), built on the default light and dark themes of the shared
// interface packages, so stories, documents, diagrams and illustrations draw no organization's
// colours. Every colour it writes is a value of a default component token (or an app variable),
// every pair read together meets its contrast threshold, and no colour of another pack's content
// theme or rendered brand tokens (`--atlas-brand-*` in its theme/themes.css) appears in what this
// pack renders. The comparison reads the other packs present in pack/ at test time, so it names no
// organization and none of its values.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { CORPORATE_THEME } from "../../../src/themes/corporate/corporate-theme.mjs";
import { SHIPPED_DOCUMENT_DESIGNS } from "../../../src/themes/corporate/document-designs.mjs";
import {
  SHIPPED_BASE,
  designLayer,
  mergeThemeLayers,
} from "../../../src/spec/theme-resolution.mjs";
import { emitThemeRoot } from "../../../src/spec/theme-css.mjs";
import {
  CONTRAST_PAIRS,
  CONTRAST_THRESHOLD,
  contrastRatio,
  parseColour,
} from "../../../src/spec/colour-contrast.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path) => readFileSync(`${root}${path}`, "utf8");
const CONTENT = JSON.parse(read("pack/neutral/theme/content-theme.json"));
const COLOUR_GROUPS = ["brand", "slide", "document", "diagram", "illustration"];

/** Every colour a content theme writes, as `[path, value]`. */
const coloursOf = (theme) =>
  COLOUR_GROUPS.flatMap((group) =>
    Object.entries(theme[group] ?? {}).flatMap(([role, value]) =>
      typeof value === "string"
        ? [[`${group}.${role}`, value]]
        : Object.entries(value).map(([scheme, v]) => [
            `${group}.${role}.${scheme}`,
            v,
          ]),
    ),
  );

/** A colour's sRGB channels to 1/255, so equal colours in other notations compare equal. */
const key = (value) => {
  const colour = parseColour(value);
  if (!colour) return String(value).trim().toLowerCase();
  return [colour.r, colour.g, colour.b, colour.alpha]
    .map((channel) => Math.round(channel * 255))
    .join(",");
};

const effective = () =>
  mergeThemeLayers(
    [
      {
        origin: "theme:corporate",
        layer: designLayer("theme", CORPORATE_THEME),
      },
    ],
    SHIPPED_BASE,
    { name: CORPORATE_THEME.theme, version: CORPORATE_THEME.version },
  );

test("the seeded corporate theme is the neutral pack's content theme, and themes.css is its light output", () => {
  for (const group of COLOUR_GROUPS)
    assert.deepEqual(CORPORATE_THEME[group], CONTENT[group], group);
  assert.equal(CORPORATE_THEME.label, CONTENT.label);
  assert.equal(CORPORATE_THEME.description, CONTENT.description);
  for (const design of SHIPPED_DOCUMENT_DESIGNS)
    assert.equal(
      design.description,
      CONTENT.documentDesigns[design.design].description,
      design.design,
    );
  const css = read("pack/neutral/theme/themes.css");
  for (const [name, value] of Object.entries(
    emitThemeRoot(effective()).light.properties,
  ))
    assert.ok(css.includes(`  ${name}: ${value};\n`), name);
});

test("every colour of the neutral content theme is a default component token value or an app variable", () => {
  const tokens = new Set();
  for (const scheme of ["light", "dark"]) {
    const css = read(
      `node_modules/@elabs-ai/components-tokens/dist/themes/${scheme}.css`,
    );
    for (const m of css.matchAll(/--[\w-]+:\s*(oklch\([^)]*\))/g))
      tokens.add(m[1].replace(/\s+/g, " "));
  }
  const colours = coloursOf(CONTENT);
  assert.ok(colours.length >= 60, `${colours.length} colours`);
  for (const [path, value] of colours) {
    if (/^var\(--[a-z0-9-]+\)$/.test(value)) continue;
    assert.ok(tokens.has(value), `${path}: ${value} is no default token value`);
    assert.ok(CONTENT.$tokens[value], `${path}: ${value} names its token`);
  }
});

test("every pair the neutral corporate theme reads together meets its contrast threshold", () => {
  const roles = effective().light.roles;
  let measured = 0;
  for (const { role, on, kind } of CONTRAST_PAIRS) {
    const ratio = contrastRatio(roles[role], roles[on]);
    if (ratio === null) continue;
    measured += 1;
    assert.ok(
      ratio >= CONTRAST_THRESHOLD[kind],
      `${role} on ${on}: ${ratio.toFixed(2)} < ${CONTRAST_THRESHOLD[kind]} (${kind})`,
    );
  }
  assert.equal(measured, CONTRAST_PAIRS.length);
});

test("no colour of another pack's content theme or brand tokens reaches what the neutral pack renders", () => {
  const others = readdirSync(`${root}pack`, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "neutral")
    .map((entry) => entry.name);
  const foreign = new Map();
  for (const id of others) {
    const content = `pack/${id}/theme/content-theme.json`;
    if (existsSync(`${root}${content}`))
      for (const [path, value] of coloursOf(JSON.parse(read(content))))
        if (!value.startsWith("var(")) foreign.set(key(value), `${id} ${path}`);
    const themes = `pack/${id}/theme/themes.css`;
    if (existsSync(`${root}${themes}`))
      for (const m of read(themes).matchAll(
        /(--atlas-brand-[\w-]+):\s*((?:#|oklch\()[^;]*);/g,
      ))
        foreign.set(key(m[2]), `${id} ${m[1]}`);
  }
  // White and the app's own greys are nobody's brand: a value the default component tokens
  // carry is never foreign.
  for (const [, value] of coloursOf(CONTENT)) foreign.delete(key(value));
  const rendered = [
    ...Object.values(emitThemeRoot(effective()).light.properties),
    ...Object.values(emitThemeRoot(effective()).dark.properties),
    ...[...read("pack/neutral/theme/themes.css").matchAll(/:\s*([^;]+);/g)].map(
      (m) => m[1],
    ),
  ];
  for (const value of rendered)
    assert.ok(
      !foreign.has(key(value)),
      `${value} is ${foreign.get(key(value))}`,
    );
});
