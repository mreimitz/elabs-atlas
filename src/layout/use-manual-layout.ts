/**
 * DG-15 — the canvas half of `layout: manual` (plan D6). Under auto layout the first drag
 * (or arrow-key move) asks to switch to manual; under manual every drag writes the moved
 * positions — and the zones the auto-fit moved — back to the text, and a node dropped into
 * another zone moves there in the text. Returns a slice of CanvasShell props (DG-14
 * `canvas-props.ts`); registers the top bar's handlers with `layoutBridge`.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
} from "react";
import { useReactFlow, type Edge, type Node } from "../compat/flow";
import { fitZones } from "../nodes/use-zone-autofit";
import { isZoneNode } from "../nodes/zone-data";
import type { CanvasProps } from "../panes/canvas-props";
import {
  focusCanvasElement,
  focusedCanvasId,
} from "../interaction/focus-canvas";
import type { ArchCompileView } from "../spec/compile/compile-arch";
import type { FlowSpec } from "../spec/flow-spec";
import { currentMode } from "../shell/mode-store";
import {
  diagramStore,
  diagramActions,
  editActions,
} from "../state/diagram-store";
import { keepSelection } from "../state/pipeline";
import { layoutBridge } from "./layout-bridge";
import {
  manualEdit,
  type Move,
  type Placement,
  type Point,
  type Resize,
} from "./layout-edits";
import { zoneResize } from "./zone-resize"; // owner decision 2026-10-10
import { familyFor, layoutWithFamily } from "./families"; // DG-91 D2
import { measureProbe } from "./measure-probe";
import { diagramKind, type DiagramKind } from "../spec/dialect/types";
import { unfoldZone } from "./zone-folds";
import { useSequenceReorder } from "./use-sequence-reorder"; // DG-92 S4c
import { useMarketectureReorder } from "./use-marketecture-reorder"; // DG-93 D2c
import { useProcessDrag } from "./use-process-drag"; // DG-94 P4c
import { useTreeReorder } from "./use-tree-reorder"; // DG-96 T4
import { afterGesture, dropsOf, type Snapshot } from "./reparent";

/** React Flow moves a selected, focused node with these (5 px, ×4 with Shift). */
const ARROW_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

/** Notes have no position in the dialect: they sit beside their anchor (DG-11). */
const isNote = (node: Node) => node.id.startsWith("note:");

/** Every zone and node (notes aside) where the zone auto-fit settles them. */
function placementsOf(nodes: Node[]): Placement[] {
  return fitZones(nodes)
    .filter((node) => !isNote(node))
    .map((node) => ({ id: node.id, position: node.position }));
}

/**
 * The graph with every zone collapsed on the canvas expanded again (outermost first: flow's
 * `expandGroup` restores an inner collapsed zone as collapsed). Through `unfoldZone`, so every
 * flow comes back whatever order the zones were folded in (zone-folds.ts). Collapse is view
 * state; the text's picture is the expanded one, plus the zones the text itself marks
 * `collapsed`.
 */
function expandedOf(
  nodes: Node[],
  edges: Edge[],
): { nodes: Node[]; edges: Edge[] } {
  let graph = { nodes, edges };
  for (;;) {
    const zone = graph.nodes.find(
      (node) => isZoneNode(node) && node.data.collapsed && !node.hidden,
    );
    if (!zone) return graph;
    graph = unfoldZone(graph, zone.id);
  }
}

/** The node the event started on, when it is a canvas node. */
function nodeTarget(event: KeyboardEvent): string | null {
  const element = event.target instanceof Element ? event.target : null;
  return element?.closest<HTMLElement>(".react-flow__node")?.dataset.id ?? null;
}

export function useManualLayout(
  spec: FlowSpec,
  view: ArchCompileView,
  /** DG-92 S4c: false on a canvas that may not be edited (view, presenting, a locked lens). */
  writable = true,
  /**
   * DG-91 D2: picks the layout family for "Auto layout". DG-94 refine: the kind whose pipeline
   * drew the scene (`drawnKind`), so a kind taken out of `IMPLEMENTED_KINDS` re-lays out as the
   * architecture it is then drawn as.
   */
  kind: DiagramKind = diagramKind(spec),
): CanvasProps {
  const manual = spec.layout.engine === "none";
  // A sequence diagram never moves a node: its manual layout only reorders participants.
  const reorder = useSequenceReorder(kind === "sequence" && writable);
  // DG-93 D2c: a marketecture's manual layout only reorders children and sets weights.
  const mkReorder = useMarketectureReorder(kind === "marketecture" && writable);
  // DG-94 P4c: a process step slides within its lane; the text gets that step's position.
  const procDrag = useProcessDrag(
    kind === "process" && writable,
    spec.layout.direction === "LR" ? "LR" : "TB",
  );
  // DG-96 T4: a tree card reorders among its siblings; the text gets that list's order.
  const treeReorder = useTreeReorder(
    kind === "tree" && writable,
    spec.layout.direction,
  );
  const { getNodes, getEdges, getInternalNode, setNodes } = useReactFlow();
  // The canvas before the gesture (what "Put it back" restores); `null` between gestures.
  const before = useRef<Snapshot | null>(null);
  // A first drag's result, written if the prompt is confirmed.
  const pending = useRef<{
    placements: Placement[];
    moves: Move[];
    resizes: Resize[];
  } | null>(null);

  // A copy: React Flow updates `internals.positionAbsolute` in place while dragging.
  const absOf = useCallback(
    (node: Node): Point => ({
      ...(getInternalNode(node.id)?.internals.positionAbsolute ??
        node.position),
    }),
    [getInternalNode],
  );

  const begin = useCallback(() => {
    before.current ??= new Map(
      getNodes().map((node) => [node.id, { node, abs: absOf(node) }]),
    );
  }, [getNodes, absOf]);

  // After a drag, an arrow-key move or a zone resize: write it (manual), or ask first (auto).
  const settle = useCallback(
    (ids: readonly string[]) => {
      const start = before.current;
      if (!start) return;
      const dragged = new Map<string, Point>();
      // Owner decision 2026-10-10: a zone resized by its handles writes `size:` as a drag
      // writes `position:` (a top/left handle moves it too — that lands in `dragged`).
      const resizes: Resize[] = [];
      for (const node of getNodes()) {
        const was = start.get(node.id)?.abs;
        const abs = absOf(node);
        const movedIt =
          ids.includes(node.id) &&
          was !== undefined &&
          (Math.round(was.x) !== Math.round(abs.x) ||
            Math.round(was.y) !== Math.round(abs.y));
        if (movedIt && !isNote(node) && node.data.inner !== true)
          dragged.set(node.id, abs);
        const wasNode = start.get(node.id)?.node;
        if (
          ids.includes(node.id) &&
          isZoneNode(node) &&
          wasNode !== undefined &&
          node.width !== undefined &&
          node.height !== undefined &&
          (Math.round(wasNode.width ?? -1) !== Math.round(node.width) ||
            Math.round(wasNode.height ?? -1) !== Math.round(node.height))
        )
          resizes.push({
            id: node.id,
            size: { width: node.width, height: node.height },
          });
      }
      if (dragged.size === 0 && resizes.length === 0) {
        before.current = null;
        return;
      }
      const moves = dropsOf(start, dragged);
      const placements = placementsOf(afterGesture(start, dragged, moves));
      if (!manual) {
        pending.current = { placements, moves, resizes };
        layoutBridge.ask("first-drag");
        return;
      }
      before.current = null;
      const focused = focusedCanvasId();
      editActions.applyEdit(manualEdit(placements, moves, false, resizes));
      // A node dropped into another zone is hidden until placed and moved in React Flow's
      // node list; either drops its focus to <body> (review wave 3, N1). Take it back.
      if (focused !== null && moves.length > 0) focusCanvasElement(focused);
    },
    [getNodes, absOf, manual],
  );

  useEffect(
    () =>
      layoutBridge.register({
        toManual: () => {
          editActions.applyEdit(manualEdit(placementsOf(getNodes()), [], true));
        },
        relayout: () => {
          // DG-94: a process is always placed by its family, which honours the positions its
          // dragged steps wrote (P4c), so Re-layout lays it out again and writes nothing.
          // DG-96 T3: a tree writes no positions (T4: only the order of its siblings), so the same.
          if (kind === "process" || kind === "tree") {
            diagramActions.requestLayout();
            return;
          }
          // What auto layout would draw for this text: every zone expanded, then the text's
          // own `collapsed:` zones folded. A zone collapsed only on the canvas is laid out
          // expanded, so expanding it later overlaps nothing (manual never re-lays out).
          const options = {
            direction: spec.layout.direction,
            noteAnchors: view.noteAnchors,
            collapse: view.collapsed,
          };
          const source = diagramStore.get();
          const graph = expandedOf(getNodes(), getEdges());
          void layoutWithFamily(
            familyFor(kind),
            graph,
            options,
            measureProbe,
          ).then((result) => {
            const current = diagramStore.get();
            if (
              result.engine === "dagre" ||
              currentMode() !== "edit" ||
              current.loadCount !== source.loadCount ||
              current.text !== source.text
            )
              return;
            if (
              !editActions.applyEdit(
                manualEdit(placementsOf(result.nodes), [], false),
              )
            )
              return;
            // The fit goes through the layout's own path (DG-12): lay out from the text.
            diagramActions.requestLayout();
          });
        },
        keepDrag: () => {
          if (kind === "sequence") return reorder.keep();
          if (kind === "marketecture") return mkReorder.keep();
          if (kind === "process") return procDrag.keep();
          if (kind === "tree") return treeReorder.keep();
          const result = pending.current;
          before.current = null;
          pending.current = null;
          if (result)
            editActions.applyEdit(
              manualEdit(result.placements, result.moves, true, result.resizes),
            );
        },
        undoDrag: () => {
          if (kind === "sequence") return reorder.undo();
          if (kind === "marketecture") return mkReorder.undo();
          if (kind === "process") return procDrag.undo();
          if (kind === "tree") return treeReorder.undo();
          const start = before.current;
          before.current = null;
          pending.current = null;
          if (!start) return;
          setNodes((live) =>
            keepSelection(
              live.map((node) => {
                const was = start.get(node.id)?.node;
                return was
                  ? {
                      ...node,
                      position: was.position,
                      width: was.width,
                      height: was.height,
                    }
                  : node;
              }),
              live,
            ),
          );
        },
      }),
    [
      getNodes,
      getEdges,
      setNodes,
      spec.layout.direction,
      kind,
      view.noteAnchors,
      view.collapsed,
      reorder,
      mkReorder,
      procDrag,
      treeReorder,
    ],
  );

  // Owner decision 2026-10-10: a zone's resize handles (zone-node.tsx) report here. Registered
  // only where the canvas may be written and the kind has zones; a resize on any other canvas
  // reaches nobody (the handles do not show there either).
  useEffect(() => {
    if (!writable || kind !== "architecture") return;
    zoneResize.register({ start: () => begin(), end: (id) => settle([id]) });
    return () => zoneResize.register(null);
  }, [writable, kind, begin, settle]);

  return useMemo<CanvasProps>(
    () =>
      kind === "sequence"
        ? { onKeyDownCapture: reorder.onKeyDownCapture }
        : kind === "marketecture"
          ? (mkReorder.props as CanvasProps)
          : kind === "process"
            ? (procDrag.props as CanvasProps)
            : kind === "tree"
              ? (treeReorder.props as CanvasProps) // DG-96 T4: sibling reorder
              : {
                  onNodeDragStart: begin,
                  onSelectionDragStart: begin,
                  onNodeDragStop: (_event, _node, nodes) =>
                    settle(nodes.map((node) => node.id)),
                  onSelectionDragStop: (_event, nodes) =>
                    settle(nodes.map((node) => node.id)),
                  // Arrow keys move the selected nodes (React Flow's node keyboard handling): the
                  // capture phase sees the key before the node moves.
                  // P4: library gap — a keyboard move fires no drag event and flow has no "moved"
                  // callback (docs/findings/DG-15-manual-layout.md §2).
                  onKeyDownCapture: (event) => {
                    if (ARROW_KEYS.has(event.key) && nodeTarget(event) !== null)
                      begin();
                  },
                  onKeyUp: (event) => {
                    if (
                      !ARROW_KEYS.has(event.key) ||
                      nodeTarget(event) === null
                    )
                      return;
                    settle(
                      getNodes()
                        .filter((node) => node.selected)
                        .map((node) => node.id),
                    );
                  },
                },
    [begin, settle, getNodes, kind, reorder, mkReorder, procDrag, treeReorder],
  );
}
