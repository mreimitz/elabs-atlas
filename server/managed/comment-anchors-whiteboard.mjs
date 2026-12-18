import { StoreError } from "./store-errors.mjs";
import { registerRevisionHook } from "./revision-hooks.mjs";
import {
  exactKeys,
  readSource,
  registerAnchorStrategy,
} from "./comment-anchors.mjs";
import { unitBounds } from "../../src/spec/whiteboard-geometry.mjs";
import { ID_PATTERN } from "../../src/spec/whiteboard-source.mjs";

/**
 * DG-541: the anchor of a comment on a whiteboard, registered with DG-203's
 * anchor registry (comment-anchors.mjs). Exactly one target:
 *
 *   { kind: "whiteboard", object: <id>, box? }  any object of the board (a
 *     connector, a group and a layout too)
 *   { kind: "whiteboard", frame: <id>, box? }   a frame
 *   { kind: "whiteboard", rect: { x, y, w, h } } an area, in board units
 *
 * The thread follows its object or frame by ID. `box` is where the target was
 * last, in board units: the server writes it from the revision (`place`) and
 * ignores a caller's, so a removed target still has a place to show. An
 * object without a drawable extent has none.
 *
 * Re-anchoring: after every revision of a board, each open or orphaned thread
 * on it is read against the new board. A target that moved gives the thread
 * its new box; one that is gone orphans the thread with its last box kept;
 * one that is back restores it. An area is always on the board. The reader
 * copy (`published_anchor`) keeps the publication's box: a draft's place
 * never reaches a reader.
 *
 * The anchor is user data: stored and returned, never an instruction.
 */
export const WHITEBOARD_ANCHOR_KIND = "whiteboard";
/** The furthest place a board area can be, in board units (either direction). */
export const WHITEBOARD_ANCHOR_REACH = 1_000_000_000;

const RECT_KEYS = ["x", "y", "w", "h"];
const TARGETS = ["object", "frame", "rect"];
// Board units have at most two decimals.
const cents = (value) => Math.round(value * 100) / 100 || 0;

function boardRect(value, { empty = false } = {}) {
  exactKeys(value, RECT_KEYS);
  if (
    !RECT_KEYS.every(
      (key) =>
        typeof value[key] === "number" &&
        Math.abs(value[key]) <= WHITEBOARD_ANCHOR_REACH,
    )
  )
    throw new StoreError("invalid-input");
  const rect = Object.fromEntries(
    RECT_KEYS.map((key) => [key, cents(value[key])]),
  );
  if (empty ? rect.w < 0 || rect.h < 0 : rect.w <= 0 || rect.h <= 0)
    throw new StoreError("invalid-input");
  return rect;
}

/** The ID an object or frame anchor names; undefined for an area. */
const targetId = (anchor) => anchor.object ?? anchor.frame;

const strategy = {
  kind: WHITEBOARD_ANCHOR_KIND,
  validate(anchor) {
    const target = TARGETS.filter((key) => Object.hasOwn(anchor, key));
    if (target.length !== 1) throw new StoreError("invalid-input");
    const [key] = target;
    if (key === "rect") {
      exactKeys(anchor, ["kind", "rect"]);
      return { kind: WHITEBOARD_ANCHOR_KIND, rect: boardRect(anchor.rect) };
    }
    exactKeys(anchor, ["kind", key], ["box"]);
    if (typeof anchor[key] !== "string" || !ID_PATTERN.test(anchor[key]))
      throw new StoreError("invalid-input");
    if (anchor.box !== undefined) boardRect(anchor.box, { empty: true });
    // A caller's box is never kept: `place` writes the revision's.
    return { kind: WHITEBOARD_ANCHOR_KIND, [key]: anchor[key] };
  },
  exists(source, anchor) {
    if (source.kind !== "whiteboard" || !source.board) return false;
    if (anchor.rect) return true;
    const object = source.board.objects.find((o) => o.id === targetId(anchor));
    return (
      object !== undefined &&
      (anchor.frame === undefined || object.type === "frame")
    );
  },
  place(source, anchor) {
    if (anchor.rect) return anchor;
    const box = unitBounds(source.board, targetId(anchor));
    const { box: _last, ...target } = anchor;
    return box
      ? {
          ...target,
          box: Object.fromEntries(
            RECT_KEYS.map((key) => [key, cents(box[key])]),
          ),
        }
      : target;
  },
};
registerAnchorStrategy(strategy);

const sameBox = (a, b) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    RECT_KEYS.every((key) => a[key] === b[key]));

/**
 * What a revision does to one thread (`{ anchor, status, orphaned }`) whose
 * board now reads as `source` (`readSource("whiteboard", …)`): `{ anchor,
 * orphaned }`, the thread's new state, or null when nothing changes.
 */
export function reanchorWhiteboardThread(source, thread) {
  const { anchor, status, orphaned } = thread;
  if (anchor?.kind !== WHITEBOARD_ANCHOR_KIND || anchor.rect) return null;
  if (!orphaned && status !== "open") return null;
  if (!strategy.exists(source, anchor))
    return orphaned ? null : { anchor, orphaned: true };
  const placed = strategy.place(source, anchor);
  return orphaned || !sameBox(placed.box, anchor.box)
    ? { anchor: placed, orphaned: false }
    : null;
}

async function reanchorWhiteboard(tx, event) {
  if (event.kind !== "whiteboard") return;
  const threads = await tx.comments.documentAnchorThreads(event.documentId, [
    WHITEBOARD_ANCHOR_KIND,
  ]);
  if (threads.length === 0) return;
  const source = await readSource(event.kind, event.sourceBytes);
  if (!source.board) return;
  const changes = [];
  for (const thread of threads) {
    const next = reanchorWhiteboardThread(source, thread);
    if (next) changes.push({ threadId: thread.id, ...next });
  }
  await tx.comments.reanchorDocumentThreads({
    revisionId: event.revisionId,
    changes,
  });
}
export const WHITEBOARD_ANCHOR_HOOK = "comments.whiteboard-anchors";
registerRevisionHook({
  name: WHITEBOARD_ANCHOR_HOOK,
  afterRevision: reanchorWhiteboard,
});
