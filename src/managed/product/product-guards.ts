/**
 * DG-256: the response shapes of the Products routes (RS-22 contract §6), read as exactly as the
 * rest of `guards.ts`: a body that deviates is refused as a whole.
 *
 * A restricted asset (one the reader may not read) arrives with `kind` and `title` null; this
 * reader accepts that, so one hidden default never hides the whole product.
 */
import {
  DOCUMENT_KINDS,
  PLAIN_TEXT,
  array,
  boolean,
  etagValue,
  fail,
  iconCatalog,
  integer,
  nullable,
  oneOf,
  parseDiagnostic,
  parseDocument,
  parseFolder,
  parsePublishedDocumentItem,
  parseSubjectDisplay,
  shape,
  string,
  uuid,
  type Diagnostic,
  type DocumentKind,
  type ManagedDocument,
  type ManagedFolder,
  type PublishedDocumentItem,
  type SubjectDisplay,
} from "../guards";
import {
  ASSET_STATUSES,
  headRevisionOf,
  type AssetStatus,
} from "../project/project-guards";
import type { AttributeValue } from "../project/project-descriptor";

/** RS-22 §6 `ProductAsset`: one referenced document as the reader may see it. */
export interface ProductAsset {
  documentId: string;
  /** Null for a restricted asset the reader may not read. */
  kind: DocumentKind | null;
  /** Null for a restricted asset the reader may not read. */
  title: string | null;
  status: AssetStatus;
  publicationId: string | null;
  /**
   * DG-338 (pages in one hop, contract 1.3.0): a draft's head revision, read in one request;
   * null for a published or restricted asset (and from a server before 1.3.0).
   */
  headRevisionId: string | null;
}

/** RS-22 §6 `ProductPicture`: an Image asset with the descriptor's caption and alternative text. */
export interface ProductPicture extends ProductAsset {
  caption: string | null;
  alt: string | null;
  /** DG-314: who made or owns the picture, shown in the full-size viewer. */
  credit: string | null;
}

/** RS-22 §6 `ProductNode`: a product folder the reader may read, with its sub-products. */
export interface ProductNode {
  folderId: string;
  documentId: string;
  name: string;
  slug: string | null;
  summary: string | null;
  iconDocumentId: string | null;
  /** DG-311: `defaults.icon` when it names a catalog entry. */
  iconCatalog: string | null;
  /** The catalog reference the product names, as text. */
  catalog: string | null;
  childCount: number;
  children: ProductNode[];
  /**
   * DG-338 (pages in one hop, contract 1.6.0): a sub-product's icon document as the reader may
   * see it, with the version to read it at in one request; null when the server named none (no
   * icon document, the product tree, `parent`, a server before 1.6.0).
   */
  icon: ProductAsset | null;
}

/** RS-22 §6 `ProductGroupNode`: a folder below Public › Products that holds no product file. */
export interface ProductGroupNode {
  folderId: string;
  name: string;
  group: true;
  children: ProductTreeNode[];
}

export type ProductTreeNode = ProductNode | ProductGroupNode;

export const PRODUCT_DEFAULT_SLOTS = [
  "icon",
  "illustration",
  "documentation",
  "presentation",
] as const;
export type ProductDefaultSlot = (typeof PRODUCT_DEFAULT_SLOTS)[number];

/** RS-22 §6 `ProductResolved.product`: the file's keys with every reference resolved. */
export interface ResolvedProduct {
  name: string;
  slug: string | null;
  summary: string | null;
  catalog: { reference: string; bound: boolean; iconInSync: boolean } | null;
  /** DG-311: `defaults.icon` when it names a catalog entry; `defaults.icon` is then null. */
  iconCatalog: string | null;
  defaults: Record<ProductDefaultSlot, ProductAsset | null>;
  gallery: ProductPicture[];
  children: ProductNode[];
  parent: ProductNode | null;
  /** People by category, in the file's order. */
  people: [string, SubjectDisplay[]][];
  /** Attributes in the file's order. */
  attributes: [string, AttributeValue][];
}

export interface ProductResolved {
  document: ManagedDocument | PublishedDocumentItem;
  /** Null for a reader of the publication alone. */
  etag: string | null;
  revisionId: string;
  publicationId: string | null;
  product: ResolvedProduct;
  diagnostics: Diagnostic[];
}

export interface CreatedProduct {
  folder: ManagedFolder;
  document: ManagedDocument;
}

const TITLE = { min: 1, max: 512, pattern: PLAIN_TEXT };
const SUMMARY = { max: 1_000, pattern: PLAIN_TEXT };
const NOTE = { max: 2_000 };
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const CATEGORY = /^[a-z][a-z0-9-]{0,31}$/;
const ATTRIBUTE_KEY = /^[a-z][a-z0-9-]{0,63}$/;
const TREE_MAX = 5_000;

function id(value: unknown, where: string): string {
  return uuid(value, where, 36);
}

function assetFields(v: Record<string, unknown>, where: string): ProductAsset {
  return {
    documentId: id(v.documentId, `${where}.documentId`),
    kind: nullable(v.kind, `${where}.kind`, (x, w) =>
      oneOf(x, w, DOCUMENT_KINDS),
    ),
    title: nullable(v.title, `${where}.title`, (x, w) => string(x, w, TITLE)),
    status: oneOf(v.status, `${where}.status`, ASSET_STATUSES),
    publicationId: nullable(v.publicationId, `${where}.publicationId`, id),
    headRevisionId: headRevisionOf(v.headRevisionId, where),
  };
}

const ASSET_KEYS = ["documentId", "kind", "title", "status", "publicationId"];

export function parseProductAsset(
  value: unknown,
  where = "ProductAsset",
): ProductAsset {
  return assetFields(
    shape(value, where, ASSET_KEYS, ["headRevisionId"]),
    where,
  );
}

export function parseProductPicture(
  value: unknown,
  where = "ProductPicture",
): ProductPicture {
  const v = shape(
    value,
    where,
    [...ASSET_KEYS, "caption", "alt", "credit"],
    ["headRevisionId"],
  );
  return {
    ...assetFields(v, where),
    caption: nullable(v.caption, `${where}.caption`, (x, w) =>
      string(x, w, NOTE),
    ),
    alt: nullable(v.alt, `${where}.alt`, (x, w) => string(x, w, NOTE)),
    credit: nullable(v.credit, `${where}.credit`, (x, w) => string(x, w, NOTE)),
  };
}

const NODE_KEYS = [
  "folderId",
  "documentId",
  "name",
  "slug",
  "summary",
  "iconDocumentId",
  "catalog",
  "childCount",
  "children",
];

export function parseProductNode(
  value: unknown,
  where = "ProductNode",
): ProductNode {
  const v = shape(value, where, NODE_KEYS, ["iconCatalog", "icon"]);
  return {
    folderId: id(v.folderId, `${where}.folderId`),
    documentId: id(v.documentId, `${where}.documentId`),
    name: string(v.name, `${where}.name`, TITLE),
    slug: nullable(v.slug, `${where}.slug`, (x, w) =>
      string(x, w, { max: 64, pattern: SLUG }),
    ),
    summary: nullable(v.summary, `${where}.summary`, (x, w) =>
      string(x, w, SUMMARY),
    ),
    iconDocumentId: nullable(v.iconDocumentId, `${where}.iconDocumentId`, id),
    iconCatalog: iconCatalog(v.iconCatalog, `${where}.iconCatalog`),
    catalog: nullable(v.catalog, `${where}.catalog`, (x, w) =>
      string(x, w, { min: 1, max: 512 }),
    ),
    childCount: integer(v.childCount, `${where}.childCount`, 0, TREE_MAX),
    children: array(v.children, `${where}.children`, TREE_MAX, (x, w) =>
      parseProductNode(x, w),
    ),
    icon:
      v.icon === undefined || v.icon === null
        ? null
        : parseProductAsset(v.icon, `${where}.icon`),
  };
}

export function parseProductTreeNode(
  value: unknown,
  where = "ProductTreeNode",
): ProductTreeNode {
  if (value !== null && typeof value === "object" && "group" in value) {
    const v = shape(value, where, ["folderId", "name", "group", "children"]);
    if (v.group !== true) fail(`${where}.group`);
    return {
      folderId: id(v.folderId, `${where}.folderId`),
      name: string(v.name, `${where}.name`, TITLE),
      group: true,
      children: array(v.children, `${where}.children`, TREE_MAX, (x, w) =>
        parseProductTreeNode(x, w),
      ),
    };
  }
  return parseProductNode(value, where);
}

/** `GET /api/v1/products`: the products and groups below the root, parents first. */
export function parseProductTree(
  value: unknown,
  where = "ProductTree",
): ProductTreeNode[] {
  const v = shape(value, where, ["tree"]);
  return array(v.tree, `${where}.tree`, TREE_MAX, (x, w) =>
    parseProductTreeNode(x, w),
  );
}

/** An object's own entries with every key matching `key`, at most `max` of them. */
function entries<T>(
  value: unknown,
  where: string,
  max: number,
  key: RegExp,
  read: (value: unknown, where: string) => T,
): [string, T][] {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    fail(where);
  const out = Object.entries(value as Record<string, unknown>);
  if (out.length > max) fail(where);
  return out.map(([name, item]) => {
    if (!key.test(name)) fail(`${where}.${name}`);
    return [name, read(item, `${where}.${name}`)];
  });
}

function attributeValue(value: unknown, where: string): AttributeValue {
  const one = (x: unknown, w: string): string | number | boolean => {
    if (typeof x === "string") return string(x, w, { max: 8_000 });
    if (typeof x === "boolean") return x;
    if (typeof x === "number" && Number.isFinite(x)) return x;
    return fail(w);
  };
  return Array.isArray(value)
    ? array(value, where, 64, one)
    : one(value, where);
}

function parseCatalog(
  value: unknown,
  where: string,
): ResolvedProduct["catalog"] {
  const v = shape(value, where, ["reference", "bound", "iconInSync"]);
  return {
    reference: string(v.reference, `${where}.reference`, { min: 1, max: 512 }),
    bound: boolean(v.bound, `${where}.bound`),
    iconInSync: boolean(v.iconInSync, `${where}.iconInSync`),
  };
}

function parseResolvedProduct(value: unknown, where: string): ResolvedProduct {
  const v = shape(
    value,
    where,
    [
      "name",
      "slug",
      "summary",
      "catalog",
      "defaults",
      "gallery",
      "children",
      "parent",
      "people",
      "attributes",
    ],
    ["iconCatalog"],
  );
  const d = shape(v.defaults, `${where}.defaults`, PRODUCT_DEFAULT_SLOTS);
  const slot = (name: ProductDefaultSlot) =>
    nullable(d[name], `${where}.defaults.${name}`, (x, w) =>
      parseProductAsset(x, w),
    );
  return {
    name: string(v.name, `${where}.name`, TITLE),
    slug: nullable(v.slug, `${where}.slug`, (x, w) =>
      string(x, w, { max: 64, pattern: SLUG }),
    ),
    summary: nullable(v.summary, `${where}.summary`, (x, w) =>
      string(x, w, SUMMARY),
    ),
    catalog: nullable(v.catalog, `${where}.catalog`, parseCatalog),
    iconCatalog: iconCatalog(v.iconCatalog, `${where}.iconCatalog`),
    defaults: {
      icon: slot("icon"),
      illustration: slot("illustration"),
      documentation: slot("documentation"),
      presentation: slot("presentation"),
    },
    gallery: array(v.gallery, `${where}.gallery`, 64, (x, w) =>
      parseProductPicture(x, w),
    ),
    children: array(v.children, `${where}.children`, TREE_MAX, (x, w) =>
      parseProductNode(x, w),
    ),
    parent: nullable(v.parent, `${where}.parent`, (x, w) =>
      parseProductNode(x, w),
    ),
    people: entries(v.people, `${where}.people`, 16, CATEGORY, (x, w) =>
      array(x, w, 64, (y, z) => parseSubjectDisplay(y, z)),
    ),
    attributes: entries(
      v.attributes,
      `${where}.attributes`,
      64,
      ATTRIBUTE_KEY,
      attributeValue,
    ),
  };
}

/** `GET /api/v1/products/{documentId}`: the product with its references resolved. */
export function parseProductResolved(
  value: unknown,
  where = "ProductResolved",
): ProductResolved {
  const v = shape(value, where, [
    "document",
    "etag",
    "revisionId",
    "publicationId",
    "product",
    "diagnostics",
  ]);
  return {
    document:
      v.document &&
      typeof v.document === "object" &&
      "publicationNumber" in v.document
        ? parsePublishedDocumentItem(v.document, `${where}.document`)
        : parseDocument(v.document, `${where}.document`),
    etag: nullable(v.etag, `${where}.etag`, etagValue),
    revisionId: id(v.revisionId, `${where}.revisionId`),
    publicationId: nullable(v.publicationId, `${where}.publicationId`, id),
    product: parseResolvedProduct(v.product, `${where}.product`),
    diagnostics: array(v.diagnostics, `${where}.diagnostics`, 1_000, (x, w) =>
      parseDiagnostic(x, w),
    ),
  };
}

/** `POST /api/v1/products`: the new product folder and its product file. */
export function parseCreatedProduct(
  value: unknown,
  where = "ProductCreated",
): CreatedProduct {
  const v = shape(value, where, ["folder", "document"]);
  return {
    folder: parseFolder(v.folder, `${where}.folder`),
    document: parseDocument(v.document, `${where}.document`),
  };
}
