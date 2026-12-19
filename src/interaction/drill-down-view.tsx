import { TreeBranchControls } from "./tree-branch-controls";
import { useRegisterTreeToolbar } from "./tree-toolbar-store";
import { FlowAnimationControl } from "../particles/animation-control";
import { diagramKind } from "../spec/dialect/types"; // DG-91 D3
import { ParticleLayer } from "../particles/particle-layer";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CanvasShell,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Node,
  type Edge,
} from "../compat/flow";
import { Button, Text, cn } from "@elabs-ai/components-ui";
import { useDiagram } from "../state/diagram-store";
import type { ComponentFiles } from "../spec/compose/resolver";
import { currentComponentFiles } from "../state/component-files";
import { currentDocumentCatalog } from "../state/document-catalog";
import { ICON_NAMES } from "../icons/icon-names";
import { archEdgeTypes } from "../edges/edge-types"; // DG-219: no longer on the registry
import {
  compileText,
  archRegistry,
  drawnKind,
  type CompiledDiagram,
} from "../state/compile-text";
import { erdLayoutOptions } from "../state/erd-graph"; // DG-95
import { treeLayoutVariant } from "../state/tree-graph"; // DG-96
import {
  stageGraph,
  patchGraph,
  processPositionsKey,
  structureKey,
} from "../state/pipeline";
import { FIT_MIN_ZOOM, useDiagramLayout } from "../layout/use-diagram-layout";
import { chromeFit, type FitZoomLimits } from "../chrome/fit-padding";
import { TitleBlock } from "../chrome/title-block";
import { CanvasNavigation } from "../chrome/canvas-navigation";
import { DiagramLegend } from "../chrome/diagram-legend";
import {
  CompositeActionContext,
  COMPOSITE_UI,
  isComposite,
  isExpandable,
} from "./composite-actions";
import { resolveDrillTarget } from "./drill-target";
import { backFromDrill, drillView, useDrillCamera } from "./drill-down";
import { ReadonlyNodeDetails } from "./readonly-node-details";
import { TreeBranchContext, useTreeBranchState } from "./tree-branches";
import { DrillBreadcrumb } from "./drill-breadcrumb";
import { useRoute } from "../routes/use-hash";
import { workspaceCovered } from "../shell/focus"; // DG-153
import { MOTION_CLASS } from "../motion";
// DG-93 D4b
import { DiagramCanvasProvider, useResolvedStyle } from "../style/react-style";
import { profileVariables } from "../style/profile-paint";
import { canvasVariables } from "../style/canvas-paint";
import {
  marketecturePaint,
  marketectureProfile,
} from "../nodes/marketecture/marketecture-data";
import { overlayOpen } from "../shell/layer-stack"; // DG-186

/** Escape backs out of the drilled-into view (a window capture listener while it is shown). */
export function onDrillEscape(event: KeyboardEvent): void {
  if (
    event.key !== "Escape" ||
    event.defaultPrevented ||
    // DG-153: the explorer covers the view; its Escape is the explorer's.
    workspaceCovered() ||
    // A details card handles its own Escape before the drill navigation does.
    document.querySelector('[data-slot="details-card"][data-state="open"]') !==
      null ||
    (event.target instanceof Element &&
      event.target.closest('[role="dialog"],[role="menu"],[role="listbox"]')) ||
    // DG-186: an overlay open anywhere closes first, wherever focus is.
    overlayOpen()
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  backFromDrill();
}

const LABELS = {
  region: "Referenced diagram",
  details: "Node details",
  readOnly: "Inspecting a referenced diagram · read-only",
  back: "Back to parent",
  loading: "Laying out the referenced diagram…",
  empty: "This diagram has no nodes.",
  close: "Close node details",
};
export function DrillDownView({
  chain,
  canvasOnly = false,
}: {
  chain: readonly string[];
  canvasOnly?: boolean;
}) {
  const section = useRef<HTMLElement>(null);
  const route = useRoute();
  const drawn = useDiagram((s) => s.drawn);
  const root = useDiagram((s) => s.path);
  const key = chain.join(".");
  const fileSnapshot = JSON.stringify([...currentComponentFiles()]);
  const files = useMemo(
    () => new Map(JSON.parse(fileSnapshot)) as ComponentFiles,
    [fileSnapshot],
  );
  const catalog = currentDocumentCatalog();
  const resolved = useMemo(
    () =>
      drawn.ast
        ? resolveDrillTarget(drawn.ast, files, catalog, ICON_NAMES, chain)
        : { crumbs: [], error: "The parent diagram is not available." },
    [drawn, chain, files, catalog],
  );
  // Hash navigation refreshes the parent's references even when their contents are identical.
  // Retain the child compilation and focus for that no-op refresh.
  const [target, setTarget] = useState(resolved);
  if (JSON.stringify(target) !== JSON.stringify(resolved)) setTarget(resolved);
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(
    new Map(),
  );
  const previousTarget = useRef(target);
  useEffect(() => {
    if (previousTarget.current === target) return;
    previousTarget.current = target;
    setOverrides(new Map());
  }, [target]);
  useEffect(() => {
    drillView.set({
      root,
      crumbs: target.crumbs,
      error: "error" in target ? target.error : undefined,
    });
    return () => {
      drillView.set({ root: null, crumbs: [] });
    };
  }, [root, target]);
  const compiled = useMemo(
    () =>
      "text" in target
        ? compileText(target.text, {
            catalog,
            files,
            expand: new Set(
              [...overrides].filter(([, value]) => value).map(([id]) => id),
            ),
            collapse: new Set(
              [...overrides].filter(([, value]) => !value).map(([id]) => id),
            ),
          })
        : null,
    [target, overrides, files, catalog],
  );
  useEffect(() => {
    window.addEventListener("keydown", onDrillEscape, true);
    return () => window.removeEventListener("keydown", onDrillEscape, true);
  }, []);
  return (
    <section
      ref={section}
      aria-label={LABELS.region}
      data-slot="drill-down"
      className="absolute inset-0 flex min-h-0 flex-col bg-background"
    >
      {route.kind === "doc" && route.present && !canvasOnly ? (
        <header className="bg-hairline-stripes flex min-w-0 items-center gap-2 border-b border-border px-4 py-2">
          <DrillBreadcrumb route={route} />
          <TreeBranchControls />
          <FlowAnimationControl />
        </header>
      ) : null}
      {!canvasOnly && (
        <Text className="px-4 py-2" variant="meta" tone="muted">
          {LABELS.readOnly}
        </Text>
      )}
      {compiled?.graph && compiled.spec && compiled.view ? (
        <DrillPaint ast={compiled.ast}>
          <ReactFlowProvider key={`${root}:${key}`}>
            <DrillCanvas
              compiled={compiled}
              canvasOnly={canvasOnly}
              chain={chain}
              onToggle={(id, expanded) =>
                setOverrides((old) => new Map(old).set(id, expanded))
              }
            />
          </ReactFlowProvider>
        </DrillPaint>
      ) : (
        <div
          role="alert"
          className="grid flex-1 place-content-center gap-3 p-6"
        >
          <Text>
            {"error" in target ? target.error : compiled?.issues[0]?.message}
          </Text>
          <Button variant="secondary" onClick={() => backFromDrill()}>
            {LABELS.back}
          </Button>
        </div>
      )}
    </section>
  );
}
/**
 * DG-93 D4b: a drill-in may open a document of another kind than its parent. A marketecture is
 * painted as on the main canvas (its style profile and `--mk-*` variables); every other kind
 * inherits the parent's paint as before.
 */
function DrillPaint({
  ast,
  children,
}: {
  ast: CompiledDiagram["ast"];
  children: React.ReactNode;
}) {
  const style = useResolvedStyle(ast);
  const profile =
    diagramKind(ast) === "marketecture"
      ? marketectureProfile(style, ast?.theme)
      : null;
  return (
    <div
      className="relative min-h-0 flex-1"
      data-kind={diagramKind(ast)}
      style={
        diagramKind(ast) === "marketecture"
          ? {
              ...(profile ? profileVariables(profile) : {}),
              ...marketecturePaint(profile, style.canvas),
              ...canvasVariables(style.canvas),
            }
          : style.canvas
            ? canvasVariables(style.canvas)
            : undefined
      }
    >
      <DiagramCanvasProvider canvas={style.canvas}>
        {children}
      </DiagramCanvasProvider>
    </div>
  );
}
function DrillCanvas({
  canvasOnly,
  compiled,
  chain,
  onToggle,
}: {
  compiled: CompiledDiagram;
  canvasOnly?: boolean;
  chain: readonly string[];
  onToggle: (id: string, expanded: boolean) => void;
}) {
  // This component remounts for every root/chain. Its branch choices must never
  // inherit the hidden parent canvas's context or affect that source graph.
  const treeBranches = useTreeBranchState(compiled.graph, 0, false);
  useRegisterTreeToolbar("drill", compiled.tree ? treeBranches.actions : null);
  const graph = treeBranches.graph!,
    spec = compiled.spec!,
    view = compiled.view!;
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [layoutKey, setLayoutKey] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const previous = useRef<{ structure: string; graph: typeof graph } | null>(
    null,
  );
  const { getNodes, getEdges, getNode } = useReactFlow();
  const structure = compiled.tree
    ? `${structureKey(compiled)}:branches:${treeBranches.key}`
    : structureKey(compiled);
  useEffect(() => {
    const last = previous.current;
    if (last?.graph === graph) return;
    previous.current = { structure, graph };
    const manual = spec.layout.engine === "none";
    const patched =
      last?.structure === structure
        ? patchGraph(
            getNodes(),
            getEdges(),
            graph,
            manual ? last.graph : undefined,
          )
        : null;
    if (patched) {
      setNodes(patched.nodes);
      setEdges(patched.edges);
    } else {
      const staged = stageGraph(getNodes(), graph, manual, getEdges());
      setNodes(staged.nodes);
      setEdges(staged.edges);
      const frame = requestAnimationFrame(() => setLayoutKey((key) => key + 1));
      return () => cancelAnimationFrame(frame);
    }
  }, [
    graph,
    structure,
    spec.layout.engine,
    getNodes,
    getEdges,
    setNodes,
    setEdges,
  ]);
  // The fit gets this layout's edges, as the canvas's does (routes and labels from the model).
  const fitFrame = useCallback(
    (laid: Node[], limits: FitZoomLimits, laidEdges?: Edge[]) =>
      pane.current ? chromeFit(pane.current, laid, limits, laidEdges) : null,
    [],
  );
  const { status } = useDiagramLayout({
    source: structure,
    layoutKey,
    direction: spec.layout.direction,
    kind: drawnKind(compiled), // DG-94 refine: the pipeline that drew it picks the family
    erd: erdLayoutOptions(compiled.erd), // DG-95: the authored detail
    treeVariant: treeLayoutVariant(compiled.tree), // DG-96: the authored variant
    manual: spec.layout.engine === "none",
    replaceKey: processPositionsKey(compiled), // DG-94 P4c: a position-only change re-places
    collapse: view.collapsed,
    noteAnchors: view.noteAnchors,
    nodes,
    layoutEdges: graph.edges,
    setNodes,
    setEdges,
    fitFrame,
  });
  const enter = useDrillCamera(chain, status === "ready", pane);
  const actions = useMemo(
    () => ({
      viewerOnly: true,
      disabledReason:
        spec.layout.engine === "none" ? COMPOSITE_UI.manual : undefined,
      drill: (id: string) => void enter(id),
      toggle: (id: string) => {
        const node = getNode(id);
        if (node && isExpandable(node) && spec.layout.engine !== "none")
          onToggle(id, node.type !== "arch/zone");
      },
    }),
    [enter, getNode, onToggle, spec.layout.engine],
  );
  const detail = nodes.find((node) => node.id === selected);
  const empty = graph.nodes.length === 0;
  useEffect(() => {
    if (status === "ready" && !pane.current?.contains(document.activeElement))
      pane.current?.focus({ preventScroll: true });
  }, [status]);
  return (
    <TreeBranchContext.Provider
      value={compiled.tree ? treeBranches.actions : null}
    >
      <CompositeActionContext.Provider value={actions}>
        <div
          ref={pane}
          tabIndex={-1}
          data-slot="drill-canvas"
          data-ready={status === "ready" || empty}
          className={cn(
            "@container h-full w-full transition-opacity",
            MOTION_CLASS.base,
            status !== "ready" && !empty && "opacity-0",
          )}
          inert={status !== "ready" && !empty}
          onKeyDownCapture={(event) => {
            const target = event.target as HTMLElement;
            if (
              event.key === "Enter" &&
              target.classList.contains("react-flow__node")
            ) {
              const node = getNode(target.dataset.id ?? "");
              if (node && isComposite(node)) {
                event.preventDefault();
                event.stopPropagation();
                void enter(node.id);
              }
            }
          }}
        >
          <CanvasShell
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            nodeTypes={archRegistry.nodeTypes}
            edgeTypes={archEdgeTypes}
            minZoom={FIT_MIN_ZOOM}
            nodesDraggable={false}
            nodesConnectable={false}
            edgesReconnectable={false}
            deleteKeyCode={null}
            onBeforeDelete={async () => false}
            autoPanOnNodeFocus={false}
            zoomOnDoubleClick={false}
            onNodeClick={(_event, node) => setSelected(node.id)}
            onNodeDoubleClick={(event, node) => {
              if (
                !(event.target as Element).closest("button") &&
                isComposite(node)
              )
                void enter(node.id);
            }}
          >
            <ParticleLayer enabled={status === "ready"} />
            {!canvasOnly && (
              <>
                <TitleBlock
                  title={spec.title}
                  description={spec.description}
                  documentation={spec.documentation}
                  kind={diagramKind(spec)}
                />
                <DiagramLegend mode={view.legend} kind={diagramKind(spec)} />
                <CanvasNavigation />
              </>
            )}
          </CanvasShell>
        </div>
        {status !== "ready" || empty ? (
          <div
            role="status"
            className="pointer-events-none absolute inset-0 grid place-items-center"
          >
            <Text tone="muted">{empty ? LABELS.empty : LABELS.loading}</Text>
          </div>
        ) : null}
        {detail ? (
          <aside
            aria-label={LABELS.details}
            className="absolute end-2 top-2 z-10 flex max-h-[calc(100%-1rem)] w-72 max-w-[calc(100%-1rem)] flex-col gap-3 overflow-y-auto rounded-md bg-popover p-4 shadow-ring-md"
          >
            <Button
              variant="secondary"
              size="sm"
              className="self-end"
              onClick={() => {
                setSelected(null);
                pane.current
                  ?.querySelector<HTMLElement>(
                    `.react-flow__node[data-id="${CSS.escape(detail.id)}"]`,
                  )
                  ?.focus();
              }}
            >
              {LABELS.close}
            </Button>
            <ReadonlyNodeDetails node={detail} />
          </aside>
        ) : null}
      </CompositeActionContext.Provider>
    </TreeBranchContext.Provider>
  );
}
