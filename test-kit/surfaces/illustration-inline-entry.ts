// The pack test kit's Vite façade "illustration-inline-entry" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the render entry illustration-inline-entry.ts the
// core's own tests load, narrowed to the names a pack check may use. The export list is part of the
// kit contract under KIT_VERSION.
export {
  InlineIllustration,
  resolveIllustrationTokens,
} from "./entries/illustration-inline-entry";
