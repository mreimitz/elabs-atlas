// One module graph for the shared action menu tests (DG-187): the item-actions and
// folder-actions definitions, their builders, and the tree's and explorer's gating they order.
export {
  ACTION_MENU_LABELS,
  FOLDER_ACTION_GROUPS,
  FOLDER_ACTIONS,
  FOLDER_SUBMENUS,
  FOLDER_SURFACE_HIDES,
  ITEM_ACTION_GROUPS,
  ITEM_ACTIONS,
  ITEM_SURFACE_HIDES,
  catalogMenuEntries,
  documentSurfaceEntries,
  documentOffers,
  folderActionEntries,
  folderSurfaceEntries,
  folderOffers,
  groupActionEntries,
  itemActionEntries,
  itemActionIcon,
  menuOrderProblems,
} from "../../../src/managed/menu-entries";
export {
  actionsForFolder,
  folderActionSets,
  inCatalogTree,
} from "../../../src/managed/folder-actions";
export { kindListIcon } from "../../../src/managed/asset-kinds";
export { documentMenuItems } from "../../../src/managed/navigation";
export {
  documentMenu,
  folderMenu,
} from "../../../src/explorer/item-context-menu";
export { DOCUMENT_KINDS } from "../../../src/managed/guards";
