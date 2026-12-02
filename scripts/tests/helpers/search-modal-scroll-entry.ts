// DG-517: one module graph for the search window's keyboard scroll test: the window itself, the
// session seam that makes it hosted, and the stores that hand it rows without a request.
export { SearchModal } from "../../../src/shell/search-modal/search-modal";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { modeActions } from "../../../src/shell/mode-store";
export { recentStore } from "../../../src/managed/recent-store";
export { createElement, act } from "react";
export { createRoot } from "react-dom/client";
export { TooltipProvider } from "@elabs-ai/components-ui";
