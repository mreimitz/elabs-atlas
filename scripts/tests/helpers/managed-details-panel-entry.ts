// One module graph for the Details panel tests (DG-190).
export { managedFileMenuEntries } from "../../../src/managed/document-chrome";
export {
  managedDocumentActions,
  managedDocumentStore,
} from "../../../src/managed/document-store";
export {
  DETAILS_TABS,
  detailsPanelActions,
  detailsPanelStore,
  detailsTabsFor,
  openDetails,
  shownTab,
} from "../../../src/managed/details-store";
export { DetailsPanel } from "../../../src/managed/details-panel";
export { setManagedRoutes } from "../../../src/routes/use-hash";
