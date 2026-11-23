import type { Edge, Node } from "../compat/flow";
import type {
  DataFlowEdgeData,
  DataFlowEdgeRoute,
} from "../edges/data-flow-edge-data";
import type { DiagramDirection, ZoneComposition } from "./run-elk";
import { effectiveZoneDirection } from "./zone-direction";
import { layoutGeometry, type MetricNode } from "./layout-metrics";
import { ZONE_HEADER_HEIGHT } from "../nodes/zone-data";
import { LABEL_GAP } from "./label-placement";

/**
 * DG-232: cross-cutting bars. A zone written `layoutRole: crosscut` (identity, observability,
 * governance) is drawn as one bar across its parent's content, before or after it
 * (`crosscut: before | after`, default after), and the flows that every sibling has with it
 * are drawn as one route to the content's border with one label and one arrowhead.
 *
 * The plan (`planCrosscuts`) wraps the parent's other children in a layout-only group and
 * stacks it with the bars in a start-aligned `parallel` group, so ELK sets every bar after
 * (or before) the content across the parent's flow. After the layout, `stretchCrosscuts`
 * widens each bar (LR) or lengthens it (TB) to the content's extent along that flow, and
 * `crosscutRoutes` draws the lifted flows (`crosscutLifts`), which ELK never sees.
 */

export type CrosscutPlacement = "before" | "after";

/** What `planCrosscuts` decided for one bar, for the plan trace and the passes after ELK. */
export interface CrosscutDecision {
  /** The crosscut zone. */
  crosscut: string;
  /** Its authored parent zone. */
  parentId: string;
  placement: CrosscutPlacement;
  /** The parent's effective flow: the bar spans the content along it. */
  direction: DiagramDirection;
  /** The parent's other children (authored ids), the content the bar spans. */
  content: string[];
}

/** One lifted bundle: flows between the content of one parent and one crosscut. */
export interface CrosscutLift {
  crosscut: string;
  parentId: string;
  /** Which end of every flow is in the content (the other is in the crosscut). */
  contentEnd: "source" | "target";
  /** The flows drawn as this one route, in document order; the first draws it. */
  flows: string[];
  /** The content children (of the parent) the flows start or end in. */
  members: string[];
}

/** The written placement of a compiled crosscut zone, else undefined. */
export function crosscutPlacement(node: Node): CrosscutPlacement | undefined {
  if (node.type !== "arch/zone" || !node.parentId) return undefined;
  const value = (node.data as { crosscut?: unknown } | undefined)?.crosscut;
  return value === "before" || value === "after" ? value : undefined;
}

/**
 * Wrap each parent that holds a crosscut zone: a layout-only `parallel` group (start-aligned)
 * holds the `before` bars, a layout-only group with the parent's other children (and the
 * parent's own arrangement), and the `after` bars, in that order. `virtual` and `composition`
 * gain the new groups. Without a crosscut zone `nodes` is returned as it is.
 */
export function planCrosscuts(
  nodes: readonly Node[],
  byId: ReadonlyMap<string, Node>,
  direction: DiagramDirection,
  virtual: Set<string>,
  composition: Map<string, ZoneComposition>,
): { nodes: readonly Node[]; decisions: CrosscutDecision[] } {
  const cuts = new Map<string, Node[]>();
  for (const node of nodes) {
    const parentId = node.parentId;
    if (!crosscutPlacement(node) || !parentId || !byId.has(parentId)) continue;
    cuts.set(parentId, [...(cuts.get(parentId) ?? []), node]);
  }
  const decisions: CrosscutDecision[] = [];
  if (cuts.size === 0) return { nodes, decisions };
  const ids = new Set(nodes.map((n) => n.id));
  const replacements = new Map<string, Node>();
  const added: Node[] = [];
  const orders = new Map<string, string[]>();
  const group = (
    parentId: string,
    dir: DiagramDirection,
    own: ZoneComposition,
  ): Node => {
    let id = `__crosscut:${virtual.size}`;
    while (ids.has(id) || byId.has(id) || virtual.has(id)) id += ":";
    virtual.add(id);
    ids.add(id);
    const node: Node = {
      id,
      type: "arch/zone",
      parentId,
      position: { x: 0, y: 0 },
      data: {
        title: "",
        kind: "generic",
        owner: "customer",
        direction: dir,
        ...(own.arrangement && { arrangement: own.arrangement }),
        ...(own.align && { align: own.align }),
      },
    };
    added.push(node);
    composition.set(id, { ...own });
    return node;
  };
  /** `ids` with each layout-only group replaced by its authored descendants (DG-266). */
  const authored = (ids: string[]): string[] =>
    ids.flatMap((id) =>
      virtual.has(id)
        ? authored(nodes.filter((n) => n.parentId === id).map((n) => n.id))
        : [id],
    );
  for (const [parentId, bars] of cuts) {
    const content = nodes.filter(
      (n) => n.parentId === parentId && !bars.includes(n),
    );
    if (content.length === 0) continue;
    const dir = effectiveZoneDirection(byId, parentId, direction);
    const bundle = group(parentId, dir, {
      arrangement: "parallel",
      align: "start",
    });
    const own = composition.get(parentId);
    const inner = group(bundle.id, dir, {
      ...(own?.arrangement && { arrangement: own.arrangement }),
      ...(own?.align && { align: own.align }),
    });
    for (const n of content)
      replacements.set(n.id, { ...n, parentId: inner.id });
    for (const n of bars) replacements.set(n.id, { ...n, parentId: bundle.id });
    const before = bars.filter((n) => crosscutPlacement(n) === "before");
    const after = bars.filter((n) => crosscutPlacement(n) === "after");
    orders.set(bundle.id, [
      ...before.map((n) => n.id),
      inner.id,
      ...after.map((n) => n.id),
    ]);
    for (const bar of bars)
      decisions.push({
        crosscut: bar.id,
        parentId,
        placement: crosscutPlacement(bar)!,
        direction: dir,
        content: authored(content.map((n) => n.id)),
      });
  }
  if (added.length === 0) return { nodes, decisions };
  const all = [...nodes.map((n) => replacements.get(n.id) ?? n), ...added];
  const kids = new Map<string | undefined, Node[]>();
  for (const n of all)
    kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
  const out: Node[] = [];
  const visit = (parentId: string | undefined) => {
    const siblings = [...(kids.get(parentId) ?? [])];
    const order = orders.get(parentId ?? "");
    if (order)
      siblings.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    for (const n of siblings) {
      out.push(n);
      visit(n.id);
    }
  };
  visit(undefined);
  return { nodes: out, decisions };
}

/**
 * The flows to lift: for each bar, the shown flows between it (or anything in it) and the
 * parent's content, grouped by the content's end, the flow kind, the label and the focal
 * accent (DG-231). A group of two or more becomes one route (`crosscutRoutes`); a single
 * flow keeps its own route.
 */
export function crosscutLifts(
  nodes: readonly Node[],
  edges: readonly Edge[],
  decisions: readonly CrosscutDecision[],
): CrosscutLift[] {
  if (decisions.length === 0) return [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const bars = new Map(decisions.map((d) => [d.crosscut, d]));
  const barOf = (id: string): CrosscutDecision | undefined => {
    for (let n = byId.get(id); n; n = byId.get(n.parentId ?? "")) {
      const bar = bars.get(n.id);
      if (bar) return bar;
    }
    return undefined;
  };
  /** The content child of `bar`'s parent that holds `id`, else undefined. */
  const contentOf = (id: string, bar: CrosscutDecision): string | undefined => {
    for (let n = byId.get(id); n; n = byId.get(n.parentId ?? "")) {
      if (n.parentId === bar.parentId)
        return bar.content.includes(n.id) ? n.id : undefined;
    }
    return undefined;
  };
  const groups = new Map<string, CrosscutLift>();
  for (const edge of edges) {
    const data = (edge.data ?? {}) as DataFlowEdgeData;
    for (const contentEnd of ["source", "target"] as const) {
      const barEnd = contentEnd === "source" ? edge.target : edge.source;
      const bar = barOf(barEnd);
      if (!bar || barOf(edge[contentEnd])) continue;
      const member = contentOf(edge[contentEnd], bar);
      if (!member) continue;
      const key = [
        bar.crosscut,
        contentEnd,
        data.kind ?? "data",
        String(data.label ?? ""),
        // DG-231: a focal flow and a muted one are drawn differently, so never as one route;
        // the flow that draws a lift then carries the accent its flows share.
        data.focal ? "focal" : data.muted ? "muted" : "",
      ].join("\u0000");
      const lift = groups.get(key) ?? {
        crosscut: bar.crosscut,
        parentId: bar.parentId,
        contentEnd,
        flows: [],
        members: [],
      };
      lift.flows.push(edge.id);
      if (!lift.members.includes(member)) lift.members.push(member);
      groups.set(key, lift);
    }
  }
  return [...groups.values()].filter((lift) => lift.flows.length >= 2);
}

type Box = { x: number; y: number; w: number; h: number };

const sizeOf = (node: Node) => ({
  width: node.width ?? node.measured?.width ?? 0,
  height: node.height ?? node.measured?.height ?? 0,
});

/**
 * Each bar spans its parent's content along the parent's flow: its far border moves out to
 * the content's far border, and its near border back to the content's near border (its own
 * children keep their place on the canvas). `nodes` are laid out, positions relative to the
 * authored parent. Returns the nodes and, per bar, the extent it now has (a floor that keeps
 * the bar through the canvas auto-fit).
 */
export function stretchCrosscuts(
  nodes: readonly Node[],
  decisions: readonly CrosscutDecision[],
): {
  nodes: Node[];
  floors: [string, { width: number } | { height: number }][];
  stretched: { crosscut: string; from: number; to: number }[];
} {
  const out = [...nodes];
  const floors: [string, { width: number } | { height: number }][] = [];
  const stretched: { crosscut: string; from: number; to: number }[] = [];
  const index = new Map(out.map((n, i) => [n.id, i]));
  for (const bar of decisions) {
    const i = index.get(bar.crosscut);
    const node = i === undefined ? undefined : out[i];
    if (!node || node.hidden) continue;
    const content = bar.content
      .map((id) => out[index.get(id) ?? -1])
      .filter((n): n is Node => n !== undefined && !n.hidden);
    if (content.length === 0) continue;
    const lr = bar.direction === "LR";
    const axis = lr ? "x" : "y";
    const size = lr ? "width" : "height";
    const start = Math.min(...content.map((n) => n.position[axis]));
    const end = Math.max(
      ...content.map((n) => n.position[axis] + sizeOf(n)[size]),
    );
    const own = sizeOf(node)[size];
    const shift = Math.max(0, node.position[axis] - start);
    const extent =
      Math.max(node.position[axis] + own, end) - (node.position[axis] - shift);
    floors.push([node.id, lr ? { width: extent } : { height: extent }]);
    if (shift === 0 && extent === own) continue;
    stretched.push({ crosscut: node.id, from: own, to: extent });
    out[i!] = {
      ...node,
      position: { ...node.position, [axis]: node.position[axis] - shift },
      [size]: extent,
    };
    if (shift > 0)
      out.forEach((child, k) => {
        if (child.parentId === node.id)
          out[k] = {
            ...child,
            position: {
              ...child.position,
              [axis]: child.position[axis] + shift,
            },
          };
      });
  }
  return { nodes: out, floors, stretched };
}

/** Label size when no DOM can measure one (tests, the server): about 7 px a character. */
const estimateLabel = (data: DataFlowEdgeData) => {
  const text = String(data.label ?? "");
  return text ? { width: 7 * text.length + 16, height: 20 } : undefined;
};

/**
 * One straight route per lift across the gap between the content and the bar, across the
 * parent's flow: from the content's border (the union of the parent's content children) to
 * the bar's border, in the flows' own direction. Its position along the flow is a free
 * stretch of the content's border, between the boxes standing on it and so on no component
 * (RS-19 rule 2), nearest the middle of the members it serves; two or more lifts to one bar
 * take different stretches while there are enough. The first
 * flow draws it with its label beside the route (`route.crosscut.flows`); every other
 * flow of the lift is drawn by it (`route.crosscut.drawnBy`) and draws nothing itself.
 *
 * The label sits beside its line like any `beside` label (DG-119): `LABEL_GAP` off the
 * route, right of it in LR (the route runs across the flow, so vertically) then left, above
 * it in TB then below; along the route centred, then flush with either end. Placement works
 * on the label's ink (`ink`, the drawn row of its cluster, as `placeLabels` does): at the
 * free stretch nearest the members first, the first place where the whole cluster is clear
 * of every box, zone header and the route wins, else the first where its drawn row is. Only
 * when no beside place is clear does the label fall back to centred on the route (clear of
 * boxes and headers, else as it is).
 */
export function crosscutRoutes(
  nodes: readonly Node[],
  lifts: readonly CrosscutLift[],
  decisions: readonly CrosscutDecision[],
  edges: readonly Edge[],
  measure: (data: DataFlowEdgeData) =>
    | {
        width: number;
        height: number;
        /** The cluster's drawn part: offset from its top and height (`labelInk`). */
        ink?: { dy: number; height: number };
      }
    | undefined,
): Map<string, DataFlowEdgeRoute> {
  const routes = new Map<string, DataFlowEdgeRoute>();
  if (lifts.length === 0) return routes;
  const geo = layoutGeometry(nodes as unknown as MetricNode[]);
  const bars = new Map(decisions.map((d) => [d.crosscut, d]));
  const edgeById = new Map(edges.map((e) => [e.id, e]));
  const union = (ids: readonly string[]): Box => {
    const boxes = ids.map((id) => geo.box(id));
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    return {
      x,
      y,
      w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
      h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
    };
  };
  const perBar = new Map<string, CrosscutLift[]>();
  for (const lift of lifts)
    perBar.set(lift.crosscut, [...(perBar.get(lift.crosscut) ?? []), lift]);
  for (const [barId, own] of perBar) {
    const bar = bars.get(barId)!;
    const lr = bar.direction === "LR";
    const content = union(bar.content);
    const cut = geo.box(barId);
    // Along the flow (x in LR): where the route may run.
    const lo = Math.max(lr ? content.x : content.y, lr ? cut.x : cut.y) + 12;
    const hi =
      Math.min(
        lr ? content.x + content.w : content.y + content.h,
        lr ? cut.x + cut.w : cut.y + cut.h,
      ) - 12;
    // Across the flow (y in LR): the content's border and the bar's, facing each other.
    const after =
      (lr ? cut.y : cut.x) >=
      (lr ? content.y + content.h : content.x + content.w) - 1;
    const contentSide = after
      ? lr
        ? content.y + content.h
        : content.x + content.w
      : lr
        ? content.y
        : content.x;
    const barSide = after
      ? lr
        ? cut.y
        : cut.x
      : lr
        ? cut.y + cut.h
        : cut.x + cut.w;
    // The content's boxes standing on its border (in LR, the row whose bottom is the border
    // the route leaves from): a route start between them touches no component (RS-19 rule 2:
    // to the layer's border, never to a component).
    const onBorder = bar.content
      .map((id) => geo.box(id))
      .filter((b) =>
        lr
          ? b.y <= contentSide + 0.5 && b.y + b.h >= contentSide - 0.5
          : b.x <= contentSide + 0.5 && b.x + b.w >= contentSide - 0.5,
      )
      .map((b): [number, number] => (lr ? [b.x, b.x + b.w] : [b.y, b.y + b.h]))
      .sort((a, b) => a[0] - b[0]);
    // The free stretches of the border within [lo, hi], each offered at its middle.
    const free: number[] = [];
    let open = lo;
    for (const [start, end] of onBorder) {
      if (start > open + 1) free.push((open + Math.min(start, hi)) / 2);
      open = Math.max(open, end);
      if (open >= hi) break;
    }
    if (open < hi - 1) free.push((open + hi) / 2);
    const spots = free.filter((at) => at >= lo && at <= hi);
    // Zone headers count as boxes for the label (the bar's own header faces the gap in LR).
    const leafIds = new Set(geo.leaves.map((leaf) => leaf.id));
    const obstacles: Box[] = [
      ...geo.leaves.map((leaf) => geo.box(leaf.id)),
      ...geo.visible
        .filter((n) => !leafIds.has(n.id))
        .map((n) => ({ ...geo.box(n.id), h: ZONE_HEADER_HEIGHT })),
    ];
    const taken = new Set<number>();
    own.forEach((lift, k) => {
      const served = union(lift.members);
      const middle = lr ? served.x + served.w / 2 : served.y + served.h / 2;
      const preferred =
        own.length === 1
          ? Math.min(hi, Math.max(lo, middle))
          : lo + ((k + 1) * (hi - lo)) / (own.length + 1);
      const [from0, to] =
        lift.contentEnd === "source"
          ? [contentSide, barSide]
          : [barSide, contentSide];
      const rep = edgeById.get(lift.flows[0]!);
      const size = rep
        ? measure((rep.data ?? {}) as DataFlowEdgeData)
        : undefined;
      // The route's place along the flow: a free stretch of the content's border, nearest the
      // members it serves first, one not yet used by another lift of the bar before a used one.
      const ordered = [...spots].sort(
        (a, b) =>
          Number(taken.has(a)) - Number(taken.has(b)) ||
          Math.abs(a - preferred) - Math.abs(b - preferred),
      );
      // No free stretch (a member spans the whole border): the route stands just off it, in the
      // gap, so it still starts on no component.
      const off = after ? 4 : -4;
      const offBorder = ordered.length === 0;
      const contentEnd = offBorder ? contentSide + off : contentSide;
      const from = lift.contentEnd === "source" ? contentEnd : from0;
      const toEnd = lift.contentEnd === "source" ? to : contentEnd;
      const near = Math.min(from, toEnd),
        far = Math.max(from, toEnd);
      // A label box centred at `along` on the flow and `across` it.
      const boxAt = (
        along: number,
        across: number,
        w: number,
        h: number,
      ): Box =>
        lr
          ? { x: along - w / 2, y: across - h / 2, w, h }
          : { x: across - w / 2, y: along - h / 2, w, h };
      const overlaps = (box: Box, r: Box) =>
        box.x < r.x + r.w &&
        r.x < box.x + box.w &&
        box.y < r.y + r.h &&
        r.y < box.y + box.h;
      const clear = (box: Box) => obstacles.every((r) => !overlaps(box, r));
      const inkHeight = size ? (size.ink?.height ?? size.height) : 0;
      // The ink's extent along the route (height in LR, width in TB) and beside it.
      const inkAlong = size ? (lr ? inkHeight : size.width) : 0;
      const inkBeside = size ? (lr ? size.width : inkHeight) : 0;
      const besideAt = (spot: number, side: 1 | -1, across: number): Box =>
        boxAt(
          spot + side * (LABEL_GAP + inkBeside / 2),
          across,
          size!.width,
          inkHeight,
        );
      // Along the route: centred, then flush with its near end, then its far end.
      const alongRoute = (extent: number) => [
        (from + toEnd) / 2,
        near + 2 + extent / 2,
        far - 2 - extent / 2,
      ];
      // The cluster box whose drawn row is `ink`.
      const clusterOf = (ink: Box): Box => ({
        x: ink.x,
        y: ink.y - (size!.ink?.dy ?? 0),
        w: size!.width,
        h: size!.height,
      });
      const candidates = offBorder ? [preferred] : ordered;
      let at = candidates[0]!;
      let ink: Box | undefined;
      if (size) {
        // Right of the route in LR, above it in TB, first; then the other side.
        const sides: (1 | -1)[] = lr ? [1, -1] : [-1, 1];
        const centred = (spot: number, across: number) =>
          boxAt(spot, across, size.width, inkHeight);
        const pick = (
          place: (spot: number, across: number) => Box[],
          fits: (ink: Box, spot: number) => boolean,
        ) => {
          for (const spot of candidates)
            for (const across of alongRoute(inkAlong))
              for (const box of place(spot, across))
                if (fits(box, spot)) {
                  at = spot;
                  return box;
                }
          return undefined;
        };
        const beside = (spot: number, across: number) =>
          sides.map((side) => besideAt(spot, side, across));
        // The route at `spot`, as a box with no width (LR) or height (TB).
        const line = (spot: number): Box =>
          lr
            ? { x: spot, y: near, w: 0, h: far - near }
            : { x: near, y: spot, w: far - near, h: 0 };
        // Beside the route with the whole cluster clear (of the route too), then with its drawn
        // row clear (a cluster taller than the gap reaches past it only with its empty rows);
        // only then centred on the route, clear if a spot allows, else at the first spot.
        ink =
          pick(beside, (box, spot) => {
            const cluster = clusterOf(box);
            return clear(cluster) && !overlaps(cluster, line(spot));
          }) ??
          pick(beside, clear) ??
          pick((spot, across) => [centred(spot, across)], clear) ??
          centred(at, alongRoute(inkAlong)[0]!);
      }
      const label = ink && clusterOf(ink);
      taken.add(at);
      const point = (across: number) =>
        lr ? { x: at, y: across } : { x: across, y: at };
      routes.set(lift.flows[0]!, {
        points: [point(from), point(toEnd)],
        ...(label &&
          ink && {
            label: { x: label.x, y: label.y, width: label.w, height: label.h },
            labelInk: { x: ink.x, y: ink.y, width: ink.w, height: ink.h },
          }),
        crosscut: { flows: [...lift.flows] },
        // DG-241: what the route joins, for the canvas refit after a drag.
        crosscutFit: {
          bar: barId,
          content: [...bar.content],
          members: [...lift.members],
          direction: lr ? "LR" : "TB",
          contentEnd: lift.contentEnd,
          contentSide,
          barSide,
          served: middle,
        },
      });
      for (const id of lift.flows.slice(1))
        routes.set(id, { points: [], crosscut: { drawnBy: lift.flows[0]! } });
    });
  }
  return routes;
}

export { estimateLabel as estimateCrosscutLabel };
