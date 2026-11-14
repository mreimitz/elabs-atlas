/**
 * DG-117 — layout quality metrics over a laid-out scene, shared by the quality harness
 * (`scripts/layout-quality.mjs`) and the layout report (`layout-report.ts`), so both read the
 * same numbers. Moved unchanged from the harness; its JSON output is byte-identical.
 *
 *   unroutedEdges         visible edges that came back without route points
 *   bends, routeLength    over all routed edges, orthogonal (route length is Manhattan)
 *   width, height, aspect, fill   canvas bbox of the visible nodes; fill = leaf node area /
 *                         canvas area, in percent
 *   segmentsThroughNodes  route segments crossing a leaf box that is not one of that edge's ends
 *   bands                 per pair of sibling zones: connected (a flow between any descendants),
 *                         allUnconnected (no pair under that parent is connected, the band case),
 *                         stacked across the flow axis, and the difference of their leading
 *                         borders and of their extents
 *   portCornerDistance, perpendicularExit, labelStrokeGap   DG-235: port and label defects
 *                         (`portMetrics`, counts)
 *
 * The metrics that need ELK's raw input and output graphs (`liftedEdges`, `elkUnrouted`,
 * `bentBridges`, `elkCalls`) stay in the harness, which records them by patching ELK.
 *
 * Pure and structural: no DOM, no React, no runtime import. Positions are relative to the
 * parent (React Flow's convention); `box` makes them absolute.
 */
import { effectiveZoneDirection } from "./zone-direction";

export interface MetricNode {
  id: string;
  type?: string;
  parentId?: string;
  hidden?: boolean;
  position: { x: number; y: number };
  width?: number;
  height?: number;
  measured?: { width?: number; height?: number };
  data?: { direction?: unknown } & Record<string, unknown>;
}

export interface MetricEdge {
  id: string;
  source: string;
  target: string;
  hidden?: boolean;
  data?: {
    route?: {
      points?: readonly { x: number; y: number }[];
      /** DG-232: `drawnBy` another flow's crosscut route (`crosscut.ts`). */
      crosscut?: { drawnBy?: string };
    };
  } & Record<string, unknown>;
}

export interface MetricBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutGeometry<N extends MetricNode = MetricNode> {
  byId: Map<string, N>;
  visible: N[];
  /** Visible nodes with no visible child. */
  leaves: N[];
  /** A node's absolute box (its position plus its ancestors'). */
  box(id: string): MetricBox;
}

export interface RouteMetrics {
  bends: number;
  routeLength: number;
  unroutedEdges: number;
  segmentsThroughNodes: number;
}

export interface CanvasMetrics {
  width: number;
  height: number;
  aspect: number;
  fill: number;
}

export interface BandMetric {
  parent: string | null;
  a: string;
  b: string;
  connected: boolean;
  allUnconnected: boolean;
  stacked: boolean;
  leadingDiff: number;
  extentDiff: number;
}

/** A handle id's node: `zone::in:edge` → `zone`. */
const strip = (end: string) => String(end).split("::")[0]!;
/** Rounded to `digits` decimals, as a number. */
export const roundTo = (n: number, digits = 1) => Number(n.toFixed(digits));

export function layoutGeometry<N extends MetricNode>(
  nodes: readonly N[],
): LayoutGeometry<N> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const visible = nodes.filter((n) => !n.hidden);
  const hasVisibleChild = new Set(
    visible.filter((n) => n.parentId).map((n) => n.parentId),
  );
  const box = (id: string): MetricBox => {
    let x = 0;
    let y = 0;
    for (let n = byId.get(id); n; n = byId.get(n.parentId ?? "")) {
      x += n.position.x;
      y += n.position.y;
    }
    const n = byId.get(id);
    return {
      x,
      y,
      w: n?.width ?? n?.measured?.width ?? 0,
      h: n?.height ?? n?.measured?.height ?? 0,
    };
  };
  const leaves = visible.filter((n) => !hasVisibleChild.has(n.id));
  return { byId, visible, leaves, box };
}

export function routeMetrics(
  edges: readonly MetricEdge[],
  { leaves, box }: Pick<LayoutGeometry, "leaves" | "box">,
): RouteMetrics {
  let bends = 0;
  let routeLength = 0;
  let unroutedEdges = 0;
  let segmentsThroughNodes = 0;
  for (const e of edges) {
    if (e.hidden) continue;
    // DG-232: a flow another flow draws on one crosscut route is no route of its own.
    if (e.data?.route?.crosscut?.drawnBy) continue;
    const pts = e.data?.route?.points;
    if (!pts || pts.length < 2) {
      unroutedEdges++;
      continue;
    }
    bends += Math.max(0, pts.length - 2);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      routeLength += Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
      const x0 = Math.min(a.x, b.x);
      const x1 = Math.max(a.x, b.x);
      const y0 = Math.min(a.y, b.y);
      const y1 = Math.max(a.y, b.y);
      for (const n of leaves) {
        if (n.id === e.source || n.id === e.target) continue;
        const r = box(n.id);
        if (
          x1 > r.x + 2 &&
          x0 < r.x + r.w - 2 &&
          y1 > r.y + 2 &&
          y0 < r.y + r.h - 2
        )
          segmentsThroughNodes++;
      }
    }
  }
  return { bends, routeLength, unroutedEdges, segmentsThroughNodes };
}

/** Canvas bbox of the visible nodes, rounded as reported; `null` when nothing is visible. */
export function canvasMetrics(
  geo: Pick<LayoutGeometry, "visible" | "leaves" | "box">,
): CanvasMetrics | null {
  const boxes = geo.visible.map((n) => geo.box(n.id));
  if (boxes.length === 0) return null;
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const width = Math.max(...boxes.map((b) => b.x + b.w)) - minX;
  const height = Math.max(...boxes.map((b) => b.y + b.h)) - minY;
  const leafArea = geo.leaves.reduce((s, n) => {
    const b = geo.box(n.id);
    return s + b.w * b.h;
  }, 0);
  return {
    width: Math.round(width),
    height: Math.round(height),
    aspect: roundTo(width / height, 2),
    fill: roundTo((100 * leafArea) / (width * height)),
  };
}

/** Growth along the flow axis that edge labels cause, for the canvas or one zone. */
export interface LabelRankGrowthEntry {
  /** Extent along the flow with every label laid out, px. */
  extent: number;
  /** The same layout with every edge label sized 0x0, px. */
  base: number;
  /** `extent - base`, px (can be negative when a layout reshuffles). */
  px: number;
  /** `px / base`; 0 when `base` is 0. */
  ratio: number;
}

export interface LabelRankGrowth extends LabelRankGrowthEntry {
  /** Every zone (a node with a visible child) present in both layouts, by id. */
  zones: Record<string, LabelRankGrowthEntry>;
}

function growthEntry(extent: number, base: number): LabelRankGrowthEntry {
  return {
    extent,
    base,
    px: extent - base,
    ratio: base > 0 ? roundTo((extent - base) / base, 3) : 0,
  };
}

/**
 * DG-119: the extra extent along the flow axis (width for LR, height for TB) that edge labels
 * cause: the canvas (and each zone) laid out with labels, minus the same layout with every
 * label sized 0x0. The caller runs both layouts; this only compares them.
 */
export function labelRankGrowth(
  labelled: Pick<LayoutGeometry, "visible" | "leaves" | "box">,
  unlabelled: Pick<LayoutGeometry, "visible" | "leaves" | "box">,
  direction: "LR" | "TB",
): LabelRankGrowth | null {
  const a = canvasMetrics(labelled);
  const b = canvasMetrics(unlabelled);
  if (!a || !b) return null;
  const axis = direction === "LR" ? "width" : "height";
  const side = direction === "LR" ? "w" : "h";
  const zoneIds = (g: typeof labelled) =>
    new Set(
      g.visible
        .map((n) => (n as MetricNode).parentId)
        .filter((id): id is string => id !== undefined),
    );
  const baseZones = zoneIds(unlabelled);
  const zones: Record<string, LabelRankGrowthEntry> = {};
  for (const id of zoneIds(labelled))
    if (baseZones.has(id))
      zones[id] = growthEntry(
        Math.round(labelled.box(id)[side]),
        Math.round(unlabelled.box(id)[side]),
      );
  return { ...growthEntry(a[axis], b[axis]), zones };
}

/** DG-119 C: label boxes that overlap a node box or another flow's route. */
export interface LabelOverlaps {
  /** Label boxes counted (visible routed edges with `route.label`). */
  labels: number;
  /** (label, leaf node) pairs whose boxes overlap by more than 2 px. */
  nodes: number;
  /** (label, segment of another flow's route) pairs that meet inside the label by 2 px. */
  routes: number;
}

/**
 * DG-119 C: how often a drawn label box (`route.labelInk` for one Atlas placed, else
 * `route.label`, ELK's whole cluster box) overlaps a leaf
 * node box (the flow's own ends included) or a segment of another flow's route. The flow's
 * own route is left out: a `center` label sits on it by design. Same 2 px tolerance as
 * `segmentsThroughNodes`.
 */
export function labelOverlaps(
  edges: readonly MetricEdge[],
  { leaves, box }: Pick<LayoutGeometry, "leaves" | "box">,
): LabelOverlaps {
  type Label = { x: number; y: number; width: number; height: number };
  const routed = edges.filter((e) => !e.hidden && e.data?.route?.points);
  const out: LabelOverlaps = { labels: 0, nodes: 0, routes: 0 };
  for (const e of routed) {
    const route = e.data?.route as
      { label?: Label; labelInk?: Label } | undefined;
    const l = route?.labelInk ?? route?.label;
    if (!l) continue;
    out.labels++;
    const x0 = l.x + 2;
    const x1 = l.x + l.width - 2;
    const y0 = l.y + 2;
    const y1 = l.y + l.height - 2;
    for (const n of leaves) {
      const r = box(n.id);
      if (x1 > r.x && x0 < r.x + r.w && y1 > r.y && y0 < r.y + r.h) out.nodes++;
    }
    for (const other of routed) {
      if (other.id === e.id) continue;
      const pts = other.data!.route!.points!;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1]!;
        const b = pts[i]!;
        if (
          Math.max(a.x, b.x) >= x0 &&
          Math.min(a.x, b.x) <= x1 &&
          Math.max(a.y, b.y) >= y0 &&
          Math.min(a.y, b.y) <= y1
        )
          out.routes++;
      }
    }
  }
  return out;
}

/**
 * Sibling zones with no flow between them, per parent whose zone children are all unconnected.
 * Each parent is measured along its own effective flow (`zone-direction.ts`, the rule
 * `peerBands` applies).
 */
export function bandMetrics(
  edges: readonly MetricEdge[],
  { byId, visible, box }: Pick<LayoutGeometry, "byId" | "visible" | "box">,
  direction: "LR" | "TB",
): BandMetric[] {
  const flowOf = (parentId: string | undefined) =>
    effectiveZoneDirection(byId, parentId, direction);
  const zonesByParent = new Map<string, MetricNode[]>();
  for (const n of visible)
    if (n.type === "arch/zone") {
      const key = n.parentId ?? "";
      zonesByParent.set(key, [...(zonesByParent.get(key) ?? []), n]);
    }
  const ancestorUnder = (id: string, parentId: string) => {
    for (let n = byId.get(id); n; n = byId.get(n.parentId ?? ""))
      if ((n.parentId ?? "") === parentId) return n.id;
    return null;
  };
  const authored = edges.filter((e) => !e.hidden);
  const bands: BandMetric[] = [];
  for (const [parentId, zones] of zonesByParent) {
    if (zones.length < 2) continue;
    const lr = flowOf(parentId || undefined) === "LR";
    const connected = new Set<string>();
    for (const e of authored) {
      const a = ancestorUnder(strip(e.source), parentId);
      const b = ancestorUnder(strip(e.target), parentId);
      if (a && b && a !== b) connected.add([a, b].sort().join("|"));
    }
    const pairs: [MetricNode, MetricNode][] = [];
    for (let i = 0; i < zones.length; i++)
      for (let j = i + 1; j < zones.length; j++)
        pairs.push([zones[i]!, zones[j]!]);
    const allUnconnected = !pairs.some(([a, b]) =>
      connected.has([a.id, b.id].sort().join("|")),
    );
    for (const [a, b] of pairs) {
      const p = box(a.id);
      const q = box(b.id);
      const flowLo = (r: MetricBox) => (lr ? r.x : r.y);
      const flowHi = (r: MetricBox) => (lr ? r.x + r.w : r.y + r.h);
      const crossLo = (r: MetricBox) => (lr ? r.y : r.x);
      const crossHi = (r: MetricBox) => (lr ? r.y + r.h : r.x + r.w);
      const overlaps = (lo1: number, hi1: number, lo2: number, hi2: number) =>
        Math.min(hi1, hi2) - Math.max(lo1, lo2) > 0;
      const stacked =
        overlaps(flowLo(p), flowHi(p), flowLo(q), flowHi(q)) &&
        !overlaps(crossLo(p), crossHi(p), crossLo(q), crossHi(q));
      bands.push({
        parent: parentId || null,
        a: a.id,
        b: b.id,
        connected: connected.has([a.id, b.id].sort().join("|")),
        allUnconnected,
        stacked,
        leadingDiff: roundTo(Math.abs(flowLo(p) - flowLo(q))),
        extentDiff: roundTo(
          Math.abs(flowHi(p) - flowLo(p) - (flowHi(q) - flowLo(q))),
        ),
      });
    }
  }
  return bands;
}

/** Every metric this module computes, in the harness's key order. */
export interface SceneMetrics extends CanvasMetrics, RouteMetrics {
  bands: BandMetric[];
}

/** All shared metrics of one laid-out scene; `null` when no node is visible. */
export function sceneMetrics(
  nodes: readonly MetricNode[],
  edges: readonly MetricEdge[],
  direction: "LR" | "TB",
): SceneMetrics | null {
  const geo = layoutGeometry(nodes);
  const canvas = canvasMetrics(geo);
  if (!canvas) return null;
  return {
    ...canvas,
    ...routeMetrics(edges, geo),
    bands: bandMetrics(edges, geo, direction),
  };
}

/**
 * DG-235 (RS-19 rule 6): the three port and label checks of the reference's verify-geometry,
 * each a count of defects, 0 at best.
 *
 *   portCornerDistance  route ends on a leaf box's border closer than `cornerMin` px to a corner
 *                       of that box, along the side they leave from
 *   perpendicularExit   route ends on a leaf box's border whose end segment does not leave that
 *                       side at a right angle, outwards
 *   labelStrokeGap      label boxes clear of their own route (`labelInk`, else `label`) whose
 *                       gap to it is under `labelGapMin` or over `labelGapMax` px; a label on
 *                       its line (a masked `center` label) and a numbered marker are not
 *                       measured
 *
 * An end is measured only when it is a leaf's (a zone end floats on the border; a lifted end,
 * `route.via`, stops on another zone's) and sits within `onBorder` px of the box's border.
 */
export const PORT_GEOMETRY = {
  cornerMin: 8,
  labelGapMin: 6,
  labelGapMax: 10,
  onBorder: 2,
} as const;

export interface PortMetrics {
  portCornerDistance: number;
  perpendicularExit: number;
  labelStrokeGap: number;
}

type Side = "left" | "right" | "top" | "bottom";
type Pt = { x: number; y: number };

/** The sides of `r` that `p` lies on (two at a corner), within `onBorder` px. */
function sidesOf(p: Pt, r: MetricBox): Side[] {
  const t = PORT_GEOMETRY.onBorder;
  const inY = p.y >= r.y - t && p.y <= r.y + r.h + t;
  const inX = p.x >= r.x - t && p.x <= r.x + r.w + t;
  const out: Side[] = [];
  if (inY && Math.abs(p.x - r.x) <= t) out.push("left");
  if (inY && Math.abs(p.x - (r.x + r.w)) <= t) out.push("right");
  if (inX && Math.abs(p.y - r.y) <= t) out.push("top");
  if (inX && Math.abs(p.y - (r.y + r.h)) <= t) out.push("bottom");
  return out;
}

/** Distance between a box and an axis-aligned segment (0 when they touch). */
function boxSegmentGap(
  r: { x: number; y: number; width: number; height: number },
  a: Pt,
  b: Pt,
): number {
  const dx = Math.max(
    0,
    r.x - Math.max(a.x, b.x),
    Math.min(a.x, b.x) - (r.x + r.width),
  );
  const dy = Math.max(
    0,
    r.y - Math.max(a.y, b.y),
    Math.min(a.y, b.y) - (r.y + r.height),
  );
  return Math.hypot(dx, dy);
}

export function portMetrics(
  edges: readonly MetricEdge[],
  { byId, leaves, box }: Pick<LayoutGeometry, "byId" | "leaves" | "box">,
): PortMetrics {
  const leafIds = new Set(
    leaves.filter((n) => n.type !== "arch/zone").map((n) => n.id),
  );
  const out: PortMetrics = {
    portCornerDistance: 0,
    perpendicularExit: 0,
    labelStrokeGap: 0,
  };
  const measureEnd = (id: string, end: Pt, next: Pt | undefined) => {
    if (!leafIds.has(id) || !byId.has(id)) return;
    const r = box(id);
    const sides = sidesOf(end, r);
    if (sides.length === 0) return;
    const corner = Math.max(
      ...sides.map((s) =>
        s === "left" || s === "right"
          ? Math.min(end.y - r.y, r.y + r.h - end.y)
          : Math.min(end.x - r.x, r.x + r.w - end.x),
      ),
    );
    if (corner < PORT_GEOMETRY.cornerMin) out.portCornerDistance++;
    const dx = next ? next.x - end.x : 0;
    const dy = next ? next.y - end.y : 0;
    const flat = Math.abs(dy) < 0.5;
    const upright = Math.abs(dx) < 0.5;
    const outward = sides.some(
      (s) =>
        (s === "left" && flat && dx < 0) ||
        (s === "right" && flat && dx > 0) ||
        (s === "top" && upright && dy < 0) ||
        (s === "bottom" && upright && dy > 0),
    );
    if (!outward) out.perpendicularExit++;
  };
  /** The first point after `pts[from]` (stepping by `step`) that is not on it. */
  const nextOf = (pts: readonly Pt[], from: number, step: 1 | -1) => {
    for (let i = from + step; i >= 0 && i < pts.length; i += step)
      if (Math.hypot(pts[i]!.x - pts[from]!.x, pts[i]!.y - pts[from]!.y) >= 0.5)
        return pts[i];
    return undefined;
  };
  for (const e of edges) {
    if (e.hidden) continue;
    const route = e.data?.route as
      | {
          points?: readonly Pt[];
          via?: { source?: string; target?: string };
          label?: { x: number; y: number; width: number; height: number };
          labelInk?: { x: number; y: number; width: number; height: number };
          labelPlaced?: string;
        }
      | undefined;
    const pts = route?.points;
    if (!pts || pts.length < 2) continue;
    if (!route.via?.source)
      measureEnd(strip(e.source), pts[0]!, nextOf(pts, 0, 1));
    if (!route.via?.target)
      measureEnd(
        strip(e.target),
        pts[pts.length - 1]!,
        nextOf(pts, pts.length - 1, -1),
      );
    const l = route.labelInk ?? route.label;
    if (
      !l ||
      route.labelPlaced === "numbered" ||
      route.labelPlaced === "midpoint"
    )
      continue;
    let gap = Infinity;
    for (let i = 1; i < pts.length; i++)
      gap = Math.min(gap, boxSegmentGap(l, pts[i - 1]!, pts[i]!));
    if (gap < 0.5) continue; // on its line: a masked label
    if (
      gap < PORT_GEOMETRY.labelGapMin - 0.5 ||
      gap > PORT_GEOMETRY.labelGapMax + 0.5
    )
      out.labelStrokeGap++;
  }
  return out;
}
