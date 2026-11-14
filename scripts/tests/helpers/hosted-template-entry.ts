// One module graph for the hosted "Create from template" tests (DG-109 step 3).
export { BrowserPreview } from "../../../src/home/browser-preview";
export {
  COPY_LABELS,
  makeCopy,
  templateCopySource,
} from "../../../src/managed/copy-document";
export { createManagedClient } from "../../../src/managed/client";
export {
  configureManaged,
  hasMoreDocuments,
  managedNavActions,
  managedNavStore,
} from "../../../src/managed/store";
export {
  mergeFolderListing,
  templateDocuments,
} from "../../../src/managed/library-collections";
export { paletteDocuments } from "../../../src/managed/document-index";
export { hostedBrowseItems } from "../../../src/home/browser-model";
export { workspaceStore } from "../../../src/workspace/workspace-store";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { SidebarProvider, TooltipProvider } from "@elabs-ai/components-ui";
