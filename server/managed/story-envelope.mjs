/**
 * The story envelope (DG-287 scopes 2, 3 and 5; RS-26 study 1, scheme (c) refined): the
 * `story:` map in a story source's front matter, read into the validated story structure the
 * resolver, navigation, modes and studio work from. Grammar contract: docs/story-envelope.md.
 *
 * It reads what the slide parser already found and never parses slides itself: the caller
 * passes the source text (for the front matter and its line numbers) and the slide list, either
 * the parser's slides (`parsePresentation(text).slides`) or the compiler's slide index
 * (`compilePresentation(…).slides`, which also gives each slide its beats). Pure apart
 * from the `yaml` package (which the client bundle already carries) and the YAML bounds of
 * safe-yaml.mjs: no Node APIs, no I/O.
 *
 * Exports
 * - `STORY_ID` the pattern of every envelope id; `STORY_ID_PREFIXES` the prefix the save pass
 *   (story-ids.mjs) gives a new id of each element kind; `STORY_SCENE_TYPES` the scene type
 *   registry; `STORY_MEANINGS` the connection meanings; `DEFAULT_ROUTE_ID` the id of the route
 *   the compiler makes for a source without an envelope; `STORY_COMPLETION_EXIT` the one exit
 *   name that means a section's completion (`done`; RS-26 study 2 found `done` and `complete`
 *   both in use and asked for one).
 * - `storyFrontMatter(text)` the front matter as a positioned YAML document, or null.
 * - `storySlides(slides)` the slide list in the one shape this module reads.
 * - `compileStory(text, slides, { resolveSection, transitions })` `{ story, diagnostics }`:
 *   `story` the structure (story-envelope.d.mts) or null when the envelope cannot be read;
 *   `diagnostics` the `story` stage (story-diagnostics.mjs) plus the envelope's shape problems
 *   as `L-001`. `transitions` the design's transition names (RS-32 motion contract section 2):
 *   a native scene's or a connection's `transition:` outside them is `L-007`.
 * - `STORY_DURATION` the bounds of an autoplay duration in whole seconds (`{ min: 1, max: 300,
 *   fallback: 8 }`, RS-32 autoplay contract section 1) and `storyDuration(value)` a written
 *   value as those seconds, or null when it is not a whole number in the bounds (L-414).
 * - `effectiveStops(story)` each route's stops less the slides a retired `hidden=true` keeps
 *   off every route (RS-32 motion contract section 7, L-413), by route id.
 * - `storyLinkTarget(story, id)` what a link's `#<id>` names in a source story: an owned
 *   section, a scene or a route (DG-613), or null.
 *
 * Identity. Every scene, beat, section, section instance, connection and route has an `id` in
 * the source, written by the author or by the save pass; the compiler never makes one up, so a
 * reorder, rename or retitle changes no id. Slide scenes are the slides, with their DG-221
 * `{#id}`; a slide's beats are the beats after its opening (`{ id: null, step }`), counted
 * as the renderer counts them (DG-223a: beat 0 the opening with every build hidden, build n
 * visible from beat n; the compiler index's `beats`), named
 * by scene id and step. An element without an id compiles with `id: null` (an editor save's id
 * pass fills it before the save compiles; a whole-text MCP save has no such pass); runtime
 * identity is the instance path plus the id, and here, before shared sections are resolved
 * (DG-288), every path is the id itself.
 *
 * Without a `story:` key the source is a slides-only story: its scenes are the slides, its one
 * route `DEFAULT_ROUTE_ID` lists the visible ones (not `hidden=true`) in source order and is the
 * default, and it has no sections, connections or beats beyond the slides' own beats. A
 * hidden slide is a scene off that route; the story stage does not run here, so it raises no
 * L-405. Nothing is written back. In an envelope with routes (`rt-default` included),
 * `hidden=true` is retired (L-413): the slide is off every route, whatever the routes list. The
 * first envelope the story operations write moves the hidden slides to a route of their own
 * (`backupRoute`, DG-462).
 */
import {
  Document,
  LineCounter,
  YAMLParseError,
  isMap,
  isScalar,
  isSeq,
  parseDocument,
  visit,
} from "yaml";
import { yamlWriteProblem } from "./safe-yaml.mjs";
import { checkStoryGraph, storyDiagnostic } from "./story-diagnostics.mjs";
import { addPresentationIds, seededRandomId } from "./story-source.mjs";
import { readBeatFigure } from "./story-figure.mjs";

export const STORY_ID = /^[a-z][a-z0-9-]{0,63}$/;
export const STORY_ID_PREFIXES = Object.freeze({
  scene: "sc-",
  beat: "bt-",
  section: "se-",
  instance: "in-",
  connection: "cn-",
  route: "rt-",
});
export const STORY_SCENE_TYPES = Object.freeze([
  "slide",
  "diagram",
  "illustration",
  "chart",
  "whiteboard",
  "document-excerpt",
  "image",
  "demo",
  "video",
]);
export const STORY_MEANINGS = Object.freeze(["continue", "explore", "goto"]);
export const DEFAULT_ROUTE_ID = "rt-default";
/** DG-462: the route a slides-only story's first envelope lists its hidden slides on. */
export const BACKUP_ROUTE_ID = "rt-backup";
export const BACKUP_ROUTE_TITLE = "Backup";
export const STORY_COMPLETION_EXIT = "done";

// DG-371 (RS-32 autoplay contract section 1): how long a scene shows when a session plays the
// story by itself, the bounds a diagram walkthrough step's duration already uses.
export const STORY_DURATION = Object.freeze({ min: 1, max: 300, fallback: 8 });

/** A written duration (a number, or the text of one) as whole seconds, else null (L-414). */
export function storyDuration(value) {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^\d{1,3}$/.test(text.trim())) return null;
  const seconds = Number(text.trim());
  return seconds >= STORY_DURATION.min && seconds <= STORY_DURATION.max
    ? seconds
    : null;
}

const STORY_KEYS = ["scenes", "sections", "connections", "routes", "layout"];
// RS-32 motion contract section 2: a native scene's entry and a connection may name the
// transition that plays into the scene or along the connection. DG-371: a native scene's entry
// may set how long it shows when the story plays by itself.
const SCENE_KEYS = [
  "id",
  "type",
  "title",
  "transition",
  "duration",
  "explanation",
  "notes",
  "fallback",
];
// The entry state of each scene type: the keys a scene of that type takes besides SCENE_KEYS.
const ENTRY_KEYS = {
  diagram: ["ref", "lens", "beats"],
  illustration: ["ref", "beats"],
  // DG-558: a chart scene plays the chart's own steps, so the story holds no beats for it.
  chart: ["ref"],
  // DG-539: a whiteboard scene plays the board's own walkthrough steps, edited on the board.
  whiteboard: ["ref"],
  "document-excerpt": ["ref"],
  image: ["ref", "alt"],
  // DG-622: `open` is frame (the default, shown inside the story) or tab (a new tab, never framed).
  demo: ["ref", "open"],
  // Provisional until RS-26 study 7 settles the video source model.
  video: ["src", "poster", "start", "end", "caption"],
};
const SLIDE_SCENE_KEYS = ["id", "type", "explanation"];
const REQUIRED = {
  diagram: "ref",
  illustration: "ref",
  chart: "ref",
  whiteboard: "ref",
  "document-excerpt": "ref",
  image: "ref",
  demo: "ref",
  video: "src",
};
const LENSES = ["technical", "visual"];
/** DG-622: how a demo opens; absent is frame. Any other value is L-415 and is left out. */
export const DEMO_OPEN_MODES = Object.freeze(["frame", "tab"]);
const BEAT_KEYS = ["id", "label", "focus"];
// DG-475: a beat of an illustration scene may name where its live figure stands
// (story-figure.mjs); no other scene's beat takes it.
const FIGURE_BEAT_TYPES = ["illustration"];
// DG-294: a reusable section's interface beside its exits. Each is compiled only when written,
// so an owned section without them compiles exactly as before.
const OWNED_KEYS = [
  "id",
  "title",
  "scenes",
  "details",
  "exits",
  "purpose",
  "inputs",
  "estimate",
  "audience",
  "provenance",
  "exitAliases",
];
const INPUT_KEYS = ["name", "type", "label", "required"];
export const SECTION_INPUT_TYPES = Object.freeze(["text", "asset"]);
const LINKED_KEYS = ["id", "title", "link", "exits", "inputs"];
const CONNECTION_KEYS = [
  "id",
  "from",
  "to",
  "exit",
  "meaning",
  "label",
  "estimate",
  "transition",
];
const ROUTE_KEYS = ["id", "title", "audience", "default", "stops", "optional"];
const POSITION_KEYS = ["x", "y"];

/**
 * The front matter as the slide parser finds it (a first line `---`, a byte order mark
 * aside, up to the next line `---`), parsed with positions: `{ document, lineOf, source,
 * start }`, `start` the offset of its first line in `text` and `lineOf(offset)` the file line
 * of an offset into `source`. Null without front matter. A front matter past a YAML write
 * bound (safe-yaml.mjs `yamlWriteProblem`, DG-441) is not parsed: `document` is empty (no
 * contents) with one `RESOURCE_EXHAUSTION` error whose message names the bound.
 */
export function storyFrontMatter(text) {
  if (typeof text !== "string")
    throw new TypeError("A story source must be a string.");
  const firstEnd = text.indexOf("\n");
  const first = (firstEnd === -1 ? text : text.slice(0, firstEnd))
    .replace(/^\uFEFF/, "")
    .replace(/\r$/, "");
  if (first !== "---" || firstEnd === -1) return null;
  const start = firstEnd + 1;
  let at = start;
  let close = -1;
  while (at <= text.length) {
    const lf = text.indexOf("\n", at);
    const line = text.slice(at, lf === -1 ? text.length : lf);
    if (line.trimEnd() === "---") {
      close = at;
      break;
    }
    if (lf === -1) break;
    at = lf + 1;
  }
  if (close === -1) return null;
  const source = text.slice(start, close);
  const lineCounter = new LineCounter();
  // The front matter starts on the file's second line.
  const lineOf = (offset) => lineCounter.linePos(offset).line + 1;
  // DG-441: the YAML write bounds hold before the parser runs (a story stored before them may
  // be past one). Such a front matter is never parsed: its document is empty and carries one
  // error, the bound's sentence, so every reader takes its path for a front matter that does not
  // parse.
  const bound = yamlWriteProblem(source);
  if (bound !== null) {
    lineCounter.addNewLine(0);
    for (
      let lf = source.indexOf("\n");
      lf !== -1;
      lf = source.indexOf("\n", lf + 1)
    )
      lineCounter.addNewLine(lf + 1);
    const document = new Document();
    const at = bound.range ?? [0, 0];
    document.errors.push(
      new YAMLParseError(at, "RESOURCE_EXHAUSTION", bound.message),
    );
    return { document, lineOf, source, start };
  }
  const document = parseDocument(source, { uniqueKeys: true, lineCounter });
  return { document, lineOf, source, start };
}

/**
 * The slides as `{ id, line, title, hidden, beats }`, from the parser's or compiler's list.
 * `beats` is the compiler index's (renderer convention, beat 0 the opening); the parser's slides
 * have one beat.
 */
export function storySlides(slides = []) {
  return slides.map((slide) => {
    if (slide.attributes && typeof slide.attributes === "object") {
      const hidden = slide.attributes.attributes?.find(
        (a) => a.key === "hidden",
      );
      return {
        id: slide.attributes.id ?? null,
        line: slide.line,
        title: slide.title?.text ?? null,
        hidden: hidden?.value === "true",
        beats: 1,
      };
    }
    return {
      id: slide.id ?? null,
      line: slide.line,
      title: slide.title ?? null,
      hidden: slide.hidden === true,
      beats: Number.isInteger(slide.beats) && slide.beats > 0 ? slide.beats : 1,
    };
  });
}

/**
 * DG-462 (owner decision): what a slides-only story's first envelope does with its hidden
 * slides. `hidden=true` is retired once the story has routes (L-413), so the envelope writer
 * removes that token from each hidden slide's header and lists the slides, in source order, on
 * one more route `BACKUP_ROUTE_ID` titled `BACKUP_ROUTE_TITLE`. A hidden slide without an id
 * gets one from the save-time id pass (`addPresentationIds`, seeded by the source, so the same
 * source always gets the same id). `slides` are the parser's (`parsePresentation(text).slides`)
 * and `ids` every id the story uses. Returns `{ ok: true, stops, edits }`: the backup route's
 * stops (none when no slide is hidden, and then no route is written) and the splices `{ from,
 * to, insert }` in `text`. Refuses, writing nothing, when `BACKUP_ROUTE_ID` is already an id of
 * the story (the route would collide with it). A header that does not parse is edited as far as
 * it parses: a second `hidden` token, which the parser skips, stays (L-413, as before).
 */
export function backupRoute(text, slides, ids) {
  const stops = [];
  const edits = [];
  const reserved = [...ids];
  const randomId = seededRandomId(`backupRoute\u0000${text}`);
  for (const slide of slides) {
    const header = slide.attributes;
    const hidden = header?.attributes?.find((a) => a.key === "hidden");
    if (hidden?.value !== "true") continue;
    const quoted = hidden.valueRange
      ? text[hidden.valueRange[1]] === '"' || text[hidden.valueRange[1]] === "'"
      : false;
    let to = hidden.valueRange
      ? hidden.valueRange[1] + (quoted ? 1 : 0)
      : hidden.at + hidden.key.length;
    let from = hidden.at;
    if (/[ \t]/.test(text[from - 1] ?? "")) from -= 1;
    else if (/[ \t]/.test(text[to] ?? "")) to += 1;
    let id = header.id;
    if (!id) {
      id = addPresentationIds("---\n---\n\n---\n", { randomId, reserved })
        .added[0].id;
      reserved.push(id);
      // A hidden slide's header has braces: the id goes first inside them.
      const open = header.braceRange[0] + 1;
      const rest =
        text.slice(open, from) + text.slice(to, header.braceRange[1] - 1);
      edits.push({
        from: open,
        to: open,
        insert: rest.trim() ? `#${id} ` : `#${id}`,
      });
    }
    stops.push(id);
    edits.push({ from, to, insert: "" });
  }
  if (stops.length && ids.has(BACKUP_ROUTE_ID))
    return {
      ok: false,
      reason: "duplicate-id",
      message: `The id ${BACKUP_ROUTE_ID} is already used in this story; the first envelope lists the hidden slides on a route of that id. Rename it first.`,
    };
  return { ok: true, stops, edits };
}

/**
 * The ids a slides-only story's first envelope writes (DG-462): `rt-default`, and `rt-backup`
 * when a slide is hidden; none once the story has an envelope. A new id must avoid them, or
 * the first envelope would write it twice (L-401).
 */
export function firstEnvelopeIds(story) {
  if (!story || story.envelope) return [];
  return story.scenes.some((scene) => scene.type === "slide" && scene.hidden)
    ? [DEFAULT_ROUTE_ID, BACKUP_ROUTE_ID]
    : [DEFAULT_ROUTE_ID];
}

// Beat 0 is the scene's entry, so a slide's beats are 1..beats-1.
const slideBeats = (beats) =>
  Array.from({ length: Math.max(0, beats - 1) }, (_, index) => ({
    id: null,
    label: null,
    step: index + 1,
    focus: [],
    line: null,
  }));

function slideScene(slide) {
  return {
    id: slide.id,
    type: "slide",
    title: slide.title,
    line: slide.line,
    explanation: null,
    notes: null,
    fallback: null,
    hidden: slide.hidden,
    provisional: false,
    entry: {},
    beats: slideBeats(slide.beats),
  };
}

/** The slides-only story: the slides in source order on one default route. */
function slidesOnly(slides) {
  return {
    envelope: false,
    line: null,
    scenes: slides.map(slideScene),
    sections: [],
    connections: [],
    routes: [
      {
        id: DEFAULT_ROUTE_ID,
        title: null,
        audience: null,
        default: true,
        implicit: true,
        // Hidden slides stay scenes but are off the main path, as presenting treats them.
        stops: slides.filter((slide) => !slide.hidden).map((slide) => slide.id),
        optional: [],
        line: null,
      },
    ],
    defaultRoute: DEFAULT_ROUTE_ID,
    layout: {},
  };
}

export function compileStory(
  text,
  slides = [],
  { resolveSection, transitions } = {},
) {
  const slideList = storySlides(slides);
  const front = storyFrontMatter(text);
  if (!front) return { story: slidesOnly(slideList), diagnostics: [] };
  const { document, lineOf } = front;
  // A front matter that does not parse is the slide compiler's L-001; nothing to add here.
  if (document.errors.length || !isMap(document.contents))
    return { story: null, diagnostics: [] };
  const root = document.contents;
  const storyPair = root.items.find((pair) => keyOf(pair) === "story");
  if (!storyPair) return { story: slidesOnly(slideList), diagnostics: [] };

  const diagnostics = [];
  const report = (code, message, at) =>
    diagnostics.push(storyDiagnostic(code, message, at));
  const lineAt = (node, fallback = null) =>
    node?.range ? lineOf(node.range[0]) : fallback;
  const storyLine = lineAt(storyPair.key);
  const envelope = storyPair.value;
  if (!isMap(envelope)) {
    report(
      "L-001",
      "The story envelope must be a map of scenes, sections, connections and routes.",
      {
        line: storyLine,
        repair:
          "Write story: as a map with the keys scenes, sections, connections and routes.",
      },
    );
    return { story: null, diagnostics };
  }
  let aliased = false;
  visit(envelope, {
    Alias: (_key, node) => {
      aliased = true;
      report("L-001", "The story envelope takes no YAML aliases.", {
        line: lineAt(node, storyLine),
        repair:
          "Write the value out in full: an alias would share one id between elements.",
      });
    },
  });
  if (aliased) return { story: null, diagnostics };

  const shape = (message, line, at = {}) =>
    report("L-001", message, {
      line,
      repair: "Correct the story envelope as docs/story-envelope.md describes.",
      ...at,
    });
  const unknownKeys = (map, allowed, what, at) => {
    for (const pair of map.items) {
      const key = keyOf(pair);
      if (!allowed.includes(key))
        shape(`${what}: unknown key ${key}.`, lineAt(pair.key), at);
    }
  };
  unknownKeys(envelope, STORY_KEYS, "Story", {});
  // A scene's or a connection's `transition:`, a name of the design's list (L-007, as the slide
  // compiler checks a slide header's) when the caller passes the list.
  const offered = Array.isArray(transitions) ? new Set(transitions) : null;
  const transitionOf = (map, what, at) => {
    const value = text_(map, "transition", what);
    if (value === null) return {};
    if (offered && !offered.has(value)) {
      report("L-007", `Transition ${value} is not in the template's list.`, {
        line: lineAt(pairOf(map, "transition").value),
        ...at,
      });
      return {};
    }
    return { transition: value };
  };
  // DG-371: a native scene's `duration:`, whole seconds 1 to 300; any other value is L-414 and
  // the scene falls back to the story's default.
  const durationOf = (map, what, at) => {
    const pair = pairOf(map, "duration");
    if (!pair || pair.value === null || pair.value === undefined) return {};
    const raw = isScalar(pair.value) ? pair.value.value : undefined;
    if (raw === null) return {};
    const seconds = storyDuration(raw);
    if (seconds === null) {
      report(
        "L-414",
        `${what}: duration ${isScalar(pair.value) ? String(raw) : "(not a number)"} is not a whole number of seconds from ${STORY_DURATION.min} to ${STORY_DURATION.max}.`,
        { line: lineAt(pair.value), ...at },
      );
      return {};
    }
    return { duration: seconds };
  };

  // DG-475: a beat's `figure:`, read only on an illustration scene; any other scene's beat, or a
  // value that is not a figure progress or state, is L-001 and the beat names no figure. Whether
  // the part and state exist is the resolver's check (L-317): only it reads the illustration.
  const beatFigureOf = (pair, type, what, sceneId) => {
    const line = lineAt(pair.value ?? pair.key);
    if (!FIGURE_BEAT_TYPES.includes(type)) {
      shape(
        `${what}: figure names a figure progress or state, which only a beat of an illustration scene takes.`,
        lineAt(pair.key),
        { sceneId },
      );
      return null;
    }
    const value =
      pair.value === null || pair.value === undefined
        ? null
        : pair.value.toJS(document);
    const { figure, problems } = readBeatFigure(value);
    for (const problem of problems)
      shape(`${what}: ${problem}.`, line, { sceneId });
    return figure;
  };

  // Every id of the story, one namespace: slides first, then envelope elements as read.
  const nodes = new Map();
  const claimed = new Map(); // id -> line of its first use
  for (const slide of slideList)
    if (typeof slide.id === "string" && !claimed.has(slide.id)) {
      claimed.set(slide.id, slide.line);
      nodes.set(slide.id, { kind: "scene", line: slide.line });
    }
  const readId = (map, what, at) => {
    const pair = pairOf(map, "id");
    if (!pair) return null;
    const line = lineAt(pair.value ?? pair.key);
    const value = isScalar(pair.value) ? pair.value.value : undefined;
    if (typeof value !== "string" || !STORY_ID.test(value)) {
      // A deep link splits the instance path on `/` (RS-26 study 2), so name that case.
      const slash = typeof value === "string" && value.includes("/");
      report(
        "L-401",
        `${what}: id ${isScalar(pair.value) ? String(pair.value.value) : "(not a value)"} is not a valid id${slash ? "; an id may not contain /, which separates the parts of a story address" : ""}.`,
        { line, ...at },
      );
      return null;
    }
    if (claimed.has(value)) {
      report(
        "L-401",
        `${what}: id ${value} is used twice (first on line ${claimed.get(value)}).`,
        { line, ...at, [at.idKey]: value },
      );
      return null;
    }
    claimed.set(value, line);
    return value;
  };
  const text_ = (map, key, what) => {
    const pair = pairOf(map, key);
    if (!pair || pair.value === null || pair.value === undefined) return null;
    if (
      isScalar(pair.value) &&
      (typeof pair.value.value === "string" ||
        typeof pair.value.value === "number")
    )
      return String(pair.value.value);
    if (isScalar(pair.value) && pair.value.value === null) return null;
    shape(`${what}: ${key} must be text.`, lineAt(pair.value));
    return null;
  };
  const idList = (map, key, what) => {
    const pair = pairOf(map, key);
    if (!pair) return null;
    if (!isSeq(pair.value)) {
      shape(
        `${what}: ${key} must be a list of ids.`,
        lineAt(pair.value ?? pair.key),
      );
      return { values: [], lines: [] };
    }
    const values = [];
    const lines = [];
    for (const item of pair.value.items) {
      if (!isScalar(item) || typeof item.value !== "string") {
        shape(`${what}: each entry of ${key} must be an id.`, lineAt(item));
        continue;
      }
      values.push(item.value);
      lines.push(lineAt(item));
    }
    return { values, lines };
  };
  const listOf = (key) => {
    const pair = pairOf(envelope, key);
    if (!pair || pair.value === null) return [];
    if (isScalar(pair.value) && pair.value.value === null) return [];
    if (!isSeq(pair.value)) {
      shape(`Story: ${key} must be a list.`, lineAt(pair.value ?? pair.key));
      return [];
    }
    return pair.value.items.filter((item) => {
      if (isMap(item)) return true;
      shape(`Story: each entry of ${key} must be a map.`, lineAt(item));
      return false;
    });
  };

  // Scenes: slide scenes from the slides, the others from the envelope.
  const scenes = slideList.map((slide) => ({
    value: slideScene(slide),
    at: { line: slide.line },
  }));
  const slideById = new Map(
    scenes
      .filter(({ value }) => typeof value.id === "string")
      .map((entry) => [entry.value.id, entry.value]),
  );
  for (const item of listOf("scenes")) {
    const line = lineAt(item);
    const typePair = pairOf(item, "type");
    const type =
      typePair && isScalar(typePair.value) ? typePair.value.value : undefined;
    if (type === "slide") {
      // A slide scene's envelope entry adds the reader explanation to the slide of its id.
      unknownKeys(item, SLIDE_SCENE_KEYS, "Slide scene", {});
      const idPair = pairOf(item, "id");
      const id =
        idPair && isScalar(idPair.value) ? idPair.value.value : undefined;
      const slide = typeof id === "string" ? slideById.get(id) : undefined;
      if (!slide) {
        report(
          "L-402",
          typeof id === "string"
            ? `Slide scene ${id}: no slide {#${id}} exists.`
            : "A slide scene needs the id of its slide.",
          {
            line: lineAt(idPair?.value, line),
            repair:
              "Name the {#id} of a slide in this source, or change the type.",
          },
        );
        continue;
      }
      slide.explanation = text_(item, "explanation", `Slide scene ${id}`);
      continue;
    }
    const id = readId(item, "Scene", { idKey: "sceneId" });
    const what = `Scene ${id ?? `on line ${line}`}`;
    if (type === undefined || !STORY_SCENE_TYPES.includes(type)) {
      report(
        "L-410",
        type === undefined
          ? `${what} has no type.`
          : `${what}: type ${String(type)} is not a scene type.`,
        { line: lineAt(typePair?.value, line), sceneId: id },
      );
      continue;
    }
    unknownKeys(item, [...SCENE_KEYS, ...ENTRY_KEYS[type]], what, {
      sceneId: id,
    });
    const required = REQUIRED[type];
    if (!pairOf(item, required))
      shape(`${what} needs ${required}.`, line, { sceneId: id });
    const entry = {};
    for (const key of ENTRY_KEYS[type]) {
      if (key === "beats") continue;
      const pair = pairOf(item, key);
      if (!pair) continue;
      if (key === "start" || key === "end") {
        const value = isScalar(pair.value) ? pair.value.value : undefined;
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
          shape(
            `${what}: ${key} must be a number of seconds, 0 or more.`,
            lineAt(pair.value),
            {
              sceneId: id,
            },
          );
        else entry[key] = value;
        continue;
      }
      const value = text_(item, key, what);
      if (value === null) continue;
      if (key === "lens" && !LENSES.includes(value)) {
        shape(
          `${what}: lens must be technical or visual.`,
          lineAt(pair.value),
          {
            sceneId: id,
          },
        );
        continue;
      }
      if (key === "open" && !DEMO_OPEN_MODES.includes(value)) {
        report("L-415", `${what}: open ${value} is not frame or tab.`, {
          line: lineAt(pair.value),
          sceneId: id,
        });
        continue;
      }
      entry[key] = value;
    }
    const fallback = text_(item, "fallback", what);
    if (type === "demo" && !fallback?.trim())
      report("L-409", `${what} is a demo without a static fallback.`, {
        line,
        sceneId: id,
      });
    const beats = [];
    const beatsPair = pairOf(item, "beats");
    if (beatsPair) {
      if (!isSeq(beatsPair.value))
        shape(
          `${what}: beats must be a list.`,
          lineAt(beatsPair.value ?? beatsPair.key),
          {
            sceneId: id,
          },
        );
      else
        beatsPair.value.items.forEach((beat, index) => {
          if (!isMap(beat)) {
            shape(`${what}: each beat must be a map.`, lineAt(beat), {
              sceneId: id,
            });
            return;
          }
          const beatId = readId(beat, `${what}, beat ${index + 1}`, {
            sceneId: id,
            idKey: "beatId",
          });
          const beatWhat = `${what}, beat ${index + 1}`;
          const figurePair = pairOf(beat, "figure");
          unknownKeys(
            beat,
            figurePair ? [...BEAT_KEYS, "figure"] : BEAT_KEYS,
            beatWhat,
            { sceneId: id },
          );
          const focus = idList(beat, "focus", beatWhat);
          const figure = figurePair
            ? beatFigureOf(figurePair, type, beatWhat, id)
            : null;
          beats.push({
            id: beatId,
            label: text_(beat, "label", what),
            step: index + 1,
            focus: focus?.values ?? [],
            ...(figure ? { figure } : {}),
            line: lineAt(beat),
          });
        });
    }
    if (id) nodes.set(id, { kind: "scene", line });
    scenes.push({
      value: {
        id,
        type,
        title: text_(item, "title", what),
        line,
        explanation: text_(item, "explanation", what),
        notes: text_(item, "notes", what),
        fallback,
        hidden: false,
        provisional: type === "video",
        ...transitionOf(item, what, { sceneId: id }),
        ...durationOf(item, what, { sceneId: id }),
        entry,
        beats,
      },
      at: { line },
    });
  }

  // Sections: owned (member scenes and named exits) or linked (an instance of a source section).
  const sections = [];
  for (const item of listOf("sections")) {
    const line = lineAt(item);
    const linked = Boolean(pairOf(item, "link"));
    const id = readId(item, linked ? "Section instance" : "Section", {
      idKey: "sectionId",
    });
    const what = `${linked ? "Section instance" : "Section"} ${id ?? `on line ${line}`}`;
    unknownKeys(item, linked ? LINKED_KEYS : OWNED_KEYS, what, {
      sectionId: id,
    });
    const exitsPair = pairOf(item, "exits");
    const exits = [];
    const exitLines = [];
    const at = { line, members: [], details: [], exits: exitLines };
    let scenesOf = [];
    let detailsOf = [];
    let inputs = {};
    const extra = {};
    if (linked) {
      if (exitsPair && !isMap(exitsPair.value) && !isEmpty(exitsPair.value))
        shape(
          `${what}: exits must map each exit to a scene id.`,
          lineAt(exitsPair.value),
          {
            sectionId: id,
          },
        );
      else if (exitsPair && isMap(exitsPair.value))
        for (const pair of exitsPair.value.items) {
          const to = isScalar(pair.value) ? pair.value.value : undefined;
          if (typeof to !== "string") {
            shape(
              `${what}: exit ${keyOf(pair)} must name a scene id.`,
              lineAt(pair.value ?? pair.key),
              {
                sectionId: id,
              },
            );
            continue;
          }
          exits.push({ name: keyOf(pair), to });
          exitLines.push(lineAt(pair.value));
        }
      const inputsPair = pairOf(item, "inputs");
      if (inputsPair && !isMap(inputsPair.value) && !isEmpty(inputsPair.value))
        shape(`${what}: inputs must be a map.`, lineAt(inputsPair.value), {
          sectionId: id,
        });
      else if (inputsPair && isMap(inputsPair.value))
        inputs = inputsPair.value.toJS(document);
    } else {
      const members = idList(item, "scenes", what);
      if (!members)
        shape(
          `${what} needs scenes, the ids of its member scenes in order.`,
          line,
          {
            sectionId: id,
          },
        );
      scenesOf = members?.values ?? [];
      at.members = members?.lines ?? [];
      // Member scenes reached only by explore (RS-26 study 2): not part of the continuation.
      const details = idList(item, "details", what);
      detailsOf = details?.values ?? [];
      at.details = details?.lines ?? [];
      const declared = exitsPair ? idList(item, "exits", what) : null;
      for (const [index, name] of (declared?.values ?? []).entries()) {
        exits.push({ name, to: null });
        exitLines.push(declared.lines[index]);
      }
      // DG-294: the interface a host reads besides the exits, each only when written.
      for (const key of ["purpose", "audience", "provenance"]) {
        const value = text_(item, key, what);
        if (value !== null) extra[key] = value;
      }
      const estimatePair = pairOf(item, "estimate");
      if (estimatePair) {
        const value = isScalar(estimatePair.value)
          ? estimatePair.value.value
          : undefined;
        if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
          shape(
            `${what}: estimate must be a number of minutes above 0.`,
            lineAt(estimatePair.value ?? estimatePair.key),
            { sectionId: id },
          );
        else extra.estimate = value;
      }
      // DG-294 (RS-26 study 3): the old exit names a republished section still answers to,
      // each mapped to one of its current exits, so a rename keeps every host's exit map.
      const aliasPair = pairOf(item, "exitAliases");
      if (aliasPair && !isEmpty(aliasPair.value)) {
        if (!isMap(aliasPair.value))
          shape(
            `${what}: exitAliases must map each old exit name to a current exit.`,
            lineAt(aliasPair.value ?? aliasPair.key),
            { sectionId: id },
          );
        else {
          const current = new Set(exits.map((exit) => exit.name));
          const aliases = {};
          for (const pair of aliasPair.value.items) {
            const old = keyOf(pair);
            const to = isScalar(pair.value) ? pair.value.value : undefined;
            if (
              typeof old !== "string" ||
              !STORY_ID.test(old) ||
              current.has(old)
            )
              shape(
                `${what}: exit alias ${old} must be an old exit name the section no longer declares.`,
                lineAt(pair.key),
                { sectionId: id },
              );
            else if (typeof to !== "string" || !current.has(to))
              shape(
                `${what}: exit alias ${old} must name one of the section's exits.`,
                lineAt(pair.value ?? pair.key),
                { sectionId: id },
              );
            else aliases[old] = to;
          }
          extra.exitAliases = aliases;
        }
      }
      const schemaPair = pairOf(item, "inputs");
      if (schemaPair && !isEmpty(schemaPair.value)) {
        if (!isSeq(schemaPair.value))
          shape(
            `${what}: inputs must list the inputs a host fills, each {name, type}.`,
            lineAt(schemaPair.value ?? schemaPair.key),
            { sectionId: id },
          );
        else {
          const schema = [];
          for (const entry of schemaPair.value.items) {
            const at_ = lineAt(entry);
            if (!isMap(entry)) {
              shape(`${what}: each input must be a map {name, type}.`, at_, {
                sectionId: id,
              });
              continue;
            }
            unknownKeys(entry, INPUT_KEYS, `${what} input`, { sectionId: id });
            const name = text_(entry, "name", what);
            const type = text_(entry, "type", what);
            const requiredPair = pairOf(entry, "required");
            const required =
              requiredPair && isScalar(requiredPair.value)
                ? requiredPair.value.value
                : false;
            if (name === null || !STORY_ID.test(name))
              shape(
                `${what}: an input needs a name, a lower-case word such as customer.`,
                at_,
                { sectionId: id },
              );
            else if (schema.some((input) => input.name === name))
              shape(`${what}: input ${name} is declared twice.`, at_, {
                sectionId: id,
              });
            else if (!SECTION_INPUT_TYPES.includes(type))
              shape(`${what}: input ${name} needs type text or asset.`, at_, {
                sectionId: id,
              });
            else if (typeof required !== "boolean")
              shape(
                `${what}: input ${name}: required must be true or false.`,
                at_,
                { sectionId: id },
              );
            else
              schema.push({
                name,
                type,
                label: text_(entry, "label", what),
                required,
                line: at_,
              });
          }
          extra.inputSchema = schema;
        }
      }
    }
    if (id) nodes.set(id, { kind: linked ? "instance" : "section", line });
    sections.push({
      value: {
        id,
        kind: linked ? "linked" : "owned",
        title: text_(item, "title", what),
        line,
        link: linked ? text_(item, "link", what) : null,
        scenes: scenesOf,
        details: detailsOf,
        exits,
        inputs,
        ...extra,
      },
      at,
    });
  }

  // Connections.
  const connections = [];
  for (const item of listOf("connections")) {
    const line = lineAt(item);
    const id = readId(item, "Connection", { idKey: "connectionId" });
    const what = `Connection ${id ?? `on line ${line}`}`;
    unknownKeys(item, CONNECTION_KEYS, what, { connectionId: id });
    const at = { line };
    const end = (key) => {
      const pair = pairOf(item, key);
      const value = pair && isScalar(pair.value) ? pair.value.value : undefined;
      if (typeof value !== "string") {
        shape(`${what} needs ${key}, a scene id.`, lineAt(pair?.value, line), {
          connectionId: id,
        });
        return null;
      }
      at[key] = lineAt(pair.value);
      return value;
    };
    const from = end("from");
    // A connection ends in a scene (`to`) or in an exit of its section (`exit`, RS-26 study 2):
    // the instance that links the section maps the exit name to one of its own scenes.
    const exitPair = pairOf(item, "exit");
    let to = null;
    let exit = null;
    if (exitPair && pairOf(item, "to"))
      shape(`${what} takes to or exit, not both.`, lineAt(exitPair.key), {
        connectionId: id,
      });
    else if (exitPair) {
      const value = isScalar(exitPair.value) ? exitPair.value.value : undefined;
      if (typeof value !== "string")
        shape(
          `${what}: exit must name an exit of the connection's section.`,
          lineAt(exitPair.value ?? exitPair.key),
          { connectionId: id },
        );
      else {
        exit = value;
        at.exit = lineAt(exitPair.value);
      }
    } else to = end("to");
    const meaningPair = pairOf(item, "meaning");
    const meaning =
      meaningPair && isScalar(meaningPair.value)
        ? meaningPair.value.value
        : undefined;
    if (!STORY_MEANINGS.includes(meaning))
      shape(
        `${what}: meaning must be continue, explore or goto.`,
        lineAt(meaningPair?.value, line),
        {
          connectionId: id,
        },
      );
    const estimatePair = pairOf(item, "estimate");
    let estimate = null;
    if (estimatePair) {
      const value = isScalar(estimatePair.value)
        ? estimatePair.value.value
        : undefined;
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
        shape(
          `${what}: estimate must be a number of minutes above 0.`,
          lineAt(estimatePair.value),
          {
            connectionId: id,
          },
        );
      else estimate = value;
    }
    connections.push({
      value: {
        id,
        from,
        to,
        exit,
        meaning: STORY_MEANINGS.includes(meaning) ? meaning : null,
        label: text_(item, "label", what),
        estimate,
        ...transitionOf(item, what, { connectionId: id }),
        line,
      },
      at,
    });
  }

  // Routes.
  const routes = [];
  for (const item of listOf("routes")) {
    const line = lineAt(item);
    const id = readId(item, "Route", { idKey: "routeId" });
    const what = `Route ${id ?? `on line ${line}`}`;
    unknownKeys(item, ROUTE_KEYS, what, { routeId: id });
    const title = text_(item, "title", what);
    if (!title?.trim()) shape(`${what} needs a title.`, line, { routeId: id });
    const defaultPair = pairOf(item, "default");
    const isDefault =
      defaultPair && isScalar(defaultPair.value)
        ? defaultPair.value.value
        : false;
    if (defaultPair && typeof isDefault !== "boolean")
      shape(
        `${what}: default must be true or false.`,
        lineAt(defaultPair.value),
        {
          routeId: id,
        },
      );
    const stops = idList(item, "stops", what);
    if (!stops?.values.length && stops?.lines.length !== 0)
      shape(`${what} needs stops, the ids it visits in order.`, line, {
        routeId: id,
      });
    else if (stops && !stops.values.length)
      shape(`${what} needs at least one stop.`, line, { routeId: id });
    // The stops a presenter may skip (owner decision S21); the others are essential. Each must
    // be a stop of the route (L-411, checked with the other route rules).
    const optionalPair = pairOf(item, "optional");
    const optional =
      optionalPair && !isEmpty(optionalPair.value)
        ? idList(item, "optional", what)
        : null;
    routes.push({
      value: {
        id,
        title,
        audience: text_(item, "audience", what),
        default: isDefault === true,
        implicit: false,
        stops: stops?.values ?? [],
        optional: optional?.values ?? [],
        line,
      },
      at: {
        line,
        stops: stops?.lines ?? [],
        optional: optional?.lines ?? [],
        default: defaultPair ? lineAt(defaultPair.value) : null,
      },
    });
  }
  const routesPair = pairOf(envelope, "routes");

  // Layout: each card's position on the studio canvas (owner decision P14), in map units. Not
  // topology: navigation never reads it. An entry for an id the story does not have is L-412.
  const layout = {};
  const layoutPair = pairOf(envelope, "layout");
  if (layoutPair && !isEmpty(layoutPair.value)) {
    if (!isMap(layoutPair.value))
      shape(
        "Story: layout must map scene and section ids to positions {x, y}.",
        lineAt(layoutPair.value ?? layoutPair.key),
      );
    else
      for (const pair of layoutPair.value.items) {
        const key = keyOf(pair);
        const at = lineAt(pair.key);
        const what = `Layout ${key}`;
        if (!isMap(pair.value)) {
          shape(`${what} must be a position {x, y}.`, at);
          continue;
        }
        unknownKeys(pair.value, POSITION_KEYS, what, {});
        const position = {};
        for (const axis of POSITION_KEYS) {
          const axisPair = pairOf(pair.value, axis);
          const value =
            axisPair && isScalar(axisPair.value)
              ? axisPair.value.value
              : undefined;
          if (typeof value === "number" && Number.isFinite(value))
            position[axis] = value;
          else
            shape(
              `${what}: ${axis} must be a number.`,
              lineAt(axisPair?.value, at),
            );
        }
        if (!nodes.has(key)) {
          report(
            "L-412",
            `Layout ${key}: the story has no scene, section or section instance ${key}.`,
            { line: at, sceneId: key },
          );
          continue;
        }
        if (Object.keys(position).length === POSITION_KEYS.length)
          layout[key] = position;
      }
  }

  // RS-32 motion contract section 7: in every envelope with routes, `rt-default` among them
  // (the route a slides-only story's first structure edit writes), `hidden` is retired; such a
  // slide is off every route (`effectiveStops`) and raises L-413 instead of L-405.
  const retiredHidden = new Set(
    retiresHidden(routes.map(({ value }) => value))
      ? scenes
          .map(({ value }) => value)
          .filter((s) => s.type === "slide" && s.hidden && s.id)
          .map((s) => s.id)
      : [],
  );
  for (const { value } of scenes)
    if (retiredHidden.has(value.id))
      report(
        "L-413",
        "hidden is retired in a story with routes; the slide is off a route when no route lists it.",
        { line: value.line, sceneId: value.id },
      );
  diagnostics.push(
    ...checkStoryGraph(
      {
        nodes,
        scenes,
        sections,
        connections,
        routes,
        storyLine,
        routesLine: routesPair ? lineAt(routesPair.key) : null,
        retiredHidden,
      },
      { resolveSection },
    ),
  );
  diagnostics.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  const defaults = routes.filter(({ value }) => value.default);
  return {
    story: {
      envelope: true,
      line: storyLine,
      scenes: scenes.map(({ value }) => value),
      sections: sections.map(({ value }) => value),
      connections: connections.map(({ value }) => value),
      routes: routes.map(({ value }) => value),
      defaultRoute: defaults.length === 1 ? defaults[0].value.id : null,
      layout,
    },
    diagnostics,
  };
}

/**
 * Whether a story's `hidden` flags are retired: its envelope has routes, `rt-default` among them
 * or not (lead decision, RS-32 review round 1; there `hidden` already kept the slide off every
 * route, so only the L-413 warning is new). A story without an envelope keeps `hidden`.
 */
function retiresHidden(routes) {
  return routes.length > 0;
}

/**
 * The stops each route visits (RS-32 motion contract section 7): its `stops` as written, less
 * the slides whose retired `hidden=true` keeps them off every route (L-413). `{ [route id]:
 * string[] }`; a slides-only story's route already leaves its hidden slides out.
 */
export function effectiveStops(story) {
  const out = {};
  if (!story) return out;
  const off = new Set(
    story.envelope && retiresHidden(story.routes)
      ? story.scenes
          .filter((scene) => scene.type === "slide" && scene.hidden)
          .map((scene) => scene.id)
      : [],
  );
  for (const route of story.routes)
    if (route.id) out[route.id] = route.stops.filter((stop) => !off.has(stop));
  return out;
}

/**
 * DG-613 (owner decisions C and D, 2026-12-19): what a link `<source>#<id>` names in the
 * compiled source story `story`. Scene, section and route ids share one namespace, so the id
 * alone says which: an owned section `{ kind: "section", section, title, scenes, details }`
 * (its continuation and details), a scene `{ kind: "scene", scene, title, scenes: [id],
 * details: [] }` (any scene the reader may read, without its author sharing it first) or a
 * route `{ kind: "route", route, title, scenes, details }` (one sequence: the route's effective
 * stops, each owned section on it expanded into its continuation and its details into
 * `details`, as a host's route plays an owned section). A scene or a route declares
 * one exit, the completion exit `done`, and no inputs.
 * Null for anything else: an unknown id, a linked section of the source, a malformed id.
 */
export function storyLinkTarget(story, id) {
  if (!story || typeof id !== "string" || !STORY_ID.test(id)) return null;
  const section = story.sections.find((s) => s.id === id);
  if (section)
    return section.kind === "owned"
      ? {
          kind: "section",
          section,
          title: section.title ?? null,
          scenes: section.scenes,
          details: section.details,
        }
      : null;
  const scene = story.scenes.find((s) => s.id === id);
  if (scene)
    return {
      kind: "scene",
      scene,
      title: scene.title ?? null,
      scenes: [id],
      details: [],
    };
  const route = story.routes.find((r) => r.id === id);
  if (!route) return null;
  const details = [];
  const seen = new Set();
  const expand = (ids) =>
    ids.flatMap((member) => {
      const owned = story.sections.find(
        (s) => s.kind === "owned" && s.id === member,
      );
      if (!owned) return [member];
      if (seen.has(member)) return [];
      seen.add(member);
      const sequence = expand(owned.scenes);
      details.push(...expand(owned.details));
      return sequence;
    });
  const scenes = expand(effectiveStops(story)[id] ?? route.stops);
  return { kind: "route", route, title: route.title ?? null, scenes, details };
}

function keyOf(pair) {
  return isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
}
function pairOf(map, key) {
  return map.items.find((pair) => keyOf(pair) === key);
}
const isEmpty = (node) =>
  node === null ||
  node === undefined ||
  (isScalar(node) && node.value === null);
