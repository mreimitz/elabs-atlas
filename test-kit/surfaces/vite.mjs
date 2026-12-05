// The pack test kit's Vite façades (docs/organization-pack.md, "The pack test kit", "Vite
// façades"): name to repository path of a façade module under test-kit/surfaces/ that
// `testServer().load(name)` loads through Vite. test-kit/core.mjs merges these names into
// SERVER_MODULES after the 1.0 names; a name already published there is refused at load.
// Each name is part of the kit contract under KIT_VERSION, and so is the export list of the
// module behind it (scripts/tests/helpers/pack-test-kit-exports/surfaces-vite.mjs pins both).
//
// A façade re-exports exactly the core functions and values a pack check may observe, grouped
// by capability; the render surfaces narrow a render entry of the core's own tests (kept whole
// in test-kit/surfaces/entries/, so the builder image carries it) the same way. Every façade
// loads with a pack's plugin (test-kit/server.mjs), since its modules read `virtual:atlas-pack`.

/** The Vite façades, name to repository path. */
export const VITE_SURFACES = Object.freeze({
  diagram: "test-kit/surfaces/diagram.ts",
  "catalog-browser": "test-kit/surfaces/catalog-browser.ts",
  "story-player": "test-kit/surfaces/story-player.ts",
  "story-studio": "test-kit/surfaces/story-studio.ts",
  "story-operations": "test-kit/surfaces/story-operations.ts",
  document: "test-kit/surfaces/document.ts",
  "theme-ui": "test-kit/surfaces/theme-ui.ts",
  "starters-ui": "test-kit/surfaces/starters-ui.ts",
  links: "test-kit/surfaces/links.ts",
  layout: "test-kit/surfaces/layout.ts",
  "style-profiles": "test-kit/surfaces/style-profiles.ts",
  "illustration-tokens": "test-kit/surfaces/illustration-tokens.ts",
  "story-studio-map-fixtures": "test-kit/surfaces/story-studio-map-fixtures.ts",
  // The render surfaces: one render entry of the core's tests each.
  "erd-entry": "test-kit/surfaces/erd-entry.ts",
  "erd-layout-entry": "test-kit/surfaces/erd-layout-entry.ts",
  "lane-grid-entry": "test-kit/surfaces/lane-grid-entry.ts",
  "tree-entry": "test-kit/surfaces/tree-entry.ts",
  "tree-activation-entry": "test-kit/surfaces/tree-activation-entry.ts",
  "illustration-kind-entry": "test-kit/surfaces/illustration-kind-entry.ts",
  "illustration-inline-entry": "test-kit/surfaces/illustration-inline-entry.ts",
  "document-designs-entry": "test-kit/surfaces/document-designs-entry.ts",
  "document-print-entry": "test-kit/surfaces/document-print-entry.ts",
  "story-create-entry": "test-kit/surfaces/story-create-entry.ts",
  "template-review-tab-entry": "test-kit/surfaces/template-review-tab-entry.ts",
  "visual-figures-entry": "test-kit/surfaces/visual-figures-entry.ts",
  "fit-cases": "test-kit/surfaces/fit-cases.mjs",
});
