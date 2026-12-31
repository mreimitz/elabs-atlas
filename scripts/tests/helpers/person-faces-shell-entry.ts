// DG-664: one module graph for the faces of the shell: the sidebar's account row with its profile
// store, the tab strip's presence faces and the editing banner with the lock state, and a search
// row with its owner. Also the surfaces that only need the shell's session to mount: the explorer's
// folder details, the Trash and the publish-folder dialog.
export { SessionAccount } from "../../../src/shell/access-section";
export { profileStore } from "../../../src/managed/profile/profile-store";
export { PresenceAvatars } from "../../../src/presence/presence-avatars";
export { EditingBanner } from "../../../src/presence/editing-banner";
export { presenceStore } from "../../../src/presence/presence-store";
export { managedPath } from "../../../src/state/managed-path";
export { HitRow } from "../../../src/shell/search-modal/result-row";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { ExplorerPanel } from "../../../src/explorer/explorer-panel";
export { TrashContents } from "../../../src/managed/trash-view";
export { PublishFolderDialog } from "../../../src/managed/publish-folder-dialog";
export { createManagedClient } from "../../../src/managed/client";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
export {
  Command,
  CommandList,
  SidebarProvider,
  TooltipProvider,
} from "@elabs-ai/components-ui";
export { createElement, act } from "react";
export { createRoot } from "react-dom/client";
