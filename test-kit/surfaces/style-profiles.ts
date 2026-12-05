// The pack test kit's Vite façade "style-profiles" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): loading profile texts into profiles, the selection
// check, and the base profiles' texts by canonical id (`atlas-clean`, `marketecture`). Load it with
// `(await testServer()).load("style-profiles")`. The export list is part of the kit contract under
// KIT_VERSION: add a name deliberately, never remove or rename one.
export { loadProfiles } from "../../src/style/load-profiles";
export { selectionIssues } from "../../src/style/resolve-style";
export { BASE_PROFILE_SOURCES } from "../../src/style/builtins";
