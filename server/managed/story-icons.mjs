/**
 * Icon inlining for stories (DG-222, template contract §2-§3).
 *
 * Takes a catalog icon's SVG text and returns markup that is safe to put in a slide and takes its
 * colours from the surface: the manifest's declared base and accent source stroke colours become
 * `var(--pr-icon-base)` and `var(--pr-icon-accent)`. Catalog icons colour their strokes through a
 * `<style>` block with classes, so each class is resolved onto its elements as presentation
 * attributes BEFORE the style block is dropped. Everything outside a small allow-list of shapes and
 * presentation attributes is dropped: scripts, `<style>`, ids, links, event attributes,
 * foreignObject and anything that refers to another resource.
 *
 * Pure and client-safe: no DOM, no Node built-ins.
 */

const BASE = "var(--pr-icon-base)";
const ACCENT = "var(--pr-icon-accent)";

const ELEMENTS = new Set([
  "svg",
  "g",
  "path",
  "line",
  "polyline",
  "polygon",
  "rect",
  "circle",
  "ellipse",
]);
const GEOMETRY = new Set([
  "d",
  "points",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "width",
  "height",
  "transform",
]);
const PAINT = new Set(["fill", "stroke"]);
const PRESENTATION = new Set([
  ...PAINT,
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "opacity",
  "fill-opacity",
  "stroke-opacity",
  "fill-rule",
  "clip-rule",
]);
const SAFE_NUMERIC = /^[\w\s.,+\-()%]*$/;
const SAFE_PAINT = /^(?:none|currentcolor|#[0-9a-f]{3,8}|[a-z]+)$/i;
const SAFE_KEYWORD = /^[a-z0-9.\s,\-%]*$/i;
const CLASS_SELECTOR = /^\.([A-Za-z_][\w-]*)$/;

/** A short or long hex colour in any case, as lower-case long form; null otherwise. */
export function normaliseHex(value) {
  const text = String(value ?? "")
    .trim()
    .toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(text)) return text;
  if (/^#[0-9a-f]{3}$/.test(text))
    return `#${[...text.slice(1)].map((c) => c + c).join("")}`;
  return null;
}

const paintOf = (value, strokes) => {
  const hex = normaliseHex(value);
  if (hex && hex === strokes.base) return { value: BASE, kind: "base" };
  if (hex && hex === strokes.accent) return { value: ACCENT, kind: "accent" };
  return { value: String(value).trim(), kind: null };
};

const stripNoise = (text) =>
  text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "");

/** Class name to declarations, from simple `.a, .b { prop: value }` rules. Others are ignored. */
function parseStyle(css) {
  const classes = new Map();
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const rule of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const names = [];
    for (const selector of rule[1].split(",")) {
      const found = CLASS_SELECTOR.exec(selector.trim());
      if (found) names.push(found[1]);
    }
    const declarations = {};
    for (const part of rule[2].split(";")) {
      const at = part.indexOf(":");
      if (at < 0) continue;
      const property = part.slice(0, at).trim().toLowerCase();
      const value = part
        .slice(at + 1)
        .replace(/!important/i, "")
        .trim();
      if (PRESENTATION.has(property) && value) declarations[property] = value;
    }
    for (const name of names)
      classes.set(name, { ...classes.get(name), ...declarations });
  }
  return classes;
}

const TAG =
  /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g;
const ATTRIBUTE = /([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

function attributesOf(text) {
  const result = {};
  for (const m of text.matchAll(ATTRIBUTE))
    result[m[1]] = m[2] ?? m[3] ?? m[4] ?? "";
  return result;
}

const escapeAttribute = (value) =>
  String(value)
    .replace(/&(?!(?:amp|lt|gt|quot|#\d+);)/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");

/**
 * Inline one icon.
 *
 * @param svg the catalog icon's SVG text
 * @param manifest a validated template manifest
 * @param setId the icon set whose declared source strokes apply
 * @returns `{ svg, replaced, diagnostics }`; `svg` is null when the input is not usable.
 */
export function inlineIcon(svg, manifest, setId) {
  const diagnostics = [];
  const fail = (message) => ({
    svg: null,
    replaced: { base: 0, accent: 0 },
    diagnostics: [message],
  });
  const declared = manifest?.icons?.sets?.[setId]?.strokes;
  const base = normaliseHex(declared?.base);
  const accent = normaliseHex(declared?.accent);
  if (!base || !accent)
    return fail(`icon set "${setId}" declares no base and accent strokes`);
  const strokes = { base, accent };
  const source = stripNoise(String(svg ?? ""));
  if (!/<svg[\s>]/i.test(source)) return fail("the icon is not an SVG");

  // Resolve the style block first: its classes become presentation attributes.
  const classes = new Map();
  for (const m of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi))
    for (const [name, declarations] of parseStyle(m[1]))
      classes.set(name, { ...classes.get(name), ...declarations });

  const replaced = { base: 0, accent: 0 };
  const out = [];
  const stack = []; // open elements: { name, keep }
  let skipDepth = 0; // inside a dropped element (script, style, defs, foreignObject, unknown)
  let rootSeen = false;
  const drop = (name, selfClose) => {
    if (skipDepth === 0) diagnostics.push(`dropped <${name}>`);
    if (!selfClose) {
      stack.push({ name, keep: false });
      skipDepth += 1;
    }
  };
  for (const m of source.matchAll(TAG)) {
    const [, closing, rawName, rawAttrs, selfClose] = m;
    const name = rawName.toLowerCase();
    // Text between tags is never kept: icons have no text content.
    if (closing) {
      const top = stack.pop();
      if (!top) continue;
      if (top.keep) out.push(`</${top.name}>`);
      else skipDepth -= 1;
      continue;
    }
    if (skipDepth > 0 || !ELEMENTS.has(name) || (name === "svg" && rootSeen)) {
      drop(name, Boolean(selfClose));
      continue;
    }
    rootSeen ||= name === "svg";
    const attrs = attributesOf(rawAttrs);
    const merged = {};
    for (const [key, value] of Object.entries(attrs)) {
      const lower = key.toLowerCase();
      if (GEOMETRY.has(lower) || PRESENTATION.has(lower)) merged[lower] = value;
    }
    for (const cls of (attrs.class ?? "").split(/\s+/))
      Object.assign(merged, classes.get(cls) ?? {});
    const written = [];
    if (name === "svg") {
      const viewBox = attrs.viewBox ?? attrs.viewbox;
      if (!viewBox || !/^[\d\s.,-]+$/.test(viewBox))
        return fail("the icon has no usable viewBox");
      written.push(
        'xmlns="http://www.w3.org/2000/svg"',
        `viewBox="${escapeAttribute(viewBox.trim())}"`,
        'aria-hidden="true"',
        'focusable="false"',
      );
    }
    for (const [key, raw] of Object.entries(merged)) {
      if (name === "svg" && (key === "width" || key === "height")) continue;
      let value = String(raw).trim();
      if (PAINT.has(key)) {
        const paint = paintOf(value, strokes);
        if (paint.kind) replaced[paint.kind] += 1;
        else if (!SAFE_PAINT.test(paint.value)) {
          diagnostics.push(`dropped unsafe ${key} value`);
          continue;
        }
        value = paint.value;
      } else if (GEOMETRY.has(key)) {
        if (!SAFE_NUMERIC.test(value) || /url\s*\(/i.test(value)) {
          diagnostics.push(`dropped unsafe ${key} value`);
          continue;
        }
      } else if (!SAFE_KEYWORD.test(value)) {
        diagnostics.push(`dropped unsafe ${key} value`);
        continue;
      }
      written.push(`${key}="${escapeAttribute(value)}"`);
    }
    out.push(`<${name}${written.length ? ` ${written.join(" ")}` : ""}>`);
    if (selfClose) out.push(`</${name}>`);
    else stack.push({ name, keep: true });
  }
  if (!rootSeen || stack.length)
    return fail("the icon markup is not well formed");
  return { svg: out.join(""), replaced, diagnostics };
}
