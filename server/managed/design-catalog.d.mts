/** Types of design-catalog.mjs: the catalog's Design family (DG-168). */
import type {
  DecorationAnchor,
  ParsedDocumentBody,
  Range,
} from "./document-references.mjs";

export type DesignFamily =
  "streak" | "data-lines" | "swoosh" | "background" | "logo";
export type DesignFormat = "svg" | "png" | "jpeg";
export type DesignTone = "light" | "dark";

export interface DesignEntry {
  /** `design/<slug>`. */
  readonly name: string;
  readonly slug: string;
  readonly label: string;
  readonly description: string;
  readonly family: DesignFamily;
  readonly anchor: DecorationAnchor;
  readonly bleed: boolean;
  /** Default width as a share of the page width, 0.05 to 1. */
  readonly size: number;
  readonly tone: DesignTone;
  /** The file format (`svg` unless the catalog says otherwise). */
  /** A theme's piece may also be a WebP (DG-551); a release file never is. */
  readonly format: DesignFormat | "webp";
  readonly source: string;
  readonly curated: boolean;
  readonly tags: readonly string[];
  readonly aliases: readonly string[];
  /** `/icons/design/<slug>.<svg|png|jpg>`. */
  readonly src: string;
}

export interface DecorationMarkerValues {
  src: string;
  at: DecorationAnchor;
  /** The size as written in `data-size`. */
  size: string;
  bleed: boolean;
  /** DG-178: the centre as written in `data-x`/`data-y`, when the directive places it by hand. */
  x?: string;
  y?: string;
}

export const DESIGN_FAMILIES: readonly DesignFamily[];
export const DESIGN_TONES: readonly DesignTone[];
export const DESIGN_ANCHORS: readonly DecorationAnchor[];
export const DESIGN_FORMATS: readonly DesignFormat[];
/** The release's pieces: slug to file extension (`svg`, `png`, `jpg`). */
export const DESIGN_FILES: Readonly<Record<string, "svg" | "png" | "jpg">>;
export const DESIGN_SLUGS: readonly string[];

export function designSlugOf(ref: unknown): string | null;
export function designSrc(slug: string, format?: DesignFormat): string;
export function decorationSnippet(slug: string): string;
export function parseDesignCatalog(source: unknown): {
  entries: DesignEntry[];
  problems: string[];
};
export function designCatalogOf(
  engine: { DESIGN_CATALOG_TEXT?: string } | null | undefined,
): { entries: DesignEntry[]; problems: string[] };
export function searchDesign(
  entries: readonly DesignEntry[],
  query: unknown,
  options?: { limit?: number },
): DesignEntry[];
export function designBrief(entry: DesignEntry): Record<string, unknown>;
export function designEntryDetail(
  entries: readonly DesignEntry[],
  name: unknown,
): (DesignEntry & { yaml: string }) | null;
export function decorationMarker(
  attributes: Readonly<Record<string, string | undefined>> | null | undefined,
  entries: readonly DesignEntry[],
): DecorationMarkerValues | null;
export function decorationMarkerAttributes(
  marker: DecorationMarkerValues,
): Record<"data-slot" | "data-src" | "data-at" | "data-size", string> & {
  "data-bleed": "true" | "false";
  "data-x"?: string;
  "data-y"?: string;
  "aria-hidden": "true";
};
export function decorationMarkerHtml(marker: DecorationMarkerValues): string;
export function decorationDiagnostics(
  parsed: Pick<ParsedDocumentBody, "directives"> | null | undefined,
  slugs?: readonly string[],
): {
  stage: "dialect";
  code: "bad-ref";
  severity: "warning";
  path: "";
  message: string;
  range: Range;
}[];
