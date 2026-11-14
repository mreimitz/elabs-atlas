/**
 * DG-259: the one rule for which icon a product shows, wherever a product is shown (its page,
 * Explorer tiles and rows, the sidebar tree, search hits): its own icon (`defaults.icon`, an
 * Image asset), else the icon of the catalog entry its icon names (DG-311: `defaults.icon` as a
 * catalog reference, `iconCatalog`, which follows the entry), else the icon of the catalog entry
 * it names (`catalog`), else none (the kind's `Package` glyph). A product made from a catalog entry whose icon the upload check refused has
 * no icon of its own and shows its entry's this way (owner decision 2026-10-31). Pure: the
 * catalog lookup is passed in; `useProductIcon` (`profile-picture.tsx`) reads it live.
 */

import type { AssetVersion } from "./version-picture";

/** What a product shows. `own` keeps the entry's icon for when its picture cannot be read. */
export type ProductIcon =
  | {
      kind: "own";
      documentId: string;
      publicationId: string | null;
      entryIcon: string | null;
    }
  | { kind: "catalog"; entryIcon: string }
  | { kind: "none" };

/** A vendor entry's reference, as the product grammar accepts it: `catalog/<vendor>/<key>`. */
const ENTRY_REFERENCE = /^catalog\/([a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*)$/;

/** `catalog/aws/lambda` → `aws/lambda`, the catalog's entry name; else null. */
export function productEntryName(
  catalog: string | null | undefined,
): string | null {
  return ENTRY_REFERENCE.exec(catalog ?? "")?.[1] ?? null;
}

export function productIcon(
  product: {
    iconDocumentId: string | null;
    iconPublicationId?: string | null;
    catalog?: string | null;
    /** DG-311: `defaults.icon` when it is a catalog reference. */
    iconCatalog?: string | null;
  },
  entryIconOf: (name: string) => string | undefined,
): ProductIcon {
  const name =
    productEntryName(product.iconCatalog) ?? productEntryName(product.catalog);
  const entryIcon = (name !== null && entryIconOf(name)) || null;
  if (product.iconDocumentId !== null)
    return {
      kind: "own",
      documentId: product.iconDocumentId,
      publicationId: product.iconPublicationId ?? null,
      entryIcon,
    };
  return entryIcon !== null ? { kind: "catalog", entryIcon } : { kind: "none" };
}

/** DG-338: a product's icon document as a page's resolve named it (`ProductAsset`). */
export interface NamedIcon {
  documentId: string;
  kind: string | null;
  status: "published" | "draft" | "restricted";
  publicationId: string | null;
  headRevisionId: string | null;
}

/**
 * DG-338 (pages in one hop, contract 1.7.0): the `ProfileGlyph` fields of a product a page lists
 * (a project's product, a product's sub-product). When the page's resolve named the icon
 * document (`icon`), its picture is read at that version in one request (`iconVersion`); an icon
 * the reader may not read, or that is no Image asset, is no picture of its own (the catalog
 * entry's icon or the kind's glyph shows, as when its read is refused), and nothing is read for
 * it. Without a named icon (a server before 1.7.0, a list that names none) the icon document is
 * read as before: the document first, then its picture.
 */
export function listedProductIcon(product: {
  iconDocumentId: string | null;
  icon?: NamedIcon | null;
}): { iconDocumentId: string | null; iconVersion: AssetVersion | null } {
  const { iconDocumentId, icon } = product;
  if (iconDocumentId === null || !icon || icon.documentId !== iconDocumentId)
    return { iconDocumentId, iconVersion: null };
  if (icon.status === "restricted" || icon.kind !== "image")
    return { iconDocumentId: null, iconVersion: null };
  if (icon.publicationId !== null)
    return {
      iconDocumentId,
      iconVersion: { publicationId: icon.publicationId },
    };
  if (icon.headRevisionId !== null)
    return {
      iconDocumentId,
      iconVersion: {
        documentId: iconDocumentId,
        revisionId: icon.headRevisionId,
      },
    };
  return { iconDocumentId, iconVersion: null };
}
