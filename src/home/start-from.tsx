/**
 * DG-23 — "New from template" (R1 scope box: start-from templates, kept). DG-91 D4 moved "New
 * diagram" into the Create dialog (`create-dialog.tsx`); this file keeps `createAndOpen` and
 * `copyTemplate` (the browser preview's "Use as template"). DG-200 removed the unused "New from
 * template" picker: Create's own "Start from" lists the templates.
 * A new diagram is never an overwrite: `createUniqueFile` always picks
 * a free name. Templates are every diagram under `workspace/templates/` (DG-67 ships two);
 * dialect v1 now compiles (DG-26 landed), so a copy renders like any other diagram once opened.
 *
 * Writing and opening are two separate steps: a copy is written first and is never
 * lost even when the currently open tab has unsaved edits that failed to save — opening then
 * goes through the normal hash route (`openDoc`), which already has one correctly-worded toast
 * for "not opened" (`app.tsx`'s `UnsavedEditsError` handling) instead of a second one here that
 * would wrongly say the file was never created.
 */
import { toast } from "@elabs-ai/components-ui";
import { fileStem, titleWithCopySuffix } from "./templates";
import { focusDocTab } from "../shell/focus";
import { openDoc } from "../shell/mode-store";
import {
  createUniqueFile,
  readFile,
  type WorkspaceFile,
} from "../workspace/client";
import {
  CreatedDiagramNotOpenedError,
  UnsavedEditsError,
  workspaceActions,
} from "../workspace/workspace-store";

/** The flow's strings, in one place (`conventions/i18n-strings`). */
export const START_LABELS = {
  createFailed: "Could not create the diagram",
  createdNotOpened: "Created, but not opened",
} as const;

/**
 * New copies land here, created on first write if it does not exist (`server/workspace-fs.mjs`
 * auto-`mkdir`s on write) — a customer-diagrams folder distinct from `examples/` and `templates/`.
 */
const CUSTOMERS_FOLDER = "customers";

/**
 * Create (or copy), then open in edit mode and focus its tab. A write failure toasts "could not
 * create". The Create dialog also opens the file as its last step
 * and can refuse to (the currently open tab has unsaved edits that did not reach disk); the file
 * still exists then, so that case toasts a distinct message instead. The created-file error
 * carries its path and the navigation failure. `copyTemplate` never opens internally, so it
 * cannot raise this case; `openDoc` itself is synchronous and never throws.
 */
export async function createAndOpen(
  create: () => Promise<string>,
): Promise<void> {
  let path: string;
  try {
    path = await create();
  } catch (error) {
    if (
      error instanceof CreatedDiagramNotOpenedError ||
      error instanceof UnsavedEditsError
    ) {
      toast.error(START_LABELS.createdNotOpened, {
        description: error.message,
      });
      return;
    }
    toast.error(START_LABELS.createFailed, {
      description: error instanceof Error ? error.message : String(error),
    });
    return;
  }
  openDoc(path, { mode: "edit" });
  focusDocTab(path);
}

export interface TemplateEntry {
  file: WorkspaceFile;
  label: string;
  description: string;
  /** Already read while building the description; `null` when that read failed. */
  text: string | null;
}

/**
 * A copy of `entry`'s template under `workspace/customers/`, never overwriting a file and never
 * overwriting the template either — only the copy's text is ever written. `createUniqueFile`
 * picks the free name (bare, then `-2`, `-3`, …); each attempt's text carries that same number as
 * `titleWithCopySuffix`'s suffix on the copy's own `title:`, so it never reads as the same diagram
 * as its template, or as an earlier copy, in Recent, Folders or a component's Used-in list.
 * Opening the result is `createAndOpen`'s job (via the hash route), not this function's — so a
 * write that succeeds is never reported as "could not create" just because the tab it would open
 * in was busy with someone else's unsaved edits.
 */
export async function copyTemplate(entry: TemplateEntry): Promise<string> {
  const templateText = entry.text ?? (await readFile(entry.file.path)).text;
  const stem = fileStem(entry.file.path);
  const path = await createUniqueFile(CUSTOMERS_FOLDER, stem, (n) =>
    titleWithCopySuffix(templateText, n),
  );
  // Non-blocking: the tree's own error state already reports a failed refresh.
  void workspaceActions.refreshTree().catch(() => undefined);
  return path;
}
