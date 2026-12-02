// DG-259: one module graph for the "product from a catalog entry" UI tests: the gating of both
// menu entries, the folder menus that carry them, the toast's words and the catalog chooser
// (DG-516: the search modal on a local catalog source).
export {
  catalogMenuEntries,
  folderSurfaceEntries,
  menuOrderProblems,
} from "../../../src/managed/menu-entries";
export {
  catalogProductFolder,
  entryProductFolder,
  folderActionSets,
} from "../../../src/managed/folder-actions";
export {
  catalogItemEntries,
  folderMenu,
} from "../../../src/explorer/item-context-menu";
export {
  PRODUCT_CREATE_LABELS,
  productFromCatalogNotice,
  productFromEntryAllowed,
  productFromEntryReference,
  productFromPickedReference,
} from "../../../src/managed/product/product-create";
export { choosableCatalogEntries } from "../../../src/managed/reference-picker/model";
export {
  chooserSource,
  offeredEntries,
} from "../../../src/managed/reference-picker/catalog-choice";
export { catalogEntrySections } from "../../../src/shell/search-modal/catalog-source";
export { entryMenuIds } from "../../../src/catalog/entry-view";
