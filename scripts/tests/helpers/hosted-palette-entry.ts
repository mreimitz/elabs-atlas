// One module graph for the hosted palette tests (DG-111 step 5): the stores the palette reads
// are the ones the tests prepare.
export {
  PALETTE_FOLDER_LIMIT,
  paletteDocuments,
  primeHostedPalette,
  resetPaletteTitleRequests,
} from "../../../src/managed/document-index";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
export { recentManagedStore } from "../../../src/managed/recent";
export { ManagedApiError } from "../../../src/managed/client";
export { documentEntry, PaletteItem } from "../../../src/shell/command-palette";
export { paletteFiles } from "../../../src/shell/palette-files";
export {
  PALETTE_GROUP_LIMIT,
  PALETTE_GROUPS,
  documentGroup,
  folderTrail,
  paletteGroups,
  titleRanges,
} from "../../../src/shell/palette-model";
export {
  MANAGED_PATH_PREFIX,
  managedPath,
} from "../../../src/state/managed-path";
export { Command, CommandList } from "@elabs-ai/components-ui";
