import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useReactFlow, useStore, useStoreApi } from "@xyflow/react";
import { CanvasNavigation } from "../chrome/canvas-navigation";
import { CanvasShell, ReactFlowProvider } from "../compat/flow";
import { Button, Heading } from "@elabs-ai/components-ui";
import { TreeCrossEdgeView } from "../edges/tree-cross-edge";
import { TreeLinkEdgeView } from "../edges/tree-link-edge";
import type { SizeMap } from "../layout/families";
import { probeTreeMeasure } from "../layout/families/tree";
import { measureProbe } from "../layout/measure-probe";
import { measureTreeCard } from "../nodes/tree/tree-measure";
import { TreeCard, TreeNode } from "../nodes/tree/tree-node";
import { navigate, useHash } from "../routes/use-hash";
import {
  TREE_CROSS_TYPE,
  TREE_LINK_TYPE,
  TREE_NODE_TYPE,
  type TreeNodeData,
} from "../spec/flow-spec/tree";
import {
  buildTreeGalleryFixture,
  treeGalleryScene,
  type TreeGalleryFixture,
  type TreeGalleryKey,
} from "./tree-gallery-fixture";

// DG-96 T1: `#dev/tree` (the 60-node capability tree, top to bottom), `#dev/tree/lr` (left to
// right), `#dev/tree/radial` (the radial variant) and `#dev/tree/forest` (three roots with
// labelled cross links) — the tree renderers drawing real `layoutTree` output. As the canvas
// will, the gallery first renders every card at its natural size, reads the boxes the browser
// gives them, and hands those to the family (cross-label widths come from the shared probe). The
// gallery passes its own node and edge types: registration is the switch-on's step. The route is
// the state: Back and Forward switch scenes and the switcher writes the URL. Read-only: it never
// touches the workspace or the catalog.

/** Module-level: React Flow warns when these are a fresh object every render. */
const GALLERY_NODE_TYPES = { [TREE_NODE_TYPE]: TreeNode };
const GALLERY_EDGE_TYPES = {
  [TREE_LINK_TYPE]: TreeLinkEdgeView,
  [TREE_CROSS_TYPE]: TreeCrossEdgeView,
};
/** Room round the fitted drawing; the top leaves space for the switcher, so it never covers it. */
const GALLERY_PAD = { top: 72, right: 24, bottom: 24, left: 24 } as const;
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 2;

const GALLERY_LABELS = {
  region: "Tree gallery",
  switcher: "Tree scene",
  loading: "Laying out the tree",
} as const;

const OPTIONS: ReadonlyArray<{
  key: TreeGalleryKey;
  label: string;
  name: string;
}> = [
  { key: "tb", label: "Top to bottom", name: "tree" },
  { key: "lr", label: "Left to right", name: "tree/lr" },
  { key: "radial", label: "Radial", name: "tree/radial" },
  { key: "forest", label: "Forest", name: "tree/forest" },
];

/** `#tree/lr` (the hash with `dev/` stripped) → the scene; anything else is the first. */
function sceneOf(hash: string): TreeGalleryKey {
  const part = hash.replace(/^#/, "").split("/")[1];
  return OPTIONS.find((o) => o.key === part)?.key ?? "tb";
}

/** Resolves once the web fonts settle, so a card is measured in the font it is drawn in. */
function useFontsReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void (document.fonts?.ready ?? Promise.resolve()).then(
      () => !cancelled && setReady(true),
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return ready;
}

/**
 * The gallery is read-only, so React Flow's keyboard descriptions must not promise arrow-key moves
 * or Delete. The same keys and wording as the canvas's read-only view (`READ_ONLY_PROPS` in
 * src/panes/canvas-pane.tsx, not exported), less its "Press ? to show its details": the gallery
 * has no details card.
 */
const GALLERY_ARIA_LABELS = {
  "node.a11yDescription.keyboardDisabled":
    "Press Enter or Space to select this node. Press Escape to cancel.",
  "edge.a11yDescription.default":
    "Press Enter or Space to select this edge. Press Escape to cancel.",
} as const;

/**
 * The navigation panel (the app's `CanvasNavigation`: minimap, zoom and fit) with a fit that
 * frames the WHOLE drawing (`TreeLayout.size`: cards, cross-link routes and labels, which may run
 * up to `CROSS_MARGIN` past the cards) inside `GALLERY_PAD`. React Flow's own `fitView` fits the
 * cards only. The initial fit runs once per scene (this component remounts with the scene's
 * provider), as soon as the pane has a size; resizing the window never re-frames it. The Fit
 * button runs the same fit.
 */
function DrawingNavigation({
  size,
}: {
  size: { width: number; height: number };
}) {
  const { setViewport } = useReactFlow();
  const store = useStoreApi();
  const hasPane = useStore((state) => state.width > 0 && state.height > 0);
  const fitted = useRef(false);
  const fit = useCallback(() => {
    const { width: paneWidth, height: paneHeight } = store.getState();
    if (!paneWidth || !paneHeight || !size.width || !size.height) return;
    const roomX = paneWidth - GALLERY_PAD.left - GALLERY_PAD.right;
    const roomY = paneHeight - GALLERY_PAD.top - GALLERY_PAD.bottom;
    const zoom = Math.min(
      MAX_ZOOM,
      Math.max(MIN_ZOOM, Math.min(roomX / size.width, roomY / size.height)),
    );
    void setViewport({
      x: GALLERY_PAD.left + (roomX - size.width * zoom) / 2,
      y: GALLERY_PAD.top + (roomY - size.height * zoom) / 2,
      zoom,
    });
  }, [store, size.width, size.height, setViewport]);
  useEffect(() => {
    if (!hasPane || fitted.current) return;
    fitted.current = true;
    fit();
  }, [hasPane, fit]);
  return <CanvasNavigation onFitView={fit} />;
}

/**
 * Every card of a scene at its natural size, offscreen and inert, measured once with
 * `measureTreeCard` (the border box at zoom 1, rounded up to whole px, so the laid-out card wraps
 * its title exactly as measured).
 */
function MeasureCards({
  scene,
  onMeasured,
}: {
  scene: ReadonlyArray<{ id: string; data: TreeNodeData }>;
  onMeasured: (sizes: SizeMap) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) return;
    let cancelled = false;
    // Laying the cards out requests the faces they use (a face is fetched only when text first
    // needs it); measure once those have arrived, never in a fallback face.
    void host.offsetWidth;
    void (document.fonts?.ready ?? Promise.resolve()).then(() => {
      if (cancelled) return;
      const sizes = new Map<string, { width: number; height: number }>();
      host
        .querySelectorAll<HTMLElement>("[data-measure-id]")
        .forEach((holder) => {
          const card = holder.firstElementChild as HTMLElement | null;
          // A card with no box (not laid out) is left to the family's estimate.
          const size = card ? measureTreeCard(card) : undefined;
          if (size) sizes.set(holder.dataset.measureId!, size);
        });
      onMeasured(sizes);
    });
    return () => {
      cancelled = true;
    };
  }, [scene, onMeasured]);
  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-slot="tree-gallery-measure"
      className="pointer-events-none invisible fixed start-0 top-0 flex flex-col items-start"
    >
      {scene.map((node) => (
        <div key={node.id} data-measure-id={node.id} className="w-max">
          <TreeCard data={node.data} />
        </div>
      ))}
    </div>
  );
}

export function TreeGalleryView() {
  const key = sceneOf(useHash());
  const fontsReady = useFontsReady();
  const [state, setState] = useState<{
    key: TreeGalleryKey;
    fixture: TreeGalleryFixture;
  } | null>(null);
  const sceneNodes = useMemo(
    () =>
      treeGalleryScene(key).nodes.map((n) => ({
        id: n.id,
        data: n.data as TreeNodeData,
      })),
    [key],
  );
  const onMeasured = useCallback(
    (sizes: SizeMap) =>
      setState({
        key,
        fixture: buildTreeGalleryFixture(
          key,
          sizes,
          probeTreeMeasure(measureProbe),
        ),
      }),
    [key],
  );
  const fixture = state?.key === key ? state.fixture : undefined;
  return (
    <main
      className="@container relative h-dvh w-full bg-background"
      aria-label={GALLERY_LABELS.region}
    >
      <Heading level={1} className="sr-only">
        {GALLERY_LABELS.region}
      </Heading>
      <div
        role="group"
        aria-label={GALLERY_LABELS.switcher}
        className="absolute start-3 top-3 z-10 flex flex-wrap gap-1 rounded-lg border border-border bg-card p-1 shadow-sm"
      >
        {OPTIONS.map((option) => (
          <Button
            key={option.key}
            size="sm"
            variant={option.key === key ? "default" : "ghost"}
            aria-pressed={option.key === key}
            data-gallery-scene={option.key}
            onClick={() => navigate({ kind: "dev", name: option.name })}
          >
            {option.label}
          </Button>
        ))}
      </div>
      {fontsReady && !fixture ? (
        <MeasureCards scene={sceneNodes} onMeasured={onMeasured} />
      ) : null}
      {fixture ? (
        <ReactFlowProvider key={key}>
          <CanvasShell
            nodes={fixture.nodes}
            edges={fixture.edges}
            nodeTypes={GALLERY_NODE_TYPES}
            edgeTypes={GALLERY_EDGE_TYPES}
            fitView={false}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            deleteKeyCode={null}
            nodesDraggable={false}
            nodesConnectable={false}
            elevateNodesOnSelect={false}
            proOptions={{ hideAttribution: true }}
            ariaLabelConfig={GALLERY_ARIA_LABELS}
          >
            <DrawingNavigation size={fixture.tree.size} />
          </CanvasShell>
        </ReactFlowProvider>
      ) : (
        <p role="status" className="p-16 text-body text-muted-foreground">
          {GALLERY_LABELS.loading}
        </p>
      )}
    </main>
  );
}
