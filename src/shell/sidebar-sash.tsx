/**
 * DG-153 — the sash on the sidebar's right edge (concept RS-11 §5). Dragging it shows the
 * result live, and letting go keeps it (owner decision 2026-10-17, "live, no jumps"): the
 * sidebar follows the pointer; below 240 px it is the icon rail. GitHub #33 (owner 2026-11-10):
 * the sash only resizes. It no longer opens the file explorer past the widest (the Explorer
 * button, its shortcut and the context menus do), the sidebar grows to half the window (at least
 * 360 px), and a reload starts at the 280 px default again. It is a separator that can be
 * focused: the arrow keys move the edge by 16 px, Home collapses, End makes it its widest.
 *
 * `SidebarSash` is the control. `SidebarEdge` wires it to the shell: the page's width and the
 * sidebar's open state, and it renders nothing on the icon rail (unless a drag took the sidebar
 * there) or on a phone (the sidebar there is a sheet). While the edge is dragged the width is
 * written straight onto the sidebar frame (one CSS variable) so the shell does not re-render
 * every frame; the width in the store changes only when a release keeps it.
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { cn, useSidebar } from "@elabs-ai/components-ui";
import { focusSoon } from "./focus";
import { modeActions, modeStore } from "./mode-store";
import { createSashDrag } from "./sidebar-drag";
import {
  sashKey,
  sidebarMaxWidth,
  SIDEBAR_MIN_WIDTH,
  type SashStart,
  type SashView,
} from "./sidebar-width";

/** The sash's strings, in one place (`conventions/i18n-strings`). */
export const SASH_LABELS = {
  resize: "Resize sidebar",
  /** What the keys do (M4), read after the sash's name. */
  keys: "Left and Right arrows resize. Home collapses the sidebar. End makes it its widest.",
  /** The width as heard (M4); every sash reads its width this way. */
  value: (px: number) => `${Math.round(px)} pixels`,
} as const;

/** Used where no window exists (static markup): a common desktop width. */
const FALLBACK_WINDOW_WIDTH = 1440;

function subscribeToResize(listener: () => void): () => void {
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
}

/** The window's inner width, live: the workspace the library's automatic rail is decided in. */
export function useWindowWidth(): number {
  return useSyncExternalStore(
    subscribeToResize,
    () => window.innerWidth,
    () =>
      typeof window === "undefined" ? FALLBACK_WINDOW_WIDTH : window.innerWidth,
  );
}

/**
 * The width the sidebar is drawn at: the person's own for this page load (GitHub #33), held to
 * half the window when the window narrows after a drag.
 */
export function useSidebarWidth(): number {
  const stored = useSyncExternalStore(
    modeStore.subscribe,
    () => modeStore.get().sidebarWidth,
    () => modeStore.get().sidebarWidth,
  );
  return Math.min(stored, sidebarMaxWidth(useWindowWidth()));
}

const FRAME = '[data-slot="sidebar-wrapper"]';

/**
 * Draw the sidebar at `px` during a drag, straight on the frame (`data-resizing` turns its
 * easing off), or put it back to its stored width (`null`): after a release, a cancelled
 * drag, or a sash that went away. A no-op without a document.
 */
export function drawSidebarWidth(px: number | null): void {
  if (typeof document === "undefined") return;
  const frame = document.querySelector<HTMLElement>(FRAME);
  if (!frame) return;
  if (px === null) {
    frame.removeAttribute("data-resizing");
    frame.style.setProperty(
      "--sidebar-width",
      `${Math.min(modeStore.get().sidebarWidth, sidebarMaxWidth(window.innerWidth))}px`,
    );
    return;
  }
  frame.setAttribute("data-resizing", "true");
  frame.style.setProperty("--sidebar-width", `${px}px`);
}

export interface SidebarSashProps {
  /** The sidebar's width in px as drawn now. */
  width: number;
  /** The widest the sidebar may grow in this window (`sidebarMaxWidth`). */
  max: number;
  /** One frame of a drag: what to show (not stored). */
  onFrame: (view: SashView) => void;
  /** The drag or key press is over: what it leaves (see `sashView`). */
  onRelease: (view: SashView) => void;
  /** The drag ended without a result (a click, a lost pointer, the sash removed): back to `start`. */
  onCancel: (start: SashStart) => void;
  /** The drag began (`true`) or is over (`false`): the shell keeps the sash while it lasts. */
  onDragging?: (dragging: boolean) => void;
}

export function SidebarSash({
  width,
  max,
  onFrame,
  onRelease,
  onCancel,
  onDragging,
}: SidebarSashProps) {
  const [dragging, setDragging] = useState(false);
  const [live, setLive] = useState<number | null>(null);
  const keysId = useId();
  const value = live ?? width;
  // The drag outlives a render: it reads the latest props through this ref.
  const latest = useRef({ onFrame, onRelease, onCancel, onDragging });
  latest.current = { onFrame, onRelease, onCancel, onDragging };
  const [drag] = useState(() => {
    const over = () => {
      setDragging(false);
      setLive(null);
      latest.current.onDragging?.(false);
    };
    return createSashDrag({
      onFrame(view) {
        latest.current.onFrame(view);
        setLive(view.width);
      },
      onRelease(view) {
        latest.current.onRelease(view);
        over();
      },
      onCancel(start) {
        latest.current.onCancel(start);
        over();
      },
    });
  });
  // Removed mid-drag (the window became a phone): the drag is over.
  useEffect(() => () => drag.cancel(), [drag]);

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const result = sashKey(event.key, { width, max });
    if (
      event.key === "Home" ||
      event.key === "End" ||
      /^Arrow(Left|Right)$/.test(event.key)
    )
      event.preventDefault();
    if (result) onRelease(result);
  };

  return (
    <>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={SASH_LABELS.resize}
        aria-valuenow={value}
        aria-valuetext={SASH_LABELS.value(value)}
        aria-valuemin={SIDEBAR_MIN_WIDTH}
        aria-valuemax={max}
        aria-describedby={keysId}
        tabIndex={0}
        data-dragging={dragging || undefined}
        className={cn(
          "absolute inset-y-0 -right-1 z-20 w-2 cursor-col-resize touch-none select-none",
          "focus-ring [--focus-ring-color:var(--sidebar-ring)]",
          "after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors motion-reduce:after:transition-none",
          "hover:after:bg-sidebar-primary focus-visible:after:bg-sidebar-primary data-[dragging=true]:after:bg-sidebar-primary",
        )}
        onKeyDown={keyDown}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.begin(event.clientX, { width, max });
          setDragging(true);
          onDragging?.(true);
        }}
        onPointerMove={(event) => drag.move(event.clientX)}
        onPointerUp={(event) => {
          // Finish first: it forgets the drag, so the capture release below is not a "lost" one.
          drag.finish(event.clientX);
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={drag.cancel}
        onLostPointerCapture={drag.cancel}
      />
      <span id={keysId} className="sr-only">
        {SASH_LABELS.keys}
      </span>
    </>
  );
}

/**
 * Show a sash view on the shell: the sidebar open or on the icon rail (`setOpen`, the sidebar
 * context's). The width is drawn by the caller: live during a drag (`drawSidebarWidth`), kept on
 * a release (`keepSashView`).
 */
export function showSashView(
  view: SashView,
  { setOpen, open }: { setOpen: (open: boolean) => void; open: boolean },
): void {
  if (view.open !== open) setOpen(view.open);
}

/**
 * What a release or a key leaves: the view shown and its width kept for this page load (the
 * rail keeps the sidebar's width, so it comes back at it).
 */
export function keepSashView(
  view: SashView,
  shell: { setOpen: (open: boolean) => void; open: boolean },
): void {
  // The sash leaves with the sidebar: a keyboard user's focus goes to the control that
  // reopens it (a pointer user would only get a stray tooltip from it).
  const byKeyboard =
    !view.open &&
    shell.open &&
    typeof document !== "undefined" &&
    document.activeElement?.matches(
      `[role="separator"][aria-label="${SASH_LABELS.resize}"]`,
    );
  modeActions.setSidebarWidth(view.width);
  showSashView(view, shell);
  if (byKeyboard)
    focusSoon(() =>
      document.querySelector<HTMLElement>(
        '[data-slot="sidebar"] [aria-expanded="false"]',
      ),
    );
}

/**
 * The sash as the shell mounts it, inside the sidebar. It renders nothing on the icon rail
 * (except while a drag that took the sidebar there lasts) or on a phone, and puts the sidebar
 * back to its stored width whenever it is hidden.
 */
export function SidebarEdge() {
  const { isMobile, state, setOpen, open } = useSidebar();
  const width = useSidebarWidth();
  const max = sidebarMaxWidth(useWindowWidth());
  const [dragging, setDragging] = useState(false);
  const hidden = isMobile || (state === "collapsed" && !dragging);
  useEffect(() => {
    if (hidden) drawSidebarWidth(null);
  }, [hidden]);
  if (hidden) return null;
  const shell = { setOpen, open };
  return (
    <SidebarSash
      width={width}
      max={max}
      onDragging={setDragging}
      onFrame={(view) => {
        drawSidebarWidth(view.width);
        showSashView(view, shell);
      }}
      onCancel={(start) => {
        showSashView({ open: true, width: start.width }, shell);
        drawSidebarWidth(null);
      }}
      onRelease={(view) => {
        keepSashView(view, shell);
        drawSidebarWidth(null);
      }}
    />
  );
}
