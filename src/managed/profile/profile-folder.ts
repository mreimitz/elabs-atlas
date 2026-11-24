/**
 * What opening a profile folder opens (DG-260 projects, DG-256 products): a project or product
 * folder's name opens its file's page (the project page, DG-260; the product page, DG-257). Any
 * other folder opens as a folder (null).
 *
 * DG-315 (owner 2026-11-05): "In the UI a Project is a Project, one asset item." A profile
 * folder is drawn as one item that opens its page; the files it holds (its profile file, its
 * documents, its pictures) are never listed beneath it. A project shows nothing beneath it; a
 * product shows only its sub-products (its child folders that are products themselves, each
 * following the same rule), so a product without sub-products is one item too. The sidebar tree
 * and the Explorer read the same rule from here.
 */
import type { ManagedFolder } from "../guards";

type Profiled = Pick<ManagedFolder, "profile">;

/** A project folder (DG-260): one item, nothing beneath it. */
export function isProjectFolder(folder: Profiled | null | undefined): boolean {
  return folder?.profile?.kind === "project";
}

/** A product folder (DG-256): one item, only its sub-products beneath it. */
export function isProductFolder(folder: Profiled | null | undefined): boolean {
  return folder?.profile?.kind === "product";
}

/** A project or product folder: its own documents are never listed (DG-315). */
export function isProfileFolder(folder: Profiled | null | undefined): boolean {
  return isProjectFolder(folder) || isProductFolder(folder);
}

/**
 * The child folders shown beneath `folder`: none beneath a project, the sub-products beneath a
 * product, every one beneath any other folder.
 */
export function shownChildFolders<T extends Profiled>(
  folder: Profiled,
  children: readonly T[],
): T[] {
  if (isProjectFolder(folder)) return [];
  if (isProductFolder(folder)) return children.filter(isProductFolder);
  return [...children];
}

/**
 * Whether `folder` is drawn as one item with nothing beneath it: a project, or a product without
 * sub-products. Its sidebar row has no chevron and its Explorer row opens no column.
 */
export function isOneItemFolder(
  folder: Profiled,
  children: readonly Profiled[],
): boolean {
  return (
    isProfileFolder(folder) && shownChildFolders(folder, children).length === 0
  );
}

/** The "New…" and import items of a folder's menu: each makes something inside the folder. */
const CREATES_INSIDE = [
  "new-diagram",
  "import-file",
  "import-folder",
  "new-folder",
  "new-project",
  "new-product",
  "new-product-from-catalog",
] as const;

/** What a product's menu still makes inside it: a sub-product, which the tree shows. */
const SHOWN_IN_PRODUCT: readonly string[] = [
  "new-product",
  "new-product-from-catalog",
];

/**
 * DG-315 (owner 2026-11-05): whether a folder's menu offers `item` on `folder`. A project shows
 * nothing beneath it, so none of the "New…" or import items is offered on it; a product shows
 * only its sub-products, so only New product… (and From catalog entry…) is. Every other item,
 * and every item on any other folder, is offered as before.
 */
export function offeredOnProfileFolder(
  folder: Profiled,
  item: string,
): boolean {
  if (!(CREATES_INSIDE as readonly string[]).includes(item)) return true;
  if (isProjectFolder(folder)) return false;
  if (isProductFolder(folder)) return SHOWN_IN_PRODUCT.includes(item);
  return true;
}

export function profilePageOf(folder: Profiled): string | null {
  const profile = folder.profile;
  if (profile?.kind === "project" || profile?.kind === "product")
    return profile.documentId;
  return null;
}
