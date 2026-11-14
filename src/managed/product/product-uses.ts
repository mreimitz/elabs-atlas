/**
 * DG-257 and DG-258: a product's "Used in" (`GET /api/v1/products/{documentId}/uses`,
 * `listProductUses`): the request path and the strict reader the client's `productUses` uses,
 * and what the product page's Used in block and its View all dialog show: the server's counts
 * in words, a few representative links, one row per use. The server decides what the reader
 * may see; nothing here counts, groups or guesses beyond the page it answered.
 *
 * Pure: no React, no network.
 */
import type { UsedInEntry } from "../guards";
import { isCanonicalUuid } from "../uuid";
import { usedInHref, usedInVersions, type UsedInRow } from "../used-in";
import {
  PLAIN_TEXT,
  array,
  boolean,
  fail,
  integer,
  nullable,
  oneOf,
  shape,
  string,
  uuid,
} from "../guards";

/** How a document uses the product (DG-258). */
export const PRODUCT_USE_VIAS = ["product", "catalog", "asset"] as const;

/**
 * `product`: the document's `::product` names it; `catalog`: a diagram or component uses the
 * product's bound catalog entry; `asset`: the document pins a document below the product folder.
 */
export type ProductUseVia = (typeof PRODUCT_USE_VIAS)[number];

/** One readable source document; unreadable sources are never listed or named. */
export interface ProductUse {
  documentId: string;
  kind: "diagram" | "component" | "doc";
  title: string;
  /** Its head revision uses the product and the reader may read that revision. */
  latest: boolean;
  /** Its current publication uses the product and the reader may read that publication. */
  published: boolean;
  via: ProductUseVia;
  /** The product used: this one, or a sub-product when the read asked for `subproducts`. */
  productDocumentId: string;
}

/** A readable count: at most 100, `capped` when the server stopped at 100 or ran out of budget. */
export interface ProductUsesCount {
  count: number;
  capped: boolean;
}

export interface ProductUsesPage {
  items: ProductUse[];
  nextCursor: string | null;
  /** Only on a first page (no cursor). */
  counts: Record<ProductUseVia, ProductUsesCount> | null;
}

export interface ProductUsesRequest {
  documentId: string;
  /** Include uses of sub-products (server default false). */
  subproducts?: boolean;
  /** One way of use; absent means all three. */
  via?: ProductUseVia;
  cursor?: string;
  /** 1 to 100 (server default 50). */
  limit?: number;
}

/** How many representative links the facts block shows (the owner's mockup draws three). */
export const PRODUCT_USES_PREVIEW_LIMIT = 3;
/**
 * The facts block's one first-page read: enough items that three different sources remain when
 * one source uses the product in more than one way.
 */
export const PRODUCT_USES_FIRST_PAGE = 10;
/** The View all dialog's page size. */
export const PRODUCT_USES_PAGE = 50;

/** The request path, or a thrown error before anything is sent for a bad identifier or limit. */
export function productUsesPath(request: ProductUsesRequest): string {
  if (!isCanonicalUuid(request.documentId))
    fail("ProductUsesRequest.documentId");
  const search = new URLSearchParams();
  if (request.subproducts !== undefined)
    search.set("subproducts", String(request.subproducts));
  if (request.via !== undefined)
    search.set(
      "via",
      oneOf(request.via, "ProductUsesRequest.via", PRODUCT_USE_VIAS),
    );
  if (request.cursor) search.set("cursor", request.cursor);
  if (request.limit !== undefined)
    search.set(
      "limit",
      String(integer(request.limit, "ProductUsesRequest.limit", 1, 100)),
    );
  const text = search.toString();
  return `/api/v1/products/${request.documentId}/uses${text ? `?${text}` : ""}`;
}

function parseProductUse(value: unknown, where: string): ProductUse {
  const v = shape(value, where, [
    "documentId",
    "kind",
    "title",
    "latest",
    "published",
    "via",
    "productDocumentId",
  ]);
  return {
    documentId: uuid(v.documentId, `${where}.documentId`),
    kind: oneOf(v.kind, `${where}.kind`, ["diagram", "component", "doc"]),
    title: string(v.title, `${where}.title`, {
      min: 1,
      max: 512,
      pattern: PLAIN_TEXT,
    }),
    latest: boolean(v.latest, `${where}.latest`),
    published: boolean(v.published, `${where}.published`),
    via: oneOf(v.via, `${where}.via`, PRODUCT_USE_VIAS),
    productDocumentId: uuid(v.productDocumentId, `${where}.productDocumentId`),
  };
}

function parseCount(value: unknown, where: string): ProductUsesCount {
  const v = shape(value, where, ["count", "capped"]);
  return {
    count: integer(v.count, `${where}.count`, 0, 100),
    capped: boolean(v.capped, `${where}.capped`),
  };
}

/** A `ProductUsesPage` body, refused as a whole when it deviates. */
export function parseProductUsesPage(value: unknown): ProductUsesPage {
  const v = shape(
    value,
    "ProductUsesPage",
    ["items", "nextCursor"],
    ["counts"],
  );
  let counts: ProductUsesPage["counts"] = null;
  if (v.counts !== undefined) {
    const c = shape(v.counts, "ProductUsesPage.counts", [...PRODUCT_USE_VIAS]);
    counts = {
      product: parseCount(c.product, "ProductUsesPage.counts.product"),
      catalog: parseCount(c.catalog, "ProductUsesPage.counts.catalog"),
      asset: parseCount(c.asset, "ProductUsesPage.counts.asset"),
    };
  }
  return {
    items: array(v.items, "ProductUsesPage.items", 100, parseProductUse),
    nextCursor: nullable(v.nextCursor, "ProductUsesPage.nextCursor", (c, w) =>
      string(c, w, { min: 1 }),
    ),
    counts,
  };
}

/** A count as the block shows it: a capped count reads "N+", never as an exact total. */
export function productUsesCountText(count: ProductUsesCount): string {
  return count.capped ? `${count.count}+` : String(count.count);
}

export const PRODUCT_USES_LABELS = {
  heading: "Used in",
  viewAll: (total: string) => `View all (${total})`,
  dialogTitle: (name: string) => `Where ${name} is used`,
  dialogDescription:
    "The diagrams, components and documents you can open that use this product.",
  subproducts: "Include sub-products",
  failed: "Uses could not be loaded.",
  retry: "Retry",
  aSubproduct: "a sub-product",
} as const;

const KIND_LABEL: Record<ProductUse["kind"], string> = {
  diagram: "Diagram",
  component: "Component",
  doc: "Document",
};

/** The three counts as one count: their sum, `capped` when any of them is. */
export function productUsesTotal(
  counts: Record<ProductUseVia, ProductUsesCount>,
): ProductUsesCount {
  return PRODUCT_USE_VIAS.reduce<ProductUsesCount>(
    (total, via) => ({
      count: total.count + counts[via].count,
      capped: total.capped || counts[via].capped,
    }),
    { count: 0, capped: false },
  );
}

/**
 * The counts line under the heading, one part per way of use that has any, in the server's
 * order: "2 documents name it · 3 use its catalog entry · 1 uses its assets". A capped count
 * reads "N+". Empty when every count is 0.
 */
export function productUsesSummary(
  counts: Record<ProductUseVia, ProductUsesCount>,
): string {
  const parts: string[] = [];
  for (const via of PRODUCT_USE_VIAS) {
    const count = counts[via];
    if (count.count === 0) continue;
    const text = productUsesCountText(count);
    const one = count.count === 1 && !count.capped;
    parts.push(
      via === "product"
        ? `${text} ${one ? "document names" : "documents name"} it`
        : via === "catalog"
          ? `${text} ${one ? "uses" : "use"} its catalog entry`
          : `${text} ${one ? "uses" : "use"} its assets`,
    );
  }
  return parts.join(" · ");
}

/** Whether the block shows at all: a use was listed or counted (no uses, no block). */
export function hasProductUses(page: ProductUsesPage): boolean {
  return (
    page.items.length > 0 ||
    (page.counts !== null && productUsesTotal(page.counts).count > 0)
  );
}

/**
 * The block's representative links: the first `limit` different sources in the server's order
 * (one source using the product in two ways is one link).
 */
export function productUseLinks(
  items: readonly ProductUse[],
  limit = PRODUCT_USES_PREVIEW_LIMIT,
): ProductUse[] {
  const seen = new Set<string>();
  const out: ProductUse[] = [];
  for (const item of items) {
    if (seen.has(item.documentId)) continue;
    seen.add(item.documentId);
    out.push(item);
    if (out.length === limit) break;
  }
  return out;
}

/**
 * One use as a pager item (the dialog's list keys each (source, way, product) once). Its kind is
 * a use's (a diagram, component or document), never `product`, which only a document's own Used
 * in lists (DG-256).
 */
export type ProductUseItem = Omit<UsedInEntry, "kind"> &
  Pick<ProductUse, "kind" | "via" | "productDocumentId">;

export function productUseItem(use: ProductUse): ProductUseItem {
  return {
    ...use,
    id: `${use.documentId}:${use.via}:${use.productDocumentId}`,
  };
}

/**
 * One row of the View all list: the title, then the kind, how it uses the product and which
 * versions: "Diagram · Uses the catalog entry of Data Cloud · Latest version". `names` holds
 * the product's own name and the sub-products' names it knows; another one reads "a sub-product".
 */
export function productUseRow(
  item: ProductUseItem,
  names: ReadonlyMap<string, string>,
): UsedInRow {
  const name =
    names.get(item.productDocumentId) ?? PRODUCT_USES_LABELS.aSubproduct;
  const how =
    item.via === "product"
      ? `Names ${name}`
      : item.via === "catalog"
        ? `Uses the catalog entry of ${name}`
        : `Uses an asset of ${name}`;
  return {
    id: item.id,
    title: item.title,
    kind: `${KIND_LABEL[item.kind]} · ${how}`,
    versions: usedInVersions(item),
    href: usedInHref(item.documentId),
  };
}
