/**
 * DG-96 P2 — placement and parent → child links of the `tree` family: the tidy tree (TB and LR)
 * and the radial variant. Pure, React-free and deterministic; cross links are routed afterwards
 * over this fixed geometry (tree-route.ts) and never move a card. No walk recurses, so a chain of
 * any depth lays out without overflowing the call stack.
 *
 * Tidy: `d3-hierarchy`'s `tree()` (Buchheim et al.'s linear-time Reingold–Tilford) places every
 * node along the breadth axis (TB: x, LR: y) with a per-pair separation of half of each card plus
 * `SIBLING_GAP` (siblings) or `SUBTREE_GAP` (anything else), so cards of any size never overlap,
 * neighbouring subtrees keep a gap, a parent sits at the midpoint of its first and last child and
 * siblings keep their order. A forest hangs under an undrawn root, so roots sit side by side.
 * Rounding: leaf centres snap to whole pixels and every parent is then the exact midpoint of its
 * first and last child (so centring is exact and every centre is within half a pixel of d3's);
 * the depth axis is the family's own: one band per depth as deep as its largest card, every card
 * aligned to the band's near edge (TB: top, LR: left; the side facing its parent), `LAYER_GAP_*`
 * between bands. Near-edge alignment means no card's near side is recessed inside its band, so a
 * cross link can leave it straight into the channel before it (tree-route.ts). Rects are rounded
 * to 0.01 px. The parity
 * test that chose d3-hierarchy over ELK `mrtree` is
 * docs/findings/2026-10-05-dg96-tree-parity/README.md.
 *
 * Radial: each node owns an angular wedge, split among its children in proportion to their leaf
 * counts, clockwise in `sibling` order from 12 o'clock; a node sits at its wedge's middle on ring
 * `rings[depth]`. A single root sits at the centre (ring 0 has radius 0); several roots form the
 * first ring round an empty centre. Ring by ring, outwards, the radius is computed directly: at
 * least `RING_STEP_MIN` past the ring inside, far enough that angular neighbours on the ring keep
 * `RADIAL_GAP`, and outside every interval of radii at which one of its cards would come within
 * `RADIAL_GAP` of a card already placed (each such interval is exact: a card moving along its ray
 * meets an axis-aligned box over one interval of radii). A final sweep re-checks the ring; should
 * it ever find an overlap, the ring takes a radius that is clear by construction (past every inner
 * card's reach, and past every same-ring pair's need).
 */
import { hierarchy, tree as d3tree } from "d3-hierarchy";
import type {
  TreeLayoutDirection,
  TreeLinkRoute,
  TreeNodeGeometry,
  TreePoint,
  TreeRect,
} from "../../spec/flow-spec/tree-layout";
import {
  TREE_METRICS,
  boundaryPoint,
  centreOf,
  cubicBounds,
  curveReenters,
  sampleCubic,
  polylineHitsRect,
  rectsOverlap,
  round2,
  type TreeModel,
  type TreeModelNode,
} from "./tree-model";

const K = TREE_METRICS;

/** Tidy only: the depth bands, for cross-link channels. */
export interface TidyBands {
  direction: TreeLayoutDirection;
  /** `start[d]`: where depth d's band begins along the depth axis. */
  start: number[];
  /** `size[d]`: the band's depth (its largest card). */
  size: number[];
  /** The gap between two bands. */
  gap: number;
}

/** Cards and parent → child links, before cross links. */
export interface TreePlacement {
  nodes: Map<string, TreeNodeGeometry>;
  links: Map<string, TreeLinkRoute>;
  center?: TreePoint;
  rings?: number[];
  bands?: TidyBands;
  /** Radial only: each node's angle in radians (clockwise from +x, unnormalised). */
  angles?: ReadonlyMap<string, number>;
}

// ── Tidy ─────────────────────────────────────────────────────────────────────────────

type Virtual = { virtual: true; children: TreeModelNode[] };
type HDatum = TreeModelNode | Virtual;
const isNode = (d: HDatum): d is TreeModelNode => !("virtual" in d);

/** The centre of every card along the breadth axis, as d3 places it (an arbitrary origin). */
export function tidyBreadth(
  model: TreeModel,
  direction: TreeLayoutDirection,
): Map<string, number> {
  const out = new Map<string, number>();
  if (model.roots.length === 0) return out;
  const incoming = new Map(
    model.links.filter((l) => l.label).map((l) => [l.target, l.label!]),
  );
  const breadth = (d: HDatum) => {
    if (!isNode(d)) return 0;
    const label = incoming.get(d.id);
    return Math.max(
      direction === "TB" ? d.width : d.height,
      label ? (direction === "TB" ? label.width : label.height) + 24 : 0,
    );
  };
  // d3 builds and walks the hierarchy iteratively; the undrawn root makes a forest one tree.
  const root = hierarchy<HDatum>(
    { virtual: true, children: model.roots },
    (d) => d.children,
  );
  const laid = d3tree<HDatum>()
    .nodeSize([1, 1])
    .separation(
      (a, b) =>
        (breadth(a.data) + breadth(b.data)) / 2 +
        (a.parent === b.parent && a.depth > 1 ? K.SIBLING_GAP : K.SUBTREE_GAP),
    )(root);
  laid.each((h) => {
    if (isNode(h.data)) out.set(h.data.id, h.x);
  });
  return out;
}

export function placeTidy(
  model: TreeModel,
  direction: TreeLayoutDirection,
): TreePlacement {
  const TB = direction === "TB";
  const labelSize = model.links.reduce(
    (max, link) =>
      Math.max(
        max,
        link.label ? (TB ? link.label.height : link.label.width) : 0,
      ),
    0,
  );
  const gap = Math.max(
    TB ? K.LAYER_GAP_TB : K.LAYER_GAP_LR,
    labelSize ? labelSize + 64 : 0,
  );
  const along = (n: TreeModelNode) => (TB ? n.height : n.width);
  const across = (n: TreeModelNode) => (TB ? n.width : n.height);
  const band: number[] = [];
  for (const n of model.nodes)
    band[n.depth] = Math.max(band[n.depth] ?? 0, along(n));
  const bandStart: number[] = [];
  let at = K.PAGE_PAD;
  for (let d = 0; d < band.length; d++) {
    bandStart[d] = round2(at);
    at = bandStart[d]! + (band[d] ?? 0) + gap;
  }
  const bands: TidyBands = { direction, start: bandStart, size: band, gap };
  const nodes = new Map<string, TreeNodeGeometry>();
  const links = new Map<string, TreeLinkRoute>();
  if (model.nodes.length === 0) return { nodes, links, bands };

  // Leaves snap to whole pixels, parents to the exact midpoint of their children (bottom-up).
  const raw = tidyBreadth(model, direction);
  const centre = new Map<string, number>();
  for (let k = model.nodes.length - 1; k >= 0; k--) {
    const n = model.nodes[k]!;
    const kids = n.children;
    centre.set(
      n.id,
      kids.length
        ? (centre.get(kids[0]!.id)! + centre.get(kids[kids.length - 1]!.id)!) /
            2
        : Math.round(raw.get(n.id)!),
    );
  }
  let low = Infinity;
  for (const n of model.nodes)
    low = Math.min(low, centre.get(n.id)! - across(n) / 2);
  const shift = Math.ceil(K.PAGE_PAD - low);
  const breadthOf = (n: TreeModelNode) => centre.get(n.id)! + shift;
  for (const n of model.nodes) {
    const a = round2(breadthOf(n) - across(n) / 2);
    const d = bandStart[n.depth]!;
    const rect: TreeRect = TB
      ? { x: a, y: d, width: n.width, height: n.height }
      : { x: d, y: a, width: n.width, height: n.height };
    nodes.set(n.id, { rect, depth: n.depth });
  }
  for (const link of model.links) {
    const parent = model.byId.get(link.source)!;
    const child = model.byId.get(link.target)!;
    const p = nodes.get(parent.id)!.rect;
    const c = nodes.get(child.id)!.rect;
    const pb = round2(breadthOf(parent));
    const cb = round2(breadthOf(child));
    const pFar = round2(TB ? p.y + p.height : p.x + p.width);
    const cNear = TB ? c.y : c.x;
    const bus = round2(
      bandStart[parent.depth]! +
        band[parent.depth]! +
        (labelSize ? 24 : gap / 2),
    );
    const pt = (b: number, d: number): TreePoint =>
      TB ? { x: b, y: d } : { x: d, y: b };
    // Within a pixel of each other: one straight segment on the parent's stem line, which every
    // sibling's link shares (never a second line beside it).
    const points =
      Math.abs(pb - cb) <= 1
        ? [pt(pb, pFar), pt(pb, cNear)]
        : [pt(pb, pFar), pt(pb, bus), pt(cb, bus), pt(cb, cNear)];
    links.set(link.id, {
      points,
      curve: false,
      sourceSide: TB ? "bottom" : "right",
      targetSide: TB ? "top" : "left",
    });
  }
  return { nodes, links, bands };
}

// ── Radial ───────────────────────────────────────────────────────────────────────────

/** Wedges start at 12 o'clock and run clockwise (y grows down, so a growing angle is clockwise). */
const START = -Math.PI / 2;
const TAU = 2 * Math.PI;

/** Each node's angle (radians, unnormalised): the middle of its leaf-weighted wedge. */
export function radialAngles(model: TreeModel): Map<string, number> {
  const weight = new Map<string, number>();
  for (let k = model.nodes.length - 1; k >= 0; k--) {
    const n = model.nodes[k]!;
    weight.set(
      n.id,
      n.children.length
        ? n.children.reduce((sum, c) => sum + weight.get(c.id)!, 0)
        : 1,
    );
  }
  const angles = new Map<string, number>();
  const wedge = new Map<string, [number, number]>();
  const split = (list: TreeModelNode[], a0: number, a1: number) => {
    const total = list.reduce((sum, n) => sum + weight.get(n.id)!, 0);
    let at = a0;
    for (const n of list) {
      const span = ((a1 - a0) * weight.get(n.id)!) / total;
      angles.set(n.id, at + span / 2);
      wedge.set(n.id, [at, at + span]);
      at += span;
    }
  };
  const single = model.roots.length === 1 ? model.roots[0]! : undefined;
  if (single) {
    angles.set(single.id, 0);
    split(single.children, START, START + TAU);
  } else split(model.roots, START, START + TAU);
  for (const n of model.nodes) {
    if (n === single) continue;
    const [a0, a1] = wedge.get(n.id)!;
    split(n.children, a0, a1);
  }
  return angles;
}

const toDegrees = (radians: number) => {
  const deg = ((((radians * 180) / Math.PI) % 360) + 360) % 360;
  return deg >= 360 ? 0 : deg;
};

type Card = { cx: number; cy: number; hw: number; hh: number };

/** Radii (open interval) at which a card of half size (hw, hh) on the ray `u` overlaps `c` + gap. */
function blockedRadii(
  u: TreePoint,
  hw: number,
  hh: number,
  c: Card,
  gap: number,
): [number, number] | undefined {
  const axis = (
    dir: number,
    centre: number,
    reach: number,
  ): [number, number] | undefined => {
    if (Math.abs(dir) < 1e-12)
      return Math.abs(centre) < reach ? [-Infinity, Infinity] : undefined;
    const a = (centre - reach) / dir;
    const b = (centre + reach) / dir;
    return a < b ? [a, b] : [b, a];
  };
  const x = axis(u.x, c.cx, hw + c.hw + gap);
  const y = axis(u.y, c.cy, hh + c.hh + gap);
  if (!x || !y) return undefined;
  const lo = Math.max(x[0], y[0]);
  const hi = Math.min(x[1], y[1]);
  return lo < hi ? [lo, hi] : undefined;
}

/** The smallest whole radius ≥ `lower` outside every open interval. */
function firstFree(lower: number, intervals: Array<[number, number]>): number {
  // Each step skips only blocked whole radii, so the fixed point is the smallest free one;
  // sorting by start only makes it converge in fewer passes.
  intervals.sort((a, b) => a[0] - b[0]);
  let r = Math.ceil(lower);
  for (let changed = true; changed;) {
    changed = false;
    for (const [lo, hi] of intervals)
      if (lo < r && r < hi) {
        r = Math.ceil(hi);
        changed = true;
      }
  }
  return r;
}

/** `angles` (radians, clockwise from +x) default to the leaf-weighted wedges. */
export function placeRadial(
  model: TreeModel,
  angles: ReadonlyMap<string, number> = radialAngles(model),
): TreePlacement {
  return radialPlacement(model, angles);
}

/**
 * Tests only, never re-exported by tree.ts: `placeRadial` with every ring started at a fallback
 * step — `pairs` (every same-ring pair's exact need, then the exact inner intervals again) or
 * `reach` (clear by construction) — so both steps are covered although real inputs rarely reach
 * them.
 */
export const __internal = {
  placeRadialWithFallback: (
    model: TreeModel,
    fallback: "pairs" | "reach",
  ): TreePlacement => radialPlacement(model, radialAngles(model), fallback),
};

function radialPlacement(
  model: TreeModel,
  angles: ReadonlyMap<string, number>,
  fallback?: "pairs" | "reach",
): TreePlacement {
  const nodes = new Map<string, TreeNodeGeometry>();
  const links = new Map<string, TreeLinkRoute>();
  if (model.nodes.length === 0)
    return { nodes, links, center: { x: 0, y: 0 }, rings: [], angles };
  const single = model.roots.length === 1;
  const byDepth: TreeModelNode[][] = [];
  for (const n of model.nodes) (byDepth[n.depth] ??= []).push(n);
  const halfDiag = (n: TreeModelNode) => Math.hypot(n.width, n.height) / 2;
  let maxHalfDiag = 0;
  for (const n of model.nodes) maxHalfDiag = Math.max(maxHalfDiag, halfDiag(n));
  const GAP = K.RADIAL_GAP;
  const ringStep = model.links.reduce<number>(
    (max, link) =>
      Math.max(
        max,
        link.label ? Math.max(link.label.width, link.label.height) + 80 : 0,
      ),
    K.RING_STEP_MIN,
  );
  const rings: number[] = [];
  const placed: Card[][] = [];
  const unit = (n: TreeModelNode) => {
    const a = angles.get(n.id)!;
    return { x: Math.cos(a), y: Math.sin(a) };
  };
  const cardsAt = (ring: TreeModelNode[], r: number): Card[] =>
    ring.map((n) => {
      const u = unit(n);
      return { cx: r * u.x, cy: r * u.y, hw: n.width / 2, hh: n.height / 2 };
    });
  const overlapping = (a: Card, b: Card) =>
    Math.abs(a.cx - b.cx) < a.hw + b.hw + GAP &&
    Math.abs(a.cy - b.cy) < a.hh + b.hh + GAP;
  /** Whether no two cards of the ring come within GAP (sweep along x). */
  const ringClear = (cards: Card[]) => {
    const sorted = [...cards].sort((a, b) => a.cx - a.hw - (b.cx - b.hw));
    for (let i = 0; i < sorted.length; i++)
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i]!;
        const b = sorted[j]!;
        if (b.cx - b.hw >= a.cx + a.hw + GAP) break;
        if (overlapping(a, b)) return false;
      }
    return true;
  };
  /** The radius from which two cards of one ring never come within GAP. */
  const pairNeed = (a: TreeModelNode, b: TreeModelNode) => {
    const ua = unit(a);
    const ub = unit(b);
    const dx = Math.abs(ub.x - ua.x);
    const dy = Math.abs(ub.y - ua.y);
    const need = Math.min(
      dx > 1e-12 ? ((a.width + b.width) / 2 + GAP) / dx : Infinity,
      dy > 1e-12 ? ((a.height + b.height) / 2 + GAP) / dy : Infinity,
    );
    return Number.isFinite(need) ? need : 0;
  };
  for (let d = 0; d < byDepth.length; d++) {
    const ring = byDepth[d] ?? [];
    if (d === 0 && single) {
      rings.push(0);
      placed.push(cardsAt(ring, 0));
      continue;
    }
    let lower = d === 0 ? ringStep : rings[d - 1]! + ringStep;
    const sorted = [...ring].sort(
      (a, b) => angles.get(a.id)! - angles.get(b.id)!,
    );
    const m = sorted.length;
    const window = Math.min(m - 1, 16);
    for (let i = 0; i < m; i++)
      for (let j = 1; j <= window; j++)
        lower = Math.max(lower, pairNeed(sorted[i]!, sorted[(i + j) % m]!));
    const blocked: Array<[number, number]> = [];
    let ringReach = 0;
    for (const n of ring) ringReach = Math.max(ringReach, halfDiag(n));
    for (const n of ring) {
      const u = unit(n);
      for (let k = d - 1; k >= 0; k--) {
        // Inner rings only grow inwards from here: once out of reach, all further ones are.
        if (rings[k]! + maxHalfDiag + 1.5 * GAP <= lower - halfDiag(n)) break;
        for (const c of placed[k]!) {
          const iv = blockedRadii(u, n.width / 2, n.height / 2, c, GAP);
          if (iv && iv[1] > lower) blocked.push(iv);
        }
      }
    }
    /** Whether the ring at radius `radius` keeps GAP from itself and every inner card. */
    const fits = (radius: number) => {
      const mine = cardsAt(ring, radius);
      if (!ringClear(mine)) return false;
      for (let k = d - 1; k >= 0; k--) {
        if (rings[k]! + maxHalfDiag + 1.5 * GAP <= radius - ringReach) break;
        for (const c of placed[k]!)
          for (const n of mine) if (overlapping(n, c)) return false;
      }
      return true;
    };
    let r = fallback ? NaN : firstFree(lower, blocked);
    if (!(r >= 0) || !fits(r)) {
      // Every same-ring pair's exact need, then the exact inner intervals from there (`blocked`
      // holds every interval reaching past `lower`, so every one reaching past `need`).
      let need = lower;
      for (let i = 0; i < m; i++)
        for (let j = i + 1; j < m; j++)
          need = Math.max(need, pairNeed(sorted[i]!, sorted[j]!));
      r = fallback === "reach" ? NaN : firstFree(need, blocked);
      if (!(r >= 0) || !fits(r)) {
        // Clear by construction: same-ring pairs clear from `need` on; inner cards end within
        // rings[d - 1] + maxHalfDiag and this ring's start at r − ringReach, so they are at least
        // GAP·√2 apart in a straight line, hence GAP apart along one axis at least.
        const inner =
          d === 0
            ? 0
            : rings[d - 1]! + maxHalfDiag + ringReach + GAP * Math.SQRT2;
        r = Math.ceil(Math.max(need, inner));
      }
    }
    rings.push(r);
    placed.push(cardsAt(ring, r));
  }

  const centres = new Map<string, TreePoint>();
  for (const n of model.nodes) {
    const u = unit(n);
    const r = rings[n.depth]!;
    centres.set(n.id, { x: r * u.x, y: r * u.y });
  }
  const build = (shift: TreePoint) => {
    nodes.clear();
    links.clear();
    for (const n of model.nodes) {
      const c = centres.get(n.id)!;
      nodes.set(n.id, {
        rect: {
          x: round2(c.x + shift.x - n.width / 2),
          y: round2(c.y + shift.y - n.height / 2),
          width: n.width,
          height: n.height,
        },
        depth: n.depth,
        polar: {
          angle: single && n.depth === 0 ? 0 : toDegrees(angles.get(n.id)!),
          radius: rings[n.depth]!,
        },
      });
    }
    // d3's `linkRadial` shape between card boundaries: out along the parent's angle to the
    // ring half-way, across, and in along the child's angle, so the swing between angles runs
    // in the gap between the two rings rather than through them.
    const polar = (angle: number, radius: number) => ({
      x: shift.x + radius * Math.cos(angle),
      y: shift.y + radius * Math.sin(angle),
    });
    for (const link of model.links) {
      const parent = model.byId.get(link.source)!;
      const child = model.byId.get(link.target)!;
      const p = nodes.get(parent.id)!.rect;
      const c = nodes.get(child.id)!.rect;
      const pc = centreOf(p);
      const cc = centreOf(c);
      const mid = (rings[parent.depth]! + rings[child.depth]!) / 2;
      const c2 = polar(angles.get(child.id)!, mid);
      const end = boundaryPoint(c, { x: c2.x - cc.x, y: c2.y - cc.y });
      let start: TreePoint;
      let c1: TreePoint;
      if (single && parent.depth === 0) {
        start = boundaryPoint(p, { x: cc.x - pc.x, y: cc.y - pc.y });
        c1 = { x: (start.x + c2.x) / 2, y: (start.y + c2.y) / 2 };
      } else {
        c1 = polar(angles.get(parent.id)!, mid);
        start = boundaryPoint(p, { x: c1.x - pc.x, y: c1.y - pc.y });
      }
      const original = [
        start,
        { x: round2(c1.x), y: round2(c1.y) },
        { x: round2(c2.x), y: round2(c2.y) },
        end,
      ];
      const originalSamples = sampleCubic(original);
      if (
        !curveReenters(originalSamples, p) &&
        !curveReenters(originalSamples, c)
      ) {
        links.set(link.id, { points: original, curve: true });
        continue;
      }
      // A midpoint ring can sit inside a wide or tall card. Keep both cubic controls
      // outside their endpoint cards, then lengthen only an end that would re-enter.
      const sourceRay = { x: start.x - pc.x, y: start.y - pc.y };
      const targetRay = { x: end.x - cc.x, y: end.y - cc.y };
      const sourceLength = Math.hypot(sourceRay.x, sourceRay.y) || 1;
      const targetLength = Math.hypot(targetRay.x, targetRay.y) || 1;
      const sourceUnit = {
        x: sourceRay.x / sourceLength,
        y: sourceRay.y / sourceLength,
      };
      const targetUnit = {
        x: targetRay.x / targetLength,
        y: targetRay.y / targetLength,
      };
      let sourceRun = Math.max(
        16,
        (c1.x - start.x) * sourceUnit.x + (c1.y - start.y) * sourceUnit.y,
      );
      let targetRun = Math.max(
        16,
        (c2.x - end.x) * targetUnit.x + (c2.y - end.y) * targetUnit.y,
      );
      let points: TreePoint[] = [];
      for (let attempt = 0; attempt < 9; attempt++) {
        points = [
          start,
          {
            x: round2(start.x + sourceUnit.x * sourceRun),
            y: round2(start.y + sourceUnit.y * sourceRun),
          },
          {
            x: round2(end.x + targetUnit.x * targetRun),
            y: round2(end.y + targetUnit.y * targetRun),
          },
          end,
        ];
        const samples = sampleCubic(points);
        const sourceHit = curveReenters(samples, p);
        const targetHit = curveReenters(samples, c);
        if (!sourceHit && !targetHit) break;
        if (sourceHit) sourceRun *= 1.5;
        if (targetHit) targetRun *= 1.5;
      }
      // Do not exchange endpoint clearance for a new crossing of an unrelated card.
      // Dense radial trees retain their existing route if this local correction cannot fit.
      const samples = sampleCubic(points);
      const bounds = cubicBounds(points);
      for (const [id, geometry] of nodes) {
        if (
          id === parent.id ||
          id === child.id ||
          !rectsOverlap(bounds, geometry.rect)
        )
          continue;
        if (
          polylineHitsRect(samples, geometry.rect) &&
          !polylineHitsRect(originalSamples, geometry.rect)
        ) {
          points = original;
          break;
        }
      }
      links.set(link.id, { points, curve: true });
    }
  };
  // The page starts PAGE_PAD before the leftmost / topmost card or link curve.
  let minX = Infinity;
  let minY = Infinity;
  for (const n of model.nodes) {
    const c = centres.get(n.id)!;
    minX = Math.min(minX, c.x - n.width / 2);
    minY = Math.min(minY, c.y - n.height / 2);
  }
  const shift = {
    x: Math.ceil(K.PAGE_PAD - minX),
    y: Math.ceil(K.PAGE_PAD - minY),
  };
  build(shift);
  let lowX = Infinity;
  let lowY = Infinity;
  for (const l of links.values()) {
    const b = cubicBounds(l.points);
    lowX = Math.min(lowX, b.x);
    lowY = Math.min(lowY, b.y);
  }
  if (lowX < K.PAGE_PAD || lowY < K.PAGE_PAD) {
    shift.x += Math.max(0, Math.ceil(K.PAGE_PAD - lowX));
    shift.y += Math.max(0, Math.ceil(K.PAGE_PAD - lowY));
    build(shift);
  }
  return { nodes, links, center: { ...shift }, rings, angles };
}
