import { defineRoutes } from "./table.mjs";
import { TransportError, publicError } from "./transport.mjs";
import {
  invalid,
  paginate,
  protectedRead,
  protectedWrite,
  queryValue,
  writeError,
} from "./domain.mjs";
import { projectError } from "./projects.mjs";
import { PRODUCT_LIST_INCLUDES } from "../product-attributes.mjs";

/**
 * Products over HTTP (DG-256, RS-22 contract §6; x-work-item DG-256):
 *
 * - `GET /api/v1/products` (listProducts): `ProductTree` below Public ›
 *   Products, or below `?root=<folderId>`, `?depth=` levels deep (1 to 16,
 *   the whole tree by default); no cursor. DG-314: `?include=` a comma list
 *   of `attributes`, `gallery`, `defaults` adds those keys to each product
 *   (at most 200 products, else 429). Any other query key is 400.
 * - `GET /api/v1/products/{documentId}` (getProduct): `ProductResolved`
 *   with the strong `ETag` of that body (DG-338): 304 to a matching
 *   If-None-Match. The edits' If-Match token is the body's `etag`.
 * - `POST /api/v1/products` (createProduct): `CreateProduct`, answered 201
 *   `ProductCreated` with the new document's `ETag`; no If-Match.
 * - `GET /api/v1/products/{documentId}/uses` (listProductUses, DG-258):
 *   sealed cursor pages of `ProductUses`, `?subproducts=true|false` and
 *   `?via=product|catalog|asset` bound into the cursor; the first page also
 *   carries `counts`.
 * - `POST /api/v1/products/from-catalog` (createProductFromCatalog, DG-259):
 *   `CreateProductFromCatalog`, answered 201 `ProductFromCatalogCreated`; no
 *   If-Match, no ETag. A second or third step that fails after the product
 *   exists is still 201, with `icon: "none"` and `incomplete` `{code,
 *   message}` (the error's public form), so the caller learns the product.
 * - `PUT /api/v1/products/{documentId}/defaults`, `…/people`, `…/children`
 *   and `…/gallery` (setProductDefault, setProductPeople,
 *   setProductChildren, setProductGallery; DG-257): one key of the product
 *   file through the preserving YAML path, with a required `If-Match`;
 *   answers `ProductResolved` with the new `ETag`. Someone who may read the
 *   product but not edit it is 403 (as for a project), someone who cannot
 *   read it 404.
 * - `PUT /api/v1/products/{documentId}/attributes` and `…/catalog`
 *   (setProductAttributes, setProductCatalog; DG-314): the same, for the
 *   product's attributes (`merge`) and its catalog binding; both take
 *   `dryRun`, and a write that changes nothing appends no revision. A
 *   refused value is 422 whose message names its JSON Pointer.
 *
 * Reads and writes go through `dependencies.products` (project-services.mjs
 * and used-in-services.mjs), which authorize every item for the caller;
 * nothing here evaluates policy.
 * The write takes the ordinary CSRF, Origin and JSON body checks of
 * `protectedWrite`; refusals map as for any command (a create the caller
 * may not make is 404, as for any folder create).
 */
const METHODS = Object.freeze([
  "listProducts",
  "getProduct",
  "createProduct",
  // DG-257: the key-by-key edits.
  "setProductDefault",
  "setProductPeople",
  "setProductChildren",
  "setProductGallery",
  // DG-314: attributes and the catalog binding.
  "setProductAttributes",
  "setProductCatalog",
]);
const ADAPTER_METHODS = Object.freeze([...METHODS, "productUses"]);

/** `{parentFolderId, name, slug, summary}`: 1,000 characters with escapes fit. */
export const PRODUCT_BODY_BYTES = 16 * 1024;

/**
 * An edit's body (DG-257): 256 children ids, or 64 subjects of up to 256
 * characters each, fit.
 */
export const PRODUCT_EDIT_BODY_BYTES = 32 * 1024;

/**
 * - `products`: `createProjectServices(...)` (its product methods).
 * - `usedIn`: `createUsedIn(serviceConfig)` (its `productUses`).
 * - `pagination`, `tenantId`: as the read adapter's.
 * - `fromCatalog` (optional, DG-259): `createProductFromCatalogService(...)`,
 *   whose one method the adapter adds. Nothing else of it is reachable.
 */
export function productAdapter({
  products,
  usedIn,
  pagination,
  tenantId,
  fromCatalog = null,
} = {}) {
  if (
    METHODS.some((name) => typeof products?.[name] !== "function") ||
    typeof usedIn?.productUses !== "function" ||
    typeof pagination?.begin !== "function" ||
    typeof pagination?.page !== "function" ||
    typeof tenantId !== "string" ||
    !tenantId
  )
    throw new Error("Product routes require the product services.");
  if (
    fromCatalog !== null &&
    typeof fromCatalog?.createProductFromCatalog !== "function"
  )
    throw new Error("The catalog create requires its service.");
  return Object.freeze({
    tenantId,
    pagination,
    ...Object.fromEntries(
      METHODS.map((name) => [name, (args) => products[name](args)]),
    ),
    productUses: (args) => usedIn.productUses(args),
    ...(fromCatalog
      ? {
          createProductFromCatalog: (args) =>
            fromCatalog.createProductFromCatalog(args),
        }
      : {}),
  });
}

/** Presents `dependencies.products` as both the read and the write service. */
function withProducts(handler) {
  return (context) => {
    const products = context.dependencies?.products;
    const usable =
      products &&
      ADAPTER_METHODS.every((name) => typeof products[name] === "function");
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads: usable ? products : undefined,
        writes: usable ? products : undefined,
      },
    });
  };
}

const depth = (value) => {
  if (!/^(?:[1-9]|1[0-6])$/.test(value)) throw invalid();
  return Number(value);
};

/** DG-314: `?include=attributes,gallery,defaults` (each at most once). */
const include = (value) => {
  const list = value.split(",");
  if (
    list.length > PRODUCT_LIST_INCLUDES.length ||
    new Set(list).size !== list.length ||
    !list.every((key) => PRODUCT_LIST_INCLUDES.includes(key))
  )
    throw invalid();
  return list;
};

const listProducts = withProducts(
  protectedRead(
    { query: { root: queryValue.uuid, depth, include }, mapError: writeError },
    async ({ actor, query, reads }) => ({
      body: await reads.listProducts({
        actor,
        ...(query.root === undefined ? {} : { rootFolderId: query.root }),
        ...(query.depth === undefined ? {} : { depth: query.depth }),
        ...(query.include === undefined ? {} : { include: query.include }),
      }),
    }),
  ),
);

/**
 * DG-338 (pages in one hop): a conditional read. The `ETag` is the strong tag of this reader's
 * whole body (`protectedRead` with `conditional`), computed after the service authorized the
 * reader and resolved every reference for them, and a matching `If-None-Match` is 304 with no
 * body; a refused reader gets the refusal. The product edits' `If-Match` token stays the body's
 * `etag` (the document's ETag); this header no longer carries it.
 */
const getProduct = withProducts(
  protectedRead(
    { mapError: writeError, conditional: true },
    async ({ actor, params, reads }) => {
      const { value } = await reads.getProduct({
        actor,
        documentId: params.documentId,
      });
      return { body: value };
    },
  ),
);

const createProduct = withProducts(
  protectedWrite(
    { status: 201, ifMatch: "forbidden", mapError: writeError },
    async ({ actor, body, requestId, writes }) => {
      const { value, etag } = await writes.createProduct({
        actor,
        input: body,
        requestId,
      });
      return { body: value, etag };
    },
  ),
);

const listProductUses = withProducts(
  protectedRead(
    {
      query: {
        subproducts: queryValue.oneOf("true", "false"),
        via: queryValue.oneOf("product", "catalog", "asset"),
        cursor: queryValue.cursor,
        limit: queryValue.limit,
      },
    },
    async ({ actor, params, query, reads }) => {
      const filters = {
        documentId: params.documentId,
        subproducts: query.subproducts === "true",
        via: query.via ?? null,
      };
      // The first page's counts ride beside the sealed page.
      let counts;
      const page = await paginate({
        actor,
        reads,
        purpose: "products.uses",
        filters,
        query,
        list: async ({ position, limit }) => {
          const { counts: first, ...result } = await reads.productUses({
            actor,
            ...filters,
            position,
            limit,
          });
          counts = first;
          return result;
        },
      });
      return { body: counts ? { ...page, counts } : page };
    },
  ),
);

/**
 * The catalog create's answer (DG-259), shared by the route below and the MCP product
 * facade's `from-catalog` verb (DG-335 E3): the service's `ProductFromCatalogCreated`, or,
 * when a second or third step failed after the product exists (`error.created`), the same
 * body with `icon: "none"` and `incomplete` `{code, message}` (the error's public form under
 * `writeError`), so the caller learns the product. Any other failure is thrown.
 */
export async function createProductFromCatalogAnswer(
  products,
  { actor, input, requestId },
) {
  try {
    return await products.createProductFromCatalog({
      actor,
      input,
      requestId,
    });
  } catch (error) {
    if (!error?.created) throw error;
    const { code, message } = publicError(writeError(error));
    return {
      documentId: error.created.documentId,
      folderId: error.created.folderId,
      iconDocumentId: null,
      icon: "none",
      incomplete: { code, message },
    };
  }
}

/** The catalog create, 503 when composition offers no catalog create. */
const createFromCatalog = (context) => {
  const products = context.dependencies?.products;
  return protectedWrite(
    { status: 201, ifMatch: "forbidden", mapError: writeError },
    async ({ actor, body, requestId }) => ({
      body: await createProductFromCatalogAnswer(products, {
        actor,
        input: body,
        requestId,
      }),
    }),
  )({
    ...context,
    dependencies: {
      ...context.dependencies,
      writes:
        typeof products?.createProductFromCatalog === "function"
          ? products
          : undefined,
    },
  });
};

// eslint-disable-next-line no-control-regex -- control characters are not shown
const CONTROL = /[\u0000-\u001f\u007f]/g;

/**
 * DG-314: a refused attribute or catalog value (`invalid-content` carrying
 * `diagnostics` with JSON Pointer paths, project-services.mjs) is 422 whose
 * message names the first three, so a client can fix exactly those values
 * without the MCP tool's `path`. The pointers and messages are the
 * request's own keys and the server's text; nothing of the file is shown.
 * DG-443: a stored product text past a YAML write bound (`yamlLimit`,
 * safe-yaml.mjs `yamlLimitError`) is that 422 naming the bound, the server's
 * sentence (its diagnostics carry no pointer), as MCP names it.
 */
export function productEditError(error) {
  if (
    error?.name === "StoreError" &&
    error.code === "invalid-content" &&
    error.yamlLimit === true &&
    typeof error.diagnostics?.[0]?.message === "string"
  )
    return new TransportError(
      422,
      "validation-failed",
      `Content failed validation: ${error.diagnostics[0].message.replace(CONTROL, "").slice(0, 400)}`,
    );
  const diagnostics =
    error?.name === "StoreError" &&
    error.code === "invalid-content" &&
    Array.isArray(error.diagnostics)
      ? // Only the edit's own problems, named by a JSON Pointer; a save's
        // diagnostics keep the ordinary message, as before DG-314.
        error.diagnostics.filter(
          (d) => typeof d?.path === "string" && d.path.startsWith("/"),
        )
      : [];
  if (!diagnostics.length) return projectError(error);
  const named = diagnostics
    .slice(0, 3)
    .map(
      ({ path, message }) =>
        `${path.replace(CONTROL, "").slice(0, 200)}: ${String(message).replace(CONTROL, "").slice(0, 400)}`,
    )
    .join("; ");
  return new TransportError(
    422,
    "validation-failed",
    `Content failed validation: ${named}`,
  );
}

/** A key-by-key edit (DG-257) with a required If-Match. */
const productEdit = (method) =>
  withProducts(
    protectedWrite(
      { ifMatch: "required", mapError: productEditError },
      async ({ actor, params, body, ifMatch, requestId, writes }) => {
        const { value, etag } = await writes[method]({
          actor,
          documentId: params.documentId,
          input: body,
          ifMatch,
          requestId,
        });
        return { body: value, etag };
      },
    ),
  );

export const productRoutes = defineRoutes([
  {
    name: "products-list",
    method: "GET",
    path: "/api/v1/products",
    handler: listProducts,
  },
  {
    name: "products-create",
    method: "POST",
    path: "/api/v1/products",
    maxBodyBytes: PRODUCT_BODY_BYTES,
    handler: createProduct,
  },
  {
    name: "products-create-from-catalog",
    method: "POST",
    path: "/api/v1/products/from-catalog",
    maxBodyBytes: PRODUCT_BODY_BYTES,
    handler: createFromCatalog,
  },
  {
    name: "products-get",
    method: "GET",
    path: "/api/v1/products/{documentId}",
    handler: getProduct,
  },
  {
    name: "products-uses",
    method: "GET",
    path: "/api/v1/products/{documentId}/uses",
    handler: listProductUses,
  },
  ...[
    ["defaults", "setProductDefault"],
    ["people", "setProductPeople"],
    ["children", "setProductChildren"],
    ["gallery", "setProductGallery"],
    ["attributes", "setProductAttributes"],
    ["catalog", "setProductCatalog"],
  ].map(([suffix, method]) => ({
    name: `products-${suffix}`,
    method: "PUT",
    path: `/api/v1/products/{documentId}/${suffix}`,
    maxBodyBytes: PRODUCT_EDIT_BODY_BYTES,
    handler: productEdit(method),
  })),
]);
