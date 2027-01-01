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
 * (undo of one's own changes covers cells and rows only); its toast offers Undo, which restores
 * the revision before it, the one Undo every definition change of the page shares (`undoBy`).
 */
import { toast } from "@elabs-ai/components-ui";
import { Eye, EyeOff } from "lucide-react";
import { useCallback } from "react";
import { isMap, isSeq, parseDocument, type YAMLMap } from "yaml";
import {
  isManagedApiError,
  managedErrorMessage,
  type ManagedClient,
} from "../client";
import { DefineError } from "../../spec/table-define.mjs";
import { managedEditing } from "../editing/use-managed-editing";
import { managedClient } from "../store";
import {
  DOCUMENT_SCHEMA_VERSION,
  type EditingLoaded,
  type ManagedEditing,
} from "../editing/managed-editing";
import {
  COLUMN_LABELS,
  INTERNAL_LABELS,
  TABLE_LABELS,
  internalToast,
} from "./labels";
import { ColumnLabel } from "./table-cell-editors";
import type { TableColumn } from "./table-client";
import { FixedMark, LeftOutMark, fixedDay } from "./table-public-marks";
import { fixedAt } from "./table-worked-out";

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
  /** DG-593: people's names became ordinary text in the rows; the message says so. */
  readonly namesWritten?: boolean;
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
 *
 * DG-585: `renameOptions`, the choices the edit renames, go with the save so the server rewrites
 * the rows holding each old word in the same transaction; `onHead`, when given, is the head the
 * edit must be made on (an Undo's), and another head says the table changed since.
 */
export async function saveTableText(
  documentId: string,
  edit: (yaml: string) => string | null,
  summary: string,
  deps: InternalSaveDeps,
  {
    renameOptions,
    onHead,
  }: {
    readonly renameOptions?: readonly {
      key: string;
      from: string;
      to: string;
    }[];
    readonly onHead?: string;
  } = {},
): Promise<TableSaved | null> {
  const editing = deps.editing();
  if (await editing.settle()) throw new Error(INTERNAL_LABELS.failed);
  const loaded = await heldTable(documentId, deps);
  if (onHead !== undefined && loaded.head.id !== onHead)
    throw new Error(INTERNAL_LABELS.changedSince);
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
      ...(renameOptions?.length
        ? { renameOptions: renameOptions.map((r) => ({ ...r })) }
        : {}),
    },
    loaded.etag,
  );
  if (editing.store.get().documentId === documentId)
    editing.open({
      document: { ...loaded.document, headRevisionId: saved.value.id },
      etag: saved.etag,
      head: saved.value,
    });
  return {
    from: loaded.head.id,
    to: saved.value.id,
    ...(saved.value.namesWritten ? { namesWritten: true } : {}),
  };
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

/** True for a save refused because it brings a removed column's key back (`key-removed`). */
export const isKeyRemoved = (error: unknown): boolean =>
  isManagedApiError(error) &&
  error.problems.some((problem) => problem.code === "key-removed");

/**
 * The words for a definition change or its Undo that did not go through: the table changed since
 * (the server's conflict, or a change the define cannot make on the new head) says so in the
 * table's own words; a removed key says it plainly; anything else as the page says it.
 */
export function definitionErrorMessage(error: unknown): string {
  if (
    isManagedApiError(error) &&
    (error.code === "conflict" ||
      error.code === "precondition-failed" ||
      error.code === "precondition-required")
  )
    return INTERNAL_LABELS.changedSince;
  if (isKeyRemoved(error)) return INTERNAL_LABELS.keyRemoved;
  // DG-586: a table that would read itself through others: the server names the way round.
  const circle = isManagedApiError(error)
    ? error.problems.find((problem) => problem.code === "circle")
    : undefined;
  if (circle?.message) return circle.message;
  // DG-587: choices shared in a workbook, changed at one table before its workbook was known here.
  const shared = isManagedApiError(error)
    ? error.problems.find((problem) => problem.code === "shared-choices")
    : undefined;
  if (shared?.message) return shared.message;
  // DG-588: the columns a waiting request shows are fixed; the page's line takes it back.
  const waiting = isManagedApiError(error)
    ? error.problems.find((problem) => problem.code === "request-waiting")
    : undefined;
  if (waiting?.message) return waiting.message;
  if (error instanceof DefineError) return INTERNAL_LABELS.changedSince;
  if (error instanceof Error && error.message === INTERNAL_LABELS.changedSince)
    return INTERNAL_LABELS.changedSince;
  return managedErrorMessage(error) || INTERNAL_LABELS.failed;
}

/**
 * Says `message` with the one Undo of a definition change: it restores the revision `saved.from`
 * on the head `saved.to` (a restore may bring a removed column's key back; a save may not), then
 * `onBack`; an Undo that does not go through says why. DG-593: when the change made people's names
 * ordinary text, the message adds what that means.
 */
export function undoBy(
  tableId: string,
  saved: TableSaved,
  message: string,
  summary: string,
  deps: InternalSaveDeps,
  notify: InternalNotify,
  onBack: () => void = () => undefined,
): void {
  const said = saved.namesWritten
    ? `${message}. ${COLUMN_LABELS.namesWritten}`
    : message;
  notify.done(said, TABLE_LABELS.undo, () => {
    restoreTableText(tableId, saved.from, saved.to, summary, deps).then(
      onBack,
      (error: unknown) => notify.failed(definitionErrorMessage(error)),
    );
  });
}

/** Saves the "Only for us" mark of `column` as the table document's new head revision. */
export async function saveColumnInternal(
  documentId: string,
  column: TableColumn,
  internal: boolean,
  deps: InternalSaveDeps,
): Promise<TableSaved | null> {
  return saveTableText(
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
    icon: column.internal ? (
      <Eye aria-hidden className="size-4" />
    ) : (
      <EyeOff aria-hidden className="size-4" />
    ),
    onSelect: () => onToggle(column, !column.internal),
  };
}

/**
 * A marked column's header: the eye icon ("Only for us") or the lock (not in Public) with the
 * words as its name and title, then its label, then the day its values were fixed (DG-588).
 * The icons come first because the column's menu button lies over the end of the header.
 * `meta.label` keeps the label the library names the column by (its menu, find, the status bar).
 */
export function withHeaderMarks<D extends { id?: string; meta?: object }>(
  def: D,
  columns: readonly TableColumn[],
): D {
  const column = columns.find((c) => c.key === def.id);
  const day = fixedDay(fixedAt(column));
  if (!column || (!column.internal && !column.leftOut && !day)) return def;
  return {
    ...def,
    meta: { ...(def.meta ?? {}), label: column.label },
    header: () => (
      <span
        data-slot={
          column.internal ? "table-header-internal" : "table-header-marked"
        }
        className="inline-flex min-w-0 items-center gap-1"
      >
        {column.internal ? (
          <span
            title={INTERNAL_LABELS.iconTitle}
            className="inline-flex shrink-0"
          >
            <EyeOff
              role="img"
              aria-label={INTERNAL_LABELS.icon}
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          </span>
        ) : null}
        <LeftOutMark column={column} slot="table-header-left-out" />
        <ColumnLabel column={column} />
        <FixedMark column={column} />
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
 * the Undo every definition change shares (a restore of the revision before, `undoBy`); a refused
 * save with its words. A mark already as asked saves and says nothing. Resolves once reported.
 */
export function toggleColumnInternal(
  tableId: string,
  column: TableColumn,
  internal: boolean,
  deps: InternalSaveDeps,
  notify: InternalNotify,
): Promise<void> {
  return saveColumnInternal(tableId, column, internal, deps).then(
    (saved) => {
      if (!saved) return;
      undoBy(
        tableId,
        saved,
        internalToast(column.label, internal),
        internal
          ? INTERNAL_LABELS.summaryOff(column.label)
          : INTERNAL_LABELS.summary(column.label),
        deps,
        notify,
      );
    },
    (error: unknown) => notify.failed(definitionErrorMessage(error)),
  );
}

/**
 * What the column menu's entry does on the table `tableId`: saves the mark, then says so in a toast
 * whose Undo restores the revision before; a refused save says why. Undefined for someone who may not change the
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
