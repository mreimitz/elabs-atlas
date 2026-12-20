/**
 * Scene operations (DG-293 milestone 2 and the chooser, concept §14 "Authoring parity"): edit a
 * native scene's reader explanation, presenter notes, static fallback and entry state, give a
 * slide scene its reader explanation, insert an empty owned section, and place an Atlas asset
 * inside a slide as a DG-224 reference. Same contract as `story-ops.ts`: text in, text out, a
 * span-scoped splice keyed by ids, a typed refusal otherwise; everything outside the edited lines
 * keeps its bytes. Pure TypeScript, React free and I/O free.
 *
 * This module depends on `story-ops.ts` for its public types only, and `story-ops.ts` never
 * imports it: the dispatch module registers `SCENE_OPERATIONS` beside `story-ops`'s own table.
 * The few text helpers it needs (reading the source, splicing, setting a key of an element map,
 * writing the envelope of a slides-only story) follow `story-ops.ts` byte for byte in what they
 * write; they are private there, so this module keeps its own copy.
 *
 * Keys and their order (docs/story-envelope.md §4): a scene entry is written `type`, `id`,
 * `title`, its entry keys, then `explanation`, `notes`, `fallback`, then `beats`. A slide's entry
 * takes only `type`, `id` and `explanation`: its notes and fallback live in the slide body, and
 * clearing its explanation removes an entry that then says nothing. Text values are written
 * double-quoted (a JSON string is a YAML double-quoted scalar), so a value with line breaks stays
 * on one line. Setting a value to what it already is writes nothing.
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
  backupRoute,
  compileStory,
  firstEnvelopeIds,
  storyFrontMatter,
} from "../../../server/managed/story-envelope.mjs";
import type {
  Story,
  StoryFrontMatter,
  StoryRoute,
  StoryScene,
} from "../../../server/managed/story-envelope.mjs";
import { storyIdsOf } from "../../../server/managed/story-ids.mjs";
import type {
  EnvelopeOptions,
  StoryOpRefusal,
  StoryOpRefusalReason,
  StoryOpResult,
  StoryOpSuccess,
} from "./story-ops";

// ---------------------------------------------------------------------------------------------
// Arguments

export interface SetSceneTextArgs {
  /** The scene: an envelope scene, or a slide scene for `setSceneExplanation`. */
  id: string;
}

export interface SetSceneExplanationArgs
  extends SetSceneTextArgs, EnvelopeOptions {
  /** The reader explanation; null or blank removes it. */
  explanation: string | null;
}

export interface SetSceneNotesArgs extends SetSceneTextArgs {
  /** Presenter notes; null or blank removes them. */
  notes: string | null;
}

export interface SetSceneFallbackArgs extends SetSceneTextArgs {
  /** The static fallback, one line; null or blank removes it (refused for a demo, L-409). */
  fallback: string | null;
}

/**
 * The entry state of a native scene: where it opens, never the asset's content. Each type takes
 * its own key and refuses the others.
 */
export interface SetSceneEntryArgs extends SetSceneTextArgs {
  /** A diagram scene's lens. */
  lens?: "technical" | "visual";
  /** An image scene's alt text, one line; null removes it. */
  alt?: string | null;
  /** A document excerpt's heading id (`#section:<heading>`); null shows the whole document. */
  heading?: string | null;
  /** A demo scene's address: a web address or an Atlas reference. */
  ref?: string;
  /** DG-622: how a demo scene opens: `frame` (inside the story, the default) or `tab`. */
  open?: "frame" | "tab";
}

export interface InsertSectionArgs extends EnvelopeOptions {
  /** The new section's id (the caller's; `se-` by convention). */
  id: string;
  /** Its title, one line. */
  title: string;
  /** The stop the section follows on the route; null puts it first. */
  after: string | null;
  /** The route; the default route when omitted. */
  route?: string;
}

/** The DG-224 directives an asset is placed inside a slide with. */
export type SlideAssetDirective = "diagram" | "include";

export interface InsertSlideAssetArgs {
  /** The slide scene the asset goes into. */
  slide: string;
  /** `diagram` for a diagram or component, `include` for a document (DG-224). */
  directive: SlideAssetDirective;
  /** The asset's reference, `ws/<document id>`. */
  ref: string;
}

export type SceneOperation =
  | ({ op: "setSceneExplanation" } & SetSceneExplanationArgs)
  | ({ op: "setSceneNotes" } & SetSceneNotesArgs)
  | ({ op: "setSceneFallback" } & SetSceneFallbackArgs)
  | ({ op: "setSceneEntry" } & SetSceneEntryArgs)
  | ({ op: "insertSection" } & InsertSectionArgs)
  | ({ op: "insertSlideAsset" } & InsertSlideAssetArgs);

// ---------------------------------------------------------------------------------------------
// Reading (as story-ops.ts reads)

const STORY_KEY_ORDER = [
  "scenes",
  "sections",
  "connections",
  "routes",
  "layout",
];
const BRACE_ID = /\{#([a-z][a-z0-9-]{0,63})/g;
const INDENT = "  ";

/** The keys a scene's text keys follow, in the grammar's order (story-envelope.md §4). */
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
  "open",
];
const AFTER: Record<"explanation" | "notes" | "fallback", readonly string[]> = {
  explanation: ENTRY_KEYS,
  notes: [...ENTRY_KEYS, "explanation"],
  fallback: [...ENTRY_KEYS, "explanation", "notes"],
};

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

interface Edit {
  from: number;
  to: number;
  insert: string;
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

function applyEdits(text: string, edits: Edit[]): StoryOpSuccess {
  const sorted = [...edits].sort((a, b) => a.from - b.from || a.to - b.to);
  let out = "";
  let at = 0;
  let delta = 0;
  let first = -1;
  let last = -1;
  for (const edit of sorted) {
    if (edit.from < at) throw new Error("Scene operation edits overlap.");
    out += text.slice(at, edit.from) + edit.insert;
    if (first === -1) first = edit.from + delta;
    delta += edit.insert.length - (edit.to - edit.from);
    last = edit.to + delta;
    at = edit.to;
  }
  out += text.slice(at);
  return out === text
    ? { ok: true, text, changed: null }
    : { ok: true, text: out, changed: { from: first, to: last } };
}

const unchanged = (text: string): StoryOpSuccess => ({
  ok: true,
  text,
  changed: null,
});

const lineStart = (text: string, offset: number): number =>
  text.lastIndexOf("\n", offset - 1) + 1;

function lineEndAfter(text: string, offset: number): number {
  const lf = text.indexOf("\n", offset);
  return lf === -1 ? text.length : lf + 1;
}

function rangeOf(node: unknown): [number, number] | null {
  const range = (node as { range?: [number, number, number] } | null)?.range;
  return range ? [range[0], range[1]] : null;
}

const abs = (ctx: Ctx, offset: number): number => ctx.front.start + offset;

function contentEnd(ctx: Ctx, startAbs: number, endOffset: number): number {
  let end = abs(ctx, endOffset);
  while (end > startAbs && /\s/.test(ctx.text[end - 1]!)) end -= 1;
  return lineEndAfter(ctx.text, end - 1);
}

function itemSpan(ctx: Ctx, item: YamlNode): { from: number; to: number } {
  const range = rangeOf(item)!;
  const from = lineStart(ctx.text, abs(ctx, range[0]));
  return { from, to: contentEnd(ctx, abs(ctx, range[0]), range[1]) };
}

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

function leadingSpaces(ctx: Ctx, item: YamlNode): number {
  const start = abs(ctx, rangeOf(item)![0]);
  const from = lineStart(ctx.text, start);
  const line = ctx.text.slice(from, start);
  return line.length - line.trimStart().length - columnOf(ctx, from);
}

// ---------------------------------------------------------------------------------------------
// Writing (the grammar story-ops.ts writes)

const RESERVED = /^(?:true|false|null|~|yes|no|on|off)$/i;
const PLAIN_ID = /^[a-z][a-z0-9-]*$/;
const PLAIN_REF = /^[A-Za-z0-9][A-Za-z0-9._/:#?=&%~+-]*$/;

function idValue(value: string): string {
  return PLAIN_ID.test(value) && !RESERVED.test(value)
    ? value
    : JSON.stringify(value);
}

function refValue(value: string): string {
  return PLAIN_REF.test(value) &&
    !RESERVED.test(value) &&
    !Number.isFinite(Number(value)) &&
    !/:$/.test(value) &&
    !value.includes(": ")
    ? value
    : JSON.stringify(value);
}

const textValue = (value: string): string => JSON.stringify(value);

type Line = [key: string, value: string] | [key: string, list: string[]];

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
  const pair = pairOf(ctx.envelope, key);
  if (pair) {
    if (!isSeq(pair.value) || isFlow(pair.value) || !pair.value.items.length)
      return refuse(
        "unsupported-style",
        `The story's ${key} are not a block list; write them one per line before changing them here.`,
        ctx.front.lineOf(rangeOf(pair.key)![0]),
      );
    const items = (pair.value as YAMLSeq).items as YamlNode[];
    const last = items[items.length - 1]!;
    const dash =
      columnOf(ctx, lineStart(ctx.text, abs(ctx, rangeOf(last)![0]))) +
      leadingSpaces(ctx, last);
    const at = itemSpan(ctx, last).to;
    return { from: at, to: at, insert: blockItem(lines, dash, ctx.eol) };
  }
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

/** The envelope list item (a map) with this id, with the list it is in. */
function elementOf(
  ctx: Ctx,
  key: string,
  id: string,
): { map: YAMLMap; seq: YAMLSeq; pair: Pair } | null {
  if (!ctx.envelope) return null;
  const pair = pairOf(ctx.envelope, key);
  if (!pair || !isSeq(pair.value)) return null;
  for (const item of pair.value.items) {
    if (!isMap(item)) continue;
    const idPair = pairOf(item, "id");
    if (idPair && isScalar(idPair.value) && idPair.value.value === id)
      return { map: item, seq: pair.value, pair };
  }
  return null;
}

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

/** Rewrites a route's `stops` to `values`, in its own style (as story-ops.ts's `setIdList`). */
function setStops(
  ctx: Ctx,
  map: YAMLMap,
  values: readonly string[],
): Edit | StoryOpRefusal {
  const pair = pairOf(map, "stops");
  const written = values.map(idValue);
  if (
    pair &&
    (pair.value === null || (isScalar(pair.value) && pair.value.value === null))
  ) {
    // `stops:` with nothing under it (the implicit route of a story with no slides yet): the
    // stops go under the key line, one per line.
    const keyAbs = abs(ctx, rangeOf(pair.key)![0]);
    const at = lineEndAfter(ctx.text, keyAbs);
    const pad = " ".repeat(columnOf(ctx, keyAbs) + 2);
    return {
      from: at,
      to: at,
      insert: written.map((id) => `${pad}- ${id}${ctx.eol}`).join(""),
    };
  }
  if (!pair || !isSeq(pair.value))
    return refuse(
      "unsupported-style",
      "The stops here are not a list of ids.",
      ctx.front.lineOf(rangeOf(map)![0]),
    );
  const seq = pair.value;
  const range = rangeOf(seq)!;
  if (isFlow(seq) || !seq.items.length) {
    const from = abs(ctx, range[0]);
    let to = abs(ctx, range[1]);
    while (to > from && /\s/.test(ctx.text[to - 1]!)) to -= 1;
    return { from, to, insert: `[${written.join(", ")}]` };
  }
  const items = seq.items as YamlNode[];
  const firstItem = items[0]!;
  const from = itemSpan(ctx, firstItem).from;
  const to = itemSpan(ctx, items[items.length - 1]!).to;
  const pad = " ".repeat(columnOf(ctx, from) + leadingSpaces(ctx, firstItem));
  return {
    from,
    to,
    insert: written.map((id) => `${pad}- ${id}${ctx.eol}`).join(""),
  };
}

/**
 * The source with an envelope: unchanged when it has one, else the implicit route written as the
 * explicit default route at the end of the front matter (exactly what story-ops.ts writes).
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

function onEnvelope(
  text: string,
  options: EnvelopeOptions,
  inner: (ctx: Ctx) => StoryOpResult,
): StoryOpResult {
  const prepared = withEnvelope(text, options ?? {});
  if ("ok" in prepared) return prepared;
  const ctx = read(prepared.text);
  if ("ok" in ctx) return ctx;
  const result = inner(ctx);
  if (!result.ok || !prepared.edit) return result;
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

const firstRefusal = (
  edits: (Edit | StoryOpRefusal | null)[],
): StoryOpRefusal | null =>
  edits.find((e): e is StoryOpRefusal => Boolean(e && "ok" in e)) ?? null;

// ---------------------------------------------------------------------------------------------
// Scene text: explanation, notes, fallback

type TextKey = "explanation" | "notes" | "fallback";

/** The value to write, or null to remove the key; a refusal for a value that is not text. */
function textArg(
  value: unknown,
  what: string,
  oneLine: boolean,
): string | null | StoryOpRefusal {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string")
    return refuse("invalid-value", `${what} is text.`);
  if (!value.trim()) return null;
  if (oneLine && /[\r\n]/.test(value))
    return refuse("invalid-value", `${what} is one line of text.`);
  return value;
}

function sceneOf(ctx: Ctx, id: unknown): StoryScene | StoryOpRefusal {
  if (typeof id !== "string" || !id)
    return refuse("unknown-scene", "Name the scene to change.");
  const scene = ctx.story.scenes.find((s) => s.id === id);
  if (!scene) return refuse("unknown-scene", `The story has no scene ${id}.`);
  return scene;
}

/** Sets or removes a text key of an envelope scene's entry. */
function setEntryText(
  ctx: Ctx,
  scene: StoryScene,
  key: TextKey,
  value: string | null,
): StoryOpResult {
  const element = elementOf(ctx, "scenes", scene.id!);
  if (!element)
    return refuse(
      "unknown-scene",
      `The scene ${scene.id} has no entry in the story envelope.`,
    );
  const { map } = element;
  const current = pairOf(map, key);
  const currentValue =
    current && isScalar(current.value) ? current.value.value : undefined;
  if (value === null) {
    if (!current) return unchanged(ctx.text);
    const edit = removeKey(ctx, map, key);
    if (edit && "ok" in edit) return edit;
    return applyEdits(ctx.text, edit ? [edit] : []);
  }
  if (currentValue === value) return unchanged(ctx.text);
  const edit = setScalar(ctx, map, key, textValue(value), AFTER[key]);
  if ("ok" in edit) return edit;
  return applyEdits(ctx.text, [edit]);
}

/**
 * Sets a scene's reader explanation, the text shown beside it when it is read. A slide scene
 * keeps it in its envelope entry (`type: slide`, `id`, `explanation`), which is added when
 * missing and removed with its explanation when it then says nothing else.
 */
export function setSceneExplanation(
  text: string,
  args: SetSceneExplanationArgs,
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const scene = sceneOf(ctx, args?.id);
  if ("ok" in scene) return scene;
  const value = textArg(args.explanation, "An explanation", false);
  if (value && typeof value === "object") return value;
  if (scene.type !== "slide")
    return setEntryText(ctx, scene, "explanation", value);

  if (!ctx.envelope && value === null) return unchanged(text);
  return onEnvelope(text, args, (env) => {
    const element = elementOf(env, "scenes", scene.id!);
    if (!element) {
      if (value === null) return unchanged(env.text);
      const edit = appendToEnvelopeList(env, "scenes", [
        ["type", "slide"],
        ["id", idValue(scene.id!)],
        ["explanation", textValue(value)],
      ]);
      return "ok" in edit ? edit : applyEdits(env.text, [edit]);
    }
    const { map, seq, pair } = element;
    const rest = (map.items as Pair[]).filter(
      (p) => !["type", "id", "explanation"].includes(keyOf(p)),
    );
    if (value === null && !rest.length && !isFlow(map) && !isFlow(seq)) {
      // The entry said only the explanation: it goes with it, and the list with its last item.
      const span =
        seq.items.length === 1
          ? pairSpan(env, pair)
          : itemSpan(env, map as unknown as YamlNode);
      return applyEdits(env.text, [
        { from: span.from, to: span.to, insert: "" },
      ]);
    }
    return setEntryText(
      env,
      env.story.scenes.find((s) => s.id === scene.id)!,
      "explanation",
      value,
    );
  });
}

/** Sets a native scene's presenter notes; a slide's notes are written in the slide. */
export function setSceneNotes(
  text: string,
  args: SetSceneNotesArgs,
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const scene = sceneOf(ctx, args?.id);
  if ("ok" in scene) return scene;
  if (scene.type === "slide")
    return refuse(
      "invalid-value",
      "A slide's notes are written in the slide; edit them in the slide editor.",
    );
  const value = textArg(args.notes, "Notes", false);
  if (value && typeof value === "object") return value;
  return setEntryText(ctx, scene, "notes", value);
}

/** Sets a native scene's static fallback: what the audience sees when it cannot be shown. */
export function setSceneFallback(
  text: string,
  args: SetSceneFallbackArgs,
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const scene = sceneOf(ctx, args?.id);
  if ("ok" in scene) return scene;
  if (scene.type === "slide")
    return refuse(
      "invalid-value",
      "A slide is its own fallback; only other scenes take one.",
    );
  const value = textArg(args.fallback, "A fallback", true);
  if (value && typeof value === "object") return value;
  if (value === null && scene.type === "demo")
    return refuse(
      "invalid-value",
      "A demo scene needs a static fallback: what the audience sees when the demo cannot be shown.",
    );
  return setEntryText(ctx, scene, "fallback", value);
}

// ---------------------------------------------------------------------------------------------
// Entry state

const HEADING = /^[a-z0-9][a-z0-9-]*$/;
const SECTION_MARK = "#section:";

/**
 * Sets where a native scene opens, never what the asset holds: a diagram's lens, an image's alt
 * text, a document excerpt's heading, a demo's address or, DG-622, whether the demo opens in a
 * frame or a new tab (`open`; `frame` removes the key, its default). Each type takes its own
 * key, one per call; a video's keys wait for RS-26 study 7, and an illustration opens at its
 * first beat.
 */
export function setSceneEntry(
  text: string,
  args: SetSceneEntryArgs,
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const scene = sceneOf(ctx, args?.id);
  if ("ok" in scene) return scene;
  if (scene.type === "video")
    return refuse(
      "provisional-type",
      "Video scenes are not available yet: how a video is stored is still being decided.",
    );
  const given = (["lens", "alt", "heading", "ref", "open"] as const).filter(
    (key) => args[key] !== undefined,
  );
  const allowed: Record<string, readonly string[]> = {
    diagram: ["lens"],
    image: ["alt"],
    "document-excerpt": ["heading"],
    demo: ["ref", "open"],
  };
  const keys = allowed[scene.type];
  if (!keys)
    return refuse(
      "invalid-value",
      scene.type === "slide"
        ? "A slide opens as the slide editor shows it; edit it there."
        : "This scene has no entry state to set besides its beats.",
    );
  const own = given.length === 1 && keys.includes(given[0]!) ? given[0]! : null;
  if (!own)
    return refuse(
      "invalid-value",
      keys.length === 1
        ? `A ${scene.type} scene's entry state is its ${keys[0]}.`
        : `A ${scene.type} scene's entry state is its ${keys.join(" or its ")}, one per change.`,
    );
  const element = elementOf(ctx, "scenes", scene.id!);
  if (!element)
    return refuse(
      "unknown-scene",
      `The scene ${scene.id} has no entry in the story envelope.`,
    );
  const { map } = element;
  const currentOf = (key: string): unknown => {
    const pair = pairOf(map, key);
    return pair && isScalar(pair.value) ? pair.value.value : undefined;
  };
  const write = (key: string, value: string, current: unknown) => {
    if (current === value) return unchanged(ctx.text);
    const edit = setScalar(ctx, map, key, value, ENTRY_KEYS);
    return "ok" in edit ? edit : applyEdits(ctx.text, [edit]);
  };

  if (own === "lens") {
    if (args.lens !== "technical" && args.lens !== "visual")
      return refuse(
        "invalid-value",
        "A diagram's lens is technical or visual.",
      );
    return write("lens", args.lens, currentOf("lens"));
  }
  if (own === "alt") {
    const value = textArg(args.alt, "Alt text", true);
    if (value && typeof value === "object") return value;
    if (value === null) {
      const edit = removeKey(ctx, map, "alt");
      if (edit && "ok" in edit) return edit;
      return applyEdits(ctx.text, edit ? [edit] : []);
    }
    return currentOf("alt") === value
      ? unchanged(text)
      : write("alt", textValue(value), undefined);
  }
  if (own === "heading") {
    const heading = args.heading;
    if (
      heading !== null &&
      (typeof heading !== "string" || !HEADING.test(heading))
    )
      return refuse(
        "invalid-value",
        "A heading is the heading's id: lower-case letters, digits and hyphens.",
      );
    const ref = String(currentOf("ref") ?? "");
    const at = ref.indexOf(SECTION_MARK);
    const document = at === -1 ? ref : ref.slice(0, at);
    if (!document || /[\s]/.test(document))
      return refuse(
        "invalid-value",
        "This excerpt's reference is not a document reference.",
      );
    const next =
      heading === null ? document : `${document}${SECTION_MARK}${heading}`;
    return next === ref ? unchanged(text) : write("ref", refValue(next), ref);
  }
  if (own === "open") {
    if (args.open !== "frame" && args.open !== "tab")
      return refuse(
        "invalid-value",
        "A demo opens in a frame or a tab: open is frame or tab.",
      );
    if (args.open === "frame") {
      // Frame is the default: the key goes rather than being written out.
      if (currentOf("open") === undefined) return unchanged(text);
      const edit = removeKey(ctx, map, "open");
      if (edit && "ok" in edit) return edit;
      return applyEdits(ctx.text, edit ? [edit] : []);
    }
    return write("open", "tab", currentOf("open"));
  }
  // A demo's address.
  const ref = args.ref;
  if (typeof ref !== "string" || !ref.trim() || /\s/.test(ref))
    return refuse(
      "invalid-value",
      "A demo's address is a web address or an Atlas reference, without spaces.",
    );
  return currentOf("ref") === ref
    ? unchanged(text)
    : write("ref", refValue(ref), undefined);
}

// ---------------------------------------------------------------------------------------------
// An empty owned section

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

/**
 * Inserts an empty owned section after stop `after` on a route: its id and title, no scenes yet
 * (`scenes: []`) and its completion exit `done`, the named placeholder for where it leads when
 * it ends. The author adds its first scene next.
 */
export function insertSection(
  text: string,
  args: InsertSectionArgs,
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const id = args?.id;
  if (typeof id !== "string" || !STORY_ID.test(id))
    return refuse(
      "invalid-id",
      `The new section's id ${String(id)} is not an id: a lower-case letter, then up to 63 lower-case letters, digits and hyphens.`,
    );
  if (
    ctx.ids.has(id) ||
    ctx.story.sections.some((s) => s.id === id) ||
    firstEnvelopeIds(ctx.story).includes(id) // DG-462
  )
    return refuse(
      "duplicate-id",
      `The id ${id} is already used in this story.`,
    );
  if (
    typeof args.title !== "string" ||
    !args.title.trim() ||
    /[\r\n]/.test(args.title)
  )
    return refuse("invalid-value", "A section title is one line of text.");
  const route = routeOf(ctx.story, args.route);
  if ("ok" in route) return route;
  const after = args.after ?? null;
  if (after !== null && !route.stops.includes(after))
    return refuse(
      "not-on-route",
      `${after} is not a stop of route ${route.id}.`,
    );
  return onEnvelope(text, args, (env) => {
    const target = env.story.routes.find((r) => r.id === route.id)!;
    const element = elementOf(env, "routes", route.id!);
    if (!element)
      return refuse("unknown-route", `The story has no route ${route.id}.`);
    const position = after === null ? 0 : target.stops.indexOf(after) + 1;
    const stops = [...target.stops];
    stops.splice(position, 0, id);
    const edits = [
      setStops(env, element.map, stops),
      appendToEnvelopeList(env, "sections", [
        ["id", idValue(id)],
        ["title", textValue(args.title)],
        ["scenes", "[]"],
        ["exits", [STORY_COMPLETION_EXIT]],
      ]),
    ];
    return firstRefusal(edits) ?? applyEdits(env.text, edits as Edit[]);
  });
}

// ---------------------------------------------------------------------------------------------
// An asset inside a slide (DG-224)

const WS_REF = /^ws\/[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The DG-224 directive line of an asset placed inside a slide (`directiveLineOf`'s form). */
export function slideAssetLine(
  directive: SlideAssetDirective,
  ref: string,
): string {
  return `::${directive}{ref="${ref}"}`;
}

/**
 * Places an Atlas asset inside a slide as a DG-224 reference, its own line under the slide's
 * title (under its header line when it has no title): the slide holds the asset's id, never a
 * copy of its content. A slide that already holds exactly that line is left as it is.
 */
export function insertSlideAsset(
  text: string,
  args: InsertSlideAssetArgs,
): StoryOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  if (args?.directive !== "diagram" && args?.directive !== "include")
    return refuse(
      "invalid-value",
      "An asset goes inside a slide as a diagram or an included document.",
    );
  if (typeof args.ref !== "string" || !WS_REF.test(args.ref))
    return refuse(
      "invalid-value",
      "An asset inside a slide is named by its reference, ws/ and the asset's id.",
    );
  const index = ctx.slides.findIndex((s) => s.attributes?.id === args.slide);
  if (index === -1)
    return refuse(
      "unknown-scene",
      `The story has no slide ${String(args.slide)}.`,
    );
  const lines = text.split("\n");
  const header = ctx.slides[index]!.line - 1;
  const end = ctx.slides[index + 1]
    ? ctx.slides[index + 1]!.line - 1
    : lines.length;
  const line = slideAssetLine(args.directive, args.ref);
  for (let i = header + 1; i < end; i += 1)
    if (lines[i]!.replace(/\r$/, "") === line) return unchanged(text);
  const below = /^# /.test(lines[header + 1] ?? "") ? header + 1 : header;
  let at = 0;
  for (let i = 0; i <= below; i += 1) at += lines[i]!.length + 1;
  if (at > text.length) {
    // The slide's last line ends the source without a line break.
    return applyEdits(text, [
      { from: text.length, to: text.length, insert: `${ctx.eol}${line}` },
    ]);
  }
  return applyEdits(text, [{ from: at, to: at, insert: `${line}${ctx.eol}` }]);
}

// ---------------------------------------------------------------------------------------------
// The table the dispatch module registers

export const SCENE_OPERATIONS: Readonly<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the table dispatches validated objects, as story-ops' OPERATIONS does
  Record<string, (text: string, args: any) => StoryOpResult>
> = Object.freeze({
  setSceneExplanation,
  setSceneNotes,
  setSceneFallback,
  setSceneEntry,
  insertSection,
  insertSlideAsset,
});

/** The names `SCENE_OPERATIONS` holds. */
export const SCENE_OPERATION_NAMES = Object.freeze(
  Object.keys(SCENE_OPERATIONS),
);
