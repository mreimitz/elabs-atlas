/**
 * RS-15 / DG-170: the client half of the illustration contract. A contract SVG (colours through
 * `var(--token)`, parts named by `data-part`) is drawn inline, so the page's palette and theme
 * reach it. The upload route already refused everything unsafe (`server/managed/asset-validation.mjs`);
 * this module does not trust that: it reads the uploaded text into a data tree through an
 * allow-list that mirrors the server's, and the drawing is built from that tree (`build-dom.ts`).
 * The raw text is never put in the page (no `innerHTML`); anything not on the list is dropped.
 *
 * Pure: the only environment it needs is a parser (`DOMParser` in a browser, any DOM in a test).
 * The lists below mirror the server's exports; `illustration-inline.test.mjs` fails when they
 * drift apart.
 *
 * DG-183: a drawing inside an illustration file (a "figure", `{ figure: true }`) is first checked
 * whole by the shared contract (`server/managed/svg-contract.mjs`, the rule the save routes and
 * MCP writes apply); a refused text draws nothing. The sanitised tree then also keeps the SMIL
 * animation elements and the one restricted stylesheet, parsed into data (`sheet`); `scopeIds`
 * turns that into the scoped text Atlas puts in the page. Outside figure mode both are dropped.
 */
import {
  checkSvgText,
  parseFigureStyle,
  serializeFigureStyle,
  type FigureStyle,
} from "../../../server/managed/svg-contract.mjs";

/**
 * The eleven colour tokens a contract asset may name (`ILLUSTRATION_TOKENS` on the server): the
 * seven of every drawing and, DG-471, the three line tones of a line figure and the side tone of
 * its solid accent hero.
 */
export const ILLUSTRATION_TOKEN_NAMES = [
  "ink",
  "ink-faint",
  "paper",
  "wash",
  "shade",
  "accent",
  "accent-2",
  "ink-edge",
  "ink-mid",
  "ink-mark",
  "accent-side",
] as const;
export type IllustrationTokenName = (typeof ILLUSTRATION_TOKEN_NAMES)[number];

const TOKEN_SET: ReadonlySet<string> = new Set(ILLUSTRATION_TOKEN_NAMES);

/** The part attributes with their closed values (`ILLUSTRATION_ATTRIBUTES` on the server). */
export const ILLUSTRATION_PART_ATTRIBUTES: Readonly<Record<string, RegExp>> =
  Object.freeze({
    "data-part": /^[A-Za-z][A-Za-z0-9_-]{0,63}$/,
    "data-role": /^(slab|prop|label|connector|group|decor)$/,
    "data-hover": /^(lift|tint|glow|float|none)$/,
    "data-axis": /^[xyz]$/,
    "data-slot": /^(label|icon|accent)$/,
    "data-motion": /^(draw|flow|pulse)(?: (draw|flow|pulse)){0,2}$/,
  });

export const ALLOWED_ELEMENTS: ReadonlySet<string> = new Set([
  "svg",
  "g",
  "defs",
  "symbol",
  "use",
  "title",
  "desc",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "textPath",
  "linearGradient",
  "radialGradient",
  "stop",
  "pattern",
  "clipPath",
  "mask",
  "marker",
]);

/** Presentation attributes; also the only properties a `style` may set. */
export const PRESENTATION_ATTRIBUTES: ReadonlySet<string> = new Set([
  "alignment-baseline",
  "baseline-shift",
  "clip-path",
  "clip-rule",
  "color",
  "color-interpolation",
  "color-rendering",
  "direction",
  "display",
  "dominant-baseline",
  "enable-background",
  "fill",
  "fill-opacity",
  "fill-rule",
  "font",
  "font-family",
  "font-size",
  "font-size-adjust",
  "font-stretch",
  "font-style",
  "font-variant",
  "font-weight",
  "glyph-orientation-horizontal",
  "glyph-orientation-vertical",
  "image-rendering",
  "isolation",
  "kerning",
  "letter-spacing",
  "marker",
  "marker-end",
  "marker-mid",
  "marker-start",
  "mask",
  "mix-blend-mode",
  "opacity",
  "overflow",
  "paint-order",
  "pointer-events",
  "shape-rendering",
  "stop-color",
  "stop-opacity",
  "stroke",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-opacity",
  "stroke-width",
  "text-anchor",
  "text-decoration",
  "text-rendering",
  "transform",
  "transform-origin",
  "unicode-bidi",
  "vector-effect",
  "visibility",
  "word-spacing",
  "writing-mode",
]);

/** Attributes without a namespace. `class` is left out: nothing in a contract asset styles by class. */
export const ALLOWED_ATTRIBUTES: ReadonlySet<string> = new Set([
  ...PRESENTATION_ATTRIBUTES,
  "id",
  "data-illustration-profile",
  "style",
  "lang",
  "role",
  "aria-hidden",
  "aria-label",
  "focusable",
  "viewBox",
  "preserveAspectRatio",
  "x",
  "y",
  "width",
  "height",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "x1",
  "y1",
  "x2",
  "y2",
  "d",
  "points",
  "pathLength",
  "dx",
  "dy",
  "rotate",
  "textLength",
  // Gradients, patterns, markers, clips and masks, as the server lists them.
  "offset",
  "gradientUnits",
  "gradientTransform",
  "spreadMethod",
  "fx",
  "fy",
  "fr",
  "patternUnits",
  "patternContentUnits",
  "patternTransform",
  "clipPathUnits",
  "maskUnits",
  "maskContentUnits",
  "markerWidth",
  "markerHeight",
  "markerUnits",
  "refX",
  "refY",
  "orient",
  "startOffset",
  "method",
  "spacing",
  "lengthAdjust",
  "textLength",
  "path",
  "side",
  "href",
]);

export const ALLOWED_FUNCTIONS: ReadonlySet<string> = new Set([
  "url",
  "rgb",
  "rgba",
  "hsl",
  "hsla",
  "matrix",
  "translate",
  "scale",
  "rotate",
  "skewx",
  "skewy",
  "var",
]);

export const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";
const XML_NS = "http://www.w3.org/XML/1998/namespace";

/** DG-183: the SMIL elements a figure may hold (`FIGURE_ANIMATION_ELEMENTS` on the server). */
export const FIGURE_ANIMATION_ELEMENTS: ReadonlySet<string> = new Set([
  "animate",
  "animateTransform",
  "animateMotion",
  "mpath",
]);

/** DG-183: attributes only an animation element reads (`FIGURE_ANIMATION_ATTRIBUTES`). */
export const FIGURE_ANIMATION_ATTRIBUTES: ReadonlySet<string> = new Set([
  "attributeName",
  "attributeType",
  "begin",
  "dur",
  "end",
  "min",
  "max",
  "restart",
  "repeatCount",
  "repeatDur",
  "calcMode",
  "values",
  "keyTimes",
  "keySplines",
  "keyPoints",
  "from",
  "to",
  "by",
  "additive",
  "accumulate",
  "type",
]);

/** DG-183: what an `animate` or `animateTransform` may change (`FIGURE_ANIMATABLE`). */
export const FIGURE_ANIMATABLE: ReadonlySet<string> = new Set([
  "opacity",
  "fill-opacity",
  "stroke-opacity",
  "stop-opacity",
  "fill",
  "stroke",
  "stop-color",
  "stroke-width",
  "stroke-dasharray",
  "stroke-dashoffset",
  "transform",
  "visibility",
  "display",
  "offset",
  "d",
  "points",
  "x",
  "y",
  "width",
  "height",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "x1",
  "y1",
  "x2",
  "y2",
]);

/** The closed values of the animation attributes that have them, as the server checks them. */
const FIGURE_CLOSED_VALUES: Readonly<Record<string, RegExp>> = Object.freeze({
  attributeType: /^(CSS|XML|auto)$/,
  calcMode: /^(discrete|linear|paced|spline)$/,
  additive: /^(replace|sum)$/,
  accumulate: /^(none|sum)$/,
  restart: /^(always|whenNotActive|never)$/,
  repeatCount: /^(indefinite|[0-9]{1,6}(\.[0-9]{1,6})?)$/,
});
const TRANSFORM_TYPES = /^(translate|scale|rotate|skewX|skewY)$/;
const ANIMATION_FILL = /^(freeze|remove)$/;

export const ILLUSTRATION_LIMITS = Object.freeze({
  /** Bytes of SVG text read (the standard's cap is 256 KiB). */
  maxChars: 262_144,
  maxDepth: 64,
  maxElements: 5_000,
});

/** A node of the sanitised tree: an element, or the text inside a text element. */
export interface SvgElement {
  tag: string;
  attrs: Record<string, string>;
  children: SvgNode[];
  /**
   * DG-183: on a figure's `style` element only, its stylesheet as parsed data (the raw text is
   * never kept). `scopeIds` replaces it with the scoped text child.
   */
  sheet?: FigureStyle;
}

/** DG-183: how `sanitiseIllustration` and `sanitiseElement` read the text. */
export interface SanitiseOptions {
  /**
   * A drawing inside an illustration file: refused unless the shared contract admits it in
   * figure mode; keeps SMIL animation and the restricted stylesheet; needs no contract marker.
   */
  figure?: boolean;
}
export type SvgNode = SvgElement | string;

/** The slots a document reference may set (`::image{label icon accent highlight}`). */
export interface IllustrationSlots {
  label?: string;
  icon?: string;
  accent?: string;
  highlight?: string;
}

// ------------------------------------------------------------------ values

// Control and invisible formatting characters, as the server refuses them.
const CONTROL =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;
const SCRIPT_SCHEME = /(?:javascript|vbscript|livescript|data):/;
const SCHEME = /[a-z][a-z0-9+.-]*:/;
const FRAGMENT = /^#[A-Za-z_][A-Za-z0-9_.-]*$/;
const URL_FRAGMENT = /^url\(#[A-Za-z_][A-Za-z0-9_.-]*\)$/i;
const VAR_CALL = /^var\(--([a-z0-9-]+)(?:,([^(),]+))?\)/;
const ID = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

/**
 * Whether `value` (after the parser decoded entities) may stay in an attribute `name`: the
 * server's value rules. `href` is a same-document fragment; any other value holds no scheme,
 * calls only the allowed functions, `url(` only as the whole value `url(#id)`, and `var(` only as
 * `var(--token)` or `var(--token, fallback)` with a contract token.
 */
export function valueAllowed(name: string, value: string): boolean {
  if (CONTROL.test(value) || value.includes("\\") || value.includes("/*"))
    return false;
  const squeezed = value.replace(/\s+/g, "").toLowerCase();
  if (SCRIPT_SCHEME.test(squeezed)) return false;
  if (name === "href" || name === "xlink:href") return FRAGMENT.test(value);
  if (SCHEME.test(squeezed)) return false;
  const call = /([a-z][a-z0-9]*)\(/g;
  for (let m = call.exec(squeezed); m; m = call.exec(squeezed)) {
    const fn = m[1] ?? "";
    if (!ALLOWED_FUNCTIONS.has(fn)) return false;
    if (fn === "url" && !URL_FRAGMENT.test(value.trim())) return false;
    if (fn === "var") {
      const parsed = VAR_CALL.exec(squeezed.slice(m.index));
      if (!parsed || !TOKEN_SET.has(parsed[1] ?? "")) return false;
    }
  }
  return true;
}

function styleAllowed(value: string): string | null {
  if (/[{}@<>]/.test(value)) return null;
  const kept: string[] = [];
  for (const declaration of value.split(";")) {
    if (declaration.trim() === "") continue;
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const body = declaration.slice(colon + 1).trim();
    if (
      PRESENTATION_ATTRIBUTES.has(property) &&
      body !== "" &&
      valueAllowed(property, body)
    )
      kept.push(`${property}: ${body}`);
  }
  return kept.length > 0 ? kept.join("; ") : null;
}

/**
 * DG-183: the extra rules of an attribute on a figure's animation element (`element`), as the
 * server's `checkAnimationAttribute`: `mpath` takes only its reference and id; `attributeName`
 * names one of `FIGURE_ANIMATABLE`; closed values stay closed. Null: the ordinary rules decide.
 */
function animationAttributeOf(
  element: string,
  name: string,
  value: string,
): [string, string] | null | undefined {
  if (element === "mpath")
    return name === "href" || name === "xlink:href" || name === "id"
      ? undefined
      : null;
  if (name === "attributeName") {
    if (!FIGURE_ANIMATABLE.has(value)) return null;
    if (element === "animateTransform" && value !== "transform") return null;
  } else if (name === "type") {
    if (element !== "animateTransform" || !TRANSFORM_TYPES.test(value))
      return null;
  } else if (name === "fill") {
    if (!ANIMATION_FILL.test(value)) return null;
  } else if (Object.hasOwn(FIGURE_CLOSED_VALUES, name)) {
    if (!FIGURE_CLOSED_VALUES[name]?.test(value)) return null;
  }
  if (FIGURE_ANIMATION_ATTRIBUTES.has(name))
    return valueAllowed(name, value) ? [name, value] : null;
  return undefined;
}

function attributeOf(
  attribute: Attr,
  inRoot: boolean,
  animation: string | null = null,
): [string, string] | null {
  const ns = attribute.namespaceURI;
  const local = attribute.localName;
  const value = attribute.value;
  let name: string;
  if (ns === null || ns === "") name = local;
  else if (ns === XLINK_NS && local === "href") name = "xlink:href";
  else if (ns === XML_NS && (local === "space" || local === "lang"))
    name = `xml:${local}`;
  else return null;
  if (animation !== null) {
    const decided = animationAttributeOf(animation, name, value);
    if (decided !== undefined) return decided;
  }
  if (name === "xlink:href")
    return valueAllowed(name, value) ? [name, value] : null;
  if (name.startsWith("xml:")) return [name, value];
  if (name === "data-illustration-profile")
    return inRoot && value === "atlas-brand/1" ? [name, value] : null;
  if (Object.hasOwn(ILLUSTRATION_PART_ATTRIBUTES, name))
    return ILLUSTRATION_PART_ATTRIBUTES[name]?.test(value)
      ? [name, value]
      : null;
  if (name.startsWith("data-") || name.startsWith("on")) return null;
  if (name === "id") return ID.test(value) ? [name, value] : null;
  if (name === "style") {
    const style = styleAllowed(value);
    return style ? [name, style] : null;
  }
  if (!ALLOWED_ATTRIBUTES.has(name)) return null;
  return valueAllowed(name, value) ? [name, value] : null;
}

// ------------------------------------------------------------------ tree

const TEXT_PARENTS: ReadonlySet<string> = new Set([
  "text",
  "tspan",
  "textPath",
  "title",
  "desc",
]);

/**
 * The sanitised tree of `root` (an SVG `Element`), or null when it is not an SVG root. Elements
 * not on the list are dropped with everything inside them; attributes not on the list, or with a
 * value the rules refuse, are dropped alone. Past the limits the whole drawing is refused.
 * DG-183: with `{ figure: true }` the SMIL animation elements (an `mpath` only directly inside an
 * `animateMotion`, nothing else inside an animation element) and `style` elements (as a parsed
 * `sheet`; one that does not parse is dropped) are kept too.
 */
export function sanitiseElement(
  root: Element,
  options: SanitiseOptions = {},
): SvgElement | null {
  if (root.namespaceURI !== SVG_NS || root.localName !== "svg") return null;
  const profile = root.getAttribute("data-illustration-profile");
  if (profile !== null && profile !== "atlas-brand/1") return null;
  const figure = options.figure === true;
  let count = 0;
  let tooBig = false;
  /** Whether a figure keeps `child` (an SVG element) inside `parent`. */
  const figureChild = (parent: string, child: string): boolean => {
    if (!figure) return false;
    if (child === "mpath") return parent === "animateMotion";
    return FIGURE_ANIMATION_ELEMENTS.has(child) || child === "style";
  };
  const walk = (element: Element, depth: number): SvgElement | null => {
    if (depth > ILLUSTRATION_LIMITS.maxDepth) {
      tooBig = true;
      return null;
    }
    if (++count > ILLUSTRATION_LIMITS.maxElements) {
      tooBig = true;
      return null;
    }
    const tag = element.localName;
    if (tag === "style") {
      const parsed = parseFigureStyle(element.textContent ?? "");
      return parsed.ok
        ? { tag: "style", attrs: {}, children: [], sheet: parsed.sheet }
        : null;
    }
    const animation = figure && FIGURE_ANIMATION_ELEMENTS.has(tag) ? tag : null;
    const attrs: Record<string, string> = {};
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.namespaceURI === "http://www.w3.org/2000/xmlns/") continue;
      const kept = attributeOf(attribute, depth === 0, animation);
      if (kept && !Object.hasOwn(attrs, kept[0])) attrs[kept[0]] = kept[1];
    }
    const children: SvgNode[] = [];
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === 3 || child.nodeType === 4) {
        if (TEXT_PARENTS.has(tag)) {
          const text = child.nodeValue ?? "";
          if (!CONTROL.test(text) && text !== "") children.push(text);
        }
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      if (el.namespaceURI !== SVG_NS) continue;
      // An animation element holds nothing but an animateMotion's one mpath.
      if (animation !== null) {
        if (!(el.localName === "mpath" && animation === "animateMotion"))
          continue;
      } else if (
        !ALLOWED_ELEMENTS.has(el.localName) &&
        !figureChild(tag, el.localName)
      )
        continue;
      const next = walk(el, depth + 1);
      if (next) children.push(next);
    }
    return { tag, attrs, children };
  };
  const tree = walk(root, 0);
  return tooBig ? null : tree;
}

/** Reads SVG text into a document, or null for text that is not well-formed SVG. */
export function parseSvgText(text: string): Element | null {
  if (text.length > ILLUSTRATION_LIMITS.maxChars) return null;
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = doc.documentElement;
  if (!root || root.localName !== "svg") return null;
  if (doc.getElementsByTagName("parsererror").length > 0) return null;
  return root;
}

/** Whether the tree is a contract asset: some part is named, or a token is used. */
export function isContractTree(tree: SvgElement): boolean {
  const visit = (node: SvgNode): boolean => {
    if (typeof node === "string") return false;
    if (Object.hasOwn(node.attrs, "data-part")) return true;
    for (const value of Object.values(node.attrs))
      if (value.includes("var(--")) return true;
    return node.children.some(visit);
  };
  return visit(tree);
}

/**
 * The sanitised tree of a contract asset, or null when the text is a plain SVG (it keeps the
 * picture path), is not well-formed, or is refused by the limits.
 * DG-183: with `{ figure: true }` (a drawing inside an illustration file) the text must pass the
 * shared contract in figure mode (null otherwise), needs neither a part nor a token, and keeps
 * its SMIL animation and stylesheet.
 */
export function sanitiseIllustration(
  text: string,
  options: SanitiseOptions = {},
): SvgElement | null {
  if (options.figure === true) {
    if (text.length > ILLUSTRATION_LIMITS.maxChars) return null;
    if (!checkSvgText(text, { figure: true }).ok) return null;
    const root = parseSvgText(text);
    return root ? sanitiseElement(root, { figure: true }) : null;
  }
  // A plain picture holds neither marker; skip the parse for it.
  if (!/data-part\s*=|var\(\s*--/.test(text)) return null;
  const root = parseSvgText(text);
  if (!root) return null;
  const tree = sanitiseElement(root);
  return tree && isContractTree(tree) ? tree : null;
}

/** DG-183: whether the tree declares any motion (`data-motion`, SMIL or a stylesheet). */
export function hasMotion(tree: SvgElement | null): boolean {
  if (!tree) return false;
  const stack: SvgElement[] = [tree];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (
      node.attrs["data-motion"] !== undefined ||
      node.tag === "style" ||
      FIGURE_ANIMATION_ELEMENTS.has(node.tag)
    )
      return true;
    for (const child of node.children)
      if (typeof child !== "string") stack.push(child);
  }
  return false;
}

/**
 * DG-183: a copy of the tree without its SMIL animation elements and its stylesheet, so it draws
 * the rest state (the print path). Printing never applies a figure's stylesheet anyway: its
 * scoped text holds only on screen (`serializeFigureStyle`).
 */
export function stillTree(tree: SvgElement): SvgElement {
  const visit = (node: SvgElement): SvgElement => ({
    ...node,
    children: node.children.flatMap<SvgNode>((child) =>
      typeof child === "string"
        ? [child]
        : FIGURE_ANIMATION_ELEMENTS.has(child.tag) || child.tag === "style"
          ? []
          : [visit(child)],
    ),
  });
  return visit(tree);
}

/** Whether the text is a contract SVG (a cheap check; the tree is built by `sanitiseIllustration`). */
export function isContractSvg(text: string): boolean {
  return sanitiseIllustration(text) !== null;
}

// ------------------------------------------------------------------ geometry

/** The viewBox as `[x, y, w, h]`, or null. */
export function viewBoxOf(
  tree: SvgElement,
): [number, number, number, number] | null {
  const parts = (tree.attrs.viewBox ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [x, y, w, h] = parts as [number, number, number, number];
  if (w <= 0 || h <= 0) return null;
  return [x, y, w, h];
}

/** Width over height, from the viewBox, else the root's width and height; null when unknown. */
export function ratioOf(tree: SvgElement): number | null {
  const box = viewBoxOf(tree);
  if (box) return box[2] / box[3];
  const w = Number.parseFloat(tree.attrs.width ?? "");
  const h = Number.parseFloat(tree.attrs.height ?? "");
  return w > 0 && h > 0 ? w / h : null;
}

// ------------------------------------------------------------------ ids

/**
 * A SMIL `begin` or `end` list with each element reference (`blade.click`, `a.end+1s`) carrying
 * `prefix`. An id runs to the first dot (SMIL would need a backslash for a dot in an id, and a
 * backslash never passes the value rules); offsets (`2s`, `0.5s`) and `indefinite` stay.
 */
function scopeTimes(value: string, prefix: string): string {
  return value
    .split(";")
    .map((item) =>
      item.replace(
        /^(\s*)([A-Za-z_][A-Za-z0-9_-]*)\./,
        (_all, space: string, id: string) => `${space}${prefix}${id}.`,
      ),
    )
    .join(";");
}

/**
 * A copy of the tree whose ids, `url(#id)` and `href="#id"` carry `prefix`, so two drawings of
 * one asset on a page never share an id.
 * DG-183: the root also carries `data-atlas-scope="<prefix>"`; SMIL `begin`/`end` references
 * carry the prefix; a figure's parsed stylesheet becomes its scoped text
 * (`serializeFigureStyle`: under this root only, on screen without reduced motion). `prefix`
 * must be an id prefix (a letter, then letters, digits, `_` and `-`).
 */
export function scopeIds(tree: SvgElement, prefix: string): SvgElement {
  const visit = (node: SvgElement): SvgElement => {
    if (node.sheet) {
      const text = serializeFigureStyle(node.sheet, prefix);
      return { tag: node.tag, attrs: {}, children: text ? [text] : [] };
    }
    const attrs: Record<string, string> = {};
    for (const [name, value] of Object.entries(node.attrs)) {
      if (name === "id") attrs[name] = prefix + value;
      else if (name === "href" || name === "xlink:href")
        attrs[name] = `#${prefix}${value.slice(1)}`;
      else if (
        (name === "begin" || name === "end") &&
        FIGURE_ANIMATION_ELEMENTS.has(node.tag)
      )
        attrs[name] = scopeTimes(value, prefix);
      else
        attrs[name] = value.replace(
          /url\(\s*#([A-Za-z_][A-Za-z0-9_.-]*)\s*\)/gi,
          (_all, id: string) => `url(#${prefix}${id})`,
        );
    }
    return {
      tag: node.tag,
      attrs,
      children: node.children.map((child) =>
        typeof child === "string" ? child : visit(child),
      ),
    };
  };
  const scoped = visit(tree);
  scoped.attrs["data-atlas-scope"] = prefix;
  return scoped;
}
