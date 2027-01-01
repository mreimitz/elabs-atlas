/** Types of chart-source.mjs: the chart source format, version 1 (DG-554). */
import type { Document } from "yaml";
import type {
  ChartDiagnosticCode,
  ChartRowsDiagnosticCode,
  ChartLanguage,
  ChartLimit,
  ChartPartWidth,
  ColumnType,
  DateFormat,
  EmphasisMode,
  EmphasisRule,
  FigureValue,
  FigureWidth,
  FrameTexts,
  MarkShade,
  NumberFormat,
  PanelOrder,
  PartChartForm,
  PartHeight,
  PhoneMode,
  ChartSize,
  SizeList,
  RangeAxis,
  TextPartWidth,
} from "./chart-schema.mjs";
import type {
  ChartCardDiagnosticCode,
  ChartCardLimit,
} from "./chart-card-schema.mjs";
import type { CardPart } from "./chart-card-source.mjs";
import type { ChartTable } from "./chart-table.mjs";
import type { ChartMap } from "./chart-map.mjs";
import type { ChartTree } from "./chart-tree.mjs";

export type { CardChart, CardPart } from "./chart-card-source.mjs";
export { isCardChart } from "./chart-card-source.mjs";

export interface ChartDiagnostic {
  /** A card chart can also carry the codes of `CHART_CARD_DIAGNOSTIC_CODES`. */
  code: ChartDiagnosticCode | ChartCardDiagnosticCode | ChartRowsDiagnosticCode;
  /**
   * DG-593: `warning` names what the rows of a table no longer hold; only a chart that reads a
   * table can have it, and the chart is given all the same.
   */
  severity: "error" | "warning";
  /** `marks[2].value`; "" for the whole source. */
  path: string;
  message: string;
  /** The limit a `capacity-exceeded` names. */
  limit?: ChartLimit | ChartCardLimit;
  /** 1-based line of the place, when found. */
  line?: number;
}

/** A date as text (`2026`, `2026-01`, `2026-01-31`), a number, text, or null for a gap. */
export type ChartCell = string | number | null;

export interface ChartColumn {
  key: string;
  label: string;
  type: ColumnType;
  unit: string | null;
  /** DG-559: how the column is written; absent: as the data has it. */
  format?: ColumnFormat;
  /**
   * DG-559: the column is worked out from the others (chart-formula.mjs). A loaded chart has its
   * results in `rows`; the file has no cells for it.
   */
  formula?: string;
}
export interface ColumnFormat {
  /** A `NumberFormat` in a number column, a `DateFormat` in a date column. */
  style: NumberFormat | DateFormat;
  /** Numbers only. Absent: as many as the data has; one in the short form. */
  decimals?: number;
}
export interface ChartPanels {
  /** The text column split by; `null`: one panel per series (DG-563). */
  by: string | null;
  order: PanelOrder;
  sharedScale: boolean;
  /** DG-563: the most panels side by side (1–6); `null`: as many as the width holds, at most 3. */
  columns: number | null;
  /** DG-563: a series drawn behind every panel, in the context grey; it has no panel of its own. */
  baseline: string | null;
  /**
   * DG-563: each panel's title, with value placeholders computed from that panel's data and
   * `{panel.name}`; `null`: the panel's name.
   */
  title: string | null;
}
export interface ReferenceLineMark {
  id: string;
  kind: "reference-line";
  value: number;
  label: string;
  shade: MarkShade;
}
export interface RangeMark {
  id: string;
  kind: "range";
  axis: RangeAxis;
  from: string | number;
  to: string | number;
  label: string;
}
export interface NoteMark {
  id: string;
  kind: "note";
  at: { x: string | number; series: string | null };
  text: string;
  /**
   * DG-556: where the middle of the text stands, as values of the two axes; absent: the drawing
   * finds a place beside the point.
   */
  textAt?: { x: string | number; y: number };
}
/**
 * DG-563: a target per row. Every row's value in `column` is drawn as a tick at its x value; the
 * column is a number column the encoding does not draw. With a series column, the ticks follow
 * one series: the one a panel draws, else the emphasised one.
 */
export interface TargetMark {
  id: string;
  kind: "target";
  column: string;
  label: string;
}
export type ChartMark = ReferenceLineMark | RangeMark | NoteMark | TargetMark;
/**
 * DG-563: one thing chosen for the emphasis: a whole series (`x` null), every point at one x value
 * (`series` null) or one point.
 */
export interface EmphasisPick {
  series: string | null;
  x: string | number | null;
}
export interface ChartEmphasis {
  mode: EmphasisMode;
  rule: EmphasisRule | null;
  /** One whole series. */
  pick: string | null;
  /** DG-563: several things, or points; null when `pick` names one series. */
  picks?: EmphasisPick[] | null;
}
export interface ChartTextSlot {
  text: string;
  show: boolean;
}
export type ChartPart =
  | {
      id: string;
      kind: "figure";
      value: FigureValue;
      /** DG-562: the series a `latest`, `change`, `peak` or `total` is about; absent: the first. */
      series?: string;
      width: FigureWidth;
      phone: PhoneMode;
      column?: "hide";
    }
  | {
      id: string;
      kind: "chart";
      width: ChartPartWidth;
      /** DG-562: the form this part draws instead of the chart's own; absent: the chart's. */
      form?: PartChartForm;
      /** DG-562: the one series this part draws; absent: every series. */
      series?: string;
      /** DG-562: how tall it is drawn; absent: medium. A row is as tall as its tallest chart. */
      height?: PartHeight;
      /** DG-562: left out on a phone, or in a text column; absent: shown. */
      phone?: "hide";
      column?: "hide";
    }
  | {
      id: string;
      kind: "text";
      text: string;
      width: TextPartWidth;
      phone: PhoneMode;
      column?: "hide";
    }
  /** Only in a chart whose form is a key-figure card form (DG-562). */
  | CardPart;
/**
 * DG-562: what a narrow size changes, as lists of part IDs, each part standing for its row: the
 * order of the rows, the rows kept side by side and the stacked ones. Only lists that say
 * something.
 */
export type ChartSizes = {
  [size in ChartSize]?: { [list in SizeList]?: string[] };
};
/** DG-558: the x values a step (DG-556: or the chart) shows, both ends included; an open end is null. */
export interface StepPeriod {
  from: string | number | null;
  to: string | number | null;
}
export interface ChartStep {
  id: string;
  title: string;
  narration: string;
  /** What the step changes; null leaves the chart's own setting. */
  state: {
    marks: string[] | null;
    emphasis: ChartEmphasis | null;
    panels: ChartPanels | "off" | null;
    /** DG-562: the part in focus, the others dimmed; null for none. */
    focus: string | null;
    /** DG-558: the series shown; null for all. */
    series: string[] | null;
    /** DG-558: the x values shown; null for the chart's own `window`, or all without one. */
    period: StepPeriod | null;
    /** DG-565: the driver tree's items whose children show; null for the whole tree. */
    open: string[] | null;
  };
}
/**
 * A normalized chart: every default filled in. A chart whose form is a key-figure card form
 * is a `CardChart` (`isCardChart`): it has `measures`, `period` and `options` as well.
 */
export interface Chart {
  chart: 1;
  title: string;
  /** DG-559: absent: English, written as every chart was before languages. */
  language?: ChartLanguage;
  form: string;
  data: { columns: ChartColumn[]; rows: ChartCell[][] };
  /** DG-593: the table the rows come from; absent: the chart has its own. */
  rowsFrom?: ChartRowsSource;
  encoding: { x: string; y: string[]; series: string | null };
  /** DG-556: the x values the chart shows, both ends included; absent: all of them. */
  window?: StepPeriod;
  panels: ChartPanels | null;
  /** DG-564: what a table shows; absent: one number column per `y` column. */
  table?: ChartTable;
  /** DG-566: what a filled map shows; absent: the defaults (`normalMap()`). */
  map?: ChartMap;
  /** DG-565: the columns a driver tree reads; absent on every other form. */
  tree?: ChartTree | null;
  marks: ChartMark[];
  emphasis: ChartEmphasis;
  /** The frame texts (DG-562 adds the note, the byline, the data download and the logo). */
  text: FrameTexts;
  parts: ChartPart[];
  /** DG-562: the settings per narrow size; absent when every size is automatic. */
  sizes?: ChartSizes;
  steps: ChartStep[];
  /** Options for the drawing library, passed through as written. */
  design: Record<string, unknown> | null;
}

/** DG-593: a table asset, and the view of it a chart reads (null: every row in its order). */
export interface ChartRowsSource {
  ref: string;
  view: string | null;
}

/**
 * DG-593: a chart read without needing its rows: `data.rows` is null when it reads a table ("not
 * loaded", never "no rows").
 */
export type ChartDefinition = Omit<Chart, "data"> & {
  data: { columns: ChartColumn[]; rows: ChartCell[][] | null };
};

export interface ParseOptions {
  /** Byte limit of the source; `CHART_LIMITS.bytes` by default. */
  maxBytes?: number;
}
export interface LoadOptions extends ParseOptions {
  /**
   * DG-593: the rows of a chart that reads a table, as an inline chart holds them; without them
   * the chart is refused (`rows-not-loaded`). Not used for a chart with its own rows.
   */
  rows?: readonly (readonly ChartCell[])[];
}
export declare function parseChart(
  text: unknown,
  options?: ParseOptions,
): {
  value: unknown;
  document: Document | null;
  diagnostics: ChartDiagnostic[];
};
/** `rows: null` checks the definition of a chart that reads a table alone (DG-593). */
export declare function validateChart(
  value: unknown,
  options?: { rows?: LoadOptions["rows"] | null },
): ChartDiagnostic[];
export declare function normalizeChart(
  value: unknown,
  options?: Pick<LoadOptions, "rows">,
): Chart;
export declare function loadChart(
  text: unknown,
  options?: LoadOptions,
): { chart: Chart | null; diagnostics: ChartDiagnostic[] };
/**
 * `loadChart` for a chart that leaves some rows of its table out (DG-593): `worked` are the rows that
 * stay with their computed cells, worked out over every row of the table.
 */
export declare function loadWorkedChart(
  text: unknown,
  options: ParseOptions & {
    rows: readonly (readonly ChartCell[])[];
    worked: readonly (readonly ChartCell[])[];
  },
): { chart: Chart | null; diagnostics: ChartDiagnostic[] };
/** `loadChart` that needs no rows for a chart that reads a table (DG-593). */
export declare function loadChartDefinition(
  text: unknown,
  options?: ParseOptions,
): { chart: ChartDefinition | null; diagnostics: ChartDiagnostic[] };
/**
 * `loadChart` for a reader's drawing: a stored chart whose only problems are drawable limits
 * (DG-562: more than three rows of parts) is returned with those problems as diagnostics.
 */
export declare function readChart(
  text: unknown,
  options?: LoadOptions,
): { chart: Chart | null; diagnostics: ChartDiagnostic[] };
export declare function serializeChart(chart: Chart | ChartDefinition): string;
/** DG-593: a loaded chart with its rows as its own; throws when they are not loaded. */
export declare function inlineChart(chart: Chart | ChartDefinition): Chart;
/**
 * DG-593: the chart to draw: what the rows of the table no longer hold is left out or falls back
 * to its default. An inline chart is answered as it is; throws when the rows are not loaded.
 */
export declare function drawableChart(chart: Chart | ChartDefinition): Chart;
/** A date cell as text, or null when it is no date. */
export declare function dateText(value: unknown): string | null;
/** A normalized chart's table as the source holds it: no computed cells (DG-559). */
export declare function dataSource(data: Chart["data"]): {
  columns: Record<string, unknown>[];
  rows: ChartCell[][];
};
/** The plain value `serializeChart` writes. */
export declare function chartSource(
  chart: Chart | ChartDefinition,
): Record<string, unknown>;
