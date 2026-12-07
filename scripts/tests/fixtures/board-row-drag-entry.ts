/** DG-537: the dragged rows, the folders and the board in one module graph (`board-row-drag.test.mjs`). */
export { SidebarProvider } from "@elabs-ai/components-ui";
export {
  SelectionDragProvider,
  useItemDrag,
} from "../../../src/explorer/item-context-menu";
export {
  currentDrag,
  currentDragGroup,
  setDragging,
} from "../../../src/managed/drop-move";
export { ManagedNavigation } from "../../../src/managed/navigation";
export {
  columnAccepts,
  droppedCard,
  liftedCard,
} from "../../../src/managed/stage-drop";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { atlasPayload } from "../../../src/whiteboard/editor/atlas-drop";
export { createBoardDrop } from "../../../src/whiteboard/editor/board-drop";
