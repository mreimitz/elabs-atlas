/** Types of styles.mjs (DG-592). */
import type { NumberFormat } from "./formats.mjs";

export interface Color {
  /** `#RRGGBB`, tint applied, when the file's colour can be resolved. */
  rgb?: string;
  theme?: number;
  tint?: number;
  indexed?: number;
}
export interface Look {
  fill?: Color;
  color?: Color;
  bold?: true;
  italic?: true;
  strike?: true;
  underline?: true;
}
export declare function themeColors(xml: string): (string | null)[];
export declare function colorOf(
  attrs: Record<string, string> | undefined,
  theme: (string | null)[],
): Color | null;
export declare function readStyles(
  xml: string,
  theme: (string | null)[],
  take?: import("./limits.mjs").Take,
): { formats: NumberFormat[]; looks: Look[]; general: NumberFormat };
