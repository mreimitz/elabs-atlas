/**
 * DG-94 P4a — the process half of `compileText`: the compiled scene → the React Flow graph the
 * process renderers (src/nodes/process/, src/edges/process-edge.tsx) draw once the
 * `swimlane-layered` family has laid it out, and the kind-neutral view the panes read.
 * React-free.
 *
 * Unlike a sequence or a marketecture, a process is ranked by ELK, which is asynchronous, so the
 * synchronous compile cannot carry its layout. The graph carries no geometry and no route at all:
 * every `proc/*` node gets a nominal box (`PROVISIONAL_BOX`) so React Flow can mount and measure
 * it, while the staging rules keep a new node invisible until the family's layout lands
 * (`stageGraph`, pipeline.ts) and keep an existing node's last laid-out geometry, and an existing
 * edge's last route, while a re-layout runs (no flash of empty shapes on a keystroke). The
 * renderers draw nothing for a node without geometry or an edge without a route.
 *
 * `decorateProcessGraph` (P3) is the one place a process scene becomes interactive React Flow
 * objects: names with lane and phase, inert bands, z order. The family's attachment
 * (`attachProcessLayout`) spreads every node and edge, so the decoration survives the layout.
 */
import type { Edge, Node } from "../compat/flow";
import type { ArchDiagram } from "../spec/dialect";
import type { ArchCompileView } from "../spec/compile/compile-arch";
import type { FlowSpec, ReactFlowGraph } from "../spec/flow-spec";
import {
  PROC_ASSOCIATION_TYPE,
  PROC_LANE_TYPE,
  PROC_NEXT_TYPE,
  PROC_PHASE_TYPE,
  PROC_STEP_TYPE,
  type ProcessCompileView,
} from "../spec/flow-spec/process";
import { decorateProcessGraph } from "../nodes/process/process-data";
import { resolveProcessStory } from "../story/process-story";

const NODE_TYPES = new Set<string>([
  PROC_LANE_TYPE,
  PROC_PHASE_TYPE,
  PROC_STEP_TYPE,
]);
const EDGE_TYPES = new Set<string>([PROC_NEXT_TYPE, PROC_ASSOCIATION_TYPE]);

/** Whether `node` is a process node (lane, phase or step). */
export const isProcessNode = (node: { type?: string }): boolean =>
  node.type !== undefined && NODE_TYPES.has(node.type);

/** Whether `edge` is a process edge (next or association). */
export const isProcessEdge = (edge: { type?: string }): boolean =>
  edge.type !== undefined && EDGE_TYPES.has(edge.type);

/**
 * The box a process node has before its first layout: never seen (the node is staged invisible),
 * only measured, so React Flow reports every node measured and the family runs.
 */
export const PROVISIONAL_BOX = { width: 1, height: 1 } as const;

/** `graph` decorated (`decorateProcessGraph`) with every process node given its nominal box. */
export function withProcessDecoration(graph: ReactFlowGraph): ReactFlowGraph {
  const sized = graph.nodes.map((node) =>
    isProcessNode(node) ? { ...node, ...PROVISIONAL_BOX } : node,
  );
  return decorateProcessGraph(sized, graph.edges);
}

/**
 * Before a re-layout (`stageGraph`): a process node already on the canvas keeps the geometry its
 * last layout drew, as it keeps its position and box, so the picture holds still until the new
 * layout lands. Other nodes, and process nodes the new compile already gives geometry, pass
 * through unchanged.
 */
export function keepProcessGeometry(node: Node, old: Node | undefined): Node {
  if (!old || !isProcessNode(node) || old.type !== node.type) return node;
  const geometry = (old.data as { geometry?: unknown }).geometry;
  if (geometry === undefined || "geometry" in node.data) return node;
  return { ...node, data: { ...node.data, geometry } };
}

/**
 * The same for an edge (`stageGraph`): a process edge already on the canvas keeps its last route
 * until the layout lands, when it still joins the same two steps (an old route would otherwise
 * run between the wrong ones). Other edges, and process edges the compile already routes, pass
 * through unchanged.
 */
export function keepProcessRoute(edge: Edge, old: Edge | undefined): Edge {
  if (!old || !isProcessEdge(edge) || old.type !== edge.type) return edge;
  if (old.source !== edge.source || old.target !== edge.target) return edge;
  const route = (old.data as { route?: unknown } | undefined)?.route;
  if (route === undefined || (edge.data && "route" in edge.data)) return edge;
  return { ...edge, data: { ...edge.data, route } };
}

/**
 * What the panes read from `CompiledDiagram.view` for a process: its story (an authored story
 * over lanes, phases, steps and next edges, else the `step:` walk-through), its legend mode and
 * theme. Nothing collapses and no note is anchored to a node (a process draws no notes yet), so
 * those are empty.
 */
export function processView(
  ast: ArchDiagram,
  spec: FlowSpec,
  process: ProcessCompileView,
): ArchCompileView {
  return {
    story: resolveProcessStory(ast, spec),
    collapsed: [],
    noteAnchors: {},
    legend: typeof ast.legend === "string" ? ast.legend : [...ast.legend],
    ...(process.theme !== undefined ? { theme: process.theme } : {}),
  };
}
