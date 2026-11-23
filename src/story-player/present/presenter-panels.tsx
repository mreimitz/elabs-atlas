/**
 * The presenter's resizable edges (DG-439): the hairline between the scene column and the right
 * column, and the top edge of the story map. Each is a `react-resizable-panels` handle (brand-ui
 * `ResizableHandle` without its grip), so the line itself is what a presenter drags: no splitter
 * chrome. Arrow keys and Home and End resize from a focused edge; a double-click on either edge
 * fits the stage to its area again and forgets the remembered sizes.
 *
 * Presenter-local layout only: the sizes are this viewer's (browser storage), never the story's,
 * the route's or the audience's. At phone width the groups and panels stop taking part in the
 * layout (`display: contents`) rather than unmounting the live stage, and the edges are hidden.
 */
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
  type CSSProperties,
} from "react";
import { ResizableHandle, ResizablePanelGroup } from "@elabs-ai/components-ui";
import { cn } from "@elabs-ai/components-ui/lib/cn";
import {
  FALLBACK_LAYOUT,
  fitPresenterLayout,
  forgetPresenterLayout,
  readPresenterLayout,
  savePresenterLayout,
  type PresenterLayout,
} from "./presenter-layout";

type GroupHandle = ComponentRef<typeof ResizablePanelGroup>;

/** The two edges; `orientation` is the separator's line (the library writes none). */
export const PRESENTER_EDGES = {
  columns: {
    label: "Resize the scene and the notes column",
    orientation: "vertical",
  },
  rows: {
    label: "Resize the scene and the story map",
    orientation: "horizontal",
  },
} as const;

const EDGE_HINT = "Drag or use arrow keys to resize. Double-click to fit.";
const RESIZE_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
]);

/** Phone width: the wrappers leave the layout to the elements inside them. */
export const compactStyle = (phone: boolean): CSSProperties | undefined =>
  phone ? { display: "contents" } : undefined;

/**
 * The two groups' sizes: a remembered choice when there is one, otherwise the fit where the
 * stage fills its area (measured, and fitted again while the window changes until the presenter
 * sizes an edge).
 */
export function usePresenterLayout({
  phone,
  mapHeight,
}: {
  phone: boolean;
  mapHeight: number;
}) {
  const [initial] = useState<PresenterLayout>(
    () => readPresenterLayout() ?? FALLBACK_LAYOUT,
  );
  const sizedByUser = useRef(readPresenterLayout() !== null);
  const columns = useRef<GroupHandle>(null);
  const rows = useRef<GroupHandle>(null);
  const main = useRef<HTMLElement>(null);
  const sceneColumn = useRef<HTMLElement>(null);

  const fit = useCallback(() => {
    const room = main.current;
    const column = sceneColumn.current;
    if (!room || !column) return;
    const layout = fitPresenterLayout(
      { width: room.clientWidth, height: column.clientHeight },
      mapHeight,
    );
    if (!layout) return;
    columns.current?.setLayout([...layout.columns]);
    rows.current?.setLayout([...layout.rows]);
  }, [mapHeight]);

  useLayoutEffect(() => {
    if (phone) return;
    if (!sizedByUser.current) fit();
    const room = main.current;
    if (!room || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (!sizedByUser.current) fit();
    });
    observer.observe(room);
    return () => observer.disconnect();
  }, [phone, fit]);

  const remember = useCallback(() => {
    if (!sizedByUser.current) return;
    const c = columns.current?.getLayout();
    const r = rows.current?.getLayout();
    const [c0, c1] = c ?? [];
    const [r0, r1] = r ?? [];
    if (
      c0 !== undefined &&
      c1 !== undefined &&
      r0 !== undefined &&
      r1 !== undefined
    )
      savePresenterLayout({ columns: [c0, c1], rows: [r0, r1] });
  }, []);

  const edgeProps = useCallback(
    (name: keyof typeof PRESENTER_EDGES) => ({
      "data-present-resize": name,
      "aria-label": PRESENTER_EDGES[name].label,
      "aria-orientation": PRESENTER_EDGES[name].orientation,
      "aria-description": EDGE_HINT,
      disabled: phone,
      tabIndex: phone ? -1 : 0,
      "aria-hidden": phone || undefined,
      onDragging: (dragging: boolean) => {
        if (dragging) {
          sizedByUser.current = true;
          return;
        }
        remember();
        // A drag leaves the keyboard where it was: a focused edge would take a clicker's arrows.
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          active.closest("[data-present-resize]")
        )
          active.blur();
      },
      // Capture: the edge counts as sized before the library's own key listener resizes it.
      onKeyDownCapture: (event: { key: string }) => {
        if (RESIZE_KEYS.has(event.key)) sizedByUser.current = true;
      },
      onDoubleClick: () => {
        sizedByUser.current = false;
        forgetPresenterLayout();
        fit();
      },
    }),
    [phone, remember, fit],
  );

  return { initial, columns, rows, main, sceneColumn, edgeProps, remember };
}

/**
 * One edge. The column edge is the hairline between the two columns; the map's edge draws no
 * line at rest (the flow sits on the page under the scene, target-24) and shows one only while a
 * pointer is on it, it is dragged or it has the keyboard focus.
 */
export function PresenterEdge({
  name,
  edgeProps,
}: {
  name: keyof typeof PRESENTER_EDGES;
  edgeProps: ReturnType<typeof usePresenterLayout>["edgeProps"];
}) {
  return (
    <ResizableHandle
      {...edgeProps(name)}
      className={cn(
        "shrink-0 max-sm:hidden data-[resize-handle-state=drag]:bg-muted-foreground data-[resize-handle-state=hover]:bg-muted-foreground",
        name === "rows" && "bg-transparent focus-visible:bg-border",
      )}
    />
  );
}
