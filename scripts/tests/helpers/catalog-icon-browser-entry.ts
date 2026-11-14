// One module graph for the icon browser's model tests (DG-202): search ranking, the bundled
// catalog, the picker's model, Icons view and recent icons, the source completion and the
// explorer's catalog listing.
export {
  iconMatchRank,
  rankIconMatches,
} from "../../../src/catalog/icon-search";
export { BUNDLED_CATALOG } from "../../../src/catalog/catalog-bundle";
export {
  catalogPick,
  catalogTree,
  defaultForm,
  directiveFor,
  directiveLine,
  pickableCatalogEntries,
} from "../../../src/managed/reference-picker/model";
export {
  RECENT_ICONS_LIMIT,
  insertedIcon,
  recentIcons,
  rememberIcon,
} from "../../../src/managed/reference-picker/recent-icons";
export {
  iconSections,
  iconVendors,
} from "../../../src/managed/reference-picker/picker-icons";
export { loadCandidates } from "../../../src/managed/authoring/items";
export { setStorageAccount } from "../../../src/managed/account-storage";
export {
  catalogIconVendor,
  catalogVendorSearch,
} from "../../../src/explorer/explorer-catalog";
