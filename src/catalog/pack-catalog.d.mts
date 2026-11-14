export interface CatalogTexts {
  vendors: Record<string, string>;
  parts: Record<string, string>;
  hierarchy: string | null;
}
/** Manifest `catalog.placement` (DG-350): where a pack parts file's new ids go, by parts file. */
export type PackCatalogPlacement = Record<
  string,
  Record<string, { readonly after: string }>
>;
export interface PackCatalogTexts {
  vendors?: Record<string, string>;
  parts?: Record<string, string>;
  hierarchy?: string | null;
  placement?: PackCatalogPlacement;
}
export function layerEntriesText(
  baseText: string,
  packText: string,
  label?: string,
  placement?: Record<string, { readonly after: string }>,
): string;
export function layerLayoutText(baseText: string, packText: string): string;
export function layerReleaseCatalog(
  base: Readonly<CatalogTexts>,
  pack?: Readonly<PackCatalogTexts>,
): CatalogTexts;
export function catalogFileVendor(path: string): string;
