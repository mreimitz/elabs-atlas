/**
 * DG-587: what a person does with the tables of one workbook or document: go to another one, add
 * one, rename it, let it stand alone, move it to the Trash. The tables take turns in one tab of
 * the app. Each change is the server's; a refusal says its sentence.
 */
import { toast } from "@elabs-ai/components-ui";
import { BLANK_TABLE, withTitle } from "../../spec/table-templates.mjs";
import { parseRoute } from "../../routes/use-hash";
import { modeActions, openDoc } from "../../shell/mode-store";
import { managedDocumentId, managedPath } from "../../state/managed-path";
import { managedErrorMessage } from "../client";
import {
  renameDocumentErrorMessage,
  renameManagedDocument,
} from "../folder-commands";
import { forgetRecent } from "../recent-store";
import { applyManagedDocumentRename } from "../rename-effects";
import { openAction } from "../action-host";
import { managedClient, managedNavActions } from "../store";
import { trashUndoAction } from "../trash-design-toast";
import { joinNames, WORKBOOK_LABELS as L } from "./labels";
import {
  changeFamily,
  heldFamily,
  refreshFamily,
  tablesNaming,
  type TableFamily,
} from "./table-family";
import { addTables, standAlone } from "./workbook-client";

/**
 * What the strip of the next page does as it appears: it takes the focus, or names a new table.
 * Read while that page is built, which may happen more than once, and cleared once it is there.
 */
let arrival: { id: string; rename: boolean } | null = null;
export function arrivalOf(id: string): { rename: boolean } | null {
  return arrival?.id === id ? arrival : null;
}
export function clearArrival(id: string): void {
  if (arrival?.id === id) arrival = null;
}

/** Shows `to`, a table or the workbook itself, where `from` was. */
export function showInstead(from: string, to: string, rename = false): void {
  arrival = { id: to, rename };
  if (!modeActions.replaceTab(managedPath(from), managedPath(to)))
    arrival = null;
}

export async function addBlankTable(
  family: TableFamily,
  shown: string,
): Promise<void> {
  const title = L.newTable(new Set(family.tables.map((t) => t.title)));
  try {
    const [id] = await addTables(family.parent.id, {
      tables: [
        { key: "table", yaml: withTitle(BLANK_TABLE.tables[0]!.yaml, title) },
      ],
      rows: "empty",
    });
    await refreshFamily(family.parent.id);
    if (id) showInstead(shown, id, true);
  } catch (error) {
    toast.error(L.addFailed, { description: managedErrorMessage(error) });
  }
}

export async function renameTable(
  family: TableFamily,
  tableId: string,
  title: string,
): Promise<void> {
  const name = title.trim();
  const before = family.tables.find(({ id }) => id === tableId)?.title;
  if (name === "" || before === undefined || name === before) return;
  const named = (to: string) =>
    changeFamily(family.parent.id, (now) => ({
      ...now,
      tables: now.tables.map((t) =>
        t.id === tableId ? { ...t, title: to } : t,
      ),
    }));
  named(name);
  try {
    const { value, etag } = await renameManagedDocument(
      managedClient(),
      tableId,
      name,
    );
    applyManagedDocumentRename(value, etag);
    // Other tables' connections name this one.
    void refreshFamily(family.parent.id);
  } catch (error) {
    named(before);
    toast.error(L.renameFailed, {
      description: renameDocumentErrorMessage(error),
    });
  }
}

export async function letStandAlone(
  family: TableFamily,
  tableId: string,
): Promise<void> {
  const client = managedClient();
  const title = family.tables.find(({ id }) => id === tableId)?.title ?? "";
  try {
    const { etag } = await client.getDocument(tableId);
    await standAlone(tableId, etag);
    const now = await client.getDocument(tableId);
    applyManagedDocumentRename(now.value, now.etag);
  } catch (error) {
    toast.error(L.standAloneFailed, {
      description: managedErrorMessage(error),
    });
    return;
  }
  changeFamily(family.parent.id, (now) => ({
    ...now,
    tables: now.tables.filter(({ id }) => id !== tableId),
  }));
  void refreshFamily(family.parent.id);
  void managedNavActions.refreshAll();
  toast.success(L.stoodAlone(title), { description: L.stoodAloneDetail });
}

export async function moveTableToTrash(
  family: TableFamily,
  tableId: string,
  shown: string,
): Promise<void> {
  const client = managedClient();
  const at = family.tables.findIndex(({ id }) => id === tableId);
  const table = family.tables[at];
  if (!table) return;
  try {
    const { etag } = await client.getDocument(tableId);
    await client.deleteDocument(tableId, etag);
  } catch (error) {
    toast.error(L.trashFailed, { description: managedErrorMessage(error) });
    return;
  }
  const rest = family.tables.filter(({ id }) => id !== tableId);
  if (shown === tableId)
    showInstead(
      tableId,
      (rest[Math.min(at, rest.length - 1)] ?? family.parent).id,
    );
  changeFamily(family.parent.id, (now) => ({
    ...now,
    tables: now.tables.filter(({ id }) => id !== tableId),
  }));
  managedNavActions.forgetDocument(tableId);
  forgetRecent(tableId);
  void refreshFamily(family.parent.id);
  const naming = tablesNaming(family.tables, tableId);
  toast(L.trashed(table.title), {
    ...(naming.length === 0
      ? {}
      : { description: L.keepsNames(joinNames(naming), naming.length === 1) }),
    action: trashUndoAction({
      client: managedClient,
      documentId: tableId,
      restored: () => void refreshFamily(family.parent.id),
      show: (message) => toast.success(message),
      showError: (message, description) =>
        toast.error(message, { description }),
      errorMessage: managedErrorMessage,
      failed: L.restoreFailed,
    }),
  });
}

/** Opens the Create window for tables that go into this workbook or document. */
export function openAddTables(family: TableFamily): void {
  const { id, title, folderId } = family.parent;
  openAction({
    kind: "create",
    folder: { id: folderId },
    initial: {
      kind: "table",
      folder: folderId,
      into: { parent: id, name: title },
    },
  });
}

/**
 * Shows a table just made in `parentId`: in place of the page that is open when that one belongs
 * there too, or was the table the workbook was made around; else as a document of its own.
 */
export function openAmong(
  parentId: string,
  tableId: string,
  beside: string | null,
): void {
  const route = parseRoute(window.location.hash);
  const open =
    route.kind === "doc" && route.path ? managedDocumentId(route.path) : null;
  if (
    open !== null &&
    (open === beside || heldFamily(open)?.parent.id === parentId)
  )
    showInstead(open, tableId);
  else openDoc(managedPath(tableId), { mode: "view" });
}
