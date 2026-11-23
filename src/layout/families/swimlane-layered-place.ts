import {
  protocolLabelSize,
  withProtocolSize,
  type ProtocolData,
} from "../../edges/protocol-label-size";
/**
 * DG-94 P2 — the engine of the `swimlane-layered` family: the process model (shapes, texts,
 * edges), pass 1 (ELK layered ranking), pass 2 (lane and phase banding) and the orchestration of
 * pass 3 (branch labels and orthogonal routes, swimlane-layered-route.ts). Pure, React-free and
 * deterministic: the same scene, view, measure and overrides give byte-identical output, and
 * `placeProcess` never changes the model it is given.
 *
 * Geometry is built in flow coordinates and mapped to the screen at the end: `u` runs along the
 * flow axis (TB: y, LR: x), `v` across it (TB: x, LR: y). Lanes are bands stacked along `v`,
 * phases and layers along `u`; the mapping is the only place the direction matters, so LR is the
 * exact mirror of TB through the diagonal (labels and outside texts included).
 *
 * Branch side-assignment rule (`branchSides`; a step's outgoing next edges, sides in flow terms):
 * - A forward edge (target in a later layer) wants `+u` (continue with the flow) when its target
 *   is aligned (|dv| <= 4 px, dv = target.cv − source.cv) and nothing stands between them on that
 *   centre line; a side (`−v` / `+v`) facing its target when it is off the line; and either side
 *   when it is aligned but blocked (it never continues into the obstacle).
 * - One forward edge leaves by `+u`. Two: an aligned one continues and the other takes its side
 *   (a blocked one: `+v`); a blocked one takes the side opposite the other's; two on opposite
 *   sides leave left and right; two on one side: the nearer continues by `+u`, the farther takes
 *   the side. Three or more: the leftmost `−v`, the rightmost `+v`, the rest share `+u`.
 * - A side taken by the step's text (an event's), its self loops or an annotation beside it is
 *   never given out: the edge takes `+u` if no other edge has it, else the other free side.
 * - A back edge (target in the same or an earlier layer: a loop) leaves by a free side, the one
 *   facing its target first, else `+u`; it enters its target by a free side or its top (`−u`),
 *   whichever the router finds cheapest.
 * - Every forward edge enters its target by `−u`: merges come in through one side, and segments
 *   that run straight into it share one track.
 *
 * Branch labels are placed before any route, in reserved room at the branch origin, clear of
 * every shape, text, header and other label; they are then obstacles for every route. Self loops
 * nest on the side away from any text beside the step, inside the room their row reserves.
 */
import type { Edge, Node } from "../../compat/flow";
import {
  PROC_ASSOCIATION_TYPE,
  PROC_LANE_TYPE,
  PROC_NEXT_TYPE,
  PROC_PHASE_TYPE,
  PROC_STEP_TYPE,
  type ProcLaneData,
  type ProcNextData,
  type ProcPhaseData,
  type ProcStepData,
} from "../../spec/flow-spec/process";
import type {
  ProcAssociationRoute,
  ProcLaneGeometry,
  ProcNextRoute,
  ProcPhaseGeometry,
  ProcPoint,
  ProcRect,
  ProcSide,
  ProcStepGeometry,
  ProcessLayout,
} from "../../spec/flow-spec/process-layout";
import { loadElk } from "../run-elk";
import {
  PROC_METRICS,
  branchText,
  clampStepPosition,
  estimateProcMeasure,
  rectInside,
  rectsOverlap,
  segmentHitsRect,
  stepShape,
  textBlock,
  wrapProcText,
  type ProcLayoutDirection,
  type ProcTextMeasure,
  type StepReserve,
  type StepShape,
  type WrappedText,
} from "./swimlane-layered-model";
import {
  OrthogonalRouter,
  assignLines,
  elbowRoute,
  escapePoint,
  nudgeRoutes,
  routeBefore,
  simplify,
  trackDemand,
  type GridLine,
  type NudgeRoute,
  type RouteEnd,
  type RouteRank,
  type SpreadLine,
} from "./swimlane-layered-route";

const K = PROC_METRICS;

// ── Inputs ───────────────────────────────────────────────────────────────────────────

/** The compiled scene as the family reads it; a `FlowSpec` and a React Flow scene both fit. */
export interface ProcessScene {
  nodes: readonly { id: string; type?: string; data?: unknown }[];
  edges: readonly {
    id: string;
    source: string;
    target: string;
    type?: string;
    data?: unknown;
  }[];
}

/** What the layout reads beside the scene (a `ProcessCompileView` fits). */
export interface ProcessLayoutView {
  direction?: ProcLayoutDirection;
}

/**
 * P4c — manual placement: step id → the top-left the step was dragged to. The step's whole
 * footprint is clamped into its cell; a coordinate that is missing or not a finite number keeps
 * the automatic one.
 */
export interface ProcessLayoutOverrides {
  positions?: Readonly<Record<string, { x?: number; y?: number }>>;
}

type ASide = "-u" | "+u" | "-v" | "+v";
/** A side a branch can leave by. */
export type BranchSide = "-v" | "+u" | "+v";

interface Item {
  id: string;
  data: ProcStepData;
  shape: StepShape;
  annotation: boolean;
  lane: number;
  phase: number;
  /** Shape extent along / across the flow. */
  su: number;
  sv: number;
  /** Text beside a small shape, in flow terms (always on the `+v` side). */
  outside?: {
    text: WrappedText;
    du: number;
    dv: number;
    kind: "event" | "gateway";
  };
  /** Reserved room past each side of the shape: (minus u, plus u, minus v, plus v). */
  m: { um: number; up: number; vm: number; vp: number };
  /** The footprint a drag keeps inside the cell (`stepRoom`): `m` plus its −u / +u escapes. */
  drag: { um: number; up: number; vm: number; vp: number };
  layer: number;
  /** ELK's cross-axis position (in-layer order). */
  pos: number;
  cu: number;
  cv: number;
  /** Sides no flow edge may leave or enter by (text, loops, an annotation beside). */
  blocked: Set<ASide>;
  used: Map<ASide, "out" | "in">;
  /** The annotation placed right beside this step (on its `+v` side). */
  besideAnnotation?: string;
  /** The side its self loops leave by. */
  loopSide?: ASide;
}

interface NextEdge {
  id: string;
  source: string;
  target: string;
  data: ProcNextData;
  text?: WrappedText;
  /** Label extent in flow terms. */
  ldu: number;
  ldv: number;
  kind: "forward" | "back" | "self";
}

interface Assoc {
  protocol: ProtocolData;
  id: string;
  source: string;
  target: string;
}

interface Band {
  id: string;
  title: WrappedText;
  icon?: string;
}

/** Everything the layout knows before it places anything: shapes and texts are measured here. */
export interface ProcessModel {
  direction: ProcLayoutDirection;
  lanes: Band[];
  phases: Band[];
  items: Item[];
  byId: Map<string, Item>;
  next: NextEdge[];
  assocs: Assoc[];
}

const dataOf = <T>(node: { data?: unknown }) => (node.data ?? {}) as T;
const orderOf = (node: { id: string; data?: unknown }) => {
  const order = (node.data as { order?: unknown } | undefined)?.order;
  return typeof order === "number" ? order : Number.MAX_SAFE_INTEGER;
};
/** Sorted by `order` (a sort key only), then id. */
const byOrder = <T extends { id: string; data?: unknown }>(
  list: readonly T[],
) =>
  [...list].sort(
    (a, b) =>
      orderOf(a) - orderOf(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );

/** Flow-term extent of a screen box. */
const flowDims = (dir: ProcLayoutDirection, width: number, height: number) =>
  dir === "TB" ? { du: height, dv: width } : { du: width, dv: height };

/** Measure every text and size every shape. Synchronous; the family's `measure` runs it too. */
export function buildProcessModel(
  scene: ProcessScene,
  view: ProcessLayoutView,
  measure: ProcTextMeasure = estimateProcMeasure,
): ProcessModel {
  const dir: ProcLayoutDirection = view.direction === "LR" ? "LR" : "TB";
  const laneNodes = byOrder(
    scene.nodes.filter((n) => n.type === PROC_LANE_TYPE),
  );
  const phaseNodes = byOrder(
    scene.nodes.filter((n) => n.type === PROC_PHASE_TYPE),
  );
  const stepNodes = byOrder(
    scene.nodes.filter((n) => n.type === PROC_STEP_TYPE),
  );
  const laneMax = dir === "TB" ? K.HEADER_TITLE_MAX : K.SIDE_TITLE_MAX;
  const phaseMax = dir === "TB" ? K.SIDE_TITLE_MAX : K.HEADER_TITLE_MAX;
  const lanes: Band[] = laneNodes.map((n) => {
    const d = dataOf<ProcLaneData>(n);
    const iconW = d.icon ? K.ICON_SIZE + K.ICON_GAP : 0;
    return {
      id: n.id,
      title: wrapProcText(d.title ?? n.id, laneMax - iconW, "header", measure),
      ...(d.icon ? { icon: d.icon } : {}),
    };
  });
  const phases: Band[] = phaseNodes.map((n) => ({
    id: n.id,
    title: wrapProcText(
      dataOf<ProcPhaseData>(n).title ?? n.id,
      phaseMax,
      "header",
      measure,
    ),
  }));
  const laneIndex = new Map(lanes.map((l, i) => [l.id, i]));
  const phaseIndex = new Map(phases.map((p, i) => [p.id, i]));
  const items: Item[] = stepNodes.map((n) => {
    const data = dataOf<ProcStepData>(n);
    const shape = stepShape(data, measure, dir);
    const { du: su, dv: sv } = flowDims(dir, shape.width, shape.height);
    const item: Item = {
      id: n.id,
      data,
      shape,
      annotation: data.stepType === "annotation",
      lane: lanes.length ? (laneIndex.get(data.lane ?? "") ?? 0) : 0,
      phase: phases.length ? (phaseIndex.get(data.phase ?? "") ?? 0) : -1,
      su,
      sv,
      m: { um: 0, up: 0, vm: 0, vp: 0 },
      drag: { um: 0, up: 0, vm: 0, vp: 0 },
      layer: 0,
      pos: 0,
      cu: 0,
      cv: 0,
      blocked: new Set(),
      used: new Map(),
    };
    if (shape.placement === "beside" && shape.text) {
      const t = flowDims(dir, shape.text.width, shape.text.height);
      const kind = data.stepType === "event" ? "event" : "gateway";
      item.outside = { text: shape.text, du: t.du, dv: t.dv, kind };
    }
    return item;
  });
  const byId = new Map(items.map((i) => [i.id, i]));
  const flowStep = (id: string) => {
    const item = byId.get(id);
    return item && !item.annotation ? item : undefined;
  };
  const next: NextEdge[] = byOrder(
    scene.edges.filter(
      (e) =>
        e.type === PROC_NEXT_TYPE && flowStep(e.source) && flowStep(e.target),
    ),
  ).map((e) => {
    const data = dataOf<ProcNextData>(e);
    const content = branchText(data);
    const baseText = content
      ? wrapProcText(content, K.EDGE_LABEL_MAX, "label", measure)
      : undefined;
    const text =
      baseText || protocolLabelSize(data)
        ? withProtocolSize(
            data,
            baseText ?? {
              lines: [],
              width: 0,
              height: 0,
              fontSize: 13,
              lineHeight: 18,
              role: "label" as const,
            },
          )
        : undefined;
    const t = text ? flowDims(dir, text.width, text.height) : { du: 0, dv: 0 };
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      data,
      ...(text ? { text } : {}),
      ldu: t.du,
      ldv: t.dv,
      kind: e.source === e.target ? "self" : "forward",
    };
  });
  const assocs: Assoc[] = byOrder(
    scene.edges.filter(
      (e) =>
        e.type === PROC_ASSOCIATION_TYPE &&
        byId.get(e.source)?.annotation &&
        byId.has(e.target) &&
        e.source !== e.target,
    ),
  ).map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    protocol: e.data ?? {},
  }));
  return { direction: dir, lanes, phases, items, byId, next, assocs };
}

// ── Pass 1: ELK layered ranking ──────────────────────────────────────────────────────

interface ElkOut {
  children?: {
    id: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
  }[];
}

/**
 * Pass 1: ELK layered on the whole step graph (annotations and self loops left out) in the flow
 * direction, through run-elk.ts's shared ELK instance. `considerModelOrder` keeps authored order
 * for ties and in-layer order; the cycle breaker reverses only what a real cycle needs, preferring
 * authored order (as run-elk.ts); with phases, `elk.partitioning` makes every step of phase k rank
 * before every step of phase k + 1. Disconnected components are NOT packed side by side
 * (`separateConnectedComponents: false`): every step shares one set of layers, so the layers
 * elkjs 0.12 does not report can be read back exactly as the clusters of overlapping flow-axis
 * intervals (a tall step of one component can no longer merge two layers of another). Then
 * (phase, ELK layer) is ranked densely, which keeps phases monotonic in any case.
 */
export async function rankProcess(
  model: ProcessModel,
): Promise<Map<string, { layer: number; pos: number }>> {
  const flow = model.items.filter((i) => !i.annotation);
  const out = new Map<string, { layer: number; pos: number }>();
  if (!flow.length) return out;
  const dir = model.direction;
  const phased = model.phases.length > 0;
  const graph = {
    id: "process",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": dir === "TB" ? "DOWN" : "RIGHT",
      "elk.separateConnectedComponents": "false",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.layered.cycleBreaking.strategy": "GREEDY_MODEL_ORDER",
      "elk.spacing.nodeNode": String(K.ITEM_GAP),
      "elk.layered.spacing.nodeNodeBetweenLayers": String(K.CHANNEL_MIN),
      "elk.randomSeed": "1",
      ...(phased ? { "elk.partitioning.activate": "true" } : {}),
    },
    children: flow.map((i) => ({
      id: i.id,
      width:
        i.shape.width +
        (dir === "TB" && i.outside ? i.outside.dv + K.OUTSIDE_GAP : 0),
      height:
        i.shape.height +
        (dir === "LR" && i.outside ? i.outside.dv + K.OUTSIDE_GAP : 0),
      ...(phased
        ? { layoutOptions: { "elk.partitioning.partition": String(i.phase) } }
        : {}),
    })),
    edges: model.next
      .filter((e) => e.kind !== "self")
      .map((e) => ({
        id: `e:${e.id}`,
        sources: [e.source],
        targets: [e.target],
      })),
  };
  const elk = (await loadElk()) as unknown as {
    layout(graph: object): Promise<ElkOut>;
  };
  const laid = await elk.layout(graph);
  const boxes = (laid.children ?? []).map((c) => {
    const x = c.x ?? 0;
    const y = c.y ?? 0;
    const w = c.width ?? 0;
    const h = c.height ?? 0;
    return dir === "TB"
      ? { id: c.id, u0: y, u1: y + h, v: x + w / 2 }
      : { id: c.id, u0: x, u1: x + w, v: y + h / 2 };
  });
  boxes.sort((a, b) => a.u0 - b.u0 || a.v - b.v || (a.id < b.id ? -1 : 1));
  const elkLayer = new Map<string, number>();
  let layer = -1;
  let end = -Infinity;
  for (const box of boxes) {
    if (box.u0 >= end - 0.5) {
      layer += 1;
      end = box.u1;
    } else end = Math.max(end, box.u1);
    elkLayer.set(box.id, layer);
  }
  const keyOf = (i: Item) =>
    [Math.max(0, i.phase), elkLayer.get(i.id) ?? 0] as const;
  const keys = [...new Set(flow.map((i) => keyOf(i).join(":")))]
    .map((k) => k.split(":").map(Number) as [number, number])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const dense = new Map(keys.map((k, idx) => [k.join(":"), idx]));
  const pos = new Map(boxes.map((b) => [b.id, b.v]));
  for (const i of flow)
    out.set(i.id, {
      layer: dense.get(keyOf(i).join(":"))!,
      pos: pos.get(i.id) ?? 0,
    });
  // An early terminal branch should finish beside its decision, not travel alongside the
  // entire successful path because ELK aligned all sinks. Move only genuine end steps within
  // the same phase; authored phase order, cycles and steps with outgoing work stay intact.
  for (const item of flow) {
    if (
      item.data.stepType !== "end" ||
      model.next.some((edge) => edge.source === item.id)
    )
      continue;
    const incoming = model.next.filter((edge) => edge.target === item.id);
    if (!incoming.length) continue;
    const firstInPhase = Math.min(
      ...flow
        .filter((other) => other.phase === item.phase)
        .map((other) => out.get(other.id)!.layer),
    );
    const earliest = Math.max(
      firstInPhase,
      Math.max(...incoming.map((edge) => out.get(edge.source)!.layer)) + 1,
    );
    const current = out.get(item.id)!;
    if (earliest < current.layer)
      out.set(item.id, { ...current, layer: earliest });
  }
  return out;
}

// ── The branch side rule ─────────────────────────────────────────────────────────────

/**
 * The side each forward branch of one step leaves by (see the file header). `dv` is the target's
 * cross offset, `layers` how many layers on it lies, `clear` whether nothing stands between the
 * two on the step's centre line; `blocked` lists sides the step cannot give out. Pure.
 */
export function branchSides(
  branches: readonly {
    id: string;
    dv: number;
    layers: number;
    clear: boolean;
  }[],
  blocked: readonly ("-v" | "+v")[] = [],
): Map<string, BranchSide> {
  const TOL = 4;
  const result = new Map<string, BranchSide>();
  if (!branches.length) return result;
  if (branches.length === 1) {
    result.set(branches[0]!.id, "+u");
    return result;
  }
  const sorted = [...branches].sort(
    (a, b) => a.dv - b.dv || a.layers - b.layers || (a.id < b.id ? -1 : 1),
  );
  type Want = BranchSide | "either";
  const want = (b: (typeof sorted)[number]): Want =>
    Math.abs(b.dv) <= TOL
      ? b.clear
        ? "+u"
        : "either"
      : b.dv < 0
        ? "-v"
        : "+v";
  const wanted = new Map<string, BranchSide>();
  if (sorted.length === 2) {
    const [a, b] = sorted as [(typeof sorted)[0], (typeof sorted)[0]];
    const wa = want(a);
    const wb = want(b);
    const other = (s: BranchSide): BranchSide => (s === "-v" ? "+v" : "-v");
    if (wa === "+u" && wb === "+u") {
      const [near, far] = a.layers <= b.layers ? [a, b] : [b, a];
      wanted.set(near.id, "+u").set(far.id, "+v");
    } else if (wa === "+u" || wb === "+u") {
      const [straight, rest] = wa === "+u" ? [a, b] : [b, a];
      const wr = want(rest);
      wanted
        .set(straight.id, "+u")
        .set(rest.id, wr === "either" ? "+v" : (wr as BranchSide));
    } else if (wa === "either" && wb === "either") {
      wanted.set(a.id, "-v").set(b.id, "+v");
    } else if (wa === "either" || wb === "either") {
      const [loose, fixed] = wa === "either" ? [a, b] : [b, a];
      const side = want(fixed) as BranchSide;
      wanted.set(fixed.id, side).set(loose.id, other(side));
    } else if (wa !== wb) {
      wanted.set(a.id, wa).set(b.id, wb);
    } else {
      // Both on one side: the nearer continues, the farther takes the side.
      const [near, far] = Math.abs(a.dv) <= Math.abs(b.dv) ? [a, b] : [b, a];
      wanted.set(near.id, "+u").set(far.id, wa);
    }
  } else
    sorted.forEach((b, idx) =>
      wanted.set(
        b.id,
        idx === 0 ? "-v" : idx === sorted.length - 1 ? "+v" : "+u",
      ),
    );
  // A blocked side is never given out. Two passes, so the result does not depend on the order of
  // the branches (it mirrors with them): every branch whose wanted side is free keeps it; then
  // each other branch takes +u when no one has it, else the other free side, else +u.
  const taken = new Set<BranchSide>();
  const pending: string[] = [];
  for (const b of sorted) {
    const side = wanted.get(b.id)!;
    if (side === "+u" || (!blocked.includes(side) && !taken.has(side))) {
      taken.add(side);
      result.set(b.id, side);
    } else pending.push(b.id);
  }
  for (const id of pending) {
    const other: BranchSide = wanted.get(id) === "-v" ? "+v" : "-v";
    const side: BranchSide = !taken.has("+u")
      ? "+u"
      : !blocked.includes(other) && !taken.has(other)
        ? other
        : "+u";
    taken.add(side);
    result.set(id, side);
  }
  return result;
}

// ── Pass 2 and 3: banding, placement, labels, routing ────────────────────────────────

interface Row {
  phase: number;
  items: Item[];
  minus: number;
  plus: number;
  u0: number;
  cu: number;
  u1: number;
}

/** Tracks wanted per routing line, measured by the first round (see `placeProcess`). */
type Demand = Map<string, number>;

/** Pass 2 and 3 on a ranked model. Pure: the model is never changed. */
export function placeProcess(
  model: ProcessModel,
  ranks: ReadonlyMap<string, { layer: number; pos: number }>,
  overrides?: ProcessLayoutOverrides,
): ProcessLayoutWithDrag {
  // Rounds: the first (`count`) only counts how many parallel tracks each channel and gutter
  // needs; the second places with that demand. Placed that way, a line can come to hold more
  // tracks than the first round counted (the bands moved, so routes did); only when some line
  // then holds more than its range fits a track apart does a third round place with the larger
  // of both demands. Sizing never looks at overrides, so a dragged step never resizes the bands
  // (P4c: others stay put): with overrides the second round routes exactly as without them but
  // only measures, and the last places with the overrides. A dragged step is clamped with its
  // drag footprint (`stepRoom`), which needs no routing; every layout carries it per step
  // (`dragFacts`) and `dragClamp` reads it there, so the drag preview and the drop always agree.
  // Each round works on its own copy of the model.
  const dragged = Object.keys(overrides?.positions ?? {}).length > 0;
  const first = placeOnce(structuredClone(model), ranks, new Map(), "count");
  const second = placeOnce(
    structuredClone(model),
    ranks,
    first.demand,
    dragged ? "measure" : "place",
  );
  let demand = first.demand;
  if (second.overflow) {
    demand = new Map(demand);
    for (const [key, count] of second.demand)
      demand.set(key, Math.max(count, demand.get(key) ?? 0));
  } else if (!dragged) return second.layout;
  return placeOnce(structuredClone(model), ranks, demand, "place", overrides)
    .layout;
}

/**
 * DG-94 P4c (additive): one scene's sizing, prepared once: `auto` is exactly
 * `placeProcess(model, ranks)`, and `place(overrides)` is exactly
 * `placeProcess(model, ranks, overrides)` (the second round's `measure` and `place` modes size
 * alike) at the cost of one placement, so a manual process is ranked and sized once and every
 * later drag re-places it with one round. The model is never changed.
 */
export interface PreparedProcess {
  auto: ProcessLayoutWithDrag;
  place(overrides: ProcessLayoutOverrides): ProcessLayoutWithDrag;
}

export function prepareProcess(
  model: ProcessModel,
  ranks: ReadonlyMap<string, { layer: number; pos: number }>,
): PreparedProcess {
  const first = placeOnce(structuredClone(model), ranks, new Map(), "count");
  const second = placeOnce(
    structuredClone(model),
    ranks,
    first.demand,
    "place",
  );
  let demand = first.demand;
  let auto = second.layout;
  if (second.overflow) {
    demand = new Map(demand);
    for (const [key, count] of second.demand)
      demand.set(key, Math.max(count, demand.get(key) ?? 0));
    auto = placeOnce(structuredClone(model), ranks, demand, "place").layout;
  }
  return {
    auto,
    place: (overrides) =>
      Object.keys(overrides.positions ?? {}).length === 0
        ? auto
        : placeOnce(structuredClone(model), ranks, demand, "place", overrides)
            .layout,
  };
}

/**
 * DG-94 P4c (additive): `prepareProcess`, then the overrides `resolve` derives from the
 * automatic layout: `{ auto, layout }`, `layout` being `auto` itself when there is no position.
 */
export function placeProcessWith(
  model: ProcessModel,
  ranks: ReadonlyMap<string, { layer: number; pos: number }>,
  resolve: (auto: ProcessLayoutWithDrag) => ProcessLayoutOverrides | undefined,
): { auto: ProcessLayoutWithDrag; layout: ProcessLayoutWithDrag } {
  const prepared = prepareProcess(model, ranks);
  const overrides = resolve(prepared.auto);
  return {
    auto: prepared.auto,
    layout: overrides ? prepared.place(overrides) : prepared.auto,
  };
}

/** `r` with its `side` edge moved `by` px inwards. */
function shrinkSide(r: ProcRect, side: ProcSide, by: number): ProcRect {
  if (!by) return r;
  switch (side) {
    case "top":
      return { ...r, y: r.y + by, height: r.height - by };
    case "bottom":
      return { ...r, height: r.height - by };
    case "left":
      return { ...r, x: r.x + by, width: r.width - by };
    case "right":
      return { ...r, width: r.width - by };
  }
}

/** A flow-terms room as distances past each screen side (TB: u is y; LR: u is x). */
function screenReserve(dir: ProcLayoutDirection, r: FlowRoom): StepReserve {
  return dir === "TB"
    ? { top: r.um, bottom: r.up, left: r.vm, right: r.vp }
    : { left: r.um, right: r.up, top: r.vm, bottom: r.vp };
}

/**
 * What `dragClamp` needs per step, emitted by the layout itself (outside the contract types,
 * src/spec/flow-spec/process-layout.ts, on the object `layoutProcess` returns): the step's drag
 * footprint past each side of its shape (`stepRoom`), and its automatic top-left, where a
 * missing or non-finite dragged coordinate keeps it. Neither depends on where any step was placed,
 * so every layout of one scene (automatic, or after earlier drops) carries the same facts.
 */
export interface ProcessDragFacts {
  reserve: StepReserve;
  auto: { x: number; y: number };
}

/**
 * A process layout as `layoutProcess` returns it: the contract plus each step's drag facts, in
 * an object without a prototype (a step may be called `__proto__`); read them with
 * `Object.hasOwn`, as `dragClamp` does, since a clone or a JSON round trip gives a plain object.
 */
export type ProcessLayoutWithDrag = ProcessLayout & {
  dragFacts?: Readonly<Record<string, ProcessDragFacts>>;
};

/** Steps by id per layout object: `dragClamp` runs on every pointer move. */
const stepsById = new WeakMap<
  ProcessLayout,
  Map<string, ProcessLayout["steps"][number]>
>();

/**
 * P4c — where step `id` lands when dragged to top-left `position`: clamped (`clampStepPosition`)
 * so its whole drag footprint stays inside its cell — its shape, the text beside it, its branch
 * labels on every side they may take after the move, its side stubs, self loops and the escapes
 * its routes need, each CLEAR off the cell's rules (`stepRoom`). Pure and cheap: a lookup.
 *
 * How to call it: pass ANY layout `layoutProcess` (or the family) made of the scene, with the same
 * direction and text measure — the automatic one, or the one on screen after earlier drops: the
 * footprint and the automatic position ride on it (`ProcessDragFacts`) and no placement changes
 * them. Call it on every pointer move to preview, then lay out with `overrides.positions[id]` set
 * to the pointer position or to this result (the clamp is idempotent): the laid-out step's
 * top-left is exactly this point. One rule for a missing or non-finite coordinate, here and in
 * the layout: it keeps the step's automatic coordinate. A layout without drag facts (not made by
 * `layoutProcess`, or stripped of them) clamps the shape alone into its cell and keeps the
 * step's coordinate in that layout. An id that is not a step of `layout` returns finite
 * coordinates rounded and NaN for a missing or non-finite one (the layout ignores an override
 * for an id it does not know).
 *
 * The older form `dragClamp(scene, layout, id, position)` still works and ignores `scene`; it
 * stays so code written against the earlier signature (P4a merged it) keeps building.
 */
export function dragClamp(
  layout: ProcessLayout,
  id: string,
  position: { x?: number; y?: number },
): { x: number; y: number };
/** @deprecated `scene` is not read: call `dragClamp(layout, id, position)`. */
export function dragClamp(
  scene: ProcessScene,
  layout: ProcessLayout,
  id: string,
  position: { x?: number; y?: number },
): { x: number; y: number };
export function dragClamp(
  ...args:
    | [ProcessLayout, string, { x?: number; y?: number }]
    | [ProcessScene, ProcessLayout, string, { x?: number; y?: number }]
): { x: number; y: number } {
  // The new form starts with the layout (a `steps` array), the old one with the scene. Never
  // the argument count or the id's type: a new-form call with a trailing argument or an id that
  // is not a string stays the new form.
  const first = args[0] as { steps?: unknown } | null | undefined;
  const [layout, id, position] = (
    Array.isArray(first?.steps) ? args : args.slice(1)
  ) as [ProcessLayout, string, { x?: number; y?: number }];
  let steps = stepsById.get(layout);
  if (!steps) {
    steps = new Map(layout.steps.map((st) => [st.id, st]));
    stepsById.set(layout, steps);
  }
  const g = steps.get(id);
  const value = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) ? v : undefined;
  const x = value(position.x);
  const y = value(position.y);
  if (!g)
    return {
      x: x === undefined ? NaN : Math.round(x),
      y: y === undefined ? NaN : Math.round(y),
    };
  const all = (layout as ProcessLayoutWithDrag).dragFacts;
  const facts = all && Object.hasOwn(all, id) ? all[id] : undefined;
  const auto = facts?.auto ?? { x: g.rect.x, y: g.rect.y };
  return clampStepPosition(
    { x: x ?? auto.x, y: y ?? auto.y },
    g.rect,
    g.cell,
    facts?.reserve,
  );
}

interface Index {
  out: Map<string, NextEdge[]>;
  into: Map<string, NextEdge[]>;
  assocOf: Map<string, Assoc[]>;
}

function indexEdges(model: ProcessModel): Index {
  const out = new Map<string, NextEdge[]>();
  const into = new Map<string, NextEdge[]>();
  const assocOf = new Map<string, Assoc[]>();
  const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const e of model.next) {
    push(out, e.source, e);
    push(into, e.target, e);
  }
  for (const a of model.assocs) push(assocOf, a.source, a);
  return { out, into, assocOf };
}

function buildRows(
  model: ProcessModel,
  ranks: ReadonlyMap<string, { layer: number; pos: number }>,
  index: Index,
): Row[] {
  const flow = model.items.filter((i) => !i.annotation);
  for (const i of flow) {
    const r = ranks.get(i.id);
    i.layer = r?.layer ?? 0;
    i.pos = r?.pos ?? 0;
  }
  const phaseCount = Math.max(1, model.phases.length);
  // Layers per phase, in order; a phase without steps gets one empty layer.
  const layersOfPhase: number[][] = Array.from(
    { length: phaseCount },
    () => [],
  );
  for (const i of flow) {
    const p = Math.max(0, i.phase);
    if (!layersOfPhase[p]!.includes(i.layer)) layersOfPhase[p]!.push(i.layer);
  }
  const rows: Row[] = [];
  const rowOfLayer = new Map<number, number>();
  layersOfPhase.forEach((layers, p) => {
    const phase = model.phases.length ? p : -1;
    if (!layers.length) {
      rows.push({ phase, items: [], minus: 0, plus: 0, u0: 0, cu: 0, u1: 0 });
      return;
    }
    for (const l of [...layers].sort((a, b) => a - b)) {
      rowOfLayer.set(l, rows.length);
      rows.push({ phase, items: [], minus: 0, plus: 0, u0: 0, cu: 0, u1: 0 });
    }
  });
  for (const i of flow) i.layer = rowOfLayer.get(i.layer)!;
  // Annotations: beside their first target when it shares their phase, else the first row of
  // their own phase.
  const firstRowOfPhase = (phase: number) => {
    const idx = rows.findIndex((r) => r.phase === phase);
    return idx < 0 ? 0 : idx;
  };
  for (const a of model.items.filter((i) => i.annotation)) {
    const link = index.assocOf.get(a.id)?.[0];
    const target = link ? model.byId.get(link.target) : undefined;
    if (target && !target.annotation && target.phase === a.phase) {
      a.layer = target.layer;
      a.pos = target.pos;
    } else {
      a.layer = firstRowOfPhase(a.phase);
      a.pos = Number.MAX_SAFE_INTEGER;
    }
  }
  for (const i of model.items) rows[i.layer]!.items.push(i);
  for (const e of model.next) {
    if (e.kind === "self") continue;
    const s = model.byId.get(e.source)!;
    const t = model.byId.get(e.target)!;
    e.kind = t.layer > s.layer ? "forward" : "back";
  }
  return rows;
}

/** In-layer order of one lane's items: ELK order, each annotation right after its target. */
function orderGroup(model: ProcessModel, index: Index, items: Item[]): Item[] {
  const flow = items
    .filter((i) => !i.annotation)
    .sort((a, b) => a.pos - b.pos || a.data.order - b.data.order);
  const out: Item[] = [];
  const placed = new Set<string>();
  const notes = items
    .filter((i) => i.annotation)
    .sort((a, b) => a.data.order - b.data.order);
  for (const step of flow) {
    out.push(step);
    for (const note of notes) {
      if (placed.has(note.id)) continue;
      if (index.assocOf.get(note.id)?.[0]?.target !== step.id) continue;
      out.push(note);
      placed.add(note.id);
      if (!step.besideAnnotation) {
        step.besideAnnotation = note.id;
        step.blocked.add("+v");
      }
    }
  }
  for (const note of notes) if (!placed.has(note.id)) out.push(note);
  void model;
  return out;
}

/**
 * The most branch labels that can land on a step's `+u` stub, before anything is placed: which
 * branches take the side ports depends on where their targets end up, so every label that can
 * land there counts. `forward` / `back` are the step's outgoing edges of each kind (`labelled…`
 * of them carry a label) and `freeSides` how many of its two side ports it may give out.
 *
 * By the branch rule (`branchSides`) one forward edge always continues by `+u`; two take one or
 * two sides; three or more take both free sides (leftmost and rightmost), so their middles share
 * `+u`. Back edges then take the sides left free, one each, and the rest fall back to `+u`
 * (`backSides` in `placeOnce`). The worst case over every possible number of forward sides
 * counts, with the labels on the branches that stay on `+u`. Pure.
 */
export function plusULabels(
  forward: number,
  labelledForward: number,
  back: number,
  labelledBack: number,
  freeSides: number,
): number {
  const fewest =
    forward >= 3
      ? Math.min(freeSides, 2)
      : forward === 2
        ? Math.min(freeSides, 1)
        : 0;
  const most = forward >= 2 ? Math.min(freeSides, 2) : 0;
  let worst = 0;
  for (let sides = fewest; sides <= most; sides++)
    worst = Math.max(
      worst,
      Math.min(labelledForward, forward - sides) +
        Math.min(labelledBack, Math.max(0, back - (freeSides - sides))),
    );
  return worst;
}

/** Room past each side of a shape, in flow terms: (minus u, plus u, minus v, plus v). */
interface FlowRoom {
  um: number;
  up: number;
  vm: number;
  vp: number;
}

/** An outgoing next edge as the room rule sees it: whether it has a label, and its extent. */
interface RoomEdge {
  text: boolean;
  ldu: number;
  ldv: number;
}

/**
 * What decides the room a step reserves; none of it depends on where anything is placed, so
 * every layout of one scene emits the same drag footprint (`ProcessDragFacts`).
 */
interface RoomFacts {
  /** Shape extent along / across the flow. */
  su: number;
  sv: number;
  /** Text beside a small shape, in flow terms. */
  outside?: { du: number; dv: number; kind: "event" | "gateway" };
  /** Outgoing next edges by kind (forward: to a later layer; back: same or earlier; self). */
  forward: RoomEdge[];
  back: RoomEdge[];
  self: RoomEdge[];
  /** Any next edge coming in, self loops aside. */
  incoming: boolean;
  /** A back edge coming in (it may enter by a side). */
  incomingBack: boolean;
  /** An annotation sits right beside the step, on its `+v` side. */
  besideAnnotation: boolean;
  /**
   * The step's band follows another band: routes come into its first layer off the previous
   * band's last routing line, across the rule (`BAND_LEAD`).
   */
  sharedLead: boolean;
}

/**
 * The room a step reserves around its shape (`m`: its beside text, branch labels on every side
 * they may take, side stubs, self loops, each with CLEAR where a route runs), the sides no flow
 * edge may use and the side its self loops take. `drag` is `m` plus the escapes its routes need
 * at the shape's own `−u` and `+u` sides (a row provides those in the automatic layout; a
 * dragged step must keep them inside its cell itself): the footprint `dragClamp` keeps in the
 * cell. Pure.
 */
function stepRoom(f: RoomFacts): {
  m: FlowRoom;
  drag: FlowRoom;
  blocked: Set<ASide>;
  loopSide?: ASide;
} {
  const G = K.LABEL_GAP;
  const m: FlowRoom = { um: 0, up: 0, vm: 0, vp: 0 };
  const blocked = new Set<ASide>(f.besideAnnotation ? ["+v"] : []);
  let loopSide: ASide | undefined;
  const room = (side: "-v" | "+v", value: number) => {
    if (side === "+v") m.vp = Math.max(m.vp, value);
    else m.vm = Math.max(m.vm, value);
  };
  if (f.outside) {
    // An event's text is centred on its +v side; a gateway's sits on +v above the centre line.
    m.vp = Math.max(m.vp, K.OUTSIDE_GAP + f.outside.dv);
    if (f.outside.kind === "event") {
      blocked.add("+v");
      const over = Math.max(0, Math.ceil((f.outside.du - f.su) / 2));
      m.um = Math.max(m.um, over);
      m.up = Math.max(m.up, over);
    } else m.um = Math.max(m.um, f.outside.du + G - f.su / 2);
  }
  const { forward, back, self: selfs } = f;
  if (selfs.length) {
    // Loops go up from a side stub; never through text beside the step or an annotation.
    const side: "-v" | "+v" = f.outside || blocked.has("+v") ? "-v" : "+v";
    loopSide = side;
    blocked.add(side);
    const labels = selfs.reduce(
      (sum: number, e) => sum + (e.text ? e.ldv + G : 0),
      G as number,
    );
    const n = selfs.length;
    room(side, Math.max(K.LOOP_OUT, labels + G) + (n - 1) * K.TRACK + K.CLEAR);
    m.um = Math.max(m.um, K.LOOP_OUT + (n - 1) * K.TRACK + K.CLEAR);
    const du = Math.max(0, ...selfs.map((e) => e.ldu));
    // Loop labels sit below the stub (the loops go up).
    m.up = Math.max(m.up, du + G - f.su / 2);
  }
  const outs = [...forward, ...back];
  const sideExits = forward.length >= 2 || back.length > 0;
  const labelled = outs.filter((e) => e.text);
  const ldv = Math.max(0, ...labelled.map((e) => e.ldv));
  const ldu = Math.max(0, ...labelled.map((e) => e.ldu));
  for (const side of ["-v", "+v"] as const) {
    if (blocked.has(side)) continue;
    if (sideExits)
      room(side, Math.max(K.ESCAPE, ldv ? ldv + 2 * G : 0) + K.CLEAR);
    if (f.incomingBack) room(side, K.END_ESCAPE + K.CLEAR);
  }
  if (sideExits && ldu) {
    // A side label sits above its stub, or below when something is above.
    m.um = Math.max(m.um, ldu + G - f.su / 2);
    m.up = Math.max(m.up, ldu + G - f.su / 2);
  }
  // Labels that can land on +u; they stack along the stub. Which branches take the sides
  // depends on where their targets end up, so this counts the worst case (`plusULabels`).
  const freeSides = (["-v", "+v"] as const).filter(
    (x) => !blocked.has(x),
  ).length;
  const onU = plusULabels(
    forward.length,
    forward.filter((e) => e.text).length,
    back.length,
    back.filter((e) => e.text).length,
    freeSides,
  );
  const stacked = labelled.length && onU ? onU * (ldu + G) + G : 0;
  if (labelled.length) {
    m.up = Math.max(m.up, stacked);
    // A +u label sits right of its stub, or left of it when the right is taken.
    m.vp = Math.max(m.vp, G + ldv - f.sv / 2);
    m.vm = Math.max(m.vm, G + ldv - f.sv / 2);
  }
  const whole = (r: FlowRoom): FlowRoom => ({
    um: Math.ceil(Math.max(0, r.um)),
    up: Math.ceil(Math.max(0, r.up)),
    vm: Math.ceil(Math.max(0, r.vm)),
    vp: Math.ceil(Math.max(0, r.vp)),
  });
  // A dragged step's own escapes: an edge coming in at −u (a full END_ESCAPE final segment, CLEAR
  // off the cell's rule; in a band after another, off that band's last line across the rule, so
  // BAND_LEAD as in the automatic layout) and the +u stub (past any labels stacked on it), CLEAR
  // off the cell's rule.
  const drag = { ...m };
  if (f.incoming)
    drag.um = Math.max(
      drag.um,
      f.sharedLead ? K.BAND_LEAD : K.END_ESCAPE + K.CLEAR,
    );
  if (outs.length)
    drag.up = Math.max(drag.up, Math.max(K.ESCAPE, stacked) + K.CLEAR);
  return {
    m: whole(m),
    drag: whole(drag),
    blocked,
    ...(loopSide ? { loopSide } : {}),
  };
}

/** Room each shape reserves for its beside text, branch labels, side stubs and self loops. */
function reserveRoom(model: ProcessModel, rows: Row[], index: Index) {
  for (const row of rows) {
    const lanes = new Map<number, Item[]>();
    for (const i of row.items)
      lanes.set(i.lane, [...(lanes.get(i.lane) ?? []), i]);
    row.items = [...lanes.keys()]
      .sort((a, b) => a - b)
      .flatMap((lane) => orderGroup(model, index, lanes.get(lane)!));
  }
  const roomEdge = (e: NextEdge): RoomEdge => ({
    text: !!e.text,
    ldu: e.ldu,
    ldv: e.ldv,
  });
  for (const i of model.items) {
    const outs = index.out.get(i.id) ?? [];
    const ins = index.into.get(i.id) ?? [];
    const room = stepRoom({
      su: i.su,
      sv: i.sv,
      ...(i.outside
        ? {
            outside: {
              du: i.outside.du,
              dv: i.outside.dv,
              kind: i.outside.kind,
            },
          }
        : {}),
      forward: outs.filter((e) => e.kind === "forward").map(roomEdge),
      back: outs.filter((e) => e.kind === "back").map(roomEdge),
      self: outs.filter((e) => e.kind === "self").map(roomEdge),
      incoming: ins.some((e) => e.kind !== "self"),
      incomingBack: ins.some((e) => e.kind === "back"),
      besideAnnotation: !!i.besideAnnotation,
      sharedLead: model.phases.length > 0 && i.phase > 0,
    });
    i.m = room.m;
    i.drag = room.drag;
    for (const side of room.blocked) i.blocked.add(side);
    if (room.loopSide) i.loopSide = room.loopSide;
  }
  // A row without items (a phase without steps) has no extent: `placeOnce` sizes that band.
  for (const row of rows) {
    row.minus = Math.max(0, ...row.items.map((i) => i.su / 2 + i.m.um));
    row.plus = Math.max(0, ...row.items.map((i) => i.su / 2 + i.m.up));
  }
}

const footprintW = (i: Item) => i.m.vm + i.sv + i.m.vp;
/** Half the spread of `tracks` parallel tracks around their line. */
const spreadHalf = (tracks: number) =>
  Math.ceil((Math.max(1, tracks) - 1) * (K.TRACK / 2));
/** Pad between a lane rule and the first footprint across the flow: a gutter line, its tracks. */
const lanePad = (tracks: number) =>
  Math.max(K.LANE_PAD, K.RULE_GAP + 2 * spreadHalf(tracks) + K.CLEAR + 8);

interface Placed {
  layout: ProcessLayout;
  demand: Demand;
  /** Some routing line holds more tracks than its range fits a track apart. */
  overflow: boolean;
}

/**
 * One placement round. `mode`: `count`, the first round, only counts tracks (its penalised route
 * searches get a tenth of their share, its routes are not nudged); `measure` routes exactly as
 * `place` does (the automatic second round, measured for a drop) but does not nudge; `place`
 * gives the layout.
 */
function placeOnce(
  model: ProcessModel,
  ranks: ReadonlyMap<string, { layer: number; pos: number }>,
  demand: Demand,
  mode: "count" | "measure" | "place",
  overrides?: ProcessLayoutOverrides,
): Placed {
  const index = indexEdges(model);
  const rows = buildRows(model, ranks, index);
  reserveRoom(model, rows, index);
  const dir = model.direction;
  const TB = dir === "TB";
  const hasLanes = model.lanes.length > 0;
  const hasPhases = model.phases.length > 0;
  const laneCount = Math.max(1, model.lanes.length);
  const P = { x: K.HEADER_PAD_X, y: K.HEADER_PAD_Y };
  const G = K.LABEL_GAP;
  const iconW = (b: Band) => (b.icon ? K.ICON_SIZE + K.ICON_GAP : 0);
  const want = (key: string) => demand.get(key) ?? 0;

  // ── header thickness and band needs ──
  // Lane headers: TB a strip across the top of each column; LR a strip at the left of each row.
  const laneHeaderU = !hasLanes
    ? 0
    : TB
      ? Math.max(
          K.HEADER_MIN_H,
          ...model.lanes.map(
            (l) => Math.max(l.title.height, l.icon ? K.ICON_SIZE : 0) + 2 * P.y,
          ),
        )
      : Math.max(
          K.SIDE_HEADER_MIN_W,
          ...model.lanes.map((l) => l.title.width + iconW(l) + 2 * P.x),
        );
  const laneNeedV = (l: Band) =>
    TB
      ? l.title.width + iconW(l) + 2 * P.x
      : Math.max(l.title.height, l.icon ? K.ICON_SIZE : 0) + 2 * P.y;
  // Phase headers: TB a strip at the left of each row; LR a strip across the top of each column.
  const phaseHeaderV = !hasPhases
    ? 0
    : TB
      ? Math.max(
          K.SIDE_HEADER_MIN_W,
          ...model.phases.map((p) => p.title.width + 2 * P.x),
        )
      : Math.max(
          K.HEADER_MIN_H,
          ...model.phases.map((p) => p.title.height + 2 * P.y),
        );
  const phaseNeedU = (p: Band) =>
    TB ? p.title.height + 2 * P.y : p.title.width + 2 * P.x;

  // ── u: rows, channels, phase bands; routing lines off every rule ──
  // Each routing line along u carries the range its tracks may take (`SpreadLine.lo` / `hi`):
  // `nudgeRoutes` keeps them there even when a line ends up holding more tracks than it was
  // sized for (an override, or demand that grew in the second round).
  const phaseCount = Math.max(1, model.phases.length);
  const bandRows: number[][] = Array.from({ length: phaseCount }, () => []);
  rows.forEach((r, k) => bandRows[Math.max(0, r.phase)]!.push(k));
  const bandU: { u0: number; u1: number }[] = [];
  /** Channel routing lines along u, keyed for the track demand, with their track ranges. */
  const uChannels: { key: string; at: number; lo: number; hi: number }[] = [];
  const spreadOf = (key: string) => 2 * spreadHalf(want(key));
  /**
   * A channel between two layers: ESCAPE below the upper layer, its tracks, END_ESCAPE above the
   * lower layer (CHANNEL_MIN with one track).
   */
  const interiorGap = (k: number) =>
    Math.max(K.CHANNEL_MIN, K.ESCAPE + spreadOf(`g:${k}`) + K.END_ESCAPE);
  let u = laneHeaderU;
  for (let b = 0; b < phaseCount; b++) {
    const list = bandRows[b]!;
    const first = list[0]!;
    const last = list[list.length - 1]!;
    const empty = list.length === 1 && !rows[first]!.items.length;
    // The first band has a lead line of its own when an edge comes into its first layer (a loop
    // back to the start of the flow): routes come off it into those steps. Every later band
    // shares the previous band's trail line, RULE_GAP beyond its rule, so a band boundary holds
    // one line instead of two. Without a line a band keeps BAND_LEAD before its first layer.
    const entered =
      b === 0 &&
      rows[first]!.items.some((i) =>
        (index.into.get(i.id) ?? []).some((e) => e.kind !== "self"),
      );
    const leadKey = entered ? "top" : undefined;
    const trailKey = b === phaseCount - 1 ? "bottom" : `a:${last + 1}`;
    const need = hasPhases ? phaseNeedU(model.phases[b]!) : 0;
    const bandStart = u;
    if (empty) {
      // No layer: the band's own lines only, each RULE_GAP off its rule and a track apart.
      const lead = leadKey ? K.RULE_GAP + spreadOf(leadKey) + K.TRACK : 0;
      const trail = K.RULE_GAP + spreadOf(trailKey);
      const extent = Math.max(
        K.EMPTY_PHASE,
        need,
        lead + trail + (leadKey ? 0 : K.RULE_GAP),
      );
      if (leadKey)
        uChannels.push({
          key: leadKey,
          at: bandStart + K.RULE_GAP + spreadHalf(want(leadKey)),
          lo: bandStart + K.RULE_GAP,
          hi: bandStart + K.RULE_GAP + spreadOf(leadKey),
        });
      const row = rows[first]!;
      row.u0 = bandStart + Math.floor(extent / 2);
      row.cu = row.u0;
      row.u1 = row.u0;
      u = bandStart + extent;
      uChannels.push({
        key: trailKey,
        at: u - K.RULE_GAP - spreadHalf(want(trailKey)),
        lo: bandStart + (leadKey ? lead : K.RULE_GAP),
        hi: u - K.RULE_GAP,
      });
      bandU.push({ u0: bandStart, u1: u });
      continue;
    }
    const lead = leadKey
      ? Math.max(K.BAND_PAD, K.RULE_GAP + spreadOf(leadKey) + K.END_ESCAPE)
      : K.BAND_LEAD;
    const trail = Math.max(
      K.BAND_TRAIL,
      K.ESCAPE + spreadOf(trailKey) + K.RULE_GAP,
    );
    let content = 0;
    list.forEach((k, idx) => {
      if (idx) content += interiorGap(k);
      content += rows[k]!.minus + rows[k]!.plus;
    });
    const extra = Math.max(0, need - (lead + content + trail));
    u += lead + Math.floor(extra / 2);
    if (leadKey)
      uChannels.push({
        key: leadKey,
        at: bandStart + K.RULE_GAP + spreadHalf(want(leadKey)),
        lo: bandStart + K.RULE_GAP,
        hi: u - K.END_ESCAPE,
      });
    list.forEach((k, idx) => {
      if (idx) {
        const g = interiorGap(k);
        const key = `g:${k}`;
        // The line sits END_ESCAPE (plus half its tracks) above the lower layer: the router
        // takes it for a run across, and the final segment down from any track is a full one.
        uChannels.push({
          key,
          at: u + g - K.END_ESCAPE - spreadHalf(want(key)),
          lo: u + K.ESCAPE,
          hi: u + g - K.END_ESCAPE,
        });
        u += g;
      }
      const row = rows[k]!;
      row.u0 = u;
      row.cu = u + Math.round(row.minus);
      row.u1 = row.cu + Math.round(row.plus);
      u = row.u1;
    });
    const lastU1 = u;
    u += trail + Math.ceil(extra / 2);
    uChannels.push({
      key: trailKey,
      at: u - K.RULE_GAP - spreadHalf(want(trailKey)),
      lo: lastU1 + K.ESCAPE,
      hi: u - K.RULE_GAP,
    });
    bandU.push({ u0: bandStart, u1: u });
  }
  const totalU = u;

  // ── v: lanes with their gutters ──
  const groupsByLane: Item[][][] = Array.from({ length: laneCount }, () =>
    rows.map(() => []),
  );
  rows.forEach((row, k) => {
    for (const i of row.items) groupsByLane[i.lane]![k]!.push(i);
  });
  const groupW = (g: Item[]) =>
    g.reduce((sum, i) => sum + footprintW(i), 0) +
    Math.max(0, g.length - 1) * K.ITEM_GAP;
  const laneV: { v0: number; v1: number; padL: number; padR: number }[] = [];
  let v = phaseHeaderV;
  for (let l = 0; l < laneCount; l++) {
    const inner = Math.max(
      hasLanes ? K.LANE_MIN : 0,
      ...groupsByLane[l]!.map(groupW),
    );
    const padL = lanePad(want(`${l}:l`));
    const padR = lanePad(want(`${l}:r`));
    const extent = Math.max(
      inner + padL + padR,
      hasLanes ? laneNeedV(model.lanes[l]!) : 0,
    );
    laneV.push({ v0: v, v1: v + Math.ceil(extent), padL, padR });
    v += Math.ceil(extent);
  }
  const totalV = v;
  // Gutter tracks stay RULE_GAP off the lane rule and CLEAR off the footprints.
  const vGutters = laneV.flatMap((l, lane) => [
    {
      key: `${lane}:l`,
      at: l.v0 + K.RULE_GAP + spreadHalf(want(`${lane}:l`)),
      lo: l.v0 + K.RULE_GAP,
      hi: l.v0 + l.padL - K.CLEAR,
    },
    {
      key: `${lane}:r`,
      at: l.v1 - K.RULE_GAP - spreadHalf(want(`${lane}:r`)),
      lo: l.v1 - l.padR + K.CLEAR,
      hi: l.v1 - K.RULE_GAP,
    },
  ]);

  // ── cross placement inside each lane: centred, then median sweeps ──
  for (const row of rows) for (const i of row.items) i.cu = row.cu;
  const neighbours = new Map<string, { up: Item[]; down: Item[] }>();
  for (const i of model.items) neighbours.set(i.id, { up: [], down: [] });
  for (const e of model.next) {
    if (e.kind === "self") continue;
    const s = model.byId.get(e.source)!;
    const t = model.byId.get(e.target)!;
    if (s.layer === t.layer) continue;
    const [a, b] = s.layer < t.layer ? [s, t] : [t, s];
    neighbours.get(b.id)!.up.push(a);
    neighbours.get(a.id)!.down.push(b);
  }
  const placeGroup = (
    group: Item[],
    lane: number,
    desired: (i: Item) => number | undefined,
  ) => {
    if (!group.length) return;
    const { v0, v1, padL, padR } = laneV[lane]!;
    const lo = v0 + padL;
    const hi = v1 - padR;
    // Footprint left edges.
    const total = groupW(group);
    let cursor = lo + Math.floor((hi - lo - total) / 2);
    const x = group.map((i) => {
      const at = cursor;
      cursor += footprintW(i) + K.ITEM_GAP;
      return at;
    });
    const wanted = group.map((i, idx) => {
      const d = desired(i);
      return d === undefined ? x[idx]! : Math.round(d - i.sv / 2 - i.m.vm);
    });
    for (let idx = 0; idx < group.length; idx++) {
      const min = idx
        ? x[idx - 1]! + footprintW(group[idx - 1]!) + K.ITEM_GAP
        : lo;
      x[idx] = Math.max(wanted[idx]!, min);
    }
    for (let idx = group.length - 1; idx >= 0; idx--) {
      const max =
        idx < group.length - 1
          ? x[idx + 1]! - K.ITEM_GAP - footprintW(group[idx]!)
          : hi - footprintW(group[idx]!);
      x[idx] = Math.min(x[idx]!, max);
    }
    for (let idx = 0; idx < group.length; idx++) {
      const min = idx
        ? x[idx - 1]! + footprintW(group[idx - 1]!) + K.ITEM_GAP
        : lo;
      x[idx] = Math.max(x[idx]!, min);
    }
    group.forEach((i, idx) => {
      i.cv = x[idx]! + i.m.vm + i.sv / 2;
    });
  };
  const median = (values: number[]) => {
    if (!values.length) return undefined;
    const s = [...values].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
  };
  const groupsInRow = (k: number) =>
    groupsByLane.map((byRow, lane) => ({ lane, group: byRow[k]! }));
  for (let k = 0; k < rows.length; k++)
    for (const { lane, group } of groupsInRow(k))
      placeGroup(group, lane, () => undefined);
  const annotationDesired = (i: Item, group: Item[]) => {
    const idx = group.indexOf(i);
    const before = group[idx - 1];
    if (!before || before.besideAnnotation !== i.id) return undefined;
    return (
      before.cv + before.sv / 2 + before.m.vp + K.ITEM_GAP + i.m.vm + i.sv / 2
    );
  };
  // Down, up, down, up, down: the last sweep aligns each step with its predecessors, so a
  // branch that continues with the flow runs straight.
  for (let sweep = 0; sweep < 5; sweep++) {
    const down = sweep % 2 === 0;
    const order = rows.map((_, k) => k);
    if (!down) order.reverse();
    for (const k of order)
      for (const { lane, group } of groupsInRow(k))
        placeGroup(group, lane, (i) => {
          if (i.annotation) return annotationDesired(i, group);
          // Neighbours in the same lane first (a chain in one lane then runs straight; a
          // cross-lane edge needs a run across anyway), the sweep's direction first.
          const n = neighbours.get(i.id)!;
          const primary = down ? n.up : n.down;
          const secondary = down ? n.down : n.up;
          const same = (list: Item[]) => list.filter((o) => o.lane === i.lane);
          const list = [
            same(primary),
            same(secondary),
            primary,
            secondary,
          ].find((l) => l.length);
          return list ? median(list.map((o) => o.cv)) : undefined;
        });
  }
  // Annotations follow their final target position.
  for (let k = 0; k < rows.length; k++)
    for (const { lane, group } of groupsInRow(k))
      if (group.some((i) => i.annotation))
        placeGroup(group, lane, (i) =>
          i.annotation ? annotationDesired(i, group) : i.cv,
        );

  // ── screen mapping and bands ──
  const R = (u0: number, v0: number, du: number, dv: number): ProcRect =>
    TB
      ? { x: v0, y: u0, width: dv, height: du }
      : { x: u0, y: v0, width: du, height: dv };
  const Pt = (pu: number, pv: number): ProcPoint =>
    TB ? { x: pv, y: pu } : { x: pu, y: pv };
  const S: Record<ASide, ProcSide> = TB
    ? { "-u": "top", "+u": "bottom", "-v": "left", "+v": "right" }
    : { "-u": "left", "+u": "right", "-v": "top", "+v": "bottom" };
  const size = TB
    ? { width: totalV, height: totalU }
    : { width: totalU, height: totalV };
  const centredText = (text: WrappedText, rect: ProcRect, icon?: boolean) => {
    const w = text.width + (icon ? K.ICON_SIZE + K.ICON_GAP : 0);
    const x = rect.x + Math.floor((rect.width - w) / 2);
    const y = rect.y + Math.floor((rect.height - text.height) / 2);
    const tx = x + (icon ? K.ICON_SIZE + K.ICON_GAP : 0);
    return {
      title: textBlock(text, tx, y),
      ...(icon
        ? {
            icon: {
              x,
              y: rect.y + Math.floor((rect.height - K.ICON_SIZE) / 2),
              width: K.ICON_SIZE,
              height: K.ICON_SIZE,
            },
          }
        : {}),
    };
  };
  const lanesOut: ProcessLayout["lanes"] = model.lanes.map((lane, l) => {
    const { v0, v1 } = laneV[l]!;
    const rect = R(0, v0, totalU, v1 - v0);
    const header = R(0, v0, laneHeaderU, v1 - v0);
    const content = R(laneHeaderU, v0, totalU - laneHeaderU, v1 - v0);
    const g: ProcLaneGeometry = {
      rect,
      header,
      content,
      ...centredText(lane.title, header, !!lane.icon),
      orientation: TB ? "column" : "row",
    };
    return { id: lane.id, ...g };
  });
  const phasesOut: ProcessLayout["phases"] = model.phases.map((phase, p) => {
    const { u0, u1 } = bandU[p]!;
    const rect = R(u0, 0, u1 - u0, totalV);
    const header = R(u0, 0, u1 - u0, phaseHeaderV);
    const content = R(u0, phaseHeaderV, u1 - u0, totalV - phaseHeaderV);
    const { title } = centredText(phase.title, header);
    const g: ProcPhaseGeometry = {
      rect,
      header,
      content,
      title,
      orientation: TB ? "row" : "column",
    };
    return { id: phase.id, ...g };
  });
  const cellOf = (i: Item): ProcRect => {
    const lane = hasLanes ? laneV[i.lane]! : undefined;
    const band = hasPhases ? bandU[Math.max(0, i.phase)]! : undefined;
    const u0 = band ? band.u0 : laneHeaderU;
    const u1 = band ? band.u1 : totalU;
    const v0 = lane ? lane.v0 : phaseHeaderV;
    const v1 = lane ? lane.v1 : totalV;
    return R(u0, v0, u1 - u0, v1 - v0);
  };

  // ── drag facts (`dragClamp`): automatic top-left and drag footprint of every step ──
  const dragFacts: Record<string, ProcessDragFacts> = Object.create(null);
  for (const i of model.items)
    dragFacts[i.id] = {
      reserve: screenReserve(dir, i.drag),
      auto: TB
        ? { x: i.cv - i.shape.width / 2, y: i.cu - i.shape.height / 2 }
        : { x: i.cu - i.shape.width / 2, y: i.cv - i.shape.height / 2 },
    };

  // ── overrides (P4c): the dragged top-left, the whole footprint clamped into the cell ──
  for (const [id, position] of Object.entries(overrides?.positions ?? {})) {
    const i = model.byId.get(id);
    if (!i || !position) continue;
    const w = i.shape.width;
    const h = i.shape.height;
    const autoX = TB ? i.cv - w / 2 : i.cu - w / 2;
    const autoY = TB ? i.cu - h / 2 : i.cv - h / 2;
    const finite = (value: unknown, fallback: number) =>
      typeof value === "number" && Number.isFinite(value) ? value : fallback;
    const at = clampStepPosition(
      { x: finite(position.x, autoX), y: finite(position.y, autoY) },
      i.shape,
      cellOf(i),
      screenReserve(dir, i.drag),
    );
    if (TB) {
      i.cv = at.x + w / 2;
      i.cu = at.y + h / 2;
    } else {
      i.cu = at.x + w / 2;
      i.cv = at.y + h / 2;
    }
  }

  const shapeRect = (i: Item) =>
    R(i.cu - i.su / 2, i.cv - i.sv / 2, i.su, i.sv);
  const port = (i: Item, side: ASide): ProcPoint =>
    side === "-u"
      ? Pt(i.cu - i.su / 2, i.cv)
      : side === "+u"
        ? Pt(i.cu + i.su / 2, i.cv)
        : side === "-v"
          ? Pt(i.cu, i.cv - i.sv / 2)
          : Pt(i.cu, i.cv + i.sv / 2);
  const outsideRect = (i: Item): ProcRect | undefined => {
    const o = i.outside;
    if (!o) return undefined;
    const v0 = i.cv + i.sv / 2 + K.OUTSIDE_GAP;
    const u0 =
      o.kind === "event" ? i.cu - Math.round(o.du / 2) : i.cu - G - o.du;
    return R(u0, v0, o.du, o.dv);
  };

  // ── sides: forward by the branch rule, back edges by the side facing their target ──
  const sideOf = new Map<NextEdge, ASide>();
  for (const i of model.items) {
    const outs = (index.out.get(i.id) ?? []).filter(
      (e) => e.kind === "forward",
    );
    const branches = outs.map((e) => {
      const t = model.byId.get(e.target)!;
      const clear = !model.items.some(
        (o) =>
          o !== i &&
          o !== t &&
          o.layer > i.layer &&
          o.layer < t.layer &&
          Math.abs(o.cv - i.cv) < o.sv / 2 + o.m.vm + K.CLEAR,
      );
      return { id: e.id, dv: t.cv - i.cv, layers: t.layer - i.layer, clear };
    });
    const blocked = (["-v", "+v"] as const).filter((s) => i.blocked.has(s));
    const sides = branchSides(branches, blocked);
    for (const e of outs) {
      const side = sides.get(e.id) ?? "+u";
      sideOf.set(e, side);
      if (side !== "+u") i.used.set(side, "out");
    }
  }
  // A back edge may leave by either free side (the one facing its target preferred); both get
  // a label spot now, and the router picks the side (see "routes").
  // A step with several back edges gives each its own side (their labels never stack).
  const backSides = new Map<NextEdge, ASide[]>();
  for (const i of model.items) {
    const backs = (index.out.get(i.id) ?? []).filter((e) => e.kind === "back");
    const taken = new Set<ASide>();
    for (const e of backs) {
      const t = model.byId.get(e.target)!;
      const toward: ASide = t.cv < i.cv ? "-v" : "+v";
      const away: ASide = toward === "-v" ? "+v" : "-v";
      const free = [toward, away].filter(
        (x) => !i.blocked.has(x) && !i.used.has(x) && !taken.has(x),
      );
      const sides: ASide[] =
        backs.length === 1 ? free : free.length ? [free[0]!] : [];
      if (backs.length > 1 && sides[0]) taken.add(sides[0]);
      backSides.set(e, sides.length ? sides : ["+u"]);
    }
  }

  // ── static rects: shapes, texts beside shapes, headers ──
  const shapes = model.items.map((i) => shapeRect(i));
  const besides = model.items
    .map((i) => outsideRect(i))
    .filter((r): r is ProcRect => !!r);
  const headers = [
    ...lanesOut.map((l) => l.header),
    ...phasesOut.map((p) => p.header),
  ];

  // ── branch labels, before any route: in reserved room, clear of everything ──
  const labels = new Map<NextEdge, { rect: ProcRect; escape: number }>();
  const placedLabels: ProcRect[] = [];
  const stubUse = new Map<string, number>();
  const labelFree = (rect: ProcRect, cell: ProcRect) =>
    rectInside(rect, cell) &&
    ![...shapes, ...besides, ...headers, ...placedLabels].some((r) =>
      rectsOverlap(rect, r, 0),
    );
  /**
   * Candidate spots for a label on the stub leaving `i` by `side`, nearest first: along the stub
   * at the next free offset, on one side of the line then the other (`first` decides which).
   * `margin` keeps a shifted spot that far inside the cell on that side (a self loop's outer leg
   * runs just past its label).
   */
  const placeLabel = (
    e: NextEdge,
    i: Item,
    side: ASide,
    first: "minus" | "plus",
    margin = 0,
  ) => {
    if (!e.text)
      return { escape: K.ESCAPE } as {
        rect?: ProcRect;
        escape: number;
        index?: number;
      };
    const key = `${i.id}:${side}`;
    const base = stubUse.get(key) ?? 0;
    const cell = shrinkSide(cellOf(i), S[side], margin);
    const along = side === "+u" ? e.ldu : e.ldv;
    const spots: { rect: ProcRect; offset: number }[] = [];
    for (let step = 0; step < 6; step++) {
      const offset = base + step * 8;
      for (const half of first === "minus"
        ? (["minus", "plus"] as const)
        : (["plus", "minus"] as const)) {
        if (side === "+u") {
          const u0 = i.cu + i.su / 2 + G + offset;
          const v0 = half === "plus" ? i.cv + G : i.cv - G - e.ldv;
          spots.push({ rect: R(u0, v0, e.ldu, e.ldv), offset });
        } else {
          const sign = side === "+v" ? 1 : -1;
          const v0 =
            sign > 0
              ? i.cv + i.sv / 2 + G + offset
              : i.cv - i.sv / 2 - G - offset - e.ldv;
          const u0 = half === "plus" ? i.cu + G : i.cu - G - e.ldu;
          spots.push({ rect: R(u0, v0, e.ldu, e.ldv), offset });
        }
      }
    }
    // A free spot inside the cell (inside the margin: a self loop's outer leg runs just past
    // its label, so a spot past the margin would put the leg on the rule); when none is free,
    // the spot inside it that overlaps the least, nearest first; else the nearest.
    const inside = spots.filter((s) => rectInside(s.rect, cell));
    const overlap = (r: ProcRect) =>
      [...shapes, ...besides, ...headers, ...placedLabels].reduce(
        (sum, o) =>
          sum +
          Math.max(
            0,
            Math.min(r.x + r.width, o.x + o.width) - Math.max(r.x, o.x),
          ) *
            Math.max(
              0,
              Math.min(r.y + r.height, o.y + o.height) - Math.max(r.y, o.y),
            ),
        0,
      );
    const spot =
      inside.find((s) => labelFree(s.rect, cell)) ??
      inside
        .map((s) => ({ s, area: overlap(s.rect) }))
        .reduce<{ s: (typeof spots)[number]; area: number } | undefined>(
          (best, c) => (!best || c.area < best.area ? c : best),
          undefined,
        )?.s ??
      spots[0]!;
    placedLabels.push(spot.rect);
    stubUse.set(key, spot.offset + along + G);
    return {
      rect: spot.rect,
      escape: Math.max(K.ESCAPE, spot.offset + along + 2 * G),
      index: placedLabels.length - 1,
    };
  };
  // +u: right of the stub first; a side stub: above it first (below for a titled gateway's +v
  // side, whose own text is above).
  const firstHalf = (i: Item, side: ASide) =>
    side === "+u" || (side === "+v" && i.outside?.kind === "gateway")
      ? ("plus" as const)
      : ("minus" as const);
  const escapes = new Map<NextEdge, number>();
  for (const e of model.next) {
    if (e.kind !== "forward") continue;
    const i = model.byId.get(e.source)!;
    const side = sideOf.get(e) ?? "+u";
    const spot = placeLabel(e, i, side, firstHalf(i, side));
    if (spot.rect) labels.set(e, { rect: spot.rect, escape: spot.escape });
    escapes.set(e, spot.escape);
  }
  const backSpots = new Map<
    NextEdge,
    { side: ASide; rect?: ProcRect; escape: number; index?: number }[]
  >();
  for (const e of model.next) {
    if (e.kind !== "back") continue;
    const i = model.byId.get(e.source)!;
    backSpots.set(
      e,
      backSides.get(e)!.map((side) => ({
        side,
        ...placeLabel(e, i, side, firstHalf(i, side)),
      })),
    );
  }
  // Self loops: nested on the loop side, labels below their shared stub.
  const loopOut = new Map<NextEdge, number>();
  for (const i of model.items) {
    const selfs = (index.out.get(i.id) ?? []).filter((e) => e.kind === "self");
    let out = 0;
    selfs.forEach((e, k) => {
      // The loop's outer leg runs G past its label: CLEAR off the cell's rule.
      const spot = placeLabel(e, i, i.loopSide ?? "+v", "plus", G + K.CLEAR);
      if (spot.rect) labels.set(e, { rect: spot.rect, escape: spot.escape });
      const stub = stubUse.get(`${i.id}:${i.loopSide ?? "+v"}`) ?? 0;
      out = Math.max(K.LOOP_OUT, stub + G, out + (k ? K.TRACK : 0));
      loopOut.set(e, out);
    });
  }

  // ── the router: lines and obstacles ──
  const uRules = [
    0,
    totalU,
    ...(hasLanes ? [laneHeaderU] : []),
    ...bandU.flatMap((b) => [b.u0, b.u1]),
  ];
  const vRules = [
    0,
    totalV,
    ...(hasPhases ? [phaseHeaderV] : []),
    ...laneV.flatMap((l) => [l.v0, l.v1]),
  ];
  const weigh = (at: number, rules: number[], tight = false): GridLine => ({
    at,
    weight: Math.max(
      tight ? K.TIGHT_LINE : 1,
      rules.some((r) => Math.abs(r - at) < K.RULE_GAP) ? K.NEAR_RULE : 1,
    ),
  });
  const uLines: GridLine[] = [];
  const vLines: GridLine[] = [];
  const addU = (at: number, tight = false) =>
    uLines.push(weigh(at, uRules, tight));
  const addV = (at: number, tight = false) =>
    vLines.push(weigh(at, vRules, tight));
  for (const row of rows) addU(row.cu);
  // Each step's own centre line too: a dragged step's side ports sit off its row's centre.
  for (const i of model.items) addU(i.cu);
  for (const c of uChannels) addU(c.at);
  for (const g of vGutters) addV(g.at);
  // Only the escape lines a step can use (fewer lines, smaller searches).
  const linked = new Set<string>();
  for (const a of model.assocs) linked.add(a.source).add(a.target);
  for (const i of model.items) {
    const outs = index.out.get(i.id) ?? [];
    const ins = index.into.get(i.id) ?? [];
    const sided =
      linked.has(i.id) ||
      ins.some((e) => e.kind === "back") ||
      outs.some((e) => e.kind === "back" || (sideOf.get(e) ?? "+u") !== "+u");
    if (ins.length || linked.has(i.id)) {
      addU(i.cu - i.su / 2 - K.ESCAPE, true);
      addU(i.cu - i.su / 2 - K.END_ESCAPE, true);
    }
    if (outs.length || linked.has(i.id)) addU(i.cu + i.su / 2 + K.ESCAPE, true);
    addV(i.cv);
    if (sided)
      for (const d of [K.ESCAPE, K.END_ESCAPE]) {
        addV(i.cv - i.sv / 2 - d, true);
        addV(i.cv + i.sv / 2 + d, true);
      }
  }
  const escapeLine = (i: Item, side: ASide, escape: number) => {
    if (side === "+u") addU(i.cu + i.su / 2 + escape, true);
    else
      addV(
        side === "+v" ? i.cv + i.sv / 2 + escape : i.cv - i.sv / 2 - escape,
        true,
      );
  };
  for (const [e, escape] of escapes)
    escapeLine(model.byId.get(e.source)!, sideOf.get(e) ?? "+u", escape);
  for (const [e, spots] of backSpots)
    for (const spot of spots)
      escapeLine(model.byId.get(e.source)!, spot.side, spot.escape);
  const inflate = (r: ProcRect, by: number): ProcRect => ({
    x: r.x - by,
    y: r.y - by,
    width: r.width + 2 * by,
    height: r.height + 2 * by,
  });
  // Self loops: nested paths in their reserved room. Their stub, outer leg and top (short of
  // the descent into the step, which merges with edges coming in at the top) are obstacles one
  // track wide, so no route runs alongside them.
  const loopPaths = new Map<NextEdge, ProcPoint[]>();
  const loopObstacles: ProcRect[] = [];
  for (const e of model.next) {
    if (e.kind !== "self") continue;
    const i = model.byId.get(e.source)!;
    const side = i.loopSide ?? "+v";
    const sign = side === "+v" ? 1 : -1;
    const selfs = (index.out.get(i.id) ?? []).filter((x) => x.kind === "self");
    const k = selfs.indexOf(e);
    const outV = i.cv + sign * (i.sv / 2 + (loopOut.get(e) ?? K.LOOP_OUT));
    const top = i.cu - i.su / 2 - K.LOOP_OUT - k * K.TRACK;
    loopPaths.set(e, [
      port(i, side),
      Pt(i.cu, outV),
      Pt(top, outV),
      Pt(top, i.cv),
      port(i, "-u"),
    ]);
    const short = i.cv + sign * (K.CLEAR + K.TRACK);
    for (const [a, b] of [
      [Pt(i.cu, i.cv + sign * (i.sv / 2)), Pt(i.cu, outV)],
      [Pt(i.cu, outV), Pt(top, outV)],
      [Pt(top, outV), Pt(top, short)],
    ] as const) {
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      loopObstacles.push(
        inflate(
          { x, y, width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) },
          K.TRACK,
        ),
      );
    }
  }
  const labelBase = shapes.length + besides.length;
  const obstacles: ProcRect[] = [
    ...shapes.map((r) => inflate(r, K.CLEAR)),
    ...besides.map((r) => inflate(r, 2)),
    ...placedLabels.map((r) => inflate(r, 2)),
    ...headers,
    ...loopObstacles,
  ];
  // The counting round: its penalised attempts get a tenth of the share (it only counts tracks).
  const router = new OrthogonalRouter(
    {
      xs: TB ? vLines : uLines,
      ys: TB ? uLines : vLines,
      obstacles,
      bounds: { x: 0, y: 0, ...size },
    },
    {
      greed: K.PENALTY_GREED,
      ...(mode === "count" ? { penaltyBudget: K.PENALTY_BUDGET / 10 } : {}),
    },
  );
  const flowAxis = TB ? ("y" as const) : ("x" as const);
  const end = (
    i: Item,
    side: ASide,
    escape: number,
    extra: Partial<RouteEnd> = {},
  ): RouteEnd => ({ port: port(i, side), side: S[side], escape, ...extra });
  /**
   * Whether a fixed path stays clear of every obstacle but its own shapes' clearance; an obstacle
   * the router freed (a back edge's unused label spot) is no obstacle here either.
   */
  const itemIndex = new Map(model.items.map((i, k) => [i.id, k]));
  const pathClear = (points: ProcPoint[], own: Item[]) => {
    // Obstacles start with the inflated shapes, in item order.
    const skip = new Set(own.map((o) => itemIndex.get(o.id)!));
    for (let k = 0; k + 1 < points.length; k++) {
      const a = points[k]!;
      const b = points[k + 1]!;
      if (a.x !== b.x && a.y !== b.y) return false;
      for (let q = 0; q < obstacles.length; q++)
        if (
          !skip.has(q) &&
          !router.isDisabled(q) &&
          segmentHitsRect(a, b, obstacles[q]!)
        )
          return false;
      for (const o of own)
        if (segmentHitsRect(a, b, shapeRect(o), 1)) return false;
    }
    return true;
  };

  // ── long edges: a straight corridor through the layers between their ends ──
  const channelLines = [...uChannels.map((c) => c.at)].sort((a, b) => a - b);
  /** The routing line in the gap after (below, TB) row `k`, and the one before it. */
  const channelAfter = (k: number, beyond = -Infinity) =>
    channelLines.find((at) => at > Math.max(rows[k]!.u1, beyond)) ?? totalU;
  const channelBefore = (k: number, before = Infinity) =>
    [...channelLines]
      .reverse()
      .find((at) => at < Math.min(rows[k]!.u0, before)) ?? 0;
  const uOf = (p: ProcPoint) => (TB ? p.y : p.x);
  const escapeU = (x: RouteEnd) => uOf(escapePoint(x.port, x.side, x.escape));
  const vOf = (p: ProcPoint) => (TB ? p.x : p.y);
  /**
   * Route a long edge through a corridor: from its start to the corridor line in the channel
   * `fromU` (one search), straight along the corridor to the channel `toU`, then to its end (a
   * second search). Both searches are short; null when no corridor or either half fails, and
   * when the corridor would not run the edge's way (`down`: a forward edge with the flow, a back
   * edge against it), which happens when a start's escape (stacked labels, a dragged source)
   * already lies past the channel the corridor was to start from: the edge then routes directly.
   */
  const viaCorridor = (
    search: {
      starts: RouteEnd[];
      ends: RouteEnd[];
      flow?: "x" | "y";
      along: "x" | "y";
      source: string;
      target: string;
    },
    fromU: number,
    toU: number,
    long: boolean,
    prefer: RouteEnd[],
    way: "down" | "up",
  ) => {
    if (!long || (way === "down" ? toU <= fromU : toU >= fromU)) return null;
    const c = router.corridor(
      flowAxis,
      fromU,
      toU,
      prefer.map((x) => vOf(escapePoint(x.port, x.side, x.escape))),
    );
    if (c === undefined) return null;
    const down = toU > fromU;
    // The corridor's ends act as ports entered and left along the corridor (escape 0).
    const inSide: ASide = down ? "-u" : "+u";
    const outSide: ASide = down ? "+u" : "-u";
    const first = router.route({
      ...search,
      ends: [{ port: Pt(fromU, c), side: S[inSide], escape: 0 }],
    });
    if (!first) return null;
    const second = router.route({
      ...search,
      starts: [{ port: Pt(toU, c), side: S[outSide], escape: 0 }],
    });
    if (!second) return null;
    return {
      points: simplify([...first.points, ...second.points]),
      cost: first.cost + second.cost + Math.abs(toU - fromU),
      start: first.start,
      end: second.end,
      startEscape: first.startEscape,
      endEscape: second.endEscape,
    };
  };

  // ── routes ──
  const routes = new Map<
    NextEdge,
    { points: ProcPoint[]; s: ASide; t: ASide }
  >();
  // Self loops: fixed nested paths in their reserved room, drawn before the flow.
  for (const [e, points] of loopPaths) {
    routes.set(e, {
      points,
      s: model.byId.get(e.source)!.loopSide ?? "+v",
      t: "-u",
    });
    router.commit(points, e.source, e.target);
  }
  // Annotations right beside their target: a straight connector, drawn before the flow.
  const assocRoutes = new Map<string, ProcPoint[]>();
  for (const link of model.assocs) {
    const a = model.byId.get(link.source)!;
    const t = model.byId.get(link.target)!;
    if (t.besideAnnotation !== a.id || a.cu !== t.cu || a.cv <= t.cv) continue;
    const points = [port(a, "-v"), port(t, "+v")];
    if (!pathClear(points, [a, t])) continue;
    assocRoutes.set(link.id, points);
    router.commit(points, link.source, link.target);
  }
  for (const e of model.next) {
    if (e.kind !== "forward") continue;
    const s = model.byId.get(e.source)!;
    const t = model.byId.get(e.target)!;
    const side = sideOf.get(e) ?? "+u";
    const start = end(s, side, escapes.get(e) ?? K.ESCAPE, {
      minEscape: K.ESCAPE,
    });
    const finish = end(t, "-u", K.END_ESCAPE, { minEscape: K.ESCAPE });
    const search = {
      starts: [start],
      ends: [finish],
      flow: flowAxis,
      along: flowAxis,
      source: e.source,
      target: e.target,
    };
    const found =
      viaCorridor(
        search,
        channelAfter(s.layer, escapeU(start)),
        channelBefore(t.layer, escapeU(finish)),
        t.layer - s.layer >= 2,
        [start, finish],
        "down",
      ) ??
      router.route(search) ??
      router.route({ ...search, soft: true });
    const points = found?.points ?? elbowRoute(start, finish);
    routes.set(e, { points, s: side, t: "-u" });
    router.commit(points, e.source, e.target);
    t.used.set("-u", "in");
  }
  for (const e of model.next) {
    if (e.kind !== "back") continue;
    const s = model.byId.get(e.source)!;
    const t = model.byId.get(e.target)!;
    const all = backSpots.get(e)!;
    const open = all.filter((x) => x.side === "+u" || !s.used.has(x.side));
    const spots = open.length ? open : all;
    const starts = spots.map((x, k) =>
      end(s, x.side, x.escape, { bias: k * 30, minEscape: K.ESCAPE }),
    );
    const toward: ASide = s.cv < t.cv ? "-v" : "+v";
    const away: ASide = toward === "-v" ? "+v" : "-v";
    const targets: { side: ASide; bias: number }[] = (
      [
        { side: toward, bias: 0 },
        { side: away, bias: 30 },
      ] as { side: ASide; bias: number }[]
    ).filter(({ side: x }) => !t.blocked.has(x) && t.used.get(x) !== "out");
    targets.push({ side: "-u", bias: 60 });
    const ends = targets.map(({ side: x, bias }) =>
      end(t, x, K.END_ESCAPE, { minEscape: K.ESCAPE, bias }),
    );
    const search = {
      starts,
      ends,
      along: flowAxis,
      source: e.source,
      target: e.target,
    };
    // One search per exit side; fewest crossings wins, then a full final escape over a shorter
    // one, then the lower cost (incl. its bias): `routeBefore`.
    let found: {
      points: ProcPoint[];
      end: number;
      start: number;
      rank: RouteRank;
    } | null = null;
    for (let k = 0; k < starts.length; k++) {
      const start = starts[k]!;
      const one = { ...search, starts: [start] };
      const r =
        viaCorridor(
          one,
          channelBefore(s.layer),
          channelAfter(t.layer),
          s.layer - t.layer >= 2,
          [start, ends[0]!],
          "up",
        ) ?? router.route(one);
      if (!r) continue;
      const rank = {
        crossings: router.crossings(r.points, e.source, e.target),
        short: r.endEscape < ends[r.end]!.escape,
        cost: r.cost,
      };
      if (!found || routeBefore(rank, found.rank))
        found = { points: r.points, end: r.end, start: k, rank };
    }
    const used = found ? targets[found.end]!.side : "-u";
    const chosen = spots[found?.start ?? 0]!;
    const side = chosen.side;
    sideOf.set(e, side);
    if (side !== "+u") s.used.set(side, "out");
    if (chosen.rect)
      labels.set(e, { rect: chosen.rect, escape: chosen.escape });
    for (const other of all)
      if (other !== chosen && other.index !== undefined)
        router.disableObstacle(labelBase + other.index);
    const points =
      found?.points ??
      elbowRoute(starts[found?.start ?? 0]!, end(t, "-u", K.END_ESCAPE));
    routes.set(e, { points, s: side, t: used });
    router.commit(points, e.source, e.target);
    if (used !== "-u") t.used.set(used, "in");
  }
  // The other associations: straight or single-bend when clear, else routed around.
  for (const link of model.assocs) {
    if (assocRoutes.has(link.id)) continue;
    const a = model.byId.get(link.source)!;
    const t = model.byId.get(link.target)!;
    const targetSides = (
      [
        { side: "+v", bias: 0 },
        { side: "-v", bias: 10 },
        { side: "+u", bias: 20 },
        { side: "-u", bias: 30 },
      ] as { side: ASide; bias: number }[]
    ).filter(
      ({ side }) =>
        !(side === "+v" && t.outside) &&
        side !== t.loopSide &&
        t.used.get(side) !== "out" &&
        !(side === "+v" && t.besideAnnotation && t.besideAnnotation !== a.id),
    );
    if (!targetSides.length) targetSides.push({ side: "-u", bias: 30 });
    const noteSides: ASide[] = ["-v", "-u", "+u", "+v"];
    let best: { points: ProcPoint[]; cost: number } | undefined;
    for (const as of noteSides)
      for (const { side: ts, bias } of targetSides) {
        const A = port(a, as);
        const T = port(t, ts);
        const nA = Pt(
          as === "-u" ? -1 : as === "+u" ? 1 : 0,
          as === "-v" ? -1 : as === "+v" ? 1 : 0,
        );
        const nT = Pt(
          ts === "-u" ? -1 : ts === "+u" ? 1 : 0,
          ts === "-v" ? -1 : ts === "+v" ? 1 : 0,
        );
        const candidates: ProcPoint[][] = [];
        // Straight: facing sides on one line.
        if (
          nA.x === -nT.x &&
          nA.y === -nT.y &&
          ((nA.x !== 0 && A.y === T.y && (T.x - A.x) * nA.x > 0) ||
            (nA.y !== 0 && A.x === T.x && (T.y - A.y) * nA.y > 0))
        )
          candidates.push([A, T]);
        // One bend: out of the note, then into the step.
        const C = nA.x !== 0 ? { x: T.x, y: A.y } : { x: A.x, y: T.y };
        const outOk =
          (C.x - A.x) * nA.x + (C.y - A.y) * nA.y > 0 &&
          (C.x - A.x) * nA.y - (C.y - A.y) * nA.x === 0;
        const inOk =
          (T.x - C.x) * -nT.x + (T.y - C.y) * -nT.y > 0 &&
          (T.x - C.x) * nT.y - (T.y - C.y) * nT.x === 0;
        if (outOk && inOk) candidates.push([A, C, T]);
        for (const points of candidates) {
          if (!pathClear(points, [a, t])) continue;
          const length = points.reduce(
            (sum, p, k) =>
              k
                ? sum +
                  Math.abs(p.x - points[k - 1]!.x) +
                  Math.abs(p.y - points[k - 1]!.y)
                : 0,
            0,
          );
          const cost = length + (points.length - 2) * K.BEND_COST + bias;
          if (!best || cost < best.cost) best = { points, cost };
        }
      }
    let points = best?.points;
    if (!points) {
      const found = router.route({
        starts: noteSides.map((x) => end(a, x, K.ESCAPE)),
        ends: targetSides.map(({ side, bias }) =>
          end(t, side, K.ESCAPE, { bias }),
        ),
        source: link.source,
        target: link.target,
        along: flowAxis,
      });
      points =
        found?.points ??
        elbowRoute(
          end(a, "-v", K.ESCAPE),
          end(t, targetSides[0]!.side, K.ESCAPE),
        );
    }
    assocRoutes.set(link.id, simplify(points));
    router.commit(points, link.source, link.target);
  }

  // ── nudge parallel segments onto tracks; measure the demand for the next round ──
  const spread: { line: SpreadLine; key: string }[] = [
    ...uChannels.map((c) => ({
      key: c.key,
      line: {
        orientation: TB ? ("h" as const) : ("v" as const),
        at: c.at,
        lo: c.lo,
        hi: c.hi,
      },
    })),
    ...vGutters.map((g) => ({
      key: g.key,
      line: {
        orientation: TB ? ("v" as const) : ("h" as const),
        at: g.at,
        lo: g.lo,
        hi: g.hi,
      },
    })),
  ];
  const nudge: NudgeRoute[] = [...routes.entries()]
    .filter(([e]) => e.kind !== "self")
    .map(([e, r]) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceSide: S[r.s],
      targetSide: S[r.t],
      points: r.points,
    }));
  const lineKeys = new Map(spread.map((s) => [s.line, s.key]));
  const lines = spread.map((s) => s.line);
  // The tracks each line needs. Counting, the assignment over the routes as drawn; placing and
  // measuring, the counts `nudgeRoutes` actually used: it reassigns a line an earlier line's
  // nudge changed, which can need more tracks than the routes as drawn did (and only then does
  // a line overflow its range). Measuring nudges too, so a drag's sizing round reports what the
  // automatic placing round does; its routes are not drawn.
  // No move may push a route into a shape, a text, a label in use or a header (a dragged step's
  // label can sit where the automatic layout sized a line's tracks).
  const keepOut = [
    ...shapes,
    ...besides,
    ...placedLabels.filter((_, k) => !router.isDisabled(labelBase + k)),
    ...headers,
  ];
  const used =
    mode === "count"
      ? trackDemand(nudge, lines)
      : nudgeRoutes(nudge, lines, assignLines(nudge, lines), keepOut);
  const nextDemand: Demand = new Map();
  let overflow = false;
  for (const [line, count] of used) {
    const key = lineKeys.get(line)!;
    nextDemand.set(key, Math.max(count, nextDemand.get(key) ?? 0));
    if ((count - 1) * K.TRACK > (line.hi ?? Infinity) - (line.lo ?? -Infinity))
      overflow = true;
  }
  // Each line's tracks are spread inside its range (above). The second round sized every line for
  // the tracks the first round counted; where a line holds more (a dragged step, demand that
  // grew), the tracks shift, then close up, to stay inside it (`nudgeRoutes`).
  const nudged = new Map(nudge.map((n) => [n.id, n.points]));

  // ── output ──
  const steps: ProcessLayout["steps"] = model.items.map((i) => {
    const rect = shapeRect(i);
    const sh = i.shape;
    const outside = outsideRect(i);
    const label =
      sh.placement === "inside" && sh.text && sh.textOffset
        ? textBlock(sh.text, rect.x + sh.textOffset.x, rect.y + sh.textOffset.y)
        : sh.placement === "beside" && sh.text && outside
          ? textBlock(sh.text, outside.x, outside.y)
          : undefined;
    const g: ProcStepGeometry = {
      rect,
      ...(label ? { label } : {}),
      ...(sh.icon
        ? {
            icon: {
              x: rect.x + sh.icon.x,
              y: rect.y + sh.icon.y,
              width: K.ICON_SIZE,
              height: K.ICON_SIZE,
            },
          }
        : {}),
      ...(sh.frame
        ? {
            frame: {
              x: rect.x + sh.frame.x,
              y: rect.y + sh.frame.y,
              width: sh.frame.width,
              height: sh.frame.height,
            },
          }
        : {}),
      cell: cellOf(i),
      layer: i.layer,
    };
    return { id: i.id, ...g };
  });
  const next: ProcessLayout["next"] = model.next.map((e) => {
    const r = routes.get(e)!;
    const points = (nudged.get(e.id) ?? r.points).map((p) => ({
      x: p.x,
      y: p.y,
    }));
    const label = labels.get(e);
    const route: ProcNextRoute = {
      points,
      sourceSide: S[r.s],
      targetSide: S[r.t],
      ...(label && e.text
        ? { label: textBlock(e.text, label.rect.x, label.rect.y) }
        : {}),
      ...(e.data.default ? { defaultMark: defaultMarkOf(points) } : {}),
    };
    return { id: e.id, ...route };
  });
  const associationLabelObstacles = [
    ...steps.flatMap((step) => [
      step.rect,
      ...(step.label ? [step.label.box] : []),
    ]),
    ...lanesOut.map((lane) => lane.header),
    ...phasesOut.map((phase) => phase.header),
    ...next.flatMap((edge) => (edge.label ? [edge.label.box] : [])),
  ];
  const associations: ProcessLayout["associations"] = model.assocs.map(
    (link) => {
      const route: ProcAssociationRoute = {
        points: assocRoutes.get(link.id)!,
      };
      const chip = protocolLabelSize(link.protocol);
      if (chip) {
        const segments = route.points
          .slice(1)
          .map((to, index) => ({ from: route.points[index]!, to }));
        let box: ProcRect | undefined;
        let anchor: ProcPoint | undefined;
        for (let ring = 0; !box && ring < 20; ring++) {
          for (const segment of segments) {
            for (const fraction of [0.5, 0.3, 0.7]) {
              for (const sign of ring ? [-1, 1] : [0]) {
                const cx =
                  segment.from.x +
                  (segment.to.x - segment.from.x) * fraction +
                  (segment.from.x === segment.to.x ? sign * ring * 16 : 0);
                const cy =
                  segment.from.y +
                  (segment.to.y - segment.from.y) * fraction +
                  (segment.from.y === segment.to.y ? sign * ring * 16 : 0);
                const candidate = {
                  x: cx - chip.width / 2,
                  y: cy - chip.height / 2,
                  ...chip,
                };
                if (
                  candidate.x < 0 ||
                  candidate.y < 0 ||
                  [
                    ...next.map((edge) => edge.points),
                    ...[...assocRoutes.entries()]
                      .filter(([id]) => id !== link.id)
                      .map(([, points]) => points),
                  ].some((points) =>
                    points
                      .slice(1)
                      .some((point, index) =>
                        segmentHitsRect(points[index]!, point, candidate, -4),
                      ),
                  ) ||
                  associationLabelObstacles.some((obstacle) =>
                    rectsOverlap(candidate, obstacle, -4),
                  )
                )
                  continue;
                box = candidate;
                anchor = {
                  x:
                    segment.from.x + (segment.to.x - segment.from.x) * fraction,
                  y:
                    segment.from.y + (segment.to.y - segment.from.y) * fraction,
                };
                break;
              }
              if (box) break;
            }
            if (box) break;
          }
        }
        if (!box) {
          box = { x: size.width + 16, y: 16, ...chip };
          anchor = route.points[Math.floor(route.points.length / 2)];
        }
        if (
          anchor &&
          !(
            anchor.x >= box.x &&
            anchor.x <= box.x + box.width &&
            anchor.y >= box.y &&
            anchor.y <= box.y + box.height
          )
        )
          route.labelAnchor = anchor;
        route.label = { lines: [], box, fontSize: 13, lineHeight: 18 };
        associationLabelObstacles.push(box);
        size.width = Math.max(size.width, box.x + box.width + 16);
        size.height = Math.max(size.height, box.y + box.height + 16);
      }
      return { id: link.id, ...route };
    },
  );
  if (!lanesOut.length && !phasesOut.length)
    for (const step of steps) step.cell = { x: 0, y: 0, ...size };
  return {
    layout: {
      direction: dir,
      size,
      lanes: lanesOut,
      phases: phasesOut,
      steps,
      next,
      associations,
      dragFacts,
    } as ProcessLayoutWithDrag,
    demand: nextDemand,
    overflow,
  };
}

/**
 * The default-flow slash mark: on the first segment, 8 px from the source; `angle` is that
 * segment's direction in degrees, clockwise from +x (0 right, 90 down, 180 left, 270 up).
 */
function defaultMarkOf(points: ProcPoint[]): { at: ProcPoint; angle: number } {
  const a = points[0]!;
  const b = points[1] ?? a;
  const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
  const t = len ? Math.min(8, len / 2) / len : 0;
  const angle =
    (Math.round((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI) + 360) %
    360;
  return {
    at: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t },
    angle,
  };
}

// ── The attachment ───────────────────────────────────────────────────────────────────

/** Write a layout onto the scene (the attachment in src/spec/flow-spec/process-layout.ts). */
export function attachProcessLayout(
  scene: { nodes: Node[]; edges: Edge[] },
  layout: ProcessLayout,
): { nodes: Node[]; edges: Edge[] } {
  const lanes = new Map(layout.lanes.map((l) => [l.id, l]));
  const phases = new Map(layout.phases.map((p) => [p.id, p]));
  const steps = new Map(layout.steps.map((s) => [s.id, s]));
  const next = new Map(layout.next.map((n) => [n.id, n]));
  const assocs = new Map(layout.associations.map((a) => [a.id, a]));
  const strip = <T extends { id: string }>(g: T): Omit<T, "id"> => {
    const { id: _id, ...rest } = g;
    void _id;
    return rest;
  };
  const nodes = scene.nodes.map((node): Node => {
    const g =
      node.type === PROC_LANE_TYPE
        ? lanes.get(node.id)
        : node.type === PROC_PHASE_TYPE
          ? phases.get(node.id)
          : node.type === PROC_STEP_TYPE
            ? steps.get(node.id)
            : undefined;
    if (!g) return node;
    const geometry = strip(g);
    return {
      ...node,
      position: { x: g.rect.x, y: g.rect.y },
      width: g.rect.width,
      height: g.rect.height,
      ...(node.type === PROC_LANE_TYPE ? { zIndex: -1 } : {}),
      ...(node.type === PROC_PHASE_TYPE ? { zIndex: -2 } : {}),
      data: { ...(node.data as object), geometry },
    };
  });
  const edges = scene.edges.map((edge): Edge => {
    const route =
      edge.type === PROC_NEXT_TYPE
        ? next.get(edge.id)
        : edge.type === PROC_ASSOCIATION_TYPE
          ? assocs.get(edge.id)
          : undefined;
    if (!route) return edge;
    return { ...edge, data: { ...(edge.data as object), route: strip(route) } };
  });
  return { nodes, edges };
}
