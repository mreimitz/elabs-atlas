/**
 * DG-153 — the explorer's "New…" items for its current folder (concept RS-11 §6.4): exactly the
 * New diagram (component, template), Import YAML and New folder items the tree's menu offers
 * for that folder, from the same `FolderActions` and the same `folderMenuItems` gating. At
 * Personal's root, New diagram and Import YAML start at the Personal root, as the Personal
 * row's own menu does.
 */
import type { ReactNode } from "react";
import {
  folderSurfaceEntries,
  type DrawnMenuEntry,
} from "../managed/menu-entries";
import type { ManagedFolder } from "../managed/guards";
import { useManagedSession } from "../managed/session";
import { useFolderActions } from "../managed/folder-actions";
import { folderMenu } from "./item-context-menu";

export type NewItemId =
  | "new-diagram"
  | "import-yaml"
  /** DG-201: a folder of Markdown files (`import-folder-dialog.tsx`). */
  | "import-folder"
  | "new-folder"
  /** DG-260: a project folder and its file (`create-project-dialog.tsx`). */
  | "new-project"
  /** DG-256: a product folder and its file (`create-product-dialog.tsx`). */
  | "new-product"
  /** DG-259: a product from a catalog entry, chosen in the reference picker. */
  | "new-product-from-catalog"
  /** DG-157: a Media folder and the upload dialog (`media-actions.tsx`). */
  | "new-media-folder"
  | "upload-pictures"
  /** DG-165: a block of a document's Blocks (`explorer-blocks-actions.tsx`). */
  | "new-block"
  /** Owner 2026-10-28: a catalog folder's own (`catalog-new-items.tsx`). */
  | CatalogNewItemId;

export type CatalogNewItemId = "new-catalog-folder" | "upload-icon";

/**
 * One "New…" item: the folder menu's own entry (so menus draw it with `MenuEntryItems`), plus
 * its icon drawn for a button (the empty folder's).
 */
export type NewItem = DrawnMenuEntry & { id: NewItemId; icon: ReactNode };

/**
 * The "New…" items the person may use in `folder` (none: the folder is read-only to them):
 * the folder menu's own entries (`folderMenu`, `folderMenuEntries`), so the toolbar, the
 * background menu and the item menus cannot disagree.
 */
export function useNewItems(
  folder: ManagedFolder | null,
  known: readonly ManagedFolder[],
): NewItem[] {
  const session = useManagedSession();
  const sets = useFolderActions();
  if (!folder) return [];
  const { actions, items } = folderMenu(session, folder, known, sets);
  // The "new-menu" surface hides everything but the New group (DG-187).
  return folderSurfaceEntries("new-menu", folder, actions, items, known).map(
    (entry): NewItem => ({
      ...entry,
      id: entry.id as NewItemId,
      icon: <entry.Icon aria-hidden="true" />,
    }),
  );
}

/**
 * The catalog's own "New…" items at a place in Public › Catalog (owner 2026-10-28): `path` the
 * catalog folder shown (null: the catalog's top level), `vendor` its vendor (null: a group of
 * vendors). "Upload icon…" adds a picture: at the top level and in Uploaded images to the
 * uploaded images, in a vendor's folder as a new item filed there. "New folder…" adds a folder
 * inside a vendor's folder. Nothing is created in a group, the Design folder or the glyphs.
 */
export function catalogNewItemIds(
  place: { path: string | null; vendor: string | null },
  rights: { folders: boolean; images: boolean },
): CatalogNewItemId[] {
  if (place.path === null) return rights.images ? ["upload-icon"] : [];
  const { vendor } = place;
  if (vendor === null || vendor === "design" || vendor === "lucide") return [];
  if (vendor === "custom") return rights.images ? ["upload-icon"] : [];
  return [
    ...(rights.folders ? (["new-catalog-folder"] as const) : []),
    ...(rights.images ? (["upload-icon"] as const) : []),
  ];
}

/**
 * The New menu's items for the explorer's current location: a document's Media offers its own
 * (Upload pictures, New folder); otherwise the folder's. Never both, so "New folder…" is never
 * drawn twice (the folder's and Media's carry the same words). Inside a catalog folder shown by
 * its path only the catalog's own items are offered (the path names the catalog folder, not the
 * folder a new document would go to); at the catalog's top level they follow the folder's.
 */
export function chooseNewItems<Item>(
  location: {
    media: boolean;
    catalogShown: boolean;
    /** DG-300: the person's Shared with me is shown. */
    shared?: boolean;
  },
  items: {
    shared?: readonly Item[];
    media: readonly Item[];
    folder: readonly Item[];
    catalog: readonly Item[];
  },
): readonly Item[] {
  if (location.media) return items.media;
  if (location.shared) return items.shared ?? [];
  return location.catalogShown
    ? items.catalog
    : [...items.folder, ...items.catalog];
}
