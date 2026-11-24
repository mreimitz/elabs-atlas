/**
 * DG-388 milestone 4: the one import path the Create dialog's "Start from: A file" and a file
 * dropped on a folder share (`file-import.ts` holds the pure parts). The report is answered once
 * and not stored: it is shown once, as the import's notice, when the draft opens.
 */
import { toast } from "@elabs-ai/components-ui";
import { focusDocTab } from "../shell/focus";
import { openDoc } from "../shell/mode-store";
import { managedPath } from "../state/managed-path";
import {
  FILE_IMPORT_LABELS,
  fileImportReportText,
  importableFileName,
  type FileImport,
} from "./file-import";
import { managedClient, managedNavActions, managedNavStore } from "./store";

/** The import's notice, shown once: the draft's title and the report. */
export function showFileImportReport(done: FileImport): void {
  toast.success(FILE_IMPORT_LABELS.imported(done.title), {
    description: fileImportReportText(done.report),
    duration: 20_000,
  });
}

/**
 * Import `file` into `folderId` as the caller's private draft. Resolves once the draft exists
 * (the folder is refreshed); `open` opens it for editing and shows the report, once. Throws,
 * with nothing created, when the import is refused.
 */
export async function importFileAsDraft(
  folderId: string,
  file: File,
): Promise<{ open: () => void; done: FileImport }> {
  const done = await managedClient().importFile(folderId, file);
  const area = managedNavStore.get().personal.area;
  // As a create (`create-target.ts` `afterCreate`): the folder opens to show the draft.
  if (area?.status !== "ready" || folderId !== area.root.id)
    managedNavActions.toggle(folderId, true);
  managedNavActions.refreshFolder(folderId);
  const path = managedPath(done.documentId);
  return {
    done,
    open: () => {
      openDoc(path, { mode: "edit" });
      focusDocTab(path);
      showFileImportReport(done);
    },
  };
}

/**
 * The PDF and Office files of a folder's "Import file…" or drop: each becomes a private draft
 * there, one after another; the last one opens. A file of another type, or a refused import,
 * says why in a notice.
 */
export async function importFilesAsDrafts(
  folderId: string,
  files: readonly File[],
): Promise<void> {
  let last: { open: () => void } | null = null;
  for (const file of files) {
    if (!importableFileName(file.name)) {
      toast.error(FILE_IMPORT_LABELS.failed, {
        description: FILE_IMPORT_LABELS.unsupported,
      });
      continue;
    }
    const id = toast.loading(FILE_IMPORT_LABELS.importing(file.name));
    try {
      last = await importFileAsDraft(folderId, file);
      toast.dismiss(id);
    } catch (error) {
      toast.dismiss(id);
      toast.error(FILE_IMPORT_LABELS.failed, {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }
  last?.open();
}
