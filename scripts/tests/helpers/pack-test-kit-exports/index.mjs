// Export pin (scripts/tests/pack-test-kit-exports.test.mjs): the names test-kit/index.mjs
// defines itself or re-exports one by one. `available` names work; `planned` names refuse.
export default {
  module: "test-kit/index.mjs",
  docs: "Core modules and prepared views",
  names: {
    KIT_VERSION: "available",
    PackTestKitError: "available",
    packs: "available",
    packFile: "available",
    workspace: "available",
    designText: "available",
    designFiles: "available",
    starterCatalogEntries: "available",
    validateDocumentPrint: "available",
  },
};
