/**
 * DG-93 D2b1 — the marketecture half of `compileText`: the compiled scene → a React Flow graph
 * the `mk/*` renderers draw from the first frame, the lens (Slide or Canvas) applied, and the
 * kind-neutral view the panes read. React-free.
 *
 * The `lane-grid` family sizes text with the shared estimate, never the DOM, so the layout this
 * module attaches is exactly the one the family computes again on the canvas (same input, same
 * integers): nothing moves when the family's layout lands, and the published viewer and the
 * Node tests draw the same boxes. The patch path treats `geometry` and `route` as layout-owned
 * (`pipeline.ts`).
 *
 * The *Slide* lens sets `sheet` on the root's `data.laneGrid` (the family reads it from the root
 * item, src/layout/families/lane-grid.ts) and adds one `mk/sheet` node: the slide's ground under
 * the picture, at the sheet rect, so a fit-to-view frames the whole slide. DG-121: the document's
 * sheet intent (root key `sheet`, default `LANE_GRID_DEFAULT_SHEET`, 16:9) applies in both
 * lenses: under `16:9` or `4:3` the regions fill that aspect and take its spare space, so the
 * Canvas lens draws the same filled layout without the sheet node, and the Slide lens writes no
 * `justify` on the root (a written justify would keep the slack out of the regions). Only under
 * `sheet: free` does the Slide lens add `justify: center`, so spare height is split above and
 * below, and the Canvas lens fit the drawing's own bounds. Neither ever touches the document.
 */
import type { Edge, Node } from "../compat/flow";
import type { ArchDiagram } from "../spec/dialect";
import type { ArchCompileView } from "../spec/compile/compile-arch";
import type { FlowSpec, ReactFlowGraph } from "../spec/flow-spec";
import {
  MK_ARROW_TYPE,
  MK_REGION_TYPE,
  MK_ROOT_ID,
  type MarketectureCompileView,
} from "../spec/flow-spec/marketecture";
import {
  attachLaneGridGeometry,
  LANE_GRID_DEFAULT_SHEET,
  layoutLaneGridScene,
  type LaneGridConnector,
  type LaneGridSheet,
} from "../layout/families/lane-grid";
import {
  MK_NODE_DEFAULTS,
  MK_SHEET_ID,
  MK_SHEET_TYPE,
} from "../nodes/marketecture/marketecture-data";
import type { ResolvedStory, ResolvedStoryStep } from "../story/types";

export type MarketectureLens = "slide" | "canvas";
export const DEFAULT_MARKETECTURE_LENS: MarketectureLens = "slide";

/**
 * The Slide lens's sheet: 16:9, the drawing filled to that aspect, and an upscale cap of 1.5x
 * (`maxScale`): on a 1920 px slide a small drawing is shown at most 1.5 times its canvas size
 * and centred, rather than blown up to the slide's width (a one-tile slide reached 5x).
 */
export const MARKETECTURE_SLIDE_SHEET: LaneGridSheet = {
  aspect: 16 / 9,
  maxScale: 1.5,
};

const isRoot = (node: Node) =>
  node.id === MK_ROOT_ID && node.type === MK_REGION_TYPE;

/** The scene without anything a lens added: no sheet node, no `sheet` or `justify` on the root. */
export function bareMarketectureGraph(graph: ReactFlowGraph): ReactFlowGraph {
  return {
    nodes: graph.nodes
      .filter((node) => node.id !== MK_SHEET_ID)
      .map((node) => {
        if (!isRoot(node)) return node;
        const laneGrid = (node.data as { laneGrid?: Record<string, unknown> })
          .laneGrid;
        if (!laneGrid || !("sheet" in laneGrid)) return node;
        // The root is never authored: its `sheet` and `justify` are the Slide lens's.
        const { sheet: _sheet, justify: _justify, ...rest } = laneGrid;
        return { ...node, data: { ...node.data, laneGrid: rest } };
      }),
    edges: graph.edges,
  };
}

/**
 * `graph` laid out for `lens`: every `mk/*` node and arrow carries its geometry or route (the
 * family's attachment shape), each chevron row its connectors, and under Slide the root carries
 * the sheet and an `mk/sheet` node sits under the picture.
 */
export function withMarketectureLayout(
  graph: ReactFlowGraph,
  lens: MarketectureLens = DEFAULT_MARKETECTURE_LENS,
): ReactFlowGraph {
  const bare = bareMarketectureGraph(graph);
  const scene = {
    nodes: bare.nodes.map((node) => {
      if (lens !== "slide" || !isRoot(node)) return node;
      const laneGrid = (node.data as { laneGrid: { sheetIntent?: string } })
        .laneGrid;
      const free = (laneGrid.sheetIntent ?? LANE_GRID_DEFAULT_SHEET) === "free";
      return {
        ...node,
        data: {
          ...node.data,
          laneGrid: {
            ...laneGrid,
            sheet: MARKETECTURE_SLIDE_SHEET,
            // `sheet: free`: the root fills the sheet; a drawing wider than 16:9 leaves height
            // to spare, which is split above and below rather than left under the last region.
            // A filling intent gives that space to the regions instead (DG-121).
            ...(free && { justify: "center" }),
          },
        },
      };
    }),
    edges: bare.edges,
  };
  const layout = layoutLaneGridScene(scene);
  if (!layout) return bare;
  const attached = attachLaneGridGeometry(scene, layout);
  const connectors = new Map<string, LaneGridConnector[]>();
  for (const connector of layout.connectors)
    connectors.set(connector.region, [
      ...(connectors.get(connector.region) ?? []),
      connector,
    ]);
  const nodes: Node[] = attached.nodes.map((node) => {
    const own = connectors.get(node.id);
    return own ? { ...node, data: { ...node.data, connectors: own } } : node;
  });
  if (lens === "slide" && layout.sheet) {
    const { rect } = layout.sheet;
    nodes.unshift({
      id: MK_SHEET_ID,
      type: MK_SHEET_TYPE,
      position: { x: rect.x, y: rect.y },
      width: rect.width,
      height: rect.height,
      data: { sheet: layout.sheet },
      ...MK_NODE_DEFAULTS.sheet,
    });
  }
  return { nodes, edges: attached.edges as Edge[] };
}

/** The lens a laid-out graph was laid out for (Slide when it carries the sheet node). */
export function marketectureLensOf(graph: ReactFlowGraph): MarketectureLens {
  return graph.nodes.some((node) => node.id === MK_SHEET_ID)
    ? "slide"
    : "canvas";
}

// ── View and story ───────────────────────────────────────────────────────────────────

const DEFAULT_DURATION = 8;

/**
 * Stories over a marketecture: each authored step frames its targets (regions, tiles, captions,
 * badges) and lights its arrows, with the arrow's two ends; callouts pin to their entry. Ids the
 * dialect reported (`unknown-story-target`) are skipped here, never reported twice. Without an
 * authored `story` there is no walk-through (a marketecture has no `step:` numbers).
 */
export function resolveMarketectureStory(
  ast: ArchDiagram,
  spec: FlowSpec,
): ResolvedStory {
  const nodes = new Set(
    spec.nodes.filter((n) => n.id !== MK_ROOT_ID).map((n) => n.id),
  );
  const arrows = new Map(
    spec.edges
      .filter((e) => e.type === MK_ARROW_TYPE)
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
      const arrow = arrows.get(target);
      if (arrow) {
        into.edgeIds.push(arrow.id);
        into.nodeIds.push(arrow.source, arrow.target);
      } else if (nodes.has(target)) into.nodeIds.push(target);
    }
    for (const callout of authored.callouts) {
      if (!nodes.has(callout.at)) continue;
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
 * What the panes read from `CompiledDiagram.view` for a marketecture: its story, legend mode and
 * theme. Nothing collapses and no note is anchored to a node (a marketecture draws no notes), so
 * those are empty.
 */
export function marketectureView(
  ast: ArchDiagram,
  spec: FlowSpec,
  view: MarketectureCompileView,
): ArchCompileView {
  return {
    story: resolveMarketectureStory(ast, spec),
    collapsed: [],
    noteAnchors: {},
    legend: typeof ast.legend === "string" ? ast.legend : [...ast.legend],
    ...(view.theme !== undefined ? { theme: view.theme } : {}),
  };
}
