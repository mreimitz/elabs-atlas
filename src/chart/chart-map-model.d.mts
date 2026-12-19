import type { Chart } from "../spec/chart-source.mjs";
import type { SheetWidth } from "./chart-sheet-model.mjs";

/** DG-566: one data row of a filled map, every text written. */
export interface MapRow {
  /** Its place in the data. */
  row: number;
  /** The place column's value: a region's code or name. */
  place: string | number;
  name: string;
  value: number | null;
  valueText: string;
  symbol: number | null;
  symbolText: string;
  setApart: boolean;
}

export interface MapDrawing {
  /** `world` or a country's code: the border layer the map is drawn on. */
  layer: string;
  edition: number;
  size: SheetWidth;
  scale:
    | { type: "continuous" }
    | { type: "stepped"; steps: number }
    | { type: "stepped"; method: "custom"; breaks: number[] };
  legend: { title: string; position: "below" | "bottom-left" };
  labels: boolean;
  inset: boolean;
  fit: "data" | "all";
  /** The places a walkthrough step sets apart, which the map is framed on; null: no zoom. */
  zoomTo: (string | number)[] | null;
  symbols: { label: string } | null;
  valueLabel: string;
  rows: MapRow[];
  notes: { id: string; place: string | number; text: string }[];
  /** What the frame says while the map's borders are not served. */
  unavailable: string;
  /** The line under every map naming its borders: `{source}` and `{viewpoint}` from the layer. */
  borderSource: string;
  /** The key's name for the stripes on what the emphasis sets apart. */
  apartLabel: string;
  description: string;
}

export function mapDrawing(
  chart: Chart,
  options?: { size?: SheetWidth; step?: string | null },
): MapDrawing;
export function mapRowValues(chart: Chart): (string | number | null)[];
