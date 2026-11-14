/**
 * DG-153 — the sidebar sash's arithmetic (concept RS-11 §5), pure so it is testable without a
 * DOM. What a drag shows is what it leaves (owner decision 2026-10-17, "live, no jumps"): below
 * the least the sidebar is the icon rail while the pointer is there, and letting go keeps exactly
 * what is on screen.
 *
 * DG-284 (owner decision 2026-10-31, "Auto-collapse to rail"): the sidebar is the workspace's
 * library, 280 px by default (RS-24 design specification); it collapses to the rail by itself
 * when the open panes do not fit (`useLibraryAutoRail`), and that collapse is never stored.
 *
 * GitHub #33 (owner 2026-11-10): a drag past the widest no longer opens the explorer (the
 * sidebar's menu and the rail's button open it); the sidebar grows to half the window (never
 * less than 360 px), and the width is not kept across a reload: every page load starts at 280 px.
 */
import { LIBRARY } from "./workspace-layout";

/** Below this a drag shows the icon rail. */
export const SIDEBAR_MIN_WIDTH = LIBRARY.min;
/** The library's width on every page load. */
export const SIDEBAR_DEFAULT_WIDTH = LIBRARY.default;
/** The widest the sidebar grows in a narrow window; in a wider one, half the window. */
export const SIDEBAR_WIDEST_FLOOR = LIBRARY.max;
/** The share of the window the sidebar may take. */
export const SIDEBAR_WINDOW_SHARE = 0.5;
/** An arrow key on the sash moves the edge this far. */
export const SIDEBAR_KEY_STEP = 16;

/** The widest the sidebar grows in a window `windowWidth` px wide: half of it, at least 360 px. */
export function sidebarMaxWidth(windowWidth: number): number {
  const half = Number.isFinite(windowWidth)
    ? Math.floor(windowWidth * SIDEBAR_WINDOW_SHARE)
    : 0;
  return Math.max(SIDEBAR_WIDEST_FLOOR, half);
}

/** `px` held within `[240, max]`. */
export function clampSidebarWidth(px: number, max: number): number {
  return Math.min(max, Math.max(SIDEBAR_MIN_WIDTH, px));
}

/**
 * What the shell shows for the sash: whether the sidebar is open (else the icon rail), and the
 * sidebar's width (kept while the rail shows, so the sidebar comes back at it).
 */
export interface SashView {
  open: boolean;
  width: number;
}

/** Where a drag began: the sidebar's width then, and the widest it may grow in this window. */
export interface SashStart {
  width: number;
  max: number;
}

/**
 * What a drag whose pointer asks for `px` shows, live and on release alike: below 240 px the
 * rail shows and dragged back out the sidebar returns; otherwise the width, held to the widest.
 */
export function sashView(px: number, start: SashStart): SashView {
  // Decide on the whole pixel the sidebar is drawn and stored at: a fraction just below a
  // threshold would otherwise be kept as a width that rounds up to the threshold itself.
  const whole = Math.round(px);
  if (whole < SIDEBAR_MIN_WIDTH) return { open: false, width: start.width };
  return { open: true, width: clampSidebarWidth(whole, start.max) };
}

export const sameSashView = (a: SashView, b: SashView): boolean =>
  a.open === b.open && a.width === b.width;

/** A press that moves less than this is a click on the sash, not a drag. */
export const SASH_CLICK_SLOP = 3;

/**
 * What a key on the focused sash does, or `null` when it is none of the sash's keys. Arrows
 * move the edge by 16 px inside the bounds (they never collapse: a keyboard user would pass the
 * threshold without noticing); Home collapses to the rail; End makes the sidebar its widest (the
 * window splitter pattern). A key that would not change anything does nothing.
 */
export function sashKey(key: string, start: SashStart): SashView | null {
  const { width, max } = start;
  if (key === "Home") return { open: false, width };
  let next: number;
  if (key === "End") next = max;
  else if (key === "ArrowLeft" || key === "ArrowRight")
    next = clampSidebarWidth(
      width + (key === "ArrowRight" ? SIDEBAR_KEY_STEP : -SIDEBAR_KEY_STEP),
      max,
    );
  else return null;
  return next === width ? null : { open: true, width: next };
}

/**
 * A committed width, held to the bounds; a value that is not a number is the default.
 */
export function restoreSidebarWidth(stored: unknown, max: number): number {
  if (typeof stored !== "number" || !Number.isFinite(stored))
    return SIDEBAR_DEFAULT_WIDTH;
  return clampSidebarWidth(Math.round(stored), max);
}
