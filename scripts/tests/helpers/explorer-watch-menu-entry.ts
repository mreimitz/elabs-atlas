// One module graph for the item menus' Watch test (DG-210): the explorer's and the tree's menus,
// the store and the Watch state they read share their state.
export {
  ItemContextMenu,
  readItemWatch,
  useItemEntries,
} from "../../../src/explorer/item-context-menu";
export { ItemActionsMenu } from "../../../src/explorer/item-actions-menu";
export { configureManaged } from "../../../src/managed/store";
export {
  documentWatchBeforeOpen,
  resetDocumentWatch,
  useDocumentWatchStates,
  WATCH_MENU_WAIT_MS,
} from "../../../src/managed/document-watch";
export {
  MenuEntryItems,
  documentSurfaceEntries,
} from "../../../src/managed/menu-entries";
export {
  RowActionsMenu,
  RowContextMenu,
} from "../../../src/managed/navigation";
export {
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@elabs-ai/components-ui";
