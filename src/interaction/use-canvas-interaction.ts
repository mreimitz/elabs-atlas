import { useCanvasPreview } from "./canvas-preview-context";
/**
 * DG-18 — the canvas half of the interactive layer, as a slice of CanvasShell props
 * (DG-14 `canvas-props.ts`): the details card's hover and `?` key, double-click on a zone
 * header, the step walk-through's dimming, and the "Collapse all" / "Expand all" handlers
 * the top bar calls. View-only: nothing here writes the text.
 */
import { useEffect, useMemo, type Dispatch, type SetStateAction } from "react";
import { useReactFlow, type Edge, type Node } from "../compat/flow";
import { foldZone, toggleZone, unfoldZone } from "../layout/zone-folds";
import { isZoneNode } from "../nodes/zone-data";
import type { CanvasProps } from "../panes/canvas-props";
import { keepSelection } from "../state/pipeline";
import { detailKind } from "./node-details";
import { interactionActions, useInteraction } from "./interaction-store";
import { bandsLit, isProcessBand } from "../story/process-story"; // DG-94
import { isErdSchema } from "../state/erd-graph"; // DG-95
import { isMkElementTile } from "../nodes/marketecture/marketecture-data"; // DG-417

/** The attribute a dimmed node (wrapper div) or flow (path, label) carries. */
export const DIMMED = "data-dimmed";

/**
 * P4: library gap — flow has no dimmed or highlight state for nodes and edges
 * (docs/findings/DG-18-interactive-layer.md §5).
 * What the walk-through dims, with no transition (reduced motion needs none). On
 * CanvasShell's root, so it reaches the nodes, the edge paths and the edge labels; keyed on the
 * attribute only, so the export (which strips it) draws the resting look.
 *
 * Lines, icons, node marks and ports fade to 25 %. Label text does not: axe holds this text to
 * 4.5:1, and measured on ClickHouse at step 3, fading whole labels by opacity passes that only
 * at 0.95 in light, 0.85 in dark and not even at 0.95 in the pack's light theme, because subtitles and
 * schedule words are already `muted-foreground`. So dimmed text takes the muted ink at full
 * opacity (every theme holds it at 4.5:1 on the canvas surfaces), a dimmed label or card's
 * outline takes the quietest border, and the step badge's colour fill gives way to the label
 * paper, so its number stays readable.
 */
export const DIM_CLASS = [
  "[&_path[data-dimmed]]:opacity-25",
  "[&_[data-dimmed]_:is([data-slot=arch-mark],[data-slot=flow-port])]:opacity-25",
  "[&_[data-dimmed]_:is(svg,img):not([data-slot=arch-mark]_*)]:opacity-25",
  "[&_[data-dimmed]_:not([data-slot=arch-mark],[data-slot=flow-port])]:border-border",
  "[&_[data-dimmed]_[data-slot=badge]]:bg-flow-node",
  "[&_[data-dimmed]_*]:text-muted-foreground",
].join(" ");

/**
 * Words a keyboard user hears on every node: React Flow's one description for all nodes.
 * P4: library gap — CanvasShell's default sentence can only be replaced, not extended, so this
 * repeats it (docs/findings/DG-18-interactive-layer.md §4). With keyboard a11y on (the
 * default), React Flow 12.11.1 reads the `keyboardDisabled` key, not `default` (§4).
 */
const INTERACTION_LABELS = {
  nodeDescription:
    "Press Enter or Space to select this node. Then use the arrow keys to move it. Press ? to show its details. Press Delete to remove it, Escape to cancel.",
} as const;

interface Graph {
  nodes: Node[];
  edges: Edge[];
}

function depth(node: Node, byId: ReadonlyMap<string, Node>): number {
  let levels = 0;
  for (let parent = node.parentId; parent; parent = byId.get(parent)?.parentId)
    levels += 1;
  return levels;
}

/**
 * P4: library gap — flow's group operations have no "all" form (findings §8).
 * Fold every visible open zone, innermost first: each outer zone then stores its inner
 * zones folded, so expanding one zone later opens one level at a time.
 */
export function collapseAllZones(graph: Graph): Graph {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const open = graph.nodes
    .filter((node) => isZoneNode(node) && !node.hidden && !node.data.collapsed)
    .sort((a, b) => depth(b, byId) - depth(a, byId));
  return open.reduce((next, zone) => foldZone(next, zone.id), graph);
}

/**
 * Open every folded zone, outermost first, until none is left folded. Among the visible folded
 * zones the last in node order opens first — the reverse of `collapseAllZones`'s order. Through
 * `unfoldZone` the order no longer decides which flows come back (zone-folds.ts, findings §8).
 */
export function expandAllZones(graph: Graph): Graph {
  let next = graph;
  const opened = new Set<string>();
  for (;;) {
    const zone = [...next.nodes]
      .reverse()
      .find(
        (node) =>
          isZoneNode(node) &&
          !node.hidden &&
          node.data.collapsed &&
          !opened.has(node.id),
      );
    if (!zone) return next;
    opened.add(zone.id);
    next = unfoldZone(next, zone.id);
  }
}

function isDimmed(node: Node): boolean {
  return (
    (node.domAttributes as Record<string, unknown> | undefined)?.[DIMMED] !==
    undefined
  );
}

/** `node` with the dimmed attribute set or removed; the same object when it already agrees. */
function withDimmed(node: Node, dimmed: boolean): Node {
  if (isDimmed(node) === dimmed) return node;
  const { [DIMMED]: _dropped, ...rest } = (node.domAttributes ?? {}) as Record<
    string,
    unknown
  >;
  const domAttributes = (
    dimmed ? { ...rest, [DIMMED]: "true" } : rest
  ) as Node["domAttributes"];
  return { ...node, domAttributes };
}

/**
 * DG-417: the id whose light a node takes. A marketecture title cell is its region's title, so it
 * is lit and dimmed with its region, as the header it replaces is.
 */
const litAs = (node: Node): string =>
  node.type === "mk/tile" && !isMkElementTile(node) && node.parentId
    ? node.parentId
    : node.id;

/**
 * The walk-through's dimming as one updater: every node but the lit ones carries `data-dimmed`;
 * zones never do (they frame the lit nodes), nor do process bands unless the step lights a band
 * (DG-94), nor an ERD schema frame (DG-95). `lit` null: nothing is dimmed. Returns `live` itself
 * when nothing changes. Shared with a document's story figure (DG-138), so the figure dims
 * exactly as the page does.
 */
export function storyDimmedNodes(
  live: Node[],
  lit: ReadonlySet<string> | null,
): Node[] {
  // DG-94: process bands frame the lit steps as zones do, unless the step lights a band.
  const bandLit = lit !== null && bandsLit(lit, live);
  const next = live.map((node) =>
    withDimmed(
      node,
      lit !== null &&
        !isZoneNode(node) &&
        !(isProcessBand(node) && !bandLit) &&
        !isErdSchema(node) && // DG-95: a schema frame is a backdrop, as a zone
        !lit.has(litAs(node)),
    ),
  );
  return next.some((node, index) => node !== live[index])
    ? keepSelection(next, live)
    : live;
}

/**
 * P4: library gap — on Escape React Flow blurs a focused node (a frame later, once it is
 * selected) or flow (at once), and CanvasShell passes that through, so focus falls to <body>
 * (docs/findings/DG-18-interactive-layer.md §9). A frame later, after that blur, focus goes
 * back to the element that held it. Here, on the canvas, so the editor and presentation share it.
 */
function keepFocusAfterEscape(target: EventTarget) {
  if (!(target instanceof HTMLElement || target instanceof SVGElement)) return;
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if ((active === null || active === document.body) && target.isConnected)
      target.focus();
  });
}

export interface CanvasInteractionOptions {
  nodes: readonly Node[];
  setNodes: Dispatch<SetStateAction<Node[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  litNodes?: ReadonlySet<string> | null;
}

export function useCanvasInteraction({
  nodes,
  setNodes,
  setEdges,
  litNodes = null,
}: CanvasInteractionOptions): CanvasProps {
  const { getNodes, getEdges, getNode } = useReactFlow();
  const preview = useCanvasPreview();
  const cardId = useInteraction((s) => s.card?.id ?? null);

  // Zone folds go through the app's fold (zone-folds.ts) on the live graph, like the header
  // toggle; DG-12: an updater plus `keepSelection`. With auto layout the
  // new fold re-lays the visible graph out and fits it (use-diagram-layout.ts, `folded`).
  useEffect(() => {
    const apply = (graph: Graph) => {
      setNodes((live) => keepSelection(graph.nodes, live));
      setEdges((live) => keepSelection(graph.edges, live));
    };
    return interactionActions.registerZones({
      collapseAll: () =>
        apply(collapseAllZones({ nodes: getNodes(), edges: getEdges() })),
      expandAll: () =>
        apply(expandAllZones({ nodes: getNodes(), edges: getEdges() })),
    });
  }, [getNodes, getEdges, setNodes, setEdges]);

  // The walk-through: every node but the current step's ends is dimmed; zones never are (they
  // frame the lit nodes). Re-run on every node change: a re-layout, a patch or a fold's
  // snapshot restore can bring back nodes without the attribute (or with a stale one).
  useEffect(() => {
    setNodes((live) => storyDimmedNodes(live, litNodes));
  }, [litNodes, nodes, setNodes]);

  // A card whose node was removed or folded away closes.
  useEffect(() => {
    if (
      cardId !== null &&
      !nodes.some((node) => node.id === cardId && !node.hidden)
    ) {
      interactionActions.closeCard();
    }
  }, [cardId, nodes]);

  return useMemo<CanvasProps>(
    () => ({
      className: DIM_CLASS,
      ariaLabelConfig: {
        "node.a11yDescription.keyboardDisabled":
          INTERACTION_LABELS.nodeDescription,
      },
      onPointerDownCapture: (event) => {
        // Canvas pan/selection handlers intercept mouse events, so the popover's deferred
        // outside-click dismissal may never run. Close before those handlers, while leaving
        // interactions within the portaled card (including its nested dialogs) untouched.
        const target = event.target;
        if (
          target instanceof Element &&
          target.closest('[data-slot="details-card"], [role="dialog"]')
        )
          return;
        interactionActions.closeCard();
      },
      onNodeClick: preview
        ? (_event, node) => {
            if (detailKind(node)) interactionActions.openCard(node.id, "click");
          }
        : undefined,
      onNodeMouseEnter: (event, node) => {
        if (preview) return;
        // A button held down: a drag or a selection box is under way, never a card.
        if (event.buttons !== 0 || !detailKind(node)) return;
        interactionActions.hoverNode(node.id);
      },
      onNodeMouseLeave: () => interactionActions.leave(),
      onNodeDragStart: () => interactionActions.closeCard(),
      onSelectionDragStart: () => interactionActions.closeCard(),
      onNodeDoubleClick: (event, node) => {
        if (preview) return;
        const target = event.target as Element;
        const header = target.closest('[data-slot="arch-zone-header"]');
        // The header's own buttons (the collapse toggle) keep their click.
        if (!isZoneNode(node) || !header || target.closest("button")) return;
        const graph = toggleZone(
          { nodes: getNodes(), edges: getEdges() },
          node.id,
        );
        setNodes((live) => keepSelection(graph.nodes, live));
        setEdges((live) => keepSelection(graph.edges, live));
      },
      onKeyDown: (event) => {
        if (event.key === "Escape") {
          keepFocusAfterEscape(event.target);
          return;
        }
        if (
          !(preview
            ? ["Enter", " ", "?"].includes(event.key)
            : event.key === "?") ||
          event.defaultPrevented
        )
          return;
        const target = event.target as HTMLElement;
        if (!target.classList.contains("react-flow__node")) return;
        const node = getNode(target.dataset.id ?? "");
        if (!node || !detailKind(node)) return;
        event.preventDefault();
        interactionActions.openCard(node.id, "keyboard");
      },
    }),
    [preview, getNode, getNodes, getEdges, setNodes, setEdges],
  );
}
