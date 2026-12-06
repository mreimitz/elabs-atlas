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
export const DOCUMENT_PRINT_COLOUR_ROLES: Readonly<Record<string, string>>;
export const DOCUMENT_PRINT_WEIGHTS: Readonly<Record<string, string>>;
export const DOCUMENT_COVER_LINE: Readonly<{
  type: "string";
  minLength: number;
  maxLength: number;
  pattern: string;
}>;

export function documentPrintVariables(
  manifest: Record<string, unknown> | null | undefined,
): Record<string, string>;
