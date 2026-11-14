/**
 * DG-95 E5 — the ERD half of `compileText`: the compiled scene → the React Flow graph the ERD
 * renderers (src/nodes/erd/, src/edges/erd-relation-edge.tsx) draw once the `erd` layout family
 * (src/layout/families/erd-layered.ts) has laid it out, and the kind-neutral view the panes
 * read. React-free.
 *
 * As for a process, the layout runs ELK, which is asynchronous, so the synchronous compile
 * carries no geometry and no route: every `erd/*` node gets a nominal box (`PROVISIONAL_BOX`) so
 * React Flow can mount and measure it, the staging rules keep a new node invisible until the
 * family's layout lands (`stageGraph`, pipeline.ts) and keep an existing node's last geometry,
 * and an existing edge's last route, while a re-layout runs. The renderers draw nothing for a
 * node without geometry or an edge without a route.
 *
 * `decorateErdGraph` (E3) is the one place an ERD scene becomes interactive React Flow objects:
 * accessible names, inert schema frames, schema accents, focusable relations. The family's
 * attachment (`attachErdLayout`) spreads every node and edge, so the decoration survives the
 * layout.
 *
 * The view-mode switch (All columns / Keys / Names) is view state: the panes pass the detail to
 * draw in the family's `erd` options (`erdLayoutOptions`); the compiled scene is the same for all
 * three, so a switch never recompiles and never touches the text.
 */
import type { Edge, Node } from "../compat/flow";
import type { ArchDiagram } from "../spec/dialect";
import type { ArchCompileView } from "../spec/compile/compile-arch";
import type { FlowSpec, ReactFlowGraph } from "../spec/flow-spec";
import {
  ERD_ENTITY_TYPE,
  ERD_RELATION_TYPE,
  ERD_SCHEMA_TYPE,
  type ErdCompileView,
  type ErdDetail,
  type ErdEntityData,
} from "../spec/flow-spec/erd";
import type { DiagramLayoutOptions } from "../layout/layout-from-spec";
import { decorateErdGraph } from "../nodes/erd/erd-data";
import type { ResolvedStory, ResolvedStoryStep } from "../story/types";

const NODE_TYPES = new Set<string>([ERD_SCHEMA_TYPE, ERD_ENTITY_TYPE]);

/** Whether `node` is an ERD node (schema frame or entity card). */
export const isErdNode = (node: { type?: string }): boolean =>
  node.type !== undefined && NODE_TYPES.has(node.type);

/** Whether `node` is a schema frame (a backdrop: never dimmed by a story step, as a zone). */
export const isErdSchema = (node: { type?: string }): boolean =>
  node.type === ERD_SCHEMA_TYPE;

/** Whether `edge` is an ERD relation. */
export const isErdEdge = (edge: { type?: string }): boolean =>
  edge.type === ERD_RELATION_TYPE;

/**
 * The box an ERD node has before its first layout: never seen (the node is staged invisible),
 * only measured, so React Flow reports every node measured and the family runs.
 */
export const PROVISIONAL_BOX = { width: 1, height: 1 } as const;

/** `graph` decorated (`decorateErdGraph`) with every ERD node given its nominal box. */
export function withErdDecoration(graph: ReactFlowGraph): ReactFlowGraph {
  const sized = graph.nodes.map((node) =>
    isErdNode(node) ? { ...node, ...PROVISIONAL_BOX } : node,
  );
  // `toReactFlow` writes FlowPort handle ids (`out:out`, `in:in`); an entity card draws the
  // contract's plain `out` and `in` handles (ERD_PORTS), so a relation names those.
  const edges = graph.edges.map((edge) =>
    isErdEdge(edge)
      ? { ...edge, sourceHandle: "out", targetHandle: "in" }
      : edge,
  );
  return decorateErdGraph(sized, edges);
}

/**
 * Before a re-layout (`stageGraph`): an ERD node already on the canvas keeps the geometry its
 * last layout drew, as it keeps its position and box, so the picture holds still until the new
 * layout lands. Other nodes, and ERD nodes the new compile already gives geometry, pass through.
 */
export function keepErdGeometry(node: Node, old: Node | undefined): Node {
  if (!old || !isErdNode(node) || old.type !== node.type) return node;
  const geometry = (old.data as { geometry?: unknown }).geometry;
  if (geometry === undefined || "geometry" in node.data) return node;
  return { ...node, data: { ...node.data, geometry } };
}

/**
 * The same for an edge: an ERD relation already on the canvas keeps its last route until the
 * layout lands, when it still joins the same two entities. Other edges pass through.
 */
export function keepErdRoute(edge: Edge, old: Edge | undefined): Edge {
  if (!old || !isErdEdge(edge) || old.type !== edge.type) return edge;
  if (old.source !== edge.source || old.target !== edge.target) return edge;
  const route = (old.data as { route?: unknown } | undefined)?.route;
  if (route === undefined || (edge.data && "route" in edge.data)) return edge;
  return { ...edge, data: { ...edge.data, route } };
}

/**
 * The family's `erd` options for a compiled ERD file: the detail to draw (`detail`, the
 * view-mode switch's choice, else the authored one), the arrangement and the star's centre.
 * `undefined` for every other kind.
 */
export function erdLayoutOptions(
  erd: ErdCompileView | undefined,
  detail?: ErdDetail,
): DiagramLayoutOptions["erd"] {
  if (!erd) return undefined;
  return {
    detail: detail ?? erd.detail,
    arrangement: erd.arrangement,
    ...(erd.center !== undefined ? { center: erd.center } : {}),
  };
}

const counted = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * The canvas source line's counts for an ERD: "3 tables · 1 view · 4 relations", zero parts left
 * out ("1 table"); "0 tables" when there is nothing at all. The same words are read by a screen
 * reader (the title block's meta line).
 */
export function erdCountsText(
  tables: number,
  views: number,
  relations: number,
): string {
  const parts = [
    tables > 0 ? counted(tables, "table", "tables") : "",
    views > 0 ? counted(views, "view", "views") : "",
    relations > 0 ? counted(relations, "relation", "relations") : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "0 tables";
}

/** Tables, views and relations of an ERD graph, for `erdCountsText`. */
export function erdCounts(graph: {
  nodes: readonly Node[];
  edges: readonly Edge[];
}): [tables: number, views: number, relations: number] {
  let tables = 0;
  let views = 0;
  for (const node of graph.nodes) {
    if (node.type !== ERD_ENTITY_TYPE) continue;
    if ((node.data as ErdEntityData).entityType === "view") views += 1;
    else tables += 1;
  }
  return [tables, views, graph.edges.filter(isErdEdge).length];
}

/** The story player's default length of one step, as for architecture stories. */
const DEFAULT_DURATION = 8;

/**
 * An authored story over an ERD: a step steps through its targets in written order. An entity
 * lights itself; a relation lights itself and its two entities; a schema lights every entity in
 * it (a schema target means its content, as a zone target does in architecture). Callouts pin to
 * an entity, which they light. Target ids were checked by the dialect (`unknown-story-target`),
 * so an id the scene does not hold is skipped here, never reported twice. An ERD has no
 * walk-through without an authored story (relations carry no `step:`).
 */
export function resolveErdStory(
  ast: ArchDiagram,
  spec: FlowSpec,
): ResolvedStory {
  const entities = new Set<string>();
  const members = new Map<string, string[]>();
  for (const node of spec.nodes) {
    if (node.type === ERD_SCHEMA_TYPE) members.set(node.id, []);
  }
  for (const node of spec.nodes) {
    if (node.type !== ERD_ENTITY_TYPE) continue;
    entities.add(node.id);
    const schema = (node.data as ErdEntityData).schema;
    if (schema !== undefined) members.get(schema)?.push(node.id);
  }
  const relations = new Map(
    spec.edges
      .filter((e) => e.type === ERD_RELATION_TYPE)
      .map((e) => [e.id, e] as const),
  );
  const steps: ResolvedStoryStep[] = [];
  for (const [index, authored] of (ast.story?.steps ?? []).entries()) {
    const into: ResolvedStoryStep = {
      id: `story:${index}`,
      title: authored.title,
      duration: authored.duration ?? DEFAULT_DURATION,
      camera: "fit",
      nodeIds: [],
      edgeIds: [],
      callouts: [],
      follow: [],
    };
    if (authored.text !== undefined) into.text = authored.text;
    for (const target of authored.targets) {
      const relation = relations.get(target);
      if (relation) {
        into.edgeIds.push(relation.id);
        into.nodeIds.push(relation.source, relation.target);
      } else if (entities.has(target)) into.nodeIds.push(target);
      else if (members.has(target))
        into.nodeIds.push(target, ...(members.get(target) ?? []));
    }
    for (const callout of authored.callouts) {
      if (!entities.has(callout.at)) continue;
      into.nodeIds.push(callout.at);
      into.callouts.push({ at: callout.at, text: callout.text });
    }
    into.nodeIds = [...new Set(into.nodeIds)];
    into.edgeIds = [...new Set(into.edgeIds)];
    steps.push(into);
  }
  return { explicit: ast.story !== undefined, steps, issues: [] };
}

/**
 * What the panes read from `CompiledDiagram.view` for an ERD: its story, legend mode and theme.
 * Nothing collapses and no note is anchored to a node (an ERD draws no notes), so those are
 * empty.
 */
export function erdView(
  ast: ArchDiagram,
  spec: FlowSpec,
  erd: ErdCompileView,
): ArchCompileView {
  return {
    story: resolveErdStory(ast, spec),
    collapsed: [],
    noteAnchors: {},
    legend: typeof ast.legend === "string" ? ast.legend : [...ast.legend],
    ...(erd.theme !== undefined ? { theme: erd.theme } : {}),
  };
}
