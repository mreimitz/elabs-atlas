// One module graph for the document chrome tests (DG-136 step 6b).
export { SidebarProvider } from "@elabs-ai/components-ui";
export { TopBar } from "../../../src/shell/top-bar";
export { barControls } from "../../../src/shell/bar-controls";
export { modeActions } from "../../../src/shell/mode-store";
export { editorModeActions } from "../../../src/document-editor/editor-mode-store";
export { managedDocumentActions } from "../../../src/managed/document-store";
export {
  managedFileMenuEntries,
  NewDesignDraftBadge,
} from "../../../src/managed/document-chrome";
export { isNewDesignDraft } from "../../../src/managed/publish-to-public";
export { managedPath } from "../../../src/state/managed-path";
export { reviewSnapshotView } from "../../../src/managed/reviews-view";
export { ImageReviewSnapshot } from "../../../src/managed/image-asset-preview";
export { RevisionBody } from "../../../src/managed/revision-body";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { toHash, setManagedRoutes } from "../../../src/routes/use-hash";
export { diagramStore } from "../../../src/state/diagram-store";
export { ThemeProvider } from "@elabs-ai/components-tokens";
export { appThemes, LIGHT_THEME } from "../../../src/themes/app-theme";
export { updateExternalDocument } from "../../../src/state/external-documents";
export {
  MarkdownDocumentWorkspace,
  sourceEditing,
} from "../../../src/managed/markdown-document-workspace";
export { managedEditing } from "../../../src/managed/editing/use-managed-editing";
export { publishEditProblems } from "../../../src/shell/edit-problems-store";
export { claimPageTitle } from "../../../src/shell/page-title-store";
