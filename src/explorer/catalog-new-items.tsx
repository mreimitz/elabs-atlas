/**
 * Owner 2026-10-28 — the New menu in the Catalog area: "New folder…" in a vendor's folder (the
 * sidebar tree's "New catalog folder" dialog) and "Upload icon…" (`CatalogIconUploadDialog`).
 * Which are offered where is `catalogNewItemIds`; the dialogs open from the toolbar, the
 * background menu and the empty folder alike.
 */
import { useEffect, useSyncExternalStore } from "react";
import { FolderPlus, ImageUp } from "lucide-react";
import { NewCatalogFolderDialog } from "../catalog/catalog-folder-tree";
import {
  CatalogIconUploadDialog,
  type IconUploadTarget,
} from "./catalog-icon-upload-dialog";
import { catalogService, useCatalog } from "../catalog/catalog-service";
import { DESIGN_VENDOR } from "../catalog/design-shelf";
import {
  useCatalogAdministrator,
  useCatalogFoldersEditable,
} from "../catalog/use-catalog-editable";
import { onStorageAccount } from "../managed/account-storage";
import { createStore } from "../state/create-store";
import { focusSoon } from "../shell/focus";
import { catalogNewItemIds, type NewItem } from "./explorer-new-items";

export const CATALOG_NEW_LABELS = {
  newFolder: "New folder…",
  uploadIcon: "Upload icon…",
} as const;

type CatalogRequest =
  | { kind: "folder"; parent: string; trigger: HTMLElement | null }
  | { kind: "icon"; target: IconUploadTarget; trigger: HTMLElement | null };

const requestStore = createStore<{ request: CatalogRequest | null }>({
  request: null,
});
const closeRequest = () => requestStore.set({ request: null });

// A dialog belongs to the person who opened it: another account never gets it.
onStorageAccount(closeRequest);

/**
 * The catalog's New items at `path` (null: the catalog's top level) while `shown` (the explorer
 * is in the Catalog area): folders for those who may change the folder tree, icons for
 * administrators, both only while the server's catalog is loaded.
 */
export function useCatalogNewItems(
  shown: boolean,
  path: string | null,
): NewItem[] {
  const { roots, folders, labels, live } = useCatalog();
  const foldersEditable = useCatalogFoldersEditable();
  // DG-299: an upload and a new item from a picture stay with administrators.
  const imagesEditable = useCatalogAdministrator();
  if (!shown || !live) return [];
  const group = path !== null && roots.some((r) => r.group && r.id === path);
  const vendor =
    path === null || group
      ? null
      : path === DESIGN_VENDOR
        ? DESIGN_VENDOR
        : path.split("/")[0]!;
  const ids = catalogNewItemIds(
    { path, vendor },
    { folders: foldersEditable, images: imagesEditable },
  );
  return ids.map((id): NewItem => {
    if (id === "new-catalog-folder")
      return {
        id,
        label: CATALOG_NEW_LABELS.newFolder,
        Icon: FolderPlus,
        dialog: true,
        icon: <FolderPlus aria-hidden="true" />,
        run: (trigger) =>
          requestStore.set({
            request: { kind: "folder", parent: path!, trigger },
          }),
      };
    const target: IconUploadTarget =
      path !== null && vendor !== null && vendor !== "custom"
        ? {
            kind: "item",
            vendor,
            folder: path,
            place: folders[path] ?? labels[path] ?? path,
          }
        : { kind: "image" };
    return {
      id,
      label: CATALOG_NEW_LABELS.uploadIcon,
      Icon: ImageUp,
      dialog: true,
      icon: <ImageUp aria-hidden="true" />,
      run: (trigger) =>
        requestStore.set({ request: { kind: "icon", target, trigger } }),
    };
  });
}

const BROWSER = '[data-slot="explorer-browser"]';

/** The open catalog dialog, if any; focus goes back to what opened it, else the browser. */
export function CatalogNewDialogs() {
  // The explorer going takes an open dialog with it.
  useEffect(() => closeRequest, []);
  const request = useSyncExternalStore(
    requestStore.subscribe,
    () => requestStore.get().request,
    () => null,
  );
  const returnFocus = () => {
    const trigger = request?.trigger ?? null;
    focusSoon(() =>
      trigger?.isConnected
        ? trigger
        : document.querySelector<HTMLElement>(BROWSER),
    );
  };
  return (
    <>
      <NewCatalogFolderDialog
        parent={request?.kind === "folder" ? request.parent : null}
        openedFrom={request?.kind === "folder" ? request.parent : ""}
        returnFocus={returnFocus}
        onOpenChange={(open) => {
          if (!open) closeRequest();
        }}
        onCreate={async (parent, name) => {
          await catalogService.createFolder(parent, name);
        }}
      />
      <CatalogIconUploadDialog
        target={request?.kind === "icon" ? request.target : null}
        returnFocus={returnFocus}
        onOpenChange={(open) => {
          if (!open) closeRequest();
        }}
      />
    </>
  );
}
