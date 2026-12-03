type PointBounds = Readonly<{
  type: "number";
  minimum: number;
  maximum: number;
}>;

export const DOCUMENT_TYPOGRAPHY_METRICS: Readonly<Record<string, PointBounds>>;
export const DOCUMENT_LAYOUT_METRICS: Readonly<Record<string, PointBounds>>;
export const DOCUMENT_PRINT_CHOICES: Readonly<
  Record<string, Readonly<Record<string, string>>>
>;

export function documentPrintVariables(
  manifest: Record<string, unknown> | null | undefined,
): Record<string, string>;
