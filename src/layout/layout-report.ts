/**
 * DG-117 — the layout report: what the layout did to a diagram, as JSON, with no browser.
 *
 * `layoutReport(input, options)` lays out an already-checked diagram (what `checkText` /
 * `checkDiagramResolved` returns: `spec` and, for architecture, `view`) with estimated sizes
 * (`node-size-estimate.ts`; `sizing: "estimate"` says so) and returns the canvas, every zone's
 * size, fill and plan trace, the shared quality metrics (`layout-metrics.ts`), the advisories
 * (`layout-advisories.ts`, and the complexity budget of `complexity-budget.ts`) and a one-line
 * summary.
 *
 * - `architecture`: `toReactFlow` → `sizeNodesEstimated` → `layoutDiagram` with
 *   `measureLabel: estimateLabelCluster` (or `layoutManual` under `layout: manual`), in the
 *   authored direction or `options.direction`.
 * - `marketecture`: the lane-grid path (`planAndLayoutScene`); its regions are the zones (the
 *   file's invisible root stack is not: its trace is the report's `trace`) and `direction` is
 *   null (each region has its own). No advisories for it yet.
 *
 * `metrics.labelRankGrowth` (architecture) is the flow-axis extent labels add: the layout again
 * with every label sized 0x0, compared with the real one (DG-119).
 *
 * `metrics.liftedEdges` counts routes that stop on a zone border instead of reaching their
 * node (`route.via`, the lift fallback); the quality harness counts lifts from ELK's own
 * graphs, which this module cannot see. Every other metric is the harness's.
 *
 * Deterministic: the same input gives the same report (no timings). JSON-serialisable. Pure
 * at runtime (no DOM, no React rendering); must never import `state/diagram-store.ts` or
 * `interaction/component-preview.tsx`.
 */
import type { Edge, Node } from "../compat/flow";
import type { ArchCompileView } from "../spec/compile/compile-arch";
import { ARCH_DEFINITIONS } from "../spec/compile/arch-definitions";
import { MARKETECTURE_DEFINITIONS } from "../spec/compile/compile-marketecture";
import { diagramKind } from "../spec/dialect/types";
import {
  withDetailLevel,
  type DetailLevel,
} from "../spec/compile/detail-level"; // DG-234
import { toReactFlow, type FlowSpec } from "../spec/flow-spec";
import { MK_ROOT_ID } from "../spec/flow-spec/marketecture";
import {
  attachLaneGridGeometry,
  LANE_GRID_IMPLICIT_ROOT,
  planAndLayoutScene,
} from "./families/lane-grid";
import {
  layoutAdvisories,
  type LayoutAdvisory,
  type LayoutDirection,
} from "./layout-advisories";
import { budgetAdvisories } from "./complexity-budget";
import { layoutDiagram, layoutManual } from "./layout-from-spec";
import {
  bandMetrics,
  canvasMetrics,
  labelRankGrowth,
  layoutGeometry,
  portMetrics,
  routeMetrics,
  type BandMetric,
  type CanvasMetrics,
  type LabelRankGrowth,
  type MetricEdge,
  type MetricNode,
} from "./layout-metrics";
import {
  LAYOUT_PLAN_ROOT,
  type LayoutPlanEntry,
  type LayoutPlanTrace,
} from "./layout-plan";
import { estimateLabelCluster, sizeNodesEstimated } from "./node-size-estimate";
import { stagesUnmet } from "./stage-band";

export const LAYOUT_REPORT_KINDS = ["architecture", "marketecture"] as const;
export type LayoutReportKind = (typeof LAYOUT_REPORT_KINDS)[number];

export interface LayoutReportInput {
  spec: FlowSpec;
  /** The architecture compile view (note anchors, collapsed zones, imported ids). */
  view?: Pick<
    ArchCompileView,
    "noteAnchors" | "collapsed" | "inner" | "overview"
  > | null;
}

export interface LayoutReportOptions {
  /** Lay out in this direction instead of the authored one (architecture only). */
  direction?: LayoutDirection;
  /**
   * Compute `metrics.labelRankGrowth` (default true). It costs a second layout run when the
   * diagram has labelled flows; a caller that only needs the summary (the managed
   * `diagram_write` summary) passes false.
   */
  labelGrowth?: boolean;
  /**
   * DG-234: lay out at this detail level of the technical lens (architecture only; default
   * `faithful`, the file as written). Folded zones trace `detail.fold.hint` or `detail.fold.auto`.
   */
  detail?: DetailLevel;
}

export interface LayoutReportZone {
  id: string;
  title: string;
  width: number;
  height: number;
  /** Leaf area inside the zone / its area, in percent. */
  fill: number;
  /** Direct visible children, in document order. */
  children: string[];
  /** The plan rules that fired for it, in the order they apply. */
  trace: LayoutPlanEntry[];
}

export interface LayoutReportMetrics {
  /** Architecture only: routes that stop on a zone border (`route.via`). */
  liftedEdges?: number;
  unroutedEdges: number;
  bends: number;
  routeLength: number;
  segmentsThroughNodes: number;
  bands: BandMetric[];
  /**
   * Architecture only (DG-119): extent along the flow that edge labels add, canvas and per
   * zone, against the same layout with every label sized 0x0 (one extra layout run).
   */
  labelRankGrowth?: LabelRankGrowth;
  /**
   * Architecture only (DG-235): route ends closer than 8 px to their box's corner, route ends
   * that do not leave their side at a right angle, and labels off their line whose gap to it
   * is outside 6 to 10 px (`portMetrics`; counts, 0 at best).
   */
  portCornerDistance?: number;
  perpendicularExit?: number;
  labelStrokeGap?: number;
}

export interface LayoutReport {
  kind: LayoutReportKind;
  /** The flow the layout ran in; null for marketecture (each region has its own). */
  direction: LayoutDirection | null;
  sizing: "estimate";
  /** `elk`; `dagre` when ELK failed and the fallback ran; `none` for manual and lane-grid. */
  engine: "elk" | "dagre" | "none";
  canvas: CanvasMetrics;
  /** The plan rules that fired for the diagram itself. */
  trace: LayoutPlanEntry[];
  zones: LayoutReportZone[];
  metrics: LayoutReportMetrics;
  advisories: LayoutAdvisory[];
  /** One plain line, e.g. "2400×1300 (1.85:1), 6 zones, 0 lifted, 3 advisories". */
  summary: string;
}

const EMPTY_CANVAS: CanvasMetrics = { width: 0, height: 0, aspect: 0, fill: 0 };

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

const round1 = (n: number) => Number(n.toFixed(1));

/** Leaf area inside each zone over its area, in percent. */
function zoneFill(
  geo: ReturnType<typeof layoutGeometry>,
  zoneId: string,
): number {
  const zone = geo.box(zoneId);
  const area = zone.w * zone.h;
  if (area <= 0) return 0;
  let leaf = 0;
  for (const n of geo.leaves) {
    let inside = false;
    for (
      let p = geo.byId.get(n.id)?.parentId;
      p !== undefined;
      p = geo.byId.get(p)?.parentId
    )
      if (p === zoneId) {
        inside = true;
        break;
      }
    if (!inside) continue;
    const b = geo.box(n.id);
    leaf += b.w * b.h;
  }
  return round1((100 * leaf) / area);
}

function summaryLine(
  canvas: CanvasMetrics,
  zones: number,
  zoneWord: string,
  metrics: LayoutReportMetrics,
  advisories: number,
): string {
  const moved =
    metrics.liftedEdges !== undefined
      ? `${metrics.liftedEdges} lifted`
      : `${metrics.unroutedEdges} unrouted`;
  return `${canvas.width}×${canvas.height} (${canvas.aspect}:1), ${plural(zones, zoneWord)}, ${moved}, ${plural(advisories, "advisory", "advisories")}`;
}

/**
 * The architecture layout the report reads, and the hosted layout sketch draws
 * (`layout-sketch.ts`): estimated sizes, then ELK (or the manual layout) in `direction`.
 */
export async function architectureLayout(
  input: LayoutReportInput,
  direction: LayoutDirection,
) {
  const spec: FlowSpec = {
    ...input.spec,
    layout: { ...input.spec.layout, direction },
  };
  const graph = toReactFlow(spec, ARCH_DEFINITIONS);
  const nodes = sizeNodesEstimated(graph.nodes) as Node[];
  const options = {
    direction,
    noteAnchors: input.view?.noteAnchors ?? {},
    collapse: input.view?.collapsed ?? [],
    measureLabel: estimateLabelCluster,
  };
  const result =
    spec.layout.engine === "none"
      ? layoutManual(nodes, graph.edges, options)
      : await layoutDiagram(nodes, graph.edges, options);
  return { spec, graph, nodes, options, result };
}

async function architectureReport(
  input: LayoutReportInput,
  direction: LayoutDirection,
  labelGrowth: boolean,
): Promise<LayoutReport> {
  const { spec, graph, nodes, options, result } = await architectureLayout(
    input,
    direction,
  );
  const plan: LayoutPlanTrace = result.plan ?? {};
  const laid = result.nodes as unknown as MetricNode[];
  const edges = result.edges as unknown as MetricEdge[];
  const geo = layoutGeometry(laid);
  const canvas = canvasMetrics(geo) ?? EMPTY_CANVAS;
  const route = routeMetrics(edges, geo);
  const zones: LayoutReportZone[] = geo.visible
    .filter((n) => n.type === "arch/zone")
    .map((n) => {
      const box = geo.box(n.id);
      return {
        id: n.id,
        title: String(n.data?.title ?? n.id),
        width: Math.round(box.w),
        height: Math.round(box.h),
        fill: zoneFill(geo, n.id),
        children: geo.visible
          .filter((c) => c.parentId === n.id)
          .map((c) => c.id),
        trace: plan[n.id] ?? [],
      };
    });
  const metrics: LayoutReportMetrics = {
    liftedEdges: result.edges.filter(
      (e) =>
        !e.hidden &&
        (e.data as { route?: { via?: unknown } } | undefined)?.route?.via,
    ).length,
    unroutedEdges: route.unroutedEdges,
    bends: route.bends,
    routeLength: Math.round(route.routeLength),
    segmentsThroughNodes: route.segmentsThroughNodes,
    bands: bandMetrics(graph.edges as unknown as MetricEdge[], geo, direction),
    ...portMetrics(edges, geo),
  };
  if (labelGrowth && spec.layout.engine !== "none") {
    // Without a measured label the 0x0 run is this layout again: skip the second run.
    // A measured label is ELK's (`labelSizes`) or, since DG-119 E made `beside` the default,
    // one Atlas placed after the layout (`route.labelPlaced`), whose reserve also widens a gap.
    const labelled =
      Object.keys(result.labelSizes ?? {}).length > 0 ||
      result.edges.some(
        (e) =>
          (e.data as { route?: { labelPlaced?: unknown } } | undefined)?.route
            ?.labelPlaced !== undefined,
      );
    const bare = labelled
      ? layoutGeometry(
          (
            await layoutDiagram(nodes, graph.edges, {
              ...options,
              measureLabel: () => undefined,
            })
          ).nodes as unknown as MetricNode[],
        )
      : geo;
    const growth = labelRankGrowth(geo, bare, direction);
    if (growth) metrics.labelRankGrowth = growth;
  }
  const advisories = [
    ...layoutAdvisories({
      direction,
      authoredDirection: input.spec.layout.direction === "TB" ? "TB" : "LR",
      nodes: result.nodes as unknown as MetricNode[],
      edges: result.edges as unknown as MetricEdge[],
      labelSizes: result.labelSizes ?? {},
      imported: new Set(Object.keys(input.view?.inner ?? {})),
    }),
    // DG-235: the complexity budget; root `stages` (DG-233) raise the leaf budget.
    ...budgetAdvisories({
      nodes: result.nodes as unknown as MetricNode[],
      edges: result.edges as unknown as MetricEdge[],
      stages: input.spec.stages,
      imported: new Set(Object.keys(input.view?.inner ?? {})),
    }),
    // DG-233: a written root stage against the flow order.
    ...stagesUnmet(result.nodes, result.edges),
  ];
  return {
    kind: "architecture",
    direction,
    sizing: "estimate",
    engine: result.engine,
    canvas,
    trace: plan[LAYOUT_PLAN_ROOT] ?? [],
    zones,
    metrics,
    advisories,
    summary: summaryLine(
      canvas,
      zones.length,
      "zone",
      metrics,
      advisories.length,
    ),
  };
}

/** The file's invisible root stack (its trace is the report's `trace`), not a zone. */
export const MARKETECTURE_ROOTS = new Set<string>([
  MK_ROOT_ID,
  LANE_GRID_IMPLICIT_ROOT,
]);

/** The marketecture lane grid the report reads, and the hosted layout sketch draws. */
export function marketectureLayout(input: LayoutReportInput) {
  const scene = toReactFlow(input.spec, MARKETECTURE_DEFINITIONS) as {
    nodes: Node[];
    edges: Edge[];
  };
  const planned = planAndLayoutScene(scene);
  const attached = planned
    ? attachLaneGridGeometry(scene, planned.layout)
    : scene;
  return { planned, attached };
}

function marketectureReport(input: LayoutReportInput): LayoutReport {
  const { planned, attached } = marketectureLayout(input);
  const plan: LayoutPlanTrace = planned?.plan ?? {};
  const laid = attached.nodes as unknown as MetricNode[];
  const edges = attached.edges as unknown as MetricEdge[];
  const geo = layoutGeometry(laid);
  const canvas = canvasMetrics(geo) ?? EMPTY_CANVAS;
  const route = routeMetrics(edges, geo);
  const layout = planned?.layout;
  const childrenOf = new Map<string, { id: string; index: number }[]>();
  for (const box of [
    ...(layout?.regions ?? []),
    ...(layout?.tiles ?? []),
    ...(layout?.captions ?? []),
    ...(layout?.badges ?? []),
  ]) {
    if (!box.parent) continue;
    childrenOf.set(box.parent, [
      ...(childrenOf.get(box.parent) ?? []),
      { id: box.id, index: box.index },
    ]);
  }
  const zones: LayoutReportZone[] = (layout?.regions ?? [])
    .filter((region) => !MARKETECTURE_ROOTS.has(region.id))
    .map((region) => ({
      id: region.id,
      title: region.title ?? "",
      width: Math.round(region.rect.width),
      height: Math.round(region.rect.height),
      fill: geo.byId.has(region.id) ? zoneFill(geo, region.id) : 0,
      children: (childrenOf.get(region.id) ?? [])
        .sort((a, b) => a.index - b.index)
        .map((c) => c.id),
      trace: plan[region.id] ?? [],
    }));
  const metrics: LayoutReportMetrics = {
    unroutedEdges: route.unroutedEdges,
    bends: route.bends,
    routeLength: Math.round(route.routeLength),
    segmentsThroughNodes: route.segmentsThroughNodes,
    bands: [],
  };
  return {
    kind: "marketecture",
    direction: null,
    sizing: "estimate",
    engine: "none",
    canvas,
    trace: plan[MK_ROOT_ID] ?? plan[LANE_GRID_IMPLICIT_ROOT] ?? [],
    zones,
    metrics,
    advisories: [],
    summary: summaryLine(canvas, zones.length, "region", metrics, 0),
  };
}

/**
 * The layout report of one checked diagram. Throws for a kind other than architecture and
 * marketecture.
 */
export async function layoutReport(
  input: LayoutReportInput,
  options: LayoutReportOptions = {},
): Promise<LayoutReport> {
  const kind = diagramKind(input.spec);
  if (kind === "architecture")
    return architectureReport(
      options.detail && options.detail !== "faithful"
        ? withDetailLevel(input, options.detail)
        : input,
      options.direction ?? input.spec.layout.direction,
      options.labelGrowth ?? true,
    );
  if (kind === "marketecture") return marketectureReport(input);
  throw new Error(
    `The layout report covers ${LAYOUT_REPORT_KINDS.join(" and ")} diagrams, not ${kind}.`,
  );
}
