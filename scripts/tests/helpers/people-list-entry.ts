// DG-665: one module graph for the people list: the real tab strip with its tabs, the lock state the
// list follows, the editing banner, and the rule for who owns an Escape.
export { DocTabs } from "../../../src/shell/doc-tabs";
export {
  HOME_TAB,
  modeActions,
  modeStore,
} from "../../../src/shell/mode-store";
export {
  escapeOverlayOpen,
  modalOverlayOpen,
} from "../../../src/shell/layer-stack";
export { PresenceAvatars } from "../../../src/presence/presence-avatars";
export { EditingBanner } from "../../../src/presence/editing-banner";
export { presenceStore } from "../../../src/presence/presence-store";
export { managedPath } from "../../../src/state/managed-path";
export { updateExternalDocument } from "../../../src/state/external-documents";
export { diagramStore } from "../../../src/state/diagram-store";
export { setManagedRoutes, toHash } from "../../../src/routes/use-hash";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { appThemes, LIGHT_THEME } from "../../../src/themes/app-theme";
export { ThemeProvider } from "@elabs-ai/components-tokens";
export { SidebarProvider, TooltipProvider } from "@elabs-ai/components-ui";
export { createElement, act } from "react";
export { createRoot } from "react-dom/client";
