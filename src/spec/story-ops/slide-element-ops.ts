/**
 * Slide element operations (RS-32 stories rework; operations contract §2): `duplicateBlock`
 * (DG-365), `setBuild` and `setBuildOrder` (DG-368), `setTransition` (DG-367), `linkElement`
 * (DG-370) and `setDuration` (DG-371). Same contract as the other tables: text in, text out, a splice scoped to the lines it
 * names, a typed refusal and no partial change otherwise, and a preview sentence. The dispatch
 * module joins `SLIDE_ELEMENT_OPERATIONS` with the other tables; nothing here imports it.
 *
 * Where an existing operation writes the same bytes, this module calls it: a slide's transition
 * is `setSlideHeader`, the story default is `setFrontmatter`, a copied box is placed with the
 * editor's `setBoxGeometry`. The attribute splice follows `setBoxAttribute` (the editor's own,
 * private to its module) byte for byte, so a box's build keys are the bytes `setBox` writes.
 *
 * Elements. A slide element is a directive with an `{#id}`: a box, a primitive (`:::card`, any
 * directive that is not a box or an embed) or an embed. A build or a link is written at the end
 * of the element's braces.
 *
 * New ids. `duplicateBlock` takes the caller's `id` (the copy) and `ids` (a map from an id inside
 * the block to its copy's id) or draws the rest from the save-time id pass's rules (prefix,
 * 3 to 8 base36 characters, never an id the source names), seeded from the source and the
 * operation so a dry run and its save agree. Primitive ids use `p-` (the identity contract's
 * `ID_PREFIXES.primitive`).
 *
 * Pure TypeScript, React free and I/O free.
 */
import { isMap, isScalar, isSeq, visit } from "yaml";
import type { Node as YamlNode, Pair, YAMLMap } from "yaml";
import {
  EMBED_CONTAINERS,
  EMBED_LEAVES,
  ID_PREFIXES,
  PRESENTATION_ID,
  parsePresentation,
  walkSlide,
} from "../../../server/managed/story-source.mjs";
import type {
  PresentationSourceNode,
  PresentationSourceSlide,
} from "../../../server/managed/story-source.mjs";
import {
  STORY_DURATION,
  compileStory,
  storyDuration,
  storyFrontMatter,
} from "../../../server/managed/story-envelope.mjs";
import type { StoryFrontMatter } from "../../../server/managed/story-envelope.mjs";
import { storyIdsOf } from "../../../server/managed/story-ids.mjs";
import {
  locate,
  readBoxGeometry,
  setBoxGeometry,
} from "../../story/slide-source-edit";
import { setFrontmatter, setSlideHeader } from "./slide-ops";
import type {
  SlideOpRefusal,
  SlideOpRefusalReason,
  SlideOpResult,
} from "./slide-ops";

// ---------------------------------------------------------------------------------------------
// Results and arguments

/**
 * The reasons these operations refuse with. Every one is already in the slide table's union
 * (`unknown-id`, `fixed-chrome`, `duplicate-id`, `invalid-id`, `invalid-value`, `unknown-scene`,
 * `unknown-connection`, `unsupported-style`, `no-front-matter`, `unreadable-envelope`); this
 * module adds none.
 */
export type SlideElementOpRefusalReason = SlideOpRefusalReason;
export type SlideElementOpRefusal = SlideOpRefusal;
export type SlideElementOpResult = SlideOpResult;

export interface DuplicateBlockArgs {
  slideId: string;
  blockId: string;
  /** The copy's id; generated when omitted. */
  id?: string;
  /** New ids for ids inside the block, by their old id; generated when omitted. */
  ids?: Record<string, string>;
}

/** The build keys, in the order they are written. */
export const BUILD_KEYS = [
  "reveal",
  "only",
  "animate",
  "exit",
  "speed",
  "delay",
  "easing",
] as const;
export type BuildKey = (typeof BUILD_KEYS)[number];

export interface SetBuildArgs {
  slideId: string;
  elementId: string;
  /** Build keys to write; null removes one. */
  set: {
    reveal?: string | number | null;
    only?: string | number | null;
    animate?: string | null;
    exit?: string | null;
    speed?: string | null;
    delay?: number | string | null;
    easing?: string | null;
  };
}

export interface SetBuildOrderArgs {
  slideId: string;
  /** Group k (1-based) enters at step k. */
  order: string[][];
}

export type TransitionTarget =
  { scene: string } | { connection: string } | "story";

export interface SetTransitionArgs {
  target: TransitionTarget;
  /** A transition name; null removes it. */
  transition: string | null;
}

/** DG-371 (RS-32 autoplay contract section 4): a scene's or the story's autoplay duration. */
export interface SetDurationArgs {
  target: { scene: string } | "story";
  /** Whole seconds from 1 to 300; null removes it. */
  seconds: number | null;
}

export interface LinkElementArgs {
  slideId: string;
  elementId: string;
  /** A scene of the story, a web address, or null to remove the link. */
  target: { scene: string } | { url: string } | null;
}

export type SlideElementOperation =
  | ({ op: "duplicateBlock" } & DuplicateBlockArgs)
  | ({ op: "setBuild" } & SetBuildArgs)
  | ({ op: "setBuildOrder" } & SetBuildOrderArgs)
  | ({ op: "setTransition" } & SetTransitionArgs)
  | ({ op: "linkElement" } & LinkElementArgs)
  | ({ op: "setDuration" } & SetDurationArgs);

// ---------------------------------------------------------------------------------------------
// Helpers

const FIXED_CHROME = "pr-fixed-";
const PRIMITIVE_PREFIX = ID_PREFIXES.primitive;
const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const STEPS =
  /^(?:[1-9]\d{0,2}(?:-(?:[1-9]\d{0,2})?)?|[1-9]\d{0,2}(?:,[1-9]\d{0,2})+)$/;
const OPEN_STEP = /^[1-9]\d{0,2}-$/;
const BARE_VALUE = /^[A-Za-z0-9._:/-]+$/;
const BRACE_ID = /[{ \t]#([a-z][a-z0-9-]{0,63})(?=[ \t}])/g;
const ID_VALUE = /^[a-z][a-z0-9]*-[a-z0-9-]{1,62}$/;
const RESERVED = /^(?:true|false|null|~|yes|no|on|off)$/i;
const EMBEDS: ReadonlySet<string> = new Set([
  ...EMBED_LEAVES,
  ...EMBED_CONTAINERS,
]);

type Directive = Extract<PresentationSourceNode, { type: "directive" }>;

function refuse(
  reason: SlideElementOpRefusalReason,
  message: string,
  line?: number,
): SlideElementOpRefusal {
  return line === undefined
    ? { ok: false, reason, message }
    : { ok: false, reason, message, line };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const list = (items: readonly string[]): string =>
  items.length ? items.join(", ") : "none";

function eolOf(text: string): string {
  const lf = text.indexOf("\n");
  return lf > 0 && text[lf - 1] === "\r" ? "\r\n" : "\n";
}

/** The span of `after` that differs from `before`, or null when they are equal. */
function changedSpan(
  before: string,
  after: string,
): { from: number; to: number } | null {
  if (before === after) return null;
  let from = 0;
  while (
    from < before.length &&
    from < after.length &&
    before[from] === after[from]
  )
    from++;
  let tail = 0;
  while (
    tail < before.length - from &&
    tail < after.length - from &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail++;
  return { from, to: after.length - tail };
}

const success = (before: string, after: string, preview: string) => ({
  ok: true as const,
  text: after,
  changed: changedSpan(before, after),
  preview,
});

/** The slide `slideId`, or `unknown-id` listing the slide ids the story has. */
function slideOf(
  text: string,
  slideId: unknown,
): PresentationSourceSlide | SlideElementOpRefusal {
  if (typeof text !== "string")
    return refuse("invalid-value", "A story source must be a string.");
  const slides = parsePresentation(text).slides;
  const found = slides.filter(
    (s) => typeof slideId === "string" && s.attributes.id === slideId,
  );
  if (found.length > 1)
    return refuse(
      "duplicate-id",
      `${found.length} slides have the id ${String(slideId)}; fix the duplicate first.`,
      found[1]!.line,
    );
  if (found.length === 1) return found[0]!;
  const known = slides
    .map((s) => s.attributes.id)
    .filter((id): id is string => !!id);
  return refuse(
    "unknown-id",
    `The story has no slide ${String(slideId)}. Known slides: ${list(known)}.`,
  );
}

function directivesOf(slide: PresentationSourceSlide): Directive[] {
  const out: Directive[] = [];
  for (const node of walkSlide(slide))
    if (node.type === "directive") out.push(node);
  return out;
}

/** The directive with id `elementId` on the slide: a box, primitive or embed. */
function elementOn(
  slide: PresentationSourceSlide,
  elementId: unknown,
  what: string,
): Directive | SlideElementOpRefusal {
  const all = directivesOf(slide).filter((d) => d.id);
  const found = all.filter(
    (d) => typeof elementId === "string" && d.id === elementId,
  );
  if (!found.length)
    return refuse(
      "unknown-id",
      `Slide ${slide.attributes.id} has no ${what} ${String(elementId)}. Elements with an id: ${list(all.map((d) => d.id!))}.`,
    );
  if (found.length > 1)
    return refuse(
      "duplicate-id",
      `Slide ${slide.attributes.id} has ${found.length} elements ${String(elementId)}.`,
      found[1]!.line,
    );
  return found[0]!;
}

function chromeOf(node: Directive): SlideElementOpRefusal | null {
  const chrome = node.classes.find((c) => c.startsWith(FIXED_CHROME));
  return chrome
    ? refuse(
        "fixed-chrome",
        `${node.id} carries the fixed-chrome class ${chrome}; the template places it (L-110).`,
        node.line,
      )
    : null;
}

/** An attribute value as the editor writes it, or the double-quoted form when `quote` is set. */
function tokenOf(value: string, quote: boolean): string | null {
  if (!quote && BARE_VALUE.test(value)) return value;
  if (!value.includes('"')) return `"${value}"`;
  if (!value.includes("'")) return `'${value}'`;
  return null;
}

/**
 * Sets attribute `key` of directive `owner` to `value` (null removes it): the value in place, a
 * new token before the closing `}`, a removed one with the space before it. The same bytes as
 * the editor's `setBoxAttribute`; writing the current value is a no-op.
 */
function spliceAttribute(
  text: string,
  owner: Directive,
  key: string,
  value: string | null,
  quote = false,
): string | SlideElementOpRefusal {
  const all = owner.attributes.filter((a) => a.key === key);
  if (owner.problems.length || !owner.braceRange)
    return refuse(
      "unsupported-style",
      `The attributes of ${owner.id} do not parse: ${owner.problems.map((p) => p.message).join(" ")}`,
      owner.line,
    );
  if (all.length > 1)
    return refuse(
      "unsupported-style",
      `${key} is written ${all.length} times on ${owner.id}; fix the duplicate first.`,
      owner.line,
    );
  const attribute = all[0];
  if (value !== null && attribute && attribute.value === value) {
    const range = attribute.valueRange;
    const quoted = range && /["']/.test(text[range[1]] ?? "");
    if (!quote || quoted) return text;
  }
  if (value === null && !attribute) return text;
  const token = value === null ? "" : tokenOf(value, quote);
  if (token === null)
    return refuse(
      "invalid-value",
      "A value cannot hold both kinds of quotation marks.",
      owner.line,
    );
  if (attribute) {
    const start = attribute.at;
    const range = attribute.valueRange;
    const quoted = range && /["']/.test(text[range[1]] ?? "");
    const end = range ? range[1] + (quoted ? 1 : 0) : start + key.length;
    if (value === null) {
      const from = /[ \t]/.test(text[start - 1] ?? "") ? start - 1 : start;
      return text.slice(0, from) + text.slice(end);
    }
    return text.slice(0, start) + `${key}=${token}` + text.slice(end);
  }
  const close = owner.braceRange[1] - 1;
  const before = text[close - 1];
  const space = before === "{" || before === " " ? "" : " ";
  return text.slice(0, close) + `${space}${key}=${token}` + text.slice(close);
}

/** Sets attributes of one element in order, re-reading the source after each. */
function editAttributes(
  text: string,
  slideId: string,
  elementId: string,
  edits: readonly (readonly [string, string | null, boolean?])[],
): string | SlideElementOpRefusal {
  let current = text;
  for (const [key, value, quote] of edits) {
    const slide = slideOf(current, slideId);
    if ("ok" in slide) return slide;
    const node = elementOn(slide, elementId, "element");
    if ("ok" in node) return node;
    const chrome = chromeOf(node);
    if (chrome) return chrome;
    const next = spliceAttribute(current, node, key, value, quote);
    if (typeof next !== "string") return next;
    current = next;
  }
  return current;
}

// ---------------------------------------------------------------------------------------------
// New ids (the save-time id pass's rules, seeded by the source and the operation)

const BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";

function seededRandomId(seed: string): (length: number) => string {
  let state = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    state ^= seed.charCodeAt(i);
    state = Math.imul(state, 0x01000193) >>> 0;
  }
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return (length) => {
    let out = "";
    while (out.length < length) out += BASE36[Math.floor(next() * 36)]!;
    return out;
  };
}

/** Every id the source names (slide, box, embed, heading, envelope and front matter ids). */
function idsIn(text: string): Set<string> {
  const ids = new Set<string>(storyIdsOf(text));
  for (const match of text.matchAll(BRACE_ID)) ids.add(match[1]!);
  const front = storyFrontMatter(text);
  if (front)
    visit(front.document, {
      Scalar(_key, node) {
        if (typeof node.value === "string" && ID_VALUE.test(node.value))
          ids.add(node.value);
      },
    });
  return ids;
}

const prefixOf = (node: PresentationSourceNode): string =>
  node.type === "heading"
    ? "h-"
    : node.type === "directive"
      ? node.name === "box"
        ? "b-"
        : EMBEDS.has(node.name)
          ? "e-"
          : PRIMITIVE_PREFIX
      : "x-";

// ---------------------------------------------------------------------------------------------
// duplicateBlock

/** Every node of a directive and below, in source order. */
function subtree(node: PresentationSourceNode): PresentationSourceNode[] {
  const out: PresentationSourceNode[] = [node];
  if (node.type === "directive")
    for (const child of node.children) out.push(...subtree(child));
  return out;
}

const kindName = (node: Directive): string =>
  node.name === "box" ? "box" : EMBEDS.has(node.name) ? "embed" : "element";

/**
 * Copies a box, primitive or embed (with everything inside it) to follow its source with one
 * blank line between. The copy and every id inside it get new ids; a box moves 2 per cent right
 * and down, kept inside its region.
 */
export function duplicateBlock(
  text: string,
  args: DuplicateBlockArgs,
): SlideElementOpResult {
  const slide = slideOf(text, args?.slideId);
  if ("ok" in slide) return slide;
  const block = elementOn(slide, args.blockId, "block");
  if ("ok" in block) return block;
  const inside = subtree(block);
  for (const node of inside)
    if (node.type === "directive") {
      const chrome = chromeOf(node.id ? node : { ...node, id: block.id });
      if (chrome) return chrome;
    }
  if (block.form === "container" && !block.closed)
    return refuse(
      "unsupported-style",
      `${block.id} is not closed; close it before duplicating.`,
      block.line,
    );
  if (args.ids !== undefined && !isObject(args.ids))
    return refuse("invalid-value", "ids maps an old id to its copy's id.");
  const given: Record<string, string> = { ...(args.ids ?? {}) };
  if (args.id !== undefined) given[block.id!] = args.id;
  const present = new Set(
    inside
      .map((n) => (n.type === "text" ? null : n.id))
      .filter((id): id is string => !!id),
  );
  const avoided = idsIn(text);
  for (const [old, id] of Object.entries(given)) {
    if (!present.has(old))
      return refuse(
        "invalid-value",
        `${old} is not an id inside ${block.id}. Ids inside it: ${list([...present])}.`,
      );
    if (typeof id !== "string" || !PRESENTATION_ID.test(id))
      return refuse("invalid-id", `${String(id)} is not a valid id.`);
    if (avoided.has(id))
      return refuse("duplicate-id", `The story already has an id ${id}.`);
    avoided.add(id);
  }
  const random = seededRandomId(
    `duplicateBlock\u0000${text}\u0000${JSON.stringify(args)}`,
  );
  const fresh = (prefix: string): string => {
    for (let length = 3; length <= 8; length++)
      for (let attempt = 0; attempt < 8; attempt++) {
        const id = `${prefix}${random(length)}`;
        if (!avoided.has(id)) {
          avoided.add(id);
          return id;
        }
      }
    throw new Error("No free story id was found.");
  };
  const located = locate(text, args.slideId, block.id!);
  if (!located.ok) return refuse("unknown-id", located.message);
  const { from, to } = located.location;
  const renames: { from: number; to: number; id: string }[] = [];
  let copyId = "";
  for (const node of inside) {
    if (node.type === "text" || !node.id || !node.idRange) continue;
    const id = given[node.id] ?? fresh(prefixOf(node));
    if (node === block) copyId = id;
    renames.push({
      from: node.idRange[0] - from,
      to: node.idRange[1] - from,
      id,
    });
  }
  renames.sort((a, b) => a.from - b.from);
  let copy = text.slice(from, to);
  for (const rename of [...renames].reverse())
    copy = copy.slice(0, rename.from) + rename.id + copy.slice(rename.to);
  const eol = eolOf(text);
  let next = text.slice(0, to) + eol + eol + copy + text.slice(to);
  if (block.name === "box") {
    const read = readBoxGeometry(next, args.slideId, copyId);
    if (!read.ok) return refuse("invalid-value", read.message, read.line);
    const shift: { x?: number; y?: number } = {};
    if (read.geometry.x !== undefined) shift.x = read.geometry.x + 2;
    if (read.geometry.y !== undefined) shift.y = read.geometry.y + 2;
    const moved = setBoxGeometry(next, args.slideId, copyId, shift);
    if (!moved.ok) return refuse("invalid-value", moved.message, moved.line);
    next = moved.text;
  }
  return success(
    text,
    next,
    `Slide ${args.slideId}: ${kindName(block)} ${block.id} duplicated as ${copyId}.`,
  );
}

// ---------------------------------------------------------------------------------------------
// setBuild and setBuildOrder

/** A build value to write, null to remove, or a refusal. */
function buildValue(
  key: BuildKey,
  value: unknown,
): string | null | SlideElementOpRefusal {
  if (value === null) return null;
  if (key === "reveal" || key === "only") {
    const written = typeof value === "number" ? String(value) : value;
    if (typeof written !== "string" || !STEPS.test(written))
      return refuse(
        "invalid-value",
        `${key}=${JSON.stringify(value)} is not a step, range or list (steps start at 1: 1, 2-3, 1-, 1,3).`,
      );
    return written;
  }
  if (key === "delay") {
    const written =
      typeof value === "number"
        ? value
        : typeof value === "string" && /^\d{1,2}$/.test(value)
          ? Number(value)
          : NaN;
    if (!Number.isInteger(written) || written < 0 || written > 30)
      return refuse(
        "invalid-value",
        `delay=${JSON.stringify(value)} is not a whole number from 0 to 30 (tenths of a second).`,
      );
    return String(written);
  }
  if (typeof value !== "string" || !NAME.test(value))
    return refuse(
      "invalid-value",
      `${JSON.stringify(value)} is not a ${key} name.`,
    );
  return value;
}

/** Sets or removes the build keys of one element of a slide, in the contract's key order. */
export function setBuild(
  text: string,
  args: SetBuildArgs,
): SlideElementOpResult {
  const slide = slideOf(text, args?.slideId);
  if ("ok" in slide) return slide;
  const node = elementOn(slide, args.elementId, "element");
  if ("ok" in node) return node;
  const chrome = chromeOf(node);
  if (chrome) return chrome;
  const set = args.set;
  if (!isObject(set) || !Object.keys(set).length)
    return refuse("invalid-value", "Name at least one build key to set.");
  for (const key of Object.keys(set))
    if (!(BUILD_KEYS as readonly string[]).includes(key))
      return refuse(
        "invalid-value",
        `${key} is not a build key. Known: ${BUILD_KEYS.join(", ")}.`,
      );
  const edits: [string, string | null][] = [];
  const written: string[] = [];
  const removed: string[] = [];
  for (const key of BUILD_KEYS) {
    if (!(key in set)) continue;
    const value = buildValue(key, (set as Record<string, unknown>)[key]);
    if (typeof value === "object" && value !== null) return value;
    edits.push([key, value]);
    (value === null ? removed : written).push(key);
  }
  const result = editAttributes(text, args.slideId, args.elementId, edits);
  if (typeof result !== "string") return result;
  const parts = [
    written.length ? `${written.join(", ")} set` : "",
    removed.length ? `${removed.join(", ")} removed` : "",
  ].filter(Boolean);
  return success(
    text,
    result,
    `Slide ${args.slideId}: element ${args.elementId} ${parts.join("; ")}.`,
  );
}

/**
 * Gives a slide's elements their build order: group k enters at step k (`reveal=k-`). A listed
 * element that also leaves (`only`, a closed range or a list) is refused; an unlisted element
 * with an open `reveal` loses it.
 */
export function setBuildOrder(
  text: string,
  args: SetBuildOrderArgs,
): SlideElementOpResult {
  const slide = slideOf(text, args?.slideId);
  if ("ok" in slide) return slide;
  const order = args.order;
  if (
    !Array.isArray(order) ||
    order.some(
      (group) =>
        !Array.isArray(group) ||
        !group.length ||
        group.some((id) => typeof id !== "string"),
    )
  )
    return refuse(
      "invalid-value",
      "order is a list of steps, each a non-empty list of element ids.",
    );
  const listed = new Map<string, number>();
  for (const [index, group] of order.entries())
    for (const id of group) {
      if (listed.has(id))
        return refuse("invalid-value", `${id} is listed twice in the order.`);
      listed.set(id, index + 1);
    }
  const present = directivesOf(slide).filter((d) => d.id);
  for (const id of listed.keys()) {
    const node = elementOn(slide, id, "element");
    if ("ok" in node) return node;
    const chrome = chromeOf(node);
    if (chrome) return chrome;
    const only = node.attributes.find((a) => a.key === "only");
    const reveal = node.attributes.find((a) => a.key === "reveal");
    if (only)
      return refuse(
        "invalid-value",
        `${id} has only=${only.value}, so it also leaves; build order cannot reorder it. Set it with setBuild.`,
        node.line,
      );
    if (reveal && !OPEN_STEP.test(reveal.value))
      return refuse(
        "invalid-value",
        `${id} has reveal=${reveal.value}, a range or list that also leaves; build order cannot reorder it. Set it with setBuild.`,
        node.line,
      );
  }
  let current = text;
  for (const [id, step] of listed) {
    const next = editAttributes(current, args.slideId, id, [
      ["reveal", `${step}-`],
    ]);
    if (typeof next !== "string") return next;
    current = next;
  }
  for (const node of present) {
    if (listed.has(node.id!)) continue;
    const reveal = node.attributes.find((a) => a.key === "reveal");
    if (!reveal || !OPEN_STEP.test(reveal.value)) continue;
    const next = editAttributes(current, args.slideId, node.id!, [
      ["reveal", null],
    ]);
    if (typeof next !== "string") return next;
    current = next;
  }
  return success(
    text,
    current,
    `Slide ${args.slideId}: build order set, ${order.length} step${order.length === 1 ? "" : "s"}.`,
  );
}

// ---------------------------------------------------------------------------------------------
// setTransition

/** The scene entry keys a scene's transition follows (docs/story-envelope.md §4). */
const ENTRY_KEYS = [
  "type",
  "id",
  "title",
  "ref",
  "lens",
  "alt",
  "src",
  "poster",
  "start",
  "end",
  "caption",
];

interface Envelope {
  text: string;
  eol: string;
  front: StoryFrontMatter;
  envelope: YAMLMap | null;
}

const keyOf = (pair: Pair): string =>
  isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
const pairOf = (map: YAMLMap, key: string): Pair | undefined =>
  (map.items as Pair[]).find((pair) => keyOf(pair) === key);
const rangeOf = (node: unknown): [number, number] | null => {
  const range = (node as { range?: [number, number, number] } | null)?.range;
  return range ? [range[0], range[1]] : null;
};
const lineStart = (text: string, offset: number): number =>
  text.lastIndexOf("\n", offset - 1) + 1;
function lineEndAfter(text: string, offset: number): number {
  const lf = text.indexOf("\n", offset);
  return lf === -1 ? text.length : lf + 1;
}

function envelopeOf(text: string): Envelope | SlideElementOpRefusal {
  const front = storyFrontMatter(text);
  if (!front)
    return refuse(
      "no-front-matter",
      "The story has no front matter to write the structure into.",
    );
  const root = front.document.contents;
  if (front.document.errors.length || !isMap(root))
    return refuse(
      "unreadable-envelope",
      "The front matter does not parse; fix it before changing the structure.",
      1,
    );
  const pair = pairOf(root, "story");
  return {
    text,
    eol: eolOf(text),
    front,
    envelope: pair && isMap(pair.value) ? pair.value : null,
  };
}

function elementMap(env: Envelope, key: string, id: string): YAMLMap | null {
  if (!env.envelope) return null;
  const pair = pairOf(env.envelope, key);
  if (!pair || !isSeq(pair.value)) return null;
  for (const item of pair.value.items as YamlNode[]) {
    if (!isMap(item)) continue;
    const idPair = pairOf(item, "id");
    if (idPair && isScalar(idPair.value) && idPair.value.value === id)
      return item;
  }
  return null;
}

function pairEnd(env: Envelope, pair: Pair): number {
  const keyRange = rangeOf(pair.key)!;
  const valueRange = rangeOf(pair.value) ?? keyRange;
  const startAbs = env.front.start + keyRange[0];
  let end = env.front.start + valueRange[1];
  while (end > startAbs && /\s/.test(env.text[end - 1]!)) end -= 1;
  return lineEndAfter(env.text, end - 1);
}

/**
 * Sets key `key` of an envelope element (null removes it). A new key goes after the last of the
 * keys in `after` the element has, or at the end of the element when `after` is null. Only that
 * line changes.
 */
function setEntryKey(
  env: Envelope,
  map: YAMLMap,
  key: string,
  value: string | null,
  after: readonly string[] | null,
): string | SlideElementOpRefusal {
  const flow = Boolean((map as { flow?: boolean }).flow);
  const line = env.front.lineOf(rangeOf(map)![0]);
  const pair = pairOf(map, key);
  if (pair) {
    if (flow)
      return refuse(
        "unsupported-style",
        `The ${key} here is inside a one-line map; write the element one key per line first.`,
        line,
      );
    if (value === null) {
      const keyRange = rangeOf(pair.key)!;
      const from = lineStart(env.text, env.front.start + keyRange[0]);
      return env.text.slice(0, from) + env.text.slice(pairEnd(env, pair));
    }
    const range = rangeOf(pair.value);
    if (!isScalar(pair.value) || !range)
      return refuse(
        "unsupported-style",
        `The ${key} here is not written as a plain value on its own line.`,
        line,
      );
    return (
      env.text.slice(0, env.front.start + range[0]) +
      value +
      env.text.slice(env.front.start + range[1])
    );
  }
  if (value === null) return env.text;
  if (flow)
    return refuse(
      "unsupported-style",
      `The element is written in one line; write it one key per line first.`,
      line,
    );
  const pairs = map.items as Pair[];
  const anchor = after
    ? ([...pairs].reverse().find((p) => after.includes(keyOf(p))) ??
      pairs[pairs.length - 1]!)
    : pairs[pairs.length - 1]!;
  const at = pairEnd(env, anchor);
  const first = env.front.start + rangeOf(pairs[0]!.key)![0];
  const column = first - lineStart(env.text, first);
  return (
    env.text.slice(0, at) +
    `${" ".repeat(column)}${key}: ${value}${env.eol}` +
    env.text.slice(at)
  );
}

const plainName = (value: string): string =>
  RESERVED.test(value) ? JSON.stringify(value) : value;

/** Sets or removes the transition of a slide, a native scene, a connection or the story. */
export function setTransition(
  text: string,
  args: SetTransitionArgs,
): SlideElementOpResult {
  if (typeof text !== "string")
    return refuse("invalid-value", "A story source must be a string.");
  const transition = args?.transition;
  if (
    transition !== null &&
    (typeof transition !== "string" || !NAME.test(transition))
  )
    return refuse(
      "invalid-value",
      `${JSON.stringify(transition)} is not a transition name; use null to remove it.`,
    );
  const target = args.target;
  if (target === "story") {
    return setFrontmatter(text, {
      set: { defaults: { transition } },
    });
  }
  if (!isObject(target) || "scene" in target === "connection" in target)
    return refuse(
      "invalid-value",
      'target is { scene }, { connection } or "story".',
    );
  if ("scene" in target) {
    const id = target.scene;
    if (typeof id !== "string" || !id)
      return refuse("unknown-scene", "Name the scene to change.");
    const slide = parsePresentation(text).slides.find(
      (s) => s.attributes.id === id,
    );
    if (slide)
      return setSlideHeader(
        text,
        transition === null
          ? { slideId: id, unset: ["transition"] }
          : { slideId: id, set: { transition } },
      );
    const env = envelopeOf(text);
    if ("ok" in env) return env;
    const map = elementMap(env, "scenes", id);
    if (!map) return refuse("unknown-scene", `The story has no scene ${id}.`);
    const result = setEntryKey(
      env,
      map,
      "transition",
      transition === null ? null : plainName(transition),
      ENTRY_KEYS,
    );
    if (typeof result !== "string") return result;
    return success(
      text,
      result,
      `Scene ${id}: transition ${transition === null ? "removed" : transition}.`,
    );
  }
  const id = (target as { connection: unknown }).connection;
  if (typeof id !== "string" || !id)
    return refuse("unknown-connection", "Name the connection to change.");
  const env = envelopeOf(text);
  if ("ok" in env) return env;
  const map = elementMap(env, "connections", id);
  if (!map)
    return refuse("unknown-connection", `The story has no connection ${id}.`);
  const result = setEntryKey(
    env,
    map,
    "transition",
    transition === null ? null : plainName(transition),
    null,
  );
  if (typeof result !== "string") return result;
  return success(
    text,
    result,
    `Connection ${id}: transition ${transition === null ? "removed" : transition}.`,
  );
}

// ---------------------------------------------------------------------------------------------
// setDuration

/**
 * Sets or removes how many seconds a scene, or by default every scene of the story, shows when
 * a session plays the story by itself (DG-371): a slide's header `duration=`, a native scene's
 * `duration:` (after its other entry keys, where its transition goes), or the front matter's
 * `defaults.duration`. Only that line changes.
 */
export function setDuration(
  text: string,
  args: SetDurationArgs,
): SlideElementOpResult {
  if (typeof text !== "string")
    return refuse("invalid-value", "A story source must be a string.");
  const seconds = args?.seconds;
  if (
    seconds !== null &&
    (typeof seconds !== "number" || storyDuration(seconds) === null)
  )
    return refuse(
      "invalid-value",
      `${JSON.stringify(seconds)} is not a duration: give whole seconds from ${STORY_DURATION.min} to ${STORY_DURATION.max}, or null to remove it.`,
    );
  const target = args.target;
  if (target === "story") {
    const result = setFrontmatter(text, {
      set: { defaults: { duration: seconds } },
    });
    if (!result.ok) return result;
    return {
      ...result,
      preview: `Story: default duration ${seconds === null ? "removed" : `${seconds} s`}.`,
    };
  }
  if (!isObject(target) || !("scene" in target))
    return refuse("invalid-value", 'target is { scene } or "story".');
  const id = target.scene;
  if (typeof id !== "string" || !id)
    return refuse("unknown-scene", "Name the scene to change.");
  const said = seconds === null ? "removed" : `${seconds} s`;
  const slide = parsePresentation(text).slides.find(
    (s) => s.attributes.id === id,
  );
  if (slide) {
    const result = setSlideHeader(
      text,
      seconds === null
        ? { slideId: id, unset: ["duration"] }
        : { slideId: id, set: { duration: seconds } },
    );
    if (!result.ok) return result;
    return { ...result, preview: `Slide ${id}: duration ${said}.` };
  }
  const env = envelopeOf(text);
  if ("ok" in env) return env;
  const map = elementMap(env, "scenes", id);
  if (!map) return refuse("unknown-scene", `The story has no scene ${id}.`);
  const result = setEntryKey(
    env,
    map,
    "duration",
    seconds === null ? null : String(seconds),
    [...ENTRY_KEYS, "transition"],
  );
  if (typeof result !== "string") return result;
  return success(text, result, `Scene ${id}: duration ${said}.`);
}

// ---------------------------------------------------------------------------------------------
// linkElement

/** A refusal when `url` is not an http or https address, else null. */
function addressProblem(url: unknown): string | null {
  if (typeof url !== "string" || !url || url.length > 2000)
    return "The address must be an http or https address of at most 2000 characters.";
  if (/\s/.test(url) || [...url].some((c) => c < " " || c === "\u007f"))
    return "The address must not hold spaces or control characters.";
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      return `The address must be an http or https address, not ${parsed.protocol}`;
  } catch {
    return "The address must be a full http or https address.";
  }
  return null;
}

/** Links an element to a scene (`link="#scene"`) or a web address; null removes the link. */
export function linkElement(
  text: string,
  args: LinkElementArgs,
): SlideElementOpResult {
  const slide = slideOf(text, args?.slideId);
  if ("ok" in slide) return slide;
  const node = elementOn(slide, args.elementId, "element");
  if ("ok" in node) return node;
  const chrome = chromeOf(node);
  if (chrome) return chrome;
  const target = args.target;
  let value: string | null;
  let preview: string;
  if (target === null) {
    value = null;
    preview = `Slide ${args.slideId}: element ${args.elementId} link removed.`;
  } else if (isObject(target) && "scene" in target && !("url" in target)) {
    const id = target.scene;
    const slides = parsePresentation(text).slides;
    const known = new Set<string>(
      slides.map((s) => s.attributes.id).filter((s): s is string => !!s),
    );
    for (const scene of compileStory(text, slides).story?.scenes ?? [])
      if (scene.id) known.add(scene.id);
    if (typeof id !== "string" || !known.has(id))
      return refuse(
        "unknown-scene",
        `The story has no scene ${String(id)}. Known scenes: ${list([...known])}.`,
      );
    value = `#${id}`;
    preview = `Slide ${args.slideId}: element ${args.elementId} links to scene ${id}.`;
  } else if (isObject(target) && "url" in target && !("scene" in target)) {
    const problem = addressProblem(target.url);
    if (problem) return refuse("invalid-value", problem);
    value = target.url as string;
    preview = `Slide ${args.slideId}: element ${args.elementId} links to ${value}.`;
  } else
    return refuse(
      "invalid-value",
      "target is { scene }, { url } or null to remove the link.",
    );
  const result = editAttributes(text, args.slideId, args.elementId, [
    ["link", value, true],
  ]);
  if (typeof result !== "string") return result;
  return success(text, result, preview);
}

// ---------------------------------------------------------------------------------------------
// An element's own colours (DG-610): the slide editor's control, no operation of the table

/** The two attributes of a box or element that hold its own colour, off brand only. */
export type ElementColourKey = "color" | "background-color";

/** The colours box or element `elementId` holds as written; null when there is no such one. */
export function readElementColours(
  text: string,
  slideId: string,
  elementId: string,
): Record<ElementColourKey, string | null> | null {
  const slide = slideOf(text, slideId);
  if ("ok" in slide) return null;
  const node = elementOn(slide, elementId, "element");
  if ("ok" in node) return null;
  const written = (key: ElementColourKey) =>
    node.attributes.find((a) => a.key === key)?.value ?? null;
  return {
    color: written("color"),
    "background-color": written("background-color"),
  };
}

/** Writes one colour attribute of a box or element, quoted; null removes it. One splice. */
export function setElementColour(
  text: string,
  slideId: string,
  elementId: string,
  key: ElementColourKey,
  value: string | null,
): { ok: true; text: string } | SlideElementOpRefusal {
  const result = editAttributes(text, slideId, elementId, [[key, value, true]]);
  return typeof result === "string" ? { ok: true, text: result } : result;
}

// ---------------------------------------------------------------------------------------------
// The table the dispatch module registers

export const SLIDE_ELEMENT_OPERATIONS: Readonly<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the table dispatches validated objects, as SLIDE_OPERATIONS does
  Record<string, (text: string, args: any) => SlideElementOpResult>
> = Object.freeze({
  duplicateBlock,
  setBuild,
  setBuildOrder,
  setTransition,
  linkElement,
  setDuration,
});

/** The names `SLIDE_ELEMENT_OPERATIONS` holds. */
export const SLIDE_ELEMENT_OPERATION_NAMES = Object.freeze(
  Object.keys(SLIDE_ELEMENT_OPERATIONS),
);
