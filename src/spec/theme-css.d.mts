/** Types of theme-css.mjs (DG-321). */
import type { EffectiveTheme, Scheme } from "./theme-resolution.mjs";

export interface RejectedProperty {
  name: string;
  reason: "unknown-or-empty" | "unsafe-value";
}
/** The theme schema's colour grammar, as a RegExp source. */
export const COLOUR: string;
export function brandProperty(group: string, role: string): string;
export function themePropertyNames(): Set<string>;
export function emittedValueAllowed(
  name: string,
  text: string,
  scheme: Scheme,
): boolean;
export function themeRootProperties(
  effective: EffectiveTheme,
  scheme: Scheme,
): { properties: [string, string][]; rejected: RejectedProperty[] };
export function themeRootStyle(
  effective: EffectiveTheme,
  scheme: Scheme,
): string;
export interface ThemeRootScheme {
  properties: Record<string, string>;
  style: string;
  rejected: RejectedProperty[];
}
export function emitThemeRoot(effective: EffectiveTheme): {
  attributes: { "data-atlas-theme": string };
  light: ThemeRootScheme;
  dark: ThemeRootScheme;
};
