/**
 * DG-532 study (candidate A): the in-memory board model. Development builds only, behind the
 * `?wb-study` flag (`flag.ts`); nothing here is a dialect, a kind or a contract.
 *
 * The types mirror the draft source shape of RS-40 (`whiteboard: 1`, `objects` in z-order,
 * `areas`, `steps`) one to one, so swapping the sample loader for DG-533's parser is mechanical.
 * They honour DG-533's model invariants 1-5 and 8:
 *
 * 1. Geometry is in board units, finite, at most two decimals (`round2`); negatives are ordinary.
 * 2. IDs are unique and never reused after deletion (`allocateId` takes the retired set).
 * 3. The object list is the z-order; the step list is the walkthrough order.
 * 4. A connector end binds to an object ID and an anchor, or is a free point.
 * 5. Frame membership is an explicit list; moving a frame moves its members.
 * 8. Selection, viewport and undo history live in the editor, never in a `Whiteboard`.
 *
 * Pure functions only: no React, no DOM. Every edit returns a new board; unchanged objects keep
 * their identity, so the canvas can reuse what it drew for them.
 */

export interface WbBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WbPoint {
  x: number;
  y: number;
}

export type WbLineStyle = "clean" | "sketch";
export type WbPattern = "solid" | "dashed" | "dotted";
/** Where a connector end sits on a bound object. */
export type WbAnchor = "top" | "right" | "bottom" | "left" | "center";

export const WB_ANCHORS: readonly WbAnchor[] = [
  "top",
  "right",
  "bottom",
  "left",
  "center",
];

/** DG-533's closed set of colour roles; never a literal colour (invariant 7). */
export type WbColorRole =
  | "neutral"
  | "ink-1"
  | "ink-2"
  | "ink-3"
  | "accent-1"
  | "accent-2"
  | "accent-3"
  | "accent-4"
  | "accent-5"
  | "accent-6"
  | "note-1"
  | "note-2"
  | "note-3"
  | "note-4"
  | "note-5"
  | "note-6"
  | "positive"
  | "caution"
  | "negative";

export interface WbSticky {
  id: string;
  type: "sticky";
  box: WbBox;
  /** Optional on a sticky (DG-533). */
  text?: string;
  color?: WbColorRole;
}

export interface WbText {
  id: string;
  type: "text";
  box: WbBox;
  /** Required on a text object (DG-533). */
  text: string;
  color?: WbColorRole;
}

export interface WbShape {
  id: string;
  type: "shape";
  shape: "rect" | "ellipse" | "diamond";
  box: WbBox;
  label?: string;
  line?: WbLineStyle;
  pattern?: WbPattern;
  color?: WbColorRole;
}

/** Which ends carry an arrowhead; DG-533's default is `end`. */
export type WbArrow = "none" | "start" | "end" | "both";

/** A bound end always names an anchor (DG-533). */
export type WbConnectorEnd =
  { object: string; anchor: WbAnchor } | { point: WbPoint };

export interface WbConnector {
  id: string;
  type: "connector";
  from: WbConnectorEnd;
  to: WbConnectorEnd;
  arrow?: WbArrow;
  label?: string;
  line?: WbLineStyle;
  pattern?: WbPattern;
}

/** x, y relative to the stroke's `at`, then the pen pressure when one was reported (DG-533). */
export type WbInkPoint = [number, number] | [number, number, number];

export interface WbInk {
  id: string;
  type: "ink";
  /** The stroke's origin in board units; `points` are relative to it (DG-533). */
  at: WbPoint;
  /** Default `pen`. */
  brush?: "pen" | "marker" | "highlighter";
  /** Default 2. */
  width?: number;
  color?: WbColorRole;
  points: WbInkPoint[];
}

export interface WbImage {
  id: string;
  type: "image";
  /** A media ID; in the study an in-memory one (`media.ts`). */
  media: string;
  box: WbBox;
  alt?: string;
}

export interface WbPlacement {
  id: string;
  type: "placement";
  asset: string;
  part?: string;
  resolution: "live" | "approved";
  box: WbBox;
}

export interface WbFrame {
  id: string;
  type: "frame";
  title?: string;
  box: WbBox;
  members: string[];
}

export interface WbGroup {
  id: string;
  type: "group";
  members: string[];
}

export interface WbLayoutCell {
  id: string;
  /** Relative to the layout's box and inside it (DG-533). */
  box: WbBox;
  members: string[];
}

export interface WbLayout {
  id: string;
  type: "layout";
  /** Optional (DG-533). */
  title?: string;
  layout: "grid" | "bento" | "card" | "card-grid";
  box: WbBox;
  cells: WbLayoutCell[];
}

export type WbObject =
  | WbSticky
  | WbText
  | WbShape
  | WbConnector
  | WbInk
  | WbImage
  | WbPlacement
  | WbFrame
  | WbGroup
  | WbLayout;

export type WbBoxedObject = Extract<WbObject, { box: WbBox }>;

export interface WbArea {
  id: string;
  name: string;
  rect: WbBox;
}

export type WbStepView =
  | { frame: string }
  | { objects: string[] }
  | { rect: WbBox }
  | { area: string }
  | { layout: string };

export interface WbStep {
  id: string;
  title?: string;
  caption?: string;
  view: WbStepView;
}

export interface Whiteboard {
  whiteboard: 1;
  /** Required (DG-533). */
  title: string;
  style?: { line?: WbLineStyle; pattern?: WbPattern };
  overview?: WbBox;
  /** List order is z-order (invariant 3). */
  objects: WbObject[];
  areas?: WbArea[];
  steps?: WbStep[];
}

/** Board units carry at most two decimals (invariant 1). */
export function round2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function roundBox(box: WbBox): WbBox {
  return {
    x: round2(box.x),
    y: round2(box.y),
    w: round2(box.w),
    h: round2(box.h),
  };
}

/** The smallest box an object may be resized to, board units. */
export const MIN_SIZE = 8;

export function isBoxed(object: WbObject): object is WbBoxedObject {
  return "box" in object;
}

export function objectById(
  board: Whiteboard,
  id: string,
): WbObject | undefined {
  return board.objects.find((object) => object.id === id);
}

export function boxOf(board: Whiteboard, id: string): WbBox | null {
  const object = objectById(board, id);
  return object && isBoxed(object) ? object.box : null;
}

/** A point on a box for an anchor, board units. */
export function anchorPoint(box: WbBox, anchor: WbAnchor): WbPoint {
  switch (anchor) {
    case "top":
      return { x: box.x + box.w / 2, y: box.y };
    case "right":
      return { x: box.x + box.w, y: box.y + box.h / 2 };
    case "bottom":
      return { x: box.x + box.w / 2, y: box.y + box.h };
    case "left":
      return { x: box.x, y: box.y + box.h / 2 };
    default:
      return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  }
}

/** The sides two boxes face each other with: the anchors a new connector between them uses. */
export function facingAnchors(
  from: WbBox,
  to: WbBox,
): { from: WbAnchor; to: WbAnchor } {
  const dx = to.x + to.w / 2 - (from.x + from.w / 2);
  const dy = to.y + to.h / 2 - (from.y + from.h / 2);
  if (Math.abs(dx) >= Math.abs(dy))
    return dx >= 0
      ? { from: "right", to: "left" }
      : { from: "left", to: "right" };
  return dy >= 0
    ? { from: "bottom", to: "top" }
    : { from: "top", to: "bottom" };
}

/** The frame each object is drawn inside: the first frame listing it (invariant 5). */
export function frameOfMember(board: Whiteboard): Map<string, string> {
  const owner = new Map<string, string>();
  for (const object of board.objects)
    if (object.type === "frame")
      for (const member of object.members)
        if (!owner.has(member)) owner.set(member, object.id);
  return owner;
}

/** The IDs plus every member of a frame among them, transitively (nested frames). */
export function withMembers(
  board: Whiteboard,
  ids: Iterable<string>,
): Set<string> {
  const out = new Set<string>();
  const queue = [...ids];
  while (queue.length) {
    const id = queue.shift()!;
    if (out.has(id)) continue;
    out.add(id);
    const object = objectById(board, id);
    if (object?.type === "frame") queue.push(...object.members);
  }
  return out;
}

function mapObjects(
  board: Whiteboard,
  change: (object: WbObject) => WbObject,
): Whiteboard {
  let changed = false;
  const objects = board.objects.map((object) => {
    const next = change(object);
    if (next !== object) changed = true;
    return next;
  });
  return changed ? { ...board, objects } : board;
}

function movePoint(
  end: WbConnectorEnd,
  dx: number,
  dy: number,
): WbConnectorEnd {
  return "point" in end
    ? { point: { x: round2(end.point.x + dx), y: round2(end.point.y + dy) } }
    : end;
}

/**
 * Moves the objects and every member of a frame among them by (dx, dy), each once. A moved
 * connector's free points move with it; its bound ends follow their objects.
 */
export function translateObjects(
  board: Whiteboard,
  ids: Iterable<string>,
  dx: number,
  dy: number,
): Whiteboard {
  if (dx === 0 && dy === 0) return board;
  const moving = withMembers(board, ids);
  return mapObjects(board, (object) => {
    if (!moving.has(object.id)) return object;
    if (object.type === "connector")
      return {
        ...object,
        from: movePoint(object.from, dx, dy),
        to: movePoint(object.to, dx, dy),
      };
    // Ink points are relative to `at`: moving a stroke moves its origin only.
    if (object.type === "ink")
      return {
        ...object,
        at: { x: round2(object.at.x + dx), y: round2(object.at.y + dy) },
      };
    if (!isBoxed(object)) return object;
    return {
      ...object,
      box: roundBox({
        ...object.box,
        x: object.box.x + dx,
        y: object.box.y + dy,
      }),
    };
  });
}

/**
 * Sets an object's box exactly (typed geometry, resize). A frame's members stay where they are
 * on a resize; when only the frame's position changes they move with it (invariant 5).
 */
export function setObjectBox(
  board: Whiteboard,
  id: string,
  box: WbBox,
): Whiteboard {
  const object = objectById(board, id);
  if (!object || !isBoxed(object)) return board;
  const next = roundBox({
    x: box.x,
    y: box.y,
    w: Math.max(MIN_SIZE, box.w),
    h: Math.max(MIN_SIZE, box.h),
  });
  const old = object.box;
  if (
    next.x === old.x &&
    next.y === old.y &&
    next.w === old.w &&
    next.h === old.h
  )
    return board;
  if (object.type === "frame" && next.w === old.w && next.h === old.h) {
    return translateObjects(board, [id], next.x - old.x, next.y - old.y);
  }
  return mapObjects(board, (candidate) =>
    candidate.id === id ? ({ ...candidate, box: next } as WbObject) : candidate,
  );
}

/** Appends an object: new objects go on top of the z-order (invariant 3). */
export function addObject(board: Whiteboard, object: WbObject): Whiteboard {
  return { ...board, objects: [...board.objects, object] };
}

/**
 * Removes objects. Their IDs leave every frame, group, layout cell and step; a connector end
 * bound to a removed object becomes a free point where the anchor was, so no connector points at
 * an ID that no longer exists (invariant 4).
 */
export function removeObjects(
  board: Whiteboard,
  ids: Iterable<string>,
): Whiteboard {
  const gone = new Set(ids);
  if (gone.size === 0) return board;
  const freeEnd = (end: WbConnectorEnd): WbConnectorEnd => {
    if (!("object" in end) || !gone.has(end.object)) return end;
    const box = boxOf(board, end.object);
    if (!box) return end;
    const point = anchorPoint(box, end.anchor);
    return { point: { x: round2(point.x), y: round2(point.y) } };
  };
  const keep = (list: string[]) => list.filter((id) => !gone.has(id));
  const objects = board.objects
    .filter((object) => !gone.has(object.id))
    .map((object): WbObject => {
      switch (object.type) {
        case "connector": {
          const from = freeEnd(object.from);
          const to = freeEnd(object.to);
          return from === object.from && to === object.to
            ? object
            : { ...object, from, to };
        }
        case "frame":
        case "group":
          return object.members.some((id) => gone.has(id))
            ? { ...object, members: keep(object.members) }
            : object;
        case "layout":
          return {
            ...object,
            cells: object.cells.map((cell) => ({
              ...cell,
              members: keep(cell.members),
            })),
          };
        default:
          return object;
      }
    });
  // A step framed on a removed frame or layout keeps showing the same place, as a rectangle
  // (a study choice for DG-534), so no step points at an ID that no longer exists.
  const steps = board.steps?.map((step): WbStep => {
    const view = step.view;
    if ("objects" in view)
      return { ...step, view: { objects: keep(view.objects) } };
    const target =
      "frame" in view ? view.frame : "layout" in view ? view.layout : null;
    const box = target && gone.has(target) ? boxOf(board, target) : undefined;
    return box ? { ...step, view: { rect: box } } : step;
  });
  return { ...board, objects, ...(steps ? { steps } : {}) };
}

/** Moves objects one place forward or backward in the z-order, or to the front or back. */
export function reorderObjects(
  board: Whiteboard,
  ids: Iterable<string>,
  to: "forward" | "backward" | "front" | "back",
): Whiteboard {
  const chosen = new Set(ids);
  const list = [...board.objects];
  if (to === "front" || to === "back") {
    const picked = list.filter((object) => chosen.has(object.id));
    const rest = list.filter((object) => !chosen.has(object.id));
    return {
      ...board,
      objects: to === "front" ? [...rest, ...picked] : [...picked, ...rest],
    };
  }
  if (to === "forward") {
    for (let i = list.length - 2; i >= 0; i--)
      if (chosen.has(list[i]!.id) && !chosen.has(list[i + 1]!.id))
        [list[i], list[i + 1]] = [list[i + 1]!, list[i]!];
  } else {
    for (let i = 1; i < list.length; i++)
      if (chosen.has(list[i]!.id) && !chosen.has(list[i - 1]!.id))
        [list[i], list[i - 1]] = [list[i - 1]!, list[i]!];
  }
  return { ...board, objects: list };
}

/**
 * A new ID for a prefix: never one in the board and never one retired in this editing session
 * (invariant 2). The editor adds every removed ID to `retired`.
 */
export function allocateId(
  board: Whiteboard,
  retired: ReadonlySet<string>,
  prefix: string,
): string {
  const taken = new Set(board.objects.map((object) => object.id));
  for (const step of board.steps ?? []) taken.add(step.id);
  for (let n = 1; ; n++) {
    const id = `${prefix}${n}`;
    if (!taken.has(id) && !retired.has(id)) return id;
  }
}

/** The bounding box of boxes, or null for none. */
export function unionBox(boxes: readonly WbBox[]): WbBox | null {
  if (boxes.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const box of boxes) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.w);
    bottom = Math.max(bottom, box.y + box.h);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** How a number is shown in a geometry field: the stored value, no padding, no units. */
export function formatUnits(value: number): string {
  return String(round2(value));
}

/** A typed geometry value, or null when it is not a finite number ("Enter a number."). */
export function parseUnits(text: string): number | null {
  const trimmed = text.trim().replace(/−/g, "-");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? round2(value) : null;
}

/** Local undo history: board snapshots, never part of the source (invariant 8). */
export interface BoardHistory {
  past: Whiteboard[];
  future: Whiteboard[];
}

export const HISTORY_LIMIT = 200;

export function recordEdit(
  history: BoardHistory,
  before: Whiteboard,
): BoardHistory {
  return {
    past: [...history.past, before].slice(-HISTORY_LIMIT),
    future: [],
  };
}

export function undoEdit(
  history: BoardHistory,
  current: Whiteboard,
): { history: BoardHistory; board: Whiteboard } | null {
  const board = history.past.at(-1);
  if (!board) return null;
  return {
    board,
    history: {
      past: history.past.slice(0, -1),
      future: [current, ...history.future],
    },
  };
}

export function redoEdit(
  history: BoardHistory,
  current: Whiteboard,
): { history: BoardHistory; board: Whiteboard } | null {
  const board = history.future[0];
  if (!board) return null;
  return {
    board,
    history: {
      past: [...history.past, current],
      future: history.future.slice(1),
    },
  };
}
