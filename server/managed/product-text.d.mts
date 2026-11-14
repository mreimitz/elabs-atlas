/** Types of product-text.mjs: a product file's text, edited key by key (DG-256, DG-257). */

export type ProductDefaultKind =
  "icon" | "illustration" | "documentation" | "presentation";
export type ProductAttributeScalar = string | number | boolean;
export type ProductAttributeValue =
  ProductAttributeScalar | readonly ProductAttributeScalar[];

export const PRODUCT_KEY_ORDER: readonly string[];
export const PRODUCT_DEFAULT_KINDS: readonly ProductDefaultKind[];

export function newProductText(input: {
  name: string;
  slug: string;
  summary?: string;
}): string;
export function productChildrenText(
  text: string,
  change: { drop?: string | null; add?: string | null },
): string | null;
export function productHeaderText(
  text: string,
  fields: { name?: string; summary?: string | null },
): string | null;
export function productDefaultText(
  text: string,
  kind: ProductDefaultKind,
  documentId: string | null,
): string | null;
/** DG-311: whether `value` is `catalog/<vendor>/<entry>` (never `catalog/lucide/…`). */
export function isProductIconCatalog(value: unknown): value is string;
/**
 * DG-311: `defaults.icon` set to a catalog entry reference (it follows the entry); null when the
 * reference is malformed or the text cannot be edited in place.
 */
export function productIconCatalogText(
  text: string,
  catalog: string,
): string | null;
export function productListText(
  text: string,
  key: "gallery" | "children",
  documentIds: readonly string[],
): string | null;
export function productPeopleText(
  text: string,
  category: string,
  subjects: readonly string[],
): string | null;
export function productAttributeText(
  text: string,
  key: string,
  value: ProductAttributeValue | null,
  options?: { from?: string },
): string | null;
/**
 * DG-314: `attributes` written as a whole (replace) or key by key (`merge`, null removes a key);
 * kept keys stay in place with their comments, new keys are appended. Null when the text or
 * `attributes` cannot be edited in place.
 */
export function productAttributesText(
  text: string,
  attributes: Readonly<Record<string, ProductAttributeValue | null>>,
  options?: { merge?: boolean },
): string | null;
/** DG-314: the product's own `catalog` key set, or removed for null. */
export function productCatalogText(
  text: string,
  catalog: string | null,
): string | null;
