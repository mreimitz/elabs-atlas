// One module graph for the DG-315 one-item tests: the profile folder rule and the Explorer's
// items, columns and drops that read it.
export {
  isOneItemFolder,
  isProductFolder,
  isProfileFolder,
  isProjectFolder,
  profilePageOf,
  shownChildFolders,
} from "../../../src/managed/profile/profile-folder";
export { opensColumn } from "../../../src/explorer/explorer-keys";
export {
  explorerDropTarget,
  explorerItems,
} from "../../../src/explorer/explorer-items";
