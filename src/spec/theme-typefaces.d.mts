/** Types of theme-typefaces.mjs (DG-549 part 2): how a theme's own fonts reach a surface. */
import type { TypefaceStyle, TypefaceWeight } from "./theme-font-rules.mjs";

export type TypefaceRole = "display" | "body";
export interface TypefaceFace {
  name: string;
  family: string;
  file: string;
  hash: string;
  weight: TypefaceWeight;
  style: TypefaceStyle;
}

export declare const TYPEFACE_ROLES: readonly TypefaceRole[];
export declare const TYPEFACE_NAME: RegExp;
export declare function typefaceProperty(role: string): string;
export declare function typefaceName(face: unknown): string | null;
export declare function roleTypefaces(
  effective: unknown,
): [TypefaceRole, string][];
export declare function typefaceFaces(typefaces: unknown): TypefaceFace[];
export declare function typefaceHashes(typefaces: unknown): string[];
