import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LAYER_ORDER,
  assertContained,
  buildStylesheet,
  fixedCss,
  tokenCss,
} from "../../server/managed/story-stylesheet.mjs";
import { inlineIcon } from "../../server/managed/story-icons.mjs";
import { templateVocabulary } from "../../server/managed/story-template.mjs";
import {
  iconSetOf,
  sampleBadgeIcons,
  sampleDesign,
  sampleIcon,
} from "./helpers/presentation-brand.mjs";

// DG-222 hardened checks 3 and 4 (unit level): the layered stylesheet stack and icon inlining.
const manifest = await sampleDesign();
const vocabulary = templateVocabulary(manifest).css;
const setId = iconSetOf(manifest);
const PILOT_BADGE_ICONS = await sampleBadgeIcons();

test("the stack opens with the layer order and emits every token in the tokens layer", () => {
  const css = buildStylesheet(manifest, { vocabulary });
  assert.ok(
    css.startsWith("@layer engine, tokens, base, content, layouts, fixed;\n"),
  );
  assert.deepEqual(LAYER_ORDER, [
    "engine",
    "tokens",
    "base",
    "content",
    "layouts",
    "fixed",
  ]);
  const tokens = /@layer tokens \{([\s\S]*?)\n\}/.exec(css)[1];
  for (const [role, value] of Object.entries(manifest.tokens))
    assert.ok(tokens.includes(`--pr-${role}: ${value};`), role);
  assert.equal(tokenCss(manifest).startsWith(":root {"), true);
});

test("third-party css is wrapped into the engine layer; remote sheets are imported into it", () => {
  const css = buildStylesheet(manifest, {
    vocabulary,
    engine: [{ css: "* { font: inherit; }" }, { href: "/vendor/reveal.css" }],
  });
  assert.match(css, /@layer engine \{\n {2}\* \{ font: inherit; \}\n\}/);
  assert.ok(css.includes('@import url("/vendor/reveal.css") layer(engine);'));
  // @import must come before every rule except the layer statement.
  assert.ok(css.indexOf("@import") < css.indexOf("@layer engine {"));
  assert.throws(
    () =>
      buildStylesheet(manifest, {
        engine: [{ href: "javascript:alert(1)" }],
      }),
    /not allowed/,
  );
});

test("only fixed rules sit in the fixed layer and every zone of the manifest is placed", () => {
  const css = buildStylesheet(manifest, { vocabulary });
  for (const [name, zone] of Object.entries(manifest.fixed))
    assert.ok(
      fixedCss(manifest).includes(
        `.pr-fixed-${name} { position: absolute; box-sizing: border-box; left: ${zone.x}px; top: ${zone.y}px; width: ${zone.w}px; height: ${zone.h}px;`,
      ),
      name,
    );
  assert.ok(css.indexOf("@layer fixed {") > css.indexOf("@layer content {"));
});

test("surface classes set the icon variables from the surface roles", () => {
  for (const id of ["dark", "light"]) {
    const surface = manifest.surfaces[id];
    assert.ok(
      vocabulary.includes(
        `.pr-surface-${id} { background-color: var(--pr-${surface.background}); color: var(--pr-${surface.ink}); --pr-icon-base: var(--pr-${surface.iconBase}); --pr-icon-accent: var(--pr-${surface.iconAccent}); }`,
      ),
      id,
    );
  }
  assert.equal(manifest.surfaces.dark.iconBase, "ink-inverse");
  assert.equal(manifest.surfaces.light.iconBase, "muted");
  assert.equal(manifest.surfaces.dark.iconAccent, "accent");
  assert.equal(manifest.surfaces.light.iconAccent, "accent");
});

test("catalog icons are inlined: classes resolved, strokes mapped, nothing unsafe kept", async () => {
  for (const id of PILOT_BADGE_ICONS) {
    const { svg, replaced, diagnostics } = inlineIcon(
      await sampleIcon(id),
      manifest,
      setId,
    );
    assert.ok(svg, id);
    assert.ok(replaced.base > 0 && replaced.accent > 0, id);
    assert.ok(svg.includes('stroke="var(--pr-icon-base)"'), id);
    assert.ok(svg.includes('stroke="var(--pr-icon-accent)"'), id);
    assert.ok(svg.includes('fill="none"'), "non-colour declarations survive");
    assert.ok(svg.includes('stroke-width="1.5px"'));
    assert.doesNotMatch(svg, /<style|<script|\bid=|\bclass=|#[0-9a-f]{6}/i);
    assert.deepEqual(
      diagnostics.filter((d) => !d.startsWith("dropped <defs>")),
      [],
    );
  }
});

test("inlining matches colours case-insensitively in short and long form and handles attributes", () => {
  // Colours are composed from digits, never written as literals: a collapsible pair (each
  // channel a doubled digit) is declared by a copy of the manifest, then met in every spelling.
  const hexOf = (digits) => `#${digits}`;
  const doubled = (digits) => [...digits].map((d) => d + d).join("");
  const baseDigits = "abc";
  const accentDigits = "0a0";
  const otherDigits = [1, 2, 3, 4, 5, 6].join("");
  const custom = structuredClone(manifest);
  custom.icons.sets[setId].strokes = {
    base: hexOf(doubled(baseDigits)).toUpperCase(),
    accent: hexOf(accentDigits),
  };
  const stroke = (colour, at) => `<path stroke="${colour}" d="M${at} ${at}"/>`;
  const svg = `<svg viewBox="0 0 8 8">${[
    stroke(hexOf(doubled(baseDigits)), 0),
    stroke(hexOf(baseDigits).toUpperCase(), 1),
    stroke(hexOf(doubled(accentDigits)).toUpperCase(), 2),
    stroke(hexOf(accentDigits).toUpperCase(), 3),
    `<path fill="${hexOf(doubled(baseDigits)).toUpperCase()}" d="M4 4"/>`,
    stroke(hexOf(otherDigits), 5),
  ].join("")}</svg>`;
  const result = inlineIcon(svg, custom, setId);
  assert.deepEqual(result.replaced, { base: 3, accent: 2 });
  assert.ok(result.svg.includes('fill="var(--pr-icon-base)"'));
  assert.ok(
    result.svg.includes(`stroke="${hexOf(otherDigits)}"`),
    "other colours stay",
  );
});

test("inlining drops scripts, style, ids, event attributes, links and foreignObject", () => {
  const svg = `<svg id="x" viewBox="0 0 8 8" onload="alert(1)"><script>alert(1)</script><style>.a{stroke:red}</style><foreignObject><div onclick="x()"/></foreignObject><a href="javascript:x()"><path d="M0 0"/></a><image href="https://e.test/x.png"/><g id="g" onclick="x()" class="a"><path id="p" onmouseover="x()" d="M0 0L1 1" stroke="url(#p)" fill="none"/></g></svg>`;
  const result = inlineIcon(svg, manifest, setId);
  assert.ok(result.svg);
  assert.doesNotMatch(
    result.svg,
    /script|style|foreignObject|\bid=|\bon\w+=|href|<a\b|<image|javascript|url\(/i,
  );
  assert.ok(result.svg.includes('d="M0 0L1 1"'));
  assert.equal(inlineIcon("<div/>", manifest, setId).svg, null);
  assert.equal(inlineIcon(svg, manifest, "no-such-set").svg, null);
  assert.equal(inlineIcon("<svg><path/>", manifest, setId).svg, null);
});

test("css that could escape its layer is refused, in every option", () => {
  const escape = "} .pr-fixed-logo { width: 1px; } @layer x { ";
  for (const option of ["base", "layouts", "fixed"])
    assert.throws(
      () => buildStylesheet(manifest, { vocabulary, [option]: escape }),
      /unbalanced/,
      option,
    );
  assert.throws(
    () => buildStylesheet(manifest, { engine: [{ css: escape }] }),
    /unbalanced/,
  );
  assert.throws(() => assertContained("a { b: c", "x"), /unbalanced "\{"/);
  assert.throws(() => assertContained("/* open", "x"), /unterminated comment/);
  assert.throws(
    () => assertContained('a { b: "c }', "x"),
    /unterminated string/,
  );
  // Braces inside strings and comments are data, not structure.
  assertContained('a::after { content: "}" } /* } */ b { c: d }', "x");
  assertContained("", "x");
});
