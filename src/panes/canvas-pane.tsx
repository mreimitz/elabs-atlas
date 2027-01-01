import { CanvasPreviewContext } from "../interaction/canvas-preview-context";
import { framesOutdated, useFrameSizesVersion } from "../state/frame-sizes";
import { useRegisterTreeToolbar } from "../interaction/tree-toolbar-store";
import {
  DiagramCanvasProvider,
  DiagramStyleProvider,
  useResolvedStyle,
} from "../style/react-style";
import { profileVariables } from "../style/profile-paint";
import { canvasVariables } from "../style/canvas-paint";
import { ParticleLayer } from "../particles/particle-layer";
import { DotGround } from "../ground/dot-ground";
import { StageBandLayer } from "../layout/stage-band-layer"; // DG-233
import {
  CompositeActionContext,
  COMPOSITE_UI,
  isComposite,
  isExpandable,
  isFramable,
} from "../interaction/composite-actions";
import {
  compositeOverrides,
  compositePreview,
  useCompositeOverrides,
} from "../interaction/composite-state";
import { useDrillCamera } from "../interaction/drill-down";
import { currentComponentFiles } from "../state/component-files";
import { currentDocumentCatalog } from "../state/document-catalog";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CanvasShell,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
  type OnSelectionChangeParams,
} from "../compat/flow";
import { useStoreApi } from "@xyflow/react";
import { frameOfViewport, viewportForFrame } from "../story-player/live-frame";
import type { SceneFrame } from "../story-player/adapter";
import {
  Badge,
  Button,
  Skeleton,
  StatePanel,
  cn,
} from "@elabs-ai/components-ui"; // DG-22 review
import { Workflow } from "lucide-react";
import { DiagramLegend } from "../chrome/diagram-legend";
import { CanvasNavigation } from "../chrome/canvas-navigation";
import { chromeFit, chromeFitPadding } from "../chrome/fit-padding";
import { TitleBlock } from "../chrome/title-block";
import {
  FIT_MIN_ZOOM,
  useDiagramLayout,
  type ComponentLayoutChange,
} from "../layout/use-diagram-layout";
import { ENTER_TOTAL_MS, motionMs, prefersReducedMotion } from "../motion";
import { entryAxis, stageEntry } from "./canvas-entry";
import { isZoneNode } from "../nodes/zone-data";
import { setZoneEditing, withZoneMode } from "../nodes/zone-mode"; // owner decision 2026-10-10
import { useZoneAutofit } from "../nodes/use-zone-autofit";
import { layoutReadyActions } from "./layout-ready-store";
import type { ArchDiagram, NodeStyle } from "../spec/dialect";
import type { ArchCompileView } from "../spec/compile/compile-arch";
import { diagramKind, type DiagramKind } from "../spec/dialect/types"; // DG-91 D3
import { SEQ_PARTICIPANT_TYPE } from "../spec/flow-spec/sequence"; // DG-92
import { PROC_LANE_TYPE, PROC_STEP_TYPE } from "../spec/flow-spec/process"; // DG-94
// DG-95
import { erdCounts, erdCountsText, erdLayoutOptions } from "../state/erd-graph";
import { useErdDetail } from "../shell/erd-detail-store";
import { treeCountsText, treeLayoutVariant } from "../state/tree-graph"; // DG-96
import { illustrationCountsText } from "../state/illustration-graph"; // DG-174
import type { DiagramLayoutOptions } from "../layout/layout-from-spec";
// DG-93 D2b1
import { MK_REGION_TYPE, MK_ROOT_ID } from "../spec/flow-spec/marketecture";
import { withMarketectureLayout } from "../state/marketecture-graph";
import { useMarketectureLens } from "../shell/marketecture-lens-store";
import {
  marketecturePaint,
  marketectureProfile,
  isMkElementTile,
} from "../nodes/marketecture/marketecture-data";
import type {
  FlowSpec,
  FlowSpecDirection,
  ReactFlowGraph,
} from "../spec/flow-spec";
import { archRegistry, compileText, drawnKind } from "../state/compile-text";
import { archEdgeTypes } from "../edges/edge-types"; // DG-219: no longer on the registry
import {
  diagramActions,
  diagramStore,
  editActions,
  useDiagram,
} from "../state/diagram-store";
import {
  keepSelection,
  patchGraph,
  processPositionsKey,
  stageGraph,
  structureKey,
} from "../state/pipeline";
// Wave 3: one import line per item under its marker; blank lines keep parallel merges clean.
import { mergeCanvasProps, type CanvasProps } from "./canvas-props"; // DG-14
import { useCanvasDelete } from "./use-canvas-delete"; // DG-14
import { focusCanvasElement } from "../interaction/focus-canvas"; // maintainer 2026-09-27 (lens switch)

import { useManualLayout } from "../layout/use-manual-layout"; // DG-15
import { ProcessDragStatus } from "../layout/process-drag-status"; // DG-94 P4c
import {
  TreeReorderGuide,
  TreeReorderStatus,
} from "../layout/tree-reorder-overlay"; // DG-96 T4
import { treeCardDescription } from "../layout/use-tree-reorder"; // DG-96 T4
import { canvasAltArrow, listenForAltArrows } from "../interaction/card-keys"; // DG-96 T4c, T4e
import {
  nearestInDirection,
  nodeTakesArrow,
  type ArrowDirection,
} from "../interaction/node-nav";
import {
  TreeBranchContext,
  useTreeBranchState,
} from "../interaction/tree-branches";
import { useLayoutPrompt } from "../layout/layout-bridge"; // DG-96 T4c

import { InteractionOverlays } from "../interaction/canvas-overlays"; // DG-18
import { useCanvasInteraction } from "../interaction/use-canvas-interaction"; // DG-18
import { useStorySession } from "../story/use-story-session";
import { useStoryCamera } from "../story/use-story-camera";
import { usePresentationCamera } from "../interaction/presentation-camera";
import { StoryHighlightProviders } from "../illustration/runtime/story-providers"; // DG-173
import { StoryCallouts } from "../story/story-callouts";
import { StoryNodeMarkers } from "../story/story-node-markers";
import { storyStore, useStory } from "../story/story-store";
import {
  pathFrom,
  pathLabelCss,
  withPathClasses,
} from "../interaction/path-highlight";

import { withCompositeMock } from "../fixtures/composite-mock"; // DG-20
import { archNodeCount, type ArchNodeData } from "../nodes/arch-node-data"; // DG-20, DG-286

import { focusEditor } from "../shell/focus"; // DG-22 review
import { modeActions, useDocMode } from "../shell/mode-store"; // DG-22 review
import { overrideDocKey } from "../state/override-key";
import { useRoute } from "../routes/use-hash"; // view overrides (maintainer 2026-09-27): the share id

import {
  activeOverrideValue,
  effectiveViewValue,
  useViewOverrides,
} from "../shell/view-overrides-store"; // view mode overrides (maintainer 2026-09-27)

import { lensActions, useLens } from "../shell/lens-store";
import { useDetailLevel } from "../shell/detail-level-store"; // DG-234
import { useEffectiveSequenceLens } from "../shell/sequence-lens-store"; // DG-92 S4a2
import { LensTransitionPreparation, lensOpacity } from "./lens-morph-overlay";
import { LensChrome, LensChromeTarget } from "./lens-chrome";
import { VisualCanvasPane } from "./visual-canvas-pane"; // maintainer 2026-09-27 (lens switch)
import { stillLiveFigures } from "../illustration/runtime/motion"; // DG-474

/** The pane's strings, in one place (`conventions/i18n-strings`). */
const CANVAS_LABELS = {
  emptyTitle: "Nothing to draw yet",
  emptyHint: "Write YAML in the editor.", // DG-22 review: no catalog to drop from yet
  // DG-164 S2 (owner decision 2026-12-19): no add button; editing an empty architecture
  // diagram, the empty canvas says where Add node is (`element-edit-modal.tsx`, "add-node").
  emptyEditHint:
    "Right-click the canvas to add a node, or write YAML in the editor.",
  edit: "Edit", // DG-22 review
  notADiagram: "The text is not a diagram",
  notADiagramHint: "Fix the first error in the editor.",
  // DG-22 review 2 (SF2): a dialect Atlas does not read yet is not an error in the file —
  // showing "Fix the first error" invited editing a curated template that autosaves.
  newerFormatTitle: "This diagram uses a newer format",
  newerFormatHint: (version: string) =>
    `Atlas cannot draw format ${version} yet. It opens in a later version; the file is unchanged.`,
  fixInEditor: "Fix it in the editor.",
  source: (nodes: number, flows: number) =>
    `Atlas · ${nodes} ${nodes === 1 ? "node" : "nodes"} · ${flows} ${flows === 1 ? "flow" : "flows"}`,
  // DG-92: a sequence counts what its reader counts.
  sequenceSource: (participants: number, messages: number) =>
    `Atlas · ${participants} ${participants === 1 ? "participant" : "participants"} · ${messages} ${messages === 1 ? "message" : "messages"}`,
  // DG-93 D2b1: a marketecture counts its tiles and regions.
  marketectureSource: (tiles: number, regions: number) =>
    `Atlas · ${tiles} ${tiles === 1 ? "tile" : "tiles"} · ${regions} ${regions === 1 ? "region" : "regions"}`,
  // DG-94: a process counts its steps and lanes.
  processSource: (steps: number, lanes: number) =>
    `Atlas · ${steps} ${steps === 1 ? "step" : "steps"} · ${lanes} ${lanes === 1 ? "lane" : "lanes"}`,
  // DG-95: a data model counts its tables, views and relations (zero parts left out).
  erdSource: (counts: string) => `Atlas · ${counts}`,
  // DG-96: a tree counts its nodes and cross links.
  treeSource: (counts: string) => `Atlas · ${counts}`,
  // DG-174: an illustration counts its elements and arrows.
  illustrationSource: (counts: string) => `Atlas · ${counts}`,
  layingOut: "Laying out the diagram…",
  layoutFailed: "The diagram could not be laid out",
  layoutFailedHint: "The layout engine failed. Reload the page to try again.",
  stale: "Showing the last valid diagram",
  // View mode/presenting keep `use-canvas-interaction.ts`'s edit-mode node sentence from
  // claiming a keyboard user can move or delete what is now read-only.
  readOnlyNodeDescription:
    "Press Enter or Space to select this node. Press ? to show its details. Press Escape to cancel.",
  readOnlyEdgeDescription:
    "Press Enter or Space to select this edge. Press Escape to cancel.",
} as const;

/** The orientation drill-down's own zoom ceiling (concept §5) — a one-node zone should
 * still read as part of the diagram, not a close-up crop. */
const DRILLDOWN_MAX_ZOOM = 1.25;

/**
 * View mode is read-only (maintainer ruling 2026-09-27, superseding the narrower DG-18
 * presentation-only rule below it): "in view mode nothing should be able to change, also
 * moving the nodes is not allowed" — no drag (so no "Switch to manual layout?" prompt can
 * fire either: `useManualLayout`'s handlers are simply left out of `waveProps` below, never
 * wired to the canvas), no connect or reconnect (so an unconnected port shows no dot on hover,
 * `nodes/port-visibility.ts` `IDLE_PORT_CLASS` keys on React Flow's own `connectionindicator`
 * class), no delete (key or React Flow's own menu handling). Selection, zone folds (both
 * canvas-local, never written — `use-canvas-interaction.ts`), the details card, the step
 * player, pan and zoom all stay — nothing here touches those.
 *
 * Presenting (DG-18, review-wave3 M3) is the same lockdown, so both share this one constant
 * rather than keeping two copies that could drift apart.
 *
 * Every field is set explicitly, never omitted: React Flow's own `StoreUpdater` skips a field
 * whose incoming value is `undefined` and keeps whatever the store already had, so leaving one
 * out here would strand the canvas at `EDITABLE_PROPS`' value after an edit-to-view switch
 * instead of locking it down (this bit `nodesConnectable` once already — see `EDITABLE_PROPS`).
 *
 * The same gotcha applies to `deleteProps`/`layoutProps`' own handlers (`onBeforeDelete`, the
 * node and selection drag start / drag / stop handlers) — those slices are left OUT of
 * `waveProps` below in view mode/presenting, never merely overridden, so their edit-mode
 * function values would otherwise strand themselves in React Flow's store across an
 * edit-to-view switch. `deleteKeyCode: null` and `nodesDraggable: false` already block the
 * ordinary paths to them; these are the same explicit lockdown, in case anything else ever
 * calls them.
 */
const READ_ONLY_PROPS = {
  nodesDraggable: false,
  nodesConnectable: false,
  edgesReconnectable: false,
  deleteKeyCode: null,
  onBeforeDelete: async () => false,
  onNodeDragStart: () => {},
  onNodeDrag: () => {},
  onNodeDragStop: () => {},
  onSelectionDragStart: () => {},
  onSelectionDrag: () => {},
  onSelectionDragStop: () => {},
  // `mergeCanvasProps` replaces a plain-object slice wholesale (it only composes same-named
  // FUNCTIONS), so this whole object wins over `interactionProps`' own
  // `ariaLabelConfig` in view mode/presenting — `CanvasShell` then spreads it over its own
  // branded defaults, so every other key (zoom, minimap, …) still reads normally.
  ariaLabelConfig: {
    "node.a11yDescription.keyboardDisabled":
      CANVAS_LABELS.readOnlyNodeDescription,
    "edge.a11yDescription.default": CANVAS_LABELS.readOnlyEdgeDescription,
  },
} as const satisfies CanvasProps;

/** Edit mode: today's drag-to-move, connect-by-drag look, set explicitly — see above. */
const EDITABLE_PROPS = {
  nodesDraggable: true,
  nodesConnectable: true,
  edgesReconnectable: true,
} as const satisfies CanvasProps;

/** DG-290: the shown camera, read and set by a story scene (capture on leave, restore on Return). */
export interface SceneCamera {
  get(): { x: number; y: number; zoom: number };
  set(viewport: { x: number; y: number; zoom: number }): void;
  /** The area shown, in drawing units; null before the pane has a size. */
  frame(): SceneFrame | null;
  /** Shows `frame` whole, centred in the pane (the audience follows the presenter's frame). */
  show(frame: SceneFrame): void;
  /** Calls `listener` when the viewport or the pane's size changes. */
  subscribe(listener: () => void): () => void;
}

/**
 * DG-290 (RS-26 study 5): the canvas is hosted as a story scene, whose controller owns Next,
 * Previous, Return and the URL. The pane then shows the drawing with the walkthrough's beat
 * content (lit set, dimming, camera, node markers, callouts) and none of its own chrome (story
 * bar and step player, title block, legend, navigation, comment marks, sheet marks); its step
 * keys, `&step` reads and writes and its hash listener are off; the lens is held on technical;
 * nothing is editable. Pass one object for the scene's lifetime (it is compared by identity).
 */
export interface StorySceneContext {
  /** The camera once the layout is ready and shown, `null` before and after. */
  onCamera?(camera: SceneCamera | null): void;
}

export interface CanvasPaneProps {
  /** DG-18 presentation: the canvas takes no edit. */
  presenting?: boolean;
  canvasOnly?: boolean;
  /** DG-290: hosted as a story scene (see `StorySceneContext`). Off: the pane is unchanged. */
  storyScene?: StorySceneContext;
}

/** `CanvasPaneProps` plus the lens lock only `CanvasPane` (this file) computes and passes down. */
interface TechnicalPaneProps extends CanvasPaneProps {
  /** The visual lens is showing or a lens switch is mid-transition — the technical canvas
   * takes no edit, exactly like `presenting`, for as long as it is true. */
  lensLocked?: boolean;
}

/** `Dialect "1" is not supported…` → `"1"` (the version `normalize.ts` quoted in its message). */
function issueVersion(message: string): string {
  return /Dialect "([^"]*)"/.exec(message)?.[1] ?? "?";
}

/** Node ids whose YAML sets its own `variant:` — the view-mode node-style override (below)
 * must leave those alone; it only replaces the diagram's own default for a node that inherits
 * it (`compile-arch.ts`: `node.variant ?? ast.nodeStyle`). */
function explicitVariantIds(ast: ArchDiagram): ReadonlySet<string> {
  return new Set(
    ast.nodes
      .filter((node) => node.variant !== undefined)
      .map((node) => node.id),
  );
}

/**
 * view mode overrides (maintainer 2026-09-27): the graph with every node that inherits the
 * diagram's own `nodeStyle` redrawn in this viewer's own choice instead — never the file, and
 * never a node whose YAML pins its own `variant` (`explicitVariantIds`). Card and icon differ
 * in size, so a node this touches needs the same re-layout a direction change gets (`DiagramCanvas`
 * below, `laidOutView`).
 */
function applyViewNodeStyle(
  graph: ReactFlowGraph,
  nodeStyle: NodeStyle,
  keepExplicit: ReadonlySet<string>,
): ReactFlowGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const data = node.data as ArchNodeData;
      if (data.variant === undefined || keepExplicit.has(node.id) || data.inner)
        return node;
      return { ...node, data: { ...data, variant: nodeStyle } };
    }),
  };
}

/** Keep complete layouts and their independent cameras mounted. Many-to-one projection
 * changes topology: crossfade the real drawings instead of inventing intermediate edges. */
export function CanvasPane(props: CanvasPaneProps) {
  const ast = useDiagram((s) => s.drawn.ast);
  const style = useResolvedStyle(ast);
  // DG-93 D2b1: a marketecture is painted with the pack's style profile when the file names
  // it as its theme, else with the theme's own tokens; `marketecturePaint` gives its renderers
  // one set of variables either way.
  const marketecture = diagramKind(ast) === "marketecture";
  const mkProfile = marketecture
    ? marketectureProfile(style, ast?.theme)
    : null;
  const route = useRoute();
  const shownPath = useDiagram((s) => s.path);
  // React Flow owns document-level delete handlers. Lock those during a pending open,
  // while retaining the shown document's edit mode and Monaco undo session if it is canceled.
  const documentPending =
    route.kind === "doc" &&
    ((route.path !== null && route.path !== shownPath) ||
      Boolean(!route.canvasOnly && route.into?.length));
  const loadCount = useDiagram((s) => s.loadCount);
  const position = useLens((s) => s.position);
  const target = useLens((s) => s.target);
  const animating = useLens((s) => s.animating);
  const viewing = useDocMode() === "view";
  const [chromeTarget, setChromeTarget] = useState<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const technicalRef = useRef<HTMLDivElement>(null);
  const visualRef = useRef<HTMLDivElement>(null);
  const technicalFocus = useRef<HTMLElement | null>(null);
  const visualFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    // A document or paint change settles at the requested lens before showing new content.
    technicalFocus.current = null;
    visualFocus.current = null;
    lensActions.settleForDocument();
  }, [loadCount, style]);
  const atTechnical = position === 0;
  const atVisual = position === 1;
  // DG-290: a story scene holds the technical lens while it is mounted (no URL write; a
  // `lens=visual` hash or a lens key cannot move it), so a lens change cannot end its beats.
  const storyScene = Boolean(props.storyScene);
  useLayoutEffect(() => {
    if (!storyScene) return;
    const before = lensActions.isSwitchable();
    lensActions.setSwitchable(false);
    return () => lensActions.setSwitchable(before);
  }, [storyScene]);
  // The pane that just went `inert` forces the browser to blur whatever it held focus — with
  // no next stop of its own, focus drops to `<body>` and a keyboard user has to tab in from
  // the top of the page again. Once a switch settles, reclaim it: land on the pane that is
  // now shown (its own root, `tabIndex={-1}` below — the drill-down's own `focusCanvasElement`
  // already lands on a specific node when there is one to frame, so this only fires when
  // nothing more specific claimed focus first).
  useEffect(() => {
    if (animating) return;
    if (document.activeElement !== document.body) return;
    const shown = atVisual ? visualRef.current : technicalRef.current;
    const previous = atVisual ? visualFocus.current : technicalFocus.current;
    if (previous?.isConnected && shown?.contains(previous))
      previous.focus({ preventScroll: true });
    if (document.activeElement === document.body)
      shown?.focus({ preventScroll: true });
  }, [atVisual, atTechnical, animating]);
  // Both renderers retain their actual routes, labels and viewports throughout the fade.
  // Only the settled lens is interactive; preparation and reversal also lock both layers.
  const visualOpacity = lensOpacity(position);
  const technicalOpacity = 1 - visualOpacity;
  const technicalLensLocked =
    animating || position !== 0 || target !== "technical";
  // Composite the pane itself: renderers can mount after layout completes, while this layer
  // exists from the first paint. Opacity is not inherited and chrome is portaled outside it.
  return (
    <CanvasPreviewContext.Provider value={Boolean(props.canvasOnly)}>
      <DiagramStyleProvider value={style}>
        <DiagramCanvasProvider canvas={style.canvas}>
          <LensChromeTarget.Provider value={chromeTarget}>
            <div
              ref={containerRef}
              data-lens-root
              data-presenting={props.presenting || undefined}
              data-story-scene={storyScene || undefined}
              // DG-89: the sheet's crop marks, outside `.react-flow` so no export or thumbnail
              // carries them; the paper is the shell's own fine dot grid, fading at the edges.
              // DG-665: on a phone its own stacking context, so the chrome's layers stay
              // under a panel laid over the canvas.
              className="@container relative h-full w-full max-md:isolate"
            >
              {!props.canvasOnly && !storyScene && (
                <div
                  aria-hidden="true"
                  data-slot="canvas-sheet-marks"
                  data-diagram-export="exclude"
                  className="hairline-corners pointer-events-none absolute inset-3 z-[3]"
                />
              )}
              <div
                ref={technicalRef}
                data-lens-pane="technical"
                onFocusCapture={(event) => {
                  technicalFocus.current = event.target as HTMLElement;
                }}
                className="absolute inset-0 focus-ring-inset"
                tabIndex={-1}
                style={{
                  ...profileVariables(mkProfile ?? style.technical),
                  ...(marketecture
                    ? marketecturePaint(mkProfile, style.canvas)
                    : {}),
                  // DG-416: `style: { canvas: dark }`, after the profile so it wins.
                  ...canvasVariables(style.canvas),
                  visibility: atVisual ? "hidden" : "visible",
                  opacity: technicalOpacity,
                  willChange: "opacity",
                }}
                aria-hidden={!atTechnical || animating || undefined}
                inert={!atTechnical || animating || undefined}
              >
                <TechnicalCanvasPane
                  {...props}
                  lensLocked={
                    documentPending || (technicalLensLocked && !viewing)
                  }
                />
              </div>
              <div
                ref={visualRef}
                data-lens-pane="visual"
                onFocusCapture={(event) => {
                  visualFocus.current = event.target as HTMLElement;
                }}
                className="absolute inset-0 focus-ring-inset"
                tabIndex={-1}
                style={{
                  ...profileVariables(style.visual),
                  ...canvasVariables(style.canvas),
                  visibility: atTechnical ? "hidden" : "visible",
                  opacity: visualOpacity,
                  willChange: "opacity",
                }}
                aria-hidden={!atVisual || animating || undefined}
                inert={!atVisual || animating || undefined}
              >
                {/* DG-290: a story scene is locked to technical; the visual lens is not drawn. */}
                {storyScene ? null : (
                  <VisualCanvasPane canvasOnly={props.canvasOnly} />
                )}
              </div>
              <LensTransitionPreparation
                key={loadCount}
                containerRef={containerRef}
              />
              <div
                ref={setChromeTarget}
                className="pointer-events-none absolute inset-0 z-20"
              />
            </div>
          </LensChromeTarget.Provider>
        </DiagramCanvasProvider>
      </DiagramStyleProvider>
    </CanvasPreviewContext.Provider>
  );
}

/**
 * The technical canvas: the last compile with a graph (DG-12 store), laid out once (DG-11),
 * then patched in place while only words change.
 */
const TechnicalCanvasPane = memo(function TechnicalCanvasPane({
  presenting: presentingProp = false,
  canvasOnly = false,
  lensLocked = false,
  storyScene,
}: TechnicalPaneProps) {
  // DG-290: a story scene takes no edit, as presenting does (its chrome is hidden below).
  const presenting = presentingProp || Boolean(storyScene);
  const authored = useDiagram((s) => s.drawn);
  const compiledText = useDiagram((s) => s.compiledText);
  const stale = useDiagram((s) => s.compiled !== s.drawn);
  const loadCount = useDiagram((s) => s.loadCount);
  const blank = useDiagram((s) => s.text.trim() === ""); // DG-20
  const path = useDiagram((s) => s.path);
  const viewing = useDocMode() === "view";
  const expansions = useCompositeOverrides(path);
  const frameSizes = useFrameSizesVersion(); // DG-116
  useStorySession(
    path,
    `${loadCount}:${compiledText}:${JSON.stringify(authored.spec)}`,
    authored.view,
    Boolean(storyScene),
  );
  // DG-234: the technical lens's detail level (view state, `?detail=`), architecture only.
  const detailLevel = useDetailLevel();
  const detail =
    authored.ast && diagramKind(authored.ast) === "architecture"
      ? detailLevel
      : "faithful";
  // While the text does not compile, the last drawing at the chosen level stands.
  const lastAtLevel = useRef<{ detail: string; drawn: typeof authored }>(null);
  const drawn = useMemo(() => {
    if (stale)
      return lastAtLevel.current?.detail === detail
        ? lastAtLevel.current.drawn
        : authored;
    const effective = [...expansions].filter(
      ([id]) => viewing || id.includes("."),
    );
    // DG-116: a frame laid out since the compile resizes its host: compile again with its size.
    if (
      !effective.length &&
      detail === "faithful" &&
      !framesOutdated(authored.spec?.nodes)
    )
      return authored;
    return compileText(compiledText, {
      catalog: currentDocumentCatalog(),
      files: currentComponentFiles(),
      expand: new Set(effective.filter(([, value]) => value).map(([id]) => id)),
      collapse: new Set(
        effective.filter(([, value]) => !value).map(([id]) => id),
      ),
      ...(detail === "faithful" ? {} : { detail }),
    });
    // `frameSizes` is the version of the sizes `framesOutdated` and the compile read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authored, compiledText, expansions, viewing, stale, detail, frameSizes]);
  useEffect(() => {
    if (!stale) lastAtLevel.current = { detail, drawn };
  }, [stale, detail, drawn]);
  // DG-93 D2b1: a marketecture's lens (Slide or Canvas). The compile lays it out for Slide; the
  // Canvas lens lays the same scene out again without the sheet. The lens joins the structure
  // key, so a switch stages and lays the canvas out again (and fits it); the text is untouched.
  const marketectureLens = useMarketectureLens();
  const lensOfDrawn = drawn.marketecture ? marketectureLens : null;
  const baseStructure =
    lensOfDrawn === null
      ? structureKey(drawn)
      : `${structureKey(drawn)}:${lensOfDrawn}`;
  const ast = drawn.ast;
  const { spec, view, issues } = drawn;
  const baseGraph = useMemo(
    () =>
      drawn.graph && lensOfDrawn === "canvas"
        ? withMarketectureLayout(drawn.graph, "canvas")
        : drawn.graph,
    [drawn.graph, lensOfDrawn],
  );
  const walkingTree = useStory((s) => s.index !== null);
  const treeBranches = useTreeBranchState(baseGraph, loadCount, walkingTree);
  useRegisterTreeToolbar("root", drawn.tree ? treeBranches.actions : null);
  const graph = treeBranches.graph;
  const structure = drawn.tree
    ? `${baseStructure}:branches:${treeBranches.key}`
    : baseStructure;
  useEffect(() => {
    compositePreview.set({ path, graph, view });
  }, [path, graph, view]);
  // view mode overrides (maintainer 2026-09-27): outside edit mode the canvas follows this
  // viewer's own choices for the document, when set; edit mode (and presenting or exporting
  // FROM edit mode) always shows the file's own values, never an override. A share link keys
  // separately per its own content (`overrideDocKey`), so two shared diagrams never share one.
  const route = useRoute();
  const overrideKey = overrideDocKey(
    path,
    route.kind === "doc" ? route.share : undefined,
  );
  // DG-95: an ERD's view mode (All columns / Keys / Names): this viewer's choice for the
  // document, else the authored `detail`. The scene is the same for all three, so a switch
  // keeps the graph and lays the canvas out again (`DiagramCanvas`: re-measured cards,
  // re-anchored relations, a new fit); the text is untouched.
  const erdDetail = useErdDetail(overrideKey, drawn.erd?.detail ?? "columns");
  const erdOptions = useMemo(
    () => erdLayoutOptions(drawn.erd, erdDetail),
    [drawn.erd, erdDetail],
  );
  const fileDirection = spec?.layout.direction;
  const fileNodeStyle = ast?.nodeStyle;
  // A stale override (the file's own value moved on since this viewer set it, even a round
  // trip back to what it was) is dropped for good by `view-overrides-store.ts`'s own
  // subscription to this store, at the moment it happens — never read here, and never a sync
  // effect scoped to this component staying mounted.
  const overrides = useViewOverrides(overrideKey);
  const effectiveDirection = effectiveViewValue(
    viewing,
    overrides.direction,
    fileDirection,
  );
  const nodeStyleOverride = activeOverrideValue(viewing, overrides.nodeStyle);
  // What `DiagramCanvas`'s `laidOutView` effect compares to decide a node-style change needs a
  // re-layout — a VALUE, never `shownGraph`'s identity (that changes on every compile, override
  // or not; see that effect's own comment).
  const effectiveNodeStyle = effectiveViewValue(
    viewing,
    overrides.nodeStyle,
    fileNodeStyle,
  );
  // DG-20 step 8: the review-only composite mock (`?composite-mock`); the view-only node-style
  // override redraws every node that inherits the diagram's default (`applyViewNodeStyle`).
  const shownGraph = useMemo(() => {
    if (!graph) return graph;
    const withMock = withCompositeMock(graph);
    if (nodeStyleOverride === undefined || !ast) return withMock;
    return applyViewNodeStyle(
      withMock,
      nodeStyleOverride,
      explicitVariantIds(ast),
    );
  }, [graph, nodeStyleOverride, ast]);
  // A diagram with no nodes yet (Home's "New diagram" writes only a title) has nothing to lay
  // out: the first layout would never report ready and the loading outline would stay.
  const noNodes = shownGraph?.nodes.length === 0;
  if (!shownGraph || !spec || !view || noNodes) {
    // DG-22 review: in view mode the editor is closed, so both states offer the way to it.
    // The button leaves with view mode; focus goes on to the editor as it opens.
    const editAction =
      viewing && !presenting ? (
        <Button
          size="sm"
          aria-keyshortcuts="E"
          onClick={() => {
            modeActions.setMode("edit");
            focusEditor();
          }}
        >
          {CANVAS_LABELS.edit}
        </Button>
      ) : undefined;
    // DG-22 review 2 (SF2): the first issue is why the text did not compile. A dialect this
    // app cannot read yet is not a mistake in the file, so it gets its own, non-error state
    // with no Edit action; every other failure keeps the error kind but names itself instead
    // of a generic hint.
    const firstIssue = issues[0];
    const unsupportedVersion = firstIssue?.code === "unsupported-version";
    const addHint =
      noNodes && !viewing && !presenting && drawnKind(drawn) === "architecture";
    return (
      <div className="grid h-full w-full place-items-center p-6">
        {/* DG-20: a blank document is empty (an invitation); text that is not a diagram is
            an error with the way out. */}
        {blank || noNodes ? (
          <StatePanel
            kind="empty"
            icon={<Workflow aria-hidden="true" />}
            title={CANVAS_LABELS.emptyTitle}
            description={
              addHint ? CANVAS_LABELS.emptyEditHint : CANVAS_LABELS.emptyHint
            }
            actions={editAction}
          />
        ) : unsupportedVersion ? (
          <StatePanel
            kind="empty"
            icon={<Workflow aria-hidden="true" />}
            title={CANVAS_LABELS.newerFormatTitle}
            description={CANVAS_LABELS.newerFormatHint(
              issueVersion(firstIssue.message),
            )}
          />
        ) : (
          <StatePanel
            kind="error"
            title={CANVAS_LABELS.notADiagram}
            description={
              firstIssue
                ? `${firstIssue.message} ${CANVAS_LABELS.fixInEditor}`
                : CANVAS_LABELS.notADiagramHint
            }
            actions={editAction}
          />
        )}
      </div>
    );
  }
  return (
    // A loaded document starts a fresh canvas: first-layout path, loading state, new fit.
    <ReactFlowProvider key={loadCount}>
      <TreeBranchContext.Provider
        value={drawn.tree ? treeBranches.actions : null}
      >
        <DiagramCanvas
          path={path}
          graph={shownGraph}
          spec={spec}
          layoutKind={drawnKind(drawn)}
          view={view}
          structure={structure}
          positions={processPositionsKey(drawn)}
          erd={erdOptions}
          treeVariant={treeLayoutVariant(drawn.tree)}
          stale={stale}
          presenting={presenting}
          canvasOnly={canvasOnly}
          lensLocked={lensLocked}
          storyScene={storyScene}
          // view-mode direction (maintainer 2026-09-27): the file's own direction in edit mode,
          // else this viewer's own choice when one is set. `spec` is defined here (the guard
          // above returned early otherwise); `effectiveDirection` only reads as `undefined`
          // before the first compile has one, which cannot be true past that guard.
          direction={effectiveDirection ?? spec.layout.direction}
          // Same effective value the node-style toggle actually shows, so the re-layout
          // effect can watch IT change, not the graph's identity.
          nodeStyle={effectiveNodeStyle}
        />
      </TreeBranchContext.Provider>
    </ReactFlowProvider>
  );
});

interface DiagramCanvasProps {
  /** For `layout-ready-store.ts`: which document's layout this pane's `status` answers for. */
  path: string | null;
  graph: ReactFlowGraph;
  spec: FlowSpec;
  /**
   * DG-94 refine: the kind whose pipeline drew this scene (`drawnKind`): it picks the layout
   * family and the source line. The badge, notice and legend read the declared kind.
   */
  layoutKind: DiagramKind;
  view: ArchCompileView;
  structure: string;
  /** DG-94 P4c: a manual process's written step positions (`processPositionsKey`). */
  positions: string;
  /** DG-95: the ERD family's view (detail drawn, arrangement, centre); undefined for other kinds. */
  erd: DiagramLayoutOptions["erd"];
  /** DG-96: the tree family's variant (tidy or radial); undefined for other kinds. */
  treeVariant: DiagramLayoutOptions["treeVariant"];
  stale: boolean;
  presenting: boolean;
  canvasOnly: boolean;
  /** See `TechnicalPaneProps` — passed straight through to `useCanvasInteraction`'s
   * `viewing` gate below. */
  lensLocked: boolean;
  /** DG-290: hosted as a story scene; `presenting` is already true then. */
  storyScene: StorySceneContext | undefined;
  /** view-mode direction (maintainer 2026-09-27): what the canvas lays out with right now —
   * the file's own direction, or this viewer's own override (never the file's spec object). */
  direction: FlowSpecDirection;
  /** The effective node style (file's own, or this viewer's override) as a VALUE —
   * `laidOutView` below compares this, never `graph`'s identity, to catch a card/icon change
   * that needs a re-layout but left `structure` alone. */
  nodeStyle: NodeStyle | undefined;
}

/** The outline's zones; two share a size, so each carries its own key. */
const SKELETON_ZONES = [
  { id: "main", size: "col-span-3 row-span-2 h-80" },
  { id: "upper", size: "col-span-2 h-36" },
  { id: "lower", size: "col-span-2 h-36" },
] as const;

/**
 * DG-20 — the first layout's loading state: the outline of a diagram (three zones, one
 * nested, with a few node tiles), built from `Skeleton` and hidden from assistive tech; one
 * `sr-only` live status says what is happening.
 */
function LayoutSkeleton() {
  return (
    <div
      data-slot="canvas-skeleton"
      className="flex w-full max-w-4xl flex-col gap-6"
    >
      <span className="sr-only" role="status" aria-live="polite">
        {CANVAS_LABELS.layingOut}
      </span>
      <div aria-hidden="true" className="grid grid-cols-5 gap-6">
        {SKELETON_ZONES.map((zone) => (
          <div
            key={zone.id}
            className={cn(
              "flex flex-col gap-4 rounded-lg border border-border p-4",
              zone.size,
            )}
          >
            <Skeleton className="h-6 w-40 rounded-md" />
            <div className="flex flex-1 items-center justify-around gap-4">
              <Skeleton className="size-12 rounded-lg" />
              <Skeleton className="size-12 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Zones collapsed on the canvas right now. */
function collapsedOnCanvas(nodes: readonly Node[]): string[] {
  return nodes
    .filter((n) => isZoneNode(n) && n.data.collapsed)
    .map((n) => n.id);
}

function DiagramCanvas({
  path,
  graph,
  spec,
  layoutKind,
  view,
  structure,
  positions,
  erd,
  treeVariant,
  stale,
  presenting,
  canvasOnly,
  lensLocked,
  storyScene,
  direction,
  nodeStyle,
}: DiagramCanvasProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const { getNodes, getEdges, getNode, fitView, getViewport, setViewport } =
    useReactFlow();
  // DG-290: the chrome a story scene hides (its controller and control strip lead instead).
  const ownChrome = !canvasOnly && !storyScene;
  // Owner decision 2026-10-10: zones activate (select, drag by the header, resize) with the
  // same gate every other canvas write has (`editable` below); the compile leaves them passive.
  const docMode = useDocMode();
  const zonesEditable = !(presenting || lensLocked || docMode === "view");
  useEffect(() => {
    setZoneEditing(zonesEditable);
    setNodes((current) => withZoneMode(current, zonesEditable));
    if (!zonesEditable) {
      // A zone selected in edit mode is passive again: nothing stays selected on it.
      const { selectedId, drawn } = diagramStore.get();
      const node = drawn.graph?.nodes.find((n) => n.id === selectedId);
      if (node && isZoneNode(node)) diagramActions.select(null, "editor");
    }
    return () => setZoneEditing(false);
  }, [zonesEditable, setNodes]);
  const layoutRequest = useDiagram((s) => s.layoutRequest);
  const selectedId = useDiagram((s) => s.selectedId);
  const selectionOrigin = useDiagram((s) => s.selectionOrigin);
  const [layoutKey, setLayoutKey] = useState(0);
  const [collapse, setCollapse] = useState<readonly string[]>(view.collapsed);
  const laidOut = useRef<{
    structure: string;
    request: number;
    textCollapse: string;
  } | null>(null);
  // The compile this effect last handled. StrictMode runs effects twice; the second run
  // must not patch the staged graph back to the empty one `getNodes()` still returns.
  const paneRef = useRef<HTMLDivElement>(null);
  const handled = useRef<{ graph: ReactFlowGraph; request: number } | null>(
    null,
  );
  const measurementCover = useRef<HTMLElement | null>(null);
  const revealComponent = useCallback(() => {
    measurementCover.current?.remove();
    measurementCover.current = null;
    if (paneRef.current) paneRef.current.style.opacity = "";
  }, []);
  useEffect(() => revealComponent, [revealComponent]);
  const revealMeasuredComponent = useCallback(() => {
    const cover = measurementCover.current;
    // React Flow commits its derived parent positions after the controlled nodes.
    // Keep the old scene through that commit, including when motion is reduced.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (measurementCover.current === cover) revealComponent();
      }),
    );
  }, [revealComponent]);
  const componentChange = useRef<ComponentLayoutChange | null>(null);
  const compositeFocus = useRef<{ graph: ReactFlowGraph; id: string } | null>(
    null,
  );
  const captureComposite = useCallback(
    (id: string) => {
      revealComponent();
      const pane = paneRef.current;
      if (pane) {
        const cover = pane.cloneNode(true) as HTMLElement;
        // DG-474: a live figure in the cover shows its still (a copied engine canvas is blank).
        stillLiveFigures(cover);
        cover.inert = true;
        cover.setAttribute("aria-hidden", "true");
        cover.setAttribute("data-diagram-export", "exclude");
        cover.setAttribute("data-slot", "component-measurement-cover");
        cover.className = "pointer-events-none absolute inset-0";
        cover
          .querySelectorAll("[id]")
          .forEach((element) => element.removeAttribute("id"));
        cover
          .querySelectorAll<HTMLElement>(".react-flow__node")
          .forEach((element) => {
            element.classList.remove("react-flow__node");
            element.style.position = "absolute";
            element.removeAttribute("data-id");
          });
        cover
          .querySelectorAll(".react-flow__edge")
          .forEach((element) => element.classList.remove("react-flow__edge"));
        pane.parentElement?.append(cover);
        measurementCover.current = cover;
        pane.style.opacity = "0";
      }
      compositeFocus.current = { graph, id };
      componentChange.current = {
        id,
        source: structure,
        nodes: getNodes(),
        edges: getEdges(),
        profile: `${direction}:${nodeStyle}`,
      };
    },
    [
      graph,
      structure,
      getNodes,
      getEdges,
      direction,
      nodeStyle,
      revealComponent,
    ],
  );

  // A new compile: same structure → patch the words in place; otherwise stage and lay out.
  useEffect(() => {
    if (
      handled.current?.graph === graph &&
      handled.current.request === layoutRequest
    )
      return;
    const previous = handled.current?.graph; // DG-15: a manual position moved since
    handled.current = { graph, request: layoutRequest };
    const manual = spec.layout.engine === "none"; // DG-15
    const last = laidOut.current;
    if (
      last &&
      last.structure === structure &&
      last.request === layoutRequest
    ) {
      const patched = patchGraph(
        getNodes(),
        getEdges(),
        graph,
        manual ? previous : undefined,
      );
      if (patched) {
        setNodes(withZoneMode(patched.nodes, zonesEditable));
        setEdges(patched.edges);
        if (componentChange.current) {
          componentChange.current = null;
          compositeFocus.current = null;
          revealComponent();
        }
        return;
      }
    }
    // Collapse survives a re-layout: the canvas's state while the text's `collapsed:` set is
    // unchanged; the text's when it changed.
    const textCollapse = view.collapsed.join(",");
    const ids = new Set(graph.nodes.map((n) => n.id));
    setCollapse(
      last && last.textCollapse === textCollapse
        ? collapsedOnCanvas(getNodes()).filter((id) => ids.has(id))
        : view.collapsed,
    );
    laidOut.current = { structure, request: layoutRequest, textCollapse };
    // DG-15: manual keeps the text's positions; DG-94: process geometry and routes stay.
    const staged = stageGraph(getNodes(), graph, manual, getEdges());
    setNodes(
      withZoneMode(keepSelection(staged.nodes, getNodes()), zonesEditable), // DG-12: the selection survives
    );
    setEdges(keepSelection(staged.edges, getEdges()));
    if (last) {
      // P4: library gap — CanvasShell merges each node's cached size into the restaged nodes
      // (see `matchesDom` in use-diagram-layout.ts). Start the re-layout a frame later, once
      // React Flow has rendered them, so that check compares the new boxes, not the old ones.
      // No cancel: a StrictMode cleanup would drop it, and a late call on an unmounted canvas
      // is a no-op. docs/findings/DG-12-editor-integration.md.
      requestAnimationFrame(() => setLayoutKey((key) => key + 1));
    } else {
      setLayoutKey((key) => key + 1);
    }
  }, [
    graph,
    structure,
    layoutRequest,
    view.collapsed,
    spec.layout.engine,
    getNodes,
    getEdges,
    setNodes,
    setEdges,
    revealComponent,
    zonesEditable, // a mode switch re-runs this; `handled` makes it a no-op for the same compile
  ]);

  // view mode overrides (maintainer 2026-09-27): a direction or an effective node style that
  // CHANGES still needs the visible nodes laid out again. Skipped when `structure` also moved
  // in the same render: the effect above already staged and re-laid the graph out for that (an
  // edit-mode toggle changes both at once).
  //
  // Compares the effective VALUES, never `graph`'s identity: `shownGraph` gets a new identity
  // on every compile regardless of whether direction or node style changed, so comparing
  // identity would re-lay the whole canvas out (and throw away the user's pan/zoom) on a plain
  // words-only edit too. Comparing values instead means an ordinary text edit (same direction,
  // same node style) is a true no-op for this effect, exactly like the main compile effect
  // above already is.
  const laidOutView = useRef({ direction, nodeStyle, structure });
  useEffect(() => {
    const last = laidOutView.current;
    laidOutView.current = { direction, nodeStyle, structure };
    if (last.structure !== structure) return;
    if (last.nodeStyle !== nodeStyle) {
      // A node-style change resizes nodes (card vs icon): a frame lets React Flow measure the
      // new DOM before ELK reads it, same as the structure-changed path above.
      requestAnimationFrame(() => setLayoutKey((key) => key + 1));
      return;
    }
    if (last.direction === direction) return;
    setLayoutKey((key) => key + 1);
  }, [direction, nodeStyle, structure]);

  // DG-92 S4a2: the sequence lens (Full while a story step is selected). A change lays the
  // sequence out again from the compiled graph; architecture never reads it.
  const sequenceLens = useEffectiveSequenceLens();
  // DG-95 E5: the ERD view mode. A new detail lays the same graph out again (as a sequence
  // lens does): the layout key moves, so a run still in flight for the old detail is dropped.
  const erdDetail = erd?.detail;
  const laidOutErdDetail = useRef(erdDetail);
  useEffect(() => {
    if (laidOutErdDetail.current === erdDetail) return;
    laidOutErdDetail.current = erdDetail;
    if (erdDetail !== undefined) setLayoutKey((key) => key + 1);
  }, [erdDetail]);
  const laidOutSequenceLens = useRef(sequenceLens);
  useEffect(() => {
    if (laidOutSequenceLens.current === sequenceLens) return;
    laidOutSequenceLens.current = sequenceLens;
    if (diagramKind(spec) === "sequence") setLayoutKey((key) => key + 1);
  }, [sequenceLens, spec]);
  const [storyLayout, setStoryLayout] = useState<string | null>(null);
  const {
    status,
    refit,
    fit: fitCanvas,
    moved: cameraMoved,
    zoneFloors,
  } = useDiagramLayout({
    componentChange,
    profile: `${direction}:${nodeStyle}`,
    onAnimationStart: revealMeasuredComponent,
    layoutKey,
    source: structure,
    direction,
    kind: layoutKind,
    sequenceLens,
    erd, // DG-95
    treeVariant, // DG-96
    manual: spec.layout.engine === "none",
    replaceKey: positions, // DG-94 P4c: a drag re-places without a fit
    collapse,
    noteAnchors: view.noteAnchors,
    nodes,
    layoutEdges: graph.edges,
    setNodes,
    setEdges,
    fitFrame: (laid, limits, fittedEdges) => {
      const pane = paneRef.current?.querySelector<HTMLElement>(".react-flow");
      return pane ? chromeFit(pane, laid, limits, fittedEdges) : null;
    },
    // The only writer of `layout-ready-store.ts`: its readers wait for this before reading the
    // canvas, so they never see a layout mid-flight. Written at the event
    // that settles the layout itself, not mirrored from `status` after the fact.
    onSettled: (settledStatus) => {
      if (settledStatus === "error") revealComponent();
      setStoryLayout(settledStatus === "ready" ? structure : null);
      layoutReadyActions.setReady(path, settledStatus === "ready");
    },
  });
  // DG-285 (A16): presenting keeps the camera the person left the workspace with.
  usePresentationCamera({
    lens: "technical",
    ready: status === "ready" && !stale,
    path,
    presenting,
    // DG-290: a story scene enters at its authored beat, never at the workspace's camera.
    disabled: canvasOnly || Boolean(storyScene),
    moved: cameraMoved,
  });
  const storyCamera = useStoryCamera(
    paneRef,
    status === "ready" && storyLayout === structure && !stale,
    nodes,
    structure,
  );
  useZoneAutofit(
    nodes,
    setNodes,
    undefined,
    undefined,
    status === "ready",
    zoneFloors,
  );
  const enterComposite = useDrillCamera([], status === "ready", paneRef);
  useEffect(() => {
    const pending = compositeFocus.current;
    if (!pending || pending.graph === graph || status !== "ready") return;
    compositeFocus.current = null;
    if (document.activeElement === document.body)
      paneRef.current
        ?.querySelector<HTMLElement>(
          `.react-flow__node[data-id="${CSS.escape(pending.id)}"]`,
        )
        ?.focus({ preventScroll: true });
  }, [graph, status]);
  // This pane unmounting (a document closed, or the visual lens swapping it out) leaves no
  // stale "ready" behind for a path nothing is drawing any more.
  useEffect(() => {
    return () => layoutReadyActions.setReady(path, false);
  }, [path]);

  // Orientation (maintainer 2026-09-27, concept §5): an ⌥-click on a visual-lens box sets
  // `frameNodeIds` and switches to technical (`lens-store.ts`); once this pane is ready, frame
  // those nodes. Keyed on `frameKey` (not `frameNodeIds` itself) so a second ⌥-click on the
  // same box re-frames even if the id list is unchanged.
  const frameNodeIds = useLens((s) => s.frameNodeIds);
  const frameKey = useLens((s) => s.frameKey);
  const technicalSettled = useLens(
    (s) => s.position === 0 && s.target === "technical" && !s.animating,
  );
  useEffect(() => {
    if (
      !technicalSettled ||
      status !== "ready" ||
      !frameNodeIds ||
      frameNodeIds.length === 0
    )
      return;
    const ids = new Set(frameNodeIds);
    const all = getNodes();
    const targets = all.filter((n) => ids.has(n.id));
    if (targets.length === 0) return;
    // The drill-down's own fit gets the same care as the first layout: chrome-aware padding
    // (so the title block never lands over the framed zone) and a zoom ceiling (so a
    // one-node zone doesn't zoom in past the diagram's own scale).
    const pane = paneRef.current?.querySelector<HTMLElement>(".react-flow");
    const limits = { minZoom: FIT_MIN_ZOOM, maxZoom: DRILLDOWN_MAX_ZOOM };
    const padding = pane ? chromeFitPadding(pane, all, limits) : 0.3;
    const target = frameNodeIds[0] ?? null;
    // `fitView` in `@xyflow/react` 12.11.1 is queued and async — its Promise resolves once
    // the transform actually lands. Focusing the target right away races it: `.focus()`
    // (`focus-canvas.ts`) would fire before the frame settles, and React Flow's own
    // `autoPanOnNodeFocus` would then pan a SECOND time on focus, to whatever the viewport
    // was mid-tween, competing with this fit's chrome-aware padding and zoom ceiling —
    // whichever landed last would win, framing the wrong place. `autoPanOnNodeFocus={false}`
    // below turns off React Flow's own pan-on-focus entirely (this fit already does that
    // job, with padding/zoom limits React Flow's own does not know about); focus is
    // requested only once this fit's Promise resolves, so it always lands on the settled
    // frame.
    void fitView({
      nodes: targets,
      padding,
      maxZoom: DRILLDOWN_MAX_ZOOM,
      duration: motionMs("base"),
    }).then(() => {
      // React Flow's fit moves the camera; it never moves focus itself (P4 library gap, see
      // `focus-canvas.ts`'s own doc comment) — without this, ⌥-Enter left focus on the box the
      // person had just left, in the pane that just went `inert`, which drops it to `<body>`.
      focusCanvasElement(target);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fires once per `frameKey`, not on every node/edge change
  }, [frameKey, status, technicalSettled]);

  // Wave 3: each item's hook returns a slice of CanvasShell props (canvas-props.ts). One
  // line per item, blank lines between, so DG-15 and DG-18 each replace only their own slot.
  // `deleteProps`/`layoutProps` are still called (hooks) in view mode and while presenting —
  // React's rule, one call site per render — but their slices are never merged into
  // `waveProps` there (below), so neither Delete nor a drag can ever reach the canvas.
  const deleteProps = useCanvasDelete(); // DG-14

  const interactionProps = useCanvasInteraction({
    nodes,
    setNodes,
    setEdges,
    litNodes: storyCamera.litNodes,
  }); // DG-18

  // view mode is read-only (maintainer 2026-09-27) reuses `viewing` too.
  const viewing = useDocMode() === "view";
  // DG-92 S4c: a sequence reorder is enabled only where every other write path is.
  const layoutProps = useManualLayout(
    spec,
    view,
    !(presenting || lensLocked || viewing),
    layoutKind,
  ); // DG-15
  // DG-96 T4c: Alt + arrow is a card's only where it reorders (edit mode, a kind with keyboard
  // reorder: the same gate that wires the kinds' handlers above); everywhere else it is the
  // browser's Back / Forward. While a layout prompt waits, a held key's repeats are the prompt's.
  const editable = !(presenting || lensLocked || viewing);
  const layoutPrompt = useLayoutPrompt();
  // DG-96 T4e: for the pane's lifetime, the window's keys: an Alt + arrow inside a layout prompt
  // (any kind) is claimed, and so is every repeat of a key the canvas claimed, wherever it lands
  // (the prompt as it closes, `<body>`, the workspace), until its key-up or the window's blur.
  // A key the canvas never claimed is never claimed.
  useEffect(() => listenForAltArrows(window), []);
  const { releaseForDrill } = storyCamera;
  const compositeActions = useMemo(
    () => ({
      viewerOnly: viewing || presenting,
      disabledReason:
        spec.layout.engine === "none"
          ? COMPOSITE_UI.manual
          : lensLocked
            ? "Wait for the technical diagram."
            : undefined,
      drill: (id: string) => void enterComposite(id, releaseForDrill()),
      toggle: (id: string) => {
        if (lensLocked || spec.layout.engine === "none") return;
        const node = getNode(id);
        if (!node) return;
        // DG-116: another kind's document expands in a frame inside its host.
        const framable = isFramable(node);
        if (
          !(isExpandable(node) || framable) ||
          node.data.broken ||
          node.data.pending
        )
          return;
        const expanded = framable
          ? node.data.frame === undefined
          : node.type !== "arch/zone";
        // An architecture box keeps its neighbours in place while it grows or shrinks; every
        // other kind's host (a participant, a card, a tile, a step) moves its neighbours with it,
        // so its scene is laid out again as for an edit.
        if (node.type?.startsWith("arch/")) captureComposite(id);
        if (viewing || presenting || node.data.inner)
          compositeOverrides.set(path, id, expanded);
        else if (!editActions.setExpand(id, expanded)) {
          compositeFocus.current = null;
          componentChange.current = null;
          revealComponent();
        }
      },
    }),
    [
      viewing,
      presenting,
      spec.layout.engine,
      lensLocked,
      enterComposite,
      releaseForDrill,
      getNode,
      captureComposite,
      revealComponent,
      path,
    ],
  );

  useEffect(() => {
    compositePreview.set({ toggle: compositeActions.toggle });
    return () => {
      if (compositePreview.get().toggle === compositeActions.toggle)
        compositePreview.set({ toggle: undefined });
    };
  }, [compositeActions]);

  // View mode, presenting, or lens-locked (the visual lens is showing or a switch is
  // mid-transition): every write path closed (READ_ONLY_PROPS) — deleteProps/layoutProps left
  // out entirely, not merely overridden, so React Flow's own document-level delete-key
  // listener is off (`deleteKeyCode: null`), not merely unfocused/inert.
  // DG-96 T4: in edit mode a tree card is read with its own sentence (Alt + arrow reorders its
  // siblings; a plain arrow does not move it), not the generic one that promises arrow moves.
  const treeEditProps = useMemo<CanvasProps | undefined>(
    () =>
      layoutKind === "tree"
        ? {
            ariaLabelConfig: {
              "node.a11yDescription.keyboardDisabled": treeCardDescription(
                treeVariant === "radial",
                spec.layout.direction,
              ),
            },
          }
        : undefined,
    [layoutKind, treeVariant, spec.layout.direction],
  );
  const waveProps = useMemo(
    () =>
      presenting || lensLocked || viewing
        ? mergeCanvasProps(interactionProps, READ_ONLY_PROPS)
        : mergeCanvasProps(
            deleteProps,
            layoutProps,
            interactionProps,
            EDITABLE_PROPS,
            treeEditProps,
          ),
    [
      presenting,
      lensLocked,
      viewing,
      deleteProps,
      layoutProps,
      interactionProps,
      treeEditProps,
    ],
  );

  // Hide the canvas and show the loading state only until the FIRST layout lands; later
  // layouts keep the old picture up (new nodes are staged invisible, `stageGraph`).
  const [shown, setShown] = useState(false);
  if (status === "ready" && !shown) setShown(true);
  // DG-290: hand a story scene the camera once the drawing is laid out and shown.
  const onSceneCamera = storyScene?.onCamera;
  const sceneCameraReady = shown && status === "ready";
  const flowStore = useStoreApi();
  useEffect(() => {
    if (!onSceneCamera) return;
    if (!sceneCameraReady) {
      onSceneCamera(null);
      return;
    }
    const box = () => {
      const { width, height } = flowStore.getState();
      return { width, height };
    };
    onSceneCamera({
      get: () => getViewport(),
      set: (viewport) => void setViewport(viewport),
      frame: () => frameOfViewport(getViewport(), box()),
      show(frame) {
        const viewport = viewportForFrame(frame, box());
        if (viewport) void setViewport(viewport);
      },
      subscribe: (listener) =>
        flowStore.subscribe((next, previous) => {
          if (
            next.transform !== previous.transform ||
            next.width !== previous.width ||
            next.height !== previous.height
          )
            listener();
        }),
    });
    return () => onSceneCamera(null);
  }, [onSceneCamera, sceneCameraReady, getViewport, setViewport, flowStore]);
  // DG-86: the first picture assembles itself (zones, nodes, edges, labels — CSS under
  // `data-entering`). Exports and thumbnails wait for the flag to clear (`canvasDrawn`);
  // reduced motion never raises it. Later layouts tween in JS and are not an entry.
  const [entering, setEntering] = useState(false);
  const entryDirection = useRef(direction);
  entryDirection.current = direction;
  useEffect(() => {
    if (!shown || prefersReducedMotion()) return;
    // Positions are read once, before the flag raises the animation, so the sweep follows the
    // picture's own flow direction rather than DOM order.
    if (paneRef.current)
      stageEntry(paneRef.current, entryAxis(entryDirection.current));
    setEntering(true);
    const timer = window.setTimeout(() => setEntering(false), ENTER_TOTAL_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);

  // Wave-2 review M1 (DG-11 defect 5): fit again when the pane changes size (the editor split
  // dragged, the window resized) or the legend opens or closes — at most once per frame, and
  // only while the view is still the last fit's (`refit` leaves a view the user moved alone).
  // Review-wave3 (player): and when the step player's box changes — "Walk through" grows into
  // the walking player at walk start and shrinks back at the end; between steps its box holds
  // (`StoryBar`), so the view does not move. The player mounts only for a diagram with steps,
  // so the targets are looked up again when that changes (an edit adds the first `step:`).
  // P4: library gap — CanvasShell re-fits only when `fitViewKey` changes, never on resize; and
  // React Flow's move events carry `event: null` for flow's own zoom buttons and minimap just as
  // for a programmatic fit, so "has the user moved?" is read by comparing the view with the
  // last fit's. docs/findings/DG-12-editor-integration.md.
  const walkable = view.story.steps.length > 0;
  // DG-20: the title block's source line. Folder and date join it with the workspace service.
  const source = useMemo(() => {
    if (layoutKind === "marketecture")
      return CANVAS_LABELS.marketectureSource(
        graph.nodes.filter(isMkElementTile).length, // DG-417
        graph.nodes.filter(
          (n) => n.type === MK_REGION_TYPE && n.id !== MK_ROOT_ID,
        ).length,
      );
    if (layoutKind === "process")
      return CANVAS_LABELS.processSource(
        graph.nodes.filter((n) => n.type === PROC_STEP_TYPE).length,
        graph.nodes.filter((n) => n.type === PROC_LANE_TYPE).length,
      );
    if (layoutKind === "erd")
      return CANVAS_LABELS.erdSource(erdCountsText(...erdCounts(graph)));
    if (layoutKind === "tree")
      return CANVAS_LABELS.treeSource(treeCountsText(graph));
    if (layoutKind === "illustration")
      return CANVAS_LABELS.illustrationSource(illustrationCountsText(graph)); // DG-174
    if (layoutKind === "sequence")
      return CANVAS_LABELS.sequenceSource(
        graph.nodes.filter((n) => n.type === SEQ_PARTICIPANT_TYPE).length,
        graph.edges.length,
      );
    // DG-286: one count rule with the live view (no zone frame, no note).
    return CANVAS_LABELS.source(archNodeCount(graph.nodes), graph.edges.length);
  }, [graph, layoutKind]);
  useEffect(() => {
    const pane = paneRef.current;
    if (!pane || !shown) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (storyStore.get().index === null) refit();
      });
    });
    observer.observe(pane);
    for (const slot of ["diagram-legend", "step-player"]) {
      const panel = pane.querySelector(`[data-slot="${slot}"]`);
      if (panel) observer.observe(panel);
    }
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [shown, refit, walkable]);

  // Editor → canvas selection: only a selection the editor made. The canvas's own must not
  // echo back — it already shows it, and an echo from an older render fought flow's collapse
  // (a stale-snapshot write) into a loop. docs/findings/DG-12-editor-integration.md.
  useEffect(() => {
    if (selectionOrigin === "canvas") return;
    setNodes((current) =>
      current.map((n) =>
        Boolean(n.selected) === (n.id === selectedId)
          ? n
          : { ...n, selected: n.id === selectedId },
      ),
    );
    setEdges((current) =>
      current.map((e) =>
        Boolean(e.selected) === (e.id === selectedId)
          ? e
          : { ...e, selected: e.id === selectedId },
      ),
    );
  }, [selectedId, selectionOrigin, setNodes, setEdges]);
  // Canvas → editor selection: the first selected node, else the first selected edge —
  // only when it differs from the store's.
  const onSelectionChange = useCallback(
    ({ nodes: n, edges: e }: OnSelectionChangeParams) => {
      const id = n[0]?.id ?? e[0]?.id ?? null;
      if (id !== diagramStore.get().selectedId)
        diagramActions.select(id, "canvas");
    },
    [],
  );

  // Path highlight: classes on a derived copy, never in the authored graph state. A story step
  // (any index) owns the highlight, so none is drawn while one plays.
  const storyActive = useStory((s) => s.index !== null);
  const pathView = useMemo(
    () => withPathClasses(nodes, edges, selectedId, storyActive),
    [nodes, edges, selectedId, storyActive],
  );
  const pathLabels = useMemo(
    () => (storyActive ? null : pathFrom(selectedId, { nodes, edges })),
    [nodes, edges, selectedId, storyActive],
  );

  return (
    <StoryHighlightProviders
      litEdges={storyCamera.litEdges}
      parts={storyCamera.storyParts}
    >
      <CompositeActionContext.Provider value={compositeActions}>
        <div className="relative h-full w-full">
          {/* Until the first layout lands the nodes sit at {0,0}: they mount (React Flow must
          measure them) behind `opacity-0` + `inert` — hidden from sight, assistive tech and
          the tab order. Not `invisible`: React Flow writes an inline `visibility: visible` on
          every measured node, which overrides a hidden ancestor (wave-1 review M1). */}
          {/* `@container`: the chrome sizes to the pane, not the window (the minimap below). */}
          <div
            ref={paneRef}
            className={cn(
              "@container h-full w-full",
              "transition-none",
              !shown && "opacity-0",
            )}
            data-entering={entering || undefined}
            data-enter-axis={entering ? entryAxis(direction) : undefined}
            inert={!shown}
            data-path-hl={pathLabels ? "" : undefined}
            onKeyDown={(event) => {
              if (event.key === "Escape" && selectedId !== null)
                diagramActions.select(null, "editor");
            }}
            onDoubleClickCapture={(event) => {
              if (canvasOnly) {
                event.preventDefault();
                event.stopPropagation();
                return;
              }
              const target = event.target as Element;
              const element = target.closest<HTMLElement>(".react-flow__node");
              const node = element
                ? getNode(element.dataset.id ?? "")
                : undefined;
              if (node && isComposite(node) && !target.closest("button")) {
                event.preventDefault();
                event.stopPropagation();
                void enterComposite(node.id, storyCamera.releaseForDrill());
              }
            }}
            onKeyDownCapture={(event) => {
              if (canvasOnly) return;
              // DG-96 T4c: in edit mode, on a kind with keyboard reorder, every Alt + arrow on a
              // focused card is the card's (never History Back), even off-axis or a no-op; each
              // kind's own handler still moves what it moves. A repeat while a layout prompt
              // waits is held here: no handler sees it.
              const alt = canvasAltArrow(event, {
                kind: layoutKind,
                editable,
                prompt: layoutPrompt !== null,
              });
              if (alt === "held") return;
              const target = event.target as HTMLElement;
              // QA 2026-10-07: a plain arrow on a focused node moves focus and selection to the
              // nearest node in that direction (Alt + arrow stays the card reorder above). Not in
              // a story scene, where the arrows move the story (DG-442).
              if (
                nodeTakesArrow(event, {
                  onNode: target.classList.contains("react-flow__node"),
                  storyScene: Boolean(storyScene),
                })
              ) {
                const boxes = [
                  ...(paneRef.current?.querySelectorAll<HTMLElement>(
                    ".react-flow__node[data-id][tabindex]",
                  ) ?? []),
                ]
                  .map((element) => {
                    const r = element.getBoundingClientRect();
                    return {
                      id: element.dataset.id ?? "",
                      x: r.left,
                      y: r.top,
                      width: r.width,
                      height: r.height,
                      container:
                        /react-flow__node-(arch\/zone|visual\/lane)\b/.test(
                          element.className,
                        ),
                    };
                  })
                  // Nodes of the other lens are in the DOM but not drawn (zero box).
                  .filter((box) => box.width > 0 && box.height > 0);
                const from = boxes.find((b) => b.id === target.dataset.id);
                const next =
                  from &&
                  nearestInDirection(from, boxes, event.key as ArrowDirection);
                event.preventDefault();
                event.stopPropagation();
                if (next) {
                  paneRef.current
                    ?.querySelector<HTMLElement>(
                      `.react-flow__node[data-id="${CSS.escape(next)}"]`,
                    )
                    ?.focus();
                  diagramActions.select(next, "editor"); // "editor": the canvas re-marks `selected` itself
                }
                return;
              }
              if (
                event.key !== "Enter" ||
                !target.classList.contains("react-flow__node")
              )
                return;
              const node = getNode(target.dataset.id ?? "");
              if (node && isComposite(node)) {
                event.preventDefault();
                event.stopPropagation();
                void enterComposite(node.id, storyCamera.releaseForDrill());
              }
            }}
          >
            {pathLabels && <style>{pathLabelCss(pathLabels.edges)}</style>}
            <CanvasShell
              nodes={pathView.nodes as Node[]}
              edges={pathView.edges as Edge[]}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onSelectionChange={onSelectionChange}
              nodeTypes={archRegistry.nodeTypes}
              edgeTypes={archEdgeTypes}
              minZoom={FIT_MIN_ZOOM}
              // Wave-2 review M3: React Flow lifts a selected node (and its children and edges) by
              // 1000, over the edge labels' fixed z 1000 — selecting a zone hid the labels on it.
              elevateNodesOnSelect={false}
              // This pane already re-frames a keyboard drill-down itself (chrome-aware padding, a
              // zoom ceiling, above) — React Flow's own pan-on-focus would otherwise race it and
              // could win with a plainer, chrome-ignorant frame.
              autoPanOnNodeFocus={false}
              proOptions={{ hideAttribution: true }}
              // The paper is `DotGround`'s halo, not the shell's full-bleed grid.
              background={false}
              // DG-14: delete (a text edit) and every later wave-3 handler, merged above.
              {...waveProps}
            >
              <DotGround />
              {/* DG-233: the root stages band, part of the drawing (and of its picture). */}
              <StageBandLayer />
              {/* DG-08: title block top-left, legend bottom-left (both in the exported picture). */}
              {/* DG-68: the diagram's own description, one sentence under the title. */}
              <ParticleLayer
                enabled={
                  technicalSettled &&
                  status === "ready" &&
                  !lensLocked &&
                  !stale
                }
              />
              {!canvasOnly && (
                <>
                  <StoryNodeMarkers />
                  <StoryCallouts />
                </>
              )}
              {/* DG-96 T4: where a dragged tree card would land. */}
              {layoutKind === "tree" ? <TreeReorderGuide /> : null}
              <LensChrome lens="technical">
                {ownChrome && (
                  <>
                    <TitleBlock
                      title={spec.title}
                      description={spec.description}
                      documentation={spec.documentation}
                      meta={source}
                      presenting={presenting}
                      kind={diagramKind(spec)}
                    >
                      {/* Wave-2 review m4: the stale badge sits in the top band, under the title card —
                measured against bottom-centre on the four examples at 1920 and 1440, it costs
                the fit less zoom (0.760 vs 0.740 at 1920 on the first). Always mounted — a live
                region announces what is added to it, not itself appearing — and an invisible,
                hidden copy of the badge keeps it the badge's size while the diagram is
                current, so every fit keeps nodes out from under it; the real badge is added
                over the copy when the text goes stale. */}
                      <div className="grid" role="status" aria-live="polite">
                        <Badge
                          aria-hidden="true"
                          className="invisible col-start-1 row-start-1"
                          variant="warning"
                        >
                          {CANVAS_LABELS.stale}
                        </Badge>
                        {stale ? (
                          <Badge
                            className="col-start-1 row-start-1"
                            variant="warning"
                          >
                            {CANVAS_LABELS.stale}
                          </Badge>
                        ) : null}
                      </div>
                    </TitleBlock>
                    <DiagramLegend
                      mode={view.legend}
                      kind={diagramKind(spec)}
                    />
                    <CanvasNavigation onFitView={fitCanvas} />
                  </>
                )}
                {canvasOnly && stale ? (
                  <div
                    role="status"
                    className="absolute bottom-4 inset-x-4 text-center text-muted-foreground"
                  >
                    {CANVAS_LABELS.stale}
                  </div>
                ) : null}

                {/* DG-18: details card, step player, presentation exit. */}
                <InteractionOverlays
                  nodes={nodes}
                  canvasOnly={canvasOnly}
                  storyScene={Boolean(storyScene)}
                />
              </LensChrome>
            </CanvasShell>
          </div>
          {/* DG-94 P4c: where a dragged or nudged step went, for assistive technology. */}
          {layoutKind === "process" ? <ProcessDragStatus /> : null}
          {/* DG-96 T4: where a reordered tree card went, for assistive technology. */}
          {layoutKind === "tree" ? <TreeReorderStatus /> : null}
          {/* P4: library gap — CanvasShell has no `loading` prop; the state overlays the canvas.
          See docs/findings/DG-03-canvas-states.md. */}
          {(status === "error" || !shown) && (
            <div className="absolute inset-0 grid place-items-center p-6">
              {status === "error" ? (
                <StatePanel
                  kind="error"
                  title={CANVAS_LABELS.layoutFailed}
                  description={CANVAS_LABELS.layoutFailedHint}
                />
              ) : (
                <LayoutSkeleton />
              )}
            </div>
          )}
        </div>
      </CompositeActionContext.Provider>
    </StoryHighlightProviders>
  );
}
