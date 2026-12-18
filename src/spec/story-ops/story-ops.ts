/**
 * Story structure operations (DG-293 deliverable a; studio design §4–§7, concept §14 "Authoring
 * parity"). The authored story Markdown is the model: every operation is a span-scoped splice
 * of the source keyed by scene, section, connection and route ids, never a re-serialisation of
 * the front matter. Pure TypeScript, React free and I/O free: it reads the source through the
 * shared parser and envelope reader (server/managed/story-source.mjs, story-envelope.mjs), so
 * the studio, the DG-227 MCP tools and the tests see one grammar and write the same bytes.
 *
 * Every operation takes the source text and its arguments and returns `{ ok: true, text,
 * changed, preview? }` or a typed refusal `{ ok: false, reason, message, line? }`. `changed` is
 * the span `{ from, to }` of the new text that holds every edit (string offsets), or null when
 * the operation is a no-op and `text` is the input, byte for byte. Everything outside the edited
 * lines keeps its bytes: comments, key order, quoting, line endings (LF or CRLF). New ids are
 * always the caller's: an operation never makes one up, so two callers given the same arguments
 * write the same bytes. Undo is the caller keeping the previous source.
 *
 * Grammar (docs/story-envelope.md): new list entries are written in block style, two spaces per
 * level, text values double-quoted, ids plain. An existing flow list of ids (`stops: [a, b]`) is
 * rewritten in place on its own line; a flow-style element map or list of maps is refused
 * (`unsupported-style`) rather than re-serialised.
 *
 * A slides-only story (no `story:` key) has one implicit route, the visible slides in source
 * order. Inserting or reordering slides there moves slide blocks in the body; any operation that
 * needs the envelope (a non-slide scene, a connection, a section, a second route) first writes
 * one with the implicit route as an explicit default route `rt-default` (title `Main` unless the
 * caller names it), at the end of the front matter. Its hidden slides lose `hidden=true`, which
 * an envelope retires (L-413), and go in source order on a second route `rt-backup` titled
 * `Backup` (DG-462, `backupRoute` in story-envelope.mjs, which the scene operations share).
 *
 * A card's position is the envelope's `layout` entry for its id (owner decision P14), written as
 * `id: {x: …, y: …}` one per line; a move changes only that entry. A route's `optional` lists the
 * stops a presenter may skip (owner decision S21), in stop order; removing a stop or a scene
 * removes it there too, and a removed scene loses its layout entry.
 */
import { isMap, isScalar, isSeq } from "yaml";
import type { Node as YamlNode, Pair, YAMLMap, YAMLSeq } from "yaml";
import { parsePresentation } from "../../../server/managed/story-source.mjs";
import type { PresentationSourceSlide } from "../../../server/managed/story-source.mjs";
import {
  BACKUP_ROUTE_ID,
  BACKUP_ROUTE_TITLE,
  DEFAULT_ROUTE_ID,
  STORY_COMPLETION_EXIT,
  STORY_ID,
  STORY_MEANINGS,
  backupRoute,
  compileStory,
  firstEnvelopeIds,
  storyFrontMatter,
} from "../../../server/managed/story-envelope.mjs";
import type {
  Story,
  StoryConnection,
  StoryFrontMatter,
  StoryMeaning,
  StoryRoute,
} from "../../../server/managed/story-envelope.mjs";
import { storyIdsOf } from "../../../server/managed/story-ids.mjs";

export type StoryOpRefusalReason =
  | "no-front-matter"
  | "unreadable-envelope"
  | "unsupported-style"
  | "invalid-id"
  | "duplicate-id"
  | "invalid-value"
  | "unknown-scene"
  | "unknown-section"
  | "unknown-route"
  | "unknown-connection"
  | "not-on-route"
  | "already-on-route"
  | "out-of-range"
  | "implicit-route"
  | "last-stop"
  | "in-use"
  | "in-section"
  | "exit-connection"
  | "undecided-crossing"
  | "provisional-type"
  | "unknown-operation";

export interface StoryOpRefusal {
  ok: false;
  reason: StoryOpRefusalReason;
  message: string;
  /** The 1-based source line the refusal is about, when there is one. */
  line?: number;
}

/** The span of the new text an operation wrote, string offsets; null when nothing changed. */
export type StoryOpSpan = { from: number; to: number } | null;

export interface StoryOpSuccess {
  ok: true;
  text: string;
  changed: StoryOpSpan;
  /** A plain description of the navigation change, for reorder and connection operations. */
  preview?: string;
}

export type StoryOpResult = StoryOpSuccess | StoryOpRefusal;

/** The full-stage scene types an asset may be inserted as; `video` waits for RS-26 study 7. */
export type StoryAssetSceneType =
  | "diagram"
  | "illustration"
  | "chart"
  | "whiteboard"
  | "document-excerpt"
  | "image"
  | "demo";

export type NewScene =
  | {
      kind: "slide";
      id: string;
      /** The template layout of the new slide, written as `layout=`. */
      layout: string;
      /** The slide's `#` title, one line; omitted writes no title line. */
      title?: string;
      /** Writes the title into this `::slot` instead, for a layout with no place for a heading. */
      titleSlot?: string;
    }
  | {
      kind: "asset";
      id: string;
      type: StoryAssetSceneType;
      /** The asset reference (`ws/<id>`, `ws/<id>#section:<heading>`, a web address for a demo). */
      ref: string;
      title?: string;
      lens?: "technical" | "visual";
      alt?: string;
      /** The static fallback; a demo needs one (L-409). */
      fallback?: string;
    };

export interface EnvelopeOptions {
  /** The title of the default route written when a slides-only story gets its envelope. */
  defaultRouteTitle?: string;
}

export interface InsertSceneArgs extends EnvelopeOptions {
  scene: NewScene;
  /**
   * The scene the new one follows on the route, or with `section` in that section's
   * continuation (one of its `scenes`); null puts it first.
   */
  after: string | null;
  /** The route it is inserted on; the default route when omitted. Not with `section`. */
  route?: string;
  /**
   * DG-411: an owned section the scene joins instead of a route. It goes into the section's
   * `scenes` after `after`, so the continuation keeps it connected (L-501), and is reached
   * wherever the section is; no route changes. A shared (linked) section is refused.
   */
  section?: string;
}

export interface RemoveSceneArgs {
  id: string;
  /**
   * `remove` (the default) deletes the connections that start or end at the scene; `keep`
   * leaves them dangling, which the story stage reports as L-402.
   */
  connections?: "remove" | "keep";
}

export interface MoveStopArgs {
  route?: string;
  stop: string;
  /** The stop's index in the route after the move, 0-based. */
  to: number;
}

export interface CreateConnectionArgs extends EnvelopeOptions {
  id: string;
  from: string;
  to: string;
  meaning: StoryMeaning;
  label?: string;
  estimate?: number;
}

export interface CreateRouteArgs extends EnvelopeOptions {
  id: string;
  title: string;
  audience?: string;
  stops: readonly string[];
  /** The stops a presenter may skip; each must be one of `stops`. */
  optional?: readonly string[];
  default?: boolean;
}

export interface RenameSceneArgs {
  /** The scene or owned section renamed. */
  id: string;
  /** The new title, one line. */
  title: string;
}

export interface LayoutMoveArgs extends EnvelopeOptions {
  /** The scene, section or instance whose card moves. */
  id: string;
  /** The card's new position in map units. */
  x: number;
  y: number;
}

/** What to do with a connection that crosses a new section's boundary. */
export type CrossingDecision = "include" | "map" | "leave";

export interface CreateSectionArgs extends EnvelopeOptions {
  id: string;
  title: string;
  /** The member scenes, in the section's continuation order. */
  members: readonly string[];
  /** A decision for every crossing connection, by connection id. */
  crossing?: Readonly<Record<string, CrossingDecision>>;
  /** The section's exit names; `[done]`, its completion exit, when omitted. */
  exits?: readonly string[];
}

export interface UngroupSectionArgs {
  /** The owned section whose grouping is undone. */
  id: string;
}

export interface CrossingLink {
  connection: string;
  meaning: StoryMeaning | null;
  /** `in` when the link enters the selection, `out` when it leaves it. */
  direction: "in" | "out";
  inside: string;
  outside: string;
}

export type StoryOperation =
  | ({ op: "insertScene" } & InsertSceneArgs)
  | ({ op: "removeScene" } & RemoveSceneArgs)
  | ({ op: "moveStop" } & MoveStopArgs)
  | ({ op: "createConnection" } & CreateConnectionArgs)
  | { op: "retargetConnection"; id: string; to: string }
  | { op: "relabelConnection"; id: string; label: string | null }
  | { op: "setConnectionMeaning"; id: string; meaning: StoryMeaning }
  | { op: "deleteConnection"; id: string }
  | ({ op: "createRoute" } & CreateRouteArgs)
  | { op: "addStop"; route: string; stop: string; at?: number }
  | { op: "removeStop"; route: string; stop: string }
  | { op: "setDefaultRoute"; route: string }
  | { op: "renameRoute"; route: string; title: string }
  | { op: "setRouteAudience"; route: string; audience: string | null }
  | { op: "deleteRoute"; route: string }
  | { op: "markStopOptional"; route: string; stop: string }
  | { op: "markStopEssential"; route: string; stop: string }
  | ({ op: "layoutMove" } & LayoutMoveArgs)
  | ({ op: "renameScene" } & RenameSceneArgs)
  | ({ op: "createSection" } & CreateSectionArgs)
  | ({ op: "ungroupSection" } & UngroupSectionArgs);

const MEANING_NAMES: Record<StoryMeaning, string> = {
  continue: "Continue",
  explore: "Explore and return",
  goto: "Go to",
};
const ASSET_TYPES: readonly string[] = [
  "diagram",
  "illustration",
  "chart",
  "whiteboard",
  "document-excerpt",
  "image",
  "demo",
];
const STORY_KEY_ORDER = [
  "scenes",
  "sections",
  "connections",
  "routes",
  "layout",
];
const LAYOUT_NAME = /^[a-z][a-z0-9-]*$/;
const BRACE_ID = /\{#([a-z][a-z0-9-]{0,63})/g;
const INDENT = "  ";

// ---------------------------------------------------------------------------------------------
// Reading

interface Ctx {
  text: string;
  eol: string;
  front: StoryFrontMatter;
  root: YAMLMap;
  storyPair: Pair | null;
  envelope: YAMLMap | null;
  story: Story;
  slides: PresentationSourceSlide[];
  ids: Set<string>;
}

function refuse(
  reason: StoryOpRefusalReason,
  message: string,
  line?: number,
): StoryOpRefusal {
  return line === undefined
    ? { ok: false, reason, message }
    : { ok: false, reason, message, line };
}

const keyOf = (pair: Pair): string =>
  isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
const pairOf = (map: YAMLMap, key: string): Pair | undefined =>
  (map.items as Pair[]).find((pair) => keyOf(pair) === key);

function read(text: string): Ctx | StoryOpRefusal {
  if (typeof text !== "string")
    return refuse("invalid-value", "A story source must be a string.");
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
  const slides = parsePresentation(text).slides;
  const { story } = compileStory(text, slides);
  if (!story)
    return refuse(
      "unreadable-envelope",
      "The story envelope cannot be read; fix it before changing the structure.",
    );
  const storyPair = pairOf(root, "story") ?? null;
  const envelope = storyPair && isMap(storyPair.value) ? storyPair.value : null;
  const ids = new Set<string>(storyIdsOf(text));
  for (const match of text.matchAll(BRACE_ID)) ids.add(match[1]!);
  for (const scene of story.scenes) if (scene.id) ids.add(scene.id);
  const firstLf = text.indexOf("\n");
  const eol = firstLf > 0 && text[firstLf - 1] === "\r" ? "\r\n" : "\n";
  return { text, eol, front, root, storyPair, envelope, story, slides, ids };
}

/** Every id a scene, section or instance of the story has: the ids a stop or end may name. */
function placeIds(story: Story): Set<string> {
  const out = new Set<string>();
  for (const scene of story.scenes) if (scene.id) out.add(scene.id);
  for (const section of story.sections) if (section.id) out.add(section.id);
  return out;
}

function sceneName(story: Story, id: string | null): string {
  if (!id) return "(no scene)";
  const scene = story.scenes.find((s) => s.id === id);
  const section = story.sections.find((s) => s.id === id);
  const title = scene?.title ?? section?.title ?? null;
  return title ? `"${title}" (${id})` : id;
}

const routeName = (route: StoryRoute): string =>
  route.title ? `"${route.title}" (${route.id})` : String(route.id);

function routeOf(
  story: Story,
  id: string | undefined,
): StoryRoute | StoryOpRefusal {
  const wanted = id ?? story.defaultRoute;
  const route = story.routes.find((r) => r.id === wanted);
  if (!route)
    return refuse(
      "unknown-route",
      wanted
        ? `The story has no route ${wanted}.`
        : "The story has no default route.",
    );
  return route;
}

function checkNewId(
  ctx: Ctx,
  id: unknown,
  what: string,
): StoryOpRefusal | null {
  if (typeof id !== "string" || !STORY_ID.test(id))
    return refuse(
      "invalid-id",
      `${what} id ${String(id)} is not an id: a lower-case letter, then up to 63 lower-case letters, digits and hyphens.`,
    );
  // DG-462: the ids a slides-only story's first envelope writes are taken too.
  if (ctx.ids.has(id) || firstEnvelopeIds(ctx.story).includes(id))
    return refuse(
      "duplicate-id",
      `The id ${id} is already used in this story.`,
    );
  return null;
}

// ---------------------------------------------------------------------------------------------
// Text positions and edits

interface Edit {
  from: number;
  to: number;
  insert: string;
}

function applyEdits(
  text: string,
  edits: Edit[],
  preview?: string,
): StoryOpSuccess {
  const sorted = [...edits].sort((a, b) => a.from - b.from || a.to - b.to);
  let out = "";
  let at = 0;
  let delta = 0;
  let first = -1;
  let last = -1;
  for (const edit of sorted) {
    if (edit.from < at) throw new Error("Story operation edits overlap.");
    out += text.slice(at, edit.from) + edit.insert;
    if (first === -1) first = edit.from + delta;
    delta += edit.insert.length - (edit.to - edit.from);
    last = edit.to + delta;
    at = edit.to;
  }
  out += text.slice(at);
  const result: StoryOpSuccess =
    out === text
      ? { ok: true, text, changed: null }
      : { ok: true, text: out, changed: { from: first, to: last } };
  if (preview !== undefined) result.preview = preview;
  return result;
}

const lineStart = (text: string, offset: number): number =>
  text.lastIndexOf("\n", offset - 1) + 1;

function lineEndAfter(text: string, offset: number): number {
  const lf = text.indexOf("\n", offset);
  return lf === -1 ? text.length : lf + 1;
}

const lineNumber = (text: string, offset: number): number =>
  text.slice(0, offset).split("\n").length;

function rangeOf(node: unknown): [number, number] | null {
  const range = (node as { range?: [number, number, number] } | null)?.range;
  return range ? [range[0], range[1]] : null;
}

/** The absolute offset of a front-matter offset. */
const abs = (ctx: Ctx, offset: number): number => ctx.front.start + offset;

/** The end of a node's last content line, including its line break. */
function contentEnd(ctx: Ctx, startAbs: number, endOffset: number): number {
  let end = abs(ctx, endOffset);
  while (end > startAbs && /\s/.test(ctx.text[end - 1]!)) end -= 1;
  return lineEndAfter(ctx.text, end - 1);
}

/** The whole lines of a block sequence item, from its `- ` line to its last content line. */
function itemSpan(ctx: Ctx, item: YamlNode): { from: number; to: number } {
  const range = rangeOf(item)!;
  const from = lineStart(ctx.text, abs(ctx, range[0]));
  return { from, to: contentEnd(ctx, abs(ctx, range[0]), range[1]) };
}

/** The whole lines of a block map pair, from its key line to the end of its value. */
function pairSpan(ctx: Ctx, pair: Pair): { from: number; to: number } {
  const keyRange = rangeOf(pair.key)!;
  const valueRange = rangeOf(pair.value) ?? keyRange;
  const from = lineStart(ctx.text, abs(ctx, keyRange[0]));
  return { from, to: contentEnd(ctx, abs(ctx, keyRange[0]), valueRange[1]) };
}

const columnOf = (ctx: Ctx, absOffset: number): number =>
  absOffset - lineStart(ctx.text, absOffset);

const isFlow = (node: unknown): boolean =>
  Boolean((node as { flow?: boolean } | null)?.flow);

// ---------------------------------------------------------------------------------------------
// Writing YAML values

const RESERVED = /^(?:true|false|null|~|yes|no|on|off)$/i;
const PLAIN_ID = /^[a-z][a-z0-9-]*$/;
const PLAIN_REF = /^[A-Za-z0-9][A-Za-z0-9._/:#?=&%~+-]*$/;

/** An id or enum, plain unless YAML would read it as something else. */
function idValue(value: string): string {
  return PLAIN_ID.test(value) && !RESERVED.test(value)
    ? value
    : JSON.stringify(value);
}

/** A reference, plain when it reads back as the same string. */
function refValue(value: string): string {
  return PLAIN_REF.test(value) &&
    !RESERVED.test(value) &&
    !Number.isFinite(Number(value)) &&
    !/:$/.test(value) &&
    !value.includes(": ")
    ? value
    : JSON.stringify(value);
}

/** Text, always double-quoted (a JSON string is a YAML double-quoted scalar). */
const textValue = (value: string): string => JSON.stringify(value);

type Line = [key: string, value: string] | [key: string, list: string[]];

/** A block map as a list item: `- k: v` at `dash` spaces, nested id lists in block style. */
function blockItem(lines: Line[], dash: number, eol: string): string {
  const pad = " ".repeat(dash);
  const keyPad = " ".repeat(dash + 2);
  let out = "";
  lines.forEach(([key, value], index) => {
    const lead = index === 0 ? `${pad}- ` : keyPad;
    if (Array.isArray(value)) {
      out += `${lead}${key}:${eol}`;
      for (const entry of value) out += `${keyPad}${INDENT}- ${entry}${eol}`;
    } else out += `${lead}${key}: ${value}${eol}`;
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Envelope edits

/** The pair of a key in the envelope, its value a block sequence of maps; null when missing. */
function envelopeList(
  ctx: Ctx,
  key: string,
): { pair: Pair; seq: YAMLSeq } | null | StoryOpRefusal {
  const pair = pairOf(ctx.envelope!, key);
  if (!pair) return null;
  if (!isSeq(pair.value) || isFlow(pair.value) || !pair.value.items.length)
    return refuse(
      "unsupported-style",
      `The story's ${key} are not a block list; write them one per line before changing them here.`,
      ctx.front.lineOf(rangeOf(pair.key)![0]),
    );
  return { pair, seq: pair.value };
}

/** An edit appending a block map item to the envelope list `key`, adding the key when missing. */
function appendToEnvelopeList(
  ctx: Ctx,
  key: string,
  lines: Line[],
): Edit | StoryOpRefusal {
  if (!ctx.envelope || isFlow(ctx.envelope))
    return refuse(
      "unsupported-style",
      "The story envelope is not a block map; write it one key per line first.",
    );
  const list = envelopeList(ctx, key);
  if (list && "ok" in list) return list;
  if (list) {
    const items = list.seq.items as YamlNode[];
    const last = items[items.length - 1]!;
    const dash =
      columnOf(ctx, lineStart(ctx.text, abs(ctx, rangeOf(last)![0]))) +
      leadingSpaces(ctx, last);
    const at = itemSpan(ctx, last).to;
    return { from: at, to: at, insert: blockItem(lines, dash, ctx.eol) };
  }
  // A new key, placed in the grammar's order among the keys present.
  const pairs = ctx.envelope.items as Pair[];
  const first = pairs[0];
  const keyColumn = first
    ? columnOf(ctx, abs(ctx, rangeOf(first.key)![0]))
    : columnOf(ctx, abs(ctx, rangeOf(ctx.storyPair!.key)![0])) + 2;
  const block = `${" ".repeat(keyColumn)}${key}:${ctx.eol}${blockItem(lines, keyColumn + 2, ctx.eol)}`;
  const rank = STORY_KEY_ORDER.indexOf(key);
  const before = pairs.find((p) => STORY_KEY_ORDER.indexOf(keyOf(p)) > rank);
  if (before) {
    const at = pairSpan(ctx, before).from;
    return { from: at, to: at, insert: block };
  }
  const tail = pairs[pairs.length - 1];
  const at = tail ? pairSpan(ctx, tail).to : pairSpan(ctx, ctx.storyPair!).to;
  return { from: at, to: at, insert: block };
}

/** The spaces between a sequence item's line start and its `-`. */
function leadingSpaces(ctx: Ctx, item: YamlNode): number {
  const start = abs(ctx, rangeOf(item)![0]);
  const from = lineStart(ctx.text, start);
  const line = ctx.text.slice(from, start);
  return line.length - line.trimStart().length - columnOf(ctx, from);
}

/** The map element of an envelope list with this id. */
function elementOf(ctx: Ctx, key: string, id: string): YAMLMap | null {
  if (!ctx.envelope) return null;
  const pair = pairOf(ctx.envelope, key);
  if (!pair || !isSeq(pair.value)) return null;
  for (const item of pair.value.items) {
    if (!isMap(item)) continue;
    const idPair = pairOf(item, "id");
    if (idPair && isScalar(idPair.value) && idPair.value.value === id)
      return item;
  }
  return null;
}

/** An edit setting a scalar key of a block element map; inserted after `after` keys when missing. */
function setScalar(
  ctx: Ctx,
  map: YAMLMap,
  key: string,
  value: string,
  after: readonly string[],
): Edit | StoryOpRefusal {
  const pair = pairOf(map, key);
  if (pair && isScalar(pair.value)) {
    const range = rangeOf(pair.value)!;
    return { from: abs(ctx, range[0]), to: abs(ctx, range[1]), insert: value };
  }
  if (pair || isFlow(map))
    return refuse(
      "unsupported-style",
      `The ${key} here is not written as a plain value on its own line.`,
      ctx.front.lineOf(rangeOf(map)![0]),
    );
  const pairs = map.items as Pair[];
  const anchor =
    [...pairs].reverse().find((p) => after.includes(keyOf(p))) ??
    pairs[pairs.length - 1]!;
  const at = pairSpan(ctx, anchor).to;
  const column = columnOf(ctx, abs(ctx, rangeOf(pairs[0]!.key)![0]));
  return {
    from: at,
    to: at,
    insert: `${" ".repeat(column)}${key}: ${value}${ctx.eol}`,
  };
}

/** An edit removing a key's lines from a block element map; null when the key is absent. */
function removeKey(
  ctx: Ctx,
  map: YAMLMap,
  key: string,
): Edit | StoryOpRefusal | null {
  const pair = pairOf(map, key);
  if (!pair) return null;
  if (isFlow(map))
    return refuse(
      "unsupported-style",
      `The ${key} here is inside a one-line map; write the element one key per line first.`,
      ctx.front.lineOf(rangeOf(map)![0]),
    );
  const span = pairSpan(ctx, pair);
  return { from: span.from, to: span.to, insert: "" };
}

/** An edit rewriting an id list (`stops`, `scenes`, `details`) to `values`, in its own style. */
function setIdList(
  ctx: Ctx,
  map: YAMLMap,
  key: string,
  values: readonly string[],
): Edit | StoryOpRefusal {
  const pair = pairOf(map, key);
  const written = values.map(idValue);
  if (
    pair &&
    !isFlow(map) &&
    (pair.value === null ||
      (isScalar(pair.value) && pair.value.value === null)) &&
    rangeOf(pair.key)
  ) {
    // `key:` with nothing under it: the ids go under the key line, one per line.
    const keyAbs = abs(ctx, rangeOf(pair.key)![0]);
    const at = lineEndAfter(ctx.text, keyAbs);
    if (!written.length) return { from: at, to: at, insert: "" };
    const pad = " ".repeat(columnOf(ctx, keyAbs) + 2);
    const lead = ctx.text[at - 1] === "\n" ? "" : ctx.eol;
    return {
      from: at,
      to: at,
      insert: lead + written.map((id) => `${pad}- ${id}${ctx.eol}`).join(""),
    };
  }
  if (!pair || !isSeq(pair.value))
    return refuse(
      "unsupported-style",
      `The ${key} here is not a list of ids.`,
      ctx.front.lineOf(rangeOf(map)![0]),
    );
  const seq = pair.value;
  const range = rangeOf(seq)!;
  if (isFlow(seq) || !seq.items.length) {
    // `[a, b]` or `[]`: rewrite the brackets in place.
    const from = abs(ctx, range[0]);
    let to = abs(ctx, range[1]);
    while (to > from && /\s/.test(ctx.text[to - 1]!)) to -= 1;
    if (isFlow(seq) || written.length === 0)
      return { from, to, insert: `[${written.join(", ")}]` };
    return refuse("unsupported-style", `The ${key} here cannot be extended.`);
  }
  const items = seq.items as YamlNode[];
  const firstItem = items[0]!;
  const from = itemSpan(ctx, firstItem).from;
  const to = itemSpan(ctx, items[items.length - 1]!).to;
  if (!written.length) {
    // An empty block list becomes `key: []` on the key line.
    const keyEnd = abs(ctx, rangeOf(pair.key)![1]);
    const colon = ctx.text.indexOf(":", keyEnd);
    return { from: colon + 1, to, insert: ` []${ctx.eol}` };
  }
  const pad = " ".repeat(columnOf(ctx, from) + leadingSpaces(ctx, firstItem));
  return {
    from,
    to,
    insert: written.map((id) => `${pad}- ${id}${ctx.eol}`).join(""),
  };
}

// ---------------------------------------------------------------------------------------------
// The envelope of a slides-only story

/**
 * The source with an envelope: unchanged when it has one, else the implicit route written as
 * the explicit default route at the end of the front matter.
 */
function withEnvelope(
  text: string,
  options: EnvelopeOptions,
): { text: string; edit: Edit | null } | StoryOpRefusal {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  if (ctx.storyPair) {
    if (!ctx.envelope || isFlow(ctx.envelope))
      return refuse(
        "unsupported-style",
        "The story envelope is not a block map; write it one key per line first.",
        ctx.front.lineOf(rangeOf(ctx.storyPair.key)![0]),
      );
    return { text, edit: null };
  }
  const title = options.defaultRouteTitle ?? "Main";
  if (!title.trim() || /[\r\n]/.test(title))
    return refuse("invalid-value", "A route title is one line of text.");
  // DG-462: the hidden slides lose `hidden=true` and go on a route of their own.
  const backup = backupRoute(text, ctx.slides, ctx.ids);
  if (!backup.ok) return refuse(backup.reason, backup.message, backup.line);
  const route = ctx.story.routes[0]!;
  const eol = ctx.eol;
  const block =
    `story:${eol}${INDENT}routes:${eol}` +
    blockItem(
      [
        ["id", DEFAULT_ROUTE_ID],
        ["title", textValue(title)],
        ["default", "true"],
        ["stops", route.stops.map(idValue)],
      ],
      4,
      eol,
    ) +
    (backup.stops.length
      ? blockItem(
          [
            ["id", BACKUP_ROUTE_ID],
            ["title", textValue(BACKUP_ROUTE_TITLE)],
            ["stops", backup.stops.map(idValue)],
          ],
          4,
          eol,
        )
      : "");
  const at = ctx.front.start + ctx.front.source.length;
  const written = applyEdits(text, [
    { from: at, to: at, insert: block },
    ...backup.edits,
  ]);
  // One splice from the end of the front matter to the last header it changed (input offsets).
  const to = written.changed!.to - (written.text.length - text.length);
  const edit = {
    from: at,
    to,
    insert: written.text.slice(at, written.changed!.to),
  };
  return { text: written.text, edit };
}

/** Runs `inner` on the source with an envelope and reports both edits as one result. */
function onEnvelope(
  text: string,
  options: EnvelopeOptions,
  inner: (ctx: Ctx) => StoryOpResult,
): StoryOpResult {
  const prepared = withEnvelope(text, options);
  if ("ok" in prepared) return prepared;
  const ctx = read(prepared.text);
  if ("ok" in ctx) return ctx;
  const result = inner(ctx);
  if (!result.ok || !prepared.edit) return result;
  // Merge the two spans: the envelope's insertion and the operation's edits.
  const envelopeFrom = prepared.edit.from;
  const envelopeTo = envelopeFrom + prepared.edit.insert.length;
  if (!result.changed)
    return { ...result, changed: { from: envelopeFrom, to: envelopeTo } };
  // The envelope's end in the operation's text: moved by the operation's edits before it
  // (DG-462: the envelope edit reaches the slide headers, past the operation's own edits).
  const { from, to } = result.changed;
  const shift = result.text.length - prepared.text.length;
  const end =
    envelopeTo <= from
      ? envelopeTo
      : envelopeTo >= to - shift
        ? envelopeTo + shift
        : to;
  const changed = { from: Math.min(envelopeFrom, from), to: Math.max(end, to) };
  return { ...result, changed };
}

// ---------------------------------------------------------------------------------------------
// Slide blocks in the body

interface SlideBlock {
  id: string | null;
  /** Start of the `--- {…}` header line. */
  from: number;
  /** End of the slide's last non-blank line, its line break excluded. */
  contentEnd: number;
  /** Start of the next header line, or the end of the text. */
  to: number;
}

function slideBlocks(ctx: Ctx): SlideBlock[] {
  const text = ctx.text;
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i++)
    if (text[i] === "\n") starts.push(i + 1);
  const heads = ctx.slides.map((slide) => ({
    id: slide.attributes?.id ?? null,
    from: starts[slide.line - 1] ?? 0,
  }));
  return heads.map((head, index) => {
    const to = heads[index + 1]?.from ?? text.length;
    let end = to;
    while (end > head.from && /\s/.test(text[end - 1]!)) end -= 1;
    return { id: head.id, from: head.from, contentEnd: end, to };
  });
}

function slideText(
  ctx: Ctx,
  scene: Extract<NewScene, { kind: "slide" }>,
): string {
  const header = `--- {#${scene.id} layout=${scene.layout}}`;
  if (!scene.title) return header;
  return scene.titleSlot
    ? `${header}${ctx.eol}::slot{name=${scene.titleSlot}}${ctx.eol}${scene.title}`
    : `${header}${ctx.eol}# ${scene.title}`;
}

/** The edit placing a new slide block after the block of `afterId` (first when null). */
function insertSlideBlock(
  ctx: Ctx,
  content: string,
  afterId: string | null,
): Edit {
  const blocks = slideBlocks(ctx);
  const eol = ctx.eol;
  const index =
    afterId === null ? -1 : blocks.findIndex((b) => b.id === afterId);
  const next = blocks[index + 1];
  if (next)
    return { from: next.from, to: next.from, insert: `${content}${eol}${eol}` };
  const last = blocks[blocks.length - 1];
  if (last)
    return {
      from: last.contentEnd,
      to: last.contentEnd,
      insert: `${eol}${eol}${content}`,
    };
  // No slides yet: after the front matter, a blank line between.
  const text = ctx.text;
  const lead = text.endsWith("\n") ? "" : eol;
  return {
    from: text.length,
    to: text.length,
    insert: `${lead}${eol}${content}${eol}`,
  };
}

// ---------------------------------------------------------------------------------------------
// Scenes

function validateScene(ctx: Ctx, scene: NewScene): StoryOpRefusal | null {
  if (!scene || typeof scene !== "object")
    return refuse("invalid-value", "Name the scene to insert.");
  const bad = checkNewId(ctx, scene.id, "The new scene's");
  if (bad) return bad;
  if (
    scene.title !== undefined &&
    (typeof scene.title !== "string" || /[\r\n]/.test(scene.title))
  )
    return refuse("invalid-value", "A scene title is one line of text.");
  if (scene.kind === "slide") {
    if (typeof scene.layout !== "string" || !LAYOUT_NAME.test(scene.layout))
      return refuse(
        "invalid-value",
        `${String(scene.layout)} is not a layout name.`,
      );
    if (
      scene.titleSlot !== undefined &&
      (typeof scene.titleSlot !== "string" ||
        !LAYOUT_NAME.test(scene.titleSlot))
    )
      return refuse(
        "invalid-value",
        `${String(scene.titleSlot)} is not a region name.`,
      );
    return null;
  }
  if (scene.kind !== "asset")
    return refuse(
      "invalid-value",
      "A scene is a new slide or an existing asset.",
    );
  if ((scene.type as string) === "video")
    return refuse(
      "provisional-type",
      "Video scenes are not available yet: how a video is stored is still being decided.",
    );
  if (!ASSET_TYPES.includes(scene.type))
    return refuse(
      "invalid-value",
      `${String(scene.type)} is not an asset scene type.`,
    );
  if (
    typeof scene.ref !== "string" ||
    !scene.ref.trim() ||
    /[\s]/.test(scene.ref)
  )
    return refuse(
      "invalid-value",
      "An asset scene needs the asset's reference.",
    );
  if (
    scene.lens !== undefined &&
    (scene.type !== "diagram" || !["technical", "visual"].includes(scene.lens))
  )
    return refuse(
      "invalid-value",
      "Only a diagram scene takes a lens: technical or visual.",
    );
  if (
    scene.alt !== undefined &&
    (scene.type !== "image" || /[\r\n]/.test(scene.alt))
  )
    return refuse(
      "invalid-value",
      "Only an image scene takes alt text, one line.",
    );
  if (scene.fallback !== undefined && /[\r\n]/.test(scene.fallback))
    return refuse("invalid-value", "A fallback is one line of text.");
  if (scene.type === "demo" && !scene.fallback?.trim())
    return refuse(
      "invalid-value",
      "A demo scene needs a static fallback: what the audience sees when the demo cannot be shown.",
    );
  return null;
}

function assetLines(scene: Extract<NewScene, { kind: "asset" }>): Line[] {
  const lines: Line[] = [
    ["type", scene.type],
    ["id", idValue(scene.id)],
  ];
  if (scene.title !== undefined) lines.push(["title", textValue(scene.title)]);
  lines.push(["ref", refValue(scene.ref)]);
  if (scene.lens !== undefined) lines.push(["lens", scene.lens]);
  if (scene.alt !== undefined) lines.push(["alt", textValue(scene.alt)]);
  if (scene.fallback !== undefined)
    lines.push(["fallback", textValue(scene.fallback)]);
  return lines;
}

/**
 * Inserts a new slide, or an existing asset as a full-stage scene, after scene `after` on a
 * route (the default route when none is named). The asset is never copied: the scene holds its
 * reference. A new slide goes into the body after the nearest slide before it on the route.
 */
export function insertScene(
  text: string,
  args: InsertSceneArgs,
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const bad = validateScene(ctx, args?.scene);
  if (bad) return bad;
  if (args.section !== undefined) return insertSceneInSection(ctx, args);
  const route = routeOf(ctx.story, args.route);
  if ("ok" in route) return route;
  const after = args.after ?? null;
  if (after !== null && !route.stops.includes(after))
    return refuse(
      "not-on-route",
      `${after} is not a stop of route ${route.id}.`,
    );
  const scene = args.scene;

  if (!ctx.story.envelope && scene.kind === "slide") {
    // The implicit route is the body order: the slide goes after its predecessor's block.
    const content = slideText(ctx, scene);
    return applyEdits(text, [insertSlideBlock(ctx, content, after)]);
  }
  return onEnvelope(text, args, (env) => {
    const target = env.story.routes.find((r) => r.id === route.id)!;
    const map = elementOf(env, "routes", route.id!);
    if (!map)
      return refuse("unknown-route", `The story has no route ${route.id}.`);
    const position = after === null ? 0 : target.stops.indexOf(after) + 1;
    const stops = [...target.stops];
    stops.splice(position, 0, scene.id);
    const edits: (Edit | StoryOpRefusal)[] = [
      setIdList(env, map, "stops", stops),
    ];
    if (scene.kind === "slide") {
      // The body place: after the nearest slide before it on the route.
      const slideIds = new Set(env.slides.map((s) => s.attributes?.id));
      const before = target.stops
        .slice(0, position)
        .reverse()
        .find((id) => slideIds.has(id));
      edits.push(insertSlideBlock(env, slideText(env, scene), before ?? null));
    } else edits.push(appendToEnvelopeList(env, "scenes", assetLines(scene)));
    const refused = edits.find((e): e is StoryOpRefusal => "ok" in e);
    return refused ?? applyEdits(env.text, edits as Edit[]);
  });
}

/**
 * `insertScene` into an owned section (DG-411): the id goes into the section's `scenes` after
 * `after` (first when null); the continuation joins it to its neighbours, so the section stays one
 * connected set (L-501). A new slide's block goes after the nearest slide before it in the
 * continuation, else before the nearest slide after it, else at the end of the body.
 */
function insertSceneInSection(ctx: Ctx, args: InsertSceneArgs): StoryOpResult {
  const id = args.section;
  if (typeof id !== "string" || !id)
    return refuse("invalid-value", "Name the section the scene joins.");
  if (args.route !== undefined)
    return refuse(
      "invalid-value",
      "A scene joins a route or a section, not both: give route or section.",
    );
  const section = ctx.story.sections.find((s) => s.id === id);
  if (!section)
    return refuse("unknown-section", `The story has no section ${id}.`);
  if (section.kind !== "owned")
    return refuse(
      "invalid-value",
      `${id} is a shared section: its scenes come from its source. Make it a copy (makeSectionCopy) to add scenes here.`,
      section.line ?? undefined,
    );
  const map = elementOf(ctx, "sections", id);
  if (!map)
    return refuse(
      "unknown-section",
      `Section ${id} has no id to address.`,
      section.line ?? undefined,
    );
  const after = args.after ?? null;
  if (after !== null && !section.scenes.includes(after))
    return refuse(
      "invalid-value",
      `${after} is not one of the scenes of section ${id}.`,
    );
  const scene = args.scene;
  const position = after === null ? 0 : section.scenes.indexOf(after) + 1;
  const members = [...section.scenes];
  members.splice(position, 0, scene.id);
  const edits: (Edit | StoryOpRefusal)[] = [
    setIdList(ctx, map, "scenes", members),
  ];
  if (scene.kind === "slide") {
    const blocks = slideBlocks(ctx);
    const inBody = new Set(blocks.map((b) => b.id));
    const before = section.scenes
      .slice(0, position)
      .reverse()
      .find((m) => inBody.has(m));
    const next = section.scenes.slice(position).find((m) => inBody.has(m));
    const content = slideText(ctx, scene);
    const nextBlock = blocks.find((b) => b.id === next);
    const last = blocks[blocks.length - 1];
    edits.push(
      before !== undefined
        ? insertSlideBlock(ctx, content, before)
        : nextBlock
          ? {
              from: nextBlock.from,
              to: nextBlock.from,
              insert: `${content}${ctx.eol}${ctx.eol}`,
            }
          : last
            ? {
                from: last.contentEnd,
                to: last.contentEnd,
                insert: `${ctx.eol}${ctx.eol}${content}`,
              }
            : insertSlideBlock(ctx, content, null),
    );
  } else edits.push(appendToEnvelopeList(ctx, "scenes", assetLines(scene)));
  const refused = edits.find((e): e is StoryOpRefusal => "ok" in e);
  return refused ?? applyEdits(ctx.text, edits as Edit[]);
}

/**
 * Removes a scene: a slide's block from the body, or an asset scene's entry, plus its place in
 * every route, section and slide-scene entry, and (unless `connections: "keep"`) the connections
 * that start or end at it. Refused while a shared section maps an exit to it, or when it is the
 * last stop of a route.
 */
export function removeScene(
  text: string,
  args: RemoveSceneArgs,
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const id = args?.id;
  const scene = ctx.story.scenes.find((s) => s.id === id);
  if (!scene || !id)
    return refuse("unknown-scene", `The story has no scene ${String(id)}.`);
  const edits: (Edit | StoryOpRefusal | null)[] = [];
  if (scene.type === "slide") {
    const blocks = slideBlocks(ctx);
    const index = blocks.findIndex((b) => b.id === id);
    const block = blocks[index]!;
    const previous = blocks[index - 1];
    edits.push(
      index === blocks.length - 1 && previous
        ? { from: previous.contentEnd, to: block.contentEnd, insert: "" }
        : { from: block.from, to: block.to, insert: "" },
    );
  }
  if (!ctx.story.envelope) {
    if (
      ctx.story.routes[0]!.stops.length === 1 &&
      ctx.story.routes[0]!.stops[0] === id
    )
      return refuse(
        "last-stop",
        `${id} is the last stop of the story's route.`,
      );
    return applyEdits(text, edits as Edit[]);
  }
  for (const section of ctx.story.sections)
    if (section.exits.some((exit) => exit.to === id))
      return refuse(
        "in-use",
        `Section ${section.id} maps an exit to ${id}; change that first.`,
      );
  for (const route of ctx.story.routes) {
    const onStops = route.stops.includes(id);
    const onOptional = route.optional.includes(id);
    if (!onStops && !onOptional) continue;
    const stops = route.stops.filter((stop) => stop !== id);
    if (!stops.length)
      return refuse(
        "last-stop",
        `${id} is the last stop of route ${route.id}.`,
      );
    const map = elementOf(ctx, "routes", route.id!);
    if (!map)
      return refuse(
        "unknown-route",
        `Route ${String(route.id)} has no id to address.`,
      );
    if (onStops) edits.push(setIdList(ctx, map, "stops", stops));
    if (onOptional)
      edits.push(
        optionalEdit(
          ctx,
          map,
          route.optional.filter((stop) => stop !== id),
        ),
      );
  }
  const layout = layoutRemoval(ctx, id);
  if ("ok" in layout) return layout;
  edits.push(...layout);
  for (const section of ctx.story.sections) {
    if (section.kind !== "owned") continue;
    const map = elementOf(ctx, "sections", section.id!);
    for (const key of ["scenes", "details"] as const)
      if (map && section[key].includes(id))
        edits.push(
          setIdList(
            ctx,
            map,
            key,
            section[key].filter((m) => m !== id),
          ),
        );
  }
  const removed: YamlNode[] = [];
  const entry = ctx.envelope && pairOf(ctx.envelope, "scenes");
  if (entry && isSeq(entry.value))
    for (const item of entry.value.items)
      if (
        isMap(item) &&
        isScalar(pairOf(item, "id")?.value) &&
        pairOf(item, "id")!.value &&
        (pairOf(item, "id")!.value as { value: unknown }).value === id
      )
        removed.push(item as YamlNode);
  if (args.connections !== "keep")
    for (const connection of ctx.story.connections)
      if (connection.from === id || connection.to === id) {
        const map = connection.id
          ? elementOf(ctx, "connections", connection.id)
          : null;
        if (!map)
          return refuse(
            "in-use",
            `A connection without an id touches ${id}; remove it by hand.`,
            connection.line ?? undefined,
          );
        removed.push(map as YamlNode);
      }
  const removal = removeItems(ctx, removed);
  if ("ok" in removal) return removal;
  edits.push(...removal);
  const refused = edits.find(
    (e): e is StoryOpRefusal => e !== null && "ok" in e,
  );
  return (
    refused ??
    applyEdits(
      text,
      edits.filter((e): e is Edit => e !== null),
    )
  );
}

/** Edits removing items of envelope lists; a list left empty loses its key. */
function removeItems(ctx: Ctx, items: YamlNode[]): Edit[] | StoryOpRefusal {
  const edits: Edit[] = [];
  for (const key of STORY_KEY_ORDER) {
    const pair = ctx.envelope && pairOf(ctx.envelope, key);
    if (!pair || !isSeq(pair.value)) continue;
    const all = pair.value.items as YamlNode[];
    const gone = all.filter((item) => items.includes(item));
    if (!gone.length) continue;
    if (isFlow(pair.value))
      return refuse(
        "unsupported-style",
        `The story's ${key} are a one-line list; write them one per line first.`,
      );
    if (gone.length === all.length) {
      const span = pairSpan(ctx, pair);
      edits.push({ from: span.from, to: span.to, insert: "" });
      continue;
    }
    for (const item of gone) {
      const span = itemSpan(ctx, item);
      edits.push({ from: span.from, to: span.to, insert: "" });
    }
  }
  return edits;
}

// ---------------------------------------------------------------------------------------------
// Routes

function routeArrow(story: Story, stops: readonly string[]): string {
  return stops.length
    ? stops.map((s) => sceneName(story, s)).join(" → ")
    : "(no stops)";
}

/**
 * Moves a stop of a route to index `to` (a drop onto a route slot). On the implicit route of a
 * slides-only story the slide's block moves in the body; otherwise only the route's `stops`
 * change. The result's `preview` names the change.
 */
export function moveStop(text: string, args: MoveStopArgs): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const route = routeOf(ctx.story, args?.route);
  if ("ok" in route) return route;
  const from = route.stops.indexOf(args.stop);
  if (from === -1)
    return refuse(
      "not-on-route",
      `${String(args.stop)} is not a stop of route ${route.id}.`,
    );
  if (
    !Number.isInteger(args.to) ||
    args.to < 0 ||
    args.to >= route.stops.length
  )
    return refuse(
      "out-of-range",
      `Route ${route.id} has stops 0 to ${route.stops.length - 1}.`,
    );
  const stops = route.stops.filter((_, index) => index !== from);
  stops.splice(args.to, 0, args.stop);
  const story = ctx.story;
  const name = sceneName(story, args.stop);
  if (from === args.to)
    return applyEdits(
      text,
      [],
      `Route ${routeName(route)}: ${name} stays at stop ${from + 1}; nothing changes.`,
    );
  const prev = stops[args.to - 1];
  const next = stops[args.to + 1];
  const place = [
    prev ? `after ${sceneName(story, prev)}` : "first",
    next ? `before ${sceneName(story, next)}` : "last",
  ].join(", ");
  const preview =
    `Route ${routeName(route)}: ${name} moves from stop ${from + 1} to stop ${args.to + 1} (${place}). ` +
    `Before: ${routeArrow(story, route.stops)}. After: ${routeArrow(story, stops)}.` +
    (route.implicit
      ? " The slide moves in the source order."
      : " Connections are unchanged.");
  if (!route.implicit) {
    const map = elementOf(ctx, "routes", route.id!);
    if (!map)
      return refuse(
        "unknown-route",
        `Route ${String(route.id)} has no id to address.`,
      );
    const edit = setIdList(ctx, map, "stops", stops);
    return "ok" in edit ? edit : applyEdits(text, [edit], preview);
  }
  // Implicit route: permute the slide blocks' content, the gaps between them stay in place.
  const blocks = slideBlocks(ctx);
  const moving = blocks.find((b) => b.id === args.stop)!;
  const rest = blocks.filter((b) => b !== moving);
  const anchor = next
    ? rest.findIndex((b) => b.id === next)
    : rest.findIndex((b) => b.id === prev) + 1;
  const order = [...rest];
  order.splice(anchor, 0, moving);
  const first = blocks[0]!;
  let body = "";
  blocks.forEach((slot, index) => {
    const block = order[index]!;
    body +=
      text.slice(block.from, block.contentEnd) +
      text.slice(slot.contentEnd, slot.to);
  });
  return applyEdits(
    text,
    [{ from: first.from, to: text.length, insert: body }],
    preview,
  );
}

function checkStops(ctx: Ctx, stops: readonly string[]): StoryOpRefusal | null {
  const places = placeIds(ctx.story);
  for (const stop of stops)
    if (typeof stop !== "string" || !places.has(stop))
      return refuse(
        "unknown-scene",
        `The story has no scene, section or instance ${String(stop)}.`,
      );
  return null;
}

/** Edits making `routeId` the only default route; none when it already is. */
function defaultEdits(ctx: Ctx, routeId: string): (Edit | StoryOpRefusal)[] {
  const edits: (Edit | StoryOpRefusal)[] = [];
  for (const route of ctx.story.routes) {
    if (route.id === routeId || !route.default) continue;
    const map = elementOf(ctx, "routes", route.id!);
    if (!map)
      return [
        refuse(
          "unknown-route",
          `Route ${String(route.id)} has no id to address.`,
        ),
      ];
    const edit = removeKey(ctx, map, "default");
    if (edit) edits.push(edit);
  }
  const map = elementOf(ctx, "routes", routeId);
  if (!map)
    return [refuse("unknown-route", `The story has no route ${routeId}.`)];
  const target = ctx.story.routes.find((r) => r.id === routeId)!;
  if (!target.default)
    edits.push(
      setScalar(ctx, map, "default", "true", ["id", "title", "audience"]),
    );
  return edits;
}

/** Creates a named route at the end of the route list; `default: true` also moves the default. */
export function createRoute(
  text: string,
  args: CreateRouteArgs,
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const bad = checkNewId(ctx, args?.id, "The new route's");
  if (bad) return bad;
  if (
    typeof args.title !== "string" ||
    !args.title.trim() ||
    /[\r\n]/.test(args.title)
  )
    return refuse("invalid-value", "A route needs a title, one line of text.");
  if (
    args.audience !== undefined &&
    (typeof args.audience !== "string" || /[\r\n]/.test(args.audience))
  )
    return refuse("invalid-value", "A route's audience is one line of text.");
  if (!Array.isArray(args.stops) || !args.stops.length)
    return refuse("invalid-value", "A route needs at least one stop.");
  const badStop = checkStops(ctx, args.stops);
  if (badStop) return badStop;
  if (new Set(args.stops).size !== args.stops.length)
    return refuse("invalid-value", "A route visits each stop once.");
  const optional = args.optional ?? [];
  if (
    !Array.isArray(optional) ||
    optional.some((id) => !args.stops.includes(id))
  )
    return refuse(
      "not-on-route",
      "Every optional stop must be one of the route's stops.",
    );
  return onEnvelope(text, args, (env) => {
    const lines: Line[] = [
      ["id", idValue(args.id)],
      ["title", textValue(args.title)],
    ];
    if (args.audience !== undefined)
      lines.push(["audience", textValue(args.audience)]);
    if (args.default) lines.push(["default", "true"]);
    lines.push(["stops", args.stops.map(idValue)]);
    if (optional.length)
      lines.push(["optional", inStopOrder(args.stops, optional).map(idValue)]);
    const edits: (Edit | StoryOpRefusal)[] = [
      appendToEnvelopeList(env, "routes", lines),
    ];
    if (args.default)
      for (const route of env.story.routes) {
        if (!route.default) continue;
        const map = elementOf(env, "routes", route.id!);
        const edit = map ? removeKey(env, map, "default") : null;
        if (edit) edits.push(edit);
      }
    const refused = edits.find((e): e is StoryOpRefusal => "ok" in e);
    return refused ?? applyEdits(env.text, edits as Edit[]);
  });
}

function namedRoute(
  ctx: Ctx,
  id: string,
): { route: StoryRoute; map: YAMLMap } | StoryOpRefusal {
  const route = ctx.story.routes.find((r) => r.id === id);
  if (!route)
    return refuse("unknown-route", `The story has no route ${String(id)}.`);
  if (route.implicit)
    return refuse(
      "implicit-route",
      "A slides-only story's route is its visible slides in order; create a named route to edit its stops.",
    );
  const map = elementOf(ctx, "routes", id);
  if (!map) return refuse("unknown-route", `Route ${id} has no id to address.`);
  return { route, map };
}

/** Adds a stop to a named route at index `at` (the end when omitted); a route visits each stop once. */
export function addStop(
  text: string,
  args: { route: string; stop: string; at?: number },
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const found = namedRoute(ctx, args?.route);
  if ("ok" in found) return found;
  const badStop = checkStops(ctx, [args.stop]);
  if (badStop) return badStop;
  if (found.route.stops.includes(args.stop))
    return refuse(
      "already-on-route",
      `${args.stop} is already a stop of route ${args.route}; move it instead.`,
    );
  const stops = [...found.route.stops];
  const at = args.at ?? stops.length;
  if (!Number.isInteger(at) || at < 0 || at > stops.length)
    return refuse(
      "out-of-range",
      `Route ${args.route} takes a stop at 0 to ${stops.length}.`,
    );
  stops.splice(at, 0, args.stop);
  const edit = setIdList(ctx, found.map, "stops", stops);
  return "ok" in edit ? edit : applyEdits(text, [edit]);
}

/** Removes a stop (its first occurrence) from a named route; a route keeps at least one stop. */
export function removeStop(
  text: string,
  args: { route: string; stop: string },
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const found = namedRoute(ctx, args?.route);
  if ("ok" in found) return found;
  const index = found.route.stops.indexOf(args.stop);
  if (index === -1)
    return refuse(
      "not-on-route",
      `${String(args.stop)} is not a stop of route ${args.route}.`,
    );
  if (found.route.stops.length === 1)
    return refuse(
      "last-stop",
      `${args.stop} is the last stop of route ${args.route}.`,
    );
  const stops = found.route.stops.filter((_, i) => i !== index);
  const edit = setIdList(ctx, found.map, "stops", stops);
  if ("ok" in edit) return edit;
  // A removed stop is no longer optional either.
  const optional = found.route.optional.includes(args.stop)
    ? optionalEdit(
        ctx,
        found.map,
        found.route.optional.filter((id) => id !== args.stop),
      )
    : null;
  if (optional && "ok" in optional) return optional;
  return applyEdits(text, optional ? [edit, optional] : [edit]);
}

/** Makes a route the default (the author's main path); the old default loses its flag line. */
export function setDefaultRoute(
  text: string,
  args: { route: string },
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const route = ctx.story.routes.find((r) => r.id === args?.route);
  if (!route)
    return refuse(
      "unknown-route",
      `The story has no route ${String(args?.route)}.`,
    );
  if (route.implicit) return applyEdits(text, []);
  const edits = defaultEdits(ctx, route.id!);
  const refused = edits.find((e): e is StoryOpRefusal => "ok" in e);
  return refused ?? applyEdits(text, edits as Edit[]);
}

/**
 * DG-360: renames a route (its `title`; the id and stops keep their bytes). A slides-only story's
 * implicit route is renamed by writing it as the explicit default route with that title.
 */
export function renameRoute(
  text: string,
  args: { route: string; title: string },
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const title = typeof args?.title === "string" ? args.title.trim() : "";
  if (!title || /[\r\n]/.test(title))
    return refuse("invalid-value", "A route needs a title, one line of text.");
  const route = ctx.story.routes.find((r) => r.id === args?.route);
  if (!route)
    return refuse(
      "unknown-route",
      `The story has no route ${String(args?.route)}.`,
    );
  const preview = `Route ${routeName(route)} is renamed "${title}".`;
  if (route.implicit) {
    // Only a slides-only story has an implicit route: it gets an envelope holding that route,
    // now titled, as its explicit default.
    const result = onEnvelope(text, { defaultRouteTitle: title }, (env) =>
      applyEdits(env.text, []),
    );
    return result.ok ? { ...result, preview } : result;
  }
  const found = namedRoute(ctx, route.id!);
  if ("ok" in found) return found;
  const edit = setScalar(ctx, found.map, "title", textValue(title), ["id"]);
  return "ok" in edit ? edit : applyEdits(text, [edit], preview);
}

/**
 * DG-361: sets or removes a route's `audience` (who the route is for); the id, title and stops
 * keep their bytes. null or an empty text removes the key. A slides-only story's implicit route
 * has no audience to set: it is refused until the story has a route of its own.
 */
export function setRouteAudience(
  text: string,
  args: { route: string; audience: string | null },
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const raw = args?.audience ?? "";
  if (typeof raw !== "string" || /[\r\n]/.test(raw))
    return refuse("invalid-value", "A route's audience is one line of text.");
  const audience = raw.trim();
  const route = ctx.story.routes.find((r) => r.id === args?.route);
  if (!route)
    return refuse(
      "unknown-route",
      `The story has no route ${String(args?.route)}.`,
    );
  if (route.implicit)
    return refuse(
      "implicit-route",
      "A slides-only story's route has no audience; create a route first.",
    );
  const found = namedRoute(ctx, route.id!);
  if ("ok" in found) return found;
  const old = route.audience ? `"${route.audience}"` : "no audience";
  const preview = `Route ${routeName(route)}: the audience changes from ${old} to ${audience ? `"${audience}"` : "no audience"}.`;
  if (!audience) {
    const edit = removeKey(ctx, found.map, "audience");
    if (edit && "ok" in edit) return edit;
    return applyEdits(text, edit ? [edit] : [], preview);
  }
  if (route.audience === audience) return applyEdits(text, [], preview);
  const edit = setScalar(ctx, found.map, "audience", textValue(audience), [
    "id",
    "title",
  ]);
  return "ok" in edit ? edit : applyEdits(text, [edit], preview);
}

/**
 * DG-360 (owner decision 2026-11-19, "Scenes stay"): deletes a route. Only the route's entry
 * goes; its scenes, connections and layout stay, and a scene no other route reaches is the
 * warning L-405. The main (default) route is refused until another route is made main.
 */
export function deleteRoute(
  text: string,
  args: { route: string },
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const found = namedRoute(ctx, args?.route);
  if ("ok" in found) return found;
  const { route, map } = found;
  if (route.default || route.id === ctx.story.defaultRoute)
    return refuse(
      "in-use",
      `Route ${routeName(route)} is the main route; make another route main before deleting it.`,
    );
  const removal = removeItems(ctx, [map as YamlNode]);
  if ("ok" in removal) return removal;
  return applyEdits(
    text,
    removal,
    `Route ${routeName(route)} is deleted; its scenes stay in the story.`,
  );
}

// ---------------------------------------------------------------------------------------------
// Essential and optional stops (owner decision S21): a route's `optional` lists the stops a
// presenter may skip, in the route's stop order; every other stop is essential.

/** `ids` in the order of `stops`; ids that are not stops (L-411) keep their order at the end. */
function inStopOrder(
  stops: readonly string[],
  ids: Iterable<string>,
): string[] {
  const rank = (id: string): number => {
    const index = stops.indexOf(id);
    return index === -1 ? Number.POSITIVE_INFINITY : index;
  };
  return [...new Set(ids)].sort((a, b) => rank(a) - rank(b));
}

/**
 * An edit writing a route's `optional` list: rewritten in its own style when present, removed
 * when it empties, else added after `stops` in the style of `stops`. Null when nothing changes.
 */
function optionalEdit(
  ctx: Ctx,
  map: YAMLMap,
  optional: readonly string[],
): Edit | StoryOpRefusal | null {
  const pair = pairOf(map, "optional");
  if (!optional.length) return removeKey(ctx, map, "optional");
  if (pair && isSeq(pair.value))
    return setIdList(ctx, map, "optional", optional);
  if (isFlow(map))
    return refuse(
      "unsupported-style",
      "This route is a one-line map; write it one key per line before marking its stops.",
      ctx.front.lineOf(rangeOf(map)![0]),
    );
  const stopsPair = pairOf(map, "stops");
  if (!stopsPair || !isSeq(stopsPair.value))
    return refuse("unsupported-style", "This route's stops are not a list.");
  const column = columnOf(
    ctx,
    abs(ctx, rangeOf((map.items[0] as Pair).key)![0]),
  );
  const pad = " ".repeat(column);
  const written = optional.map(idValue);
  const stopItems = stopsPair.value.items as YamlNode[];
  let block: string;
  if (isFlow(stopsPair.value) || !stopItems.length)
    block = `${pad}optional: [${written.join(", ")}]${ctx.eol}`;
  else {
    const first = itemSpan(ctx, stopItems[0]!).from;
    const itemPad = " ".repeat(
      columnOf(ctx, first) + leadingSpaces(ctx, stopItems[0]!),
    );
    block =
      `${pad}optional:${ctx.eol}` +
      written.map((id) => `${itemPad}- ${id}${ctx.eol}`).join("");
  }
  // An `optional:` with no value is replaced; otherwise the key goes after `stops`.
  if (pair) {
    const span = pairSpan(ctx, pair);
    return { from: span.from, to: span.to, insert: block };
  }
  const at = pairSpan(ctx, stopsPair).to;
  return { from: at, to: at, insert: block };
}

function markStop(
  text: string,
  args: { route: string; stop: string },
  optional: boolean,
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const found = namedRoute(ctx, args?.route);
  if ("ok" in found) return found;
  const { route, map } = found;
  const listed = route.optional.includes(args.stop);
  if (!route.stops.includes(args.stop) && !(listed && !optional))
    return refuse(
      "not-on-route",
      `${String(args.stop)} is not a stop of route ${args.route}.`,
    );
  if (listed === optional) return applyEdits(text, []);
  const next = optional
    ? inStopOrder(route.stops, [...route.optional, args.stop])
    : route.optional.filter((id) => id !== args.stop);
  const edit = optionalEdit(ctx, map, next);
  if (edit && "ok" in edit) return edit;
  return applyEdits(text, edit ? [edit] : []);
}

/** Marks a stop of a named route optional: a presenter may skip it. */
export function markStopOptional(
  text: string,
  args: { route: string; stop: string },
): StoryOpResult {
  return markStop(text, args, true);
}

/** Marks a stop of a named route essential again (the default for every stop). */
export function markStopEssential(
  text: string,
  args: { route: string; stop: string },
): StoryOpResult {
  return markStop(text, args, false);
}

// ---------------------------------------------------------------------------------------------
// Layout (owner decision P14): the envelope's `layout` maps an id to its canvas position. Not
// topology; a move writes only that entry.

const numberValue = (value: number): string =>
  Object.is(value, -0) ? "0" : String(value);
const positionValue = (x: number, y: number): string =>
  `{x: ${numberValue(x)}, y: ${numberValue(y)}}`;

function layoutEdits(
  ctx: Ctx,
  id: string,
  x: number,
  y: number,
): Edit[] | StoryOpRefusal {
  const envelope = ctx.envelope!;
  const pairs = envelope.items as Pair[];
  const keyColumn = columnOf(ctx, abs(ctx, rangeOf(pairs[0]!.key)![0]));
  const pair = pairOf(envelope, "layout");
  const line = (column: number): string =>
    `${" ".repeat(column)}${idValue(id)}: ${positionValue(x, y)}${ctx.eol}`;
  const fresh = (column: number): string =>
    `${" ".repeat(column)}layout:${ctx.eol}${line(column + 2)}`;
  if (!pair) {
    const at = pairSpan(ctx, pairs[pairs.length - 1]!).to;
    return [{ from: at, to: at, insert: fresh(keyColumn) }];
  }
  const value = pair.value;
  const empty =
    value === null ||
    value === undefined ||
    (isScalar(value) && value.value === null) ||
    (isMap(value) && !value.items.length);
  if (empty) {
    const span = pairSpan(ctx, pair);
    const column = columnOf(ctx, abs(ctx, rangeOf(pair.key)![0]));
    return [{ from: span.from, to: span.to, insert: fresh(column) }];
  }
  if (!isMap(value) || isFlow(value))
    return refuse(
      "unsupported-style",
      "The story's layout is not a map written one entry per line; write it so before moving a card.",
      ctx.front.lineOf(rangeOf(pair.key)![0]),
    );
  const entries = value.items as Pair[];
  const entryColumn = columnOf(ctx, abs(ctx, rangeOf(entries[0]!.key)![0]));
  const entry = entries.find((p) => keyOf(p) === id);
  if (!entry) {
    const at = pairSpan(ctx, entries[entries.length - 1]!).to;
    return [{ from: at, to: at, insert: line(entryColumn) }];
  }
  // A position written as a map keeps its form: only the two numbers change.
  const position = entry.value;
  if (isMap(position)) {
    const xPair = pairOf(position, "x");
    const yPair = pairOf(position, "y");
    if (isScalar(xPair?.value) && isScalar(yPair?.value)) {
      const edit = (node: YamlNode, number: number): Edit => {
        const range = rangeOf(node)!;
        return {
          from: abs(ctx, range[0]),
          to: abs(ctx, range[1]),
          insert: numberValue(number),
        };
      };
      // A value already equal keeps its bytes (`10.0` stays `10.0` for 10).
      return [
        ...(xPair!.value.value === x ? [] : [edit(xPair!.value, x)]),
        ...(yPair!.value.value === y ? [] : [edit(yPair!.value, y)]),
      ];
    }
  }
  const span = pairSpan(ctx, entry);
  return [
    {
      from: span.from,
      to: span.to,
      insert: line(columnOf(ctx, abs(ctx, rangeOf(entry.key)![0]))),
    },
  ];
}

/** Edits removing an id's layout entry (the key goes with its last entry); none without one. */
function layoutRemoval(ctx: Ctx, id: string): Edit[] | StoryOpRefusal {
  const pair = ctx.envelope && pairOf(ctx.envelope, "layout");
  if (!pair || !isMap(pair.value)) return [];
  const entries = pair.value.items as Pair[];
  const entry = entries.find((p) => keyOf(p) === id);
  if (!entry) return [];
  if (isFlow(pair.value))
    return refuse(
      "unsupported-style",
      "The story's layout is a one-line map; write it one entry per line first.",
      ctx.front.lineOf(rangeOf(pair.key)![0]),
    );
  const span = pairSpan(ctx, entries.length === 1 ? pair : entry);
  return [{ from: span.from, to: span.to, insert: "" }];
}

/**
 * Moves a card on the studio canvas: writes the position of one scene, section or instance in the
 * envelope's `layout`, adding the key at the end of the envelope when it is missing. Topology,
 * routes and every other position keep their bytes.
 */
export function layoutMove(text: string, args: LayoutMoveArgs): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const id = args?.id;
  if (typeof id !== "string" || !placeIds(ctx.story).has(id))
    return refuse(
      "unknown-scene",
      `The story has no scene, section or instance ${String(id)}.`,
    );
  const { x, y } = args;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  )
    return refuse(
      "invalid-value",
      "A position is two finite numbers, x and y, in map units.",
    );
  return onEnvelope(text, args, (env) => {
    const edits = layoutEdits(env, id, x, y);
    return "ok" in edits ? edits : applyEdits(env.text, edits);
  });
}

/**
 * Renames a scene or an owned section (the studio outline's Rename): a slide's `#` title line in
 * its block (added after the header when the slide has none), or the `title` of an envelope scene
 * or section. Ids, topology and every other line keep their bytes.
 */
export function renameScene(
  text: string,
  args: RenameSceneArgs,
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const id = args?.id;
  const title = typeof args?.title === "string" ? args.title.trim() : "";
  if (!title || /[\r\n]/.test(title))
    return refuse("invalid-value", "A title is one line of text, not empty.");
  const scene = ctx.story.scenes.find((s) => s.id === id);
  const section = ctx.story.sections.find((s) => s.id === id);
  if (typeof id !== "string" || (!scene && !section))
    return refuse(
      "unknown-scene",
      `The story has no scene or section ${String(id)}.`,
    );
  const preview = `${sceneName(ctx.story, id)} is renamed "${title}".`;
  if (scene?.type === "slide") {
    const block = slideBlocks(ctx).find((b) => b.id === id);
    const slide = ctx.slides.find((s) => s.attributes?.id === id);
    if (!block || !slide)
      return refuse("unknown-scene", `The story has no slide ${id}.`);
    const header = lineEndAfter(text, block.from);
    // The title is the heading the slide parser takes as one: the first top-level `#` outside
    // every region and directive. A `#` line anywhere else (a slot, a fence) is content.
    if (slide.title && slide.title.text) {
      const to = slide.title.textEnd;
      const from = to - slide.title.text.length;
      return applyEdits(text, [{ from, to, insert: title }], preview);
    }
    if (slide.title) {
      const from = text.lastIndexOf("\n", slide.title.textEnd - 1) + 1;
      return applyEdits(
        text,
        [{ from, to: slide.title.textEnd, insert: `# ${title}` }],
        preview,
      );
    }
    const at = header === block.contentEnd ? block.contentEnd : header;
    const insert =
      at === header && text[header - 1] === "\n"
        ? `# ${title}${ctx.eol}`
        : `${ctx.eol}# ${title}`;
    return applyEdits(text, [{ from: at, to: at, insert }], preview);
  }
  if (section?.kind === "linked")
    return refuse(
      "invalid-value",
      `Section ${id} is linked; rename it in its source.`,
    );
  const map = elementOf(ctx, scene ? "scenes" : "sections", id);
  if (!map)
    return refuse("unknown-scene", `Scene ${id} has no entry to rename.`);
  const edit = setScalar(ctx, map, "title", textValue(title), ["type", "id"]);
  return "ok" in edit ? edit : applyEdits(text, [edit], preview);
}

// ---------------------------------------------------------------------------------------------
// Connections

function connectionOf(
  ctx: Ctx,
  id: string,
): { connection: StoryConnection; map: YAMLMap } | StoryOpRefusal {
  const connection = ctx.story.connections.find((c) => c.id === id);
  const map = typeof id === "string" ? elementOf(ctx, "connections", id) : null;
  if (!connection || !map)
    return refuse(
      "unknown-connection",
      `The story has no connection ${String(id)}.`,
    );
  return { connection, map };
}

function describe(
  story: Story,
  c: {
    id: string | null;
    from: string | null;
    to: string | null;
    exit: string | null;
    meaning: StoryMeaning | null;
  },
): string {
  const meaning = c.meaning ? MEANING_NAMES[c.meaning] : "no meaning";
  const end = c.to ? sceneName(story, c.to) : `exit ${String(c.exit)}`;
  return `${meaning} connection ${c.id} from ${sceneName(story, c.from)} to ${end}`;
}

/** Creates a connection; cycles and second continues are allowed and reported by the story stage. */
export function createConnection(
  text: string,
  args: CreateConnectionArgs,
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const bad = checkNewId(ctx, args?.id, "The new connection's");
  if (bad) return bad;
  const badEnds = checkStops(ctx, [args.from, args.to]);
  if (badEnds) return badEnds;
  if (!STORY_MEANINGS.includes(args.meaning))
    return refuse(
      "invalid-value",
      `${String(args.meaning)} is not a meaning: continue, explore or goto.`,
    );
  if (
    args.label !== undefined &&
    (typeof args.label !== "string" || /[\r\n]/.test(args.label))
  )
    return refuse("invalid-value", "A connection label is one line of text.");
  if (
    args.estimate !== undefined &&
    !(typeof args.estimate === "number" && args.estimate > 0)
  )
    return refuse(
      "invalid-value",
      "An estimate is a number of minutes above 0.",
    );
  const preview = `New ${describe(ctx.story, { id: args.id, from: args.from, to: args.to, exit: null, meaning: args.meaning })}${args.label ? `, labelled "${args.label}"` : ""}.`;
  return onEnvelope(text, args, (env) => {
    const lines: Line[] = [
      ["id", idValue(args.id)],
      ["from", idValue(args.from)],
      ["to", idValue(args.to)],
      ["meaning", args.meaning],
    ];
    if (args.label !== undefined) lines.push(["label", textValue(args.label)]);
    if (args.estimate !== undefined)
      lines.push(["estimate", String(args.estimate)]);
    const edit = appendToEnvelopeList(env, "connections", lines);
    return "ok" in edit ? edit : applyEdits(env.text, [edit], preview);
  });
}

/** Points a connection at another scene, section or instance. */
export function retargetConnection(
  text: string,
  args: { id: string; to: string },
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const found = connectionOf(ctx, args?.id);
  if ("ok" in found) return found;
  if (found.connection.exit !== null)
    return refuse(
      "exit-connection",
      `Connection ${args.id} ends in exit ${found.connection.exit}; the section that links it decides where it leads.`,
    );
  const badEnd = checkStops(ctx, [args.to]);
  if (badEnd) return badEnd;
  const c = found.connection;
  const preview =
    c.to === args.to
      ? `${describe(ctx.story, c)} already leads there; nothing changes.`
      : `${describe(ctx.story, c)} will lead to ${sceneName(ctx.story, args.to)} instead.`;
  const edit = setScalar(ctx, found.map, "to", idValue(args.to), ["from"]);
  return "ok" in edit ? edit : applyEdits(text, [edit], preview);
}

/** Sets a connection's label; null or an empty label removes it. */
export function relabelConnection(
  text: string,
  args: { id: string; label: string | null },
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const found = connectionOf(ctx, args?.id);
  if ("ok" in found) return found;
  const label = args.label ?? "";
  if (typeof label !== "string" || /[\r\n]/.test(label))
    return refuse("invalid-value", "A connection label is one line of text.");
  const c = found.connection;
  const old = c.label === null ? "no label" : `"${c.label}"`;
  const preview = `${describe(ctx.story, c)}: the label changes from ${old} to ${label ? `"${label}"` : "no label"}.`;
  if (!label) {
    const edit = removeKey(ctx, found.map, "label");
    if (edit && "ok" in edit) return edit;
    return applyEdits(text, edit ? [edit] : [], preview);
  }
  if (c.label === label) return applyEdits(text, [], preview);
  const edit = setScalar(ctx, found.map, "label", textValue(label), [
    "meaning",
  ]);
  return "ok" in edit ? edit : applyEdits(text, [edit], preview);
}

/** Changes a connection's meaning: Continue, Explore-and-return or Go-to. */
export function setConnectionMeaning(
  text: string,
  args: { id: string; meaning: StoryMeaning },
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const found = connectionOf(ctx, args?.id);
  if ("ok" in found) return found;
  if (!STORY_MEANINGS.includes(args.meaning))
    return refuse(
      "invalid-value",
      `${String(args.meaning)} is not a meaning: continue, explore or goto.`,
    );
  const c = found.connection;
  if (c.meaning === args.meaning)
    return applyEdits(
      text,
      [],
      `${describe(ctx.story, c)} is already ${MEANING_NAMES[args.meaning]}; nothing changes.`,
    );
  const preview = `${describe(ctx.story, c)} becomes ${MEANING_NAMES[args.meaning]}.`;
  const edit = setScalar(ctx, found.map, "meaning", args.meaning, [
    "to",
    "exit",
    "from",
  ]);
  return "ok" in edit ? edit : applyEdits(text, [edit], preview);
}

/** Deletes a connection. */
export function deleteConnection(
  text: string,
  args: { id: string },
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const found = connectionOf(ctx, args?.id);
  if ("ok" in found) return found;
  const removal = removeItems(ctx, [found.map as YamlNode]);
  if ("ok" in removal) return removal;
  return applyEdits(
    text,
    removal,
    `${describe(ctx.story, found.connection)} is removed.`,
  );
}

// ---------------------------------------------------------------------------------------------
// Sections

/** The connections that cross the boundary of a selection: one end inside, one outside. */
export function sectionBoundary(
  text: string,
  members: readonly string[],
): { ok: true; crossing: CrossingLink[] } | StoryOpRefusal {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  return boundaryOf(ctx.story, members);
}

function boundaryOf(
  story: Story,
  members: readonly string[],
): { ok: true; crossing: CrossingLink[] } {
  const inside = new Set(members);
  const crossing: CrossingLink[] = [];
  for (const c of story.connections) {
    if (!c.id || !c.from || !c.to) continue;
    const fromIn = inside.has(c.from);
    const toIn = inside.has(c.to);
    if (fromIn === toIn) continue;
    crossing.push({
      connection: c.id,
      meaning: c.meaning,
      direction: fromIn ? "out" : "in",
      inside: fromIn ? c.from : c.to,
      outside: fromIn ? c.to : c.from,
    });
  }
  return { ok: true, crossing };
}

/**
 * Groups selected scenes into a new owned section. Every connection that crosses the boundary
 * needs a decision, none is erased: `include` adds its outside scene to the section, `map`
 * moves its inside end to the section itself (`to:` the section for a link in, `from:` the
 * section for a link out), `leave` keeps it exactly as written. Routes are unchanged.
 */
export function createSection(
  text: string,
  args: CreateSectionArgs,
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const bad = checkNewId(ctx, args?.id, "The new section's");
  if (bad) return bad;
  if (
    typeof args.title !== "string" ||
    !args.title.trim() ||
    /[\r\n]/.test(args.title)
  )
    return refuse(
      "invalid-value",
      "A section needs a title, one line of text.",
    );
  if (!Array.isArray(args.members) || !args.members.length)
    return refuse(
      "invalid-value",
      "Select at least one scene for the section.",
    );
  const exits = args.exits ?? [STORY_COMPLETION_EXIT];
  if (!exits.every((name) => typeof name === "string" && STORY_ID.test(name)))
    return refuse(
      "invalid-value",
      "An exit name is a lower-case word such as done.",
    );
  const decisions = args.crossing ?? {};
  const sceneIds = new Set(ctx.story.scenes.map((s) => s.id));
  const grouped = new Map<string, string>();
  for (const section of ctx.story.sections)
    for (const member of [...section.scenes, ...section.details])
      grouped.set(member, String(section.id));
  const members = [...args.members];
  const first = boundaryOf(ctx.story, members);
  for (const link of first.crossing)
    if (
      decisions[link.connection] === "include" &&
      !members.includes(link.outside)
    )
      members.push(link.outside);
  for (const member of members) {
    if (!sceneIds.has(member))
      return refuse(
        "unknown-scene",
        `The story has no scene ${String(member)}.`,
      );
    if (grouped.has(member))
      return refuse(
        "in-section",
        `${member} already belongs to section ${grouped.get(member)}.`,
      );
  }
  if (new Set(members).size !== members.length)
    return refuse("invalid-value", "A scene is selected twice.");
  const { crossing } = boundaryOf(ctx.story, members);
  const undecided = crossing.filter(
    (link) => !["map", "leave"].includes(decisions[link.connection] ?? ""),
  );
  if (undecided.length)
    return refuse(
      "undecided-crossing",
      `Decide for each crossing connection whether to include, map or leave it out: ${undecided.map((l) => l.connection).join(", ")}.`,
    );
  return onEnvelope(text, args, (env) => {
    const edits: (Edit | StoryOpRefusal)[] = [
      appendToEnvelopeList(env, "sections", [
        ["id", idValue(args.id)],
        ["title", textValue(args.title)],
        ["scenes", members.map(idValue)],
        ["exits", exits.map(idValue)],
      ]),
    ];
    for (const link of crossing) {
      if (decisions[link.connection] !== "map") continue;
      const map = elementOf(env, "connections", link.connection)!;
      edits.push(
        setScalar(
          env,
          map,
          link.direction === "in" ? "to" : "from",
          idValue(args.id),
          [],
        ),
      );
    }
    const refused = edits.find((e): e is StoryOpRefusal => "ok" in e);
    return refused ?? applyEdits(env.text, edits as Edit[]);
  });
}

/**
 * Undoes a grouping (the studio map's Ungroup): takes an owned section's block and its layout
 * entry out and puts its scenes back where the section stood. In every route that stops at the
 * section, the section's stop becomes its continuation scenes in order (an optional section's
 * scenes become optional); its details stay scenes of the story, reached as before. Refused for a
 * shared section (removeSection takes an instance out), for a section inside another section,
 * and while a connection, an exit or another section's exit still names it, so nothing it leaves
 * behind dangles.
 */
export function ungroupSection(
  text: string,
  args: UngroupSectionArgs,
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const id = args?.id;
  if (typeof id !== "string" || !id)
    return refuse("invalid-value", "An id names the section to ungroup.");
  const section = ctx.story.sections.find((s) => s.id === id);
  if (!section)
    return refuse("unknown-scene", `The story has no section ${id}.`);
  if (section.kind !== "owned")
    return refuse(
      "invalid-value",
      `${id} is a shared section; take it out with removeSection.`,
    );
  const outer = ctx.story.sections.find(
    (s) => s.kind === "owned" && [...s.scenes, ...s.details].includes(id),
  );
  if (outer)
    return refuse(
      "in-section",
      `${id} is part of section ${outer.id}; ungroup that section first.`,
    );
  const members = new Set([...section.scenes, ...section.details]);
  for (const c of ctx.story.connections) {
    if (c.from === id || c.to === id)
      return refuse(
        "in-use",
        `Connection ${c.id ?? "(no id)"} leads to or from section ${id}; point it at a scene first.`,
        c.line ?? undefined,
      );
    if (c.exit !== null && c.from !== null && members.has(c.from))
      return refuse(
        "exit-connection",
        `Connection ${c.id ?? "(no id)"} ends in an exit of section ${id}; change it first.`,
        c.line ?? undefined,
      );
  }
  for (const other of ctx.story.sections)
    if (other.exits.some((exit) => exit.to === id))
      return refuse(
        "in-use",
        `Section ${other.id} maps an exit to ${id}; change that first.`,
      );
  const edits: (Edit | StoryOpRefusal | null)[] = [];
  for (const route of ctx.story.routes) {
    const onStops = route.stops.includes(id);
    const onOptional = route.optional.includes(id);
    if (!onStops && !onOptional) continue;
    const map = elementOf(ctx, "routes", route.id!);
    if (!map)
      return refuse(
        "unknown-route",
        `Route ${String(route.id)} has no id to address.`,
      );
    const taken = new Set(route.stops.filter((stop) => stop !== id));
    const back = section.scenes.filter((scene) => !taken.has(scene));
    const stops = route.stops.flatMap((stop) => (stop === id ? back : [stop]));
    if (!stops.length)
      return refuse(
        "last-stop",
        `${id} is the last stop of route ${route.id}.`,
      );
    if (onStops) edits.push(setIdList(ctx, map, "stops", stops));
    if (onOptional)
      edits.push(
        optionalEdit(
          ctx,
          map,
          inStopOrder(
            stops,
            route.optional.flatMap((stop) => (stop === id ? back : [stop])),
          ),
        ),
      );
  }
  const layout = layoutRemoval(ctx, id);
  if ("ok" in layout) return layout;
  edits.push(...layout);
  const block = elementOf(ctx, "sections", id);
  if (!block)
    return refuse("unknown-scene", `Section ${id} has no block to remove.`);
  const removal = removeItems(ctx, [block as YamlNode]);
  if ("ok" in removal) return removal;
  edits.push(...removal);
  const refused = edits.find(
    (e): e is StoryOpRefusal => e !== null && "ok" in e,
  );
  return (
    refused ??
    applyEdits(
      text,
      edits.filter((e): e is Edit => e !== null),
    )
  );
}

// ---------------------------------------------------------------------------------------------
// One entry point for replay (the studio's command log, the DG-227 MCP `operations`)

/** Applies one operation by name: the form an MCP client or a replayed studio session sends. */
export function applyStoryOperation(
  text: string,
  operation: StoryOperation,
): StoryOpResult {
  if (!operation || typeof operation !== "object")
    return refuse(
      "unknown-operation",
      "An operation is an object with an op name.",
    );
  const { op, ...args } = operation as { op: string } & Record<string, unknown>;
  // Own names only: an inherited name (`toString`, `constructor`, `__proto__`) is not an operation.
  const run = Object.hasOwn(OPERATIONS, op) ? OPERATIONS[op] : undefined;
  if (!run)
    return refuse(
      "unknown-operation",
      `${String(op)} is not a story operation.`,
    );
  return run(text, args);
}

/** Applies operations in order; the first refusal stops the run and is returned with its index. */
export function applyStoryOperations(
  text: string,
  operations: readonly StoryOperation[],
):
  | (StoryOpSuccess & { previews: string[] })
  | (StoryOpRefusal & { index: number }) {
  let current = text;
  const previews: string[] = [];
  for (const [index, operation] of operations.entries()) {
    const result = applyStoryOperation(current, operation);
    if (!result.ok) return { ...result, index };
    if (result.preview !== undefined) previews.push(result.preview);
    current = result.text;
  }
  return applyEditsSummary(text, current, previews);
}

function applyEditsSummary(
  before: string,
  after: string,
  previews: string[],
): StoryOpSuccess & { previews: string[] } {
  if (before === after)
    return { ok: true, text: before, changed: null, previews };
  let from = 0;
  while (from < before.length && before[from] === after[from]) from += 1;
  let tail = 0;
  while (
    tail < before.length - from &&
    tail < after.length - from &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail += 1;
  return {
    ok: true,
    text: after,
    changed: { from, to: after.length - tail },
    previews,
  };
}

/** The preview of an operation without applying it: the same text the result carries. */
export function previewStoryOperation(
  text: string,
  operation: StoryOperation,
): { ok: true; preview: string | null } | StoryOpRefusal {
  const result = applyStoryOperation(text, operation);
  return result.ok ? { ok: true, preview: result.preview ?? null } : result;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the table dispatches validated objects
const OPERATIONS: Record<string, (text: string, args: any) => StoryOpResult> = {
  insertScene,
  removeScene,
  moveStop,
  createConnection,
  retargetConnection,
  relabelConnection,
  setConnectionMeaning,
  deleteConnection,
  createRoute,
  addStop,
  removeStop,
  setDefaultRoute,
  renameRoute,
  setRouteAudience,
  deleteRoute,
  markStopOptional,
  markStopEssential,
  layoutMove,
  renameScene,
  createSection,
  ungroupSection,
};

/** Line-span summary of a run, for the dispatch module's own `applyStoryOperations`. */
export const summarizeStoryChange = applyEditsSummary;

/** The names `applyStoryOperation` accepts. */
export const STORY_OPERATIONS = Object.freeze(Object.keys(OPERATIONS));

/** The 1-based line of an offset, for callers that report a changed span as lines. */
export const storyLineOf = lineNumber;
