/** The base line icon set's name, `lucide` (DG-356, DG-357). */
export declare const BASE_LINE_ICON_SET: "lucide";
export interface CatalogHierarchy {
  version: 1;
  folders: Record<string, string>;
  entries: Record<string, string>;
  roots?: { id: string; label?: string; group?: boolean }[];
  labels?: Record<string, string>;
}
export interface CatalogRoot {
  id: string;
  label: string;
  vendors: string[];
  group: boolean;
}
export const EMPTY_HIERARCHY: CatalogHierarchy;
export function validCatalogPath(value: unknown): value is string;
export function validateHierarchy(value: unknown): CatalogHierarchy;
export function catalogRoots(
  hierarchy: Pick<CatalogHierarchy, "roots" | "labels">,
  vendors: Iterable<string>,
): CatalogRoot[];
export function applyHierarchy<T extends { name: string; slug: string }>(
  entries: readonly T[],
  hierarchy: CatalogHierarchy,
): (T & { legacyName?: string; folder?: string })[];

export function catalogEntryNames(entry: {
  name: string;
  legacyName?: string;
  aliases?: readonly string[];
}): string[];
