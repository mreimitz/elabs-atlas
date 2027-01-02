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
 * Pure: no Node APIs; its one import is the shared brand rules, which import only the theme data
 * the organization pack's build writes (`src/themes/base-theme-data.mjs`, plain data that imports
 * nothing). The colour check names no colour: a colour property whose value is anything but a role token
 * (`var(--pr-…)`) is a literal.
 *
 * DG-610: the text of a story that says `brand: off` may colour an element: its caller passes
 * `customColours: true`, and then a `style` with `color` and `background-color`, each at most once
 * and each an accepted custom colour, is kept, written anew from the colour's numbers. Anything
 * else in the attribute drops it whole, with an L-103 (L-104 for a font). Without the option the
 * rules above stand unchanged. The renderer cleans the same text again (`rebuildHtml`) and draws
 * a style only on a slide the compiler allowed here (`allowSlideColours`).
 */
import {
  STORY_STYLE_MAX,
  storyColourStyle,
  storyColourStyleProblem,
  storyStyleText,
} from "../../src/spec/brand-rules.mjs";

// The renderer reads the same rule through this module (it imports story modules only).
export { storyColourStyle, storyStyleText };

/**
 * DG-610: the compiled slides of a story off brand. The permission is this set, not a mark on the
 * slide: a slide that was stored, sent, copied or made by hand is not in it and takes no custom
 * colour. Only the compiler adds a slide, from the brand line of the text it has just read.
 */
const colourSlides = new WeakSet();
export const allowSlideColours = (slide) => void colourSlides.add(slide);
export const slideAllowsColours = (slide) =>
  typeof slide === "object" && slide !== null && colourSlides.has(slide);
/**
 * DG-610: `copy`, which its caller made of the compiled slide `from`, may draw custom colours
 * exactly when `from` may; it grants nothing of its own. The editor's deck uses it, to show a
 * hidden slide.
 */
export const carrySlideColours = (from, copy) => {
  if (slideAllowsColours(from)) colourSlides.add(copy);
  return copy;
};

/**
 * DG-610: where the tags of cleaned Markdown start, by the sanitizer's own reading: a code span
 * and a tag, with its quoted attributes, are each stepped over whole. A `<` anywhere else (in
 * code, in an attribute) starts no tag.
 */
export function tagStartsOf(markdown) {
  const starts = [];
  const codeSpanEnd = codeSpanEnds(markdown);
  const tagAt = tagReader(markdown);
  for (let at = 0; at < markdown.length;) {
    if (markdown[at] === "`") {
      at = codeSpanEnd(at);
      continue;
    }
    const tag = markdown[at] === "<" ? tagAt(at) : null;
    if (tag) starts.push(at);
    at += tag ? tag[0].length : 1;
  }
  return starts;
}

/**
 * `(at) => end` for `source`: the end of the code span, or of the backtick run that never closes,
 * that starts at `at`.
 *
 * DG-SLOW: a run that never closes is answered without searching the rest of the text, or a text
 * of many such runs is read again for each. A run of `n` backticks closes only where a later run
 * holds at least `n`, so one pass over the text keeps, for each `n`, where the last such run
 * starts. That is a fact of this text alone: it holds at every position, and for no other text.
 */
export function codeSpanEnds(source) {
  // `lastStart[n]`: where the last run of at least `n` backticks starts; found when first asked.
  let lastStart = null;
  return (at) => {
    let run = at;
    while (source[run] === "`") run++;
    const fence = source.slice(at, run);
    lastStart ??= lastRunStarts(source);
    // No entry (a run longer than any) and an earlier start both mean: nothing closes it.
    if (!(lastStart[fence.length] >= run)) return run;
    return source.indexOf(fence, run) + fence.length;
  };
}

function lastRunStarts(source) {
  const starts = [];
  for (const { 0: ticks, index } of source.matchAll(/`+/g))
    starts[ticks.length] = index;
  for (let n = starts.length - 2; n > 0; n--)
    if (!(starts[n] > starts[n + 1])) starts[n] = starts[n + 1];
  return starts;
}

/**
 * `(at) => match | null` for `source`: what `TAG` matches at `at`. Only `TAG` reads a tag; this
 * leaves out the tries that must fail.
 *
 * DG-SLOW: a tag that never closes was read to the end of the text, and so again was each later
 * `<a` that the first had passed over as an attribute. What may follow a tag's name or a whole
 * attribute depends on that position alone, and the attributes from there can be taken in one way
 * only (`x=y/>` has a second reading, which never decides whether the tag closes). So when a tag
 * does not close, no tag that comes to one of these positions does: each is kept, for this text,
 * and none is read from twice.
 */
function tagReader(source) {
  const endOf = (pattern, at) => {
    pattern.lastIndex = at;
    return pattern.test(source) ? pattern.lastIndex : -1;
  };
  const neverCloses = new Set();
  return (at) => {
    const passed = [];
    let last = endOf(TAG_START, at);
    if (last === -1) return null;
    while (!neverCloses.has(last)) {
      passed.push(last);
      const next = endOf(TAG_ATTRIBUTE, last);
      if (next === -1) {
        if (endOf(TAG_END, last) === -1) break;
        TAG.lastIndex = at;
        return TAG.exec(source);
      }
      last = next;
    }
    for (const position of passed) neverCloses.add(position);
    return null;
  };
}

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
// The parts of TAG, for `tagReader`: its start, one of its attributes, its end. Change them with it.
const TAG_START = /<\/?[A-Za-z][A-Za-z0-9-]*/y;
const TAG_ATTRIBUTE =
  /\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/y;
const TAG_END = /\s*\/?>/y;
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
 * DG-610: why the `styles` (the `style` attributes of one tag `name`, as `ATTRIBUTE` matches) are
 * dropped off brand, `{ code, message }`, or null when the one style is accepted.
 */
function styleRefusal(name, styles, rawAttributes, made) {
  const refuse = (message, code = "L-103") => ({
    code,
    message: `The style of <${name}> is removed: ${message}`,
  });
  if (made)
    return refuse(
      "it comes from a formula result. Write the style in the text itself, with no :value or :calc in the tag.",
    );
  if (styles.length > 1)
    return refuse(
      `the tag has ${styles.length} style attributes. Write one style attribute with both colours in it.`,
    );
  const icon = name === "span" && /\sdata-icon\s*=/i.test(rawAttributes);
  if (VOID.has(name) || icon)
    return refuse(
      `${icon ? "an icon" : `<${name}>`} takes no custom colour. Write the style on the element around it.`,
    );
  const [, key, value] = styles[0];
  if (key !== "style" || value === undefined)
    return refuse(
      'the attribute is not written as style="…". Write style in lower case and its value in double quotes.',
    );
  const problem = storyColourStyleProblem(value);
  if (problem === null) return null;
  const font = value
    .slice(0, STORY_STYLE_MAX)
    .split(";")
    .some((part) =>
      FONT_PROPERTY.test(part.split(":")[0].trim().toLowerCase()),
    );
  return font
    ? refuse("it sets a font size or family. Use a t-… scale class.", "L-104")
    : refuse(problem);
}

/**
 * Sanitizes `source`: `{ html, text, problems, elements }`, and `rootText` when asked for.
 * - `vocabulary` `{ pattern: RegExp, issued: Set<string> }` the template's class vocabulary.
 * - `markdown` true when `source` is Markdown that may hold inline HTML: code spans are kept
 *   as they are.
 * - `icon` (DG-418, RS-36 B4) `(ref) => null | string`: given, a `span` may carry `data-icon`
 *   (and then `aria-label`); the function answers null for an icon of the design's sets, else
 *   the L-105 message. Without it `data-icon` is removed like any other attribute.
 * - `customColours` (DG-610) exactly true when the story's own text says `brand: off`; anything
 *   else is on brand. `generated` `[[from, to]]` the parts of `source` a formula wrote, in text
 *   order and apart from each other: a tag that touches one takes no style.
 * - `withRootText` (DG-610) true: the result also says whether words stand outside every element.
 * `problems` `[{ code, message, at }]`, `at` an index into `source`; `text` the text outside
 * tags (for budgets and the colour scan); `elements` the kept elements in document order,
 * `{ tag, classes, parent, text, icon?, style? }`, `parent` an index into `elements` or -1,
 * `text` true when text sits directly in the element, `icon` the kept icon reference, `style` the
 * kept custom colours (`storyColourStyle`).
 */
export function sanitizeHtml(
  source,
  {
    vocabulary,
    markdown = false,
    icon = null,
    customColours = false,
    generated = [],
    withRootText = false,
  } = {},
) {
  const colours = customColours === true;
  const codeSpanEnd = codeSpanEnds(source);
  const tagAt = tagReader(source);
  const problems = [];
  const elements = [];
  const open = [];
  // Where each name stands in `open`: a close tag finds its own without a search (DG-SLOW).
  const positions = new Map();
  const openIndex = [];
  let html = "";
  // DG-610: whether `html` ends with a backtick. Asking `html` itself would copy it each time.
  let ticked = false;
  // DG-610: the first part a formula wrote that does not end before the tag being read.
  let part = 0;
  let text = "";
  let at = 0;
  const report = (code, message, where) =>
    problems.push({ code, message, at: where });
  // DG-430: the text directly in each element, the elements holding another, where each starts.
  const ownText = [];
  const holdsChild = [];
  const starts = [];
  let rootText = false;
  const holdsText = (value) => {
    if (!open.length) {
      rootText ||= /\S/.test(value);
      return;
    }
    const index = openIndex.at(-1);
    ownText[index] = (ownText[index] ?? "") + value;
    if (/\S/.test(value)) elements[index].text = true;
  };
  while (at < source.length) {
    const char = source[at];
    if (markdown && char === "`") {
      const end = codeSpanEnd(at);
      // DG-610: what was removed before this run must not join it to an earlier one, or the
      // renderer would read other code spans than this pass did.
      if (colours && ticked && source[at - 1] !== "`") html += " ";
      html += source.slice(at, end);
      ticked = true;
      text += source.slice(at, end);
      holdsText(source.slice(at, end));
      at = end;
      continue;
    }
    if (char !== "<") {
      html += char === ">" && !markdown ? "&gt;" : char;
      ticked = char === "`";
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
    const tag = tagAt(at);
    if (!tag) {
      html += "&lt;";
      ticked = false;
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
      const index = positions.get(name)?.at(-1);
      if (index === undefined) continue;
      for (let pop = open.length - 1; pop >= index; pop--) {
        html += `</${open[pop]}>`;
        positions.get(open[pop]).pop();
      }
      ticked = false;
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
    const styles = [];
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
      } else if (key === "style" && colours) {
        styles.push(attribute);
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
    let style = null;
    if (styles.length) {
      while (part < generated.length && generated[part][1] <= start) part++;
      const made = part < generated.length && generated[part][0] < at;
      const refused = styleRefusal(name, styles, rawAttributes, made);
      if (refused) report(refused.code, refused.message, start);
      else style = storyColourStyle(styles[0][2]);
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
    if (style) kept.push(["style", storyStyleText(style)]);
    html += `<${name}${kept.map(([k, v]) => ` ${k}="${escapeAttribute(v)}"`).join("")}>`;
    ticked = false;
    if (open.length) holdsChild[openIndex.at(-1)] = true;
    starts[elements.length] = start;
    elements.push({
      tag: name,
      classes,
      parent: open.length ? openIndex.at(-1) : -1,
      text: false,
      ...(iconRef !== null ? { icon: iconRef } : {}),
      ...(style ? { style } : {}),
    });
    if (!VOID.has(name)) {
      if (!positions.has(name)) positions.set(name, []);
      positions.get(name).push(open.length);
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
  return {
    html,
    text,
    problems,
    elements,
    ...(withRootText ? { rootText } : {}),
  };
}
