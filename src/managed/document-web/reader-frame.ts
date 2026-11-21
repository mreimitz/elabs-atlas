/**
 * DG-372 (RS-33 contract 1, "the frame"): where the Web reader's tracks are for a container of a
 * given width. All values are CSS pixels of the Web presentation's inline-size container
 * (`atlas-web`). `web-grid.css` draws the same frame with container queries and grid templates;
 * `scripts/tests/web-reader-frame.test.mjs` resolves that stylesheet's tracks and proves they equal
 * `resolveFrame` at every width, and that `resolveFrame` equals
 * `tests/fixtures/document-reader/frame/tracks.cases.json`.
 *
 * - The rail (248) is a column of the reader's grid from a 1040 px container; it stays empty
 *   until the outline rail ships (DG-375). It is never a margin on the prose (spike F4).
 * - The text track is `min(608, area - gutters)`, where the area is the container minus the rail.
 * - The lane (280, at least 200) is present when the area is at least 960 px, 40 px after the
 *   text; the margin track of the role table (`role-tracks.ts`) exists only then.
 * - Wide runs from the text's start across the gap and the lane; without a lane it is
 *   `min(928, area - gutters)`, extending past the text's end. Body and wide share one start line.
 * - Full is the document area, start to end, never under the rail.
 * - Gutters are 48 at the start and 40 at the end, 20 and 20 when the area is below 760 px.
 * - With the rail hidden the block (gutters and wide track) is centred in the container, on a
 *   whole pixel (the stylesheet rounds the same way).
 */
export const FRAME = {
  rail: 248,
  railFrom: 1040,
  text: 608,
  gap: 40,
  lane: 280,
  laneMin: 200,
  laneFrom: 960,
  gutterStart: 48,
  gutterEnd: 40,
  gutterNarrow: 20,
  narrowBelow: 760,
} as const;

/** The edges of one container's tracks, measured from the container's start. */
export interface ReaderFrame {
  pane: number;
  rail: boolean;
  lane: boolean;
  textStart: number;
  textEnd: number;
  laneStart: number | null;
  laneEnd: number | null;
  wideStart: number;
  wideEnd: number;
  text: number;
  laneWidth: number;
  wide: number;
}

/** Whether a container `pane` px wide draws the rail column. */
export const hasRail = (pane: number): boolean => pane >= FRAME.railFrom;

/** Whether a container `pane` px wide has a lane, and so a margin track. */
export const hasLane = (pane: number): boolean =>
  pane - (hasRail(pane) ? FRAME.rail : 0) >= FRAME.laneFrom;

/** Where the tracks are for a container `pane` px wide. */
export function resolveFrame(pane: number): ReaderFrame {
  const F = FRAME;
  const rail = hasRail(pane);
  const area = pane - (rail ? F.rail : 0);
  const narrow = area < F.narrowBelow;
  const start = narrow ? F.gutterNarrow : F.gutterStart;
  const end = narrow ? F.gutterNarrow : F.gutterEnd;
  const lane = hasLane(pane);
  const text = Math.min(F.text, area - start - end);
  const laneWidth = lane
    ? Math.max(F.laneMin, Math.min(F.lane, area - start - F.text - F.gap - end))
    : 0;
  const wide = lane
    ? text + F.gap + laneWidth
    : Math.min(F.text + F.gap + F.lane, area - start - end);
  const block = start + wide + end;
  const offset =
    (rail ? F.rail : Math.max(0, Math.floor((area - block) / 2))) + start;
  return {
    pane,
    rail,
    lane,
    textStart: offset,
    textEnd: offset + text,
    laneStart: lane ? offset + text + F.gap : null,
    laneEnd: lane ? offset + text + F.gap + laneWidth : null,
    wideStart: offset,
    wideEnd: offset + wide,
    text,
    laneWidth,
    wide,
  };
}
