// The pack test kit's Vite façade "starters-ui" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the starters as the home screen and the hosted
// release see them. Load it with `(await testServer()).load("starters-ui")`. The export list is part of the
// kit contract under KIT_VERSION: add a name deliberately, never remove or rename one.
export { buildText, listStarters } from "../../src/home/starters";
export { titleWithCopySuffix } from "../../src/home/templates";
export { managedStarterSources } from "../../src/managed/bundled-starters";
export { RELEASE_STARTER_SOURCES } from "../../src/managed/release-starters";
export { starterBody, starterMeta } from "../../src/workspace/starters-core";
