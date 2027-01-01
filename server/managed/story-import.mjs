/**
 * DG-222-C: the PowerPoint template importer. Server-only. `importPresentation(bytes, options)`
 * reads a `.potx` or `.pptx` (through the bounded package reader, `ooxml-package.mjs`) and
 * returns a DRAFT presentation template: nothing here publishes, stores or fetches anything.
 *
 * What it reads, from the first slide master and its layouts:
 *
 * - the theme's colour scheme, mapped to Atlas roles BY SLOT (`THEME_ROLES`), never by value: a
 *   theme whose `accent1` is any colour still gives the `accent` role. Only `surface-dark-deep`
 *   is derived (a darker mix of the `dk2` slot), and the report says so;
 * - the theme's body font and the master's title and body text sizes (the type scale);
 * - every layout's name, background surface, placeholders and pictures, each placeholder and
 *   picture in canvas px (the canvas is 1920 wide, its height from the slide's aspect ratio);
 * - each picture's `anchor` (`full`, `left`, `right`) and `flip` from its `a:xfrm`;
 * - the fixed zones (contrail, logo, footnote, page number, confidentiality) from the reference
 *   layout: the first dark title-and-content layout that carries a top-edge picture and a
 *   bottom-left logo (the light logo from the first light one).
 *
 * Each PowerPoint layout gets a suggested Atlas layout (`suggested`, with a `reason`). The draft
 * manifest takes each Atlas layout's regions from the first PowerPoint layout suggested for it
 * (the reference layouts for `title-content` and `title-content-light`); an Atlas layout the
 * deck has none for gets the generic default, marked `source: "default"`. Sections a deck does
 * not carry (primitives, vocabulary, contrast pairs, motion) are generic role-only defaults.
 *
 * What it does not import is listed in `notImported` (`{ layout, shape, reason, label? }`):
 * grouped shapes (a group holding or framing quotation glyphs is labelled "quote marks"),
 * effects, gradient fills, connectors, charts and tables outside placeholders, text boxes,
 * unsupported media and pictures in a form Atlas cannot draw.
 *
 * Artwork: one artwork id per PowerPoint layout that carries artwork (its largest picture or
 * plain filled rectangle that is not the logo), named by the Atlas layout (`cover-a`, `cover-b`,
 * ..., or the bare base when one layout has it). Every distinct media part becomes one catalog
 * piece (`slug`, default `slide-<first artwork id>`); the draft refers to it as
 * `design/<slug>`, and `inCatalog` says whether `options.catalogSlugs` already holds it. With
 * `options.withMedia` each piece carries its bytes (the extraction script writes them).
 *
 * For a design system import (DG-609, design-import-pptx.mjs) the result also carries the
 * theme's heading font (`theme.heading`) and `master`: the master's title and body text sizes in
 * pt and its own pictures (with `withMedia`, their bytes). The template draft never reads them.
 */
import { stringify } from "yaml";
import {
  attr,
  child,
  children,
  descendants,
  localName,
  openPackage,
  PackageError,
  parseXml,
  relsOf,
  resolveTarget,
} from "./ooxml-package.mjs";
import { validateTemplate } from "./story-template.mjs";

export { PackageError };

export const CANVAS_WIDTH = 1920;
const XML_BYTES = 8 * 1024 * 1024;
const EMU_PER_PT = 12700;
const REL_OFFICE = /\/officeDocument$/;
const REL_MASTER = /\/slideMaster$/;
const REL_LAYOUT = /\/slideLayout$/;
const REL_THEME = /\/theme$/;
const REL_IMAGE = /\/image$/;

/** Theme slot to Atlas role (RS-18 contract §2). `surface-dark-deep` is derived from `dk2`. */
export const THEME_ROLES = Object.freeze({
  surface: "lt1",
  "surface-alt": "lt2",
  "surface-dark": "dk2",
  ink: "dk1",
  "ink-strong": "dk2",
  "ink-inverse": "lt1",
  accent: "accent1",
  "accent-2": "accent3",
  highlight: "accent4",
  contrast: "accent5",
  muted: "accent6",
  link: "hlink",
  "link-visited": "folHlink",
});
const SLOTS = [
  "dk1",
  "lt1",
  "dk2",
  "lt2",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hlink",
  "folHlink",
];
/** A layout background's theme slot to the Atlas surface it is drawn as. */
const BACKGROUND_SURFACES = Object.freeze({
  dk1: "dark",
  dk2: "dark",
  accent2: "dark",
  lt1: "light",
  lt2: "light",
  accent1: "accent",
  accent3: "accent-2",
});
const MEDIA = Object.freeze({
  png: { mediaType: "image/png", extension: "png" },
  jpg: { mediaType: "image/jpeg", extension: "jpg" },
  jpeg: { mediaType: "image/jpeg", extension: "jpg" },
  svg: { mediaType: "image/svg+xml", extension: "svg" },
});
/** A part's media type by its extension (own keys only: a deck names the part); null if none. */
const mediaOf = (part) => {
  const extension = part.split(".").pop().toLowerCase();
  return Object.hasOwn(MEDIA, extension) ? MEDIA[extension] : null;
};
/** Quotation glyphs whose text boxes mark a decorative quote group. */
const QUOTE_GLYPHS = /[“”„«»"❝❞]/;
const ATLAS_LAYOUTS = Object.freeze([
  "cover",
  "section",
  "agenda",
  "title-content",
  "title-content-light",
  "title-2-content",
  "title-content-image",
  "image",
  "quote",
  "end",
  "appendix",
  "freeform",
]);
const ARTWORK_BASE = Object.freeze({
  cover: "cover",
  section: "divider",
  agenda: "agenda",
  end: "end",
  appendix: "appendix",
});

const round = (n) => Math.round(n);
const box = (b) => ({
  x: round(b.x),
  y: round(b.y),
  w: round(b.w),
  h: round(b.h),
});
const area = (b) => b.w * b.h;
const union = (boxes) => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const r = Math.max(...boxes.map((b) => b.x + b.w));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  return { x, y, w: r - x, h: bottom - y };
};
const textOf = (node) =>
  descendants(node, "t")
    .map((t) => t.text)
    .join("");
const hex6 = (value) =>
  typeof value === "string" && /^[0-9A-Fa-f]{6}$/.test(value)
    ? `#${value.toUpperCase()}`
    : null;
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** `hex` mixed toward black by `amount` (0..1). */
function darker(hex, amount) {
  const part = (i) =>
    Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - amount))
      .toString(16)
      .padStart(2, "0");
  return `#${part(1)}${part(3)}${part(5)}`.toUpperCase();
}

/**
 * The SVG elements catalog artwork may hold, by local name (a namespace prefix never changes
 * what an element is): plain shapes, groups, gradients, clipping and text. Everything else is
 * refused, among it `script`, `foreignObject`, `image`, `use`, `a`, `style` and the SMIL
 * animations (`set`, `animate*`), which can rewrite a link at run time.
 */
const SVG_ELEMENTS = new Set([
  "svg",
  "g",
  "defs",
  "title",
  "desc",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "linearGradient",
  "radialGradient",
  "stop",
  "clipPath",
  "mask",
  "text",
  "tspan",
]);

/** Whether an SVG's text is safe to serve as catalog artwork (no script, links or embeds). */
export function svgIsSafe(text) {
  if (typeof text !== "string" || !/<svg[\s>]/i.test(text)) return false;
  if (
    /<!DOCTYPE|<!ENTITY|<script|<foreignObject|<image[\s>/]|<use[\s>/]|<iframe|<embed|<object/i.test(
      text,
    ) ||
    /\son[a-z]+\s*=/i.test(text) ||
    /(?:xlink:)?href\s*=\s*["'](?!#)/i.test(text) ||
    /url\(\s*['"]?(?!#)/i.test(text) ||
    /@import/i.test(text)
  )
    return false;
  let root;
  try {
    root = parseXml(text, { maxNodes: 100000, maxDepth: 64 });
  } catch {
    return false;
  }
  if (localName(root.name) !== "svg") return false;
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!SVG_ELEMENTS.has(localName(node.name))) return false;
    for (const [name, value] of Object.entries(node.attrs)) {
      const local = localName(name).toLowerCase();
      if (local.startsWith("on")) return false;
      if (local === "href" && !value.startsWith("#")) return false;
      if (/url\(\s*['"]?(?!#)/i.test(value) || /@import/i.test(value))
        return false;
    }
    if (/url\(\s*['"]?(?!#)|@import/i.test(node.text)) return false;
    stack.push(...node.children);
  }
  return true;
}

/** A picture's `a:srcRect` as fractions `{ l, t, r, b }` (null when uncropped). */
function cropOf(rect) {
  if (!rect) return null;
  const crop = {};
  for (const k of ["l", "t", "r", "b"]) {
    const v = Number(attr(rect, k) ?? 0);
    crop[k] = Number.isFinite(v) ? v / 100000 : 0;
  }
  if (Object.values(crop).every((v) => v === 0)) return null;
  if (crop.l + crop.r >= 1 || crop.t + crop.b >= 1) return null;
  return crop;
}

const SVG_TAG = /<svg\b[^>]*>/i;
const LEADING_NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/i;
const SIZE_ATTRIBUTES =
  /\s(?:viewBox|width|height|preserveAspectRatio)\s*=\s*("[^"]*"|'[^']*')/gi;
const trimmed = (n) => String(Math.round(n * 1000) / 1000);
/**
 * The SVG `text` cropped to `crop` (fractions of its viewBox) and stretched to the picture's box,
 * as PowerPoint draws a cropped picture; null when the root element has no usable viewBox or size.
 */
export function cropSvg(text, crop) {
  const tag = SVG_TAG.exec(text);
  if (!tag) return null;
  const read = (name) =>
    new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag[0])?.[1];
  let view = read("viewBox")
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (!view || view.length !== 4 || !view.every(Number.isFinite)) {
    const w = LEADING_NUMBER.exec(read("width") ?? "")?.[0];
    const h = LEADING_NUMBER.exec(read("height") ?? "")?.[0];
    view = w && h ? [0, 0, Number(w), Number(h)] : null;
  }
  if (!view || !(view[2] > 0 && view[3] > 0)) return null;
  const [x, y, w, h] = view;
  const cropped = [
    x + crop.l * w,
    y + crop.t * h,
    w * (1 - crop.l - crop.r),
    h * (1 - crop.t - crop.b),
  ];
  const rest = tag[0].replace(SIZE_ATTRIBUTES, "").replace(/^<svg\b/i, "");
  const head = `<svg viewBox="${cropped.map(trimmed).join(" ")}" preserveAspectRatio="none"${rest}`;
  return (
    text.slice(0, tag.index) + head + text.slice(tag.index + tag[0].length)
  );
}

function readRels(pkg, part) {
  const name = relsOf(part);
  if (!pkg.has(name)) return [];
  const root = parseXml(pkg.text(name, XML_BYTES));
  return children(root, "Relationship").map((rel) => ({
    id: attr(rel, "Id"),
    type: attr(rel, "Type") ?? "",
    target:
      attr(rel, "TargetMode") === "External"
        ? null
        : resolveTarget(part, attr(rel, "Target")),
  }));
}
const relById = (rels, id) => rels.find((r) => r.id === id && r.target);
/** The relationship id of a list entry (`r:id`, any prefix; the bare `id` is a numeric id). */
const relIdOf = (node) => {
  const key = Object.keys(node?.attrs ?? {}).find(
    (k) => k.includes(":") && localName(k) === "id",
  );
  return key === undefined ? undefined : node.attrs[key];
};

function readPart(pkg, name) {
  if (!name || !pkg.has(name))
    throw new PackageError(
      "missing-part",
      "The file is not a PowerPoint presentation or template.",
    );
  return parseXml(pkg.text(name, XML_BYTES));
}

/** The theme: slot values, fonts. */
function readTheme(root) {
  const scheme = child(root, "themeElements/clrScheme");
  const slots = {};
  for (const slot of SLOTS) {
    const node = child(scheme, slot);
    const srgb = child(node, "srgbClr");
    const sys = child(node, "sysClr");
    slots[slot] = hex6(attr(srgb, "val")) ?? hex6(attr(sys, "lastClr"));
  }
  const font = (kind) =>
    attr(child(root, `themeElements/fontScheme/${kind}/latin`), "typeface");
  return {
    name: attr(scheme, "name") ?? null,
    slots,
    body: font("minorFont"),
    heading: font("majorFont"),
  };
}

/** Geometry of a shape's `xfrm` in canvas px (or null), with its flips. */
function geometryOf(shape, scale) {
  const xfrm =
    child(shape, "spPr/xfrm") ??
    child(shape, "grpSpPr/xfrm") ??
    child(shape, "xfrm");
  const off = child(xfrm, "off");
  const ext = child(xfrm, "ext");
  if (!off || !ext) return null;
  const n = (v) => Number(v) / scale;
  const at = {
    x: n(attr(off, "x")),
    y: n(attr(off, "y")),
    w: n(attr(ext, "cx")),
    h: n(attr(ext, "cy")),
  };
  if (![at.x, at.y, at.w, at.h].every(Number.isFinite)) return null;
  return {
    at,
    flipH: attr(xfrm, "flipH") === "1" || attr(xfrm, "flipH") === "true",
    flipV: attr(xfrm, "flipV") === "1" || attr(xfrm, "flipV") === "true",
  };
}

function placeholderOf(shape) {
  const ph =
    child(shape, "nvSpPr/nvPr/ph") ??
    child(shape, "nvPicPr/nvPr/ph") ??
    child(shape, "nvGraphicFramePr/nvPr/ph");
  if (!ph) return null;
  return { type: attr(ph, "type") ?? "body", idx: attr(ph, "idx") ?? null };
}
const shapeName = (shape) =>
  attr(descendants(shape, "cNvPr")[0], "name") ?? localName(shape.name);

/** The anchor a picture's box implies on a canvas `width` wide, or null when it floats. */
export function anchorOf(at, width, height) {
  const slack = 2;
  const touchesLeft = at.x <= slack;
  const touchesRight = at.x + at.w >= width - slack;
  if (
    touchesLeft &&
    touchesRight &&
    (height === undefined || at.h >= height * 0.5)
  )
    return "full";
  if (touchesRight) return "right";
  if (touchesLeft) return "left";
  return null;
}

/** A colour node (`schemeClr`, `srgbClr`, `sysClr`) resolved through `clrMap` to a slot/value. */
function colourOf(node, clrMap, slots) {
  const scheme = child(node, "schemeClr");
  if (scheme) {
    const val = attr(scheme, "val");
    // Own keys and known slots only: the deck names both `val` and the map's values.
    const mapped = Object.hasOwn(clrMap, val) ? clrMap[val] : null;
    const slot = [mapped, val].find((s) => SLOTS.includes(s)) ?? null;
    const modified = scheme.children.length > 0;
    return { slot, value: slot ? slots[slot] : null, modified };
  }
  const srgb = hex6(attr(child(node, "srgbClr"), "val"));
  if (srgb) return { slot: null, value: srgb, modified: false };
  const sys = hex6(attr(child(node, "sysClr"), "lastClr"));
  if (sys) return { slot: null, value: sys, modified: false };
  return null;
}

/** The fill of a shape's `spPr`: `{ kind: solid|gradient|picture|pattern|none, colour? }`. */
function fillOf(spPr, clrMap, slots) {
  if (!spPr) return { kind: "none" };
  for (const c of spPr.children) {
    const name = localName(c.name);
    if (name === "solidFill")
      return { kind: "solid", colour: colourOf(c, clrMap, slots) };
    if (name === "gradFill") return { kind: "gradient" };
    if (name === "blipFill") return { kind: "picture" };
    if (name === "pattFill") return { kind: "pattern" };
    if (name === "noFill") return { kind: "none" };
  }
  return { kind: "default" };
}
const hasEffects = (shape) =>
  descendants(shape, "effectLst").some((e) => e.children.length > 0) ||
  descendants(shape, "effectDag").length > 0 ||
  descendants(shape, "scene3d").length > 0 ||
  descendants(shape, "sp3d").length > 0;

function mapOf(node) {
  const out = {};
  for (const key of [
    "bg1",
    "tx1",
    "bg2",
    "tx2",
    "accent1",
    "accent2",
    "accent3",
    "accent4",
    "accent5",
    "accent6",
    "hlink",
    "folHlink",
  ]) {
    const v = attr(node, key);
    // A colour map maps onto theme slots only; any other value is ignored.
    if (SLOTS.includes(v)) out[key] = v;
  }
  return out;
}

/**
 * One shape tree (a master's or a layout's) read into placeholders, pictures, filled rectangles
 * and the "not imported" findings. A picture or rectangle carries as `notes` the findings about
 * itself (its effects, its cropping); `overruled` are findings a later one about the same shape
 * makes untrue. Both are the same objects as in `notImported`.
 */
function readTree(tree, { rels, scale, clrMap, slots, layoutName }) {
  const placeholders = [];
  const pictures = [];
  const rects = [];
  const notImported = [];
  const overruled = [];
  const quoteText = [];
  const groups = [];
  const skip = (shape, reason, detail) =>
    notImported.push({
      layout: layoutName,
      shape: shapeName(shape),
      reason,
      ...(detail ? { detail } : {}),
    });
  for (const shape of tree?.children ?? []) {
    const from = notImported.length;
    const kind = localName(shape.name);
    if (kind === "nvGrpSpPr" || kind === "grpSpPr" || kind === "extLst")
      continue;
    if (kind === "grpSp") {
      groups.push(shape);
      continue;
    }
    if (kind === "cxnSp") {
      skip(shape, "connector");
      continue;
    }
    if (kind === "AlternateContent") {
      skip(
        shape,
        "alternate content",
        "Content with a fallback form is not imported.",
      );
      continue;
    }
    if (kind === "contentPart") {
      skip(shape, "ink");
      continue;
    }
    const ph = placeholderOf(shape);
    const geometry = geometryOf(shape, scale);
    if (ph) {
      placeholders.push({
        ...ph,
        name: shapeName(shape),
        at: geometry?.at ?? null,
        node: shape,
      });
      continue;
    }
    if (kind === "graphicFrame") {
      skip(
        shape,
        "table or chart",
        "Only table and chart placeholders become regions.",
      );
      continue;
    }
    if (kind === "pic") {
      if (!geometry) {
        skip(shape, "picture without position");
        continue;
      }
      const blip = descendants(shape, "blip")[0];
      const svgBlip = descendants(shape, "svgBlip")[0];
      const pick = (node) => {
        const rel = relById(rels, attr(node, "embed"));
        return rel && REL_IMAGE.test(rel.type) ? rel.target : null;
      };
      const svgPart = svgBlip ? pick(svgBlip) : null;
      const rasterPart = blip ? pick(blip) : null;
      const media = [svgPart, rasterPart].find((p) => p && mediaOf(p));
      if (!media) {
        skip(
          shape,
          "unsupported media",
          "Only PNG, JPEG and SVG pictures are imported.",
        );
        continue;
      }
      const crop = cropOf(descendants(shape, "srcRect")[0]);
      if (hasEffects(shape))
        skip(shape, "effects", "The picture is imported without its effects.");
      // An SVG is cropped through its viewBox; a raster picture would need re-encoding.
      if (crop && !media.toLowerCase().endsWith(".svg"))
        skip(shape, "cropping", "The raster picture is imported uncropped.");
      pictures.push({
        name: shapeName(shape),
        part: media,
        crop,
        ...geometry,
        notes: notImported.slice(from),
      });
      continue;
    }
    if (kind === "sp") {
      const spPr = child(shape, "spPr");
      const fill = fillOf(spPr, clrMap, slots);
      const text = textOf(shape);
      const geom = attr(child(spPr, "prstGeom"), "prst");
      if (text.trim() !== "") {
        if (QUOTE_GLYPHS.test(text) && text.trim().length <= 3)
          quoteText.push(shape);
        else skip(shape, "text box", "Fixed text on a layout is not imported.");
        continue;
      }
      if (fill.kind === "gradient") {
        skip(shape, "gradient", "Gradient fills are not imported.");
        continue;
      }
      if (hasEffects(shape))
        skip(shape, "effects", "The shape is imported without its effects.");
      if (
        fill.kind === "solid" &&
        geometry &&
        (geom === "rect" || geom === undefined) &&
        fill.colour?.value
      ) {
        rects.push({
          name: shapeName(shape),
          ...geometry,
          colour: fill.colour,
          notes: notImported.slice(from),
        });
        continue;
      }
      overruled.push(...notImported.slice(from));
      skip(
        shape,
        "shape",
        fill.kind === "solid"
          ? `A ${geom ?? "custom"} shape is not imported.`
          : "An unfilled or styled shape is not imported.",
      );
    }
  }
  for (const group of groups) {
    const inner = descendants(group, "sp");
    const glyphs = inner.some((s) => QUOTE_GLYPHS.test(textOf(s)));
    const framesQuote = glyphs || quoteText.length > 0;
    const gradient = descendants(group, "gradFill").length > 0;
    notImported.push({
      layout: layoutName,
      shape: shapeName(group),
      reason: "grouped shape",
      ...(framesQuote ? { label: "quote marks" } : {}),
      detail: `A group of ${descendants(group, "cNvPr").length - 1} shapes${gradient ? " with gradient fills" : ""}${hasEffects(group) ? " with effects" : ""}.`,
    });
  }
  for (const glyph of quoteText)
    notImported.push({
      layout: layoutName,
      shape: shapeName(glyph),
      reason: "text box",
      label: "quote marks",
      detail: "A decorative quotation glyph.",
    });
  return { placeholders, pictures, rects, notImported, overruled };
}

/** The surface a layout's background implies: `{ surface, slot, tone, background }`. */
function surfaceOf(layoutRoot, masterRoot, clrMap, slots) {
  const bgOf = (root) => child(root, "cSld/bg");
  const bg = bgOf(layoutRoot) ?? bgOf(masterRoot);
  let colour = null;
  let background = "inherited";
  const ref = child(bg, "bgRef");
  const pr = child(bg, "bgPr");
  if (ref) {
    colour = colourOf(ref, clrMap, slots);
    background = "theme";
  } else if (pr) {
    const fill = fillOf(pr, clrMap, slots);
    background = fill.kind;
    if (fill.kind === "solid") colour = fill.colour;
  }
  // Without a resolvable background colour, `bg1` (through the layout's colour map) decides.
  const bg1 = Object.hasOwn(clrMap, "bg1") ? clrMap.bg1 : "lt1";
  const slot = colour?.slot ?? (colour ? null : bg1);
  const value = colour?.value ?? (slot ? slots[slot] : null);
  const tone = value ? (luminance(value) < 0.2 ? "dark" : "light") : "light";
  const surface =
    (slot && Object.hasOwn(BACKGROUND_SURFACES, slot)
      ? BACKGROUND_SURFACES[slot]
      : null) ?? tone;
  return { surface, slot, tone, background };
}

/** The placeholder geometry of a layout, inheriting from the master by type and index. */
function placeholderBoxes(layoutPh, masterPh) {
  return layoutPh.map((ph) => {
    if (ph.at) return ph;
    const inherited =
      masterPh.find((m) => m.idx !== null && m.idx === ph.idx && m.at) ??
      masterPh.find((m) => m.type === ph.type && m.at) ??
      (ph.type === "ctrTitle"
        ? masterPh.find((m) => m.type === "title" && m.at)
        : undefined) ??
      (ph.type === "subTitle"
        ? masterPh.find((m) => m.type === "body" && m.at)
        : undefined);
    return { ...ph, at: inherited?.at ?? null };
  });
}

/** The suggested Atlas layout of one PowerPoint layout, with a reason. */
function suggest(info, width, height) {
  const name = info.name.toLowerCase();
  const ph = info.placeholders.filter(
    (p) => p.at && !["sldNum", "dt", "ftr", "hdr"].includes(p.type),
  );
  const of = (type) => ph.filter((p) => p.type === type);
  const content = ph.filter(
    (p) =>
      ["body", "obj", "tbl", "chart"].includes(p.type) && p.at.h > height * 0.3,
  );
  const pics = of("pic");
  const titled = of("title").length + of("ctrTitle").length > 0;
  const result = (suggested, reason) => ({ suggested, reason });
  if (/appendix/.test(name)) return result("appendix", "Named an appendix.");
  if (/quote/.test(name) || info.quoteMarks)
    return result("quote", "Named a quote or carries quotation glyphs.");
  if (/agenda/.test(name)) return result("agenda", "Named an agenda.");
  if (/\bend\b|closing|thank/.test(name))
    return result("end", "Named a closing slide.");
  if (info.type === "secHead" || /divider|section/.test(name))
    return result("section", "A section header layout.");
  if (info.type === "title" || /cover|title slide/.test(name))
    return result("cover", "A title slide layout.");
  const centre = of("ctrTitle")[0];
  if (centre) {
    return centre.at.x > width * 0.4
      ? result(
          "section",
          "A centred title on the right half reads as a section divider.",
        )
      : result("cover", "A centred title on the left reads as a cover.");
  }
  const fullPic = pics.find((p) => p.at.w >= width - 2 && p.at.h >= height - 2);
  if (fullPic) return result("image", "A full-canvas picture placeholder.");
  if (pics.length && titled)
    return result(
      "title-content-image",
      "A title, content and a picture placeholder.",
    );
  const side = content.filter(
    (p) => p.at.w > width * 0.3 && p.at.w < width * 0.6,
  );
  if (
    titled &&
    side.length >= 2 &&
    side.some((a) => side.some((b) => a !== b && a.at.x + a.at.w <= b.at.x + 1))
  )
    return result("title-2-content", "Two content placeholders side by side.");
  if (titled && content.some((p) => p.at.w >= width * 0.6))
    return info.surface.tone === "dark"
      ? result(
          "title-content",
          "A title and one wide content placeholder on a dark surface.",
        )
      : result(
          "title-content-light",
          "A title and one wide content placeholder on a light surface.",
        );
  return result(
    "freeform",
    titled
      ? "A title without a content placeholder."
      : "No title or content placeholder matched.",
  );
}

// ---------------------------------------------------------------------------------------------
// Regions of the draft layouts (generic constraints; geometry from the deck).

const BLOCKS = Object.freeze({
  type: "blocks",
  required: true,
  positionable: true,
  allow: ["markdown", "primitives", "embeds", "html", "box"],
  maxBoxes: 8,
});
const sortY = (list) =>
  [...list].sort((a, b) => a.at.y - b.at.y || a.at.x - b.at.x);

function regionsFor(atlas, info, zones) {
  const inZone = (p) =>
    Object.values(zones).some(
      (z) => z && Math.abs(z.x - p.at.x) <= 2 && Math.abs(z.y - p.at.y) <= 2,
    );
  const ph = info.placeholders.filter(
    (p) =>
      p.at && !["sldNum", "dt", "ftr", "hdr"].includes(p.type) && !inZone(p),
  );
  const of = (...types) => sortY(ph.filter((p) => types.includes(p.type)));
  const title = of("title", "ctrTitle")[0];
  const subtitle = of("subTitle")[0];
  const bodies = of("body", "obj", "tbl", "chart");
  const pics = of("pic");
  const r = {};
  const at = (p) => box(p.at);
  switch (atlas) {
    case "cover": {
      if (title)
        r.title = {
          type: "inline",
          required: true,
          max: 70,
          lines: 3,
          at: at(title),
        };
      if (subtitle) r.subtitle = { type: "inline", max: 80, at: at(subtitle) };
      const date =
        of("dt")[0] ??
        (bodies.length >= 2 ? bodies[bodies.length - 1] : undefined);
      const presenter = bodies.filter((b) => b !== date);
      if (presenter.length)
        r.presenter = {
          type: "lines",
          max: Math.min(presenter.length, 4) || 1,
          each: 40,
          at: box(union(presenter.map((p) => p.at))),
        };
      if (date) r.date = { type: "inline", max: 30, at: at(date) };
      if (pics[0]) r["customer-logo"] = { type: "image", at: at(pics[0]) };
      break;
    }
    case "section":
      if (title)
        r.title = { type: "inline", required: true, max: 50, at: at(title) };
      if (subtitle ?? bodies[0])
        r.kicker = { type: "inline", max: 120, at: at(subtitle ?? bodies[0]) };
      break;
    case "agenda":
      if (bodies.length)
        r.items = {
          type: "list",
          required: true,
          min: 3,
          max: 6,
          at: box(union(bodies.map((p) => p.at))),
        };
      break;
    case "title-content":
    case "title-content-light":
    case "freeform": {
      if (title)
        r.title = {
          type: "inline",
          required: true,
          max: 60,
          lines: 2,
          mark: "key-phrase",
          at: at(title),
        };
      if (subtitle && atlas !== "freeform")
        r.subtitle = { type: "inline", max: 90, lines: 1, at: at(subtitle) };
      const main = [...bodies].sort((a, b) => area(b.at) - area(a.at))[0];
      if (main)
        r[atlas === "freeform" ? "canvas" : "content"] = {
          ...BLOCKS,
          ...(atlas === "freeform" ? { maxBoxes: 16 } : {}),
          at: at(main),
        };
      break;
    }
    case "title-2-content": {
      if (title)
        r.title = {
          type: "inline",
          required: true,
          max: 60,
          lines: 2,
          mark: "key-phrase",
          at: at(title),
        };
      if (subtitle)
        r.subtitle = { type: "inline", max: 90, lines: 1, at: at(subtitle) };
      const sides = [...bodies]
        .sort((a, b) => area(b.at) - area(a.at))
        .slice(0, 2)
        .sort((a, b) => a.at.x - b.at.x);
      if (sides.length === 2) {
        r.left = { ...BLOCKS, at: at(sides[0]) };
        r.right = { ...BLOCKS, at: at(sides[1]) };
      }
      break;
    }
    case "title-content-image":
      if (title)
        r.title = {
          type: "inline",
          required: true,
          max: 40,
          lines: 2,
          mark: "key-phrase",
          at: at(title),
        };
      if (subtitle)
        r.subtitle = { type: "inline", max: 110, lines: 1, at: at(subtitle) };
      if (bodies[0])
        r.content = {
          ...BLOCKS,
          at: at([...bodies].sort((a, b) => area(b.at) - area(a.at))[0]),
        };
      if (pics[0]) r.image = { type: "image", required: true, at: at(pics[0]) };
      break;
    case "image":
      if (pics[0]) r.image = { type: "image", required: true, at: at(pics[0]) };
      break;
    case "quote":
      if (title)
        r.quote = {
          type: "inline",
          required: true,
          max: 180,
          lines: 4,
          at: at(title),
        };
      if (subtitle ?? bodies[0])
        r.attribution = {
          type: "inline",
          required: true,
          max: 80,
          at: at(subtitle ?? bodies[0]),
        };
      break;
    case "end": {
      const lines = sortY([
        ...(title ? [title] : []),
        ...(subtitle ? [subtitle] : []),
        ...bodies,
      ]);
      if (lines[0])
        r.cta = { type: "inline", required: true, max: 50, at: at(lines[0]) };
      if (lines[1]) r.contact = { type: "inline", max: 60, at: at(lines[1]) };
      break;
    }
    case "appendix": {
      const main = title ?? subtitle ?? bodies[0];
      if (main)
        r.title = { type: "inline", required: true, max: 50, at: at(main) };
      break;
    }
  }
  return r;
}

const MAIN = Object.freeze({
  cover: null,
  section: "kicker",
  agenda: "items",
  "title-content": "content",
  "title-content-light": "content",
  "title-2-content": null,
  "title-content-image": "content",
  image: "image",
  quote: "quote",
  end: null,
  appendix: null,
  freeform: "canvas",
});
const DESCRIPTION = Object.freeze({
  cover: "Opening slide with the presentation title.",
  section: "Section divider with a large title.",
  agenda: "Numbered agenda entries.",
  "title-content": "Title, subtitle and a content area.",
  "title-content-light": "The title-content layout on the light surface.",
  "title-2-content": "Title, subtitle and two content columns.",
  "title-content-image": "Title and content beside one image.",
  image: "One full-bleed figure or screenshot.",
  quote: "One quotation with attribution.",
  end: "Closing slide.",
  appendix: "Appendix divider.",
  freeform: "Title and a free canvas.",
});
const DENSITY = Object.freeze({
  "title-content": ["light", "medium", "heavy"],
  "title-content-light": ["light", "medium", "heavy"],
  "title-2-content": ["medium", "heavy"],
  "title-content-image": ["light", "medium"],
  agenda: ["light", "medium"],
  freeform: ["medium", "heavy"],
});

/** The generic regions of an Atlas layout the deck has no layout for, from the reference. */
function defaultRegions(atlas, reference, width, height) {
  const t = reference.title ?? {
    x: width * 0.037,
    y: height * 0.07,
    w: width * 0.926,
    h: height * 0.084,
  };
  const s = reference.subtitle ?? {
    x: t.x,
    y: t.y + t.h,
    w: t.w,
    h: height * 0.063,
  };
  const c = reference.content ?? {
    x: t.x,
    y: height * 0.268,
    w: t.w,
    h: height * 0.612,
  };
  const half = (c.w - width * 0.054) / 2;
  const left = { x: c.x, y: c.y, w: half, h: c.h };
  const right = { x: c.x + c.w - half, y: c.y, w: half, h: c.h };
  const titleRegion = {
    type: "inline",
    required: true,
    max: 60,
    lines: 2,
    mark: "key-phrase",
    at: box(t),
  };
  switch (atlas) {
    case "cover":
      return {
        title: {
          type: "inline",
          required: true,
          max: 70,
          lines: 3,
          at: box({ ...left, y: height * 0.26, h: height * 0.34 }),
        },
      };
    case "section":
      return {
        title: {
          type: "inline",
          required: true,
          max: 50,
          at: box({ ...left, y: height * 0.38, h: height * 0.21 }),
        },
        kicker: {
          type: "inline",
          max: 120,
          at: box({ ...left, y: height * 0.61, h: height * 0.13 }),
        },
      };
    case "agenda":
      return {
        items: { type: "list", required: true, min: 3, max: 6, at: box(right) },
      };
    case "title-2-content":
      return {
        title: titleRegion,
        subtitle: { type: "inline", max: 90, lines: 1, at: box(s) },
        left: { ...BLOCKS, at: box(left) },
        right: { ...BLOCKS, at: box(right) },
      };
    case "title-content-image":
      return {
        title: { ...titleRegion, max: 40 },
        subtitle: {
          type: "inline",
          max: 110,
          lines: 1,
          at: box({ ...s, w: half }),
        },
        content: { ...BLOCKS, at: box(left) },
        image: {
          type: "image",
          required: true,
          at: box({ x: right.x, y: 0, w: width - right.x, h: height }),
        },
      };
    case "image":
      return {
        image: {
          type: "image",
          required: true,
          at: { x: 0, y: 0, w: width, h: height },
        },
      };
    case "quote":
      return {
        quote: {
          type: "inline",
          required: true,
          max: 180,
          lines: 4,
          at: box({
            x: width * 0.19,
            y: height * 0.24,
            w: width * 0.59,
            h: height * 0.41,
          }),
        },
        attribution: {
          type: "inline",
          required: true,
          max: 80,
          at: box({
            x: width * 0.19,
            y: height * 0.68,
            w: width * 0.59,
            h: height * 0.06,
          }),
        },
      };
    case "end":
      return {
        cta: {
          type: "inline",
          required: true,
          max: 50,
          at: box({ ...left, y: height * 0.73, h: height * 0.07 }),
        },
      };
    case "appendix":
      return {
        title: {
          type: "inline",
          required: true,
          max: 50,
          at: box({ ...left, y: height * 0.61, h: height * 0.16 }),
        },
      };
    case "freeform":
      return {
        title: titleRegion,
        canvas: {
          ...BLOCKS,
          maxBoxes: 16,
          at: box({ ...c, y: t.y + t.h + 24, h: c.y + c.h - (t.y + t.h + 24) }),
        },
      };
    default:
      return {
        title: titleRegion,
        subtitle: { type: "inline", max: 90, lines: 1, at: box(s) },
        content: { ...BLOCKS, at: box(c) },
      };
  }
}

// ---------------------------------------------------------------------------------------------
// Generic role-only sections (a deck carries none of these).

const GENERIC = Object.freeze({
  surfaces: {
    dark: {
      background: "surface-dark",
      ink: "ink-inverse",
      title: "ink-inverse",
      subtitle: "highlight",
      iconBase: "ink-inverse",
      iconAccent: "accent",
    },
    light: {
      background: "surface",
      ink: "ink",
      title: "ink-strong",
      subtitle: "accent",
      iconBase: "muted",
      iconAccent: "accent",
    },
    accent: { background: "accent", ink: "ink-inverse" },
    "accent-2": { background: "accent-2", ink: "ink-inverse" },
  },
  contrast: {
    minimum: 4.5,
    allowed: [
      { ink: ["ink-inverse"], on: ["accent", "accent-2", "surface-dark"] },
    ],
    forbidden: [{ ink: ["ink", "muted"], on: ["accent", "accent-2"] }],
  },
  primitives: {
    card: {
      form: "container",
      attributes: {
        title: { type: "string", max: 48 },
        icon: { type: "icon" },
        tone: {
          type: "enum",
          values: ["accent", "accent-2", "neutral"],
          default: "accent",
        },
      },
      body: { max: 220, bullets: 5 },
      parents: ["card-row", "@region", "column", "box"],
    },
    "card-row": {
      form: "container",
      attributes: { cols: { type: "int", min: 2, max: 4 } },
      children: { of: ["card"], min: 2 },
      crowd: 4,
      parents: ["@region", "column", "box"],
    },
    stat: {
      form: "leaf",
      attributes: {
        value: { type: "string", max: 12, required: true },
        label: { type: "string", max: 60 },
      },
      perSlide: 6,
      parents: ["stat-grid", "@region", "column", "box"],
    },
    "stat-grid": {
      form: "container",
      attributes: { cols: { type: "int", min: 2, max: 3 } },
      children: { of: ["stat"], min: 2, max: 6 },
      parents: ["@region", "column", "box"],
    },
    columns: {
      form: "container",
      attributes: {
        ratio: { type: "enum", values: ["1:1", "2:1", "1:2"], default: "1:1" },
      },
      children: { of: ["column"], min: 2, max: 3 },
      parents: ["@region", "box"],
    },
    column: { form: "container", attributes: {}, parents: ["columns"] },
    callout: {
      form: "container",
      attributes: { icon: { type: "icon" } },
      body: { max: 200 },
      parents: ["@region", "column", "box"],
    },
  },
  motion: { transitions: ["none", "fade"], animations: ["appear"] },
  tones: { accents: ["accent", "accent-2", "highlight", "contrast"] },
  vocabulary: {
    ink: [
      "ink",
      "ink-strong",
      "ink-inverse",
      "accent",
      "accent-2",
      "highlight",
      "contrast",
      "muted",
    ],
    fills: { accent: "ink-inverse", "accent-2": "ink-inverse" },
    surfaces: ["dark", "light"],
    panels: { card: { padding: 3, gap: 2, radius: 8 } },
    spacing: { 1: 8, 2: 16, 3: 24, 4: 32 },
    grid: [2, 3],
  },
});

const slugify = (text, fallback) => {
  const slug = String(text ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^[^a-z]+/, "")
    .slice(0, 48)
    .replace(/-+$/, "");
  return slug || fallback;
};

/**
 * Imports `bytes` (a `.potx`/`.pptx`). Options: `template` (the draft's id, default from the
 * theme name), `iconSet` (the catalog icon set the draft names, default "icons"), `catalogSlugs`
 * (slugs the design catalog already holds), `slugPrefix` (default "slide-"), `withMedia`,
 * `limits` (package limits). Throws `PackageError` for an unreadable or out-of-bounds file.
 */
export function importPresentation(bytes, options = {}) {
  const pkg = openPackage(bytes, options.limits);
  const rootRels = readRels(pkg, "");
  const presentationPart = rootRels.find(
    (r) => REL_OFFICE.test(r.type) && r.target,
  )?.target;
  const presentation = readPart(pkg, presentationPart);
  const presentationRels = readRels(pkg, presentationPart);
  const size = child(presentation, "sldSz");
  const cx = Number(attr(size, "cx"));
  const cy = Number(attr(size, "cy"));
  if (!(cx > 0 && cy > 0))
    throw new PackageError(
      "missing-part",
      "The presentation has no slide size.",
    );
  const width = CANVAS_WIDTH;
  const height = Math.round((width * cy) / cx);
  const scale = cx / width;
  const pxPerPt = (width * EMU_PER_PT) / cx;
  const masterId = relIdOf(descendants(presentation, "sldMasterId")[0]);
  const masterPart =
    relById(presentationRels, masterId)?.target ??
    presentationRels.find((r) => REL_MASTER.test(r.type) && r.target)?.target;
  const master = readPart(pkg, masterPart);
  const masterRels = readRels(pkg, masterPart);
  const theme = readTheme(
    readPart(
      pkg,
      masterRels.find((r) => REL_THEME.test(r.type) && r.target)?.target,
    ),
  );
  const masterMap = mapOf(child(master, "clrMap"));
  const masterTree = readTree(child(master, "cSld/spTree"), {
    part: masterPart,
    rels: masterRels,
    scale,
    clrMap: masterMap,
    slots: theme.slots,
    layoutName: "(master)",
    pkg,
  });

  const layoutParts = [];
  for (const id of descendants(
    child(master, "sldLayoutIdLst"),
    "sldLayoutId",
  )) {
    const rel = relById(masterRels, relIdOf(id));
    if (rel && REL_LAYOUT.test(rel.type) && !layoutParts.includes(rel.target))
      layoutParts.push(rel.target);
  }
  if (!layoutParts.length)
    throw new PackageError("missing-part", "The slide master has no layouts.");

  const notImported = [...masterTree.notImported];
  const layouts = layoutParts.map((part, index) => {
    const root = readPart(pkg, part);
    const rels = readRels(pkg, part);
    const name = attr(child(root, "cSld"), "name") ?? `Layout ${index + 1}`;
    const override = child(root, "clrMapOvr/overrideClrMapping");
    const clrMap = override ? mapOf(override) : masterMap;
    const tree = readTree(child(root, "cSld/spTree"), {
      part,
      rels,
      scale,
      clrMap,
      slots: theme.slots,
      layoutName: name,
      pkg,
    });
    const findings = [...tree.notImported];
    const surface = surfaceOf(root, master, clrMap, theme.slots);
    if (["gradient", "picture", "pattern"].includes(surface.background))
      findings.push({
        layout: name,
        shape: "(background)",
        reason:
          surface.background === "gradient"
            ? "gradient"
            : `${surface.background} background`,
        detail:
          "The layout's background is imported as its surface colour only.",
      });
    notImported.push(...findings);
    return {
      index: index + 1,
      part,
      name,
      type: attr(root, "type") ?? null,
      surface,
      placeholders: placeholderBoxes(
        tree.placeholders,
        masterTree.placeholders,
      ),
      pictures: tree.pictures,
      rects: tree.rects,
      findings,
      overruled: tree.overruled,
      quoteMarks: tree.notImported.some((n) => n.label === "quote marks"),
    };
  });
  for (const layout of layouts)
    Object.assign(layout, suggest(layout, width, height));

  // Fixed zones, from the reference layouts.
  const topPicture = (l) =>
    l.pictures
      .filter(
        (p) => p.at.y <= 2 && p.at.h < height * 0.2 && p.at.w > width * 0.3,
      )
      .sort((a, b) => b.at.w - a.at.w)[0];
  const logoPicture = (l) =>
    l.pictures
      .filter(
        (p) =>
          p.at.y > height * 0.8 && p.at.x < width * 0.2 && p.at.w < width * 0.2,
      )
      .sort((a, b) => a.at.x - b.at.x)[0];
  const candidates = (suggested) =>
    layouts.filter((l) => l.suggested === suggested);
  const reference =
    candidates("title-content").find((l) => topPicture(l) && logoPicture(l)) ??
    candidates("title-content")[0] ??
    candidates("title-content-light").find(
      (l) => topPicture(l) && logoPicture(l),
    ) ??
    candidates("title-content-light")[0] ??
    null;
  const lightReference =
    candidates("title-content-light").find(
      (l) => topPicture(l) && logoPicture(l),
    ) ??
    candidates("title-content-light").find((l) => logoPicture(l)) ??
    candidates("title-content-light")[0] ??
    null;
  const zones = {};
  const zoneSource = {};
  const contrail = reference && topPicture(reference);
  const logo = reference && logoPicture(reference);
  const lightLogo = lightReference && logoPicture(lightReference);
  if (contrail) zones.contrail = box(contrail.at);
  if (logo ?? lightLogo) zones.logo = box((logo ?? lightLogo).at);
  if (reference) {
    const bottom = reference.placeholders.filter(
      (p) => p.at && p.at.y > height * 0.85,
    );
    const page =
      bottom.find((p) => p.type === "sldNum") ??
      masterTree.placeholders.find((p) => p.type === "sldNum" && p.at);
    const texts = sortY(
      bottom.filter(
        (p) => ["body", "ftr"].includes(p.type) && p.at.h < height * 0.06,
      ),
    );
    if (texts[0]) zones.footnote = box(texts[0].at);
    if (page?.at) zones["page-number"] = box(page.at);
    if (texts[1]) zones.confidentiality = box(texts[1].at);
    for (const key of Object.keys(zones)) zoneSource[key] = reference.name;
    if (!logo && lightLogo) zoneSource.logo = lightReference.name;
  }

  // Artwork: the logos, the contrail and one piece per artwork-bearing layout.
  const logoParts = new Set([logo?.part, lightLogo?.part].filter(Boolean));
  const artwork = [];
  const pieces = new Map();
  const prefix = options.slugPrefix ?? "slide-";
  const catalog = new Set(options.catalogSlugs ?? []);
  const pieceFor = (key, firstId, make) => {
    if (!pieces.has(key))
      pieces.set(key, { slug: `${prefix}${firstId}`, ...make(), usedBy: [] });
    return pieces.get(key);
  };
  const mediaPiece = (part, crop, firstId) => {
    const media = mediaOf(part);
    const svgCrop = media.extension === "svg" ? crop : null;
    const key = svgCrop ? `${part}#${Object.values(svgCrop).join(",")}` : part;
    return pieceFor(key, firstId, () => {
      const piece = {
        part,
        mediaType: media.mediaType,
        extension: media.extension,
        bytes: pkg.size(part),
        ...(svgCrop ? { crop: svgCrop } : {}),
      };
      if (media.extension === "svg") {
        const text = pkg.text(part, XML_BYTES);
        piece.safe =
          svgIsSafe(text) && (!svgCrop || cropSvg(text, svgCrop) !== null);
      }
      return piece;
    });
  };
  const add = (id, layout, source, item) => {
    const piece = source.part
      ? mediaPiece(source.part, source.crop, id)
      : pieceFor(
          `rect:${source.colour.slot ?? source.colour.value}`,
          id,
          () => ({
            part: null,
            mediaType: "image/svg+xml",
            extension: "svg",
            generated: "filled rectangle",
            fill: source.colour,
          }),
        );
    piece.usedBy.push(id);
    const anchor =
      anchorOf(source.at, width, height) ??
      (source.at.x + source.at.w / 2 > width / 2 ? "right" : "left");
    artwork.push({
      id,
      slug: piece.slug,
      layout: layout?.name ?? null,
      shape: source.name,
      at: box(source.at),
      anchor,
      flip: source.flipH,
      flipV: source.flipV,
      ...item,
    });
  };
  if (contrail) add("contrail-top", reference, contrail, { zone: "contrail" });
  if (lightLogo)
    add("logo", lightReference, lightLogo, { zone: "logo", surface: "light" });
  if (logo && logo.part !== lightLogo?.part)
    add("logo-inverse", reference, logo, { zone: "logo", surface: "dark" });
  else if (logo && !lightLogo)
    add("logo", reference, logo, {
      zone: "logo",
      surface: reference.surface.surface,
    });
  const bearing = {};
  for (const layout of layouts) {
    const base = ARTWORK_BASE[layout.suggested];
    if (!base) continue;
    const options2 = [
      ...layout.pictures.filter((p) => !logoParts.has(p.part)),
      ...layout.rects,
    ].sort((a, b) => area(b.at) - area(a.at));
    if (!options2.length) continue;
    (bearing[base] ??= []).push({
      layout,
      source: options2[0],
      rest: options2.slice(1),
    });
  }
  const layoutArtwork = {};
  for (const [base, list] of Object.entries(bearing)) {
    list.forEach(({ layout, source, rest }, i) => {
      const id =
        list.length === 1
          ? base
          : `${base}-${String.fromCharCode(97 + (i % 26))}${i >= 26 ? Math.floor(i / 26) : ""}`;
      add(id, layout, source, {});
      (layoutArtwork[layout.suggested] ??= []).push(id);
      for (const extra of rest)
        notImported.push({
          layout: layout.name,
          shape: extra.name,
          reason: "extra artwork",
          detail: "Only the largest picture of a layout becomes its artwork.",
        });
    });
  }
  for (const piece of pieces.values()) {
    piece.inCatalog = catalog.has(piece.slug);
    if (piece.safe === false)
      notImported.push({
        layout: null,
        shape: piece.part,
        reason: "unsafe svg",
        detail:
          "The SVG carries scripts, links or embedded content and cannot be served as is.",
      });
    if (options.withMedia) {
      if (piece.part && piece.crop && piece.safe)
        piece.data = Buffer.from(
          cropSvg(pkg.text(piece.part, XML_BYTES), piece.crop),
        );
      else if (piece.part) piece.data = pkg.read(piece.part);
      else {
        const { value } = piece.fill;
        piece.data = Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none"><rect width="100" height="100" fill="${value}"/></svg>\n`,
        );
      }
    }
  }

  // Tokens by slot.
  const tokens = {};
  const missing = [];
  for (const [role, slot] of Object.entries(THEME_ROLES)) {
    if (theme.slots[slot]) tokens[role] = theme.slots[slot];
    else missing.push(slot);
  }
  if (theme.slots.dk2)
    tokens["surface-dark-deep"] = darker(theme.slots.dk2, 0.4);
  const ordered = {};
  for (const role of [
    "surface",
    "surface-alt",
    "surface-dark",
    "surface-dark-deep",
    "ink",
    "ink-strong",
    "ink-inverse",
    "accent",
    "accent-2",
    "highlight",
    "contrast",
    "muted",
    "link",
    "link-visited",
  ])
    if (tokens[role]) ordered[role] = tokens[role];

  // Type scale from the master's text styles (hundredths of a point).
  const sizeOf = (style) => {
    const sz = Number(
      attr(child(master, `txStyles/${style}/lvl1pPr/defRPr`), "sz"),
    );
    return Number.isFinite(sz) && sz > 0
      ? Math.round((sz / 100) * pxPerPt)
      : null;
  };
  const titleSize = sizeOf("titleStyle") ?? 64;
  const bodySize = sizeOf("bodyStyle") ?? 36;
  const clampSize = (n) => Math.max(8, Math.min(400, Math.round(n)));
  const scaleSteps = {
    display: clampSize(titleSize * 1.375),
    title: clampSize(titleSize),
    subtitle: clampSize(titleSize * 0.75),
    lead: clampSize(bodySize * 1.22),
    body: clampSize(bodySize),
    "card-title": clampSize(bodySize * 0.89),
    "card-body": clampSize(bodySize * 0.78),
    small: clampSize(bodySize * 0.67),
    micro: clampSize(bodySize * 0.61),
  };

  // Draft layouts.
  const referenceRegions = reference
    ? regionsFor("title-content", reference, zones)
    : {};
  const refBoxes = {
    title: referenceRegions.title?.at,
    subtitle: referenceRegions.subtitle?.at,
    content: referenceRegions.content?.at,
  };
  const draftLayouts = {};
  const sources = {};
  for (const atlas of ATLAS_LAYOUTS) {
    const source =
      atlas === "title-content"
        ? reference
        : atlas === "title-content-light"
          ? lightReference
          : candidates(atlas)[0];
    let regions = source ? regionsFor(atlas, source, zones) : {};
    const usable =
      Object.keys(regions).length > 0 &&
      (MAIN[atlas] === null || regions[MAIN[atlas]]);
    if (!usable) regions = defaultRegions(atlas, refBoxes, width, height);
    sources[atlas] = usable ? source.name : null;
    const tones = [...new Set(candidates(atlas).map((l) => l.surface.surface))];
    const surface =
      source && usable
        ? source.surface.surface
        : atlas === "title-content-light" || atlas === "agenda"
          ? "light"
          : "dark";
    const surfaces = [...new Set([surface, ...tones])].filter(
      (s) => GENERIC.surfaces[s],
    );
    if (!surfaces.includes(surface)) surfaces.unshift("dark");
    draftLayouts[atlas] = {
      description: DESCRIPTION[atlas],
      density: DENSITY[atlas] ?? ["light"],
      surface: GENERIC.surfaces[surface] ? surface : surfaces[0],
      surfaces,
      ...(layoutArtwork[atlas]?.length
        ? { artwork: layoutArtwork[atlas] }
        : {}),
      main: MAIN[atlas],
      regions,
    };
  }

  const fixed = {};
  if (zones.contrail)
    fixed.contrail = { ...zones.contrail, artwork: "contrail-top" };
  if (zones.logo) {
    const logos = {};
    if (artwork.some((a) => a.id === "logo-inverse"))
      logos.dark = "logo-inverse";
    if (artwork.some((a) => a.id === "logo"))
      logos[
        artwork.some((a) => a.id === "logo-inverse")
          ? "light"
          : (artwork.find((a) => a.id === "logo").surface ?? "light")
      ] = "logo";
    fixed.logo = { ...zones.logo, logo: logos };
  }
  if (zones.footnote) fixed.footnote = { ...zones.footnote, text: "footnote" };
  if (zones["page-number"])
    fixed["page-number"] = { ...zones["page-number"], text: "page-number" };
  if (zones.confidentiality)
    fixed.confidentiality = {
      ...zones.confidentiality,
      text: "confidentiality",
    };

  const artworkSection = {};
  for (const a of artwork)
    artworkSection[a.id] = {
      ref: `design/${a.slug}`,
      anchor: a.anchor,
      flip: a.flip,
      // A panel keeps the width the master draws it at. A zone's picture fills its zone.
      ...(a.anchor !== "full" && !a.zone && a.at.w >= 1 && a.at.w <= width
        ? { width: a.at.w }
        : {}),
    };
  const fontName = (theme.body ?? "")
    .replace(/[^A-Za-z0-9 -]/g, "")
    .trim()
    .slice(0, 80);
  const iconSet = options.iconSet ?? "icons";
  const manifest = {
    template: slugify(options.template ?? theme.name, "imported"),
    version: "0.1.0",
    description:
      `Imported from the PowerPoint master${theme.name ? ` (theme "${theme.name.slice(0, 80)}")` : ""}.`.slice(
        0,
        200,
      ),
    canvas: { width, height },
    fonts: {
      family: fontName || "Inter",
      weights: { light: 300, regular: 400, medium: 500, bold: 700 },
    },
    tokens: ordered,
    scale: scaleSteps,
    surfaces: GENERIC.surfaces,
    defaultSurface: draftLayouts["title-content"].surface,
    contrast: GENERIC.contrast,
    fixed,
    artwork: artworkSection,
    layouts: draftLayouts,
    primitives: GENERIC.primitives,
    icons: {
      sets: {
        [iconSet]: {
          strokes: {
            base: ordered.ink ?? ordered["ink-strong"],
            accent: ordered.accent,
          },
        },
      },
      sizes: { sm: 32, md: 48, lg: 64 },
    },
    motion: GENERIC.motion,
    tones: GENERIC.tones,
    vocabulary: GENERIC.vocabulary,
    kinds: {},
  };
  // DG-609: the master's own pictures (in canvas px) and text sizes (pt), for a design system
  // import. Additive: the template draft above never reads them, and without `withMedia` no
  // picture is read at all, so a deck the template import accepted is never refused for them.
  // A picture whose part the package lacks is left out; an SVG over the XML bound, or one that
  // carries scripts, links or embedded content, is `safe: false` and carries no data.
  const ptOf = (style) => {
    const sz = Number(
      attr(child(master, `txStyles/${style}/lvl1pPr/defRPr`), "sz"),
    );
    return Number.isFinite(sz) && sz > 0 ? sz / 100 : null;
  };
  const masterPictures = masterTree.pictures
    .filter((p) => pkg.has(p.part))
    .map((p) => {
      const media = mediaOf(p.part);
      const picture = {
        name: p.name,
        part: p.part,
        at: box(p.at),
        mediaType: media.mediaType,
        extension: media.extension,
        bytes: pkg.size(p.part),
      };
      if (!options.withMedia) return picture;
      if (media.extension !== "svg") picture.data = pkg.read(p.part);
      else if (picture.bytes > XML_BYTES) picture.safe = false;
      else {
        const text = pkg.text(p.part, XML_BYTES);
        const cropped = p.crop ? cropSvg(text, p.crop) : text;
        picture.safe = svgIsSafe(text) && cropped !== null;
        if (picture.safe)
          picture.data = p.crop ? Buffer.from(cropped) : pkg.read(p.part);
      }
      return picture;
    });

  // DG-652: what one master or layout carries besides placeholders, for a design system import,
  // which places none of it. `unplaced`: every picture that is no logo and every filled
  // rectangle, also one that `artwork` or `notImported` names, with the findings about it as
  // `notes`; `notImported`: its other findings. `top` marks the wide top picture, which is no
  // logo even when it uses a logo's file. Additive; the template import's report does not carry
  // any of it.
  const carriedOf = ({ pictures, rects, findings, overruled }) => {
    const top = topPicture({ pictures });
    const unplaced = [
      ...pictures.filter((p) => p === top || !logoParts.has(p.part)),
      ...rects,
    ].map((shape) => ({
      name: shape.name,
      part: shape.part ?? null,
      top: shape === top,
      notes: shape.notes,
    }));
    const said = new Set([...overruled, ...unplaced.flatMap((p) => p.notes)]);
    return { unplaced, notImported: findings.filter((n) => !said.has(n)) };
  };

  const draft = structuredClone(manifest);
  const diagnostics = validateTemplate(draft);
  if (missing.length)
    diagnostics.push({
      code: "import-theme-slot",
      severity: "warning",
      path: "/tokens",
      message: `The theme has no value for ${missing.join(", ")}.`,
    });

  return {
    manifest: draft,
    yaml: stringify(draft, { lineWidth: 0 }),
    diagnostics,
    canvas: { width, height, slide: { cx, cy } },
    theme: {
      name: theme.name,
      slots: theme.slots,
      font: theme.body ?? null,
      heading: theme.heading ?? null,
      roles: { ...THEME_ROLES, "surface-dark-deep": "dk2 (derived, darker)" },
    },
    master: {
      sizes: { title: ptOf("titleStyle"), body: ptOf("bodyStyle") },
      pictures: masterPictures,
      ...carriedOf({ ...masterTree, findings: masterTree.notImported }),
    },
    reference: {
      dark: reference?.name ?? null,
      light: lightReference?.name ?? null,
    },
    zones: { ...zones },
    zoneSource,
    layouts: layouts.map((l) => ({
      index: l.index,
      name: l.name,
      suggested: l.suggested,
      reason: l.reason,
      surface: l.surface.surface,
      background: l.surface.slot,
      source:
        Object.values(sources).includes(l.name) &&
        sources[l.suggested] === l.name,
      ...carriedOf(l),
    })),
    draftSources: sources,
    artwork,
    pieces: [...pieces.values()],
    notImported,
  };
}
