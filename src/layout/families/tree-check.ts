/**
 * DG-96 P2 — `checkTreeGeometry`: what a laid-out tree must satisfy, as a list of issues. Pure
 * and React-free; the family's tests and later the dev spec-check and the starters' acceptance
 * read it. It trusts nothing the layout says about itself: hierarchy, sibling order and link ends
 * come from the scene.
 *
 * Errors:
 * - `missing-geometry`: a scene node without a card, a link or cross edge without a route;
 *   `depth-mismatch`: a card's `depth` is not the scene's;
 * - `card-overlap`: two cards overlap; `out-of-bounds`: a card, link, curve or label outside
 *   `size` (or below 0);
 * - `cross-reenters-card`: a cross route that passes back through its own source or target card
 *   beyond its attachment point (radial: `curveReenters`; tidy: any part of the route, its end
 *   runs included, inside the card shrunk by half a pixel; the routers never produce one);
 * - `bad-endpoint`: a link or cross route that does not start on its source card's boundary (tidy:
 *   on `sourceSide`, the side facing the next layer) or end on its target's, or a cross route
 *   that is not a `1 + 3k` point spline (radial: k = 1); `bad-link`: a `tree/link` whose source
 *   is not its target's parent;
 * - tidy links: `non-orthogonal` (a diagonal segment) and `link-crosses-card` (a segment through
 *   any card's interior, its own included); tidy cross routes: `non-orthogonal` (a segment that is
 *   neither a straight axis-aligned run nor a rounded quarter turn: handles axis-aligned on the two
 *   axes, inside the square the corner spans, at most `CORNER_RADIUS` on each axis);
 * - `depth-order`: a child not past its parent along the depth axis (tidy) or not on a larger
 *   ring (radial); `ring-mismatch`: a radial card whose centre is not `center` + its polar
 *   position, or whose radius is not `rings[depth]`;
 * - `sibling-order`: siblings not in `sibling` order (tidy: along the breadth axis; radial:
 *   clockwise from the first);
 * - tidy only: `layer-misaligned` (the cards of one depth do not share one near edge — TB: top,
 *   LR: left — or two depths' bands overlap) and `parent-not-centred` (a parent more than 1 px off the midpoint of
 *   its first and last child).
 *
 * Every link and cross route is checked against the drawing's bounds on its own, whatever its
 * endpoints: a curve (`curve: true` with four points) by its exact `cubicBounds`, a cross route by
 * the `cubicBounds` of each segment (`splineBounds`), anything else by its points.
 *
 * Warnings: `link-crosses-card` for a radial link, `cross-crosses-card` (a cross route through a
 * card it does not join), `cross-coincides` (a cross route drawn over a link or another cross
 * link: radial, half of its inner samples within `COINCIDE_TOL` of it; tidy, half of its length,
 * or one of its straight runs on another cross link's track, within `COINCIDE_TOL` of a parallel
 * run of it for more than `RUN_GAP`),
 * `cross-oblique-end` (a cross route whose tangent over its first or last `CROSS_APPROACH` px of
 * arc length leaves or enters the card more than `CROSS_END_ANGLE` off the side's normal, or
 * inside the card, or, tidy, whose last straight run is shorter than `CROSS_APPROACH`: the
 * arrowhead would tilt or hide; `crossEndClean`), `cross-loops` (a cross route that crosses
 * itself: `curveLoops`),
 * `cross-on-stem` (a cross end within `STEM_CLEAR` of a point where a parent → child link
 * attaches to the same card), `cross-hugs-link` (a stretch of a cross route longer than `HUG_LEN`
 * running within `HUG_TOL` of a parent → child link: `longestHug` on a radial curve,
 * `nearStretch` on a tidy route), `label-overlap` (a cross label on a card or another label), `cross-grows-drawing`
 * (tidy: the drawing extends more than `CROSS_MARGIN` past the cards), `tight-gap`
 * (two neighbouring cards closer than the family's spacing).
 *
 * Errors also: `label-too-wide` (a cross label's widest line, measured with `measure`, the
 * estimate by default, is wider than its box) and `label-too-tall` (a box taller than
 * `CROSS_MARGIN`).
 *
 * Info: `label-truncated` (a label, tidy or radial, with text cut off: lines dropped or a line
 * cut with an ellipsis, the last resort when no whole wrap fits inside `CROSS_MARGIN`), `label-over-link` (a tidy label on a parent → child link, which renderers draw under the
 * label's opaque pill; the router tries every placement clear of tree links first), `cross-bent` (a radial cross curve bent off the straight line to clear cards),
 * `cross-tracks-tight` (tidy: two parallel cross runs side by side closer than `TRACK_GAP`, a
 * channel with more tracks than fit at the preferred spacing), `layout-size` (counts and the
 * drawing size).
 */
import {
  TREE_CROSS_TYPE,
  TREE_LINK_TYPE,
  TREE_NODE_TYPE,
} from "../../spec/flow-spec/tree";
import type {
  TreeLayout,
  TreePoint,
  TreeRect,
  TreeSide,
} from "../../spec/flow-spec/tree-layout";
import {
  TREE_METRICS,
  estimateTreeMeasure,
  type TreeTextMeasure,
  centreOf,
  crossLabelText,
  cubicAt,
  cubicBounds,
  curveHugs,
  crossEndClean,
  curveLoops,
  curveReenters,
  denseCubic,
  isAxisRun,
  linkAttachments,
  nearStretch,
  nearestDistance,
  polylineHitsRect,
  polylineLength,
  rectsOverlap,
  routePolyline,
  routesCoincide,
  sampleCubic,
  splineBounds,
  splinePolyline,
  splineSegments,
  TreeGrid,
  type TreePolyline,
} from "./tree-model";

const K = TREE_METRICS;

export type TreeGeometryIssueCode =
  | "missing-geometry"
  | "depth-mismatch"
  | "card-overlap"
  | "out-of-bounds"
  | "bad-endpoint"
  | "bad-link"
  | "non-orthogonal"
  | "link-crosses-card"
  | "depth-order"
  | "ring-mismatch"
  | "sibling-order"
  | "layer-misaligned"
  | "parent-not-centred"
  | "cross-crosses-card"
  | "cross-coincides"
  | "cross-reenters-card"
  | "cross-on-stem"
  | "cross-oblique-end"
  | "cross-loops"
  | "cross-hugs-link"
  | "label-overlap"
  | "label-over-link"
  | "label-truncated"
  | "label-too-wide"
  | "label-too-tall"
  | "tight-gap"
  | "cross-bent"
  | "cross-tracks-tight"
  | "cross-grows-drawing"
  | "layout-size";

export interface TreeGeometryIssue {
  code: TreeGeometryIssueCode;
  severity: "error" | "warning" | "info";
  /** The scene ids involved (nodes, edges). */
  ids: string[];
  message: string;
}

/** The compiled scene (a `FlowSpec` or the React Flow scene fits). */
export interface TreeCheckScene {
  nodes: readonly { id: string; type?: string; data?: unknown }[];
  edges: readonly {
    id: string;
    source: string;
    target: string;
    type?: string;
    data?: unknown;
  }[];
}

const TOL = 0.5;

/** An order-independent key of a pair of ids (the two sorted). */
const pairKey = (p: string, q: string) =>
  p < q ? `${p}\u0000${q}` : `${q}\u0000${p}`;

function onSide(p: TreePoint, r: TreeRect, side: TreeSide): boolean {
  const inX = p.x >= r.x - TOL && p.x <= r.x + r.width + TOL;
  const inY = p.y >= r.y - TOL && p.y <= r.y + r.height + TOL;
  switch (side) {
    case "top":
      return Math.abs(p.y - r.y) <= TOL && inX;
    case "bottom":
      return Math.abs(p.y - (r.y + r.height)) <= TOL && inX;
    case "left":
      return Math.abs(p.x - r.x) <= TOL && inY;
    case "right":
      return Math.abs(p.x - (r.x + r.width)) <= TOL && inY;
  }
}

const onBoundary = (p: TreePoint, r: TreeRect) =>
  (["top", "bottom", "left", "right"] as const).some((s) => onSide(p, r, s));

/** Clear space between two rects (negative when they overlap on both axes). */
const gapBetween = (a: TreeRect, b: TreeRect) =>
  Math.max(
    b.x - (a.x + a.width),
    a.x - (b.x + b.width),
    b.y - (a.y + a.height),
    a.y - (b.y + b.height),
  );

const inside = (r: TreeRect, size: TreeLayout["size"]) =>
  r.x >= -TOL &&
  r.y >= -TOL &&
  r.x + r.width <= size.width + TOL &&
  r.y + r.height <= size.height + TOL;

/** Pairs of rects within `reach` of each other (through `grid`, which files `items` by index). */
function nearPairs(
  items: readonly { id: string; rect: TreeRect }[],
  grid: TreeGrid,
  reach: number,
): Array<[{ id: string; rect: TreeRect }, { id: string; rect: TreeRect }]> {
  const pairs: Array<
    [{ id: string; rect: TreeRect }, { id: string; rect: TreeRect }]
  > = [];
  items.forEach((a, i) => {
    for (const j of grid.near(a.rect, reach).sort((p, q) => p - q)) {
      const b = items[j]!;
      if (j > i && rectsOverlap(a.rect, b.rect, reach / 2)) pairs.push([a, b]);
    }
  });
  return pairs;
}

/** The box of a route: a curve's exact `cubicBounds`, otherwise its points'. */
function routeBounds(route: {
  points: readonly TreePoint[];
  curve?: boolean;
}): TreeRect | undefined {
  const pts = route.points;
  if (pts.length === 0) return undefined;
  if (route.curve && pts.length === 4) return cubicBounds(pts);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Whether p→q runs along one axis (and is not a point). */
const axisStep = (p: TreePoint, q: TreePoint): "x" | "y" | undefined =>
  p.y === q.y && p.x !== q.x
    ? "x"
    : p.x === q.x && p.y !== q.y
      ? "y"
      : undefined;

/**
 * Tidy: every segment a straight axis-aligned run or a rounded quarter turn: its handles
 * axis-aligned on the two axes, both inside the square the corner spans, and the corner at most
 * `CORNER_RADIUS` on each axis with equal spans (0.1 px for rounding).
 */
const orthogonalSpline = (segments: readonly TreePoint[][]) =>
  segments.every((seg) => {
    if (isAxisRun(seg)) return true;
    const [p0, p1, p2, p3] = seg as [
      TreePoint,
      TreePoint,
      TreePoint,
      TreePoint,
    ];
    const h1 = axisStep(p0, p1);
    const h2 = axisStep(p2, p3);
    if (h1 === undefined || h2 === undefined || h1 === h2) return false;
    const sx = Math.abs(p3.x - p0.x);
    const sy = Math.abs(p3.y - p0.y);
    if (
      sx > K.CORNER_RADIUS + 0.05 ||
      sy > K.CORNER_RADIUS + 0.05 ||
      Math.abs(sx - sy) > 0.1
    )
      return false;
    const inSquare = (q: TreePoint) =>
      q.x >= Math.min(p0.x, p3.x) - 0.01 &&
      q.x <= Math.max(p0.x, p3.x) + 0.01 &&
      q.y >= Math.min(p0.y, p3.y) - 0.01 &&
      q.y <= Math.max(p0.y, p3.y) + 0.01;
    return inSquare(p1) && inSquare(p2);
  });

type NodeInfo = { parent?: string; depth: number; sibling: number };

export function checkTreeGeometry(
  result: TreeLayout | { tree: TreeLayout },
  scene: TreeCheckScene,
  measure: TreeTextMeasure = estimateTreeMeasure,
): TreeGeometryIssue[] {
  const layout = "tree" in result ? result.tree : result;
  const issues: TreeGeometryIssue[] = [];
  const add = (
    severity: TreeGeometryIssue["severity"],
    code: TreeGeometryIssueCode,
    ids: string[],
    message: string,
  ) => issues.push({ code, severity, ids, message });
  const tidy = layout.variant === "tidy";
  const TB = layout.direction === "TB";

  const info = new Map<string, NodeInfo>();
  for (const n of scene.nodes)
    if (n.type === TREE_NODE_TYPE) {
      const d = (n.data ?? {}) as Partial<NodeInfo>;
      info.set(n.id, {
        parent: d.parent,
        depth: d.depth ?? 0,
        sibling: d.sibling ?? 0,
      });
    }
  const geo = new Map(layout.nodes.map((n) => [n.id, n]));
  const cards: { id: string; rect: TreeRect }[] = [];
  for (const [id, data] of info) {
    const g = geo.get(id);
    if (!g) {
      add("error", "missing-geometry", [id], `node ${id} has no card`);
      continue;
    }
    cards.push({ id, rect: g.rect });
    if (g.depth !== data.depth)
      add(
        "error",
        "depth-mismatch",
        [id],
        `${id} is at depth ${g.depth}, the scene says ${data.depth}`,
      );
    if (!inside(g.rect, layout.size))
      add("error", "out-of-bounds", [id], `${id} lies outside the drawing`);
  }
  const rectOf = (id: string) => geo.get(id)?.rect;
  const grid = new TreeGrid();
  cards.forEach((c, k) => grid.insert(k, c.rect));
  /** The cards a polyline could pass within `slack` of, in scene order. */
  const cardsNear = (points: readonly TreePoint[], slack = 0) =>
    grid
      .nearPolyline(points, slack)
      .sort((p, q) => p - q)
      .map((k) => cards[k]!);

  // Cards: overlaps and gaps.
  const spacing = tidy ? K.SIBLING_GAP : K.RADIAL_GAP;
  for (const [a, b] of nearPairs(cards, grid, spacing)) {
    const gap = gapBetween(a.rect, b.rect);
    if (gap < -TOL)
      add("error", "card-overlap", [a.id, b.id], `${a.id} overlaps ${b.id}`);
    else if (gap < spacing - 1) {
      // Tidy: only neighbours across the breadth axis in one layer have a spacing to keep.
      const sameLayer =
        !tidy || info.get(a.id)?.depth === info.get(b.id)?.depth;
      if (sameLayer)
        add(
          "warning",
          "tight-gap",
          [a.id, b.id],
          `${a.id} and ${b.id} are ${gap.toFixed(1)} px apart (spacing ${spacing})`,
        );
    }
  }

  // Parent → child links.
  const linkRoutes = new Map(layout.links.map((l) => [l.id, l]));
  for (const edge of scene.edges) {
    if (edge.type !== TREE_LINK_TYPE) continue;
    const route = linkRoutes.get(edge.id);
    if (!route) {
      add(
        "error",
        "missing-geometry",
        [edge.id],
        `link ${edge.id} has no route`,
      );
      continue;
    }
    if (info.get(edge.target)?.parent !== edge.source)
      add(
        "error",
        "bad-link",
        [edge.id],
        `${edge.id} does not join ${edge.target} to its parent`,
      );
    const p = rectOf(edge.source);
    const c = rectOf(edge.target);
    if (!p || !c) continue;
    const pts = route.points;
    const first = pts[0];
    const last = pts[pts.length - 1];
    // Bounds on their own, whatever the endpoints say (`routeBounds`).
    const bounds = routeBounds(route);
    if (bounds && !inside(bounds, layout.size))
      add("error", "out-of-bounds", [edge.id], `${edge.id} leaves the drawing`);
    if (tidy) {
      const sourceSide: TreeSide = TB ? "bottom" : "right";
      const targetSide: TreeSide = TB ? "top" : "left";
      if (
        route.curve ||
        route.sourceSide !== sourceSide ||
        route.targetSide !== targetSide ||
        !first ||
        !last ||
        !onSide(first, p, sourceSide) ||
        !onSide(last, c, targetSide)
      )
        add(
          "error",
          "bad-endpoint",
          [edge.id],
          `${edge.id} must run from ${edge.source}'s ${sourceSide} to ${edge.target}'s ${targetSide}`,
        );
      if (
        pts.some(
          (q, k) => k > 0 && q.x !== pts[k - 1]!.x && q.y !== pts[k - 1]!.y,
        )
      )
        add(
          "error",
          "non-orthogonal",
          [edge.id],
          `${edge.id} has a diagonal segment`,
        );
      for (const card of cardsNear(pts))
        if (polylineHitsRect(pts, card.rect))
          add(
            "error",
            "link-crosses-card",
            [edge.id, card.id],
            `${edge.id} runs through ${card.id}`,
          );
    } else {
      if (
        !route.curve ||
        pts.length !== 4 ||
        !onBoundary(first!, p) ||
        !onBoundary(last!, c)
      )
        add(
          "error",
          "bad-endpoint",
          [edge.id],
          `${edge.id} must be a cubic from ${edge.source}'s boundary to ${edge.target}'s`,
        );
      else {
        const samples = sampleCubic(pts);
        for (const card of cardsNear(samples))
          if (
            card.id !== edge.source &&
            card.id !== edge.target &&
            polylineHitsRect(samples, card.rect)
          )
            add(
              "warning",
              "link-crosses-card",
              [edge.id, card.id],
              `${edge.id} runs through ${card.id}`,
            );
      }
    }
  }

  // Depth order, rings, layers.
  for (const [id, data] of info) {
    if (data.parent === undefined) continue;
    const p = geo.get(data.parent);
    const c = geo.get(id);
    if (!p || !c) continue;
    const deeper = tidy
      ? TB
        ? c.rect.y >= p.rect.y + p.rect.height - TOL
        : c.rect.x >= p.rect.x + p.rect.width - TOL
      : (c.polar?.radius ?? 0) > (p.polar?.radius ?? 0);
    if (!deeper)
      add(
        "error",
        "depth-order",
        [data.parent, id],
        `${id} is not past its parent ${data.parent} along the depth axis`,
      );
  }
  if (!tidy) {
    const center = layout.center;
    const rings = layout.rings ?? [];
    for (const g of layout.nodes) {
      const centre = centreOf(g.rect);
      const polar = g.polar;
      const ok =
        center !== undefined &&
        polar !== undefined &&
        Math.abs(polar.radius - (rings[g.depth] ?? NaN)) <= TOL &&
        Math.hypot(
          centre.x -
            (center.x + polar.radius * Math.cos((polar.angle * Math.PI) / 180)),
          centre.y -
            (center.y + polar.radius * Math.sin((polar.angle * Math.PI) / 180)),
        ) <= 1;
      if (!ok)
        add(
          "error",
          "ring-mismatch",
          [g.id],
          `${g.id} is not on ring ${g.depth} at its polar position`,
        );
    }
  }

  // Siblings, layers, centring.
  const families = new Map<string, string[]>();
  for (const [id, data] of info) {
    const key = data.parent ?? "";
    (families.get(key) ?? families.set(key, []).get(key)!).push(id);
  }
  const breadthOf = (id: string) => {
    const c = centreOf(rectOf(id)!);
    return TB ? c.x : c.y;
  };
  for (const [parent, ids] of families) {
    const kids = ids
      .filter((id) => geo.has(id))
      .sort((a, b) => info.get(a)!.sibling - info.get(b)!.sibling);
    if (kids.length === 0) continue;
    let ordered = true;
    if (tidy)
      ordered = kids.every(
        (id, k) => k === 0 || breadthOf(id) > breadthOf(kids[k - 1]!),
      );
    else {
      const a0 = geo.get(kids[0]!)!.polar?.angle ?? 0;
      const rel = kids.map(
        (id) => ((((geo.get(id)!.polar?.angle ?? 0) - a0) % 360) + 360) % 360,
      );
      ordered = rel.every((r, k) => k === 0 || r > rel[k - 1]!);
    }
    if (!ordered)
      add(
        "error",
        "sibling-order",
        kids,
        `the children of ${parent || "the forest"} are out of sibling order`,
      );
    if (tidy && parent && geo.has(parent)) {
      const mid = (breadthOf(kids[0]!) + breadthOf(kids[kids.length - 1]!)) / 2;
      if (Math.abs(breadthOf(parent) - mid) > 1)
        add(
          "error",
          "parent-not-centred",
          [parent],
          `${parent} is ${(breadthOf(parent) - mid).toFixed(1)} px off its children's midpoint`,
        );
    }
  }
  if (tidy) {
    const layers: Array<{
      edge: number;
      near: number;
      far: number;
      ids: string[];
    }> = [];
    for (const g of layout.nodes) {
      const near = TB ? g.rect.y : g.rect.x;
      const far = near + (TB ? g.rect.height : g.rect.width);
      const layer = (layers[g.depth] ??= {
        edge: near,
        near,
        far,
        ids: [],
      });
      if (Math.abs(near - layer.edge) > TOL)
        add(
          "error",
          "layer-misaligned",
          [g.id],
          `${g.id} is off the near edge of depth ${g.depth}`,
        );
      layer.near = Math.min(layer.near, near);
      layer.far = Math.max(layer.far, far);
      layer.ids.push(g.id);
    }
    for (let d = 1; d < layers.length; d++) {
      const a = layers[d - 1];
      const b = layers[d];
      if (a && b && b.near < a.far + TOL)
        add(
          "error",
          "layer-misaligned",
          [...a.ids.slice(0, 1), ...b.ids.slice(0, 1)],
          `depth ${d} overlaps depth ${d - 1} along the depth axis`,
        );
    }
  }

  // Cross links.
  const crossRoutes = new Map(layout.cross.map((c) => [c.id, c]));
  const labels: { id: string; rect: TreeRect }[] = [];
  const drawn: { id: string; line: TreePolyline }[] = layout.links.map((l) => ({
    id: l.id,
    line: routePolyline(l),
  }));
  const treeLinks = drawn.length;
  const linkGrid = new TreeGrid();
  drawn.forEach((d, k) =>
    linkGrid.insertPolyline(
      k,
      d.line.points,
      Math.max(K.HUG_TOL, K.COINCIDE_TOL),
    ),
  );
  const linkEnds = new Map(
    scene.edges.filter((e) => e.type === TREE_LINK_TYPE).map((e) => [e.id, e]),
  );
  const attachments = linkAttachments(
    layout.links.flatMap((l) => {
      const e = linkEnds.get(l.id);
      return e
        ? [{ source: e.source, target: e.target, points: l.points }]
        : [];
    }),
  );
  /** Pairs of links already reported as `cross-coincides` (keyed by the two ids sorted). */
  const coincided = new Set<string>();
  /** Tidy: every straight cross run, for `cross-coincides` and `cross-tracks-tight`. */
  const straightRuns: Array<{
    id: string;
    horizontal: boolean;
    line: number;
    lo: number;
    hi: number;
  }> = [];
  for (const edge of scene.edges) {
    if (edge.type !== TREE_CROSS_TYPE) continue;
    const route = crossRoutes.get(edge.id);
    if (!route) {
      add(
        "error",
        "missing-geometry",
        [edge.id],
        `cross link ${edge.id} has no route`,
      );
      continue;
    }
    const a = rectOf(edge.source);
    const b = rectOf(edge.target);
    if (!a || !b) continue;
    const pts = route.points;
    if (pts.length > 0 && !inside(splineBounds(pts), layout.size))
      add("error", "out-of-bounds", [edge.id], `${edge.id} leaves the drawing`);
    const segments = splineSegments(pts);
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (
      segments.length === 0 ||
      (!tidy && segments.length !== 1) ||
      !onBoundary(first!, a) ||
      !onBoundary(last!, b)
    ) {
      add(
        "error",
        "bad-endpoint",
        [edge.id],
        tidy
          ? `${edge.id} must be a 1 + 3k point spline from ${edge.source}'s boundary to ${edge.target}'s`
          : `${edge.id} must be a cubic from ${edge.source}'s boundary to ${edge.target}'s`,
      );
      continue;
    }
    if (tidy && !orthogonalSpline(segments))
      add(
        "error",
        "non-orthogonal",
        [edge.id],
        `${edge.id} has a segment that is neither an axis-aligned run nor a rounded quarter turn`,
      );
    const line = splinePolyline(pts);
    for (const [id, p] of [
      [edge.source, first!],
      [edge.target, last!],
    ] as const) {
      const d = nearestDistance(p, attachments.get(id));
      if (d < K.STEM_CLEAR - TOL)
        add(
          "warning",
          "cross-on-stem",
          [edge.id, id],
          `${edge.id} ends ${d.toFixed(1)} px from where a link attaches to ${id} (clearance ${K.STEM_CLEAR} px)`,
        );
    }
    if (tidy) {
      for (const k of linkGrid
        .nearPolyline(line.points, K.HUG_TOL)
        .sort((p, q) => p - q)) {
        const other = drawn[k]!;
        if (nearStretch(line.points, other.line, K.HUG_TOL).longest > K.HUG_LEN)
          add(
            "warning",
            "cross-hugs-link",
            [edge.id, other.id],
            `${edge.id} runs along ${other.id}`,
          );
      }
    } else {
      const dense = denseCubic(pts);
      const curveBox = cubicBounds(pts);
      for (let k = 0; k < treeLinks; k++) {
        const other = drawn[k]!;
        if (
          rectsOverlap(curveBox, other.line.box, K.HUG_TOL) &&
          curveHugs(dense, other.line)
        )
          add(
            "warning",
            "cross-hugs-link",
            [edge.id, other.id],
            `${edge.id} runs along ${other.id}`,
          );
      }
    }
    for (const card of cardsNear(line.points))
      if (
        card.id !== edge.source &&
        card.id !== edge.target &&
        polylineHitsRect(line.points, card.rect)
      )
        add(
          "warning",
          "cross-crosses-card",
          [edge.id, card.id],
          `${edge.id} runs through ${card.id}`,
        );
    if (curveLoops(pts))
      add("warning", "cross-loops", [edge.id], `${edge.id} crosses itself`);
    for (const [id, end, atEnd] of [
      [edge.source, a, false],
      [edge.target, b, true],
    ] as const)
      if (!crossEndClean(pts, end, atEnd, tidy))
        add(
          "warning",
          "cross-oblique-end",
          [edge.id, id],
          `${edge.id} ${atEnd ? "enters" : "leaves"} ${id} off the side's normal (over ${K.CROSS_APPROACH} px, limit ${K.CROSS_END_ANGLE} degrees)`,
        );
    for (const [id, end] of [
      [edge.source, a],
      [edge.target, b],
    ] as const)
      if (
        tidy
          ? polylineHitsRect(line.points, end, -0.5)
          : curveReenters(line.points, end)
      )
        add(
          "error",
          "cross-reenters-card",
          [edge.id, id],
          `${edge.id} passes back through its own end ${id}`,
        );
    if (tidy) {
      const length = polylineLength(line.points);
      const near = [
        ...linkGrid
          .nearPolyline(line.points, K.COINCIDE_TOL)
          .sort((p, q) => p - q),
        ...drawn.slice(treeLinks).map((_, k) => treeLinks + k),
      ];
      for (const k of near) {
        const other = drawn[k]!;
        if (
          rectsOverlap(line.box, other.line.box, K.COINCIDE_TOL) &&
          nearStretch(line.points, other.line, K.COINCIDE_TOL).total >=
            length / 2
        ) {
          coincided.add(pairKey(edge.id, other.id));
          add(
            "warning",
            "cross-coincides",
            [edge.id, other.id],
            `${edge.id} is drawn over ${other.id}`,
          );
        }
      }
      for (const seg of segments)
        if (isAxisRun(seg)) {
          const horizontal = seg[0]!.y === seg[3]!.y && seg[0]!.x !== seg[3]!.x;
          const along = horizontal ? "x" : "y";
          const lo = Math.min(seg[0]![along], seg[3]![along]);
          const hi = Math.max(seg[0]![along], seg[3]![along]);
          if (hi > lo)
            straightRuns.push({
              id: edge.id,
              horizontal,
              line: horizontal ? seg[0]!.y : seg[0]!.x,
              lo,
              hi,
            });
        }
    } else {
      for (const other of drawn)
        if (routesCoincide(line, other.line))
          add(
            "warning",
            "cross-coincides",
            [edge.id, other.id],
            `${edge.id} is drawn over ${other.id}`,
          );
      const ca = centreOf(a);
      const cb = centreOf(b);
      const mid = cubicAt(pts, 0.5);
      const len = Math.hypot(cb.x - ca.x, cb.y - ca.y) || 1;
      const off =
        Math.abs(
          (cb.x - ca.x) * (ca.y - mid.y) - (ca.x - mid.x) * (cb.y - ca.y),
        ) / len;
      if (off > 1)
        add(
          "info",
          "cross-bent",
          [edge.id],
          `${edge.id} bends ${off.toFixed(0)} px to clear cards`,
        );
    }
    drawn.push({ id: edge.id, line });
    if (route.label) {
      const box = route.label.box;
      if (!inside(box, layout.size))
        add(
          "error",
          "out-of-bounds",
          [edge.id],
          `${edge.id}'s label leaves the drawing`,
        );
      // A label box is never narrower than its widest line nor taller than `CROSS_MARGIN`.
      const widest = Math.max(
        0,
        ...route.label.lines.map((l) => measure("label", l)),
      );
      if (widest > box.width + TOL)
        add(
          "error",
          "label-too-wide",
          [edge.id],
          `${edge.id}'s label text is ${widest.toFixed(0)} px wide in a ${box.width} px box`,
        );
      if (box.height > K.CROSS_MARGIN + TOL)
        add(
          "error",
          "label-too-tall",
          [edge.id],
          `${edge.id}'s label is ${box.height} px tall (at most ${K.CROSS_MARGIN} px)`,
        );
      for (const card of cards)
        if (rectsOverlap(box, card.rect))
          add(
            "warning",
            "label-overlap",
            [edge.id, card.id],
            `${edge.id}'s label covers ${card.id}`,
          );
      for (const other of labels)
        if (rectsOverlap(box, other.rect))
          add(
            "warning",
            "label-overlap",
            [edge.id, other.id],
            `${edge.id}'s label covers ${other.id}'s`,
          );
      if (tidy)
        for (const k of linkGrid
          .near(box, K.LABEL_LINE_CLEAR)
          .sort((p, q) => p - q))
          if (k < treeLinks && polylineHitsRect(drawn[k]!.line.points, box))
            add(
              "info",
              "label-over-link",
              [edge.id, drawn[k]!.id],
              `${edge.id}'s label sits over ${drawn[k]!.id} (drawn on its opaque pill)`,
            );
      const text = crossLabelText({
        type: edge.type,
        data: edge.data as Record<string, unknown> | undefined,
      });
      if (
        text !== undefined &&
        route.label.lines.join("").replace(/\s+/g, "") !==
          text.replace(/\s+/g, "")
      )
        add(
          "info",
          "label-truncated",
          [edge.id],
          `${edge.id}'s label is cut with an ellipsis: no whole wrap fits the room it may use`,
        );
      labels.push({ id: edge.id, rect: box });
    }
  }
  // Tidy: parallel cross runs on one track (`cross-coincides`, once per pair of links) or side by
  // side closer than the preferred track spacing (info). `runs` are in scene order of their links.
  const runOrder = new Map(layout.cross.map((c, k) => [c.id, k]));
  for (const horizontal of [true, false]) {
    const runs = straightRuns
      .filter((r) => r.horizontal === horizontal)
      .sort((p, q) => p.line - q.line || p.lo - q.lo);
    for (let i = 0; i < runs.length; i++)
      for (let j = i + 1; j < runs.length; j++) {
        const p = runs[i]!;
        const q = runs[j]!;
        const apart = q.line - p.line;
        if (apart >= K.TRACK_GAP - 0.5) break;
        if (p.id === q.id || !(p.lo < q.hi && q.lo < p.hi)) continue;
        if (apart <= K.COINCIDE_TOL) {
          const shared = Math.min(p.hi, q.hi) - Math.max(p.lo, q.lo);
          const [a, b] =
            runOrder.get(p.id)! > runOrder.get(q.id)!
              ? [p.id, q.id]
              : [q.id, p.id];
          const key = pairKey(a, b);
          if (shared > K.RUN_GAP && !coincided.has(key)) {
            coincided.add(key);
            add(
              "warning",
              "cross-coincides",
              [a, b],
              `${a} shares a track with ${b} for ${shared.toFixed(0)} px`,
            );
          }
        } else
          add(
            "info",
            "cross-tracks-tight",
            [p.id, q.id],
            `${p.id} and ${q.id} run side by side ${apart.toFixed(1)} px apart`,
          );
      }
  }

  if (tidy && cards.length > 0) {
    // Cross links may grow the drawing at most `CROSS_MARGIN` past the cards.
    let right = 0;
    let bottom = 0;
    for (const c of cards) {
      right = Math.max(right, c.rect.x + c.rect.width);
      bottom = Math.max(bottom, c.rect.y + c.rect.height);
    }
    // The tree links' own extent counts too (the drawing without cross links).
    for (const d of drawn.slice(0, treeLinks)) {
      right = Math.max(right, d.line.box.x + d.line.box.width);
      bottom = Math.max(bottom, d.line.box.y + d.line.box.height);
    }
    // The drawing is the content plus `PAGE_PAD` right and below (rounded up).
    const over = Math.max(
      layout.size.width - K.PAGE_PAD - right,
      layout.size.height - K.PAGE_PAD - bottom,
    );
    if (over > K.CROSS_MARGIN + 1)
      add(
        "warning",
        "cross-grows-drawing",
        [],
        `cross links grow the drawing ${over.toFixed(0)} px past the cards and links (at most ${K.CROSS_MARGIN} px)`,
      );
  }
  add(
    "info",
    "layout-size",
    [],
    `${layout.variant} ${layout.direction}: ${cards.length} cards, ${layout.links.length} links, ${layout.cross.length} cross links, ${layout.size.width} × ${layout.size.height} px`,
  );
  return issues;
}
