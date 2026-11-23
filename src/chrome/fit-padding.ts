/**
 * DG-12 — fit around the canvas chrome. The title block (top-left), the legend
 * (bottom-left), the combined minimap and zoom controls (bottom-right) and the stale badge
 * (bottom-centre) are React Flow `Panel`s over the canvas; a plain `fitView` puts nodes under
 * them.
 *
 * Two passes:
 * 1. **Box clearance** (DG-12). Each panel is cleared either vertically (reserve its height from
 *    its top/bottom edge) or horizontally (reserve its width from its left/right edge); every
 *    combination is tried and the one that allows the largest zoom wins — a wide LR diagram
 *    gives up height, a tall TB one width. It keeps the diagram's whole bounding box clear, so
 *    it is always safe, and it is the floor.
 * 2. **Node-aware** (wave-2 review M1). A panel may sit over an empty part of that box — a zone's
 *    empty corner, the gap between two branches. From the largest zoom the pane allows down to
 *    pass 1's zoom, the first zoom with a placement where no leaf node and no zone header meets a
 *    panel wins; of those placements, the one nearest the pane's centre. Zone bodies, borders and
 *    edges may pass under a panel; words and marks may not.
 *
 * P4: library gap — `fitView` has no "avoid these panels" option; CanvasShell could offer
 * one (proposed: `fitViewOptions.avoid: "panels"`). docs/findings/DG-12-editor-integration.md.
 */
import { NODE_SPACING } from "../layout/spacing";
import { stageBand } from "../layout/stage-band";
import { canvasChrome } from "../chrome/canvas-chrome";
import type { Edge, Node } from "../compat/flow";
// P4: library gap — flow does not re-export the `FitViewOptions` type or `getViewportForBounds`
// (verified-apis.md → flow).
import {
  getViewportForBounds,
  type FitViewOptions,
  type Viewport,
} from "@xyflow/react";
import { ZONE_HEADER_HEIGHT, isZoneNode } from "../nodes/zone-data";
import { PROC_STEP_TYPE } from "../spec/flow-spec/process"; // DG-94
import type { ProcStepGeometry } from "../spec/flow-spec/process-layout";
import { routeLabelBox, routePoints } from "../layout/route-geometry";

type Side = "top" | "right" | "bottom" | "left";
type Insets = Record<Side, number>;
/** A padding `getViewportForBounds` reads: a fraction, or px per side. */
export type FitPadding = NonNullable<FitViewOptions["padding"]>;
interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Room between a panel and the nearest node, and around the diagram elsewhere (px). */
const GAP = 16;
/** A readable floor on compact canvases; at higher zoom preserve the layout rhythm. */
const MIN_FRAME_GAP = 32;
/** SVG strokes and rounded viewport pixels extend slightly beyond the geometric bounds. */
const INK_CLEARANCE = 2;
const frameGap = (zoom: number) =>
  Math.max(MIN_FRAME_GAP, NODE_SPACING * zoom) + INK_CLEARANCE;
/** Each node-aware step lowers the zoom by 1 %; then the last step is bisected this often. */
const ZOOM_STEP = 0.99;
const REFINE_STEPS = 6;

/** The zoom limits of the canvas the fit is for (React Flow's store `minZoom`/`maxZoom`). */
export interface FitZoomLimits {
  minZoom: number;
  maxZoom: number;
}

function nodeSize(node: Node): { width: number; height: number } {
  return {
    width: node.width ?? node.measured?.width ?? 0,
    height: node.height ?? node.measured?.height ?? 0,
  };
}

/**
 * The laid-out diagram's node box (flow units): top-level nodes carry absolute positions, so their
 * box is the diagram's. A zone's size is its laid-out `width`/`height`, never a stale `measured`.
 * This is the box React Flow's own `fitView` frames, so a `chromeFitPadding` result is relative
 * to it whichever way a caller fits (`fitView`, or `getViewportForBounds` on this box).
 */
export function diagramBounds(nodes: readonly Node[]): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    if (node.parentId !== undefined || node.hidden) continue;
    const { width, height } = nodeSize(node);
    minX = Math.min(minX, node.position.x);
    minY = Math.min(minY, node.position.y);
    maxX = Math.max(maxX, node.position.x + width);
    maxY = Math.max(maxY, node.position.y + height);
  }
  return minX === Infinity
    ? null
    : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * DG-94: what a layout draws outside its node boxes, read from node data (never the DOM): a
 * process step's cell (its lane and phase; the layout's margins when there are no lanes) and its
 * outside label (beside a gateway or event). With lanes the bands already span the drawing.
 */
function layoutInk(nodes: readonly Node[]): Rect[] {
  const ink = nodes.flatMap((node) => {
    if (node.hidden || node.type !== PROC_STEP_TYPE) return [];
    const g = (node.data as { geometry?: ProcStepGeometry }).geometry;
    return [g?.cell, g?.label?.box].filter((r): r is Rect => r !== undefined);
  });
  // DG-233: the root stages band before the content (`stage-band.ts`).
  const band = stageBand(nodes);
  return band ? [...ink, band.box] : ink;
}

const union = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};

/**
 * The whole drawing from the model: the node box plus the layout's ink (`layoutInk`). Pass the
 * node box when it is already known, so a fit walks the nodes once.
 */
export function drawnBounds(
  nodes: readonly Node[],
  box: Rect | null = diagramBounds(nodes),
): Rect | null {
  return box ? layoutInk(nodes).reduce(union, box) : null;
}

/**
 * A fit: the box to frame and the padding around it, which travel together because a per-side
 * chrome padding is only right for the box it was computed against. `useDiagramLayout`, the live
 * view, the story camera and `chromeFitViewport` all take one of these.
 */
export interface FitFrame {
  bounds: Rect;
  padding: FitPadding;
}

/** A plain fraction around the whole drawn box (a preview's tight fit, the default fit). */
export function drawnFrame(
  nodes: readonly Node[],
  padding: number,
): FitFrame | null {
  const bounds = drawnBounds(nodes);
  return bounds ? { bounds, padding } : null;
}

/**
 * The size a fit is for: the pane's own box, the one `chromeFit` measures its panels against,
 * else `fallback` (React Flow's store size) while the pane has no box yet. The store size
 * trails a resize by a frame (React Flow's own observer), which put a fit made right after
 * the editor pane opened or closed off-centre.
 */
export function fitSize(
  pane: HTMLElement | null | undefined,
  fallback: { width: number; height: number },
): { width: number; height: number } {
  const box = pane?.getBoundingClientRect();
  if (!pane || !box || !(box.width > 0) || !(box.height > 0)) return fallback;
  // DG-116: a pane inside a scaled parent (a frame on a zoomed canvas) measures its own box, not
  // the screen's; an unscaled pane keeps the exact (fractional) screen size.
  const { offsetWidth, offsetHeight } = pane;
  if (
    offsetWidth > 0 &&
    offsetHeight > 0 &&
    (Math.abs(box.width - offsetWidth) > 1 ||
      Math.abs(box.height - offsetHeight) > 1)
  )
    return { width: offsetWidth, height: offsetHeight };
  return { width: box.width, height: box.height };
}

/** `frame` as a viewport for a pane of `width` x `height` within `limits`. */
export function frameViewport(
  frame: FitFrame,
  width: number,
  height: number,
  limits: FitZoomLimits,
): Viewport {
  return getViewportForBounds(
    frame.bounds,
    width,
    height,
    limits.minZoom,
    limits.maxZoom,
    frame.padding,
  );
}

/**
 * The chrome-aware fit as a viewport (`chromeFit` through `frameViewport`), which is where
 * `fitView` with that padding lands, but from the laid-out sizes rather than React Flow's
 * possibly stale measured ones. For panes that fit outside `useDiagramLayout`.
 */
export function chromeFitViewport(
  pane: HTMLElement,
  nodes: readonly Node[],
  limits: FitZoomLimits,
  edges?: readonly Edge[],
): Viewport | null {
  const frame = chromeFit(pane, nodes, limits, edges);
  if (!frame) return null;
  const { width, height } = pane.getBoundingClientRect();
  return frameViewport(frame, width, height, limits);
}

/**
 * What must stay out from under a panel (flow units, absolute): every visible leaf node, and the
 * header band of every expanded zone — a collapsed zone is a chip and counts whole.
 */
function obstacles(nodes: readonly Node[]): Rect[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const absolute = (node: Node): { x: number; y: number } => {
    const parent =
      node.parentId === undefined ? undefined : byId.get(node.parentId);
    if (!parent) return node.position;
    const origin = absolute(parent);
    return { x: origin.x + node.position.x, y: origin.y + node.position.y };
  };
  return nodes.flatMap((node) => {
    if (node.hidden) return [];
    const { width, height } = nodeSize(node);
    if (width === 0 || height === 0) return [];
    const { x, y } = absolute(node);
    const band = isZoneNode(node) && !node.data.collapsed;
    return [
      {
        x,
        y,
        width,
        height: band ? Math.min(height, ZONE_HEADER_HEIGHT) : height,
      },
    ];
  });
}

interface PanelBox {
  /** The panel's box (pane px) — pass 1 clears it whole. */
  rect: Rect;
  /**
   * What the panel paints (pane px) — pass 2 keeps nodes out from under these. The panel's own
   * box when it paints a surface; its children's boxes when it is a bare column (the title
   * block: the title card, then the status line — the corner beside a short status line is
   * canvas).
   */
  ink: Rect[];
  /** The panel's position classes (`top`, `bottom`, `left`, `right`, `center`). */
  at: DOMTokenList;
  /** Reading prose reserves a complete column/row, including paths and empty zone bodies. */
  reading?: boolean;
}

function paints(el: HTMLElement): boolean {
  const style = getComputedStyle(el);
  return (
    style.backgroundColor !== "rgba(0, 0, 0, 0)" || style.boxShadow !== "none"
  );
}

/** The visible panels of `pane`. */
function panelsOf(pane: HTMLElement): PanelBox[] {
  const box = pane.getBoundingClientRect();
  const relative = (r: DOMRect): Rect => ({
    x: r.left - box.left,
    y: r.top - box.top,
    width: r.width,
    height: r.height,
  });
  const selector = '.react-flow__panel,[data-slot="story-reading-panel"]';
  return [
    ...pane.querySelectorAll<HTMLElement>(selector),
    ...(canvasChrome(pane)?.querySelectorAll<HTMLElement>(selector) ?? []),
  ].flatMap((panel) => {
    // The navigation panel owns its minimap and controls' combined painted area.
    if (panel.parentElement?.closest('[data-slot="canvas-navigation"]'))
      return [];
    const r = panel.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return [];
    const rect = relative(r);
    const children = [...panel.children].map((child) =>
      child.getBoundingClientRect(),
    );
    const ink =
      panel.dataset.slot === "diagram-title" ||
      paints(panel) ||
      children.length === 0
        ? [rect]
        : children.filter((c) => c.width > 0 && c.height > 0).map(relative);
    return [
      {
        rect,
        ink,
        at:
          panel.closest?.<HTMLElement>(".react-flow__panel")?.classList ??
          panel.classList,
        reading:
          panel.dataset.slot === "diagram-title" &&
          panel.dataset.mode === "documentation",
      },
    ];
  });
}

/** Pass 1: each panel's two ways out of the diagram's way (pane-relative px). */
function clearances(
  panels: PanelBox[],
  width: number,
  height: number,
): [Partial<Insets>, Partial<Insets>][] {
  return panels.map(({ rect: r, at }) => {
    const vertical: Partial<Insets> = at.contains("top")
      ? { top: r.y + r.height + GAP }
      : { bottom: height - r.y + GAP };
    const horizontal: Partial<Insets> = at.contains("left")
      ? { left: r.x + r.width + GAP }
      : at.contains("right")
        ? { right: width - r.x + GAP }
        : vertical; // a centred panel can only be cleared vertically
    return [vertical, horizontal];
  });
}

/** Pass 1: the largest zoom that keeps the whole bounding box clear of every panel. */
function boxFit(
  choices: [Partial<Insets>, Partial<Insets>][],
  size: Rect,
  width: number,
  height: number,
): { insets: Insets; zoom: number } {
  let best: Insets = {
    top: MIN_FRAME_GAP + INK_CLEARANCE,
    right: MIN_FRAME_GAP + INK_CLEARANCE,
    bottom: MIN_FRAME_GAP + INK_CLEARANCE,
    left: MIN_FRAME_GAP + INK_CLEARANCE,
  };
  let bestZoom = -Infinity;
  for (let mask = 0; mask < 1 << choices.length; mask += 1) {
    const insets: Insets = {
      top: MIN_FRAME_GAP + INK_CLEARANCE,
      right: MIN_FRAME_GAP + INK_CLEARANCE,
      bottom: MIN_FRAME_GAP + INK_CLEARANCE,
      left: MIN_FRAME_GAP + INK_CLEARANCE,
    };
    choices.forEach((pair, index) => {
      const pick = pair[(mask >> index) & 1] ?? {};
      for (const side of Object.keys(pick) as Side[]) {
        insets[side] = Math.max(insets[side], pick[side] ?? 0);
      }
    });
    let zoom = Math.min(
      (width - insets.left - insets.right) / size.width,
      (height - insets.top - insets.bottom) / size.height,
    );
    // Reserving the gap at this upper zoom remains safe when the final zoom is lower.
    const margin = frameGap(zoom);
    for (const side of Object.keys(insets) as Side[])
      insets[side] = Math.max(insets[side], margin);
    zoom = Math.min(
      zoom,
      (width - insets.left - insets.right) / size.width,
      (height - insets.top - insets.bottom) / size.height,
    );
    if (zoom > bestZoom) {
      bestZoom = zoom;
      best = insets;
    }
  }
  return { insets: best, zoom: bestZoom };
}

/**
 * The free `ty` nearest `target` in `span`, given the open intervals blocked at one `tx`.
 * Open intervals: a placement on an edge keeps exactly `GAP` and is free.
 */
function nearestFree(
  blocked: [number, number][],
  span: [number, number],
  target: number,
): number | null {
  // Merge overlapping intervals (touching ones leave their shared end free).
  const merged: [number, number][] = [];
  for (const [lo, hi] of [...blocked].sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && lo < last[1]) last[1] = Math.max(last[1], hi);
    else merged.push([lo, hi]);
  }
  const run = merged.find(([lo, hi]) => lo < target && target < hi);
  if (!run) return target;
  const ends = run.filter((y) => y >= span[0] && y <= span[1]);
  if (ends.length === 0) return null;
  return ends.reduce((best, y) =>
    Math.abs(y - target) < Math.abs(best - target) ? y : best,
  );
}

/**
 * Pass 2 at one zoom: the diagram's top-left corner on screen (`tx`, `ty`, pane px) nearest the
 * centred placement such that no obstacle meets a panel grown by `GAP`, or `null`.
 *
 * An obstacle at offset `o` (flow units from the diagram's corner) meets panel `p` exactly when
 * `tx` lies in `(p.left − GAP − (o.x + o.w)·z, p.right + GAP − o.x·z)` and `ty` in the matching
 * interval — an open box in placement space. The set of boxes over a `tx` only changes at a box
 * edge, so the nearest free placement has `tx` at the centre, a range end or a box edge; for each
 * such `tx` the nearest free `ty` is found in one dimension.
 */
function placeAt(
  zoom: number,
  size: Rect,
  items: readonly Rect[],
  panels: readonly Rect[],
  width: number,
  height: number,
): { tx: number; ty: number } | null {
  const margin = frameGap(zoom);
  const spanX: [number, number] = [margin, width - margin - size.width * zoom];
  const spanY: [number, number] = [
    margin,
    height - margin - size.height * zoom,
  ];
  if (spanX[1] < spanX[0] || spanY[1] < spanY[0]) return null;
  // The midpoints of the ranges: the centred placement.
  const cx = (spanX[0] + spanX[1]) / 2;
  const cy = (spanY[0] + spanY[1]) / 2;
  const boxes: [number, number, number, number][] = [];
  for (const item of items) {
    const ox = (item.x - size.x) * zoom;
    const oy = (item.y - size.y) * zoom;
    const ow = item.width * zoom;
    const oh = item.height * zoom;
    for (const p of panels) {
      const x0 = p.x - GAP - ox - ow;
      const x1 = p.x + p.width + GAP - ox;
      const y0 = p.y - GAP - oy - oh;
      const y1 = p.y + p.height + GAP - oy;
      if (x1 <= spanX[0] || x0 >= spanX[1] || y1 <= spanY[0] || y0 >= spanY[1])
        continue;
      boxes.push([x0, x1, y0, y1]);
    }
  }
  const xs = [cx, ...spanX, ...boxes.flatMap(([x0, x1]) => [x0, x1])]
    .filter((x) => x >= spanX[0] && x <= spanX[1])
    .sort((a, b) => Math.abs(a - cx) - Math.abs(b - cx));
  let best: { tx: number; ty: number } | null = null;
  let bestDistance = Infinity;
  for (const tx of xs) {
    if ((tx - cx) ** 2 >= bestDistance) break;
    const over = boxes
      .filter(([x0, x1]) => tx > x0 && tx < x1)
      .map(([, , y0, y1]): [number, number] => [y0, y1]);
    const ty = nearestFree(over, spanY, cy);
    if (ty === null) continue;
    const distance = (tx - cx) ** 2 + (ty - cy) ** 2;
    if (distance < bestDistance) {
      best = { tx, ty };
      bestDistance = distance;
    }
  }
  return best;
}

/** Routed loops may extend beyond their endpoint nodes. Full fits reserve their ink too.
 * BBox is in diagram coordinates; CSS zoom has no effect on it. A subset fit (story/drill)
 * must never accidentally include the rest of the graph. */
function drawingBounds(
  pane: HTMLElement,
  nodes: readonly Node[],
  bounds: Rect,
  edges?: readonly Edge[],
): Rect {
  let left = bounds.x,
    top = bounds.y,
    right = bounds.x + bounds.width,
    bottom = bounds.y + bounds.height;
  const include = (x: number, y: number, width = 0, height = 0) => {
    if (![x, y, width, height].every(Number.isFinite)) return;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + width);
    bottom = Math.max(bottom, y + height);
  };
  if (edges) {
    // A layout commits its camera before React paints its new SVG routes. Read the
    // same layout's route model, never the previous direction's DOM geometry.
    for (const edge of edges) {
      if (edge.hidden) continue;
      const route = edge.data?.route as { label?: unknown } | undefined;
      const points = routePoints(route, 1);
      if (!points) continue;
      for (const point of points) include(point.x, point.y);
      // Any label shape (an architecture rect, a process or ERD text block, a marketecture
      // arrow label): `routeLabelBox` knows them all.
      const label = routeLabelBox(route?.label);
      if (label) include(label.x, label.y, label.width, label.height);
    }
  } else {
    const ids = new Set(
      nodes.filter((node) => !node.hidden).map((node) => node.id),
    );
    const rendered = [
      ...pane.querySelectorAll<HTMLElement>(".react-flow__node"),
    ];
    if (rendered.some((node) => !ids.has(node.dataset.id ?? ""))) return bounds;
    for (const path of pane.querySelectorAll<SVGGraphicsElement>(
      ".react-flow__edge-path",
    )) {
      const box = path.getBBox();
      include(box.x, box.y, box.width, box.height);
    }
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * The chrome-aware fit of `nodes` in `pane` (the `.react-flow` element): the node box
 * (`diagramBounds`, the box `fitView` frames too) and the per-side padding (px) around it that
 * keeps every leaf node and zone header clear of every panel at the largest zoom, with the
 * drawing beyond the node box (routes and their labels from `edges`, else the painted paths; a
 * process's cells and outside labels) reserved inside it. `limits`: the canvas's zoom limits (the
 * node-aware pass never exceeds `maxZoom`). The padding pins the zoom and the placement:
 * `getViewportForBounds` on `bounds` turns it back into exactly that viewport. `null` when there
 * is nothing laid out; a drawing of no size gets the frame gap on every side.
 */
export function chromeFit(
  pane: HTMLElement,
  nodes: readonly Node[],
  limits?: FitZoomLimits,
  edges?: readonly Edge[],
): FitFrame | null {
  const nodeBounds = diagramBounds(nodes);
  if (!nodeBounds) return null;
  const size = drawingBounds(
    pane,
    nodes,
    drawnBounds(nodes, nodeBounds)!,
    edges,
  );
  const { width, height } = pane.getBoundingClientRect();
  if (size.width === 0 || size.height === 0)
    return { bounds: nodeBounds, padding: `${MIN_FRAME_GAP}px` };
  const frame = (padding: FitPadding): FitFrame => ({
    bounds: nodeBounds,
    padding,
  });
  const panels = panelsOf(pane);
  const box = boxFit(clearances(panels, width, height), size, width, height);
  const px = (insets: Insets): FitPadding => {
    const zoom = Math.min(
      (width - insets.left - insets.right) / size.width,
      (height - insets.top - insets.bottom) / size.height,
      limits?.maxZoom ?? Infinity,
    );
    // React Flow fits nodes. Translate the clearance of routes and layout ink (`drawnBounds`)
    // back into padding relative to the node box (`diagramBounds`).
    return {
      top: `${insets.top + (nodeBounds.y - size.y) * zoom}px`,
      right: `${insets.right + (size.x + size.width - nodeBounds.x - nodeBounds.width) * zoom}px`,
      bottom: `${insets.bottom + (size.y + size.height - nodeBounds.y - nodeBounds.height) * zoom}px`,
      left: `${insets.left + (nodeBounds.x - size.x) * zoom}px`,
    };
  };

  // The documentation reader is a reserved work area. Do not thread routes or zone bodies
  // behind it to gain zoom, as the compact title's node-aware optimization normally may.
  if (panels.some((panel) => panel.reading)) return frame(px(box.insets));

  const ceiling = Math.min(
    (width - 2 * (MIN_FRAME_GAP + INK_CLEARANCE)) / size.width,
    (height - 2 * (MIN_FRAME_GAP + INK_CLEARANCE)) / size.height,
    (width - 2 * INK_CLEARANCE) / (size.width + 2 * NODE_SPACING),
    (height - 2 * INK_CLEARANCE) / (size.height + 2 * NODE_SPACING),
    limits?.maxZoom ?? Infinity,
  );
  // A panel that leaves the box no room at any zoom (`box.zoom` not positive, e.g. a small
  // canvas in a review) ends the search too: the descent below would never reach it.
  if (!(ceiling > box.zoom) || !(box.zoom > 0)) return frame(px(box.insets));
  const items = obstacles(nodes);
  const rects = panels.flatMap((panel) => panel.ink);
  const place = (zoom: number) =>
    placeAt(zoom, size, items, rects, width, height);

  let fail = Infinity;
  let zoom = ceiling;
  let at = place(zoom);
  while (!at) {
    fail = zoom;
    zoom *= ZOOM_STEP;
    if (zoom <= box.zoom) return frame(px(box.insets));
    at = place(zoom);
  }
  // Bisect between the last zoom that failed and the first that fits.
  for (let step = 0; fail !== Infinity && step < REFINE_STEPS; step += 1) {
    const mid = (zoom + fail) / 2;
    const found = place(mid);
    if (found) {
      zoom = mid;
      at = found;
    } else {
      fail = mid;
    }
  }
  return frame(
    px({
      top: at.ty,
      left: at.tx,
      bottom: height - at.ty - size.height * zoom,
      right: width - at.tx - size.width * zoom,
    }),
  );
}

/**
 * `chromeFit`'s padding alone, for a caller that hands it to React Flow's `fitView`, which frames
 * the same node box itself. Nothing laid out: the frame gap.
 */
export function chromeFitPadding(
  pane: HTMLElement,
  nodes: readonly Node[],
  limits?: FitZoomLimits,
  edges?: readonly Edge[],
): FitViewOptions["padding"] {
  return chromeFit(pane, nodes, limits, edges)?.padding ?? `${MIN_FRAME_GAP}px`;
}
