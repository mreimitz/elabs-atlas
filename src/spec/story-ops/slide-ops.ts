/**
 * Slide operations (DG-227 operations milestone; RS-18 MCP contract §2.4 "Edit operations
 * (P46)"): insert, delete and move a slide, set its header attributes and speaker notes, set or
 * append a region, set, insert and delete a positioned box, set or replace an embed, and set the
 * front matter. The MCP `story` (verb write) tool replays them through the dispatch module, so a client
 * can edit slides without sending the whole source.
 *
 * Every operation is the slide editor's own edit: the region, notes, box and layout writes call
 * the slide source-edit engine (src/story/slide-source-edit.ts) and the embed writes its embed
 * module (src/story-editor/embed-source.ts), so an operation writes the bytes the editor writes.
 * Where an existing story operation already does the same thing (a slide insert, delete or move
 * is a scene insert, remove or a stop move on the default route), the slide name calls it.
 * Same contract as the other tables: text in, text out, a span-scoped splice keyed by ids, a
 * typed refusal otherwise and no partial change. Pure TypeScript, React free and I/O free.
 *
 * Addressing. A slide is named by its `{#id}`; a slide without one (before the save-time id pass)
 * cannot be addressed. An unknown slide, box, embed or region id is refused as `unknown-id`
 * with the known ids of that slide (or the story's slide ids). Fixed chrome belongs to the
 * template (L-110): a header key `anchor` or `flip`, a box wearing a `pr-fixed-` class and any
 * written text naming a `pr-fixed-` class are refused as `fixed-chrome`. Chrome is recognised by
 * that class only: a fixed zone named by the template contract (`fixed[].zone`) needs the
 * contract, which the operations are not passed yet, so a box or region of that name is not
 * refused here (the save-time compile still reports it).
 *
 * New ids. `insertSlide` and `insertBox` take the caller's `id` or generate one through the
 * save-time id pass (`addPresentationIds`): its prefix and length rules, never an id the source
 * already names. The pass's random source is seeded from the source and the operation, so the
 * same operation on the same source writes the same id (a dry run and its save agree, and the
 * text and operation paths give one revision); the id is named in the result's `preview`.
 *
 * This module imports story-ops for the shared scene operations and types; story-ops, scene-ops
 * and section-ops never import it, and only the dispatch module joins the tables.
 */
import { isMap, isScalar, visit } from "yaml";
import type { Node as YamlNode, Pair, YAMLMap } from "yaml";
import {
  addPresentationIds,
  parsePresentation,
  seededRandomId,
  walkSlide,
} from "../../../server/managed/story-source.mjs";
import type { PresentationSourceSlide } from "../../../server/managed/story-source.mjs";
import {
  STORY_DURATION,
  compileStory,
  storyDuration,
  storyFrontMatter,
} from "../../../server/managed/story-envelope.mjs";
import { storyIdsOf } from "../../../server/managed/story-ids.mjs";
import {
  STORY_STAMP_MAX,
  stampProblem,
} from "../../../server/managed/story-stamp.mjs";
import {
  appendSlotText,
  deleteBox as deleteBoxSource,
  insertBox as insertBoxSource,
  locate,
  setBoxAttribute,
  setBoxGeometry,
  setHeaderAttribute,
  setLayout,
  setNotes,
  setSlotText,
  slotsOf,
  BOX_BUILD_KEYS,
} from "../../story/slide-source-edit";
import type {
  BoxBuildKey,
  BoxGeometry,
  SlideEditRefusal,
  SlideEditResult,
  SlideSlot,
} from "../../story/slide-source-edit";
import {
  EMBED_SETTINGS,
  readEmbed,
  replaceEmbedDirective,
  setEmbedAttribute,
} from "../../story-editor/embed-source";
import { insertScene, moveStop, removeScene } from "./story-ops";
import type { EnvelopeOptions, StoryOpSuccess } from "./story-ops";
import type { SectionOpRefusalReason } from "./section-ops";

// ---------------------------------------------------------------------------------------------
// Results

/**
 * The section reasons plus two of the slide editor's: `unknown-id` (no slide, box, embed or
 * region of that id) and `fixed-chrome` (L-110). Its other refusals take the nearest existing
 * reason: malformed attributes are `unsupported-style`, two regions of one name `duplicate-id`.
 */
export type SlideOpRefusalReason =
  SectionOpRefusalReason | "unknown-id" | "fixed-chrome";

export interface SlideOpRefusal {
  ok: false;
  reason: SlideOpRefusalReason;
  message: string;
  /** The 1-based source line the refusal is about, when there is one. */
  line?: number;
}

export type SlideOpResult = StoryOpSuccess | SlideOpRefusal;

// ---------------------------------------------------------------------------------------------
// Arguments

/** A slide's header attributes an operation may set (§2.4 `slide.setHeader`). */
export interface SlideHeaderSet {
  layout?: string;
  transition?: string;
  surface?: string;
  hidden?: boolean;
  uncounted?: boolean;
  internal?: boolean;
  autoAnimate?: boolean;
  footnote?: string;
  artwork?: string;
  /** DG-371: seconds the slide shows when the story plays by itself, 1 to 300. */
  duration?: number;
}
export type SlideHeaderKey = keyof SlideHeaderSet;

/** A region of a slide: `title`, `subtitle`, a `::slot` name, or null for the default region. */
export type SlideRegion = string | null;

export interface InsertSlideArgs extends EnvelopeOptions {
  /** The slide (or route stop) the new slide follows; null puts it first. */
  after: string | null;
  /** The template layout, written as `layout=`. */
  layout: string;
  /** The new slide's id; generated by the save-time id pass when omitted. */
  id?: string;
  /** The slide's `#` title, one line. */
  title?: string;
  /** Further header attributes, as `setSlideHeader` sets them (not `layout`). */
  header?: Omit<SlideHeaderSet, "layout">;
  /** Markdown under the header (and title): regions, boxes, embeds, notes. */
  body?: string;
}

export interface DeleteSlideArgs {
  slideId: string;
  /** As `removeScene`: `remove` (default) deletes the connections at the slide, `keep` leaves them. */
  connections?: "remove" | "keep";
}

export interface MoveSlideArgs {
  slideId: string;
  /** The stop of the default route the slide follows after the move; null puts it first. */
  after: string | null;
}

export interface SetSlideHeaderArgs {
  slideId: string;
  set?: SlideHeaderSet;
  unset?: readonly SlideHeaderKey[];
}

export interface SetSlideNotesArgs {
  slideId: string;
  /** The speaker notes; empty leaves an empty `::notes` block. */
  text: string;
}

export interface SetSlotArgs {
  slideId: string;
  region: SlideRegion;
  /** One line for `title` and `subtitle`, Markdown blocks for a region. */
  body: string;
}

export type AppendSlotArgs = SetSlotArgs;

export interface SetBoxArgs {
  slideId: string;
  boxId: string;
  /** Geometry in per cent of the region; `z`, `reveal`, `only`, `animate` (null removes them). */
  set: Partial<BoxGeometry> & {
    z?: number | null;
    reveal?: string | null;
    only?: string | null;
    animate?: string | null;
  };
}

export interface InsertBoxArgs {
  slideId: string;
  region: SlideRegion;
  attributes: BoxGeometry & {
    z?: number;
    reveal?: string;
    only?: string;
    animate?: string;
  };
  body?: string;
  /** The new box's id; generated by the save-time id pass when omitted. */
  id?: string;
}

export interface DeleteBoxArgs {
  slideId: string;
  boxId: string;
}

export interface SetEmbedArgs {
  slideId: string;
  embedId: string;
  /** Embed attributes; null or empty removes one. `ref` changes go through `replaceEmbed`. */
  set: {
    mode?: string | null;
    lens?: string | null;
    step?: string | null;
    caption?: string | null;
    override?: string | null;
  };
}

export interface ReplaceEmbedArgs {
  slideId: string;
  embedId: string;
  /** A full leaf directive line, as the MCP `find` tool returns it. */
  directive: string;
}

/** The front matter keys an operation may set (§2.4 `frontmatter.set`). */
export interface FrontmatterSet {
  title?: string;
  /** DG-360: the story's description, one paragraph shown under its title (no line breaks). */
  description?: string;
  /** DG-360: the scene the story page shows as its cover; unset returns to the main route's first scene. */
  cover?: string;
  customer?: string;
  template?: string;
  /** The pinned template version; null returns to following the latest. */
  templateVersion?: string | number | null;
  /**
   * DG-547: the pinned theme package version, which freezes the design and its theme together;
   * null returns to following. A story has one pin: setting this removes `templateVersion`, and
   * the other way round.
   */
  packageVersion?: string | number | null;
  surface?: string;
  /** DG-386: the status word (Draft, Confidential) drawn in the design's stamp place on every slide. */
  stamp?: string;
  /** The story's defaults; a null value removes that default. */
  defaults?: { transition?: string | null; duration?: number | null };
}
export type FrontmatterKey = keyof FrontmatterSet;

export interface SetFrontmatterArgs {
  set?: FrontmatterSet;
  unset?: readonly FrontmatterKey[];
}

export type SlideOperation =
  | ({ op: "insertSlide" } & InsertSlideArgs)
  | ({ op: "deleteSlide" } & DeleteSlideArgs)
  | ({ op: "moveSlide" } & MoveSlideArgs)
  | ({ op: "setSlideHeader" } & SetSlideHeaderArgs)
  | ({ op: "setSlideNotes" } & SetSlideNotesArgs)
  | ({ op: "setSlot" } & SetSlotArgs)
  | ({ op: "appendSlot" } & AppendSlotArgs)
  | ({ op: "setBox" } & SetBoxArgs)
  | ({ op: "insertBox" } & InsertBoxArgs)
  | ({ op: "deleteBox" } & DeleteBoxArgs)
  | ({ op: "setEmbed" } & SetEmbedArgs)
  | ({ op: "replaceEmbed" } & ReplaceEmbedArgs)
  | ({ op: "setFrontmatter" } & SetFrontmatterArgs);

// ---------------------------------------------------------------------------------------------
// Shared helpers

const FIXED_CHROME = "pr-fixed-";
const NAME = /^[a-z][a-z0-9-]{0,63}$/;
/** An `#id` inside attribute braces, first or after other attributes (`{x=1 #b-a}`). */
const BRACE_ID = /[{ \t]#([a-z][a-z0-9-]{0,63})(?=[ \t}])/g;

function refuse(
  reason: SlideOpRefusalReason,
  message: string,
  line?: number,
): SlideOpRefusal {
  return line === undefined
    ? { ok: false, reason, message }
    : { ok: false, reason, message, line };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function eolOf(text: string): string {
  const lf = text.indexOf("\n");
  return lf > 0 && text[lf - 1] === "\r" ? "\r\n" : "\n";
}

const list = (items: readonly string[]): string =>
  items.length ? items.join(", ") : "none";

/** "x, w set; animate removed": the attributes a preview names. */
const changes = (written: readonly string[], removed: readonly string[]) =>
  [
    written.length ? `${written.join(", ")} set` : "",
    removed.length ? `${removed.join(", ")} removed` : "",
  ]
    .filter(Boolean)
    .join("; ");

/** A refusal when written text would address fixed chrome (L-110). */
function chromeIn(value: unknown, what: string): SlideOpRefusal | null {
  return typeof value === "string" && value.includes(FIXED_CHROME)
    ? refuse(
        "fixed-chrome",
        `${what} names a ${FIXED_CHROME} class: fixed chrome belongs to the template (L-110).`,
      )
    : null;
}

/** The slide `slideId`, or `unknown-id` listing the slide ids the story has. */
function slideOf(
  text: string,
  slideId: unknown,
): PresentationSourceSlide | SlideOpRefusal {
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
  const unnamed = slides.length - known.length;
  return refuse(
    "unknown-id",
    `The story has no slide ${String(slideId)}. Known slides: ${list(known)}.` +
      (unnamed
        ? ` ${unnamed} slide${unnamed > 1 ? "s have" : " has"} no {#id} yet and cannot be addressed until the story is saved.`
        : ""),
  );
}

/** The ids an operation may name on a slide, for an `unknown-id` message. */
function knownOnSlide(slide: PresentationSourceSlide, text: string): string {
  const boxes: string[] = [];
  const embeds: string[] = [];
  for (const node of walkSlide(slide))
    if (node.type === "directive" && node.id)
      (node.name === "box"
        ? boxes
        : node.name in EMBED_SETTINGS
          ? embeds
          : []
      ).push(node.id);
  const slots = slotsOf(text, slide.attributes.id!);
  const regions = ["title", "subtitle", ...(slots.ok ? slots.regions : [])];
  return (
    `Slide ${slide.attributes.id} has boxes ${list(boxes)}; embeds ${list(embeds)}; ` +
    `regions ${list(regions)} (region null is the default region).`
  );
}

/** Maps a source-edit refusal into this table's reasons, listing known ids for an unknown one. */
function fromEdit(
  refusal: SlideEditRefusal,
  slide: PresentationSourceSlide,
  text: string,
): SlideOpRefusal {
  const { reason, message, line } = refusal;
  const mapped: SlideOpRefusalReason =
    reason === "unknown-slide" ||
    reason === "unknown-box" ||
    reason === "unknown-slot"
      ? "unknown-id"
      : reason === "duplicate-slide" ||
          reason === "duplicate-box" ||
          reason === "ambiguous-slot"
        ? "duplicate-id"
        : reason === "malformed-attributes"
          ? "unsupported-style"
          : reason === "fixed-chrome"
            ? "fixed-chrome"
            : "invalid-value";
  const full =
    mapped === "unknown-id"
      ? `${message} ${knownOnSlide(slide, text)}`
      : message;
  return refuse(mapped, full, line);
}

function done(result: SlideEditResult, preview: string): SlideOpResult {
  if (!result.ok) return result as unknown as SlideOpRefusal;
  return { ok: true, text: result.text, changed: result.changed, preview };
}

/** Runs source edits in order on the running text; the first refusal stops all of them. */
function chain(
  text: string,
  slide: PresentationSourceSlide,
  steps: ((current: string) => SlideEditResult)[],
): { ok: true; text: string } | SlideOpRefusal {
  let current = text;
  for (const step of steps) {
    const result = step(current);
    if (!result.ok) return fromEdit(result, slide, current);
    current = result.text;
  }
  return { ok: true, text: current };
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

const success = (
  before: string,
  after: string,
  preview: string,
): StoryOpSuccess => ({
  ok: true,
  text: after,
  changed: changedSpan(before, after),
  preview,
});

// ---------------------------------------------------------------------------------------------
// New ids (the save-time id pass, seeded by the source and the operation)

const ID_VALUE = /^[a-z][a-z0-9]*-[a-z0-9-]{1,62}$/;

/**
 * Every id the source names: slide, box, embed and heading ids, the envelope's own ids, and
 * every id-shaped value of the front matter, so a slide id only the envelope names (a slide
 * entry, a route stop, a connection end) is never handed to a new slide.
 */
function idsIn(text: string): string[] {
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
  return [...ids];
}

/**
 * A new slide or box id from the save-time id pass, free in `text`. `randomId` replaces the
 * seeded random source (tests draw a taken id first with it).
 */
export function freshId(
  text: string,
  kind: "slide" | "box",
  seed: string,
  randomId: (length: number) => string = seededRandomId(seed),
): string {
  const probe =
    kind === "slide"
      ? "---\n---\n\n---\n"
      : "---\n---\n\n--- {#s-probe}\n:::box{}\n:::\n";
  const { added } = addPresentationIds(probe, {
    randomId,
    reserved: idsIn(text),
  });
  return added.find((a) => a.kind === kind)!.id;
}

const seedOf = (op: string, text: string, args: unknown): string =>
  `${op}\u0000${text}\u0000${JSON.stringify(args)}`;

// ---------------------------------------------------------------------------------------------
// Slides

/** Normalises a Markdown body: LF inside, no leading or trailing blank lines. */
const bodyValue = (value: string): string =>
  value
    .replace(/\r\n?/g, "\n")
    .replace(/^(?:[ \t]*\n)+/, "")
    .replace(/(?:\n[ \t]*)+$/, "")
    .replace(/^[ \t]+$/, "");

/** Why a new slide's body cannot be written: a line that would start a slide, an open fence. */
function bodyProblem(body: string): string | null {
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    if (fence) {
      if (new RegExp(`^ {0,3}${fence}[${fence[0]}]*[ \\t]*$`).test(line))
        fence = null;
      continue;
    }
    if (/^---(?:[ \t]*\{.*\})?[ \t]*$/.test(line))
      return "A line --- would start another slide.";
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open) fence = open[1]!.slice(0, 3);
  }
  return fence ? "A code fence is not closed." : null;
}

/**
 * Inserts a new slide after slide (or route stop) `after`: the scene insert of story-ops
 * (`insertScene` with a slide), then its further header attributes and its body. The id is the
 * caller's or a generated one, named in the preview.
 */
export function insertSlide(
  text: string,
  args: InsertSlideArgs,
): SlideOpResult {
  if (typeof text !== "string")
    return refuse("invalid-value", "A story source must be a string.");
  if (!isObject(args)) return refuse("invalid-value", "Name the new slide.");
  if (args.after !== null && typeof args.after !== "string")
    return refuse(
      "invalid-value",
      "after is the slide the new one follows, or null for first.",
    );
  if (args.header !== undefined && !isObject(args.header))
    return refuse("invalid-value", "header is a map of attributes.");
  if (args.header && "layout" in args.header)
    return refuse("invalid-value", "The layout is its own argument.");
  if (args.body !== undefined && typeof args.body !== "string")
    return refuse("invalid-value", "body is Markdown text.");
  const body = args.body === undefined ? "" : bodyValue(args.body);
  const bad = bodyProblem(body);
  if (bad) return refuse("invalid-value", bad);
  const chrome =
    chromeIn(body, "The slide body") ??
    chromeIn(args.header?.footnote, "The footnote");
  if (chrome) return chrome;
  const id =
    args.id ?? freshId(text, "slide", seedOf("insertSlide", text, args));
  const scene = {
    kind: "slide" as const,
    id,
    layout: args.layout,
    ...(args.title !== undefined ? { title: args.title } : {}),
  };
  const inserted = insertScene(text, {
    scene,
    after: args.after,
    ...(args.defaultRouteTitle !== undefined
      ? { defaultRouteTitle: args.defaultRouteTitle }
      : {}),
  });
  if (!inserted.ok) return inserted;
  let current = inserted.text;
  if (args.header && Object.keys(args.header).length) {
    const header = headerEdits(current, {
      slideId: id,
      set: args.header,
    });
    if (!header.ok) return header;
    current = header.text;
  }
  if (body) {
    const where = locate(current, id);
    if (!where.ok) return refuse("invalid-value", where.message);
    const eol = eolOf(current);
    const at = where.location.to;
    // Under a title a blank line, as the editor writes a region; under the header line none.
    const gap = args.title !== undefined ? eol + eol : eol;
    current = `${current.slice(0, at)}${gap}${body.replace(/\n/g, eol)}${current.slice(at)}`;
  }
  const place = args.after === null ? "first" : `after ${args.after}`;
  return success(
    text,
    current,
    `Slide ${id} inserted ${place}, layout ${args.layout}.`,
  );
}

/** Deletes slide `slideId`: the scene removal of story-ops (`removeScene`). */
export function deleteSlide(
  text: string,
  args: DeleteSlideArgs,
): SlideOpResult {
  const slide = slideOf(text, args?.slideId);
  if ("ok" in slide) return slide;
  const removed = removeScene(text, {
    id: args.slideId,
    ...(args.connections !== undefined
      ? { connections: args.connections }
      : {}),
  });
  if (!removed.ok) return removed;
  return { ...removed, preview: `Slide ${args.slideId} deleted.` };
}

/**
 * Moves slide `slideId` after stop `after` of the default route (first when null): the stop
 * move of story-ops (`moveStop`). On a slides-only story the slide's block moves in the body.
 */
export function moveSlide(text: string, args: MoveSlideArgs): SlideOpResult {
  const slide = slideOf(text, args?.slideId);
  if ("ok" in slide) return slide;
  if (args.after !== null && typeof args.after !== "string")
    return refuse(
      "invalid-value",
      "after is the slide this one follows, or null for first.",
    );
  if (args.after === args.slideId)
    return refuse("invalid-value", "A slide cannot follow itself.");
  const { story } = compileStory(text, parsePresentation(text).slides);
  if (!story)
    return refuse(
      "unreadable-envelope",
      "The story envelope cannot be read; fix it before moving slides.",
    );
  const route = story.routes.find((r) => r.id === story.defaultRoute);
  if (!route) return refuse("unknown-route", "The story has no default route.");
  if (!route.stops.includes(args.slideId))
    return refuse(
      "not-on-route",
      `Slide ${args.slideId} is not a stop of the default route (hidden slides are not).`,
    );
  const rest = route.stops.filter((stop) => stop !== args.slideId);
  const to = args.after === null ? 0 : rest.indexOf(args.after) + 1;
  if (args.after !== null && to === 0)
    return refuse(
      "not-on-route",
      `${args.after} is not a stop of the default route. Its stops: ${list(rest)}.`,
    );
  const moved = moveStop(text, { stop: args.slideId, to });
  if (!moved.ok) return moved;
  return {
    ...moved,
    preview: `Slide ${args.slideId} moved ${args.after === null ? "first" : `after ${args.after}`}.`,
  };
}

// ---------------------------------------------------------------------------------------------
// Header and notes

/** The header keys in the order they are written, with their source names. */
const HEADER_KEYS: readonly [SlideHeaderKey, string][] = [
  ["layout", "layout"],
  ["transition", "transition"],
  ["surface", "surface"],
  ["hidden", "hidden"],
  ["uncounted", "uncounted"],
  ["internal", "internal"],
  ["autoAnimate", "auto-animate"],
  ["footnote", "footnote"],
  ["artwork", "artwork"],
  ["duration", "duration"],
];
const HEADER_BOOLEANS = new Set<SlideHeaderKey>([
  "hidden",
  "uncounted",
  "internal",
  "autoAnimate",
]);
const HEADER_CHROME = new Set(["anchor", "flip"]);

function headerEdits(
  text: string,
  args: SetSlideHeaderArgs,
): (StoryOpSuccess & { parts: string[] }) | SlideOpRefusal {
  const slide = slideOf(text, args?.slideId);
  if ("ok" in slide) return slide;
  const set = args.set ?? {};
  const unset = args.unset ?? [];
  if (!isObject(set) || !Array.isArray(unset))
    return refuse(
      "invalid-value",
      "set is a map of header attributes and unset a list of their names.",
    );
  const names = new Map(HEADER_KEYS);
  for (const key of [...Object.keys(set), ...unset]) {
    if (HEADER_CHROME.has(key))
      return refuse(
        "fixed-chrome",
        `${key} addresses fixed chrome, which a slide cannot move, hide or restyle (L-110).`,
      );
    if (!names.has(key as SlideHeaderKey))
      return refuse(
        "invalid-value",
        `${key} is not a slide header attribute. Known: ${HEADER_KEYS.map(([k]) => k).join(", ")}.`,
      );
  }
  if (!Object.keys(set).length && !unset.length)
    return refuse("invalid-value", "Name at least one header attribute.");
  for (const key of unset) {
    if (key in set)
      return refuse("invalid-value", `${key} is both set and unset.`);
    if (key === "layout")
      return refuse("invalid-value", "A slide keeps a layout; set another.");
  }
  const steps: ((current: string) => SlideEditResult)[] = [];
  const parts: string[] = [];
  for (const [key, source] of HEADER_KEYS) {
    if (!(key in set)) continue;
    const value = set[key];
    let written: string;
    if (HEADER_BOOLEANS.has(key)) {
      if (typeof value !== "boolean")
        return refuse("invalid-value", `${key} is true or false.`);
      written = String(value);
    } else if (key === "footnote") {
      if (typeof value !== "string" || !value.trim() || /[\r\n]/.test(value))
        return refuse(
          "invalid-value",
          "A footnote is one line of text; unset it to remove it.",
        );
      const chrome = chromeIn(value, "The footnote");
      if (chrome) return chrome;
      written = value;
    } else if (key === "duration") {
      if (typeof value !== "number" || storyDuration(value) === null)
        return refuse(
          "invalid-value",
          `${String(value)} is not a duration: give whole seconds from ${STORY_DURATION.min} to ${STORY_DURATION.max}.`,
        );
      written = String(value);
    } else {
      if (typeof value !== "string" || !NAME.test(value))
        return refuse(
          "invalid-value",
          `${String(value)} is not a ${key} name.`,
        );
      written = value;
    }
    steps.push((current) =>
      key === "layout"
        ? setLayout(current, args.slideId, written)
        : setHeaderAttribute(current, args.slideId, source, written),
    );
    parts.push(key === "footnote" ? "footnote set" : `${source}=${written}`);
  }
  for (const [key, source] of HEADER_KEYS) {
    if (!unset.includes(key)) continue;
    steps.push((current) =>
      setHeaderAttribute(current, args.slideId, source, null),
    );
    parts.push(`${source} removed`);
  }
  const result = chain(text, slide, steps);
  if (!result.ok) return result;
  return { ...success(text, result.text, ""), parts };
}

/** Rewrites header attributes of slide `slideId` only: `set` writes, `unset` removes. */
export function setSlideHeader(
  text: string,
  args: SetSlideHeaderArgs,
): SlideOpResult {
  const result = headerEdits(text, args);
  if (!result.ok) return result;
  const { parts, ...rest } = result;
  return {
    ...rest,
    preview: `Slide ${args.slideId}: header ${parts.join(", ")}.`,
  };
}

/** Replaces the speaker notes of slide `slideId` (its `::notes` block, added when missing). */
export function setSlideNotes(
  text: string,
  args: SetSlideNotesArgs,
): SlideOpResult {
  const slide = slideOf(text, args?.slideId);
  if ("ok" in slide) return slide;
  if (typeof args.text !== "string")
    return refuse("invalid-value", "Notes are text.");
  const chrome = chromeIn(args.text, "The notes");
  if (chrome) return chrome;
  const result = setNotes(text, args.slideId, args.text);
  if (!result.ok) return fromEdit(result, slide, text);
  return done(
    result,
    `Slide ${args.slideId}: notes ${args.text.trim() ? "replaced" : "cleared"}.`,
  );
}

// ---------------------------------------------------------------------------------------------
// Regions

const slotOf = (region: SlideRegion): SlideSlot =>
  region === "title" || region === "subtitle" ? region : { region };

const regionName = (region: SlideRegion): string =>
  region === null
    ? "the default region"
    : region === "title" || region === "subtitle"
      ? region
      : `region ${region}`;

function regionArgs(
  text: string,
  args: SetSlotArgs,
): PresentationSourceSlide | SlideOpRefusal {
  const slide = slideOf(text, args?.slideId);
  if ("ok" in slide) return slide;
  if (args.region !== null && typeof args.region !== "string")
    return refuse(
      "invalid-value",
      "region is title, subtitle, a ::slot name, or null for the default region.",
    );
  if (typeof args.body !== "string")
    return refuse("invalid-value", "body is text.");
  return chromeIn(args.body, "The region's text") ?? slide;
}

/** Replaces one region's content: `title` / `subtitle` their line, a region its body. */
export function setSlot(text: string, args: SetSlotArgs): SlideOpResult {
  const slide = regionArgs(text, args);
  if ("ok" in slide) return slide;
  const result = setSlotText(
    text,
    args.slideId,
    slotOf(args.region),
    args.body,
  );
  if (!result.ok) return fromEdit(result, slide, text);
  return done(
    result,
    `Slide ${args.slideId}: ${regionName(args.region)} replaced.`,
  );
}

/** Appends Markdown blocks to a region (a `::slot` or the default region; not a heading). */
export function appendSlot(text: string, args: AppendSlotArgs): SlideOpResult {
  const slide = regionArgs(text, args);
  if ("ok" in slide) return slide;
  if (args.region === "title" || args.region === "subtitle")
    return refuse(
      "invalid-value",
      `The ${args.region} is one line; set it with setSlot.`,
    );
  const result = appendSlotText(text, args.slideId, args.region, args.body);
  if (!result.ok) return fromEdit(result, slide, text);
  return done(
    result,
    `Slide ${args.slideId}: ${regionName(args.region)} gains a block.`,
  );
}

// ---------------------------------------------------------------------------------------------
// Boxes

const GEOMETRY = ["x", "y", "w", "h"] as const;

/** Sets a box's geometry and build attributes only (the editor's drag writes the same geometry). */
export function setBox(text: string, args: SetBoxArgs): SlideOpResult {
  const slide = slideOf(text, args?.slideId);
  if ("ok" in slide) return slide;
  if (typeof args.boxId !== "string")
    return refuse("invalid-value", "Name the box by its id.");
  for (const node of walkSlide(slide))
    if (
      node.type === "directive" &&
      node.name === "box" &&
      node.id === args.boxId &&
      node.classes.some((c) => c.startsWith(FIXED_CHROME))
    )
      return refuse(
        "fixed-chrome",
        `Box ${args.boxId} is fixed chrome; the template places it (L-110).`,
        node.line,
      );
  const set = args.set;
  if (!isObject(set) || !Object.keys(set).length)
    return refuse("invalid-value", "Name at least one box attribute to set.");
  const known = [...GEOMETRY, ...BOX_BUILD_KEYS] as string[];
  for (const key of Object.keys(set))
    if (!known.includes(key))
      return refuse(
        "invalid-value",
        `${key} is not a box attribute. Known: ${known.join(", ")}.`,
      );
  const geometry: Partial<BoxGeometry> = {};
  for (const key of GEOMETRY)
    if (key in set) geometry[key] = set[key] as number;
  const steps: ((current: string) => SlideEditResult)[] = [];
  if (Object.keys(geometry).length)
    steps.push((current) =>
      setBoxGeometry(current, args.slideId, args.boxId, geometry),
    );
  const written: string[] = GEOMETRY.filter((key) => key in set).map(String);
  const removed: string[] = [];
  for (const key of BOX_BUILD_KEYS) {
    if (!(key in set)) continue;
    const value = (set as Record<BoxBuildKey, string | number | null>)[key];
    if (
      value !== null &&
      typeof value !== "string" &&
      typeof value !== "number"
    )
      return refuse("invalid-value", `${key} is a value or null.`);
    steps.push((current) =>
      setBoxAttribute(current, args.slideId, args.boxId, key, value),
    );
    (value === null ? removed : written).push(key);
  }
  const result = chain(text, slide, steps);
  if (!result.ok) return result;
  return success(
    text,
    result.text,
    `Slide ${args.slideId}: box ${args.boxId} ${changes(written, removed)}.`,
  );
}

/** Inserts a positioned box at the end of a region; the id is the caller's or generated. */
export function insertBox(text: string, args: InsertBoxArgs): SlideOpResult {
  const slide = slideOf(text, args?.slideId);
  if ("ok" in slide) return slide;
  if (args.region === "title" || args.region === "subtitle")
    return refuse("invalid-value", `A box cannot go into the ${args.region}.`);
  if (args.region !== null && typeof args.region !== "string")
    return refuse(
      "invalid-value",
      "region is a ::slot name, or null for the default region.",
    );
  if (!isObject(args.attributes))
    return refuse("invalid-value", "attributes holds the box's x, y, w and h.");
  const known = [...GEOMETRY, ...BOX_BUILD_KEYS] as string[];
  for (const key of Object.keys(args.attributes))
    if (!known.includes(key))
      return refuse(
        "invalid-value",
        `${key} is not a box attribute. Known: ${known.join(", ")}.`,
      );
  if (args.body !== undefined && typeof args.body !== "string")
    return refuse("invalid-value", "body is Markdown text.");
  const chrome = chromeIn(args.body, "The box body");
  if (chrome) return chrome;
  const id = args.id ?? freshId(text, "box", seedOf("insertBox", text, args));
  const result = insertBoxSource(
    text,
    args.slideId,
    args.region,
    { ...args.attributes, id },
    args.body ?? "",
  );
  if (!result.ok) return fromEdit(result, slide, text);
  return done(
    result,
    `Slide ${args.slideId}: box ${id} inserted in ${regionName(args.region)}.`,
  );
}

/** Deletes a box: its lines from `:::box` to its closing `:::`. */
export function deleteBox(text: string, args: DeleteBoxArgs): SlideOpResult {
  const slide = slideOf(text, args?.slideId);
  if ("ok" in slide) return slide;
  const result = deleteBoxSource(text, args.slideId, args.boxId);
  if (!result.ok) return fromEdit(result, slide, text);
  return done(result, `Slide ${args.slideId}: box ${args.boxId} deleted.`);
}

// ---------------------------------------------------------------------------------------------
// Embeds

const EMBED_KEYS = ["mode", "lens", "step", "caption", "override"] as const;

/** Sets embed attributes only; `ref` changes go through `replaceEmbed`. */
export function setEmbed(text: string, args: SetEmbedArgs): SlideOpResult {
  const slide = slideOf(text, args?.slideId);
  if ("ok" in slide) return slide;
  const set = args.set;
  if (!isObject(set) || !Object.keys(set).length)
    return refuse("invalid-value", "Name at least one embed attribute to set.");
  for (const key of Object.keys(set)) {
    if (key === "ref")
      return refuse(
        "invalid-value",
        "A ref change replaces the embed; use replaceEmbed.",
      );
    if (!(EMBED_KEYS as readonly string[]).includes(key))
      return refuse(
        "invalid-value",
        `${key} is not an embed attribute. Known: ${EMBED_KEYS.join(", ")}.`,
      );
  }
  const embed = readEmbed(text, args.slideId, String(args.embedId));
  if (!embed.ok) return fromEdit(embed, slide, text);
  const settings = EMBED_SETTINGS[embed.name] ?? {};
  const steps: ((current: string) => SlideEditResult)[] = [];
  const written: string[] = [];
  const removed: string[] = [];
  for (const key of EMBED_KEYS) {
    if (!(key in set)) continue;
    const value = set[key] ?? "";
    if (typeof value !== "string" || /[\r\n]/.test(value))
      return refuse("invalid-value", `${key} is one line of text, or null.`);
    const chrome = chromeIn(value, `The embed's ${key}`);
    if (chrome) return chrome;
    if (value && key === "mode" && !settings.mode?.includes(value))
      return refuse(
        "invalid-value",
        `A ::${embed.name} takes mode ${list(settings.mode ?? [])}.`,
      );
    if (
      value &&
      key === "lens" &&
      (!settings.lens || !["technical", "visual"].includes(value))
    )
      return refuse(
        "invalid-value",
        settings.lens
          ? "The lens is technical or visual."
          : `A ::${embed.name} takes no lens.`,
      );
    steps.push((current) =>
      setEmbedAttribute(current, args.slideId, args.embedId, key, value),
    );
    (value ? written : removed).push(key);
  }
  const result = chain(text, slide, steps);
  if (!result.ok) return result;
  return success(
    text,
    result.text,
    `Slide ${args.slideId}: embed ${args.embedId} ${changes(written, removed)}.`,
  );
}

/** Replaces an embed's directive line; the embed keeps its id. */
export function replaceEmbed(
  text: string,
  args: ReplaceEmbedArgs,
): SlideOpResult {
  const slide = slideOf(text, args?.slideId);
  if ("ok" in slide) return slide;
  const chrome = chromeIn(args.directive, "The directive");
  if (chrome) return chrome;
  const result = replaceEmbedDirective(
    text,
    args.slideId,
    String(args.embedId),
    args.directive,
  );
  if (!result.ok) return fromEdit(result, slide, text);
  const name = /^\s*::([A-Za-z][A-Za-z0-9-]*)/.exec(args.directive)?.[1];
  return done(
    result,
    `Slide ${args.slideId}: embed ${args.embedId} replaced by a ::${name} embed.`,
  );
}

// ---------------------------------------------------------------------------------------------
// Front matter

/** The front matter keys in the order they are applied, with their source names. */
const FRONT_KEYS: readonly [FrontmatterKey, string][] = [
  ["title", "title"],
  ["description", "description"],
  ["cover", "cover"],
  ["customer", "customer"],
  ["template", "template"],
  ["templateVersion", "template-version"],
  ["packageVersion", "package-version"],
  ["surface", "surface"],
  ["stamp", "stamp"],
  ["defaults", "defaults"],
];
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
/** DG-547: the two pins, of which a story has at most one. */
const isPin = (key: FrontmatterKey) =>
  key === "templateVersion" || key === "packageVersion";
/** DG-360: the longest story description, in code points. */
export const STORY_DESCRIPTION_MAX = 600;

interface Front {
  text: string;
  eol: string;
  start: number;
  /** Offset of the closing `---` line. */
  close: number;
  root: YAMLMap;
}

function frontOf(text: string): Front | SlideOpRefusal {
  const front = storyFrontMatter(text);
  if (!front)
    return refuse("no-front-matter", "The story has no front matter.");
  const root = front.document.contents;
  if (front.document.errors.length || !isMap(root))
    return refuse(
      "unreadable-envelope",
      "The front matter does not parse; fix it first.",
      1,
    );
  return {
    text,
    eol: eolOf(text),
    start: front.start,
    close: front.start + front.source.length,
    root: root as YAMLMap,
  };
}

const keyOf = (pair: Pair): string =>
  isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
const pairOf = (map: YAMLMap, key: string): Pair | undefined =>
  (map.items as Pair[]).find((pair) => keyOf(pair) === key);
const rangeOf = (node: unknown): [number, number, number] | null =>
  (node as { range?: [number, number, number] } | null)?.range ?? null;
const lineStart = (text: string, offset: number): number =>
  text.lastIndexOf("\n", offset - 1) + 1;

/** The offset after the line break that ends the line holding `offset - 1`. */
function afterLine(text: string, end: number): number {
  if (end > 0 && text[end - 1] === "\n") return end;
  const lf = text.indexOf("\n", end);
  return lf === -1 ? text.length : lf + 1;
}

function splice(text: string, from: number, to: number, insert: string) {
  return text.slice(0, from) + insert + text.slice(to);
}

/** A plain scalar value of `node`, or a refusal for an alias, a block scalar or a collection. */
function plainScalar(
  node: unknown,
  key: string,
): { value: unknown; from: number; to: number } | SlideOpRefusal | null {
  if (node === null || node === undefined) return null;
  if (!isScalar(node))
    return refuse(
      "unsupported-style",
      `${key} is not a single value in the front matter; edit it in the source.`,
    );
  const type = (node as { type?: string }).type;
  if (type === "BLOCK_LITERAL" || type === "BLOCK_FOLDED")
    return refuse(
      "unsupported-style",
      `${key} is a block scalar; edit it in the source.`,
    );
  const range = rangeOf(node);
  if (!range) return null;
  return { value: node.value, from: range[0], to: range[1] };
}

/** Sets or removes one key of a block map in the front matter, on the running text. */
function setMapKey(
  front: Front,
  map: YAMLMap,
  key: string,
  written: string | null,
  value: unknown,
  indent: string,
  insertAt: number,
): string | SlideOpRefusal {
  const { text, eol, start } = front;
  const pair = pairOf(map, key);
  if (pair) {
    if (written === null) {
      const keyRange = rangeOf(pair.key)!;
      const end = rangeOf(pair.value)?.[1] ?? keyRange[1];
      const from = lineStart(text, start + keyRange[0]);
      return splice(text, from, afterLine(text, start + end), "");
    }
    const scalar = plainScalar(pair.value, key);
    if (scalar && "ok" in scalar) return scalar;
    if (scalar && String(scalar.value) === String(value)) return text;
    if (scalar)
      return splice(text, start + scalar.from, start + scalar.to, written);
    // `key:` with no value: the value goes after the colon.
    const keyEnd = start + rangeOf(pair.key)![1];
    const colon = text.indexOf(":", keyEnd);
    return splice(text, colon + 1, colon + 1, ` ${written}`);
  }
  if (written === null) return text;
  return splice(text, insertAt, insertAt, `${indent}${key}: ${written}${eol}`);
}

/** Where a new top-level key goes: before `story:` when the story has one, else the closing line. */
function topInsertAt(front: Front): number {
  const story = pairOf(front.root, "story");
  const range = story && rangeOf(story.key);
  return range ? lineStart(front.text, front.start + range[0]) : front.close;
}

function scalarText(
  key: FrontmatterKey,
  value: unknown,
): string | SlideOpRefusal {
  if (key === "title" || key === "customer") {
    if (typeof value !== "string" || /[\r\n]/.test(value))
      return refuse("invalid-value", `${key} is one line of text.`);
    if (key === "title" && !value.trim())
      return refuse("invalid-value", "A story needs a title.");
    return JSON.stringify(value);
  }
  if (key === "description") {
    if (typeof value !== "string" || /[\r\n]/.test(value))
      return refuse(
        "invalid-value",
        "A description is one paragraph of text, without line breaks.",
      );
    if (!value.trim())
      return refuse(
        "invalid-value",
        "An empty description is removed: unset it instead.",
      );
    if ([...value].length > STORY_DESCRIPTION_MAX)
      return refuse(
        "invalid-value",
        `A description is at most ${STORY_DESCRIPTION_MAX} characters.`,
      );
    return JSON.stringify(value);
  }
  if (key === "stamp") {
    const problem = stampProblem(value);
    if (problem === "not-text")
      return refuse(
        "invalid-value",
        "stamp is one line of text, such as Draft or Confidential; unset it to draw none.",
      );
    if (problem === "too-long")
      return refuse(
        "invalid-value",
        `A stamp is at most ${STORY_STAMP_MAX} characters.`,
      );
    return JSON.stringify(value);
  }
  if (isPin(key)) {
    const text = typeof value === "number" ? String(value) : value;
    if (typeof text !== "string" || !VERSION.test(text))
      return refuse(
        "invalid-value",
        `${String(value)} is not a ${key === "packageVersion" ? "theme package" : "template"} version; null follows the latest.`,
      );
    return JSON.stringify(text);
  }
  if (typeof value !== "string" || !NAME.test(value))
    return refuse("invalid-value", `${String(value)} is not a ${key} name.`);
  return value;
}

/** Edits one top-level front matter key, on the running text. */
function frontEdit(
  text: string,
  key: FrontmatterKey,
  source: string,
  value: unknown,
  remove: boolean,
): string | SlideOpRefusal {
  const front = frontOf(text);
  if ("ok" in front) return front;
  if (remove) return setMapKey(front, front.root, source, null, null, "", 0);
  if (key === "cover") {
    if (typeof value !== "string" || !value.trim())
      return refuse(
        "invalid-value",
        "cover is the id of one of the story's scenes.",
      );
    const { story } = compileStory(text, parsePresentation(text).slides);
    if (!story)
      return refuse(
        "unreadable-envelope",
        "The story envelope cannot be read; fix it before choosing a cover.",
      );
    if (!story.scenes.some((scene) => scene.id === value))
      return refuse("unknown-id", `${value} is not a scene of this story.`);
    const plain = NAME.test(value) && !/^(?:null|true|false)$/.test(value);
    return setMapKey(
      front,
      front.root,
      source,
      plain ? value : JSON.stringify(value),
      value,
      "",
      topInsertAt(front),
    );
  }
  if (key !== "defaults") {
    const written = scalarText(key, value);
    if (typeof written !== "string") return written;
    const parsed = isPin(key) ? String(value) : (value as string);
    return setMapKey(
      front,
      front.root,
      source,
      written,
      parsed,
      "",
      topInsertAt(front),
    );
  }
  if (!isObject(value) || !Object.keys(value).length)
    return refuse(
      "invalid-value",
      "defaults is a map, such as { transition } or { duration }.",
    );
  for (const sub of Object.keys(value))
    if (!(STORY_DEFAULT_KEYS as readonly string[]).includes(sub))
      return refuse("invalid-value", `${sub} is not a story default.`);
  let current = text;
  for (const sub of STORY_DEFAULT_KEYS) {
    if (!(sub in value)) continue;
    const next = setStoryDefault(
      current,
      sub,
      (value as Record<string, unknown>)[sub],
    );
    if (typeof next !== "string") return next;
    current = next;
  }
  return current;
}

/** The story defaults an operation may set, in the order they are written. */
const STORY_DEFAULT_KEYS = ["transition", "duration"] as const;

/**
 * One key of the front matter's `defaults:` map (null removes it, and the map when it was the
 * last key): `transition` a name (DG-367), `duration` whole seconds 1 to 300 (DG-371).
 */
function setStoryDefault(
  text: string,
  key: (typeof STORY_DEFAULT_KEYS)[number],
  value: unknown,
): string | SlideOpRefusal {
  if (key === "transition") {
    if (value !== null && (typeof value !== "string" || !NAME.test(value)))
      return refuse(
        "invalid-value",
        `${String(value)} is not a transition name.`,
      );
  } else if (
    value !== null &&
    (typeof value !== "number" || storyDuration(value) === null)
  )
    return refuse(
      "invalid-value",
      `${String(value)} is not a duration: give whole seconds from ${STORY_DURATION.min} to ${STORY_DURATION.max}, or null to remove it.`,
    );
  const written = value === null ? null : String(value);
  const front = frontOf(text);
  if ("ok" in front) return front;
  const pair = pairOf(front.root, "defaults");
  if (!pair || pair.value === null || pair.value === undefined) {
    if (written === null) return text;
    if (pair)
      return refuse(
        "unsupported-style",
        "defaults has no map; edit it in the source.",
      );
    const at = topInsertAt(front);
    return splice(
      text,
      at,
      at,
      `defaults:${front.eol}  ${key}: ${written}${front.eol}`,
    );
  }
  const map = pair.value as YamlNode;
  if (!isMap(map) || (map as { flow?: boolean }).flow)
    return refuse(
      "unsupported-style",
      "defaults is not a block map; write it one key per line first.",
    );
  const items = map.items as Pair[];
  if (written === null && items.length === 1 && pairOf(map, key))
    return setMapKey(front, front.root, "defaults", null, null, "", 0);
  const first = rangeOf(items[0]?.key);
  const indent = first
    ? " ".repeat(
        front.start + first[0] - lineStart(text, front.start + first[0]),
      )
    : "  ";
  const last = items.at(-1);
  const lastEnd = last
    ? (rangeOf(last.value)?.[1] ?? rangeOf(last.key)![1])
    : rangeOf(pair.key)![1];
  return setMapKey(
    front,
    map,
    key,
    written,
    value,
    indent,
    afterLine(text, front.start + lastEnd),
  );
}

/**
 * Sets or removes front matter keys: `title`, `description`, `cover` (a scene id of the story),
 * `customer`, `template`, `templateVersion` (the
 * `template-version` pin; null returns to following the latest), `packageVersion` (DG-547: the
 * `package-version` pin of the design's theme package; a story has one pin, so setting either
 * removes the other, and null or unset of either removes both), `surface`, `stamp` (DG-386: the
 * status word every slide draws in the design's stamp place), `defaults`. Text
 * values are written double-quoted, names plain; a new key goes before `story:`. Only the
 * edited lines change; setting the current value writes nothing.
 */
export function setFrontmatter(
  text: string,
  args: SetFrontmatterArgs,
): SlideOpResult {
  if (typeof text !== "string")
    return refuse("invalid-value", "A story source must be a string.");
  const set = args?.set ?? {};
  const unset = args?.unset ?? [];
  if (!isObject(set) || !Array.isArray(unset))
    return refuse(
      "invalid-value",
      "set is a map of front matter keys and unset a list of their names.",
    );
  const names = new Map(FRONT_KEYS);
  for (const key of [...Object.keys(set), ...unset])
    if (!names.has(key as FrontmatterKey))
      return refuse(
        "invalid-value",
        `${key} cannot be set here. Known: ${FRONT_KEYS.map(([k]) => k).join(", ")}.`,
      );
  if (!Object.keys(set).length && !unset.length)
    return refuse("invalid-value", "Name at least one front matter key.");
  for (const key of unset) {
    if (key in set)
      return refuse("invalid-value", `${key} is both set and unset.`);
    if (key === "title")
      return refuse("invalid-value", "A story needs a title.");
  }
  const chrome = chromeIn(JSON.stringify(set), "The front matter");
  if (chrome) return chrome;
  const pins = FRONT_KEYS.map(([key]) => key).filter(isPin);
  const pinned = pins.filter((key) => key in set && set[key] !== null);
  if (pinned.length > 1)
    return refuse(
      "invalid-value",
      "A story pins its theme package version or its template version, not both.",
    );
  const named = (key: FrontmatterKey) => key in set || unset.includes(key);
  const pinsChange = pins.some(named);
  let current = text;
  const parts: string[] = [];
  for (const [key, source] of FRONT_KEYS) {
    const remove =
      unset.includes(key) ||
      (isPin(key) && pinsChange && !pinned.includes(key));
    if (!(key in set) && !remove) continue;
    const next = frontEdit(current, key, source, set[key], remove);
    if (typeof next !== "string") return next;
    // The pin the caller did not name is reported only when it was there.
    if (isPin(key) && !named(key) && next === current) continue;
    current = next;
    parts.push(
      isPin(key) && remove && !pinned.length
        ? `${source} removed (follows the latest template)`
        : remove
          ? `${source} removed`
          : `${source} set`,
    );
  }
  return success(text, current, `Front matter: ${parts.join(", ")}.`);
}

// ---------------------------------------------------------------------------------------------
// The table the dispatch module registers

export const SLIDE_OPERATIONS: Readonly<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the table dispatches validated objects, as story-ops' OPERATIONS does
  Record<string, (text: string, args: any) => SlideOpResult>
> = Object.freeze({
  insertSlide,
  deleteSlide,
  moveSlide,
  setSlideHeader,
  setSlideNotes,
  setSlot,
  appendSlot,
  setBox,
  insertBox,
  deleteBox,
  setEmbed,
  replaceEmbed,
  setFrontmatter,
});

/** The names `SLIDE_OPERATIONS` holds. */
export const SLIDE_OPERATION_NAMES = Object.freeze(
  Object.keys(SLIDE_OPERATIONS),
);
