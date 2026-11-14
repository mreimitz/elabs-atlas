/**
 * DG-92 — the sequence half of `compileText`: the compiled scene → a React Flow graph the
 * sequence renderers can draw from the first frame, and the kind-neutral view the panes read.
 *
 * The `seq/*` renderers draw only from `data.geometry` / `data.route` (absolute drawing
 * coordinates, src/nodes/sequence/sequence-data.ts), and React Flow must mount and measure every
 * node before `useDiagramLayout` runs the `sequence` family. So the graph carries a provisional
 * layout from the same pure engine with the per-character width estimate (`estimateMeasure`),
 * in the family's attachment shape; the family's real layout (offscreen-probe widths) replaces
 * it before anything is shown (staged nodes are invisible until the layout lands). The patch
 * path treats `geometry` and `route` as layout-owned (`pipeline.ts`).
 */
import type { ArchDiagram } from "../spec/dialect";
import type { ArchCompileView } from "../spec/compile/compile-arch";
import type { FlowSpec, ReactFlowGraph } from "../spec/flow-spec";
import {
  SEQ_FRAGMENT_TYPE,
  SEQ_MESSAGE_TYPE,
  SEQ_NOTE_TYPE,
  SEQ_PARTICIPANT_TYPE,
  type SequenceCompileView,
} from "../spec/flow-spec/sequence";
import { estimateMeasure, layoutSequence } from "../layout/families/sequence";
import { resolveSequenceStory } from "../story/sequence-story";

/** `graph` with every `seq/*` node and edge carrying the estimated layout (see the header). */
export function withProvisionalGeometry(
  graph: ReactFlowGraph,
  view: SequenceCompileView,
): ReactFlowGraph {
  const layout = layoutSequence(graph, view, estimateMeasure);
  const part = new Map(layout.participants.map((p) => [p.id, p]));
  const frag = new Map(layout.fragments.map((f) => [f.id, f]));
  const note = new Map(layout.notes.map((n) => [n.id, n]));
  const msg = new Map(layout.messages.map((m) => [m.id, m]));
  return {
    nodes: graph.nodes.map((node) => {
      const p = part.get(node.id);
      if (p && node.type === SEQ_PARTICIPANT_TYPE)
        return {
          ...node,
          position: { x: p.x - p.columnWidth / 2, y: p.header.y },
          width: p.columnWidth,
          height: p.lifelineTop + p.lifelineHeight - p.header.y,
          data: {
            ...node.data,
            geometry: {
              ...p,
              activations: layout.activations.filter(
                (a) => a.participant === p.id,
              ),
            },
          },
        };
      const f = frag.get(node.id);
      if (f && node.type === SEQ_FRAGMENT_TYPE)
        return {
          ...node,
          position: { x: f.rect.x, y: f.rect.y },
          width: f.rect.width,
          height: f.rect.height,
          data: { ...node.data, geometry: f },
        };
      const n = note.get(node.id);
      if (n && node.type === SEQ_NOTE_TYPE)
        return {
          ...node,
          position: { x: n.rect.x, y: n.rect.y },
          width: n.rect.width,
          height: n.rect.height,
          data: { ...node.data, geometry: n },
        };
      return node;
    }),
    edges: graph.edges.map((edge) => {
      const g = msg.get(edge.id);
      if (!g || edge.type !== SEQ_MESSAGE_TYPE) return edge;
      const { id: _id, index: _index, ...route } = g;
      return { ...edge, data: { ...edge.data, route } };
    }),
  };
}

/**
 * What the panes read from `CompiledDiagram.view`, for a sequence: its story (over messages and
 * participants), its legend mode and theme. Nothing collapses and no note is anchored to a node
 * (a sequence note is placed by the layout), so those are empty.
 */
export function sequenceView(
  ast: ArchDiagram,
  spec: FlowSpec,
  sequence: SequenceCompileView,
): ArchCompileView {
  return {
    story: resolveSequenceStory(ast, spec),
    collapsed: [],
    noteAnchors: {},
    legend: typeof ast.legend === "string" ? ast.legend : [...ast.legend],
    ...(sequence.theme !== undefined ? { theme: sequence.theme } : {}),
  };
}
