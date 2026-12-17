/** Types of chart-scale.mjs: the drawing of a scale (DG-557). */
import type { Chart, ChartCell } from "../spec/chart-source.mjs";
import type { ChartSheetModel, SheetPanel } from "./chart-sheet-model.mjs";

export interface ScaleSegment {
  key: string;
  name: string;
  from: number;
  to: number;
  /** "0 % – 100 %", for the key under the bar. */
  range: string;
  hatched: boolean;
  /** `positive`, `warning`, `negative`, `neutral` or the number of a chart colour. */
  tone: string;
  fill: string;
  /** Readable on `fill`. */
  ink: string;
}
export interface ScalePoint {
  id: string;
  at: number;
  label: string;
  /** The value as written; null when the label says it already. */
  value: string | null;
  /** Drawn as the thick bar where the scale ends. */
  limit: boolean;
  said: string;
}
export interface ScaleBracket {
  id: string;
  from: number;
  to: number;
  label: string;
  said: string;
}
export interface ScaleDrawing {
  segments: ScaleSegment[];
  domain: [number, number];
  /** The value the axis is shortened after; null for a plain axis. */
  shortened: number | null;
  points: ScalePoint[];
  brackets: ScaleBracket[];
  ticks: { at: number; text: string }[];
  /** What is written when no row is a segment; null otherwise. */
  empty: string | null;
  description: string;
}
/** A line of text: its middle and its baseline, in pixels. */
export interface ScaleText {
  text: string;
  part: "label" | "value" | "tick";
  size: number;
  x: number;
  y: number;
}
/** A box in pixels; `near` and `far` are counted from the bar. */
export interface ScaleBox {
  left: number;
  right: number;
  near: number;
  far: number;
}
export interface ScaleLayout {
  width: number;
  height: number;
  /** The top and the bottom of the bar. */
  top: number;
  bottom: number;
  breakAt: number | null;
  segments: (ScaleSegment & {
    left: number;
    right: number;
    lines: { text: string; x: number; y: number }[];
  })[];
  points: (ScalePoint & {
    x: number;
    /** Where the line from the label to the bar begins. */
    from: number;
    box: ScaleBox;
    lines: ScaleText[];
  })[];
  brackets: (ScaleBracket & {
    left: number;
    right: number;
    /** The height of the bracket's line. */
    y: number;
    box: ScaleBox;
    lines: ScaleText[];
  })[];
  ticks: { at: number; x: number; to: number; lines: ScaleText[] }[];
  /** The segments whose name stands in the key under the axis. */
  keyed: string[];
}
export declare const SCALE_BAR_HEIGHT: number;
export declare function scaleRows(chart: Chart): {
  segments: {
    index: number;
    name: ChartCell;
    from: number;
    to: number;
    tone: ChartCell;
    hatched: boolean;
  }[];
  /** The rows that are no segment: without both values, or ending where they start or before. */
  left: number;
};
export declare function scaleDrawing(
  chart: Chart,
  marks: SheetPanel["marks"],
  values: Pick<
    ChartSheetModel["plot"],
    "unit" | "decimals" | "format" | "language"
  >,
): ScaleDrawing;
export declare function scalePosition(
  drawing: Pick<ScaleDrawing, "domain" | "shortened">,
  width: number,
): (value: number) => number;
export declare function scaleLayout(
  drawing: ScaleDrawing,
  width: number,
): ScaleLayout;
