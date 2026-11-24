// One module graph for the DG-388 milestone 4 UI tests: the file option, the answer guards,
// the report's words, the file drop's type check and "Import file…"'s routing by type.
export {
  DocumentStartFrom,
  FILE_OPTION,
  OUTLINE_OPTION,
  documentStartOptions,
} from "../../../src/home/document-create-start";
export {
  FILE_IMPORT_ACCEPT,
  FILE_IMPORT_LABELS,
  IMPORT_FILE_ACCEPT,
  fileImportReportText,
  importFilesByType,
  importOneFileByType,
  importRoute,
  importableFileName,
  parseFileImport,
  parseFileImportService,
} from "../../../src/managed/file-import";
export { droppingFiles } from "../../../src/managed/folder-drop";
export {
  BLANK_CHOICE,
  DOCUMENT_KIND_CHOICES,
} from "../../../src/managed/document-kinds";
export { createManagedClient } from "../../../src/managed/client";
