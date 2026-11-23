/**
 * DG-381: the story panel's width (RS-34 section 3.6). The panel beside the slides starts at the
 * published inspector panel's width (18rem, 288 px) and its left edge widens it up to half the
 * window, never narrower than it started. The width a person leaves is theirs, kept in this
 * browser (`localStorage`) across scenes and reloads; never the story's. Read and write are
 * guarded: blocked or broken storage keeps the panel at its starting width and changes nothing.
 *
 * Pure apart from storage, so the arithmetic is testable without a DOM.
 */
import { SIDEBAR_KEY_STEP } from "../shell/sidebar-width";

/** Today's width: the published `InspectorPanel`'s default (18rem). */
export const STORY_PANEL_MIN_WIDTH = 288;
/** The share of the window the panel may take. */
export const STORY_PANEL_WINDOW_SHARE = 0.5;
/** An arrow key on the edge moves it as far as the sidebar's does. */
export const STORY_PANEL_KEY_STEP = SIDEBAR_KEY_STEP;
/** Where the width is kept, per browser. */
export const STORY_PANEL_WIDTH_KEY = "atlas.story-panel.width.v1";

/** The widest the panel grows in a window `windowWidth` px wide: half of it, never below its start. */
export function storyPanelMaxWidth(windowWidth: number): number {
  const half = Number.isFinite(windowWidth)
    ? Math.floor(windowWidth * STORY_PANEL_WINDOW_SHARE)
    : 0;
  return Math.max(STORY_PANEL_MIN_WIDTH, half);
}

/** `px` as a whole pixel within `[288, max]`. */
export function clampStoryPanelWidth(px: number, max: number): number {
  return Math.min(max, Math.max(STORY_PANEL_MIN_WIDTH, Math.round(px)));
}

/**
 * What a key on the focused edge leaves, or null when it is none of the edge's keys or changes
 * nothing. The edge is on the panel's left, so Left widens and Right narrows, by 16 px; Home
 * makes the panel its narrowest (today's width) and End its widest (the window splitter pattern).
 */
export function storyPanelKey(
  key: string,
  { width, max }: { width: number; max: number },
): number | null {
  let next: number;
  if (key === "Home") next = STORY_PANEL_MIN_WIDTH;
  else if (key === "End") next = max;
  else if (key === "ArrowLeft") next = width + STORY_PANEL_KEY_STEP;
  else if (key === "ArrowRight") next = width - STORY_PANEL_KEY_STEP;
  else return null;
  next = clampStoryPanelWidth(next, max);
  return next === width ? null : next;
}

/**
 * The width a drag whose pointer moved `dx` px to the right shows: the edge follows the pointer,
 * so moving left widens.
 */
export function storyPanelDragWidth(
  start: number,
  dx: number,
  max: number,
): number {
  return clampStoryPanelWidth(start - dx, max);
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The kept width, or null when none is kept or what is kept is not a width. */
export function readStoryPanelWidth(): number | null {
  try {
    const raw = storage()?.getItem(STORY_PANEL_WIDTH_KEY);
    if (raw == null) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= STORY_PANEL_MIN_WIDTH
      ? Math.round(value)
      : null;
  } catch {
    return null;
  }
}

/** Keeps `px` for this browser; a refusing storage keeps nothing. */
export function saveStoryPanelWidth(px: number): void {
  try {
    storage()?.setItem(STORY_PANEL_WIDTH_KEY, String(Math.round(px)));
  } catch {
    // Blocked storage: the width lasts this page load only.
  }
}
