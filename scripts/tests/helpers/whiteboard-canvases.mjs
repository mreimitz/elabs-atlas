// DG-534: the board view and its editor from one module graph, as the page loads them, so a test
// sees the one camera memory they share (two `runnerImport` calls would each load their own copy).
export { WhiteboardView } from "../../../src/whiteboard/whiteboard-view.tsx";
export { WhiteboardEditor } from "../../../src/whiteboard/editor/whiteboard-editor.tsx";
// D2c-2: the bar's slots, the Outline panel's open state and its tree, from the same graph.
export {
  AssetBarSlot,
  outlineOpen,
} from "../../../src/whiteboard/editor/whiteboard-editor.tsx";
// The render probe both canvases' zoom control reports to.
export { editorRenderProbe } from "../../../src/whiteboard/editor/render-probe.ts";
// The Details panel's state, which the outline shares the right side with.
export { detailsPanelActions } from "../../../src/managed/details-store.ts";
export {
  outlineName,
  outlineOrder,
  outlineTree,
} from "../../../src/whiteboard/outline-tree.ts";
