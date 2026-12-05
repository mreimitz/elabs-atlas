// The pack test kit's Vite façade "story-studio-map-fixtures" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the story studio map's stress story. The core's
// own fixture module lives under tests/, which the builder image leaves out, so it is kept whole
// in test-kit/surfaces/entries/ (scripts/tests/pack-test-kit-layout-facades.test.mjs holds the
// two identical). Load it with `(await testServer()).load("story-studio-map-fixtures")`. The export list
// is part of the kit contract under KIT_VERSION.
export { stress } from "./entries/story-studio-map-fixtures-entry";
