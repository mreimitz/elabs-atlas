import type { Chart } from "../spec/chart-source.mjs";
import type { DesignAxis } from "./chart-design-options.mjs";
import type { Vision } from "./chart-colour-vision.mjs";

/** How much a failed check matters, the most severe first. */
export type ChartCheckSeverity = "blocking" | "warning" | "hint";
export type ChartCheckGroup =
  "axis" | "form" | "source" | "screen-reader" | "colour" | "series" | "phone";
export type ChartCheckId =
  | "bars-from-zero"
  | "pie-negative"
  | "shares-negative"
  | "middle-negative"
  | "source-missing"
  | "screen-reader-description"
  | "colours-distinct"
  | "colours-colour-blind"
  | "too-many-series"
  | "pie-too-many-slices"
  | "scale-rows"
  | "tree-adds-up"
  | "links-drawn"
  | "line-unordered-categories"
  | "phone-categories"
  | "table-too-wide"
  | "map-rows-unmatched"
  | "phone-long-labels";

/** A section of the chart editor's inspector a route can open. */
export type ChartCheckSection = "form" | "panels" | "screen-readers" | "table";

/**
 * Where the fix is, as data: the editor's view, and in the Chart view one thing to select
 * (a sheet selection), one inspector section, or one drawing option (a `DESIGN_OPTIONS` id);
 * in the Data view the column to show.
 */
export type ChartCheckRoute =
  | {
      view: "chart";
      select: {
        kind: "headline" | "subheader" | "source" | "series" | "axis" | "part";
        /** The series' key, the axis, or the part's ID. */
        id?: string | DesignAxis;
      };
    }
  | { view: "chart"; section: ChartCheckSection }
  | { view: "chart"; setting: string }
  | { view: "data"; column?: string };

export interface ChartCheck {
  id: ChartCheckId;
  group: ChartCheckGroup;
  severity: ChartCheckSeverity;
  /** The check's short name, for a list of checks. */
  label: string;
  /** Which charts it reads, in words. */
  applies: string;
  /** Needs the theme's categorical colours (`checkChart`'s `palette`). */
  palette: boolean;
}

export interface ChartCheckResult {
  id: ChartCheckId;
  group: ChartCheckGroup;
  severity: ChartCheckSeverity;
  /** One plain sentence: what to fix and why it matters to a reader. */
  message: string;
  route: ChartCheckRoute;
  /** What the check found: the names, counts, limit or colour distance behind the message. */
  detail: {
    things?: [string, string];
    vision?: Vision;
    distance?: number;
    limit?: number;
    series?: number;
    slices?: number;
    /** Of a table on a phone, in pixels (DG-564). */
    width?: number;
    categories?: number | string[];
    label?: string;
    column?: string;
    setting?: string;
    /** The chart part the finding is about, when the chart's other parts do not share it. */
    part?: string;
    /** Rows a check found (scale, filled map). */
    rows?: number;
    /** DG-566: the renames that put a filled map's unmatched rows on it, by data row. */
    fixes?: { row: number; from: string; to: string }[];
    /** DG-565: each parent value that is not what its items make, by data row and period. */
    mismatches?: {
      row: number;
      name: string;
      period: string;
      own: number;
      made: number;
    }[];
  };
}

/** A check that applies to the chart but could not run, and why. */
export interface ChartCheckNotRun {
  id: ChartCheckId;
  reason: "no-palette" | "palette-unread" | "no-borders";
}

export const CHART_CHECK_SEVERITIES: readonly ChartCheckSeverity[];
export const CHART_CHECK_LIMITS: Readonly<{
  phoneCategories: number;
  labelLength: number;
  colourDistance: number;
  series: number;
  seriesWithEmphasis: number;
  pieSlices: number;
  phoneTableWidth: number;
}>;
export const CHART_CHECKS: readonly ChartCheck[];

export interface CheckChartOptions {
  /**
   * The theme's categorical chart colours in drawing order (`--chart-1`, `--chart-2`, ...),
   * resolved to colour values (hex, `oklch()`, `rgb()`, `hsl()`).
   */
  palette?: readonly string[];
  /** DG-566: how a filled map's rows matched its border layer (`mapRegionFindings`). */
  regions?: MapRegionFindings | null;
}

/** DG-566: a filled map's rows that name no region of its layer, with the names they may mean. */
export interface MapRegionFindings {
  unmatched: { row: number; value: string; suggestions: string[] }[];
}
export function mapRegionFindings(matching: {
  unmatched: readonly {
    rowIndex: number;
    value: unknown;
    suggestions: readonly unknown[];
  }[];
  ambiguous: readonly {
    rowIndex: number;
    value: unknown;
    candidates: readonly object[];
  }[];
  unavailable: readonly { rowIndex: number; value: unknown }[];
}): MapRegionFindings;
/** Checks a normalized chart: what to fix, the most severe first, and what could not run. */
export function checkChart(
  chart: Chart,
  options?: CheckChartOptions,
): { results: ChartCheckResult[]; notRun: ChartCheckNotRun[] };
