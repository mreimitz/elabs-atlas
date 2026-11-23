import { currentDocumentCatalog } from "../state/document-catalog";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useSyncExternalStore,
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type SetStateAction,
} from "react";
import {
  CanvasShell,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  type Edge,
  type Node,
} from "../compat/flow";
import { previewFrame } from "./preview-frame";
import { Text, cn } from "@elabs-ai/components-ui";
import { catalogVersion, onCatalogChange } from "../catalog/catalog-bundle";
import { useDiagramLayout } from "../layout/use-diagram-layout";
import { ParticleLayer } from "../particles/particle-layer";
import { currentComponentFiles } from "../state/component-files";
import type { ComponentFile } from "../spec/compose/resolver";
import { archEdgeTypes } from "../edges/edge-types"; // DG-219: no longer on the registry
import {
  archRegistry,
  compileText,
  drawnKind,
  type CompiledDiagram,
} from "../state/compile-text";
import { erdLayoutOptions } from "../state/erd-graph"; // DG-95
import { treeLayoutVariant } from "../state/tree-graph"; // DG-96
import { useDiagram } from "../state/diagram-store";
import {
  processPositionsKey,
  stageGraph,
  structureKey,
} from "../state/pipeline";
import { StoryHighlightContext } from "../story/highlight-context";
import { CompositeActionContext } from "./composite-actions";

/** The zoom bounds a frame's diagram is framed with (as `CanvasShell` below). */
const FRAME_LIMITS = { minZoom: 0.001, maxZoom: 1 };

const PREVIEW_LABELS = {
  loading: "Loading diagram preview…",
  unavailable: "Diagram preview unavailable.",
  empty: "This diagram has no nodes.",
  image: (title: string) => `Diagram preview of ${title}`,
};

export interface ComponentPreviewProps {
  path: string;
  title: string;
  className?: string;
}

/** Mounted only with the details card; renders the actual reference, without workspace I/O. */
export function ComponentPreview({
  path,
  title,
  className,
}: ComponentPreviewProps) {
  // Component refresh publishes the files before replacing compiled, including offline exports.
  useDiagram((state) => state.compiled);
  const version = useSyncExternalStore(
    onCatalogChange,
    catalogVersion,
    catalogVersion,
  );
  const catalog = currentDocumentCatalog();
  const identity = JSON.stringify([
    path,
    [...currentComponentFiles()],
    version,
  ]);
  const compiled = useMemo(() => {
    const [referencePath, entries] = JSON.parse(identity) as [
      string,
      [string, ComponentFile][],
      number,
    ];
    const files = new Map(entries);
    const file = files.get(referencePath);
    if (!file || !("text" in file)) return null;
    return compileText(file.text, { files, catalog });
  }, [identity, catalog]);
  return (
    <CompiledPreview
      compiled={compiled}
      title={title}
      identity={identity}
      className={className}
    />
  );
}

/**
 * Read-only preview shared by component inspection, the on-demand library detail and (DG-85)
 * the Home hero. `className` replaces the default `h-44`; `particles` idles DG-30's flow
 * particles on the preview (they honour the user's pause and reduced-motion preferences and
 * never reach an export). The preview never touches the editor stores.
 */
export function CompiledPreview({
  compiled,
  title,
  identity,
  className,
  particles = false,
}: {
  compiled: CompiledDiagram | null;
  title: string;
  identity: string;
  className?: string;
  particles?: boolean;
}) {
  const available =
    compiled?.ok && compiled.graph && compiled.spec && compiled.view;
  return (
    <div
      data-slot="component-preview"
      className={cn(
        "relative w-full shrink-0 overflow-hidden rounded-md bg-background",
        className ?? "h-44",
      )}
    >
      {available && compiled.graph!.nodes.length ? (
        <CompositeActionContext.Provider value={null}>
          <StoryHighlightContext.Provider value={null}>
            <ReactFlowProvider key={identity}>
              <PreviewCanvas
                compiled={compiled}
                title={title}
                particles={particles}
              />
            </ReactFlowProvider>
          </StoryHighlightContext.Provider>
        </CompositeActionContext.Provider>
      ) : (
        <PreviewMessage
          text={available ? PREVIEW_LABELS.empty : PREVIEW_LABELS.unavailable}
        />
      )}
    </div>
  );
}

function PreviewMessage({ text }: { text: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="absolute inset-0 grid place-items-center p-4"
    >
      <Text variant="meta" tone="muted" className="text-center">
        {text}
      </Text>
    </div>
  );
}

/**
 * DG-116: a preview drawn as a frame inside a host on the canvas. Its nodes take the pointer and
 * focus (for their own card) but are never dragged, selected or connected; it reports the size the
 * diagram has once laid out (with the fit's padding), which the compile caps and zooms.
 */
export interface LivePreview {
  onNatural(size: { width: number; height: number }): void;
  onNodeMouseEnter(event: ReactMouseEvent, node: Node): void;
  onNodeMouseLeave(): void;
}

export function PreviewCanvas({
  compiled,
  title,
  particles,
  live,
}: {
  compiled: CompiledDiagram;
  title: string;
  particles: boolean;
  live?: LivePreview;
}) {
  const id = useId();
  const pane = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const graph = compiled.graph!;
  const spec = compiled.spec!;
  const view = compiled.view!;
  const staticEdges = useMemo(
    () =>
      graph.edges.map((edge) => ({
        ...edge,
        animated: false,
        data: { ...edge.data, animated: false },
      })),
    [graph.edges],
  );
  const staged = useMemo(
    () =>
      stageGraph(
        [],
        { ...graph, edges: staticEdges },
        spec.layout.engine === "none",
      ),
    [graph, staticEdges, spec.layout.engine],
  );
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(staged.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(staged.edges);
  // ELK cannot be cancelled, but closing the card invalidates every pending result.
  const acceptNodes: Dispatch<SetStateAction<Node[]>> = useCallback(
    (next) => {
      if (mounted.current) setNodes(next);
    },
    [setNodes],
  );
  const acceptEdges: Dispatch<SetStateAction<Edge[]>> = useCallback(
    (next) => {
      if (mounted.current) setEdges(next);
    },
    [setEdges],
  );
  const { status, refit } = useDiagramLayout({
    source: structureKey(compiled),
    layoutKey: 0,
    direction: spec.layout.direction,
    kind: drawnKind(compiled), // DG-94 refine: the pipeline that drew it picks the family
    erd: erdLayoutOptions(compiled.erd), // DG-95: the authored detail
    treeVariant: treeLayoutVariant(compiled.tree), // DG-96: the authored variant
    manual: spec.layout.engine === "none",
    replaceKey: processPositionsKey(compiled), // DG-94 P4c: a position-only change re-places
    collapse: view.collapsed,
    noteAnchors: view.noteAnchors,
    nodes,
    layoutEdges: staticEdges,
    setNodes: acceptNodes,
    setEdges: acceptEdges,
    // A preview is a picture, not a workspace: fit it tight so it reads at card size.
    fitFrame: previewFrame,
  });
  // DG-116: once laid out, a frame reports its diagram's size (as the fit frames it).
  const onNatural = live?.onNatural;
  useEffect(() => {
    if (status !== "ready" || !onNatural) return;
    const frame = previewFrame(nodes, FRAME_LIMITS, edges);
    if (!frame) return;
    const grow = 1 + (typeof frame.padding === "number" ? frame.padding : 0);
    onNatural({
      width: frame.bounds.width * grow,
      height: frame.bounds.height * grow,
    });
  }, [status, nodes, edges, onNatural]);
  useEffect(() => {
    const element = pane.current;
    if (!element) return;
    const observer = new ResizeObserver(() => refit());
    observer.observe(element);
    return () => observer.disconnect();
  }, [refit]);
  return (
    <>
      <div
        ref={pane}
        role="img"
        aria-label={PREVIEW_LABELS.image(title)}
        data-slot="component-preview-canvas"
        data-ready={status === "ready"}
        className="h-full w-full"
      >
        <div
          inert={!live}
          aria-hidden={live ? undefined : true}
          className={cn(
            "h-full w-full",
            live ? "nodrag nopan nowheel" : "pointer-events-none",
          )}
          style={{ opacity: status === "ready" ? 1 : 0 }}
        >
          <CanvasShell
            id={`component-preview-${id}`}
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            nodeTypes={archRegistry.nodeTypes}
            edgeTypes={archEdgeTypes}
            minZoom={0.001}
            maxZoom={1}
            fitView={false}
            background={false}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={Boolean(live)}
            onNodeMouseEnter={live?.onNodeMouseEnter}
            onNodeMouseLeave={live?.onNodeMouseLeave}
            edgesReconnectable={false}
            edgesFocusable={false}
            elementsSelectable={false}
            deleteKeyCode={null}
            panOnDrag={false}
            panOnScroll={false}
            zoomOnScroll={false}
            zoomOnPinch={false}
            zoomOnDoubleClick={false}
            autoPanOnNodeFocus={false}
            preventScrolling={false}
          >
            {particles ? <ParticleLayer enabled={status === "ready"} /> : null}
          </CanvasShell>
        </div>
      </div>
      {status !== "ready" ? (
        <PreviewMessage
          text={
            status === "error"
              ? PREVIEW_LABELS.unavailable
              : PREVIEW_LABELS.loading
          }
        />
      ) : null}
    </>
  );
}
