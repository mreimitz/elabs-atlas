/**
 * DG-284 (RS-24 §3, "Tab strip"): how wide each open tab is, and which tabs the strip shows.
 * Pure and React-free; `doc-tabs.tsx` measures the titles and the room and draws the result.
 *
 * A document tab starts at its measured title plus the tab's chrome (icon, padding and the
 * reserved close target), bounded to 144–280 px; the active tab may grow to 360 px. Short of
 * room, inactive tabs shrink to 120 px and the active one to 180 px; only then do tabs leave
 * the strip for the overflow menu, whose measured width is reserved first. Room left over goes
 * to the truncated tabs, the active one first. Home is pinned at 80 px. The order never
 * changes: the strip shows a contiguous window of the open tabs, kept where it was unless the
 * active tab would fall outside it.
 *
 * Below 640 px of strip (`TAB_PHONE_BELOW`) the strip shows the active tab alone with a
 * "Tabs · N" switcher (`doc-tabs.tsx`).
 */

export const TAB_HOME_PX = 80;
export const TAB_MIN_PX = 144;
export const TAB_MAX_PX = 280;
export const TAB_ACTIVE_MAX_PX = 360;
export const TAB_SHRUNK_PX = 120;
export const TAB_ACTIVE_SHRUNK_PX = 180;
/**
 * Icon, padding and the 32 px close target around a title (RS-24: "plus 56px", with the 14 px
 * icon; 12 px since GitHub issue 1, owner 2026-11-19).
 */
export const TAB_CHROME_PX = 54;
/** The same with a 44 px touch close target. */
export const TAB_TOUCH_CHROME_PX = 66;
/** Below this strip width the phone switcher replaces the strip. */
export const TAB_PHONE_BELOW = 640;

export interface TabMeasure {
  /** The title's drawn width in px (text only). */
  titlePx: number;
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
  /** Chrome around a title: `TAB_CHROME_PX`, or `TAB_TOUCH_CHROME_PX` on touch. */
  chromePx?: number;
}

export interface TabAllocation {
  /** First shown tab. */
  start: number;
  /** Widths of the shown tabs, in order from `start`. */
  widths: number[];
  /** Some tabs are in the overflow menu. */
  overflow: boolean;
}

function preferred(tab: TabMeasure, active: boolean, chrome: number): number {
  if (tab.home) return TAB_HOME_PX;
  const natural = Math.ceil(tab.titlePx) + chrome;
  return Math.min(
    active ? TAB_ACTIVE_MAX_PX : TAB_MAX_PX,
    Math.max(TAB_MIN_PX, natural),
  );
}

function least(tab: TabMeasure, active: boolean, wanted: number): number {
  if (tab.home) return TAB_HOME_PX;
  return Math.min(wanted, active ? TAB_ACTIVE_SHRUNK_PX : TAB_SHRUNK_PX);
}

const sum = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);

/**
 * Give `room` beyond the least widths back to the tabs that were shrunk: the active one first
 * up to its preferred width, then the others evenly (each up to its own preferred width).
 */
function grow(
  mins: readonly number[],
  prefs: readonly number[],
  room: number,
  active: number,
): number[] {
  const widths = [...mins];
  let left = Math.max(0, room);
  if (active >= 0 && active < widths.length) {
    const give = Math.min(left, prefs[active]! - widths[active]!);
    widths[active] = widths[active]! + give;
    left -= give;
  }
  // Even shares, repeated while some tabs are capped before their share is used.
  for (let round = 0; round < widths.length && left > 0.5; round += 1) {
    const open = widths
      .map((width, index) => (width < prefs[index]! ? index : -1))
      .filter((index) => index >= 0);
    if (open.length === 0) break;
    const share = left / open.length;
    for (const index of open) {
      const give = Math.min(share, prefs[index]! - widths[index]!);
      widths[index] = widths[index]! + give;
      left -= give;
    }
  }
  return widths.map((width) => Math.floor(width));
}

/** The shown window of tabs and each one's width (see the module comment). */
export function allocateTabs(request: TabRequest): TabAllocation {
  const { tabs, active, available, overflowPx } = request;
  const chrome = request.chromePx ?? TAB_CHROME_PX;
  if (tabs.length === 0) return { start: 0, widths: [], overflow: false };
  const prefs = tabs.map((tab, index) =>
    preferred(tab, index === active, chrome),
  );
  const mins = tabs.map((tab, index) =>
    least(tab, index === active, prefs[index]!),
  );
  if (sum(prefs) <= available)
    return { start: 0, widths: prefs.map(Math.floor), overflow: false };
  if (sum(mins) <= available)
    return {
      start: 0,
      widths: grow(mins, prefs, available - sum(mins), active),
      overflow: false,
    };

  // Overflow: a contiguous window at its least widths, beside the reserved overflow control.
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
  const windowMins = mins.slice(start, end);
  const windowPrefs = prefs.slice(start, end);
  const localActive = active >= start && active < end ? active - start : -1;
  const widths = fits(start, end)
    ? grow(windowMins, windowPrefs, room - sum(windowMins), localActive)
    : // Not even the active tab fits at its least: it takes what room there is.
      windowMins.map((width) =>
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
