/** Types of chart-map.mjs: the map of a chart of form filled-map (DG-566). */
export type MapScale = "steps" | "continuous";
export type MapLabels = "auto" | "off";
export type MapInset = "off" | "locator";
export type MapFit = "data" | "all";

/** A normalized map. */
export interface ChartMap {
  /** `world` or a country's ISO 3166-1 alpha-3 code. */
  layer: string;
  edition: number;
  scale: MapScale;
  /** Classes of a stepped scale; null on a continuous one. */
  steps: number | null;
  /** A stepped scale's own bounds, ascending; null: even steps. */
  breaks: number[] | null;
  /** The number column that sizes a circle on each region; null: none. */
  symbols: string | null;
  labels: MapLabels;
  inset: MapInset;
  fit: MapFit;
}

export declare const MAP_FORM: "filled-map";
export declare const MAP_EDITION: number;
export declare const MAP_BORDERS_SHIPPED: boolean;
export declare const MAP_LATER: string;
export declare const MAP_SCALES: readonly MapScale[];
export declare const MAP_LABELS: readonly MapLabels[];
export declare const MAP_INSETS: readonly MapInset[];
export declare const MAP_FITS: readonly MapFit[];
export declare const MAP_LIMITS: Readonly<{
  minSteps: number;
  maxSteps: number;
  defaultSteps: number;
  maxBreaks: number;
}>;
export declare const MAP_LAYER_PATTERN: RegExp;
export declare const MAP_FIELDS: readonly string[];

export declare function checkMap(
  report: unknown,
  map: unknown,
  segments: (string | number)[],
  context: { table: unknown; form: unknown },
  tools: unknown,
): void;
export declare function normalMap(map?: Record<string, unknown>): ChartMap;
export declare function plainMap(map: ChartMap): Record<string, unknown>;
export declare function keptMap(
  map: ChartMap,
  columns: Map<string, { type: string }>,
): ChartMap;
