/**
 * DG-327 step 1b: the frame-agnostic rectangle layer, extracted from the DG-225 box layer
 * (box-layer.tsx), so the slide editor, the story design editor's master zones and layout
 * regions (step 3) and the document design editor's page areas (DG-328) move and resize
 * rectangles the same way. It knows nothing about stories, sources or regions of a layout: it
 * gets rectangles in frame units (a slide's 1920 × 1080 canvas px, or a page's 0..1 shares),
 * the frame's size, the screen scale and where the frame sits in the layer's host, and it tells
 * the caller once per drop or nudge (`onCommit`, one undo step each) what the rectangle became.
 *
 * - The selected rectangle shows a selection frame, a move handle and eight resize handles.
 *   A press becomes a drag after `DRAG_START_PX` screen px. The drag follows the pointer with no
 *   easing and no React render per pointer move: the frame's place is written on its element by
 *   ref, `onPreview` lets the caller do the same on what it draws, and React renders only when
 *   the drag starts, when the shown guides change and when it ends.
 * - Snapping is `snapBox`'s (8 screen px, at most one guide per axis) to the rectangle's bounds
 *   (`within`, by default the frame: its edges and centres), the other rectangles (locked ones
 *   as fixed chrome) and `extraTargets`; `SnapLines` draws the guides while the drag lasts. A
 *   drag keeps the rectangle inside its bounds and never smaller than `minSize`.
 * - Keyboard: a rectangle is in the Tab order; focus selects it, Enter or Space selects it,
 *   arrows move it by `NUDGE_UNITS` (Shift `NUDGE_UNITS_LARGE`), Alt and an arrow resizes it
 *   (`keyResize`). A caller whose unit differs (the slide's per cent of a region) takes the
 *   nudge itself (`onNudge`). Escape during a drag cancels it and puts the rectangle back
 *   (`onCancel`); otherwise Escape (the app's layer stack, `useLayer`) clears the selection.
 * - A locked rectangle draws a target with a lock; a press on it shows `lockedHint` and moves
 *   nothing. A commit or nudge the caller refuses returns its message, shown as it is worded.
 * - Read-only (`editable` false) draws nothing.
 *
 * It renders the frame box (`data-box-canvas`) and the help text; the caller's own root (the
 * host it measures the offset in) holds them. Stacking is `OVERLAY_Z`'s, as the box layer's was.
 */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Lock, Move } from "lucide-react";
import { useLayer } from "../shell/layer-stack";
import {
  snapBox,
  type SnapGuide,
  type SnapRect,
  type SnapTarget,
} from "../story/slide-snap";
import { OVERLAY_Z } from "./overlay-order";
import {
  HANDLE_CURSOR,
  RESIZE_HANDLES,
  axisModes,
  changedKeys,
  keepInside,
  nudgeRect,
  proposeRect,
  type RectHandle,
  type RectKey,
} from "./rect-geometry";
import { RegionOutlines, type RegionOutline } from "./region-outlines";
import { SnapLines } from "./snap-lines";

/** An arrow key moves the focused rectangle this many frame units. */
export const NUDGE_UNITS = 1;
/** Shift and an arrow key move it this many. */
export const NUDGE_UNITS_LARGE = 10;
/** A pointer must travel this far (screen px) before a press becomes a drag. */
export const DRAG_START_PX = 3;
/** How long a notice (a locked hint or a refusal) stays, ms. */
const HINT_MS = 2400;

/** One rectangle of the layer. */
export interface LayerRect {
  id: string;
  /** Its place and size, frame units, as drawn. */
  rect: SnapRect;
  /** Its accessible name ("Box b-1", "Title zone"). */
  label: string;
  /** Fixed: drawn as a lock target that never moves, and a snap target of kind `chrome`. */
  locked?: boolean;
  /**
   * The bounds it stays inside and snaps to (kind `region`), with their name: by default the
   * frame. `null`: the pointer cannot drag it (its bounds are unknown); keys still nudge it.
   */
  within?: { id: string; rect: SnapRect } | null;
  /** Extra `data-*` attributes for its element (the slide's `data-chrome-zone`). */
  data?: Record<`data-${string}`, string>;
}

/** What a commit changed: the handle used (`nudge` for a key) and the values it moved. */
export interface RectChange {
  handle: RectHandle | "nudge";
  keys: RectKey[];
}

export interface RectLayerProps {
  rects: readonly LayerRect[];
  /** The frame's size, frame units. */
  frame: { width: number; height: number };
  /** Screen px per frame unit. */
  scale: number;
  /** Where the frame's top-left corner sits in the host, screen px (a letterboxed canvas). */
  offset: { left: number; top: number };
  selectedId: string | null;
  /** Told a new selection; `null` clears it. */
  onSelect: (id: string | null) => void;
  /**
   * Once per drop or nudge (one undo step each): the rectangle's new place, frame units, and
   * what changed. Return a message to refuse it (shown as it is worded); nothing is kept then.
   */
  onCommit: (id: string, rect: SnapRect, change: RectChange) => string | void;
  /** A drag was cancelled (Escape, a lost pointer): the rectangle is back where it was. */
  onCancel?: () => void;
  editable: boolean;
  /**
   * Each pointer move of a drag, and `null` when it ends: the caller draws the rectangle's
   * live place on its own element (by ref, no render). The layer moves its own frame.
   */
  onPreview?: (id: string, rect: SnapRect | null) => void;
  /**
   * Takes an arrow-key nudge instead of the layer (a caller whose step is not a frame unit):
   * `dx`, `dy` are the step's sign times `NUDGE_UNITS` or `NUDGE_UNITS_LARGE`. Return a
   * message to refuse it.
   */
  onNudge?: (
    id: string,
    dx: number,
    dy: number,
    resize: boolean,
  ) => string | void;
  /** Alt and an arrow key resizes; false leaves Alt-arrows to the page. Default true. */
  keyResize?: boolean;
  /** A resize never makes a side shorter than this, frame units. Default 24. */
  minSize?: number;
  /** More lines to snap to (a slide's safe margin). */
  extraTargets?: readonly SnapTarget[];
  /** Outlines drawn while a rectangle is selected or dragged; its `within` is drawn stronger. */
  outlines?: readonly RegionOutline[];
  /** What a press on a locked rectangle says. */
  lockedHint?: string;
  /** The help text the frames point to, and its element id (unique by default). */
  help?: string;
  helpId?: string;
  /** The app layer-stack id of the selection (Escape clears it). */
  layerId?: string;
  /** A double-click on a frame, screen point: the slide hands it to the text slot under it. */
  onFrameDoubleClick?: (clientX: number, clientY: number) => void;
}

interface Drag {
  id: string;
  handle: RectHandle;
  pointerId: number;
  bounds: SnapRect;
  start: SnapRect;
  origin: { x: number; y: number };
  started: boolean;
  rect: SnapRect;
  guides: SnapGuide[];
  /** The rectangle's frame element, moved by ref while the drag lasts. */
  frame: HTMLElement | null;
}

const guideKey = (guides: readonly SnapGuide[]) =>
  guides
    .map((g) => `${g.axis}:${g.at}:${g.target.kind}:${g.target.id}`)
    .join("|");

/** Writes a rectangle's screen place on an element (frame units times the scale). */
const place = (el: HTMLElement, rect: SnapRect, scale: number) => {
  el.style.left = `${rect.x * scale}px`;
  el.style.top = `${rect.y * scale}px`;
  el.style.width = `${rect.w * scale}px`;
  el.style.height = `${rect.h * scale}px`;
};

export function RectLayer({
  rects,
  frame,
  scale,
  offset,
  selectedId,
  onSelect,
  onCommit,
  onCancel,
  editable,
  onPreview,
  onNudge,
  keyResize = true,
  minSize = 24,
  extraTargets,
  outlines,
  lockedHint = "Fixed: it cannot be moved.",
  help = `Drag to move, or a handle to resize. Arrow keys move it by ${NUDGE_UNITS}, with Shift by ${NUDGE_UNITS_LARGE}; Alt and an arrow key resizes it.`,
  helpId,
  layerId = "rect-layer-selection",
  onFrameDoubleClick,
}: RectLayerProps) {
  const ownHelpId = useId();
  const describedBy = helpId ?? `${ownHelpId}-help`;
  const s = scale > 0 ? scale : 1;
  const canvasRef = useRef<HTMLDivElement>(null);

  const selected = rects.find((r) => r.id === selectedId && !r.locked) ?? null;
  const select = useCallback(
    (id: string | null) => {
      if (id === null) onSelect(null);
      else if (id !== selectedId) onSelect(id);
    },
    [onSelect, selectedId],
  );
  useLayer(editable && !!selectedId, layerId, () => select(null));

  // A refusal or a locked hint, shown briefly.
  const [notice, setNotice] = useState<{
    text: string;
    locked: string | null;
  } | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), HINT_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const latest = useRef({ onCommit, onCancel, onPreview, onNudge });
  latest.current = { onCommit, onCancel, onPreview, onNudge };
  const refuse = useCallback((message: string | void) => {
    if (typeof message === "string" && message)
      setNotice({ text: message, locked: null });
  }, []);

  // --- Pointer drag: state renders only at its start, its end and a guide change ---

  const dragRef = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState<{
    id: string;
    started: boolean;
  } | null>(null);
  const [guides, setGuides] = useState<SnapGuide[]>([]);
  const shownGuides = useRef("");

  const targetsFor = useCallback(
    (
      id: string,
      bounds: { id: string; rect: SnapRect } | null,
    ): SnapTarget[] => [
      ...(bounds ? [{ kind: "region" as const, ...bounds }] : []),
      ...rects
        .filter((r) => r.id !== id && !r.locked)
        .map((r) => ({ kind: "sibling" as const, id: r.id, rect: r.rect })),
      ...rects
        .filter((r) => r.id !== id && r.locked)
        .map((r) => ({ kind: "chrome" as const, id: r.id, rect: r.rect })),
      ...(extraTargets ?? []),
    ],
    [extraTargets, rects],
  );
  const boundsOf = useCallback(
    (r: LayerRect): { id: string; rect: SnapRect } | null =>
      r.within === undefined
        ? {
            id: "frame",
            rect: { x: 0, y: 0, w: frame.width, h: frame.height },
          }
        : r.within,
    [frame.height, frame.width],
  );

  const end = useCallback(
    (commit: boolean) => {
      const current = dragRef.current;
      if (!current) return;
      dragRef.current = null;
      shownGuides.current = "";
      setDragging(null);
      setGuides([]);
      // A moved frame goes back to the place React drew; a kept commit draws the new one from
      // `rects`. A press that never became a drag touched nothing.
      if (current.started && current.frame)
        place(current.frame, current.start, s);
      latest.current.onPreview?.(current.id, null);
      if (!commit || !current.started) {
        if (current.started) latest.current.onCancel?.();
        return;
      }
      refuse(
        latest.current.onCommit(current.id, current.rect, {
          handle: current.handle,
          keys: changedKeys(current.handle),
        }),
      );
    },
    [refuse, s],
  );

  useEffect(() => {
    if (!dragging) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      end(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dragging, end]);
  // A drag left open when the layer goes away puts the rectangle back.
  useEffect(() => () => end(false), [end]);

  const frameOf = (id: string) =>
    canvasRef.current?.querySelector<HTMLElement>(
      `[data-box-frame="${CSS.escape(id)}"]`,
    ) ?? null;

  const onPointerDown = (
    event: ReactPointerEvent<HTMLElement>,
    r: LayerRect,
    handle: RectHandle,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    select(r.id);
    // Focus the frame (the keyboard continues from the rectangle the pointer chose).
    const el = frameOf(r.id);
    el?.focus({ preventScroll: true });
    const bounds = boundsOf(r);
    if (!bounds) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      id: r.id,
      handle,
      pointerId: event.pointerId,
      bounds: bounds.rect,
      start: r.rect,
      origin: { x: event.clientX, y: event.clientY },
      started: false,
      rect: r.rect,
      guides: [],
      frame: el,
    };
    setDragging({ id: r.id, started: false });
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const current = dragRef.current;
    if (!current || event.pointerId !== current.pointerId) return;
    const sx = event.clientX - current.origin.x;
    const sy = event.clientY - current.origin.y;
    if (!current.started && Math.hypot(sx, sy) < DRAG_START_PX) return;
    const proposed = proposeRect(
      current.start,
      current.handle,
      sx / s,
      sy / s,
      minSize,
    );
    const r = rects.find((x) => x.id === current.id);
    const snapped = snapBox({
      subject: { kind: "box", id: current.id },
      rect: proposed,
      mode: axisModes(current.handle),
      targets: targetsFor(current.id, r ? boundsOf(r) : null),
      scale: s,
    });
    const rect = snapped.ok ? snapped.rect : proposed;
    const kept = keepInside(rect, current.bounds, current.handle);
    const nextGuides = snapped.ok
      ? snapped.guides.filter((g) => !kept.moved[g.axis])
      : [];
    const wasStarted = current.started;
    current.started = true;
    current.rect = kept.rect;
    current.guides = nextGuides;
    if (current.frame) place(current.frame, kept.rect, s);
    latest.current.onPreview?.(current.id, kept.rect);
    if (!wasStarted) setDragging({ id: current.id, started: true });
    const key = guideKey(nextGuides);
    if (key !== shownGuides.current) {
      shownGuides.current = key;
      setGuides(nextGuides);
    }
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    end(true);
  };
  const onPointerCancel = (event: ReactPointerEvent<HTMLElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    end(false);
  };

  // --- Keyboard ---

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>, r: LayerRect) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      select(r.id);
      return;
    }
    const step = event.shiftKey ? NUDGE_UNITS_LARGE : NUDGE_UNITS;
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = delta[event.key];
    if (!move || event.ctrlKey || event.metaKey) return;
    if (event.altKey && !keyResize) return;
    // The arrows are the rectangle's while it has focus: nothing behind it moves.
    event.preventDefault();
    event.stopPropagation();
    select(r.id);
    const resize = event.altKey;
    const own = latest.current.onNudge;
    if (own) {
      refuse(own(r.id, move[0], move[1], resize));
      return;
    }
    const bounds = boundsOf(r)?.rect ?? {
      x: 0,
      y: 0,
      w: frame.width,
      h: frame.height,
    };
    const next = nudgeRect(r.rect, move[0], move[1], {
      resize,
      bounds,
      minSize,
    });
    if (next.keys.every((k) => next.rect[k] === r.rect[k])) return;
    refuse(
      latest.current.onCommit(r.id, next.rect, {
        handle: "nudge",
        keys: next.keys,
      }),
    );
  };

  if (!editable) return null;

  const px = (rect: SnapRect) => ({
    left: rect.x * s,
    top: rect.y * s,
    width: rect.w * s,
    height: rect.h * s,
  });
  const drag = dragRef.current;
  const showFrames = !!selected || !!dragging?.started;
  const focusRect = dragging?.started
    ? rects.find((r) => r.id === dragging.id)
    : selected;
  const activeOutline = focusRect?.within?.id ?? null;
  const lockedRects = rects.filter((r) => r.locked);

  return (
    <>
      <div
        ref={canvasRef}
        data-box-canvas=""
        className="absolute"
        style={{
          left: offset.left,
          top: offset.top,
          width: frame.width * s,
          height: frame.height * s,
        }}
      >
        {showFrames && outlines ? (
          <RegionOutlines regions={outlines} active={activeOutline} scale={s} />
        ) : null}

        {lockedRects.map((r) => (
          <div
            key={r.id}
            {...r.data}
            data-locked=""
            aria-hidden="true"
            className={`group absolute ${OVERLAY_Z.chrome} cursor-not-allowed ${
              showFrames || notice?.locked === r.id
                ? "outline outline-1 outline-dashed outline-muted-foreground/70"
                : "hover:outline hover:outline-1 hover:outline-dashed hover:outline-muted-foreground/70"
            }`}
            style={{
              ...px(r.rect),
              pointerEvents: "auto",
              touchAction: "none",
            }}
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setNotice({ text: lockedHint, locked: r.id });
            }}
          >
            <span
              className={`absolute right-0.5 top-0.5 rounded-sm bg-background/90 p-0.5 text-muted-foreground ${
                notice?.locked === r.id ? "" : "hidden group-hover:block"
              }`}
            >
              <Lock className="size-3" aria-hidden="true" />
            </span>
          </div>
        ))}

        {rects
          .filter((r) => !r.locked)
          .map((r) => {
            const isSelected = r.id === selectedId;
            // A render during a drag (a guide change) draws the drag's place, not the old one.
            const rect = drag?.started && drag.id === r.id ? drag.rect : r.rect;
            return (
              <div
                key={r.id}
                {...r.data}
                data-box-frame={r.id}
                data-selected={isSelected ? "" : undefined}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-label={r.label}
                aria-describedby={describedBy}
                className={`absolute ${OVERLAY_Z.box} outline-none ${
                  isSelected
                    ? "border-2 border-primary"
                    : "border border-transparent hover:border-primary/60 focus-visible:border-primary"
                } focus-visible:ring-2 focus-visible:ring-ring`}
                style={{
                  ...px(rect),
                  pointerEvents: "auto",
                  cursor: "move",
                  touchAction: "none",
                }}
                onFocus={() => select(r.id)}
                onKeyDown={(event) => onKeyDown(event, r)}
                onPointerDown={(event) => onPointerDown(event, r, "move")}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerCancel}
                onDoubleClick={
                  onFrameDoubleClick
                    ? (event) =>
                        onFrameDoubleClick(event.clientX, event.clientY)
                    : undefined
                }
              >
                {isSelected ? (
                  <>
                    <span
                      data-box-handle="move"
                      aria-hidden="true"
                      className="absolute left-1/2 top-0 flex size-5 -translate-x-1/2 -translate-y-[calc(100%+4px)] items-center justify-center rounded-sm border border-primary bg-background text-primary"
                      style={{
                        cursor: HANDLE_CURSOR.move,
                        touchAction: "none",
                      }}
                      onPointerDown={(event) => onPointerDown(event, r, "move")}
                      onPointerMove={onPointerMove}
                      onPointerUp={onPointerUp}
                      onPointerCancel={onPointerCancel}
                    >
                      <Move className="size-3" aria-hidden="true" />
                    </span>
                    {RESIZE_HANDLES.map((handle) => (
                      <span
                        key={handle}
                        data-box-handle={handle}
                        aria-hidden="true"
                        className="absolute size-2 -translate-x-1/2 -translate-y-1/2 border border-primary bg-background"
                        style={{
                          left: handle.includes("w")
                            ? 0
                            : handle.includes("e")
                              ? "100%"
                              : "50%",
                          top: handle.includes("n")
                            ? 0
                            : handle.includes("s")
                              ? "100%"
                              : "50%",
                          cursor: HANDLE_CURSOR[handle],
                          touchAction: "none",
                        }}
                        onPointerDown={(event) =>
                          onPointerDown(event, r, handle)
                        }
                        onPointerMove={onPointerMove}
                        onPointerUp={onPointerUp}
                        onPointerCancel={onPointerCancel}
                      />
                    ))}
                  </>
                ) : null}
              </div>
            );
          })}

        {dragging?.started ? (
          <SnapLines
            guides={guides}
            width={frame.width}
            height={frame.height}
            scale={s}
          />
        ) : null}

        {notice ? (
          <div
            data-box-notice={notice.locked ? "chrome" : "refusal"}
            role="status"
            className={`absolute ${OVERLAY_Z.notice} flex max-w-72 items-center gap-1.5 rounded-md border bg-popover px-2 py-1 text-caption text-popover-foreground shadow-sm`}
            style={noticePlace(
              notice.locked,
              lockedRects,
              s,
              frame.width * s,
              frame.height * s,
            )}
          >
            {notice.locked ? (
              <Lock className="size-3 shrink-0" aria-hidden="true" />
            ) : null}
            {notice.text}
          </div>
        ) : null}
      </div>
      <span id={describedBy} className="sr-only">
        {help}
      </span>
    </>
  );
}

/** Where a notice sits: by its locked rectangle (inside the frame), else at the frame's top. */
function noticePlace(
  locked: string | null,
  lockedRects: readonly LayerRect[],
  scale: number,
  frameWidth: number,
  frameHeight: number,
): { left: number; top: number } | { left: number; bottom: number } {
  const rect = locked ? lockedRects.find((r) => r.id === locked)?.rect : null;
  if (!rect) return { left: 8, top: 8 };
  const left = Math.min(Math.max(4, rect.x * scale), frameWidth - 4 - 288);
  // Below a rectangle at the top of the frame, above one lower down.
  if (rect.y * scale < 40)
    return { left: Math.max(4, left), top: (rect.y + rect.h) * scale + 4 };
  return { left: Math.max(4, left), bottom: frameHeight - rect.y * scale + 4 };
}
