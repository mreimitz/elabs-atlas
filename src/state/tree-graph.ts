/**
 * DG-96 T3 — the tree half of `compileText`: the compiled scene → the React Flow graph the tree
 * renderers (src/nodes/tree/, src/edges/tree-*-edge.tsx) draw once the `tree` layout family
 * (src/layout/families/tree.ts) has laid it out, and the kind-neutral view the panes read.
 * React-free.
 *
 * The compile carries no geometry. A tree card without geometry renders at its natural size,
 * which React Flow measures (and the family re-measures with `measureTreeCard`); the staging rules
 * keep a new card invisible until the layout lands (`stageGraph`, pipeline.ts) and keep an
 * existing card's last geometry, and an existing link's last route, while a re-layout runs.
 *
 * `decorateTreeGraph` (T1) is the one place a tree scene becomes interactive React Flow objects:
 * names with parent, links hidden from assistive technology, named and focusable cross links.
 * The family's attachment spreads every node and edge, so the decoration survives the layout.
 */
import type { Edge, Node } from "../compat/flow";
import type { ArchDiagram } from "../spec/dialect";
import type { ArchCompileView } from "../spec/compile/compile-arch";
import type { FlowSpec, ReactFlowGraph } from "../spec/flow-spec";
import {
  TREE_CROSS_TYPE,
  TREE_LINK_TYPE,
  TREE_NODE_TYPE,
  type TreeCompileView,
} from "../spec/flow-spec/tree";
import type { DiagramLayoutOptions } from "../layout/layout-from-spec";
import { decorateTreeGraph } from "../nodes/tree/tree-data";
import { resolveTreeStory } from "../story/tree-story";

/** Whether `node` is a tree card. */
export const isTreeNode = (node: { type?: string }): boolean =>
  node.type === TREE_NODE_TYPE;

/** Whether `edge` is a tree link or cross link. */
export const isTreeEdge = (edge: { type?: string }): boolean =>
  edge.type === TREE_LINK_TYPE || edge.type === TREE_CROSS_TYPE;

/**
 * `graph` decorated (`decorateTreeGraph`). The handle ids `toReactFlow` writes (`out:out` →
 * `in:in`) are the ones a tree card's `FlowPort`s render, so edges keep them.
 */
export function withTreeDecoration(graph: ReactFlowGraph): ReactFlowGraph {
  return decorateTreeGraph(graph.nodes, graph.edges);
}

/**
 * Before a re-layout (`stageGraph`): a tree card already on the canvas keeps the geometry its
 * last layout drew, as it keeps its position and box, so the picture holds still until the new
 * layout lands.
 */
export function keepTreeGeometry(node: Node, old: Node | undefined): Node {
  if (!old || !isTreeNode(node) || old.type !== node.type) return node;
  const geometry = (old.data as { geometry?: unknown }).geometry;
  if (geometry === undefined || "geometry" in node.data) return node;
  return { ...node, data: { ...node.data, geometry } };
}

/** The same for a link or cross link that still joins the same two cards. */
export function keepTreeRoute(edge: Edge, old: Edge | undefined): Edge {
  if (!old || !isTreeEdge(edge) || old.type !== edge.type) return edge;
  if (old.source !== edge.source || old.target !== edge.target) return edge;
  const route = (old.data as { route?: unknown } | undefined)?.route;
  if (route === undefined || (edge.data && "route" in edge.data)) return edge;
  return { ...edge, data: { ...edge.data, route } };
}

/** The family's variant for a compiled tree; `undefined` for every other kind. */
export function treeLayoutVariant(
  tree: TreeCompileView | undefined,
): DiagramLayoutOptions["treeVariant"] {
  return tree?.variant;
}

const counted = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * The canvas source line's counts for a tree: "60 nodes · 3 cross links", no cross links left
 * out ("1 node").
 */
export function treeCountsText(graph: {
  nodes: readonly { type?: string }[];
  edges: readonly { type?: string }[];
}): string {
  const nodes = graph.nodes.filter(isTreeNode).length;
  const cross = graph.edges.filter((e) => e.type === TREE_CROSS_TYPE).length;
  return [
    counted(nodes, "node", "nodes"),
    cross > 0 ? counted(cross, "cross link", "cross links") : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * What the panes read from `CompiledDiagram.view` for a tree: its story (a node target frames its
 * subtree), legend mode and theme. Nothing collapses and no note is anchored to a node.
 */
export function treeView(
  ast: ArchDiagram,
  spec: FlowSpec,
  tree: TreeCompileView,
): ArchCompileView {
  return {
    story: resolveTreeStory(ast, spec),
    collapsed: [],
    noteAnchors: {},
    legend: typeof ast.legend === "string" ? ast.legend : [...ast.legend],
    ...(tree.theme !== undefined ? { theme: tree.theme } : {}),
  };
}
