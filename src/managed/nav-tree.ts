/**
 * The side bar's tree rules, shared by the side bar (`navigation.tsx`) and the reference picker
 * (owner report 2026-11-06: "why can i not simply have the same tree like i normally see on the
 * left nav bar to pick from"): the areas in their order with their names and icons, a folder
 * row's icon, which child folders and documents a folder shows and in what order, and which
 * Shared folders are listed at the top of Shared with me. One rule, two renderers.
 */
import {
  Folder,
  FolderKanban,
  FolderLock,
  Globe,
  Library,
  Package,
  Users,
  type LucideIcon,
} from "lucide-react";
import { childFolders, fixedFirst, topFolders } from "./areas";
import type { ManagedFolder } from "./guards";
import {
  inOpenAreaTree,
  sidebarDocuments,
  type FolderListing,
} from "./library-collections";
import { NAV_LABELS } from "./nav-labels";
import { isProfileFolder, shownChildFolders } from "./profile/profile-folder";

/** The side bar's top-level areas. */
export type NavAreaId = "personal" | "shared" | "public" | "catalog";

/** The areas in the side bar's order. */
export const NAV_AREAS: readonly NavAreaId[] = [
  "personal",
  "shared",
  "public",
  "catalog",
];

/** Each area's name, as the side bar shows it. */
export const NAV_AREA_LABELS: Readonly<Record<NavAreaId, string>> = {
  personal: NAV_LABELS.personal,
  shared: NAV_LABELS.shared,
  public: NAV_LABELS.public,
  catalog: NAV_LABELS.catalog,
};

/** Each area's icon, as the side bar shows it. */
export const NAV_AREA_ICONS: Readonly<Record<NavAreaId, LucideIcon>> = {
  personal: FolderLock,
  shared: Users,
  public: Globe,
  catalog: Library,
};

/**
 * A folder row's icon: Public/Projects (DG-260) and Public/Products (DG-256) have their own,
 * every other folder the folder icon. `null` for a project or product folder: it shows its own
 * mark (`ProfileGlyph`).
 */
export function navFolderIcon(
  folder: Pick<ManagedFolder, "profile" | "slot">,
): LucideIcon | null {
  if (folder.profile) return null;
  if (folder.slot === "public-projects") return FolderKanban;
  if (folder.slot === "public-products") return Package;
  return Folder;
}

/**
 * The child folders a folder shows, in the side bar's order: the fixed ones first, then by name;
 * none beneath a project, only the sub-products beneath a product (DG-315).
 */
export function navChildFolders(
  folder: ManagedFolder,
  known: readonly ManagedFolder[],
): ManagedFolder[] {
  return fixedFirst(shownChildFolders(folder, childFolders(known, folder.id)));
}

/**
 * The documents a folder lists, in the side bar's order (natural order by title); none in a
 * project or product folder (DG-315), no catalog entry at the Catalog root.
 */
export function navFolderDocuments<
  T extends Pick<FolderListing, "kind" | "title">,
>(folder: Pick<ManagedFolder, "slot" | "profile">, items: readonly T[]): T[] {
  return isProfileFolder(folder) ? [] : [...sidebarDocuments(folder, items)];
}

/** The Shared folders listed in Shared with me: the tops, never a Public or Catalog folder. */
export function navSharedTops(
  shared: readonly ManagedFolder[],
  known: readonly ManagedFolder[],
): ManagedFolder[] {
  return topFolders(shared).filter(
    (folder) => folder.slot === undefined && !inOpenAreaTree(folder.id, known),
  );
}
