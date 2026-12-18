export type ValueType =
  "number" | "percent" | "currency" | "date" | "text" | "boolean" | "any";
export interface RawDirective {
  kind: "value" | "calc";
  label: string;
  attrs: Record<string, string>;
  from: number;
  to: number;
}
export interface DocDiagnostic {
  code: string;
  message: string;
  severity: "error" | "warning";
  from: number;
  to: number;
}
export interface DirectiveResult {
  kind: "value" | "calc";
  index: number;
  from: number;
  to: number;
  label: string;
  name: string | null;
  format: string | null;
  decimals: number | null;
  value: unknown;
  type: ValueType;
  /** What is drawn: the formatted result, or the error words. */
  text: string;
  /** The error words when the directive cannot show a result. */
  error: string | null;
  diagnostics: DocDiagnostic[];
}
export interface DocumentFormulaOptions {
  kind?: "document" | "story";
  today?: number;
}
export interface DocumentFormulaAnalysis {
  results: DirectiveResult[];
  diagnostics: DocDiagnostic[];
  names: { key: string; label: string; type: string }[];
}
/** A backslash before ASCII punctuation is that character; any other backslash stays. */
export function unescapeLabel(raw: string): string;
/** `\\`, `[` and `]` of a label, each with a backslash in front. */
export function escapeLabel(label: string): string;
export function findDirectives(markdown: string): RawDirective[];
export function analyzeDirectives(
  directives: RawDirective[],
  options?: DocumentFormulaOptions,
): DocumentFormulaAnalysis;
export function analyzeText(
  markdown: string,
  options?: DocumentFormulaOptions,
): DocumentFormulaAnalysis;
export function labelOfNodes(
  children: { type: string; value?: string; children?: unknown[] }[],
): string;
export function resolveFormulas(
  markdown: string,
  options?: DocumentFormulaOptions,
): (piece: string) => string;
