// The pack test kit's Vite façade "visual-figures-entry" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the render entry visual-figures-entry.ts the core's
// own tests load, narrowed to the names a pack check may use. The export list is part of the kit
// contract under KIT_VERSION.
export {
  bundledCatalog,
  compileText,
  visualLensOf,
} from "./entries/visual-figures-entry";
