// DG-163: one module graph for `paged-view-zoom.test.mjs` (the store and the account storage
// it reads must be the same instances).
export * as accountStorage from "../../../src/managed/account-storage";
export * as previewView from "../../../src/managed/preview-view-store";
export * as pagedView from "../../../src/managed/paged-view";
