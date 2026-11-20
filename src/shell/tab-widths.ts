/**
 * DG-284 (RS-24 §3, "Tab strip"): how wide each open tab is, and which tabs the strip shows.
 * Pure and React-free; `doc-tabs.tsx` measures the room and draws the result.
 *
 * Owner 2026-11-19: every document tab has one width, whatever its title or whether it is
 * shown — 160 px with room, a long title truncated (the hover card names it in full). Short of
 * room, all of them shrink together toward 120 px; only then do tabs leave the strip for the
 * overflow menu, whose width is reserved first. Home is pinned at 80 px. The order never
 * changes: the strip shows a contiguous window of the open tabs, kept where it was unless the
 * active tab would fall outside it.
 *
 * Below 640 px of strip (`TAB_PHONE_BELOW`) the strip shows the active tab alone with a
 * "Tabs · N" switcher (`doc-tabs.tsx`).
 */

export const TAB_HOME_PX = 80;
/** Every document tab's width with room (owner 2026-11-19). */
export const TAB_PX = 160;
/** The width every document tab shrinks to before tabs overflow. */
export const TAB_SHRUNK_PX = 120;
/** Below this strip width the phone switcher replaces the strip. */
export const TAB_PHONE_BELOW = 640;

export interface TabMeasure {
  /** The pinned Home tab: a fixed width, never shrunk. */
  home?: boolean;
}

export interface TabRequest {
  tabs: readonly TabMeasure[];
  /** Index of the shown tab, or -1 when none is shown. */
  active: number;
  /** The strip's room for tabs in px, with no overflow control in it. */
  available: number;
  /** The overflow control's width plus its gap, reserved once tabs overflow. */
  overflowPx: number;
  /** Where the window started last time (stable order: the window does not jump). */
  previousStart?: number;
}

export interface TabAllocation {
  /** First shown tab. */
  start: number;
  /** Widths of the shown tabs, in order from `start`. */
  widths: number[];
  /** Some tabs are in the overflow menu. */
  overflow: boolean;
}

const sum = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);

/**
 * The widths of `tabs` sharing `room`: Home at its own width, every document tab the same
 * width between `TAB_SHRUNK_PX` and `TAB_PX`.
 */
function share(tabs: readonly TabMeasure[], room: number): number[] {
  const homes = tabs.filter((tab) => tab.home).length;
  const documents = tabs.length - homes;
  const each =
    documents === 0
      ? TAB_PX
      : Math.floor((room - homes * TAB_HOME_PX) / documents);
  const width = Math.min(TAB_PX, Math.max(TAB_SHRUNK_PX, each));
  return tabs.map((tab) => (tab.home ? TAB_HOME_PX : width));
}

/** The shown window of tabs and each one's width (see the module comment). */
export function allocateTabs(request: TabRequest): TabAllocation {
  const { tabs, active, available, overflowPx } = request;
  if (tabs.length === 0) return { start: 0, widths: [], overflow: false };
  const mins = tabs.map((tab) => (tab.home ? TAB_HOME_PX : TAB_SHRUNK_PX));
  if (sum(mins) <= available)
    return { start: 0, widths: share(tabs, available), overflow: false };

  // Overflow: a contiguous window at the least width, beside the reserved overflow control.
  const room = available - overflowPx;
  const fits = (from: number, to: number) => sum(mins.slice(from, to)) <= room;
  const last = tabs.length;
  let start = Math.min(Math.max(0, request.previousStart ?? 0), last - 1);
  if (active >= 0 && active < start) start = active;
  let end = start + 1;
  while (end < last && fits(start, end + 1)) end += 1;
  if (active >= end) {
    // The active tab is past the window: end the window at it, reaching back as far as fits.
    end = active + 1;
    start = active;
    while (start > 0 && fits(start - 1, end)) start -= 1;
  } else {
    // After a close or a widening, fill the room from the left too (the window stays in place
    // otherwise).
    while (start > 0 && fits(start - 1, end)) start -= 1;
  }
  const window = tabs.slice(start, end);
  const widths = fits(start, end)
    ? share(window, room)
    : // Not even the active tab fits at its least: it takes what room there is.
      mins
        .slice(start, end)
        .map((width) =>
          Math.max(TAB_HOME_PX, Math.min(width, Math.floor(room))),
        );
  return { start, widths, overflow: true };
}

/**
 * The location line under a title in the phone switcher: shown only for titles that more than
 * one open tab carries (RS-24: "a second location line when names collide").
 */
export function collidingTitles(titles: readonly string[]): Set<string> {
  const seen = new Map<string, number>();
  for (const title of titles) {
    const key = title.trim().toLocaleLowerCase();
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return new Set(
    titles.filter(
      (title) => (seen.get(title.trim().toLocaleLowerCase()) ?? 0) > 1,
    ),
  );
}
