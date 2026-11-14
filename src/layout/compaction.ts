/**
 * Cross-axis compaction of the architecture (ELK) layout.
 *
 * ELK's node placement optimises edge straightness, not the extent across the flow: a layer of
 * sinks fanning out of one node hangs below it in one stack, a layer that shares a zone with a
 * tall nested zone sits under it, and the zone grows across the flow while the room beside its
 * tallest layer stays empty (the QTC Open Lakehouse example: an AWS zone 1123 px tall, 9 % of
 * it covered by nodes, with its warehouse and Athena stacked under the Glue catalog while the
 * room above them, beside the lakehouse runtime, was free).
 *
 * `compactLayout` reads the laid-out tree after ELK (layout-only groups dissolved, notes beside
 * their anchors) and, per container (the diagram and every zone), slides the tight stack that
 * defines the container's cross-axis extent toward the leading edge (up in LR, left in TB):
 * only as far as its layer has room, only as far as needed to reach the next stack's end,
 * never reordering a layer, never changing a layer. It repeats until the extent-defining
 * stack has no room left, then shrinks the zone to its content. Containers are compacted
 * innermost first, so a parent compacts with its zones' new sizes. A container with an
 * arrangement (stages) keeps ELK's placement; a peer-band member keeps the band's extent.
 *
 * Routes follow the boxes: a route whose ends moved alike moves whole; a route with one moved
 * end keeps its path and takes the move on the segment at that end (a straight route gets a
 * step at its middle). Every touched route is then checked and, where it now runs through a
 * box or label, drawn again by the repair router (`repairSemanticRoutes`).
 */
import type { Edge, Node } from "../compat/flow";
import type {
  DataFlowEdgeRoute,
  RoutePoint,
} from "../edges/data-flow-edge-data";
import { isZoneNode } from "../nodes/zone-data";
import type { DiagramDirection } from "./run-elk";
import { NODE_SPACING } from "./spacing";
import { effectiveZoneDirection } from "./zone-direction";

/** One stack of a container's layer moved toward the leading edge. */
export interface CompactionMove {
  /** The zone the stack sits in; `undefined` for the diagram itself. */
  container: string | undefined;
  /** The authored nodes of the stack (notes included), in cross-axis order. */
  ids: string[];
  /** The flow of the container, which fixes the cross axis. */
  direction: DiagramDirection;
  /** How far the stack moved toward the leading edge, in px. */
  by: number;
}

export interface CompactionOptions {
  direction: DiagramDirection;
  /** Zones whose children keep ELK's placement (arrangements, manual sizing). */
  fixed?: ReadonlySet<string>;
  /** Zones that keep their extent (peer-band members): their content moves, their box stays. */
  keepExtent?: ReadonlySet<string>;
  /** The spacing ELK kept between two nodes of a layer (`NODE_SPACING`). */
  spacing?: number;
  /**
   * Flows whose route label is ELK's own (`labelPlacement: center`): its box is in the way of
   * a stack, and a route with one moved end is drawn again to place it anew.
   */
  labelled?: ReadonlySet<string>;
}

export interface CompactionResult {
  nodes: Node[];
  routes: Map<string, DataFlowEdgeRoute>;
  moves: CompactionMove[];
  /** Edge ids whose route changed: ends moved, or a detour round a border that moved. */
  touched: Set<string>;
}

const EPS = 0.5;
/** A move shorter than this is not worth the bends it may cost (half the node spacing). */
const MIN_GAIN = NODE_SPACING / 2;

const sizeOf = (node: Node) => ({
  width: isZoneNode(node)
    ? (node.width ?? node.measured?.width ?? 0)
    : (node.measured?.width ?? node.width ?? 0),
  height: isZoneNode(node)
    ? (node.height ?? node.measured?.height ?? 0)
    : (node.measured?.height ?? node.height ?? 0),
});

/**
 * Compact `nodes` (the laid-out visible tree, positions relative to the parent) and move
 * `routes` (absolute) with them. Pure: returns new nodes and routes.
 */
export function compactLayout(
  nodes: readonly Node[],
  edges: readonly Edge[],
  routes: ReadonlyMap<string, DataFlowEdgeRoute>,
  options: CompactionOptions,
): CompactionResult {
  const spacing = options.spacing ?? NODE_SPACING;
  const current = new Map(
    nodes.map((n) => [n.id, { ...n, position: { ...n.position } }]),
  );
  const children = new Map<string | undefined, Node[]>();
  for (const node of current.values())
    children.set(node.parentId, [...(children.get(node.parentId) ?? []), node]);
  const moves: CompactionMove[] = [];
  /** Node id → its own move along the cross axis of its parent (px toward the leading edge). */
  const movedBy = new Map<string, { dx: number; dy: number }>();
  /** Container → the room it gave up across the flow (`extent`: its content's new end). */
  const shrunk = new Map<
    string | undefined,
    { gain: number; lr: boolean; extent: number }
  >();

  /** A node's absolute position (after the moves so far). */
  const absoluteAt = (id: string) => {
    let x = 0,
      y = 0;
    for (let n = current.get(id); n; n = current.get(n.parentId ?? "")) {
      x += n.position.x;
      y += n.position.y;
    }
    return { x, y };
  };
  /** ELK's own label boxes (absolute), each with the ends of its flow. */
  const labelBoxes = edges.flatMap((edge) => {
    const label = routes.get(edge.id)?.label;
    return label && options.labelled?.has(edge.id)
      ? [{ ...label, source: edge.source, target: edge.target }]
      : [];
  });
  /** Zones already compacted (on demand, once each). */
  const visited = new Set<string | undefined>();
  /**
   * Compact one container: returns how much its extent across the flow shrank. A stack that
   * sets the extent but has no room is first given the chance to shrink by compacting the
   * zones in it (demand-driven: a zone is only compacted when its parent needs the room, so
   * ELK's placement inside a zone that does not set its parent's extent stays as it is).
   */
  const compact = (containerId: string | undefined): number => {
    if (visited.has(containerId)) return 0;
    visited.add(containerId);
    const kids = children.get(containerId) ?? [];
    const container = containerId ? current.get(containerId) : undefined;
    if (
      kids.length === 0 ||
      (containerId !== undefined && options.fixed?.has(containerId)) ||
      (container && isZoneNode(container) && container.data.sizing === "manual")
    )
      return 0;
    const direction = effectiveZoneDirection(
      current,
      containerId,
      options.direction,
    );
    const lr = direction === "LR";
    const along = (k: Node) => (lr ? k.position.x : k.position.y);
    const alongSize = (k: Node) => (lr ? sizeOf(k).width : sizeOf(k).height);
    const cross = (k: Node) => (lr ? k.position.y : k.position.x);
    const crossSize = (k: Node) => (lr ? sizeOf(k).height : sizeOf(k).width);
    const end = (k: Node) => cross(k) + crossSize(k);
    // Layers: clusters of overlapping along-axis intervals, as ELK placed them.
    const ordered = [...kids].sort((a, b) => along(a) - along(b));
    const layers: Node[][] = [];
    let reach = -Infinity;
    for (const kid of ordered) {
      if (layers.length === 0 || along(kid) >= reach - EPS) layers.push([kid]);
      else layers[layers.length - 1]!.push(kid);
      reach = Math.max(reach, along(kid) + alongSize(kid));
    }
    const lead = Math.min(...kids.map(cross));
    const before = Math.max(...kids.map(end));
    for (let round = 0; round < kids.length * 4; round++) {
      const extent = Math.max(...kids.map(end));
      const lowest = kids.filter((k) => end(k) >= extent - EPS);
      // The tight stacks that end at the extent, each with the room above it.
      const stacks = lowest.map((k) => {
        const column = [...layers.find((l) => l.includes(k))!].sort(
          (a, b) => cross(a) - cross(b),
        );
        let i = column.indexOf(k);
        while (
          i > 0 &&
          cross(column[i]!) - end(column[i - 1]!) <= spacing + EPS
        )
          i--;
        let limit = i > 0 ? end(column[i - 1]!) + spacing : lead;
        const stack = column.slice(i);
        // A label ELK placed for another flow is in the way like a node is.
        if (labelBoxes.length) {
          const ids = new Set(stack.map((m) => m.id));
          const origin = absoluteAt(stack[0]!.id);
          const offset = lr
            ? {
                along: origin.x - along(stack[0]!),
                cross: origin.y - cross(stack[0]!),
              }
            : {
                along: origin.y - along(stack[0]!),
                cross: origin.x - cross(stack[0]!),
              };
          const a0 = Math.min(...stack.map(along)) + offset.along;
          const a1 =
            Math.max(...stack.map((m) => along(m) + alongSize(m))) +
            offset.along;
          const top = cross(stack[0]!) + offset.cross;
          for (const box of labelBoxes) {
            if (ids.has(box.source) || ids.has(box.target)) continue;
            const b0 = lr ? box.x : box.y,
              b1 = lr ? box.x + box.width : box.y + box.height,
              bEnd = lr ? box.y + box.height : box.x + box.width;
            if (b1 <= a0 + EPS || b0 >= a1 - EPS || bEnd > top + EPS) continue;
            limit = Math.max(limit, bEnd + spacing / 2 - offset.cross);
          }
        }
        return { column, stack, room: cross(column[i]!) - limit };
      });
      const room = Math.min(...stacks.map((s) => s.room));
      // The next end below the extent, outside the moving stacks: the move's useful length.
      const moving = new Set(stacks.flatMap((s) => s.stack));
      const rest = kids.filter((k) => !moving.has(k));
      const next = rest.length ? Math.max(...rest.map(end)) : lead;
      if (room < MIN_GAIN) {
        // No room to move: shrink the zones in the stacks without room, then look again.
        // The zones above the stack in its column make room when they shrink; the zones in
        // the stack shorten it.
        let shrank = false;
        for (const { column, room: own } of stacks)
          if (own < MIN_GAIN)
            for (const m of column)
              if (children.has(m.id) && !options.keepExtent?.has(m.id))
                shrank = compact(m.id) > EPS || shrank;
        if (shrank) continue;
        break;
      }
      const need = extent - next;
      const by = Math.min(room, need > EPS ? need : room);
      const done = new Set<Node>();
      for (const { stack } of stacks) {
        if (stack.some((m) => done.has(m))) continue;
        for (const m of stack) {
          done.add(m);
          if (lr) m.position.y -= by;
          else m.position.x -= by;
          const own = movedBy.get(m.id) ?? { dx: 0, dy: 0 };
          movedBy.set(
            m.id,
            lr ? { ...own, dy: own.dy - by } : { ...own, dx: own.dx - by },
          );
        }
        moves.push({
          container: containerId,
          ids: stack.map((m) => m.id),
          direction,
          by,
        });
      }
    }
    const after = Math.max(...kids.map(end));
    const gain = before - after;
    if (gain <= EPS) return 0;
    if (container) {
      if (options.keepExtent?.has(container.id)) return 0;
      if (lr) container.height = sizeOf(container).height - gain;
      else container.width = sizeOf(container).width - gain;
      shrunk.set(container.id, { gain, lr, extent: after });
    } else shrunk.set(undefined, { gain, lr, extent: after });
    return gain;
  };
  compact(undefined);

  const touched = new Set<string>();
  const out = new Map<string, DataFlowEdgeRoute>(routes);
  if (moves.length === 0)
    return { nodes: [...current.values()], routes: out, moves, touched };

  /** A node's absolute move: its own and every ancestor's. */
  const absoluteMove = (id: string) => {
    let dx = 0,
      dy = 0;
    for (let n = current.get(id); n; n = current.get(n.parentId ?? "")) {
      const own = movedBy.get(n.id);
      if (own) {
        dx += own.dx;
        dy += own.dy;
      }
    }
    return { dx, dy };
  };
  const shiftPoint = (p: RoutePoint, dx: number, dy: number) => ({
    x: p.x + dx,
    y: p.y + dy,
  });
  // The room a container gave up (absolute): a route ELK drew round the old border has
  // points in it, which move with the border.
  const freed = [...shrunk].map(([id, { gain, lr, extent }]) => {
    if (id === undefined) {
      // The diagram itself: the strip beyond its content's new end, over its whole span.
      const kids = children.get(undefined) ?? [];
      const spans = kids.map((k) => ({ ...k.position, ...sizeOf(k) }));
      const x0 = Math.min(...spans.map((b) => b.x)),
        x1 = Math.max(...spans.map((b) => b.x + b.width)),
        y0 = Math.min(...spans.map((b) => b.y)),
        y1 = Math.max(...spans.map((b) => b.y + b.height));
      return lr
        ? { x: x0, y: extent, width: x1 - x0, height: gain, gain, lr }
        : { x: extent, y: y0, width: gain, height: y1 - y0, gain, lr };
    }
    const at = absoluteAt(id);
    const zone = sizeOf(current.get(id)!);
    return lr
      ? {
          x: at.x,
          y: at.y + zone.height,
          width: zone.width,
          height: gain,
          gain,
          lr,
        }
      : {
          x: at.x + zone.width,
          y: at.y,
          width: gain,
          height: zone.height,
          gain,
          lr,
        };
  });
  /**
   * Points of a route that lie in freed room move with the border they were drawn round:
   * the route keeps its shape (the segment along the border shifts, the segments into it
   * stretch or shrink).
   */
  const throughFreed = (points: RoutePoint[]) => {
    for (const r of freed)
      for (const p of points) {
        const inside =
          p.x > r.x + EPS &&
          p.x < r.x + r.width - EPS &&
          p.y > r.y + EPS &&
          p.y < r.y + r.height - EPS;
        if (!inside) continue;
        if (r.lr) p.y -= r.gain;
        else p.x -= r.gain;
      }
    return points;
  };
  /** `label` moved with the segment it sits on, when that segment moved alike at both ends. */
  const followLabel = (
    label: DataFlowEdgeRoute["label"],
    before: readonly RoutePoint[],
    after: readonly RoutePoint[],
  ) => {
    if (!label || before.length !== after.length) return label;
    const cx = label.x + label.width / 2,
      cy = label.y + label.height / 2;
    for (let i = 1; i < before.length; i++) {
      const a = before[i - 1]!,
        b = before[i]!;
      const onSegment =
        cx >= Math.min(a.x, b.x) - EPS &&
        cx <= Math.max(a.x, b.x) + EPS &&
        cy >= Math.min(a.y, b.y) - EPS &&
        cy <= Math.max(a.y, b.y) + EPS;
      if (!onSegment) continue;
      const a2 = after[i - 1]!,
        b2 = after[i]!;
      const dx = (a2.x - a.x + b2.x - b.x) / 2;
      const dy = (a2.y - a.y + b2.y - b.y) / 2;
      return { ...label, x: label.x + dx, y: label.y + dy };
    }
    return label;
  };
  for (const edge of edges) {
    const route = routes.get(edge.id);
    if (!route) continue;
    const s = absoluteMove(edge.source);
    const t = absoluteMove(edge.target);
    let points: RoutePoint[];
    if (!s.dx && !s.dy && !t.dx && !t.dy)
      points = route.points.map((p) => ({ ...p }));
    else if (s.dx === t.dx && s.dy === t.dy)
      points = route.points.map((p) => shiftPoint(p, s.dx, s.dy));
    else points = movedEnds(route.points, s, t);
    points = throughFreed(points);
    const changed =
      points.length !== route.points.length ||
      points.some(
        (p, i) =>
          Math.abs(p.x - route.points[i]!.x) > EPS ||
          Math.abs(p.y - route.points[i]!.y) > EPS,
      );
    if (!changed) continue;
    touched.add(edge.id);
    const label = followLabel(route.label, route.points, points);
    out.set(edge.id, { ...route, points, ...(label ? { label } : {}) });
  }
  return { nodes: [...current.values()], routes: out, moves, touched };
}

/**
 * `points` with its first point moved by `s` and its last by `t`, the route kept orthogonal:
 * the end segment takes the move (its other point moves alike, so the segment before it only
 * stretches), and a route of one segment gets a step at its middle first.
 */
function movedEnds(
  points: readonly RoutePoint[],
  s: { dx: number; dy: number },
  t: { dx: number; dy: number },
): RoutePoint[] {
  let p = points.map((q) => ({ ...q }));
  if (p.length < 2) return p;
  const moveEnd = (d: { dx: number; dy: number }, atStart: boolean) => {
    if (!d.dx && !d.dy) return;
    if (p.length === 2) {
      const [a, b] = [p[0]!, p[1]!];
      const horizontal = Math.abs(a.y - b.y) <= Math.abs(a.x - b.x);
      const mid = horizontal
        ? [
            { x: (a.x + b.x) / 2, y: a.y },
            { x: (a.x + b.x) / 2, y: b.y },
          ]
        : [
            { x: a.x, y: (a.y + b.y) / 2 },
            { x: b.x, y: (a.y + b.y) / 2 },
          ];
      p = [a, ...mid, b];
    }
    const i = atStart ? 0 : p.length - 1;
    const j = atStart ? 1 : p.length - 2;
    const k = atStart ? 2 : p.length - 3;
    const endPoint = p[i]!,
      bend = p[j]!,
      prior = p[k];
    const segmentHorizontal = Math.abs(endPoint.y - bend.y) <= EPS;
    const segmentVertical = Math.abs(endPoint.x - bend.x) <= EPS;
    endPoint.x += d.dx;
    endPoint.y += d.dy;
    // The end segment keeps its orientation: its bend moves across with the end; along the
    // segment the bend stays where the segment before it meets it.
    if (segmentHorizontal && !segmentVertical) {
      bend.y += d.dy;
      if (prior && Math.abs(prior.x - bend.x) > EPS) bend.x += d.dx;
    } else if (segmentVertical && !segmentHorizontal) {
      bend.x += d.dx;
      if (prior && Math.abs(prior.y - bend.y) > EPS) bend.y += d.dy;
    } else {
      bend.x += d.dx;
      bend.y += d.dy;
    }
  };
  moveEnd(s, true);
  moveEnd(t, false);
  // A segment that shrank to nothing, and a bend that straightened out, are dropped.
  const clean: RoutePoint[] = [];
  for (const q of p) {
    const last = clean.at(-1);
    if (last && Math.abs(q.x - last.x) <= EPS && Math.abs(q.y - last.y) <= EPS)
      continue;
    const before = clean.at(-2);
    if (
      last &&
      before &&
      ((Math.abs(before.x - last.x) <= EPS && Math.abs(last.x - q.x) <= EPS) ||
        (Math.abs(before.y - last.y) <= EPS && Math.abs(last.y - q.y) <= EPS))
    )
      clean.pop();
    clean.push(q);
  }
  return clean;
}
