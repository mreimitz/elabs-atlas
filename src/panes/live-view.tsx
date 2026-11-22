import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CanvasShell,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
} from "../compat/flow";
import { ThemeProvider, useTheme } from "@elabs-ai/components-tokens";
import { Text, cn } from "@elabs-ai/components-ui";
import { archEdgeTypes } from "../edges/edge-types"; // DG-219: no longer on the registry
import {
  compileText,
  archRegistry,
  drawnKind,
  type CompiledDiagram,
} from "../state/compile-text";
import { erdCounts, erdCountsText, erdLayoutOptions } from "../state/erd-graph"; // DG-95
import { treeCountsText, treeLayoutVariant } from "../state/tree-graph"; // DG-96
import { illustrationCountsText } from "../state/illustration-graph"; // DG-174
import {
  patchGraph,
  processPositionsKey,
  stageGraph,
  structureKey,
} from "../state/pipeline";
import {
  loadComponentFiles,
  type ComponentFiles,
} from "../spec/compose/resolver";
import { checkArchYaml } from "../spec/dialect";
import { diagramKind } from "../spec/dialect/types"; // DG-91 D3
import { PROC_LANE_TYPE, PROC_STEP_TYPE } from "../spec/flow-spec/process";
import { SEQ_PARTICIPANT_TYPE } from "../spec/flow-spec/sequence"; // DG-92
// DG-93 D2b1
import { MK_REGION_TYPE, MK_ROOT_ID } from "../spec/flow-spec/marketecture";
import {
  marketecturePaint,
  marketectureProfile,
  isMkElementTile,
} from "../nodes/marketecture/marketecture-data";
import { archNodeCount } from "../nodes/arch-node-data"; // DG-286
import { DiagramCanvasProvider, useResolvedStyle } from "../style/react-style";
import { profileVariables } from "../style/profile-paint";
import { canvasVariables } from "../style/canvas-paint";
import { ICON_NAMES } from "../icons/icon-names";
import { currentCatalog, onCatalogChange } from "../catalog/catalog-bundle";
import { catalogService } from "../catalog/catalog-service";
import { readFile, WorkspaceApiError } from "../workspace/client";
import { loadComponentFile } from "../workspace/component-loader";
import { onWorkspaceEvent, watchPath } from "../workspace/live-reload";
import { FIT_MIN_ZOOM, useDiagramLayout } from "../layout/use-diagram-layout";
import {
  chromeFit,
  chromeFitViewport,
  type FitZoomLimits,
} from "../chrome/fit-padding";
import { CHROME_ONLY, type CanvasShow } from "../chrome/canvas-show";
import { TitleBlock } from "../chrome/title-block";
import {
  DIM_CLASS,
  storyDimmedNodes,
} from "../interaction/use-canvas-interaction"; // DG-138
import { StoryPicturePins } from "../story/story-callouts"; // DG-138
import type { ResolvedStoryStep } from "../story/types"; // DG-138
import { StoryHighlightProviders } from "../illustration/runtime/story-providers"; // DG-173
import { storyPartsOf } from "../illustration/runtime/story-parts";
import { litStoryNodes } from "../story/visible-targets"; // DG-138
import { DiagramLegend } from "../chrome/diagram-legend";
import { DotGround } from "../ground/dot-ground";
import { schemeOf, themeName } from "../themes/app-theme";
import { StageBandLayer } from "../layout/stage-band-layer"; // DG-233

const LABELS = {
  waiting: (path: string) => `Waiting for ${path} …`,
  notDrawn: (message: string) => `not drawn: ${message}`,
  loading: "Laying out the diagram…",
  layoutFailed: "The diagram could not be laid out.",
  empty: "No nodes yet",
  source: (nodes: number, flows: number) =>
    `Live · ${nodes} ${nodes === 1 ? "node" : "nodes"} · ${flows} ${flows === 1 ? "flow" : "flows"}`,
  // DG-92
  sequenceSource: (participants: number, messages: number) =>
    `Live · ${participants} ${participants === 1 ? "participant" : "participants"} · ${messages} ${messages === 1 ? "message" : "messages"}`,
  // DG-93 D2b1
  marketectureSource: (tiles: number, regions: number) =>
    `Live · ${tiles} ${tiles === 1 ? "tile" : "tiles"} · ${regions} ${regions === 1 ? "region" : "regions"}`,
  // DG-94
  processSource: (steps: number, lanes: number) =>
    `Live · ${steps} ${steps === 1 ? "step" : "steps"} · ${lanes} ${lanes === 1 ? "lane" : "lanes"}`,
  // DG-95
  erdSource: (counts: string) => `Live · ${counts}`,
  // DG-96
  treeSource: (counts: string) => `Live · ${counts}`,
  // DG-174
  illustrationSource: (counts: string) => `Live · ${counts}`,
};

/**
 * The live view's title block source line ("Live · 5 nodes · 4 flows"). DG-286: it counts what
 * the canvas's line counts (`archNodeCount`: no zone frame, no note), so the edit modal's
 * preview and the canvas say the same number for one diagram.
 */
export function liveSourceLine(compiled: CompiledDiagram): string {
  const graph = compiled.graph!;
  if (compiled.illustration)
    return LABELS.illustrationSource(illustrationCountsText(graph)); // DG-174
  if (compiled.marketecture)
    return LABELS.marketectureSource(
      graph.nodes.filter(isMkElementTile).length, // DG-417
      graph.nodes.filter(
        (n) => n.type === MK_REGION_TYPE && n.id !== MK_ROOT_ID,
      ).length,
    );
  if (compiled.tree) return LABELS.treeSource(treeCountsText(graph));
  if (compiled.erd) return LABELS.erdSource(erdCountsText(...erdCounts(graph)));
  if (compiled.process)
    return LABELS.processSource(
      graph.nodes.filter((n) => n.type === PROC_STEP_TYPE).length,
      graph.nodes.filter((n) => n.type === PROC_LANE_TYPE).length,
    );
  if (compiled.sequence)
    return LABELS.sequenceSource(
      graph.nodes.filter((n) => n.type === SEQ_PARTICIPANT_TYPE).length,
      graph.edges.length,
    );
  return LABELS.source(archNodeCount(graph.nodes), graph.edges.length);
}

/** This viewer never installs text into the editor stores or mounts their writing services. */
export function LiveView({
  path,
  theme,
}: {
  path: string;
  theme?: "light" | "dark";
}) {
  const [scope, setScope] = useState<HTMLDivElement | null>(null);
  const inherited = useTheme();
  const wanted = theme ? themeName(theme) : inherited.theme;
  return (
    <div
      ref={setScope}
      data-slot="live-view"
      data-theme={wanted}
      data-color-scheme={schemeOf(wanted)}
      className="h-dvh w-full bg-canvas text-foreground"
    >
      {scope ? (
        <ThemeProvider
          themes={inherited.themeDefinitions}
          defaultTheme={wanted}
          storageKey={null}
          attributeTarget={scope}
        >
          <LiveTheme theme={wanted} />
          <LiveDocument key={path} path={path} />
        </ThemeProvider>
      ) : null}
    </div>
  );
}

function LiveTheme({ theme }: { theme: string }) {
  const { setTheme } = useTheme();
  useEffect(() => setTheme(theme), [theme, setTheme]);
  return null;
}

function LiveDocument({ path }: { path: string }) {
  const [good, setGood] = useState<CompiledDiagram | null>(null);
  const [message, setMessage] = useState<string | null>(LABELS.waiting(path));
  useEffect(() => {
    let disposed = false;
    let generation = 0;
    let running = false;
    let files: ComponentFiles = new Map();
    const refresh = async () => {
      const request = ++generation;
      running = true;
      const current = () => !disposed && request === generation;
      try {
        const { text, mtime } = await readFile(path);
        if (!current()) return;
        if (!(mtime > 0))
          throw new Error("The workspace service did not return a file.");
        const catalog = currentCatalog();
        const initial = checkArchYaml(text, ICON_NAMES, { catalog });
        const nextFiles = initial.ast
          ? await loadComponentFiles(initial.ast, loadComponentFile)
          : new Map();
        if (!current()) return;
        files = nextFiles;
        const compiled = compileText(text, {
          files,
          catalog: currentCatalog(),
        });
        const error = compiled.issues.find(
          (issue) => issue.severity === "error",
        );
        if (compiled.ok && compiled.graph && compiled.spec && compiled.view) {
          setGood(compiled);
          setMessage(null);
          document.title = `Atlas · ${compiled.spec.title ?? path}`;
        } else setMessage(LABELS.notDrawn(error?.message ?? "Not a diagram."));
      } catch (error) {
        if (!current()) return;
        setMessage(
          error instanceof WorkspaceApiError && error.status === 404
            ? LABELS.waiting(path)
            : LABELS.notDrawn(
                error instanceof Error ? error.message : String(error),
              ),
        );
      } finally {
        if (current()) running = false;
      }
    };
    const run = () => void refresh();
    const offPath = watchPath(path, run);
    const offDependencies = onWorkspaceEvent((event) => {
      if (event.path !== path && (running || files.has(event.path))) run();
    });
    const offService = catalogService.subscribe(() => undefined);
    const offCatalog = onCatalogChange(run);
    run();
    return () => {
      disposed = true;
      generation += 1;
      offPath();
      offDependencies();
      offService();
      offCatalog();
    };
  }, [path]);
  return (
    <main
      data-slot="live-picture"
      className="relative h-full w-full"
      aria-label={good?.spec?.title ?? path}
      onContextMenu={(event) => event.preventDefault()}
    >
      {good ? (
        <ReactFlowProvider>
          <LiveCanvas compiled={good} />
        </ReactFlowProvider>
      ) : null}
      {message ? (
        <div
          role="status"
          data-slot="live-status"
          className={cn(
            "pointer-events-none absolute inset-x-0 z-10 flex justify-center px-4 text-center",
            good ? "bottom-4" : "inset-y-0 items-center",
          )}
        >
          <Text
            variant="meta"
            tone="muted"
            className="max-w-prose rounded-md bg-canvas/90 px-3 py-2 break-words"
          >
            {message}
          </Text>
        </div>
      ) : null}
    </main>
  );
}

/**
 * The read-only picture of one compiled diagram. DG-56 reuses it for managed documents, whose
 * page already has its own `h1` (`headingLevel`). Non-interactive unless `interactive`.
 */
export function LiveCanvas({
  compiled,
  headingLevel = 1,
  storyStep,
  picture = false,
  show = "all",
  interactive = false,
}: {
  compiled: CompiledDiagram;
  headingLevel?: 1 | 2;
  /**
   * DG-224: the reader may pan (drag) and zoom (wheel, pinch, double click) the drawing, as a
   * live diagram embed on a slide does. Still read-only: nothing is selectable, draggable,
   * focusable or bound to a key. Absent: inert, as before.
   */
  interactive?: boolean;
  /** DG-286: the parts drawn (`chrome/canvas-show`), for the element edit modal's preview. */
  show?: CanvasShow;
  /**
   * DG-138: a document figure's canvas. Its title block draws from the diagram alone (no
   * Sheet cell from the story store, no folder or date from the workspace): `TitleBlock`'s
   * `picture`. Absent: the page's title block.
   */
  picture?: boolean;
  /**
   * DG-138: draw this story step as the page's story mode does (its targets lit, every other
   * node and flow dimmed, its callouts as lettered pins that a picture keeps), for a document's
   * step figure. From the caller's own compiled diagram: the story store is never read. Absent:
   * the canvas as before.
   */
  storyStep?: Pick<
    ResolvedStoryStep,
    "nodeIds" | "edgeIds" | "callouts" | "parts"
  >;
}) {
  const graph = compiled.graph!;
  const spec = compiled.spec!;
  const view = compiled.view!;
  const structure = structureKey(compiled);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [layoutKey, setLayoutKey] = useState(0);
  const pane = useRef<HTMLDivElement>(null);
  const previous = useRef<{ structure: string; graph: typeof graph } | null>(
    null,
  );
  const { getNodes, getEdges, setViewport } = useReactFlow();
  // DG-94 refine 2: the fit gets this layout's edges, as the canvas's does, so routes and their
  // labels (a process branch label is HTML, not an SVG path) are reserved from the layout model,
  // never from the previous layout's painted paths.
  const fitFrame = useCallback(
    (laid: Node[], limits: FitZoomLimits, laidEdges?: Edge[]) =>
      pane.current ? chromeFit(pane.current, laid, limits, laidEdges) : null,
    [],
  );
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
  const { status } = useDiagramLayout({
    source: structure,
    layoutKey,
    direction: spec.layout.direction,
    kind: drawnKind(compiled), // DG-94 refine: the pipeline that drew it picks the family
    erd: erdLayoutOptions(compiled.erd), // DG-95: the authored detail
    treeVariant: treeLayoutVariant(compiled.tree), // DG-96: the authored variant
    manual: spec.layout.engine === "none",
    replaceKey: processPositionsKey(compiled), // DG-94 P4c: a typed position re-places
    collapse: view.collapsed,
    noteAnchors: view.noteAnchors,
    nodes,
    layoutEdges: graph.edges,
    setNodes,
    setEdges,
    fitFrame,
  });
  // DG-138: a story step dims as the page's walk-through does (`storyDimmedNodes`), its flows
  // light through the canvas-local highlight context the edges read.
  const litNodes = useMemo(
    () => (storyStep ? litStoryNodes(storyStep.nodeIds, nodes) : null),
    [storyStep, nodes],
  );
  const litEdges = useMemo(
    () => (storyStep ? new Set(storyStep.edgeIds) : null),
    [storyStep],
  );
  const storyParts = useMemo(() => storyPartsOf(storyStep), [storyStep]);
  useEffect(() => {
    if (litNodes) setNodes((live) => storyDimmedNodes(live, litNodes));
  }, [litNodes, setNodes]);
  const firstDraw = useRef(false);
  if (status === "ready") firstDraw.current = true;
  const fit = useCallback(() => {
    const current = getNodes();
    if (!pane.current || !current.length) return;
    // DG-94 refine: the viewport of the chrome fit on its own box (`chromeFitViewport`), with the
    // edges on the canvas now (a resize refit), not the painted paths.
    const viewport = chromeFitViewport(
      pane.current,
      current,
      { minZoom: FIT_MIN_ZOOM, maxZoom: 2 },
      getEdges(),
    );
    if (viewport) void setViewport(viewport, { duration: 0 });
  }, [getNodes, getEdges, setViewport]);
  useEffect(() => {
    if (status !== "ready") return;
    const frame = requestAnimationFrame(fit);
    return () => cancelAnimationFrame(frame);
  }, [compiled, nodes, status, fit]);
  useEffect(() => {
    if (!pane.current) return;
    const observer = new ResizeObserver(fit);
    observer.observe(pane.current);
    return () => observer.disconnect();
  }, [fit]);
  const empty = graph.nodes.length === 0;
  // DG-93 D2b1: a marketecture draws its Slide lens (the compile's default) with the same paint
  // as the canvas: the pack's style profile when the file asks for it, else the theme's tokens.
  const style = useResolvedStyle(compiled.ast);
  const mkProfile = compiled.marketecture
    ? marketectureProfile(style, compiled.ast?.theme)
    : null;
  return (
    <>
      <div
        ref={pane}
        data-slot="live-canvas"
        data-ready={status === "ready" || empty}
        data-status={status}
        style={
          compiled.marketecture
            ? {
                ...(mkProfile ? profileVariables(mkProfile) : {}),
                ...marketecturePaint(mkProfile, style.canvas),
                ...canvasVariables(style.canvas),
              }
            : style.canvas
              ? canvasVariables(style.canvas)
              : undefined
        }
        inert={!interactive}
        className={cn(
          "h-full w-full transition-none [&_button]:hidden",
          !firstDraw.current && !empty && "opacity-0",
          show === "chrome" && CHROME_ONLY,
        )}
      >
        <DiagramCanvasProvider canvas={style.canvas}>
          <StoryHighlightProviders litEdges={litEdges} parts={storyParts}>
            <CanvasShell
              className={storyStep ? DIM_CLASS : undefined}
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              nodeTypes={archRegistry.nodeTypes}
              edgeTypes={archEdgeTypes}
              minZoom={FIT_MIN_ZOOM}
              fitView={false}
              nodesDraggable={false}
              nodesConnectable={false}
              edgesReconnectable={false}
              elementsSelectable={false}
              nodesFocusable={false}
              edgesFocusable={false}
              deleteKeyCode={null}
              selectionKeyCode={null}
              multiSelectionKeyCode={null}
              panOnDrag={interactive}
              panOnScroll={false}
              zoomOnScroll={interactive}
              zoomOnPinch={interactive}
              zoomOnDoubleClick={interactive}
              zoomActivationKeyCode={null}
              autoPanOnNodeDrag={false}
              autoPanOnConnect={false}
              preventScrolling={interactive}
              disableKeyboardA11y
              background={false}
            >
              {show === "all" ? (
                <>
                  <DotGround />
                  {/* DG-233: the root stages band, as on the canvas. */}
                  <StageBandLayer />
                </>
              ) : null}
              {show !== "elements" ? (
                <>
                  <TitleBlock
                    title={spec.title}
                    description={spec.description}
                    headingLevel={headingLevel}
                    picture={picture}
                    kind={diagramKind(spec)}
                    meta={liveSourceLine(compiled)}
                  />
                  <DiagramLegend
                    mode={view.legend}
                    interactive={false}
                    kind={diagramKind(spec)}
                  />
                </>
              ) : null}
              {storyStep ? <StoryPicturePins step={storyStep} /> : null}
            </CanvasShell>
          </StoryHighlightProviders>
        </DiagramCanvasProvider>
      </div>
      {!firstDraw.current || empty ? (
        <div
          role="status"
          className="pointer-events-none absolute inset-0 grid place-items-center"
        >
          <Text variant="meta" tone="muted">
            {empty
              ? LABELS.empty
              : status === "error"
                ? LABELS.layoutFailed
                : LABELS.loading}
          </Text>
        </div>
      ) : null}
    </>
  );
}
