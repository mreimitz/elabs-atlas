/**
 * DG-261: at run time a part may also be named `project`; the type gains it
 * together with the browser's export record (src/managed/document-export),
 * which the DG-261 client half widens. DG-258: `product` too.
 */
export type ExportPartName =
  "diagram" | "story" | "element" | "catalog" | "include" | "image";
export type ExportPartStatus =
  | "published"
  | "draft"
  | "withdrawn"
  | "restricted"
  | "cycle"
  | "too-deep"
  | "over-budget";
export type ExportAudience = "internal" | "customer";

/** One rendered part of an export; ids only for a part the exporter could read. */
export interface ExportPart {
  depth: number;
  name: ExportPartName;
  status: ExportPartStatus;
  documentId: string | null;
  revisionId: string | null;
  publicationId: string | null;
}

/** The ids a readable part carries (an embed's or an image's target). */
export interface ExportPartTarget {
  documentId: string;
  revisionId: string;
  publicationId: string | null;
}

/** The subset of a resolved `ws/` image (DG-145) the part set reads. */
export interface ExportPartImageSource {
  status: string;
  target?: ExportPartTarget;
}

/** The subset of a resolved embed the part set reads. */
export interface ExportPartSource {
  name: string;
  status: string;
  target?: ExportPartTarget;
  embeds?: readonly ExportPartSource[];
  /** DG-145: an include's own `ws/` images; only with `embeds`. */
  images?: readonly ExportPartImageSource[];
}

/** The subset of a DocumentReferences response the part set reads. */
export interface ExportPartReferences {
  embeds: readonly ExportPartSource[];
  /** DG-145: the document's own `ws/` images; absent lists none. */
  images?: readonly ExportPartImageSource[];
}

export const EXPORT_PART_NAMES: readonly ExportPartName[];
export const EXPORT_PART_STATUSES: readonly ExportPartStatus[];
export const EXPORT_AUDIENCES: readonly ExportAudience[];
export const MAX_EXPORT_PARTS: number;
export const MAX_EXPORT_PART_DEPTH: number;

export function exportPartSet(
  references: ExportPartReferences,
  options: { audience: ExportAudience },
): ExportPart[];
export function exportPartList(value: unknown): ExportPart[];
export function samePartSet(
  a: readonly ExportPart[],
  b: readonly ExportPart[],
): boolean;
