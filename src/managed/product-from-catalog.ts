/**
 * DG-259: the answer of `POST /api/v1/products/from-catalog` (`createProductFromCatalog`), read
 * as exactly as the rest of `guards.ts`: a body that deviates is refused as a whole.
 */
import { oneOf, nullable, shape, string, uuid } from "./guards";

/** `CreateProductFromCatalog`: a new product in `parentFolderId` from the entry `catalog`. */
export interface CreateProductFromCatalogInput {
  parentFolderId: string;
  /** `catalog/<vendor>/<key>`, a vendor entry of the Public catalog. */
  catalog: string;
}

/**
 * `ProductFromCatalogCreated`. `icon`: `own` (an Image asset was made, `iconDocumentId`),
 * `catalog` (the entry's icon shows) or `none` (a later step failed after the product was
 * made: `incomplete` names the error, and the product names neither entry nor icon).
 */
export interface ProductFromCatalogCreated {
  documentId: string;
  folderId: string;
  iconDocumentId: string | null;
  icon: "own" | "catalog" | "none";
  incomplete?: { code: string; message: string };
}

const ICON_STATES = ["own", "catalog", "none"] as const;

export function parseProductFromCatalogCreated(
  value: unknown,
  where = "ProductFromCatalogCreated",
): ProductFromCatalogCreated {
  const v = shape(
    value,
    where,
    ["documentId", "folderId", "iconDocumentId", "icon"],
    ["incomplete"],
  );
  const out: ProductFromCatalogCreated = {
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    folderId: uuid(v.folderId, `${where}.folderId`, 36),
    iconDocumentId: nullable(
      v.iconDocumentId,
      `${where}.iconDocumentId`,
      (x, w) => uuid(x, w, 36),
    ),
    icon: oneOf(v.icon, `${where}.icon`, ICON_STATES),
  };
  if (v.incomplete !== undefined) {
    const at = `${where}.incomplete`;
    const i = shape(v.incomplete, at, ["code", "message"]);
    out.incomplete = {
      code: string(i.code, `${at}.code`, { min: 1, max: 100 }),
      message: string(i.message, `${at}.message`, { min: 1, max: 1000 }),
    };
  }
  return out;
}
