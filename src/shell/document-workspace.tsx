/**
 * The document workspace (plan §3.4): the canvas with its inspector, the editor that slides in
 * for edit mode (desktop and tablet) or sits behind an Editor/Canvas switch (phones), the
 * presentation view, and a drill-in over the canvas. A share link's document (`app.tsx`
 * `SharedDocument`) and managed documents (`managed/document-view.tsx`, owner decision of
 * 2026-10-06) render the same workspace; each brings its own loading and error overlay.
 */
import {
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from "react";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  cn,
  useIsMobile,
} from "@elabs-ai/components-ui";
import { EditorPane } from "../panes/editor-pane";
import { CanvasPane } from "../panes/canvas-pane";
import { CanvasContextMenu } from "../interaction/context-menu"; // DG-206
import { InspectorPane } from "../panes/inspector-pane"; // DG-14
import { DrillDownView } from "../interaction/drill-down-view";
import { PresentationView } from "../interaction/presentation-view"; // DG-18
import { StandaloneThemeScope } from "../managed/standalone-theme"; // DG-324
import { MOTION_CLASS, motionMs } from "../motion";
import {
  EDITOR_WIDTH_MAX,
  EDITOR_WIDTH_MIN,
  currentMode,
  modeActions,
  modeStore,
  useDocMode,
  useMode,
} from "./mode-store";
import { usePublishLibraryDemand } from "./use-workspace-layout"; // DG-284
import { whiteboardStudyRequested } from "../whiteboard-study/flag";

/** The workspace's strings, in one place (`conventions/i18n-strings`). */
const WORKSPACE_LABELS = {
  resize: "Resize editor and canvas",
  views: "View",
  editor: "Editor",
  canvas: "Canvas",
} as const;

/**
 * DG-532 study, development builds only: `?wb-study` in the page URL swaps the canvas and
 * inspector for the whiteboard editor study (read once at load; reload to switch). The check of
 * `import.meta.env.DEV` stays inline so a production build drops the study entirely.
 */
const WhiteboardStudy =
  import.meta.env.DEV && whiteboardStudyRequested()
    ? lazy(() =>
        import("../whiteboard-study/study-surface").then((module) => ({
          default: module.WhiteboardStudySurface,
        })),
      )
    : null;

/**
 * DG-14: the inspector sits beside the canvas and collapses to zero width; on a phone it
 * covers the canvas while open.
 *
 * `w-full`: on the desktop split (`SplitWorkspace`) and the phone's edit-mode `TabsContent`
 * this already got a definite width from its parent (a `ResizablePanel`'s own flex-basis, or a
 * `flex-col` container's cross-axis stretch); phone VIEW mode renders this alone, as the only
 * child of `#diagram-workspace`'s row-flex — with no width of its own a plain flex item there
 * has no content to size itself from and computes to 0, and React Flow (`error#004`) draws
 * nothing into a 0-width container.
 */
function CanvasWithInspector({ phone }: { phone: boolean }) {
  if (WhiteboardStudy)
    return (
      <div className="relative flex h-full w-full min-w-0 flex-col">
        <Suspense fallback={null}>
          <WhiteboardStudy />
        </Suspense>
      </div>
    );
  // No second toolbar above the canvas: the top bar already carries the diagram's controls
  // (owner, 2026-10-19).
  return (
    <div className="relative flex h-full w-full min-w-0 flex-col">
      <div className="relative flex min-h-0 w-full min-w-0 flex-1">
        <div className="min-w-0 flex-1">
          {/* DG-324: the diagram's own theme stops at its canvas; the inspector is the shell's. */}
          <StandaloneThemeScope>
            <CanvasContextMenu>
              <CanvasPane />
            </CanvasContextMenu>
          </StandaloneThemeScope>
        </div>
        <InspectorPane overlay={phone} />
      </div>
    </div>
  );
}

type PanelHandle = ComponentRef<typeof ResizablePanel>;

/**
 * Tablet and desktop (plan §3.4). View mode is the canvas alone; Edit slides the editor in from
 * the left at the remembered width (`mode-store` `editorWidth`, 40 % at first) and Done slides
 * it out. The panel collapses to 0 rather than unmounting at once, so the slide is the panels'
 * own flex transition (token duration, off under reduced motion); the editor unmounts when
 * the slide has ended. Collapsed, the panel is `inert`. Dragging elsewhere sets the width.
 *
 * DG-284 (owner decision 2026-11-01, Q6): the top bar's Source toggle shows and hides the
 * editor in edit mode (`sourceOpen`); dragging the handle to the edge, or Enter on it, hides
 * Source too, and edit mode stays. Hidden, the editor stays mounted, so its undo history
 * survives until Done.
 */
function SplitWorkspace() {
  const mode = useDocMode();
  const sourceOpen = useMode((s) => s.sourceOpen);
  const showing = mode === "edit" && sourceOpen;
  // DG-284: Source beside the canvas in Edit asks for 360 px plus a 640 px canvas; the shell's
  // library collapses to the rail when that does not fit beside it (owner decision 2026-10-31).
  usePublishLibraryDemand({
    surface: "diagram",
    source: showing,
    support: null,
  });
  const panelRef = useRef<PanelHandle>(null);
  // The editor stays mounted through the slide-out; it mounts as soon as edit mode begins.
  const [editorMounted, setEditorMounted] = useState(mode === "edit");
  if (mode === "edit" && !editorMounted) setEditorMounted(true);
  const [dragging, setDragging] = useState(false);
  // Set once the panel has opened in this edit session: a collapse before that is the
  // panel's first layout (it starts at 0), not the person dragging it shut.
  const opened = useRef(false);
  // The width when a drag began: a drag to the edge hides Source, and showing it again opens at
  // this width, not at the minimum the drag passed on its way shut.
  const dragStartWidth = useRef<number | null>(null);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    if (showing) {
      const frame = requestAnimationFrame(() =>
        panel.resize(modeStore.get().editorWidth),
      );
      return () => cancelAnimationFrame(frame);
    }
    opened.current = false;
    panel.collapse();
    if (mode === "edit") return;
    const timer = setTimeout(() => setEditorMounted(false), motionMs("base"));
    return () => clearTimeout(timer);
  }, [mode, showing]);
  // The handle shows with the editor: through Done's slide-out, not while Source is hidden.
  const handle = editorMounted && (mode !== "edit" || sourceOpen);

  // The flex transition animates the slide; while the handle is dragged it would lag.
  const slide = dragging
    ? undefined
    : cn("transition-[flex-grow]", MOTION_CLASS.base);
  return (
    <ResizablePanelGroup direction="horizontal">
      <ResizablePanel
        ref={panelRef}
        id="editor"
        order={1}
        defaultSize={0}
        minSize={EDITOR_WIDTH_MIN}
        maxSize={EDITOR_WIDTH_MAX}
        collapsible
        collapsedSize={0}
        inert={!showing}
        className={slide}
        onExpand={() => {
          opened.current = true;
        }}
        onCollapse={() => {
          if (!opened.current) return;
          opened.current = false;
          if (dragStartWidth.current !== null)
            modeActions.setEditorWidth(dragStartWidth.current);
          if (currentMode() === "edit") modeActions.setSourceOpen(false);
        }}
        onResize={(size) => {
          if (opened.current && size > 0) modeActions.setEditorWidth(size);
        }}
      >
        {editorMounted ? <EditorPane /> : null}
      </ResizablePanel>
      {/* DG-22 review 2 (n11): always mounted. react-resizable-panels warns "Missing resize
          handle for PanelGroup" (dev only) when a group's two panels have no handle between
          them at all — view mode used to drop it along with the editor. Disabled and
          collapsed to nothing instead of unmounted: the group keeps its handle, view mode
          keeps no visible or focusable one. */}
      <ResizableHandle
        withHandle={handle}
        disabled={!handle}
        tabIndex={handle ? undefined : -1}
        aria-hidden={!handle}
        aria-label={WORKSPACE_LABELS.resize}
        className={handle ? undefined : "w-0 invisible"}
        onDragging={(isDragging) => {
          dragStartWidth.current = isDragging
            ? modeStore.get().editorWidth
            : null;
          setDragging(isDragging);
        }}
        // P4: library gap — the handle's Enter key (react-resizable-panels 2.1.9, under ui
        // `ResizableHandle`) collapses/expands the editor through a bare state setter that
        // skips `onCollapse`/`onExpand`, so Source would stay out of step. Take Enter first
        // (capture phase; the library's listener bails on `defaultPrevented`) and route it
        // through `sourceOpen`, which slides the panel through its imperative API (DG-284).
        onKeyDownCapture={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          if (currentMode() === "edit") modeActions.setSourceOpen(false);
        }}
      />
      <ResizablePanel
        id="canvas"
        order={2}
        minSize={100 - EDITOR_WIDTH_MAX}
        className={slide}
      >
        <CanvasWithInspector phone={false} />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

/**
 * Phones (below `md`): view mode is the canvas alone; edit mode shows one pane at a time behind
 * an Editor/Canvas tab switch (wave-2 review m7: a 390 px split leaves a 155 px editor). The
 * editor stays mounted while its tab is hidden (Monaco keeps its undo history); the canvas
 * mounts when shown, so it lays out and fits at its real size.
 */
function PhoneWorkspace() {
  const mode = useDocMode();
  const pane = useMode((s) => s.phonePane);
  if (mode === "view") return <CanvasWithInspector phone />;
  return (
    <Tabs
      value={pane}
      onValueChange={(value) =>
        modeActions.setPhonePane(value === "canvas" ? "canvas" : "editor")
      }
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <TabsList
        aria-label={WORKSPACE_LABELS.views}
        className="mx-4 my-2 self-start"
      >
        <TabsTrigger value="editor">{WORKSPACE_LABELS.editor}</TabsTrigger>
        <TabsTrigger value="canvas">{WORKSPACE_LABELS.canvas}</TabsTrigger>
      </TabsList>
      <TabsContent
        value="editor"
        forceMount
        className="mt-0 min-h-0 flex-1 data-[state=inactive]:hidden"
      >
        <EditorPane />
      </TabsContent>
      <TabsContent value="canvas" className="mt-0 min-h-0 flex-1">
        <CanvasWithInspector phone />
      </TabsContent>
    </Tabs>
  );
}

/**
 * One document's workspace. `loading` hides it (the overlay says why); `into` is a drill-in
 * chain shown over the canvas; `overlay` is the caller's loading or error panel.
 */
export function DocumentWorkspace({
  presentation = false,
  canvasOnly = false,
  loading = false,
  busy = loading,
  into,
  overlay,
}: {
  presentation?: boolean;
  canvasOnly?: boolean;
  loading?: boolean;
  /** `aria-busy`: loading and not failed. */
  busy?: boolean;
  into?: readonly string[];
  overlay?: ReactNode;
}) {
  const phone = useIsMobile();
  const drilling = !canvasOnly && Boolean(into?.length);
  return (
    <div
      className={cn(
        "relative flex min-h-0 min-w-0 flex-1",
        (presentation || canvasOnly) && "h-svh",
      )}
      data-slot={canvasOnly ? "canvas-only-workspace" : undefined}
      aria-busy={busy}
      data-document-loading={loading || undefined}
    >
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 transition-none",
          (loading || drilling) && "opacity-0",
        )}
        inert={loading || drilling || undefined}
        aria-hidden={loading || drilling || undefined}
      >
        {canvasOnly ? (
          <main
            aria-label="Diagram preview"
            className="h-full w-full bg-background"
          >
            <CanvasPane presenting canvasOnly />
          </main>
        ) : presentation ? (
          <StandaloneThemeScope>
            <PresentationView />
          </StandaloneThemeScope>
        ) : phone ? (
          <PhoneWorkspace />
        ) : (
          <SplitWorkspace />
        )}
      </div>
      {drilling && !loading && into ? (
        <StandaloneThemeScope>
          <DrillDownView chain={into} canvasOnly={canvasOnly} />
        </StandaloneThemeScope>
      ) : null}
      {overlay}
    </div>
  );
}
