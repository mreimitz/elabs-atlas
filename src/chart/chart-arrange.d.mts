/** Types of chart-arrange.mjs: arranging the parts of a drawn chart on the chart (DG-562). */
import type { PartHeight, PartWidth } from "../spec/chart-schema.mjs";
import type { Chart, ChartPart } from "../spec/chart-source.mjs";
import type { NewPartKind } from "./chart-edit.mjs";

export { partRows, rowHeight } from "../spec/chart-schema.mjs";
export declare const NEW_PART_KINDS: readonly NewPartKind[];
export declare const NEW_PART_WIDTHS: Readonly<
  Record<NewPartKind, { row: PartWidth; beside: PartWidth }>
>;

/** A row of its own above row `row`, or in row `row` before its part number `at`. */
export type PartPlace =
  { kind: "row"; row: number } | { kind: "beside"; row: number; at: number };
/** The widths of two neighbours of a row. */
export interface PartSplit {
  left: PartWidth;
  right: PartWidth;
}
/** One row of parts as drawn, in pixels of the window. */
export interface RowBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
  parts: readonly { id: string; left: number; right: number }[];
}

export declare function places(parts: readonly ChartPart[]): PartPlace[];
export declare function landPart(
  parts: readonly ChartPart[],
  place: PartPlace,
  part: ChartPart,
): ChartPart[] | null;
export declare function movePlaces(
  parts: readonly ChartPart[],
  id: string,
): PartPlace[];
export declare function stepPlace(
  parts: readonly ChartPart[],
  id: string,
  from: PartPlace | null,
  by: -1 | 1,
): PartPlace | null;
export declare function placeAt(
  offered: readonly PartPlace[],
  boxes: readonly RowBox[],
  point: { x: number; y: number },
  id: string,
  gap?: { row: number; column: number },
): PartPlace | null;
export declare function addPlaces(
  chart: Chart,
): { place: PartPlace; kinds: NewPartKind[] }[];
export declare function addedParts(
  chart: Chart,
  place: PartPlace,
  kind: NewPartKind,
): { parts: ChartPart[]; id: string } | null;
export declare function addRefusal(chart: Chart): string | null;
export declare function splits(
  parts: readonly ChartPart[],
  id: string,
): PartSplit[];
export declare function splitParts(
  parts: readonly ChartPart[],
  id: string,
  split: PartSplit,
): ChartPart[];
export declare function snapSplit(
  offered: readonly PartSplit[],
  wanted: number,
): PartSplit;
export declare function heightParts(
  parts: readonly ChartPart[],
  id: string,
  height: PartHeight,
): ChartPart[];
export declare function snapHeight(from: PartHeight, steps: number): PartHeight;
