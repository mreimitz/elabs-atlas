// DG-486: one module graph for the search window's comment test: the window itself, its session
// and client seams, the mode store (tabs), the pending Open tab findings and the find layer that
// applies them when a tab is first shown; the marks the thread preview carries onto an entry.
export { SearchModal } from "../../../src/shell/search-modal/search-modal";
export { entryMarks } from "../../../src/shell/search-modal/model";
export { FindLayer } from "../../../src/shell/find-marks/find-bar";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { modeActions, modeStore } from "../../../src/shell/mode-store";
export { pendingFindings } from "../../../src/shell/pending-finding";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
export { managedPath } from "../../../src/state/managed-path";
export { externalDocument } from "../../../src/state/external-documents";
export { setManagedRoutes } from "../../../src/routes/use-hash";
export { createElement, act } from "react";
export { createRoot } from "react-dom/client";
export { TooltipProvider } from "@elabs-ai/components-ui";
