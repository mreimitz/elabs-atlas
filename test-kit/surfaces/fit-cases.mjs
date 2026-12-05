// The pack test kit's Vite façade "fit-cases" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the render entry fit-cases.mjs the core's own tests
// load, narrowed to the names a pack check may use. The export list is part of the kit contract
// under KIT_VERSION.
export {
  PANES,
  fitGraphs,
  makePane,
  stubComputedStyle,
} from "./entries/fit-cases.mjs";
