/**
 * Scene structure operations of the stories rework (RS-32 operations contract, DG-363 and
 * DG-366): `duplicateScene`, `addDetailScene` and `setSceneVisibility`. Same contract as the
 * other story tables: text in, text out, a span-scoped result, a typed refusal and no partial
 * change otherwise, and a plain preview. Each operation is a chain of the existing operations
 * (`insertScene`, `createConnection`, `addStop`, `removeStop`, `markStopOptional`,
 * `markStopEssential`, `setSlideHeader`), so the bytes are exactly theirs; the only text this
 * module writes itself is the copy of a slide block or of a scene entry, which is the source's
 * own text with its ids replaced.
 *
 * This module imports the other tables for their building blocks and none imports it: the
 * dispatch module registers `SCENE_STRUCTURE_OPERATIONS`. Pure TypeScript, React free, I/O free.
 */
import { isMap, isScalar, isSeq } from "yaml";
import type { Node as YamlNode, Pair, YAMLMap, YAMLSeq } from "yaml";
import { parsePresentation } from "../../../server/managed/story-source.mjs";
import type { PresentationSourceSlide } from "../../../server/managed/story-source.mjs";
import {
  STORY_ID,
  compileStory,
  firstEnvelopeIds,
  storyFrontMatter,
} from "../../../server/managed/story-envelope.mjs";
import type {
  Story,
  StoryFrontMatter,
  StoryRoute,
} from "../../../server/managed/story-envelope.mjs";
import { envelopeIdsOf } from "../../../server/managed/story-ids.mjs";
import {
  addStop,
  createConnection,
  insertScene,
  markStopEssential,
  markStopOptional,
  removeStop,
  summarizeStoryChange,
} from "./story-ops";
import type { EnvelopeOptions, NewScene, StoryOpSuccess } from "./story-ops";
import { setSlideHeader } from "./slide-ops";
import type { SlideOpRefusal, SlideOpRefusalReason } from "./slide-ops";

/**
 * Every reason these operations refuse with. They add none to the slide reasons: `unknown-scene`,
 * `unknown-route`, `duplicate-id`, `invalid-id`, `invalid-value`, `in-section`, `last-stop`,
 * `implicit-route`, `out-of-range` and `unreadable-envelope` all exist already.
 */
export type SceneStructureRefusalReason = SlideOpRefusalReason;

export interface SceneStructureRefusal {
  ok: false;
  reason: SceneStructureRefusalReason;
  message: string;
  line?: number;
}

export type SceneStructureResult = StoryOpSuccess | SceneStructureRefusal;

export interface DuplicateSceneArgs {
  /** The slide or native scene to copy. */
  id: string;
  /** The copy's id; the source's id with the first free `-2`, `-3` ... suffix when omitted. */
  newId?: string;
  /** A native scene's beat ids, old to new; a beat left out gets a generated id. */
  ids?: Record<string, string>;
  /** A slide's copy gains `auto-animate=true`. Refused for a native scene. */
  autoAnimate?: boolean;
}

export type SceneVisibilityState = "stop" | "optional" | "off";

export interface SetSceneVisibilityArgs {
  id: string;
  /** A route id, or `"*"` for every route (only with `off`). */
  route: string;
  state: SceneVisibilityState;
  /** The index the stop takes when it is added (the end when omitted). */
  at?: number;
}

export interface AddDetailSceneArgs extends EnvelopeOptions {
  /** The scene the new one is a detail of. */
  from: string;
  scene: NewScene;
  /** The explore connection's label; an explore connection needs one. */
  label: string;
  connectionId?: string;
}

// ---------------------------------------------------------------------------------------------
// Helpers

function refuse(
  reason: SceneStructureRefusalReason,
  message: string,
  line?: number,
): SceneStructureRefusal {
  return line === undefined
    ? { ok: false, reason, message }
    : { ok: false, reason, message, line };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const BRACE_ID = /\{#([a-z][a-z0-9-]{0,63})/g;

const eolOf = (text: string): string => {
  const lf = text.indexOf("\n");
  return lf > 0 && text[lf - 1] === "\r" ? "\r\n" : "\n";
};

interface Ctx {
  text: string;
  eol: string;
  story: Story;
  slides: PresentationSourceSlide[];
}

function read(text: unknown): Ctx | SceneStructureRefusal {
  if (typeof text !== "string")
    return refuse("invalid-value", "A story source must be a string.");
  const slides = parsePresentation(text).slides;
  const { story } = compileStory(text, slides);
  if (!story)
    return refuse(
      "unreadable-envelope",
      "The story envelope cannot be read; fix it before changing the structure.",
    );
  return { text, eol: eolOf(text), story, slides };
}

/**
 * Every id a new id must avoid: envelope ids, slide ids, the ids written as `{#...}` and the
 * ids a slides-only story's first envelope writes (DG-462).
 */
function takenIds(ctx: Ctx): Set<string> {
  const ids = new Set<string>(envelopeIdsOf(ctx.text));
  for (const id of firstEnvelopeIds(ctx.story)) ids.add(id);
  for (const match of ctx.text.matchAll(BRACE_ID)) ids.add(match[1]!);
  for (const scene of ctx.story.scenes) if (scene.id) ids.add(scene.id);
  for (const section of ctx.story.sections) if (section.id) ids.add(section.id);
  for (const slide of ctx.slides) {
    const id = slide.attributes?.id;
    if (id) ids.add(id);
  }
  return ids;
}

function checkNewId(
  taken: ReadonlySet<string>,
  id: unknown,
  what: string,
): SceneStructureRefusal | null {
  if (typeof id !== "string" || !STORY_ID.test(id))
    return refuse(
      "invalid-id",
      `${what} id ${String(id)} is not an id: a lower-case letter, then up to 63 lower-case letters, digits and hyphens.`,
    );
  if (taken.has(id))
    return refuse(
      "duplicate-id",
      `The id ${id} is already used in this story.`,
    );
  return null;
}

/** `<id>-2`, `<id>-3` ... the first that is free (and still an id). */
function nextFree(base: string, taken: ReadonlySet<string>): string {
  for (let n = 2; ; n += 1) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** The result of a run of operations: the final text, its changed span and a preview. */
function finish(
  before: string,
  after: string,
  preview: string,
): StoryOpSuccess {
  const { previews: _previews, ...rest } = summarizeStoryChange(
    before,
    after,
    [],
  );
  void _previews;
  return { ...rest, preview };
}

const asRefusal = (
  r: ({ ok: false } & SlideOpRefusal) | SceneStructureRefusal,
) => r as SceneStructureRefusal;

const routeLabel = (route: StoryRoute): string =>
  route.title ? route.title : String(route.id);

// ---------------------------------------------------------------------------------------------
// duplicateScene

interface Edit {
  from: number;
  to: number;
  insert: string;
}

const rangeOf = (node: unknown): [number, number] | null => {
  const range = (node as { range?: [number, number, number] } | null)?.range;
  return range ? [range[0], range[1]] : null;
};
const keyOf = (pair: Pair): string =>
  isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
const pairOf = (map: YAMLMap, key: string): Pair | undefined =>
  (map.items as Pair[]).find((pair) => keyOf(pair) === key);
const isFlow = (node: unknown): boolean =>
  Boolean((node as { flow?: boolean } | null)?.flow);

const lineStart = (text: string, offset: number): number =>
  text.lastIndexOf("\n", offset - 1) + 1;
function lineEndAfter(text: string, offset: number): number {
  const lf = text.indexOf("\n", offset);
  return lf === -1 ? text.length : lf + 1;
}

function idScalar(map: YAMLMap): YamlNode | null {
  const pair = pairOf(map, "id");
  return pair && isScalar(pair.value) ? (pair.value as YamlNode) : null;
}

/** The `scenes` entry (a map) with this id, in the envelope, with its lines in `text`. */
function sceneEntry(
  text: string,
  front: StoryFrontMatter,
  id: string,
): { map: YAMLMap; from: number; to: number } | SceneStructureRefusal | null {
  const root = front.document.contents;
  if (!isMap(root)) return null;
  const storyPair = pairOf(root, "story");
  if (!storyPair || !isMap(storyPair.value)) return null;
  const scenes = pairOf(storyPair.value, "scenes");
  if (!scenes || !isSeq(scenes.value)) return null;
  for (const item of (scenes.value as YAMLSeq).items) {
    if (!isMap(item)) continue;
    const node = idScalar(item);
    if (!node || (node as { value?: unknown }).value !== id) continue;
    if (isFlow(scenes.value))
      return refuse(
        "unsupported-style",
        "The story's scenes are not a block list; write them one per line before copying one.",
        front.lineOf(rangeOf(scenes.value)![0]),
      );
    const range = rangeOf(item)!;
    const startAbs = front.start + range[0];
    let end = front.start + range[1];
    while (end > startAbs && /\s/.test(text[end - 1]!)) end -= 1;
    return {
      map: item,
      from: lineStart(text, startAbs),
      to: lineEndAfter(text, end - 1),
    };
  }
  return null;
}

/** The entry's text with its own id and each beat id replaced (beat ids by `beatIds`). */
function copyEntry(
  text: string,
  front: StoryFrontMatter,
  entry: { map: YAMLMap; from: number; to: number },
  newId: string,
  beatIds: ReadonlyMap<string, string>,
  eol: string,
): string {
  const replacements: Edit[] = [];
  const own = idScalar(entry.map);
  if (own) {
    const r = rangeOf(own)!;
    replacements.push({
      from: front.start + r[0],
      to: front.start + r[1],
      insert: newId,
    });
  }
  const beats = pairOf(entry.map, "beats");
  if (beats && isSeq(beats.value))
    for (const beat of (beats.value as YAMLSeq).items) {
      if (!isMap(beat)) continue;
      const node = idScalar(beat);
      const old = node ? String((node as { value?: unknown }).value) : null;
      if (!node || old === null || !beatIds.has(old)) continue;
      const r = rangeOf(node)!;
      replacements.push({
        from: front.start + r[0],
        to: front.start + r[1],
        insert: beatIds.get(old)!,
      });
    }
  replacements.sort((a, b) => b.from - a.from);
  let copy = text.slice(entry.from, entry.to);
  for (const r of replacements)
    copy =
      copy.slice(0, r.from - entry.from) +
      r.insert +
      copy.slice(r.to - entry.from);
  return copy.endsWith("\n") ? copy : copy + eol;
}

function applyEdits(text: string, edits: Edit[]): string {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.from - a.from))
    out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

/**
 * Copies a slide or a native scene. The copy follows its source in the text and on every route
 * that stops at the source (with the source's optional mark); connections are not copied. A
 * slide keeps every element id, so source and copy pair by id; a native scene's beats take new
 * ids. A slide's envelope entry (its explanation) is copied with the new id.
 */
export function duplicateScene(
  text: string,
  args: DuplicateSceneArgs,
): SceneStructureResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  if (!isObject(args) || typeof args.id !== "string")
    return refuse("invalid-value", "Name the scene to duplicate.");
  const id = args.id;
  if (args.ids !== undefined && !isObject(args.ids))
    return refuse("invalid-value", "ids maps old beat ids to new ones.");
  if (args.autoAnimate !== undefined && typeof args.autoAnimate !== "boolean")
    return refuse("invalid-value", "autoAnimate is true or false.");

  const section = ctx.story.sections.find((s) => s.id === id);
  if (section)
    return refuse(
      "in-section",
      `${id} is a section or a section instance; copy a shared section with makeSectionCopy.`,
    );
  const slideIndex = ctx.slides.findIndex((s) => s.attributes?.id === id);
  const scene = ctx.story.scenes.find((s) => s.id === id);
  if (slideIndex === -1 && !scene)
    return refuse("unknown-scene", `The story has no scene ${id}.`);
  const isSlide = slideIndex !== -1;
  if (!isSlide && args.autoAnimate !== undefined)
    return refuse(
      "invalid-value",
      "auto-animate belongs to slides; a diagram or other scene has none.",
    );

  const taken = takenIds(ctx);
  const newId = args.newId ?? nextFree(id, taken);
  const bad = checkNewId(taken, newId, "The copy's");
  if (bad) return bad;
  taken.add(newId);

  // Beat ids of a native scene.
  const beatIds = new Map<string, string>();
  const given = args.ids ?? {};
  if (isSlide && Object.keys(given).length)
    return refuse(
      "invalid-value",
      "ids maps the beats of a diagram scene; a slide has none.",
    );
  if (!isSlide) {
    const own = new Set(
      (scene?.beats ?? []).map((b) => b.id).filter((b): b is string => !!b),
    );
    for (const [old, next] of Object.entries(given)) {
      if (!own.has(old))
        return refuse(
          "invalid-value",
          `${id} has no beat ${old}; ids maps its beats.`,
        );
      const problem = checkNewId(taken, next, "The new beat's");
      if (problem) return problem;
      taken.add(next);
      beatIds.set(old, next);
    }
    for (const old of own)
      if (!beatIds.has(old)) {
        const next = nextFree(old, taken);
        taken.add(next);
        beatIds.set(old, next);
      }
  }

  const front = storyFrontMatter(text);
  const edits: Edit[] = [];

  if (isSlide) {
    const starts: number[] = [0];
    for (let i = 0; i < text.length; i++)
      if (text[i] === "\n") starts.push(i + 1);
    const heads = ctx.slides.map((slide) => starts[slide.line - 1] ?? 0);
    const from = heads[slideIndex]!;
    const next = heads[slideIndex + 1];
    let end = next ?? text.length;
    while (end > from && /\s/.test(text[end - 1]!)) end -= 1;
    const firstLineEnd = lineEndAfter(text, from);
    const header = text
      .slice(from, firstLineEnd)
      .replace(new RegExp(`\\{#${id}(?![a-z0-9-])`), `{#${newId}`);
    const copy = header + text.slice(firstLineEnd, end);
    edits.push(
      next === undefined
        ? { from: end, to: end, insert: `${ctx.eol}${ctx.eol}${copy}` }
        : { from: next, to: next, insert: `${copy}${ctx.eol}${ctx.eol}` },
    );
  }
  if (front && ctx.story.envelope) {
    const entry = sceneEntry(text, front, id);
    if (entry && "ok" in entry) return entry;
    if (entry)
      edits.push({
        from: entry.to,
        to: entry.to,
        insert: copyEntry(text, front, entry, newId, beatIds, ctx.eol),
      });
  }
  if (!edits.length)
    return refuse(
      "unknown-scene",
      `${id} has no text to copy: no slide and no entry in the envelope.`,
    );

  let current = applyEdits(text, edits);

  if (args.autoAnimate === true) {
    const header = setSlideHeader(current, {
      slideId: newId,
      set: { autoAnimate: true },
    });
    if (!header.ok) return asRefusal(header);
    current = header.text;
  }

  // The routes: the copy follows its source on every named route that stops at it.
  let routes = 0;
  for (const route of ctx.story.routes) {
    const at = route.stops.indexOf(id);
    if (at === -1) continue;
    routes += 1;
    if (route.implicit) continue; // the body order is the route
    const added = addStop(current, {
      route: route.id!,
      stop: newId,
      at: at + 1,
    });
    if (!added.ok) return asRefusal(added);
    current = added.text;
    if (route.optional.includes(id)) {
      const marked = markStopOptional(current, {
        route: route.id!,
        stop: newId,
      });
      if (!marked.ok) return asRefusal(marked);
      current = marked.text;
    }
  }

  const where =
    routes === 0
      ? "on no route"
      : routes === 1
        ? "on 1 route"
        : `on ${routes} routes`;
  return finish(
    text,
    current,
    `Scene ${id} duplicated as ${newId} ${where}${args.autoAnimate === true ? ", auto-animate on" : ""}.`,
  );
}

// ---------------------------------------------------------------------------------------------
// addDetailScene

/**
 * Adds a scene that is reached only by a labelled explore connection from `from`: the scene
 * after `from` in the text, on no route, and the connection. The bytes of `insertScene` and
 * `createConnection`.
 */
export function addDetailScene(
  text: string,
  args: AddDetailSceneArgs,
): SceneStructureResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  if (!isObject(args) || typeof args.from !== "string")
    return refuse("invalid-value", "Name the scene the detail belongs to.");
  if (!isObject(args.scene))
    return refuse("invalid-value", "Name the detail scene to add.");
  const places = new Set<string>();
  for (const s of ctx.story.scenes) if (s.id) places.add(s.id);
  for (const s of ctx.story.sections) if (s.id) places.add(s.id);
  if (!places.has(args.from))
    return refuse("unknown-scene", `The story has no scene ${args.from}.`);
  if (
    typeof args.label !== "string" ||
    !args.label.trim() ||
    /[\r\n]/.test(args.label)
  )
    return refuse(
      "invalid-value",
      "An explore connection needs a label: one line of text.",
    );
  const sceneId = (args.scene as { id?: unknown }).id;
  const taken = takenIds(ctx);
  const connectionId =
    args.connectionId ??
    (typeof sceneId === "string" && !taken.has(`cn-${sceneId}`)
      ? `cn-${sceneId}`
      : typeof sceneId === "string"
        ? nextFree(`cn-${sceneId}`, taken)
        : "cn-detail");

  // The route the scene is inserted on, so that its place in the text is after `from`.
  const named = ctx.story.routes.filter((r) => r.stops.includes(args.from));
  const host =
    named.find((r) => r.id === ctx.story.defaultRoute) ??
    named[0] ??
    ctx.story.routes.find((r) => r.id === ctx.story.defaultRoute) ??
    ctx.story.routes[0];
  const after = host?.stops.includes(args.from) ? args.from : null;

  const inserted = insertScene(text, {
    scene: args.scene,
    after,
    ...(host?.id ? { route: host.id } : {}),
    ...(args.defaultRouteTitle !== undefined
      ? { defaultRouteTitle: args.defaultRouteTitle }
      : {}),
  });
  if (!inserted.ok) return asRefusal(inserted);
  let current = inserted.text;

  // A slide goes after the nearest slide before it on the route: when `from` is not a stop of
  // a route, or is not a slide, move the new block to directly after `from`'s own block.
  if (args.scene.kind === "slide") {
    const moved = placeAfterSlide(current, args.from, args.scene.id);
    if (moved !== null) current = moved;
  }

  const connection = createConnection(current, {
    id: connectionId,
    from: args.from,
    to: sceneId as string,
    meaning: "explore",
    label: args.label,
    ...(args.defaultRouteTitle !== undefined
      ? { defaultRouteTitle: args.defaultRouteTitle }
      : {}),
  });
  if (!connection.ok) return asRefusal(connection);
  current = connection.text;

  // The scene is on no route: take it off the routes `insertScene` put it on.
  const after2 = read(current);
  if ("ok" in after2) return after2;
  for (const route of after2.story.routes) {
    if (!route.stops.includes(sceneId as string)) continue;
    const removed = removeStop(current, {
      route: route.id!,
      stop: sceneId as string,
    });
    if (!removed.ok) return asRefusal(removed);
    current = removed.text;
  }
  return finish(
    text,
    current,
    `New detail scene ${String(sceneId)} from ${args.from}, labelled "${args.label}".`,
  );
}

/**
 * Moves the slide block `slideId` to directly after the block of `fromId`, when `fromId` is a
 * slide and the block is not there already; null when nothing needs to move.
 */
function placeAfterSlide(
  text: string,
  fromId: string,
  slideId: string,
): string | null {
  const slides = parsePresentation(text).slides;
  const fromIndex = slides.findIndex((s) => s.attributes?.id === fromId);
  const newIndex = slides.findIndex((s) => s.attributes?.id === slideId);
  if (fromIndex === -1 || newIndex === -1 || newIndex === fromIndex + 1)
    return null;
  const eol = eolOf(text);
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i++)
    if (text[i] === "\n") starts.push(i + 1);
  const heads = slides.map((s) => starts[s.line - 1] ?? 0);
  const block = (i: number) => {
    const from = heads[i]!;
    let end = heads[i + 1] ?? text.length;
    while (end > from && /\s/.test(text[end - 1]!)) end -= 1;
    return { from, end, to: heads[i + 1] ?? text.length };
  };
  const moving = block(newIndex);
  const content = text.slice(moving.from, moving.end);
  // Take the block out, with the blank lines that separated it.
  const without =
    moving.to === text.length
      ? { from: block(newIndex - 1).end, to: moving.end }
      : { from: moving.from, to: moving.to };
  const target = block(fromIndex);
  const nextHead = heads[fromIndex + 1];
  const insert: Edit =
    nextHead === undefined
      ? { from: target.end, to: target.end, insert: `${eol}${eol}${content}` }
      : { from: nextHead, to: nextHead, insert: `${content}${eol}${eol}` };
  return applyEdits(text, [{ ...without, insert: "" }, insert]);
}

// ---------------------------------------------------------------------------------------------
// setSceneVisibility

const STATES: readonly string[] = ["stop", "optional", "off"];

/**
 * Puts a scene on a route as a stop or an optional stop, or takes it off (every route with
 * `"*"`). Writes exactly what `addStop`, `removeStop`, `markStopOptional`, `markStopEssential`
 * and `setSlideHeader` write; a scene already in the state asked for is a no-op. `off` also
 * removes the retired `hidden` flag of a slide.
 */
export function setSceneVisibility(
  text: string,
  args: SetSceneVisibilityArgs,
): SceneStructureResult {
  const ctx = read(text);
  if ("ok" in ctx) return ctx;
  if (!isObject(args) || typeof args.id !== "string")
    return refuse("invalid-value", "Name the scene.");
  if (typeof args.route !== "string" || !args.route)
    return refuse("invalid-value", "Name a route, or * for every route.");
  if (typeof args.state !== "string" || !STATES.includes(args.state))
    return refuse(
      "invalid-value",
      `${String(args.state)} is not a visibility: stop, optional or off.`,
    );
  if (args.route === "*" && args.state !== "off")
    return refuse(
      "invalid-value",
      "Every route (*) goes only with off; name the route to put the scene on one.",
    );
  const id = args.id;
  const scene = ctx.story.scenes.find((s) => s.id === id);
  const section = ctx.story.sections.find((s) => s.id === id);
  if (!scene && !section)
    return refuse("unknown-scene", `The story has no scene ${id}.`);
  if (!ctx.story.envelope)
    return refuse(
      "implicit-route",
      "A slides-only story's route is its visible slides in order; use setSlideHeader to hide a slide, or create a named route first.",
    );

  let targets: StoryRoute[];
  if (args.route === "*")
    targets = ctx.story.routes.filter((r) => r.stops.includes(id));
  else {
    const route = ctx.story.routes.find((r) => r.id === args.route);
    if (!route)
      return refuse("unknown-route", `The story has no route ${args.route}.`);
    targets = [route];
  }

  let current = text;
  for (const route of targets) {
    const on = route.stops.includes(id);
    const optional = route.optional.includes(id);
    const stepRoute = { route: route.id! };
    const run = (
      r: { ok: true; text: string } | SlideOpRefusal | SceneStructureRefusal,
    ): SceneStructureRefusal | null => {
      if (!r.ok) return asRefusal(r);
      current = r.text;
      return null;
    };
    let refused: SceneStructureRefusal | null = null;
    if (args.state === "off") {
      if (on) refused = run(removeStop(current, { ...stepRoute, stop: id }));
    } else if (args.state === "optional") {
      if (!on)
        refused = run(
          addStop(current, {
            ...stepRoute,
            stop: id,
            ...(args.at !== undefined ? { at: args.at } : {}),
          }),
        );
      if (!refused && (!on || !optional))
        refused = run(markStopOptional(current, { ...stepRoute, stop: id }));
    } else if (!on) {
      refused = run(
        addStop(current, {
          ...stepRoute,
          stop: id,
          ...(args.at !== undefined ? { at: args.at } : {}),
        }),
      );
    } else if (optional) {
      refused = run(markStopEssential(current, { ...stepRoute, stop: id }));
    }
    if (refused) return refused;
  }

  let hiddenRemoved = false;
  if (args.state === "off" && scene?.hidden) {
    const header = setSlideHeader(current, { slideId: id, unset: ["hidden"] });
    if (!header.ok) return asRefusal(header);
    current = header.text;
    hiddenRemoved = true;
  }

  const name =
    args.route === "*"
      ? "every route"
      : routeLabel(ctx.story.routes.find((r) => r.id === args.route)!);
  const tail = hiddenRemoved ? "; hidden removed" : "";
  const preview =
    args.state === "off"
      ? `Scene ${id} is off ${name}${tail}.`
      : args.state === "optional"
        ? `Scene ${id} is optional on ${name}.`
        : `Scene ${id} is a stop of ${name}.`;
  return finish(text, current, preview);
}

// ---------------------------------------------------------------------------------------------
// The table the dispatch module registers

export const SCENE_STRUCTURE_OPERATIONS: Readonly<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the table dispatches validated objects, as the other tables do
  Record<string, (text: string, args: any) => SceneStructureResult>
> = Object.freeze({
  duplicateScene,
  addDetailScene,
  setSceneVisibility,
});

/** The names `SCENE_STRUCTURE_OPERATIONS` holds. */
export const SCENE_STRUCTURE_OPERATION_NAMES = Object.freeze(
  Object.keys(SCENE_STRUCTURE_OPERATIONS),
);
