// DG-516: one module graph for the search modal's local catalog source tests: its sections and
// ranking, the chooser's offer and answer, and the key row a catalog row shows.
export {
  catalogEntrySections,
  catalogIconSections,
  catalogRow,
  iconCount,
  shownIcon,
} from "../../../src/shell/search-modal/catalog-source";
export { enterHint, keyHints } from "../../../src/shell/search-modal/model";
export {
  CATALOG_CHOOSER_LABELS,
  answerChoice,
  chooserSource,
  offeredEntries,
} from "../../../src/managed/reference-picker/catalog-choice";
export {
  catalogPick,
  catalogPicks,
} from "../../../src/managed/reference-picker/model";
export { recentIcons } from "../../../src/managed/reference-picker/recent-icons";
export { setStorageAccount } from "../../../src/managed/account-storage";
export { ICON_GRID_LIMIT } from "../../../src/catalog/icon-grid";
