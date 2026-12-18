/**
 * The stylesheet stack of a story (DG-222, template contract §4, spike correction 1).
 *
 * Pure and client-safe (no Node built-ins). The stack opens with the layer order statement, so the
 * cascade is decided by layers, not by source order or specificity:
 *
 *   engine < tokens < base < content < layouts < fixed
 *
 * Third-party CSS (the slide engine and its reset) is wrapped into `engine`, the lowest layer, so
 * its unlayered-style resets such as `* { font: inherit }` can never restyle chrome. The fixed
 * zones sit in the highest layer: nothing a slide author writes can move or restyle them.
 */

export const LAYER_ORDER = Object.freeze([
  "engine",
  "tokens",
  "base",
  "content",
  "layouts",
  "fixed",
]);

const ROLE = /^[a-z][a-z0-9-]*$/;
const ZONE_NAME = /^[a-z][a-z0-9-]*$/;
const REMOTE = /^(?:https?:\/\/|\/)[^\s"'()<>\\]+$/;

const indent = (css) =>
  String(css)
    .trim()
    .split("\n")
    .map((line) => (line ? `  ${line}` : line))
    .join("\n");

/**
 * Throws unless the css is a sequence of complete blocks. A stray `}` would close the layer it is
 * written into and let the rest of the text emit UNLAYERED rules, which beat every layer; an
 * unterminated string or comment would swallow the closing brace of the layer itself.
 */
export function assertContained(css, label) {
  const text = String(css);
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === "\\") i += 1;
    else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) throw new Error(`${label}: unterminated comment`);
      i = end + 1;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== "\n")
        j += text[j] === "\\" ? 2 : 1;
      if (text[j] !== c) throw new Error(`${label}: unterminated string`);
      i = j;
    } else if (c === "{") depth += 1;
    else if (c === "}" && --depth < 0)
      throw new Error(`${label}: unbalanced "}" would close its layer`);
  }
  if (depth !== 0) throw new Error(`${label}: unbalanced "{"`);
}

const layer = (name, css) =>
  css && String(css).trim() ? `@layer ${name} {\n${indent(css)}\n}\n` : "";

/** `:root { --pr-<role>: value; }` for every token of the manifest. */
export function tokenCss(manifest) {
  const lines = Object.entries(manifest.tokens ?? {})
    .filter(([role]) => ROLE.test(role))
    .map(([role, value]) => `--pr-${role}: ${value};`);
  return `:root {\n${lines.map((line) => `  ${line}`).join("\n")}\n}`;
}

/**
 * The base layer: the slide canvas and its font, from the manifest. DG-549: a story theme drawing
 * the body through its own font files (`--atlas-typeface-body` on the stage, a private name)
 * comes first; without it, or when its file does not load, the template's font draws as before.
 */
export function baseCss(manifest) {
  const { width, height } = manifest.canvas;
  const family = manifest.fonts?.family;
  const stack = family ? `${JSON.stringify(String(family))}, sans-serif` : "";
  const font = family
    ? ` font-family: var(--atlas-typeface-body, ${stack}), ${stack}; font-weight: ${manifest.fonts.weights?.regular ?? 400};`
    : "";
  return `.pr-slide { position: relative; box-sizing: border-box; width: ${width}px; height: ${height}px; overflow: hidden;${font} }`;
}

/** The fixed layer: every fixed zone of the manifest placed in canvas px (contract §4). */
export function fixedCss(manifest) {
  const micro = manifest.scale?.micro;
  const base = Object.entries(manifest.fixed ?? {})
    .filter(([name]) => ZONE_NAME.test(name))
    .map(([name, zone]) => {
      const size = micro ? ` font-size: ${micro}px;` : "";
      return `.pr-fixed-${name} { position: absolute; box-sizing: border-box; left: ${zone.x}px; top: ${zone.y}px; width: ${zone.w}px; height: ${zone.h}px; overflow: hidden;${size} }`;
    });
  // A layout's own place for a zone (`layouts.<id>.fixed`), over the master's.
  const moved = Object.entries(manifest.layouts ?? {}).flatMap(
    ([id, layout]) =>
      ZONE_NAME.test(id)
        ? Object.entries(layout.fixed ?? {})
            .filter(([name, change]) => ZONE_NAME.test(name) && change)
            .flatMap(([name, change]) => {
              const place = [
                ["x", "left"],
                ["y", "top"],
                ["w", "width"],
                ["h", "height"],
              ]
                .filter(([key]) => Number.isFinite(change[key]))
                .map(([key, css]) => `${css}: ${change[key]}px;`);
              return place.length
                ? [
                    `.pr-slide[data-layout="${id}"] .pr-fixed-${name} { ${place.join(" ")} }`,
                  ]
                : [];
            })
        : [],
  );
  return [...base, ...moved].join("\n");
}

/**
 * The stylesheet text of a story.
 *
 * - `manifest`: a validated template manifest (its vocabulary css is the `content` layer).
 * - `vocabulary`: that vocabulary's `css`, already inside `@layer content` (templateVocabulary).
 * - `engine`: third-party CSS, each entry `{ css }` (wrapped in `@layer engine`) or `{ href }`
 *   (an `@import ... layer(engine)`, emitted before any rule as CSS requires).
 * - `layouts`, `base`, `fixed`: extra CSS text appended to those layers. Every text is checked
 *   with `assertContained`; the builder throws rather than emit unlayered or escaped rules.
 */
export function buildStylesheet(
  manifest,
  { vocabulary = "", engine = [], base = "", layouts = "", fixed = "" } = {},
) {
  assertContained(vocabulary, "vocabulary");
  assertContained(base, "base");
  assertContained(layouts, "layouts");
  assertContained(fixed, "fixed");
  const imports = [];
  const inline = [];
  for (const entry of engine) {
    if (typeof entry?.href === "string") {
      if (!REMOTE.test(entry.href))
        throw new Error(`engine stylesheet href is not allowed: ${entry.href}`);
      imports.push(`@import url("${entry.href}") layer(engine);`);
    } else if (typeof entry?.css === "string") {
      assertContained(entry.css, "engine");
      inline.push(entry.css);
    }
  }
  const parts = [
    `@layer ${LAYER_ORDER.join(", ")};\n`,
    imports.length ? `${imports.join("\n")}\n` : "",
    layer("engine", inline.join("\n")),
    layer("tokens", tokenCss(manifest)),
    layer("base", `${baseCss(manifest)}\n${base}`),
    String(vocabulary).trim() ? `${String(vocabulary).trim()}\n` : "",
    layer("layouts", layouts),
    layer("fixed", `${fixedCss(manifest)}\n${fixed}`),
  ];
  return parts.filter(Boolean).join("\n");
}
