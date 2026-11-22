/**
 * DG-93 D2c — the geometry half of reordering a marketecture under `layout: manual`: where a
 * dragged tile would land among its siblings, where a weight handle's boundary sits, and the
 * weights that put it there. Pure and React-free; the canvas hook (`use-marketecture-reorder.ts`)
 * reads the nodes into `MkPlanRegion`s and the text edit (`spec/dialect/marketecture-edit.ts`)
 * writes the result. Everything is in drawing coordinates (zoom 1). No position is ever the
 * result: only an order of ids, or a weight for two neighbours (owner decision 2026-10-04).
 */
import type { LayoutScene } from "./families";
import { layoutLaneGridScene } from "./families/lane-grid";
import {
  MK_ARROW_TYPE,
  MK_BADGE_TYPE,
  MK_CAPTION_TYPE,
  MK_REGION_TYPE,
  MK_ROOT_ID,
  MK_TILE_TYPE,
} from "../spec/flow-spec/marketecture";

export interface PlanRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MkPlanItem {
  id: string;
  /** The words an announcement uses. */
  title: string;
  /** The box siblings avoid: a tile's `outer`, else its `rect`. */
  rect: PlanRect;
  /** The authored weight; 0 or absent = intrinsic size. */
  weight: number;
  isRegion: boolean;
}

export interface MkPlanRegion {
  id: string;
  title: string;
  direction: "row" | "column";
  /** A grid wraps row by row: order is reading order, and its tracks take no weights. */
  grid: boolean;
  /** Whether a `weight` on a child changes the drawing (not a grid, hub of 3+, slot column). */
  weighted: boolean;
  /** Where children sit (a guide spans it on the cross axis). */
  content: PlanRect;
  /** The children in order. */
  items: MkPlanItem[];
  /** The space between item `i` and `i + 1` (flex regions). */
  gaps: PlanRect[];
}

/** The slice of a React Flow node the planner reads (structural, so no flow import here). */
export interface PlanNode {
  id: string;
  type?: string;
  parentId?: string;
  data: Record<string, unknown>;
}

const isRect = (value: unknown): value is PlanRect =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as PlanRect).x === "number" &&
  typeof (value as PlanRect).width === "number";

const geometryOf = (node: PlanNode) =>
  node.data.geometry as Record<string, unknown> | undefined;

function itemOf(node: PlanNode): (MkPlanItem & { index: number }) | null {
  const g = geometryOf(node);
  if (!g) return null;
  const lane = (node.data.laneGrid ?? {}) as Record<string, unknown>;
  // DG-417: a title cell is its region's title, not an entry: it neither moves nor is a drop target.
  if (lane.titleCell === true) return null;
  const rect = node.type === MK_TILE_TYPE ? g.outer : g.rect;
  if (!isRect(rect)) return null;
  const text = (v: unknown) => (typeof v === "string" && v ? v : null);
  const title =
    node.type === MK_TILE_TYPE
      ? text(lane.label)
      : node.type === MK_REGION_TYPE
        ? (text(lane.title) ?? text(lane.cellTitle) ?? text(lane.type))
        : node.type === MK_CAPTION_TYPE
          ? text(lane.text)
          : node.type === MK_BADGE_TYPE
            ? text(lane.label)
            : null;
  return {
    id: node.id,
    title: title ?? node.id,
    rect,
    weight: typeof lane.weight === "number" ? lane.weight : 0,
    isRegion: node.type === MK_REGION_TYPE,
    index: typeof g.index === "number" ? g.index : 0,
  };
}

/**
 * DG-417: a region's content less its title cell and the gap after it, along the main axis: the
 * room its entries share (`planWeights` reads it as such).
 */
function afterTitleCell(
  content: PlanRect,
  gaps: unknown,
  cellTitle: boolean,
  direction: "row" | "column",
): PlanRect {
  if (!cellTitle || !Array.isArray(gaps)) return content;
  const first = (gaps as { index: number; rect: PlanRect }[]).find(
    (gap) => gap.index === 0,
  );
  if (!first || !isRect(first.rect)) return content;
  if (direction === "row") {
    const x = first.rect.x + first.rect.width;
    return { ...content, x, width: content.x + content.width - x };
  }
  const y = first.rect.y + first.rect.height;
  return { ...content, y, height: content.y + content.height - y };
}

/** Every region of the scene (the root included, id `MK_ROOT_ID`) with its ordered children. */
export function planRegions(
  nodes: readonly PlanNode[],
): Map<string, MkPlanRegion> {
  const kids = new Map<string, (MkPlanItem & { index: number })[]>();
  for (const node of nodes) {
    if (node.type === MK_ARROW_TYPE || !node.parentId) continue;
    const item = itemOf(node);
    if (!item) continue;
    kids.set(node.parentId, [...(kids.get(node.parentId) ?? []), item]);
  }
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const out = new Map<string, MkPlanRegion>();
  for (const node of nodes) {
    if (node.type !== MK_REGION_TYPE) continue;
    const g = geometryOf(node);
    if (!g || !isRect(g.rect) || !isRect(g.content)) continue;
    const lane = (node.data.laneGrid ?? {}) as Record<string, unknown>;
    const type = g.type as string;
    const items = (kids.get(node.id) ?? [])
      .sort((a, b) => a.index - b.index)
      .map(({ index: _index, ...rest }) => {
        void _index;
        return rest;
      });
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    const parentLane = (parent?.data.laneGrid ?? {}) as Record<string, unknown>;
    const direction = g.direction === "column" ? "column" : "row";
    const grid = type === "grid";
    out.set(node.id, {
      id: node.id,
      title:
        node.id === MK_ROOT_ID
          ? "the slide"
          : (typeof lane.title === "string" && lane.title) ||
            (typeof lane.cellTitle === "string" && lane.cellTitle) ||
            type,
      direction,
      grid,
      weighted:
        !grid &&
        !(type === "hub" && items.length >= 3) &&
        // A vertical region under a slot-aligned row takes its heights from the slots.
        !(direction === "column" && Boolean(parentLane.alignSlots)),
      content: afterTitleCell(
        g.content as PlanRect,
        g.gaps,
        Boolean(lane.cellTitle),
        direction,
      ),
      items,
      // DG-417: the gap after a title cell is not between two entries.
      gaps: Array.isArray(g.gaps)
        ? (g.gaps as { index: number; rect: PlanRect }[])
            .slice()
            .sort((a, b) => a.index - b.index)
            .slice(lane.cellTitle ? 1 : 0)
            .map((gap) => gap.rect)
        : [],
    });
  }
  return out;
}

const mainOf = (rect: PlanRect, direction: "row" | "column") =>
  direction === "row"
    ? { start: rect.x, size: rect.width }
    : { start: rect.y, size: rect.height };
const centre = (rect: PlanRect) => ({
  x: rect.x + rect.width / 2,
  y: rect.y + rect.height / 2,
});

/** The bar a guide is drawn as: `GUIDE` px thick. */
const GUIDE = 4;
/** How far past the first or last sibling a guide sits. */
const EDGE = 6;

export interface InsertPlan {
  /** Every child id of the region, the dragged one in its new place. */
  order: string[];
  /** Index the dragged child takes among its siblings. */
  index: number;
  /** The insertion indicator, in drawing coordinates. */
  guide: PlanRect;
}

/**
 * Where `id` lands among its siblings when its centre is dropped at `point`. A row or column
 * compares along its main axis; a grid inserts next to the nearest sibling. `null`: unknown id.
 */
export function planInsert(
  region: MkPlanRegion,
  id: string,
  point: { x: number; y: number },
): InsertPlan | null {
  const me = region.items.find((item) => item.id === id);
  if (!me) return null;
  const others = region.items.filter((item) => item.id !== id);
  const { direction } = region;
  let index: number;
  let guide: PlanRect;
  if (region.grid && others.length > 0) {
    const nearest = others
      .map((item, at) => {
        const c = centre(item.rect);
        return { item, at, c, d: (c.x - point.x) ** 2 + (c.y - point.y) ** 2 };
      })
      .sort((a, b) => a.d - b.d)[0]!;
    const { rect } = nearest.item;
    const sameRow = Math.abs(point.y - nearest.c.y) <= rect.height / 2;
    const after = sameRow ? point.x > nearest.c.x : point.y > nearest.c.y;
    index = nearest.at + (after ? 1 : 0);
    guide = {
      x: (after ? rect.x + rect.width + EDGE : rect.x - EDGE) - GUIDE / 2,
      y: rect.y,
      width: GUIDE,
      height: rect.height,
    };
  } else {
    const at = direction === "row" ? point.x : point.y;
    index = others.filter((item) => {
      const c = centre(item.rect);
      return (direction === "row" ? c.x : c.y) < at;
    }).length;
    const before = others[index - 1];
    const after = others[index];
    const end = (item: MkPlanItem) => {
      const m = mainOf(item.rect, direction);
      return m.start + m.size;
    };
    const line =
      before && after
        ? (end(before) + mainOf(after.rect, direction).start) / 2
        : after
          ? mainOf(after.rect, direction).start - EDGE
          : before
            ? end(before) + EDGE
            : direction === "row"
              ? region.content.x
              : region.content.y;
    const c = region.content;
    guide =
      direction === "row"
        ? { x: line - GUIDE / 2, y: c.y, width: GUIDE, height: c.height }
        : { x: c.x, y: line - GUIDE / 2, width: c.width, height: GUIDE };
  }
  const order = others.map((item) => item.id);
  order.splice(index, 0, id);
  return { order, index, guide };
}

/** The order with `id` moved one place back (`-1`) or forward (`1`); `null` at the end. */
export function nudgeOrder(
  region: MkPlanRegion,
  id: string,
  delta: -1 | 1,
): string[] | null {
  const order = region.items.map((item) => item.id);
  const from = order.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= order.length) return null;
  order.splice(from, 1);
  order.splice(to, 0, id);
  return order;
}

/** "Bravo moved to position 1 of 3, before Alpha." */
export function moveAnnouncement(
  region: MkPlanRegion,
  order: readonly string[],
  id: string,
): string {
  const title = (key: string) =>
    region.items.find((item) => item.id === key)?.title ?? key;
  const at = order.indexOf(id);
  const neighbour =
    at > 0
      ? `, after ${title(order[at - 1]!)}`
      : order.length > 1
        ? `, before ${title(order[1]!)}`
        : "";
  return `${title(id)} moved to position ${at + 1} of ${order.length}${neighbour}.`;
}

export interface WeightPlan {
  /** The two neighbours' new weights: the only keys written. */
  weights: Record<string, number>;
  /** Main-axis coordinate of the boundary between them (drawing coordinates). */
  boundary: number;
  /** The guide drawn at that boundary. */
  guide: PlanRect;
  /** Their new main-axis sizes in px. */
  sizes: Record<string, number>;
}

const round = (value: number) =>
  Math.max(0.001, Math.round(value * 1000) / 1000);

/**
 * Move the boundary after item `gap` by `delta` px along the main axis: the two neighbours trade
 * size, their pair total unchanged, so no other sibling moves. Weighted children share the main
 * axis in proportion to their weights (`lane-grid-model.ts`), so the new weights use the scale
 * the region already has (its weighted children's weight per px), or an even 2-per-pair scale
 * when nothing is weighted yet; the neighbour that had none gets one. `minima`: each child's
 * intrinsic main size, which the engine never goes below. `null`: nothing would change.
 */
export function planWeights(
  region: MkPlanRegion,
  gap: number,
  delta: number,
  minima: ReadonlyMap<string, number> = new Map(),
): WeightPlan | null {
  const a = region.items[gap];
  const b = region.items[gap + 1];
  const gapRect = region.gaps[gap];
  if (!a || !b || !gapRect || region.grid) return null;
  const { direction } = region;
  const ma = mainOf(a.rect, direction);
  const mb = mainOf(b.rect, direction);
  const weighted = region.items.filter((item) => item.weight > 0);
  // Weighted children share all the room the unweighted ones leave (the engine's rule). With no
  // weight yet the pair is the only weighted set, so it also takes up any spare room the region
  // had: its total is that room, not just its two current sizes. Siblings keep their own sizes.
  const others = region.items.filter((item) => item !== a && item !== b);
  const spare =
    weighted.length > 0
      ? 0
      : (direction === "row" ? region.content.width : region.content.height) -
        ma.size -
        mb.size -
        others.reduce(
          (sum, item) => sum + mainOf(item.rect, direction).size,
          0,
        ) -
        region.gaps.reduce((sum, g) => sum + mainOf(g, direction).size, 0);
  const total = ma.size + mb.size + Math.max(0, spare);
  const minA = Math.min(minima.get(a.id) ?? 0, ma.size);
  const minB = Math.min(minima.get(b.id) ?? 0, mb.size);
  if (total <= 0) return null;
  const sizeA = Math.min(Math.max(ma.size + delta, minA), total - minB);
  const sizeB = total - sizeA;
  if (Math.abs(sizeA - ma.size) < 0.5) return null;
  const weightSum = weighted.reduce((sum, item) => sum + item.weight, 0);
  const sizeSum = weighted.reduce(
    (sum, item) => sum + mainOf(item.rect, direction).size,
    0,
  );
  const perPx =
    weighted.length > 0 && sizeSum > 0 ? weightSum / sizeSum : 2 / total;
  const boundary = ma.start + sizeA + (mb.start - (ma.start + ma.size)) / 2;
  return {
    weights: { [a.id]: round(perPx * sizeA), [b.id]: round(perPx * sizeB) },
    boundary,
    guide:
      direction === "row"
        ? {
            x: boundary - GUIDE / 2,
            y: gapRect.y,
            width: GUIDE,
            height: gapRect.height,
          }
        : {
            x: gapRect.x,
            y: boundary - GUIDE / 2,
            width: gapRect.width,
            height: GUIDE,
          },
    sizes: { [a.id]: sizeA, [b.id]: sizeB },
  };
}

/**
 * Grow (`+1`) or shrink (`-1`) `id` by `step` px against its next sibling (its previous one for
 * the last child). `null`: no neighbour, or nothing would change.
 */
export function nudgeWeight(
  region: MkPlanRegion,
  id: string,
  grow: 1 | -1,
  step: number,
  minima: ReadonlyMap<string, number> = new Map(),
): { plan: WeightPlan; gap: number } | null {
  const at = region.items.findIndex((item) => item.id === id);
  if (at < 0 || region.items.length < 2) return null;
  const gap = at < region.items.length - 1 ? at : at - 1;
  const delta = (at === gap ? 1 : -1) * grow * step;
  const plan = planWeights(region, gap, delta, minima);
  return plan ? { plan, gap } : null;
}

/**
 * Each child's intrinsic main-axis size (the floor the engine never goes below): the region laid
 * out again with every child's weight zeroed, so each keeps the size its content needs.
 */
export function intrinsicMinima(
  region: MkPlanRegion,
  scene: LayoutScene,
): Map<string, number> {
  const minima = new Map<string, number>();
  const layout = layoutLaneGridScene(scene, {
    weights: Object.fromEntries(region.items.map((item) => [item.id, 0])),
  });
  if (!layout) return minima;
  const boxes = new Map([
    ...layout.regions.map((b) => [b.id, b.rect] as const),
    ...layout.tiles.map((b) => [b.id, b.outer] as const),
    ...layout.captions.map((b) => [b.id, b.rect] as const),
    ...layout.badges.map((b) => [b.id, b.rect] as const),
  ]);
  for (const item of region.items) {
    const rect = boxes.get(item.id);
    if (rect)
      minima.set(
        item.id,
        region.direction === "row" ? rect.width : rect.height,
      );
  }
  return minima;
}
