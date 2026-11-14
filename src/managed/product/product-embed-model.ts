/**
 * DG-258: what a document's `::product{ref show=card|icon|name}` shows of a product (RS-22
 * contract §10), as data from the product page's own read (`getProduct`). Pure: no React, no
 * network.
 */
import { usedInHref } from "../used-in";
import type { ResolvedProduct } from "./product-guards";

export type ProductEmbedShow = "card" | "icon" | "name";

export interface ProductEmbedCard {
  name: string;
  summary: string | null;
  /** The default icon's Image asset, when the reader may read it; else the Package glyph shows. */
  iconDocumentId: string | null;
  /** Its publication, when that is what the reader reads; a reader may not read the head. */
  iconPublicationId: string | null;
  /** DG-311: the catalog entry the icon names (`defaults.icon`), when it is no Image asset. */
  iconCatalog: string | null;
}

/** The card of a resolved product: its name, summary and readable default icon. */
export function productEmbedCard(product: ResolvedProduct): ProductEmbedCard {
  const icon = product.defaults.icon;
  const readable =
    icon && icon.status !== "restricted" && icon.kind === "image" ? icon : null;
  return {
    name: product.name,
    summary: product.summary,
    iconDocumentId: readable?.documentId ?? null,
    iconPublicationId:
      readable?.status === "published" ? readable.publicationId : null,
    iconCatalog: product.iconCatalog,
  };
}

/** The product page of a product file: its document page, which shows the product. */
export const productEmbedHref = (documentId: string): string =>
  usedInHref(documentId);
