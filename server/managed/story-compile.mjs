/**
 * The presentation compiler and static validator (DG-221; RS-18 template contract §5-§8, MCP
 * contract §2.5). `compilePresentation(text, contract, resolver)` is a pure function of its
 * inputs: it parses the source (story-source.mjs), checks it against the template's
 * contract and returns the primitive tree, which is the only thing a renderer sees, the slide
 * index and the diagnostics. Shared by the server and the client bundle like
 * document-references.mjs: no Node APIs, no I/O, no database; references are checked through the
 * injected `resolver`, never fetched.
 *
 * Exports
 * - `compilePresentation(text, contract, resolver, options)` `{ tree, slides, diagnostics,
 *   references, links }`; `links` every element `link=` and Markdown `[words](#scene)` (RS-32
 *   linkElement), a scene target the story lacks also an `L-402`.
 * - `MOTION_DEFAULTS` the exits, speeds and easings a design's motion block means without them
 *   (RS-32 motion contract section 1); `MOTION_EASINGS`, `MOTION_SPEEDS` their fixed names.
 * - `presentationReferences(text)` the references a source names, `[{ ref, directive, slide,
 *   line, n? }]` (`n` the attribute of a `::slide`), so a caller can load them before compiling
 *   with a resolver.
 * - `REFERENCE_PURPOSES` the purposes `options.purpose` takes.
 * - `STAGES` the stage of each rule family.
 *
 * `contract` is the template's compiled manifest (the shape `story` (verb contract) returns:
 * `template`, `tokens`, `surfaces`, `contrast`, `fixed`, `layouts`, `primitives`, `classes`,
 * `icons`, `motion`, `tones`, `kinds`), or null when the named template is not found; then only
 * the template-independent rules run. `resolver` is optional: `{ self, resolve(ref) }`, `self`
 * the reference of the presentation being checked (for L-302) and `resolve(ref)` returning
 * `{ kind, status: "published" | "draft" | "withdrawn", stories?: [{ name, steps }],
 * slides?: [{ id, embeds: [{ ref, n, slide }] }] }` or null. Without a resolver the references
 * stage does not run.
 *
 * `options.purpose` (DG-224; RS-18 template contract §8) says what the references stage checks
 * for: `"save"` (an ordinary save and the preview) or `"approve"` (an approval; the default, the
 * contract's strict reading). It moves one severity only: L-301 (a target that is missing or
 * cannot be read, has only a draft, or lacks the embedded slide) is `warn` on a save and `error`
 * on an approval (D11, approval refuses drafts). L-302 (circular slide embed) is `error` and
 * L-303 (withdrawn publication, D10) `warn` for both.
 *
 * Diagnostic: `{ code, severity, stage, slide, region, element, range: { line, column } | null,
 * message }`; `severity` `error` (blocks a save or an approval) or `warn`; `stage` `structure`
 * (L-0xx), `brand` (L-1xx), `measured` (L-2xx, never produced here: it needs the rendered DOM,
 * DG-223) or `references` (L-3xx).
 */
import {
  EMBED_CONTAINERS,
  EMBED_LEAVES,
  ID_PREFIXES,
  PRESENTATION_ID,
  MAX_CONTAINER_DEPTH,
  parsePresentation,
} from "./story-source.mjs";
import {
  FIXED_CHROME_CLASS,
  HTML_TAGS,
  allowSlideColours,
  colourLiteralIn,
  sanitizeHtml,
} from "./story-html.mjs";
import {
  validateWaitingScreen,
  waitingScreenDocument,
} from "./story-waiting.mjs";
import {
  STORY_COMPLETION_EXIT,
  STORY_DURATION,
  compileStory,
  effectiveStops,
  storyDuration,
  storyLinkTarget,
} from "./story-envelope.mjs";
import { sceneLinkMatches } from "./story-links.mjs";
import { linkText } from "./story-linktext.mjs";
import { pairDescriptors } from "../../src/spec/story-pairing.mjs";
import {
  findDirectives,
  resolveFormulas,
} from "../../src/spec/document-formulas.mjs";
import {
  CUSTOM_COLOUR_FORMS,
  canonicalColour,
  parseCustomColour,
  readBrand,
} from "../../src/spec/brand-rules.mjs";
import { FOLLOW } from "../../src/spec/design-follow.mjs";
import {
  FIGURE_HEROES,
  FIGURE_STYLES,
} from "../../src/illustration/figure/display.mjs";
import { STORY_STAMP_MAX, stampProblem, storyStamp } from "./story-stamp.mjs";
import {
  SECTION_DEPTH_BUDGET,
  sectionDiagnostic,
} from "./story-diagnostics.mjs";

/**
 * `(offset) => { row, column }` for `source`: the row (from 0) and the column (from 1) of an
 * offset of 0 or more; one past the end counts on in the last row. DG-SLOW: the line starts are
 * found once, at the first lookup, and each lookup is a binary search; counting from the start of
 * the text for every finding took time in the square of the number of findings.
 */
export function lineLookup(source) {
  let starts = null;
  return (offset) => {
    if (starts === null) {
      starts = [0];
      for (
        let end = source.indexOf("\n");
        end !== -1;
        end = source.indexOf("\n", end + 1)
      )
        starts.push(end + 1);
    }
    // The last line that starts at or before `offset`.
    let row = 0;
    let after = starts.length;
    while (after - row > 1) {
      const middle = (row + after) >> 1;
      if (starts[middle] <= offset) row = middle;
      else after = middle;
    }
    return { row, column: offset - starts[row] + 1 };
  };
}

/** What the references stage checks for (`options.purpose`): a save or an approval. */
export const REFERENCE_PURPOSES = Object.freeze(["save", "approve"]);

/**
 * RS-32 motion contract section 1: what a design's motion block means when it leaves a key
 * out. `exits`, `speeds` and `easings` take these; `meaning` absent maps no meaning.
 */
export const MOTION_EASINGS = Object.freeze(["standard", "enter", "exit"]);
export const MOTION_SPEEDS = Object.freeze(["fast", "base", "slow"]);
export const MOTION_DEFAULTS = Object.freeze({
  exits: Object.freeze(["disappear"]),
  speeds: Object.freeze({ fast: 200, base: 400, slow: 700 }),
  easings: MOTION_EASINGS,
});

export const STAGES = Object.freeze({
  0: "structure",
  1: "brand",
  2: "measured",
  3: "references",
  4: "story",
});

/** The findings one compile lists; one more, without a code, then says how many it leaves out. */
export const MAX_FINDINGS = 1000;
/** The message of that one more finding, whose code is empty; its number is what was left out. */
export const MORE_FINDINGS =
  /^There (?:is|are) (\d+) more findings? than (?:is|are) listed here\./;
export const moreFindings = (count) =>
  `There ${count === 1 ? "is 1 more finding than is" : `are ${count} more findings than are`} listed here. Correct these and check again.`;

const EMBEDS = new Set([...EMBED_LEAVES, ...EMBED_CONTAINERS]);
const TRANSPARENT = new Set(["internal", "guidance"]);
const BUILD_KEYS = new Set(["reveal", "only", "animate"]);
// RS-32 motion contract section 6 and operations contract (linkElement): keys a directive takes
// only when it has an id. Without one they stay unknown attributes (L-006).
const TIMING_KEYS = new Set(["exit", "speed", "delay", "easing"]);
const ID_KEYS = new Set([...TIMING_KEYS, "link"]);
/** A build or element key of `node`: never one of its primitive's typed attributes. */
const elementKey = (node, key) =>
  BUILD_KEYS.has(key) || (node.id !== null && ID_KEYS.has(key));
const DELAY = /^\d{1,2}$/;
const MAX_DELAY = 30;
const WEB_LINK = /^https?:\/\/\S+$/i;
const HEADER_BOOLEANS = [
  "hidden",
  "uncounted",
  "draft",
  "internal",
  "auto-animate",
];
const HEADER_KEYS = new Set([
  "layout",
  "transition",
  // DG-371: seconds the slide shows when the story plays by itself (L-414 outside 1 to 300).
  "duration",
  "animate",
  "surface",
  "artwork",
  "footnote",
  ...HEADER_BOOLEANS,
]);
const FRAGMENT = "fragment";
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;
const FRAGMENT_ITEM = /\{\.fragment\}[ \t]*$/;
/** A text chunk the compiler reads as custom HTML (`compileText`). */
const HTML_CHUNK = /^\s*<[A-Za-z/!]/;
const CONTAINER_TAGS = new Set(
  HTML_TAGS.filter((name) => name !== "br" && name !== "img"),
);
/** A tag's head, `<`, an optional `/` and the name, read off the run of `HEAD_CHAR` after `<`. */
const TAG_HEAD = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)\b/;
const HEAD_CHAR = /[\w/-]/;

/**
 * Counts the allowed container tags a text leaves open, comments skipped. `read` takes the text
 * piece by piece and answers for everything read so far, as one reading of it from left to right
 * would: a tag runs from `<` and its name to the first `>` outside quotes.
 *
 * DG-SLOW: every character is read once, whatever never closes, so a wrapper joined chunk by
 * chunk is not read again at each chunk. A `<` still waiting for its `>` is outside quotes,
 * inside a `"…"` or inside a `'…'`; of those waiting alike the earliest stands for all, since
 * they end at the same `>`. A tag that ends later and starts earlier takes the tags counted
 * inside it back.
 */
function openTagCounter() {
  const open = [];
  /** Where each name stands in `open`. */
  const positions = new Map();
  /** What each counted tag did, for taking it back. */
  const changes = [];
  let at = 0;
  let previous = "";
  let comment = false;
  let head = null;
  let outside = null;
  let inDouble = null;
  let inSingle = null;

  const push = (name) => {
    if (!positions.has(name)) positions.set(name, []);
    positions.get(name).push(open.length);
    open.push(name);
  };
  const pop = () => {
    const name = open.pop();
    positions.get(name).pop();
    return name;
  };
  const endHead = () => {
    const found = TAG_HEAD.exec(head.text);
    if (found && !outside)
      outside = {
        at: head.at,
        closing: found[1] === "/",
        name: found[2].toLowerCase(),
      };
    head = null;
  };
  const closeTag = () => {
    const tag = outside;
    if (!tag) return;
    outside = null;
    // Whatever was counted or still waits inside this tag is part of it.
    while (changes.length && changes[changes.length - 1].at > tag.at) {
      const { removed } = changes.pop();
      if (!removed) pop();
      else for (let i = removed.length - 1; i >= 0; i--) push(removed[i]);
    }
    if (inDouble?.at > tag.at) inDouble = null;
    if (inSingle?.at > tag.at) inSingle = null;
    if (!CONTAINER_TAGS.has(tag.name) || previous === "/") return;
    if (!tag.closing) {
      push(tag.name);
      changes.push({ at: tag.at });
      return;
    }
    const index = positions.get(tag.name)?.at(-1);
    if (index === undefined) return;
    const removed = [];
    while (open.length > index) removed.push(pop());
    changes.push({ at: tag.at, removed });
  };
  const scan = (text) => {
    for (const char of text) {
      if (head && HEAD_CHAR.test(char)) head.text += char;
      else {
        if (head) endHead();
        if (char === "<") head = { at, text: char };
        else if (char === ">") closeTag();
        else if (char === '"') [outside, inDouble] = [inDouble, outside];
        else if (char === "'") [outside, inSingle] = [inSingle, outside];
      }
      previous = char;
      at++;
    }
  };

  return {
    read(text) {
      let from = 0;
      while (from < text.length) {
        const mark = text.indexOf(comment ? "-->" : "<!--", from);
        const end = mark === -1 ? text.length : mark;
        if (!comment) scan(text.slice(from, end));
        if (mark === -1) break;
        from = mark + (comment ? 3 : 4);
        comment = !comment;
      }
      return open.length;
    },
  };
}

/** `items` at the end of `list`; spread as arguments, very many overflow the stack. */
const append = (list, items) => {
  for (const item of items) list.push(item);
};

const textOf = (node) => node.lines.map((l) => l.text).join("\n");

const htmlChunk = (node) =>
  node?.type === "text" && !node.fenced && HTML_CHUNK.test(textOf(node));

/**
 * DG-421 (RS-36 B11): the slide's text chunks with an HTML chunk that leaves a tag open joined
 * to the HTML chunks after it until the tag closes, a blank line between each. The parser splits
 * text at blank lines and each chunk is sanitized alone, so `<div class="u-grid-4 t-small">`,
 * a blank line, the cells and `</div>` drew an empty wrapper and the cells beside it at base
 * size; joined, the cells sit inside the wrapper and take its size. A Markdown chunk or a
 * directive between ends the join, so what was drawn as Markdown stays Markdown.
 */
function joinOpenHtml(nodes) {
  const out = [];
  // The count of the HTML chunk at the end of `out`, while it leaves a tag open.
  let counter = null;
  let joined = null;
  for (const node of nodes) {
    const html = htmlChunk(node);
    if (counter && html) {
      if (!joined) {
        const last = out[out.length - 1];
        joined = { ...last, lines: [...last.lines] };
        out[out.length - 1] = joined;
      }
      const end = joined.lines[joined.lines.length - 1];
      joined.lines.push({
        text: "",
        line: end.line + 1,
        start: end.start + end.text.length + 1,
      });
      for (const line of node.lines) joined.lines.push(line);
      if (!counter.read(`\n\n${textOf(node)}`)) counter = null;
      continue;
    }
    out.push(node);
    joined = null;
    counter = html ? openTagCounter() : null;
    if (counter && !counter.read(textOf(node))) counter = null;
  }
  return out;
}
const STEPS =
  /^(?:[1-9]\d{0,2}(?:-(?:[1-9]\d{0,2})?)?|[1-9]\d{0,2}(?:,[1-9]\d{0,2})+)$/;
const PERCENT = /^\d{1,3}(?:\.\d{1,2})?$/;
const INTEGER = /^-?\d{1,6}$/;
const ICON = /^([a-z0-9][a-z0-9-]{0,63})\/([a-z0-9][a-z0-9-]{0,63})$/;
const LENSES = ["technical", "visual"];
// The embed directives' attributes (documents' grammar plus the slide modes of §6).
export const EMBED_ATTRIBUTES = {
  // DG-464: `fit=region` draws the diagram to its slide region, on the slide's own ground.
  // DG-475: `figurestyle` and `figurehero` are a figure model's display over the file's own, with
  // the document grammar's words (`document-references.mjs`); a diagram that is no figure model
  // draws as it always did.
  diagram: {
    lens: LENSES,
    mode: ["figure", "live"],
    fit: ["region"],
    figurestyle: [...FIGURE_STYLES],
    figurehero: [...FIGURE_HEROES],
  },
  story: { lens: LENSES, mode: ["figure", "stepping", "expand", "live"] },
  element: { lens: LENSES },
  image: {},
  include: {},
  slide: {},
  catalog: {},
  scene: {},
  // DG-554: a saved chart; `description` is its own (documents' grammar). DG-562:
  // `heading=false` draws it without its headline and subheader, on this slide only.
  "chart-asset": { heading: ["true", "false"] },
  chart: {},
  datatable: {},
};
const FIGURE_DISPLAY_KEYS = new Set(["figurestyle", "figurehero"]);
const EMBED_FREE = new Set([
  "ref",
  "scene",
  "caption",
  "step",
  "story",
  "element",
  "section",
  "n",
  "alt",
  "size",
  "width",
  "height",
  "align",
  "fit",
  "aspect",
  "type",
  "title",
  "lens",
  "mode",
]);

const stageOf = (code) => STAGES[code[2]];
/** The element keys a directive takes besides its typed attributes, by whether it has an id. */
const idKeysOf = (node) => (node.id === null ? new Set() : ID_KEYS);

/** The contract in the lookup form the checks use, built once per contract object. */
const prepared = new WeakMap();
function prepare(contract) {
  if (prepared.has(contract)) return prepared.get(contract);
  const value = {
    contract,
    layouts: new Map((contract.layouts ?? []).map((l) => [l.id, l])),
    primitives: new Map((contract.primitives ?? []).map((p) => [p.id, p])),
    vocabulary: {
      pattern: new RegExp(contract.classes?.pattern ?? "^$"),
      issued: new Set(contract.classes?.issued ?? []),
    },
    inkClasses: contract.classes?.ink ?? {},
    fillClasses: contract.classes?.fill ?? {},
    icons: new Map(
      (contract.icons?.sets ?? []).map((set) => [set.id, new Set(set.icons)]),
    ),
    transitions: new Set(contract.motion?.transitions ?? []),
    animations: new Set(contract.motion?.animations ?? []),
    exits: new Set(contract.motion?.exits ?? MOTION_DEFAULTS.exits),
    speeds: new Set(
      Object.keys(contract.motion?.speeds ?? MOTION_DEFAULTS.speeds),
    ),
    easings: new Set(contract.motion?.easings ?? MOTION_DEFAULTS.easings),
    accentTones: new Set(contract.tones?.accents ?? []),
    kinds: new Map((contract.kinds ?? []).map((k) => [k.id, k])),
    fixedZones: new Set(
      (contract.fixed ?? []).map((z) => z.zone).filter((z) => z !== "footnote"),
    ),
  };
  prepared.set(contract, value);
  return value;
}

/** WCAG relative luminance of a `#rrggbb` token value, or null. */
function luminance(value) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(value ?? "").trim());
  if (!match) return null;
  const channel = (at) => {
    const c = parseInt(match[1].slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

/**
 * DG-464: the scheme a picture drawn without its own ground takes on a background of luminance
 * `back`: `dark` when white contrasts with it more than black does.
 */
const groundOf = (back) =>
  1.05 / (back + 0.05) > (back + 0.05) / 0.05 ? "dark" : "light";

function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return null;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** DG-610: text in or on a custom colour below this contrast gets a warning (WCAG AA). */
const CUSTOM_COLOUR_CONTRAST = 4.5;
/** DG-610: the attributes that give a box or an element its own colours, off brand only. */
const COLOUR_ATTRIBUTES = ["color", "background-color"];
/** DG-610: an opening tag, neither closed nor void, at the end of an HTML text. */
const OPEN_TAG_AT_END = /^<(?!(?:br|img)\b)([a-z][a-z0-9]*)\b[^<]*>$/i;
/** Whether an ink or ground in `checkContrast` is a custom colour, not a role's name. */
const isCustom = (colour) => typeof colour === "object" && colour !== null;

const pairIn = (rules, ink, on) =>
  (rules ?? []).some((rule) => rule.ink.includes(ink) && rule.on.includes(on));

// DG-418 (RS-36 B5): an allowed pair with `minPx` or `weight` holds only for text that size or
// heavier. These tags draw bold text without a class.
const BOLD_TAGS = new Set(["strong", "th", "h3", "h4"]);
const qualified = (rule) =>
  rule.minPx !== undefined || rule.weight !== undefined;

/** Levenshtein distance, for the nearest icon an L-105 names. */
function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        row[j] + 1,
        next[j - 1] + 1,
        row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[b.length];
}

/** The candidate nearest to `value` within a third of its length, or null. */
export function nearestOf(value, candidates) {
  let best = null;
  let distance = Math.max(2, Math.ceil(value.length / 3)) + 1;
  for (const candidate of candidates) {
    const d = editDistance(value, candidate);
    if (d < distance) {
      best = candidate;
      distance = d;
    }
  }
  return best;
}

/** The kind of a top-level Markdown block, as the renderer marks it (`data-block`). */
const BLOCK_PATTERNS = [
  ["code", /^\s*(?:```|~~~)/],
  ["heading", /^\s*#{1,6}\s/],
  ["quote", /^\s*>/],
  ["table", /^\s*\|/],
  ["list", /^\s*(?:[-*+]|\d+[.)])\s/],
];
/** A list item's marker, a heading's hashes, a quote's mark: not the block's words. */
const BLOCK_MARKS = /^\s*(?:[-*+]|\d+[.)]|#{1,6}|>)\s+/gm;
const segmentText = (segments) =>
  (Array.isArray(segments) ? segments : [])
    .map((segment) => segment?.text ?? "")
    .join("");

/**
 * The elements of a compiled slide as the pairing sees them (src/spec/story-pairing.mjs;
 * identity contract §2, §4), read from the tree the way the stage reads the rendered slide
 * (src/story-player/stage/scene-elements.ts): every node with an id, the title and subtitle by
 * role, each top-level text block of a region by kind and text, every embed with its ref.
 */
function sceneDescriptors(slide) {
  const out = [];
  const add = (descriptor, inside) => {
    const key = String(out.length);
    out.push({
      key,
      ...descriptor,
      ...(inside !== undefined ? { inside } : {}),
    });
    return key;
  };
  const walk = (nodes, top, inside) => {
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (!node || typeof node !== "object") continue;
      const id = typeof node.id === "string" && node.id ? { id: node.id } : {};
      if (node.type === "markdown") {
        if (!top) continue;
        for (const chunk of String(node.text ?? "").split(/\n\s*\n/)) {
          if (!chunk.trim()) continue;
          const kind =
            BLOCK_PATTERNS.find(([, pattern]) => pattern.test(chunk))?.[0] ??
            "paragraph";
          add(
            { kind, text: plainText(chunk.replace(BLOCK_MARKS, "")) },
            inside,
          );
        }
      } else if (node.type === "heading") {
        if (top || id.id)
          add(
            {
              kind: "heading",
              ...id,
              ...(top ? { text: plainText(segmentText(node.segments)) } : {}),
            },
            inside,
          );
      } else if (node.type === "code") {
        if (top)
          add({ kind: "code", ...id, text: String(node.text ?? "") }, inside);
      } else if (node.type === "embed") {
        const ref = node.attributes?.ref;
        add(
          { kind: node.name, ...id, ...(ref ? { ref: String(ref) } : {}) },
          inside,
        );
      } else {
        const key = id.id
          ? add(
              {
                kind: node.type === "primitive" ? node.name : node.type,
                ...id,
              },
              inside,
            )
          : inside;
        walk(node.children, false, key);
      }
    }
  };
  for (const region of slide?.regions ?? []) {
    if (region.name === "title" || region.name === "subtitle") {
      const text = (region.nodes ?? [])
        .map((node) =>
          node?.type === "heading"
            ? segmentText(node.segments)
            : String(node?.text ?? ""),
        )
        .join(" ");
      const key = add({
        role: region.name,
        kind: "heading",
        text: plainText(text),
      });
      walk(region.nodes, false, key);
    } else walk(region.nodes, true, undefined);
  }
  return out;
}

/** Plain text of inline Markdown for budgets: marks, emphasis, code ticks and link targets go. */
export function plainText(markdown) {
  return linkText(linkText(markdown, "!["), "[")
    .replace(/\{\.fragment\}/g, "")
    .replace(/==|\*\*|__|`/g, "")
    .replace(/(^|\s)[*_](\S)/g, "$1$2")
    .replace(/(\S)[*_](?=\s|$|[.,;:!?])/g, "$1")
    .replace(/[ \t]+/g, " ")
    .trim();
}

/** `==…==` marks as segments; inside a title the mark is the key phrase (§7.4). */
function segmentsOf(text, mark) {
  const segments = [];
  const pattern = /==(.+?)==/g;
  let from = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > from)
      segments.push({ text: text.slice(from, match.index) });
    segments.push({ mark, text: match[1] });
    from = match.index + match[0].length;
  }
  if (from < text.length) segments.push({ text: text.slice(from) });
  return segments;
}

/** The steps a `reveal`/`only` value names: `{ first, last, values }` (`last` null: open). */
function stepsOf(value) {
  if (!STEPS.test(value)) return null;
  if (value.includes(",")) {
    const values = value.split(",").map(Number);
    return { first: Math.min(...values), last: Math.max(...values), values };
  }
  const [from, to] = value.split("-");
  const first = Number(from);
  const last = value.includes("-") ? (to ? Number(to) : null) : first;
  if (last !== null && last < first) return null;
  return { first, last, values: last === null ? [first] : [first, last] };
}

/** The references a source names, so a caller can load them before compiling. */
export function presentationReferences(text) {
  return parsePresentation(text).slides.flatMap(slideReferences);
}

/** The references one parsed slide names, as `presentationReferences` lists them. */
export function slideReferences(slide) {
  const out = [];
  const visit = (nodes) => {
    for (const node of nodes) {
      if (node.type !== "directive") continue;
      const ref = node.attributes.find((a) => a.key === "ref")?.value;
      if (EMBEDS.has(node.name) && ref) {
        const n = node.attributes.find((a) => a.key === "n")?.value;
        out.push({
          ref,
          directive: node.name,
          slide: slide.attributes.id,
          line: node.line,
          ...(node.name === "slide" && n !== undefined ? { n } : {}),
        });
      }
      visit(node.children);
    }
  };
  for (const region of slide.regions) visit(region.nodes);
  return out;
}

export function compilePresentation(text, contract, resolver, options = {}) {
  const purpose = options?.purpose ?? "approve";
  if (!REFERENCE_PURPOSES.includes(purpose))
    throw new TypeError(`Unknown reference purpose ${String(purpose)}.`);
  // L-301 blocks an approval (D11) and only warns on a save (RS-18 contract section 8).
  const unresolved = purpose === "save" ? "warn" : "error";
  // Owner ruling 2026-11-09: a slide with an empty required region saves as unfinished; an
  // approval is refused (review-services.mjs reads the warning the save stored).
  const emptyRequired = purpose === "save" ? "warn" : "error";
  const parsed = parsePresentation(text);
  // DG-596 (M5): `:value` and `:calc` drawn as their results, the story's values read as one.
  const withResults = resolveFormulas(text, {
    kind: "story",
    ...(Number.isFinite(options?.today) ? { today: options.today } : {}),
  });
  const diagnostics = [];
  const report = (code, severity, message, at = {}) =>
    diagnostics.push({
      code,
      severity,
      stage: stageOf(code),
      slide: at.slide ?? null,
      region: at.region ?? null,
      element: at.element ?? null,
      range: at.line ? { line: at.line, column: at.column ?? 1 } : null,
      message,
    });

  // L-001: front matter, kind and template.
  const front = parsed.frontMatter;
  const meta = front?.data ?? {};
  // DG-610: only a readable `brand: off` allows custom colours. The data is read as it is, not
  // `meta`, whose `{}` for a front matter that cannot be read would pass for on brand.
  const customColours =
    readBrand(front === null ? {} : front.data).state === "off";
  if (!front) report("L-001", "error", "The story has no front matter.");
  for (const error of front?.errors ?? [])
    report("L-001", "error", `Front matter: ${error}`, { line: 1 });
  // DG-611: `template: follow` names no design (the story follows its folder), as no key does.
  const template =
    typeof meta.template === "string" && meta.template !== FOLLOW
      ? meta.template
      : null;
  // DG-329: a story that names no design is drawn with the tenant's default; a caller that
  // resolved it passes its contract with `defaultTemplate`. Without one the text stays refused.
  const defaulted =
    !template && options?.defaultTemplate === true && !!contract;
  if (front?.data && !meta.kind)
    report("L-001", "error", "The front matter names no kind.", { line: 1 });
  if (front?.data && !template && !defaulted)
    report("L-001", "error", "The front matter names no template.", {
      line: 1,
    });
  let usable =
    defaulted ||
    (Boolean(template) && contract?.template?.name === template && !!contract);
  if (template && !usable)
    report(
      "L-001",
      "error",
      `Template ${template} does not exist or has no publication.`,
      { line: 1 },
    );
  const pinned = meta["template-version"];
  if (
    usable &&
    pinned !== undefined &&
    String(pinned) !== contract.template.version
  ) {
    report("L-001", "error", `Template ${template} has no version ${pinned}.`, {
      line: 1,
    });
    usable = false;
  }
  // DG-547: a `package-version` pin is compared with the theme package version the contract
  // was resolved through (`contract.package`: `{ name, version }`, or null when the template
  // is in no package). A contract built without package resolution (`package` absent, as for
  // a review that compiles a story under a proposed manifest) leaves the package pin to the
  // resolver.
  const packagePinned = meta["package-version"];
  if (
    usable &&
    template &&
    packagePinned !== undefined &&
    packagePinned !== null &&
    contract.package !== undefined &&
    String(packagePinned) !== (contract.package?.version ?? null)
  ) {
    report(
      "L-001",
      "error",
      contract.package
        ? `The theme package ${contract.package.name} of template ${template} has no version ${packagePinned}.`
        : `Template ${template} has no theme package version ${packagePinned}.`,
      { line: 1 },
    );
    usable = false;
  }
  if (meta.waitingScreen !== undefined) {
    const problem = validateWaitingScreen(meta.waitingScreen);
    if (problem) report("L-001", "error", problem, { line: 1 });
    else if (usable) {
      const waiting = compilePresentation(
        waitingScreenDocument(meta.waitingScreen.source, contract),
        contract,
        null,
        // The story's own list is the one that is limited.
        { purpose, everyFinding: true },
      );
      // DG-610: its document is made here without a brand line, so it is always on brand.
      for (const issue of waiting.diagnostics)
        report(
          issue.code,
          issue.severity,
          `Waiting screen: ${issue.message}${customColours && issue.code === "L-103" ? " The waiting screen takes no custom colours, also in a story that says brand: off." : ""}`,
          { line: 1 },
        );
    }
  }
  const c = usable ? prepare(contract) : null;
  const kind = c && meta.kind ? c.kinds.get(String(meta.kind)) : null;
  if (c && meta.kind && !kind)
    report("L-001", "error", `Kind ${meta.kind} does not exist.`, { line: 1 });
  for (const field of kind?.fields ?? [])
    if (!(field in meta))
      report("L-001", "error", `Kind ${kind.id} needs the field ${field}.`, {
        line: 1,
      });
  for (const [key, value] of Object.entries(meta))
    if (typeof value === "string" && colourLiteralIn(value))
      report("L-103", "error", `Literal colour in front matter ${key}.`, {
        line: 1,
      });
  const defaults =
    meta.defaults && typeof meta.defaults === "object" ? meta.defaults : {};
  if (c)
    for (const value of [defaults.transition].filter((v) => v !== undefined))
      if (!c.transitions.has(String(value)))
        report(
          "L-007",
          "error",
          `Transition ${value} is not in the template's list.`,
          { line: 1 },
        );
  // DG-371: the story's default duration, whole seconds 1 to 300; otherwise 8 seconds plays.
  if (
    defaults.duration !== undefined &&
    defaults.duration !== null &&
    storyDuration(defaults.duration) === null
  )
    report(
      "L-414",
      "warn",
      `defaults.duration ${String(defaults.duration)} is not a whole number of seconds from ${STORY_DURATION.min} to ${STORY_DURATION.max}; scenes without their own use ${STORY_DURATION.fallback}.`,
      { line: 1 },
    );

  // DG-386: the stamp word, drawn in the design's `confidentiality` zone on every slide.
  if (meta.stamp !== undefined) {
    const problem = stampProblem(meta.stamp);
    if (problem === "not-text")
      report(
        "L-001",
        "error",
        "Front matter stamp is one line of text, such as Draft or Confidential.",
        { line: 1 },
      );
    else if (problem === "too-long")
      report(
        "L-004",
        "error",
        `The stamp has ${[...meta.stamp.trim()].length} characters; the budget is ${STORY_STAMP_MAX}.`,
        { line: 1 },
      );
  }
  const stamp = storyStamp(meta.stamp);

  // L-010. A slide id is unique in the presentation. An element id (a heading's or a
  // directive's) is unique on its slide and never a slide's id, but the same element id on two
  // slides is one element moving between them (auto-animate matches by it; DG-223a ruling).
  const ids = new Map(); // id -> { line, slide: whether a slide claimed it }
  const claim = (id, at, slideIds = null) => {
    if (id === null || id === undefined) return;
    if (!PRESENTATION_ID.test(id)) {
      report("L-010", "error", `#${id} is not a valid id.`, at);
      return;
    }
    const first = slideIds?.get(id) ?? ids.get(id);
    if (first && (slideIds === null || first.slide || slideIds.has(id))) {
      report(
        "L-010",
        "error",
        `#${id} is used twice (first on line ${first.line}).`,
        at,
      );
      return;
    }
    const entry = { line: at.line, slide: slideIds === null };
    if (slideIds) slideIds.set(id, entry);
    if (!ids.has(id)) ids.set(id, entry);
  };
  const prefixed = (id, kind_, at) => {
    if (
      id !== null &&
      PRESENTATION_ID.test(id) &&
      !id.startsWith(ID_PREFIXES[kind_])
    )
      report(
        "L-010",
        "error",
        `#${id} must start with ${ID_PREFIXES[kind_]}.`,
        at,
      );
  };

  const references = [];
  // Links from slide elements and words (linkElement): `{ slide, region, element, line, column,
  // target: { scene } | { url } }`; scene targets are checked once the story is read.
  const links = [];
  // Exits on elements that never leave (L-009 warning), reported by the beat pass.
  const idleExits = [];
  const slides = [];
  const treeSlides = [];
  const slideStates = [];
  for (const slide of parsed.slides) {
    const compiled = compileSlide(slide);
    if (stamp !== null) compiled.node.stamp = stamp;
    if (c && customColours) allowSlideColours(compiled.node);
    treeSlides.push(compiled.node);
    slides.push(compiled.entry);
    slideStates.push(compiled.state);
  }

  function compileSlide(slide) {
    const id = slide.attributes.id;
    const where = { slide: id, line: slide.line };
    claim(id, where);
    prefixed(id, "slide", where);
    for (const problem of slide.attributes.problems)
      report("L-006", "error", `Slide header: ${problem.message}`, where);
    const header = Object.fromEntries(
      slide.attributes.attributes.map((a) => [a.key, a.value]),
    );
    for (const key of Object.keys(header)) {
      if (c && (key === "anchor" || key === "flip" || c.fixedZones.has(key)))
        report(
          "L-110",
          "error",
          `${key} addresses fixed chrome, which a slide cannot move, hide or restyle.`,
          where,
        );
      else if (!HEADER_KEYS.has(key))
        report("L-006", "error", `Unknown slide attribute ${key}.`, where);
    }
    for (const key of HEADER_BOOLEANS)
      if (key in header && header[key] !== "true" && header[key] !== "false")
        report("L-006", "error", `${key} must be true or false.`, where);
    if (
      header.duration !== undefined &&
      storyDuration(header.duration) === null
    )
      report(
        "L-414",
        "warn",
        `Duration ${header.duration} is not a whole number of seconds from ${STORY_DURATION.min} to ${STORY_DURATION.max}; the slide uses the story's default.`,
        where,
      );
    for (const [key, value] of Object.entries(header))
      if (key !== "layout" && colourLiteralIn(value))
        report(
          "L-103",
          "error",
          `Literal colour in slide attribute ${key}.`,
          where,
        );
    const state = {
      tones: new Set(),
      scales: new Set(),
      stats: 0,
      steps: [],
      fragments: 0,
      // Elements of class `.fragment` with no reveal or only: one beat each (DG-223a).
      fragmentElements: 0,
      storySteps: 0,
      elementIds: [],
      // The element ids claimed on this slide (L-010), id -> { line, slide: false }.
      claimed: new Map(),
      slideEmbeds: [],
    };
    const classesChecked = (classes, at) =>
      classes.filter((name) => {
        if (name === FRAGMENT) return true;
        if (!c) return true;
        if (name.startsWith(FIXED_CHROME_CLASS)) {
          report("L-110", "error", `Class ${name} addresses fixed chrome.`, at);
          return false;
        }
        if (
          !c.vocabulary.pattern.test(name) ||
          !c.vocabulary.issued.has(name)
        ) {
          report(
            "L-102",
            "error",
            `Class ${name} is not in the template's vocabulary.`,
            at,
          );
          return false;
        }
        return true;
      });
    classesChecked(slide.attributes.classes, where);

    const layoutId = header.layout ?? kind?.defaultLayout ?? "title-content";
    const layout = c ? c.layouts.get(layoutId) : null;
    if (c && !layout)
      report(
        "L-002",
        "error",
        `Layout ${layoutId} is not in the template.`,
        where,
      );
    if (c) {
      if (
        header.transition !== undefined &&
        !c.transitions.has(header.transition)
      )
        report(
          "L-007",
          "error",
          `Transition ${header.transition} is not in the template's list.`,
          where,
        );
      if (header.animate !== undefined && !c.animations.has(header.animate))
        report(
          "L-007",
          "error",
          `Animation ${header.animate} is not in the template's list.`,
          where,
        );
    }
    const surfaces = layout?.surfaces ?? (layout ? [layout.surface] : []);
    if (
      layout &&
      header.surface !== undefined &&
      !surfaces.includes(header.surface)
    )
      report(
        "L-006",
        "error",
        `Layout ${layoutId} has no surface ${header.surface}.`,
        where,
      );
    if (
      layout &&
      header.artwork !== undefined &&
      !(layout.artwork ?? []).includes(header.artwork) &&
      !(layout.retiredArtwork ?? []).includes(header.artwork)
    )
      report(
        "L-006",
        "error",
        `Layout ${layoutId} has no artwork ${header.artwork}.`,
        where,
      );
    const surface =
      (surfaces.includes(header.surface) && header.surface) ||
      (surfaces.includes(meta.surface) && meta.surface) ||
      layout?.surface ||
      contract?.defaultSurface ||
      null;
    const surfaceRoles = (c && contract.surfaces?.[surface]) || null;

    if (slide.tooDeep)
      report(
        "L-006",
        "error",
        `Containers nest at most ${MAX_CONTAINER_DEPTH} deep.`,
        { ...where, line: slide.tooDeep },
      );
    for (const line of slide.strayCloses)
      report("L-006", "error", "A ::: closes nothing.", { ...where, line });
    for (const node of slide.unclosed)
      report("L-006", "error", `:::${node.name} is not closed.`, {
        ...where,
        line: node.line,
      });

    // Regions: the layout's, the parsed ones mapped onto them.
    const defs = new Map((layout?.regions ?? []).map((r) => [r.name, r]));
    const regionNodes = new Map();
    const into = (name) => {
      if (!regionNodes.has(name)) regionNodes.set(name, []);
      return regionNodes.get(name);
    };
    const heads = [];
    for (const [key, heading] of [
      ["title", slide.title],
      ["subtitle", slide.subtitle],
    ])
      if (heading) {
        if (!layout || defs.has(key)) into(key).push(heading);
        else heads.push(heading);
      }
    for (const region of slide.regions) {
      if (region.name === null) {
        const nodes = [...heads, ...region.nodes];
        if (!nodes.length) continue;
        if (layout && !layout.main) {
          report(
            "L-003",
            "error",
            `Layout ${layoutId} has no default region; name one with ::slot.`,
            { ...where, line: firstLine(nodes) },
          );
          continue;
        }
        append(into(layout?.main ?? "content"), nodes);
        continue;
      }
      if (layout && !defs.has(region.name))
        report(
          "L-003",
          "error",
          `Layout ${layoutId} has no region ${region.name || "(unnamed)"}.`,
          { ...where, region: region.name, line: region.line },
        );
      append(into(region.name), region.nodes);
    }

    const regions = [];
    for (const [name, nodes] of regionNodes) {
      const def = defs.get(name) ?? null;
      const ctx = {
        region: name,
        def,
        parent: "@region",
        // DG-610: what a box or an element stands on, for the contrast of custom colours.
        paint: {
          ink: surfaceRoles?.ink,
          back: surfaceRoles?.background,
          reported: new Set(),
        },
      };
      const children = compileNodes(nodes, ctx);
      regions.push({ name, nodes: children.nodes });
      if (def) checkRegion(def, name, nodes, children);
    }
    if (layout)
      for (const def of layout.regions)
        if (
          def.required &&
          (!regionNodes.get(def.name)?.length ||
            holdsOnlyTheHeading(def, regionNodes.get(def.name)))
        )
          report(
            "L-003",
            emptyRequired,
            `Region ${def.name} of layout ${layoutId} is required.`,
            { ...where, region: def.name },
          );

    /**
     * A list or a picture holds nothing yet when the only thing in it is the slide's own heading:
     * a layout without a title region takes its heading into the main region, and the heading is
     * no list item and no picture (owner ruling 2026-11-09: such a region is empty, not wrong).
     */
    function holdsOnlyTheHeading(def, nodes) {
      return (
        (def.type === "list" || def.type === "image") &&
        nodes.every((node) => heads.includes(node))
      );
    }

    function checkRegion(def, name, nodes, children) {
      const at = { ...where, region: name, line: firstLine(nodes) };
      if (def.type === "inline") {
        const text = children.plain;
        budget(text.length, def.max, `Region ${name}`, at);
      }
      if (def.type === "lines") {
        const lines = children.plain ? children.lines : [];
        if (def.max !== undefined && lines.length > def.max)
          report(
            "L-004",
            "error",
            `Region ${name} has ${lines.length} lines; the layout allows ${def.max}.`,
            at,
          );
        for (const line of lines)
          budget(line.length, def.each, `A line of ${name}`, at);
      }
      if (def.type === "list") {
        const count = children.listItems;
        if (def.max !== undefined && count > def.max)
          report(
            "L-004",
            "error",
            `Region ${name} has ${count} items; at most ${def.max}.`,
            at,
          );
        if (
          def.min !== undefined &&
          count < def.min &&
          !(def.required && holdsOnlyTheHeading(def, nodes))
        )
          report(
            "L-004",
            "error",
            `Region ${name} has ${count} items; at least ${def.min}.`,
            at,
          );
      }
      if (def.maxBoxes !== undefined && children.boxes > def.maxBoxes)
        report(
          "L-008",
          "warn",
          `Region ${name} has ${children.boxes} boxes; the layout allows ${def.maxBoxes}.`,
          at,
        );
    }

    function budget(length, max, what, at) {
      if (max === undefined) return;
      if (length > max)
        report(
          "L-004",
          "error",
          `${what} has ${length} characters; the budget is ${max}.`,
          at,
        );
      else if (length >= max * 0.9)
        report(
          "L-004",
          "warn",
          `${what} has ${length} characters, over 90 % of its budget of ${max}.`,
          at,
        );
    }

    /** Compiles nodes: `{ nodes, plain, lines, listItems, boxes, directives }`. */
    function compileNodes(nodes, ctx) {
      const out = {
        nodes: [],
        plain: "",
        lines: [],
        listItems: 0,
        boxes: 0,
        directives: [],
      };
      const texts = [];
      for (const node of joinOpenHtml(nodes)) {
        if (node.type === "heading") {
          const isSlot = node === slide.title || node === slide.subtitle;
          const text = withResults(node.text.trim());
          if (!isSlot)
            claim(node.id, { ...where, line: node.line }, state.claimed);
          scanColour(text, { ...where, region: ctx.region, line: node.line });
          out.nodes.push({
            type: "heading",
            depth: node.depth,
            ...(isSlot ? {} : { id: node.id }),
            segments: segmentsOf(
              text,
              node === slide.title ? "key-phrase" : "highlight",
            ),
          });
          checkContrast(
            [],
            { ...where, region: ctx.region, line: node.line },
            {
              paint: ctx.paint,
              rootText: /\S/.test(text),
            },
          );
          texts.push(plainText(text));
          out.lines.push(plainText(text));
          if (node === slide.title) {
            const marks = text.match(/==(.+?)==/g)?.length ?? 0;
            if (marks > 1)
              report(
                "L-108",
                "warn",
                `The title marks ${marks} key phrases; mark one.`,
                { ...where, region: ctx.region, line: node.line },
              );
          }
          continue;
        }
        if (node.type === "text") {
          const compiled = compileText(node, ctx);
          out.nodes.push(compiled.node);
          texts.push(compiled.plain);
          append(out.lines, compiled.lines);
          out.listItems += compiled.listItems;
          continue;
        }
        const compiled = compileDirective(node, ctx);
        if (!compiled) continue;
        out.nodes.push(compiled.node);
        out.directives.push(compiled);
        if (compiled.node.type === "box") out.boxes++;
        if (compiled.transparent) {
          texts.push(compiled.inner.plain);
          out.listItems += compiled.inner.listItems;
          out.boxes += compiled.inner.boxes;
          append(out.directives, compiled.inner.directives);
        }
      }
      out.plain = texts.filter(Boolean).join(" ");
      return out;
    }

    function compileText(node, ctx) {
      const source = node.lines.map((l) => l.text).join("\n");
      const lookUp = lineLookup(source);
      const at = (offset) => {
        const { row, column } = lookUp(offset);
        return {
          ...where,
          region: ctx.region,
          line: node.lines[row].line,
          column,
        };
      };
      if (node.fenced)
        return {
          node: { type: "code", text: source },
          plain: "",
          lines: [],
          listItems: 0,
        };
      const html = /^\s*<[A-Za-z/!]/.test(source);
      if (!html) {
        // `[words](#scene)`: a go-to to a scene, checked with the element links.
        const scan = source.replace(/`[^`\n]*`/g, (code) =>
          " ".repeat(code.length),
        );
        for (const match of sceneLinkMatches(scan))
          links.push({
            ...at(match.index),
            element: null,
            target: { scene: match[1] },
            words: true,
          });
      }
      const shown = html ? source : withResults(source);
      const generated =
        customColours && !html ? formulaParts(source, shown) : [];
      if (!c)
        return {
          node: {
            type: html ? "html" : "markdown",
            [html ? "html" : "text"]: shown,
          },
          plain: plainText(shown),
          lines: [],
          listItems: 0,
        };
      const result = sanitizeHtml(shown, {
        vocabulary: c.vocabulary,
        markdown: !html,
        icon: iconProblem,
        customColours,
        generated,
        withRootText: true,
      });
      for (const problem of result.problems)
        report(problem.code, "error", problem.message, at(problem.at));
      scanColour(result.text, at(0));
      for (const element of result.elements)
        for (const name of element.classes)
          if (name.startsWith("t-")) state.scales.add(name);
      checkContrast(result.elements, at(0), {
        paint: ctx.paint,
        rootText: result.rootText,
      });
      if (html && customColours) checkColoursText(shown, result.elements, at);
      const rows = shown.split("\n");
      let listItems = 0;
      let fragments = 0;
      for (const row of rows)
        if (LIST_ITEM.test(row)) {
          listItems++;
          if (FRAGMENT_ITEM.test(row)) fragments++;
        }
      state.fragments += fragments;
      const plain = html
        ? result.text.replace(/\s+/g, " ").trim()
        : plainText(rows.map((r) => r.replace(LIST_ITEM, "")).join(" "));
      return {
        node: html
          ? { type: "html", html: result.html }
          : {
              type: "markdown",
              text: result.html,
              ...(fragments ? { fragments } : {}),
            },
        plain,
        lines: rows.map((r) => plainText(r)).filter(Boolean),
        listItems,
      };
    }

    /**
     * DG-610: a styled tag at the end of an HTML text was closed there, by a blank line or by a
     * directive on the next line, so what the author wrote below it takes none of the colours.
     */
    function checkColoursText(source, elements, at) {
      const start = source.lastIndexOf("<");
      const tag = OPEN_TAG_AT_END.exec(source.slice(start).trimEnd());
      let index = elements.length - 1;
      if (!tag || elements[index]?.tag !== tag[1].toLowerCase()) return;
      // The tags straight around it, with nothing else in them, colour nothing either.
      while (!elements[index].style && !elements[index].text) {
        if (index === 0 || elements[index].parent !== index - 1) return;
        index--;
      }
      const { tag: name, style, text } = elements[index];
      if (!style || text) return;
      report(
        "L-103",
        "warn",
        `The style of <${name}> colours nothing: the element ends right after its opening tag. Give a box or an element the colours instead: :::box{… ${COLOUR_ATTRIBUTES.filter(
          (key) => style[key],
        )
          .map((key) => `${key}="${style[key]}"`)
          .join(" ")}}.`,
        at(start),
      );
    }

    /**
     * DG-610: where formula results stand in `shown`, `[from, to)` each. The text between two
     * formulas is unchanged, so each result ends where that text goes on. When the parts do not
     * add up to `shown`, all of it counts as written by a formula.
     */
    function formulaParts(source, shown) {
      if (source === shown) return [];
      const parts = [];
      let built = "";
      let from = 0;
      for (const directive of findDirectives(source)) {
        built += source.slice(from, directive.from);
        const start = built.length;
        built += withResults(source.slice(directive.from, directive.to));
        parts.push([start, built.length]);
        from = directive.to;
      }
      return built + source.slice(from) === shown ? parts : [[0, shown.length]];
    }

    /**
     * DG-418 (RS-36 B4): null when `ref` names an icon of the design's sets, else the L-105
     * message. Template semantic validation has the declared sets but no catalog inventory
     * (`options.iconNamesAvailable === false`), so it checks the set only.
     */
    function iconProblem(ref) {
      const icon = ICON.exec(ref);
      if (!icon)
        return `Icon ${ref} is not a set/name reference to the template's icon sets.`;
      const names = c.icons.get(icon[1]);
      if (!names)
        return `Icon ${ref}: ${icon[1]} is not one of the design's icon sets (${[...c.icons.keys()].join(", ") || "none"}).`;
      if (options.iconNamesAvailable === false || names.has(icon[2]))
        return null;
      const nearest = nearestOf(
        ref,
        [...c.icons].flatMap(([set, list]) =>
          [...list].map((n) => `${set}/${n}`),
        ),
      );
      return `Icon ${ref} is not in the template's icon sets.${nearest ? ` Did you mean ${nearest}?` : ""}`;
    }

    /**
     * `elements` with the ink and ground each is drawn in: role names, or (DG-610) a custom colour
     * `{ name, rgb }`, the colour as written out and as the three numbers seen on its ground.
     * `paint` is what the text stands on, which counts where a box or an element around it has a
     * custom colour; `rootText`: the text holds words outside every element.
     */
    function checkContrast(elements, at, { paint, rootText = false } = {}) {
      const painted = isCustom(paint?.ink) || isCustom(paint?.back);
      if (painted && rootText)
        checkCustomPair(paint.ink, paint.back, paint.reported, at);
      if (
        !surfaceRoles &&
        !painted &&
        !elements.some((element) => element.style)
      )
        return;
      const inks = [];
      const backs = [];
      const sizes = [];
      const weights = [];
      // A pair that fails every unqualified rule but has a qualified allowance is judged where its
      // text sits: `deferred[index]` the failure to report for text too small or too light.
      const deferred = [];
      const reported = new Set();
      const rootInk = painted ? paint.ink : surfaceRoles?.ink;
      const rootBack = painted ? paint.back : surfaceRoles?.background;
      const rules = contract.contrast ?? {};
      const scale = contract.scale ?? {};
      const weightOf = contract.classes?.weight ?? {};
      const bold = weightOf.bold ?? 700;
      const regular = weightOf.regular ?? 400;
      const fail = (key, problem) => {
        if (reported.has(key)) return;
        reported.add(key);
        report("L-109", "error", problem, at);
      };
      elements.forEach((element, index) => {
        const root = element.parent === -1;
        let ink = root ? rootInk : inks[element.parent];
        const behind = root ? rootBack : backs[element.parent];
        let back = behind;
        let size = root ? null : sizes[element.parent];
        let weight = root ? regular : weights[element.parent];
        let pending = root ? null : deferred[element.parent];
        let explicit = false;
        for (const name of element.classes) {
          const fill = c.fillClasses[name];
          if (fill) {
            back = fill.background;
            ink = fill.ink ?? ink;
            explicit = true;
          }
          if (name.startsWith("t-") && Number.isFinite(scale[name.slice(2)])) {
            size = scale[name.slice(2)];
          }
          if (name === "u-bold") {
            weight = Math.max(weight, bold);
          }
        }
        if (BOLD_TAGS.has(element.tag)) {
          weight = Math.max(weight, bold);
        }
        // DG-430 (RS-37 P2): a written regular or light weight is the element's weight, even on a
        // bold tag or beside u-bold: their rules come after u-bold's, light's last.
        if (
          element.classes.includes("u-light") &&
          Number.isFinite(weightOf.light)
        )
          weight = weightOf.light;
        else if (element.classes.includes("u-regular")) weight = regular;
        for (const name of element.classes)
          if (c.inkClasses[name]) {
            ink = c.inkClasses[name];
            explicit = true;
          }
        // DG-610: a style on the element wins over its classes, as it does when drawn: its ground
        // replaces a fill class's, so what shows through it is the ground around the element.
        if (element.style?.["background-color"])
          back = customGround(
            element.style["background-color"],
            behind,
            back !== behind,
          );
        if (element.style?.color) ink = customColour(element.style.color);
        inks[index] = ink;
        backs[index] = back;
        sizes[index] = size;
        weights[index] = weight;
        if (isCustom(ink) || isCustom(back)) {
          deferred[index] = null;
          if (element.text)
            checkCustomPair(ink, back, painted ? paint.reported : reported, at);
          return;
        }
        if (!surfaceRoles) return;
        if (explicit) {
          pending = null;
          const key = `${ink} on ${back}`;
          const conditional = (rules.allowed ?? []).filter(
            (rule) =>
              qualified(rule) &&
              rule.ink.includes(ink) &&
              rule.on.includes(back),
          );
          let problem = null;
          if (pairIn(rules.forbidden, ink, back))
            problem = `Text in ${ink} may not sit on ${back}.`;
          else if (
            !pairIn(
              (rules.allowed ?? []).filter((rule) => !qualified(rule)),
              ink,
              back,
            )
          ) {
            const ratio = contrastRatio(
              contract.tokens?.[ink],
              contract.tokens?.[back],
            );
            if (ratio !== null && ratio < (rules.minimum ?? 4.5))
              problem = `Text in ${ink} on ${back} has a contrast of ${ratio.toFixed(2)}:1.`;
          }
          if (problem && conditional.length)
            pending = { key, problem, conditional };
          else if (problem) fail(key, problem);
        }
        deferred[index] = pending;
        if (!pending || !element.text) return;
        // Text of this element: the qualified allowance holds when one of its rules is met.
        const met = pending.conditional.some(
          (rule) =>
            (rule.minPx === undefined ||
              (size !== null && size >= rule.minPx)) &&
            (rule.weight === undefined ||
              weight >= (rule.weight === "bold" ? bold : rule.weight)),
        );
        if (met) return;
        const need = pending.conditional
          .map((rule) =>
            [
              rule.minPx !== undefined ? `${rule.minPx}px or larger` : null,
              rule.weight !== undefined
                ? rule.weight === "bold"
                  ? "bold"
                  : `weight ${rule.weight} or heavier`
                : null,
            ]
              .filter(Boolean)
              .join(" and "),
          )
          .join(", or ");
        const here = `${size === null ? "no t- size" : `${size}px`}, ${weight >= bold ? "bold" : `weight ${weight}`}`;
        fail(
          pending.key,
          `${pending.problem} The design allows it only for text ${need} (here: ${here}).`,
        );
      });
    }

    /** A role's or custom colour's three numbers, or null when the design gives no plain hex. */
    function rgbOf(colour) {
      if (isCustom(colour)) return colour.rgb;
      const token = parseCustomColour(contract.tokens?.[colour]);
      return token && token.alpha === 255 ? token : null;
    }

    /** A custom colour `over` what lies behind it, as it is seen. */
    function laidOn(colour, over) {
      if (colour.alpha === 255) return colour;
      if (!over) return null;
      const mix = (channel) =>
        Math.round(
          over[channel] +
            ((colour[channel] - over[channel]) * colour.alpha) / 255,
        );
      return { red: mix("red"), green: mix("green"), blue: mix("blue") };
    }

    function customColour(name) {
      return { name, ...parseCustomColour(name) };
    }

    /** The ground a custom background makes on `behind`; a fully transparent one shows `behind`. */
    function customGround(name, behind, replaced) {
      const colour = customColour(name);
      return colour.alpha === 0
        ? shownThrough(behind, replaced)
        : { name, rgb: laidOn(colour, rgbOf(behind)) };
    }

    /**
     * `behind` as the ground of what has none of its own. Where a fill's ground was taken away
     * (`replaced`), the pair is the author's own making, so `behind` comes back as a custom
     * ground, under its own name.
     */
    function shownThrough(behind, replaced) {
      if (!replaced || behind === undefined || isCustom(behind)) return behind;
      return { name: roleName(behind), rgb: rgbOf(behind) };
    }

    /**
     * DG-610: what stands in a box or an element on `paint`: its tone's and its classes' roles,
     * then its own colours, which win as they do when drawn. `onBox`: it is the element a box names
     * and the box has these `colours`, so the ground is the box's, which `paint` holds already.
     */
    function paintOf(paint, { classes = [], tone, colours, onBox = false }) {
      if (!customColours || !c) return paint;
      let { ink, back } = paint;
      const surface = contract.surfaces?.[tone];
      for (const fill of [
        c.fillClasses[`pr-fill-${tone}`] ?? surface,
        ...classes.map((name) => c.fillClasses[name]),
      ])
        if (fill) {
          back = fill.background;
          ink = fill.ink ?? ink;
        }
      for (const name of classes) ink = c.inkClasses[name] ?? ink;
      const ground = colours?.["background-color"];
      const replaced = back !== paint.back;
      if (ground)
        back = onBox
          ? shownThrough(paint.back, replaced)
          : customGround(ground, paint.back, replaced);
      if (colours?.color) ink = customColour(colours.color);
      return ink === paint.ink && back === paint.back
        ? paint
        : { ink, back, reported: new Set() };
    }

    /** Measures the words an element takes from its attributes, where `paint` has a custom colour. */
    function checkOwnWords(schema, attributes, paint, at) {
      const words = Object.entries(attributes).some(
        ([key, value]) =>
          schema?.[key]?.type === "string" && /\S/.test(String(value)),
      );
      checkContrast([], at, { paint, rootText: words });
    }

    /** A role as a message names it, with its colour. */
    function roleName(role) {
      return `${role} (${contract.tokens?.[role]})`;
    }

    /**
     * DG-610: text whose ink or ground is a custom colour is measured, whatever the design's pairs
     * say, and a pair that is hard to read is a warning: the colour is the author's own choice.
     */
    function checkCustomPair(ink, back, reported, at) {
      const custom = isCustom(ink);
      const named = (colour) =>
        isCustom(colour) ? colour.name : roleName(colour);
      const ground = rgbOf(back);
      const seen = custom ? laidOn(ink, ground) : rgbOf(ink);
      const transparent = custom && ink.alpha === 0;
      if (!transparent && (!seen || !ground)) return;
      const hex = (rgb) => canonicalColour({ ...rgb, alpha: 255 });
      const unseen = transparent || hex(seen) === hex(ground);
      const ratio = unseen ? 1 : contrastRatio(hex(seen), hex(ground));
      if (ratio >= CUSTOM_COLOUR_CONTRAST) return;
      const place = id === null ? `Slide ${slide.index + 1}` : `Slide #${id}`;
      const on = back === undefined ? "its ground" : named(back);
      const message = unseen
        ? `${place}: text in ${named(ink)} on ${on} cannot be read (contrast 1.00:1). Choose another colour.`
        : `${place}: text in ${named(ink)} on ${on} has a contrast of ${ratio.toFixed(2)}:1; below ${CUSTOM_COLOUR_CONTRAST}:1 it is hard to read.`;
      if (reported.has(message)) return;
      reported.add(message);
      report("L-109", "warn", message, at);
    }

    /**
     * DG-610: the colours a box or an element sets with `color=` and `background-color=`, each in
     * canonical form, and `keys`, the attributes read here. One the design declares for the element
     * (`schema`) keeps the design's meaning. On brand both are refused, as a colour in a style is.
     */
    function ownColours(node, schema, at) {
      const what = `${node.form === "leaf" ? "::" : ":::"}${node.name}`;
      const keys = new Set();
      const colours = {};
      for (const key of COLOUR_ATTRIBUTES) {
        const attribute = node.attributes.find((a) => a.key === key);
        if (!attribute || Object.hasOwn(schema ?? {}, key)) continue;
        keys.add(key);
        const { value } = attribute;
        // Without the design, a word may be a value that the design declares.
        if (!c && !colourLiteralIn(value)) continue;
        const colour = customColours ? parseCustomColour(value) : null;
        if (colour) {
          colours[key] = canonicalColour(colour);
          continue;
        }
        const all = [...value.slice(0, 82)];
        const written =
          all.slice(0, 40).join("") + (all.length > 40 ? "..." : "");
        report(
          "L-103",
          "error",
          customColours
            ? `The ${key} of ${what} is removed: ${JSON.stringify(written)} is not an accepted colour. Write ${key}="#1f8f52"; a colour is ${CUSTOM_COLOUR_FORMS}.`
            : `Literal colour ${written} in the ${key} of ${what}; use a u-ink-… or pr-fill-… class.`,
          at,
        );
      }
      return { keys, colours: Object.keys(colours).length ? colours : null };
    }

    function scanColour(value, at) {
      const literal = colourLiteralIn(value);
      if (literal)
        report(
          "L-103",
          "error",
          `Literal colour ${literal}; use a role class.`,
          at,
        );
    }

    function buildOf(node, at) {
      const build = {};
      let exitKnown = false;
      for (const attribute of node.attributes) {
        if (TIMING_KEYS.has(attribute.key) && node.id !== null) {
          exitKnown = timingOf(attribute, at, build) || exitKnown;
          continue;
        }
        if (!BUILD_KEYS.has(attribute.key)) continue;
        if (attribute.key === "animate") {
          if (c && !c.animations.has(attribute.value))
            report(
              "L-007",
              "error",
              `Animation ${attribute.value} is not in the template's list.`,
              at,
            );
          build.animate = attribute.value;
          continue;
        }
        const steps = stepsOf(attribute.value);
        if (!steps)
          report(
            "L-009",
            "error",
            `${attribute.key}="${attribute.value}" is not a step, range or list.`,
            at,
          );
        else state.steps.push({ ...steps, key: attribute.key, at });
        build[attribute.key] = attribute.value;
      }
      // An exit plays when the element leaves: only=, or a reveal= that closes. The warning
      // waits for the beat pass, which runs once every slide is compiled.
      if (exitKnown) {
        const reveal =
          build.reveal === undefined ? null : stepsOf(build.reveal);
        const leaves =
          build.only !== undefined ||
          (build.reveal !== undefined &&
            (reveal === null || reveal.last !== null));
        if (!leaves) idleExits.push({ exit: build.exit, at });
      }
      return build;
    }

    /**
     * One timing key of a directive with an id (motion contract section 6) into `build`;
     * true when it is an exit whose effect the design offers.
     */
    function timingOf(attribute, at, build) {
      const { key, value } = attribute;
      if (key === "delay") {
        if (!DELAY.test(value) || Number(value) > MAX_DELAY)
          report(
            "L-009",
            "error",
            `delay="${value}" is not a whole number from 0 to ${MAX_DELAY}.`,
            at,
          );
        else build.delay = Number(value);
        return false;
      }
      const [list, label] =
        key === "exit"
          ? [c?.exits, "Exit effect"]
          : key === "speed"
            ? [c?.speeds, "Speed"]
            : [c?.easings, "Easing"];
      if (list && !list.has(value)) {
        report(
          "L-007",
          "error",
          `${label} ${value} is not in the template's list.`,
          at,
        );
        return false;
      }
      build[key] = value;
      return key === "exit";
    }

    /** A directive's `link=` (linkElement): a scene of this story or a web address. */
    function linkOf(node, at) {
      const attribute =
        node.id === null ? null : node.attributes.find((a) => a.key === "link");
      if (!attribute) return null;
      const { value } = attribute;
      let target = null;
      if (value.startsWith("#") && PRESENTATION_ID.test(value.slice(1)))
        target = { scene: value.slice(1) };
      else if (WEB_LINK.test(value))
        try {
          const url = new URL(value);
          if (url.protocol === "http:" || url.protocol === "https:")
            target = { url: value };
        } catch {
          target = null;
        }
      if (!target) {
        report(
          "L-006",
          "error",
          `link="${value}" is neither a scene (#id) nor an http or https address.`,
          at,
        );
        return null;
      }
      links.push({ ...at, target });
      return target;
    }

    function compileDirective(node, ctx) {
      const at = {
        ...where,
        region: ctx.region,
        element: node.id,
        line: node.line,
        column: node.column,
      };
      for (const problem of node.problems)
        report("L-006", "error", `:${node.name}: ${problem.message}`, at);
      if (node.id !== null) {
        claim(node.id, at, state.claimed);
        state.elementIds.push(node.id);
      }
      const classes = classesChecked(node.classes, at);
      const build = buildOf(node, at);
      const link = linkOf(node, at);
      if (classes.includes(FRAGMENT) && !build.reveal && !build.only)
        state.fragmentElements++;
      const def = c?.primitives.get(node.name);
      const own =
        node.name === "box"
          ? ownColours(node, boxLeaf(node)?.attributes, at)
          : TRANSPARENT.has(node.name) ||
              node.name === "incremental" ||
              EMBEDS.has(node.name) ||
              (c && !def)
            ? { keys: new Set(), colours: null }
            : ownColours(node, def?.attributes, at);
      for (const attribute of node.attributes)
        if (
          !elementKey(node, attribute.key) &&
          !own.keys.has(attribute.key) &&
          attribute.key !== "ref" &&
          colourLiteralIn(attribute.value)
        )
          scanColour(attribute.value, at);
      const base = {
        name: node.name,
        ...(node.id !== null ? { id: node.id } : {}),
        ...(classes.length ? { classes } : {}),
        ...(Object.keys(build).length ? { build } : {}),
        ...(link ? { link } : {}),
        ...(own.colours ? { colours: own.colours } : {}),
      };
      if (node.name === "box") return compileBox(node, ctx, at, base, own.keys);
      if (TRANSPARENT.has(node.name) || node.name === "incremental") {
        const inner = compileNodes(node.children, ctx);
        if (node.name === "incremental") state.fragments += inner.listItems;
        return {
          node: { type: "container", ...base, children: inner.nodes },
          transparent: true,
          inner,
        };
      }
      if (EMBEDS.has(node.name)) return compileEmbed(node, ctx, at, base);
      if (c && !def) {
        report("L-006", "error", `Unknown primitive ${node.name}.`, at);
        const inner = compileNodes(node.children, {
          ...ctx,
          parent: node.name,
        });
        return { node: { type: "unknown", ...base, children: inner.nodes } };
      }
      if (!c) {
        const inner = compileNodes(node.children, {
          ...ctx,
          parent: node.name,
        });
        return { node: { type: "primitive", ...base, children: inner.nodes } };
      }
      return compilePrimitive(def, node, ctx, at, base, own.keys);
    }

    /** The leaf primitive a box names with `primitive=`, or null. */
    function boxLeaf(node) {
      const name = node.attributes.find((a) => a.key === "primitive")?.value;
      const def = name === undefined ? null : c?.primitives.get(name);
      return def?.form === "leaf" ? def : null;
    }

    function typedAttributes(schema, attributes, at, what, skip = new Set()) {
      const values = {};
      for (const attribute of attributes) {
        if (BUILD_KEYS.has(attribute.key) || skip.has(attribute.key)) continue;
        const type = schema[attribute.key];
        if (!type) {
          report(
            "L-006",
            "error",
            `${what} has no attribute ${attribute.key}.`,
            at,
          );
          continue;
        }
        const value = typedValue(type, attribute, at, what);
        if (value !== undefined) values[attribute.key] = value;
      }
      for (const [key, type] of Object.entries(schema)) {
        if (
          type.required &&
          !(key in values) &&
          !attributes.some((a) => a.key === key)
        )
          report("L-006", "error", `${what} needs the attribute ${key}.`, at);
        if (!(key in values) && type.default !== undefined)
          values[key] = type.default;
      }
      return values;
    }

    function typedValue(type, attribute, at, what) {
      const { key, value } = attribute;
      const fail = (message) => {
        report("L-006", "error", `${what} ${key}: ${message}`, at);
        return undefined;
      };
      switch (type.type) {
        case "string":
          if (type.max !== undefined && value.length > type.max)
            return fail(`${value.length} characters; at most ${type.max}.`);
          return value;
        case "enum":
          if (!type.values.includes(value))
            return fail(`"${value}" is not one of ${type.values.join(", ")}.`);
          return value;
        case "int": {
          if (!INTEGER.test(value))
            return fail(`"${value}" is not a whole number.`);
          const number = Number(value);
          if (
            (type.min !== undefined && number < type.min) ||
            (type.max !== undefined && number > type.max)
          )
            return fail(`${number} is outside ${type.min}–${type.max}.`);
          return number;
        }
        case "boolean":
          if (value !== "true" && value !== "false")
            return fail("must be true or false.");
          return value === "true";
        case "icon": {
          const icon = ICON.exec(value);
          const names = icon ? c.icons.get(icon[1]) : undefined;
          // Template semantic validation has the declared sets but no catalog inventory.
          // Story saves and runtime compilation keep the default exact-name check.
          if (
            !icon ||
            !names ||
            (options.iconNamesAvailable !== false && !names.has(icon[2]))
          ) {
            report(
              "L-105",
              "error",
              `Icon ${value} is not in the template's icon sets.`,
              at,
            );
            return undefined;
          }
          return value;
        }
        case "image":
          if (!/^(?:asset:|ws\/)\S+$/.test(value))
            return fail("must be an image asset.");
          return value;
        case "image-list": {
          const list = value
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean);
          if (list.some((v) => !/^(?:asset:|ws\/)\S+$/.test(v)))
            return fail("must list image assets.");
          if (type.max !== undefined && list.length > type.max)
            return fail(`${list.length} images; at most ${type.max}.`);
          return list;
        }
        default:
          return value;
      }
    }

    function compilePrimitive(def, node, ctx, at, base, colourKeys) {
      const what = `${node.form === "leaf" ? "::" : ":::"}${node.name}`;
      if (def.form !== node.form)
        report(
          "L-006",
          "error",
          `${node.name} is written ${def.form === "leaf" ? "::" : ":::"}${node.name}.`,
          at,
        );
      if (!def.parents.includes(ctx.parent))
        report(
          "L-006",
          "error",
          `${what} cannot sit in ${ctx.parent === "@region" ? "a region" : ctx.parent}.`,
          at,
        );
      const attributes = typedAttributes(
        def.attributes ?? {},
        node.attributes,
        at,
        what,
        new Set([...idKeysOf(node), ...colourKeys]),
      );
      if (
        typeof attributes.tone === "string" &&
        c.accentTones.has(attributes.tone)
      )
        state.tones.add(attributes.tone);
      if (def.perSlide !== undefined) state.stats++;
      const paint = paintOf(ctx.paint, { ...base, tone: attributes.tone });
      checkOwnWords(def.attributes, attributes, paint, at);
      const inner = compileNodes(node.children, {
        ...ctx,
        paint,
        parent: node.name,
      });
      checkChildren(def, inner, at, what);
      return {
        node: {
          type: "primitive",
          ...base,
          attributes,
          ...(node.form === "container" ? { children: inner.nodes } : {}),
        },
      };
    }

    function checkChildren(def, inner, at, what) {
      if (def.children) {
        const count = inner.directives.filter((d) =>
          def.children.of.includes(d.node.name),
        ).length;
        if (def.children.max !== undefined && count > def.children.max)
          report(
            "L-004",
            "error",
            `${what} has ${count} items; at most ${def.children.max}.`,
            at,
          );
        if (def.children.min !== undefined && count < def.children.min)
          report(
            "L-004",
            "error",
            `${what} has ${count} items; at least ${def.children.min}.`,
            at,
          );
        if (def.crowd !== undefined && count > def.crowd)
          report(
            "L-008",
            "warn",
            `${what} has ${count} items; more than ${def.crowd} crowd a row.`,
            at,
          );
      }
      // A primitive's body characters are not a static budget: §8 gives L-004 to regions, and
      // the body's fit is measured (L-201, fixture L-201-overflow); its bullets are counted.
      if (def.body) {
        if (
          def.body.bullets !== undefined &&
          inner.listItems > def.body.bullets
        )
          report(
            "L-004",
            "error",
            `${what} has ${inner.listItems} bullets; at most ${def.body.bullets}.`,
            at,
          );
      }
    }

    function compileBox(node, ctx, at, base, colourKeys) {
      prefixed(node.id, "box", at);
      if (ctx.parent !== "@region")
        report("L-005", "error", "A :::box sits directly in a region.", at);
      else if (ctx.def && !ctx.def.positionable)
        report(
          "L-005",
          "error",
          `Region ${ctx.region} is not positionable; a :::box cannot sit in it.`,
          at,
        );
      const geometry = {};
      const values = Object.fromEntries(
        node.attributes.map((a) => [a.key, a.value]),
      );
      for (const key of ["x", "y", "w", "h"]) {
        const value = values[key];
        if (value === undefined) {
          report("L-005", "error", `A :::box needs ${key}.`, at);
          continue;
        }
        if (!PERCENT.test(value) || Number(value) > 100) {
          report(
            "L-005",
            "error",
            `${key.toUpperCase()} of ${node.id ? `box ${node.id}` : "a box"} needs a number from 0 to 100.`,
            at,
          );
          continue;
        }
        geometry[key] = Number(value);
      }
      if (
        geometry.x !== undefined &&
        geometry.w !== undefined &&
        geometry.x + geometry.w > 100
      )
        report(
          "L-005",
          "error",
          `The box runs ${geometry.x + geometry.w - 100} % past the region's right edge.`,
          at,
        );
      if (
        geometry.y !== undefined &&
        geometry.h !== undefined &&
        geometry.y + geometry.h > 100
      )
        report(
          "L-005",
          "error",
          `The box runs ${geometry.y + geometry.h - 100} % past the region's bottom edge.`,
          at,
        );
      if (values.z !== undefined) {
        if (!INTEGER.test(values.z))
          report(
            "L-006",
            "error",
            `Box z=${values.z} is not a whole number.`,
            at,
          );
        else geometry.z = Number(values.z);
      }
      let primitive = null;
      const own = new Set([
        "x",
        "y",
        "w",
        "h",
        "z",
        "primitive",
        ...colourKeys,
      ]);
      const paint = paintOf(ctx.paint, base);
      if (values.primitive !== undefined && c) {
        const def = boxLeaf(node);
        if (!def)
          report(
            "L-006",
            "error",
            `primitive=${values.primitive} is not a leaf primitive.`,
            at,
          );
        else {
          const attributes = typedAttributes(
            def.attributes ?? {},
            node.attributes,
            at,
            `primitive=${def.id}`,
            new Set([...own, ...idKeysOf(node)]),
          );
          if (
            typeof attributes.tone === "string" &&
            c.accentTones.has(attributes.tone)
          )
            state.tones.add(attributes.tone);
          if (def.perSlide !== undefined) state.stats++;
          primitive = { name: def.id, attributes };
          checkOwnWords(
            def.attributes,
            attributes,
            paintOf(paint, {
              tone: attributes.tone,
              colours: base.colours,
              onBox: true,
            }),
            at,
          );
        }
      } else if (c)
        for (const attribute of node.attributes)
          if (!own.has(attribute.key) && !elementKey(node, attribute.key))
            report(
              "L-006",
              "error",
              `:::box has no attribute ${attribute.key}.`,
              at,
            );
      const inner = compileNodes(node.children, {
        ...ctx,
        paint,
        parent: "box",
      });
      return {
        node: {
          type: "box",
          ...base,
          ...geometry,
          ...(primitive ? { primitive } : {}),
          children: inner.nodes,
        },
      };
    }

    function compileEmbed(node, ctx, at, base) {
      prefixed(node.id, "embed", at);
      const enums = EMBED_ATTRIBUTES[node.name];
      const attributes = {};
      for (const attribute of node.attributes) {
        if (elementKey(node, attribute.key)) continue;
        if (
          !EMBED_FREE.has(attribute.key) &&
          !(
            node.name === "chart-asset" &&
            (attribute.key === "description" || attribute.key === "heading")
          ) &&
          !(node.name === "diagram" && FIGURE_DISPLAY_KEYS.has(attribute.key))
        ) {
          report(
            "L-006",
            "error",
            `::${node.name} has no attribute ${attribute.key}.`,
            at,
          );
          continue;
        }
        const allowed = enums[attribute.key];
        if (allowed && !allowed.includes(attribute.value)) {
          report(
            "L-006",
            "error",
            `::${node.name} ${attribute.key}: "${attribute.value}" is not one of ${allowed.join(", ")}.`,
            at,
          );
          continue;
        }
        attributes[attribute.key] = attribute.value;
      }
      if (
        node.name === "slide" &&
        attributes.n !== undefined &&
        !/^[1-9]\d{0,3}$/.test(attributes.n)
      )
        report(
          "L-006",
          "error",
          `::slide n=${attributes.n} is not a slide number.`,
          at,
        );
      if (
        node.name === "story" &&
        attributes.step !== undefined &&
        !/^(?:all|[1-9]\d{0,3})$/.test(attributes.step)
      )
        report(
          "L-006",
          "error",
          `::story step=${attributes.step} is not a step.`,
          at,
        );
      if (!EMBED_CONTAINERS.includes(node.name) && !attributes.ref)
        report("L-006", "error", `::${node.name} needs a ref.`, at);
      if (attributes.ref) {
        const reference = {
          ref: attributes.ref,
          directive: node.name,
          slide: where.slide,
          element: node.id,
          region: ctx.region,
          line: node.line,
          column: node.column,
          attributes,
        };
        references.push(reference);
        if (node.name === "slide") state.slideEmbeds.push(reference);
        if (node.name === "story" && attributes.mode === "stepping")
          (state.storyReferences ??= []).push(reference);
        if (node.name === "story" && attributes.mode === "expand")
          (state.expandReferences ??= []).push(reference);
      }
      const inner = compileNodes(node.children, { ...ctx, parent: node.name });
      // DG-464: a diagram fitted to its region drops its own ground, so it is drawn in the
      // scheme of the slide's surface: dark when white text reads better on that background.
      const back =
        node.name === "diagram" && attributes.fit === "region" && surfaceRoles
          ? luminance(contract.tokens?.[surfaceRoles.background])
          : null;
      return {
        node: {
          type: "embed",
          ...base,
          attributes,
          ...(back === null ? {} : { ground: groundOf(back) }),
          ...(node.form === "container" ? { children: inner.nodes } : {}),
        },
      };
    }

    // Slide-level budgets and brand rules.
    if (c) {
      if (state.tones.size > 2)
        report(
          "L-106",
          "warn",
          `The slide uses ${state.tones.size} accent tones (${[...state.tones].join(", ")}); at most two.`,
          where,
        );
      if (state.scales.size > 3)
        report(
          "L-106",
          "warn",
          `The slide uses ${state.scales.size} type-scale steps; at most three.`,
          where,
        );
      const perSlide = [...c.primitives.values()].find(
        (p) => p.perSlide !== undefined,
      )?.perSlide;
      if (perSlide !== undefined && state.stats > perSlide)
        report(
          "L-008",
          "warn",
          `The slide has ${state.stats} stats; at most ${perSlide}.`,
          where,
        );
    }
    const title =
      slide.title && (!layout || defs.has("title"))
        ? slide.title.text.trim()
        : null;
    const notes = slide.notes
      ? {
          text: slide.notes.text,
          clicks: (slide.notes.text.match(/\[click(?::\d+)?\]/g) ?? []).length,
        }
      : null;
    const flags = Object.fromEntries(
      HEADER_BOOLEANS.filter((key) => header[key] === "true").map((key) => [
        key,
        true,
      ]),
    );
    const node = {
      type: "slide",
      id,
      layout: layoutId,
      surface,
      ...((header.transition ?? defaults.transition)
        ? { transition: header.transition ?? String(defaults.transition) }
        : {}),
      ...(header.artwork ? { artwork: header.artwork } : {}),
      ...(header.footnote !== undefined ? { footnote: header.footnote } : {}),
      ...flags,
      regions,
      ...(notes ? { notes } : {}),
    };
    return {
      node,
      state,
      entry: {
        id,
        index: slide.index,
        line: slide.line,
        layout: layoutId,
        title: title ? plainText(title) : null,
        hidden: header.hidden === "true",
        beats: 1,
      },
      where,
    };
  }

  // Beats, a story embed's step= (L-009) and references (L-3xx) need every slide compiled first.
  stepsAndReferences();

  // The story stage (L-4xx, DG-287): the `story:` envelope read against the slide index, so a
  // slide scene's beats are its compiled beats. Its diagnostics take the compiler's shape.
  const slideIds = new Set(slides.map((slide) => slide.id).filter(Boolean));
  const story = compileStory(text, slides, {
    resolveSection:
      typeof resolver?.resolveSection === "function"
        ? (link) => resolver.resolveSection(link)
        : undefined,
    transitions: c ? [...c.transitions] : undefined,
  });
  for (const found of story.diagnostics)
    diagnostics.push(fromStoryDiagnostic(found, slideIds));
  // L-010 (RS-32 element identity contract §7): an auto-animate slide whose every incoming
  // scene (its predecessor on a route, or a connection's source) pairs no element with it by
  // the four pairing rules only plays its ordinary transition. A slide nothing leads into is
  // not checked.
  if (story.story) {
    const nodeOf = new Map(
      treeSlides.filter((node) => node.id).map((node) => [node.id, node]),
    );
    const incoming = new Map();
    const lead = (from, to) => {
      if (!from || !to || from === to) return;
      if (!incoming.has(to)) incoming.set(to, new Set());
      incoming.get(to).add(from);
    };
    for (const stops of Object.values(effectiveStops(story.story)))
      stops.forEach((stop, index) => index && lead(stops[index - 1], stop));
    for (const connection of story.story.connections ?? [])
      lead(connection.from, connection.to);
    const described = new Map();
    const descriptorsOf = (id) => {
      if (!described.has(id))
        described.set(id, sceneDescriptors(nodeOf.get(id)));
      return described.get(id);
    };
    slides.forEach((entry, index) => {
      if (treeSlides[index]["auto-animate"] !== true || !entry.id) return;
      const from = [...(incoming.get(entry.id) ?? [])];
      if (!from.length) return;
      const to = descriptorsOf(entry.id);
      const paired = from.some(
        (id) =>
          nodeOf.has(id) && pairDescriptors(descriptorsOf(id), to).pairs.length,
      );
      if (!paired)
        diagnostics.push({
          code: "L-010",
          severity: "warn",
          stage: stageOf("L-010"),
          slide: entry.id,
          region: null,
          element: null,
          range: entry.line ? { line: entry.line, column: 1 } : null,
          message: `auto-animate pairs no element with a scene that leads into it (${from.join(", ")}); it plays the ordinary transition.`,
          repair:
            "Give an element the id it has on the scene before, keep the title or the same text, or turn auto-animate off.",
        });
    });
  }
  // A link to a scene (linkElement, or `[words](#scene)`) is a go-to: like a connection's end
  // it names a scene of this story (L-402).
  const sceneIds = new Set([
    ...slideIds,
    ...(story.story?.scenes ?? []).map((scene) => scene.id).filter(Boolean),
  ]);
  for (const link of links)
    if (link.target.scene !== undefined && !sceneIds.has(link.target.scene))
      diagnostics.push({
        code: "L-402",
        severity: "error",
        stage: stageOf("L-402"),
        slide: link.slide ?? null,
        region: link.region ?? null,
        element: link.element ?? null,
        range: link.line ? { line: link.line, column: link.column ?? 1 } : null,
        message: `Link to #${link.target.scene}: the story has no scene ${link.target.scene}.`,
        repair: "Link to an existing scene by its id, or remove the link.",
      });
  // DG-294: the section instance tree (inputs, nesting, cycles, completion against a sequence)
  // needs the linked sources' text, so it runs only when the resolver can load them. A required
  // input left empty (L-502) marks the instance incomplete: like L-301 it only warns on a save,
  // so the draft is kept, and blocks an approval (DG-294 criterion 4).
  // `sectionDiagnostics` lists these same objects apart: their messages are the server's own
  // (built from the saver's text and the sources they may read), so the save keeps them where
  // every other compiler message is replaced (source-selection.mjs).
  const sectionDiagnostics = [];
  if (typeof resolver?.loadStory === "function")
    for (const found of compileStorySections(text, {
      self: resolver.self ?? null,
      loadStory: (ref) => resolver.loadStory(ref),
    }).diagnostics) {
      const diagnostic = fromStoryDiagnostic(
        purpose === "save" && found.code === "L-502"
          ? { ...found, severity: "warn" }
          : found,
        slideIds,
      );
      diagnostics.push(diagnostic);
      sectionDiagnostics.push(diagnostic);
    }

  function stepsAndReferences() {
    const lookup =
      resolver && typeof resolver.resolve === "function" ? resolver : null;
    const infoOf = new Map();
    const resolve = (ref) => {
      if (!infoOf.has(ref)) infoOf.set(ref, lookup.resolve(ref) ?? null);
      return infoOf.get(ref);
    };
    const circular = circularEmbeds({
      slides: parsed.slides.map(({ attributes }, index) => ({
        id: attributes.id,
        embeds: slideStates[index].slideEmbeds,
      })),
      self: lookup?.self ?? null,
      resolve,
      slideOf,
    });
    if (lookup)
      for (const reference of references) {
        const at = {
          slide: reference.slide,
          region: reference.region,
          element: reference.element,
          line: reference.line,
          column: reference.column,
        };
        const info = resolve(reference.ref);
        if (!info) {
          report(
            "L-301",
            unresolved,
            `${reference.ref} does not exist or cannot be read.`,
            at,
          );
          continue;
        }
        if (info.status === "draft")
          report(
            "L-301",
            unresolved,
            `${reference.ref} has no publication, only a draft.`,
            at,
          );
        else if (info.status === "withdrawn")
          report(
            "L-303",
            "warn",
            `The publication of ${reference.ref} was withdrawn.`,
            at,
          );
        if (reference.directive === "slide") {
          const target = slideOf(info, reference.attributes.n);
          if (info.kind !== "story" || !target)
            report(
              "L-301",
              unresolved,
              `${reference.ref} has no slide ${reference.attributes.n ?? 1}.`,
              at,
            );
          else if (circular(reference)) {
            report(
              "L-302",
              "error",
              `Embedding slide ${reference.attributes.n ?? 1} of ${reference.ref} is circular: it embeds this slide.`,
              at,
            );
          }
        }
      }

    function slideOf(info, n) {
      const index = Number(n ?? 1) - 1;
      return info?.slides?.[index] ?? null;
    }

    parsed.slides.forEach((slide, index) => {
      const entry = slides[index];
      const state = slideStates[index];
      const known = new Map(); // a stepping story embed -> its story's steps, when resolved
      if (lookup)
        for (const reference of state.storyReferences ?? []) {
          const info = resolve(reference.ref);
          const story = reference.attributes.story
            ? info?.stories?.find((s) => s.name === reference.attributes.story)
            : info?.stories?.[0];
          if (Number.isInteger(story?.steps) && story.steps > 0)
            known.set(reference, story.steps);
        }
      // Beats (RS-18 contract section 7.6, the renderer's convention, DG-223a slide-steps.ts):
      // beat 0 is the slide as it opens with every build hidden and beat n is reached after n
      // Continues, so a build named n is visible from beat n and a slide has one beat more than
      // the highest beat a build, a fragment or a stepping story's step names. A gap such as
      // only="1,3" plays an empty beat 2. A stepping story embed's step=n starts its walk at
      // story step n; a story whose steps are not known (no resolver, or not resolved) adds no
      // beats, since neither the compiler nor the player can count them.
      let lastBeat = state.fragments + state.fragmentElements;
      for (const step of state.steps)
        lastBeat = Math.max(lastBeat, ...step.values);
      for (const reference of state.storyReferences ?? []) {
        const steps = known.get(reference);
        if (steps === undefined) continue;
        const first = Number(reference.attributes.step);
        const offset = Number.isInteger(first) && first >= 1 ? first - 1 : 0;
        if (first > steps)
          report(
            "L-009",
            "error",
            `::story step=${first} names story step ${first}; the story has ${steps} step${steps === 1 ? "" : "s"}.`,
            {
              slide: reference.slide,
              region: reference.region,
              element: reference.element,
              line: reference.line,
              column: reference.column,
            },
          );
        lastBeat = Math.max(lastBeat, steps - offset);
      }
      entry.beats = lastBeat + 1;
      treeSlides[index].beats = lastBeat + 1;
    });
    for (const { exit, at } of idleExits)
      report(
        "L-009",
        "warn",
        `exit=${exit} has no effect: the element never leaves (give it only= or a closed reveal=).`,
        at,
      );

    // DG-224 (P16, concept section 7): a story embed with mode=expand is expanded by the
    // compiler; the source keeps one directive. The authored slide stays as written (the
    // whole story, as a figure) and is followed by one derived slide per story step, from
    // step= (the first one shown, as for stepping) to the story's last step. A derived slide
    // is a copy of the authored one whose expanding embed draws that one step as a figure;
    // its id is `<slide id>--<step>` and its entry in `slides` names `expandedFrom` and
    // `step`. Only the slide's first expanding embed expands; one whose story's steps are not
    // known (no resolver, or not resolved) expands to nothing, as stepping adds no beats then.
    const expanded = [];
    parsed.slides.forEach((_, index) => {
      const reference = (slideStates[index].expandReferences ?? [])[0];
      if (!reference || !lookup) return;
      const info = resolve(reference.ref);
      const story = reference.attributes.story
        ? info?.stories?.find((s) => s.name === reference.attributes.story)
        : info?.stories?.[0];
      const steps = story?.steps;
      if (!Number.isInteger(steps) || steps < 1) return;
      const first = Number(reference.attributes.step);
      const from = Number.isInteger(first) && first >= 1 ? first : 1;
      const at = {
        slide: reference.slide,
        region: reference.region,
        element: reference.element,
        line: reference.line,
        column: reference.column,
      };
      if (from > steps) {
        report(
          "L-009",
          "error",
          `::story step=${from} names story step ${from}; the story has ${steps} step${steps === 1 ? "" : "s"}.`,
          at,
        );
        return;
      }
      const source = slides[index];
      const derived = [];
      for (let step = from; step <= steps; step++) {
        const id = source.id === null ? null : `${source.id}--${step}`;
        if (id !== null && (!PRESENTATION_ID.test(id) || ids.has(id))) {
          report(
            "L-010",
            "error",
            ids.has(id)
              ? `#${id} is used twice: it is the id of step ${step} expanded from #${source.id}.`
              : `#${id}, the id of step ${step} expanded from #${source.id}, is not a valid id.`,
            at,
          );
          return;
        }
        if (id !== null) ids.set(id, { line: reference.line, slide: true });
        const node = expandedSlide(treeSlides[index], reference, id, step);
        derived.push({
          node,
          entry: {
            ...source,
            id,
            beats: node.beats,
            expandedFrom: source.id,
            step,
          },
        });
      }
      expanded.push({ index, derived });
    });
    // Inserted from the last slide back, so every earlier index stays where it was.
    for (const { index, derived } of expanded.reverse()) {
      treeSlides.splice(index + 1, 0, ...derived.map((d) => d.node));
      slides.splice(index + 1, 0, ...derived.map((d) => d.entry));
    }
  }

  /**
   * A derived slide of an expanded story: the authored slide's tree with its id, and its
   * expanding embed (the one `reference` names, by element id or else the first expanding
   * story of that ref) drawn as a figure of story step `step`. A derived slide has no builds
   * of the story, so its beats are the authored slide's other builds only.
   */
  function expandedSlide(slide, reference, id, step) {
    const copy = structuredClone(slide);
    let done = false;
    const visit = (node) => {
      if (!node || typeof node !== "object" || done) return;
      if (
        node.type === "embed" &&
        node.name === "story" &&
        node.attributes?.mode === "expand" &&
        node.attributes.ref === reference.ref &&
        (reference.element === null ||
          reference.element === undefined ||
          node.id === reference.element)
      ) {
        node.attributes = {
          ...node.attributes,
          mode: "figure",
          step: String(step),
        };
        done = true;
        return;
      }
      if (node.primitive) visit(node.primitive);
      for (const child of Array.isArray(node.children) ? node.children : [])
        visit(child);
    };
    for (const region of copy.regions ?? [])
      for (const node of region.nodes ?? []) visit(node);
    copy.id = id;
    copy.expandedFrom = slide.id;
    copy.step = step;
    if (c && customColours) allowSlideColours(copy);
    return copy;
  }

  const listed = options?.everyFinding
    ? diagnostics
    : limitFindings(diagnostics, new Set(sectionDiagnostics));
  const listedSet = new Set(listed);
  return {
    tree: {
      type: "presentation",
      template: template
        ? {
            name: template,
            ...(pinned !== undefined ? { version: String(pinned) } : {}),
          }
        : null,
      meta: {
        ...(meta.kind !== undefined ? { kind: String(meta.kind) } : {}),
        ...(meta.title !== undefined ? { title: String(meta.title) } : {}),
        ...(meta.customer !== undefined
          ? { customer: String(meta.customer) }
          : {}),
        ...(meta.surface !== undefined
          ? { surface: String(meta.surface) }
          : {}),
        ...(stamp !== null ? { stamp } : {}),
      },
      slides: treeSlides,
    },
    slides,
    story: story.story,
    links: links.map(({ slide, element, line, target, words }) => ({
      slide,
      element: element ?? null,
      line,
      target,
      ...(words ? { words: true } : {}),
    })),
    diagnostics: listed,
    sectionDiagnostics: sectionDiagnostics.filter((d) => listedSet.has(d)),
    references: references.map(({ ref, directive, slide, line }) => ({
      ref,
      directive,
      slide,
      line,
    })),
  };
}

/**
 * A story-stage diagnostic (story-diagnostics.mjs) in the compiler's shape: its `line` becomes
 * `range`, a scene that is a slide becomes `slide`, and any other element it names (a scene
 * that is not a slide, a section, a connection or a route) becomes `element`.
 */
function fromStoryDiagnostic(found, slideIds) {
  const scene = found.sceneId ?? null;
  const slide = scene !== null && slideIds.has(scene) ? scene : null;
  const element =
    (slide === null ? scene : null) ??
    found.sectionId ??
    found.connectionId ??
    found.routeId ??
    null;
  return {
    code: found.code,
    severity: found.severity,
    stage: found.stage,
    slide,
    region: null,
    element,
    range: found.line ? { line: found.line, column: 1 } : null,
    message: found.message,
    ...(found.repair ? { repair: found.repair } : {}),
  };
}

const firstLine = (nodes) =>
  nodes.map((n) => n.line ?? n.lines?.[0]?.line).find((line) => line) ?? null;

/**
 * Which slide embeds are circular (L-302): `circular(reference)`. An embed is circular when the
 * slide it names leads back to the slide it is on, and so exactly when the two are in one circle:
 * one reading of the graph (Tarjan's strongly connected components, with its own stack) answers
 * for all of them.
 *
 * A slide is known by its place in its presentation, never by its id: slides without an id, or
 * of one id, stay apart, and an id of any length is not read. `slides` are the own slides, each
 * `{ id, embeds }` with its slide embeds as authored. Only a resolver whose embeds carry no `n`
 * has its slides looked up by id.
 */
function circularEmbeds({ slides, self, resolve, slideOf }) {
  const ownNodes = new Map();
  const slideNodes = new Map();
  const firstOfId = new Map();

  const nodeIn = (map, value) => {
    let node = map.get(value);
    if (!node) {
      node = { value, own: map === ownNodes, ways: null, order: 0, low: 0 };
      map.set(value, node);
    }
    return node;
  };
  const slideOfId = (list, id) => {
    if (!firstOfId.has(list)) {
      const first = new Map();
      for (const slide of list)
        if (!first.has(slide.id)) first.set(slide.id, slide);
      firstOfId.set(list, first);
    }
    return firstOfId.get(list).get(id);
  };
  /** The node of the slide an embed names, null when there is none. */
  const named = ({ ref, n, slide: id }) => {
    const info = ref === self ? null : resolve(ref);
    const own = ref === self || (info !== null && info === resolve(self));
    const from = own ? { slides } : info;
    const slide =
      n === undefined && id !== undefined && from?.slides
        ? slideOfId(from.slides, id)
        : slideOf(from, n);
    return slide ? nodeIn(own ? ownNodes : slideNodes, slide) : null;
  };
  const waysFrom = ({ own, value }) =>
    (value.embeds ?? [])
      .map((embed) =>
        named(own ? { ref: embed.ref, n: embed.attributes.n } : embed),
      )
      .filter(Boolean);

  /** Gives every node reached from `root` its `circle`, the nodes that lead to each other. */
  let count = 0;
  const open = [];
  const findCircles = (root) => {
    const trail = root.order ? [] : [root];
    while (trail.length) {
      const node = trail[trail.length - 1];
      if (!node.order) {
        node.order = node.low = ++count;
        node.ways = waysFrom(node);
        node.at = 0;
        open.push(node);
      }
      if (node.at < node.ways.length) {
        const next = node.ways[node.at++];
        if (!next.order) trail.push(next);
        else if (!next.circle) node.low = Math.min(node.low, next.order);
        continue;
      }
      trail.pop();
      const before = trail[trail.length - 1];
      if (before) before.low = Math.min(before.low, node.low);
      if (node.low !== node.order) continue;
      let member;
      do {
        member = open.pop();
        member.circle = node;
      } while (member !== node);
    }
  };

  let found = null;
  /** Reads the graph once: from every own slide with a slide embed. */
  const read = () => {
    found = new Set();
    for (const slide of slides) {
      if (!slide.embeds.length) continue;
      const from = nodeIn(ownNodes, slide);
      findCircles(from);
      for (const embed of slide.embeds)
        if (
          named({ ref: embed.ref, n: embed.attributes.n })?.circle ===
          from.circle
        )
          found.add(embed);
    }
  };

  return (reference) => {
    // Without a reference to itself nothing can lead back to this presentation.
    if (self === null) return false;
    if (!found) read();
    return found.has(reference);
  };
}

const inTextOrder = (a, b) =>
  (a.range?.line ?? 0) - (b.range?.line ?? 0) ||
  (a.range?.column ?? 0) - (b.range?.column ?? 0);

/** What of a finding a reader of the list decides or lists by, past its code and severity. */
const subjectOf = ({ code, severity, slide, region, element, range }) => {
  // An unfinished scene: a warning of L-003 on a save, per area, and L-502 of a section.
  if (code === "L-502") return slide;
  if (code === "L-003" && severity === "warn")
    return `${slide ?? range?.line} ${region}`;
  // content-compatibility.mjs leaves out a section that links to itself, by its element.
  return code === "L-312" ? element : null;
};

/**
 * DG-SLOW: at most `MAX_FINDINGS` findings in text order, then one that says there are more.
 * The limit is on what is listed, never on what is decided: a refusal of a save, an approval or a
 * publication asks whether a finding of a code and severity exists, so the first of each is
 * listed wherever it stands, then the first of each unfinished area; the rest of the places go
 * to the earliest findings.
 */
function limitFindings(found, fromSections) {
  if (found.length <= MAX_FINDINGS) return found;
  const ordered = [...found].sort(inTextOrder);
  const kept = new Set();
  const seen = new Set();
  const keepFirst = (finding, key) => {
    if (kept.size >= MAX_FINDINGS || seen.has(key)) return;
    seen.add(key);
    kept.add(finding);
  };
  const kindOf = (d) => `${d.code} ${d.severity} ${fromSections.has(d)}`;
  for (const finding of ordered) keepFirst(finding, kindOf(finding));
  for (const finding of ordered) {
    const subject = subjectOf(finding);
    if (subject) keepFirst(finding, `${kindOf(finding)} ${subject}`);
  }
  for (const finding of ordered) {
    if (kept.size >= MAX_FINDINGS) break;
    kept.add(finding);
  }
  return [
    ...ordered.filter((finding) => kept.has(finding)),
    {
      // The API's `Diagnostic.code` is a closed list and a finding may have none, so this one
      // has none: "" here, left out where the save stores it (content-compatibility.mjs).
      code: "",
      severity: "warn",
      stage: "structure",
      slide: null,
      region: null,
      element: null,
      range: null,
      message: moreFindings(found.length - kept.size),
    },
  ];
}

/**
 * The design name of `compilePresentation` (DG-221: `compile(text, contract, resolver?)`;
 * DG-224 adds `options.purpose`).
 */
export const compile = compilePresentation;

// ---------------------------------------------------------------------------------------------
// DG-294: the section instance tree

const ASSET_INPUT = /^ws\/\S+$/;
const joinPath = (path, id) => (path ? `${path}/${id}` : id);

/**
 * The section instance tree of a story (DG-294; RS-26 study 2): every shared section, nested
 * ones included, named by its instance path (`in-plat/in-pgov`), its member scenes by the path
 * plus the source scene id (`in-plat/in-pgov/s-why`), and its exit map written in its host's
 * coordinates. DG-613: a link's id may also name a scene of the source (a one-scene instance) or
 * a route (its effective stops, owned sections expanded into their members and details); such an
 * instance declares no inputs and the single exit `done`, and a restricted source's `sections`
 * also lists each route's linked members. `loadStory(ref)` returns the source text of the story
 * a link names (`ref` the
 * part of the link before `#`) or null when it cannot be read; such an instance is skipped here
 * (its placeholder and L-311 are the resolver's). `self` is the story's own ref, so a story
 * that links its own section is a cycle, as in the resolver.
 *
 * Returns `{ instances, scenes, diagnostics }`: `instances` in visiting order, each
 * `{ path, id, link, parent, depth, title, scenes, details, exits, inputs }` (`scenes` and
 * `details` the member paths, `exits` name -> path in the host's coordinates); `scenes` every
 * member scene path that is not itself an instance; `diagnostics` (story-diagnostics.mjs
 * `SECTION_CODES`):
 * - L-501 an owned section of this story whose members are not one connected set;
 * - L-502 a required input empty ("instance incomplete"), L-503 an undeclared or ill-typed one;
 * - L-504 (warn) an instance that is a stop of a route or enclosing section whose completion
 *   exit leads elsewhere: Continue follows the sequence, the exit applies only off it (owner
 *   decision 2026-11-06), so this is a warning, not a refusal;
 * - L-314 an instance nested deeper than SECTION_DEPTH_BUDGET levels, L-312 a link cycle with
 *   its path.
 * A diagnostic about a nested instance carries the line and id of the top-level instance it is
 * reached through, and names the full path in its message. Pure, synchronous, no I/O.
 *
 * `loadStory(ref)` may also answer `{ restricted: true, sections }` for a story the reader may
 * not read (DG-294 UI state "reference cycle"): `sections[id]` lists the linked members
 * `{ id, link }` of its owned section `id`, nothing else of it. Such a source is followed only to
 * find a cycle through it: everything below it is hidden, so no instance, scene, input or
 * route diagnostic comes from it, and a cycle found there is the fixed L-312 sentence "… forms a
 * cycle through a part you cannot read", naming only the instance path the reader may read
 * (the restricted instance's own, written in a source they read). Nesting beyond the budget
 * below a restricted source is not reported (its reader's session shows the placeholder there).
 */
export function compileStorySections(text, { self = null, loadStory } = {}) {
  const diagnostics = [];
  const instances = [];
  const scenes = [];
  const report = (code, message, at) =>
    diagnostics.push(sectionDiagnostic(code, message, at));
  const root = compileStory(text, parsePresentation(text).slides).story;
  if (!root) return { instances, scenes, diagnostics };
  const sources = new Map();
  const sourceOf = (ref) => {
    if (!sources.has(ref)) {
      const source = typeof loadStory === "function" ? loadStory(ref) : null;
      sources.set(
        ref,
        typeof source === "string"
          ? compileStory(source, parsePresentation(source).slides).story
          : source?.restricted === true
            ? { restricted: true, sections: source.sections ?? {} }
            : null,
      );
    }
    return sources.get(ref);
  };
  const linkedOf = (story, id) =>
    story.sections.find((s) => s.kind === "linked" && s.id === id) ?? null;

  // L-501: the members of an owned section are one connected set (the continuation joins its
  // scenes in order; connections and a linked member's exits join the rest).
  for (const section of root.sections) {
    if (section.kind !== "owned" || !section.id) continue;
    const members = [...new Set([...section.scenes, ...section.details])];
    if (members.length < 2) continue;
    const parent = new Map(members.map((id) => [id, id]));
    const find = (id) => {
      while (parent.get(id) !== id) id = parent.get(id);
      return id;
    };
    const union = (a, b) => {
      if (parent.has(a) && parent.has(b)) parent.set(find(a), find(b));
    };
    section.scenes.forEach((id, index) => {
      if (index) union(section.scenes[index - 1], id);
    });
    for (const c of root.connections) if (c.from && c.to) union(c.from, c.to);
    for (const id of members)
      for (const exit of linkedOf(root, id)?.exits ?? []) union(id, exit.to);
    const main = find(members[0]);
    const islands = new Map();
    for (const id of members) {
      const group = find(id);
      if (group === main) continue;
      if (!islands.has(group)) islands.set(group, []);
      islands.get(group).push(id);
    }
    if (islands.size) {
      const named = [...islands.values()].map((ids) => ids.join(", "));
      report(
        "L-501",
        `Section ${section.id} is not one connected set: ${named.join("; ")} ${
          [...islands.values()].flat().length === 1 ? "is" : "are"
        } linked to none of the rest.`,
        { line: section.line, sectionId: section.id },
      );
    }
  }

  // L-504: an instance on a sequence whose completion exit leads somewhere other than the next stop.
  const checkSequence = (story, list, prefix, where, at) =>
    list.forEach((id, index) => {
      const def = linkedOf(story, id);
      const done = def?.exits.find((e) => e.name === STORY_COMPLETION_EXIT);
      if (!done) return;
      const next = list[index + 1] ?? null;
      if (done.to === next) return;
      const path = joinPath(prefix, id);
      report(
        "L-504",
        `Section instance ${path} is a stop of ${where}, which continues to ${
          next === null ? "its end" : joinPath(prefix, next)
        }, but its ${STORY_COMPLETION_EXIT} exit leads to ${joinPath(prefix, done.to)}. Continue follows ${where}; the exit applies only when the instance is reached off it.`,
        at ?? { line: def.line, sectionId: def.id },
      );
    });

  const checkInputs = (def, section, link, path, at) => {
    const given = def.inputs ?? {};
    const schema = section.inputSchema ?? [];
    for (const input of schema) {
      const value = given[input.name];
      const field = input.label
        ? `${input.name} (“${input.label}”)`
        : input.name;
      if (
        value === undefined ||
        value === null ||
        (typeof value === "string" && !value.trim())
      ) {
        if (input.required)
          report(
            "L-502",
            `Section instance ${path} is incomplete: input ${field} is required and empty.`,
            at,
          );
        continue;
      }
      if (input.type === "text" && typeof value !== "string")
        report(
          "L-503",
          `Section instance ${path}: input ${field} must be text.`,
          at,
        );
      if (
        input.type === "asset" &&
        !(typeof value === "string" && ASSET_INPUT.test(value))
      )
        report(
          "L-503",
          `Section instance ${path}: input ${field} must be an asset reference (ws/…).`,
          at,
        );
    }
    for (const name of Object.keys(given))
      if (!schema.some((input) => input.name === name))
        report(
          "L-503",
          `Section instance ${path} sets input ${name}, which ${link} does not declare.`,
          at,
        );
  };

  // An instance path is built once: a nested instance a source lists as both member and
  // detail gives one instance and one set of diagnostics (the resolver keys sections by path).
  const visited = new Set();
  // `hidden` (null, or the path of the restricted instance the walk is below): see above.
  const hiddenCycles = new Set();
  const instantiate = (def, parentPath, chain, at, hidden = null) => {
    if (!def.id || typeof def.link !== "string") return;
    const path = joinPath(parentPath, def.id);
    if (visited.has(path)) return;
    visited.add(path);
    const [ref, sectionId] = def.link.split("#");
    if (chain.includes(ref)) {
      if (hidden === null)
        report(
          "L-312",
          `Section instance ${path} links ${ref}, which is already on its link path: ${[...chain, ref].join(" → ")}.`,
          at,
        );
      else if (!hiddenCycles.has(hidden)) {
        hiddenCycles.add(hidden);
        report(
          "L-312",
          `Section instance ${hidden} forms a cycle through a part you cannot read.`,
          at,
        );
      }
      return;
    }
    const depth = path.split("/").length;
    if (depth > SECTION_DEPTH_BUDGET) {
      if (hidden === null)
        report(
          "L-314",
          `Section instance ${path} is nested ${depth} levels deep; shared sections nest at most ${SECTION_DEPTH_BUDGET} levels.`,
          at,
        );
      return;
    }
    const source = sourceOf(ref);
    if (source?.restricted === true || (source && hidden !== null)) {
      // Followed for a cycle only; nothing of it is reported or instantiated.
      const below = hidden ?? path;
      const nested = source.restricted
        ? (source.sections[sectionId] ?? [])
        : (() => {
            const target = storyLinkTarget(source, sectionId);
            return target
              ? [...target.scenes, ...target.details]
                  .map((id) => linkedOf(source, id))
                  .filter(Boolean)
              : [];
          })();
      for (const inner of nested)
        if (inner && typeof inner.id === "string")
          instantiate(inner, path, [...chain, ref], at, below);
      return;
    }
    // DG-613: an owned section, or any scene or route of the source (no inputs, exit `done`).
    const target = source ? storyLinkTarget(source, sectionId) : null;
    if (!target) return;
    checkInputs(
      def,
      target.kind === "section" ? target.section : { inputSchema: [] },
      def.link,
      path,
      at,
    );
    const instance = {
      path,
      id: def.id,
      link: def.link,
      parent: parentPath || null,
      depth,
      title: def.title ?? target.title ?? undefined,
      scenes: [],
      details: [],
      exits: Object.fromEntries(
        def.exits.map((exit) => [exit.name, joinPath(parentPath, exit.to)]),
      ),
      inputs: def.inputs ?? {},
    };
    instances.push(instance);
    const inner = [...chain, ref];
    for (const [list, out] of [
      [target.scenes, instance.scenes],
      [target.details, instance.details],
    ])
      for (const id of list) {
        out.push(joinPath(path, id));
        const nested = linkedOf(source, id);
        if (nested) instantiate(nested, path, inner, at);
        else scenes.push(joinPath(path, id));
      }
    checkSequence(source, target.scenes, path, `${target.kind} ${path}`, at);
  };

  for (const route of root.routes)
    checkSequence(root, route.stops, "", `route ${route.id ?? route.title}`);
  for (const section of root.sections)
    if (section.kind === "owned")
      checkSequence(root, section.scenes, "", `section ${section.id}`);
  const chain = self === null ? [] : [String(self)];
  for (const def of root.sections)
    if (def.kind === "linked")
      instantiate(def, "", chain, { line: def.line, sectionId: def.id });
  return { instances, scenes, diagnostics };
}
