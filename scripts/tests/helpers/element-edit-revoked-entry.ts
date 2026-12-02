// One module graph for DG-285's N05 test: the element edit modal, the diagram it edits, the
// edit-access store the hosted editor writes and the hosted editor's shell mirror. DG-524 and
// DG-526 reuse it for the identity picker and the add-node chooser.
export {
  ElementEditHost,
  elementEditStore,
  openElementEdit,
} from "../../../src/interaction/element-edit-modal";
export { recentStore } from "../../../src/managed/recent-store";
export { diagramActions, diagramStore } from "../../../src/state/diagram-store";
export {
  editAccessActions,
  editAccessStore,
  editRevokedReason,
} from "../../../src/state/edit-access";
export { createStore } from "../../../src/state/create-store";
export { mirrorIntoShell } from "../../../src/managed/editing/use-managed-editing";
export { managedPath } from "../../../src/state/managed-path";
export { modeStore } from "../../../src/shell/mode-store";
export { lensStore } from "../../../src/shell/lens-store";
export { toHash } from "../../../src/routes/use-hash";
export { TooltipProvider } from "@elabs-ai/components-ui";
export { ThemeProvider } from "@elabs-ai/components-tokens";
export { appThemes, LIGHT_THEME } from "../../../src/themes/app-theme";
export { createElement, act } from "react";
export { createRoot } from "react-dom/client";
