/**
 * DG-541: one version of a board drawn to be looked at: pan and zoom, no outline, no menu and no
 * selection. A comparison draws two of them with one camera (`board-compare.tsx`), so both always
 * show the same spot; an old version's preview draws one (`board-picture.tsx`).
 *
 * The panes stand in pages and dialogs that scroll, so the wheel alone scrolls the page; with Ctrl
 * or Cmd (and a trackpad pinch) it zooms.
 */
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "@elabs-ai/components-ui";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import { BOARD_INK } from "../board-style";
import type { Scene } from "../scene";
import {
  fitTransform,
  IDENTITY,
  panBy,
  pinchTransform,
  transformAttribute,
  wheelFactor,
  zoomAt,
  ZOOM_STEP,
  type ViewTransform,
} from "../view-transform";
import { SceneShape } from "../whiteboard-view";
import { ZoomControl, zoomPercent } from "../zoom-control";

/** How far a pointer may move and still be a click. */
const CLICK_PX = 6;
/** One press of an arrow key, in screen pixels. */
const PAN_STEP = 40;
/** Screen pixels kept free around a board fitted into a pane. */
const PANE_PADDING = 20;

export const PANE_ZOOM_KEYS = { fit: "0", out: "-", in: "+" } as const;

export interface BoardCamera {
  readonly transform: ViewTransform;
  readonly move: (step: (t: ViewTransform) => ViewTransform) => void;
  readonly fit: () => void;
  /** Zooms about the middle of the pane. */
  readonly zoom: (factor: number | "actual") => void;
  /** Brings `rect` into view, where it is not already. */
  readonly reveal: (rect: Rect) => void;
  /** The pane the camera is measured by. */
  readonly pane: RefObject<HTMLDivElement | null>;
}

/** A camera that fits `home` until a person moves it. */
export function useBoardCamera(home: Rect | null): BoardCamera {
  const pane = useRef<HTMLDivElement>(null);
  const [transform, setTransform] = useState(IDENTITY);
  const moved = useRef(false);
  const size = useCallback(() => {
    const element = pane.current;
    return { w: element?.clientWidth ?? 0, h: element?.clientHeight ?? 0 };
  }, []);
  const fit = useCallback(() => {
    moved.current = false;
    const { w, h } = size();
    setTransform(fitTransform(home, w, h, PANE_PADDING));
  }, [home, size]);
  const move = useCallback((step: (t: ViewTransform) => ViewTransform) => {
    moved.current = true;
    setTransform(step);
  }, []);
  useLayoutEffect(() => {
    const element = pane.current;
    if (!element) return;
    fit();
    const watcher = new ResizeObserver(() => {
      if (!moved.current) fit();
    });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [fit]);
  const zoom = useCallback(
    (factor: number | "actual") => {
      const { w, h } = size();
      const centre = { x: w / 2, y: h / 2 };
      move((t) => zoomAt(t, centre, factor === "actual" ? 1 / t.k : factor));
    },
    [move, size],
  );
  const reveal = useCallback(
    (rect: Rect) => {
      const { w, h } = size();
      if (w === 0 || h === 0) return;
      setTransform((t) => {
        const left = rect.x * t.k + t.x;
        const top = rect.y * t.k + t.y;
        const right = left + rect.w * t.k;
        const bottom = top + rect.h * t.k;
        if (left >= 0 && top >= 0 && right <= w && bottom <= h) return t;
        moved.current = true;
        return {
          k: t.k,
          x: w / 2 - (rect.x + rect.w / 2) * t.k,
          y: h / 2 - (rect.y + rect.h / 2) * t.k,
        };
      });
    },
    [size],
  );
  return { transform, move, fit, zoom, reveal, pane };
}

/** The panes render with every camera move; their objects do not. */
const PaneShape = memo(SceneShape);

const Drawing = memo(function Drawing({ scene }: { scene: Scene }) {
  return scene.items.map((item) => <PaneShape key={item.id} item={item} />);
});

export function BoardPane({
  scene,
  label,
  camera,
  measured = false,
  control = false,
  className,
  children,
}: {
  scene: Scene;
  label: string;
  camera: BoardCamera;
  /** The camera is measured by this pane. */
  measured?: boolean;
  /** This pane shows the zoom control. */
  control?: boolean;
  className?: string;
  /** What is drawn over the board, in screen pixels. */
  children?: ReactNode;
}) {
  const own = useRef<HTMLDivElement | null>(null);
  const { transform, move, fit, zoom, pane } = camera;
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ x: number; y: number; far: boolean } | null>(null);

  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      own.current = element;
      if (measured) pane.current = element;
    },
    [measured, pane],
  );
  useEffect(() => {
    const element = own.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const at = { x: event.clientX - box.left, y: event.clientY - box.top };
      move((t) => zoomAt(t, at, wheelFactor(event.deltaY)));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [move]);

  const local = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button > 1) return;
    const at = local(event);
    pointers.current.set(event.pointerId, at);
    if (pointers.current.size === 1) drag.current = { ...at, far: false };
    else if (drag.current) drag.current.far = true;
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const from = pointers.current.get(event.pointerId);
    if (!from || !drag.current) return;
    const at = local(event);
    if (
      !drag.current.far &&
      Math.hypot(at.x - drag.current.x, at.y - drag.current.y) < CLICK_PX
    )
      return;
    // Captured only now: a press that stays put must still be the click of what it is on.
    if (!event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.setPointerCapture(event.pointerId);
    drag.current.far = true;
    const other = [...pointers.current].find(([id]) => id !== event.pointerId);
    pointers.current.set(event.pointerId, at);
    if (other) {
      const [, held] = other;
      move((t) => pinchTransform(t, from, held, at, held));
    } else move((t) => panBy(t, at.x - from.x, at.y - from.y));
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const pan = {
      ArrowLeft: [PAN_STEP, 0],
      ArrowRight: [-PAN_STEP, 0],
      ArrowUp: [0, PAN_STEP],
      ArrowDown: [0, -PAN_STEP],
    }[event.key];
    if (pan) move((t) => panBy(t, pan[0] ?? 0, pan[1] ?? 0));
    else if (event.key === PANE_ZOOM_KEYS.fit) fit();
    else if (event.key === PANE_ZOOM_KEYS.out) zoom(1 / ZOOM_STEP);
    else if (event.key === PANE_ZOOM_KEYS.in || event.key === "=")
      zoom(ZOOM_STEP);
    else return;
    event.preventDefault();
  };
  const focusPane = useCallback(
    () => own.current?.focus({ preventScroll: true }),
    [],
  );

  return (
    <div className={cn("relative flex min-h-0 min-w-0", className)}>
      <div
        ref={attach}
        data-slot="board-pane"
        role="group"
        aria-roledescription="whiteboard"
        aria-label={label}
        tabIndex={0}
        className="relative isolate h-full min-w-0 flex-1 cursor-grab touch-none select-none overflow-hidden bg-canvas outline-none focus-visible:ring-2 focus-visible:ring-(--wb-selection) focus-visible:ring-inset active:cursor-grabbing"
        style={BOARD_INK}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onClickCapture={(event) => {
          // The end of a drag is no click on what lies under it.
          if (drag.current?.far && event.detail > 0) event.stopPropagation();
        }}
        onKeyDown={onKeyDown}
        onScroll={(event) => {
          // Focus on something out of view scrolls the pane; the camera shows it instead.
          event.currentTarget.scrollLeft = 0;
          event.currentTarget.scrollTop = 0;
        }}
      >
        <svg className="absolute inset-0 size-full" aria-hidden="true">
          <g
            data-slot="board-pane-camera"
            data-transform={transformAttribute(transform)}
            transform={transformAttribute(transform)}
          >
            <Drawing scene={scene} />
          </g>
        </svg>
        {children}
      </div>
      {control ? (
        <ZoomControl
          percent={zoomPercent(transform.k)}
          onFit={fit}
          onZoom={zoom}
          focusBoard={focusPane}
          keys={PANE_ZOOM_KEYS}
        />
      ) : null}
    </div>
  );
}
