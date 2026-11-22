/**
 * The custom-HTML sanitizer of a story (DG-221; RS-18 template contract §6, concept §4
 * layer 4). It keeps the allowlisted tags and, of their attributes, only issued classes (and an
 * `asset:` source and alt text on `img`); everything else is removed and every removal is a
 * problem with its rule code, never a silent drop:
 * - L-101 a disallowed tag (unwrapped; `script` and `style` dropped with their content), an
 *   `id`, `style`, `on*` or other attribute, an HTML comment;
 * - L-102 a class outside the template's pattern or issued vocabulary;
 * - L-103 a literal colour in a `style` value or a `color`/`bgcolor` attribute;
 * - L-104 a `font` tag, a `face`/`size` attribute, a font size or family in a `style` value;
 * - L-105 inline `svg` (dropped with its content), an `img` without an `asset:` source, or an
 *   icon span (`<span data-icon="set/name">`) naming an icon outside the design's sets;
 * - L-110 a class that addresses fixed chrome (`pr-fixed-…`);
 * - L-111 (DG-430, RS-37 P3/P4) an arrow label longer than 16 characters or holding an element,
 *   a `u-legend` with content (the renderer fills it), a `data-legend` longer than 40 characters.
 * Pure: no imports, no Node APIs. The colour check names no colour: a colour property whose
 * value is anything but a role token (`var(--pr-…)`) is a literal.
 */

export const HTML_TAGS = Object.freeze([
  "div",
  "span",
  "p",
  "h3",
  "h4",
  "ul",
  "ol",
  "li",
  "strong",
  "em",
  "br",
  "img",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
]);
const ALLOWED = new Set(HTML_TAGS);
const VOID = new Set(["br", "img"]);
const DROP_WITH_CONTENT = new Set(["script", "style"]);
export const FIXED_CHROME_CLASS = "pr-fixed-";
// DG-430 (RS-37 P3, P4): the longest arrow label and legend label.
export const ARROW_LABEL_MAX = 16;
export const LEGEND_LABEL_MAX = 40;

const TAG =
  /<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/y;
const ATTRIBUTE =
  /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const COLOUR_LITERAL =
  /(?<![\w&])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const COLOUR_PROPERTY =
  /^(?:color|background(?:-color)?|border(?:-(?:top|right|bottom|left))?(?:-color)?|outline(?:-color)?|fill|stroke|text-decoration-color|caret-color|accent-color|box-shadow|text-shadow)$/;
const ROLE_VALUE = /^var\(\s*--pr-[a-z0-9-]+\s*\)$/;
const FONT_PROPERTY = /^(?:font|font-size|font-family)$/;

/** The first literal colour in `value` (a `#…` hex or a colour function), or null. */
export function colourLiteralIn(value) {
  const match = COLOUR_LITERAL.exec(value);
  return match ? match[0] : null;
}

const escapeAttribute = (value) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

function styleProblems(value, at, problems) {
  let colour = colourLiteralIn(value);
  let font = false;
  for (const declaration of value.split(";")) {
    const colon = declaration.indexOf(":");
    if (colon === -1) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const setting = declaration.slice(colon + 1).trim();
    if (!colour && COLOUR_PROPERTY.test(property) && !ROLE_VALUE.test(setting))
      colour = setting;
    if (FONT_PROPERTY.test(property)) font = true;
  }
  if (colour)
    problems.push({
      code: "L-103",
      message: `Literal colour ${colour} in a style attribute; use a u-ink-… or pr-fill-… class.`,
      at,
    });
  if (font)
    problems.push({
      code: "L-104",
      message:
        "Font size or family in a style attribute; use a t-… scale class.",
      at,
    });
}

/**
 * Sanitizes `source`: `{ html, text, problems, elements }`.
 * - `vocabulary` `{ pattern: RegExp, issued: Set<string> }` the template's class vocabulary.
 * - `markdown` true when `source` is Markdown that may hold inline HTML: code spans are kept
 *   as they are.
 * - `icon` (DG-418, RS-36 B4) `(ref) => null | string`: given, a `span` may carry `data-icon`
 *   (and then `aria-label`); the function answers null for an icon of the design's sets, else
 *   the L-105 message. Without it `data-icon` is removed like any other attribute.
 * `problems` `[{ code, message, at }]`, `at` an index into `source`; `text` the text outside
 * tags (for budgets and the colour scan); `elements` the kept elements in document order,
 * `{ tag, classes, parent, text, icon? }`, `parent` an index into `elements` or -1, `text`
 * true when text sits directly in the element, `icon` the kept icon reference.
 */
export function sanitizeHtml(
  source,
  { vocabulary, markdown = false, icon = null } = {},
) {
  const problems = [];
  const elements = [];
  const open = [];
  const openIndex = [];
  let html = "";
  let text = "";
  let at = 0;
  const report = (code, message, where) =>
    problems.push({ code, message, at: where });
  // DG-430: the text directly in each element, the elements holding another, where each starts.
  const ownText = [];
  const holdsChild = [];
  const starts = [];
  const holdsText = (value) => {
    if (!open.length) return;
    const index = openIndex.at(-1);
    ownText[index] = (ownText[index] ?? "") + value;
    if (/\S/.test(value)) elements[index].text = true;
  };
  while (at < source.length) {
    const char = source[at];
    if (markdown && char === "`") {
      let run = at;
      while (source[run] === "`") run++;
      const fence = source.slice(at, run);
      const close = source.indexOf(fence, run);
      const end = close === -1 ? run : close + fence.length;
      html += source.slice(at, end);
      text += source.slice(at, end);
      holdsText(source.slice(at, end));
      at = end;
      continue;
    }
    if (char !== "<") {
      html += char === ">" && !markdown ? "&gt;" : char;
      text += char;
      holdsText(char);
      at++;
      continue;
    }
    if (source.startsWith("<!--", at)) {
      const close = source.indexOf("-->", at + 4);
      report("L-101", "HTML comment removed.", at);
      at = close === -1 ? source.length : close + 3;
      continue;
    }
    TAG.lastIndex = at;
    const tag = TAG.exec(source);
    if (!tag) {
      html += "&lt;";
      text += char;
      holdsText(char);
      at++;
      continue;
    }
    const [whole, closing, rawName, rawAttributes, selfClosing] = tag;
    const name = rawName.toLowerCase();
    const start = at;
    at += whole.length;
    if (closing) {
      if (!ALLOWED.has(name) || VOID.has(name)) continue;
      const index = open.lastIndexOf(name);
      if (index === -1) continue;
      for (let pop = open.length - 1; pop >= index; pop--)
        html += `</${open[pop]}>`;
      open.length = index;
      openIndex.length = index;
      continue;
    }
    if (DROP_WITH_CONTENT.has(name) || name === "svg") {
      if (name === "svg")
        report(
          "L-105",
          "Inline SVG removed; use an icon from the template's icon sets.",
          start,
        );
      else report("L-101", `<${name}> removed with its content.`, start);
      if (!selfClosing) {
        const close = new RegExp(`</${name}\\s*>`, "ig");
        close.lastIndex = at;
        const end = close.exec(source);
        at = end ? end.index + end[0].length : source.length;
      }
      continue;
    }
    if (name === "font") {
      report(
        "L-104",
        "<font> removed; use a t-… scale class for size and the template's typeface.",
        start,
      );
      continue;
    }
    if (!ALLOWED.has(name)) {
      report("L-101", `<${name}> is not an allowed tag; removed.`, start);
      continue;
    }
    const kept = [];
    const classes = [];
    let imageSource = null;
    let iconRef = null;
    let label = null;
    for (const attribute of rawAttributes.matchAll(ATTRIBUTE)) {
      const key = attribute[1].toLowerCase();
      const value = attribute[2] ?? attribute[3] ?? attribute[4] ?? "";
      if (key === "class") {
        for (const className of value.split(/\s+/).filter(Boolean)) {
          if (className.startsWith(FIXED_CHROME_CLASS))
            report(
              "L-110",
              `Class ${className} addresses fixed chrome, which a slide cannot move, hide or restyle.`,
              start,
            );
          else if (
            !vocabulary?.pattern.test(className) ||
            !vocabulary.issued.has(className)
          )
            report(
              "L-102",
              `Class ${className} is not in the template's vocabulary; removed.`,
              start,
            );
          else classes.push(className);
        }
      } else if (key === "style") {
        report("L-101", "style attribute removed.", start);
        styleProblems(value, start, problems);
      } else if (key === "color" || key === "bgcolor") {
        report("L-103", `Literal colour attribute ${key} removed.`, start);
      } else if (key === "face" || key === "size") {
        report("L-104", `Font attribute ${key} removed.`, start);
      } else if (name === "img" && key === "src") {
        if (value.startsWith("asset:")) imageSource = value;
        else
          report(
            "L-105",
            "An image source must be an asset: reference; image removed.",
            start,
          );
      } else if (name === "img" && key === "alt") kept.push(["alt", value]);
      else if (icon && name === "span" && key === "data-icon") iconRef = value;
      else if (icon && name === "span" && key === "aria-label") label = value;
      else if (key === "data-legend") {
        const legend = value.replace(/\s+/g, " ").trim();
        if (!legend) report("L-111", "An empty data-legend removed.", start);
        else if (legend.length > LEGEND_LABEL_MAX)
          report(
            "L-111",
            `A data-legend label has ${legend.length} characters; at most ${LEGEND_LABEL_MAX}. Removed.`,
            start,
          );
        else kept.push(["data-legend", legend]);
      } else report("L-101", `Attribute ${key} removed from <${name}>.`, start);
    }
    // An icon span keeps its reference and its label; a label without an icon is removed.
    if (iconRef !== null) {
      const problem = icon(iconRef);
      if (problem) {
        report("L-105", problem, start);
        iconRef = null;
      } else {
        kept.push(["data-icon", iconRef]);
        if (label !== null) kept.push(["aria-label", label]);
      }
    } else if (label !== null)
      report(
        "L-101",
        "Attribute aria-label removed from <span>: only an icon span takes a label.",
        start,
      );
    if (name === "img" && !imageSource) {
      if (!/\ssrc\s*=/i.test(rawAttributes))
        report("L-105", "An image needs an asset: source; removed.", start);
      continue;
    }
    if (imageSource) kept.unshift(["src", imageSource]);
    if (classes.length) kept.unshift(["class", classes.join(" ")]);
    html += `<${name}${kept.map(([k, v]) => ` ${k}="${escapeAttribute(v)}"`).join("")}>`;
    if (open.length) holdsChild[openIndex.at(-1)] = true;
    starts[elements.length] = start;
    elements.push({
      tag: name,
      classes,
      parent: open.length ? openIndex.at(-1) : -1,
      text: false,
      ...(iconRef !== null ? { icon: iconRef } : {}),
    });
    if (!VOID.has(name)) {
      open.push(name);
      openIndex.push(elements.length - 1);
    }
  }
  for (let pop = open.length - 1; pop >= 0; pop--) html += `</${open[pop]}>`;
  elements.forEach((element, index) => {
    const own = (ownText[index] ?? "").replace(/\s+/g, " ").trim();
    if (element.classes.some((c) => c.startsWith("u-arrow-"))) {
      if (holdsChild[index])
        report(
          "L-111",
          "An arrow label is plain text; an element inside an arrow is not allowed.",
          starts[index],
        );
      else if (own.length > ARROW_LABEL_MAX)
        report(
          "L-111",
          `An arrow label has ${own.length} characters; at most ${ARROW_LABEL_MAX}.`,
          starts[index],
        );
    }
    if (element.classes.includes("u-legend") && (own || holdsChild[index]))
      report(
        "L-111",
        "A u-legend is filled from the slide's data-legend elements; leave it empty.",
        starts[index],
      );
  });
  return { html, text, problems, elements };
}
