import type { MarkPatch } from "./chart-edit.mjs";

/** Where a drawing put its values, in pixels from the plot's upper left corner. */
export interface PlotGeometry {
  width: number;
  height: number;
  /** The x values run down the plot (lying bars). */
  lying: boolean;
  type: "date" | "number" | "text";
  /** The x values drawn, in their order, and the middle of each along their axis. */
  values: readonly (string | number)[];
  positions: readonly number[];
  /** The width of one x value's band; 0 where the values are points on a line. */
  band: number;
  /** Two places of the value axis; null when the drawing has none (a stream). */
  value: {
    low: { value: number; px: number };
    high: { value: number; px: number };
    scale: "linear" | "log" | "sqrt";
  } | null;
  /** The series drawn as lines: a point per x value, null where one is missing. */
  series: readonly {
    key: string;
    line: readonly (readonly [number, number] | null)[];
  }[];
}

export interface PlotPoint {
  x: number;
  y: number;
}
export interface PlotBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
/** The part of a mark that is dragged. */
/** DG-563: `tick`, one tick of a target, which sets its row's cell. */
export type MarkPart = "value" | "from" | "to" | "point" | "text" | "tick";
export interface RangeLike {
  id: string;
  axis: "x" | "y";
  from: string | number;
  to: string | number;
}
export type PlotMark =
  | { kind: "reference-line"; id: string; value: number }
  | ({ kind: "range" } & RangeLike)
  | { kind: "note"; id: string }
  | {
      kind: "target";
      id: string;
      /** One tick: its x value, its value and the row of the data it is read from. */
      x: string | number;
      value: number;
      row: number;
    };

export function nearestIndex(positions: readonly number[], px: number): number;
export function axesOf(
  geometry: PlotGeometry,
  point: PlotPoint,
): { along: number; value: number };
export function pixelOfValue(
  geometry: PlotGeometry,
  value: number,
): number | null;
export function roundToSpan(
  value: number,
  span: number,
  fine?: boolean,
): number;
export function valueAtPixel(
  geometry: PlotGeometry,
  px: number,
  fine?: boolean,
): number | null;
export function dataXAtPixel(
  geometry: PlotGeometry,
  px: number,
): string | number | null;
export function xAtPixel(
  geometry: PlotGeometry,
  px: number,
): string | number | null;
export function pixelOfX(
  geometry: PlotGeometry,
  x: string | number,
): number | null;
export function seriesAt(
  geometry: PlotGeometry,
  point: PlotPoint,
  reach?: number,
): string | null;
export function seriesEnd(
  geometry: PlotGeometry,
  key: string,
): readonly [number, number] | null;
export function pointAt(
  geometry: PlotGeometry,
  point: PlotPoint,
): { x: string | number; series: string } | null;
export function rangeEdges(
  geometry: PlotGeometry,
  range: Omit<RangeLike, "id">,
): { from: number; to: number } | null;
export function standsUpright(geometry: PlotGeometry, axis: "x" | "y"): boolean;
export function markBox(geometry: PlotGeometry, mark: PlotMark): PlotBox | null;
export function rangeAt(
  geometry: PlotGeometry,
  ranges: readonly RangeLike[],
  point: PlotPoint,
): string | null;
export function dragPatch(
  geometry: PlotGeometry,
  mark: PlotMark,
  part: MarkPart,
  point: PlotPoint,
): MarkPatch | null;
/** The fields `addMark` gets for a mark added where the pointer is; null: no place for it. */
export function markFieldsAt(
  geometry: PlotGeometry,
  kind: "reference-line" | "range" | "note",
  point: PlotPoint,
): MarkPatch | null;
export function wrapText(text: string, chars: number, max: number): string[];
export interface NotePlace {
  lines: string[];
  anchor: "start" | "end";
  x: number;
  /** The baseline of the first line; each further one is 13 px lower. */
  first: number;
  box: PlotBox;
  /** From the text to the ring round its point, when the text stands away from it. */
  connector: { x1: number; y1: number; x2: number; y2: number } | null;
}
export function notePlace(
  text: string,
  point: PlotPoint,
  middle: PlotPoint | null,
  width: number,
  height: number,
): NotePlace;
