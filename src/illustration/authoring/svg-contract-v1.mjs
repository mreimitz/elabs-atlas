// Version 1 distribution snapshot of server/managed/svg-contract.mjs.
// Exact source parity is enforced by illustration-authoring-audit.test.mjs.
/**
 * The SVG rules shared by an uploaded image and a drawing written inside an illustration file
 * (DG-183). Pure and dependency-free (no Node or DOM API), so the upload check
 * (`asset-validation.mjs`), the dialect check that refuses a save or an MCP write
 * (`src/spec/dialect/illustration-svg.ts`) and the client sanitiser (`src/illustration/inline/`)
 * all read one copy. The upload rules are documented in `asset-validation.mjs` and are unchanged.
 *
 * `checkSvgText(text, { figure })` returns `{ ok: true, parts }` (the `data-part` ids in document
 * order) or `{ ok: false, reason, offset }`: a stable token from `SVG_REASONS` and the character
 * offset of the tag where the check stopped. A refusal never echoes the text.
 *
 * Figure mode (`figure: true`, a drawing inside an illustration file) adds exactly:
 * - the SMIL elements `animate`, `animateTransform`, `animateMotion` and `mpath` (never `set`),
 *   with the timing attributes in `FIGURE_ANIMATION_ATTRIBUTES` on those elements only;
 *   `attributeName` names one of `FIGURE_ANIMATABLE` (never `href`, `style` or an event), and
 *   every value passes the ordinary value rules (so a `url(` is still only `url(#id)`);
 * - a `style` element holding only a figure stylesheet (`parseFigureStyle`): `@keyframes` and
 *   rules whose selectors name tags, `#id`, `[data-part="id"]`, `[data-play]`, `[data-held]` and
 *   `:hover`, with the properties in `FIGURE_STYLE_PROPERTIES` and no `url(`, `@import`, quote or
 *   `!important`. Atlas re-emits it from the parsed structure (`serializeFigureStyle`), scoped
 *   to the one drawing and only on screen without reduced motion; the raw text never reaches a
 *   page;
 * - the client's limits (`FIGURE_LIMITS`: 256 KiB of text, 5,000 elements).
 * Both modes take the closed `data-motion` attribute (draw, flow, pulse), which Atlas plays.
 */

export const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
export const XLINK_NAMESPACE = "http://www.w3.org/1999/xlink";
const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";

export const SVG_LIMITS = Object.freeze({
  maxDepth: 64,
  maxElements: 50_000,
  maxRenderedElements: 100_000,
  maxAttributesPerElement: 64,
  /**
   * Characters in one raw attribute value. Detailed path data from map or
   * tracing exports runs to a few hundred kilobytes; 1 MiB leaves room for
   * that and bounds the work any one value can cause.
   */
  maxAttributeValueLength: 1_048_576,
});

export const SVG_ELEMENTS = Object.freeze([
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
export const SVG_PRESENTATION_ATTRIBUTES = Object.freeze([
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

/** Attributes without a namespace (names are case-sensitive). */
export const SVG_ATTRIBUTES = Object.freeze([
  ...SVG_PRESENTATION_ATTRIBUTES,
  // Core and accessibility.
  "id",
  "class",
  "style",
  "lang",
  "role",
  "aria-hidden",
  "aria-label",
  "focusable",
  // The illustration contract's part attributes; their values are checked
  // against `ILLUSTRATION_ATTRIBUTES`, never as free text.
  "data-part",
  "data-role",
  "data-hover",
  "data-axis",
  "data-slot",
  "data-motion",
  // Closed opt-in illustration theme profile; allowed only on the root.
  "data-illustration-profile",
  // Root and viewports.
  "version",
  "baseProfile",
  "viewBox",
  "preserveAspectRatio",
  "x",
  "y",
  "width",
  "height",
  // Shapes and paths.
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
  // Text.
  "dx",
  "dy",
  "rotate",
  "textLength",
  "lengthAdjust",
  "startOffset",
  "method",
  "spacing",
  "side",
  "path",
  // Gradients, patterns, clip paths, masks and markers.
  "gradientUnits",
  "gradientTransform",
  "spreadMethod",
  "fx",
  "fy",
  "fr",
  "offset",
  "patternUnits",
  "patternContentUnits",
  "patternTransform",
  "clipPathUnits",
  "maskUnits",
  "maskContentUnits",
  "markerUnits",
  "markerWidth",
  "markerHeight",
  "refX",
  "refY",
  "orient",
  // A same-document fragment only (see the value rules).
  "href",
]);

/** Namespaced attributes, by namespace: `xlink:href`, `xml:space`, `xml:lang`. */
export const SVG_NAMESPACED_ATTRIBUTES = Object.freeze({
  [XLINK_NAMESPACE]: Object.freeze(["href"]),
  [XML_NAMESPACE]: Object.freeze(["space", "lang"]),
});

/** CSS functions an attribute or style value may call (lower case). */
export const SVG_VALUE_FUNCTIONS = Object.freeze([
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
  // Only in the illustration contract's form; see `VAR_CALL`.
  "var",
]);

/**
 * The illustration contract (RS-15): the colour tokens an asset may name
 * through `var(--token)` so Atlas paints it with the brand palette and the
 * theme, and the part attributes with their closed values. Nothing else
 * about the upload rules changes for a contract asset.
 */
export const ILLUSTRATION_TOKENS = Object.freeze([
  "ink",
  "ink-faint",
  "paper",
  "wash",
  "shade",
  "accent",
  "accent-2",
  // DG-471: the three line tones of a line figure (silhouette, inner line, flat mark).
  "ink-edge",
  "ink-mid",
  "ink-mark",
  // DG-471: the side tone of a solid accent hero, one step darker than accent.
  "accent-side",
]);
export const ILLUSTRATION_ATTRIBUTES = Object.freeze({
  "data-part": /^[A-Za-z][A-Za-z0-9_-]{0,63}$/,
  "data-role": /^(slab|prop|label|connector|group|decor)$/,
  "data-hover": /^(lift|tint|glow|float|none)$/,
  "data-axis": /^[xyz]$/,
  "data-slot": /^(label|icon|accent)$/,
  // DG-183: a motion Atlas plays (draw on at load, a flowing line, a pulsing light).
  "data-motion": /^(draw|flow|pulse)(?: (draw|flow|pulse)){0,2}$/,
});

/** DG-183: the motions `data-motion` names. */
export const ILLUSTRATION_MOTIONS = Object.freeze(["draw", "flow", "pulse"]);

/** DG-183: what a drawing inside an illustration file may hold beyond an upload. */
export const FIGURE_LIMITS = Object.freeze({
  /** Characters of SVG text (the illustration standard's 256 KiB). */
  maxChars: 262_144,
  /** Elements (the client sanitiser's limit). */
  maxElements: 5_000,
  /** Rules and keyframe blocks in one stylesheet. */
  maxStyleBlocks: 512,
});
export const FIGURE_ANIMATION_ELEMENTS = Object.freeze([
  "animate",
  "animateTransform",
  "animateMotion",
  "mpath",
]);
/** Attributes only an animation element reads (plus `href`, `fill`, `path` and `rotate`). */
export const FIGURE_ANIMATION_ATTRIBUTES = Object.freeze([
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
  // One string: a quoted "from" right before a quote reads as an import to the packaging
  // scanner (scripts/build-managed.mjs importSpecifiers).
  ..."from to by".split(" "),
  "additive",
  "accumulate",
  "type",
]);
/** The attributes an `animate` or `animateTransform` may change. */
export const FIGURE_ANIMATABLE = Object.freeze([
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
/** The closed values of the animation attributes that have them. */
const FIGURE_CLOSED_VALUES = Object.freeze({
  attributeType: /^(CSS|XML|auto)$/,
  calcMode: /^(discrete|linear|paced|spline)$/,
  additive: /^(replace|sum)$/,
  accumulate: /^(none|sum)$/,
  restart: /^(always|whenNotActive|never)$/,
  repeatCount: /^(indefinite|[0-9]{1,6}(\.[0-9]{1,6})?)$/,
});
const TRANSFORM_TYPES = /^(translate|scale|rotate|skewX|skewY)$/;
const ANIMATION_FILL = /^(freeze|remove)$/;

/** Properties a figure stylesheet may set, in a rule or a keyframe. */
export const FIGURE_STYLE_PROPERTIES = Object.freeze([
  "animation",
  "animation-name",
  "animation-duration",
  "animation-timing-function",
  "animation-delay",
  "animation-iteration-count",
  "animation-direction",
  "animation-fill-mode",
  "animation-play-state",
  "transition",
  "transition-property",
  "transition-duration",
  "transition-timing-function",
  "transition-delay",
  "transform",
  "transform-origin",
  "transform-box",
  "opacity",
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-opacity",
  "stroke-width",
  "stroke-dasharray",
  "stroke-dashoffset",
  "visibility",
]);
/** CSS functions a figure stylesheet value may call (lower case); never `url`. */
export const FIGURE_STYLE_FUNCTIONS = Object.freeze([
  "rgb",
  "rgba",
  "hsl",
  "hsla",
  "matrix",
  "translate",
  "translatex",
  "translatey",
  "scale",
  "scalex",
  "scaley",
  "rotate",
  "skewx",
  "skewy",
  "cubic-bezier",
  "steps",
  "var",
]);

/** A plain sentence per refusal reason; none echoes the text. */
export const SVG_REASONS = Object.freeze({
  "svg-encoding": "The SVG image must be UTF-8 text.",
  "svg-malformed": "The SVG image is not well-formed XML.",
  "svg-doctype":
    "The SVG image has a document type declaration, which is not allowed.",
  "svg-entity": "The SVG image uses an entity, which is not allowed.",
  "svg-processing-instruction":
    "The SVG image has a processing instruction, which is not allowed.",
  "svg-cdata": "The SVG image has a CDATA section, which is not allowed.",
  "svg-comment":
    "The SVG image has a comment with angle brackets, which is not allowed.",
  "svg-root":
    "The SVG image must have exactly one svg root element in the SVG namespace.",
  "svg-namespace":
    "The SVG image declares a namespace other than SVG and XLink.",
  "svg-element":
    "The SVG image has an element that is not allowed, such as a script or an embedded image.",
  "svg-attribute": "The SVG image has an attribute that is not allowed.",
  "svg-event-handler":
    "The SVG image has an event handler attribute, which is not allowed.",
  "svg-script-url":
    "The SVG image has a javascript:, vbscript: or data: URL, which is not allowed.",
  "svg-external-reference":
    "The SVG image refers to something outside itself, which is not allowed.",
  "svg-style": "The SVG image has a style declaration that is not allowed.",
  "svg-value": "The SVG image has an attribute value that is not allowed.",
  "svg-duplicate-id": "The SVG image uses the same id twice.",
  "svg-use-cycle": "The SVG image has a use element that refers to itself.",
  "svg-too-deep": "The SVG image nests elements too deeply.",
  "svg-too-many-elements": "The SVG image has too many elements.",
  "svg-too-many-attributes":
    "The SVG image has an element with too many attributes.",
  "svg-attribute-too-long":
    "The SVG image has an attribute value that is too long.",
  "svg-too-large": "The SVG drawing is larger than 256 KiB.",
  "svg-animation":
    "The SVG image has an animation that is not allowed: animate, animateTransform and animateMotion may change only shapes, colours and transforms.",
});

/** A refusal; `offset` is where in the text the check stopped. */
export class SvgRefusal extends Error {
  /** @param {string} reason */
  constructor(reason) {
    super(reason);
    this.reason = reason;
    /** @type {number | undefined} */
    this.offset = undefined;
  }
}
/** @param {string} reason @returns {never} */
const refuse = (reason) => {
  throw new SvgRefusal(reason);
};

const asciiLower = (/** @type {string} */ text) =>
  text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

// ------------------------------------------------------------------- SVG

const ELEMENT_SET = new Set(SVG_ELEMENTS);
const ATTRIBUTE_SET = new Set(SVG_ATTRIBUTES);
const PRESENTATION_SET = new Set(SVG_PRESENTATION_ATTRIBUTES);
const FUNCTION_SET = new Set(SVG_VALUE_FUNCTIONS);
const TOKEN_SET = new Set(ILLUSTRATION_TOKENS);
/**
 * A `var` call in squeezed text: `var(--token)` or `var(--token,fallback)`,
 * the fallback free of parentheses and commas (so no nested call).
 */
const VAR_CALL = /^var\(--([a-z0-9-]+)(?:,([^(),]+))?\)/;
/** @type {Record<string, string>} */
const PREDEFINED_ENTITIES = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};
const FRAGMENT = /^#[A-Za-z_][A-Za-z0-9_.-]*$/;
const URL_FRAGMENT = /^url\(#[A-Za-z_][A-Za-z0-9_.-]*\)$/i;
const SCRIPT_SCHEME = /(?:javascript|vbscript|livescript|data):/;
const NAME_START = /[A-Za-z_]/;
const NAME_CHAR = /[A-Za-z0-9._-]/;
const XML_DECLARATION =
  /^<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(["'])1\.0\1(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(["'])([A-Za-z][A-Za-z0-9._-]*)\2)?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(["'])(?:yes|no)\4)?[ \t\r\n]*\?>/;

const isXmlSpace = (/** @type {number} */ c) =>
  c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;
const isXmlChar = (/** @type {number} */ c) =>
  c === 0x09 ||
  c === 0x0a ||
  c === 0x0d ||
  (c >= 0x20 && c <= 0xd7ff) ||
  (c >= 0xe000 && c <= 0xfffd) ||
  (c >= 0x10000 && c <= 0x10ffff);
/** Whitespace removed (URL parsers drop tabs and newlines) and lower-cased. */
const squeeze = (/** @type {string} */ value) =>
  asciiLower(value.replace(/[\t\n\f\r ]+/g, ""));

/**
 * Whether a squeezed value holds a scheme: a colon right after a run of
 * `[a-z0-9+.-]` that contains a letter (what `/[a-z][a-z0-9+.-]*:/` finds).
 * One pass: that regex, unanchored, backtracks quadratically on a long run
 * of letters without a colon.
 */
function hasScheme(/** @type {string} */ squeezed) {
  let letter = false;
  for (let i = 0; i < squeezed.length; i += 1) {
    const c = squeezed.charCodeAt(i);
    if (c === 0x3a) {
      if (letter) return true;
    } else if (c >= 0x61 && c <= 0x7a) {
      letter = true;
      continue;
    } else if (
      (c >= 0x30 && c <= 0x39) ||
      c === 0x2b ||
      c === 0x2d ||
      c === 0x2e
    )
      continue;
    letter = false;
  }
  return false;
}

/**
 * The SVG rules over decoded text. Throws `SvgRefusal` (the upload check's
 * path); `checkSvgText` is the non-throwing form.
 * @param {string} text
 * @param {{ figure?: boolean }} [options]
 * @returns {{ parts: string[] }}
 */
export function assertSvgText(text, { figure = false } = {}) {
  if (figure && text.length > FIGURE_LIMITS.maxChars) refuse("svg-too-large");
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if ((c < 0x20 && !isXmlSpace(c)) || c === 0xfffe || c === 0xffff) {
      const refusal = new SvgRefusal("svg-malformed");
      refusal.offset = i;
      throw refusal;
    }
  }
  const { nodes, ids, parts } = parseSvg(text, figure);
  checkUseExpansion(nodes, ids);
  return { parts };
}

/**
 * @param {string} text
 * @param {{ figure?: boolean }} [options]
 * @returns {{ ok: true, parts: string[] } | { ok: false, reason: string, message: string, offset: number }}
 */
export function checkSvgText(text, options) {
  try {
    return { ok: true, ...assertSvgText(text, options) };
  } catch (error) {
    if (!(error instanceof SvgRefusal)) throw error;
    return {
      ok: false,
      reason: error.reason,
      message: SVG_REASONS[error.reason] ?? SVG_REASONS["svg-malformed"],
      offset: error.offset ?? 0,
    };
  }
}

/** @typedef {{ children: number[], use: string | null }} SvgNode */

const FIGURE_ELEMENT_SET = new Set(FIGURE_ANIMATION_ELEMENTS);
const FIGURE_ATTRIBUTE_SET = new Set(FIGURE_ANIMATION_ATTRIBUTES);
const ANIMATABLE_SET = new Set(FIGURE_ANIMATABLE);

/**
 * The strict tokenizer. Returns the element tree (children and `use`
 * targets), the id index for the expansion check, and the part ids. A
 * refusal carries the offset of the tag (or text) being read.
 * @param {string} text
 * @param {boolean} figure
 */
function parseSvg(text, figure) {
  let mark = 0;
  try {
    return tokenize(text, figure, (at) => {
      mark = at;
    });
  } catch (error) {
    if (error instanceof SvgRefusal && error.offset === undefined)
      error.offset = mark;
    throw error;
  }
}

/**
 * @param {string} text
 * @param {boolean} figure
 * @param {(at: number) => void} markAt
 */
function tokenize(text, figure, markAt) {
  const maxElements = figure
    ? FIGURE_LIMITS.maxElements
    : SVG_LIMITS.maxElements;
  /** @type {string[]} */
  const parts = [];
  const partSet = new Set();
  /** The text of the open `style` element, or null outside one. */
  /** @type {string | null} */
  let styleText = null;
  let styleAt = 0;
  const length = text.length;
  let pos = 0;
  const at = (/** @type {string} */ token) => text.startsWith(token, pos);
  const skipSpace = () => {
    const start = pos;
    while (pos < length && isXmlSpace(text.charCodeAt(pos))) pos += 1;
    return pos > start;
  };
  const name = () => {
    const start = pos;
    for (let part = 0; part < 2; part += 1) {
      if (!NAME_START.test(text[pos] ?? "")) refuse("svg-malformed");
      pos += 1;
      while (pos < length && NAME_CHAR.test(text[pos])) pos += 1;
      if (text[pos] !== ":" || part === 1) break;
      pos += 1;
    }
    return text.slice(start, pos);
  };
  const comment = () => {
    const end = text.indexOf("-->", pos + 4);
    if (end < 0 || text.indexOf("--", pos + 4) !== end) refuse("svg-malformed");
    // `<!-->` and `<!--->` are valid XML comments that an HTML parser ends
    // at once; no angle bracket inside a comment closes that gap.
    if (/[<>]/.test(text.slice(pos + 4, end))) refuse("svg-comment");
    pos = end + 3;
  };
  const declaration = () => {
    if (/^<!doctype/i.test(text.slice(pos, pos + 9))) refuse("svg-doctype");
    if (at("<!ENTITY")) refuse("svg-entity");
    if (at("<![CDATA[")) refuse("svg-cdata");
    refuse("svg-malformed");
  };
  /** Comments and whitespace; stops at an element or the end. */
  const misc = () => {
    for (;;) {
      skipSpace();
      if (pos >= length) return;
      if (at("<!--")) comment();
      else if (at("<?")) refuse("svg-processing-instruction");
      else if (at("<!")) declaration();
      else if (text[pos] === "<" && !at("</")) return;
      else refuse("svg-malformed");
    }
  };

  if (/^<\?xml[ \t\r\n?]/.test(text)) {
    const match = XML_DECLARATION.exec(text.slice(0, 512));
    if (!match) refuse("svg-malformed");
    if (match[3] !== undefined && asciiLower(match[3]) !== "utf-8")
      refuse("svg-encoding");
    pos = match[0].length;
  }
  misc();
  if (pos >= length) refuse("svg-root");

  /** @type {SvgNode[]} */
  const nodes = [];
  /** @type {Map<string, number>} */
  const ids = new Map();
  /** @type {{ name: string, local: string, scope: Map<string, string>, index: number }[]} */
  const stack = [];
  const rootScope = new Map([["xml", XML_NAMESPACE]]);

  let styleStart = 0;
  const startTag = () => {
    markAt(pos);
    styleStart = pos;
    pos += 1;
    const tagName = name();
    if (stack.length + 1 > SVG_LIMITS.maxDepth) refuse("svg-too-deep");
    if (nodes.length + 1 > maxElements) refuse("svg-too-many-elements");
    /** @type {{ name: string, value: string }[]} */
    const attributes = [];
    const rawNames = new Set();
    let selfClosing = false;
    for (;;) {
      const spaced = skipSpace();
      if (pos >= length) refuse("svg-malformed");
      if (text[pos] === ">") {
        pos += 1;
        break;
      }
      if (at("/>")) {
        pos += 2;
        selfClosing = true;
        break;
      }
      if (!spaced) refuse("svg-malformed");
      if (attributes.length >= SVG_LIMITS.maxAttributesPerElement)
        refuse("svg-too-many-attributes");
      const attributeName = name();
      skipSpace();
      if (text[pos] !== "=") refuse("svg-malformed");
      pos += 1;
      skipSpace();
      const quote = text[pos];
      if (quote !== '"' && quote !== "'") refuse("svg-malformed");
      const end = text.indexOf(quote, pos + 1);
      if (end < 0) refuse("svg-malformed");
      if (end - pos - 1 > SVG_LIMITS.maxAttributeValueLength)
        refuse("svg-attribute-too-long");
      const raw = text.slice(pos + 1, end);
      if (raw.includes("<")) refuse("svg-malformed");
      if (rawNames.has(attributeName)) refuse("svg-malformed");
      rawNames.add(attributeName);
      attributes.push({ name: attributeName, value: decodeAttribute(raw) });
      pos = end + 1;
    }

    // Namespace declarations first: they apply to the element itself.
    const parent = stack.at(-1);
    let scope = parent ? parent.scope : rootScope;
    for (const { name: attributeName, value } of attributes) {
      if (attributeName !== "xmlns" && !attributeName.startsWith("xmlns:"))
        continue;
      const prefix = attributeName === "xmlns" ? "" : attributeName.slice(6);
      const allowed =
        prefix === ""
          ? value === SVG_NAMESPACE
          : prefix !== "xml" &&
            prefix !== "xmlns" &&
            (value === SVG_NAMESPACE || value === XLINK_NAMESPACE);
      if (!allowed) refuse("svg-namespace");
      if (scope === (parent ? parent.scope : rootScope)) scope = new Map(scope);
      scope.set(prefix, value);
    }
    const [prefix, local] = splitName(tagName);
    if (prefix === "xmlns") refuse("svg-malformed");
    const namespace = scope.get(prefix ?? "");
    if (prefix !== null && namespace === undefined) refuse("svg-malformed");
    // DG-183: a figure also holds SMIL animation and one kind of stylesheet.
    const animation = figure && FIGURE_ELEMENT_SET.has(local);
    const style = figure && local === "style";
    if (!parent) {
      if (namespace !== SVG_NAMESPACE || local !== "svg") refuse("svg-root");
    } else if (
      namespace !== SVG_NAMESPACE ||
      !(ELEMENT_SET.has(local) || animation || style)
    )
      refuse("svg-element");
    if (styleText !== null) refuse("svg-style");
    // An animation element holds nothing but an animateMotion's one mpath.
    if (parent && FIGURE_ELEMENT_SET.has(parent.local)) {
      if (local !== "mpath" || parent.local !== "animateMotion")
        refuse("svg-animation");
    } else if (local === "mpath") refuse("svg-animation");

    const seen = new Set();
    /** @type {string | null} */
    let href = null;
    /** @type {string | null} */
    let xlinkHref = null;
    for (const { name: attributeName, value } of attributes) {
      if (attributeName === "xmlns" || attributeName.startsWith("xmlns:"))
        continue;
      const [attributePrefix, attributeLocal] = splitName(attributeName);
      if (/^on/i.test(attributeLocal)) refuse("svg-event-handler");
      let key = attributeLocal;
      if (attributePrefix === null) {
        if (style) {
          // A figure stylesheet carries at most its type.
          if (attributeLocal !== "type" || value !== "text/css")
            refuse("svg-style");
        } else if (FIGURE_ATTRIBUTE_SET.has(attributeLocal)) {
          if (!animation) refuse("svg-attribute");
        } else if (!ATTRIBUTE_SET.has(attributeLocal)) refuse("svg-attribute");
      } else {
        const attributeNamespace = scope.get(attributePrefix);
        if (attributeNamespace === undefined) refuse("svg-malformed");
        const allowed =
          attributeNamespace === XLINK_NAMESPACE ||
          attributeNamespace === XML_NAMESPACE
            ? SVG_NAMESPACED_ATTRIBUTES[attributeNamespace]
            : [];
        if (!allowed.includes(attributeLocal)) refuse("svg-attribute");
        key = `{${attributeNamespace}}${attributeLocal}`;
      }
      if (seen.has(key)) refuse("svg-malformed");
      seen.add(key);
      if (
        attributeLocal === "data-illustration-profile" &&
        (parent || value !== "atlas-brand/1")
      )
        refuse("svg-value");
      checkAttributeValue(attributeLocal, key, value);
      if (animation) checkAnimationAttribute(local, key, value);
      if (key === "id") {
        if (ids.has(value)) refuse("svg-duplicate-id");
        ids.set(value, nodes.length);
      }
      if (key === "data-part" && !partSet.has(value)) {
        partSet.add(value);
        parts.push(value);
      }
      if (key === "href") href = value;
      if (key === `{${XLINK_NAMESPACE}}href`) xlinkHref = value;
    }

    const index = nodes.length;
    const target = href ?? xlinkHref;
    nodes.push({
      children: [],
      use: local === "use" && target !== null ? target.slice(1) : null,
    });
    if (parent) nodes[parent.index].children.push(index);
    if (!selfClosing) {
      stack.push({ name: tagName, local, scope, index });
      if (style) {
        styleText = "";
        styleAt = index === 0 ? 0 : styleStart;
      }
    }
  };

  startTag();
  while (stack.length) {
    if (pos >= length) refuse("svg-malformed");
    if (text[pos] === "<") {
      if (at("</")) {
        markAt(pos);
        pos += 2;
        const closing = name();
        skipSpace();
        if (text[pos] !== ">") refuse("svg-malformed");
        pos += 1;
        const open = stack.pop();
        if (closing !== open?.name) refuse("svg-malformed");
        if (styleText !== null) {
          markAt(styleAt);
          if (!parseFigureStyle(styleText).ok) refuse("svg-style");
          styleText = null;
        }
      } else if (at("<!--")) {
        if (styleText !== null) refuse("svg-style");
        comment();
      } else if (at("<?")) refuse("svg-processing-instruction");
      else if (at("<!")) declaration();
      else startTag();
    } else if (text[pos] === "&") {
      const reference = readReference(text, pos);
      if (styleText !== null) styleText += reference.value;
      pos = reference.end;
    } else {
      markAt(pos);
      let next = pos;
      while (next < length && text[next] !== "<" && text[next] !== "&")
        next += 1;
      if (text.slice(pos, next).includes("]]>")) refuse("svg-malformed");
      if (styleText !== null) styleText += text.slice(pos, next);
      pos = next;
    }
  }
  misc();
  if (pos < length) refuse("svg-root");
  return { nodes, ids, parts };
}

/**
 * DG-183: the extra rules of an animation element's attribute (its value
 * already passed the ordinary rules).
 * @param {string} element
 * @param {string} key
 * @param {string} value
 */
function checkAnimationAttribute(element, key, value) {
  if (element === "mpath") {
    if (key !== "href" && key !== `{${XLINK_NAMESPACE}}href` && key !== "id")
      refuse("svg-animation");
    return;
  }
  if (key === "attributeName") {
    if (!ANIMATABLE_SET.has(value)) refuse("svg-animation");
    if (element === "animateTransform" && value !== "transform")
      refuse("svg-animation");
  } else if (key === "type") {
    if (element !== "animateTransform" || !TRANSFORM_TYPES.test(value))
      refuse("svg-animation");
  } else if (key === "fill") {
    if (!ANIMATION_FILL.test(value)) refuse("svg-animation");
  } else if (Object.hasOwn(FIGURE_CLOSED_VALUES, key)) {
    if (!FIGURE_CLOSED_VALUES[key].test(value)) refuse("svg-animation");
  }
}

/** @param {string} qualified @returns {[string | null, string]} */
function splitName(qualified) {
  const colon = qualified.indexOf(":");
  return colon < 0
    ? [null, qualified]
    : [qualified.slice(0, colon), qualified.slice(colon + 1)];
}

/**
 * One entity or character reference at `source[start] === "&"`.
 * @param {string} source
 * @param {number} start
 */
function readReference(source, start) {
  const semicolon = source.indexOf(";", start + 1);
  if (semicolon < 0 || semicolon - start > 64) refuse("svg-malformed");
  const body = source.slice(start + 1, semicolon);
  if (Object.hasOwn(PREDEFINED_ENTITIES, body))
    return { value: PREDEFINED_ENTITIES[body], end: semicolon + 1 };
  let code = -1;
  if (/^#[0-9]{1,7}$/.test(body)) code = Number(body.slice(1));
  else if (/^#x[0-9A-Fa-f]{1,6}$/.test(body))
    code = Number.parseInt(body.slice(2), 16);
  else if (/^[A-Za-z_][A-Za-z0-9._:-]*$/.test(body)) refuse("svg-entity");
  if (!isXmlChar(code)) refuse("svg-malformed");
  return { value: String.fromCodePoint(code), end: semicolon + 1 };
}

/** An attribute value with references decoded and XML whitespace normalised. */
function decodeAttribute(/** @type {string} */ raw) {
  let out = "";
  let i = 0;
  for (;;) {
    const amp = raw.indexOf("&", i);
    out += raw.slice(i, amp < 0 ? raw.length : amp).replace(/[\t\n\r]/g, " ");
    if (amp < 0) return out;
    const { value, end } = readReference(raw, amp);
    out += value;
    i = end;
  }
}

/** Control and invisible formatting characters (Cc, Cf) other than whitespace. */
function hasHiddenCharacter(/** @type {string} */ value) {
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    if ((c < 0x20 && !isXmlSpace(c)) || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return /\p{Cf}/u.test(value);
}

/**
 * @param {string} local the attribute's local name
 * @param {string} key its expanded name (`{namespace}local` or `local`)
 * @param {string} value its decoded value
 */
function checkAttributeValue(local, key, value) {
  if (hasHiddenCharacter(value) || value.includes("\\") || value.includes("/*"))
    refuse("svg-value");
  if (SCRIPT_SCHEME.test(squeeze(value))) refuse("svg-script-url");
  if (local === "href") {
    if (!FRAGMENT.test(value)) refuse("svg-external-reference");
    return;
  }
  if (Object.hasOwn(ILLUSTRATION_ATTRIBUTES, local)) {
    // A contract attribute's value is a closed pattern, never free text.
    if (!ILLUSTRATION_ATTRIBUTES[local].test(value)) refuse("svg-value");
    return;
  }
  if (key === "style") checkStyle(value);
  else checkCssValue(value);
}

/** A presentation value: no scheme; allowlisted functions; exact url(#id). */
function checkCssValue(/** @type {string} */ value) {
  const squeezed = squeeze(value);
  if (hasScheme(squeezed)) refuse("svg-external-reference");
  for (
    let open = squeezed.indexOf("(");
    open >= 0;
    open = squeezed.indexOf("(", open + 1)
  ) {
    let start = open;
    while (start > 0 && /[a-z0-9_-]/.test(squeezed[start - 1])) start -= 1;
    const fn = squeezed.slice(start, open);
    if (!FUNCTION_SET.has(fn)) refuse("svg-value");
    if (fn === "url" && !URL_FRAGMENT.test(value.trim()))
      refuse("svg-external-reference");
    if (fn === "var") {
      // Only the contract's form with one of its tokens; the fallback is
      // ordinary text that the scheme and function checks above cover.
      const call = VAR_CALL.exec(squeezed.slice(start));
      if (!call || !TOKEN_SET.has(call[1])) refuse("svg-value");
    }
  }
}

/** `property: value` declarations of presentation properties only. */
function checkStyle(/** @type {string} */ value) {
  if (/[{}@<>]/.test(value)) refuse("svg-style");
  /** @type {string[]} */
  const declarations = [];
  /** @type {string | null} */
  let quote = null;
  let start = 0;
  for (let i = 0; i < value.length; i += 1) {
    const character = value[i];
    if (quote) {
      if (character === quote) quote = null;
    } else if (character === '"' || character === "'") quote = character;
    else if (character === ";") {
      declarations.push(value.slice(start, i));
      start = i + 1;
    }
  }
  if (quote) refuse("svg-style");
  declarations.push(value.slice(start));
  for (const declaration of declarations) {
    if (declaration.trim() === "") continue;
    const colon = declaration.indexOf(":");
    if (colon < 0) refuse("svg-style");
    const declared = declaration
      .slice(colon + 1)
      .trim()
      .replace(/!\s*important$/i, "")
      .trim();
    if (declared === "") refuse("svg-style");
    checkCssValue(declared);
    const property = asciiLower(declaration.slice(0, colon).trim());
    if (!PRESENTATION_SET.has(property)) refuse("svg-style");
  }
}

/**
 * Elements after expanding every `use` (each `use` adds its target's
 * expanded subtree), bounded by `maxRenderedElements`; a `use` that reaches
 * itself is a cycle. Iterative, so a long chain cannot exhaust the stack.
 * @param {SvgNode[]} nodes
 * @param {Map<string, number>} ids
 */
function checkUseExpansion(nodes, ids) {
  const limit = SVG_LIMITS.maxRenderedElements;
  const dependencies = (/** @type {number} */ index) => {
    const { children, use } = nodes[index];
    const target = use === null ? undefined : ids.get(use);
    return target === undefined ? children : [...children, target];
  };
  const state = new Uint8Array(nodes.length); // 0 new, 1 open, 2 done
  const total = new Float64Array(nodes.length);
  const stack = [0];
  while (stack.length) {
    const index = /** @type {number} */ (stack.at(-1));
    if (state[index] === 2) {
      stack.pop();
    } else if (state[index] === 0) {
      state[index] = 1;
      for (const dependency of dependencies(index)) {
        if (state[dependency] === 1) refuse("svg-use-cycle");
        if (state[dependency] === 0) stack.push(dependency);
      }
    } else {
      let sum = 1;
      for (const dependency of dependencies(index)) sum += total[dependency];
      if (sum > limit) refuse("svg-too-many-elements");
      total[index] = sum;
      state[index] = 2;
      stack.pop();
    }
  }
}

// ------------------------------------------------------------ stylesheet

const STYLE_PROPERTY_SET = new Set(FIGURE_STYLE_PROPERTIES);
const STYLE_FUNCTION_SET = new Set(FIGURE_STYLE_FUNCTIONS);
const STYLE_IDENT = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const KEYFRAME_STOP = /^(from|to|(?:100|[0-9]{1,2})(?:\.[0-9]{1,4})?%)$/;
const STYLE_ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
/** The elements a selector may name (a figure's own, not the root). */
const SELECTOR_TAGS = new Set(
  [...SVG_ELEMENTS, ...FIGURE_ANIMATION_ELEMENTS].filter(
    (tag) => tag !== "svg",
  ),
);
/** Words of `animation` that are not a keyframe name. */
const ANIMATION_KEYWORDS = new Set([
  "none",
  "linear",
  "ease",
  "ease-in",
  "ease-out",
  "ease-in-out",
  "step-start",
  "step-end",
  "infinite",
  "normal",
  "reverse",
  "alternate",
  "alternate-reverse",
  "forwards",
  "backwards",
  "both",
  "running",
  "paused",
]);
const ANIMATED_NAME_PROPERTIES = new Set(["animation", "animation-name"]);

/**
 * @typedef {[string, string]} StyleDeclaration
 * @typedef {{ name: string, frames: { stops: string[], declarations: StyleDeclaration[] }[] }} StyleKeyframes
 * @typedef {{ selectors: string[], declarations: StyleDeclaration[] }} StyleRule
 * @typedef {{ keyframes: StyleKeyframes[], rules: StyleRule[] }} FigureStyle
 */

/**
 * Splits `text` at top-level occurrences of `separator` (outside parentheses).
 * @param {string} text
 * @param {(c: string) => boolean} isSeparator
 */
function splitTopLevel(text, isSeparator) {
  /** @type {string[]} */
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === "(") depth += 1;
    else if (c === ")") depth -= 1;
    else if (depth === 0 && isSeparator(c)) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
    if (depth < 0) return null;
  }
  if (depth !== 0) return null;
  out.push(text.slice(start));
  return out;
}

/** A stylesheet value: allowlisted functions, contract tokens, no url, no quote. */
function styleValueAllowed(/** @type {string} */ value) {
  if (value === "" || /["'\\]|\/\*|!/.test(value)) return false;
  if (hasHiddenCharacter(value)) return false;
  const squeezed = squeeze(value);
  if (SCRIPT_SCHEME.test(squeezed) || hasScheme(squeezed)) return false;
  // Function names are read with spaces kept (`2s cubic-bezier(` is two words).
  const lower = asciiLower(value);
  for (
    let open = lower.indexOf("(");
    open >= 0;
    open = lower.indexOf("(", open + 1)
  ) {
    let start = open;
    while (start > 0 && /[a-z0-9_-]/.test(lower[start - 1])) start -= 1;
    const fn = lower.slice(start, open);
    if (!STYLE_FUNCTION_SET.has(fn)) return false;
    if (fn === "var") {
      const call = VAR_CALL.exec(squeeze(lower.slice(start)));
      if (!call || !TOKEN_SET.has(call[1])) return false;
    }
  }
  return splitTopLevel(value, () => false) !== null;
}

/** `prop: value; …` → declarations, or null. */
function parseDeclarations(/** @type {string} */ body) {
  /** @type {StyleDeclaration[]} */
  const out = [];
  for (const declaration of body.split(";")) {
    if (declaration.trim() === "") continue;
    const colon = declaration.indexOf(":");
    if (colon < 0) return null;
    const property = asciiLower(declaration.slice(0, colon).trim());
    const value = declaration
      .slice(colon + 1)
      .trim()
      .replace(/\s+/g, " ");
    if (!STYLE_PROPERTY_SET.has(property) || !styleValueAllowed(value))
      return null;
    out.push([property, value]);
  }
  return out;
}

/**
 * One compound selector (`g#hub[data-part="db"]:hover`) in its normal form,
 * or null.
 * @param {string} text
 */
function parseCompound(text) {
  let pos = 0;
  let out = "";
  const tag = /^[A-Za-z][A-Za-z0-9]*/.exec(text);
  if (tag) {
    if (!SELECTOR_TAGS.has(tag[0])) return null;
    out += tag[0];
    pos = tag[0].length;
  }
  while (pos < text.length) {
    const rest = text.slice(pos);
    let m;
    if ((m = /^#([A-Za-z_][A-Za-z0-9_-]*)/.exec(rest))) {
      if (!STYLE_ID.test(m[1])) return null;
      out += `#${m[1]}`;
    } else if ((m = /^\[data-part=([A-Za-z][A-Za-z0-9_-]{0,63})\]/.exec(rest)))
      out += `[data-part="${m[1]}"]`;
    else if ((m = /^\[(data-play|data-held)\]/.exec(rest))) out += m[0];
    else if ((m = /^:hover/.exec(rest))) out += m[0];
    else return null;
    pos += m[0].length;
  }
  return out === "" ? null : out;
}

/**
 * A selector list (`a b, c`) in normal form, or null. Quotes around a part
 * id are read before the quote rule applies.
 * @param {string} text
 */
function parseSelectors(/** @type {string} */ text) {
  const unquoted = text.replace(
    /\[data-part=(["'])([A-Za-z][A-Za-z0-9_-]{0,63})\1\]/g,
    "[data-part=$2]",
  );
  if (/["'\\]/.test(unquoted)) return null;
  /** @type {string[]} */
  const out = [];
  for (const selector of unquoted.split(",")) {
    const compounds = selector.trim().split(/\s+/);
    if (compounds.length === 0 || compounds.length > 8) return null;
    const normal = [];
    for (const compound of compounds) {
      const parsed = parseCompound(compound);
      if (!parsed) return null;
      normal.push(parsed);
    }
    out.push(normal.join(" "));
  }
  return out;
}

/**
 * DG-183: reads a figure stylesheet (the text of a figure's `style`
 * element): `@keyframes name { from|to|N% { … } }` and `selectors { … }`
 * blocks, nothing else. A keyframe name in `animation` or `animation-name`
 * must be declared in the same sheet.
 * @param {string} text
 * @returns {{ ok: true, sheet: FigureStyle } | { ok: false }}
 */
export function parseFigureStyle(text) {
  if (/[<>@]/.test(text.replace(/@keyframes\b/g, "")) || text.includes("/*"))
    return { ok: false };
  /** @type {FigureStyle} */
  const sheet = { keyframes: [], rules: [] };
  let pos = 0;
  let blocks = 0;
  /** The text up to the next `{` or `}`, and which one it is. */
  const until = () => {
    let i = pos;
    while (i < text.length && text[i] !== "{" && text[i] !== "}") i += 1;
    const chunk = text.slice(pos, i);
    pos = i + 1;
    return { chunk, brace: text[i] };
  };
  for (;;) {
    while (pos < text.length && /\s/.test(text[pos])) pos += 1;
    if (pos >= text.length) break;
    if (++blocks > FIGURE_LIMITS.maxStyleBlocks) return { ok: false };
    const head = until();
    if (head.brace !== "{") return { ok: false };
    const keyframes = /^@keyframes\s+([A-Za-z][A-Za-z0-9_-]{0,63})\s*$/.exec(
      head.chunk.trim(),
    );
    if (keyframes) {
      /** @type {StyleKeyframes} */
      const block = { name: keyframes[1], frames: [] };
      for (;;) {
        const stops = until();
        if (stops.brace === "}") {
          if (stops.chunk.trim() !== "") return { ok: false };
          break;
        }
        if (stops.brace !== "{") return { ok: false };
        const list = stops.chunk.split(",").map((s) => s.trim());
        if (!list.every((s) => KEYFRAME_STOP.test(s))) return { ok: false };
        const body = until();
        if (body.brace !== "}") return { ok: false };
        const declarations = parseDeclarations(body.chunk);
        if (!declarations) return { ok: false };
        block.frames.push({ stops: list, declarations });
      }
      if (sheet.keyframes.some((k) => k.name === block.name))
        return { ok: false };
      sheet.keyframes.push(block);
      continue;
    }
    const selectors = parseSelectors(head.chunk);
    if (!selectors) return { ok: false };
    const body = until();
    if (body.brace !== "}") return { ok: false };
    const declarations = parseDeclarations(body.chunk);
    if (!declarations) return { ok: false };
    sheet.rules.push({ selectors, declarations });
  }
  const names = new Set(sheet.keyframes.map((k) => k.name));
  const all = [
    ...sheet.rules.flatMap((r) => r.declarations),
    ...sheet.keyframes.flatMap((k) => k.frames.flatMap((f) => f.declarations)),
  ];
  for (const [property, value] of all) {
    if (!ANIMATED_NAME_PROPERTIES.has(property)) continue;
    for (const word of animationWords(value))
      if (!names.has(word)) return { ok: false };
  }
  return { ok: true, sheet };
}

/** The words of an animation value that must be keyframe names. */
function animationWords(/** @type {string} */ value) {
  /** @type {string[]} */
  const out = [];
  for (const layer of splitTopLevel(value, (c) => c === ",") ?? [])
    for (const word of splitTopLevel(layer.trim(), (c) => /\s/.test(c)) ?? [])
      if (
        STYLE_IDENT.test(word) &&
        !ANIMATION_KEYWORDS.has(asciiLower(word)) &&
        !word.includes("(")
      )
        out.push(word);
  return out;
}

/**
 * DG-183: the stylesheet Atlas puts in the page for one drawing: every
 * selector under that drawing's root (`svg[data-atlas-scope="<scope>"]`,
 * not while its motion is off), its ids and keyframe names carrying
 * `scope` (as `scopeIds` gives the drawing's ids), and all of it only on
 * screen without reduced motion. Built from the parsed sheet, never from
 * the authored text.
 * @param {FigureStyle} sheet
 * @param {string} scope
 */
export function serializeFigureStyle(sheet, scope) {
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(scope))
    throw new RangeError("scope must be an id prefix");
  const names = new Set(sheet.keyframes.map((k) => k.name));
  const root = `svg[data-atlas-scope="${scope}"]:not([data-motion-off])`;
  const value = (/** @type {StyleDeclaration} */ [property, text]) =>
    ANIMATED_NAME_PROPERTIES.has(property)
      ? (splitTopLevel(text, (c) => c === ",") ?? [])
          .map((layer) =>
            (splitTopLevel(layer.trim(), (c) => /\s/.test(c)) ?? [])
              .map((word) => (names.has(word) ? `${scope}${word}` : word))
              .join(" "),
          )
          .join(", ")
      : text;
  const body = (/** @type {StyleDeclaration[]} */ declarations) =>
    declarations.map((d) => `${d[0]}: ${value(d)};`).join(" ");
  const scoped = (/** @type {string} */ selector) =>
    `${root} ${selector.replace(/#([A-Za-z_][A-Za-z0-9_-]*)/g, `#${scope}$1`)}`;
  const lines = [
    ...sheet.rules.map(
      (rule) =>
        `${rule.selectors.map(scoped).join(", ")} { ${body(rule.declarations)} }`,
    ),
    ...sheet.keyframes.map(
      (k) =>
        `@keyframes ${scope}${k.name} { ${k.frames
          .map((f) => `${f.stops.join(", ")} { ${body(f.declarations)} }`)
          .join(" ")} }`,
    ),
  ];
  return lines.length
    ? `@media screen and (prefers-reduced-motion: no-preference) {\n${lines.join("\n")}\n}`
    : "";
}
