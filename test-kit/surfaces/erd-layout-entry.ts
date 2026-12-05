// The pack test kit's Vite façade "erd-layout-entry" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the render entry erd-layout-entry.ts the core's own
// tests load, narrowed to the names a pack check may use. The export list is part of the kit
// contract under KIT_VERSION.
export {
  ICON_NAMES,
  checkArchYaml,
  compileErd,
} from "./entries/erd-layout-entry";
