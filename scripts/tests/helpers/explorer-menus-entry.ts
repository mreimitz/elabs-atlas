// One module graph for the explorer menu tests (DG-153 task 4): the tree's and tiles' builders,
// the explorer's menus and detail card, and the stores they read share their state.
export {
  documentMenuItems,
  folderMenuItems,
  showInExplorerEntry,
} from "../../../src/managed/navigation";
export { tileMenuItems } from "../../../src/managed/folder-tile-menu";
export {
  actionsForFolder,
  folderActionSets,
} from "../../../src/managed/folder-actions";
export { ownsFolder } from "../../../src/managed/session";
export { mayBePersonalRoot } from "../../../src/managed/areas";
export { kindLabel } from "../../../src/managed/asset-kinds";
export { openMenuFromKeys } from "../../../src/managed/menu-entries";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
export {
  documentMenu,
  explorerMenuItems,
  folderMenu,
} from "../../../src/explorer/item-context-menu";
export { backgroundMenuHandlers } from "../../../src/explorer/explorer-browser";
export {
  contributorsOf,
  detailItem,
  ExplorerPanel,
} from "../../../src/explorer/explorer-panel";
export {
  explorerActions,
  explorerStore,
  useCloseExplorerOnUnmount,
} from "../../../src/explorer/explorer-store";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
