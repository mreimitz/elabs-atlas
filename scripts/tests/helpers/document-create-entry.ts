// One module graph for the DG-140 D4a tests: the Document type's kinds, templates and text.
export {
  DOCUMENT_CREATE_LABELS,
  DOCUMENT_STEP_CHOICES,
  OUTLINE_OPTION,
  documentCreateText,
  documentPreview,
  documentStartOptions,
} from "../../../src/home/document-create-start";
export {
  loadChartTemplates,
  loadDocumentTemplates,
} from "../../../src/managed/document-create-templates";
export {
  documentCreateBody,
  managedCreateTarget,
} from "../../../src/managed/create-target";
export {
  BLANK_CHOICE,
  DOCUMENT_KIND_CHOICES,
  outlineFor,
  templatesForKind,
} from "../../../src/managed/document-kinds";
export { newDocumentSource } from "../../../src/managed/markdown-source";
export { managedNavStore, configureManaged } from "../../../src/managed/store";
export { createManagedClient } from "../../../src/managed/client";
export { setManagedRoutes } from "../../../src/routes/use-hash";
