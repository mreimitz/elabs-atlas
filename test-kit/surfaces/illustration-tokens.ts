// The pack test kit's Vite façade "illustration-tokens" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the illustration kit's token module as Vite loads it
// with a pack's plugin, narrowed to its theme table. Load it with
// `(await testServer()).load("illustration-tokens")`. The export list is part of the kit contract under
// KIT_VERSION.
export { THEMES } from "../../src/illustration/kit/tokens.mjs";
