// One module graph for the DG-187 surface tests: every surface's builder entry point.
export {
  documentSurfaceEntries,
  folderSurfaceEntries,
  folderSurfaceOf,
  itemSurfaceOf,
  ITEM_ACTIONS,
  FOLDER_ACTIONS,
  menuOrderProblems,
  folderOffers,
  folderActionEntries,
  submenuParts,
  MenuEntryItems,
} from "../../../src/managed/menu-entries";
export { lensStore } from "../../../src/shell/lens-store";
export {
  currentMode,
  modeActions,
  modeStore,
} from "../../../src/shell/mode-store";
export { managedPath } from "../../../src/state/managed-path";
export { diagramStore } from "../../../src/state/diagram-store";
export {
  inCatalogTree,
  folderActionSets,
} from "../../../src/managed/folder-actions";
export { nearestSlot } from "../../../src/managed/folder-slots";
export {
  documentMenu,
  folderMenu,
} from "../../../src/explorer/item-context-menu";
export {
  catalogNewItemIds,
  chooseNewItems,
} from "../../../src/explorer/explorer-new-items";
export {
  documentPermissions,
  managedFileMenuEntries,
  replaceContentApply,
} from "../../../src/managed/document-chrome";
export { actionHostState, closeAction } from "../../../src/managed/action-host";
export {
  tileMenuEntries,
  tileMenuItems,
} from "../../../src/managed/folder-tile-menu";
export { sidebarFolderEntries } from "../../../src/managed/navigation";
export {
  REPLACE_CONTENT_LABELS,
  replacementFits,
} from "../../../src/managed/replace-content";
export {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@elabs-ai/components-ui";
export { setManagedRoutes } from "../../../src/routes/use-hash";
