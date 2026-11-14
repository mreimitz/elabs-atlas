/** One module graph for managed-document-page*.test.mjs: the Markdown store and the diagram store. */
export {
  managedEditsUnsaved,
  markdownBinding,
  markdownTextActions,
  markdownTextStore,
  mirrorIntoShell,
} from "../../../src/managed/editing/use-managed-editing";
export { diagramActions, diagramStore } from "../../../src/state/diagram-store";
export { externalDocumentStore } from "../../../src/state/external-documents";
