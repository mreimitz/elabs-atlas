// One module graph for DG-284's library rail test: the demand a workspace publishes, the
// shell's automatic rail that reads it, and the solver arrangement behind it.
export {
  libraryArrangement,
  libraryDemandStore,
  useLibraryAutoRail,
  usePublishLibraryDemand,
} from "../../../src/shell/use-workspace-layout";
export { createElement, act } from "react";
export { createRoot } from "react-dom/client";
