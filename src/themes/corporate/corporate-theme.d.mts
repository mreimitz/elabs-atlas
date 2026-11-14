/** Types of corporate-theme.mjs (DG-323). */
export declare const CORPORATE_THEME_NAME: "corporate";
export declare const CORPORATE_THEME_VERSION: string;
export declare const CONFIRM_WITH_BRAND: readonly string[];
type SchemeColour =
  string | { readonly light?: string; readonly dark?: string };
export declare const CORPORATE_THEME: Readonly<{
  theme: string;
  version: string;
  extends: string;
  label: string;
  description: string;
  brand: Readonly<Record<string, SchemeColour>>;
  fonts?: Readonly<{ display: string; body: string }>;
  slide: Readonly<Record<string, SchemeColour>>;
  document: Readonly<Record<string, SchemeColour>>;
  diagram: Readonly<Record<string, SchemeColour>>;
  illustration: Readonly<Record<string, SchemeColour>>;
}>;
