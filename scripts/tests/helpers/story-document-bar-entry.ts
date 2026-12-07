// One module graph for the story document bar tests (DG-411, owner ruling 2026-11-22).
export { SidebarProvider } from "@elabs-ai/components-ui";
export { TopBar } from "../../../src/shell/top-bar";
export { modeActions, modeStore } from "../../../src/shell/mode-store";
export { managedDocumentActions } from "../../../src/managed/document-store";
export { managedPath } from "../../../src/state/managed-path";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { toHash, setManagedRoutes } from "../../../src/routes/use-hash";
export { diagramStore } from "../../../src/state/diagram-store";
export { ThemeProvider } from "@elabs-ai/components-tokens";
export { appThemes, LIGHT_THEME } from "../../../src/themes/app-theme";
export { updateExternalDocument } from "../../../src/state/external-documents";
export { storyEditorActions } from "../../../src/story-editor/store";
export { publishEditProblems } from "../../../src/shell/edit-problems-store";
export {
  managedEditing,
  markdownTextStore,
} from "../../../src/managed/editing/use-managed-editing";
