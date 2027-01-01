/**
 * DG-610: the brand rules every asset kind shares, pure and React free (docs/dialect-v2.md
 * section 8.12.1). An asset is on brand unless its top level says `brand: off`; off brand, a box's
 * fill may hold a custom colour.
 *
 * - The brand line: `readBrand` and `brandState` read parsed data and always answer one of four
 *   states. Only `off` ever allows a custom colour, so a reader that cannot tell fails closed.
 * - The colour: `parseCustomColour` accepts a value by one strict, anchored grammar and returns
 *   numbers; `canonicalColour` writes the one form that may reach a style from those numbers. The
 *   written text never does.
 * - A story element's style: `storyColourStyle` reads the whole `style` value or nothing of it.
 * - The count: `countedColours` lists the colours a diagram's text holds, by position.
 */

import { dialectAliases } from "../themes/base-theme-data.mjs";

/** The accepted spelling, for every message about a wrong `brand` line. */
export const BRAND_SPELLING =
  'Write "brand: off" to allow custom colours, or "brand: on" (the same as no line), at the top level of the file and in lower case.';

const isRecord = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A key that means `brand` to a reader but not to YAML: another letter case, blanks around it. */
const isBrandLike = (key) => key.trim().toLowerCase() === "brand";

/** Whether a YAML merge (`<<`, which Atlas does not apply) would bring a `brand` line along. */
const mergesBrand = (value) =>
  (Array.isArray(value) ? value : [value]).some(
    (part) => isRecord(part) && Object.keys(part).some(isBrandLike),
  );

/** A value in a message. A list or mapping is named, not written: it can be huge or hold itself. */
const shown = (value) => {
  if (typeof value === "object" && value !== null)
    return Array.isArray(value) ? "a list" : "a mapping";
  const text =
    typeof value === "string" ? JSON.stringify(value) : String(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
};

/**
 * The brand line of an asset's parsed top level (a diagram's YAML, a story's or document's front
 * matter). `data` that is no mapping is `unreadable`: a caller whose asset simply has no front
 * matter passes `{}`, which is on brand. An `invalid` line names the key it stands at, a message
 * with the accepted spelling, and the value to write when there is an obvious one.
 */
export function readBrand(data) {
  if (!isRecord(data)) return { state: "unreadable" };
  for (const key of Object.keys(data)) {
    if (key !== "brand" && isBrandLike(key))
      return {
        state: "invalid",
        key,
        message: `The key ${shown(key)} is not read as "brand". ${BRAND_SPELLING}`,
      };
    if (key === "<<" && mergesBrand(data[key]))
      return {
        state: "invalid",
        key,
        message: `A merge key (<<) cannot bring a "brand" line. ${BRAND_SPELLING}`,
      };
  }
  if (!Object.hasOwn(data, "brand")) return { state: "on" };
  const value = data.brand;
  if (value === "on" || value === "off") return { state: value };
  const near = typeof value === "string" ? value.trim().toLowerCase() : "";
  return {
    state: "invalid",
    key: "brand",
    message: `The value of "brand" cannot be ${value === null ? "empty" : shown(value)}. ${BRAND_SPELLING}`,
    ...((near === "on" || near === "off") && { suggestion: near }),
  };
}

/** `readBrand`, the state alone: `on`, `off`, `invalid` or `unreadable`. */
export const brandState = (data) => readBrand(data).state;

const HEX = "#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})";
const CHANNEL = "(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])";
const ALPHA = "(?:0|1|1\\.0{1,6}|0?\\.[0-9]{1,6})";
/** Spaces may stand round a number, at most four on each side: every part has a longest form. */
const GAP = " {0,4}";
const CHANNELS = [CHANNEL, CHANNEL, CHANNEL]
  .map((channel) => GAP + channel + GAP)
  .join(",");

/**
 * The whole grammar of a custom colour, anchored; the generated schema carries the same text. The
 * longest text it accepts has 58 characters: an `rgba()` with every space and digit.
 */
export const CUSTOM_COLOUR_PATTERN = `^(?:${HEX}|rgb\\(${CHANNELS}\\)|rgba\\(${CHANNELS},${GAP}${ALPHA}${GAP}\\))$`;
const CUSTOM_COLOUR = new RegExp(CUSTOM_COLOUR_PATTERN);

/** The accepted forms, for messages. */
export const CUSTOM_COLOUR_FORMS =
  '"#rgb", "#rgba", "#rrggbb", "#rrggbbaa", rgb(0-255, 0-255, 0-255) or rgba(0-255, 0-255, 0-255, 0-1), with quotes round a # value';

/**
 * `value` as numbers, each 0 to 255 (alpha too), or null when it is not exactly one accepted
 * form. Accepting by this grammar is the whole check: nothing is searched for what looks unsafe.
 */
export function parseCustomColour(value) {
  if (typeof value !== "string" || !CUSTOM_COLOUR.test(value)) return null;
  if (value.startsWith("#")) {
    const digits = value.slice(1);
    const pairs =
      digits.length <= 4
        ? [...digits].map((digit) => digit + digit)
        : digits.match(/../g);
    const [red, green, blue, alpha = 255] = pairs.map((pair) =>
      parseInt(pair, 16),
    );
    return { red, green, blue, alpha };
  }
  const [red, green, blue, alpha = 1] = value
    .slice(value.indexOf("(") + 1, -1)
    .split(",")
    .map(Number);
  return { red, green, blue, alpha: Math.round(alpha * 255) };
}

const byte = (value) =>
  Math.min(255, Math.max(0, Math.round(Number(value) || 0)))
    .toString(16)
    .padStart(2, "0");

/** The one written form of a parsed colour: `#rrggbb`, or `#rrggbbaa` when it is not opaque. */
export function canonicalColour({ red, green, blue, alpha }) {
  const opaque = `#${byte(red)}${byte(green)}${byte(blue)}`;
  return byte(alpha) === "ff" ? opaque : opaque + byte(alpha);
}

/**
 * The colours of a slide element (a story off brand): the `style` attribute's two properties. A
 * style is read whole or not at all, by the grammar below; nothing is decoded or repaired.
 */
const STYLE_PROPERTIES = Object.freeze(["color", "background-color"]);
/** No longer text can be right: both properties, the two longest colours and some spaces. */
export const STORY_STYLE_MAX = 200;
/** A declaration more than the two properties is already wrong; reading stops there. */
const STYLE_DECLARATIONS_MAX = STYLE_PROPERTIES.length;
const STYLE_EXAMPLE =
  'Write style="color: #1f8f52" or style="background-color: #1f8f52" (or both, with ";" between); a colour is #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(0-255, 0-255, 0-255) or rgba(0-255, 0-255, 0-255, 0-1).';
/** Written text in a message: at most 40 characters, quoted, control characters escaped. */
const quoted = (text) => {
  const all = [...text];
  return (
    JSON.stringify(all.slice(0, 40).join("")) + (all.length > 40 ? "..." : "")
  );
};
const trimSpaces = (text) => text.replace(/^ {1,8}/, "").replace(/ {1,8}$/, "");

/** `{ style }` with each property's canonical colour, or `{ problem }`, a sentence. */
function readStoryStyle(value) {
  if (typeof value !== "string" || trimSpaces(value) === "")
    return { problem: "the style is empty" };
  if (value.length > STORY_STYLE_MAX)
    return {
      problem: `the style has ${value.length} characters, more than ${STORY_STYLE_MAX}`,
    };
  const parts = value.split(";");
  if (parts.length > 1 && trimSpaces(parts.at(-1)) === "") parts.pop();
  if (parts.length > STYLE_DECLARATIONS_MAX)
    return {
      problem: `the style has more than ${STYLE_DECLARATIONS_MAX} declarations`,
    };
  const style = {};
  for (const part of parts) {
    const colon = part.indexOf(":");
    if (colon === -1)
      return { problem: `${quoted(part)} is not "property: colour"` };
    const property = trimSpaces(part.slice(0, colon));
    if (!STYLE_PROPERTIES.includes(property))
      return {
        problem: `${quoted(property)} is not a property a story may set`,
      };
    if (Object.hasOwn(style, property))
      return { problem: `"${property}" is written twice` };
    const written = trimSpaces(part.slice(colon + 1));
    const colour = parseCustomColour(written);
    if (colour === null)
      return { problem: `${quoted(written)} is not an accepted colour` };
    style[property] = canonicalColour(colour);
  }
  return { style };
}

/**
 * The colours a `style` value of a slide element sets, each in canonical form
 * (`{ color?, "background-color"? }`), or null when any part of the value is not exactly an
 * accepted declaration. Whether the story may hold a colour at all is the caller's question.
 */
export const storyColourStyle = (value) => readStoryStyle(value).style ?? null;

/** Why `storyColourStyle` answers null for `value`, and what to write; null when it does not. */
export function storyColourStyleProblem(value) {
  const { problem } = readStoryStyle(value);
  return problem === undefined ? null : `${problem}. ${STYLE_EXAMPLE}`;
}

/** The one text a slide's `style` attribute is written as, from `storyColourStyle`'s answer. */
export const storyStyleText = (style) =>
  STYLE_PROPERTIES.filter((property) => Object.hasOwn(style, property))
    .map((property) => `${property}:${style[property]}`)
    .join(";");

/** The CSS colour names, lower case; `transparent` and `currentcolor` are colours too. */
const NAMED_COLOURS = new Set(
  (
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet " +
    "brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan " +
    "darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta " +
    "darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue " +
    "darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey " +
    "dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray " +
    "green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush " +
    "lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray " +
    "lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray " +
    "lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon " +
    "mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue " +
    "mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin " +
    "navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen " +
    "paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple " +
    "rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna " +
    "silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle " +
    "tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent currentcolor"
  ).split(" "),
);

/**
 * Whether a value is meant as a colour, accepted or not: `#…`, a colour function (`rgb(…)`,
 * `oklch(…)`, `var(…)`, …) or a CSS colour name. It chooses a message and counts; it never
 * accepts a value.
 */
export function isColourLiteral(value) {
  if (typeof value !== "string") return false;
  const text = value.trim().toLowerCase();
  return (
    /^#[0-9a-f]{3,8}$/.test(text) ||
    /^[a-z-]+\(.*\)$/.test(text) ||
    NAMED_COLOURS.has(text)
  );
}

/** The keys of a box that hold its colour. */
export const COLOUR_KEYS = Object.freeze(["fill", "titleFill"]);
/** Where a diagram's boxes stand: these root lists, and `children` inside each box. */
const BOX_LISTS = ["zones", "nodes", "regions"];
/** What a box is read for. */
const BOX_KEYS = ["children", ...COLOUR_KEYS];

/** The most characters of a counted colour: what a message, a log or an answer may hold of one. */
const MAX_COUNTED_LENGTH = 120;
/** `value` up to that length; a character the cut would halve (a surrogate pair) goes whole. */
const shortened = (value) =>
  value.length > MAX_COUNTED_LENGTH
    ? value.slice(0, MAX_COUNTED_LENGTH).replace(/[\ud800-\udbff]$/, "")
    : value;

/**
 * The entries of `rec` a key of `wanted` stands for, as `[canonical key, value]` in written order.
 * An organization pack's spelling of a key (`aliases.keys`, written → canonical) is read as the
 * normalizer reads it (dialect/aliases.ts `readAliasedKeys`): the first one, and only when the
 * canonical key is not written.
 */
function entriesOf(rec, wanted, aliases) {
  const renamed = new Set();
  return Object.entries(rec).flatMap(([key, value]) => {
    if (wanted.includes(key)) return [[key, value]];
    const canonical = Object.hasOwn(aliases, key) ? aliases[key] : undefined;
    if (
      !wanted.includes(canonical) ||
      Object.hasOwn(rec, canonical) ||
      renamed.has(canonical)
    )
      return [];
    renamed.add(canonical);
    return [[canonical, value]];
  });
}

/**
 * The colours a diagram's parsed text holds, in reading order and each once: only `fill` and
 * `titleFill` of a zone, node, region or tile, accepted or not (`red` counts). Each is as written,
 * up to 120 characters. A theme fill name is no colour. The lists are read whatever the `kind` says
 * (a v0/v1 file ignores it), so no colour the dialect accepts is missed. An illustration's own
 * colours stand in its `elements` and artwork, which are no boxes. `aliases` are the key spellings
 * of the organization pack (`{ keys }`), the active one's by default.
 */
export function countedColours(data, aliases = dialectAliases) {
  const found = new Set();
  if (!isRecord(data)) return [];
  const spellings = aliases?.keys ?? {};
  // An alias can make a list its own descendant; each box and list is read once.
  const read = new Set();
  // What is still to read, next one last. Not by recursion: any depth of nesting is counted.
  const todo = entriesOf(data, BOX_LISTS, spellings)
    .map(([, list]) => ["children", list])
    .reverse();
  while (todo.length > 0) {
    const [key, value] = todo.pop();
    if (COLOUR_KEYS.includes(key)) {
      if (isColourLiteral(value)) found.add(shortened(value));
      continue;
    }
    // A value that is no list where a list belongs is not read here, so it is not marked as read:
    // an alias may stand for the same mapping where it is a box.
    const fits = key === "children" ? Array.isArray(value) : isRecord(value);
    if (!fits || read.has(value)) continue;
    read.add(value);
    if (key === "children") {
      for (let i = value.length - 1; i >= 0; i -= 1)
        if (isRecord(value[i])) todo.push(["box", value[i]]);
    } else {
      // The keys in written order, so the list reads as the text does.
      todo.push(...entriesOf(value, BOX_KEYS, spellings).reverse());
    }
  }
  return [...found];
}
