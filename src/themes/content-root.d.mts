/** Types of content-root.mjs (DG-323, DG-324). */
import type { EffectiveTheme, Scheme } from "../spec/theme-resolution.mjs";

/** A theme document (schema/theme.v1.json) extending the shipped base. */
export type ContentThemeDocument = Readonly<{
  theme: string;
  version?: string;
  [key: string]: unknown;
}>;

/** What a host carries: per scheme, the custom properties of its root. A snapshot embeds this. */
export interface ResolvedContentTheme {
  readonly name: string;
  readonly light: Readonly<Record<string, string>>;
  readonly dark: Readonly<Record<string, string>>;
}

/** A host's theme, in any form it can reach the browser. */
export type ContentThemeInput =
  ContentThemeDocument | EffectiveTheme | ResolvedContentTheme;

export interface ContentThemeRoot {
  readonly "data-atlas-theme": string;
  /** The emitter's custom properties for the scheme, as a React style object. */
  readonly style: Readonly<Record<string, string>>;
}

export type IllustrationRole =
  | "ink"
  | "ink-faint"
  | "paper"
  | "wash"
  | "shade"
  | "accent"
  | "accent-2"
  | "ink-edge"
  | "ink-mid"
  | "ink-mark";

export declare const CONTENT_THEME: ContentThemeDocument;
export function deltaProperty(group: string, role: string): string;
export function effectiveThemeOf(theme: ContentThemeDocument): EffectiveTheme;
export function validateResolvedContentTheme(
  value: unknown,
): asserts value is ResolvedContentTheme;
export function resolveContentTheme(
  theme?: ContentThemeInput | null,
): ResolvedContentTheme;
export function contentThemeRoot(
  scheme: Scheme,
  theme?: ContentThemeInput | null,
): ContentThemeRoot;
export function contentThemeKey(theme?: ContentThemeInput | null): string;
export function illustrationRoles(
  scheme: Scheme,
  theme?: ContentThemeInput | null,
): Record<IllustrationRole, string>;
export function illustrationDelta(
  scheme: Scheme,
  theme?: ContentThemeInput | null,
): Partial<Record<IllustrationRole, string>>;
