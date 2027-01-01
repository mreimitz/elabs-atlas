// One module graph for the explorer shell tests (DG-153): the explorer store, the managed
// store, the keymap and the shell the tests render share their state.
export {
  browserKeyAction,
  columnFocusId,
  documentStatus,
  explorerBreadcrumb,
  explorerColumns,
  explorerItems,
  folderItemCount,
  resolveExplorerFolder,
} from "../../../src/explorer/explorer-items";
export {
  explorerActions,
  explorerCloseReason,
  explorerStore,
  isExplorerLayout,
} from "../../../src/explorer/explorer-store";
// Task 11: the explorer's cards and New button are Home's own (task 16: in the compact size).
export {
  COVER_GRID_CLASS,
  COVER_GRID_COMPACT_CLASS,
} from "../../../src/home/landing-parts";
export { ManagedHome } from "../../../src/managed/managed-home";
export { useNewItems } from "../../../src/explorer/explorer-new-items";
export {
  EXPLORER_FRAME_CLASS,
  catalogPageTakesFocus,
  explorerCloseFocus,
  explorerCloseHandoff,
  explorerOpener,
  watchExplorerOpener,
} from "../../../src/explorer/explorer";
// Task 10: the explorer as a modal (which Escape closes it).
export { explorerEscapeCloses } from "../../../src/explorer/explorer-modal";
export { RailNav } from "../../../src/shell/rail-nav";
// Task 5 fix round 1: a document's Rename or Delete hands focus back to the explorer item.
export { explorerFocusReturn } from "../../../src/explorer/item-context-menu";
export {
  rememberMenuTrigger,
  treeFocusReturn,
} from "../../../src/managed/folder-actions";
export { focusSoon } from "../../../src/shell/focus";
export { onShellKeyDown, SHORTCUTS } from "../../../src/shell/keymap";
export { HOME_TAB, modeStore } from "../../../src/shell/mode-store";
export { DiagramShell } from "../../../src/shell/diagram-shell";
export { StaticExplorer } from "./static-explorer";
export { diagramStore } from "../../../src/state/diagram-store";
export { parseRoute, toHash } from "../../../src/routes/use-hash";
export {
  browseCatalogTree,
  folderNameClick,
  ManagedNavigation,
} from "../../../src/managed/navigation";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
export { catalogService } from "../../../src/catalog/catalog-service";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { SidebarProvider, TooltipProvider } from "@elabs-ai/components-ui";
export { ThemeProvider } from "@elabs-ai/components-tokens";
// Fix round 1: the window key listeners that stand down while the explorer covers the page.
export { workspaceCovered } from "../../../src/shell/focus";
export { onDrillEscape } from "../../../src/interaction/drill-down-view";
export { handleStoryKey } from "../../../src/story/story-bar";
export { storyStore } from "../../../src/story/story-store";
export { onHistoryKeyDown } from "../../../src/state/history";
export { claimUndoKeys } from "../../../src/state/undo-keys";
// Task 12: the list's columns, the sort in every layout, folder counts and the detail times.
export {
  itemFacts,
  sortExplorerItems,
} from "../../../src/explorer/explorer-items";
export {
  ariaSort,
  DEFAULT_EXPLORER_SORT,
  EXPLORER_SORT_KEYS,
  headerSort,
  isExplorerSort,
} from "../../../src/explorer/explorer-sort";
export { EXPLORER_SORT_STORAGE_NAME } from "../../../src/explorer/explorer-store";
export {
  createFolderLoadQueue,
  FOLDER_COUNT_LOADS,
  requestFolderCount,
  watchFolderCount,
} from "../../../src/explorer/explorer-count-loads";
export { setStorageAccount } from "../../../src/managed/account-storage";
export { formatWhen } from "../../../src/managed/session";
export { EXPLORER_LABELS } from "../../../src/explorer/explorer-labels";
export {
  explorerEscapeLayer,
  isPanelEscape,
  markPanelEscape,
} from "../../../src/explorer/explorer-modal";
// DG-261: the grid's project cards, read once per view (owner 2026-10-27).
export {
  gridProjectCardsStore,
  projectCardsKey,
} from "../../../src/explorer/explorer-project-cards";
// DG-154: grouping, Proposed, the full load's cap.
export { groupExplorerItems } from "../../../src/explorer/explorer-items";
export {
  DEFAULT_EXPLORER_GROUP,
  EXPLORER_GROUPS,
} from "../../../src/explorer/explorer-sort";
export { EXPLORER_GROUP_STORAGE_NAME } from "../../../src/explorer/explorer-store";
export { loadProposedRevisions } from "../../../src/explorer/explorer-proposed";
export { FULL_LISTING_CAP } from "../../../src/explorer/explorer-catalog";
export {
  DOCUMENT_PAGE_LIMIT,
  INDEX_PAGE_CAP,
} from "../../../src/managed/store";
// DG-154: the multi-selection and its batch actions.
export { isSelected, selectedIds } from "../../../src/explorer/explorer-store";
export {
  batchMoveTarget,
  batchOffer,
  isSelectAllKey,
  itemsOf,
  selectionClick,
} from "../../../src/explorer/explorer-batch";
export {
  BATCH_LABELS,
  batchDestinationGroups,
  commitBatchMove,
  nameList,
  previewBatchMove,
  sharedCurrentFolder,
  summarizeBatchPreview,
  trashBatch,
} from "../../../src/managed/batch-actions";
export { RefusedItems } from "../../../src/managed/batch-dialogs";
export { ExposureWarning, MOVE_LABELS } from "../../../src/managed/move-dialog";
export {
  currentDrag,
  currentDragGroup,
  groupDropAllowed,
  setDragging,
} from "../../../src/managed/drop-move";
export { folderDropAccepts } from "../../../src/managed/folder-drop";
export { useItemMenuResolver } from "../../../src/explorer/item-context-menu";
export {
  forgetScrolls,
  rememberedScroll,
  rememberScroll,
  SCROLL_MEMORY_SIZE,
} from "../../../src/explorer/explorer-scroll";
