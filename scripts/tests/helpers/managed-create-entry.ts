// One module graph for the hosted Create dialog target test (2026-10-06).
export {
  createPins,
  managedCreateTarget,
  managedFolderTree,
  templateStarterSources,
} from "../../../src/managed/create-target";
export { templatePins } from "../../../src/managed/document-create-templates";
export { managedNavStore, configureManaged } from "../../../src/managed/store";
export { createManagedClient } from "../../../src/managed/client";
export {
  groupStarter,
  listStarters,
  startersInGroup,
  textFor,
} from "../../../src/home/starters";
export { modeStore } from "../../../src/shell/mode-store";
export { setManagedRoutes } from "../../../src/routes/use-hash";
