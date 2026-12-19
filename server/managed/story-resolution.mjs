import { StoreError } from "./store-errors.mjs";
import { unfinishedArea, unfinishedScenes } from "./story-save-problems.mjs";
import { slideShownName, UNTITLED_SLIDE } from "./story-slide-name.mjs";
import { createServiceContext } from "./service-context.mjs";
import {
  INFRASTRUCTURE,
  createSourceSelection,
  requireAuthoring,
} from "./source-selection.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { evaluatePolicy } from "./policy.mjs";
import { outOfTrash } from "./owned-charts.mjs";
import { requireUuid } from "./facts.mjs";
import { DOCUMENT_BUDGETS } from "./document-references.mjs";
import { MAX_DOCUMENT_PINS } from "./document-pins.mjs";
import { partStatus } from "./document-resolution.mjs";
import { parsePresentation } from "./story-source.mjs";
import { sceneLinksOf } from "./story-links.mjs";
import { waitingScreenSource } from "./story-waiting.mjs";
import {
  presentationFront,
  publicationReader,
  approvedTemplateVersion,
  defaultTemplateName,
  resolveTemplate,
  templateOf,
} from "./story-templates.mjs";
import {
  compileStory,
  effectiveStops,
  STORY_COMPLETION_EXIT,
  STORY_ID,
  storyDuration,
  storyLinkTarget,
} from "./story-envelope.mjs";
import { MOTION_DEFAULTS } from "./story-compile.mjs";
import { lru } from "./lru.mjs";
import { safeYaml } from "./safe-yaml.mjs";
import { beatFigureProblem, figureTargets } from "./story-figure.mjs";
import { STAGE_TRANSITIONS, storyStage } from "../../src/spec/story-stage.mjs";
import { readChart } from "../../src/spec/chart-source.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

/**
 * DG-288 (RS-26 studies 3 and 6): the story resolver and the session manifest.
 *
 * A story (kind `story`) names things it does not own: shared sections of other stories
 * (`link: ws/<story id>#<section id>` in the `story:` envelope; DG-613: the id may also name one
 * scene or one route of that story, which plays as an instance with the single exit `done`) and
 * the assets of its asset
 * scenes (`ref: ws/<id>` of a diagram, illustration, chart, document excerpt or image scene). This
 * module resolves them for one reader into the session manifest the player, Explore, the
 * handout and MCP read (consumer contract: src/story-player/manifest.ts).
 *
 * Pure core, `resolveStory({ root, lookup, budgets })`: no store, no policy, no I/O. `lookup`
 * answers one reference for the reader (null when the reader may not read it). The service,
 * `createStoryResolution(config)`, builds `lookup` over the policy-checked source selection the
 * document resolver uses (document-resolution.mjs), inside one read transaction.
 *
 * Runtime identity (study 1/2): a scene or instance reached through instance `in-a` is keyed
 * `in-a/<id>`; ids never hold `/`. Scene, section and instance ids share one namespace.
 *
 * Statuses. Readable: `ok` (one status for everything the reader may see, slides, story-owned
 * scenes, asset scenes and shared sections alike). Placeholders, the document resolver's names
 * where it has them: `restricted` (unknown, unreadable or wrong-kind target; identical for all
 * three), `withdrawn` (the source is in the Trash and the reader could read it otherwise),
 * `missing` (a readable source lacks the shared section, scene or route, or the reference is not
 * a `ws/` one),
 * `cycle`, `too-deep`, `over-budget`. A placeholder is exactly `{ id, status, fallback }`:
 * the consumer's own key, the status and the consuming author's fallback ("" when none). No
 * title, thumbnail, notes, scenes, exits or source id of the unreadable target.
 *
 * Budgets (DOCUMENT_BUDGETS, the document resolver's, unchanged until study 8 measures):
 * every linked-section instance and every asset scene is one embed; the 61st and later are
 * `over-budget`. An instance whose source story is already on the link path is `cycle`; an
 * instance inside a section at depth 3 (the story is 0) is `too-deep`. At most
 * MAX_DOCUMENT_PINS (99) distinct referenced documents per source text; later ones are
 * `over-budget`. A linked source text is charged to `sourceBytes` once per distinct revision
 * (the root is not charged); a section's resolved bytes (the UTF-8 JSON of its own member
 * scenes plus their slide notes) once per distinct (revision, section); the root's text counts
 * from the start. Order per reference, as documents: embeds, cycle, depth, pins, readability,
 * source bytes, section lookup, resolved bytes. Nothing below a refused node is looked up.
 *
 * Chart scenes (DG-558): the beats are the chart's own steps, beat n the step n, read from the
 * revision the scene shows, so the story holds no second list. `beats` and `beatIds` are their
 * count and ids; a chart without steps, or one that cannot be read, has one position. The chart's
 * text is charged to `sourceBytes` once per distinct revision, as a linked source's is. The steps
 * of a revision are remembered across requests (`steppedBeatsOf`), because reading a large chart
 * takes up to half a second; the lookup has checked the reader's access before they are asked for.
 * Whiteboard scenes (DG-539) play the board's own walkthrough steps the same way.
 *
 * Figure beats (DG-475): a beat of an illustration scene may name a figure progress or state
 * (story-figure.mjs). Only here is the illustration read, so only here is the part and the
 * state checked against its figure model (`figureTargets`, the hero parts with states): a beat
 * figure that does not fit is left out (its `beatFigures` entry is null) and is the error L-317,
 * naming the scene key and the beat; the story never invents a part. The illustration's text is
 * read only when a beat names a figure, is charged to `sourceBytes` once per distinct revision as
 * a chart's is (an over-budget scene is the `over-budget` placeholder), and its targets are
 * remembered per revision. `beatFigures` is sent, aligned with the beats, only when at least one
 * beat's figure fits.
 *
 * Follow model (study 3). A reference the containing revision pins (`dependencies`, recorded
 * at save, part b of DG-288) resolves exactly as a document's part (`partStatus`). A reference
 * without a pin follows its current publication the reader may read (the head draft too in
 * the revision views, when the reader may author it); a trashed one is `withdrawn` when the
 * reader could read its last publication were it not in the Trash. `publication-approved` is
 * exactly the approval's recorded dependency set: an unpinned reference is `restricted` there
 * (`referenceStatus`).
 *
 * Text limits (MANIFEST_LIMITS, the schema's): titles, labels, fallbacks, beat ids and a
 * scene's `fragment` are clamped. Keys are never clamped (two keys must not collide): an id
 * the compiler refuses (STORY_ID, at most 64 characters, no `/`) is not followed here either,
 * so a key is at most four ids deep and well inside the schema's 400.
 *
 * Motion (DG-367, RS-32 motion contract sections 2 and 7): the manifest carries every input of
 * the transition order the player resolves (`src/story-player/stage/transition-resolve.ts`):
 * a connection's `transition` (from its `transition:`), a scene's `transition` (a slide header's
 * `transition=`, a native scene's `transition:`) and a slide's `autoAnimate` (`auto-animate=true`),
 * the root story's `defaults.transition`, and the design's `stage.transition` and `motion` block
 * (`storyDesign`, sent by the service when the reader may read the design). Only the four
 * transition names (`STAGE_TRANSITIONS`) are sent; any other value is the compiler's L-007 and
 * is left out, so the next place decides. A route's stops are `effectiveStops`: in a story with
 * routes a slide whose retired `hidden=true` keeps it off every route (L-413) is on none.
 *
 * Autoplay (DG-371, RS-32 autoplay contract section 1): a scene's `duration` (a slide header's
 * `duration=`, a native scene's `duration:`) and the root story's `defaults.duration`, whole
 * seconds 1 to 300 (`storyDuration`); any other value is the compiler's L-414 and is left out,
 * so the story's default or the player's 8 seconds decides.
 *
 * Exit compatibility (study 3, S22): an exit a linked instance maps that its source section no
 * longer declares is diagnostic L-316 and the mapping is dropped; a connection of the source
 * that ends in an exit the instance does not map (or the source no longer declares) is
 * suspended: no connection, diagnostic L-316. Never retargeted. DG-294: an exit the source
 * renamed and keeps under `exitAliases` (old name -> current exit) maps the current exit.
 */

export const STORY_VIEWS = Object.freeze([
  "revision-live",
  "revision-pinned",
  "publication-live",
  "publication-approved",
]);
export const DEFAULT_STORY_VIEW = "publication-live";
/**
 * DG-292: the manifest's audience modes. `explore` (a reader walking the story) omits presenter
 * notes; `present` (DG-291) carries them for anyone who can read the scene (S15). No mode keeps
 * the DG-288 payload, which carries them as `present` does.
 */
export const STORY_MODES = Object.freeze(["explore", "present"]);
export const READABLE_STATUS = "ok";
export const PLACEHOLDER_STATUSES = Object.freeze([
  "restricted",
  "withdrawn",
  "missing",
  "cycle",
  "too-deep",
  "over-budget",
]);
export const STORY_BUDGETS = Object.freeze({
  ...DOCUMENT_BUDGETS,
  pins: MAX_DOCUMENT_PINS,
});
/** Scene types whose `ref` names an Atlas asset, and the dependency kind each expects. */
export const ASSET_SCENE_KINDS = Object.freeze({
  diagram: "diagram",
  illustration: "diagram",
  chart: "chart",
  whiteboard: "whiteboard",
  "document-excerpt": "doc",
  image: "image",
});
/** The `references`-stage diagnostics for story targets (siblings of L-301..L-303). */
export const STORY_REFERENCE_CODES = Object.freeze({
  "L-311": { severity: "error", status: ["restricted", "missing"] },
  "L-312": { severity: "error", status: ["cycle"] },
  "L-313": { severity: "warn", status: ["withdrawn"] },
  "L-314": { severity: "error", status: ["too-deep"] },
  "L-315": { severity: "error", status: ["over-budget"] },
  "L-316": { severity: "warn", status: [] },
  // DG-475: a beat's figure names a progress or state the illustration's figure model lacks.
  "L-317": { severity: "error", status: [] },
});
const REPAIR = "Pin an older version or remove the link.";
const MESSAGE = Object.freeze({
  restricted: (key) => `${key} cannot be shown: it is not available.`,
  missing: (key) => `${key} cannot be shown: it is not available.`,
  cycle: (key) => `${key} links a story that is already on its link path.`,
  withdrawn: (key) => `${key} cannot be shown: its source was withdrawn.`,
  "too-deep": (key) =>
    `${key} is nested deeper than ${DOCUMENT_BUDGETS.includeDepth} shared sections.`,
  "over-budget": (key) => `${key} is over the story's resolution budget.`,
});
const CODE_OF = Object.freeze({
  restricted: "L-311",
  missing: "L-311",
  cycle: "L-312",
  withdrawn: "L-313",
  "too-deep": "L-314",
  "over-budget": "L-315",
});
const WS =
  /^ws\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:#(.+))?$/;
/** P37: a draft revision is presented as one (the slide adapter's Draft strip). */
const kindOfHit = (hit) => (hit.status === "draft" ? "draft" : "publication");
const utf8Bytes = (text) => Buffer.byteLength(text, "utf8");
const join = (path, id) => (path ? `${path}/${id}` : id);
/** The StoryManifest schema's text limits (schema/managed-api.v1.json). */
export const MANIFEST_LIMITS = Object.freeze({
  title: 400,
  fallback: 2000,
  beatId: 64,
  beatIds: 256,
  fragment: 400,
});
/** DG-475: a beat figure as the manifest sends it (a fresh copy, never the compiled object). */
const copyFigure = (figure) =>
  figure
    ? {
        progress: figure.progress,
        ...(figure.state
          ? { state: { part: figure.state.part, name: figure.state.name } }
          : {}),
      }
    : null;
/** An id the resolver follows: the compiler's own rule (story-envelope.mjs STORY_ID). */
const validId = (id) => typeof id === "string" && STORY_ID.test(id);
/** `text` cut to `max` code points (the schema's `maxLength` unit); never splits one. */
export function clamp(text, max) {
  if (typeof text !== "string") return "";
  if (text.length <= max) return text;
  const points = [...text];
  return points.length <= max ? text : points.slice(0, max).join("");
}
const budgetsOf = (budgets) => {
  const out = { ...STORY_BUDGETS };
  for (const [key, value] of Object.entries(budgets ?? {}))
    if (value !== undefined) out[key] = value;
  return out;
};

/** `ws/<uuid>` (and its fragment) of a reference as written, or null. */
export function wsReference(ref) {
  const match = typeof ref === "string" ? WS.exec(ref) : null;
  return match ? { documentId: match[1], fragment: match[2] ?? null } : null;
}

/** What the manifest calls a scene without a title that is not a slide. */
const SCENE_KIND_NAMES = {
  diagram: "Diagram",
  illustration: "Illustration",
  chart: "Chart",
  whiteboard: "Whiteboard",
  "document-excerpt": "Document excerpt",
  image: "Image",
  demo: "Web demo",
  video: "Video",
};

/** DG-558: the steps a chart scene plays as its beats, `[{ id }]`; none for an unreadable chart. */
export function chartSceneBeats(text) {
  const chart = typeof text === "string" ? readChart(text).chart : null;
  return (chart?.steps ?? []).map((step) => ({ id: step.id }));
}

/** DG-539: the walkthrough steps a whiteboard scene plays as its beats; none for an unreadable board. */
export function whiteboardSceneBeats(text) {
  const board = typeof text === "string" ? loadWhiteboard(text).board : null;
  return (board?.steps ?? []).map((step) => ({ id: step.id }));
}

const STEPPED_SCENE_BEATS = {
  chart: chartSceneBeats,
  whiteboard: whiteboardSceneBeats,
};

/** How many chart and whiteboard revisions keep their steps in memory. */
export const CHART_BEATS_CACHE_ENTRIES = 2048;
const chartBeats = lru(CHART_BEATS_CACHE_ENTRIES);

/**
 * DG-475: the figure targets of an illustration revision (`figureTargets` of its root
 * `figure`), parsed once per revision; null when the text is no figure model or past the read
 * budget.
 */
const illustrationFigures = lru(CHART_BEATS_CACHE_ENTRIES);
export function illustrationFigureTargets(text) {
  if (typeof text !== "string") return null;
  try {
    const read = safeYaml(text);
    return read.ok ? figureTargets(read.value?.figure) : null;
  } catch (error) {
    if (error instanceof StoreError) return null;
    throw error;
  }
}
function figureTargetsOf(revisionId, text) {
  if (illustrationFigures.has(revisionId))
    return illustrationFigures.get(revisionId);
  const targets = illustrationFigureTargets(text);
  if (typeof text === "string") illustrationFigures.set(revisionId, targets);
  return targets;
}

/**
 * The steps of a stored chart or whiteboard revision, parsed once: a revision's text never
 * changes, and a revision id names one revision of one kind.
 */
function steppedBeatsOf(type, revisionId, text) {
  const known = chartBeats.get(revisionId);
  if (known) return known;
  const beats = Object.freeze(
    STEPPED_SCENE_BEATS[type](text).map(Object.freeze),
  );
  // An answer without a text says nothing about the revision.
  if (typeof text === "string") chartBeats.set(revisionId, beats);
  return beats;
}

/**
 * One story source read for resolution: its title, its envelope structure (story-envelope.mjs,
 * null when the envelope cannot be read), its diagnostics, and its slides' presenter notes.
 */
export function compileStorySource(text) {
  const parsed = parsePresentation(text);
  const { story, diagnostics } = compileStory(text, parsed.slides);
  const notes = new Map();
  const names = new Map();
  const motion = new Map();
  for (const slide of parsed.slides) {
    const id = slide.attributes?.id;
    if (id && slide.notes?.text) notes.set(id, slide.notes.text);
    if (id) names.set(id, slideShownName(slide));
    if (id) {
      const header = slideHeader(slide);
      const own = transitionName(header.transition);
      const duration = storyDuration(header.duration);
      const said = {
        ...(own ? { transition: own } : {}),
        ...(header["auto-animate"] === "true" ? { autoAnimate: true } : {}),
        ...(duration !== null ? { duration } : {}),
      };
      if (Object.keys(said).length) motion.set(id, said);
    }
  }
  const front = parsed.frontMatter?.data;
  const title = front?.title;
  const defaultTransition = transitionName(front?.defaults?.transition);
  const defaultDuration = storyDuration(front?.defaults?.duration);
  const defaults = {
    ...(defaultTransition ? { transition: defaultTransition } : {}),
    ...(defaultDuration !== null ? { duration: defaultDuration } : {}),
  };
  return {
    title: typeof title === "string" ? title : "",
    story,
    diagnostics,
    notes,
    names,
    motion,
    // DG-370: the slides' scene links, each a derived go-to connection of the manifest.
    links: sceneLinksOf(parsed.slides),
    ...(Object.keys(defaults).length ? { defaults } : {}),
  };
}

/**
 * DG-370: the derived go-to connections of the slides' scene links (`pairs` `[from, to]` runtime
 * keys, in source order): one per distinct pair, none from a scene to itself and none where an
 * authored go-to already joins the two. Each is `{ id: "link:<from>:<to>", from, to, meaning:
 * "goto", label: "", via: null, derived: "link" }`; `:` is in no id or key, so a derived id
 * never meets an authored one.
 */
export function linkConnections(pairs, authored = []) {
  const seen = new Set(
    authored
      .filter((c) => c.meaning === "goto")
      .map((c) => `${c.from}\n${c.to}`),
  );
  const out = [];
  for (const [from, to] of pairs) {
    const pair = `${from}\n${to}`;
    if (from === to || seen.has(pair)) continue;
    seen.add(pair);
    out.push({
      id: `link:${from}:${to}`,
      from,
      to,
      meaning: "goto",
      label: "",
      via: null,
      derived: "link",
    });
  }
  return out;
}

/**
 * DG-367: what the manifest sends of a slide's header motion (`said`, `compileStorySource`'s
 * `motion` entry): its `autoAnimate`, and its `transition` only when the design lists it
 * (`listed`, the design's `motion.transitions`); else the slide names none.
 */
function slideMotion(said, listed) {
  if (!said) return {};
  const { transition, ...rest } = said;
  return {
    ...(transition && listed.has(transition) ? { transition } : {}),
    ...rest,
  };
}

/** A slide header's attributes as `{ key: value }` (the parser's `{#id key=value}`). */
function slideHeader(slide) {
  const out = Object.create(null);
  for (const attribute of slide.attributes?.attributes ?? [])
    if (
      typeof attribute?.key === "string" &&
      typeof attribute.value === "string" &&
      !Object.hasOwn(out, attribute.key)
    )
      out[attribute.key] = attribute.value;
  return out;
}

/** One of the four transition names, else null (another value is the compiler's L-007). */
export const transitionName = (value) =>
  typeof value === "string" && STAGE_TRANSITIONS.includes(value) ? value : null;

const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const MOTION_NAMES_MAX = 64;
const SPEED_RANGE = [100, 1200];

/**
 * DG-367: what the player reads of a Story design (`template` the parsed design manifest, the
 * `story-template` schema's shape), or null without one: `stage.transition` (fade when the
 * design sets none, as `storyStage` reads it) and the `motion` block with the section 1 defaults
 * for the keys the design leaves out (`exits`, `speeds`, `easings`; `meaning` empty). Names
 * only, never a curve or keyframe (owner decision 2026-11-21: the design's named presets).
 */
export function storyDesign(template) {
  if (!template || typeof template !== "object") return null;
  const motion =
    template.motion && typeof template.motion === "object"
      ? template.motion
      : {};
  const names = (value, fallback = []) =>
    (Array.isArray(value) ? value : fallback)
      .filter((name) => typeof name === "string" && NAME.test(name))
      .filter((name, index, all) => all.indexOf(name) === index)
      .slice(0, MOTION_NAMES_MAX);
  const speeds = { ...MOTION_DEFAULTS.speeds };
  if (motion.speeds && typeof motion.speeds === "object")
    for (const key of Object.keys(speeds)) {
      const ms = motion.speeds[key];
      if (Number.isInteger(ms) && ms >= SPEED_RANGE[0] && ms <= SPEED_RANGE[1])
        speeds[key] = ms;
    }
  const easings = names(motion.easings, MOTION_DEFAULTS.easings).filter(
    (name) => MOTION_DEFAULTS.easings.includes(name),
  );
  const meaning = {};
  if (motion.meaning && typeof motion.meaning === "object")
    for (const key of ["continue", "explore", "goto"]) {
      const name = transitionName(motion.meaning[key]);
      if (name) meaning[key] = name;
    }
  return {
    stage: { transition: storyStage(template).transition },
    motion: {
      transitions: names(motion.transitions),
      animations: names(motion.animations),
      exits: names(motion.exits, MOTION_DEFAULTS.exits),
      speeds,
      easings: easings.length ? easings : [...MOTION_DEFAULTS.easings],
      meaning,
    },
  };
}

/**
 * The placeholder: exactly these three keys (study 6 finding 4, DG-288 criterion 3); the
 * fallback cut to the schema's 2,000 code points.
 */
export const placeholder = (id, status, fallback) => ({
  id,
  status,
  fallback: clamp(fallback, MANIFEST_LIMITS.fallback),
});

/** True for the three-key placeholder shape. */
export const isPlaceholder = (entry) => entry.status !== READABLE_STATUS;

/**
 * The pure resolver. `root` `{ documentId, revisionId, publicationId, revisionKind, text,
 * pins }` is the story at the session's revision (`revisionKind` "draft" when it is not the
 * story's current publication, P37). Every readable scene carries the `revisionKind` of the
 * revision it is read from: its story's (root or linked source) or its asset's. `lookup({ documentId, kind, pin })` answers one reference
 * for the reader: null (`restricted`) or `{ status: "published" | "draft" | "withdrawn",
 * target: { documentId, revisionId, publicationId }, text, pins }` (`text` only needed for a
 * story or a chart, `pins` for a story). `compile(text, revisionId)` reads a source (default
 * `compileStorySource`). `design` the story's parsed design manifest, or null (DG-367: the
 * manifest's `design`, `storyDesign`). Returns `{ title, scenes, sections, routes, connections,
 * diagnostics, usage }`, plus `defaults` (the root's `defaults.transition` and `.duration`) and `design` when
 * set; `usage` counts embeds, bytes and lookups (never part of a response).
 * Throws StoreError `invalid-content` when the root's envelope cannot be read.
 *
 * DG-295 check mode: an optional `observe` hears what the readiness report needs and the
 * manifest does not carry; it never changes the result. `root(envelope)` the root's compiled
 * envelope; `scene(key, scene)` each readable story-owned scene with its envelope entry (the
 * demo's `ref`, the video's `src` and `poster`); `settled(key, status, budget, limit)` each
 * placeholder, with the budget it exceeded (`embeds`, `pins`, `sourceBytes`, `resolvedBytes`,
 * `includeDepth`) and its limit, or null; `changed(key)` each readable linked-section
 * instance whose source revision is no longer the one the containing revision pins.
 */
export async function resolveStory({
  root,
  lookup,
  budgets,
  compile = compileStorySource,
  observe,
  design = null,
}) {
  const limits = budgetsOf(budgets);
  const usage = {
    embeds: 0,
    lookups: 0,
    sourceBytes: 0,
    resolvedBytes: utf8Bytes(root.text),
    parses: 0,
  };
  const compiled = new Map();
  const compileOnce = (revisionId, text) => {
    if (revisionId != null && compiled.has(revisionId))
      return compiled.get(revisionId);
    usage.parses++;
    const value = compile(text, revisionId);
    if (revisionId != null) compiled.set(revisionId, value);
    return value;
  };
  const charged = new Set();
  /** Charges a source text once per distinct revision; false when it no longer fits. */
  const charge = (revisionId, text) => {
    if (charged.has(revisionId)) return true;
    const cost = utf8Bytes(text);
    if (usage.sourceBytes + cost > limits.sourceBytes) return false;
    usage.sourceBytes += cost;
    charged.add(revisionId);
    return true;
  };
  const sectionsCharged = new Set();
  // DG-367: the design as the manifest sends it, and the transitions a slide may name. A slide
  // header naming one the design does not list (or any, without a readable design) sends none,
  // as the player's deck draws it (src/story-player/slide/slide-deck.ts `templateTransitions`).
  const shown = storyDesign(design);
  const listed = new Set(shown?.motion.transitions ?? []);
  const top = compileOnce(root.revisionId, root.text);
  if (!top.story)
    throw new StoreError("invalid-content", {
      cause: { diagnostics: top.diagnostics },
    });
  // A section's source is published, and a published revision has no unfinished slide.
  const unfinishedOfRoot = unfinishedScenes({
    text: root.text,
    diagnostics: root.diagnostics,
  });
  observe?.root?.(top.story, root);

  const scenes = new Map();
  const sections = new Map();
  const connections = [];
  const diagnostics = [];
  const pinCounts = new Map();

  const note = (status, key, extra = {}) => {
    const code = CODE_OF[status];
    diagnostics.push({
      code,
      severity: STORY_REFERENCE_CODES[code].severity,
      stage: "references",
      message: MESSAGE[status](key),
      key,
      repair: REPAIR,
      ...extra,
    });
  };
  const index = (src) => {
    src.byId ??= {
      scenes: new Map(
        src.story.scenes.filter((s) => validId(s.id)).map((s) => [s.id, s]),
      ),
      sections: new Map(
        src.story.sections.filter((s) => validId(s.id)).map((s) => [s.id, s]),
      ),
    };
    return src.byId;
  };
  // One pin slot per distinct referenced document per source text.
  const pinSlot = (ctx, documentId) => {
    const seen = pinCounts.get(ctx.sourceKey) ?? new Set();
    pinCounts.set(ctx.sourceKey, seen);
    if (seen.has(documentId)) return true;
    if (seen.size >= limits.pins) return false;
    seen.add(documentId);
    return true;
  };
  const pinOf = (ctx, documentId) =>
    ctx.pins.find((pin) => pin?.reference === `ws/${documentId}`) ?? null;
  const ask = async (input) => {
    usage.lookups++;
    return lookup(input);
  };

  // Never an id: a slide without a heading is named by its text (story-slide-name.mjs), any other
  // scene by its kind.
  const sceneTitle = (src, scene) =>
    clamp(
      scene.title ??
        (scene.type === "slide"
          ? (src.names?.get(scene.id) ?? UNTITLED_SLIDE)
          : (SCENE_KIND_NAMES[scene.type] ?? "Scene")),
      MANIFEST_LIMITS.title,
    );
  const positions = (scene) =>
    // A slide opens at step 1 and its beats are steps 2..n; a diagram, illustration or chart opens
    // at its first beat. Either way the positions are the distinct steps (builds + 1).
    scene.type === "slide"
      ? scene.beats.length + 1
      : Math.max(1, scene.beats.length);
  const ownedScene = (ctx, key, scene, extra) => {
    const notes =
      scene.type === "slide" ? ctx.src.notes.get(scene.id) : scene.notes;
    const unfinished =
      ctx.src === top && scene.type === "slide"
        ? unfinishedOfRoot.get(scene.id)?.map(unfinishedArea)
        : undefined;
    const beats = positions(scene);
    // DG-367: the scene's own transition and a slide's auto-animate (the transition order's
    // place 2); a native scene's comes from its envelope entry, a slide's from its header.
    // DG-371: its duration the same way (the envelope keeps only a valid one).
    const motion =
      scene.type === "slide"
        ? slideMotion(ctx.src.motion?.get(scene.id), listed)
        : {
            ...(transitionName(scene.transition)
              ? { transition: scene.transition }
              : {}),
            ...(storyDuration(scene.duration) !== null
              ? { duration: scene.duration }
              : {}),
          };
    const beatIds =
      scene.type !== "slide" &&
      scene.beats.length > 0 &&
      scene.beats.every((b) => typeof b.id === "string")
        ? scene.beats
            .slice(0, MANIFEST_LIMITS.beatIds)
            .map((b) => clamp(b.id, MANIFEST_LIMITS.beatId))
        : null;
    return {
      id: key,
      status: READABLE_STATUS,
      type: scene.type,
      title: sceneTitle(ctx.src, scene),
      ...(beats > 1 ? { beats } : {}),
      ...(beatIds ? { beatIds } : {}),
      ...(scene.explanation ? { explanation: scene.explanation } : {}),
      ...(notes ? { notes } : {}),
      ...(unfinished?.length ? { unfinished: unfinished.join(" ") } : {}),
      ...(scene.fallback ? { fallback: scene.fallback } : {}),
      ...(scene.provisional ? { provisional: true } : {}),
      ...motion,
      ...extra,
    };
  };

  async function emitScene(ctx, scene) {
    const key = join(ctx.path, scene.id);
    if (scenes.has(key)) return key;
    scenes.set(key, null); // reserved: a repeated id resolves once
    const kind = ASSET_SCENE_KINDS[scene.type];
    if (!kind) {
      observe?.scene?.(key, scene);
      scenes.set(
        key,
        ownedScene(ctx, key, scene, {
          capabilities: ["show"],
          documentId: ctx.documentId,
          revisionId: ctx.revisionId,
          revisionKind: ctx.revisionKind,
          ...(ctx.publicationId ? { publicationId: ctx.publicationId } : {}),
        }),
      );
      return key;
    }
    const settle = (status, budget = null) => {
      scenes.set(key, placeholder(key, status, scene.fallback));
      note(status, key);
      observe?.settled?.(key, status, budget, budget ? limits[budget] : null);
      return key;
    };
    usage.embeds++;
    if (usage.embeds > limits.embeds) return settle("over-budget", "embeds");
    const ref = wsReference(scene.entry?.ref);
    if (!ref) return settle("missing");
    if (!pinSlot(ctx, ref.documentId)) return settle("over-budget", "pins");
    const hit = await ask({
      documentId: ref.documentId,
      kind,
      pin: pinOf(ctx, ref.documentId),
    });
    if (!hit) return settle("restricted");
    if (hit.status === "withdrawn") return settle("withdrawn");
    let shownScene = scene;
    if (STEPPED_SCENE_BEATS[scene.type]) {
      const { revisionId } = hit.target;
      if (!charge(revisionId, hit.text ?? ""))
        return settle("over-budget", "sourceBytes");
      shownScene = {
        ...scene,
        beats: steppedBeatsOf(scene.type, revisionId, hit.text),
      };
    }
    // DG-475: each beat's figure, checked against the illustration's figure model.
    let figures = null;
    if (scene.type === "illustration" && scene.beats.some((b) => b.figure)) {
      const { revisionId } = hit.target;
      if (!charge(revisionId, hit.text ?? ""))
        return settle("over-budget", "sourceBytes");
      const targets = figureTargetsOf(revisionId, hit.text);
      figures = scene.beats
        .slice(0, MANIFEST_LIMITS.beatIds)
        .map((beat, index) => {
          if (!beat.figure) return null;
          const problem = beatFigureProblem(beat.figure, targets);
          if (problem === null) return beat.figure;
          diagnostics.push(figureDiagnostic(key, index + 1, problem));
          return null;
        });
      if (!figures.some(Boolean)) figures = null;
    }
    scenes.set(
      key,
      ownedScene(ctx, key, shownScene, {
        capabilities: ["show", "open-in-atlas"],
        documentId: hit.target.documentId,
        revisionId: hit.target.revisionId,
        revisionKind: kindOfHit(hit),
        ...(hit.target.publicationId
          ? { publicationId: hit.target.publicationId }
          : {}),
        ...(ref.fragment
          ? { fragment: clamp(ref.fragment, MANIFEST_LIMITS.fragment) }
          : {}),
        ...(figures ? { beatFigures: figures.map(copyFigure) } : {}),
      }),
    );
    return key;
  }
  const figureDiagnostic = (key, beat, problem) => ({
    code: "L-317",
    severity: STORY_REFERENCE_CODES["L-317"].severity,
    stage: "references",
    message: `${key}, beat ${beat}: ${problem}.`,
    key,
    beat,
    repair:
      "Name a part and a state the illustration's figure declares, or remove the beat's figure.",
  });

  /**
   * The member keys of the ids in `ids` at `ctx`: scenes and instances as keys, owned sections
   * flattened into their own continuation (their details go to `details`).
   */
  async function members(ctx, ids, details, seen = new Set()) {
    const out = [];
    const { scenes: sceneById, sections: sectionById } = index(ctx.src);
    for (const id of ids) {
      if (sceneById.has(id)) out.push(await emitScene(ctx, sceneById.get(id)));
      else if (sectionById.get(id)?.kind === "linked")
        out.push(await instantiate(ctx, sectionById.get(id)));
      else if (sectionById.get(id)?.kind === "owned" && !seen.has(id)) {
        seen.add(id);
        const owned = sectionById.get(id);
        out.push(...(await members(ctx, owned.scenes, details, seen)));
        details?.push(...(await members(ctx, owned.details, details, seen)));
      }
    }
    return out;
  }
  /** The key a connection end or exit target `id` leads to at `ctx`, or null. */
  async function targetOf(ctx, id) {
    const [first] = await members(ctx, [id], null);
    return first ?? null;
  }
  /** Every scene id an owned section holds, its nested owned sections included. */
  function ownedSceneIds(src, section, seen = new Set()) {
    const { scenes: sceneById, sections: sectionById } = index(src);
    const out = new Set();
    for (const id of [...section.scenes, ...section.details]) {
      if (sceneById.has(id)) out.add(id);
      else if (sectionById.get(id)?.kind === "owned" && !seen.has(id)) {
        seen.add(id);
        for (const inner of ownedSceneIds(src, sectionById.get(id), seen))
          out.add(inner);
      }
    }
    return out;
  }
  /**
   * DG-613: the scene ids and linked-instance ids a scene or route link reaches in its source,
   * through the owned sections on it (their details included).
   */
  function coveredIds(src, ids, seen = new Set()) {
    const { scenes: sceneById, sections: sectionById } = index(src);
    const out = { scenes: new Set(), linked: new Set() };
    for (const id of ids) {
      if (sceneById.has(id)) out.scenes.add(id);
      else if (sectionById.get(id)?.kind === "linked") out.linked.add(id);
      else if (sectionById.get(id)?.kind === "owned" && !seen.has(id)) {
        seen.add(id);
        const owned = sectionById.get(id);
        const inner = coveredIds(
          src,
          [...owned.scenes, ...owned.details],
          seen,
        );
        for (const key of ["scenes", "linked"])
          for (const value of inner[key]) out[key].add(value);
      }
    }
    return out;
  }
  /** UTF-8 JSON of the section's own member scenes plus their slide notes. */
  function sectionBytes(src, section) {
    return scenesBytes(src, ownedSceneIds(src, section));
  }
  function scenesBytes(src, ids) {
    let size = 0;
    const { scenes: sceneById } = index(src);
    for (const id of ids) {
      size += utf8Bytes(JSON.stringify(sceneById.get(id)));
      size += utf8Bytes(src.notes.get(id) ?? "");
    }
    return size;
  }

  async function instantiate(ctx, def) {
    const key = join(ctx.path, def.id);
    if (sections.has(key)) return key;
    sections.set(key, null);
    const settle = (status, budget = null) => {
      sections.set(key, placeholder(key, status, ""));
      note(status, key);
      observe?.settled?.(key, status, budget, budget ? limits[budget] : null);
      return key;
    };
    usage.embeds++;
    if (usage.embeds > limits.embeds) return settle("over-budget", "embeds");
    const ref = wsReference(def.link);
    if (!ref || !ref.fragment) return settle("missing");
    if (ctx.chain.includes(ref.documentId)) return settle("cycle");
    if (ctx.depth >= limits.includeDepth)
      return settle("too-deep", "includeDepth");
    if (!pinSlot(ctx, ref.documentId)) return settle("over-budget", "pins");
    const pin = pinOf(ctx, ref.documentId);
    const hit = await ask({ documentId: ref.documentId, kind: "story", pin });
    if (hit?.status === "withdrawn") return settle("withdrawn");
    if (!hit || typeof hit.text !== "string") return settle("restricted");
    const revisionId = hit.target.revisionId;
    if (!charge(revisionId, hit.text))
      return settle("over-budget", "sourceBytes");
    const src = compileOnce(revisionId, hit.text);
    // DG-613: the link names an owned section, or any scene or route of the source.
    const target = src.story ? storyLinkTarget(src.story, ref.fragment) : null;
    if (!target) return settle("missing");
    const section = target.kind === "section" ? target.section : null;
    const covered = section
      ? null
      : coveredIds(src, [...target.scenes, ...target.details]);
    const sectionKey = `${revisionId}#${ref.fragment}`;
    if (!sectionsCharged.has(sectionKey)) {
      const size = section
        ? sectionBytes(src, section)
        : scenesBytes(src, covered.scenes);
      if (usage.resolvedBytes + size > limits.resolvedBytes)
        return settle("over-budget", "resolvedBytes");
      usage.resolvedBytes += size;
      sectionsCharged.add(sectionKey);
    }
    const inner = {
      src,
      path: key,
      documentId: hit.target.documentId,
      revisionId,
      publicationId: hit.target.publicationId ?? null,
      revisionKind: kindOfHit(hit),
      pins: hit.pins ?? [],
      chain: [...ctx.chain, ref.documentId],
      depth: ctx.depth + 1,
      sourceKey: revisionId,
    };
    const details = [];
    const sequence = await members(inner, target.scenes, details);
    details.push(...(await members(inner, target.details, details)));
    // Exits: what this instance maps, checked against what the source declares now.
    // DG-294: an old exit name the source keeps as an alias maps its current exit, unless the
    // instance maps the current name itself. DG-613: a scene or a route declares only `done`.
    const declared = new Set(
      section
        ? section.exits.map((exit) => exit.name)
        : [STORY_COMPLETION_EXIT],
    );
    const aliases = section?.exitAliases ?? {};
    const direct = new Set(def.exits.map((exit) => exit.name));
    const mapped = new Map();
    let complete = null;
    for (const exit of def.exits) {
      const name = declared.has(exit.name)
        ? exit.name
        : Object.hasOwn(aliases, exit.name) &&
            declared.has(aliases[exit.name]) &&
            !direct.has(aliases[exit.name])
          ? aliases[exit.name]
          : null;
      if (name === null) {
        diagnostics.push(exitDiagnostic(key, exit.name));
        continue;
      }
      const to = exit.to ? await targetOf(ctx, exit.to) : null;
      mapped.set(name, to);
      // The host's completion keeps its target when the source renamed `done`.
      if (exit.name === STORY_COMPLETION_EXIT) complete = to;
    }
    // The source's own connections between this section's scenes, and those ending in exits.
    // DG-613: a scene's or route's, between the scenes and instances it reaches; a connection
    // ending in an exit belongs to the section that declares it, which here is the source's.
    const own = section ? ownedSceneIds(src, section) : covered.scenes;
    for (const c of src.story.connections) {
      if (!validId(c.id) || !c.from || !own.has(c.from) || !c.meaning) continue;
      const from = join(key, c.from);
      if (c.exit && !section) continue;
      if (c.exit) {
        const to = mapped.get(c.exit);
        if (!to) {
          diagnostics.push(
            exitDiagnostic(key, c.exit, { connectionId: join(key, c.id) }),
          );
          continue;
        }
        connections.push(connection(join(key, c.id), from, to, c, key));
      } else if (c.to) {
        const inside = section
          ? own.has(c.to) || index(src).sections.get(c.to)?.kind === "linked"
          : own.has(c.to) || covered.linked.has(c.to);
        if (!inside) continue;
        const to = await targetOf(inner, c.to);
        if (to) connections.push(connection(join(key, c.id), from, to, c));
      }
    }
    // DG-370: the section's own slides linking its own scenes.
    for (const link of src.links ?? [])
      if (own.has(link.slide) && own.has(link.scene))
        derived.push([join(key, link.slide), join(key, link.scene)]);
    if (
      typeof pin?.revisionId === "string" &&
      pin.revisionId !== hit.target.revisionId
    )
      observe?.changed?.(key);
    sections.set(key, {
      id: key,
      status: READABLE_STATUS,
      title: clamp(
        def.title ??
          (target.kind === "scene"
            ? sceneTitle(src, target.scene)
            : target.title) ??
          def.id,
        MANIFEST_LIMITS.title,
      ),
      parent: ctx.path || null,
      scenes: sequence,
      details: [...new Set(details)],
      complete: complete ?? null,
      documentId: hit.target.documentId,
      revisionId,
      ...(hit.target.publicationId
        ? { publicationId: hit.target.publicationId }
        : {}),
    });
    return key;
  }
  const exitDiagnostic = (key, exit, extra = {}) => ({
    code: "L-316",
    severity: STORY_REFERENCE_CODES["L-316"].severity,
    stage: "references",
    message: `${key}: the path through exit ${exit} is no longer offered.`,
    key,
    exit,
    repair: REPAIR,
    ...extra,
  });
  // DG-370: `[from, to]` of every slide link to a scene, listed once the authored ones are in.
  const derived = [];
  const connection = (id, from, to, c, via = null) => ({
    id,
    from,
    to,
    meaning: c.meaning,
    label: clamp(c.label ?? "", MANIFEST_LIMITS.title),
    via,
    ...(transitionName(c.transition) ? { transition: c.transition } : {}),
  });

  const rootCtx = {
    src: top,
    path: "",
    documentId: root.documentId,
    revisionId: root.revisionId,
    publicationId: root.publicationId ?? null,
    revisionKind: root.revisionKind === "draft" ? "draft" : "publication",
    pins: root.pins ?? [],
    chain: [root.documentId],
    depth: 0,
    sourceKey: root.revisionId ?? "root",
  };
  const story = top.story;
  for (const scene of story.scenes)
    if (validId(scene.id)) await emitScene(rootCtx, scene);
  for (const section of story.sections)
    if (validId(section.id) && section.kind === "linked")
      await instantiate(rootCtx, section);
  for (const c of story.connections) {
    if (!validId(c.id) || !c.from || !c.to || !c.meaning) continue;
    const from = await targetOf(rootCtx, c.from);
    const to = await targetOf(rootCtx, c.to);
    if (from && to) connections.push(connection(c.id, from, to, c));
  }
  for (const link of top.links ?? []) {
    if (!validId(link.slide) || !validId(link.scene)) continue;
    const from = await targetOf(rootCtx, link.slide);
    const to = await targetOf(rootCtx, link.scene);
    if (from && to) derived.push([from, to]);
  }
  connections.push(...linkConnections(derived, connections));
  const routes = [];
  // RS-32 motion contract section 7: a slide a retired `hidden=true` keeps off every route.
  const stops = effectiveStops(story);
  for (const route of story.routes) {
    if (!validId(route.id)) continue;
    routes.push({
      id: route.id,
      title: clamp(route.title ?? "", MANIFEST_LIMITS.title),
      default: route.id === story.defaultRoute,
      stops: await members(rootCtx, stops[route.id] ?? route.stops, null),
    });
  }
  return {
    ...(top.defaults ? { defaults: top.defaults } : {}),
    ...(shown ? { design: shown } : {}),
    title: clamp(top.title, MANIFEST_LIMITS.title),
    scenes: [...scenes.values()].filter(Boolean),
    sections: [...sections.values()].filter(Boolean),
    routes,
    connections,
    diagnostics,
    usage,
  };
}

/**
 * DG-292: the manifest as `mode` shapes it. `explore` drops every scene's `notes` and `unfinished`
 * keys (absent, never an empty string), which is what an audience window reads; `present` and no mode (undefined) return the manifest unchanged.
 * Applied after resolution, so statuses, placeholders, budgets and diagnostics are identical in
 * every mode; a placeholder never carries notes in any mode. Any other mode is StoreError
 * `invalid-input`.
 */
export function manifestForMode(manifest, mode) {
  if (mode !== undefined && !STORY_MODES.includes(mode))
    throw new StoreError("invalid-input");
  if (mode !== "explore") return manifest;
  return {
    ...manifest,
    scenes: manifest.scenes.map((scene) => {
      if (!Object.hasOwn(scene, "notes") && !Object.hasOwn(scene, "unfinished"))
        return scene;
      const { notes: _notes, unfinished: _unfinished, ...rest } = scene;
      return rest;
    }),
  };
}

/**
 * Check mode (scope 9, DG-295 reads it): per route, the readiness classes of its stops from a
 * resolved manifest, as data. Nothing is written and no session exists. Classes: `unavailable`
 * (withdrawn, missing), `restricted` (this reader may not read it), `over-budget` (over-budget,
 * too-deep, cycle), `unreachable` (a stop that is neither a scene nor a section).
 */
export function storyReadiness(manifest) {
  const byKey = new Map(
    [...manifest.scenes, ...manifest.sections].map((e) => [e.id, e]),
  );
  const classOf = (status) =>
    status === "restricted"
      ? "restricted"
      : ["withdrawn", "missing"].includes(status)
        ? "unavailable"
        : "over-budget";
  return manifest.routes.map((route) => {
    const problems = [];
    const visit = (key, seen = new Set()) => {
      if (seen.has(key)) return;
      seen.add(key);
      const entry = byKey.get(key);
      if (!entry) problems.push({ class: "unreachable", key });
      else if (isPlaceholder(entry))
        problems.push({ class: classOf(entry.status), key });
      else if (entry.scenes)
        for (const inner of [...entry.scenes, ...entry.details])
          visit(inner, seen);
    };
    for (const stop of route.stops) visit(stop);
    return { route: route.id, ready: problems.length === 0, problems };
  });
}

/**
 * The service. `manifest({ actor, documentId, view, mode })` resolves the story for the reader
 * in one read transaction and returns the StoryManifest (schema/managed-api.v1.json), shaped
 * by `manifestForMode` (DG-292: `explore` without presenter notes). The root is the
 * story's current publication the reader may read (`publication-*` views) or its head revision
 * when the reader may author it (`revision-*` views); anything else, an unknown id, a trashed
 * story and a document of another kind are all StoreError `not-found` (404, non-leaking). No
 * session is stored and nothing is written (S16); `resolvedAt` is the transaction's clock.
 * DG-226 (owner decision 2026-11-07, thumbnails of drafts and older revisions): an internal
 * `revisionId` (never a route parameter; the thumbnail service and the render grant that pins
 * it pass it) makes the root that revision of the story instead of its head, in a `revision-*`
 * view only (else `invalid-input`). It is read exactly as the revision read reads it
 * (history-services.mjs `read`): `history.read` of that revision, then authoring of the story,
 * in this transaction; a revision of another document, or one the reader may not read, is the
 * same `not-found` as an unknown story.
 * `config.onMeasure({ decisions, loads, rows, lookups, embeds, durationMs })` receives the
 * counts of each call (criterion 10); nothing of it reaches the response.
 * `check(...)` is check mode: the same resolution, returning `storyReadiness` instead.
 */
export function createStoryResolution(config) {
  const base = config.context ?? createServiceContext(config);
  const clock = config.clock ?? Date.now;

  async function resolve(
    { actor, documentId, view = DEFAULT_STORY_VIEW, mode, revisionId },
    observe,
  ) {
    requireUuid(documentId);
    if (!STORY_VIEWS.includes(view)) throw new StoreError("invalid-input");
    if (
      revisionId !== undefined &&
      (requireUuid(revisionId) !== revisionId.toLowerCase() ||
        !view.startsWith("revision-"))
    )
      throw new StoreError("invalid-input");
    if (mode !== undefined && !STORY_MODES.includes(mode))
      throw new StoreError("invalid-input");
    const started = clock();
    const stats = { decisions: 0, loads: 0, rows: 0 };
    const c = {
      ...base,
      load: (...args) => {
        stats.loads++;
        return base.load(...args);
      },
      decide: (...args) => {
        stats.decisions++;
        return base.decide(...args);
      },
    };
    const sources = createSourceSelection({ ...config, context: c });
    const result = await guard(() =>
      c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const probe = probes(tx, actor, state, sources, c, stats);
        const row = await probe.row(documentId);
        if (!row || row.deletedAt != null || row.kind !== "story")
          throw new StoreError("not-found");
        const publicationView = view.startsWith("publication-");
        if (publicationView && !row.publicationId)
          throw new StoreError("not-found");
        if (revisionId !== undefined)
          requireAuthoring(
            await sources.load(
              tx,
              actor,
              state,
              "history.read",
              { kind: "document", id: documentId, revisionId },
              { partial: true },
            ),
            actor,
            state.now,
            documentId,
          );
        const got = await sources.selected(
          tx,
          actor,
          state,
          publicationView
            ? { type: "publication", publicationId: row.publicationId }
            : {
                type: "revision",
                documentId,
                revisionId: revisionId ?? row.headRevisionId,
              },
          "story",
        );
        if (got.d.id !== documentId) throw new StoreError("not-found");
        // P37: in a revision view the head is a draft unless it is the current publication.
        const current =
          publicationView || !row.publicationId
            ? null
            : await probe.lookup("publication-live")({
                documentId,
                kind: "story",
                pin: null,
              });
        const revisionKind =
          publicationView || current?.target.revisionId === got.r.id
            ? "publication"
            : "draft";
        // DG-367: the design is read first, so the manifest carries its motion.
        const { template, design } = await storyTemplate(tx, c, actor, state, {
          view,
          documentId,
          text: got.r.yaml,
          publicationId: got.p?.id ?? null,
        });
        const resolved = await resolveStory({
          root: {
            documentId,
            revisionId: got.r.id,
            publicationId: got.p?.id ?? null,
            revisionKind,
            text: got.r.yaml,
            diagnostics: got.r.diagnostics ?? [],
            pins: got.r.dependencies ?? [],
          },
          lookup: probe.lookup(view),
          budgets: config.budgets,
          observe,
          design,
        });
        const waitingScreen = await resolveWaitingScreen(tx, c, actor, state, {
          text: got.r.yaml,
          template,
        });
        return {
          story: documentId,
          title: resolved.title || clamp(got.d.title, MANIFEST_LIMITS.title),
          revisionId: got.r.id,
          ...(got.p ? { publicationId: got.p.id } : {}),
          ...(template ? { template } : {}),
          ...(waitingScreen ? { waitingScreen } : {}),
          ...(resolved.defaults ? { defaults: resolved.defaults } : {}),
          ...(resolved.design ? { design: resolved.design } : {}),
          resolvedAt: new Date(state.now).toISOString(),
          scenes: resolved.scenes,
          sections: resolved.sections,
          routes: resolved.routes,
          connections: resolved.connections,
          diagnostics: resolved.diagnostics,
          usage: resolved.usage,
        };
      }),
    );
    const { usage, ...manifest } = result;
    config.onMeasure?.({
      ...stats,
      lookups: usage.lookups,
      embeds: usage.embeds,
      durationMs: clock() - started,
    });
    return manifestForMode(manifest, mode);
  }

  return Object.freeze({
    /** GET /api/v1/stories/{documentId}/manifest. */
    manifest: resolve,
    /** Check mode (scope 9): readiness per route, nothing written. */
    async check(input) {
      const manifest = await resolve(input);
      return { story: manifest.story, routes: storyReadiness(manifest) };
    },
    /**
     * DG-295 readiness: the manifest of `input` (as `manifest(input)`, nothing written) with
     * what the resolver observed on the way (`resolveStory`'s `observe`): `envelope` the root's
     * compiled envelope, `entries` key -> readable story-owned scene (type and entry), `settled`
     * key -> `{ status, budget, limit }` per placeholder, `changed` the instance keys whose
     * source moved past the pin. Internal to the server; never a response as is.
     */
    async inspect(input) {
      let seen;
      let stored;
      const observe = {
        // A retried read transaction starts over at its root.
        root(envelope, root) {
          stored = root;
          seen = {
            envelope,
            entries: new Map(),
            settled: new Map(),
            changed: new Set(),
          };
        },
        scene(key, scene) {
          seen.entries.set(key, { type: scene.type, entry: scene.entry ?? {} });
        },
        settled(key, status, budget, limit) {
          seen.settled.set(key, { status, budget, limit });
        },
        changed(key) {
          seen.changed.add(key);
        },
      };
      const manifest = await resolve(input, observe);
      const titleOf = (id) =>
        manifest.sections.find((section) => section.id === id)?.title ?? null;
      return {
        manifest,
        ...seen,
        unfinished: stored
          ? unfinishedScenes({
              text: stored.text,
              diagnostics: stored.diagnostics,
              titleOf,
            })
          : new Map(),
      };
    },
  });
}

/**
 * DG-367: the as-approved view's design, from the template publication story publication
 * `recorded` (`tx.presentationTemplates.storyTemplate`) recorded at approval: `{ template,
 * design }`, both from exactly that publication or both null. Null when the reader may not read
 * it (`readable`, `publication.read`), when its document is gone (trashed: no live publication
 * row) or when its text is no valid design, so the player never fades while slides draw with a
 * design the manifest does not carry. One publication row and one cached parse, never a scan of
 * every template publication.
 */
export async function recordedTemplate(tx, recorded, readable) {
  const none = { template: null, design: null };
  if (!(await readable({ publicationId: recorded.publicationId }))) return none;
  const row = await tx.presentationTemplates.templatePublication(
    recorded.publicationId,
  );
  const design = row
    ? ((await templateOf(tx, row.revisionId))?.manifest ?? null)
    : null;
  if (!design) return none;
  return {
    template: {
      name: recorded.name,
      version: recorded.version,
      publicationId: recorded.publicationId,
      pinned: recorded.pinned,
    },
    design,
  };
}

/**
 * DG-228 D3: the brand template publication a story view compiles against, for the manifest's
 * optional `template` (`{ name, version, publicationId, pinned }`), or null when the text names
 * no template or the reader may read none. `publication-approved` is the publication the
 * approval recorded (story_publication_templates), so a later template publication changes only
 * the live and revision views; a recorded publication the reader may no longer read gives null
 * (never another version). A publication approved before schema 79 has no record and resolves
 * as the live view does: the pinned `template-version`, else the highest version the reader may
 * read (`publication.read`) with the major the story's current publication recorded (DG-321 D2),
 * else the highest. Returns `{ template, design }`: `template` that pointer and `design` the
 * parsed manifest of exactly that publication (DG-367: the manifest's motion), both set or both
 * null (`recordedTemplate`: a recorded design whose document is trashed gives neither).
 */
async function storyTemplate(
  tx,
  c,
  actor,
  state,
  { view, documentId, text, publicationId },
) {
  const named = presentationFront(text);
  // DG-329: a story that names no design resolves as the tenant's default design.
  const front = {
    ...named,
    name: named.name ?? (await defaultTemplateName(tx, c.settings.tenantId)),
  };
  const none = { template: null, design: null };
  if (!front.name) return none;
  const readable = publicationReader(c, tx, actor, state);
  if (view === "publication-approved" && publicationId) {
    const recorded =
      await tx.presentationTemplates.storyTemplate(publicationId);
    if (recorded) return recordedTemplate(tx, recorded, readable);
  }
  // DG-321 D2: the live and revision views follow the major the story's current publication
  // recorded at approval (same-major follow); a never approved story follows the highest.
  const approved = await approvedTemplateVersion(tx, documentId);
  const found = await resolveTemplate(tx, { ...front, approved, readable });
  if (!found || found.documentId === documentId) return none;
  return {
    template: {
      name: found.name,
      version: found.version,
      publicationId: found.publicationId,
      pinned: front.pinned,
    },
    design: found.manifest ?? null,
  };
}

/** One global waiting screen, independent of the story-selected template. No content leaks. */
export async function resolveWaitingScreen(
  tx,
  c,
  actor,
  state,
  { text, template },
) {
  const front = parsePresentation(text).frontMatter?.data;
  if (front && Object.hasOwn(front, "waitingScreen")) {
    return template && waitingScreenSource(front.waitingScreen)
      ? { origin: "story", template }
      : null;
  }
  const name = await defaultTemplateName(tx, c.settings.tenantId);
  if (!name) return null;
  const found = await resolveTemplate(tx, {
    name,
    readable: publicationReader(c, tx, actor, state),
  });
  if (!found || !waitingScreenSource(found.manifest?.waitingScreen))
    return null;
  return {
    origin: "default",
    template: {
      name: found.name,
      version: found.version,
      publicationId: found.publicationId,
      pinned: true,
    },
  };
}

async function guard(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e?.code === "read-budget-exceeded")
      throw new StoreError("capacity-exceeded");
    throw e;
  }
}

/** The reader's probes for one transaction: memoized rows, publications, drafts, tombstones. */
function probes(tx, actor, state, sources, c, stats) {
  const memo = new Map();
  const once = (key, fn) => {
    if (!memo.has(key)) memo.set(key, fn());
    return memo.get(key);
  };
  async function quietly(fn) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof StoreError) || INFRASTRUCTURE.has(e.code)) throw e;
      return null;
    }
  }
  const hit = (status, got, p) => ({
    status,
    target: {
      documentId: got.d.id,
      revisionId: got.r.id,
      publicationId: p?.id ?? null,
    },
    text: got.r.yaml,
    pins: got.r.dependencies ?? [],
  });
  const row = (id) =>
    once(`row:${id}`, () =>
      quietly(async () => {
        stats.rows++;
        return tx.documents.get(id);
      }),
    );
  const publication = (id, kind, publicationId) =>
    once(`publication:${kind}:${id}:${publicationId}`, async () => {
      const target = await row(id);
      if (!target || target.deletedAt != null) return null;
      return quietly(async () => {
        const got = await sources.selected(
          tx,
          actor,
          state,
          { type: "publication", publicationId },
          kind,
        );
        return got.p.documentId === id ? hit("published", got, got.p) : null;
      });
    });
  const draft = (id, kind, revisionId) =>
    once(`draft:${kind}:${id}:${revisionId}`, async () => {
      const target = await row(id);
      if (!target || target.deletedAt != null) return null;
      return quietly(async () => {
        const got = await sources.selected(
          tx,
          actor,
          state,
          {
            type: "revision",
            documentId: id,
            revisionId: revisionId ?? target.headRevisionId,
          },
          kind,
        );
        return got.d.id === id ? hit("draft", got, null) : null;
      });
    });
  // Could the reader read this publication were the part not in the Trash (the document
  // resolver's withdrawn probe)? Needs no right to the Trash.
  const withdrawn = (id, kind, publicationId) =>
    once(`withdrawn:${kind}:${id}:${publicationId}`, async () => {
      const target = await row(id);
      if (!target || target.deletedAt == null || !publicationId) return null;
      if (assetKind(target.kind)?.dependencySource !== kind) return null;
      return quietly(async () => {
        const facts = await c.load(
          tx,
          actor,
          state,
          "document.deleted.read",
          { kind: "document", id },
          { view: "publication", publicationId },
        );
        const tombstone = facts.documents[id],
          p = facts.publications[publicationId];
        if (
          !tombstone ||
          tombstone.deletedAt == null ||
          p?.documentId !== id ||
          !facts.revisions[p.revisionId]
        )
          return null;
        stats.decisions++;
        const decision = evaluatePolicy({
          facts: {
            ...facts,
            documents: outOfTrash(facts.documents, id),
          },
          actor,
          now: state.now,
          action: "publication.read",
          resource: { kind: "publication", id: publicationId },
          operation: {},
        });
        if (!decision.allowed) {
          if (
            ["policy-unavailable", "capacity-exceeded"].includes(decision.code)
          )
            throw new StoreError("unavailable");
          return null;
        }
        return {
          status: "withdrawn",
          target: { documentId: id, revisionId: p.revisionId, publicationId },
        };
      });
    });
  const lookup =
    (view) =>
    async ({ documentId, kind, pin }) => {
      const current = async () => {
        const target = await row(documentId);
        return target?.publicationId && target.deletedAt == null
          ? publication(documentId, kind, target.publicationId)
          : null;
      };
      const probe = {
        current,
        publication: (publicationId) =>
          publication(documentId, kind, publicationId),
        draft: (revisionId) => draft(documentId, kind, revisionId),
        withdrawn: (sealed) =>
          withdrawn(documentId, kind, sealed.authority.publicationId),
      };
      return referenceStatus(view, pin, {
        ...probe,
        trashed: async () => {
          const target = await row(documentId);
          return target?.deletedAt != null
            ? withdrawn(documentId, kind, target.publicationId)
            : null;
        },
      });
    };
  return { row, lookup };
}

/**
 * The status of one story reference in `view` (pure; the probes do the reading). A pinned
 * reference is a document's part (`partStatus`). Without a pin, the follow model: the current
 * readable publication; the head draft too in the revision views; else `trashed()` (the last
 * publication of a trashed part as `withdrawn`). `publication-approved` is exactly the
 * approval's recorded dependency set (scope 4, concept §10): the published revision's pins,
 * which approval copies unchanged into `publication_dependencies`. A reference the approved
 * set does not hold is `restricted` there, as a never-pinned part is in a document; it is
 * never followed live, and no probe is asked.
 */
export async function referenceStatus(view, pin, probe) {
  if (!STORY_VIEWS.includes(view)) throw new StoreError("invalid-input");
  if (pin) return partStatus(view, pin, probe);
  if (view === "publication-approved") return null;
  return (
    (await probe.current()) ??
    (view.startsWith("revision-") ? await probe.draft(null) : null) ??
    (await probe.trashed())
  );
}
