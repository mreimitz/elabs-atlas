/**
 * DG-585 (Views slice): changes to the table's saved views, saved as a new revision of the table's
 * definition. One define path: the browser changes the text with `defineTable`
 * (`src/spec/table-define.mjs`), the same code the MCP `table define` verb runs on the server, so a
 * view saved here is the view MCP would save, comments and the order of the text kept.
 *
 * The save is the one the "Only for us" mark uses (`table-column-internal.tsx`): the editor's
 * pending edits are saved first (edits that cannot be saved stop it), then the head is saved with
 * the document's ETag and its head as the expected revision, and the editor opens the new head, so
 * the page shows it at once.
 */
import { toast } from "@elabs-ai/components-ui";
import { useCallback } from "react";
import {
  defineTable,
  DefineError,
  type DefineOperation,
} from "../../spec/table-define.mjs";
import { managedErrorMessage, type ManagedClient } from "../client";
import { managedEditing } from "../editing/use-managed-editing";
import { managedClient } from "../store";
import {
  DOCUMENT_SCHEMA_VERSION,
  type EditingLoaded,
  type ManagedEditing,
} from "../editing/managed-editing";
import { VIEW_LABELS } from "./labels";
import { viewFields, type ViewState } from "./table-view-state";

export interface ViewSaveDeps {
  readonly client: () => ManagedClient;
  readonly editing: () => ManagedEditing;
}

const SAVE_DEPS: ViewSaveDeps = Object.freeze({
  client: managedClient,
  editing: managedEditing,
});

/** A save the page refuses before asking the server; its message is said as it is. */
export class ViewSaveRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ViewSaveRefused";
  }
}

/** What a refused save says: the page's own reason, else the server's, else the plain failure. */
export function viewSaveMessage(error: unknown): string {
  if (error instanceof ViewSaveRefused) return error.message;
  if (error instanceof DefineError) return VIEW_LABELS.saveFailed;
  return managedErrorMessage(error) || VIEW_LABELS.saveFailed;
}

/**
 * Saves `operations` on the table `documentId` as its new head revision; nothing when they change
 * nothing. A refused operation (`DefineError`) saves nothing.
 */
export async function saveDefinition(
  documentId: string,
  operations: readonly DefineOperation[],
  summary: string,
  deps: ViewSaveDeps,
): Promise<void> {
  const editing = deps.editing();
  if (await editing.settle()) throw new ViewSaveRefused(VIEW_LABELS.saveFailed);
  const held = editing.store.get();
  let loaded: EditingLoaded;
  if (held.documentId === documentId && held.loaded) loaded = held.loaded;
  else {
    const current = await deps.client().getDocument(documentId);
    loaded = {
      document: current.value,
      etag: current.etag,
      head: await deps
        .client()
        .getRevision(documentId, current.value.headRevisionId),
    };
  }
  const { yaml } = defineTable(loaded.head.yaml, operations);
  if (yaml === loaded.head.yaml) return;
  const base = editing.reviewBase(loaded.document);
  const saved = await deps.client().saveRevision(
    documentId,
    {
      expectedRevisionId: loaded.head.id,
      yaml,
      schemaVersion: DOCUMENT_SCHEMA_VERSION,
      summary,
      ...(base === undefined ? {} : { reviewBasePublicationId: base }),
    },
    loaded.etag,
  );
  if (editing.store.get().documentId === documentId)
    editing.open({
      document: { ...loaded.document, headRevisionId: saved.value.id },
      etag: saved.etag,
      head: saved.value,
    });
}

/**
 * V2: the view's filter, sort, group and hidden columns become `look`'s (row height stays the
 * person's own). An empty part takes the key off the view. "Is not empty" has no word in the table
 * format, so a look with it is refused with the reason.
 */
export function saveLookOperations(
  viewId: string,
  look: ViewState,
): DefineOperation[] {
  const fields = viewFields(look);
  if (fields.filters.some((f) => f.op === "notEmpty"))
    throw new ViewSaveRefused(VIEW_LABELS.notEmptyNotSaved);
  return [
    {
      op: "setView",
      id: viewId,
      set: {
        filters: fields.filters.length > 0 ? fields.filters : null,
        sort: fields.sort,
        group: fields.group,
        hidden: fields.hidden.length > 0 ? fields.hidden : null,
      },
    },
  ];
}

/**
 * "Save for everyone" on the table `tableId`: saves the look into the view, then says so in a
 * toast; a refused save says why and the look stays. Undefined for someone who may not change the
 * table.
 */
export function useSaveForEveryone(
  tableId: string,
  canEdit: boolean,
  deps: ViewSaveDeps = SAVE_DEPS,
): ((view: { id: string; name: string }, look: ViewState) => void) | undefined {
  const save = useCallback(
    (view: { id: string; name: string }, look: ViewState) => {
      let operations: DefineOperation[];
      try {
        operations = saveLookOperations(view.id, look);
      } catch (error) {
        toast.error(viewSaveMessage(error));
        return;
      }
      saveDefinition(
        tableId,
        operations,
        VIEW_LABELS.summarySaved(view.name),
        deps,
      ).then(
        () => toast(VIEW_LABELS.savedForEveryone(view.name)),
        (error: unknown) => toast.error(viewSaveMessage(error)),
      );
    },
    [tableId, deps],
  );
  return canEdit ? save : undefined;
}
