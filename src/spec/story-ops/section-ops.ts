/**
 * Reusable section operations (DG-294 P1; RS-26 studies 2 and 3). The same contract as
 * story-ops.ts: every operation takes the story source and its arguments and returns
 * `{ ok: true, text, changed, preview? }` or a typed refusal `{ ok: false, reason, message,
 * line? }`; it is a span-scoped splice of the front matter, so comments, key order, quoting and
 * line endings outside the edited lines keep their bytes. New ids are always the caller's. Every
 * operation is idempotent: applied to its own result it returns that text with `changed: null`.
 * Previews are plain words for the author: titles, never ids. Pure TypeScript, React free and
 * I/O free; a shared section's source is passed in by the caller (the studio and the DG-227 MCP
 * tools read it through the resolver), never fetched here.
 *
 * - `createReusableSection` groups a connected selection into an owned section with its
 *   interface: continuation, details, exits (always including the completion exit `done`), an
 *   input schema (typed text and asset references), estimate, audience and purpose. A selection
 *   with a part linked to none of the rest is refused (`island`) with that part named. A link
 *   that leaves the selection is included, left as written, or exposed as a named exit (its
 *   `to:` becomes `exit: <name>`).
 * - `insertSectionInstance` writes one linked instance line block (`link`, exit map, inputs; a
 *   `title` only when the author gives a local one, so the instance shows its source's current
 *   title) and the stop after a scene of a route; the scene that followed becomes the `done` destination,
 *   and a `continue` connection from the scene before is retargeted to the instance. Nothing of
 *   the source's scenes is copied.
 * - `mapSectionExit` and `setSectionInput` change one entry of an instance's exit map or inputs.
 * - `makeSectionCopy` is the exceptional, confirmed copy: the instance becomes an owned section
 *   holding fresh copies of the source's scenes (fresh ids from the caller, internal connections
 *   rewritten, exit connections led to the instance's mapped targets, asset references kept as
 *   written so they resolve live) and records `provenance: <link>`; it stops following the
 *   source. The instance's `done` mapping becomes a `continue` connection from the copied
 *   section, with a caller-supplied `completionId`.
 * - `removeSection` and `replaceSection` are the recovery choices for an instance whose source
 *   was withdrawn or cannot be read (the third, keep it as unavailable, writes nothing). Remove
 *   leads every link into the instance on to its `done` destination (or removes the link) and
 *   takes the instance's lines, stops, membership and layout entry with it. Replace points the
 *   instance at another published section in the same place, removes any title it holds (or
 *   writes the given local one) and reports the exit mappings and input values the new source has no place for (`dropped`).
 *   Neither leaves a title or anything else of the old source in the file.
 */
import { isMap, isScalar, isSeq } from "yaml";
import type { Node as YamlNode, Pair, YAMLMap, YAMLSeq } from "yaml";
import { parsePresentation } from "../../../server/managed/story-source.mjs";
import {
  STORY_COMPLETION_EXIT,
  STORY_ID,
  compileStory,
  firstEnvelopeIds,
  storyFrontMatter,
} from "../../../server/managed/story-envelope.mjs";
import type {
  Story,
  StoryFrontMatter,
  StorySection,
} from "../../../server/managed/story-envelope.mjs";
import { storyIdsOf } from "../../../server/managed/story-ids.mjs";
import {
  addStop,
  createSection,
  deleteConnection,
  removeStop,
  retargetConnection,
} from "./story-ops";
import type { StoryOpRefusalReason, StoryOpSuccess } from "./story-ops";

export type SectionOpRefusalReason =
  | StoryOpRefusalReason
  | "island"
  | "unknown-section"
  | "unknown-exit"
  | "unknown-input"
  | "unmapped-exit"
  | "not-confirmed";

export interface SectionOpRefusal {
  ok: false;
  reason: SectionOpRefusalReason;
  message: string;
  line?: number;
}

export type SectionOpResult = StoryOpSuccess | SectionOpRefusal;

/** One input a reusable section declares: typed text or an asset reference (`ws/…`). */
export interface SectionInputDeclaration {
  name: string;
  type: "text" | "asset";
  label?: string;
  required?: boolean;
}

/** A crossing link: pulled into the section, left as written, or exposed as a named exit. */
export type SectionCrossing = "include" | "leave" | { exit: string };

export interface CreateReusableSectionArgs {
  id: string;
  title: string;
  /** The continuation, in order; the first is the entry. */
  members: readonly string[];
  /** Member scenes reached only by explore. */
  details?: readonly string[];
  /** The exit names; must include `done`. `[done]` when omitted. */
  exits?: readonly string[];
  /** A decision for every connection that crosses the boundary, by connection id. */
  crossing?: Readonly<Record<string, SectionCrossing>>;
  purpose?: string;
  inputs?: readonly SectionInputDeclaration[];
  /** Minutes, above 0. */
  estimate?: number;
  audience?: string;
}

/** What the caller read of the published section a new instance links. */
export interface SectionSourceInterface {
  title: string;
  exits: readonly string[];
  inputs?: readonly SectionInputDeclaration[];
  /**
   * DG-626: what the link's id names, as the caller read it: an owned section (`section`, the
   * default when absent), or one scene or a whole route of another story (DG-613). It changes
   * only the words of insertSectionInstance's preview; the link is written the same way.
   */
  kind?: "section" | "scene" | "route";
}

/** DG-626: the words a preview uses for what an inserted link names. */
const LINKED_NOUN = {
  section: "the shared section",
  scene: "the scene",
  route: "the route",
} as const;

export interface InsertSectionInstanceArgs {
  id: string;
  /** `<source>#<section id>`. */
  link: string;
  /**
   * The instance's local title, written only when given; without one the instance has no title
   * of its own and shows its source's current title.
   */
  title?: string;
  /** The stop the instance follows; null puts it first. */
  after: string | null;
  /** The route; the default route when omitted. */
  route?: string;
  source: SectionSourceInterface;
  /** Further exits, name -> scene; `done` defaults to the original successor. */
  exits?: Readonly<Record<string, string>>;
  inputs?: Readonly<Record<string, string>>;
}

export interface MapSectionExitArgs {
  instance: string;
  exit: string;
  /** The scene, section or instance the exit leads to; null removes the mapping. */
  to: string | null;
  source?: SectionSourceInterface;
}

export interface SetSectionInputArgs {
  instance: string;
  name: string;
  /** Text, or an asset reference `ws/…` for an asset input; null or "" clears it. */
  value: string | null;
  source?: SectionSourceInterface;
}

export interface MakeSectionCopyArgs {
  instance: string;
  /** Must be true: the author confirmed that the copy stops following the source. */
  confirm: boolean;
  /** The source story's text, as the caller read it. */
  source: { text: string; title?: string };
  /** A fresh id for every scene, beat, nested instance and connection the copy writes. */
  ids: Readonly<Record<string, string>>;
  /**
   * A fresh id for the continue connection that carries the instance's `done` mapping into the
   * copy (from the copied section to the mapped target); needed when the instance maps `done`.
   */
  completionId?: string;
}

// ---------------------------------------------------------------------------------------------
// Reading and splicing

interface Ctx {
  text: string;
  eol: string;
  front: StoryFrontMatter;
  envelope: YAMLMap | null;
  storyPair: Pair | null;
  story: Story;
  ids: Set<string>;
}

interface Edit {
  from: number;
  to: number;
  insert: string;
}

const INDENT = "  ";
const BRACE_ID = /\{#([a-z][a-z0-9-]{0,63})/g;
const LINK = /^[^\s#]+#[a-z][a-z0-9-]{0,63}$/;
const ASSET = /^ws\/\S+$/;
const PLAIN_TEXT = /^[A-Za-z0-9][A-Za-z0-9 ._/#-]*$/;

function refuse(
  reason: SectionOpRefusalReason,
  message: string,
  line?: number,
): SectionOpRefusal {
  return line === undefined
    ? { ok: false, reason, message }
    : { ok: false, reason, message, line };
}

const keyOf = (pair: Pair): string =>
  isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
const pairOf = (map: YAMLMap, key: string): Pair | undefined =>
  (map.items as Pair[]).find((pair) => keyOf(pair) === key);

function read(text: string): Ctx | SectionOpRefusal {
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
  const { story } = compileStory(text, parsePresentation(text).slides);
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
  return { text, eol, front, envelope, storyPair, story, ids };
}

const rangeOf = (node: unknown): [number, number] | null => {
  const range = (node as { range?: [number, number, number] } | null)?.range;
  return range ? [range[0], range[1]] : null;
};
const abs = (ctx: Ctx, offset: number): number => ctx.front.start + offset;
const lineStart = (text: string, offset: number): number =>
  text.lastIndexOf("\n", offset - 1) + 1;
function lineEndAfter(text: string, offset: number): number {
  const lf = text.indexOf("\n", offset);
  return lf === -1 ? text.length : lf + 1;
}

/** The end of a node's last content line, its line break included. */
function contentEnd(ctx: Ctx, startAbs: number, endOffset: number): number {
  let end = abs(ctx, endOffset);
  while (end > startAbs && /\s/.test(ctx.text[end - 1]!)) end -= 1;
  return lineEndAfter(ctx.text, end - 1);
}

function itemSpan(ctx: Ctx, item: YamlNode): { from: number; to: number } {
  const range = rangeOf(item)!;
  return {
    from: lineStart(ctx.text, abs(ctx, range[0])),
    to: contentEnd(ctx, abs(ctx, range[0]), range[1]),
  };
}

function pairSpan(ctx: Ctx, pair: Pair): { from: number; to: number } {
  const keyRange = rangeOf(pair.key)!;
  const valueRange = rangeOf(pair.value) ?? keyRange;
  return {
    from: lineStart(ctx.text, abs(ctx, keyRange[0])),
    to: contentEnd(ctx, abs(ctx, keyRange[0]), valueRange[1]),
  };
}

const columnOf = (ctx: Ctx, absOffset: number): number =>
  absOffset - lineStart(ctx.text, absOffset);

const isFlow = (node: unknown): boolean =>
  Boolean((node as { flow?: boolean } | null)?.flow);

function applyEdits(text: string, edits: Edit[]): SectionOpResult {
  if (!edits.length) return { ok: true, text, changed: null };
  const sorted = [...edits].sort((a, b) => a.from - b.from);
  let out = "";
  let at = 0;
  let from = Infinity;
  let to = 0;
  let shift = 0;
  for (const edit of sorted) {
    out += text.slice(at, edit.from) + edit.insert;
    from = Math.min(from, edit.from + shift);
    shift += edit.insert.length - (edit.to - edit.from);
    to = Math.max(to, edit.to + shift);
    at = edit.to;
  }
  out += text.slice(at);
  return out === text
    ? { ok: true, text, changed: null }
    : { ok: true, text: out, changed: { from, to } };
}

/** An id, plain when YAML reads it back as the same string. */
const idValue = (value: string): string =>
  STORY_ID.test(value) && !/^(true|false|null|yes|no|on|off|y|n)$/i.test(value)
    ? value
    : JSON.stringify(value);
/** A link or asset reference, plain when it reads back as the same string. */
const refValue = (value: string): string =>
  PLAIN_TEXT.test(value) && !/: |:$| #/.test(value)
    ? value
    : JSON.stringify(value);
/** Text, always double-quoted. */
const textValue = (value: string): string => JSON.stringify(value);

const oneLine = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "" && !/[\r\n]/.test(value);

/** The envelope's sequence item of an element by id, in list `key`. */
function itemOf(
  ctx: Ctx,
  key: string,
  id: string,
): { seq: YAMLSeq; item: YAMLMap } | null {
  const pair = ctx.envelope ? pairOf(ctx.envelope, key) : undefined;
  if (!pair || !isSeq(pair.value)) return null;
  for (const item of pair.value.items)
    if (isMap(item)) {
      const idPair = pairOf(item, "id");
      if (idPair && isScalar(idPair.value) && idPair.value.value === id)
        return { seq: pair.value, item };
    }
  return null;
}

/** The column of the keys of a block map item (`- id: …` gives the column of `id`). */
function keyColumn(ctx: Ctx, map: YAMLMap): number {
  const first = (map.items as Pair[])[0]!;
  return columnOf(ctx, abs(ctx, rangeOf(first.key)![0]));
}

/** Lines of `key: value` (or a block below `key:`) at `column`, each ending in eol. */
function keyLines(
  ctx: Ctx,
  column: number,
  key: string,
  value: string | string[],
): string {
  const pad = " ".repeat(column);
  if (!Array.isArray(value)) return `${pad}${key}: ${value}${ctx.eol}`;
  return `${pad}${key}:${ctx.eol}${value.map((line) => `${pad}${INDENT}${line}${ctx.eol}`).join("")}`;
}

/** An edit appending lines after the last pair of a block map. */
function appendToMap(ctx: Ctx, map: YAMLMap, insert: string): Edit {
  const pairs = map.items as Pair[];
  const at = pairSpan(ctx, pairs[pairs.length - 1]!).to;
  return { from: at, to: at, insert };
}

/** An edit appending an item (already indented lines) to the envelope list `key`. */
function appendToEnvelopeList(
  ctx: Ctx,
  key: string,
  build: (dash: number) => string,
): Edit | SectionOpRefusal {
  if (!ctx.envelope || isFlow(ctx.envelope))
    return refuse(
      "unsupported-style",
      "The story envelope is not a block map; write it one key per line first.",
    );
  const pair = pairOf(ctx.envelope, key);
  if (
    pair &&
    (!isSeq(pair.value) || isFlow(pair.value) || !pair.value.items.length)
  )
    return refuse(
      "unsupported-style",
      `The story's ${key} are not a block list; write them one per line before changing them here.`,
      ctx.front.lineOf(rangeOf(pair.key)![0]),
    );
  if (pair) {
    const items = (pair.value as YAMLSeq).items as YamlNode[];
    const last = items[items.length - 1]!;
    const start = abs(ctx, rangeOf(last)![0]);
    const dash = ctx.text.lastIndexOf("-", start) - lineStart(ctx.text, start);
    const at = itemSpan(ctx, last).to;
    return { from: at, to: at, insert: build(dash) };
  }
  const pairs = ctx.envelope.items as Pair[];
  const column = keyColumn(ctx, ctx.envelope);
  const order = ["scenes", "sections", "connections", "routes", "layout"];
  const rank = order.indexOf(key);
  const before = pairs.find((p) => order.indexOf(keyOf(p)) > rank);
  const at = before
    ? pairSpan(ctx, before).from
    : pairSpan(ctx, pairs[pairs.length - 1]!).to;
  return {
    from: at,
    to: at,
    insert: `${" ".repeat(column)}${key}:${ctx.eol}${build(column + 2)}`,
  };
}

/** A block map list item from `[key, value]` lines at `dash` spaces. */
function blockItem(
  ctx: Ctx,
  dash: number,
  lines: [string, string | string[]][],
): string {
  return lines
    .map(([key, value], index) => {
      const text = keyLines(ctx, dash + 2, key, value);
      return index === 0
        ? `${" ".repeat(dash)}- ${text.slice(dash + 2)}`
        : text;
    })
    .join("");
}

/** The name of a scene, section or instance for a preview: its title, never its id. */
function nameOf(story: Story, id: string | null): string {
  if (id === null) return "the end of the story";
  const scene = story.scenes.find((s) => s.id === id);
  const section = story.sections.find((s) => s.id === id);
  // A slide title may carry inline marks (`==highlight==`, emphasis); the preview reads plain.
  const title = (scene?.title ?? section?.title ?? "")
    .replace(/==|\*\*|__|[*_`]/g, "")
    .trim();
  if (title) return `“${title}”`;
  // An instance without a local title shows its source's, which only the caller can read.
  return section?.kind === "linked" ? "a shared section" : "an untitled scene";
}

/**
 * The name of a linked instance for a preview: its local title, else the source title the caller
 * passed, else "the shared section" (an instance has no title of its own unless the author gave
 * one; it shows its source's).
 */
function instanceName(
  story: Story,
  id: string | null,
  sourceTitle?: string | null,
): string {
  const section = story.sections.find((s) => s.id === id);
  if (section?.title?.trim()) return nameOf(story, id);
  return sourceTitle?.trim() ? `“${sourceTitle.trim()}”` : "the shared section";
}

/** A preview sentence's first letter in upper case. */
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const placeIds = (story: Story): Set<string> =>
  new Set(
    [...story.scenes, ...story.sections]
      .map((element) => element.id)
      .filter((id): id is string => typeof id === "string"),
  );

function checkNewId(
  ctx: Ctx,
  id: unknown,
  what: string,
): SectionOpRefusal | null {
  if (typeof id !== "string" || !STORY_ID.test(id))
    return refuse(
      "invalid-id",
      `${what} id must be a lower-case letter followed by letters, digits or hyphens.`,
    );
  // DG-462: the ids a slides-only story's first envelope writes are taken too.
  if (ctx.ids.has(id) || firstEnvelopeIds(ctx.story).includes(id))
    return refuse("duplicate-id", `The story already uses the id ${id}.`);
  return null;
}

function linkedOf(ctx: Ctx, id: string): StorySection | SectionOpRefusal {
  const section = ctx.story.sections.find((s) => s.id === id);
  if (!section || section.kind !== "linked")
    return refuse(
      "unknown-section",
      `The story has no shared section ${String(id)}.`,
    );
  return section;
}

function checkInputValue(
  name: string,
  value: unknown,
  source: SectionSourceInterface | undefined,
): SectionOpRefusal | null {
  if (!STORY_ID.test(name))
    return refuse("invalid-value", "An input name is a lower-case word.");
  if (value !== null && typeof value !== "string")
    return refuse("invalid-value", `Input ${name} takes text.`);
  if (value !== null && /[\r\n]/.test(value))
    return refuse("invalid-value", "An input value is one line of text.");
  if (!source) return null;
  const declared = (source.inputs ?? []).find((input) => input.name === name);
  if (!declared)
    return refuse(
      "unknown-input",
      `The section “${source.title}” declares no input ${name}.`,
    );
  if (declared.type === "asset" && value && !ASSET.test(value))
    return refuse(
      "invalid-value",
      `Input ${name} takes an asset reference (ws/…).`,
    );
  return null;
}

// ---------------------------------------------------------------------------------------------
// Create a reusable section

/** The parts of a selection linked to none of the rest: connections and route neighbours. */
export function selectionIslands(
  story: Story,
  selection: readonly string[],
): string[][] {
  const members = [...new Set(selection)];
  if (members.length < 2) return [];
  const parent = new Map(members.map((id) => [id, id]));
  const find = (id: string): string => {
    while (parent.get(id) !== id) id = parent.get(id)!;
    return id;
  };
  const union = (a: string | null, b: string | null) => {
    if (a !== null && b !== null && parent.has(a) && parent.has(b))
      parent.set(find(a), find(b));
  };
  for (const c of story.connections) union(c.from, c.to);
  for (const route of story.routes)
    route.stops.forEach((stop, index) => {
      if (index) union(route.stops[index - 1]!, stop);
    });
  const main = find(members[0]!);
  const groups = new Map<string, string[]>();
  for (const id of members) {
    const group = find(id);
    if (group === main) continue;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(id);
  }
  return [...groups.values()];
}

export function createReusableSection(
  text: string,
  args: CreateReusableSectionArgs,
): SectionOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const ids = (list: unknown): boolean =>
    Array.isArray(list) && list.every((id) => typeof id === "string");
  if (
    !args ||
    typeof args !== "object" ||
    !ids(args.members) ||
    (args.details !== undefined && !ids(args.details))
  )
    return refuse(
      "invalid-value",
      "Pass the section's members, and any details, as lists of scene ids.",
    );
  const existing = ctx.story.sections.find((s) => s.id === args.id);
  if (
    existing?.kind === "owned" &&
    JSON.stringify(existing.scenes) === JSON.stringify(args.members) &&
    JSON.stringify(existing.details) === JSON.stringify(args.details ?? [])
  )
    return { ok: true, text, changed: null };
  const exits = [...(args.exits ?? [STORY_COMPLETION_EXIT])];
  if (!exits.includes(STORY_COMPLETION_EXIT))
    return refuse(
      "invalid-value",
      `A reusable section needs its completion exit ${STORY_COMPLETION_EXIT}.`,
    );
  if (new Set(exits).size !== exits.length)
    return refuse("invalid-value", "An exit is named twice.");
  if (!exits.every((name) => STORY_ID.test(name)))
    return refuse(
      "invalid-value",
      "An exit name is a lower-case word such as done.",
    );
  if (args.purpose !== undefined && !oneLine(args.purpose))
    return refuse("invalid-value", "The purpose is one line of text.");
  if (args.audience !== undefined && !oneLine(args.audience))
    return refuse("invalid-value", "The audience is one line of text.");
  if (
    args.estimate !== undefined &&
    !(Number.isFinite(args.estimate) && args.estimate > 0)
  )
    return refuse(
      "invalid-value",
      "The estimate is a number of minutes above 0.",
    );
  const inputs = args.inputs ?? [];
  const inputNames = new Set<string>();
  for (const input of inputs) {
    if (!input || !STORY_ID.test(input.name) || inputNames.has(input.name))
      return refuse(
        "invalid-value",
        "Each input needs its own name, a lower-case word such as customer.",
      );
    inputNames.add(input.name);
    if (input.type !== "text" && input.type !== "asset")
      return refuse(
        "invalid-value",
        `Input ${input.name} is text or an asset reference; nothing else can be an input.`,
      );
    if (input.label !== undefined && !oneLine(input.label))
      return refuse(
        "invalid-value",
        `The label of input ${input.name} is one line of text.`,
      );
  }
  const details = [...(args.details ?? [])];
  const members = [...(args.members ?? [])];
  const crossing = args.crossing ?? {};
  // Included outside scenes join the continuation, as createSection writes them.
  for (const c of ctx.story.connections) {
    if (!c.id || crossing[c.id] !== "include") continue;
    const inside = (id: string | null) =>
      id !== null && (members.includes(id) || details.includes(id));
    if (inside(c.from) && c.to && !inside(c.to)) members.push(c.to);
    if (inside(c.to) && c.from && !inside(c.from)) members.push(c.from);
  }
  const sceneIds = new Set(ctx.story.scenes.map((s) => s.id));
  for (const id of details)
    if (!sceneIds.has(id))
      return refuse("unknown-scene", `The story has no scene ${String(id)}.`);
  const islands = selectionIslands(ctx.story, [...members, ...details]);
  if (islands.length)
    return refuse(
      "island",
      `The selection is not one connected set: ${islands
        .map((ids) =>
          ids.map((id) => `${nameOf(ctx.story, id)} (${id})`).join(", "),
        )
        .join(
          "; ",
        )} ${islands.flat().length === 1 ? "is" : "are"} linked to none of the rest. Connect ${islands.flat().length === 1 ? "it" : "them"} or leave ${islands.flat().length === 1 ? "it" : "them"} out.`,
    );
  // Hand the grouping to the shared createSection: exposed exits are left as written there and
  // rewritten below; links between the continuation and the details are inside.
  const decisions: Record<string, "include" | "leave"> = {};
  const exposed = new Map<string, string>();
  const all = new Set([...members, ...details]);
  for (const c of ctx.story.connections) {
    if (!c.id) continue;
    const decision = crossing[c.id];
    const fromIn = c.from !== null && all.has(c.from);
    const toIn = c.to !== null && all.has(c.to);
    if (typeof decision === "object" && decision) {
      if (!fromIn || toIn)
        return refuse(
          "invalid-value",
          `Only a link that leaves the selection can become an exit; ${c.id} does not.`,
        );
      if (!exits.includes(decision.exit))
        return refuse(
          "unknown-exit",
          `The section declares no exit ${String(decision.exit)}.`,
        );
      exposed.set(c.id, decision.exit);
      decisions[c.id] = "leave";
    } else if (decision === "include" || decision === "leave")
      decisions[c.id] = decision;
    else if (fromIn && toIn) decisions[c.id] = "leave";
  }
  const grouped = createSection(text, {
    id: args.id,
    title: args.title,
    members: args.members,
    crossing: decisions,
    exits,
  });
  if (!grouped.ok) return grouped;
  const next = read(grouped.text);
  if ("ok" in next) return next;
  const found = itemOf(next, "sections", args.id)!;
  const column = keyColumn(next, found.item);
  let insert = "";
  if (details.length)
    insert += keyLines(
      next,
      column,
      "details",
      details.map((id) => `- ${idValue(id)}`),
    );
  if (args.purpose !== undefined)
    insert += keyLines(next, column, "purpose", textValue(args.purpose));
  if (inputs.length)
    insert += keyLines(
      next,
      column,
      "inputs",
      inputs.flatMap((input) => [
        `- name: ${input.name}`,
        `  type: ${input.type}`,
        ...(input.label !== undefined
          ? [`  label: ${textValue(input.label)}`]
          : []),
        ...(input.required ? ["  required: true"] : []),
      ]),
    );
  if (args.estimate !== undefined)
    insert += keyLines(next, column, "estimate", String(args.estimate));
  if (args.audience !== undefined)
    insert += keyLines(next, column, "audience", textValue(args.audience));
  const edits: Edit[] = insert ? [appendToMap(next, found.item, insert)] : [];
  for (const [id, exit] of exposed) {
    const map = itemOf(next, "connections", id)!.item;
    const toPair = pairOf(map, "to")!;
    const from = abs(next, rangeOf(toPair.key)![0]);
    const to = abs(next, rangeOf(toPair.value)![1]);
    edits.push({ from, to, insert: `exit: ${idValue(exit)}` });
  }
  const done = applyEdits(next.text, edits);
  if (!done.ok) return done;
  const whole = applyEdits(text, [
    { from: 0, to: text.length, insert: done.text },
  ]);
  if (!whole.ok) return whole;
  const named = exits.filter((name) => name !== STORY_COMPLETION_EXIT);
  return {
    ...spanOf(text, done.text),
    preview: `Makes ${nameOf(ctx.story, args.members[0] ?? null)} and ${
      all.size - 1
    } more ${all.size - 1 === 1 ? "scene" : "scenes"} a reusable section, “${args.title}”. It starts there. ${
      named.length
        ? `Besides its end it can leave through ${named.join(", ")}.`
        : "It leaves only through its end."
    }`,
  };
}

/** The success of `before` → `after` with the span that changed. */
function spanOf(before: string, after: string): StoryOpSuccess {
  if (before === after) return { ok: true, text: before, changed: null };
  let from = 0;
  while (from < before.length && before[from] === after[from]) from += 1;
  let tail = 0;
  while (
    tail < before.length - from &&
    tail < after.length - from &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail += 1;
  return { ok: true, text: after, changed: { from, to: after.length - tail } };
}

// ---------------------------------------------------------------------------------------------
// Insert a live instance

export function insertSectionInstance(
  text: string,
  args: InsertSectionInstanceArgs,
): SectionOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const existing = ctx.story.sections.find((s) => s.id === args?.id);
  if (existing?.kind === "linked" && existing.link === args.link)
    return { ok: true, text, changed: null };
  if (!ctx.envelope)
    return refuse(
      "implicit-route",
      "Give the story its structure first: a story of slides only has no place for a section.",
    );
  const bad = checkNewId(ctx, args?.id, "The new section's");
  if (bad) return bad;
  if (typeof args.link !== "string" || !LINK.test(args.link))
    return refuse(
      "invalid-value",
      "A shared section names its source as <story>#<section id>.",
    );
  const source = args.source;
  if (!source || !oneLine(source.title) || !Array.isArray(source.exits))
    return refuse(
      "invalid-value",
      "Pass the section's title and exits as its source publication declares them.",
    );
  if (
    source.kind !== undefined &&
    !Object.prototype.hasOwnProperty.call(LINKED_NOUN, source.kind)
  )
    return refuse(
      "invalid-value",
      "The source's kind is section, scene or route.",
    );
  if (args.title !== undefined && !oneLine(args.title))
    return refuse("invalid-value", "The local title is one line of text.");
  const route =
    args.route === undefined
      ? ctx.story.routes.find((r) => r.default)
      : ctx.story.routes.find((r) => r.id === args.route);
  if (!route?.id)
    return refuse(
      "unknown-route",
      args.route === undefined
        ? "The story has no default route."
        : `The story has no route ${String(args.route)}.`,
    );
  const index = args.after === null ? -1 : route.stops.indexOf(args.after);
  if (args.after !== null && index === -1)
    return refuse(
      "not-on-route",
      `${String(args.after)} is not a stop of route ${route.id}.`,
    );
  // The original successor: the after scene's continue connection, else the next stop.
  const continues =
    args.after === null
      ? undefined
      : ctx.story.connections.find(
          (c) => c.from === args.after && c.meaning === "continue" && c.to,
        );
  const successor = continues?.to ?? route.stops[index + 1] ?? null;
  const exits: Record<string, string> = {};
  if (successor !== null && source.exits.includes(STORY_COMPLETION_EXIT))
    exits[STORY_COMPLETION_EXIT] = successor;
  const places = placeIds(ctx.story);
  for (const [name, to] of Object.entries(args.exits ?? {})) {
    if (!source.exits.includes(name))
      return refuse(
        "unknown-exit",
        `The section “${source.title}” has no exit ${name}.`,
      );
    if (!places.has(to))
      return refuse("unknown-scene", `The story has no scene ${String(to)}.`);
    exits[name] = to;
  }
  const inputs = Object.entries(args.inputs ?? {});
  for (const [name, value] of inputs) {
    const wrong = checkInputValue(name, value, source);
    if (wrong) return wrong;
  }
  const lines: [string, string | string[]][] = [
    ["id", idValue(args.id)],
    ...(args.title !== undefined
      ? [["title", textValue(args.title)] as [string, string]]
      : []),
    ["link", refValue(args.link)],
  ];
  const exitLines = Object.entries(exits).map(
    ([name, to]) => `${name}: ${idValue(to)}`,
  );
  lines.push(["exits", exitLines.length ? exitLines : "{}"]);
  if (inputs.length)
    lines.push([
      "inputs",
      inputs.map(([name, value]) => `${name}: ${textValue(value)}`),
    ]);
  const edit = appendToEnvelopeList(ctx, "sections", (dash) =>
    blockItem(ctx, dash, lines),
  );
  if ("ok" in edit) return edit;
  const written = applyEdits(text, [edit]);
  if (!written.ok) return written;
  const stopped = addStop(written.text, {
    route: route.id,
    stop: args.id,
    at: index + 1,
  });
  if (!stopped.ok) return stopped;
  let after = stopped.text;
  if (continues?.id) {
    const retargeted = retargetConnection(after, {
      id: continues.id,
      to: args.id,
    });
    if (!retargeted.ok) return retargeted;
    after = retargeted.text;
  }
  const where =
    args.after === null
      ? "at the start of the story"
      : `after ${nameOf(ctx.story, args.after)}`;
  return {
    ...spanOf(text, after),
    preview: `Inserts ${LINKED_NOUN[source.kind ?? "section"]} “${args.title ?? source.title}”${
      source.kind === "scene" || source.kind === "route"
        ? " of another story"
        : ""
    } ${where}. ${
      successor === null
        ? "When it ends, so does the story."
        : `When it ends, the story continues to ${nameOf(ctx.story, successor)}.`
    }`,
  };
}

// ---------------------------------------------------------------------------------------------
// Exit map and inputs of one instance

/** Sets or removes one entry of an instance's map `key` (exits or inputs). */
function setMapEntry(
  ctx: Ctx,
  instance: string,
  key: "exits" | "inputs",
  name: string,
  value: string | null,
): SectionOpResult {
  const found = itemOf(ctx, "sections", instance);
  if (!found)
    return refuse(
      "unsupported-style",
      "The section is not written one key per line; write it so before changing it here.",
    );
  const { item } = found;
  if (isFlow(item))
    return refuse(
      "unsupported-style",
      "The section is written as a flow map; write it one key per line first.",
    );
  const column = keyColumn(ctx, item);
  const pair = pairOf(item, key);
  const entry = (v: string) => `${name}: ${v}`;
  if (
    !pair ||
    pair.value === null ||
    (isScalar(pair.value) && pair.value.value === null)
  ) {
    if (value === null) return { ok: true, text: ctx.text, changed: null };
    if (pair) {
      const span = pairSpan(ctx, pair);
      return applyEdits(ctx.text, [
        { ...span, insert: keyLines(ctx, column, key, [entry(value)]) },
      ]);
    }
    return applyEdits(ctx.text, [
      appendToMap(ctx, item, keyLines(ctx, column, key, [entry(value)])),
    ]);
  }
  if (!isMap(pair.value))
    return refuse("unsupported-style", `The section's ${key} is not a map.`);
  const map = pair.value;
  if (isFlow(map)) {
    if (map.items.length)
      return refuse(
        "unsupported-style",
        `The section's ${key} are written on one line; write them one per line first.`,
      );
    if (value === null) return { ok: true, text: ctx.text, changed: null };
    const span = pairSpan(ctx, pair);
    return applyEdits(ctx.text, [
      { ...span, insert: keyLines(ctx, column, key, [entry(value)]) },
    ]);
  }
  const existing = pairOf(map, name);
  if (existing) {
    if (value === null) {
      if (map.items.length === 1)
        return applyEdits(ctx.text, [
          { ...pairSpan(ctx, pair), insert: keyLines(ctx, column, key, "{}") },
        ]);
      return applyEdits(ctx.text, [{ ...pairSpan(ctx, existing), insert: "" }]);
    }
    const range = rangeOf(existing.value)!;
    return applyEdits(ctx.text, [
      { from: abs(ctx, range[0]), to: abs(ctx, range[1]), insert: value },
    ]);
  }
  if (value === null) return { ok: true, text: ctx.text, changed: null };
  const inner = keyColumn(ctx, map);
  return applyEdits(ctx.text, [
    appendToMap(ctx, map, `${" ".repeat(inner)}${entry(value)}${ctx.eol}`),
  ]);
}

/** Same bytes when the value already reads back as written: an idempotent rewrite. */
function sameValue(current: unknown, next: string | null): boolean {
  return (current ?? null) === next;
}

export function mapSectionExit(
  text: string,
  args: MapSectionExitArgs,
): SectionOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const section = linkedOf(ctx, args?.instance);
  if ("ok" in section) return section;
  if (typeof args.exit !== "string" || !STORY_ID.test(args.exit))
    return refuse("invalid-value", "An exit name is a lower-case word.");
  if (args.source && !args.source.exits.includes(args.exit))
    return refuse(
      "unknown-exit",
      `The section “${args.source.title}” has no exit ${args.exit}.`,
    );
  if (args.to !== null && !placeIds(ctx.story).has(args.to))
    return refuse(
      "unknown-scene",
      `The story has no scene ${String(args.to)}.`,
    );
  const current = section.exits.find((e) => e.name === args.exit)?.to;
  const name = instanceName(ctx.story, section.id, args.source?.title);
  const preview =
    args.to === null
      ? `${capital(name)} no longer leads anywhere through ${args.exit}.`
      : args.exit === STORY_COMPLETION_EXIT
        ? `When ${name} ends, the story continues to ${nameOf(ctx.story, args.to)}.`
        : `When ${name} leaves through ${args.exit}, the story goes to ${nameOf(ctx.story, args.to)}.`;
  if (sameValue(current, args.to))
    return { ok: true, text, changed: null, preview };
  const result = setMapEntry(
    ctx,
    args.instance,
    "exits",
    args.exit,
    args.to === null ? null : idValue(args.to),
  );
  return result.ok ? { ...result, preview } : result;
}

export function setSectionInput(
  text: string,
  args: SetSectionInputArgs,
): SectionOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const section = linkedOf(ctx, args?.instance);
  if ("ok" in section) return section;
  const value = args.value === "" ? null : args.value;
  const wrong = checkInputValue(String(args.name), value, args.source);
  if (wrong) return wrong;
  const declared = args.source?.inputs?.find((i) => i.name === args.name);
  const field = `“${declared?.label ?? args.name}”`;
  const name = instanceName(ctx.story, section.id, args.source?.title);
  const preview =
    value === null
      ? `Clears ${field} of ${name}.`
      : declared?.type === "asset"
        ? `Sets the asset ${field} of ${name}.`
        : `Sets ${field} of ${name} to “${value}”.`;
  if (sameValue(section.inputs?.[args.name], value))
    return { ok: true, text, changed: null, preview };
  const result = setMapEntry(
    ctx,
    args.instance,
    "inputs",
    args.name,
    value === null ? null : textValue(value),
  );
  return result.ok ? { ...result, preview } : result;
}

// ---------------------------------------------------------------------------------------------
// Make a copy (exceptional; stops following the source)

/** Rewrites every `id:` value of a YAML subtree through `ids`, as edits of the source text. */
function idEdits(
  source: { start: number },
  node: unknown,
  ids: Readonly<Record<string, string>>,
  out: Edit[],
): void {
  if (isMap(node))
    for (const pair of node.items as Pair[]) {
      if (
        keyOf(pair) === "id" &&
        isScalar(pair.value) &&
        typeof pair.value.value === "string" &&
        ids[pair.value.value]
      ) {
        const range = rangeOf(pair.value)!;
        out.push({
          from: source.start + range[0],
          to: source.start + range[1],
          insert: idValue(ids[pair.value.value]!),
        });
      } else idEdits(source, pair.value, ids, out);
    }
  else if (isSeq(node))
    for (const item of node.items) idEdits(source, item, ids, out);
}

/** Re-indents whole lines from one dash column to another. */
function reindent(lines: string, from: number, to: number): string {
  if (from === to) return lines;
  return lines
    .split("\n")
    .map((line) =>
      line.trim() === ""
        ? line
        : to > from
          ? " ".repeat(to - from) + line
          : line.slice(
              Math.min(from - to, line.length - line.trimStart().length),
            ),
    )
    .join("\n");
}

export function makeSectionCopy(
  text: string,
  args: MakeSectionCopyArgs,
): SectionOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const done = ctx.story.sections.find((s) => s.id === args?.instance);
  if (done?.kind === "owned" && typeof done.provenance === "string")
    return { ok: true, text, changed: null };
  const section = linkedOf(ctx, args?.instance);
  if ("ok" in section) return section;
  if (args.confirm !== true)
    return refuse(
      "not-confirmed",
      "A copy stops following the source, so it needs the author's confirmation.",
    );
  const src =
    typeof args.source?.text === "string" ? read(args.source.text) : null;
  if (!src || "ok" in src)
    return refuse(
      "invalid-value",
      "Pass the source story's text to copy from.",
    );
  const sectionId = String(section.link).split("#")[1];
  const owned = src.story.sections.find(
    (s) => s.kind === "owned" && s.id === sectionId,
  );
  if (!owned)
    return refuse(
      "unknown-section",
      `The source has no section ${String(sectionId)}.`,
    );
  const ids = args.ids ?? {};
  const members = [...owned.scenes, ...owned.details];
  const memberSet = new Set(members);
  const copiedConnections = src.story.connections.filter(
    (c) => c.from !== null && memberSet.has(c.from),
  );
  // Every id the copy writes is fresh, given by the caller and unused here.
  const needed: string[] = [...members];
  for (const id of members) {
    const scene = src.story.scenes.find((s) => s.id === id);
    for (const beat of scene?.beats ?? []) if (beat.id) needed.push(beat.id);
  }
  for (const c of copiedConnections) if (c.id) needed.push(c.id);
  const fresh = new Set<string>();
  for (const id of needed) {
    const next = ids[id];
    if (!next)
      return refuse("invalid-value", `Give the copy a new id for ${id}.`);
    const bad = checkNewId(ctx, next, "A copied element's");
    if (bad) return bad;
    if (fresh.has(next))
      return refuse("duplicate-id", `The new id ${next} is given twice.`);
    fresh.add(next);
  }
  const target = (id: string | null): string | null =>
    id === null ? null : (ids[id] ?? null);
  // Exit connections lead where this instance maps the exit; an unmapped one is refused.
  const exitTo = new Map(section.exits.map((e) => [e.name, e.to]));
  for (const c of copiedConnections)
    if (c.exit !== null && !exitTo.get(c.exit))
      return refuse(
        "unmapped-exit",
        `Map the exit ${c.exit} of this section before copying it: a copied link leaves through it.`,
      );
  for (const c of copiedConnections)
    if (c.to !== null && !memberSet.has(c.to))
      return refuse(
        "invalid-value",
        `The source section links outside itself without an exit (${c.id ?? "a connection"}).`,
      );
  // The done mapping becomes a continue connection from the copied section to its target.
  const completionTo = exitTo.get(STORY_COMPLETION_EXIT) ?? null;
  if (completionTo !== null) {
    if (!args.completionId)
      return refuse(
        "invalid-value",
        `Give the copy a new id for the link its ${STORY_COMPLETION_EXIT} exit leads on through.`,
      );
    const bad = checkNewId(ctx, args.completionId, "A copied element's");
    if (bad) return bad;
    if (fresh.has(args.completionId))
      return refuse(
        "duplicate-id",
        `The new id ${args.completionId} is given twice.`,
      );
  }

  const edits: Edit[] = [];
  const found = itemOf(ctx, "sections", section.id!)!;
  const span = itemSpan(ctx, found.item);
  const dash =
    ctx.text.lastIndexOf("-", abs(ctx, rangeOf(found.item)![0])) - span.from;
  const ownedLines: [string, string | string[]][] = [
    ["id", idValue(section.id!)],
    ["title", textValue(section.title ?? owned.title ?? "Copy")],
    ["scenes", owned.scenes.map((id) => `- ${idValue(target(id)!)}`)],
  ];
  if (owned.details.length)
    ownedLines.push([
      "details",
      owned.details.map((id) => `- ${idValue(target(id)!)}`),
    ]);
  ownedLines.push(["provenance", refValue(String(section.link))]);
  // Nested linked members keep following their own sources: their entries are copied with
  // fresh ids and exit targets moved into the copy's ids.
  const nested: string[] = [];
  for (const id of members) {
    const def = src.story.sections.find(
      (s) => s.id === id && s.kind === "linked",
    );
    if (!def) continue;
    const lines: [string, string | string[]][] = [
      ["id", idValue(target(id)!)],
      ["title", textValue(def.title ?? "Section")],
      ["link", refValue(String(def.link))],
      [
        "exits",
        def.exits.length
          ? def.exits.map(
              (e) => `${e.name}: ${idValue(target(e.to) ?? String(e.to))}`,
            )
          : "{}",
      ],
    ];
    const inputs = Object.entries(def.inputs ?? {});
    if (inputs.length)
      lines.push([
        "inputs",
        inputs.map(([name, value]) => `${name}: ${textValue(String(value))}`),
      ]);
    nested.push(blockItem(ctx, dash, lines));
  }
  edits.push({
    from: span.from,
    to: span.to,
    insert: blockItem(ctx, dash, ownedLines) + nested.join(""),
  });

  // The copied scenes (slide entries included): their source entries, verbatim but for ids (asset references stay live).
  const sceneItems: string[] = [];
  const srcScenes = src.envelope ? pairOf(src.envelope, "scenes") : undefined;
  let srcDash = 4;
  if (srcScenes && isSeq(srcScenes.value))
    for (const item of srcScenes.value.items) {
      if (!isMap(item)) continue;
      const idPair = pairOf(item, "id");
      const id = idPair && isScalar(idPair.value) ? idPair.value.value : null;
      if (typeof id !== "string" || !memberSet.has(id)) continue;
      // A slide's entry (its explanation) is copied too, with the slide's new id.
      const itemRange = itemSpan(src, item);
      srcDash =
        src.text.lastIndexOf("-", abs(src, rangeOf(item)![0])) - itemRange.from;
      const local: Edit[] = [];
      idEdits({ start: src.front.start }, item, ids, local);
      const rewritten = applyEdits(src.text, local);
      const shift =
        rewritten.ok && rewritten.changed
          ? rewritten.text.length - src.text.length
          : 0;
      const body = rewritten.ok
        ? rewritten.text.slice(itemRange.from, itemRange.to + shift)
        : "";
      sceneItems.push(body);
    }
  // Connections inside the copy: fresh ids, ends moved to the copy, exits to mapped targets.
  const connectionItems = copiedConnections.map((c) =>
    blockItem(ctx, 4, [
      ["id", idValue(target(c.id)!)],
      ["from", idValue(target(c.from)!)],
      ["to", idValue(c.exit !== null ? exitTo.get(c.exit)! : target(c.to)!)],
      ["meaning", String(c.meaning)],
      ...(c.label !== null
        ? ([["label", textValue(c.label)]] as [string, string][])
        : []),
      ...(c.estimate !== null
        ? ([["estimate", String(c.estimate)]] as [string, string][])
        : []),
    ]),
  );
  if (completionTo !== null)
    connectionItems.push(
      blockItem(ctx, 4, [
        ["id", idValue(args.completionId!)],
        ["from", idValue(section.id!)],
        ["to", idValue(completionTo)],
        ["meaning", "continue"],
      ]),
    );
  for (const [key, items, from] of [
    ["scenes", sceneItems, srcDash],
    ["connections", connectionItems, 4],
  ] as const) {
    if (!items.length) continue;
    const edit = appendToEnvelopeList(ctx, key, (to) =>
      items.map((item) => reindent(item, from, to)).join(""),
    );
    if ("ok" in edit) return edit;
    edits.push(edit);
  }

  // Slide scenes: their source blocks with the new `{#id}`, at the end of the body.
  const slides = parsePresentation(src.text).slides;
  const starts: number[] = [0];
  for (let i = 0; i < src.text.length; i++)
    if (src.text[i] === "\n") starts.push(i + 1);
  const blocks: string[] = [];
  slides.forEach((slide, index) => {
    const id = slide.attributes?.id;
    if (typeof id !== "string" || !memberSet.has(id)) return;
    const from = starts[slide.line - 1] ?? 0;
    const next = slides[index + 1];
    let to = next
      ? (starts[next.line - 1] ?? src.text.length)
      : src.text.length;
    while (to > from && /\s/.test(src.text[to - 1]!)) to -= 1;
    const block = src.text
      .slice(from, to)
      .replace(`{#${id}`, `{#${ids[id]!}`)
      .replace(/\r?\n/g, ctx.eol);
    blocks.push(block);
  });
  if (blocks.length) {
    let end = ctx.text.length;
    while (end > 0 && /\s/.test(ctx.text[end - 1]!)) end -= 1;
    edits.push({
      from: end,
      to: end,
      insert: blocks.map((block) => `${ctx.eol}${ctx.eol}${block}`).join(""),
    });
  }
  const result = applyEdits(text, edits);
  if (!result.ok) return result;
  const inputs = Object.keys(section.inputs ?? {}).length;
  return {
    ...result,
    preview: `${capital(instanceName(ctx.story, section.id, owned.title))} becomes a copy in this story and stops following ${
      args.source.title ? `“${args.source.title}”` : "its source"
    }: later changes there no longer reach it. ${members.length} ${
      members.length === 1 ? "scene is" : "scenes are"
    } copied; pictures and diagrams they show stay linked.${
      inputs ? " The values set for its inputs are not kept." : ""
    }`,
  };
}

// ---------------------------------------------------------------------------------------------
// Recovery when a source is withdrawn or unavailable: remove or replace one instance

/** Runs one story operation on the current text; a refusal stops the whole recovery. */
function step(
  text: string,
  run: (text: string) => SectionOpResult,
): { text: string } | SectionOpRefusal {
  const result = run(text);
  return result.ok ? { text: result.text } : result;
}

/** An edit dropping `id` from an owned section's id list `key`, in the list's own style. */
function memberRemoval(
  ctx: Ctx,
  section: YAMLMap,
  sectionId: string,
  key: "scenes" | "details",
  id: string,
): Edit | SectionOpRefusal | null {
  const pair = pairOf(section, key);
  if (!pair || !isSeq(pair.value)) return null;
  const seq = pair.value;
  const items = seq.items as YamlNode[];
  const gone = items.filter(
    (item) => isScalar(item) && (item as { value: unknown }).value === id,
  );
  if (!gone.length) return null;
  const rest = items.filter((item) => !gone.includes(item));
  if (!rest.length && key === "scenes")
    return refuse(
      "in-use",
      `Section ${sectionId} holds nothing but this shared section; give it another scene first.`,
      ctx.front.lineOf(rangeOf(pair.key)![0]),
    );
  if (isFlow(seq) || !rest.length) {
    const range = rangeOf(seq)!;
    const from = abs(ctx, range[0]);
    let to = abs(ctx, range[1]);
    while (to > from && /\s/.test(ctx.text[to - 1]!)) to -= 1;
    const values = rest.map((item) =>
      idValue(String((item as { value: unknown }).value)),
    );
    if (isFlow(seq)) return { from, to, insert: `[${values.join(", ")}]` };
    // The last detail of a block list: the key goes with it.
    return { ...pairSpan(ctx, pair), insert: "" };
  }
  // Block list: the member's own lines go.
  return { ...itemSpan(ctx, gone[0]!), insert: "" };
}

/** What removing one linked instance does to the links into it. */
export interface SectionRemovalPlan {
  /** Where links into the instance lead on to (its done destination), or null. */
  onward: string | null;
  /**
   * Each connection touching the instance, in order: led on (`retarget`) or removed. A
   * connection written without an id has `id` null: `removeSection` refuses it, never guesses.
   */
  connections: { id: string | null; retarget: boolean }[];
  /** Each other instance's exit that led to it: led on (`to` set) or unmapped (`to` null). */
  exits: { instance: string; exit: string; to: string | null }[];
  /** Links into the instance that now lead on. */
  led: number;
  /** Links into the instance that are removed. */
  cut: number;
}

/**
 * The one rule for what happens to links into a removed instance, shared by `removeSection` and
 * the studio's confirm text so the count it shows is what removal does. Every connection or exit
 * into the instance leads on to its done destination, unless that is the instance itself, the
 * link would start there, or a like link already leads there (then it is removed). A connection
 * out of the instance, or one that starts and ends on it, is removed; the latter counts as cut.
 */
export function sectionRemovalPlan(
  story: Story,
  id: string,
): SectionRemovalPlan {
  const section = story.sections.find((s) => s.id === id);
  const doneTo =
    section?.exits.find((exit) => exit.name === STORY_COMPLETION_EXIT)?.to ??
    null;
  const onward = doneTo !== null && doneTo !== id ? doneTo : null;
  const plan: SectionRemovalPlan = {
    onward,
    connections: [],
    exits: [],
    led: 0,
    cut: 0,
  };
  const repointed = new Set<string | null>();
  for (const c of story.connections) {
    const into = c.to === id;
    const outOf = c.from === id;
    if (!into && !outOf) continue;
    const parallel =
      into &&
      !outOf &&
      onward !== null &&
      (story.connections.some(
        (o) => o !== c && o.from === c.from && o.to === onward,
      ) ||
        repointed.has(c.from));
    const retarget =
      into && !outOf && onward !== null && c.from !== onward && !parallel;
    if (retarget) {
      repointed.add(c.from);
      plan.led += 1;
    } else if (into) plan.cut += 1;
    plan.connections.push({ id: c.id ?? null, retarget });
  }
  for (const other of story.sections) {
    if (other.kind !== "linked" || other.id === id || !other.id) continue;
    for (const exit of other.exits) {
      if (exit.to !== id) continue;
      const to = onward !== null && onward !== other.id ? onward : null;
      plan.exits.push({ instance: other.id, exit: exit.name, to });
      if (to === null) plan.cut += 1;
      else plan.led += 1;
    }
  }
  return plan;
}

export interface RemoveSectionArgs {
  /** The linked instance to remove. */
  instance: string;
}

/**
 * Removes one linked instance (a recovery choice for a withdrawn or unavailable source). Every
 * link that led to the instance (a connection, another instance's exit) leads on to the
 * instance's `done` destination, so the route stays connected; without one it is removed. The
 * instance's own exit map and inputs go with it, so does every connection that starts at it,
 * its stops, its place in an owned section and its layout entry. Nothing of the source stays.
 * An id the story does not use, or of anything that is not a linked instance, is refused.
 */
export function removeSection(
  text: string,
  args: RemoveSectionArgs,
): SectionOpResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const id = args?.instance;
  if (typeof id !== "string" || !STORY_ID.test(id))
    return refuse(
      "invalid-value",
      "Name the shared section to remove by its id.",
    );
  const section = linkedOf(ctx, id);
  if ("ok" in section) return section;
  const found = itemOf(ctx, "sections", id);
  if (!found || isFlow(found.item))
    return refuse(
      "unsupported-style",
      "The section is not written one key per line; write it so before changing it here.",
      section.line ?? undefined,
    );
  const plan = sectionRemovalPlan(ctx.story, id);
  const onward = plan.onward;
  // Only a local title names it: an instance without one would be named by its source.
  const name = section.title?.trim() ? ` ${nameOf(ctx.story, id)}` : "";

  // Links into the instance lead on to its done destination, or go.
  let current: { text: string } | SectionOpRefusal = { text };
  for (const c of ctx.story.connections) {
    if (c.to !== id && c.from !== id) continue;
    if (!c.id)
      return refuse(
        "in-use",
        `A connection without an id touches ${id}; remove it by hand.`,
        c.line ?? undefined,
      );
  }
  for (const act of plan.connections) {
    // Never null here: a connection without an id touching the instance was refused above.
    const connection = act.id!;
    current = act.retarget
      ? step(current.text, (t) =>
          retargetConnection(t, { id: connection, to: onward! }),
        )
      : step(current.text, (t) => deleteConnection(t, { id: connection }));
    if ("ok" in current) return current;
  }
  for (const move of plan.exits) {
    current = step(current.text, (t) =>
      mapSectionExit(t, {
        instance: move.instance,
        exit: move.exit,
        to: move.to,
      }),
    );
    if ("ok" in current) return current;
  }
  const { led, cut } = plan;
  for (const route of ctx.story.routes) {
    if (!route.id) continue;
    const routeId = route.id;
    for (const stop of route.stops) {
      if (stop !== id) continue;
      current = step(current.text, (t) =>
        removeStop(t, { route: routeId, stop: id }),
      );
      if ("ok" in current) return current;
    }
  }

  // The instance's own lines, its layout entry and its place in an owned section.
  const next = read(current.text);
  if ("ok" in next) return next;
  const edits: Edit[] = [];
  const sectionsPair = pairOf(next.envelope!, "sections")!;
  const list = sectionsPair.value as YAMLSeq;
  const block = itemOf(next, "sections", id)!.item;
  if (isFlow(list))
    return refuse(
      "unsupported-style",
      "The story's sections are a one-line list; write them one per line first.",
    );
  edits.push({
    ...(list.items.length === 1
      ? pairSpan(next, sectionsPair)
      : itemSpan(next, block)),
    insert: "",
  });
  for (const owner of next.story.sections) {
    if (owner.kind !== "owned" || !owner.id) continue;
    const map = itemOf(next, "sections", owner.id)?.item;
    if (!map) continue;
    for (const key of ["scenes", "details"] as const) {
      const edit = memberRemoval(next, map, owner.id, key, id);
      if (edit && "ok" in edit) return edit;
      if (edit) edits.push(edit);
    }
  }
  const layout = next.envelope && pairOf(next.envelope, "layout");
  if (layout && isMap(layout.value)) {
    const entries = layout.value.items as Pair[];
    const entry = entries.find((pair) => keyOf(pair) === id);
    if (entry) {
      if (isFlow(layout.value))
        return refuse(
          "unsupported-style",
          "The story's layout is a one-line map; write it one entry per line first.",
        );
      edits.push({
        ...pairSpan(next, entries.length === 1 ? layout : entry),
        insert: "",
      });
    }
  }
  const done = applyEdits(next.text, edits);
  if (!done.ok) return done;
  const links = led + cut;
  return {
    ...spanOf(text, done.text),
    preview: `Removes the shared section${name}; nothing of its source stays in this story.${
      !links
        ? ""
        : led && !cut
          ? ` ${links === 1 ? "The link" : `The ${links} links`} that led to it now ${links === 1 ? "leads" : "lead"} to ${nameOf(ctx.story, onward)}.`
          : !led
            ? ` ${links === 1 ? "The link" : `The ${links} links`} that led to it ${links === 1 ? "is" : "are"} removed.`
            : ` ${led} ${led === 1 ? "link" : "links"} that led to it now ${led === 1 ? "leads" : "lead"} to ${nameOf(ctx.story, onward)}; ${cut} ${cut === 1 ? "is" : "are"} removed.`
    }`,
  };
}

export interface ReplaceSectionArgs {
  /** The linked instance whose source is replaced; its id and its place stay. */
  instance: string;
  /** The new source, `<source>#<section id>`. */
  link: string;
  /** What the caller read of the new source's publication (title, exits, inputs). */
  source: SectionSourceInterface;
  /**
   * The instance's local title, written when given; when omitted the instance keeps no title
   * (any it held goes) and shows the new source's.
   */
  title?: string;
}

/** What a replacement could not carry over: the author maps or fills these again. */
export interface ReplaceSectionDropped {
  /** Exit mappings whose exit the new source does not declare, with where they led. */
  exits: { name: string; to: string }[];
  /** Input values the new source does not declare, or whose type no longer fits. */
  inputs: { name: string; value: string }[];
}

export type ReplaceSectionResult =
  (StoryOpSuccess & { dropped: ReplaceSectionDropped }) | SectionOpRefusal;

/** An edit writing a scalar key of a block map: the value in place, or a new line after `after`. */
function scalarEdit(
  ctx: Ctx,
  map: YAMLMap,
  key: string,
  value: string,
  after: string,
): Edit | SectionOpRefusal {
  const pair = pairOf(map, key);
  if (pair) {
    const scalar = pair.value;
    const type = isScalar(scalar) ? scalar.type : null;
    if (
      !isScalar(scalar) ||
      (type !== "PLAIN" && type !== "QUOTE_DOUBLE" && type !== "QUOTE_SINGLE")
    )
      return refuse(
        "unsupported-style",
        `The section's ${key} is not written as a value on its own line; write it so first.`,
        ctx.front.lineOf(rangeOf(pair.key)![0]),
      );
    const range = rangeOf(scalar)!;
    return { from: abs(ctx, range[0]), to: abs(ctx, range[1]), insert: value };
  }
  const anchor = pairOf(map, after) ?? (map.items as Pair[])[0]!;
  const at = pairSpan(ctx, anchor).to;
  return {
    from: at,
    to: at,
    insert: keyLines(ctx, keyColumn(ctx, map), key, value),
  };
}

/**
 * Replaces the source of one linked instance with another published section (a recovery
 * choice for a withdrawn or unavailable source). The instance keeps its id, its stops and
 * every link to it; any title it holds goes (or becomes the given local title), so no title of
 * the old source stays and the instance shows the new source's. Exit mappings and input values the new source declares stay; the
 * rest are removed and returned in `dropped` for the author to map or fill again. The new
 * source's interface is the caller's, read through the resolver, as for an insert.
 */
export function replaceSection(
  text: string,
  args: ReplaceSectionArgs,
): ReplaceSectionResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  const section = linkedOf(ctx, args?.instance);
  if ("ok" in section) return section;
  if (typeof args.link !== "string" || !LINK.test(args.link))
    return refuse(
      "invalid-value",
      "A shared section names its source as <story>#<section id>.",
    );
  const source = args.source;
  if (
    !source ||
    !oneLine(source.title) ||
    !Array.isArray(source.exits) ||
    !source.exits.every((name) => typeof name === "string") ||
    (source.inputs !== undefined && !Array.isArray(source.inputs))
  )
    return refuse(
      "invalid-value",
      "Pass the new section's title, exits and inputs as its source publication declares them.",
    );
  if (args.title !== undefined && !oneLine(args.title))
    return refuse("invalid-value", "The local title is one line of text.");
  const found = itemOf(ctx, "sections", section.id!);
  if (!found || isFlow(found.item))
    return refuse(
      "unsupported-style",
      "The section is not written one key per line; write it so before changing it here.",
      section.line ?? undefined,
    );
  const title = args.title ?? source.title;
  const dropped: ReplaceSectionDropped = { exits: [], inputs: [] };
  const staleExits: string[] = [];
  const exitsPair = pairOf(found.item, "exits");
  const keys =
    exitsPair && isMap(exitsPair.value)
      ? (exitsPair.value.items as Pair[]).map((pair) => keyOf(pair))
      : [];
  // Every key the new source does not declare goes, a null mapping included; only the ones
  // that led somewhere are reported.
  for (const name of new Set([...section.exits.map((e) => e.name), ...keys]))
    if (typeof name === "string" && !source.exits.includes(name)) {
      staleExits.push(name);
      const to = section.exits.find((e) => e.name === name)?.to ?? null;
      if (to !== null) dropped.exits.push({ name, to });
    }
  for (const [name, value] of Object.entries(section.inputs ?? {})) {
    const written = value === null || value === undefined ? "" : String(value);
    if (checkInputValue(name, written || null, source))
      dropped.inputs.push({ name, value: written });
  }
  const edits: Edit[] = [];
  for (const [key, wanted, written, after] of [
    ["link", args.link, refValue(args.link), "title"],
    ...(args.title !== undefined
      ? ([["title", args.title, textValue(args.title), "id"]] as const)
      : []),
  ] as const) {
    // A value that already reads back as wanted keeps its bytes (and its quoting).
    const pair = pairOf(found.item, key);
    if (pair && isScalar(pair.value) && pair.value.value === wanted) continue;
    const edit = scalarEdit(ctx, found.item, key, written, after);
    if ("ok" in edit) return edit;
    edits.push(edit);
  }
  // Without a local title the instance keeps none: the one it held (the old source's, or the
  // author's) goes, and it shows the new source's.
  const oldTitle = args.title === undefined && pairOf(found.item, "title");
  if (oldTitle) edits.push({ ...pairSpan(ctx, oldTitle), insert: "" });
  const written = applyEdits(text, edits);
  if (!written.ok) return written;
  let current: { text: string } | SectionOpRefusal = { text: written.text };
  for (const name of staleExits) {
    current = step(current.text, (t) => {
      const next = read(t);
      return "ok" in next
        ? next
        : setMapEntry(next, section.id!, "exits", name, null);
    });
    if ("ok" in current) return current;
  }
  for (const input of dropped.inputs) {
    current = step(current.text, (t) => {
      const next = read(t);
      return "ok" in next
        ? next
        : setMapEntry(next, section.id!, "inputs", input.name, null);
    });
    if ("ok" in current) return current;
  }
  const exitNames = dropped.exits.map((exit) => exit.name);
  const inputNames = dropped.inputs.map((input) => {
    const label = (args.source.inputs ?? []).find(
      (declared) => declared.name === input.name,
    )?.label;
    return label ? `“${label}”` : input.name;
  });
  const list = (names: string[]) =>
    names.length < 2
      ? names.join("")
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const unchanged = current.text === text;
  const old = section.title?.trim() ? nameOf(ctx.story, section.id) : null;
  return {
    ...spanOf(text, current.text),
    dropped,
    preview: unchanged
      ? `${old ?? "The shared section"} already follows “${title}”; nothing changes.`
      : `${old ? `${old} is replaced by the shared section` : "The shared section is replaced by"} “${source.title}” in the same place; the links to it stay.${
          exitNames.length
            ? ` It has no exit ${list(exitNames)}, so ${exitNames.length === 1 ? "that mapping is" : "those mappings are"} removed; map ${exitNames.length === 1 ? "it" : "them"} again if needed.`
            : ""
        }${
          inputNames.length
            ? ` The ${inputNames.length === 1 ? "value" : "values"} of ${list(inputNames)} ${inputNames.length === 1 ? "does" : "do"} not fit it and ${inputNames.length === 1 ? "is" : "are"} removed.`
            : ""
        }`,
  };
}

/** The section operations by name, for the studio's command log and DG-227 replay. */
export const SECTION_OPERATIONS = {
  createReusableSection,
  insertSectionInstance,
  mapSectionExit,
  setSectionInput,
  makeSectionCopy,
  removeSection,
  replaceSection,
} as const;
