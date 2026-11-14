/** Types of chart-head.mjs: the YAML design head of a `:::chart` block (DG-176). */
import type { Range } from "./document-references.d.mts";

export { splitChartBody } from "./document-references.d.mts";

export const CHART_HEAD_KEYS: readonly string[];
export const CHART_DIRECTIONS: {
  readonly orientation: readonly ["vertical", "horizontal"];
  readonly stacking: readonly ["none", "stacked", "percent", "diverging"];
  readonly layout: readonly ["single", "multiples"];
};
export const CHART_SERIES_LABELS: readonly ["none", "outside", "inside"];
export const CHART_LEGEND_POSITIONS: readonly ["top", "bottom", "right"];
export const CHART_LEGEND_LAYOUTS: readonly ["row", "list"];
export const CHART_LINE_STYLES: readonly ["solid", "dashed", "dotted"];
export const CHART_KINDS: readonly ["records", "steps", "ranking", "change"];
export const CHART_COLOR_TOKENS: 12;
export const SCALE_TONES: readonly [
  "neutral",
  "positive",
  "warning",
  "negative",
];

/** A chart colour as the head writes it (1-12 or `var(--chart-N)`) as the token, or null. */
export function chartColorToken(value: unknown): string | null;

/** A bounded YAML reader: the server's `safeYaml` or the client's `readYamlValue`. */
export type ChartYamlReader = (yaml: string) => { ok: boolean; value: unknown };

export interface ChartHeadProblem {
  code: string;
  severity: "error" | "warning";
  message: string;
}
/** The head's YAML read and checked; `head` null when unreadable or not a mapping. */
export function parseChartHead(
  yaml: string | null,
  options: { readYaml: ChartYamlReader },
): {
  head: Record<string, unknown> | null;
  problems: ChartHeadProblem[];
};
export function chartHeadDiagnostics(
  text: string,
  parsed: { directives?: unknown[] } | null | undefined,
  options: { readYaml: ChartYamlReader },
): {
  stage: "dialect";
  code: string;
  severity: "error" | "warning";
  path: string;
  message: string;
  range: Range;
}[];
