/** The centred Web reader frame (owner decision 2026-12-04). Navigation belongs to
 * the shared right inspector, outside this container. Notes stay in flow; prose and wider
 * figures share one centre, with at least 20 px gutters. web-grid.css draws the same tracks. */
export const FRAME = {
  text: 632,
  wide: 928,
  gutter: 20,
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

/** Navigation and notes never reserve columns inside the reading canvas. */
export const hasRail = (_pane: number): boolean => false;
export const hasLane = (_pane: number): boolean => false;

/** Track edges, measured from the document canvas after visible panels have taken space. */
export function resolveFrame(pane: number): ReaderFrame {
  const available = Math.max(0, pane - 2 * FRAME.gutter);
  const text = Math.min(FRAME.text, available);
  const wide = Math.min(FRAME.wide, available);
  const textStart = (pane - text) / 2;
  const wideStart = (pane - wide) / 2;
  return {
    pane,
    rail: false,
    lane: false,
    textStart,
    textEnd: textStart + text,
    laneStart: null,
    laneEnd: null,
    wideStart,
    wideEnd: wideStart + wide,
    text,
    laneWidth: 0,
    wide,
  };
}
