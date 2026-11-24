/**
 * The YAML part of hosted "Import file…" (DG-111 step 3; one entry for YAML, PDF and Office
 * files since the owner requirement of 2026-11-24, routed by type in `file-import.ts`). Local mode's Import turns a picked `.yaml` into a NEW
 * file in the current folder and opens it (`importYamlFile` in `io/files.ts`). Hosted does the
 * same through the create path: a new document at the person's Personal top, opened for
 * editing. The picker and the size and UTF-8 checks (`readYamlFile`) are local mode's own. A
 * folder menu's "Import file…" takes several files at once into that folder and opens none of
 * them. DG-131: before anything is created, every reference of every file is checked
 * (`import-scan.ts`); broken ones go to one review (`import-review.tsx`), picks are written into
 * the text at the reference's own position, and files of the same import link to each other's
 * new documents. A file with nothing to change is sent exactly as read. The server still
 * validates and authorizes.
 */
import { currentCatalog } from "../catalog/catalog-bundle";
import { ICON_NAMES } from "../icons/icon-names";
import { readYamlFile, YAML_ACCEPT } from "../io/files";
import { focusDocTab } from "../shell/focus";
import { openDoc } from "../shell/mode-store";
import { checkText } from "../spec/check-text";
import { managedPath } from "../state/managed-path";
import { AREA_LABELS } from "./areas";
import { IMPORT_FILE_ACCEPT } from "./file-import";
import type { DiagramDependencySelection } from "./client";
import { declaredVersion } from "./editing/managed-editing";
import { resolvePublishedReference } from "./hosted-references";
import { planImport, type Picks } from "./import-review-model";
import { requestImportReview } from "./import-review-store";
import { rewriteReferences } from "./import-rewrite";
import { firstError, IMPORT_FAILURE_LABELS, scanImport } from "./import-scan";
import {
  managedClient,
  managedNavActions,
  managedNavStore,
  personalDefaultFolder,
} from "./store";

/** The title a picked file gets: its name without the extension. */
export function importTitle(fileName: string): string {
  return fileName.replace(/\.ya?ml$/i, "").trim() || "Imported diagram";
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** One picked file's outcome: the document it became, or why it did not. */
type FileOutcome =
  { name: string; id: string } | { name: string; message: string };

/**
 * Import `files` into `folderId` as diagrams (no folder makes them components, DG-298): read,
 * check every reference, review the broken ones, then create linked-to files first. Null when the person
 * cancels the review; otherwise one outcome per file, in the files' order. A file that fails is
 * reported and the rest go on, except files linking to it.
 */
async function importFiles(
  files: readonly File[],
  folderId: string,
): Promise<FileOutcome[] | null> {
  const outcomes: FileOutcome[] = files.map((file) => ({
    name: file.name,
    message: "",
  }));
  // A file that cannot be read stays in the scan as failed, so files linking to it stop too.
  const read: { name: string; text: string; failure?: string }[] = [];
  for (const file of files) {
    try {
      read.push({ name: file.name, text: await readYamlFile(file) });
    } catch (error) {
      read.push({ name: file.name, text: "", failure: messageOf(error) });
    }
  }
  const catalog = currentCatalog();
  let scan;
  try {
    scan = await scanImport(read, {
      catalog,
      resolve: (path) => resolvePublishedReference(managedClient(), path, ""),
    });
  } catch (error) {
    // A published reference could not be resolved (the server did not answer): nothing is sent.
    for (const [at, input] of read.entries())
      outcomes[at] = {
        name: input.name,
        message: input.failure ?? messageOf(error),
      };
    return outcomes;
  }
  const picks: Picks | null =
    scan.rows.length > 0 ? await requestImportReview(scan) : new Map();
  if (picks === null) return null;
  const plan = planImport(scan, picks);
  // DG-298: no folder makes a document a component; imported YAML is saved as diagrams.
  const kind = "diagram";
  const created = new Map<number, { id: string; revisionId: string }>();
  for (const at of plan.order) {
    const input = read[at]!;
    const planned = plan.files[at]!;
    const fail = (message: string) => {
      outcomes[at] = { name: input.name, message };
    };
    if (planned.failure) {
      fail(planned.failure);
      continue;
    }
    const unmade = planned.links.find((link) => !created.has(link.target));
    if (unmade) {
      fail(IMPORT_FAILURE_LABELS.linksTo(read[unmade.target]!.name));
      continue;
    }
    const edits = [
      ...planned.edits,
      ...planned.links.map((link) => ({
        ...link,
        to: `ws/${created.get(link.target)!.id}`,
      })),
    ];
    let yaml = input.text;
    if (edits.length > 0) {
      const rewritten = rewriteReferences(yaml, edits);
      if ("error" in rewritten) {
        fail(rewritten.error);
        continue;
      }
      yaml = rewritten.text;
      const error = firstError(
        checkText(yaml, ICON_NAMES, { catalog, files: new Map() }).issues,
      );
      if (error) {
        fail(error);
        continue;
      }
    }
    // A same-import link pins the new document's first revision exactly, once per document.
    const pins: DiagramDependencySelection[] = [...planned.pins];
    for (const link of planned.links) {
      const target = created.get(link.target)!;
      const reference = `ws/${target.id}`;
      if (pins.some((pin) => pin.reference === reference)) continue;
      pins.push({
        kind: "diagram",
        reference,
        source: {
          type: "revision",
          documentId: target.id,
          revisionId: target.revisionId,
        },
      });
    }
    try {
      const document = await managedClient().createDocument({
        folderId,
        title: importTitle(input.name),
        kind,
        yaml,
        schemaVersion: declaredVersion(yaml) ?? "1",
        dependencySelections: pins,
      });
      created.set(at, { id: document.id, revisionId: document.headRevisionId });
      outcomes[at] = { name: input.name, id: document.id };
    } catch (error) {
      fail(messageOf(error));
    }
  }
  return outcomes;
}

/**
 * Create a hosted document from `file` in `targetFolderId` (the open editable document's
 * folder, as local mode imports beside the open file) or, with null, at the Personal top, and
 * open it for editing. Returns its document ID, or null when the review was cancelled; a file
 * that cannot be imported throws its reason.
 */
export async function importYamlFileIntoFolder(
  file: File,
  targetFolderId: string | null,
): Promise<string | null> {
  const folderId =
    targetFolderId ?? personalDefaultFolder(managedNavStore.get());
  if (folderId === null)
    throw new Error(`${AREA_LABELS.personal} is not loaded yet.`);
  const imported = await importYamlFileAsDocument(file, folderId);
  if (imported === null) return null;
  imported.open();
  return imported.id;
}

/**
 * The YAML part of the Create dialog's "Start from: A file": `file` becomes a document in
 * `folderId` through the YAML import (the same review and checks). Resolves once it exists (the
 * folder is refreshed); `open` opens it for editing. Null when the review was cancelled; a file
 * that cannot be imported throws its reason, with nothing created.
 */
export async function importYamlFileAsDocument(
  file: File,
  folderId: string,
): Promise<{ id: string; open: () => void } | null> {
  const outcomes = await importFiles([file], folderId);
  if (outcomes === null) return null;
  const outcome = outcomes[0]!;
  if (!("id" in outcome)) throw new Error(outcome.message);
  managedNavActions.refreshFolder(folderId);
  const path = managedPath(outcome.id);
  return {
    id: outcome.id,
    open: () => {
      openDoc(path, { mode: "edit" });
      focusDocTab(path);
    },
  };
}

/** What a folder import did: the documents it created, in the files' order, and the refusals. */
export interface FolderImport {
  imported: string[];
  failed: { name: string; message: string }[];
}

/**
 * The YAML part of a folder's "Import file…" (owner request 2026-10-11): every picked file becomes its own
 * document in `folderId`. A file that fails is reported and the rest go on. Nothing opens; the
 * folder re-reads once at the end. Null when the person cancels the review.
 */
export async function importYamlFilesIntoFolder(
  files: readonly File[],
  folderId: string,
): Promise<FolderImport | null> {
  const outcomes = await importFiles(files, folderId);
  if (outcomes === null) return null;
  const result: FolderImport = { imported: [], failed: [] };
  for (const outcome of outcomes)
    if ("id" in outcome) result.imported.push(outcome.id);
    else result.failed.push(outcome);
  if (result.imported.length > 0) managedNavActions.refreshFolder(folderId);
  return result;
}

export const FOLDER_IMPORT_LABELS = {
  imported: (count: number, folder: string) =>
    count === 1
      ? `Imported 1 file into “${folder}”`
      : `Imported ${count} files into “${folder}”`,
  failedOne: (name: string) => `Could not import “${name}”`,
  failedMany: (count: number) => `${count} files could not be imported`,
} as const;

/** The toasts after a folder import: a success line and, when any file failed, an error. */
export function folderImportReport(
  result: FolderImport,
  folderName: string,
): {
  success: string | null;
  failure: { title: string; description: string } | null;
} {
  const { imported, failed } = result;
  const only = failed.length === 1 ? failed[0] : undefined;
  return {
    success:
      imported.length > 0
        ? FOLDER_IMPORT_LABELS.imported(imported.length, folderName)
        : null,
    failure:
      failed.length === 0
        ? null
        : only
          ? {
              title: FOLDER_IMPORT_LABELS.failedOne(only.name),
              description: only.message,
            }
          : {
              title: FOLDER_IMPORT_LABELS.failedMany(failed.length),
              description: failed
                .map((file) => `${file.name}: ${file.message}`)
                .join("; "),
            },
  };
}

/** The platform file picker, as local mode's hidden input uses it; none when cancelled. */
function pickFiles(multiple: boolean, accept = YAML_ACCEPT): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.addEventListener("cancel", () => resolve([]));
    input.click();
  });
}

/** One picked `.yaml` file; null when cancelled. */
export async function pickYamlFile(): Promise<File | null> {
  return (await pickFiles(false))[0] ?? null;
}

/**
 * "Import file…": any number of picked files, YAML, PDF or Office (`IMPORT_FILE_ACCEPT`); empty
 * when cancelled. Each goes by its own type (`importFilesByType`).
 */
export function pickImportFiles(): Promise<File[]> {
  return pickFiles(true, IMPORT_FILE_ACCEPT);
}
