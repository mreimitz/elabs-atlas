/** Types of content-root.mjs (DG-323, DG-324). */
import type { EffectiveTheme, Scheme } from "../spec/theme-resolution.mjs";
import type { DiagramLooks } from "../spec/theme-diagram-look.mjs";

/** A theme document (schema/theme.v1.json) extending the shipped base. */
export type ContentThemeDocument = Readonly<{
  theme: string;
  version?: string;
  [key: string]: unknown;
}>;

/** DG-549: one file of a typeface, a stored font by content hash. */
export interface ResolvedTypefaceFile {
  readonly file: string;
  readonly weight: 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;
  readonly style: "normal" | "italic";
}

/** DG-549: a font family a theme draws from its own files. */
export interface ResolvedTypeface {
  readonly source?: string;
  readonly licence?: string;
  readonly files: readonly ResolvedTypefaceFile[];
}

/** What a host carries: per scheme, the custom properties of its root. A snapshot embeds this. */
export interface ResolvedContentTheme {
  readonly name: string;
  readonly light: Readonly<Record<string, string>>;
  readonly dark: Readonly<Record<string, string>>;
  /** DG-549: present only when the theme names typefaces with usable files. */
  readonly typefaces?: Readonly<Record<string, ResolvedTypeface>>;
  /** DG-550: present only when the theme has a diagram look. */
  readonly diagramLook?: Readonly<DiagramLooks>;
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
export function isEffectiveTheme(theme: unknown): theme is EffectiveTheme;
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
/** DG-550: the diagram look `theme` carries, or null (corporate carries none). */
export function diagramLookOf(
  theme?: ContentThemeInput | null,
): Readonly<DiagramLooks> | null;
