/** Types for icon-core.mjs (icon text to contract elements). */
import type { Matrix } from "./camera.mjs";
import type { SvgNode } from "./primitives.mjs";

export interface ConvertedIcon {
  viewBox: [number, number, number, number];
  children: SvgNode[];
}
export declare const ICON_COLOURS: Readonly<Record<string, string>>;
export declare function colourToken(value: unknown): string;
export declare function iconFromText(
  svgText: string,
  label: string,
  options?: { weight?: number },
): ConvertedIcon;
export declare function iconElementFrom(
  icon: ConvertedIcon,
  matrix: Matrix | readonly number[],
): SvgNode;
