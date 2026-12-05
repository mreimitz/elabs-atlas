// Node façade `hosted-catalog`: catalog entry text, the curated generic and
// official collections, their icons, compatibility and hierarchy roots, as a
// pack's checks call them. Re-exports only.
export { catalogEntryText } from "../../server/managed/catalog-entry-text.mjs";
export {
  curatedGeneric,
  mergeCuratedGeneric,
} from "../../server/managed/curated-generic-catalog.mjs";
export {
  mergeOfficialCollectionHierarchy,
  mergeOfficialCollectionParts,
  officialCollection,
} from "../../server/managed/official-catalog-collection.mjs";
export {
  officialGenericIcons,
  replaceGenericIcons,
} from "../../server/managed/official-catalog-icons.mjs";
export { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
export {
  catalogRoots,
  validateHierarchy,
} from "../../server/catalog-hierarchy.mjs";
