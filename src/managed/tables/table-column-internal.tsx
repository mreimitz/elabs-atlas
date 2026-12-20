/**
 * DG-585: "Only for us" (owner decision 29): a column marked `internal: true` is left out of
 * everything made for a customer. Someone who may edit the table marks it from the column's menu
 * and takes the mark off there again; the header shows an eye icon on such a column to everyone.
 *
 * The mark is a change of the table's definition, not of its rows: it is saved as a new revision
 * of the table document, through the save the editor uses (the document's ETag and its head as
 * the expected revision), as the MCP `table` tool's `define setColumn {internal}` saves it
 * (`server/managed/table-define.mjs`: `internal: true` is set, false removes the key). Only that
 * one key changes: the YAML is edited through its document model, so comments, the order of the
 * columns and every other line stay as they were. The change is not in the person's row history
 * (undo of one's own changes covers cells and rows only); its toast offers Undo, which saves the
 * mark back.
 */
import { toast } from "@elabs-ai/components-ui";
import { EyeOff } from "lucide-react";
import { useCallback } from "react";
import { isMap, isSeq, parseDocument, type YAMLMap } from "yaml";
import { managedErrorMessage, type ManagedClient } from "../client";
import { managedEditing } from "../editing/use-managed-editing";
import { managedClient } from "../store";
import {
  DOCUMENT_SCHEMA_VERSION,
  type EditingLoaded,
  type ManagedEditing,
} from "../editing/managed-editing";
import { INTERNAL_LABELS, TABLE_LABELS, internalToast } from "./labels";
import type { TableColumn } from "./table-client";

/**
 * The table text with the column `key` marked "Only for us" (`internal: true`) or unmarked (the
 * key removed, as the server's define removes it). Null when the text has no such column or is not
 * a table definition; the same text back when the column already is as asked.
 */
export function setColumnInternal(
  text: string,
  key: string,
  internal: boolean,
): string | null {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) return null;
  const columns = isMap(doc.contents) ? doc.contents.get("columns") : null;
  if (!isSeq(columns)) return null;
  const column = columns.items.find(
    (item) =>
      isMap(item) && (item as YAMLMap<unknown, unknown>).get("key") === key,
  ) as YAMLMap<unknown, unknown> | undefined;
  if (!column) return null;
  if ((column.get("internal") === true) === internal) return text;
  if (internal) column.set("internal", true);
  else column.delete("internal");
  return doc.toString();
}

export interface InternalSaveDeps {
  readonly client: () => ManagedClient;
  readonly editing: () => ManagedEditing;
}

/** A definition change saved: the head it was made on, and the revision it made. */
export interface TableSaved {
  readonly from: string;
  readonly to: string;
}

/** The table document as the editor holds it, or as the server has it when the editor holds another. */
async function heldTable(
  documentId: string,
  deps: InternalSaveDeps,
): Promise<EditingLoaded> {
  const held = deps.editing().store.get();
  if (held.documentId === documentId && held.loaded) return held.loaded;
  const current = await deps.client().getDocument(documentId);
  return {
    document: current.value,
    etag: current.etag,
    head: await deps
      .client()
      .getRevision(documentId, current.value.headRevisionId),
  };
}

/** The table text as the editor holds it (or the server has it): what a question reads first. */
export async function heldTableText(
  documentId: string,
  deps: InternalSaveDeps,
): Promise<string> {
  return (await heldTable(documentId, deps)).head.yaml;
}

/**
 * Saves `edit` of the table text as the table document's new head revision, the way the editor
 * saves (its ETag, its head as the expected revision, the review base it holds). The editor's own
 * pending edits are saved first; edits that cannot be saved stop it (an error, nothing saved), and
 * so does an edit that cannot be made (`edit` gives null). An edit that changes nothing saves
 * nothing (null back). The page shows the new head at once: the editor opens it.
 */
export async function saveTableText(
  documentId: string,
  edit: (yaml: string) => string | null,
  summary: string,
  deps: InternalSaveDeps,
): Promise<TableSaved | null> {
  const editing = deps.editing();
  if (await editing.settle()) throw new Error(INTERNAL_LABELS.failed);
  const loaded = await heldTable(documentId, deps);
  const yaml = edit(loaded.head.yaml);
  if (yaml === null) throw new Error(INTERNAL_LABELS.failed);
  if (yaml === loaded.head.yaml) return null;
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
  return { from: loaded.head.id, to: saved.value.id };
}

/**
 * Brings the table document back to the revision `revisionId` as a new head (a restore: the only
 * revision that may bring a removed column's key back, server/managed/table-keys.mjs). Made on
 * the head `expectedRevisionId`; the editor opens the restored head.
 */
export async function restoreTableText(
  documentId: string,
  revisionId: string,
  expectedRevisionId: string,
  summary: string,
  deps: InternalSaveDeps,
): Promise<void> {
  const editing = deps.editing();
  if (await editing.settle()) throw new Error(INTERNAL_LABELS.failed);
  const loaded = await heldTable(documentId, deps);
  if (loaded.head.id !== expectedRevisionId)
    throw new Error(INTERNAL_LABELS.changedSince);
  const restored = await deps
    .client()
    .restoreRevision(
      documentId,
      { revisionId, expectedRevisionId, summary },
      loaded.etag,
    );
  if (editing.store.get().documentId === documentId)
    editing.open({
      document: { ...loaded.document, headRevisionId: restored.value.id },
      etag: restored.etag,
      head: restored.value,
    });
}

/** Saves the "Only for us" mark of `column` as the table document's new head revision. */
export async function saveColumnInternal(
  documentId: string,
  column: TableColumn,
  internal: boolean,
  deps: InternalSaveDeps,
): Promise<void> {
  await saveTableText(
    documentId,
    (yaml) => setColumnInternal(yaml, column.key, internal),
    internal
      ? INTERNAL_LABELS.summary(column.label)
      : INTERNAL_LABELS.summaryOff(column.label),
    deps,
  );
}

/** The column menu's entry: "Only for us", or on a marked column "Show to customers again". */
export function internalMenuItem(
  column: TableColumn,
  onToggle: (column: TableColumn, internal: boolean) => void,
) {
  return {
    id: "internal",
    label: column.internal ? INTERNAL_LABELS.unmark : INTERNAL_LABELS.mark,
    icon: <EyeOff aria-hidden className="size-4" />,
    onSelect: () => onToggle(column, !column.internal),
  };
}

/**
 * A marked column's header: its label, then the eye icon with the words as its name and title.
 * `meta.label` keeps the label the library names the column by (its menu, find, the status bar).
 */
export function withInternalMark<D extends { id?: string; meta?: object }>(
  def: D,
  columns: readonly TableColumn[],
): D {
  const column = columns.find((c) => c.key === def.id);
  if (!column?.internal) return def;
  return {
    ...def,
    meta: { ...(def.meta ?? {}), label: column.label },
    header: () => (
      <span
        data-slot="table-header-internal"
        className="inline-flex min-w-0 items-center gap-1"
      >
        <span className="truncate">{column.label}</span>
        <span title={INTERNAL_LABELS.iconTitle} className="inline-flex">
          <EyeOff
            role="img"
            aria-label={INTERNAL_LABELS.icon}
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        </span>
      </span>
    ),
  };
}

/** The page's own client and editor. */
export const SAVE_DEPS: InternalSaveDeps = Object.freeze({
  client: managedClient,
  editing: managedEditing,
});

/** How a toggle reports back: a done message with its Undo, or a refusal's words. */
export interface InternalNotify {
  done(message: string, undoLabel: string, undo: () => void): void;
  failed(message: string): void;
}

/** Reports through the page's toasts. */
export const TOAST_NOTIFY: InternalNotify = Object.freeze({
  done: (message: string, undoLabel: string, undo: () => void) =>
    void toast(message, { action: { label: undoLabel, onClick: undo } }),
  failed: (message: string) => void toast.error(message),
});

/**
 * Saves the mark on `column` of the table `tableId`, then reports it through `notify`: done, with
 * an Undo that saves the mark back (and reports that in turn); a refused save with its words.
 * Resolves once the report is made.
 */
export function toggleColumnInternal(
  tableId: string,
  column: TableColumn,
  internal: boolean,
  deps: InternalSaveDeps,
  notify: InternalNotify,
): Promise<void> {
  return saveColumnInternal(tableId, column, internal, deps).then(
    () =>
      notify.done(internalToast(column.label, internal), TABLE_LABELS.undo, () => {
        void toggleColumnInternal(
          tableId,
          { ...column, internal },
          !internal,
          deps,
          notify,
        );
      }),
    (error: unknown) =>
      notify.failed(managedErrorMessage(error) || INTERNAL_LABELS.failed),
  );
}

/**
 * What the column menu's entry does on the table `tableId`: saves the mark, then says so in a toast
 * whose Undo saves it back; a refused save says why. Undefined for someone who may not change the
 * table, so the grid draws no menu.
 */
export function useInternalToggle(
  tableId: string,
  canEdit: boolean,
  deps: InternalSaveDeps = SAVE_DEPS,
  notify: InternalNotify = TOAST_NOTIFY,
): ((column: TableColumn, internal: boolean) => void) | undefined {
  const toggle = useCallback(
    (column: TableColumn, internal: boolean): void => {
      void toggleColumnInternal(tableId, column, internal, deps, notify);
    },
    [tableId, deps, notify],
  );
  return canEdit ? toggle : undefined;
}
