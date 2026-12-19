import { StoreError } from "./store-errors.mjs";
import {
  safeYaml,
  yamlBoundsDiagnostics,
  yamlWriteProblem,
} from "./safe-yaml.mjs";
import { registerRevisionHook } from "./revision-hooks.mjs";
import { elementIdsOf } from "./document-pins.mjs";
import { documentAnchorsOf } from "./document-sections.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import { storyPath, storyTargetsOf } from "./comment-story-targets.mjs";

/**
 * DG-203: where a comment thread sits. An anchor is a small JSON object whose
 * `kind` names its strategy. A strategy is
 *
 *   { kind, validate(anchor) -> normalized anchor, exists(source, anchor) -> boolean,
 *     place?(source, anchor) -> anchor, found?(tx, target, anchor) -> Promise<boolean>,
 *     refuse?(source, anchor) -> undefined (throws) }
 *
 * `validate` is pure and refuses (`invalid-input`) anything but the exact
 * shape; `exists` answers whether the anchor's target is in a revision's
 * parsed source (`{ kind, value }`, `value` the parsed YAML or null for
 * Markdown and unparsable text). `place`, where a strategy has one, completes an
 * anchor that exists with what its revision says (DG-541). DG-203 registers `element`, `rect` and
 * `story`; DG-218 adds `entry` (one entry of a catalog file); DG-208 adds
 * `text`, `block`, `chart` and `embed` (comment-anchors-document.mjs) with
 * `registerAnchorStrategy`; DG-541 adds `whiteboard`
 * (comment-anchors-whiteboard.mjs). DG-584 adds `row` (comment-anchors-table.mjs),
 * the one kind whose target lives outside the revision: its `found` answers
 * from the store, inside the comment transaction (`anchorFound`), and its
 * `exists` is false for every source. DG-229 adds `slide`, `scene` and
 * `connection` (comment-anchors-story.mjs), an element of a story's slide and
 * a rect on one slide (`slide`); `refuse`, where a strategy has one, throws a
 * refusal of its own before `exists` is asked when a person comments
 * (`anchorFound`): a target inside a linked section is the source story's
 * (`comment-on-source`). A kind the migration allows but no strategy handles
 * is refused.
 *
 * The anchor and its label are user data: stored and returned, never
 * interpreted as instructions.
 */
const strategies = new Map();
// An element id: an authored id, a dotted end or an id the compilation
// derives (`a->b`, `a->b#2`, `msg:3`, `link:a->b`, `@marketecture`).
const ID = /^[A-Za-z0-9_@][A-Za-z0-9_.:#>@/-]{0,299}$/;
const MAX_IDS = 20000;

function plain(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
/** Refuses (`invalid-input`) anything but a plain object with exactly these keys. */
export function exactKeys(value, required, optional = []) {
  if (!plain(value)) throw new StoreError("invalid-input");
  const keys = Object.keys(value);
  if (
    required.some((key) => !keys.includes(key)) ||
    keys.some((key) => !required.includes(key) && !optional.includes(key))
  )
    throw new StoreError("invalid-input");
}
const fraction = (value) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 1;

export function registerAnchorStrategy(strategy) {
  const { kind, validate, exists, place, found, refuse } = strategy ?? {};
  if (
    typeof kind !== "string" ||
    !/^[a-z][a-z-]{0,31}$/.test(kind) ||
    typeof validate !== "function" ||
    typeof exists !== "function" ||
    (place !== undefined && typeof place !== "function") ||
    (found !== undefined && typeof found !== "function") ||
    (refuse !== undefined && typeof refuse !== "function")
  )
    throw new TypeError("Invalid anchor strategy.");
  const existing = strategies.get(kind);
  if (existing) {
    if (
      existing.validate === validate &&
      existing.exists === exists &&
      existing.place === place &&
      existing.found === found &&
      existing.refuse === refuse
    )
      return;
    throw new Error(`Anchor strategy ${kind} is already registered.`);
  }
  strategies.set(
    kind,
    Object.freeze({ kind, validate, exists, place, found, refuse }),
  );
}

/**
 * DG-229: the refusal of a comment on a part of a story that sits inside one
 * of its linked sections (DG-294: that part is the source story's). `source`
 * is the source story's reference as the section's link writes it (`ws/<id>`)
 * and `sectionId` the source section; the caller read both in the story's own
 * text, so naming them tells nothing new.
 */
export const COMMENT_ON_SOURCE = "comment-on-source";
const SOURCE_REF =
  /^ws\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SECTION_ID = /^[a-z][a-z0-9-]{0,63}$/;
/** The refusal; a reference or section id not of its form is null (it is the story's text). */
export function commentOnSourceError({ source, sectionId }) {
  const error = new StoreError(COMMENT_ON_SOURCE);
  error.source =
    typeof source === "string" && SOURCE_REF.test(source) ? source : null;
  error.sectionId =
    typeof sectionId === "string" && SECTION_ID.test(sectionId)
      ? sectionId
      : null;
  return error;
}

/**
 * DG-229: throws `comment-on-source` when `id` (a story id or runtime address,
 * comment-story-targets.mjs `storyPath`) on story source `source` points into
 * one of its linked sections; does nothing otherwise.
 */
export function refuseLinkedStoryTarget(source, id) {
  if (source.kind !== "story" || !source.story) return;
  const path = storyPath(id);
  if (path === null || path.length < 2) return;
  const linked = source.story.linked.get(path[0]);
  if (linked) throw commentOnSourceError(linked);
}

/**
 * DG-229: whether `id` is one of the story's `targets` (a set of
 * comment-story-targets.mjs `storyTargetsOf`) by its own id: a part of the
 * story itself, never one reached through a section instance.
 */
export function storyTargetFound(source, targets, id) {
  if (source.kind !== "story" || !source.story) return false;
  const path = storyPath(id);
  return path !== null && path.length === 1 && targets(source.story).has(id);
}

export const anchorKinds = () => [...strategies.keys()];

/** The normalized anchor, or `invalid-input` (an unknown kind included). */
export function validateAnchor(anchor) {
  if (!plain(anchor) || typeof anchor.kind !== "string")
    throw new StoreError("invalid-input");
  const strategy = strategies.get(anchor.kind);
  if (!strategy) throw new StoreError("invalid-input");
  const normalized = strategy.validate(anchor);
  if (Buffer.byteLength(JSON.stringify(normalized)) > 4096)
    throw new StoreError("invalid-input");
  return normalized;
}

/** Whether the anchor's target is in this source (see `readSource`). */
export function anchorExists(source, anchor) {
  return strategies.get(anchor.kind)?.exists(source, anchor) === true;
}

/**
 * DG-584: whether the anchor's target is there for this comment, inside the
 * comment transaction `tx`. `target` is `{ document, draft, revisionId }`:
 * the document as the caller's comment access loaded it, whether the caller
 * has draft access, and the revision the thread is on. A strategy with
 * `found` (a row, whose target is in the row store, not in the revision)
 * answers from the store; every other kind answers `anchorExists` on
 * `source`, exactly as before.
 */
export async function anchorFound(tx, target, source, anchor) {
  const strategy = strategies.get(anchor.kind);
  // DG-229: a refusal of the strategy's own (a target that is another story's).
  strategy?.refuse?.(source, anchor);
  if (strategy?.found)
    return (await strategy.found(tx, target, anchor)) === true;
  return anchorExists(source, anchor);
}

/** DG-541: the anchor as this source places it; itself for a kind without a place of its own. */
export function placeAnchor(source, anchor) {
  return strategies.get(anchor.kind)?.place?.(source, anchor) ?? anchor;
}

/**
 * The content engine the element ids come from (the private bundle of
 * src/spec, as content-compatibility.mjs loads it). Tests inject the same
 * engine through Vite's runner. A loading failure propagates: unavailable
 * infrastructure never reads as "the element is gone".
 */
let loadEngine = () => import("../../.managed/content-engine.mjs");
let enginePromise;
export function useAnchorEngine(load) {
  if (typeof load !== "function") throw new TypeError("Invalid engine loader.");
  loadEngine = load;
  enginePromise = undefined;
}
async function anchorEngine() {
  if (!enginePromise)
    enginePromise = Promise.resolve()
      .then(() => loadEngine())
      .catch((error) => {
        enginePromise = undefined;
        throw error;
      });
  return enginePromise;
}
const iconSets = new WeakMap();
function iconNames(engine) {
  if (!iconSets.has(engine))
    iconSets.set(engine, new Set(engine.ICON_NAMES ?? []));
  return iconSets.get(engine);
}

/**
 * Every addressable element id of a diagram or component source, taken from
 * the dialect's own compilation (`checkText` in src/spec/check-text.ts): the
 * id of every node and edge of the compiled scene of whatever kind (zones,
 * nodes and flows with their derived `a->b`, `a->b#2`; process steps and
 * `next` edges; tree nodes and `link:` edges; sequence participants, notes
 * and `msg:` messages; marketecture tiles; ERD tables and relations; an
 * illustration's figure), plus every authored `id` outside `story`
 * (`elementIdsOf` in document-pins.mjs, e.g. an illustration's parts). So a
 * flow and its label are elements too. Null when the text does not compile
 * to a scene or exceeds the bound: the ids are then unknown, not empty.
 *
 * DG-443: a text past a diagram's YAML write bounds (safe-yaml.mjs
 * `yamlWriteProblem`, `YAML_WRITE_LIMITS`; a revision stored before DG-64 may
 * be) reaches neither the engine nor `safeYaml`: its ids are unknown (null).
 */
export function elementIdsFrom(engine, text) {
  if (yamlWriteProblem(text) !== null) return null;
  return boundedElementIds(engine, text);
}

/** `elementIdsFrom` of a text already held to its kind's YAML write bounds. */
function boundedElementIds(engine, text) {
  let checked;
  try {
    checked = engine.checkText(text, iconNames(engine));
  } catch {
    return null;
  }
  const spec = checked?.spec;
  if (!spec || !Array.isArray(spec.nodes)) return null;
  const ids = new Set();
  for (const item of [...spec.nodes, ...(spec.edges ?? [])])
    if (typeof item?.id === "string") ids.add(item.id);
  try {
    const parsed = safeYaml(text);
    if (parsed.ok)
      for (const id of elementIdsOf(parsed.value).keys()) ids.add(id);
  } catch {
    // Over the reader's budget: the compiled ids stand alone.
  }
  return ids.size > MAX_IDS ? null : ids;
}

/**
 * The parsed form strategies read: `{ kind, value, elementIds }`. YAML kinds
 * parse (`value`); diagrams and components also carry their element ids
 * (`elementIdsFrom`, null when unknown). Markdown and the rest stay null; a
 * Markdown document (`doc`) also carries `blocks`, its comment targets by
 * block id (DG-208, document-sections.mjs `documentAnchorsOf`), and a
 * whiteboard its `board` (DG-541; null when the text is not a valid board),
 * and a story its `story` (DG-229, comment-story-targets.mjs `storyTargetsOf`:
 * its slides, scenes, connections, slide elements and linked sections; null
 * when the text does not read as a story).
 *
 * DG-443: a YAML text past its kind's write bounds (safe-yaml.mjs
 * `yamlBoundsDiagnostics`: a catalog file's take no alias) is never parsed:
 * it reads as unparsable text does (`value` and `elementIds` null), so no
 * anchor is found in it and the re-anchor hook changes nothing.
 */
export async function readSource(kind, sourceBytes) {
  if (kind === "doc")
    return {
      kind,
      value: null,
      elementIds: null,
      blocks: documentAnchorsOf(Buffer.from(sourceBytes).toString("utf8")),
    };
  if (kind === "whiteboard")
    return {
      kind,
      value: null,
      elementIds: null,
      board: loadWhiteboard(Buffer.from(sourceBytes).toString("utf8")).board,
    };
  if (kind === "story")
    return {
      kind,
      value: null,
      elementIds: null,
      story: storyTargetsOf(Buffer.from(sourceBytes).toString("utf8")),
    };
  if (!["diagram", "component", "catalog-entry"].includes(kind))
    return { kind, value: null, elementIds: null };
  const text = Buffer.from(sourceBytes).toString("utf8");
  if (yamlBoundsDiagnostics(kind, text) !== null)
    return { kind, value: null, elementIds: null };
  let value = null;
  try {
    const parsed = safeYaml(text);
    value = parsed.ok ? parsed.value : null;
  } catch {
    value = null;
  }
  const elementIds = ["diagram", "component"].includes(kind)
    ? boundedElementIds(await anchorEngine(), text)
    : null;
  return { kind, value, elementIds };
}

const element = {
  kind: "element",
  validate(anchor) {
    exactKeys(anchor, ["kind", "elementId"]);
    if (typeof anchor.elementId !== "string" || !ID.test(anchor.elementId))
      throw new StoreError("invalid-input");
    return { kind: "element", elementId: anchor.elementId };
  },
  exists(source, anchor) {
    // DG-229: on a story, an id written on one of its slides.
    if (source.kind === "story")
      return storyTargetFound(source, (s) => s.elements, anchor.elementId);
    if (!["diagram", "component"].includes(source.kind)) return false;
    return source.elementIds?.has(anchor.elementId) === true;
  },
  refuse: (source, anchor) => refuseLinkedStoryTarget(source, anchor.elementId),
};

/**
 * A region of the drawing or picture, in fractions of it. DG-229: with
 * `slide` (a slide id of a story, or its runtime address), a region of that
 * slide's canvas: found only on a story that has the slide.
 */
const rect = {
  kind: "rect",
  validate(anchor) {
    exactKeys(anchor, ["kind", "x", "y", "w", "h"], ["slide"]);
    const { x, y, w, h } = anchor;
    if (
      ![x, y, w, h].every(fraction) ||
      w === 0 ||
      h === 0 ||
      x + w > 1 + 1e-9 ||
      y + h > 1 + 1e-9
    )
      throw new StoreError("invalid-input");
    if (anchor.slide === undefined) return { kind: "rect", x, y, w, h };
    if (storyPath(anchor.slide) === null) throw new StoreError("invalid-input");
    return { kind: "rect", slide: anchor.slide, x, y, w, h };
  },
  // Without a slide: always placeable.
  exists: (source, anchor) =>
    anchor.slide === undefined ||
    storyTargetFound(source, (s) => s.slides, anchor.slide),
  refuse: (source, anchor) =>
    anchor.slide === undefined
      ? undefined
      : refuseLinkedStoryTarget(source, anchor.slide),
};

const story = {
  kind: "story",
  validate(anchor) {
    exactKeys(anchor, ["kind", "stepIndex"]);
    if (
      !Number.isSafeInteger(anchor.stepIndex) ||
      anchor.stepIndex < 0 ||
      anchor.stepIndex > 99
    )
      throw new StoreError("invalid-input");
    return { kind: "story", stepIndex: anchor.stepIndex };
  },
  exists(source, anchor) {
    const steps = source.value?.story?.steps;
    return Array.isArray(steps) && anchor.stepIndex < steps.length;
  },
};

// A catalog entry's key in its file (`catalog-merge.ts`'s slug rule).
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;

/**
 * DG-218: one entry of a catalog file (plan §2.6: catalog entries take the
 * `entry` anchor only, shown in the panel). The key is the entry's slug, a
 * top-level key of the file whose value is the entry's fields.
 */
const entry = {
  kind: "entry",
  validate(anchor) {
    exactKeys(anchor, ["kind", "key"]);
    if (typeof anchor.key !== "string" || !SLUG.test(anchor.key))
      throw new StoreError("invalid-input");
    return { kind: "entry", key: anchor.key };
  },
  exists(source, anchor) {
    if (source.kind !== "catalog-entry" || !plain(source.value)) return false;
    return (
      Object.hasOwn(source.value, anchor.key) && plain(source.value[anchor.key])
    );
  },
};

registerAnchorStrategy(element);
registerAnchorStrategy(rect);
registerAnchorStrategy(story);
registerAnchorStrategy(entry);

/** A catalog file's entry keys (`entry.exists`), or null when it does not parse. */
function entryKeysOf(source) {
  if (!plain(source.value)) return null;
  return Object.keys(source.value).filter(
    (key) => SLUG.test(key) && plain(source.value[key]),
  );
}

/**
 * The re-anchor hook: after every diagram or component revision, open
 * element threads whose element is gone are marked orphaned at that revision,
 * and threads orphaned automatically whose element is back are restored;
 * after every catalog file revision, the same for entry threads and their
 * entry keys (DG-218). A source that does not parse changes nothing (its ids
 * are unknown).
 */
async function reanchorElements(tx, event) {
  if (event.kind === "catalog-entry") {
    if (!(await tx.comments.hasElementThreads(event.documentId, "entry")))
      return;
    const keys = entryKeysOf(await readSource(event.kind, event.sourceBytes));
    if (keys === null) return;
    await tx.comments.reanchorElements({
      documentId: event.documentId,
      revisionId: event.revisionId,
      elementIds: keys,
      kind: "entry",
    });
    return;
  }
  if (!["diagram", "component"].includes(event.kind)) return;
  // Compile only when the document has element threads at all.
  if (!(await tx.comments.hasElementThreads(event.documentId))) return;
  const ids = (await readSource(event.kind, event.sourceBytes)).elementIds;
  if (ids === null) return;
  await tx.comments.reanchorElements({
    documentId: event.documentId,
    revisionId: event.revisionId,
    elementIds: [...ids],
  });
}
export const ELEMENT_ANCHOR_HOOK = "comments.element-anchors";
registerRevisionHook({
  name: ELEMENT_ANCHOR_HOOK,
  afterRevision: reanchorElements,
});

/**
 * DG-238: the publication hook. Publishing writes no revision, so the
 * revision hook above never runs for it; every publication insert
 * (review-services.mjs) calls this in its own transaction instead. Each
 * publication thread of `documentId` whose reader anchor (`published_anchor`)
 * differs from its current anchor takes that anchor when the published
 * revision has it (`anchorExists` on `readSource`, the revision hook's own
 * test), and its reader label (`published_anchor_label`) becomes the empty
 * string. The rule is the one a draft-access re-attach follows
 * (comment-services.mjs): an element or a story step the publication has,
 * never a rect (a board's area likewise), which is always placeable and so proves nothing about the
 * publication, and never the editor's label, which may name or describe a
 * draft. The copy is placed on the published revision
 * (`placeAnchor`): a whiteboard thread's box is the publication's, not the
 * draft's, and it moves with each publication. Every other thread keeps its reader copy; draft threads (no
 * publication) have none and stay as they are. A published revision that
 * is not found changes nothing.
 */
export async function followPublicationAnchors(
  tx,
  { documentId, kind, revisionDocumentId, revisionId },
) {
  const behind = await tx.comments.readerAnchorsBehind(documentId);
  const candidates = behind.filter(
    (anchor) => anchor.kind !== "rect" && !anchor.rect,
  );
  if (!candidates.length) return;
  const bytes = await tx.comments.revisionSource(
    revisionDocumentId,
    revisionId,
  );
  if (bytes === null) return;
  const source = await readSource(kind, bytes);
  await tx.comments.followPublication({
    documentId,
    anchors: candidates
      .filter((anchor) => anchorExists(source, anchor))
      .map((anchor) => ({ anchor, published: placeAnchor(source, anchor) })),
  });
}
