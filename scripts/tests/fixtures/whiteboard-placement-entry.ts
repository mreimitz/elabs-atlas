/** DG-537: the placing modules in one module graph, for `whiteboard-placement.test.mjs`. */
export {
  atlasPayload,
  draggedAssets,
} from "../../../src/whiteboard/editor/atlas-drop";
export { createBoardDrop } from "../../../src/whiteboard/editor/board-drop";
export { EditorController } from "../../../src/whiteboard/editor/editor-controller";
export { EditorStore } from "../../../src/whiteboard/editor/editor-store";
export {
  keepsAspect,
  tileRow,
  tileSize,
} from "../../../src/whiteboard/editor/placement";
export {
  MANAGED_DRAG_TYPE,
  encodeDrag,
  setDragging,
} from "../../../src/managed/drop-move";
export { DOCUMENT_KINDS } from "../../../src/managed/guards";
export { sceneButtonAt } from "../../../src/whiteboard/editor/scene-button";
