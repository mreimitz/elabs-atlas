// The pack test kit's Vite façade "document-print-entry" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the render entry document-print-entry.ts the core's
// own tests load, narrowed to the names a pack check may use. The export list is part of the kit
// contract under KIT_VERSION.
export { PrintCover, coverFields } from "./entries/document-print-entry";
