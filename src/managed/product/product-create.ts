/**
 * DG-256: where "New product…" is offered and what its form checks, kept pure for the tests.
 *
 * The server decides (RS-22 contract §5, `createProduct`): a product is made in Public › Products
 * or any folder below it (a group or a product, whose sub-product it becomes) by an administrator
 * or a co-owner there, or in any folder of the caller's own Personal tree (the root included). The menu
 * follows that so nobody is offered a request the server refuses, and offers nothing inside a
 * project folder (a project holds no products).
 */
import type { CatalogEntry } from "../../catalog/catalog-entry";
import type { FolderProfile, ManagedFolder } from "../guards";
import type { ProductFromCatalogCreated } from "../product-from-catalog";
import { nearestSlot } from "../folder-slots";
import {
  nameProblem,
  slugFromName,
  slugProblem,
} from "../project/project-descriptor";

type Known = readonly (Pick<ManagedFolder, "id" | "parentId" | "slot"> & {
  profile?: FolderProfile | null;
})[];

const MAX_DEPTH = 64;

/** The longest summary a product file takes (RS-22 contract §2). */
export const PRODUCT_SUMMARY_MAX = 1_000;

/** Whether `folderId` is a project folder or sits below one, among `known`. */
export function inProjectFolder(folderId: string, known: Known): boolean {
  const byId = new Map(known.map((folder) => [folder.id, folder]));
  let current = byId.get(folderId);
  for (let depth = 0; current && depth < MAX_DEPTH; depth += 1) {
    if (current.profile?.kind === "project") return true;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return false;
}

/**
 * Whether "New product…" is offered on `folder`. `personal`: the folder is in the caller's own
 * Personal tree. Otherwise the caller holds a set of actions that may create in this Public
 * folder (an administrator's, or a co-owner's inside the folder they co-own).
 */
export function productCreateHere(
  folder: Pick<ManagedFolder, "id">,
  known: Known,
  where: { personal: boolean },
): boolean {
  if (inProjectFolder(folder.id, known)) return false;
  // DG-297: any folder of the own Personal tree, the root included (it has no fixed folders;
  // the server accepts the root as parent).
  if (where.personal) return nearestSlot(folder.id, known) === undefined;
  return nearestSlot(folder.id, known) === "public-products";
}

/** The form's state: the slug follows the name until the person edits it. */
export interface ProductForm {
  name: string;
  slug: string;
  /** The person typed in the slug field: the name no longer changes it. */
  slugEdited: boolean;
  summary: string;
}

export const EMPTY_PRODUCT_FORM: ProductForm = Object.freeze({
  name: "",
  slug: "",
  slugEdited: false,
  summary: "",
});

/** The form after the name changed. */
export function withProductName(form: ProductForm, name: string): ProductForm {
  return {
    ...form,
    name,
    slug: form.slugEdited ? form.slug : slugFromName(name),
  };
}

/** The form after the person typed in the slug field (an emptied field follows the name again). */
export function withProductSlug(form: ProductForm, slug: string): ProductForm {
  return slug === ""
    ? { ...form, slug: slugFromName(form.name), slugEdited: false }
    : { ...form, slug, slugEdited: true };
}

/** What is wrong with the form, per field; empty when it may be sent. */
export function productFormProblems(form: ProductForm): {
  name?: string;
  slug?: string;
  summary?: string;
} {
  const name = nameProblem(form.name);
  const slug = slugProblem(form.slug);
  const summary =
    [...form.summary].length > PRODUCT_SUMMARY_MAX
      ? PRODUCT_CREATE_LABELS.summaryLong
      : null;
  return {
    ...(name ? { name } : {}),
    ...(slug ? { slug } : {}),
    ...(summary ? { summary } : {}),
  };
}

export const PRODUCT_CREATE_LABELS = {
  menu: "New product…",
  title: "New product",
  inPersonal: (folder: string) =>
    `The product is created inside “${folder}” and stays private until you publish its folder.`,
  inPublic: (folder: string) =>
    `The product is created inside “${folder}” in Public › Products.`,
  name: "Name",
  slug: "Slug",
  slugHint:
    "Lowercase letters, digits and hyphens. Follows the name until you change it.",
  summary: "Summary",
  summaryHint: "Optional. One or two sentences about the product.",
  summaryLong: `Use at most ${PRODUCT_SUMMARY_MAX} characters.`,
  create: "Create",
  working: "Creating…",
  cancel: "Cancel",
  /** DG-259: the Create menu's entry beside "New product…" (owner 2026-10-31). */
  fromCatalogMenu: "From catalog entry…",
  /** DG-259: a catalog entry's own menu entry (owner 2026-10-31). */
  fromEntryMenu: "Create product from this entry",
  fromCatalogPickTitle: "Choose a catalog entry",
  fromCatalogWorking: "Creating the product…",
  fromCatalogCreated: "Product created.",
  fromCatalogEntryIcon: "The product shows the catalog entry's icon.",
  fromCatalogIncomplete: "The product was created but not finished.",
} as const;

// ---------------------------------------------------------------------------------------------
// DG-259: a product from a catalog entry.

/** `catalog/<vendor>/<key>`: the only reference the server makes a product from. */
const VENDOR_ENTRY = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/;

/**
 * Whether a product may be made from `entry`: a vendor's own entry (never a part, never the
 * icon-only glyphs) that no Public product binds yet (`entry.product`, DG-258). The server
 * refuses the others (`not-found`, `product-catalog-bound`).
 */
export function productFromEntryAllowed(
  entry: EntryIdentity & Pick<CatalogEntry, "part" | "product">,
): boolean {
  return (
    entry.part === undefined &&
    entry.product === undefined &&
    entry.vendor !== "lucide" &&
    ownEntry(entry)
  );
}

type EntryIdentity = Pick<
  CatalogEntry,
  "name" | "vendor" | "slug" | "legacyName" | "folder"
>;

/**
 * Whether `entry` is a vendor's own `<vendor>/<slug>` entry. The catalog's folder tree
 * renames entries to their folder path (`vendor/analytics/reporting/alerting`) and keeps the
 * `<vendor>/<slug>` identity as `legacyName`; a pack entry has neither.
 */
function ownEntry(entry: EntryIdentity): boolean {
  const identity = `${entry.vendor}/${entry.slug}`;
  return (
    VENDOR_ENTRY.test(identity) &&
    (entry.name === identity ||
      entry.legacyName === identity ||
      (entry.folder !== undefined &&
        entry.name === `${entry.folder}/${entry.slug}`))
  );
}

/**
 * The reference `createProductFromCatalog` names an entry by: `catalog/<vendor>/<slug>`,
 * also for an entry the folder tree shows under a longer path.
 */
export function productFromEntryReference(
  entry: Pick<CatalogEntry, "vendor" | "slug">,
) {
  return `catalog/${entry.vendor}/${entry.slug}`;
}

/**
 * The reference to send for a picked entry reference (`catalog/<entry name>`, as the reference
 * picker names it): `catalog/<vendor>/<slug>` of the entry `entryOf` finds under that name, so
 * an entry shown under its folder path is sent by the identity the server takes. A name
 * `entryOf` does not know is sent unchanged, for the server to refuse.
 */
export function productFromPickedReference(
  reference: string,
  entryOf: (name: string) => Pick<CatalogEntry, "vendor" | "slug"> | undefined,
): string {
  const name = reference.startsWith("catalog/")
    ? reference.slice("catalog/".length)
    : null;
  const entry = name === null ? undefined : entryOf(name);
  return entry === undefined ? reference : productFromEntryReference(entry);
}

/** What the person is told after `createProductFromCatalog` answered. */
export interface ProductFromCatalogNotice {
  tone: "success" | "warning";
  title: string;
  description?: string;
}

/**
 * The notice for a create's answer: a later step that failed after the product was made
 * (`incomplete`) is said with its message, the product being there and editable; a product
 * without its own icon says it shows the entry's.
 */
export function productFromCatalogNotice(
  created: Pick<ProductFromCatalogCreated, "icon" | "incomplete">,
): ProductFromCatalogNotice {
  const t = PRODUCT_CREATE_LABELS;
  if (created.incomplete)
    return {
      tone: "warning",
      title: t.fromCatalogIncomplete,
      description: created.incomplete.message,
    };
  return created.icon === "catalog"
    ? {
        tone: "success",
        title: t.fromCatalogCreated,
        description: t.fromCatalogEntryIcon,
      }
    : { tone: "success", title: t.fromCatalogCreated };
}
