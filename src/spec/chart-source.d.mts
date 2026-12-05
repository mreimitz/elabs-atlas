/** Types of chart-source.mjs: the chart source format, version 1 (DG-554). */
import type { Document } from "yaml";
import type {
  ChartDiagnosticCode,
  ChartLimit,
  ChartPartWidth,
  ColumnType,
  EmphasisMode,
  EmphasisRule,
  FigureValue,
  FigureWidth,
  MarkShade,
  PanelOrder,
  PhoneMode,
  RangeAxis,
  TextPartWidth,
} from "./chart-schema.mjs";

export interface ChartDiagnostic {
  code: ChartDiagnosticCode;
  severity: "error";
  /** `marks[2].value`; "" for the whole source. */
  path: string;
  message: string;
  /** The limit a `capacity-exceeded` names. */
  limit?: ChartLimit;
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
}
export interface ChartPanels {
  by: string;
  order: PanelOrder;
  sharedScale: boolean;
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
}
export type ChartMark = ReferenceLineMark | RangeMark | NoteMark;
export interface ChartEmphasis {
  mode: EmphasisMode;
  rule: EmphasisRule | null;
  pick: string | null;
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
      width: FigureWidth;
      phone: PhoneMode;
    }
  | { id: string; kind: "chart"; width: ChartPartWidth }
  | {
      id: string;
      kind: "text";
      text: string;
      width: TextPartWidth;
      phone: PhoneMode;
    };
export interface ChartStep {
  id: string;
  title: string;
  narration: string;
  /** What the step changes; null leaves the chart's own setting. */
  state: {
    marks: string[] | null;
    emphasis: ChartEmphasis | null;
    panels: ChartPanels | "off" | null;
  };
}
/** A normalized chart: every default filled in. */
export interface Chart {
  chart: 1;
  title: string;
  form: string;
  data: { columns: ChartColumn[]; rows: ChartCell[][] };
  encoding: { x: string; y: string[]; series: string | null };
  panels: ChartPanels | null;
  marks: ChartMark[];
  emphasis: ChartEmphasis;
  text: {
    headline: ChartTextSlot;
    subheader: ChartTextSlot;
    source: ChartTextSlot;
  };
  parts: ChartPart[];
  steps: ChartStep[];
  /** Options for the drawing library, passed through as written. */
  design: Record<string, unknown> | null;
}

export interface ParseOptions {
  /** Byte limit of the source; `CHART_LIMITS.bytes` by default. */
  maxBytes?: number;
}
export declare function parseChart(
  text: unknown,
  options?: ParseOptions,
): {
  value: unknown;
  document: Document | null;
  diagnostics: ChartDiagnostic[];
};
export declare function validateChart(value: unknown): ChartDiagnostic[];
export declare function normalizeChart(value: unknown): Chart;
export declare function loadChart(
  text: unknown,
  options?: ParseOptions,
): { chart: Chart | null; diagnostics: ChartDiagnostic[] };
export declare function serializeChart(chart: Chart): string;
