// The pack test kit's Vite façade "tree-entry" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the render entry tree-entry.ts the core's own tests
// load, narrowed to the names a pack check may use. The export list is part of the kit contract
// under KIT_VERSION.
export {
  ICON_NAMES,
  MAX_TREE_DEPTH,
  NOT_FOR_KIND,
  bundledCatalog,
  catalogLookupOf,
  catalogRefsOf,
  checkArchYaml,
  checkText,
  compileTree,
  compilesAsTree,
  diagramRefsOf,
  editorKind,
  endpointMetadata,
  entrySnippetsFor,
  kindRootSchema,
  resolveTree,
  schemasAt,
  treeContract,
} from "./entries/tree-entry";
