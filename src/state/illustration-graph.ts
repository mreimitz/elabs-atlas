/**
 * DG-174 — the panes' view of an illustration compile (`compile-text.ts`). The scene is one
 * figure node, drawn by `src/nodes/illustration/figure-node.tsx` and placed by the `illustration`
 * layout family. Its only decoration: it never moves (it is the whole drawing; its elements
 * are placed by `at`) and it takes no connection.
 */
import type { ArchCompileView } from "../spec/compile/compile-arch";
import type { ArchDiagram } from "../spec/dialect/types";
import {
  ILLUSTRATION_FIGURE_TYPE,
  type IllustrationCompileView,
  type IllustrationFigureData,
} from "../spec/flow-spec/illustration";
import type { FlowSpec, ReactFlowGraph } from "../spec/flow-spec";
import { resolveIllustrationStory } from "../story/illustration-story";

export function illustrationView(
  ast: ArchDiagram,
  spec: FlowSpec,
  illustration: IllustrationCompileView,
): ArchCompileView {
  return {
    story: resolveIllustrationStory(ast, spec),
    collapsed: [],
    noteAnchors: {},
    legend: typeof ast.legend === "string" ? ast.legend : [...ast.legend],
    ...(illustration.theme !== undefined ? { theme: illustration.theme } : {}),
  };
}

/** The figure node fixed in place: not draggable, not connectable. Pure. */
export function withIllustrationFlags(graph: ReactFlowGraph): ReactFlowGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => ({
      ...node,
      draggable: false,
      connectable: false,
    })),
  };
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** The canvas source line's counts: the figure's elements and drawn arrows. */
export function illustrationCountsText(graph: ReactFlowGraph): string {
  const figure = graph.nodes.find((n) => n.type === ILLUSTRATION_FIGURE_TYPE);
  const data = figure?.data as Partial<IllustrationFigureData> | undefined;
  const elements = data?.illustration?.elements.length ?? 0;
  const arrows = Object.keys(data?.arrowParts ?? {}).length;
  return `${plural(elements, "element", "elements")} · ${plural(arrows, "arrow", "arrows")}`;
}
