// One module graph for the phone shell tests (DG-422).
export { SidebarProvider } from "@elabs-ai/components-ui";
export { ThemeProvider } from "@elabs-ai/components-tokens";
export { TopBar } from "../../../src/shell/top-bar";
export {
  DocTabs,
  PhoneMenuButton,
  PhoneOpenTabs,
  PhoneShellTools,
} from "../../../src/shell/doc-tabs";
export { modeActions, HOME_TAB } from "../../../src/shell/mode-store";
export { managedDocumentActions } from "../../../src/managed/document-store";
export { managedPath } from "../../../src/state/managed-path";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { toHash, setManagedRoutes } from "../../../src/routes/use-hash";
export { diagramStore } from "../../../src/state/diagram-store";
export { appThemes, LIGHT_THEME } from "../../../src/themes/app-theme";
export { updateExternalDocument } from "../../../src/state/external-documents";
