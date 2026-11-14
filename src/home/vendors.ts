/** DG-84 — a catalog vendor's mark. Display labels come from the catalog's `.folders.yaml`
 * (`CatalogBrowseItem.vendorLabel`), not from here. React-free. */

/** Every vendor folder ships a `<vendor>/<vendor>` mark; `ServiceLogo` falls back to a monogram. */
export function vendorMark(vendor: string): string {
  return `${vendor}/${vendor}`;
}
