// The pack test kit's Vite façade "links" (test-kit/surfaces/vite.mjs, docs/organization-pack.md,
// "Vite façades"): the link layer and the route parser. Load it with `(await testServer()).load("links")`.
// The export list is part of the kit contract under KIT_VERSION: add a name deliberately, never
// remove or rename one.
export { EARLIER_ATLAS_ORIGINS } from "../../src/links/index";
export { parseRoute } from "../../src/routes/use-hash";
