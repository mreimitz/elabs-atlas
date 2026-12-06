/**
 * DG-374 (RS-33 contract 2, "figures"): the figure rules of the Web presentation as plain
 * functions, ported from the contract's reference (`scripts/spikes/rs33/fixtures/gen.mjs`) and
 * proved against its cases (`tests/fixtures/document-reader/figures/`,
 * `scripts/tests/web-figure-rules.test.mjs`).
 *
 * - `sizeFigure`: the size class (lane, body) and drawn size of a figure whose author wrote
 *   no `width`, `align` or `crop`. Never above natural size; at most 70 percent of the viewport's
 *   height, never less than 320 px; centred on its track (`inset`). DG-568 (owner decision
 *   2026-12-06): a figure wider than the text track no longer takes the wide track; it is scaled
 *   down to the text track's width, its edges on the paragraph edges, and the lightbox shows it
 *   large.
 * - `reserveFigure`: the box a figure keeps before it is drawn: its known size (in memory or
 *   remembered, `figure-size-memory.ts`), else a default ratio by directive on the text track.
 * - `numberFigures`: "Figure N" in document order; a decorative image gets none, a gallery one
 *   number with lettered items, a story of several steps one number per step.
 * - `laneGroups`: which body blocks a margin block stands beside (section 4).
 *
 * Every value is in CSS pixels of the Web container (`atlas-web`); `frame` is `resolveFrame`'s.
 */
import type { ReaderFrame } from "./reader-frame";

export const FIGURE = {
  /** Width / height at or below this is tall. */
  tallRatio: 0.8,
  /** A tall figure up to the lane's width plus this goes to the lane. */
  laneSlack: 40,
  /** The share of the viewport's height a figure may take. */
  heightShare: 0.7,
  /** The height cap is never below this. */
  minCap: 320,
} as const;

/** The directives a reserved box knows a default shape for, width / height. */
export const DEFAULT_RATIO = {
  diagram: 16 / 9,
  story: 16 / 9,
  element: 4 / 3,
  chart: 16 / 9,
  image: 3 / 2,
} as const;

export type FigureDirective = keyof typeof DEFAULT_RATIO;

/** The track a figure's size earns (`data-size` on its block). DG-568: never the wide track. */
export type FigureTrack = "margin" | "body";

export interface FigureSize {
  width: number;
  height: number;
}

export interface SizedFigure {
  track: FigureTrack;
  drawnWidth: number;
  drawnHeight: number;
  /** From the track's start to the picture's, centred. */
  inset: number;
  /** The height cap, not the track's width, set the size. */
  capped: boolean;
}

/** The tallest a figure is drawn in a viewport `viewportHeight` high. */
export const heightCap = (viewportHeight: number): number =>
  Math.max(FIGURE.minCap, Math.round(FIGURE.heightShare * viewportHeight));

type Frame = Pick<ReaderFrame, "lane" | "laneWidth" | "text">;

/** The size class of a figure whose author wrote no width, align or crop. Never upscales. */
export function sizeFigure(
  { width, height }: FigureSize,
  frame: Frame,
  viewportHeight: number,
): SizedFigure {
  const cap = heightCap(viewportHeight);
  const tall = width / height <= FIGURE.tallRatio;
  let track: FigureTrack;
  let room: number;
  if (frame.lane && tall && width <= frame.laneWidth + FIGURE.laneSlack) {
    track = "margin";
    room = frame.laneWidth;
  } else {
    track = "body";
    room = frame.text;
  }
  const scale = Math.min(1, room / width, cap / height);
  const drawnWidth = Math.round(width * scale);
  const drawnHeight = Math.round(height * scale);
  return {
    track,
    drawnWidth,
    drawnHeight,
    inset: Math.floor((room - drawnWidth) / 2),
    capped: cap / height < Math.min(1, room / width),
  };
}

export interface ReservedFigure {
  source: "known" | "default";
  track: FigureTrack;
  width: number;
  height: number;
}

/** The box a figure keeps before it is drawn. `known`: the size in memory or remembered. */
export function reserveFigure(
  {
    directive,
    known,
  }: { directive: string; known: FigureSize | null | undefined },
  frame: Frame,
  viewportHeight: number,
): ReservedFigure {
  const ratio =
    DEFAULT_RATIO[directive as FigureDirective] ?? DEFAULT_RATIO.diagram;
  const assumed = known ?? {
    width: frame.text,
    height: Math.round(frame.text / ratio),
  };
  const sized = sizeFigure(assumed, frame, viewportHeight);
  return {
    source: known ? "known" : "default",
    track: sized.track,
    width: sized.drawnWidth,
    height: sized.drawnHeight,
  };
}

/** One figure as numbering reads it, in document order. */
export interface NumberedItem {
  directive: string;
  caption?: string | null;
  title?: string | null;
  /** A story: how many steps it draws. */
  steps?: number;
  /** A gallery: how many items it holds. */
  count?: number;
}

export interface FigureLabel {
  /** "Figure 3", "Figures 4 to 5", or none for a decorative image. */
  label: string | null;
  /** A gallery's items ("Figure 3a") or a story's steps ("Figure 4"), each in order. */
  each?: string[];
}

export const FIGURE_NUMBER_LABELS = {
  one: (n: number) => `Figure ${n}`,
  range: (first: number, last: number) => `Figures ${first} to ${last}`,
  lettered: (n: number, i: number) =>
    `Figure ${n}${String.fromCharCode(97 + i)}`,
} as const;

/** Figure labels in document order. */
export function numberFigures(items: readonly NumberedItem[]): FigureLabel[] {
  const L = FIGURE_NUMBER_LABELS;
  let n = 0;
  return items.map((item) => {
    if (item.directive === "image" && !item.caption && !item.title)
      return { label: null };
    const steps = item.steps ?? 1;
    if (item.directive === "story" && steps > 1) {
      const first = n + 1;
      n += steps;
      return {
        label: L.range(first, n),
        each: Array.from({ length: steps }, (_, i) => L.one(first + i)),
      };
    }
    n += 1;
    if (item.directive === "gallery")
      return {
        label: L.one(n),
        each: Array.from({ length: item.count ?? 0 }, (_, i) =>
          L.lettered(n, i),
        ),
      };
    return { label: L.one(n) };
  });
}

/** One block as lane grouping reads it, in document order. */
export interface LaneBlock {
  id: string;
  /** The block's track where the frame has a lane (`margin`, `body`, `wide`, `full`, …). */
  track: string;
  heading?: boolean;
}

export interface LaneGroup {
  /** The margin blocks, stacked in the lane. */
  lane: string[];
  /** The body blocks they stand beside, from the anchor on. */
  body: string[];
}

/**
 * Lane groups: which body blocks a margin block stands beside. A heading or a breakout (any
 * track but body and margin) is a boundary. A margin block anchors to the body block before it;
 * with none since the last boundary it waits for the next body block; a boundary first sends it
 * back to the body track (`fallback`). A group runs from its anchor to the next boundary or the
 * next anchor; two margin blocks on one anchor stack in the lane.
 */
export function laneGroups(blocks: readonly LaneBlock[]): {
  groups: LaneGroup[];
  fallback: string[];
} {
  const groups: LaneGroup[] = [];
  const fallback: string[] = [];
  // `at.open`: the group the next body block joins (a holder, so closures keep its type).
  const at: { run: string[]; open: LaneGroup | null; waiting: string[] } = {
    run: [],
    open: null,
    waiting: [],
  };
  const boundary = () => {
    fallback.push(...at.waiting);
    at.waiting = [];
    at.run = [];
    at.open = null;
  };
  for (const block of blocks) {
    if (block.track === "margin") {
      const anchor = at.run.at(-1);
      const open = at.open;
      if (anchor === undefined) at.waiting.push(block.id);
      else if (open && open.body.length === 1 && open.body[0] === anchor)
        open.lane.push(block.id);
      else {
        if (open) open.body.pop();
        at.open = { lane: [block.id], body: [anchor] };
        groups.push(at.open);
      }
    } else if (block.heading || block.track !== "body") boundary();
    else {
      at.run.push(block.id);
      if (at.waiting.length) {
        at.open = { lane: at.waiting, body: [block.id] };
        groups.push(at.open);
        at.waiting = [];
      } else if (at.open) at.open.body.push(block.id);
    }
  }
  fallback.push(...at.waiting);
  return { groups: groups.filter((g) => g.body.length > 0), fallback };
}
