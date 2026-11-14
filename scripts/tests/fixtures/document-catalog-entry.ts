// Keep the compiler and document catalog in one module graph for draft isolation checks.
export * from "../../../src/state/document-catalog";
export { compileText } from "../../../src/state/compile-text";
export { catalogLookupOf } from "../../../src/spec/dialect/catalog-refs";
export { currentCatalog } from "../../../src/catalog/catalog-bundle";
