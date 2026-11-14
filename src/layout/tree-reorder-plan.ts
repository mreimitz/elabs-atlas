/**
 * DG-96 T4 — where a dragged or nudged tree card lands among its siblings, read off the laid-out
 * cards (`geometry`, `src/spec/flow-spec/tree-layout.ts`). React-free and pure;
 * `use-tree-reorder.ts` calls it while dragging and on the keyboard, and the Node tests call it on
 * real layouts.
 *
 * Siblings are the cards with the same parent (the roots for a root), in `sibling` order: along x
 * in a top-to-bottom tidy tree, along y left to right, and clockwise from 12 o'clock around the
 * drawing's centre in a radial tree (the order the family lays them out in; for the children of a
 * single root that centre is the parent). A drag moves the card only along that axis, between just
 * before the first sibling and just after the last (`treeDragClamp`), never towards another
 * parent; the drop index is the number of other siblings whose place comes before the card's
 * centre (`treeDropIndex`). The insertion bar (`treeGuide`) stands in the gap the card would take.
 */

export type TreePlanPoint = { x: number; y: number };
export type TreePlanRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** A node of the canvas, as far as the plan reads it. */
export interface TreePlanNode {
  id: string;
  type?: string;
  data: unknown;
}

/** How siblings run: along x (TB), along y (LR) or by angle (radial). */
export type TreeAxis = "x" | "y" | "angle";

export interface TreeSlot {
  id: string;
  title: string;
  /** The laid-out card (what the text puts there, not where a drag holds it). */
  rect: TreePlanRect;
  /**
   * Its place along the axis: the card centre's x or y, or (radial) its clockwise angle in degrees
   * from 12 o'clock around the centre, unwrapped around the siblings' middle.
   */
  at: number;
}

export interface TreeSiblings {
  /** The parent's id, `null` for the roots. */
  parent: string | null;
  axis: TreeAxis;
  /** In sibling order (the text's order). */
  slots: TreeSlot[];
  /** Radial: the centre every ring is around, and the siblings' ring radius. */
  center?: TreePlanPoint;
  radius?: number;
  /** Radial: the siblings run all the way round (the roots, or a single root's children). */
  fullCircle?: boolean;
  /** Radial, within a wedge: the angle the siblings' angles are read around (± 180). */
  around?: number;
}

/** The insertion bar: a `GUIDE` px bar, turned `rotate` degrees about its centre (radial). */
export interface TreeGuide extends TreePlanRect {
  rotate: number;
}

/** The bar's thickness, and how far past the first or last sibling it stands (marketecture's). */
const GUIDE = 4;
const EDGE = 6;
/** How far past the first or last sibling a dragged card may go (drawing px along the axis). */
const OVERSHOOT = 24;

const TREE_NODE = "tree/node";

interface CardData {
  title?: string;
  parent?: string;
  sibling?: number;
  geometry?: {
    rect: TreePlanRect;
    polar?: { angle: number; radius: number };
  };
}

const dataOf = (node: TreePlanNode) => node.data as CardData;
const centreOf = (r: TreePlanRect): TreePlanPoint => ({
  x: r.x + r.width / 2,
  y: r.y + r.height / 2,
});
const toRadians = (deg: number) => (deg * Math.PI) / 180;
/** Degrees in [0, 360). */
const turn = (deg: number) => ((deg % 360) + 360) % 360;
/** Clockwise degrees from 12 o'clock of a direction given clockwise from +x. */
const fromNoon = (deg: number) => turn(deg + 90);
/** `deg` as the angle nearest `around` (± 180). */
const unwrap = (deg: number, around: number) =>
  around + ((((deg - around) % 360) + 540) % 360) - 180;

/** The axis a tree's siblings run along. */
export function treeAxisOf(radial: boolean, direction: string): TreeAxis {
  return radial ? "angle" : direction === "LR" ? "y" : "x";
}

/**
 * The siblings of card `id` (itself included), or `null` when `id` is not a laid-out tree card.
 * `direction` is the tidy depth axis (`TB` | `LR`); a card with a polar place is radial.
 */
export function treeSlots(
  nodes: readonly TreePlanNode[],
  id: string,
  direction: string,
): TreeSiblings | null {
  const me = nodes.find((node) => node.id === id && node.type === TREE_NODE);
  const own = me ? dataOf(me) : undefined;
  if (!me || !own?.geometry) return null;
  const parent = own.parent ?? null;
  const cards = nodes
    .filter(
      (node) =>
        node.type === TREE_NODE &&
        (dataOf(node).parent ?? null) === parent &&
        dataOf(node).geometry !== undefined,
    )
    .sort((a, b) => (dataOf(a).sibling ?? 0) - (dataOf(b).sibling ?? 0));
  const radial = own.geometry.polar !== undefined;
  const axis = treeAxisOf(radial, direction);
  const slot = (node: TreePlanNode, at: number): TreeSlot => ({
    id: node.id,
    title: dataOf(node).title ?? node.id,
    rect: dataOf(node).geometry!.rect,
    at,
  });
  if (!radial) {
    const slots = cards.map((node) => {
      const c = centreOf(dataOf(node).geometry!.rect);
      return slot(node, axis === "x" ? c.x : c.y);
    });
    return { parent, axis, slots };
  }
  // The centre every ring is around: a card centre less its polar offset.
  const polar = own.geometry.polar!;
  const c = centreOf(own.geometry.rect);
  const a = toRadians(polar.angle);
  const center = {
    x: c.x - polar.radius * Math.cos(a),
    y: c.y - polar.radius * Math.sin(a),
  };
  // The roots of a forest, or a single root's children, run all the way round from 12 o'clock;
  // deeper siblings share their parent's wedge, which never crosses 12 o'clock (`radialAngles`).
  const parentDepthZeroSingle =
    parent !== null &&
    nodes.some(
      (node) =>
        node.id === parent &&
        dataOf(node).parent === undefined &&
        (dataOf(node).geometry?.polar?.radius ?? 0) === 0,
    );
  const fullCircle = parent === null || parentDepthZeroSingle;
  const centres = cards.map((node) => centreOf(dataOf(node).geometry!.rect));
  const noon = (p: TreePlanPoint) =>
    fromNoon((Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI);
  // A wedge's angles are read around its middle, so a drop just outside it never wraps round.
  const around = fullCircle
    ? undefined
    : (noon(centres[0]!) + noon(centres.at(-1)!)) / 2;
  const siblings: TreeSiblings = {
    parent,
    axis,
    slots: [],
    center,
    radius: polar.radius,
    fullCircle,
    ...(around !== undefined ? { around } : {}),
  };
  // Each sibling's angle measured from its drawn card centre exactly as a drop point is measured
  // (`placeOf`), so a card dropped on a sibling's centre ties with it rather than passing it.
  siblings.slots = cards.map((node, i) =>
    slot(node, placeOf(siblings, centres[i]!)),
  );
  return siblings;
}

/** The place of `point` along the siblings' axis (`TreeSlot.at`'s measure). */
function placeOf(siblings: TreeSiblings, point: TreePlanPoint): number {
  if (siblings.axis === "x") return point.x;
  if (siblings.axis === "y") return point.y;
  const { center } = siblings;
  const deg = fromNoon(
    (Math.atan2(point.y - center!.y, point.x - center!.x) * 180) / Math.PI,
  );
  return siblings.around === undefined ? deg : unwrap(deg, siblings.around);
}

/**
 * The index card `id` takes among its siblings when its centre is at `point`: how many of the
 * others come before it along the axis. `null`: `id` is not one of them.
 */
export function treeDropIndex(
  siblings: TreeSiblings,
  id: string,
  point: TreePlanPoint,
): number | null {
  if (!siblings.slots.some((slot) => slot.id === id)) return null;
  const at = placeOf(siblings, point);
  return siblings.slots.filter((slot) => slot.id !== id && slot.at < at).length;
}

/** The siblings' order with `id` moved to `index`. */
export function treeOrder(
  siblings: TreeSiblings,
  id: string,
  index: number,
): string[] {
  const order = siblings.slots
    .map((slot) => slot.id)
    .filter((key) => key !== id);
  order.splice(index, 0, id);
  return order;
}

/**
 * Where a dragged card's top-left may go when React Flow proposes `position`: along the axis only
 * (TB keeps its y, LR its x, radial stays on its ring), from just before the first sibling to just
 * after the last.
 */
export function treeDragClamp(
  siblings: TreeSiblings,
  id: string,
  position: TreePlanPoint,
): TreePlanPoint {
  const me = siblings.slots.find((slot) => slot.id === id);
  if (!me) return position;
  const { rect } = me;
  const half = { x: rect.width / 2, y: rect.height / 2 };
  const first = siblings.slots[0]!;
  const last = siblings.slots.at(-1)!;
  const clamp = (v: number, lo: number, hi: number) =>
    Math.min(Math.max(v, lo), hi);
  if (siblings.axis === "x")
    return {
      x:
        clamp(
          position.x + half.x,
          first.rect.x - OVERSHOOT,
          last.rect.x + last.rect.width + OVERSHOOT,
        ) - half.x,
      y: rect.y,
    };
  if (siblings.axis === "y")
    return {
      x: rect.x,
      y:
        clamp(
          position.y + half.y,
          first.rect.y - OVERSHOOT,
          last.rect.y + last.rect.height + OVERSHOOT,
        ) - half.y,
    };
  // Radial: on the card's own ring, at the pointer's angle (within the siblings' wedge).
  const { center, radius = 0 } = siblings;
  let at = placeOf(siblings, {
    x: position.x + half.x,
    y: position.y + half.y,
  });
  if (!siblings.fullCircle && radius > 0) {
    const pad = (OVERSHOOT * 180) / (Math.PI * radius);
    at = clamp(at, first.at - pad, last.at + pad);
  }
  const a = toRadians(at - 90);
  return {
    x: center!.x + radius * Math.cos(a) - half.x,
    y: center!.y + radius * Math.sin(a) - half.y,
  };
}

/** The insertion bar for `id` taking `index`, in drawing coordinates. */
export function treeGuide(
  siblings: TreeSiblings,
  id: string,
  index: number,
): TreeGuide | null {
  const me = siblings.slots.find((slot) => slot.id === id);
  if (!me) return null;
  const others = siblings.slots.filter((slot) => slot.id !== id);
  if (others.length === 0) return null;
  const before = others[index - 1];
  const after = others[index];
  if (siblings.axis === "angle") {
    const { center, radius = 0 } = siblings;
    // Half a card's angular size past an end, as a bar stands EDGE px past a tidy card.
    const pad =
      radius > 0 ? ((me.rect.width / 2 + EDGE) * 180) / (Math.PI * radius) : 0;
    const at =
      before && after
        ? (before.at + after.at) / 2
        : after
          ? after.at - pad
          : before!.at + pad;
    const a = toRadians(at - 90);
    const length = Math.min(Math.max(me.rect.height, 32), 56);
    const c = {
      x: center!.x + radius * Math.cos(a),
      y: center!.y + radius * Math.sin(a),
    };
    // A bar along the radius: its long side turned to the ring's normal at that angle.
    return {
      x: c.x - length / 2,
      y: c.y - GUIDE / 2,
      width: length,
      height: GUIDE,
      rotate: at - 90,
    };
  }
  const along = siblings.axis === "x";
  const start = (r: TreePlanRect) => (along ? r.x : r.y);
  const size = (r: TreePlanRect) => (along ? r.width : r.height);
  const line =
    before && after
      ? (start(before.rect) + size(before.rect) + start(after.rect)) / 2
      : after
        ? start(after.rect) - EDGE
        : start(before!.rect) + size(before!.rect) + EDGE;
  // Across the axis it spans every sibling card (their band).
  const lo = Math.min(
    ...siblings.slots.map((s) => (along ? s.rect.y : s.rect.x)),
  );
  const hi = Math.max(
    ...siblings.slots.map((s) =>
      along ? s.rect.y + s.rect.height : s.rect.x + s.rect.width,
    ),
  );
  return along
    ? { x: line - GUIDE / 2, y: lo, width: GUIDE, height: hi - lo, rotate: 0 }
    : { x: lo, y: line - GUIDE / 2, width: hi - lo, height: GUIDE, rotate: 0 };
}

/** The index one step before (`-1`) or after (`1`) card `id`, or `null` at that end. */
export function treeNudge(
  siblings: TreeSiblings,
  id: string,
  step: -1 | 1,
): number | null {
  const at = siblings.slots.findIndex((slot) => slot.id === id);
  if (at < 0) return null;
  const to = at + step;
  return to < 0 || to >= siblings.slots.length ? null : to;
}

/**
 * What a move says, in the words of the sequence and marketecture reorders: "Analytics moved to
 * position 2 of 5, after Data integration."
 */
export function treeMoveAnnouncement(
  siblings: TreeSiblings,
  order: readonly string[],
  id: string,
): string {
  const title = (key: string) =>
    siblings.slots.find((slot) => slot.id === key)?.title ?? key;
  const at = order.indexOf(id);
  const neighbour =
    at > 0
      ? `, after ${title(order[at - 1]!)}`
      : order.length > 1
        ? `, before ${title(order[1]!)}`
        : "";
  return `${title(id)} moved to position ${at + 1} of ${order.length}${neighbour}.`;
}
