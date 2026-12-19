/**
 * DG-368 (RS-32 operations contract section 3, the gap it names): `setSceneBeats`, the steps of a
 * diagram or illustration scene. One call is one action and one undo step:
 *
 * - `add`: a new step `{ id, label, focus? }` after the step `after` (null: first; omitted: last);
 *   the id is the caller's `beatId` or a seeded `bt-` id (the save-time id pass's rules), so a dry
 *   run and its save agree. A scene without `beats:` gets the key as its last line.
 * - `rename`: the step's `label` value, nothing else of it.
 * - `move`: the step's lines, cut and put after the step `after` (null: first).
 * - `remove`: the step's lines; removing the last step removes the `beats:` key.
 * - `figure` (DG-475): the step's `figure:`, where the live figure of an illustration scene stands
 *   at that step; a map sets it (written on one line), null clears it. `add` takes `figure` too.
 *   The shape is the envelope's rule (`readBeatFigure`, server/managed/story-figure.mjs); only an
 *   illustration scene's step takes one. Whether the part and the state exist is the figure
 *   model's, which this text-only operation cannot read: the story MCP tool checks it when it
 *   writes, and the story's resolution reports it (L-317).
 *
 * Same contract as the other tables (operations contract section 1): text in, text out, a splice
 * scoped to the lines it names, every other byte kept (comments inside a step move with it), a
 * typed refusal and no partial change otherwise, and a preview sentence. Writing what is already
 * there writes nothing. Steps written as a one-line list are refused (`unsupported-style`), as
 * the other envelope operations refuse flow style. A step's `label` is written plain when YAML
 * reads it back as the same text, double-quoted otherwise; `focus` as a one-line list of ids.
 *
 * Pure TypeScript, React free and I/O free. The dispatch module registers the table.
 */
import { isMap, isScalar, isSeq } from "yaml";
import type { Node as YamlNode, Pair, YAMLMap, YAMLSeq } from "yaml";
import { parsePresentation } from "../../../server/managed/story-source.mjs";
import { storyFrontMatter } from "../../../server/managed/story-envelope.mjs";
import type { StoryFrontMatter } from "../../../server/managed/story-envelope.mjs";
import { storyIdsOf } from "../../../server/managed/story-ids.mjs";
import { readBeatFigure } from "../../../server/managed/story-figure.mjs";
import type { BeatFigure } from "../../../server/managed/story-figure.mjs";
import type { SlideOpRefusal, SlideOpResult } from "./slide-ops";

export type SceneBeatsAction = "add" | "rename" | "move" | "remove" | "figure";

export interface SetSceneBeatsArgs {
  /** The diagram or illustration scene. */
  sceneId: string;
  action: SceneBeatsAction;
  /** The step: the one to rename, move or remove; for `add`, the new step's id (generated when omitted). */
  beatId?: string;
  /** `add` and `rename`: the step's label, one line. */
  label?: string;
  /** `add`: the element ids the step focuses. */
  focus?: string[];
  /** `add` and `move`: the step it goes after; null puts it first; omitted on `add`: last. */
  after?: string | null;
  /**
   * DG-475, `add` and `figure`, illustration scenes only: `{ progress?, state?: { part, name } }`
   * (docs/story-envelope.md section 4). On `figure` null clears the step's figure.
   */
  figure?: unknown;
}

export type SceneBeatsOperation = { op: "setSceneBeats" } & SetSceneBeatsArgs;

const ACTIONS: readonly SceneBeatsAction[] = [
  "add",
  "rename",
  "move",
  "remove",
  "figure",
];
const STEPPED_TYPES = new Set(["diagram", "illustration"]);
const ID = /^[a-z][a-z0-9-]{0,63}$/;
const BEAT_PREFIX = "bt-";
const MAX_LABEL = 200;
const RESERVED = /^(?:true|false|null|~|yes|no|on|off|y|n)$/i;
/** A label YAML reads back as itself when written plain. */
const PLAIN_LABEL = /^[A-Za-z][A-Za-z0-9 .,'()&/+-]*$/;

function refuse(
  reason: SlideOpRefusal["reason"],
  message: string,
  line?: number,
): SlideOpRefusal {
  return line === undefined
    ? { ok: false, reason, message }
    : { ok: false, reason, message, line };
}

const list = (items: readonly string[]): string =>
  items.length ? items.join(", ") : "none";

const keyOf = (pair: Pair): string =>
  isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
const pairOf = (map: YAMLMap, key: string): Pair | undefined =>
  (map.items as Pair[]).find((pair) => keyOf(pair) === key);
const rangeOf = (node: unknown): [number, number] | null => {
  const range = (node as { range?: [number, number, number] } | null)?.range;
  return range ? [range[0], range[1]] : null;
};
const isFlow = (node: unknown): boolean =>
  Boolean((node as { flow?: boolean } | null)?.flow);
const lineStart = (text: string, offset: number): number =>
  text.lastIndexOf("\n", offset - 1) + 1;
function lineEndAfter(text: string, offset: number): number {
  const lf = text.indexOf("\n", offset);
  return lf === -1 ? text.length : lf + 1;
}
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

const done = (before: string, after: string, preview: string) => ({
  ok: true as const,
  text: after,
  changed: changedSpan(before, after),
  preview,
});

/** A label as YAML text: plain when it reads back as itself, double-quoted otherwise. */
export function beatLabelValue(label: string): string {
  return PLAIN_LABEL.test(label) && !RESERVED.test(label)
    ? label
    : JSON.stringify(label);
}

// ---------------------------------------------------------------------------------------------
// Reading

interface Scene {
  text: string;
  eol: string;
  front: StoryFrontMatter;
  /** The scene's type: diagram or illustration. */
  type: string;
  map: YAMLMap;
  /** The `beats:` pair, when the scene has one. */
  pair: Pair | null;
  /** The steps in order, with their ids. */
  beats: { id: string | null; item: YAMLMap }[];
}

/** The absolute offset of the end of a node's content, past trailing blanks and comments of its own. */
function contentEnd(scene: Scene, node: unknown): number {
  const range = rangeOf(node)!;
  let end = scene.front.start + range[1];
  const start = scene.front.start + range[0];
  while (end > start && /\s/.test(scene.text[end - 1]!)) end -= 1;
  return end;
}

/** The lines of one step: from its dash's line to the end of its last line. */
function beatSpan(scene: Scene, item: YAMLMap): { from: number; to: number } {
  const from = lineStart(scene.text, scene.front.start + rangeOf(item)![0]);
  return { from, to: lineEndAfter(scene.text, contentEnd(scene, item) - 1) };
}

function sceneOf(text: string, sceneId: unknown): Scene | SlideOpRefusal {
  if (typeof text !== "string")
    return refuse("invalid-value", "A story source must be a string.");
  const front = storyFrontMatter(text);
  if (!front)
    return refuse(
      "no-front-matter",
      "The story has no front matter, so it has no diagram or illustration scenes.",
    );
  const root = front.document.contents;
  if (front.document.errors.length || !isMap(root))
    return refuse(
      "unreadable-envelope",
      "The front matter does not parse; fix it before changing a scene's steps.",
      1,
    );
  const story = pairOf(root, "story");
  const scenes =
    story && isMap(story.value) ? pairOf(story.value, "scenes") : null;
  const items =
    scenes && isSeq(scenes.value) ? (scenes.value.items as YamlNode[]) : [];
  const idOf = (item: YamlNode): string | null => {
    if (!isMap(item)) return null;
    const pair = pairOf(item, "id");
    return pair && isScalar(pair.value) ? String(pair.value.value) : null;
  };
  const map = items.find((item) => idOf(item) === sceneId);
  if (!map || !isMap(map)) {
    const slide = parsePresentation(text).slides.some(
      (s) => s.attributes.id === sceneId,
    );
    if (slide)
      return refuse(
        "invalid-value",
        `${String(sceneId)} is a slide; a slide's steps are its builds (setBuild, setBuildOrder).`,
      );
    const known = items
      .filter((item) => {
        if (!isMap(item)) return false;
        const type = pairOf(item, "type");
        return (
          isScalar(type?.value) && STEPPED_TYPES.has(String(type.value.value))
        );
      })
      .map(idOf)
      .filter((id): id is string => !!id);
    return refuse(
      "unknown-scene",
      `The story has no scene ${String(sceneId)}. Diagram and illustration scenes: ${list(known)}.`,
    );
  }
  const typePair = pairOf(map, "type");
  const type = isScalar(typePair?.value) ? String(typePair.value.value) : "";
  if (!STEPPED_TYPES.has(type))
    return refuse(
      "invalid-value",
      `Scene ${String(sceneId)} is ${type ? `${/^[aeiou]/.test(type) ? "an" : "a"} ${type} scene` : "a scene without a type"}; only a diagram or illustration scene has steps.`,
      front.lineOf(rangeOf(map)![0]),
    );
  if (isFlow(map))
    return refuse(
      "unsupported-style",
      `Scene ${String(sceneId)} is written in one line; write it one key per line first.`,
      front.lineOf(rangeOf(map)![0]),
    );
  const pair = pairOf(map, "beats") ?? null;
  const beats: Scene["beats"] = [];
  if (pair) {
    const value = pair.value as YAMLSeq | null;
    const line = front.lineOf(rangeOf(pair.key)![0]);
    if (!isSeq(value) || isFlow(value))
      return refuse(
        "unsupported-style",
        `The steps of ${String(sceneId)} are not written one per line; write each step as its own "- id:" block first.`,
        line,
      );
    for (const item of value.items as YamlNode[]) {
      if (!isMap(item) || isFlow(item))
        return refuse(
          "unsupported-style",
          `A step of ${String(sceneId)} is not written one key per line; write it that way first.`,
          line,
        );
      beats.push({ id: idOf(item), item });
    }
  }
  return { text, eol: eolOf(text), front, type, map, pair, beats };
}

// ---------------------------------------------------------------------------------------------
// New ids (the save-time id pass's rules: prefix, 3 to 8 base36 characters, never taken)

const BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";

function seeded(seed: string): () => number {
  let state = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    state ^= seed.charCodeAt(i);
    state = Math.imul(state, 0x01000193) >>> 0;
  }
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Every id the source names: slides, elements, envelope ids (scenes, beats, routes, …). */
function takenIds(text: string): Set<string> {
  const ids = new Set<string>(storyIdsOf(text));
  for (const match of text.matchAll(/\{#([a-z][a-z0-9-]{0,63})/g))
    ids.add(match[1]!);
  for (const match of text.matchAll(/\bid:\s*["']?([a-z][a-z0-9-]{0,63})/g))
    ids.add(match[1]!);
  return ids;
}

function newBeatId(text: string, sceneId: string, label: string): string {
  const taken = takenIds(text);
  const next = seeded(
    `${sceneId}\u0000${label}\u0000${text.length}\u0000${text}`,
  );
  for (let length = 3; length <= 8; length++)
    for (let tries = 0; tries < 8; tries++) {
      let suffix = "";
      while (suffix.length < length) suffix += BASE36[Math.floor(next() * 36)]!;
      const id = `${BEAT_PREFIX}${suffix}`;
      if (!taken.has(id)) return id;
    }
  let n = 1;
  while (taken.has(`${BEAT_PREFIX}${n}`)) n++;
  return `${BEAT_PREFIX}${n}`;
}

// ---------------------------------------------------------------------------------------------
// Writing

function labelArg(value: unknown): string | SlideOpRefusal {
  if (typeof value !== "string" || !value.trim())
    return refuse(
      "invalid-value",
      "A step needs a label: a few words, one line.",
    );
  const label = value.trim();
  if (/[\r\n]/.test(label))
    return refuse("invalid-value", "A step's label is one line.");
  if (label.length > MAX_LABEL)
    return refuse(
      "invalid-value",
      `A step's label is at most ${MAX_LABEL} characters; this one has ${label.length}.`,
    );
  return label;
}

/** The column of a step's dash, from an existing step or the scene's own keys (+2). */
function dashColumn(scene: Scene): number {
  const first = scene.beats[0]?.item;
  if (first) {
    const from = beatSpan(scene, first).from;
    const line = scene.text.slice(from, lineEndAfter(scene.text, from));
    return line.length - line.trimStart().length;
  }
  return keyColumn(scene) + 2;
}

function keyColumn(scene: Scene): number {
  const first =
    scene.front.start + rangeOf((scene.map.items[0] as Pair).key)![0];
  return first - lineStart(scene.text, first);
}

/** The text of a new step: `- id:`, `label:`, and `focus:` when it has one. */
function beatText(
  column: number,
  eol: string,
  id: string,
  label: string,
  focus: readonly string[],
  figure: string | null,
): string {
  const pad = " ".repeat(column);
  const inner = " ".repeat(column + 2);
  return (
    `${pad}- id: ${id}${eol}` +
    `${inner}label: ${beatLabelValue(label)}${eol}` +
    (focus.length ? `${inner}focus: [${focus.join(", ")}]${eol}` : "") +
    (figure ? `${inner}figure: ${figure}${eol}` : "")
  );
}

// ---------------------------------------------------------------------------------------------
// A step's figure (DG-475)

/** A part id or state name as YAML text: quoted when YAML would read it as something else. */
const figureName = (name: string): string =>
  RESERVED.test(name) ? JSON.stringify(name) : name;

/**
 * A figure argument read by the envelope's own rule: the one-line flow map to write (the keys the
 * caller gave, in the envelope's order) and its normalized value, or a refusal naming its problems.
 */
function figureArg(
  scene: Scene,
  sceneId: string,
  value: unknown,
): { text: string; figure: BeatFigure } | SlideOpRefusal {
  if (scene.type !== "illustration")
    return refuse(
      "invalid-value",
      `Scene ${sceneId} is a ${scene.type} scene; only a step of an illustration scene takes figure, where the scene's live figure stands at that step.`,
    );
  const { figure, problems } = readBeatFigure(value);
  if (!figure)
    return refuse(
      "invalid-value",
      `The step's figure does not read: ${problems.join("; ")}.`,
    );
  const given = value as { progress?: unknown; state?: unknown };
  const keys: string[] = [];
  if (Object.hasOwn(given, "progress"))
    keys.push(`progress: ${figure.progress}`);
  if (figure.state)
    keys.push(
      `state: { part: ${figureName(figure.state.part)}, name: ${figure.state.name === null ? "null" : figureName(figure.state.name)} }`,
    );
  return { text: `{ ${keys.join(", ")} }`, figure };
}

/** How a preview names a figure. */
function figureWords(figure: BeatFigure): string {
  const state = figure.state
    ? figure.state.name === null
      ? `, part ${figure.state.part} at rest`
      : `, part ${figure.state.part} in state ${figure.state.name}`
    : "";
  return `progress ${figure.progress}${state}`;
}

/** The offset a step goes at: after the step `after` (null: before the first), or at the end. */
function insertAt(
  scene: Scene,
  after: string | null | undefined,
  skip?: YAMLMap,
): number | SlideOpRefusal {
  const beats = scene.beats.filter((b) => b.item !== skip);
  if (after === undefined) {
    const last = beats[beats.length - 1];
    return last
      ? beatSpan(scene, last.item).to
      : beatSpan(scene, scene.beats[0]!.item).from;
  }
  if (after === null)
    return beats.length
      ? beatSpan(scene, beats[0]!.item).from
      : beatSpan(scene, scene.beats[0]!.item).from;
  const found = beats.find((b) => b.id === after);
  if (!found)
    return refuse(
      "unknown-id",
      `The scene has no step ${String(after)} to go after. Its steps: ${list(beats.flatMap((b) => (b.id ? [b.id] : [])))}.`,
    );
  return beatSpan(scene, found.item).to;
}

function stepOf(
  scene: Scene,
  sceneId: string,
  beatId: unknown,
): { id: string | null; item: YAMLMap; index: number } | SlideOpRefusal {
  const index = scene.beats.findIndex(
    (b) => typeof beatId === "string" && b.id === beatId,
  );
  if (index < 0)
    return refuse(
      "unknown-id",
      `Scene ${sceneId} has no step ${String(beatId)}. Its steps: ${list(scene.beats.flatMap((b) => (b.id ? [b.id] : [])))}.`,
    );
  return { ...scene.beats[index]!, index };
}

const steps = (n: number): string => `${n} step${n === 1 ? "" : "s"}`;

function add(scene: Scene, args: SetSceneBeatsArgs): SlideOpResult {
  const label = labelArg(args.label);
  if (typeof label !== "string") return label;
  const focus = args.focus ?? [];
  if (
    !Array.isArray(focus) ||
    focus.some((id) => typeof id !== "string" || !ID.test(id))
  )
    return refuse(
      "invalid-value",
      "focus is a list of element ids (a lower-case letter, then letters, digits and hyphens).",
    );
  let figure: string | null = null;
  if (args.figure !== undefined && args.figure !== null) {
    const read = figureArg(scene, args.sceneId, args.figure);
    if ("ok" in read) return read;
    figure = read.text;
  }
  let id: string;
  if (args.beatId !== undefined) {
    if (typeof args.beatId !== "string" || !ID.test(args.beatId))
      return refuse(
        "invalid-id",
        `${JSON.stringify(args.beatId)} is not an id: a lower-case letter, then up to 63 lower-case letters, digits and hyphens.`,
      );
    if (takenIds(scene.text).has(args.beatId))
      return refuse(
        "duplicate-id",
        `The id ${args.beatId} is taken in this story; give the step another one.`,
      );
    id = args.beatId;
  } else id = newBeatId(scene.text, args.sceneId, label);
  const { text, eol } = scene;
  if (!scene.pair) {
    if (args.after !== undefined && args.after !== null)
      return refuse(
        "unknown-id",
        `Scene ${args.sceneId} has no steps yet, so no step ${String(args.after)} to go after.`,
      );
    const column = keyColumn(scene);
    const last = scene.map.items[scene.map.items.length - 1] as Pair;
    const at = lineEndAfter(
      text,
      contentEnd(scene, last.value ?? last.key) - 1,
    );
    const block =
      `${" ".repeat(column)}beats:${eol}` +
      beatText(column + 2, eol, id, label, [...new Set(focus)], figure);
    return done(
      text,
      text.slice(0, at) + block + text.slice(at),
      `Scene ${args.sceneId}: step ${id} added, 1 step.`,
    );
  }
  if (!scene.beats.length)
    return refuse(
      "unsupported-style",
      `The steps of ${args.sceneId} are written as an empty list; write the first step as its own "- id:" block.`,
    );
  const at = insertAt(scene, args.after);
  if (typeof at !== "number") return at;
  const next =
    text.slice(0, at) +
    beatText(dashColumn(scene), eol, id, label, [...new Set(focus)], figure) +
    text.slice(at);
  const where =
    args.after === undefined
      ? ""
      : args.after === null
        ? " first"
        : ` after ${args.after}`;
  return done(
    text,
    next,
    `Scene ${args.sceneId}: step ${id} added${where}, ${steps(scene.beats.length + 1)}.`,
  );
}

function rename(scene: Scene, args: SetSceneBeatsArgs): SlideOpResult {
  const step = stepOf(scene, args.sceneId, args.beatId);
  if ("ok" in step) return step;
  const label = labelArg(args.label);
  if (typeof label !== "string") return label;
  const { text, eol } = scene;
  const pair = pairOf(step.item, "label");
  const value = beatLabelValue(label);
  const preview = `Scene ${args.sceneId}: step ${step.id} renamed to ${JSON.stringify(label)}.`;
  if (pair) {
    const range = rangeOf(pair.value);
    if (!isScalar(pair.value) || !range)
      return refuse(
        "unsupported-style",
        `The label of step ${step.id} is not written as a plain value on its line.`,
        scene.front.lineOf(rangeOf(pair.key)![0]),
      );
    if (pair.value.value === label) return done(text, text, preview);
    const from = scene.front.start + range[0];
    const to = scene.front.start + range[1];
    return done(text, text.slice(0, from) + value + text.slice(to), preview);
  }
  // No label yet: it goes on the line after the step's id.
  const idPair = pairOf(step.item, "id")!;
  const at = lineEndAfter(
    text,
    contentEnd(scene, idPair.value ?? idPair.key) - 1,
  );
  const first = scene.front.start + rangeOf(idPair.key)![0];
  const column = first - lineStart(text, first);
  return done(
    text,
    text.slice(0, at) +
      `${" ".repeat(column)}label: ${value}${eol}` +
      text.slice(at),
    preview,
  );
}

function move(scene: Scene, args: SetSceneBeatsArgs): SlideOpResult {
  const step = stepOf(scene, args.sceneId, args.beatId);
  if ("ok" in step) return step;
  if (args.after === undefined)
    return refuse(
      "invalid-value",
      "Name where the step goes: after, a step id, or null to put it first.",
    );
  if (args.after === step.id)
    return refuse("invalid-value", `Step ${step.id} cannot go after itself.`);
  const { text } = scene;
  const span = beatSpan(scene, step.item);
  const at = insertAt(scene, args.after, step.item);
  if (typeof at !== "number") return at;
  const rest = scene.beats.filter((b) => b.item !== step.item);
  const to =
    args.after === null ? 0 : rest.findIndex((b) => b.id === args.after) + 1;
  const preview = `Scene ${args.sceneId}: step ${step.id} moved to ${to + 1} of ${scene.beats.length}.`;
  if (to === step.index) return done(text, text, preview);
  const lines = text.slice(span.from, span.to);
  const without = text.slice(0, span.from) + text.slice(span.to);
  const target = at > span.from ? at - (span.to - span.from) : at;
  return done(
    text,
    without.slice(0, target) + lines + without.slice(target),
    preview,
  );
}

function remove(scene: Scene, args: SetSceneBeatsArgs): SlideOpResult {
  const step = stepOf(scene, args.sceneId, args.beatId);
  if ("ok" in step) return step;
  const { text } = scene;
  const left = scene.beats.length - 1;
  let from: number;
  let to: number;
  if (left === 0) {
    // The last step: the `beats:` key goes with it.
    const pair = scene.pair!;
    from = lineStart(text, scene.front.start + rangeOf(pair.key)![0]);
    to = beatSpan(scene, step.item).to;
  } else ({ from, to } = beatSpan(scene, step.item));
  return done(
    text,
    text.slice(0, from) + text.slice(to),
    `Scene ${args.sceneId}: step ${step.id} removed, ${left === 0 ? "no steps" : steps(left)} left.`,
  );
}

/**
 * DG-475: sets (a map) or clears (null) the figure of one step of an illustration scene. A step
 * without one gets `figure:` as its last line, at its keys' column; a written one is replaced in
 * place (a block map becomes one line) or its lines go. Writing what is there writes nothing.
 */
function setFigure(scene: Scene, args: SetSceneBeatsArgs): SlideOpResult {
  const step = stepOf(scene, args.sceneId, args.beatId);
  if ("ok" in step) return step;
  if (args.figure === undefined)
    return refuse(
      "invalid-value",
      "Name the step's figure: { progress?, state?: { part, name } }, or null to clear it.",
    );
  const { text, eol } = scene;
  const pair = pairOf(step.item, "figure");
  const keyAt = pair ? scene.front.start + rangeOf(pair.key)![0] : 0;
  const valueEnd = pair ? contentEnd(scene, pair.value ?? pair.key) : 0;
  if (args.figure === null) {
    const preview = `Scene ${args.sceneId}: step ${step.id} figure cleared.`;
    if (!pair) return done(text, text, preview);
    if (pair === step.item.items[0])
      return refuse(
        "unsupported-style",
        `The figure of step ${step.id} is written on its dash line; write the step's id first.`,
        scene.front.lineOf(rangeOf(pair.key)![0]),
      );
    const from = lineStart(text, keyAt);
    const to = lineEndAfter(text, valueEnd - 1);
    return done(text, text.slice(0, from) + text.slice(to), preview);
  }
  const read = figureArg(scene, args.sceneId, args.figure);
  if ("ok" in read) return read;
  const preview = `Scene ${args.sceneId}: step ${step.id} figure set to ${figureWords(read.figure)}.`;
  const line = `figure: ${read.text}`;
  if (pair) {
    if (text.slice(keyAt, valueEnd) === line) return done(text, text, preview);
    return done(
      text,
      text.slice(0, keyAt) + line + text.slice(valueEnd),
      preview,
    );
  }
  const first =
    scene.front.start + rangeOf((step.item.items[0] as Pair).key)![0];
  const column = first - lineStart(text, first);
  const at = beatSpan(scene, step.item).to;
  return done(
    text,
    text.slice(0, at) + `${" ".repeat(column)}${line}${eol}` + text.slice(at),
    preview,
  );
}

/** Adds, renames, moves or removes one step of a diagram or illustration scene, or sets its figure. */
export function setSceneBeats(
  text: string,
  args: SetSceneBeatsArgs,
): SlideOpResult {
  if (!args || typeof args !== "object")
    return refuse("invalid-value", "setSceneBeats takes sceneId and action.");
  if (!ACTIONS.includes(args.action))
    return refuse(
      "invalid-value",
      `${JSON.stringify(args.action)} is not a step action. Known: ${ACTIONS.join(", ")}.`,
    );
  const scene = sceneOf(text, args.sceneId);
  if ("ok" in scene) return scene;
  switch (args.action) {
    case "add":
      return add(scene, args);
    case "rename":
      return rename(scene, args);
    case "move":
      return move(scene, args);
    case "remove":
      return remove(scene, args);
    case "figure":
      return setFigure(scene, args);
  }
}

// ---------------------------------------------------------------------------------------------
// The table the dispatch module registers

export const SCENE_BEATS_OPERATIONS: Readonly<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the table dispatches validated objects, as SLIDE_OPERATIONS does
  Record<string, (text: string, args: any) => SlideOpResult>
> = Object.freeze({ setSceneBeats });
