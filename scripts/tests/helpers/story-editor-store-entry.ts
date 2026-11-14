// DG-225 D1: the story editor's store and the editor-mode store it reads its view from, in one
// module graph, so the test sees the one editor-mode store the story store writes.
export * as store from "../../../src/story-editor/store";
export * as editorMode from "../../../src/document-editor/editor-mode-store";
