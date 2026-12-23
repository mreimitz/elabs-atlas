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
import { useCallback, useMemo } from "react";
import { parse } from "yaml";
import {
  defineTable,
  DefineError,
  VIEW_FIELDS,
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
import type { ManagedRevision } from "../guards";
import { TABLE_LABELS, VIEW_LABELS } from "./labels";
import type { TableColumn, TableViewTab } from "./table-client";
import { arrangementOperations } from "./table-grid-arrange";
import {
  boardColumns,
  boardGroupFor,
  viewFields,
  type ViewState,
} from "./table-view-state";

export { boardColumns, boardGroupFor };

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

/** The table's saved head, once nothing typed is left unsaved. */
async function settledHead(
  documentId: string,
  deps: ViewSaveDeps,
): Promise<EditingLoaded> {
  const editing = deps.editing();
  if (await editing.settle()) throw new ViewSaveRefused(VIEW_LABELS.saveFailed);
  const held = editing.store.get();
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

/**
 * DG-588: the head revision a request to publish the table sends: with `operations` applied, saved
 * by `me`, and based on what is published now. A table whose rows changed but not its columns has
 * a head from before its last publication, so the same text is saved again on the current one.
 */
export async function headForReview(
  documentId: string,
  operations: readonly DefineOperation[],
  me: string | null,
  summary: string,
  deps: ViewSaveDeps = SAVE_DEPS,
): Promise<ManagedRevision> {
  const editing = deps.editing();
  const { document, etag, head } = await settledHead(documentId, deps);
  const { yaml } = operations.length
    ? defineTable(head.yaml, operations)
    : head;
  // A private copy keeps the base it was made from, as the editor's own saves do.
  const base =
    document.lineage !== null
      ? head.reviewBasePublicationId
      : document.publishedAs
        ? (await deps.client().getPublishedDocument(document.publishedAs))
            .document.publicationId
        : document.publicationId;
  if (
    yaml === head.yaml &&
    base === head.reviewBasePublicationId &&
    head.actorId === me
  )
    return head;
  const saved = await deps.client().saveRevision(
    documentId,
    {
      expectedRevisionId: head.id,
      yaml,
      schemaVersion: DOCUMENT_SCHEMA_VERSION,
      summary,
      ...(base === head.reviewBasePublicationId
        ? {}
        : { reviewBasePublicationId: base }),
    },
    etag,
  );
  if (editing.store.get().documentId === documentId)
    editing.open({
      document: { ...document, headRevisionId: saved.value.id },
      etag: saved.etag,
      head: saved.value,
    });
  return saved.value;
}

/**
 * Saves `operations` on the table `documentId` as its new head revision; nothing when they change
 * nothing. A refused operation (`DefineError`) saves nothing. Returns the head's text the
 * operations were applied to (what an undo puts back), null when nothing was saved.
 */
export async function saveDefinition(
  documentId: string,
  operations: readonly DefineOperation[],
  summary: string,
  deps: ViewSaveDeps,
): Promise<string | null> {
  const editing = deps.editing();
  const loaded = await settledHead(documentId, deps);
  const { yaml } = defineTable(loaded.head.yaml, operations);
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
  return loaded.head.yaml;
}

/**
 * V2: the view's filter, sort, group and hidden columns become `look`'s (row height stays the
 * person's own). An empty part takes the key off the view. "Is not empty" has no word in the table
 * format, so a look with it is refused with the reason. Design A: given the table's `columns`, the
 * look's column order and widths go too, as the table's own (`arrangementOperations`), in the same
 * revision.
 */
export function saveLookOperations(
  viewId: string,
  look: ViewState,
  columns: readonly TableColumn[] = [],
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
    ...arrangementOperations(
      columns,
      look.order ?? [],
      look.widths ?? {},
      fields.hidden,
    ),
  ];
}

/**
 * "Save for everyone" on the table `tableId`: saves the look into the view, and its column order
 * and widths into the table's columns (design A), as one revision, then says so in a toast; a
 * refused save says why and the look stays. Undefined for someone who may not change the table.
 */
export function useSaveForEveryone(
  tableId: string,
  canEdit: boolean,
  deps: ViewSaveDeps = SAVE_DEPS,
):
  | ((
      view: { id: string; name: string },
      look: ViewState,
      columns: readonly TableColumn[],
    ) => void)
  | undefined {
  const save = useCallback(
    (
      view: { id: string; name: string },
      look: ViewState,
      columns: readonly TableColumn[],
    ) => {
      let operations: DefineOperation[];
      try {
        operations = saveLookOperations(view.id, look, columns);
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

type AddedView = Extract<DefineOperation, { op: "addView" }>["view"];

/** V8: the views a table holds at most (the table format's limit). */
export const MAX_VIEWS = 50;
/** V6: a view's name, 1 to 200 characters. */
export const MAX_VIEW_NAME = 200;

/** V5: `base`, else `base 2`, `base 3` and on, whichever no view is named yet (case ignored). */
export function uniqueViewName(
  base: string,
  views: readonly { readonly name: string }[],
): string {
  const taken = new Set(views.map((v) => v.name.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++)
    if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

/** A new view's id: a key (letters, digits, `_`) no view has, from its kind. */
export function newViewId(
  kind: "grid" | "board",
  views: readonly { readonly id: string }[],
): string {
  const base = kind === "board" ? "board" : "view";
  const taken = new Set(views.map((v) => v.id));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}_${n}`)) return `${base}_${n}`;
}

/** Why a new view of `kind` cannot be made, or null when it can (V4, V8). */
export function newViewRefusal(
  kind: "grid" | "board",
  views: readonly unknown[],
  columns: readonly TableColumn[],
): string | null {
  if (views.length >= MAX_VIEWS) return VIEW_LABELS.tooManyViews;
  if (kind === "board" && boardGroupFor(null, columns) === null)
    return VIEW_LABELS.boardNeedsColumn;
  return null;
}

/**
 * V5: a new view that copies the person's look (filter, sort, group, hidden columns), named "New
 * view" or "New board", made unique. A board groups by the column `boardGroupFor` picks. "Is not
 * empty" has no word in a saved view and is left out of the copy.
 */
export function newViewOperations(
  kind: "grid" | "board",
  look: ViewState,
  views: readonly TableViewTab[],
  columns: readonly TableColumn[],
): { id: string; name: string; operations: DefineOperation[] } {
  const refusal = newViewRefusal(kind, views, columns);
  if (refusal !== null) throw new ViewSaveRefused(refusal);
  const fields = viewFields(look);
  const filters = fields.filters.filter((f) => f.op !== "notEmpty");
  const group =
    kind === "board" ? boardGroupFor(fields.group, columns) : fields.group;
  const id = newViewId(kind, views);
  const name = uniqueViewName(
    kind === "board" ? VIEW_LABELS.newBoardName : VIEW_LABELS.newViewName,
    views,
  );
  return {
    id,
    name,
    operations: [
      {
        op: "addView",
        view: {
          id,
          name,
          kind,
          ...(filters.length > 0 ? { filters } : {}),
          ...(fields.sort ? { sort: fields.sort } : {}),
          ...(group !== null ? { group } : {}),
          ...(fields.hidden.length > 0 ? { hidden: fields.hidden } : {}),
        },
      },
    ],
  };
}

/** V6: a view's new name, trimmed; refused when empty (the field holds at most 200). */
export function renameOperations(id: string, name: string): DefineOperation[] {
  const trimmed = name.trim();
  if (trimmed === "") throw new ViewSaveRefused(VIEW_LABELS.nameEmpty);
  return [
    { op: "setView", id, set: { name: trimmed.slice(0, MAX_VIEW_NAME) } },
  ];
}

/** V7: removes a view; the last one stays (a table has at least one view). */
export function deleteOperations(
  id: string,
  views: readonly unknown[],
): DefineOperation[] {
  if (views.length <= 1) throw new ViewSaveRefused(VIEW_LABELS.lastView);
  return [{ op: "removeView", id }];
}

/**
 * V7: the view `id` as the text `yaml` holds it (its id and every field a view takes), to put back
 * with its id and definition; null when the text has no such view.
 */
export function storedView(yaml: string, id: string): AddedView | null {
  let root: unknown;
  try {
    root = parse(yaml);
  } catch {
    return null;
  }
  const views = (root as { views?: unknown } | null)?.views;
  if (!Array.isArray(views)) return null;
  const found = views.find(
    (v: unknown) =>
      v !== null && typeof v === "object" && (v as { id?: unknown }).id === id,
  ) as Record<string, unknown> | undefined;
  if (!found) return null;
  return Object.fromEntries(
    ["id", ...VIEW_FIELDS]
      .filter((field) => Object.hasOwn(found, field))
      .map((field) => [field, found[field]]),
  ) as unknown as AddedView;
}

export interface ViewActions {
  /** V4, V5: makes the view; resolves with its id, or null when it was refused (said in a toast). */
  readonly add: (
    kind: "grid" | "board",
    look: ViewState,
    views: readonly TableViewTab[],
    columns: readonly TableColumn[],
  ) => Promise<string | null>;
  /** V6. Resolves true when the name was saved (or did not change). */
  readonly rename: (view: TableViewTab, name: string) => Promise<boolean>;
  /** V7: deletes, then offers Undo, which puts the view back with its id and definition. */
  readonly remove: (
    view: TableViewTab,
    views: readonly TableViewTab[],
  ) => Promise<boolean>;
}

/** The views' own changes on the table `tableId` (V4 to V8); undefined for a reader. */
export function useViewActions(
  tableId: string,
  canEdit: boolean,
  deps: ViewSaveDeps = SAVE_DEPS,
): ViewActions | undefined {
  const run = useCallback(
    async (
      make: () => DefineOperation[],
      summary: string,
    ): Promise<string | null | false> => {
      try {
        return await saveDefinition(tableId, make(), summary, deps);
      } catch (error) {
        toast.error(viewSaveMessage(error));
        return false;
      }
    },
    [tableId, deps],
  );
  const add = useCallback<ViewActions["add"]>(
    async (kind, look, views, columns) => {
      let made: ReturnType<typeof newViewOperations>;
      try {
        made = newViewOperations(kind, look, views, columns);
      } catch (error) {
        toast.error(viewSaveMessage(error));
        return null;
      }
      const done = await run(
        () => made.operations,
        VIEW_LABELS.summaryAdded(made.name),
      );
      return done === false ? null : made.id;
    },
    [run],
  );
  const rename = useCallback<ViewActions["rename"]>(
    async (view, name) =>
      (await run(
        () => renameOperations(view.id, name),
        VIEW_LABELS.summaryRenamed(view.name, name.trim()),
      )) !== false,
    [run],
  );
  const remove = useCallback<ViewActions["remove"]>(
    async (view, views) => {
      const before = await run(
        () => deleteOperations(view.id, views),
        VIEW_LABELS.summaryDeleted(view.name),
      );
      if (before === false) return false;
      const definition = before === null ? null : storedView(before, view.id);
      toast(
        VIEW_LABELS.deleted(view.name),
        definition
          ? {
              action: {
                label: TABLE_LABELS.undo,
                onClick: () =>
                  void run(
                    () => [{ op: "addView", view: definition }],
                    VIEW_LABELS.summaryRestored(view.name),
                  ),
              },
            }
          : undefined,
      );
      return true;
    },
    [run],
  );
  const actions = useMemo(
    () => ({ add, rename, remove }),
    [add, rename, remove],
  );
  return canEdit ? actions : undefined;
}
