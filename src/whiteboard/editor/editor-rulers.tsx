import {
  memo,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
  type RefObject,
} from "react";
import type { WhiteboardGuide } from "../../spec/whiteboard-source.mjs";
import { visibleCanvas } from "../whiteboard-outline";
import type { EditorController } from "./editor-controller";
import { EDITOR_LABELS as labels } from "./editor-labels";

export const RULER_SIZE = 24;
const axes = ["x", "y"] as const;
type Axis = WhiteboardGuide["axis"];
type GuideDraft = Omit<WhiteboardGuide, "id">;

function rulerMarks(offset: number, zoom: number, length: number) {
  if (!Number.isFinite(offset) || zoom <= 0 || length <= RULER_SIZE) return [];
  const units = 52 / zoom;
  const base = 10 ** Math.floor(Math.log10(units));
  const step =
    ([1, 2, 5, 10].find((size) => size * base >= units) ?? 10) * base;
  const start = Math.ceil((RULER_SIZE - offset) / zoom / step) * step;
  const marks = [];
  const count = Math.ceil(length / (step * zoom));
  for (let i = 0; i <= count; i += 1) {
    const value = start + i * step;
    const at = value * zoom + offset;
    if (at >= length || (i > 0 && value === start + (i - 1) * step)) break;
    if (at >= RULER_SIZE) marks.push({ value: value || 0, at });
  }
  return marks;
}

export const EditorRulers = memo(function EditorRulers({
  controller,
  canvas,
  focusCanvas,
}: {
  controller: EditorController;
  canvas: RefObject<HTMLDivElement | null>;
  focusCanvas: () => void;
}) {
  const { store } = controller;
  const guides = useSyncExternalStore(
    store.subscribeBoard,
    store.getBoard,
  )?.guides;
  const selection = useSyncExternalStore(
    store.subscribeOverlay,
    store.getGuideSelection,
  );
  const camera = useSyncExternalStore(store.subscribeCamera, store.getCamera);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [draft, setDraft] = useState<GuideDraft | null>(null);
  const drag = useRef<number | null>(null);
  const drawing = useRef<SVGSVGElement>(null);

  useLayoutEffect(() => {
    const element = drawing.current?.parentElement;
    if (!element) return;
    const measure = () => setSize(visibleCanvas(element));
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, []);

  const guideFrom = (event: PointerEvent, axis: Axis): GuideDraft | null => {
    if (!canvas.current) return null;
    const rect = canvas.current.getBoundingClientRect();
    const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const { width, height } = visibleCanvas(canvas.current);
    if (
      point.x < RULER_SIZE ||
      point.y < RULER_SIZE ||
      point.x > width ||
      point.y > height
    )
      return null;
    return { axis, at: controller.toBoard(point)[axis] };
  };
  const clearDrag = () => {
    drag.current = null;
    setDraft(null);
  };
  const paint = (
    { axis, at }: GuideDraft,
    selected: boolean,
    id: string | null,
  ) => {
    const position = Math.floor(camera[axis] + at * camera.k) + 0.5;
    return (
      <line
        key={id ?? "@draft"}
        data-ruler-line={id ?? undefined}
        data-ruler-draft={id === null || undefined}
        x1={axis === "x" ? position : RULER_SIZE}
        x2={axis === "x" ? position : "100%"}
        y1={axis === "y" ? position : RULER_SIZE}
        y2={axis === "y" ? position : "100%"}
        stroke={selected ? "var(--wb-selection)" : "var(--muted-foreground)"}
        strokeDasharray="4 4"
      />
    );
  };
  return (
    <>
      <svg
        ref={drawing}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 size-full"
      >
        {guides?.map((guide) => paint(guide, selection === guide.id, guide.id))}
        {draft && paint(draft, true, null)}
      </svg>
      {axes.map((axis) => {
        // A horizontal ruler pulls a horizontal line, so the perpendicular coordinate is stored.
        const guideAxis = axis === "x" ? "y" : "x";
        const horizontal = axis === "x";
        return (
          <button
            key={axis}
            type="button"
            data-slot="whiteboard-precision-control"
            data-ruler={axis}
            aria-label={labels.guideRuler(guideAxis)}
            className={`absolute z-[2] overflow-hidden border-border bg-surface-elevated text-muted-foreground focus-visible:outline-ring ${horizontal ? "inset-x-0 top-0 h-6 cursor-ns-resize border-b" : "inset-y-0 left-0 w-6 cursor-ew-resize border-r"}`}
            onPointerDown={(event) => {
              if (
                event.button !== 0 ||
                drag.current !== null ||
                controller.busy
              )
                return;
              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
              drag.current = event.pointerId;
              event.currentTarget.setPointerCapture?.(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (drag.current === event.pointerId)
                setDraft(guideFrom(event, guideAxis));
            }}
            onPointerUp={(event) => {
              if (drag.current !== event.pointerId) return;
              const guide = guideFrom(event, guideAxis);
              clearDrag();
              if (guide) controller.addRulerGuide(guide.axis, guide.at);
              focusCanvas();
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || drag.current === null) return;
              event.preventDefault();
              event.stopPropagation();
              clearDrag();
              focusCanvas();
            }}
            onPointerCancel={(event) => {
              if (drag.current === event.pointerId) clearDrag();
            }}
            onLostPointerCapture={(event) => {
              if (drag.current === event.pointerId) clearDrag();
            }}
            onClick={(event) => {
              // Native keyboard activation creates a centre guide and leaves it selected.
              if (event.detail !== 0) return;
              const point = controller.viewCentre();
              controller.addRulerGuide(guideAxis, point[guideAxis]);
              focusCanvas();
            }}
          >
            <svg className="pointer-events-none size-full" aria-hidden="true">
              {rulerMarks(
                camera[axis],
                camera.k,
                horizontal ? size.width : size.height,
              ).map(({ value, at }) => (
                <g
                  key={value}
                  transform={
                    horizontal
                      ? `translate(${at} 19)`
                      : `translate(19 ${at}) rotate(-90)`
                  }
                >
                  <path d="M0 0v5" stroke="currentColor" />
                  <text
                    x="3"
                    y="-4"
                    className="fill-current text-xs tabular-nums"
                  >
                    {value}
                  </text>
                </g>
              ))}
            </svg>
          </button>
        );
      })}
    </>
  );
});
