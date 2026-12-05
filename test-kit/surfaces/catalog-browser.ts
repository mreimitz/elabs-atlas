// The pack test kit's Vite façade "catalog-browser" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the catalog browser: the bundled and release
// catalogs, catalog merge, the design pieces, icon search. Load it with
// `(await testServer()).load("catalog-browser")`. The export list is part of the kit contract under
// KIT_VERSION: add a name deliberately, never remove or rename one.
export {
  BUNDLED_CATALOG,
  BUNDLED_HIERARCHY,
  bundledCatalog,
} from "../../src/catalog/catalog-bundle";
export { mergeCatalog } from "../../src/catalog/catalog-merge";
export { DESIGN_PIECES } from "../../src/catalog/design-catalog";
export { rankIconMatches } from "../../src/catalog/icon-search";
export { RELEASE_CATALOG } from "../../src/catalog/release-catalog";
