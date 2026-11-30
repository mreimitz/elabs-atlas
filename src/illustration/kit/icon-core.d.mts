/** Types for icon-core.mjs (icon text to contract elements). */
import type { Matrix } from "./camera.mjs";
import type { SvgNode } from "./primitives.mjs";

export interface ConvertedIcon {
  viewBox: [number, number, number, number];
  children: SvgNode[];
}
export declare const ICON_COLOURS: Readonly<Record<string, string>>;
type Palette = Readonly<
  Record<
    "ink" | "ink-faint" | "paper" | "wash" | "shade" | "accent" | "accent-2",
    string
  >
>;
export declare function colourToken(value: unknown, palette?: Palette): string;
export declare function iconFromText(
  svgText: string,
  label: string,
  options?: { weight?: number; palette?: Palette; profile?: string },
): ConvertedIcon;
export declare function iconElementFrom(
  icon: ConvertedIcon,
  matrix: Matrix | readonly number[],
): SvgNode;
