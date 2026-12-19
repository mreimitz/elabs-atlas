/**
 * DG-138 step 5: the visual lens of one compiled diagram as a read-only, non-interactive
 * picture: the visual counterpart of `LiveCanvas` (`panes/live-view.tsx`), which a document's
 * `lens=visual` figure mounts off-screen (`managed/figures/offscreen-figure.tsx`).
 *
 * It draws what the diagram page's visual pane (`panes/visual-canvas-pane.tsx`) draws, with the
 * same pieces: the lens resolved from the diagram (`resolveVisual`), laid out
 * (`layoutVisualLens`) and built (`buildVisualGraph`) with the diagram's visual style profile,
 * the same node and edge types, the dot ground, the title block (the pane's own source line;
 * without the documentation toggle, as `LiveCanvas`, since a picture leaves it out) and the
 * legend, fitted with the pane's `chromeFitPadding`. What it takes from its caller instead
 * of the page: the diagram (`ast`) and the part's own component files and catalog (`sources`),
 * where the pane's `visualSnapshot` reads the page's (`state/component-files`,
 * `state/document-catalog`). It has no lens chrome portal, story bar or navigation, and this
 * module reads and writes none of the page's stores; the style is the one the revision preview
 * resolves (`useResolvedStyle`: the theme of the enclosing `ThemeProvider` and the static
 * workspace style configuration). The shared pieces it draws keep their own reads, the same as
 * in `LiveCanvas`: the title block draws in picture mode (no story, folder or date cell from the page's stores), and a
 * capability box reads the lens store only to decide whether its hover card may open (never on
 * this inert canvas). The caller provides the `ReactFlowProvider`.
 *
 * Read-only: inert, nothing draggable, selectable, focusable or connectable, no pan or zoom.
 * DG-224: `interactive` lets the reader pan and zoom by pointer (a live diagram embed on a
 * slide), still with nothing selectable, focusable or bound to a key.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@elabs-ai/components-ui";
import {
  CanvasShell,
  useReactFlow,
  type Edge,
  type Node,
} from "../compat/flow";
// P4: library gap — flow does not re-export `useNodesInitialized` (verified-apis.md → flow,
// "Not re-exported by flow"); read straight from the engine, as `visual-canvas-pane.tsx` does.
import { useNodesInitialized } from "@xyflow/react";
import { CHROME_ONLY, type CanvasShow } from "../chrome/canvas-show";
import { chromeFitPadding } from "../chrome/fit-padding";
import { DiagramLegend } from "../chrome/diagram-legend";
import { TitleBlock } from "../chrome/title-block";
import { DotGround } from "../ground/dot-ground";
import { ICON_NAMES } from "../icons/icon-names";
import {
  buildComponentTable,
  type ComponentFiles,
} from "../spec/compose/resolver";
import type { ArchDiagram } from "../spec/dialect";
import type { CatalogLookup } from "../spec/dialect/catalog-refs";
import { diagramKind } from "../spec/dialect/types";
import { profileVariables } from "../style/profile-paint";
import { canvasVariables } from "../style/canvas-paint";
import {
  DiagramCanvasProvider,
  DiagramStyleProvider,
  useResolvedStyle,
} from "../style/react-style";
import type { ResolvedStyle, StyleProfile } from "../style/types";
import { buildVisualGraph } from "./build-visual-graph";
import { layoutVisualLens } from "./lens-lane-grid";
import { resolveVisual } from "./resolve-visual";
import { visualFollowClasses } from "./follow-paint";
import type { VisualLens } from "./visual-model";
import { visualEdgeTypes, visualNodeTypes } from "./visual-node-types";

/** The canvas's strings. `source` is the visual pane's title-block line, word for word. */
export const VISUAL_LIVE_LABELS = {
  source: (boxes: number, lanes: number) =>
    `Atlas · visual lens · ${boxes} ${boxes === 1 ? "box" : "boxes"} · ${lanes} ${lanes === 1 ? "lane" : "lanes"}`,
} as const;

/** The part's own component files and catalog, as a figure source carries them. */
export interface VisualSources {
  files: ComponentFiles;
  catalog: CatalogLookup;
}

/**
 * The visual lens of `ast`, resolved from the given sources: what `visualSnapshot`
 * (`visual/snapshot.ts`) resolves from the page's component files and catalog. Pure.
 */
export function visualLensOf(
  ast: ArchDiagram,
  sources: VisualSources,
  hero: string | null = null,
  profile?: StyleProfile,
): VisualLens {
  const components = buildComponentTable(ast, sources.files, {
    catalog: sources.catalog,
    iconNames: ICON_NAMES,
  });
  return resolveVisual(ast, {
    catalog: sources.catalog,
    components,
    hero,
    pillVocabulary: profile ? new Set(profile.pills.vocabulary) : undefined,
    pillFromTags: profile?.pills.fromTags,
  }).lens;
}

/** The visual lens of `ast` laid out and built as the visual pane builds it. Pure. */
export function visualGraphOf(
  ast: ArchDiagram,
  sources: VisualSources,
  style: { hero: string | null; visual: StyleProfile },
): { nodes: Node[]; edges: Edge[]; lens: VisualLens } {
  const lens = visualLensOf(ast, sources, style.hero, style.visual);
  const layout = layoutVisualLens(lens);
  const graph = buildVisualGraph(lens, layout, style.visual);
  return { nodes: graph.nodes as Node[], edges: graph.edges as Edge[], lens };
}

export function VisualLiveCanvas({
  ast,
  sources,
  headingLevel = 1,
  show = "all",
  interactive = false,
}: {
  ast: ArchDiagram;
  sources: VisualSources;
  headingLevel?: 1 | 2;
  /** DG-286: the parts drawn, as `LiveCanvas`'s `show` (the edit modal's preview). */
  show?: CanvasShow;
  /** DG-224: pan and zoom by pointer, as `LiveCanvas`'s `interactive`. Absent: inert. */
  interactive?: boolean;
}) {
  const style = useResolvedStyle(ast);
  // The graph depends on the style's hero and visual profile only, as the pane's does.
  const { hero, visual } = style;
  const built = useMemo(() => {
    try {
      return visualGraphOf(ast, sources, { hero, visual });
    } catch {
      return null;
    }
  }, [ast, sources, hero, visual]);
  return (
    <DiagramStyleProvider value={style}>
      <DiagramCanvasProvider canvas={style.canvas}>
        <VisualLiveFlow
          ast={ast}
          built={built}
          profile={visual}
          canvas={style.canvas}
          headingLevel={headingLevel}
          show={show}
          interactive={interactive}
        />
      </DiagramCanvasProvider>
    </DiagramStyleProvider>
  );
}

function VisualLiveFlow({
  ast,
  built,
  profile,
  canvas,
  headingLevel,
  show,
  interactive,
}: {
  ast: ArchDiagram;
  built: { nodes: Node[]; edges: Edge[]; lens: VisualLens } | null;
  profile: StyleProfile;
  /** DG-416: the diagram's `style.canvas` (absent: the default canvas). */
  canvas: ResolvedStyle["canvas"];
  headingLevel: 1 | 2;
  show: CanvasShow;
  interactive: boolean;
}) {
  const pane = useRef<HTMLDivElement>(null);
  const { getNodes, fitView } = useReactFlow();
  const initialized = useNodesInitialized();
  const [fitted, setFitted] = useState(false);
  // The pane's fit: clear of the title block and legend (`chromeFitPadding`).
  const fit = useCallback(() => {
    const flow = pane.current?.querySelector<HTMLElement>(".react-flow");
    if (!flow) return null;
    return fitView({
      padding: chromeFitPadding(flow, getNodes()),
      duration: 0,
    });
  }, [getNodes, fitView]);
  useEffect(() => {
    if (!initialized) return;
    const fitting = fit();
    if (!fitting) return;
    let live = true;
    void fitting.then(() => {
      if (live) setFitted(true);
    });
    return () => {
      live = false;
    };
  }, [initialized, fit]);
  // DG-224: refit when the pane's size changes after the first fit (a live embed on a slide that
  // follows the window), as `LiveCanvas` does; an unchanged size never refits.
  useEffect(() => {
    const el = pane.current;
    if (!fitted || !el || typeof ResizeObserver !== "function") return;
    let size = `${el.clientWidth}x${el.clientHeight}`;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      // Hidden (print hides a live embed's canvas): keep the reader's pan and zoom.
      if (!el.clientWidth || !el.clientHeight) return;
      const next = `${el.clientWidth}x${el.clientHeight}`;
      if (next === size) return;
      size = next;
      // After the engine has read its own new size.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => void fit());
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [fitted, fit]);
  const drawable = built !== null && built.nodes.length > 0;
  const kind = diagramKind(ast);
  // DG-599: the ground follows a content theme's `ground` role on the default canvas.
  const ground = visualFollowClasses(profile, canvas)?.ground;
  return (
    <div
      ref={pane}
      data-slot="visual-live-canvas"
      data-ready={drawable && fitted}
      data-status={drawable ? (fitted ? "ready" : "pending") : "error"}
      style={{
        ...profileVariables(profile),
        ...canvasVariables(canvas),
      }}
      inert={!interactive}
      className={cn(
        "@container h-full w-full",
        show === "chrome" && CHROME_ONLY,
      )}
    >
      {drawable ? (
        <CanvasShell
          className={ground}
          nodes={built.nodes}
          edges={built.edges}
          nodeTypes={visualNodeTypes}
          edgeTypes={visualEdgeTypes}
          minZoom={0.1}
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
          proOptions={{ hideAttribution: true }}
          background={false}
        >
          {show === "all" ? <DotGround /> : null}
          {show !== "elements" ? (
            <>
              <TitleBlock
                title={ast.title}
                description={ast.description}
                meta={VISUAL_LIVE_LABELS.source(
                  built.lens.boxes.length,
                  built.lens.lanes.length,
                )}
                kind={kind}
                headingLevel={headingLevel}
                picture
              />
              <DiagramLegend mode="auto" interactive={false} kind={kind} />
            </>
          ) : null}
        </CanvasShell>
      ) : null}
    </div>
  );
}
