/**
 * scripts/tests/open-another-document.test.mjs loads the hosted document page, the top bar, the
 * session provider and the shared stores through one SSR server, so all share one module graph
 * (one diagram store, one Markdown store, one mode store, one editing session).
 */
export { SidebarProvider } from "@elabs-ai/components-ui";
export { ThemeProvider } from "@elabs-ai/components-tokens";
export { ManagedDocumentPage } from "../../../src/managed/document-view";
export { TopBar } from "../../../src/shell/top-bar";
export { modeActions, modeStore } from "../../../src/shell/mode-store";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { setManagedRoutes, toHash } from "../../../src/routes/use-hash";
export { managedNavStore } from "../../../src/managed/store";
export { tabChangeStream } from "../../../src/managed/tab-change-stream";
export { diagramActions, diagramStore } from "../../../src/state/diagram-store";
export {
  managedEditing,
  markdownTextStore,
} from "../../../src/managed/editing/use-managed-editing";
export { managedPath } from "../../../src/state/managed-path";
