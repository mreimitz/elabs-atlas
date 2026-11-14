// One module graph for the Details panel's other hosts (DG-190): the Home card, the Explorer
// and the catalog entry panel.
export {
  detailsPanelStore,
  detailsPanelActions,
} from "../../../src/managed/details-store";
export { DetailsTabs } from "../../../src/managed/details-panel";
export { homeMenuHandlers } from "../../../src/managed/home-menu-handlers";
export {
  explorerActions,
  explorerStore,
} from "../../../src/explorer/explorer-store";
export {
  CatalogEntryActions,
  entryMenuIds,
} from "../../../src/catalog/entry-view";
export { setManagedRoutes } from "../../../src/routes/use-hash";
export { readRecentRevisions } from "../../../src/explorer/explorer-panel";
export { configureManaged } from "../../../src/managed/store";
export { isLoaderTimeout } from "../../../src/managed/timed-loader";
