import { useRef, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { useStore, type ReactFlowState } from "@xyflow/react";
import type { LaneGridRegionBox } from "../../layout/families/lane-grid-model";
import { local } from "./marketecture-data";
import { liveText, mkReorderActions, useMkReorderState } from "./reorder-store";

/** The weight handle's hit area across a gap, in drawing px (a gap may be narrower). */
const HIT = 16;

/**
 * DG-93 D2c — what a region draws while its canvas can be edited (`layout/use-marketecture-reorder.ts`
 * registers the host): the insertion bar of a tile or region being dragged among its children, a
 * handle in each gap between two flex children to resize them (pointer only: the keyboard path is
 * Alt+Shift+arrows on the focused child), the bar that follows a handle, and the live region that
 * announces a change. It draws nothing on a read-only canvas (view mode, presenting, the viewer),
 * where `nodesDraggable` is false and no host is registered. Lives beside the renderers so the tile
 * renderer stays untouched.
 */
export function ReorderOverlay({
  id,
  geometry,
  leading = 0,
}: {
  id: string;
  geometry: LaneGridRegionBox;
  /**
   * DG-417: children at the start that are not entries (a title cell): the gaps after them get
   * no handle, and the others are numbered from the first entry, as `planRegions` numbers them.
   */
  leading?: number;
}) {
  const enabled = useMkReorderState((s) => s.enabled);
  const editing = useStore((s: ReactFlowState) => s.nodesDraggable);
  const guide = useMkReorderState((s) =>
    s.guide?.region === id ? s.guide : null,
  );
  const announcement = useMkReorderState((s) => liveText(s, id));
  // A column under a slot-aligned row takes its heights from the slots: its weights do nothing.
  const slotColumn = useStore((s: ReactFlowState) => {
    const parent = s.nodeLookup.get(id)?.parentId;
    const lane = parent
      ? (
          s.nodeLookup.get(parent)?.data as {
            laneGrid?: { alignSlots?: unknown };
          }
        )?.laneGrid
      : undefined;
    return geometry.direction === "column" && Boolean(lane?.alignSlots);
  });
  const viewport = useStore(
    (s: ReactFlowState) =>
      s.domNode?.querySelector<HTMLElement>(".react-flow__viewport") ?? null,
  );
  const origin = { x: geometry.rect.x, y: geometry.rect.y };
  const active = enabled && editing;
  const handles =
    active &&
    geometry.type !== "grid" &&
    !(geometry.type === "hub" && geometry.gaps.length >= 2) &&
    !slotColumn
      ? geometry.gaps
          .filter((gap) => gap.index >= leading)
          .map((gap) => ({ ...gap, index: gap.index - leading }))
      : [];
  return (
    <>
      <span
        role="status"
        aria-live="polite"
        data-slot="mk-reorder-status"
        className="sr-only"
      >
        {announcement}
      </span>
      {handles.map((gap) => (
        <WeightHandle
          key={gap.index}
          region={id}
          index={gap.index}
          horizontal={geometry.direction === "row"}
          style={local(
            geometry.direction === "row"
              ? {
                  x: gap.rect.x + gap.rect.width / 2 - HIT / 2,
                  y: gap.rect.y,
                  width: HIT,
                  height: gap.rect.height,
                }
              : {
                  x: gap.rect.x,
                  y: gap.rect.y + gap.rect.height / 2 - HIT / 2,
                  width: gap.rect.width,
                  height: HIT,
                },
            origin,
          )}
        />
      ))}
      {guide && viewport
        ? // In the viewport, in drawing coordinates: a child node draws above its region, so a bar
          // inside the region would sit under the tile being dragged.
          createPortal(
            <div
              aria-hidden="true"
              data-slot="mk-reorder-guide"
              data-kind={guide.kind}
              className="pointer-events-none absolute rounded-full bg-primary shadow-sm"
              style={{
                left: guide.rect.x,
                top: guide.rect.y,
                width: guide.rect.width,
                height: guide.rect.height,
                zIndex: 1100,
              }}
            />,
            viewport,
          )
        : null}
    </>
  );
}

function WeightHandle({
  region,
  index,
  horizontal,
  style,
}: {
  region: string;
  index: number;
  /** The handle sits between side-by-side children (it is dragged left and right). */
  horizontal: boolean;
  style: React.CSSProperties;
}) {
  const start = useRef<{ at: number; stop: () => void } | null>(null);
  const along = (event: PointerEvent) =>
    horizontal ? event.clientX : event.clientY;

  const end = () => {
    start.current?.stop();
    start.current = null;
  };
  return (
    <div
      data-slot="mk-weight-handle"
      data-region={region}
      data-gap={index}
      aria-hidden="true"
      // `nodrag nopan`: React Flow must not read this press as a drag of the region or a pan.
      className={
        "nodrag nopan nowheel group pointer-events-auto absolute z-10 flex touch-none items-center justify-center " +
        (horizontal ? "cursor-col-resize" : "cursor-row-resize")
      }
      style={style}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const onKey = (key: KeyboardEvent) => {
          if (key.key !== "Escape") return;
          mkReorderActions.cancel();
          end();
        };
        window.addEventListener("keydown", onKey);
        start.current = {
          at: along(event),
          stop: () => window.removeEventListener("keydown", onKey),
        };
      }}
      onPointerMove={(event) => {
        if (start.current)
          mkReorderActions.drag(region, index, along(event) - start.current.at);
      }}
      onPointerUp={(event) => {
        if (!start.current) return;
        const delta = along(event) - start.current.at;
        end();
        mkReorderActions.drop(region, index, delta);
      }}
      onPointerCancel={() => {
        if (!start.current) return;
        end();
        mkReorderActions.cancel();
      }}
    >
      <span
        className={
          "rounded-full bg-primary opacity-0 transition-opacity duration-base group-hover:opacity-70 motion-reduce:transition-none " +
          (horizontal ? "h-2/3 w-1" : "h-1 w-2/3")
        }
      />
    </div>
  );
}
