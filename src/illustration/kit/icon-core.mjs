/**
 * Re-emit an illustration icon's SVG text under the illustration contract:
 * its class rules and inline styles resolve to presentation attributes, its
 * colours map to tokens, every stroke becomes a non-scaling 1 px (or 1.5 px)
 * hairline, and only plain shapes survive. A `<use>` of a shape or group the
 * icon defines (its `defs`) is drawn as that shape in place, with the use's
 * own `x`, `y` and `transform`; an icon that needs text, a use of anything
 * else, mask, clipPath, images or gradients is refused rather than
 * approximated.
 *
 * Pure: it reads text, never a file. The authoring kit's `icon.mjs` reads
 * the file from `public/icons/<illustration set>/`; the app and the viewer pass
 * the text they fetched (RS-15 / DG-174).
 */
import {
  LINE_PROFILE,
  THEMES,
  paint,
  strokeWeightsOf,
  weightWords,
} from "./tokens.mjs";
import { PALETTE_ROLES } from "./file-palette.mjs";
import { localName, parseSvg, styleDecls } from "./svg.mjs";
import { multiply } from "./camera.mjs";

const SHAPES = new Set([
  "path",
  "line",
  "polyline",
  "polygon",
  "circle",
  "ellipse",
  "rect",
]);
const SKIPPED = new Set(["defs", "style", "title", "desc", "metadata"]);
const GEOMETRY = {
  path: ["d"],
  line: ["x1", "y1", "x2", "y2"],
  polyline: ["points"],
  polygon: ["points"],
  circle: ["cx", "cy", "r"],
  ellipse: ["cx", "cy", "rx", "ry"],
  rect: ["x", "y", "width", "height", "rx", "ry"],
};

/**
 * Known icon colours and the token each one means. DG-358 (toolkit 1.1.0): an icon set's own ink
 * and accent are the palette it was drawn in, which the caller passes (`palette`, the pack's
 * `src/themes/drawing-palette.mjs`); only white and black are fixed here.
 */
export const ICON_COLOURS = Object.freeze({
  "#ffffff": "paper",
  "#000000": "ink",
});

/** The known colours for icons drawn in `palette`: its ink and accent, then white and black. */
function knownColours(palette) {
  return {
    [palette.ink.toLowerCase()]: "ink",
    [palette.accent.toLowerCase()]: "accent",
    ...ICON_COLOURS,
  };
}

function rgb(hex) {
  let h = hex.replace("#", "");
  if (h.length === 3)
    h = h
      .split("")
      .map((c) => c + c)
      .join("");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

/**
 * The token a literal icon colour maps to (known colours, else nearest in `palette`, the colours
 * the icon was drawn in; absent, the toolkit's defaults).
 */
export function colourToken(value, palette = THEMES.light) {
  const v = String(value ?? "")
    .trim()
    .toLowerCase();
  if (!v || v === "none" || v === "transparent") return "none";
  if (v === "currentcolor") return "ink";
  if (v === "white") return "paper";
  if (v === "black") return "ink";
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(v))
    throw new Error(`icon colour "${value}" is not a hex colour`);
  const full =
    v.length === 4
      ? `#${rgb(v)
          .map((n) => n.toString(16).padStart(2, "0"))
          .join("")}`
      : v;
  const known = knownColours(palette);
  if (Object.hasOwn(known, full)) return known[full];
  const [r, g, b] = rgb(full);
  let best = "ink";
  let bestD = Infinity;
  // The seven roles of the icon's palette only: a line tone (DG-471) is never a nearest match.
  for (const t of PALETTE_ROLES) {
    const [R, G, B] = rgb(palette[t]);
    const d = (r - R) ** 2 + (g - G) ** 2 + (b - B) ** 2;
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return best;
}

/** `.a, .b { decls }` rules of the icon's style elements, in order. */
function classRules(root) {
  const rules = [];
  const visit = (node) => {
    if (localName(node) === "style") {
      const css = node.text.replace(/\/\*[\s\S]*?\*\//g, "");
      for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
        const decls = styleDecls(body);
        for (const sel of selectors.split(",")) {
          const m = /^\s*\.([A-Za-z0-9_-]+)\s*$/.exec(sel);
          if (m) rules.push({ cls: m[1], decls });
        }
      }
    }
    node.children.forEach(visit);
  };
  visit(root);
  return rules;
}

const PAINT_KEYS = [
  "fill",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "fill-rule",
  "opacity",
];

/**
 * Convert an icon's SVG text and return `{ viewBox: [x, y, w, h], children }`:
 * contract elements (the node shape `{ name, attrs, children, text }`) in the
 * icon's own coordinates. `label` names the icon in errors; `weight` is the
 * stroke weight for every stroked shape; `profile` `LINE_PROFILE` (DG-471) also allows 0.5.
 */
export function iconFromText(
  svgText,
  label,
  { weight = 1, palette = THEMES.light, profile } = {},
) {
  const weights = strokeWeightsOf(profile);
  if (!weights.includes(weight))
    throw new Error(
      profile === LINE_PROFILE
        ? `icon stroke weight must be ${weightWords(weights, "or")} under ${LINE_PROFILE}, not ${weight}`
        : `icon stroke weight must be 1 or 1.5, not ${weight}`,
    );
  const root = parseSvg(svgText);
  const viewBox = (root.attrs.viewBox ?? "0 0 48 48")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const rules = classRules(root);
  const defined = new Map();
  const index = (node) => {
    if (node.attrs?.id) defined.set(node.attrs.id, node);
    for (const child of node.children ?? []) index(child);
  };
  index(root);
  const using = new Set();
  const convert = (node, inherited) => {
    const name = localName(node);
    if (SKIPPED.has(name)) return null;
    if (name === "use") {
      const href = (node.attrs.href ?? node.attrs["xlink:href"] ?? "").trim();
      const target = href.startsWith("#") ? defined.get(href.slice(1)) : null;
      if (!target)
        throw new Error(
          `icon ${label} uses <use> of ${href || "nothing"}, which the illustration contract cannot carry`,
        );
      if (using.has(target))
        throw new Error(`icon ${label} uses <use> in a cycle`);
      using.add(target);
      try {
        const x = Number(node.attrs.x ?? 0);
        const y = Number(node.attrs.y ?? 0);
        const move = x || y ? `translate(${x} ${y})` : "";
        const own = node.attrs.transform ?? "";
        const transform = [own, move].filter(Boolean).join(" ");
        const style = { ...inherited };
        for (const key of PAINT_KEYS)
          if (node.attrs[key] != null) style[key] = node.attrs[key];
        Object.assign(style, styleDecls(node.attrs.style));
        const drawn = convert(target, style);
        if (!drawn) return null;
        return transform
          ? { name: "g", attrs: { transform }, children: [drawn], text: "" }
          : drawn;
      } finally {
        using.delete(target);
      }
    }
    if (name !== "g" && !SHAPES.has(name))
      throw new Error(
        `icon ${label} uses <${name}>, which the illustration contract cannot carry`,
      );
    if (node.attrs["clip-path"] || node.attrs.mask || node.attrs.filter)
      throw new Error(`icon ${label} uses a clip, mask or filter`);
    const style = { ...inherited };
    for (const cls of (node.attrs.class ?? "").split(/\s+/).filter(Boolean))
      for (const rule of rules)
        if (rule.cls === cls) Object.assign(style, rule.decls);
    for (const key of PAINT_KEYS)
      if (node.attrs[key] != null) style[key] = node.attrs[key];
    Object.assign(style, styleDecls(node.attrs.style));
    if (/url\(/.test(`${style.fill ?? ""}${style.stroke ?? ""}`))
      throw new Error(`icon ${label} paints with a gradient or pattern`);
    const attrs = {};
    if (node.attrs.transform) attrs.transform = node.attrs.transform;
    if (name === "g") {
      const children = node.children
        .map((c) => convert(c, style))
        .filter(Boolean);
      return children.length ? { name, attrs, children, text: "" } : null;
    }
    for (const key of GEOMETRY[name])
      if (node.attrs[key] != null) attrs[key] = node.attrs[key];
    const fill = colourToken(style.fill ?? "#000000", palette);
    const stroke = colourToken(style.stroke ?? "none", palette);
    attrs.fill = paint(fill);
    if (stroke !== "none") {
      attrs.stroke = paint(stroke);
      attrs["stroke-width"] = weight;
      attrs["vector-effect"] = "non-scaling-stroke";
      attrs["stroke-linecap"] = style["stroke-linecap"] ?? "round";
      attrs["stroke-linejoin"] = style["stroke-linejoin"] ?? "round";
    }
    if (style["fill-rule"]) attrs["fill-rule"] = style["fill-rule"];
    if (fill === "none" && stroke === "none") return null;
    return { name, attrs, children: [], text: "" };
  };
  const children = root.children.map((c) => convert(c, {})).filter(Boolean);
  if (!children.length) throw new Error(`icon ${label} draws nothing`);
  return { viewBox, children };
}

/**
 * A converted icon as one `g` element: `matrix` maps the unit square onto
 * the destination (a 1 x 1 icon at the origin), so callers scale and shear
 * it onto any plane.
 */
export function iconElementFrom({ viewBox, children }, matrix) {
  const [vx, vy, vw, vh] = viewBox;
  const m = multiply(matrix, [1 / vw, 0, 0, 1 / vh, -vx / vw, -vy / vh]);
  return {
    name: "g",
    attrs: { class: "icon", transform: `matrix(${m.join(" ")})` },
    children,
    text: "",
  };
}
