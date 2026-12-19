/**
 * DG-543: the pure part of merging one whiteboard into another. React free, no store; the merge
 * service (whiteboard-merge-services.mjs) reads, saves and records around it.
 *
 * - `mergeBoards(source, target, options)` puts the whole source board on the target, as one
 *   edit of the target's text: every object, layout cell, area and walkthrough step gets a new ID
 *   (the copy remapping of DG-542, `pasteClip`), the content moves by one exact offset so it
 *   stands `MERGE_GAP` units to the right of the target's own content, top aligned, and one new
 *   frame named after the source board holds it. Nothing of the target moves or changes ID. The
 *   answer's `map` is the merge's ID map: total for the source's objects, cells, areas and steps.
 * - `forwardBoardScope` and `forwardLinkScope` say where a part of the source is on the target
 *   (a document's `::whiteboard` scope, a link's scope); the whole source board is the new frame.
 * - `rewriteDocument`, `rewriteStory` and `rewriteBoard` rewrite one consumer's text to name the
 *   target instead of the source, exactly where the source is named, leaving every other byte.
 * - `mergeStages` builds the stage plan from the consumers and blockers the service found.
 */
import { clipOf, pasteClip } from "../../src/spec/whiteboard-remap.mjs";
import {
  asArray,
  common,
  refuse,
  run,
} from "../../src/spec/whiteboard-edit.mjs";
import { boundsOf } from "../../src/spec/whiteboard-geometry.mjs";
import {
  loadWhiteboard,
  parseWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";
import { writeBoardScope } from "../../src/spec/whiteboard-embed-scope.mjs";
import { rebindAssets } from "../../src/spec/whiteboard-remap.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "./document-references.mjs";

/** The space between the target's own content and the imported frame, in board units. */
export const MERGE_GAP = 200;
/** The space between the imported frame's edge and the content it holds. */
export const MERGE_FRAME_PAD = 40;
/** The frame an empty source board becomes. */
export const MERGE_EMPTY_FRAME = Object.freeze({ w: 400, h: 300 });

/** The stages of a merge, in order (item DG-543, "Stages"). */
export const MERGE_STAGES = Object.freeze([
  "transfer",
  "references",
  "check",
  "retire",
]);

/**
 * What can keep a merge from retiring its source. Each is a typed reason the preview and the
 * status name; none of them undoes anything already done.
 */
export const MERGE_BLOCKERS = Object.freeze([
  /** A consumer has an approval request that is not decided. */
  "approval-pending",
  /** A consumer the merging person can read but not edit. */
  "cannot-edit",
  /** Consumers the merging person cannot open (counted, never named). */
  "unreadable",
  /** A consumer of a kind whose reference cannot be rewritten. */
  "unsupported",
  /** A consumer whose text names the source in a way that cannot be changed exactly. */
  "unchanged",
  /** A consumer that appeared after the preview. */
  "late-reference",
  /** The merging person's rights changed since the preview. */
  "permission-changed",
  /** The source board itself has an approval request that is not decided. */
  "source-approval-pending",
]);

/** The consumer kinds whose references a merge rewrites, and how. */
export const MERGE_REWRITES = Object.freeze({
  doc: "document",
  story: "story",
  whiteboard: "board",
});

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const round2 = (value) => Math.round(value * 100) / 100 + 0;
const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const membersOf = (object) =>
  object.type === "layout"
    ? asArray(object.cells).flatMap((cell) => asArray(cell?.members))
    : object.type === "group" || object.type === "frame"
      ? asArray(object.members)
      : [];

function union(boxes) {
  const list = boxes.filter(Boolean);
  if (list.length === 0) return null;
  const x = Math.min(...list.map((b) => b.x));
  const y = Math.min(...list.map((b) => b.y));
  const right = Math.max(...list.map((b) => b.x + b.w));
  const bottom = Math.max(...list.map((b) => b.y + b.h));
  return { x, y, w: right - x, h: bottom - y };
}

/** The board as read, or a refusal naming which board. */
function readBoard(text, which) {
  const { board } = loadWhiteboard(text);
  const value = board ? parseWhiteboard(text).value : null;
  if (!board || !value)
    refuse("invalid", `The ${which} is not a readable whiteboard.`);
  return { board, value };
}

/** A name for an imported area that no area of the target has. */
function freeName(name, taken, title) {
  if (!taken.has(name)) return name;
  const base = `${name} (${title})`.slice(0, 240);
  let candidate = base;
  for (let n = 2; taken.has(candidate); n++) candidate = `${base} ${n}`;
  return candidate;
}

/**
 * Puts the whole board `sourceText` onto the board `targetText`. Options: `title` (the source
 * board's title: the new frame's title), `media` (`{ sourceMedia: targetMedia }`, the pictures
 * already filed into the target's Media), and the edit options (`avoidIds`: the target's retired
 * IDs). Answers `{ ok: true, text, frameId, map, offset, notes }` or a refusal
 * `{ ok: false, reason, detail }`. `map` is `{ ids, areas }`: `ids` every source object, cell,
 * area and step ID to its new ID; `areas` every source area name to its name on the target.
 */
export function mergeBoards(sourceText, targetText, options = {}) {
  try {
    const source = readBoard(sourceText, "board to merge");
    const target = readBoard(targetText, "board to merge into");
    const title =
      typeof options.title === "string" && options.title.trim() !== ""
        ? options.title.trim().slice(0, 200)
        : "Merged whiteboard";
    const objectIds = asArray(source.value.objects).map((o) => o.id);
    const areas = asArray(source.value.areas).filter(isRecord);
    const clipped = objectIds.length > 0 ? clipOf(sourceText, objectIds) : null;
    if (clipped && !clipped.ok) return clipped;
    const clip = clipped?.clip ?? null;
    // What the source holds: its objects, areas and the rectangles its steps show.
    const stepRects = asArray(source.value.steps)
      .map((step) => (isRecord(step?.view?.rect) ? step.view.rect : null))
      .filter(Boolean);
    const content = union([
      clip?.bounds,
      ...areas.map((a) => a.rect),
      ...stepRects,
    ]);
    const targetIds = asArray(target.value.objects).map((o) => o.id);
    const targetBox = union([
      targetIds.length > 0 ? boundsOf(target.board, targetIds) : null,
      ...asArray(target.value.areas).map((a) => a?.rect),
    ]);
    const inner = content ?? {
      x: 0,
      y: 0,
      w: MERGE_EMPTY_FRAME.w - 2 * MERGE_FRAME_PAD,
      h: MERGE_EMPTY_FRAME.h - 2 * MERGE_FRAME_PAD,
    };
    const frameBox = targetBox
      ? {
          x: round2(targetBox.x + targetBox.w + MERGE_GAP),
          y: round2(targetBox.y),
          w: round2(inner.w + 2 * MERGE_FRAME_PAD),
          h: round2(inner.h + 2 * MERGE_FRAME_PAD),
        }
      : {
          x: round2(inner.x - MERGE_FRAME_PAD),
          y: round2(inner.y - MERGE_FRAME_PAD),
          w: round2(inner.w + 2 * MERGE_FRAME_PAD),
          h: round2(inner.h + 2 * MERGE_FRAME_PAD),
        };
    const dx = round2(frameBox.x + MERGE_FRAME_PAD - inner.x);
    const dy = round2(frameBox.y + MERGE_FRAME_PAD - inner.y);
    const editOptions = common(options);

    let text = targetText;
    let copies = {};
    let pastedIds = [];
    let notes = [];
    if (clip) {
      const pasted = pasteClip(targetText, clip, {
        ...editOptions,
        at: {
          x: round2(clip.bounds.x + clip.bounds.w / 2 + dx),
          y: round2(clip.bounds.y + clip.bounds.h / 2 + dy),
        },
        media: isRecord(options.media) ? options.media : {},
      });
      if (!pasted.ok) return pasted;
      ({ text, copies } = pasted);
      pastedIds = pasted.ids;
      notes = [...clipped.notes, ...pasted.notes];
    }

    const areaIds = {};
    const areaNames = {};
    const stepIds = {};
    let frameId = null;
    const placed = run(text, editOptions, (model) => {
      // The frame, below everything it holds; its members are what no imported container holds.
      const pasted = new Set(pastedIds);
      const inner = new Set();
      for (const id of pastedIds) {
        const object = model.byId.get(id);
        if (object) for (const member of membersOf(object)) inner.add(member);
      }
      const members = pastedIds.filter((id) => !inner.has(id));
      frameId = model.newId("frame");
      const indexes = [...pasted].map((id) =>
        model.objects.indexOf(model.byId.get(id)),
      );
      const index =
        indexes.length > 0 ? Math.min(...indexes) : model.objects.length;
      model.objects.splice(index, 0, {
        id: frameId,
        type: "frame",
        title,
        box: frameBox,
        members,
      });
      model.reindex();

      // Areas, under names the target does not use yet.
      if (areas.length > 0) {
        if (!Array.isArray(model.value.areas)) model.value.areas = [];
        const taken = new Set(model.value.areas.map((a) => a?.name));
        for (const area of areas) {
          const id = model.newId("area");
          const name = freeName(String(area.name), taken, title);
          taken.add(name);
          areaIds[area.id] = id;
          areaNames[area.name] = name;
          model.value.areas.push({
            id,
            name,
            rect: {
              x: round2(area.rect.x + dx),
              y: round2(area.rect.y + dy),
              w: area.rect.w,
              h: area.rect.h,
            },
          });
        }
      }

      // Steps after the target's own, in the source's order, naming the new IDs.
      const known = { ...copies, ...areaIds };
      for (const step of asArray(source.value.steps)) {
        if (!isRecord(step) || !isRecord(step.view)) continue;
        const view = forwardView(step.view, known, dx, dy);
        if (!view) continue;
        const id = model.newId("step");
        stepIds[step.id] = id;
        if (!Array.isArray(model.value.steps)) model.value.steps = [];
        model.value.steps.push({
          id,
          ...(typeof step.title === "string" ? { title: step.title } : {}),
          ...(typeof step.caption === "string"
            ? { caption: step.caption }
            : {}),
          view,
        });
      }
      model.reindex();
      return { ids: [frameId] };
    });
    if (!placed.ok) return placed;
    return {
      ok: true,
      text: placed.text,
      frameId,
      map: { ids: { ...copies, ...areaIds, ...stepIds }, areas: areaNames },
      offset: { dx, dy },
      notes,
    };
  } catch (error) {
    if (typeof error?.reason !== "string") throw error;
    return { ok: false, reason: error.reason, detail: error.message };
  }
}

/** A step's view on the target: its targets mapped, a rectangle moved; null when lost. */
function forwardView(view, ids, dx, dy) {
  if (isRecord(view.rect))
    return {
      rect: {
        x: round2(view.rect.x + dx),
        y: round2(view.rect.y + dy),
        w: view.rect.w,
        h: view.rect.h,
      },
      ...(typeof view.was === "string" ? { was: view.was } : {}),
    };
  for (const key of ["frame", "layout", "cell", "area"])
    if (typeof view[key] === "string")
      return typeof ids[view[key]] === "string"
        ? { [key]: ids[view[key]] }
        : null;
  if (Array.isArray(view.objects)) {
    const objects = view.objects.map((id) => ids[id]);
    return objects.length > 0 && objects.every((id) => typeof id === "string")
      ? { objects }
      : null;
  }
  return null;
}

const shiftRect = (rect, offset) => ({
  x: round2(rect.x + offset.dx),
  y: round2(rect.y + offset.dy),
  w: rect.w,
  h: rect.h,
});

/**
 * Where the part of the source a document's `::whiteboard` scope names is on the target, as a
 * scope (`readBoardScope`'s shape): the whole board is the imported frame, a frame or steps their
 * new IDs, an area its new name, a rectangle moved by the offset. A part the map does not know
 * (it was gone before the merge) falls back to the imported frame. `plan` is the merge record's
 * `{ frameId, map, offset }`.
 */
export function forwardBoardScope(scope, plan) {
  const whole = { type: "frame", id: plan.frameId };
  if (!isRecord(scope)) return whole;
  const ids = plan.map?.ids ?? {};
  if (scope.type === "frame")
    return typeof ids[scope.id] === "string"
      ? { type: "frame", id: ids[scope.id] }
      : whole;
  if (scope.type === "area") {
    const name = plan.map?.areas?.[scope.name];
    return typeof name === "string" ? { type: "area", name } : whole;
  }
  if (scope.type === "rect" && isRecord(scope.rect))
    return { type: "rect", rect: shiftRect(scope.rect, plan.offset) };
  if (scope.type === "steps" && Array.isArray(scope.ids)) {
    const mapped = scope.ids.map((id) => ids[id]);
    return mapped.length > 0 && mapped.every((id) => typeof id === "string")
      ? { type: "steps", ids: mapped }
      : whole;
  }
  return whole;
}

/**
 * Where the part of the source a link's scope names (`readScopeInput`'s shape) is on the target:
 * the whole board is the imported frame; a frame, object, layout or step its new ID; an area its
 * new name; a rectangle moved. A part the map does not know is the imported frame.
 */
export function forwardLinkScope(scope, plan) {
  const whole = { type: "frame", id: plan.frameId };
  if (!isRecord(scope) || scope.type === "board") return whole;
  const ids = plan.map?.ids ?? {};
  if (["frame", "object", "layout", "step"].includes(scope.type))
    return typeof ids[scope.id] === "string"
      ? { type: scope.type, id: ids[scope.id] }
      : whole;
  if (scope.type === "area") {
    const name = plan.map?.areas?.[scope.name];
    return typeof name === "string" ? { type: "area", name } : whole;
  }
  if (scope.type === "rect" && isRecord(scope.rect))
    return { type: "rect", rect: shiftRect(scope.rect, plan.offset) };
  return whole;
}

/**
 * Where a comment on the source stands on the target (`comment-anchors-whiteboard.mjs`'s shape):
 * an object or frame its new ID, its last box moved by the offset; an area of the board moved.
 * A target the map does not know (it was gone before the merge: an orphaned thread) keeps its
 * place as an area; without a place it goes to the imported frame. Any other anchor goes to the
 * imported frame.
 */
export function moveAnchor(anchor, plan) {
  const kind = "whiteboard",
    whole = { kind, frame: plan.frameId };
  if (!isRecord(anchor) || anchor.kind !== kind) return whole;
  if (isRecord(anchor.rect))
    return { kind, rect: shiftRect(anchor.rect, plan.offset) };
  const box = isRecord(anchor.box) ? shiftRect(anchor.box, plan.offset) : null;
  const target = typeof anchor.object === "string" ? "object" : "frame";
  const mapped = plan.map?.ids?.[anchor[target]];
  if (typeof mapped === "string")
    return { kind, [target]: mapped, ...(box ? { box } : {}) };
  return box && box.w > 0 && box.h > 0 ? { kind, rect: box } : whole;
}

/** The attribute text for `scope`, quoted; null when it cannot be written exactly. */
function scopeAttribute(scope) {
  const value = writeBoardScope(scope);
  if (value === null || /["&]/.test(value)) return null;
  return `scope="${value}"`;
}

/**
 * The Markdown document `text` with every `::whiteboard` that shows the source (`ws/<sourceId>`)
 * showing the same part of the target: its reference names the target, its scope the part's new
 * place (`forwardBoardScope`: a whole-board figure gains `scope="frame:<new frame>"`). Any other
 * directive naming the source names the target. Answers `{ text, count }` (`count` the
 * directives changed; the text unchanged when none), or null when a directive cannot be changed
 * exactly (the scope would not write back).
 */
export function rewriteDocument(text, sourceId, targetId, plan) {
  if (typeof text !== "string" || !UUID.test(sourceId) || !UUID.test(targetId))
    return null;
  const needle = sourceId.toLowerCase();
  if (!text.toLowerCase().includes(needle)) return { text, count: 0 };
  const { directives } = parseDocumentBody(text, documentBodyStart(text));
  const edits = [];
  for (const directive of directives) {
    if (directive.ref?.form !== "ws") continue;
    if (String(directive.ref.documentId).toLowerCase() !== needle) continue;
    const refRange = directive.attributeRanges?.ref?.value;
    if (!Array.isArray(refRange)) return null;
    const raw = text.slice(refRange[0], refRange[1]);
    const at = raw.toLowerCase().indexOf(needle);
    if (at < 0) return null;
    edits.push({
      start: refRange[0] + at,
      end: refRange[0] + at + needle.length,
      value: targetId,
    });
    if (directive.name !== "whiteboard") continue;
    const next = scopeAttribute(
      forwardBoardScope(directive.fragment?.scope ?? null, plan),
    );
    if (next === null) return null;
    const scopeRange = directive.attributeRanges?.scope;
    if (scopeRange) {
      const end =
        text[scopeRange.value[1]] === '"'
          ? scopeRange.value[1] + 1
          : scopeRange.value[1];
      edits.push({ start: scopeRange.key[0], end, value: next });
    } else {
      const refEnd = text[refRange[1]] === '"' ? refRange[1] + 1 : refRange[1];
      edits.push({ start: refEnd, end: refEnd, value: ` ${next}` });
    }
  }
  let out = text;
  for (const edit of [...edits].sort((a, b) => b.start - a.start))
    out = out.slice(0, edit.start) + edit.value + out.slice(edit.end);
  const count = new Set(
    edits.filter((e) => e.value === targetId).map((e) => e.start),
  ).size;
  return { text: out, count };
}

/**
 * The story `text` with every `ws/<sourceId>` naming `ws/<targetId>` instead, each where it is
 * written (a story's whiteboard scene names a whole board; item DG-543, Story deviation). Answers
 * `{ text, count }`.
 */
export function rewriteStory(text, sourceId, targetId) {
  if (typeof text !== "string" || !UUID.test(sourceId) || !UUID.test(targetId))
    return null;
  let count = 0;
  const pattern = new RegExp(`ws/${sourceId}(?![0-9a-f-])`, "gi");
  const out = text.replace(pattern, () => {
    count++;
    return `ws/${targetId}`;
  });
  return { text: out, count };
}

/**
 * The board `text` with every placement of the source placing the target (`rebindAssets`).
 * Answers `{ text, count }`, or null when a placement cannot be changed exactly.
 */
export function rewriteBoard(text, sourceId, targetId) {
  const lower = sourceId.toLowerCase();
  const rebound = rebindAssets(text, {
    [sourceId]: targetId,
    [lower]: targetId,
  });
  return rebound === null
    ? null
    : { text: rebound.text, count: rebound.ids.length };
}

/** The rewrite of one consumer of `kind`; null for a kind a merge cannot rewrite. */
export function rewriteConsumer(kind, text, sourceId, targetId, plan) {
  switch (MERGE_REWRITES[kind]) {
    case "document":
      return rewriteDocument(text, sourceId, targetId, plan);
    case "story":
      return rewriteStory(text, sourceId, targetId);
    case "board":
      return rewriteBoard(text, sourceId, targetId);
    default:
      return null;
  }
}

/**
 * The stage plan of a merge from what the service found: `consumers` the readable consumers
 * (`{ documentId, kind, title, editable, approvalPending, unsupported? }`; `unsupported` one that
 * names the source's own chart, which a merge cannot rewrite), `unreadable` how many the person
 * cannot open, `sourceApprovalPending` whether the source has an undecided approval request.
 * Answers `{ stages, updates, blockers, retireable }`: `stages` the four stages in order, each
 * `{ stage, state }` with state `waiting`; `updates` the consumers the merge rewrites; `blockers`
 * each `{ type, documentId?, title?, count? }` typed by `MERGE_BLOCKERS`; `retireable` whether
 * the source can retire once the updates are done.
 */
export function mergeStages({
  consumers = [],
  unreadable = 0,
  sourceApprovalPending = false,
} = {}) {
  const updates = [];
  const blockers = [];
  for (const consumer of consumers) {
    const named = {
      documentId: consumer.documentId,
      kind: consumer.kind,
      title: consumer.title,
    };
    if (consumer.unsupported || !Object.hasOwn(MERGE_REWRITES, consumer.kind))
      blockers.push({ type: "unsupported", ...named });
    else if (consumer.approvalPending)
      blockers.push({ type: "approval-pending", ...named });
    else if (!consumer.editable)
      blockers.push({ type: "cannot-edit", ...named });
    else updates.push(named);
  }
  if (unreadable > 0) blockers.push({ type: "unreadable", count: unreadable });
  if (sourceApprovalPending) blockers.push({ type: "source-approval-pending" });
  return {
    stages: MERGE_STAGES.map((stage) => ({ stage, state: "waiting" })),
    updates,
    blockers,
    retireable: blockers.length === 0,
  };
}
