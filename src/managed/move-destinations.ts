/**
 * The destinations "Move to…" offers (DG-73 step 4, DG-299), apart from the dialog so they can be
 * tested without the component library. The server decides every move; these lists only leave
 * out what it would refuse for certain.
 */
import {
  AREA_LABELS,
  childFolders,
  descendantIds,
  sharedFolderLabel,
  sharedFolderText,
  topFolders,
} from "./areas";
import type { MoveKind } from "./client";
import type { DocumentKind, ManagedFolder, MovePreview } from "./guards";
import { folderPath } from "./folder-path";
import { inCatalogArea } from "./library-collections";

export interface MoveTarget {
  kind: MoveKind;
  id: string;
  name: string;
  /** The folder it is in now (a document's folder, a folder's parent). */
  currentFolderId: string | null;
  /**
   * DG-299: a moved document's kind, when the caller knows it. Only a diagram or a component
   * from outside the Catalog is offered Catalog folders, as only those the server lets in.
   */
  documentKind?: DocumentKind;
  /**
   * A drop onto a folder already asked the server about this move: open with that destination
   * chosen and its preview shown, so the person confirms exactly what was checked.
   */
  preview?: MovePreview;
}

export interface DestinationOption {
  folder: ManagedFolder;
  depth: number;
  label: string;
  /** Authorized ancestor names for distinguishing duplicate folder names. */
  path?: string;
}

/** Depth-first destination options under `tops`, skipping `excluded` subtrees. */
export function destinationOptions(
  folders: readonly ManagedFolder[],
  tops: readonly ManagedFolder[],
  excluded: ReadonlySet<string>,
  label: (folder: ManagedFolder) => string = (folder) => folder.name,
): DestinationOption[] {
  const out: DestinationOption[] = [];
  const seen = new Set<string>();
  const visit = (folder: ManagedFolder, depth: number) => {
    if (excluded.has(folder.id) || seen.has(folder.id) || depth > 32) return;
    seen.add(folder.id);
    out.push({
      folder,
      depth,
      label: label(folder),
      path: folderPath(folder.id, folders) ?? label(folder),
    });
    for (const child of childFolders(folders, folder.id))
      visit(child, depth + 1);
  };
  for (const top of tops) visit(top, 0);
  return out;
}

/**
 * DG-299: the document kinds the server lets into the Catalog from elsewhere: no kind's
 * `refusedSlots` names the Catalog root (`server/managed/asset-kinds.mjs`), and a catalog entry
 * never moves into or out of the Catalog (`catalogMove` in `server/managed/move-services.mjs`).
 */
export const CATALOG_ENTERING_KINDS: ReadonlySet<string> = new Set([
  "diagram",
  "component",
]);

/**
 * The destination groups for `target` (DG-73, DG-299). An item in the Catalog moves only within
 * it: the Catalog group alone, holding the folders the person manages there (every one, the
 * root included, for an administrator; for a folder owner the folders they own and those below;
 * the server asks the same, `contributor` or `folder-owner` on the destination, and in the
 * Catalog only an owner listed on an ordinary folder counts). Any other item is offered Personal
 * and Shared with me, and the Catalog group only when it is a document of a kind the server lets
 * into the Catalog. A folder from outside never is: its contents are not known here, and a
 * catalog entry or a kind the Catalog refuses inside it would be refused.
 */
export function moveDestinationGroups(input: {
  target: MoveTarget | null;
  folders: readonly ManagedFolder[];
  /** Whether the person manages a folder (`managesFolder`: in the Catalog, an administrator or
   * an owner listed on an ordinary folder at or above it). */
  manages: (folder: ManagedFolder) => boolean;
  personalRoot: ManagedFolder | null;
  sharedList: readonly ManagedFolder[];
}): DestinationGroup[] {
  const { target, folders, manages, personalRoot, sharedList } = input;
  const excluded = new Set<string>();
  if (target?.kind === "folder") {
    excluded.add(target.id);
    for (const child of descendantIds(folders, target.id)) excluded.add(child);
  }
  const at =
    target?.kind === "folder" ? target.id : (target?.currentFolderId ?? null);
  const inCatalog = at !== null && inCatalogArea(at, folders);
  const catalogRoot = folders.find((f) => f.slot === "catalog-root");
  const catalogOptions =
    catalogRoot &&
    (inCatalog ||
      (target?.kind === "document" &&
        target.documentKind !== undefined &&
        CATALOG_ENTERING_KINDS.has(target.documentKind)))
      ? destinationOptions(folders, [catalogRoot], excluded, (f) =>
          f.id === catalogRoot.id ? AREA_LABELS.catalog : f.name,
        ).filter((option) => manages(option.folder))
      : [];
  const catalog = { title: AREA_LABELS.catalog, options: catalogOptions };
  if (inCatalog) return [catalog];
  const personalIds = new Set(
    personalRoot
      ? [personalRoot.id, ...descendantIds(folders, personalRoot.id)]
      : [],
  );
  const sharedTops = topFolders(
    sharedList.filter((f) => !personalIds.has(f.id)),
  );
  return [
    {
      title: AREA_LABELS.personal,
      options: destinationOptions(
        folders,
        personalRoot ? [personalRoot] : [],
        excluded,
        (f) => (f.id === personalRoot?.id ? AREA_LABELS.personal : f.name),
      ),
    },
    {
      title: AREA_LABELS.shared,
      options: destinationOptions(
        folders,
        sharedTops,
        new Set([...excluded, ...personalIds]),
        (f) => sharedFolderText(sharedFolderLabel(f)),
      ),
    },
    catalog,
  ];
}

export interface DestinationGroup {
  title: string;
  options: DestinationOption[];
}
