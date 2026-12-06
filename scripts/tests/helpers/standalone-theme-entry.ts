// One module graph for standalone-diagram-theme.test.mjs (DG-324): the client the managed store
// holds and the diagram the store shows are the ones the standalone theme scope reads.
export {
  StandaloneThemeScope,
  loadStandaloneTheme,
  replaceStandaloneThemeResolver,
  standaloneThemeFor,
} from "../../../src/managed/standalone-theme";
export { configureManaged } from "../../../src/managed/store";
export { diagramActions } from "../../../src/state/diagram-store";
// Loaded with the graph: the module runner is closed once the import returns, so the lazy import
// the standalone theme makes must find the module already evaluated.
export { loadDiagramTheme } from "../../../src/managed/document-export/designs/zones";
